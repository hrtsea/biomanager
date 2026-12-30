var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// DOE MATRIX (Data Assembler)
//
// Flattens TTLab's relational data into a pivot-table style
// matrix. Three row grains: Formulation / Sample / Test Report.
// Output columns aggregate raw measurement values via per-column
// aggregation (mean/median/min/max/std/first/last/count/values)
// and per-column reduction for non-scalar types (time_series →
// peak/final/AUC; distribution → D50/D90/mean-bins; ordinal → rank).
// ============================================================

let _asmCols = { metaCols: [], ingCols: [], paramCols: [] };
let _asmState = { rows: [], visibleCols: [] };
// Process-factor columns (Phase 1, 2026-08-23): ad-hoc numeric INPUT columns the
// user adds and fills per row to analyze a recorded process condition (cure temp,
// mix time, RPM, pH, …) as a DOE factor. Values live self-describing on the FORMULA
// (`f.factorValues = [{id,name,unit,value}]`, synced via _proHook), so the column
// set is the union of those across the in-scope formulas. A just-added-but-empty
// column has no formula values yet, so it's held here as a draft until first filled
// (ephemeral — a factor column with zero data carries no analysis value anyway).
// See docs/PROCESS_FACTORS_PLAN.md §6 (Phase 1). Formula grain only for now.
let _asmDraftFactors = [];   // [{ id, name, unit }]

// Paste-source code (the "analyze any table" grain) lives in
// js/views/assembler-paste.js — _asmPaste / _asmRenderPaste /
// _asmRoleChipsHtml / _asmSetPasteRoleAt / etc. Loaded after this file
// in index.html. The only seam back into here is _asmCols / _asmState /
// _asmAnalyze, which paste mutates from inside its render entry points.

// Returns Map<ingredientId, effectivePct> for a formulation, treating
// sub-formula rows as transparent — their leaf ingredients show up
// instead of the sub-formula reference itself. This is what makes the
// DOE matrix "see through" nested formulas.
//
// For formulations with NO sub-formula rows, the legacy path runs and
// each row's c.amount is read verbatim (preserving the pre-fix display
// for the common wt%-sums-to-100 case).
//
// For nested formulations, _flattenComposition from nesting.js walks
// the tree and assigns each leaf a _weight in [0,1] relative to the
// root; we surface it as a percentage. Duplicate leaves (same
// ingredient reachable via multiple sub-formulas) are summed.
// Find the canonical "as-prepared" variant on a sample, if any. Falls back
// to the first variant when no canonical is marked (defensive — the
// migration in db.js should ensure exactly one is canonical).
function _asmCanonicalVariant(sample) {
  if (!sample || !Array.isArray(sample.actualVariants) || !sample.actualVariants.length) return null;
  return sample.actualVariants.find(v => v.isCanonical) || sample.actualVariants[0] || null;
}

// Returns the formula(s) to use for composition cells on a given record.
// When the "Use measured composition" toggle is on, walks the lookup
// chain in priority order:
//   1. Sample's canonical actualVariant (when the aliquot was modified
//      post-batch — explicit override)
//   2. Batch's actualComposition (the canonical "what got mixed")
//   3. Proposal formula (fallback when no actual is logged)
//
// At batch grain the chain is shorter: batch's actual → proposal.
// At formulation grain there's no per-record sample/batch, so this
// returns proposal verbatim.
//
// SPECIAL CASE — blend records: a sample/batch produced via ⊞ Blend
// has no formulationId until "Register as Formula" is run, so its
// _formulas array is empty. In that case there's no proposal to fall
// back to AND no design-intent to compare against, so we always
// synthesize a pseudo-formula from the record's actual composition
// regardless of the Use-measured toggle — otherwise blend rows would
// render empty composition cells (data exists but is invisible).
function _asmEffectiveFormulas(record) {
  const formulas = record?._formulas || [];
  const proposal = formulas[0];
  const hasProposal = !!(proposal && Array.isArray(proposal.composition) && proposal.composition.length);

  // Blend / no-proposal synthesis. Blend results are stored as
  // flattened wt-% leaf rows (every row has an ingredientId; no
  // sub-formula refs; unit = 'wt%'), so they slot directly into
  // _asmIngredientMap's allPct fast path AND into _asmIngredientRawMap.
  if (!hasProposal) {
    const sample = record?._sample;
    if (sample) {
      const variant = _asmCanonicalVariant(sample);
      if (variant && Array.isArray(variant.composition) && variant.composition.length) {
        return [{
          id: '_blend:' + record._rowId,
          name: '(derived — blend)',
          composition: variant.composition,
          _isActual: true, _isBlendDerived: true, _actualSource: 'sample',
        }];
      }
    }
    const batch = record?._batch || (sample?.batchId ? db.batches.find(b => b.id === sample.batchId) : null);
    if (batch && Array.isArray(batch.actualComposition) && batch.actualComposition.length) {
      return [{
        id: '_blend:' + record._rowId,
        name: '(derived — blend)',
        composition: batch.actualComposition,
        _isActual: true, _isBlendDerived: true, _actualSource: 'batch',
      }];
    }
    return formulas;  // truly nothing — leave empty
  }

  if (!db.assembler?.useMeasured) return formulas;

  // 1. Sample-level override (rare — aliquot modified after batching).
  //    A still-pristine _autoSeeded variant doesn't count as an override —
  //    it's just an unmodified copy of the proposal that Pass 2 auto-
  //    created. If we treated it as an override we'd shadow the batch's
  //    actual invisibly. The variant becomes "real" only once the user
  //    edits any row, which clears _autoSeeded.
  const sample = record?._sample;
  if (sample) {
    const variant = _asmCanonicalVariant(sample);
    const isExplicit = variant && !variant._autoSeeded;
    if (isExplicit && Array.isArray(variant.composition) && variant.composition.length) {
      return [{ ...proposal, composition: variant.composition, _isActual: true, _actualSource: 'sample', _proposalId: proposal.id }];
    }
  }

  // 2. Batch-level actual (the common case — sample inherits from batch)
  const batch = record?._batch || (sample?.batchId ? db.batches.find(b => b.id === sample.batchId) : null);
  if (batch && Array.isArray(batch.actualComposition) && batch.actualComposition.length) {
    return [{ ...proposal, composition: batch.actualComposition, _isActual: true, _actualSource: 'batch', _proposalId: proposal.id }];
  }

  // 3. Fallback to proposal
  return formulas;
}

// Theoretical parameters evaluated for a record, keyed by lowercased name:
//   { '<name>': { value, error } }
// Definitions come from the record's formula (or batch override at batch
// grain); composition rows come from the assembler's effective composition,
// so values track the Use-measured toggle. Cross-references resolve via
// _tpEvaluateAll. Memoised per record object (records are rebuilt every
// render, so the WeakMap entries fall away naturally) to avoid recomputing
// the whole parameter set once per theoretical column.
const _asmTheoCache = new WeakMap();
function _asmRecordTheoretical(record) {
  if (!record) return {};
  if (_asmTheoCache.has(record)) return _asmTheoCache.get(record);
  let out = {};
  if (typeof _tpEvaluateAll === 'function' && typeof _tpBuildRows === 'function') {
    const eff = (_asmEffectiveFormulas(record) || [])[0];
    const params = record._batch && typeof _tpEffectiveParams === 'function'
      ? _tpEffectiveParams('batch', record._batch)
      : ((eff && Array.isArray(eff.theoreticalParameters) && eff.theoreticalParameters)
         || record._formulas?.[0]?.theoreticalParameters || []);
    if (eff && params && params.length) {
      const byId = _tpEvaluateAll(params, _tpBuildRows(eff.composition || []));
      params.forEach(p => {
        if (!p || !p.name) return;
        // First-wins on a lowercased-name collision, to match the column
        // builder in buildAsmCols (theoMap) — otherwise the cell value and
        // the column header could resolve to two different same-named params.
        const k = String(p.name).trim().toLowerCase();
        if (!(k in out)) out[k] = byId[p.id] || { value: null, error: '' };
      });
    }
    // The reacting pair's index (or a soap's superfat) is a column on every reacting run, preset or not (DF-1215b E4:
    // the matrix had no Index column, and adding one meant a Params preset on each formula).
    _asmRecordRx(eff).forEach(rx => { if (!(rx.name.toLowerCase() in out)) out[rx.name.toLowerCase()] = { value: rx.value, error: '' }; });
  }
  _asmTheoCache.set(record, out);
  return out;
}

// [{ name, unit, value }] for each reacting pair of a composition, named as its Params preset is: a waterborne PU has an
// index and a degree of neutralization. A foam has the index with its water and the one without; where water is only
// the carrier, the with-water index means nothing and is left out.
function _asmRecordRx(eff) {
  if (!eff || typeof flRxBalance !== 'function') return [];
  try {
    const list = flRxBalance(eff.composition || []);
    if (!Array.isArray(list)) return [];
    const dry = list.findIndex(x => x.pair === 'nco:oh'), wet = list.findIndex(x => x.pair === 'nco:ohw');
    return list.filter((x, i) => x.index != null && !(i === wet && dry >= 0 && dry < wet)).map(x => {
      const pair = (typeof FL_RX_PAIRS !== 'undefined' ? FL_RX_PAIRS : []).find(p => p.key === x.pair) || {};
      if (x.superfat != null) return { name: 'Superfat', unit: '%', value: +x.superfat };
      return { name: pair.preset || x.label, unit: pair.unit || '', value: +x.index };
    });
  } catch (_) { return []; }
}

// Per-record planned-vs-actual deviation (leverages the Tier 1/2 weigh-out
// data): the worst absolute wt-% drift between the record's as-prepared
// composition and its proposal. Computed independently of the Use-measured
// toggle. Returns null when no actual is logged (or at formulation grain).
function _asmRecordDeviation(record) {
  const proposal = record?._formulas?.[0];
  if (!proposal) return null;
  let actualComp = null, source = null;
  const sample = record?._sample;
  if (sample) {
    const v = _asmCanonicalVariant(sample);
    if (v && !v._autoSeeded && Array.isArray(v.composition) && v.composition.length) { actualComp = v.composition; source = 'sample'; }
  }
  if (!actualComp) {
    const batch = record?._batch || (sample?.batchId ? db.batches.find(b => b.id === sample.batchId) : null);
    if (batch && Array.isArray(batch.actualComposition) && batch.actualComposition.length) { actualComp = batch.actualComposition; source = 'batch'; }
  }
  if (!actualComp) return null;
  const propMap = _asmIngredientMap(proposal);
  const actMap  = _asmIngredientMap({ ...proposal, composition: actualComp });
  if (!propMap.size || !actMap.size) return null;   // one side can't be weighed: unknown, not a 100% deviation (3 Dec)
  let maxAbs = 0;
  const ids = new Set([...propMap.keys(), ...actMap.keys()]);
  for (const id of ids) {
    const p = propMap.get(id) || 0, a = actMap.get(id) || 0;
    const d = Math.abs(a - p);
    if (d > maxAbs) maxAbs = d;
  }
  return { maxAbsPct: parseFloat(maxAbs.toFixed(3)), source };
}

// The matrix cells' copy: one map per formula per render (13 Dec: the full matrix rebuilt a formula's map for every
// cell, 106,000 times for 391 batches × 239 columns, about 0.35 s). The cells only read it. Outside a render nothing
// is kept, so an edit is always seen.
let _asmIngMapCache = null;
function _asmIngredientMapCached(f) {
  if (!_asmIngMapCache || !f || typeof f !== 'object') return _asmIngredientMap(f);
  let m = _asmIngMapCache.get(f);
  if (!m) { m = _asmIngredientMap(f); _asmIngMapCache.set(f, m); }
  return m;
}
function _asmIngredientMap(f) {
  const out = new Map();
  if (!f) return out;
  if (f._pasteMap instanceof Map) return f._pasteMap;   // a pasted row in Design Space: its amount columns as wt% (36m)
  // A part marked Not mixed in is no share of the mix in any unit (a wick logged as 0.5 g), unless every row is marked
  // (a kit): the weigh-out rule (27f), now the matrix's too (28v). Off before weighing, so a "0.5 g" wick beside a %
  // recipe is no mixed basis.
  const comp0 = (f.composition || []).filter(c => c && (c.ingredientId || c.formulationId));
  const comp = typeof flMixRows === 'function' ? flMixRows(comp0) : comp0;
  const _markedIng = id => { const ing = id ? db.ingredients.find(i => i.id === id) : null; return !!(ing && ing.notMixedIn); };
  const hasSub = comp.some(c => c.formulationId);
  // Pure-% flat composition (no sub-formulas, every row wt%/%): show the
  // entered values VERBATIM. Preserves the common wt%-to-100 case exactly
  // and avoids renormalizing wt% that intentionally omit a balance-to-100
  // row.
  const allPct = !hasSub && comp.every(c => {
    const u = String(c.unit || 'wt%').trim().toLowerCase();
    return u.startsWith('wt') || u === '%';
  });
  if (allPct) {
    for (const c of comp) {
      if (!c.ingredientId) continue;
      const amt = parseFloat(c.amount);
      out.set(c.ingredientId, (out.get(c.ingredientId) || 0) + (isNaN(amt) ? 0 : amt));
    }
    return out;
  }
  // Absolute (g/kg/mL/L) or mixed units, or nested: normalize to TRUE wt-%
  // via the flatten engine — mass/volume rows are reconciled to kg (volume
  // through each ingredient's density) and sub-formulas flattened to leaves,
  // so the % is a real fraction of total mass rather than a raw amount.
  const flat = (typeof _flattenComposition === 'function') ? _flattenComposition(comp.length === comp0.length ? f : { ...f, composition: comp }) : { rows: [] };
  // A row that can't be weighed (mL with no density, a piece with no weight per piece, a mixed % and g recipe) leaves
  // the composition unknown, not the rest at 100%: blank cells, so the Designer and the fits leave the formula out
  // (3 Dec, Jun: "make sure it can handle none native % composition data").
  const _unweighable = ['no-density', 'no-subformula-density', 'mixed-basis', 'no-weight', 'unknown-unit', 'deleted-subformula'];
  if ((flat.unresolved || []).some(u => _unweighable.includes(u.reason))) return out;
  // Marked parts inside sub-formulas (a candle's wick in a gift set) come off here: the same candle reads the same
  // written in grams or in wt% (where it sits outside the 100%).
  const _leaves = flat.rows.filter(r => r.ingredientId);
  const _allMarked = _leaves.length > 0 && _leaves.every(r => _markedIng(r.ingredientId));
  const _kept = _leaves.filter(r => _allMarked || !_markedIng(r.ingredientId));
  const _keptW = _kept.reduce((s, r) => s + (r._weight || 0), 0), _allW = flat.rows.reduce((s, r) => s + (r.ingredientId ? (r._weight || 0) : 0), 0);
  const _scale = _keptW > 0 ? _allW / _keptW : 1;
  for (const r of _kept) {
    const pct = (r._weight || 0) * _scale * 100;
    out.set(r.ingredientId, (out.get(r.ingredientId) || 0) + pct);
  }
  // Strip float-precision noise (e.g. 0.105 + 0.18 = 0.28500000000000003).
  // 6 decimals is well below any meaningful formulation precision and
  // kills the long trailing-digit tails the cells were rendering.
  for (const [k, v] of out) out.set(k, parseFloat(v.toFixed(6)));
  return out;
}

// Returns Map<ingredientId, rawAmount> — the row's c.amount verbatim
// from TOP-LEVEL composition rows only. Used by the table's raw
// display mode. Sub-formula rows are deliberately skipped: their
// stored amount (e.g. "70 wt%") describes the sub-formula reference,
// not any single ingredient, so it can't be propagated to a leaf
// without losing the unit. Duplicate ingredient rows within the
// same formula are summed (rare; usually a formulation bug).
//
// Cross-row unit reconciliation is the caller's responsibility — if
// formula A has Acrylic Resin at 30 g and formula B has it at 25 wt%,
// they'll both feed into the same ing:<id> column with no
// conversion. The DOE matrix surfaces this as a banner when raw
// mode is active.
function _asmIngredientRawMap(f) {
  const out = new Map();
  if (!f) return out;
  // Without its Not mixed in parts (a "1 piece" wick is no input and no share of the run total), unless all are (28v).
  const comp = (f.composition || []).filter(c => c && (c.ingredientId || c.formulationId));
  for (const c of (typeof flMixRows === 'function' ? flMixRows(comp) : comp)) {
    if (!c || !c.ingredientId || c.formulationId) continue;
    const amt = parseFloat(c.amount);
    if (!isFinite(amt)) continue;
    out.set(c.ingredientId, (out.get(c.ingredientId) || 0) + amt);
  }
  for (const [k, v] of out) out.set(k, parseFloat(v.toFixed(6)));
  return out;
}

// Returns Map<ingredientId, Set<unit>> — the units used for this
// ingredient across the formula's top-level rows. Drives the
// "Raw mode shows N mixed-unit columns" hint and the per-column
// unit suffix when units are uniform.
// Runs a DOE wrote in parts (per 100 resin) or on an oil weight: the matrix and the plots read them as written, so a row
// held at 2.858 parts is held, and the resin's 100 is a constant (round 14: in wt% every held row moved with the total).
// 'parts' | 'g' when every formula in view is such a run of one base, else ''.
let _asmPartsView = '', _asmPctOnly = 0;
function _asmPartsOf(records) {
  const fs = (records || []).flatMap(r => (r && r._formulas) || []);
  if (fs.length < 2) return '';
  const ds = new Map((db.doeDesigns || []).filter(Boolean).map(d => [d.id, d]));
  let key = null, kind = '';
  for (const f of fs) {
    const d = f && ds.get(f.doeDesignId), st = (d && d.settings) || {};
    if (!/^(parts|oils)$/.test(st.basis || '') || (f.composition || []).some(c => c && (c.formulationId || !(String(c.unit || '').trim() === 'g' || (typeof flMixRows === 'function' && !flMixRows(f.composition).includes(c)))))) return '';
    const k = st.basis + '|' + (st.baseFormulaId || d.id);
    if (key != null && k !== key) return '';
    key = k; kind = st.basis;
  }
  return kind === 'parts' ? 'parts' : 'g';
}
// The table shows amounts as written: Raw picked, or runs designed in parts (until you ask for %).
function _asmRawOn() {
  const a = (typeof db !== 'undefined' && db && db.assembler) || {};
  return !_asmPctOnly && (a.compositionDisplay === 'raw' || (!!_asmPartsView && !a.partsAsPct));
}
// The Designer's models and recipes are in wt% whatever the table shows.
function _asmPctVal(r, c) { _asmPctOnly++; try { return asmCellVal(r, c); } finally { _asmPctOnly--; } }
function _asmPctCols(A) { return ((A && A.numericCols) || []).map(c => c && c.pctLabel ? { ...c, label: c.pctLabel } : c); }

function _asmIngredientRawUnits(f) {
  const out = new Map();
  if (!f) return out;
  for (const c of (f.composition || [])) {
    if (!c || !c.ingredientId || c.formulationId) continue;
    const unit = (c.unit || '').trim();
    if (!unit) continue;
    if (!out.has(c.ingredientId)) out.set(c.ingredientId, new Set());
    out.get(c.ingredientId).add(unit);
  }
  return out;
}

function asmInit() {
  const firstInit = !db.assembler;
  if (firstInit) db.assembler = {};
  const a = db.assembler;
  a.filterFormulationIds ||= [];
  // Selection scope: a "Send to DOE" handoff from a table's multi-select sets
  // scopeGrain (the grain those rows live at) + scopeRowIds (their ids). The
  // matrix then shows ONLY those rows while at that grain. Cleared via the
  // toolbar chip. Distinct from filterFormulationIds (the by-formula sidebar).
  a.scopeRowIds          ||= [];
  a.scopeGrain           ||= '';
  a.hiddenCols           ||= [];
  a.cellOverrides        ||= {};
  a.customRows           ||= [];
  // First-init default: Formulation grain + "Composition + Tests" preset.
  // The textbook "DOE matrix" shape — one row per formula, factor columns
  // (composition) on one side, response columns (measured tests) on the other,
  // plus a single ID meta col to label rows. The most informative everyday
  // landing; empty columns auto-hide. Computed ƒx (theoretical) columns are left
  // OUT of the default — they're predictions, not measured data, and are one
  // click away via the preset dropdown ("Composition + Tests + ƒx") or "+ Computed".
  // Existing users keep their saved rowGrain / viewPreset / hiddenCols.
  a.rowGrain             ||= 'formulation';
  a.aggregation          ||= {};
  a.reduction            ||= {};
  a.pivoted              ||= {};
  if (a.viewPreset === undefined) {
    // Fresh matrix → the standard Composition + Tests view. An existing matrix
    // with saved columns but no stored preset → infer it from the columns, so
    // an unchanged "Composition + Tests" layout isn't mislabelled "Custom";
    // only genuinely-customised layouts fall back to 'custom'.
    //
    // "Untouched" guard: several seed paths (demo loader, backup import, the
    // db.js backfill, the empty-workspace default) PRE-CREATE db.assembler with
    // an empty hiddenCols and NO viewPreset. That makes firstInit false while the
    // matrix has never actually been configured — and _asmDetectPreset resolves
    // an empty hidden set to 'all', so the matrix wrongly lands on "All columns"
    // instead of the intended Composition + Tests default (the "snaps to All"
    // bug). Treat an empty hiddenCols the same as a fresh matrix and apply the
    // default; only INFER a preset once some columns are actually hidden.
    const untouched = !(a.hiddenCols && a.hiddenCols.length);
    if (firstInit || untouched) {
      a.viewPreset = 'id-comp-tests';
      a._needsPresetApply = true;
    } else {
      a.viewPreset = _asmDetectPreset(a) || 'custom';
    }
  }
  a.highlight            ||= {};
  if (a.zoom == null) a.zoom = 1.0;
  a.sortCol              ||= null;
  a.sortDir              ||= 'asc';
  a.savedViews           ||= [];   // [{ name, config }]
  a.computed             ||= [];   // [{ id, name, formula }]
  a.colWidths            ||= {};   // { [colKey]: px } — user-resized widths
  a.colOrder             ||= [];   // [colKey] — drag-reorder priority list
  a.pinnedCols           ||= [];   // [colKey] — sticky-left columns (left-to-right)
  a.matrixTab            ||= 'analyze';  // 'analyze' | 'generate' — top-of-page tab in DOE Matrix
  if (a.hideEmptyCols == null) a.hideEmptyCols = false;
  if (a.showDistributions == null) a.showDistributions = false;
  // "Use measured composition" toggle. When on, sample/test-grain rows
  // read each sample's canonical actualVariant (the as-prepared comp)
  // instead of the proposal formula's c.amount. Off by default so the
  // matrix continues to look like a "design intent" view unless the
  // user opts in.
  if (a.useMeasured == null) a.useMeasured = false;
  // Composition display mode for the table:
  //   'pct' (default) → flattened wt-% via _asmIngredientMap. Best for
  //                     analysis (regression, scatter, designer); cross-
  //                     batch comparable; sub-formula transparent.
  //   'raw'           → row.amount verbatim in the row's original unit
  //                     (g, mL, wt%, …). Lab-notebook style. Sub-formula
  //                     rows skipped (units can't be reconciled through
  //                     nesting). Mixed-unit cols become non-aggregatable.
  // The plots read the table as shown; the Designer, _asmFormulaValueForCol, _asmFormulaDistance and
  // _asmRangeColumnOptions always use % (_asmPctVal) —
  // statistics on dimensionless quantities are the only honest path.
  if (a.compositionDisplay == null) a.compositionDisplay = 'pct';
  // Batch-grain only: hide derived batches (parentBatchId set) and show
  // one row per origin / mixing event. Off by default so the matrix
  // continues to expose every batch — users opt in when the derived
  // rows are stacking inherited-composition duplicates and obscuring
  // the underlying recipe variance.
  if (a.batchOriginOnly == null) a.batchOriginOnly = false;
  // Restore analyze-workspace state (axes, view, designer config, etc.)
  // from the saved snapshot on first init after a page load.
  _asmRestoreAnalyzeStateOnce();
  return a;
}

// In-memory bulk-row selection (not persisted — clears on reload so
// you don't get surprised by a stale 30-row selection later).
let _asmSelectedRowIds = new Set();

// ---- Analyze workspace persistence -----------------------------------
// _asmAnalyze is a module-level let, so it survives view navigation
// within a session but resets on full page reload. The whitelist below
// captures the user-facing setup (axes, view tab, dark mode, designer
// targets, contour sliders, annotations, …) — everything that's the
// user's "what I configured", but excludes computed/derived fields
// (numericCols, _designerCache) and transient UI state (open,
// _annotPlacing). We snapshot on every render with a 300 ms debounce
// so slider drags don't pound localStorage, and restore once at the
// first asmInit call after a page load.
const _ASM_ANALYZE_PERSIST_KEYS = [
  // Common axes / view
  'view', 'xKey', 'yKey', 'zKey', 'colorKey', 'shapeKey', 'sizeKey',
  'linkOrderKey',
  // Scatter: trendline + axes ranges + display toggles
  'trendline', 'trendlinePerSeries', 'scatterCompareAll',
  'showLabels', 'labelOutliers',
  'xLog', 'yLog', 'xMin', 'xMax', 'yMin', 'yMax', 'hideGrid',
  'showCI', 'extendFit', 'dataEllipse', 'dataEllipsePerSeries',
  // Correlation heatmap
  'corrType', 'showCorrValues', 'showSig', 'hmShowList',
  'hmSort', 'corrAdjust', 'corrAlpha',
  // Presentation
  'darkPlot', 'colorBlindMode', 'fullScreen',
  // 3D surface
  'surfaceMode', 'surfaceFloorContours', 'surfaceResiduals', 'show3DLabels', 'cam',
  // Annotations (user-added text overlays — high value to keep)
  'annotations',
  // Designer
  'designerInputs', 'designerOutputs', 'designerModelType', 'designerSliders',
  'designerLOOCV', 'designerTargets', 'designerSearchCount', 'designerSurrogate', 'designerShowProfiles', 'designerProfileOutput',
  'designerMixture', 'designerMixtureTotal', 'designerMixtureAuto', 'designerMixtureTouched',
  'designerShowDiag', 'designerDiagOutput', 'designerShowTornado',
  'designerShowCoeffs', 'designerScoreType', 'designerParetoOnly', 'designerHealthCollapsed', 'designerNextRunsCollapsed', 'designerProgressCollapsed', 'designerAdvisorCollapsed', 'designerKappa',
  // Contour
  'contourXKey', 'contourYKey', 'contourZKey', 'contourModelType',
  'contourOthers', 'contourGrid', 'contourShowLines', 'contourShowPoints',
  'contourShowLabels', 'contourShowOptimum',
  'contourNumLevels',
  // Design Space
  'dsScope', 'dsMode', 'dsColorKey', 'dsProjectId', 'dsAxesBy', 'dsCollapsed', 'dsHideArrows', 'dsHidePropArrow', 'dsHidePassZone', 'dsPcAxes', 'dsAllProps', 'dsAllPropsIngNames',
];

// The subset that is how a PERSON likes to see these charts — display toggles,
// not an analysis's data choices (axis columns, ranges, notes, Designer
// targets stay device-local / in saved views). Synced per user for Pro as the
// view pref formlab_doe_analyze_prefs, like Stability's and the viz engine's
// chart settings, so Log / Grid lines / trendline / Design Space scope etc.
// follow the user to another device.
const _ASM_ANALYZE_SYNC_KEYS = [
  'trendline', 'trendlinePerSeries', 'scatterCompareAll', 'showLabels', 'labelOutliers',
  'xLog', 'yLog', 'hideGrid', 'showCI', 'extendFit', 'dataEllipse', 'dataEllipsePerSeries',
  'corrType', 'showCorrValues', 'showSig', 'hmShowList', 'hmSort', 'corrAdjust', 'corrAlpha',
  'darkPlot', 'colorBlindMode', 'fullScreen',
  'surfaceMode', 'surfaceFloorContours', 'surfaceResiduals', 'show3DLabels',
  'designerShowDiag', 'designerShowTornado', 'designerShowCoeffs', 'designerShowProfiles',
  'designerHealthCollapsed', 'designerNextRunsCollapsed', 'designerProgressCollapsed', 'designerAdvisorCollapsed',
  'contourGrid', 'contourShowLines', 'contourShowPoints', 'contourShowLabels', 'contourShowOptimum', 'contourNumLevels',
  'dsScope', 'dsMode', 'dsColorKey', 'dsProjectId', 'dsAxesBy', 'dsCollapsed', 'dsHideArrows', 'dsHidePropArrow', 'dsHidePassZone', 'dsPcAxes', 'dsAllProps', 'dsAllPropsIngNames',
];
const _ASM_ANALYZE_PREFS_KEY = 'formlab_doe_analyze_prefs';
function _asmApplySyncedAnalyzePrefs() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(_ASM_ANALYZE_PREFS_KEY) || 'null'); } catch (_) { p = null; }
  if (!p || typeof p !== 'object') return false;
  let changed = false;
  _ASM_ANALYZE_SYNC_KEYS.forEach(k => {
    if (p[k] === undefined) return;
    if (JSON.stringify(_asmAnalyze[k]) !== JSON.stringify(p[k])) { _asmAnalyze[k] = p[k]; changed = true; }
  });
  return changed;
}
// Another device's settings arrived (Pro pull): overlay them and repaint if open.
if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(() => {
  if (!_asmAnalyzeRestored) return;             // the first asmInit will read them
  if (_asmApplySyncedAnalyzePrefs() && _asmAnalyze.open && typeof _asmRenderAnalyze === 'function') _asmRenderAnalyze();
});

let _asmAnalyzePersistTimer = null;
function _asmPersistAnalyzeState() {
  // Debounced — collapses runs of mutations (slider drags, etc.) into
  // a single localStorage write 300ms after the last change.
  clearTimeout(_asmAnalyzePersistTimer);
  _asmAnalyzePersistTimer = setTimeout(() => {
    if (!db || !db.assembler) return;
    db.assembler.analyzeState = _asmAnalyzeSnapshot();
    try { saveDB(); } catch (_) {}
    // Per-user display settings → synced view pref (saveViewPref pushes only on change).
    try {
      const sync = {};
      _ASM_ANALYZE_SYNC_KEYS.forEach(k => { if (_asmAnalyze[k] !== undefined) sync[k] = _asmAnalyze[k]; });
      if (typeof saveViewPref === 'function') saveViewPref(_ASM_ANALYZE_PREFS_KEY, JSON.stringify(sync));
    } catch (_) {}
  }, 300);
}
// Plain-JSON copy of the configured Analyze state (Sets → arrays, objects
// deep-cloned so later edits don't bleed into the snapshot). `skip` drops keys,
// e.g. personal display prefs a saved view shouldn't carry.
function _asmAnalyzeSnapshot(skip) {
  const out = {};
  for (const k of _ASM_ANALYZE_PERSIST_KEYS) {
    if (skip && skip.includes(k)) continue;
    // A fallback to Correlation on open (asmOpenScatter) is not a choice: keep the tab it stood in for.
    const v = (k === 'view' && _asmAnalyze._viewFallbackFrom) ? _asmAnalyze._viewFallbackFrom : _asmAnalyze[k];
    if (v === undefined) continue;
    if (v instanceof Set) out[k] = [...v];
    else if (v && typeof v === 'object') {
      try { out[k] = JSON.parse(JSON.stringify(v)); } catch (_) { out[k] = v; }
    } else {
      out[k] = v;
    }
  }
  return out;
}
// Dark plots / colour-blind palette are how THIS person likes to look at
// charts, not part of an analysis, so saved views leave them alone.
const _ASM_VIEW_SKIP_ANALYZE = ['darkPlot', 'colorBlindMode', 'fullScreen'];   // how a person likes to see it, not part of a view

let _asmAnalyzeRestored = false;
function _asmRestoreAnalyzeStateOnce() {
  // Only restore once per page load — subsequent asmInit calls are
  // no-ops so user changes during the session are never clobbered.
  if (_asmAnalyzeRestored) return;
  _asmAnalyzeRestored = true;
  const s = db?.assembler?.analyzeState;
  if (s && typeof s === 'object') {
    for (const k of _ASM_ANALYZE_PERSIST_KEYS) {
      if (s[k] !== undefined) _asmAnalyze[k] = s[k];
    }
  }
  // The synced per-user display settings win: on this device they're written
  // together with analyzeState, and a pull only ever makes them newer.
  _asmApplySyncedAnalyzePrefs();
  // Do NOT apply the dark-plot body class here on state restore — the
  // analyzer overlay isn't open at this point, so applying it would bleed
  // body.asm-darkplots into ordinary views. The class is applied in
  // _asmRenderAnalyze (open) and removed in asmCloseAnalyze; we clear any
  // stale class here in case a prior session/HMR left it on.
  document.body.classList.remove('asm-darkplots');
}
function asmRowSelect(rowId, on) {
  if (on) _asmSelectedRowIds.add(rowId); else _asmSelectedRowIds.delete(rowId);
  // Update floating bar + checkbox-all state without full re-render
  _asmUpdateBulkBar();
}
function asmRowSelectAll(on) {
  _asmSelectedRowIds.clear();
  if (on && Array.isArray(_asmState?.rows)) {
    _asmState.rows.forEach(r => {
      // Formulation / sample / test / custom rows all support bulk delete;
      // duplicate is formulation-only but the row is still selectable.
      if (_asmRowIsSelectable(r)) _asmSelectedRowIds.add(r._rowId);
    });
  }
  renderDoeMatrix();
}

// Single source of truth for "is this row selectable for bulk actions"
// — used by both the per-row checkbox renderer and the select-all logic.
function _asmRowIsSelectable(r) {
  return r && (r._type === 'formulation' || r._type === 'custom' || r._type === 'sample' || r._type === 'test');
}
function asmRowSelectionClear() {
  _asmSelectedRowIds.clear();
  renderDoeMatrix();
}
// Narrow the matrix from the selection bar. Never deletes anything: these only
// change what the matrix SHOWS, through the two scoping mechanisms it already
// has, so each is undone where that scope is shown.
//   Formula rows → the Filter by Formula selection (filter chip reads "N
//   formulas"; the modal shows what is out). The filter is per FORMULA, so
//   using it for batch/sample/test rows would hide a formula's other rows too.
//   Other grains → the row scope "Send to DOE" uses (✕ chip clears it).
// sync-exempt: writes db.assembler (device-local analysis-view state, not synced).
function asmKeepOnlySelected() { _asmNarrowToSelection('keep'); }
// sync-exempt: writes db.assembler (device-local analysis-view state, not synced).
function asmRemoveSelected()   { _asmNarrowToSelection('remove'); }
function _asmNarrowToSelection(mode) {
  const asm = asmInit();
  const grain = asm.rowGrain || 'formulation';
  const shown = (Array.isArray(_asmState?.rows) ? _asmState.rows : []).map(r => r._rowId);
  const picked = shown.filter(id => _asmSelectedRowIds.has(id));
  if (!picked.length) { toast(flMsg('ui.asm.sel_not_in_view', null, "Selected rows are not in the current matrix view.")); return; }
  const pickSet = new Set(picked);
  // Remove subtracts from everything the current scope ALLOWS, not from what is
  // on screen, so rows hidden for other reasons (hide-empty, search) aren't
  // locked out along with the ones picked.
  let allowed;
  if (grain === 'formulation') {
    allowed = (asm.filterFormulationIds || []).length ? asm.filterFormulationIds.slice() : db.formulations.map(f => f.id);
  } else {
    allowed = _asmScope(buildAsmRecords(grain), grain).map(r => r._rowId);
  }
  // The formula filter works on formulas: an earlier recipe's row stands for its formula.
  const keep = mode === 'keep' ? [...new Set(grain === 'formulation' ? picked.map(_asmRowEntityId) : picked)] : allowed.filter(id => !pickSet.has(id));
  if (!keep.length) { toast(flMsg('ui.asm.hide_all_warn', null, "That would hide every row — use Keep only these, or clear the selection.")); return; }
  const n = picked.length, rowsWord = n === 1 ? 'row' : 'rows';
  if (grain === 'formulation') {
    asm.filterFormulationIds = keep.slice();
    saveDB();
    toast(mode === 'keep'
      ? flMsg('ui.asm.keep_formula_toast', { n }, `Showing only the ${n} selected formula${n === 1 ? '' : 's'}. Filter by Formula shows all of them again.`)
      : flMsg('ui.asm.remove_formula_toast', { n }, `Removed ${n} formula${n === 1 ? '' : 's'} from the matrix (nothing deleted). Filter by Formula brings ${n === 1 ? 'it' : 'them'} back.`));
  } else {
    asm.scopeGrain = grain;
    asm.scopeRowIds = keep.slice();
    asm.scopeFrom = 'picked';
    saveDB();
    toast(mode === 'keep'
      ? flMsg('ui.asm.keep_rows_toast', { n, rowsWord, shown: keep.length }, `Showing only the ${n} selected ${rowsWord}. The ✕ on the "${keep.length} shown" chip shows all again.`)
      : flMsg('ui.asm.remove_rows_toast', { n, rowsWord, shown: keep.length }, `Removed ${n} ${rowsWord} from the matrix (nothing deleted). The ✕ on the "${keep.length} shown" chip brings ${n === 1 ? 'it' : 'them'} back.`));
  }
  _asmSelectedRowIds.clear();
  renderDoeMatrix();
}
// asmRowBulkDelete / asmRowBulkDuplicate removed 2026-05-30 — see the
// comment on the floating bulk-bar HTML for rationale. Selection is now
// a read/export gesture only; deletes belong on the entity list views.

// "Ask AI" button for the selection bar — Pro-gated (ai.analysis).
function _asmAskAiBtnHtml() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) {
    return `<button class="btn btn-ai btn-sm" onclick="proUpsell('ai.analysis')" data-tip="AI summary of the selected rows is a Pro feature">${flMsg('ui.ai.ask', null, "Ask AI")} <span class="fl-pro" aria-hidden="true"></span></button>`;
  }
  return `<button class="btn btn-ai btn-sm" onclick="asmAskAI()" data-tip="Summarize the selected rows: differences, trade-offs, next steps.">${flMsg('ui.ai.ask_prompt', null, "✦ Ask AI")}</button>`;
}

// Summarise the selected DOE-Matrix rows with the AI assistant. High-intent: the
// user has explicitly selected rows in an analysis view. Scopes the prompt to
// the selection (falls back to all rendered rows if fewer than 2 are checked).
function asmAskAI() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) { if (typeof proUpsell === 'function') proUpsell('ai.analysis'); return; }
  const rows = (_asmState && _asmState.rows) || [];
  let sel = rows.filter(r => _asmSelectedRowIds.has(r._rowId));
  let scope = `${sel.length} selected`;
  if (sel.length < 2) { sel = rows.slice(0, 60); scope = `all ${sel.length} rows shown`; }
  if (sel.length < 2) { if (typeof toast === 'function') toast(flMsg('ui.asm.ai_need_rows', null, "Need at least 2 rows to ask AI.")); return; }
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast(flMsg('ui.find.set_ai_key', null, "Set an AI key first. Open the AI assistant and click the settings icon."));
    return;
  }
  const grain = (asmInit().rowGrain) || 'formulation';
  const noun = grain === 'formulation' ? 'formulas' : grain === 'batch' ? 'batches' : grain === 'sample' ? 'samples' : grain === 'test' ? 'test reports' : grain === 'lineageRoot' ? 'lineage roots' : 'rows';
  const labelCol = _asmCols.metaCols && _asmCols.metaCols[0] && _asmCols.metaCols[0].key;
  const label = (r) => (labelCol && r._meta && r._meta[labelCol] != null)
    ? String(r._meta[labelCol]).replace(/<[^>]*>/g, '').trim() : (r._rowId || '?');
  const respCols = (_asmState.visibleCols || [])
    .filter(c => c.key.startsWith('param:') || c.key.startsWith('theo:') || c.key === 'cost:perkg')
    .map(c => c.label).slice(0, 12);
  const list = sel.slice(0, 25).map(label).filter(Boolean).join(', ');
  const more = sel.length > 25 ? ` (+${sel.length - 25} more)` : '';
  const prompt = `In TTLab's DOE Matrix I'm comparing ${sel.length} ${noun} (${scope}): ${list}${more}. ` +
    (respCols.length ? `Focus on these responses/parameters where relevant: ${respCols.join(', ')}. ` : '') +
    `Summarize the key differences in composition and responses, which stand out (best / worst / out of spec), any correlations or trade-offs, and what I should investigate next. The Current screen section describes the matrix; look up the records you need, and keep it concise.`;
  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast(flMsg('ui.find.ai_unavailable', null, "AI assistant unavailable.")); return; }
    inp.value = prompt;
    if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
  }));
}

// Live-update the floating bulk-action bar without full re-render.
function _asmUpdateBulkBar() {
  const bar = document.getElementById('asm-bulk-bar');
  const n = _asmSelectedRowIds.size;
  if (!bar) return;
  if (n === 0) { bar.style.display = 'none'; return; }
  bar.style.display = '';
  const countEl = bar.querySelector('.asm-bulk-count');
  if (countEl) countEl.textContent = String(n);
}

// ---- Column reorder + pin ----
// Apply the saved colOrder + pinnedCols to a list of visible columns.
// Pinned cols come first (in pin order); the remainder follows colOrder
// where defined, then the original order. Stable for cols not in
// colOrder so newly-added columns stay near their natural slot.
function _asmApplyColOrder(visibleCols) {
  const asm = db.assembler || {};
  const pinned = (asm.pinnedCols || []).filter(k => visibleCols.some(c => c.key === k));
  const order  = asm.colOrder || [];
  const pinnedSet = new Set(pinned);
  const orderIdx = new Map(order.map((k, i) => [k, i]));
  const pinnedCols = pinned.map(k => visibleCols.find(c => c.key === k)).filter(Boolean);
  const others = visibleCols.filter(c => !pinnedSet.has(c.key)).slice();
  others.sort((a, b) => {
    const ai = orderIdx.has(a.key) ? orderIdx.get(a.key) : 1e9;
    const bi = orderIdx.has(b.key) ? orderIdx.get(b.key) : 1e9;
    return ai - bi;
  });
  return [...pinnedCols, ...others];
}

function asmTogglePinCol(colKey) {
  const asm = asmInit();
  const arr = asm.pinnedCols || [];
  if (arr.includes(colKey)) {
    asm.pinnedCols = arr.filter(k => k !== colKey);
  } else {
    asm.pinnedCols = [...arr, colKey];
  }
  saveDB();
  _asmRenderPreservingScroll();
}

// HTML5 drag-and-drop handlers for column reorder. We update
// asm.colOrder so future renders reflect the new layout.
let _asmDragColKey = null;
// A header is draggable (column reorder), and the browser turns ANY press that
// moves a few px into a drag — which swallows the click, so a slightly wobbly
// click on the label never reached asmToggleSort ("Formula can't be sorted").
// Track the press origin + last pointer position through the drag; on dragend,
// if nothing was reordered and the pointer barely moved, treat it as the click
// it was meant to be.
let _asmDragStartXY = null, _asmDragLastXY = null, _asmDragOnLabel = false, _asmColReordered = false;
function asmColDragStart(e, colKey) {
  _asmDragColKey = colKey;
  _asmDragStartXY = { x: e.clientX, y: e.clientY };
  _asmDragLastXY = null;
  // dragstart's target is the draggable <th> itself, so resolve what's actually
  // under the pointer to know whether the press began on the sort label.
  const under = (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) ? document.elementFromPoint(e.clientX, e.clientY) : null;
  _asmDragOnLabel = !!(under && under.closest && under.closest('[onclick^="asmToggleSort"]'));
  _asmColReordered = false;
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', colKey); } catch (_) {}
  // Slight visual cue
  e.currentTarget.style.opacity = '0.55';
}
function asmColDragOver(e) {
  if (!_asmDragColKey) return;
  _asmDragLastXY = { x: e.clientX, y: e.clientY };   // dragend's own coords are 0 in some browsers
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  e.currentTarget.style.outline = '2px dashed var(--primary)';
  e.currentTarget.style.outlineOffset = '-2px';
}
function asmColDragLeave(e) {
  e.currentTarget.style.outline = '';
  e.currentTarget.style.outlineOffset = '';
}
function asmColDrop(e, targetKey) {
  e.preventDefault();
  e.currentTarget.style.outline = '';
  if (!_asmDragColKey || _asmDragColKey === targetKey) { _asmDragColKey = null; return; }
  const asm = asmInit();
  // Rebuild colOrder from the current visible cols, then move the
  // dragged key to the slot just before the target key.
  const allKeys = (_asmState?.visibleCols || []).map(c => c.key);
  const order = (asm.colOrder?.length ? asm.colOrder : allKeys).filter(k => allKeys.includes(k));
  // Make sure every visible key is present in `order` so we have a
  // stable basis even if colOrder was previously partial.
  allKeys.forEach(k => { if (!order.includes(k)) order.push(k); });
  const from = order.indexOf(_asmDragColKey);
  const to   = order.indexOf(targetKey);
  if (from < 0 || to < 0) { _asmDragColKey = null; return; }
  order.splice(from, 1);
  order.splice(order.indexOf(targetKey), 0, _asmDragColKey);
  asm.colOrder = order;
  _asmDragColKey = null;
  _asmColReordered = true;
  saveDB();
  _asmRenderPreservingScroll();
}
function asmColDragEnd(e, colKey) {
  e.currentTarget.style.opacity = '';
  _asmDragColKey = null;
  const start = _asmDragStartXY, last = _asmDragLastXY || ((e.clientX || e.clientY) ? { x: e.clientX, y: e.clientY } : null);
  _asmDragStartXY = _asmDragLastXY = null;
  if (_asmColReordered || !_asmDragOnLabel || !start || !last) return;
  const moved = Math.hypot(last.x - start.x, last.y - start.y);
  if (moved < 8 && colKey) asmToggleSort(colKey);   // a wobbly click, not a reorder
}

function toggleAsmHideEmpty() {
  const asm = asmInit();
  asm.hideEmptyCols = !asm.hideEmptyCols;
  saveDB();
  _asmRenderPreservingScroll();
}

// Flip "Use measured composition" — when on, sample/test-grain rows
// pull each sample's canonical actualVariant for composition cells
// (falling back to the proposal formula when no actual is logged).
function toggleAsmUseMeasured() {
  const asm = asmInit();
  asm.useMeasured = !asm.useMeasured;
  saveDB();
  _asmRenderPreservingScroll();
}

// Cycle composition display mode: pct → raw → pct.
function toggleAsmCompositionDisplay() {
  const asm = asmInit();
  const raw = _asmRawOn();
  if (_asmPartsView) asm.partsAsPct = raw;
  if (raw || !_asmPartsView) asm.compositionDisplay = raw ? 'pct' : 'raw';
  saveDB();
  _asmRenderPreservingScroll();
}

// Flip "Origin batches only" — when on, the batch grain hides any
// batch with a parent (derived batches). Useful when lineage chains
// stack identical inherited-composition rows and obscure the per-recipe
// signal you actually want to compare.
function toggleAsmBatchOriginOnly() {
  const asm = asmInit();
  asm.batchOriginOnly = !asm.batchOriginOnly;
  saveDB();
  _asmRenderPreservingScroll();
}

function toggleAsmDistributions() {
  const asm = asmInit();
  asm.showDistributions = !asm.showDistributions;
  saveDB();
  _asmRenderPreservingScroll();
}

// Toggle the "off-target only" filter (planned-vs-actual). On = keep rows
// drifting ≥2 wt-% from the proposal; off = clear. The 2% default pairs with
// the sortable "Δ vs plan %" column for finer manual control.
function toggleAsmDeviationFilter() {
  const asm = asmInit();
  asm.deviationFilter = (parseFloat(asm.deviationFilter) >= 0) ? null : 2;
  saveDB();
  _asmRenderPreservingScroll();
}

// ---- Aggregation + reduction ----

const _ASM_AGG_FNS = ['mean','latest','median','min','max','std','count','first','last','values'];
const _ASM_RED_TS  = ['peak','initial','final','auc'];
const _ASM_RED_DIST= ['D50','D90','peak-bin','mean-bins'];

// A parameter column split by run condition (see the column builder) reads
// only the readings taken under ITS condition; an unsplit column reads all.
// The test report a measurement object belongs to (matrix rows carry bare
// measurements). Built once per build and only when a condition tie needs the
// panel's declared default.
let _asmTestOfMap = null, _asmTestOfArr = null, _asmTestOfLen = -1;
function _asmTestOf(m) {
  const arr = (typeof db !== 'undefined' && db) ? (db.testResults || []) : [];
  // Rebuilt when the array is replaced or grows/shrinks; a miss (a measurement
  // added to an existing report) also rebuilds once before giving up.
  if (!_asmTestOfMap || _asmTestOfArr !== arr || _asmTestOfLen !== arr.length || !_asmTestOfMap.has(m)) {
    _asmTestOfMap = new Map(); _asmTestOfArr = arr; _asmTestOfLen = arr.length;
    arr.forEach(t => (t.measurements || []).forEach(x => _asmTestOfMap.set(x, t)));
  }
  return _asmTestOfMap.get(m) || null;
}

function _asmCondFilter(meas, col) {
  if (!col || col.condKey == null || typeof flReadingCondKey !== 'function') return meas;
  return meas.filter(m => flReadingCondKey(m, _asmTestOf(m)) === col.condKey);
}
// The latest day of these readings (one parameter, one condition) is words, not a number → { label, day, … }, else null.
function _asmWordsOf(meas) {
  if (typeof flArmWords !== 'function' || !meas.some(m => flMeasType(m) === 'categorical')) return null;
  const w = [...flArmWords(meas.map(m => ({ m, t: _asmTestOf(m) }))).values()];
  return w.length === 1 && w[0].last ? w[0] : null;
}

function _asmDefaultAgg(col) {
  if (col.key.startsWith('ing:')) return 'first';   // composition is fixed
  if (col.key.startsWith('meta:')) return 'first';
  // param columns: numeric → mean, string → first
  if (col.numericLike === false) return 'first';
  return col.series ? 'latest' : 'mean';
}
// One sample tested on three or more days over two weeks or longer is followed over time (a soap's cure weeks, a
// stability pull): the mean of its weeks is no property of it, so the cell reads the latest day (dogfood 25 Dec:
// hardness showed 54, the mean of weeks 1 to 4, for a bar at 66). A retest is not a time point.
function _asmIsSeries(meas) {
  const by = new Map();
  meas.forEach(m => {
    const t = _asmTestOf(m), d = t && !t.retestOf ? Date.parse(String(t.testDate || '').slice(0, 10)) : NaN;
    if (!Number.isFinite(d) || !t.sampleId) return;
    if (!by.has(t.sampleId)) by.set(t.sampleId, new Set());
    by.get(t.sampleId).add(d);
  });
  return [...by.values()].some(s => s.size >= 3 && Math.max(...s) - Math.min(...s) >= 14 * 86400000);
}
// The readings of the latest test day.
function _asmLatestDay(list, dayOf) {
  const days = list.map(x => String(dayOf(x) || '').slice(0, 10)), top = days.reduce((a, b) => (b > a ? b : a), '');
  return list.filter((_, i) => days[i] === top);
}

function _asmDefaultReduction(col, sampleMeasurement) {
  const t = sampleMeasurement?.type;
  // 'final', as on every other surface (Compare, Stability, Find by Results,
  // Test Analytics, reports): until 12v the DOE Matrix alone defaulted to
  // 'peak', so the same curve was two different numbers. Peak stays a choice.
  if (t === 'time_series') return 'final';
  if (t === 'distribution') return 'D50';
  return null;
}

function _toFiniteNum(x) {
  if (x === null || x === undefined || x === '') return null;
  const n = parseFloat(x);
  return Number.isFinite(n) ? n : null;
}

function _asmReduce(m, fn) {
  if (!m) return '';
  // time series. Reduce over the per-timestamp AGGREGATE (mean of any replicate
  // readings at each t), sorted by t — so point replicates (Reading B) collapse
  // correctly and 'final' means "latest time", not "last row entered". A strict
  // no-op for a series with no duplicate t entered in order.
  if (m.type === 'time_series' && Array.isArray(m.points) && m.points.length) {
    const agg = (typeof _tsAggregateByT === 'function') ? _tsAggregateByT(m.points) : null;
    if (agg && agg.length) {
      const means = agg.map(g => g.mean);
      if (fn === 'initial') return means[0];
      if (fn === 'final')   return means[means.length - 1];
      if (fn === 'auc') {
        let s = 0;
        for (let i = 1; i < agg.length; i++) s += (agg[i].t - agg[i-1].t) * (agg[i-1].mean + agg[i].mean) / 2;
        return s;
      }
      return Math.max(...means); // peak (default)
    }
    // Fallback (helper unavailable): original raw-order reduction.
    const vals = m.points.map(p => _toFiniteNum(p.value)).filter(v => v !== null);
    if (!vals.length) return '';
    if (fn === 'initial') return vals[0];
    if (fn === 'final')   return vals[vals.length - 1];
    if (fn === 'auc') {
      let s = 0;
      for (let i = 1; i < m.points.length; i++) {
        const x0 = _toFiniteNum(m.points[i-1].t), x1 = _toFiniteNum(m.points[i].t);
        const y0 = _toFiniteNum(m.points[i-1].value), y1 = _toFiniteNum(m.points[i].value);
        if (x0 !== null && x1 !== null && y0 !== null && y1 !== null) s += (x1 - x0) * (y0 + y1) / 2;
      }
      return s;
    }
    return Math.max(...vals); // peak (default)
  }
  // distribution
  if (m.type === 'distribution' && Array.isArray(m.bins) && m.bins.length) {
    const labelMatch = (want) => m.bins.find(b => (b.label || '').toUpperCase().replace(/\s/g,'') === want);
    if (fn === 'D50') return _toFiniteNum(labelMatch('D50')?.value) ?? '';
    if (fn === 'D90') return _toFiniteNum(labelMatch('D90')?.value) ?? '';
    const vals = m.bins.map(b => _toFiniteNum(b.value)).filter(v => v !== null);
    if (!vals.length) return '';
    if (fn === 'peak-bin') return Math.max(...vals);
    if (fn === 'mean-bins') return vals.reduce((a,b) => a+b, 0) / vals.length;
    return _toFiniteNum(labelMatch('D50')?.value) ?? vals[Math.floor(vals.length/2)];
  }
  // ordinal: its 1-based position on its own scale (flMeasNum, 12v). It was
  // indexOf — 0-based, and -1 for a blank or off-scale label, which is a
  // number, so it survived the blank filter and pulled every mean down.
  if (m.type === 'ordinal') {
    const r = (typeof flMeasNum === 'function') ? flMeasNum(m, { ordinal: 'rank' }) : { value: NaN };
    return Number.isFinite(r.value) ? r.value : '';
  }
  // scalar / categorical: value as-is
  return m.value ?? '';
}

// A ranked-scale column (13r): its cells are positions on the scale, so Mean
// and Median both give the LOWER-median grade — a real grade, Stability's rule;
// an averaged rank (3.5 between two grades) is not one.
const _asmIsOrdCol = (col) => !!(col && Array.isArray(col.measTypes) && col.measTypes.length && col.measTypes.every(t => t === 'ordinal'));
function _asmAggregate(rawValues, fn, ordinal) {
  const raw = rawValues.filter(v => v !== null && v !== undefined && v !== '');
  if (ordinal && (fn === 'mean' || fn === 'latest' || fn === 'median' || !fn)) {
    const so = raw.map(_toFiniteNum).filter(v => v !== null).sort((a, b) => a - b);
    return so.length ? _asmFmtNum(so[Math.floor((so.length - 1) / 2)]) : '';
  }
  if (!raw.length) return '';
  if (fn === 'count') return raw.length;
  if (fn === 'first') return String(raw[0]);
  if (fn === 'last')  return String(raw[raw.length - 1]);
  if (fn === 'values') return [...new Set(raw.map(String))].join(', ');
  const nums = raw.map(_toFiniteNum).filter(v => v !== null);
  if (!nums.length) return fn === 'first' ? String(raw[0]) : '';
  if (fn === 'min') return _asmFmtNum(Math.min(...nums));
  if (fn === 'max') return _asmFmtNum(Math.max(...nums));
  if (fn === 'std') {
    if (nums.length < 2) return '';
    const m = nums.reduce((a,b) => a+b, 0) / nums.length;
    const v = nums.reduce((s,x) => s + (x-m)*(x-m), 0) / (nums.length - 1);
    return _asmFmtNum(Math.sqrt(v));
  }
  if (fn === 'median') {
    const s = [...nums].sort((a,b) => a-b);
    const mid = Math.floor(s.length / 2);
    return _asmFmtNum(s.length % 2 ? s[mid] : (s[mid-1] + s[mid]) / 2);
  }
  // mean (default)
  return _asmFmtNum(nums.reduce((a,b) => a+b, 0) / nums.length);
}

function _asmFmtNum(n) {
  if (!Number.isFinite(n)) return '';
  if (Number.isInteger(n)) return String(n);
  const abs = Math.abs(n);
  if (abs >= 100) return n.toFixed(1);
  if (abs >= 10)  return n.toFixed(2);
  if (abs >= 1)   return n.toFixed(3);
  return n.toFixed(4);
}

// ---- Build columns + records based on the active grain ----

// Where a matrix ROW's process-factor values live. Process conditions belong at
// the BATCH grain (same recipe made differently = a new batch) — so a batch row
// stores them on the batch (`processFactors`); a formula row stores them on the
// formula (`factorValues`). Both are self-describing [{id,name,unit,value}] arrays.
// Other grains (sample/test/lineage) don't host factor columns (see buildAsmCols).
function _asmFactorHost(record) {
  if (record && record._batch) return { entity: record._batch, field: 'processFactors', kind: 'batch' };
  const f = record && (record._formulas || [])[0];
  if (f) return { entity: f, field: 'factorValues', kind: 'formulation' };
  return null;
}
function _asmFactorFieldForGrain(grain) { return grain === 'batch' ? 'processFactors' : 'factorValues'; }

// Process-factor column definitions for the current matrix + grain: the union of
// factors recorded on the in-scope rows (from the grain's host field) plus any
// in-memory draft added at THIS grain (a column just added, not yet filled).
// De-duped by id; recorded factors win the name/unit (drafts only fill a gap).
function _asmFactorDefs(records, grain) {
  const byId = new Map();
  (records || []).forEach(rec => {
    const host = _asmFactorHost(rec);
    const arr = host && host.entity && host.entity[host.field];
    (arr || []).forEach(fv => {
      if (fv && fv.id && !byId.has(fv.id)) byId.set(fv.id, { id: fv.id, name: fv.name || fv.id, unit: fv.unit || '' });
    });
  });
  (_asmDraftFactors || []).forEach(d => {
    if (d && d.id && !byId.has(d.id) && (!d.grain || d.grain === grain)) byId.set(d.id, { id: d.id, name: d.name || d.id, unit: d.unit || '' });
  });
  return [...byId.values()];
}

function buildAsmCols(records, grain) {
  const metaCols = grain === 'formulation' ? [
    { key: 'meta:formulationName', label: 'Formula' },
    { key: 'meta:projectName',     label: 'Project' },
    { key: 'meta:formulaType',     label: 'Type' },
    { key: 'meta:formulaVersion',  label: 'Version' },
    { key: 'meta:doeFactor',       label: 'DOE Factor' },
    { key: 'meta:doeValue',        label: 'DOE Value' },
    { key: 'meta:runCount',        label: 'Runs', numericLike: true },
  ] : grain === 'batch' ? [
    { key: 'meta:batchId',         label: 'Batch ID' },
    { key: 'meta:parentBatchId',   label: 'Derived From' },
    { key: 'meta:process',         label: 'Process' },
    { key: 'meta:formulationName', label: 'Formula' },
    { key: 'meta:projectName',     label: 'Project' },
    { key: 'meta:status',          label: 'Status' },
    { key: 'meta:preparedDate',    label: 'Prepared Date' },
    { key: 'meta:preparedBy',      label: 'Prepared By' },
    { key: 'meta:sampleCount',     label: 'Samples', numericLike: true },
    { key: 'meta:runCount',        label: 'Test Runs', numericLike: true },
    { key: 'meta:deviation',       label: flMsg('ui.asm.dev_lbl_batch', null, "Δ vs plan %"), numericLike: true },
  ] : grain === 'lineageRoot' ? [
    { key: 'meta:rootBatchId',     label: 'Root Batch' },
    { key: 'meta:formulationName', label: 'Formula' },
    { key: 'meta:projectName',     label: 'Project' },
    { key: 'meta:preparedDate',    label: 'Prepared Date' },
    { key: 'meta:preparedBy',      label: 'Prepared By' },
    { key: 'meta:descendantCount', label: 'Derived', numericLike: true },
    { key: 'meta:maxDepth',        label: 'Tree Depth', numericLike: true },
    { key: 'meta:sampleCount',     label: 'Samples (all)', numericLike: true },
    { key: 'meta:runCount',        label: 'Test Runs (all)', numericLike: true },
    { key: 'meta:deviation',       label: flMsg('ui.asm.dev_lbl_lineage', null, "Δ vs plan %"), numericLike: true },
  ] : grain === 'test' ? [
    { key: 'meta:testId',          label: 'Test ID' },
    { key: 'meta:reportName',      label: 'Report' },
    { key: 'meta:sampleId',        label: 'Sample' },
    { key: 'meta:formulationName', label: 'Formula' },
    { key: 'meta:testDate',        label: 'Date' },
    { key: 'meta:performedBy',     label: 'Performed By' },
    { key: 'meta:lab',             label: 'Lab' },
    { key: 'meta:deviation',       label: flMsg('ui.asm.dev_lbl_test', null, "Δ vs plan %"), numericLike: true },
  ] : [
    { key: 'meta:sampleId',        label: 'Sample ID' },
    { key: 'meta:formulationName', label: 'Formula' },
    { key: 'meta:batchId',         label: 'Batch' },
    { key: 'meta:preparedDate',    label: 'Prepared Date' },
    { key: 'meta:status',          label: 'Status' },
    { key: 'meta:deviation',       label: flMsg('ui.asm.dev_lbl_sample', null, "Δ vs plan %"), numericLike: true },
  ];

  // Ingredient cols: all ingredients used in any formula touched by the records.
  // In pct mode (default), sub-formula rows are expanded transparently to
  // their leaf ingredients via _asmIngredientMap so the matrix shows the
  // actual chemistry. In raw mode, sub-formula rows are skipped (units
  // can't be reconciled through nesting) and only top-level ingredient
  // rows contribute. _asmEffectiveFormulas swaps in measured comp when
  // "Use measured composition" is on.
  _asmPartsView = _asmPartsOf(records);
  const rawMode = _asmRawOn();
  const ingMap = new Map();         // id <span class="fl-ar fl-ar-e"></span> name
  const ingUnits = new Map();        // id <span class="fl-ar fl-ar-e"></span> Set<unit> across all rows seen
  records.forEach(rec => {
    _asmEffectiveFormulas(rec).forEach(f => {
      const sourceMap = rawMode ? _asmIngredientRawMap(f) : _asmIngredientMapCached(f);
      for (const ingId of sourceMap.keys()) {
        if (!ingMap.has(ingId)) {
          const ing = db.ingredients.find(x => x.id === ingId);
          ingMap.set(ingId, ing ? ing.name : ingId);
        }
      }
      if (rawMode) {
        const uMap = _asmIngredientRawUnits(f);
        for (const [id, units] of uMap) {
          if (!ingUnits.has(id)) ingUnits.set(id, new Set());
          for (const u of units) ingUnits.get(id).add(u);
        }
      }
    });
  });
  const ingCols = [...ingMap.entries()].map(([id, name]) => {
    let label;
    if (rawMode) {
      const units = [...(ingUnits.get(id) || [])];
      // Uniform unit → "Ingredient (g)"; mixed → "Ingredient (mixed units)"
      // so the user is never silently misled into thinking values are
      // comparable when they aren't.
      if (_asmPartsView) label = `${name} (${_asmPartsView})`;
      else if (units.length === 1) label = `${name} (${units[0]})`;
      else if (units.length > 1) label = `${name} (mixed: ${units.join(', ')})`;
      else label = name;
    } else {
      label = name + ' (%)';
    }
    return { key: 'ing:' + id, label, type: 'ingredient', ingId: id, numericLike: true, ...(rawMode ? { pctLabel: name + ' (%)' } : {}) };
  });

  // Param cols: every distinct parameter encountered across all records' measurements
  const paramMap = new Map();
  records.forEach(rec => {
    (rec._measurements || []).forEach(m => {
      if (!m.parameter) return;
      const existing = paramMap.get(m.parameter);
      const ck = typeof flReadingCondKey === 'function' ? flReadingCondKey(m, _asmTestOf(m)) : '';
      const isText = m.valueType === 'Categorical' || m.type === 'categorical';
      if (!existing) {
        paramMap.set(m.parameter, {
          unit: m.unit || '',
          types: new Set([m.type || 'scalar']),
          numericLike: !isText,
          sample: m,  // remember one for default-reduction
          conds: new Map([[ck, m]]),   // run condition -> a measurement (for its label)
          condN: new Map([[ck, 1]]),   // run condition -> readings, to pick the base arm
        });
      } else {
        existing.types.add(m.type || 'scalar');
        // Any number makes the column numeric, as in Find by Results and Stability. It was the other way round, and
        // one "separated" took Viscosity out of the heatmap, the plots, and the Designer (24 Dec).
        if (!isText && !existing.numericLike) { existing.numericLike = true; existing.sample = m; }
        if (m.unit && !existing.unit) existing.unit = m.unit;
        if (!existing.conds.has(ck)) existing.conds.set(ck, m);
        existing.condN.set(ck, (existing.condN.get(ck) || 0) + 1);
      }
    });
  });
  const asm = asmInit();
  const pivoted = asm.pivoted || {};
  // Max run count across all records (only meaningful at formulation grain;
  // at other grains each record has at most 1 effective run, so pivot is a no-op).
  const maxRuns = grain === 'formulation'
    ? Math.max(1, ...records.map(r => (r._runs || []).length))
    : 1;

  // Test-parameter columns in the same order as Compare (13h): grouped by
  // measurement type — numbers, curves, distributions, ranked scales, text —
  // and in the test panel's order within a group, not the order the first
  // report met happened to list them (filtering or a grain switch reshuffled
  // that). A column dragged or pinned still wins (_asmApplyColOrder).
  const paramNames = (() => {
    if (typeof flParamGroupsOf !== 'function') return [...paramMap.keys()];
    const testOf = new Map();
    (db.testResults || []).forEach(t => (t.measurements || []).forEach(x => testOf.set(x, t)));
    const pairs = [];
    records.forEach(rec => (rec._measurements || []).forEach(m => { if (m && m.parameter) pairs.push({ m, t: testOf.get(m) || null }); }));
    const ordered = flParamGroupsOf(pairs).flatMap(g => g.params);
    // Names are trimmed there; the map keys are as recorded.
    const byTrim = new Map([...paramMap.keys()].map(k => [String(k).trim(), k]));
    const out = ordered.map(p => byTrim.get(p)).filter(k => k != null && paramMap.has(k));
    return [...out, ...[...paramMap.keys()].filter(k => !out.includes(k))];
  })();
  const paramCols = [];
  for (const param of paramNames) {
    const info = paramMap.get(param);
    const baseKey = 'param:' + param;
    const baseLabel = withUnit(param, info.unit);
    const baseCol = {
      type: 'parameter',
      param,
      measTypes: [...info.types],
      numericLike: info.numericLike,
      sampleMeasurement: info.sample,
    };
    // Followed over time in at least half the rows that have it: the column's default is the latest day.
    const per = info.numericLike ? records.map(r => (r._measurements || []).filter(m => m.parameter === param)).filter(l => l.length) : [];
    if (per.length && per.filter(_asmIsSeries).length * 2 >= per.length) baseCol.series = true;
    // Measured under two or more RUN CONDITIONS (storage 25 °C vs 40 °C, first
    // vs second heat…): one column per condition. They are different responses
    // — an ambient arm and an accelerated one are not two samples of one
    // quantity — and a single column averaged them (Clarifying Shampoo's
    // viscosity was the mean of both arms).
    //
    // The BASE column keeps the parameter's own key and plain label, so every
    // saved setting and analysis that names "param:pH" still finds it: it holds
    // the readings with NO condition when there are any (the ordinary test, and
    // in a mixed matrix the majority), otherwise the arm with the most readings.
    // A first cut that renamed it "pH · no condition" orphaned all of that.
    // The other arms are added beside it, keyed off the base via pivotedFromKey
    // like the run pivot, so reduction / aggregation / highlight rules carry to
    // them and hiding the base hides the family. Takes precedence over the run
    // pivot for that parameter.
    if (info.conds && info.conds.size >= 2) {
      const keys = [...info.conds.keys()];
      // Among conditioned arms: most readings, then the one under the declared
      // default condition (flCondDefaultScore), then by name.
      const score = (k) => (typeof flCondDefaultScore === 'function') ? flCondDefaultScore(info.conds.get(k), _asmTestOf(info.conds.get(k))) : 0;
      const baseArm = info.conds.has('') ? ''
        : keys.slice().sort((x, y) => ((info.condN.get(y) || 0) - (info.condN.get(x) || 0)) || (score(y) - score(x)) || x.localeCompare(y))[0];
      const others = keys.filter(k => k !== baseArm).sort((x, y) => x.localeCompare(y));
      const ordered = [baseArm, ...others];
      const full = ordered.map(k => k ? (flReadingCondLabel(info.conds.get(k), _asmTestOf(info.conds.get(k))) || k) : '');
      const tags = (typeof flCondTags === 'function') ? flCondTags(full) : full.map(f => f || flMsg('ui.find.cond_none', null, "no condition"));
      const u = info.unit ? ` (${info.unit})` : '';
      ordered.forEach((k, i) => {
        const isBase = i === 0;
        paramCols.push({
          ...baseCol,
          key: isBase ? baseKey : baseKey + '|cond:' + k,
          label: (isBase && !k) ? baseLabel : `${param} · ${tags[i]}${u}`,
          condKey: k,
          condLabel: full[i] || flMsg('ui.find.no_run_condition', null, "No run condition recorded"),
          ...(isBase ? {} : { pivotedFromKey: baseKey }),
        });
      });
      continue;
    }
    if (pivoted[baseKey] && grain === 'formulation' && maxRuns > 1) {
      for (let i = 0; i < maxRuns; i++) {
        paramCols.push({
          ...baseCol,
          key: baseKey + '|run:' + i,
          label: param + ' (Run ' + (i + 1) + ')' + (info.unit ? ' ' + info.unit : ''),
          runIndex: i,
          pivotedFromKey: baseKey,
        });
      }
    } else {
      paramCols.push({ ...baseCol, key: baseKey, label: baseLabel });
    }
  }

  // Computed columns — appended after params (also rendered in the purple
  // parameter section so they live alongside test reports visually).
  const computed = asmInit().computed || [];
  for (const c of computed) {
    paramCols.push({
      key: 'comp:' + c.id,
      label: c.name,
      type: 'computed',
      formula: c.formula,
      computedId: c.id,
      numericLike: true,
    });
  }

  // Theoretical-parameter columns — formula-defined computed values
  // (NV, PVC, Total cost, …). Keyed by name so the same parameter across
  // formulas shares one column, like measured parameters. Values are
  // computed per row against the record's effective composition (so they
  // track the Use-measured toggle); see asmCellVal's theo: branch.
  if (typeof _tpEffectiveParams === 'function') {
    const theoMap = new Map();   // lowerName -> { name, unit }
    records.forEach(rec => {
      const params = rec._batch
        ? _tpEffectiveParams('batch', rec._batch)
        : (rec._formulas?.[0]?.theoreticalParameters || []);
      (params || []).forEach(p => {
        if (!p || !p.name) return;
        const k = String(p.name).trim().toLowerCase();
        if (!theoMap.has(k)) theoMap.set(k, { name: p.name, unit: p.unit || '' });
      });
      _asmRecordRx((_asmEffectiveFormulas(rec) || [])[0]).forEach(rx => {
        if (!theoMap.has(rx.name.toLowerCase())) theoMap.set(rx.name.toLowerCase(), { name: rx.name, unit: rx.unit, rx: true });
      });
    });
    // A parameter whose formula gives TEXT (an IF preset: "Amine short", "Low VOC") is a text column (13 Nov): it
    // used to be numeric-only, so its cells came out empty. Text when its values are text and none is a number.
    const theoKind = (name) => {
      const k = String(name).trim().toLowerCase();
      let num = 0, txt = 0;
      records.forEach(rec => { const r = _asmRecordTheoretical(rec)[k]; if (!r || r.error) return; if (Number.isFinite(r.value)) num++; else if (typeof r.value === 'string' && r.value !== '') txt++; });
      return txt && !num ? 'text' : 'number';
    };
    for (const info of theoMap.values()) {
      paramCols.push({
        key: 'theo:' + info.name,
        label: 'ƒx ' + info.name + (info.unit ? ' (' + info.unit + ')' : ''),
        type: 'theoretical',
        theoName: info.name,
        numericLike: theoKind(info.name) !== 'text',
        ...(info.rx ? { rxBuiltIn: true } : {}),
      });
    }
  }

  // Process-factor columns — user-added ad-hoc numeric INPUT columns for recorded
  // process conditions (cure temp, mix time, RPM, pH, …). Tagged role:'input' so
  // the whole role-driven Analyze suite treats them as factors with zero per-feature
  // code. Offered at the FORMULA grain (value on the formula) and the BATCH grain
  // (value on the batch — the physically-correct home; §1). Union of factors
  // recorded on the in-scope rows + any not-yet-filled draft. See PROCESS_FACTORS_PLAN §6.
  if (grain === 'formulation' || grain === 'batch') {
    for (const def of _asmFactorDefs(records, grain)) {
      paramCols.push({
        key: 'factor:' + def.id,
        label: def.name + (def.unit ? ' (' + def.unit + ')' : ''),
        type: 'factor',
        factorId: def.id,
        unit: def.unit || '',
        role: 'input',
        numericLike: true,
      });
    }
  }

  // Derived "Cost / kg" column — exact $/kg from the cost engine (display
  // currency, density-aware). Hideable like any column; blank for unpriced
  // rows. Offered only when at least one ingredient carries a price.
  if (!(typeof flCostHidden === 'function' && flCostHidden()) && (db.ingredients || []).some(i => i.cost && isFinite(parseFloat(i.cost.value)))) {   // 0267: none for a Viewer with cost hidden
    const ccy = (typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD') || 'USD';
    paramCols.push({
      key: 'cost:perkg',
      label: 'Cost / kg (' + ccy + ')',
      type: 'computed',
      numericLike: true,
      derived: true,
    });
  }

  return { metaCols, ingCols, paramCols };
}

// Build records for the chosen grain. Each record carries:
//   _rowId, _type, _meta (display-ready strings), _formulas (array
//   of formulation objects whose composition contributes to ing cols),
//   _measurements (array of raw measurement objects to feed param cols).
// Narrow a grain's records to the "Send to DOE" selection scope, when one is
// active for THIS grain. Records carry _rowId = their entity id (formulation /
// batch / sample / test id), which is exactly what a table's multi-select sends.
// An earlier recipe's row is "<formula id>@v1"; every other row id is its record's id.
function _asmRowEntityId(rowId) { return String(rowId == null ? '' : rowId).replace(/@v\d+$/, ''); }
function _asmScope(records, grain) {
  const asm = asmInit();
  if (asm.scopeGrain === grain && Array.isArray(asm.scopeRowIds) && asm.scopeRowIds.length) {
    const scope = new Set(asm.scopeRowIds);
    return records.filter(r => scope.has(_asmRowEntityId(r._rowId)));
  }
  return records;
}
// The recipe a batch's row is read against: the version the batch was made from (DF-1222).
function _asmMade(f, batch) { return (typeof flAsMadeFormula === 'function' && flAsMadeFormula(f, batch)) || f; }
function buildAsmRecords(grain) {
  const asm = asmInit();
  const filter = new Set(asm.filterFormulationIds || []);
  const allowsFormula = (fid) => !filter.size || filter.has(fid);

  if (grain === 'formulation') {
    const records = [];
    db.formulations.forEach(f => {
      if (!allowsFormula(f.id)) return;
      // Sort samples by preparedDate then UID so run order is stable
      const samples = db.samples.filter(s => s.formulationId === f.id)
        .sort((a, b) => (a.preparedDate || '').localeCompare(b.preparedDate || '') || (a.uid || '').localeCompare(b.uid || ''));
      const proj    = db.projects.find(p => p.id === f.projectId);
      const cfDoeFactor = (f.customFields || []).find(c => c.name === 'DOE factor')?.value || '';
      const cfDoeValue  = (f.customFields || []).find(c => c.name === 'DOE value')?.value  || '';
      // Per-run measurement arrays (one element per sample, even if no tests)
      const testsOf = samples.map(s => db.testResults.filter(t => t.sampleId === s.id));
      // A revised formula: its row holds the current recipe and that recipe's results; each earlier recipe with
      // results is its own row, "Body lotion · v1", so a run is always read against what went into it (DF-1222).
      const groups = (typeof flRecipeGroups === 'function') ? flRecipeGroups(f, testsOf.flat()) : [];
      const older = groups.filter(g => !g.current);
      const cur = groups.find(g => g.current);
      const row = (id, form, name, keep) => {
        const runs = samples.map((s, i) => ({ s, t: testsOf[i] }))
          .filter(x => !older.length || (keep && x.t.some(t => keep.has(t))) || (id === f.id && !x.t.length))
          .map(x => x.t.flatMap(t => t.measurements || []));
        records.push({
        _rowId: id,
        _type: 'formulation',
        _formulas: [form],
        _runs: runs,
        _measurements: runs.flat(),
        _meta: {
          'meta:formulationName': name,
          'meta:projectName':     proj ? proj.name : '',
          'meta:formulaType':     f.type || '',
          'meta:formulaVersion':  f.version || '',
          'meta:doeFactor':       cfDoeFactor,
          'meta:doeValue':        cfDoeValue,
          'meta:runCount':        runs.length,
        },
        });
      };
      row(f.id, f, f.name || '', cur ? new Set(cur.tests) : null);
      older.forEach(g => row(f.id + '@v' + g.version, g.formula, `${f.name || ''} · v${g.version}`, new Set(g.tests)));
    });
    return _asmScope(records, grain);
  }

  if (grain === 'batch') {
    const records = [];
    // When the user toggles "Origin batches only", skip any batch that
    // was derived from another. The matrix then shows one row per
    // mixing event (the user's mental model in most DOE setups) and
    // hides downstream process splits like fired-discs, cured panels,
    // weathered-panels that would otherwise stack identical
    // (inherited) composition rows.
    const originOnly = !!asm.batchOriginOnly;
    db.batches.forEach(b => {
      // Blend batches have no formulationId until registered; their
      // actualComposition is set at creation. allowsFormula(undefined)
      // returns true only when the user hasn't picked any filter;
      // once a filter is active it would silently drop blends. Treat
      // blend-derived rows as outside the formulation-filter universe —
      // they have no formula identity to filter by, so always include
      // them. _asmEffectiveFormulas synthesizes the pseudo-formula from
      // b.actualComposition so the matrix still surfaces the chemistry.
      const isBlendBatch = !b.formulationId && Array.isArray(b.sourceBlend) && b.sourceBlend.length;
      if (b.formulationId && !allowsFormula(b.formulationId)) return;
      if (!b.formulationId && !isBlendBatch) return;
      if (originOnly && b.parentBatchId) return;
      const f = db.formulations.find(x => x.id === b.formulationId);
      const proj = f ? db.projects.find(p => p.id === f.projectId) : null;
      const samples = db.samples.filter(s => s.batchId === b.id);
      const sampleIds = new Set(samples.map(s => s.id));
      const tests = db.testResults.filter(t => sampleIds.has(t.sampleId));
      const parent = b.parentBatchId ? db.batches.find(x => x.id === b.parentBatchId) : null;
      const isBlend = !f && Array.isArray(b.sourceBlend) && b.sourceBlend.length;
      records.push({
        _rowId: b.id,
        _type: 'batch',
        _formulas: f ? [_asmMade(f, b)] : [],
        _batch: b,
        _measurements: tests.flatMap(t => t.measurements || []),
        _meta: {
          'meta:batchId':         b.uid || b.id,
          'meta:parentBatchId':   parent ? (parent.uid || parent.id) : (b.parentBatchId ? '(missing)' : ''),
          'meta:process':         b.process || '',
          'meta:formulationName': f ? f.name : (isBlend ? '(blend — derived)' : ''),
          'meta:projectName':     proj ? proj.name : '',
          'meta:status':          b.status || '',
          'meta:preparedDate':    b.preparedDate || '',
          'meta:preparedBy':      b.preparedBy || '',
          'meta:sampleCount':     samples.length,
          'meta:runCount':        tests.length,
        },
      });
    });
    return _asmScope(records, grain);
  }

  if (grain === 'lineageRoot') {
    // One row per origin batch (parentBatchId === null). Aggregates
    // every sample and every test from the origin batch PLUS every
    // descendant — answers "for this production run, what was the
    // composition and what did all the downstream tests say?" The
    // composition comes from the origin's actualComposition (the
    // single mixing event the whole tree descends from); falling
    // back to the formula proposal when no actual is logged.
    const records = [];
    const origins = db.batches.filter(b => !b.parentBatchId);
    origins.forEach(b => {
      // Blend batches at lineage root: include even when no
      // formulationId, since their actualComposition is the
      // single mixing event the tree descends from.
      const isBlendOrigin = !b.formulationId && Array.isArray(b.sourceBlend) && b.sourceBlend.length;
      if (b.formulationId && !allowsFormula(b.formulationId)) return;
      if (!b.formulationId && !isBlendOrigin) return;
      const f = db.formulations.find(x => x.id === b.formulationId);
      const proj = f ? db.projects.find(p => p.id === f.projectId) : null;
      const descendants = (typeof getBatchDescendants === 'function') ? getBatchDescendants(b.id) : [];
      const treeIds = new Set([b.id, ...descendants.map(d => d.batch.id)]);
      const samples = db.samples.filter(s => treeIds.has(s.batchId));
      const sampleIds = new Set(samples.map(s => s.id));
      const tests = db.testResults.filter(t => sampleIds.has(t.sampleId));
      const maxDepth = descendants.length ? Math.max(...descendants.map(d => d.depth)) : 0;
      records.push({
        _rowId: b.id,
        _type: 'lineageRoot',
        _formulas: f ? [_asmMade(f, b)] : [],
        _batch: b,           // the origin batch — _asmEffectiveFormulas reads
                             // its actualComposition when "Use measured" is on
        _measurements: tests.flatMap(t => t.measurements || []),
        _meta: {
          'meta:rootBatchId':     b.uid || b.id,
          'meta:formulationName': f ? f.name : (isBlendOrigin ? '(blend — derived)' : ''),
          'meta:projectName':     proj ? proj.name : '',
          'meta:preparedDate':    b.preparedDate || '',
          'meta:preparedBy':      b.preparedBy || '',
          'meta:descendantCount': descendants.length,
          'meta:maxDepth':        maxDepth,
          'meta:sampleCount':     samples.length,
          'meta:runCount':        tests.length,
        },
      });
    });
    return _asmScope(records, grain);
  }

  if (grain === 'test') {
    const records = [];
    db.testResults.forEach(t => {
      const s = db.samples.find(x => x.id === t.sampleId);
      const f = s ? db.formulations.find(x => x.id === s.formulationId) : null;
      if (f && !allowsFormula(f.id)) return;
      const batchForTest = s?.batchId ? db.batches.find(x => x.id === s.batchId) : null;
      const isBlendTest = !f && s && Array.isArray(s.sourceBlend) && s.sourceBlend.length;
      records.push({
        _rowId: t.id,
        _type: 'test',
        _formulas: f ? [_asmMade(f, batchForTest)] : [],
        _sample: s || null,
        _batch: batchForTest,
        _measurements: t.measurements || [],
        _meta: {
          'meta:testId':          t.uid || t.id,
          'meta:reportName':      t.reportName || '',
          'meta:sampleId':        s ? (s.uid || s.id) : '',
          'meta:formulationName': f ? f.name : (isBlendTest ? '(blend — derived)' : ''),
          'meta:testDate':        t.testDate || '',
          'meta:performedBy':     t.performedBy || '',
          'meta:lab':             t.lab || '',
        },
      });
    });
    return _asmScope(records, grain);
  }

  // sample grain (default)
  const records = [];
  db.samples.forEach(s => {
    // Blend samples have no formulationId until "Register as Formula"
    // runs. Treat them as outside the formulation-filter universe
    // (no formula identity to filter by) and always include them
    // when sourceBlend is set — their actualVariants composition is
    // synthesized into a pseudo-formula by _asmEffectiveFormulas so
    // the matrix surfaces the chemistry.
    const isBlendSample = !s.formulationId && Array.isArray(s.sourceBlend) && s.sourceBlend.length;
    if (s.formulationId && !allowsFormula(s.formulationId)) return;
    if (!s.formulationId && !isBlendSample) return;
    const f = db.formulations.find(x => x.id === s.formulationId);
    const batch = db.batches.find(x => x.id === s.batchId);
    const tests = db.testResults.filter(t => t.sampleId === s.id);
    // Visible signal in the Formulation column when there's no
    // registered formula but a sourceBlend lineage exists.
    const isBlend = isBlendSample;
    records.push({
      _rowId: s.id,
      _type: 'sample',
      _formulas: f ? [_asmMade(f, batch)] : [],
      _sample: s,
      _batch: batch,
      _measurements: tests.flatMap(t => t.measurements || []),
      _meta: {
        'meta:sampleId':        s.uid || s.id,
        'meta:formulationName': f ? f.name : (isBlend ? '(blend — derived)' : ''),
        'meta:batchId':         batch ? (batch.uid || '') : '',
        'meta:preparedDate':    s.preparedDate || '',
        'meta:status':          s.status || '',
      },
    });
  });
  return _asmScope(records, grain);
}

// ---- Cell value resolution ----

function asmCellVal(record, col) {
  // Handle string col-key for backwards compat (column-config, etc.)
  if (typeof col === 'string') {
    const ck = col;
    col = [..._asmCols.metaCols, ..._asmCols.ingCols, ..._asmCols.paramCols].find(c => c.key === ck) || { key: ck };
  }
  const colKey = col.key;
  // Pasted-data rows carry their values directly in _cells, keyed by the same
  // param:<header> column keys. Return straight from there.
  if (record._cells && Object.prototype.hasOwnProperty.call(record._cells, colKey)) {
    const v = record._cells[colKey];
    return v == null ? '' : v;
  }
  // Override always wins
  const ov = db.assembler.cellOverrides || {};
  const ok = record._rowId + '::' + colKey;
  if (ok in ov) return ov[ok];

  // Planned-vs-actual deviation: computed on the fly (worst wt-% drift of the
  // as-prepared composition from the proposal). Blank when no actual logged.
  if (colKey === 'meta:deviation') {
    const dev = _asmRecordDeviation(record);
    return (dev && isFinite(dev.maxAbsPct)) ? dev.maxAbsPct : '';
  }

  // Meta: read from _meta directly
  if (colKey.startsWith('meta:')) {
    return record._meta?.[colKey] ?? '';
  }

  // Derived Cost / kg — exact $/kg from the cost engine (display currency),
  // computed off the record's effective formula. Blank when unpriced.
  if (colKey === 'cost:perkg') {
    const f = (_asmEffectiveFormulas(record) || [])[0];
    if (!f) return '';
    try {
      const c = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f) : null;
      // Round to 4 dp — strips float noise (5.084992000000001 → 5.085);
      // negligible for the (R²≈1) cost regression in the Designer.
      return (c && isFinite(c.perKg)) ? +c.perKg.toFixed(4) : '';
    } catch (_) { return ''; }
  }

  // Process factor: a user-entered numeric INPUT stored self-describing on the row's
  // host (formula.factorValues at formula grain, batch.processFactors at batch grain).
  // Blank when this row has no value for it yet.
  if (colKey.startsWith('factor:')) {
    const id = col.factorId || colKey.slice(7);
    const host = _asmFactorHost(record);
    const arr = host && host.entity && host.entity[host.field];
    const fv = arr && arr.find(x => x && x.id === id);
    return (fv && fv.value != null && fv.value !== '') ? fv.value : '';
  }

  // Ingredient %: pull from any formula in _formulas with this ingredient.
  // In pct mode (default): _asmIngredientMap auto-expands sub-formula
  // rows to leaf ingredients with effective wt-%. In raw mode:
  // _asmIngredientRawMap reads each top-level row's c.amount verbatim
  // (no sub-formula traversal, no unit conversion). _asmEffectiveFormulas
  // swaps in measured composition when "Use measured composition" is on.
  if (colKey.startsWith('ing:')) {
    const ingId = colKey.slice(4);
    const rawMode = _asmRawOn();
    const values = _asmEffectiveFormulas(record)
      .map(f => (rawMode ? _asmIngredientRawMap(f) : _asmIngredientMapCached(f)).get(ingId))
      .filter(v => v != null);
    const fn = db.assembler.aggregation?.[colKey] || _asmDefaultAgg(col);
    return _asmAggregate(values, fn);
  }

  // Computed: evaluate the user-defined formula against this row's other cells
  if (colKey.startsWith('comp:')) {
    const allCols = [..._asmCols.metaCols, ..._asmCols.ingCols, ..._asmCols.paramCols.filter(p => p.key !== col.key)];
    return asmEvalComputed(record, col.formula, allCols);
  }

  // Theoretical parameter: a formula-defined computed value (NV, PVC, Total
  // cost, …) evaluated against this row's effective composition.
  if (colKey.startsWith('theo:')) {
    const map = _asmRecordTheoretical(record);
    const r = map[String(col.theoName || colKey.slice(5)).trim().toLowerCase()];
    if (!r || r.error) return '';
    if (typeof r.value === 'string') return r.value;   // an IF() text result
    if (!Number.isFinite(r.value)) return '';
    return +r.value.toFixed(6);   // strip float noise; matches cost:perkg
  }

  // Parameter: collect all measurements with this parameter, reduce each
  // (for non-scalar types) to a scalar, then aggregate across. When the
  // column is run-pivoted (key contains "|run:N"), pull from the i-th
  // sample's measurements instead of the flat list.
  if (colKey.startsWith('param:')) {
    const baseKey = col.pivotedFromKey || colKey.split('|')[0];
    const param = baseKey.slice(6);
    let meas;
    if (col.runIndex != null && Array.isArray(record._runs)) {
      meas = (record._runs[col.runIndex] || []).filter(m => m.parameter === param);
    } else {
      meas = (record._measurements || []).filter(m => m.parameter === param);
    }
    meas = _asmCondFilter(meas, col);
    if (!meas.length) return '';
    // Reduction + aggregation always read from the base key so the user's
    // choice carries across all run-pivot columns.
    const redFn = db.assembler.reduction?.[baseKey] || _asmDefaultReduction(col, meas[0]);
    const aggFn = db.assembler.aggregation?.[baseKey] || _asmDefaultAgg(col);
    const scalars = (aggFn === 'latest' ? _asmLatestDay(meas, m => (_asmTestOf(m) || {}).testDate) : meas).map(m => _asmReduce(m, redFn));
    // A text column's default (13r): the most frequent value, a tie to a
    // failing one — the rule for several text readings everywhere. It showed
    // the first reading. An explicit choice (first / last / values) stands.
    if (!db.assembler.aggregation?.[baseKey] && meas.length > 1 && meas.every(m => (typeof flMeasType === 'function' ? flMeasType(m) : m.type) === 'categorical')) {
      const cnt = new Map(), fail = new Set(), lab = new Map();
      meas.forEach(m => {
        const v = String(m.value ?? '').trim(); if (!v) return;
        const k = v.toLowerCase(); cnt.set(k, (cnt.get(k) || 0) + 1); if (!lab.has(k)) lab.set(k, v);
        const t = (typeof _asmTestOf === 'function') ? _asmTestOf(m) : null;
        if (typeof _evalPassFail === 'function' && _evalPassFail(m, t && t.templateId) === 'fail') fail.add(k);
      });
      if (cnt.size) {
        const top = Math.max(...cnt.values()); const tied = [...cnt.keys()].filter(k => cnt.get(k) === top);
        return lab.get(tied.find(k => fail.has(k)) || tied[0]);
      }
    }
    // The latest result is words: the cell says so rather than the mean of the older numbers.
    const w = db.assembler.aggregation?.[baseKey] ? null : _asmWordsOf(meas);
    if (w) return w.label;
    const agg = _asmAggregate(scalars, aggFn, _asmIsOrdCol(col));
    return agg === '' && scalars.length ? String((_asmWordsOf(meas) || {}).label || '') : agg;
  }

  return '';
}

// Count of raw values backing a parameter column (for "n=N" badges)
// The readings behind a pooled DOE Matrix cell → the shared readings menu.
// Measurements don't carry their report, so map them back by identity.
// Shared by the matrix n= badge and the scatter's point menu.
function _asmReadingsFor(row, col) {
  if (!row || !col || !String(col.key).startsWith('param:')) return null;
  const baseKey = col.pivotedFromKey || col.key.split('|')[0];
  const param = baseKey.slice(6);
  const pool = (col.runIndex != null && Array.isArray(row._runs)) ? (row._runs[col.runIndex] || []) : (row._measurements || []);
  const ms = _asmCondFilter(pool.filter(m => m.parameter === param), col);
  const asm0 = (typeof db !== 'undefined' && db.assembler) || {};
  // The cell's own reduction (12v): the menu read _perfTrendScalar (final, and
  // ordinal labels parsed) while the cell read peak / rank, so they disagreed.
  const redFn = asm0.reduction?.[baseKey] || _asmDefaultReduction(col, ms[0]);
  const readings = ms.map(m => {
    const t = _asmTestOf(m) || {};
    const s = (db.samples || []).find(x => x.id === t.sampleId);
    const r = _asmReduce(m, redFn);
    const num = _toFiniteNum(r);
    const label = m.type === 'ordinal' && num != null ? `${m.value} (rank ${num})` : null;
    return { value: num != null ? num : m.value, label, unit: m.type === 'ordinal' ? '' : m.unit, testId: t.id, reportName: t.reportName || t.uid,
      sampleUid: s && s.uid, date: t.testDate, pf: (typeof _evalPassFail === 'function' && t.id) ? _evalPassFail(m, t.templateId) : '' };
  });
  const asm = (typeof db !== 'undefined' && db.assembler) || {};
  const agg = asm.aggregation?.[baseKey] || _asmDefaultAgg(col);
  return { readings, param, agg };
}
function _asmRowName(row) {
  return (row && row._meta && (row._meta['meta:formulationName'] || row._meta['meta:sampleId'])) || (row && row._rowId) || '';
}
// Aggregations whose result is one meaningful scalar to show as the menu's
// header stat. 'count' (already just the reading count — repeating it as a
// "stat" would be redundant) and 'values' (a joined list of distinct
// strings, not a number) are deliberately excluded — the menu falls back to
// no stat prefix for those, same as it always has.
const _ASM_STAT_LABEL = { mean: 'mean', latest: 'latest day', median: 'median', min: 'min', max: 'max', std: 'std', first: 'first', last: 'last' };
function _asmCellReadings(btn) {
  const td = btn && btn.closest ? btn.closest('td[data-rid]') : null;
  if (!td || typeof flReadingsMenu !== 'function') return;
  const row = (_asmState.rows || []).find(r => r._rowId === td.getAttribute('data-rid'));
  const col = (_asmState.visibleCols || []).find(c => c.key === td.getAttribute('data-ckey'));
  const got = _asmReadingsFor(row, col);
  if (!got) return;
  const { readings, param, agg } = got;
  const rowName = _asmRowName(row);
  // Same _asmAggregate() call that produced the cell's own displayed value,
  // so the menu's header can never disagree with the number you clicked from
  // (found live 2026-09-22: a "max" column's cell showed 6.090, but the menu
  // always auto-computed "mean 6.02" regardless of which aggregation the
  // column actually used).
  const ord = _asmIsOrdCol(col) && (agg === 'mean' || agg === 'latest' || agg === 'median');
  const pool = agg === 'latest' ? _asmLatestDay(readings, r => r.date) : readings;
  const label = ord ? flMsg('ui.asm.median_grade', null, "median grade") : _ASM_STAT_LABEL[agg];
  const statVal = label ? _toFiniteNum(_asmAggregate(pool.map(r => r.value), agg, _asmIsOrdCol(col))) : null;
  const stat = statVal != null ? { label, value: statVal } : null;
  flReadingsMenu(btn, readings, { title: esc(`${rowName} · ${param} (${agg})`), stat });
}

function _asmCellCount(record, col) {
  const colKey = col.key;
  if (colKey.startsWith('meta:')) return 1;
  if (colKey.startsWith('ing:')) {
    const ingId = colKey.slice(4);
    return _asmEffectiveFormulas(record).reduce((n, f) => n + (_asmIngredientMapCached(f).has(ingId) ? 1 : 0), 0);
  }
  if (colKey.startsWith('param:')) {
    const baseKey = col.pivotedFromKey || colKey.split('|')[0];
    const param = baseKey.slice(6);
    if (col.runIndex != null && Array.isArray(record._runs)) {
      return _asmCondFilter((record._runs[col.runIndex] || []).filter(m => m.parameter === param), col).length;
    }
    return _asmCondFilter((record._measurements || []).filter(m => m.parameter === param), col).length;
  }
  return 0;
}

// ---- Per-cell overrides + custom rows (unchanged behavior) ----

function asmSaveOverride(rowId, colKey, value) {
  const asm = asmInit();
  const k = rowId + '::' + colKey;
  if (value === '') delete asm.cellOverrides[k];
  else asm.cellOverrides[k] = value;
  saveDB();
}

function asmClearOverride(rowId, colKey) {
  const asm = asmInit();
  delete (asm.cellOverrides || {})[rowId + '::' + colKey];
  saveDB();
  renderDoeMatrix();
}

function asmCellEdit(td) {
  if (td.dataset.readonly === 'true') return;
  if (td.contentEditable === 'true') return;
  td.contentEditable = 'true';
  td.style.outline = '2px solid #fbbf24';
  td.style.background = 'var(--dk-amber-bg, #fffbeb)';
  td.style.borderRadius = '3px';
  // The n=N readings badge is chrome, not value: take it out while editing so
  // it can't leak into the override (or into Escape's restore), and keep the
  // full markup to put back when nothing changed.
  td.dataset.origHtml = td.innerHTML;
  td.querySelectorAll('.fl-n-badge').forEach(b => b.remove());
  td.dataset.orig = td.textContent;
  td.focus();
  const r = document.createRange(); r.selectNodeContents(td);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
}

function asmCellCommit(td) {
  td.contentEditable = 'false';
  td.style.outline = '';
  td.style.background = '';
  const newVal = td.textContent.trim();
  const rowId = td.dataset.rid;
  const colKey = td.dataset.ckey;
  const orig = td.dataset.orig || '';
  if (newVal === orig && td.dataset.origHtml != null) { td.innerHTML = td.dataset.origHtml; }
  if (newVal !== orig) {
    if (colKey.startsWith('factor:')) {
      // Factor values are real record data (stored on the formula, synced), not
      // cell overrides — persist them there and keep plain styling.
      _asmSaveFactorValue(rowId, colKey, newVal);
      td.style.fontStyle = '';
      td.style.color = '';
      td.title = '';
    } else {
      asmSaveOverride(rowId, colKey, newVal);
      const hasOv = newVal !== '';
      td.style.fontStyle = hasOv ? 'italic' : '';
      td.style.color = hasOv ? 'var(--dk-amber-fg, #b45309)' : '';
      if (hasOv) td.title = flMsg('ui.asm.override_tip', null, "Overridden — double-click to edit, right-click to clear");
    }
  }
}

function asmCellKey(e, td) {
  if (e.key === 'Enter') { e.preventDefault(); td.blur(); }
  if (e.key === 'Escape') { td.textContent = td.dataset.orig; td.blur(); }   // commit sees no change → restores the badge markup
}

function asmCellRightClick(e, td) {
  e.preventDefault();
  const ov = db.assembler.cellOverrides || {};
  const k = td.dataset.rid + '::' + td.dataset.ckey;
  if (k in ov) {
    confirmDataAction({ title: flMsg('ui.asm.clear_override', null, "Clear override"), message: flMsg('ui.asm.clear_override_q', null, "Clear override and restore computed value?"), confirmLabel: 'Clear', danger: true, onConfirm: () => asmClearOverride(td.dataset.rid, td.dataset.ckey) });
  }
}

function asmAddCustomRow() {
  promptModal({
    title: flMsg('ui.asm.add_custom_row', null, "Add custom row"),
    message: flMsg('ui.asm.custom_row_label_q', null, 'Label for custom row (e.g. "Hypothetical variant"):'),
    confirmLabel: 'Add',
    required: false,
    onSubmit: (label) => {
      const asm = asmInit();
      asm.customRows.push({ id: 'cr_' + uid(), label: (label || '').trim() || 'Custom Row' });
      saveDB(); renderDoeMatrix();
    }
  });
}

function asmDeleteCustomRow(rowId) {
  const asm = asmInit();
  asm.customRows = asm.customRows.filter(r => r.id !== rowId);
  Object.keys(asm.cellOverrides || {}).filter(k => k.startsWith(rowId + '::')).forEach(k => delete asm.cellOverrides[k]);
  saveDB(); renderDoeMatrix();
}

// ---- View presets (build-up column visibility) ----

// Reverse of setAsmPreset: infer which named preset the current hidden-column
// set corresponds to. Used when a saved matrix has hiddenCols but no stored
// viewPreset (older saves, or a demo whose columns ARE "Composition + Tests")
// so the dropdown shows the real preset name instead of falling back to
// "Custom". Returns the preset key, or null when the columns match none.
function _asmDetectPreset(asm) {
  try {
    const records = buildAsmRecords(asm.rowGrain || 'formulation');
    const { metaCols, ingCols, paramCols } = buildAsmCols(records, asm.rowGrain || 'formulation');
    const metaKeys = metaCols.map(c => c.key);
    const ingKeys = ingCols.map(c => c.key);
    const baseParamKeys = [...new Set(paramCols.filter(c => c.type !== 'factor').map(c => c.pivotedFromKey || c.key))];
    const theoKeys = [...new Set(paramCols.filter(c => c.type === 'theoretical').map(c => c.pivotedFromKey || c.key))];
    const testKeys = baseParamKeys.filter(k => !theoKeys.includes(k));
    const idKey = metaCols[0] && metaCols[0].key;
    const otherMeta = metaKeys.filter(k => k !== idKey);
    const U = (...s) => [...new Set([].concat(...s))];
    const defs = {
      'id-comp-tests':    U(otherMeta, theoKeys),
      'id-comp-tests-fx': U(otherMeta),
      'id-comp-fx':       U(otherMeta, testKeys),
      'all':              [],
      'minimal':          U(ingKeys, baseParamKeys),
      'comp-tests':       U(metaKeys),
      'comp-only':        U(metaKeys, baseParamKeys),
      'tests-only':       U(metaKeys, ingKeys, theoKeys),
      'fx-only':          U(metaKeys, ingKeys, testKeys),
    };
    const cur = new Set(asm.hiddenCols || []);
    const eq = arr => arr.length === cur.size && arr.every(k => cur.has(k));
    // 'id-comp-tests' first so the common default wins ties.
    for (const p of Object.keys(defs)) if (eq(defs[p])) return p;
    return null;
  } catch (_) { return null; }
}

// PURE: the hidden-column key list a named preset implies against a GIVEN column
// universe. Returns null for 'custom'/unknown (caller keeps the user's own list).
// Extracted so both setAsmPreset AND renderDoeMatrix can re-derive it — a named
// preset must resolve against the CURRENT columns every render, or a grain/filter
// change that adds columns (e.g. crossing into a project with extra ƒx columns)
// leaks columns the preset means to hide, and Analyze then reads that stale set.
function _asmPresetHiddenKeys(preset, metaCols, ingCols, paramCols) {
  const metaKeys  = metaCols.map(c => c.key);
  const ingKeys   = ingCols.map(c => c.key);
  // Process-factor columns are user-added INPUTS that always show — never hidden.
  const baseParamKeys = [...new Set(paramCols.filter(c => c.type !== 'factor').map(c => c.pivotedFromKey || c.key))];
  // Theoretical (ƒx) columns are a distinct dimension from MEASURED tests.
  const theoKeys  = [...new Set(paramCols.filter(c => c.type === 'theoretical').map(c => c.pivotedFromKey || c.key))];
  const testKeys  = baseParamKeys.filter(k => !theoKeys.includes(k)); // measured + computed + cost/kg
  const rxKeys    = paramCols.filter(c => c.rxBuiltIn).map(c => c.key);
  const idKey     = metaCols[0] && metaCols[0].key;
  const otherMeta = metaKeys.filter(k => k !== idKey);
  const union = (...sets) => [...new Set([].concat(...sets))];
  switch (preset) {
    case 'all':              return [];                                  // everything, incl. all metadata
    case 'minimal':          return union(ingKeys, baseParamKeys);       // IDs / metadata only
    case 'id-comp-tests-fx': return union(otherMeta);                    // ID + composition + tests + ƒx (default)
    // The reacting pair's index follows from the composition, so it shows with it (DF-1215b E4); other ƒx stay out.
    case 'id-comp-tests':    return union(otherMeta, theoKeys.filter(k => !rxKeys.includes(k)));   // ID + composition + measured tests (no ƒx)
    case 'id-comp-fx':       return union(otherMeta, testKeys);          // ID + composition + ƒx (no measured tests)
    case 'comp-only':        return union(metaKeys, baseParamKeys);      // composition only
    case 'tests-only':       return union(metaKeys, ingKeys, theoKeys);  // measured tests only
    case 'fx-only':          return union(metaKeys, ingKeys, testKeys);  // ƒx (theoretical) only
    // legacy preset values — kept so older saved views still resolve if re-applied
    case 'composition':      return union(baseParamKeys);                // meta + composition
    case 'tests':            return union(ingKeys);                      // meta + tests + ƒx
    case 'comp-tests':       return union(metaKeys);                     // composition + tests + ƒx, no meta
    default:                 return null;                                // 'custom' / unknown → don't touch
  }
}

function setAsmPreset(preset) {
  const asm = asmInit();
  asm.viewPreset = preset;
  const records = buildAsmRecords(asm.rowGrain || 'sample');
  const { metaCols, ingCols, paramCols } = buildAsmCols(records, asm.rowGrain || 'sample');
  const hk = _asmPresetHiddenKeys(preset, metaCols, ingCols, paramCols);
  if (hk !== null) asm.hiddenCols = hk;   // 'custom' leaves hiddenCols as-is
  saveDB();
  renderDoeMatrix();
}

// ---- Zoom ----

function setAsmZoom(delta) {
  const asm = asmInit();
  if (delta === 'reset') asm.zoom = 1.0;
  else asm.zoom = Math.max(0.5, Math.min(2.0, Math.round(((asm.zoom || 1) + delta) * 100) / 100));
  saveDB();
  renderDoeMatrix();
}
function setAsmZoomTo(value) {
  const asm = asmInit();
  const v = parseFloat(value);
  if (Number.isFinite(v)) asm.zoom = Math.max(0.5, Math.min(2.0, v));
  saveDB();
  renderDoeMatrix();
}

// ---- Column resize (drag the handle at the right edge of each header) ----

let _asmResizeState = null;

function asmStartColResize(e, colKey) {
  e.preventDefault();
  e.stopPropagation();
  const th = e.target.closest('th');
  if (!th) return;
  // Account for the table's CSS zoom: getBoundingClientRect already reflects
  // zoom, so we divide deltaX by zoom to get logical px applied to width.
  const asm = asmInit();
  const zoom = asm.zoom || 1;
  _asmResizeState = {
    colKey,
    startX: e.clientX,
    startW: th.getBoundingClientRect().width / zoom,
    th,
    zoom,
  };
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
  document.addEventListener('mousemove', _asmOnColResizeMove);
  document.addEventListener('mouseup', _asmOnColResizeEnd);
}

function _asmOnColResizeMove(e) {
  const st = _asmResizeState;
  if (!st) return;
  const dx = (e.clientX - st.startX) / st.zoom;
  const newW = Math.max(60, Math.min(800, Math.round(st.startW + dx)));
  st.th.style.width    = newW + 'px';
  st.th.style.minWidth = newW + 'px';
  st.th.style.maxWidth = newW + 'px';
  st._lastW = newW;
}

function _asmOnColResizeEnd() {
  const st = _asmResizeState;
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
  document.removeEventListener('mousemove', _asmOnColResizeMove);
  document.removeEventListener('mouseup', _asmOnColResizeEnd);
  if (!st || st._lastW == null) { _asmResizeState = null; return; }
  const asm = asmInit();
  asm.colWidths[st.colKey] = st._lastW;
  saveDB();
  _asmResizeState = null;
  // Re-render so cells in the column pick up the new max-width.
  // Use the scroll-preserving wrapper — without it, releasing the
  // resize handle on a column 1500px to the right would snap the
  // user back to the leftmost column. Same bug class as the sort
  // re-render had.
  _asmRenderPreservingScroll();
}

function asmResetColWidth(colKey) {
  const asm = asmInit();
  if (asm.colWidths?.[colKey] == null) return;
  delete asm.colWidths[colKey];
  saveDB();
  _asmRenderPreservingScroll();
}

// ---- Header sort ----

function asmToggleSort(colKey) {
  const asm = asmInit();
  if (asm.sortCol !== colKey) {
    asm.sortCol = colKey;
    asm.sortDir = 'asc';
  } else if (asm.sortDir === 'asc') {
    asm.sortDir = 'desc';
  } else {
    // third click clears
    asm.sortCol = null;
    asm.sortDir = 'asc';
  }
  saveDB();
  _asmRenderPreservingScroll();
}

// Wrap renderDoeMatrix with scroll-position capture + restore.
// Used after any structural change that triggers a full re-render
// (sort toggle, column resize, column reset, etc.) — without this,
// the innerHTML rewrite resets scrollLeft / scrollTop to (0, 0) and
// the user loses their place in the table. Two RAFs let the new DOM
// finish layout before the restore. Skips the restore entirely when
// scroll was already at origin (cheaper, no flicker).
function _asmRenderPreservingScroll() {
  const scrollEl = document.getElementById('asm-scroll');
  const left = scrollEl ? scrollEl.scrollLeft : 0;
  const top  = scrollEl ? scrollEl.scrollTop  : 0;
  renderDoeMatrix();
  if (left || top) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const next = document.getElementById('asm-scroll');
      if (next) { next.scrollLeft = left; next.scrollTop = top; }
    }));
  }
}

function _asmSortRows(rows, allCols) {
  const asm = asmInit();
  if (!asm.sortCol) return rows;
  const col = allCols.find(c => c.key === asm.sortCol);
  if (!col) return rows;
  const dir = asm.sortDir === 'desc' ? -1 : 1;
  const valOf = (r) => {
    const v = asmCellVal(r, col);
    if (v === '' || v == null) return null;
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : String(v).toLowerCase();
  };
  return [...rows].sort((a, b) => {
    const va = valOf(a), vb = valOf(b);
    // empty cells always sort to the bottom regardless of direction
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
    return String(va).localeCompare(String(vb)) * dir;
  });
}

// ---- Highlight by spec ----

function asmToggleHighlight(colKey) {
  const asm = asmInit();
  if (asm.highlight[colKey]) delete asm.highlight[colKey];
  else asm.highlight[colKey] = true;
  saveDB();
  renderDoeMatrix();
}

// Try to determine if an aggregated value passes acceptance criteria.
// Resolution order:
//   1) Per-column custom rule (asm.highlightRules[colKey] = { min, max })
//   2) The ROW's own measurement criteria for this parameter (fixes
//      mismatch when different formula types have different specs for
//      the same parameter, e.g. bread pH vs sports-drink pH)
//   3) The column's representative sampleMeasurement criteria (fallback)
// Returns 'pass' / 'fail' / null (no criteria).
function _asmHighlight(col, value, record) {
  if (value === '' || value == null) return null;
  const asm = db.assembler || {};
  const baseKey = col.pivotedFromKey || col.key;
  const customRule = asm.highlightRules?.[baseKey] || asm.highlightRules?.[col.key];

  // Find the row's own measurement criteria for this column's parameter
  let rowMeas = null;
  if (col.key.startsWith('param:')) {
    const param = baseKey.slice(6);
    rowMeas = _asmCondFilter((record._measurements || []).filter(m => m.parameter === param), col)[0] || null;
  }
  const sample = rowMeas || col.sampleMeasurement;
  // The same spec tiers as everywhere else (12v): the reading's override, then
  // its Test Panel, then its Test Method. This read the override only, so a
  // panel- or method-level spec never coloured a cell.
  const resolved = (spec) => {
    if (!spec) return null;
    if (typeof _resolveSpec !== 'function') return spec.acceptanceCriteria || null;
    const t = _asmTestOf(spec);
    return _resolveSpec(spec, t && t.templateId).spec;
  };
  const ac = customRule || resolved(rowMeas) || resolved(col.sampleMeasurement);
  if (!ac) return null;
  const n = parseFloat(value);
  if (ac.min != null || ac.max != null) {
    if (!Number.isFinite(n)) return null;
    if (ac.min != null && n < ac.min) return 'fail';
    if (ac.max != null && n > ac.max) return 'fail';
  }
  if (ac.minValue != null || ac.minRank != null) {
    // The cell holds the (aggregated) 1-based RANK, not a label (12v: it was
    // looked up as a label, so every pencil-hardness cell came out red).
    const scale = sample?.scale;
    const minRank = (typeof _ordinalMinRank === 'function')
      ? _ordinalMinRank(ac, scale)
      : (ac.minRank != null ? ac.minRank : null);   // 0-based index on the scale
    if (minRank == null || !Number.isFinite(n)) return null;
    if (n < minRank + 1) return 'fail';
  }
  if (ac.requiredValue != null
      && !(typeof _catPasses === 'function' ? _catPasses(ac.requiredValue, value)
        : String(value).trim().toLowerCase() === String(ac.requiredValue).trim().toLowerCase())) return 'fail';
  if (ac.target != null && Number.isFinite(n) && ac.min == null && ac.max == null && n !== ac.target) return 'fail';
  return 'pass';
}

function asmSetHighlightRule(colKey, min, max) {
  const asm = asmInit();
  if (!asm.highlightRules) asm.highlightRules = {};
  if ((min === '' || min == null) && (max === '' || max == null)) {
    delete asm.highlightRules[colKey];
  } else {
    asm.highlightRules[colKey] = {};
    if (min !== '' && min != null) asm.highlightRules[colKey].min = parseFloat(min);
    if (max !== '' && max != null) asm.highlightRules[colKey].max = parseFloat(max);
  }
  asm.highlight[colKey] = true; // enable highlight when setting a custom rule
  saveDB();
  renderDoeMatrix();
}

// ---- Computed columns ----
// Users define an arithmetic formula referencing existing columns by
// [name] brackets. The evaluator substitutes resolved cell values and
// runs the resulting expression through flSafeExpr (Math.* and basic operators).

function asmEvalComputed(row, formula, allCols) {
  if (!formula) return '';
  // Build a substitution map: column LABEL → numeric value for this row.
  // We use labels (visible to the user) rather than keys.
  let expr = formula;
  const refRe = /\[([^\]]+)\]/g;
  let match;
  const seen = new Set();
  while ((match = refRe.exec(formula)) !== null) seen.add(match[1].trim());
  for (const ref of seen) {
    // Find the column by label (case-insensitive, trimmed)
    const target = allCols.find(c => (c.label || '').trim().toLowerCase() === ref.toLowerCase());
    if (!target) {
      // Try matching by short name (e.g. "Bread Flour" matches "Bread Flour (%)")
      const loose = allCols.find(c => (c.label || '').toLowerCase().startsWith(ref.toLowerCase() + ' '));
      if (!loose) return 'ERR: ' + ref + ' not found';
      const v = parseFloat(asmCellVal(row, loose));
      const safe = '\\[' + ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]';
      expr = expr.replace(new RegExp(safe, 'g'), Number.isFinite(v) ? '(' + v + ')' : 'NaN');
      continue;
    }
    const v = parseFloat(asmCellVal(row, target));
    const safe = '\\[' + ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]';
    expr = expr.replace(new RegExp(safe, 'g'), Number.isFinite(v) ? '(' + v + ')' : 'NaN');
  }
  try {
    // js/safe-expr.js: a shared view can carry this formula, so it is parsed and run here, never handed to the JS engine.
    const result = flSafeExpr(expr, [], { math: true })();
    if (!Number.isFinite(result)) return '';
    return _asmFmtNum(result);
  } catch (e) {
    return 'ERR';
  }
}

// Persist a process-factor value on the FORMULA (self-describing entry), synced to
// Pro cloud via _proHook. Empty clears it. Stored numeric when the whole cell is a
// number; a non-numeric entry is kept as typed (so it isn't silently truncated) but
// only numeric values feed the Analyze regression/RSM. Name/unit come from the def.
function _asmSaveFactorValue(rowId, colKey, rawVal) {
  const id = colKey.slice(7);
  const grain = (asmInit().rowGrain) || 'formulation';
  const field = _asmFactorFieldForGrain(grain);
  const kind = grain === 'batch' ? 'batch' : 'formulation';
  const entity = grain === 'batch'
    ? (db.batches || []).find(x => x.id === rowId)
    : (db.formulations || []).find(x => x.id === rowId);
  if (!entity) return;
  const def = _asmFactorDefs(_asmState.rows || [], grain).find(d => d.id === id)
           || (_asmDraftFactors || []).find(d => d.id === id)
           || { id, name: id, unit: '' };
  const arr = Array.isArray(entity[field]) ? entity[field].slice() : [];
  const i = arr.findIndex(x => x && x.id === id);
  const s = String(rawVal == null ? '' : rawVal).trim();
  if (s === '') {
    if (i >= 0) arr.splice(i, 1);
  } else {
    const isNum = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s);
    const entry = { id, name: def.name, unit: def.unit || '', value: isNum ? parseFloat(s) : s };
    if (i >= 0) arr[i] = entry; else arr.push(entry);
  }
  entity[field] = arr;
  if (typeof saveDB === 'function') saveDB();
  if (typeof _proHook === 'function') _proHook(kind, 'update', entity);
}

// Common process-factor units offered as a datalist (free-text still allowed) —
// these are display labels, NOT weigh-out units, so they're deliberately separate
// from db.customUnits (which drive mass/volume cost conversions).
const _ASM_FACTOR_UNITS = ['°C', '°F', 'K', 's', 'min', 'h', 'RPM', 'pH', 'bar', 'psi', 'kPa', '%', 'ppm', 'mm', 'µm', 'mL/min', 'g', 'mL'];

// Guess a sensible unit from the factor name, so the user usually just accepts the
// suggestion. Keyword → unit; returns '' when nothing matches.
function _asmRecommendFactorUnit(name) {
  const n = (name || '').toLowerCase();
  const has = (...ws) => ws.some(w => n.includes(w));
  if (has('ph')) return 'pH';
  if (has('temp', 'cure', 'bake', 'anneal', 'sinter')) return '°C';
  if (has('time', 'duration', 'dwell', 'hold', 'residence', 'mix ', 'stir', 'age', 'react')) return 'min';
  if (has('rpm', 'speed', 'agitation', 'shear', 'mixing')) return 'RPM';
  if (has('pressure', 'vacuum', 'vac')) return 'bar';
  if (has('humidity', ' rh', 'solids', 'conc')) return '%';
  if (has('gap', 'thickness', 'film')) return 'µm';
  if (has('flow')) return 'mL/min';
  return '';
}

// Live unit recommendation while typing the name — until the user edits the unit
// themselves (dataset.touched), after which we leave their choice alone.
function _asmFactorUnitSuggest(nameEl) {
  const u = document.getElementById('asm-factor-unit');
  if (!u || u.dataset.touched === '1') return;
  u.value = _asmRecommendFactorUnit(nameEl.value);
}

// "+ Factor" — add an ad-hoc numeric process-factor INPUT column (cure temp, mix
// time, RPM, pH, …) filled per row, so a recorded process condition can be analyzed
// as a DOE factor. One-step dialog (name + unit together, unit auto-recommended).
// Held as a draft column until first filled; values persist on each formula and
// sync. Formula grain only for now (PROCESS_FACTORS_PLAN §6).
// ---- Enter results: one grid for every run (Jun, 11 Dec, DOE-RESULTS-GRID-1211) ----
// A 4-run DOE took 8 dialogs to record one hardness value per run (a sample, then a report, each). Here: a row per
// formula in the matrix, a column per Test Method; Save files one report per row with values, on the formula's
// latest release sample (no storage condition), or a new sample when it has none. Scalar values only.
let _asmResGrid = null;
function _asmResGridFormulas() {
  return ((_asmState && _asmState.rows) || []).map(r => r && r._rowId).filter(id => id && !String(id).startsWith('_blend:'))
    .map(id => (db.formulations || []).find(f => f && f.id === id)).filter(Boolean);
}
function _asmResGridMethods() {
  const pend = (typeof _asmResGrid !== 'undefined' && _asmResGrid && _asmResGrid.newMethods) || [];
  return (db.parameters || []).filter(p => p && !p.retired && (p.type || 'scalar') === 'scalar').concat(pend)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}
// The grid writes reports, maybe samples, maybe Test Methods: the same abilities the normal forms ask, checked
// BEFORE anything is written (Jun, 11 Dec: a bulk entry must not be a back door, or half-save on a refusal).
// Returns the refusal message, or '' when allowed. Pro/Free: only a read-only member is refused.
function _asmResGridCapMissing(cap) {
  const g = typeof window !== 'undefined' ? window.FL_ROLE_GATE : null, caps = typeof window !== 'undefined' ? window.flMyCaps : null;
  if (g && Array.isArray(caps)) { const m = g.missing(caps, [cap]); return m ? g.message(caps, m) : ''; }
  if (typeof document !== 'undefined' && document.body && document.body.classList.contains('fv-viewer')) return flMsg('ui.gem.view_only_admin', null, "View-only access: ask a workspace admin for a role that can change this.");
  return '';
}
// The method's own instrument, so in-doubt and Out of service checks see these readings as they do a form's.
function _asmResGridEq(p) {
  return (p && p.equipmentId && (db.equipment || []).find(e => e && e.id === p.equipmentId && !e._trashed && !e.deletedAt)) || null;
}
// The run's sample a report will go on: its latest plain sample (not a batch's, not a stability pull), else none.
function _asmResGridSampleOf(fid) {
  return (db.samples || []).filter(s => s && s.formulationId === fid && !s.batchId && !s.deletedAt && !(typeof flStorageCondOf === 'function' && flStorageCondOf(s)))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0] || null;
}
function asmOpenResultsGrid() {
  if ((asmInit().rowGrain || 'formulation') !== 'formulation') { toast(flMsg('ui.asm.switch_formulas', null, "Switch the matrix to Formulas to enter results per run.")); return; }
  const no = _asmResGridCapMissing('result.enter');
  if (no) { toast(no); return; }
  const fs = _asmResGridFormulas();
  if (!fs.length) { toast(flMsg('ui.asm.no_formulas_yet', null, "No formulas in the matrix yet.")); return; }
  _asmResGrid = { cols: [], vals: {}, date: flTodayIso(), newMethods: [], review: false };
  // Start with the measured parameters the matrix already shows, so a second round lands in the same columns.
  const seen = new Set();
  fs.forEach(f => (db.samples || []).filter(s => s.formulationId === f.id).forEach(s => (db.testResults || []).filter(t => t.sampleId === s.id)
    .forEach(t => (t.measurements || []).forEach(m => { if (m && m.parameterId && !seen.has(m.parameterId) && _asmResGridMethods().some(p => p.id === m.parameterId)) { seen.add(m.parameterId); _asmResGrid.cols.push(m.parameterId); } }))));
  showModal(flMsg('ui.doe.enter_results', null, "Enter results"), '<div id="asm-resgrid"></div>', _asmResGridSave, 'mid', () => { _asmResGrid = null; }, flMsg('ui.test.review_label', null, "Review"));
  _asmResGridRender();
}
// The run's latest value for a method (any sample but a stability pull, batch samples too), shown grey in an empty cell.
function _asmResGridLast(fid, pid) {
  let best = null;
  (db.samples || []).filter(s => s && s.formulationId === fid && !(typeof flStorageCondOf === 'function' && flStorageCondOf(s)))
    .forEach(s => (db.testResults || []).filter(t => t && t.sampleId === s.id).forEach(t => (t.measurements || []).forEach(m => {
      if (!m || m.parameterId !== pid || m.value == null || String(m.value).trim() === '') return;
      const k = String(t.testDate || t.createdAt || '');
      if (!best || k >= best.k) best = { k, v: String(m.value).trim() };
    })));
  return best ? best.v : '';
}
function _asmResGridSpec(p) {
  const a = p && p.acceptanceCriteria;
  const lo = a && isFinite(parseFloat(a.min)) ? parseFloat(a.min) : null, hi = a && isFinite(parseFloat(a.max)) ? parseFloat(a.max) : null;
  return { lo, hi, text: lo != null && hi != null ? `${lo}–${hi}` : lo != null ? `≥ ${lo}` : hi != null ? `≤ ${hi}` : '' };
}
function _asmResGridOut(p, raw) {
  const v = parseFloat(flNumText(raw));
  if (!isFinite(v)) return false;
  const sp = _asmResGridSpec(p);
  return (sp.lo != null && v < sp.lo) || (sp.hi != null && v > sp.hi);
}
// Methods this lab measures most, for one-click columns on an empty grid.
function _asmResGridPopular(exclude) {
  const n = new Map();
  (db.testResults || []).forEach(t => (t.measurements || []).forEach(m => { if (m && m.parameterId) n.set(m.parameterId, (n.get(m.parameterId) || 0) + 1); }));
  return _asmResGridMethods().filter(p => !exclude.includes(p.id)).sort((a, b) => (n.get(b.id) || 0) - (n.get(a.id) || 0)).slice(0, 6);
}
function _asmResGridRender() {
  const host = document.getElementById('asm-resgrid'), G = _asmResGrid;
  if (!host || !G) return;
  if (G.review) {
    const { plan } = _asmResGridPlan(G);
    const modal = host.closest('.modal');
    if (modal) { modal.classList.remove('wide'); modal.classList.add('mid'); }
    const h = modal && modal.querySelector('.modal-header h3'); if (h) h.textContent = flMsg('ui.asm.review_results', null, "Review results");
    host.innerHTML = _asmResGridReviewHtml(G, plan);
    const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (btn) { btn.textContent = `Save ${plan.length} report${plan.length === 1 ? '' : 's'}`; btn.disabled = !!_asmResGridBlocker(G, plan); }
    return;
  }
  { const h = host.closest('.modal') && host.closest('.modal').querySelector('.modal-header h3'); if (h) h.textContent = flMsg('ui.doe.enter_results', null, "Enter results");
    const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary'); if (btn) btn.disabled = false; }
  const fs = _asmResGridFormulas(), methods = _asmResGridMethods();
  const cols = G.cols.map(id => methods.find(p => p.id === id)).filter(Boolean);
  const modal = host.closest('.modal');
  if (modal) { modal.classList.toggle('wide', cols.length > 3); modal.classList.toggle('mid', cols.length <= 3); }
  const opts = methods.filter(p => !G.cols.includes(p.id)).map(p => `<option value="${esc(p.name)}"></option>`).join('');
  const muted = 'color:var(--text-muted);font-weight:400';
  const head = cols.map(p => {
    const sp = _asmResGridSpec(p);
    return `<th class="asm-rg-col"><div class="asm-rg-colhead"><span>${esc(p.name)}${p.pending ? ' <span class="asm-rg-new">New</span>' : ''}</span><button type="button" class="asm-rg-x" aria-label="Remove ${esc(p.name)} column" onclick="_asmResGridDropCol('${escJsAttr(p.id)}')">${ICON.cross}</button></div>
      <div style="${muted};font-size:11px">${[p.defaultUnit ? esc(p.defaultUnit) : '', sp.text ? 'spec ' + esc(sp.text) : '', _asmResGridEq(p) ? `<span translate="no">${esc(_asmResGridEq(p).name || _asmResGridEq(p).uid || '')}</span>` : ''].filter(Boolean).join(' · ') || '&nbsp;'}</div></th>`;
  }).join('');
  const body = fs.map(f => `<tr><th scope="row" class="asm-rg-run"><div>${esc(f.name || f.uid || '')}</div>${f.uid && f.name ? `<div class="fl-val" translate="no" style="${muted};font-size:11px">${esc(f.uid)}</div>` : ''}</th>${cols.map(p => {
      const k = f.id + '|' + p.id, v = G.vals[k] == null ? '' : G.vals[k], last = _asmResGridLast(f.id, p.id);
      return `<td><input type="text" inputmode="decimal" class="asm-rg-in${_asmResGridOut(p, v) ? ' out' : ''}" data-k="${esc(k)}" value="${esc(v)}"${last ? ` placeholder="${esc(last)}"` : ''} aria-label="${esc(p.name)} for ${esc(f.name || f.uid || '')}" oninput="_asmResGridInput(this)" onblur="_asmResGridTidy(this)" onpaste="_asmResGridPaste(event, this)" onkeydown="_asmResGridKey(event, this)"></td>`;
    }).join('')}</tr>`).join('');
  const pop = cols.length ? [] : _asmResGridPopular(G.cols);
  host.innerHTML = `
    <div class="asm-rg-bar">
      <div class="asm-rg-add">
        <input id="asm-resgrid-add" list="asm-resgrid-methods" placeholder="${flMsg('ui.asm.method_ph', null, "Test method, e.g. Hardness")}" aria-label="${flMsg('ui.asm.add_col_aria', null, "Add a column")}" onkeydown="if(event.key==='Enter'){event.preventDefault();_asmResGridAddCol(this.value)}" />
        <datalist id="asm-resgrid-methods">${opts}</datalist>
        <button type="button" class="btn btn-secondary btn-sm" onclick="_asmResGridAddCol(document.getElementById('asm-resgrid-add').value)">${flMsg('ui.asm.add_col', null, "Add column")}</button>
      </div>
      <label class="asm-rg-date">Tested <input type="date" value="${esc(G.date)}" onchange="_asmResGrid && (_asmResGrid.date = this.value)" /></label>
    </div>
    ${cols.length ? `<div class="asm-rg-wrap"><table class="asm-rg"><thead><tr><th class="asm-rg-run">Run</th>${head}</tr></thead><tbody>${body}</tbody></table></div>
      <div class="asm-rg-foot" id="asm-resgrid-sum"></div>`
    : `<div class="asm-rg-empty">
        <div>${flMsg('ui.asm.rg_empty', null, "Add a column for each thing you measured. A new name becomes a Test Method.")}</div>
        ${pop.length ? `<div class="asm-rg-chips">${pop.map(p => `<button type="button" class="btn btn-secondary btn-sm" onclick="_asmResGridAddCol('${escJsAttr(p.name)}')">+ ${esc(p.name)}</button>`).join('')}</div>` : ''}
      </div>`}`;
  _asmResGridSummary();
}
function _asmResGridInput(el) {
  if (!_asmResGrid) return;
  _asmResGrid.vals[el.dataset.k] = el.value;
  const p = _asmResGridMethods().find(x => x.id === String(el.dataset.k).split('|')[1]);
  el.classList.toggle('out', _asmResGridOut(p, el.value));
  _asmResGridSummary();
}
// What Save will do, live: "3 reports · 1 new sample". The Save button says the count too.
function _asmResGridSummary() {
  const G = _asmResGrid, el = document.getElementById('asm-resgrid-sum');
  const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  if (!G) return;
  const runs = _asmResGridFormulas().filter(f => G.cols.some(pid => String(G.vals[f.id + '|' + pid] == null ? '' : G.vals[f.id + '|' + pid]).trim()));
  const fresh = runs.filter(f => !_asmResGridSampleOf(f.id)).length;
  const outN = document.querySelectorAll('#asm-resgrid input.out').length;
  if (el) el.innerHTML = runs.length
    ? flMsg('ui.asm.resgrid_summary', { n: runs.length, extra: (fresh ? ' · ' + flMsg('ui.asm.n_new_samples', { n: fresh }, `${fresh} new sample${fresh === 1 ? '' : 's'}`) : '') + (outN ? ' · <span style="color:var(--danger, #dc2626)">' + flMsg('ui.asm.out_of_spec_count', { n: outN }, `${outN} out of spec`) + '</span>' : '') }, `${runs.length} report${runs.length === 1 ? '' : 's'}${fresh ? ` · ${fresh} new sample${fresh === 1 ? '' : 's'}` : ''}${outN ? ` · <span style="color:var(--danger, #dc2626)">${outN} out of spec</span>` : ''}`)
    : flMsg('ui.asm.resgrid_paste_hint', null, "Paste a block from Excel into any cell. One report per run that has a value. Gray numbers are each run's last result.");
  if (btn) btn.textContent = runs.length ? flMsg('ui.asm.review_n_reports', { n: runs.length }, `Review ${runs.length} report${runs.length === 1 ? '' : 's'}`) : flMsg('ui.test.review_label', null, "Review");
}
// "4,200" becomes 4200 as you leave the cell, so what you see is what is saved.
function _asmResGridTidy(el) {
  const v = flNumText(el.value);
  if (v !== el.value) { el.value = v; _asmResGridInput(el); }
}
// A block from Excel fills down and across from the cell (round 14: 8 runs were typed one by one). A header row is
// skipped, and a first column of run names or IDs puts each value on its own run, whatever the order.
function _asmResGridPaste(ev, el) {
  const text = String((ev.clipboardData && ev.clipboardData.getData('text/plain')) || '').replace(/\r/g, '').replace(/\n+$/, '');
  if (!_asmResGrid || !/[\t\n]/.test(text)) return;   // one value: the browser's own paste
  ev.preventDefault();
  let rows = text.split('\n').map(r => r.split('\t').map(c => c.trim()));
  const fs = _asmResGridFormulas(), cols = _asmResGrid.cols, [fid, ...pid] = el.dataset.k.split('|');
  const key = s => String(s || '').trim().toLowerCase(), named = new Map();
  fs.forEach((f, i) => [f.name, f.uid].forEach(n => { const k = key(n); if (k) named.set(k, named.has(k) && named.get(k) !== i ? -1 : i); }));
  const num = c => /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(flNumText(c));
  const isRun = r => named.get(key(r[0])) >= 0;
  if (rows.length > 1 && !isRun(rows[0]) && !rows[0].some(num) && rows[0].some(Boolean)) rows = rows.slice(1);   // header
  const byName = rows[0].length > 1 && rows.filter(r => r.some(Boolean)).every(isRun);
  const dec = rows.some(r => r.some(c => /^[-+]?\d+,(\d{1,2}|\d{4,})$/.test(c))) || undefined;
  const r0 = fs.findIndex(f => f.id === fid), c0 = cols.indexOf(pid.join('|'));
  let n = 0, over = 0;
  rows.forEach((r, i) => (byName ? r.slice(1) : r).forEach((c, j) => {
    if (!c) return;
    const f = fs[byName ? named.get(key(r[0])) : r0 + i], p = cols[c0 + j];
    if (!f || !p) { over++; return; }
    _asmResGrid.vals[f.id + '|' + p] = flNumText(c, dec); n++;
  }));
  _asmResGridRender();
  const back = [...document.querySelectorAll('#asm-resgrid input[data-k]')].find(x => x.dataset.k === fid + '|' + pid.join('|'));
  if (back) back.focus();
  if (typeof toast === 'function') toast(flMsg('ui.asm.pasted_values', { n, overNote: over ? ' ' + flMsg('ui.asm.paste_over', { over }, `${over} didn't fit: add their columns or start higher.`) : '' }, `Pasted ${n} value${n === 1 ? '' : 's'}.${over ? ' ' + flMsg('ui.asm.paste_over', { over }, `${over} didn't fit: add their columns or start higher.`) : ''}`));
}
// Enter moves down the column, like a spreadsheet.
function _asmResGridKey(ev, el) {
  if (ev.key !== 'Enter') return;
  ev.preventDefault();
  const all = [...document.querySelectorAll('#asm-resgrid input[data-k]')], td = el.closest('td'), tr = el.closest('tr');
  const ci = [...tr.children].indexOf(td), next = tr.nextElementSibling;
  const n = next && next.children[ci] && next.children[ci].querySelector('input');
  (n || all[all.indexOf(el) + 1] || el).focus();
}
function _asmResGridAddCol(name) {
  const G = _asmResGrid, nm = String(name || '').trim();
  if (!G || !nm) return;
  let p = _asmResGridMethods().find(x => String(x.name || '').trim().toLowerCase() === nm.toLowerCase());
  // A new name waits as a pending method: it becomes a Test Method only when the reports are saved (Cancel leaves nothing).
  if (!p) {
    const no = _asmResGridCapMissing('library.edit');
    if (no) { flRefuse(flMsg('ui.asm.not_method_yet', { nm, no }, `${nm} isn't a Test Method yet. ${no}`)); return; }
    // "Soil removal (%)" is Soil removal in %, as the paste importer reads it: the unit belongs in the unit,
    // not in the method's name, where it followed every result around (dogfood 25 Dec).
    const nu = (typeof _trNameUnit === 'function') ? _trNameUnit(nm) : { name: nm, unit: '' };
    const known = nu.unit && _asmResGridMethods().find(x => String(x.name || '').trim().toLowerCase() === nu.name.toLowerCase());
    if (known) { p = known; }
    else p = { id: 'new:' + (nu.unit ? nu.name : nm).toLowerCase(), name: nu.unit ? nu.name : nm, type: 'scalar', defaultUnit: nu.unit || '', pending: true };
    if (!known) G.newMethods.push(p);
  }
  if (!G.cols.includes(p.id)) G.cols.push(p.id);
  _asmResGridRender();
  requestAnimationFrame(() => { const el = document.querySelector(`#asm-resgrid input[data-k$="|${p.id}"]`); if (el) el.focus(); });
}
function _asmResGridDropCol(id) {
  if (!_asmResGrid) return;
  _asmResGrid.cols = _asmResGrid.cols.filter(x => x !== id);
  _asmResGrid.newMethods = (_asmResGrid.newMethods || []).filter(x => x.id !== id);
  _asmResGridRender();
}
// What Save would file: { plan: [{ f, ms: [{ p, raw }] }], bad: [values that are not numbers] }.
function _asmResGridPlan(G) {
  const methods = _asmResGridMethods(), bad = [];
  const plan = _asmResGridFormulas().map(f => {
    const ms = G.cols.map(pid => {
      const raw = flNumText(G.vals[f.id + '|' + pid]);
      if (!raw) return null;
      if (!isFinite(parseFloat(raw)) || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(raw)) { bad.push(raw); return null; }
      const p = methods.find(x => x.id === pid);
      return p ? { p, raw } : null;
    }).filter(Boolean);
    return { f, ms };
  }).filter(x => x.ms.length);
  return { plan, bad };
}
// Step 2 of Save (Jun, 11 Dec: a bulk write deserves a look first): what each run gets, on which sample, which
// values are out of spec, and which Test Methods will be made. Back returns to the grid with everything kept.
function _asmResGridReviewHtml(G, plan) {
  const newM = (G.newMethods || []).filter(m => G.cols.includes(m.id) && plan.some(x => x.ms.some(y => y.p.id === m.id)));
  const fresh = plan.filter(x => !_asmResGridSampleOf(x.f.id)).length;
  const outN = plan.reduce((n, x) => n + x.ms.filter(y => _asmResGridOut(y.p, y.raw)).length, 0);
  const muted = 'color:var(--text-muted);font-size:11px';
  const block = _asmResGridBlocker(G, plan);
  const oos = [...new Map(plan.flatMap(x => x.ms.map(y => _asmResGridEq(y.p))).filter(e => e && e.status === 'Out of service').map(e => [e.id, e])).values()];
  const rows = plan.map(({ f, ms }) => {
    const smp = _asmResGridSampleOf(f.id);
    return `<tr><th scope="row" class="asm-rg-run"><div>${esc(f.name || f.uid || '')}</div>${f.uid && f.name ? `<div class="fl-val" translate="no" style="${muted}">${esc(f.uid)}</div>` : ''}</th>
      <td>${smp ? `<span class="fl-val" translate="no">${esc(smp.uid || '')}</span>` : '<span class="asm-rg-new">' + flMsg('ui.asm.new_sample', null, "New sample") + '</span>'}</td>
      <td>${ms.map(({ p, raw }) => `<span class="asm-rg-val${_asmResGridOut(p, raw) ? ' out' : ''}">${esc(p.name)} <strong>${esc(raw)}</strong>${p.defaultUnit ? ' ' + esc(p.defaultUnit) : ''}</span>`).join('')}</td></tr>`;
  }).join('');
  return `<div class="asm-rg-review">
    <div class="asm-rg-lead">Save files <strong>${plan.length} test report${plan.length === 1 ? '' : 's'}</strong>, tested ${esc(G.date || '')}${fresh ? `, and makes <strong>${fresh} new sample${fresh === 1 ? '' : 's'}</strong>` : ''}. ${flMsg('ui.asm.existing_reports_unchanged', null, "Existing reports are not changed.")}</div>
    ${newM.length ? `<div class="asm-rg-note">New Test Method${newM.length === 1 ? '' : 's'}, with a unit: ${newM.map(m => `<strong>${esc(m.name)}</strong> <input type="text" value="${esc(m.defaultUnit || '')}" placeholder="unit" aria-label="Unit for ${esc(m.name)}" oninput="_asmResGridSetNewUnit('${escJsAttr(m.id)}', this.value)" style="width:70px;padding:2px 6px;font-size:12px;border:1px solid var(--border);border-radius:6px">`).join(' · ')}. Specs go in Test Methods.</div>` : ''}
    ${(() => { const onB = plan.filter(x => !_asmResGridSampleOf(x.f.id) && (db.samples || []).some(sm => sm && sm.formulationId === x.f.id && sm.batchId)).length;
      return onB ? `<div class="asm-rg-note">${onB} run${onB === 1 ? '\'s' : 's\''} results so far are on batch samples. ${flMsg('ui.asm.grid_files_formula', null, `The grid files on the formula, so ${onB === 1 ? 'it gets' : 'they get'} a new sample apart from ${onB === 1 ? 'its batch' : 'their batches'}. To keep results with a batch, enter them on the batch's sample.`)}</div>` : ''; })()}
    ${block ? `<div class="asm-rg-note bad"><strong>${flMsg('ui.asm.cant_save', null, "Can't save:")}</strong> ${esc(block)}</div>` : ''}
    ${oos.length ? `<div class="asm-rg-note">${oos.map(e => `<strong translate="no">${esc(e.name || e.uid || '')}</strong>`).join(', ')} ${oos.length === 1 ? 'is' : 'are'} Out of service: ${oos.length === 1 ? 'its' : 'their'} ${flMsg('ui.asm.readings_marked', null, "readings will be marked, as on a test report.")}</div>` : ''}
    ${outN ? `<div class="asm-rg-note bad">${outN} value${outN === 1 ? ' is' : 's are'} out of spec. ${outN === 1 ? 'It saves' : 'They save'} ${flMsg('ui.asm.out_of_spec_saves', null, "as entered.")}</div>` : ''}
    <div class="asm-rg-wrap"><table class="asm-rg"><thead><tr><th class="asm-rg-run">Run</th><th>Sample</th><th>Values</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div style="margin-top:10px"><button type="button" class="btn btn-secondary btn-sm" onclick="_asmResGridBack()">${flMsg('ui.asm.back_edit', null, "Back to edit")}</button></div>
  </div>`;
}
// What the person's role can't do in this save, or ''. Checked for the whole plan before the first write.
function _asmResGridBlocker(G, plan) {
  const r = _asmResGridCapMissing('result.enter');
  if (r) return r;
  const fresh = plan.filter(x => !_asmResGridSampleOf(x.f.id)).length;
  if (fresh) { const b = _asmResGridCapMissing('batch.record'); if (b) return `${fresh} run${fresh === 1 ? ' has' : 's have'} ${flMsg('ui.asm.no_sample_to_file', null, "no sample to file on.")} ${b}`; }
  const newM = (G.newMethods || []).filter(m => plan.some(x => x.ms.some(y => y.p.id === m.id)));
  if (newM.length) { const l = _asmResGridCapMissing('library.edit'); if (l) return `New Test Method${newM.length === 1 ? '' : 's'} (${newM.map(m => m.name).join(', ')}). ${l}`; }
  return '';
}
// A new method's unit, typed in the review (dogfood 15 Dec: lap shear went in with no unit and no place to give one).
function _asmResGridSetNewUnit(id, v) {
  const m = ((_asmResGrid && _asmResGrid.newMethods) || []).find(x => x.id === id);
  if (m) m.defaultUnit = String(v || '').trim();
}
function _asmResGridBack() {
  if (!_asmResGrid) return;
  _asmResGrid.review = false;
  _asmResGridRender();
}
function _asmResGridSave() {
  const G = _asmResGrid;
  if (!G) return;
  const { plan, bad } = _asmResGridPlan(G);
  if (bad.length) { flRefuse(`Not a number: ${bad.slice(0, 3).join(', ')}`); return false; }
  if (!plan.length) { flRefuse(flMsg('ui.asm.type_value', null, "Type at least one value.")); return false; }
  if (!G.review) { G.review = true; _asmResGridRender(); return false; }   // first press: review, nothing written yet
  const block = _asmResGridBlocker(G, plan);
  if (block) { flRefuse(block); return false; }
  const who = typeof flMyName === 'function' ? (flMyName() || '') : '';
  const made = new Map();   // pending method id -> real Test Method, made only now
  const real = p => {
    if (!p.pending) return p;
    if (!made.has(p.id)) made.set(p.id, createParameter(p.defaultUnit ? { name: p.name, defaultUnit: p.defaultUnit } : { name: p.name }));
    return made.get(p.id);
  };
  let newSamples = 0;
  plan.forEach(({ f, ms }) => {
    let smp = _asmResGridSampleOf(f.id);
    if (!smp) { smp = createSample({ formulationId: f.id, name: `${f.name || f.uid} sample`, status: 'Prepared', preparedDate: G.date, preparedBy: who, quantity: '', unit: 'g' }); newSamples++; }
    const measurements = ms.map(({ p, raw }) => { const q = real(p), eq = _asmResGridEq(q); return { id: uid(), type: 'scalar', valueType: 'Numerical', parameter: q.name, parameterId: q.id, value: raw,
      unit: q.defaultUnit || '', method: q.defaultMethod || '', specRaw: q.specRaw || '', acceptanceCriteria: q.acceptanceCriteria || null, notes: '',
      ...(eq ? { equipmentId: eq.id, instrument: eq.name || '' } : {}) }; });
    // Out of service: the same mark a test report's save leaves.
    if (typeof flStampOosReadings === 'function') flStampOosReadings(measurements, { equipmentId: '', instrument: '' }, null);
    createTestResult({ sampleId: smp.id, testDate: G.date, reportName: `${f.name || f.uid} results`, templateId: null, performedBy: who, measurements });
  });
  _asmResGrid = null;
  toast(flMsg('ui.asm.saved_reports', { n: plan.length, extra: (newSamples ? `, ${flMsg('ui.asm.n_new_samples', { n: newSamples }, `${newSamples} new sample${newSamples === 1 ? '' : 's'}`)}` : '') + (made.size ? `, ${flMsg('ui.asm.n_new_methods', { n: made.size }, `${made.size} new Test Method${made.size === 1 ? '' : 's'}`)}` : '') }, `Saved ${plan.length} report${plan.length === 1 ? '' : 's'}${newSamples ? `, ${newSamples} new sample${newSamples === 1 ? '' : 's'}` : ''}${made.size ? `, ${made.size} new Test Method${made.size === 1 ? '' : 's'}` : ''}`), 'success');
  setTimeout(() => renderDoeMatrix(), 0);
}

function asmAddFactorColumn() {
  const opts = _ASM_FACTOR_UNITS.map(u => `<option value="${esc(u)}"></option>`).join('');
  const noun = ((asmInit().rowGrain) === 'batch') ? 'batch' : 'formula';
  showModal(flMsg('ui.asm.add_factor_col', null, "Add process-factor column"), `
    <div class="form-grid">
      <div class="form-group span-2">
        <div style="font-size:13px;color:var(--text-muted);line-height:1.5">
          Add an editable numeric column for a recorded process condition (cure temp, mix time, RPM, pH, …).
          Fill it per ${noun}; it becomes a DOE <strong>input</strong> in scatter, heatmap, 3D / contour and the Designer.
        </div>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.asm.factor_name_req', null, "Factor name *")}</label>
        <input id="asm-factor-name" placeholder="${flMsg('ui.asm.factor_ph', null, "e.g. Cure temp, Mix time, RPM, pH")}" oninput="_asmFactorUnitSuggest(this)" onkeydown="if(event.key==='Enter'){event.preventDefault();submitModal();}" />
      </div>
      <div class="form-group">
        <label>Unit</label>
        <input id="asm-factor-unit" list="asm-factor-units" placeholder="${flMsg('ui.asm.unit_ph', null, "auto — e.g. °C, min, RPM")}" oninput="this.dataset.touched='1'" onkeydown="if(event.key==='Enter'){event.preventDefault();submitModal();}" />
        <datalist id="asm-factor-units" data-fl-order="source">${opts}</datalist>
      </div>
    </div>
  `, () => {
    const nameEl = document.getElementById('asm-factor-name');
    const nm = (nameEl?.value || '').trim();
    if (!nm) { if (nameEl) nameEl.focus(); return false; }   // keep the modal open
    const unit = (document.getElementById('asm-factor-unit')?.value || '').trim();
    const fid = 'fac_' + uid();
    // Draft is scoped to the grain it was added at (formula vs batch) so it doesn't
    // appear as an empty column in the other grain.
    _asmDraftFactors.push({ id: fid, name: nm, unit, grain: (asmInit().rowGrain) || 'formulation' });
    renderDoeMatrix();
    // Refocus the table on the just-added column so it's immediately visible, with
    // a brief flash so the eye lands on it.
    requestAnimationFrame(() => {
      const th = document.querySelector(`th[data-ckey="factor:${fid}"]`);
      if (!th) return;
      if (th.scrollIntoView) th.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
      const prev = th.style.background;
      th.style.transition = 'background .4s'; th.style.background = 'var(--dk-blue-bg, #c7d2fe)';
      setTimeout(() => { th.style.background = prev; }, 700);
    });
    if (typeof toast === 'function') toast(flMsg('ui.asm.added_factor', { nm, noun }, `Added factor "${nm}". Double-click a cell to enter its value per ${noun}.`));
  }, false, null, flMsg('ui.asm.add_col_confirm', null, "Add column"));
  requestAnimationFrame(() => document.getElementById('asm-factor-name')?.focus());
}

// Delete a process-factor column: drop its draft and clear the value from every
// formula that carried it. Confirmed — it removes recorded data.
function asmDeleteFactorColumn(id) {
  const grain = (asmInit().rowGrain) || 'formulation';
  const def = _asmFactorDefs(_asmState.rows || [], grain).find(d => d.id === id) || { name: id };
  const field = _asmFactorFieldForGrain(grain);
  const kind = grain === 'batch' ? 'batch' : 'formulation';
  const list = grain === 'batch' ? (db.batches || []) : (db.formulations || []);
  const doDelete = () => {
    _asmDraftFactors = (_asmDraftFactors || []).filter(d => d.id !== id);
    let touched = 0;
    list.forEach(e => {
      if (!Array.isArray(e[field])) return;
      const next = e[field].filter(x => x && x.id !== id);
      if (next.length !== e[field].length) {
        e[field] = next; touched++;
        if (typeof _proHook === 'function') _proHook(kind, 'update', e);
      }
    });
    if (touched && typeof saveDB === 'function') saveDB();
    renderDoeMatrix();
  };
  if (typeof confirmDataAction === 'function') {
    confirmDataAction({ title: `Delete "${esc(def.name)}"?`, message: flMsg('ui.asm.factor_del_msg', null, "Its values are cleared from every formula."), confirmLabel: 'Delete', danger: true, onConfirm: doDelete });
  } else doDelete();
}

function asmAddComputed() {
  promptModal({
    title: flMsg('ui.asm.computed_col', null, "Computed column"),
    message: flMsg('ui.asm.computed_name', null, "Computed column name:"),
    confirmLabel: flMsg('ui.tour.next', null, "Next"),
    onSubmit: (name) => {
      if (!name) return;
      promptModal({
        title: flMsg('ui.asm.computed_formula', null, "Computed column formula"),
        message: flMsg('ui.asm.formula_hint', null, 'Formula — reference other columns in [brackets].\nE.g. "[Tensile strength (MPa)] / [Density (g/mL)]" or "[Sugar] * 1.05".'),
        confirmLabel: 'Add',
        onSubmit: (formula) => {
          if (!formula) return;
          const asm = asmInit();
          asm.computed.push({ id: 'comp_' + uid(), name: name.trim(), formula: formula.trim() });
          saveDB();
          renderDoeMatrix();
        }
      });
    }
  });
}

function asmEditComputed(id) {
  const asm = asmInit();
  const c = asm.computed.find(x => x.id === id);
  if (!c) return;
  promptModal({
    title: flMsg('ui.asm.edit_formula_for', { name: c.name }, `Edit formula for "${c.name}"`),
    defaultValue: c.formula,
    confirmLabel: 'Save',
    required: false,
    onSubmit: (f) => {
      c.formula = (f || '').trim();
      saveDB();
      renderDoeMatrix();
    }
  });
}

function asmDeleteComputed(id, _confirmed) {
  const asm = asmInit();
  const c = asm.computed.find(x => x.id === id);
  if (!c) return;
  if (!_confirmed) { confirmDataAction({ title: `Delete "${esc(c.name)}"?`, message: '', confirmLabel: 'Delete', danger: true, onConfirm: () => asmDeleteComputed(id, true) }); return; }
  asm.computed = asm.computed.filter(x => x.id !== id);
  saveDB();
  renderDoeMatrix();
}

// ============================================================
// ANALYZE WORKSPACE — full-screen stats overlay
//   - Scatter view with linear/quadratic trendlines + stats panel
//   - Correlation heatmap (Pearson/Spearman) with click-through
//   - Per-row color overrides, point shapes, point linking
// ============================================================

const _ASM_PALETTE = ['#2563eb','#dc2626','#16a34a','#d97706','#7c3aed','#db2777','#0d9488','#ea580c','#4338ca','#65a30d'];
// Color-blind-friendly Okabe-Ito palette (all 8 distinguishable for
// deuteranopia and protanopia, the two most common colorblindness types).
const _ASM_PALETTE_CB = ['#0072B2','#D55E00','#009E73','#CC79A7','#56B4E9','#E69F00','#F0E442','#999999','#000000','#0072B2'];
function _asmSeriesPalette() {
  return _asmAnalyze.colorBlindMode ? _ASM_PALETTE_CB : _ASM_PALETTE;
}
const _ASM_SHAPES  = ['circle','rect','triangle','rectRot','star','crossRot'];

// Stats helpers (_stat*, _normalCDF, _pFromT, _sigStars, _bhAdjust,
// _rCI95, _tCrit95, _statLOESS, _statOLS/Poly2/Pearson/Spearman,
// _hclustOrder, _asmClusterOrder, _solveLinear, _statBilinear/RSM,
// _statMultiRegression, _statLOOCV, _statSampleInputSpace/Simplex,
// _statGridSearch, _statPareto, _statDesirability, _statNormalCDF,
// _statTToP, _statInvertMatrix, _statNormalInverseCDF, _mat3Inv,
// _asmFadeColor, _ranks) moved to js/views/assembler-stats.js —
// loaded BEFORE this file so the function names are globally
// available by the time anything calls them.

// ---- Analyze workspace state ---------------------------------------

let _asmAnalyze = {
  open: false,
  view: 'heatmap',  // 'scatter' | 'heatmap' | '3d' — Analyze lands on the Correlation Heatmap (best overview of many factors × responses from a Send-to-DOE set); switch to Scatter/Designer from the tabs
  xKey: null, yKey: null, zKey: null,
  colorKey: '', shapeKey: '',
  trendline: 'linear',         // 'none' | 'linear' | 'quadratic' | 'loess'
  trendlinePerSeries: true,
  scatterCompareAll: false,    // B2: overlay all three model types simultaneously
  showLabels: false,
  linkOrderKey: '',
  xLog: false, yLog: false,
  xMin: '', xMax: '', yMin: '', yMax: '',
  hideGrid: false,             // stored inverted like every chart host: unset = grid shown
  corrType: 'auto',            // 'auto' (Spearman for composition matrices, else Pearson) | 'pearson' | 'spearman'
  showCorrValues: true,
  // Heatmap layout: 'io' = inputs (X) × outputs (Y), 'oi' = transposed,
  // 'all' = the original symmetric all-numeric matrix.
  heatmapMode: 'io',
  hmShowList: true,
  hmMaskInsig: false,
  hmCluster: false,
  hmListMinR: 0.3,
  hmListSort: { col: 'absR', dir: 'desc' },  // col: rank|x|y|r|absR|p|n
  hmListColW: { x: 280, y: 280 },            // user-resized widths (px)
  hmFilter: '',          // free-text label filter (matches input OR output)
  hmFDR: false,          // apply Benjamini-Hochberg FDR correction
  hmMinN: 0,             // fade cells where n < this threshold (0 = off)
  // Drill-down breadcrumb: when scatter is opened from a heatmap cell or
  // list row, this records where to return + which cell to flash.
  scatterReturnTo: null,
  // Scatter view
  showCI: false,         // shaded 95% confidence band around linear fit
  extendFit: false,          // extrapolate the LINEAR fit (faded dashed) out to the axis edges
  dataEllipse: false,        // 95% data (concentration) ellipse from the X-Y covariance
  dataEllipsePerSeries: false, // one ellipse per color-by series instead of one over all
  brushMode: false,      // drag-a-rectangle selection mode
  brushSelectionIds: new Set(),
  labelOutliers: false,  // auto-label points where |residual| > 2σ
  sizeKey: '',           // bubble-size column key
  // Accessibility / presentation
  colorBlindMode: false,  // swap red/blue for color-blind-safe palette
  darkPlot: false,         // dark theme for plots (toggles body.asm-darkplots)
  fullScreen: false,       // false = fitted in the page beside the sidebar, like every other Analyze view (29 Oct)
  // ---- Designer (predictor) tab ----
  designerInputs: [],      // array of column keys used as model inputs
  designerOutputs: [],     // array of column keys to predict
  designerModelType: 'quadratic-int',   // 'linear' | 'quadratic' | 'quadratic-int'
  // Which SURROGATE fits the data. 'poly' is the default and the right choice at
  // typical DOE sizes; 'gp' is a Gaussian process, worth it only once there are
  // enough runs to pin one down (see gpIsWorthwhile). The model type above is
  // meaningless under 'gp' — a GP has no model form to pick.
  designerSurrogate: 'poly',            // 'poly' | 'gp'
  designerSliders: {},     // { colKey: current slider value }
  designerLOOCV: false,    // toggle leave-one-out CV diagnostic
  // Per-input response curves drawn in the slider rows. On by default: seeing
  // what the model does is the reason to open the Designer at all.
  designerShowProfiles: true,
  designerProfileOutput: null,   // which output the response curves plot (null = auto)
  // Inverse design / Pareto state
  designerTargets: {},      // { outputKey: { mode: 'off'|'hit'|'min'|'max'|'range', val, val2 } }
  designerCandidates: [],   // last search results (sorted ascending by score)
  designerShowCandidates: false,
  designerParetoOnly: false,
  designerSearchCount: 5000,
  // Mixture mode: when on, selected Inputs are treated as a mixture
  // summing to designerMixtureTotal (default 100). Sliders auto-rebalance
  // when one is dragged, and the grid search samples valid simplex points.
  designerMixture: false,
  designerMixtureTotal: 100,
  designerMixtureAuto: false,     // on because every run totals the same, not because you ticked it
  designerMixtureTouched: false,  // you ticked or unticked it: stands until the matrix is rescoped
  designerShowDiag: false,
  designerDiagOutput: '',
  designerShowTornado: false,
  designerShowCoeffs: false,
  designerScoreType: 'rmse',   // 'rmse' (sum sq norm err) | 'desirability' (geometric mean Derringer-Suich)
  // ---- Contour plot tab ----
  contourXKey: '',
  contourYKey: '',
  contourZKey: '',
  contourModelType: 'quadratic-int',
  contourOthers: {},        // { colKey: fixed value }
  contourGrid: 60,          // N×N evaluation resolution
  contourShowLines: true,
  contourShowPoints: true,
  contourShowLabels: false,   // draw each overlaid point's formula/row label
  contourShowOptimum: true,   // mark the response max (▲) and min (▼) in the current slice
  contourNumLevels: 10,
  // User annotations on the current scatter/3D view. Each entry:
  //   { id, view, x, y, html, bg } where x/y are data-coords (scatter)
  //   or screen-coords (3D). Background "bg" is true/false (opaque/transp).
  annotations: [],
  _annotPlacing: false,
  // 3D-specific
  surfaceMode: 'rsm',          // 'none' | 'plane' | 'rsm'
  surfaceFloorContours: true,  // project the surface's iso-z lines onto the base plane (surfc-style)
  surfaceResiduals: false,     // vertical stems from each point to the fitted surface (fit diagnostic)
  show3DLabels: false,         // draw each 3D point's row/formula label (like scatter's Show row labels)
  cam: { azimuth: -35, elevation: 25, zoom: 1.0, zExag: 1 },
  numericCols: [], colorByCols: [], allCols: [],
};
// What each saved Analyze setting is before anyone changes it (Jun, 4 Nov). A view's snapshot leaves out what was
// unset when it was saved, so "missing" means "at its default": loading a view puts those back to the default (not the
// viewer's own), and a view is compared with the screen in full (_asmViewAnalyzeFull).
const _ASM_ANALYZE_DEFAULTS = (() => { const o = {}; for (const k of _ASM_ANALYZE_PERSIST_KEYS) if (_asmAnalyze[k] !== undefined) o[k] = JSON.parse(JSON.stringify(_asmAnalyze[k])); return o; })();
function _asmViewAnalyzeFull(an) {
  const out = {};
  for (const k of _ASM_ANALYZE_PERSIST_KEYS) {
    if (_ASM_VIEW_SKIP_ANALYZE.includes(k)) continue;
    const v = an && an[k] !== undefined ? an[k] : _ASM_ANALYZE_DEFAULTS[k];
    if (v !== undefined) out[k] = v;
  }
  // Settings whose unset state is one of the choices: written as that choice, so picking it equals leaving it.
  out.dsScope = out.dsScope === 'matrix' ? 'matrix' : 'project';             // unset shows Project (the matrix when no project can be mapped)
  out.dsMode = out.dsMode === 'role' || out.dsMode === 'pca' ? out.dsMode : 'auto';   // unset = Ingredients (auto)
  if (!out.dsColorKey) delete out.dsColorKey;                                // '' = none = unset
  return out;
}

// Input/output classification for the analyze layer. Pasted-data columns
// carry an explicit DOE role (c.role); the app's own grains fall back to the
// key-prefix heuristic (composition/computed = input, test params + cost =
// output). Used by the Designer picker, heatmap IO axes, scatter, etc. so a
// single source of truth keeps them consistent.
function _asmColIsInput(c)  { return c && (c.role ? c.role === 'input'  : (c.key.startsWith('ing:') || c.key.startsWith('comp:') || (c.key.startsWith('theo:') && c.numericLike !== false) || c.key.startsWith('factor:'))); }
// Composition columns that change across the rows first, the rest after, each in its own order: a use-level ladder's one
// ingredient sat off screen behind twelve that never move (24 Dec). A dragged or pinned column still wins.
function _asmVaryFirst(cols, rows) {
  if (!rows || rows.length < 2 || cols.length < 2) return cols;
  const moves = c => { const vs = rows.map(r => parseFloat(asmCellVal(r, c))).map(v => Number.isFinite(v) ? v : 0); return Math.max(...vs) - Math.min(...vs) > 1e-6; };
  const on = new Set(cols.filter(moves));
  return on.size && on.size < cols.length ? [...cols.filter(c => on.has(c)), ...cols.filter(c => !on.has(c))] : cols;
}
// Inputs that change across the rows in view. One held at the same amount in every run (a DOE built on a base: its
// seeds, its salt) tells a model nothing and costs it terms (17 Nov: a 15-run Box-Behnken opened on "Not enough data").
function _asmVaryingInputs(cols) {
  const rows = (typeof _asmState !== 'undefined' && _asmState && _asmState.rows) || [];
  if (rows.length < 2) return cols;
  const out = cols.filter(c => {
    const vs = rows.map(r => parseFloat(asmCellVal(r, c))).filter(Number.isFinite);
    return vs.length < 2 || Math.max(...vs) - Math.min(...vs) > 1e-9;
  });
  return out.length >= 2 ? out : cols;
}
function _asmColIsOutput(c) { return c && (c.role ? c.role === 'output' : (c.key.startsWith('param:') || c.key === 'cost:perkg')); }

// A 3D response surface reads as "two factors (X, Y) → response (Z)", so its
// natural default is input, input, output — unlike the scatter's input→output
// cause/effect axes (X and Y are shared). Bias the surface axes when they aren't
// already such a triple, so a fresh surface opens meaningful; a deliberate setup
// (x,y inputs + z output) is left alone.
// A note card inside a plot (the 52e empty state); html null removes it. `top` keeps the points visible. 3D redraws on
// every drag, so an unchanged note isn't touched.
function _asmPlotNote(host, html, top) {
  if (!host) return;
  let note = host.querySelector(':scope > .asm-plot-empty');
  if (!html) { if (note) note.remove(); return; }
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  if (!note) { note = document.createElement('div'); note.className = 'asm-plot-empty'; host.appendChild(note); }
  note.classList.toggle('asm-plot-empty-top', !!top);
  if (note.dataset.html !== html) { note.dataset.html = html; note.innerHTML = html; }
}
// The rows a plot of these columns can actually draw: "60 rows", or "5 of 232 rows".
function _asmRowsLabel(cols) {
  const rows = (_asmState && _asmState.rows) || [], list = cols.filter(Boolean);
  const n = rows.filter(r => list.every(c => Number.isFinite(parseFloat(asmCellVal(r, c))))).length;
  return n === rows.length ? `${n} rows` : `${n} of ${rows.length} rows`;
}
// Design Space maps formulas; a pasted table maps too, its rows as recipes from their amount columns (36m, Jun 11 Dec).
// Off only for a pasted table with fewer than 2 amount columns: nothing varies on a composition map.
function _asmDesignSpaceOn() {
  if (asmInit().rowGrain !== 'paste') return true;
  return typeof _asmDsPasteInfo === 'function' && _asmDsPasteInfo().inputs.length >= 2;
}
function _asmEnsureSurfaceAxes() {
  const cols = (_asmAnalyze && _asmAnalyze.numericCols) || [];
  const ins  = cols.filter(_asmColIsInput);
  const outs = cols.filter(_asmColIsOutput);
  if (ins.length < 2 || outs.length < 1) return;   // not enough to form a surface
  const isIn  = k => ins.some(c => c.key === k);
  const isOut = k => outs.some(c => c.key === k);
  const alreadyGood = isIn(_asmAnalyze.xKey) && isIn(_asmAnalyze.yKey)
    && _asmAnalyze.xKey !== _asmAnalyze.yKey && isOut(_asmAnalyze.zKey);
  // Good axes with too few rows for a surface (5 of 232) move to a fuller set, and say so; a hand-off from Contour keeps its own.
  const _keep = alreadyGood ? [_asmAnalyze.xKey, _asmAnalyze.yKey, _asmAnalyze.zKey].map(k => cols.find(c => c.key === k)) : null;
  const _keepN = _keep ? (_asmState.rows || []).filter(r => _keep.every(c => Number.isFinite(parseFloat(asmCellVal(r, c))))).length : 0;
  if (alreadyGood && (_keepN >= 6 || _asmAnalyze._bridgeHop)) return;
  // Pick a *meaningful, drawable* triple, not just the first columns. The surface
  // can only use rows where X, Y AND Z are all present, so the governing metric
  // is the JOINT coverage of the triple — a per-column count would happily pick
  // three columns that never co-occur (as they don't in a heterogeneous set of
  // formulas that each use different ingredients). We pick greedily — Z, then the
  // input that co-occurs with it most, then the input that best completes the
  // triple — bucketing coverage so category and spread can break ties:
  //   coverage bucket (>=6 fit-capable / >=3 drawable / else) → category → spread
  // Category bias: a formulator wants a response over real composition factors,
  // so ingredients (ing:/comp:) lead X/Y and measured params (param:) lead Z,
  // with derived theo:/cost columns behind. Spread is coefficient of variation
  // (SD / |mean|) — unit-free, so a 0–1 mass fraction and a 0–200 KU viscosity
  // compare fairly, and a factor held flat (which makes a degenerate surface)
  // sinks. For a homogeneous DOE run every column is fully populated, so joint
  // coverage ties across the board and this reduces to category-then-spread.
  const rows = _asmState.rows || [];
  const finite = (r, c) => Number.isFinite(parseFloat(asmCellVal(r, c)));
  const joint = (set) => rows.reduce((n, r) => n + (set.every(c => finite(r, c)) ? 1 : 0), 0);
  const covBucket = (n) => (n >= 6 ? 0 : n >= 3 ? 1 : 2);
  const cv = (col) => {
    const v = rows.map(r => parseFloat(asmCellVal(r, col))).filter(Number.isFinite);
    if (v.length < 2) return 0;
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / v.length);
    return Math.abs(m) > 1e-9 ? sd / Math.abs(m) : sd;
  };
  const inBand  = (c) => (c.key.startsWith('ing:') || c.key.startsWith('comp:')) ? 0 : 1;
  const outBand = (c) => c.key.startsWith('param:') ? 0 : 1;
  // best(candidates, base, band) → the column whose {base+it} triple/pair is most
  // populated, tie-broken by category then spread.
  const best = (candidates, base, band) => candidates
    .map((c, i) => { const n = joint([...base, c]); return { c, i, n, cov: covBucket(n), band: band(c), s: cv(c) }; })
    .sort((a, b) => (a.cov - b.cov) || (a.band - b.band) || (b.n - a.n) || (b.s - a.s) || (a.i - b.i))[0].c;
  // A pasted table reads in its own column order, as Scatter and Contour do: the first two inputs over the first output.
  if (asmInit().rowGrain === 'paste' && joint([ins[0], ins[1], outs[0]]) >= 3) {
    _asmAnalyze.xKey = ins[0].key; _asmAnalyze.yKey = ins[1].key; _asmAnalyze.zKey = outs[0].key;
    return;
  }
  const zPick = best(outs, [], outBand);
  const xPick = best(ins, [zPick], inBand);
  const yPick = best(ins.filter(c => c.key !== xPick.key), [xPick, zPick], inBand);
  if (alreadyGood && joint([xPick, yPick, zPick]) <= _keepN) return;
  _asmAnalyze.xKey = xPick.key;
  _asmAnalyze.yKey = yPick.key;
  _asmAnalyze.zKey = zPick.key;
  if (alreadyGood && typeof toast === 'function') toast(flMsg('ui.asm.pick3d_max_rows', { z: zPick.label, x: xPick.label, y: yPick.label }, `3D: ${zPick.label} over ${xPick.label} and ${yPick.label}, the set with the most rows.`));
}

function _asmAnalyzeNumericCols() {
  const { visibleCols } = _asmState;
  const cols = visibleCols.filter(c =>
    c.key.startsWith('ing:') || c.key.startsWith('comp:') || (c.key.startsWith('theo:') && c.numericLike !== false) || c.key.startsWith('factor:') || c.key === 'cost:perkg' || (c.key.startsWith('param:') && c.numericLike !== false)
  );
  // Derived "Cost / kg" — exact, from the cost engine. Available for charting
  // and as a Designer output/target whenever any ingredient is priced. If the
  // matrix column is hidden it won't be in visibleCols, so re-add it here so
  // it's still usable in the analyze layer.
  if (!cols.some(c => c.key === 'cost:perkg') && asmInit().rowGrain !== 'paste' && !(typeof flCostHidden === 'function' && flCostHidden())) {   // 0267
    const anyPriced = (db.ingredients || []).some(i => i.cost && isFinite(parseFloat(i.cost.value)));
    if (anyPriced) {
      const ccy = (typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD') || 'USD';
      cols.push({ key: 'cost:perkg', label: 'Cost / kg', unit: ccy, numericLike: true, derived: true });
    }
  }
  return cols;
}
function _asmAnalyzeCategoricalCols() {
  const { visibleCols } = _asmState;
  return visibleCols.filter(c =>
    (c.key.startsWith('meta:') && c.key !== 'meta:sampleId') ||
    ((c.key.startsWith('param:') || c.key.startsWith('theo:')) && c.numericLike === false)
  );
}

// Why the given Analyze tab can't draw anything from the rows now in the matrix, or '' when it
// can (or when it is waiting for a choice of its own, like Contour's axes). Same thresholds as
// each tab's own empty state. Read on open only: a tab the user picks is theirs to see empty.
function _asmAnalyzeViewShortfall(view) {
  const A = _asmAnalyze, rows = (_asmState && _asmState.rows) || [], cols = A.numericCols || [];
  const col = (k) => cols.find(c => c.key === k);
  const complete = (cs) => rows.filter(r => cs.every(c => Number.isFinite(parseFloat(asmCellVal(r, c))))).length;
  const isInput = (c) => (typeof _asmColIsInput === 'function') ? _asmColIsInput(c) : (c.key.startsWith('ing:') || c.key.startsWith('comp:'));
  if (view === 'heatmap') return rows.length < 3 ? flMsg('ui.asm.need3_corr', { n: rows.length }, `Correlation needs 3 rows (${rows.length} here)`) : '';
  if (view === 'scatter') {
    const x = col(A.xKey), y = col(A.yKey);
    if (!x || !y) return '';
    const n = complete([x, y]);
    return n < 2 ? flMsg('ui.asm.need2_scatter', { n }, `Scatter needs 2 rows with both values (${n} here)`) : '';
  }
  if (view === '3d') {
    const x = col(A.xKey), y = col(A.yKey), z = col(A.zKey);
    if (!x || !y || !z) return '';
    const n = complete([x, y, z]);
    return n < 3 ? flMsg('ui.asm.need3_3d', { n }, `3D needs 3 rows with X, Y and Z (${n} here)`) : '';
  }
  if (view === 'contour') {
    const x = col(A.contourXKey), y = col(A.contourYKey), z = col(A.contourZKey);
    if (!x || !y || !z || x.key === y.key) return '';
    const n = complete([x, y, z, ...cols.filter(c => isInput(c) && c.key !== x.key && c.key !== y.key)]);
    return n < 4 ? flMsg('ui.asm.need4_contour', { n }, `Contour needs 4 rows with every input and the output (${n} here)`) : '';
  }
  if (view === 'designer') {
    const ins = (A.designerInputs || []).map(col).filter(Boolean);
    const n = ins.length ? complete(ins) : rows.length;
    return n < 3 ? flMsg('ui.asm.need3_designer', { n }, `Designer needs 3 rows to fit a model (${n} here)`) : '';
  }
  return '';
}

// An X/Y pair the Scatter can draw (2+ rows with both values): the current axes when they do,
// else the first that does, an input against an output first. null when no pair has two rows.
// Two picked formulas often share only some columns, so the default axes can come up empty.
function _asmScatterDrawablePair(fresh) {
  const A = _asmAnalyze, rows = (_asmState && _asmState.rows) || [], cols = A.numericCols || [];
  const has = (c) => new Set(rows.filter(r => Number.isFinite(parseFloat(asmCellVal(r, c)))).map(r => r._rowId));
  const sets = new Map(cols.map(c => [c.key, has(c)]));
  const both = (a, b) => { let n = 0; for (const id of sets.get(a)) if (sets.get(b).has(id)) n++; return n; };
  if (!fresh && sets.has(A.xKey) && sets.has(A.yKey) && A.xKey !== A.yKey && both(A.xKey, A.yKey) >= 2) return [A.xKey, A.yKey];
  const isInput = (c) => (typeof _asmColIsInput === 'function') ? _asmColIsInput(c) : (c.key.startsWith('ing:') || c.key.startsWith('comp:'));
  const ins = cols.filter(isInput), outs = cols.filter(c => !isInput(c));
  // The pair with the MOST rows in common (52e), not the first with two: over a mixed library the first input × output
  // that met two rows was often a near-empty plot.
  // A measured result first (param:), when one shares 3+ rows with an input; then any output (Cost / kg); then any pair.
  const meas = outs.filter(c => c.key.startsWith('param:'));
  for (const [xs, ys, min] of [[ins, meas, 2], [ins, outs, 1], [cols, cols, 1]]) {
    let best = null, bestN = min;
    for (const x of xs) {
      if (sets.get(x.key).size <= bestN) continue;
      for (const y of ys) {
        if (x.key === y.key || sets.get(y.key).size <= bestN) continue;
        const n = both(x.key, y.key);
        if (n > bestN) { bestN = n; best = [x.key, y.key]; }
      }
    }
    if (best) return best;
  }
  return null;
}
// Opening the Scatter (or its tab) on a pair with fewer than two shared rows moves to the best drawable pair and says
// so (52e). A pair you pick yourself in the axis menus stays, empty or not; the plot then says why it's empty.
function _asmEnsureScatterAxes() {
  const A = _asmAnalyze;
  if (!_asmAnalyzeViewShortfall('scatter')) return;
  const from = [A.xKey, A.yKey];
  const pair = _asmScatterDrawablePair();
  if (!pair || (pair[0] === from[0] && pair[1] === from[1])) return;
  A.xKey = pair[0]; A.yKey = pair[1];
  const lbl = (k) => ((A.numericCols || []).find(c => c.key === k) || {}).label || k;
  if (typeof toast === 'function') toast(flMsg('ui.asm.scatter_max_rows', { y: lbl(pair[1]), x: lbl(pair[0]) }, `Scatter: ${lbl(pair[1])} vs ${lbl(pair[0])}, the pair with the most rows.`));
}

// Scatter shares xKey / yKey with 3D, which needs two inputs. Coming to Scatter by its tab brings back the pair last on
// it, or the best input × result: two inputs in a designed study are unrelated by design (R² 0.002). "View as scatter"
// (a hop) means the pair it hands over.
function _asmScatterOnTab() {
  const A = _asmAnalyze, cols = A.numericCols || [], col = k => cols.find(c => c.key === k), p = A._scatterPair;
  if (!A._bridgeHop) {
    if (p && col(p[0]) && col(p[1])) { A.xKey = p[0]; A.yKey = p[1]; }
    else if (col(A.xKey) && col(A.yKey) && _asmColIsInput(col(A.xKey)) && _asmColIsInput(col(A.yKey))) {
      const best = _asmScatterDrawablePair(true);
      if (best) { A.xKey = best[0]; A.yKey = best[1]; }
    }
  }
  _asmEnsureScatterAxes();
}
function asmOpenScatter(opts) {
  const numericCols = _asmAnalyzeNumericCols();
  if (numericCols.length < 2) {
    toast(flMsg('ui.asm.need2_numeric_cols', null, "Need at least 2 numeric columns visible. Try the \"+ Tests\" or \"+ Composition\" preset first."));
    return;
  }
  // Last open fell back to Correlation: try the tab it stood in for again.
  if (_asmAnalyze._viewFallbackFrom) { _asmAnalyze.view = _asmAnalyze._viewFallbackFrom; _asmAnalyze._viewFallbackFrom = null; }
  if (_asmAnalyze.view === 'designspace' && !_asmDesignSpaceOn()) _asmAnalyze.view = 'heatmap';
  const asm = asmInit();
  asm.rowColors ||= {};
  const colorByCols = _asmAnalyzeCategoricalCols();
  _asmAnalyze.numericCols = numericCols;
  _asmAnalyze.colorByCols = colorByCols;
  _asmAnalyze.allCols = [..._asmState.visibleCols];
  if (!_asmAnalyze.xKey || !numericCols.find(c => c.key === _asmAnalyze.xKey)) {
    _asmAnalyze.xKey = numericCols.find(c => c.key.startsWith('ing:'))?.key || numericCols[0].key;
  }
  if (!_asmAnalyze.yKey || !numericCols.find(c => c.key === _asmAnalyze.yKey)) {
    _asmAnalyze.yKey = numericCols.find(c => c.key.startsWith('param:'))?.key || numericCols[1].key;
  }
  if (!_asmAnalyze.zKey || !numericCols.find(c => c.key === _asmAnalyze.zKey)) {
    // Default Z = a different numeric column from X and Y
    const candidate = numericCols.find(c => c.key !== _asmAnalyze.xKey && c.key !== _asmAnalyze.yKey);
    _asmAnalyze.zKey = candidate?.key || numericCols[2]?.key || numericCols[0].key;
  }
  // For pasted data, bias the scatter axes to the column roles: X = first
  // input (factor), Y = first output (response) — the natural cause→effect view.
  if (asmInit().rowGrain === 'paste') {
    const firstIn = numericCols.find(c => c.role === 'input');
    const firstOut = numericCols.find(c => c.role === 'output');
    if (firstIn) _asmAnalyze.xKey = firstIn.key;
    if (firstOut) _asmAnalyze.yKey = firstOut.key;
  }
  // If the workspace opens straight onto the 3D surface, bias its axes to
  // input × input → output (see _asmEnsureSurfaceAxes). The view value is '3d'
  // (never 'surface') — the old guard here silently never fired.
  if (_asmAnalyze.view === '3d') _asmEnsureSurfaceAxes();
  // Analyze reopens the tab you last used. When that tab can't draw anything from the rows now
  // in the matrix (two rows picked and the Designer last open), land on Correlation instead, or
  // on Scatter when there are too few rows for a correlation (two), and say why; the remembered
  // tab is kept for the next open (2026-10-09).
  // keepView: a redraw of the tab you are on (× on the Showing strip); it says for itself what it needs.
  const _short = (opts && opts.keepView) ? '' : _asmAnalyzeViewShortfall(_asmAnalyze.view);
  let _to = null;
  if (_short) {
    if (!_asmAnalyzeViewShortfall('heatmap')) _to = 'heatmap';
    else {
      const pair = _asmScatterDrawablePair();
      if (pair) { _asmAnalyze.xKey = pair[0]; _asmAnalyze.yKey = pair[1]; _to = 'scatter'; }
    }
  }
  if (!_to && _asmAnalyze.view === 'scatter') _asmScatterOnTab();   // opening straight on an empty pair (52e), or on two inputs
  if (_to && _to !== _asmAnalyze.view) {
    _asmAnalyze._viewFallbackFrom = _asmAnalyze.view;
    _asmAnalyze.view = _to;
    if (typeof toast === 'function') toast(flMsg('ui.asm.analyze_opened_on', { reason: _short, view: flMsg(_to === 'heatmap' ? 'ui.aplt.correlation' : 'ui.asm.scatter_label', null, _to === 'heatmap' ? "Correlation" : "Scatter") }, `${_short}, so Analyze opened on ${_to === 'heatmap' ? 'Correlation' : 'Scatter'}.`));
  } else if (_short && !_to && typeof toast === 'function') toast(`${_short}.`);   // nothing else can draw either
  _asmAnalyze.open = true;
  if (typeof flActivate === 'function') flActivate('doe');   // activation milestone — first DOE matrix run (once/user)
  // Building the Analyze workspace (overlay DOM + first plot/model render) can be
  // heavy on large grids — show the Working banner and paint it before the
  // blocking render so the click feels responsive. Fast cases just flash it.
  if (typeof withWorkingSync === 'function') withWorkingSync(_asmRenderAnalyze, 'Analyzing…');
  else _asmRenderAnalyze();
}

// Launch the Design Space viewer directly from OUTSIDE the DOE Matrix (e.g. the
// Formulations toolbar) — the discoverable entry point for this Free "map your
// formulas" feature. Lands on the DOE Matrix first so the overlay's close +
// click-through-back plumbing (renderDoeMatrix honours _reopenOnReturn) works.
function asmOpenDesignSpace(projectId, source, trip) {
  _asmEnsureAnalyzeSide();
  // A plain launch is not a Formula Compare trip: drop any leftover highlight.
  if (source !== 'formula-compare') { _asmAnalyze.dsFocusIds = null; if (_asmAnalyze.dsReturnTo && _asmAnalyze.dsReturnTo.view === 'formula-compare') _asmAnalyze.dsReturnTo = null; }
  // Once per browser: "has this visitor ever opened Design Space", with the entry
  // point they first used. Re-opens are not new reach (2026-09-29 events audit).
  try { if (window.flTrackOnce) window.flTrackOnce('design_space_opened', { source: source || 'launcher' }); } catch (_) {}
  // Remember where we launched from so CLOSING the overlay returns the user there
  // (Dashboard / Formulations), instead of stranding them on the DOE Matrix they
  // never meant to visit. Only when launched from OUTSIDE the matrix — opening it
  // from within the matrix should just close back to the matrix as before.
  _asmAnalyze._dsReturnView = (typeof currentView !== 'undefined' && currentView && currentView !== 'doe-matrix')
    ? currentView : null;
  const go = () => {
    if (projectId) _asmAnalyze.dsProjectId = projectId;
    _asmAnalyze.dsMode = 'auto';
    _asmAnalyze.view = 'designspace';
    // Build the numeric/categorical cols so the OTHER Analyze tabs work if the
    // user clicks them; Design Space itself reads db.formulations directly.
    try {
      asmInit();
      _asmAnalyze.numericCols = (typeof _asmAnalyzeNumericCols === 'function') ? _asmAnalyzeNumericCols() : [];
      _asmAnalyze.colorByCols = (typeof _asmAnalyzeCategoricalCols === 'function') ? _asmAnalyzeCategoricalCols() : [];
      _asmAnalyze.allCols = (typeof _asmState !== 'undefined' && _asmState) ? [..._asmState.visibleCols] : [];
    } catch (_) {}
    // A Formula Compare trip: asmInit has just (re)applied the synced Design
    // Space prefs (scope + project), so the trip's scope goes on AFTER it, and
    // the user's own scope is kept to put back when the trip ends.
    if (trip) {
      trip.returnTo.prev = { scope: _asmAnalyze.dsScope, pid: _asmAnalyze.dsProjectId };
      _asmAnalyze.dsScope = 'project';
      _asmAnalyze.dsProjectId = projectId;
      _asmAnalyze.dsFocusIds = trip.focusIds;
      _asmAnalyze.dsReturnTo = trip.returnTo;
      // Zoom to where the formulas are (as the Contour bridge does): a project
      // often fills one corner of the triangle, and the picks need to be read.
      if (typeof _asmDsResetView === 'function') _asmDsResetView();
      _asmAnalyze.dsFitCluster = true;
    }
    _asmAnalyze.open = true;
    _asmRenderAnalyze();
  };
  if (typeof currentView !== 'undefined' && currentView === 'doe-matrix') go();
  else if (typeof navigate === 'function') { navigate('doe-matrix'); requestAnimationFrame(() => requestAnimationFrame(go)); }
  else go();
}

// Formula Compare → Design Space (build 29q): "where do these sit?" Opens the map
// on the project holding most of the picks and highlights them among the rest;
// picks from other projects are named in the back bar (a map is one project).
// dsFocusIds is transient (not a synced pref) and lives as long as the trip.
function asmOpenDesignSpaceFor(fids) {
  const forms = (fids || []).map(id => (db.formulations || []).find(f => f.id === id)).filter(Boolean);
  const pid = asmDsProjectForPicks(fids);
  if (!pid) {
    // Design Space maps a project with 3+ formulas (_asmDsProjects); say why
    // instead of quietly opening some other project's map.
    const names = [...new Set(forms.map(f => ((db.projects || []).find(p => p.id === f.projectId) || {}).name).filter(Boolean))];
    if (typeof toast === 'function') toast(names.length
      ? `Design Space maps a project with 3 or more formulas; ${names.join(', ')} ${names.length === 1 ? 'has' : 'have'} fewer.`
      : flMsg('ui.asm.no_project_ds', null, "These formulas have no project, and Design Space maps one project at a time."));
    return;
  }
  const here = forms.filter(f => f.projectId === pid), elsewhere = forms.filter(f => f.projectId !== pid);
  asmOpenDesignSpace(pid, 'formula-compare', {
    focusIds: here.map(f => f.id),
    returnTo: { view: 'formula-compare', n: here.length, elsewhere: elsewhere.map(f => f.name || f.uid || '') },
  });
}
// The mappable project (3+ formulas) holding most of these picks, or null.
function asmDsProjectForPicks(fids) {
  const ok = new Set((typeof _asmDsProjects === 'function' ? _asmDsProjects() : []).map(p => p.id));
  const byP = {};
  (fids || []).forEach(id => { const f = (db.formulations || []).find(x => x.id === id); if (f && ok.has(f.projectId)) byP[f.projectId] = (byP[f.projectId] || 0) + 1; });
  return (Object.entries(byP).sort((a, b) => b[1] - a[1])[0] || [])[0] || null;
}
// End a Formula Compare trip: drop the highlight and put the user's own Design
// Space scope back (the trip switched it to the picks' project; it is a synced
// pref, so leaving it would change their default on every device).
function _asmDsEndFcTrip() {
  const r = _asmAnalyze.dsReturnTo;
  if (!r || r.view !== 'formula-compare') { _asmAnalyze.dsFocusIds = null; return; }
  if (r.prev) { _asmAnalyze.dsScope = r.prev.scope; _asmAnalyze.dsProjectId = r.prev.pid; if (typeof _asmPersistAnalyzeState === 'function') _asmPersistAnalyzeState(); }
  _asmAnalyze.dsReturnTo = null; _asmAnalyze.dsFocusIds = null;
}

// Deep-link: open Analyze → Designer (inverse design) seeded with target OUTPUTS
// from a Find-by-Results query — "go the other way", from the results you want to
// the ingredient recipe that reaches them. `targets` = [{param, min, max}] (the
// active criteria). Maps each criterion to a Designer output column (`param:<name>`
// or `cost:perkg`) + a target mode (min / max / range) from its bounds, restricts
// the model to just those outputs, then lands on the Designer so Find optimal is
// one click away. Pro path (the caller gates on analyze.findResults, which implies
// doe.optimizer); if a param has no model column it's reported and skipped. Mirrors
// asmOpenDesignSpace's navigate('doe-matrix') + double-rAF handoff.
// A route into DOE that needs its rows. The Generate side never builds them, so with DOE last left there Design backward
// opened an empty Designer and Design Space said "The DOE Matrix shows 0 formulas".
function _asmEnsureAnalyzeSide() {
  const asm = asmInit();
  if (asm.matrixTab !== 'generate') return;
  asm.matrixTab = 'analyze';
  if (typeof currentView !== 'undefined' && currentView === 'doe-matrix' && typeof renderDoeMatrix === 'function') renderDoeMatrix();
}
function asmOpenDesignerWithTargets(targets, opts) {
  targets = Array.isArray(targets) ? targets : [];
  opts = opts || {};
  _asmEnsureAnalyzeSide();
  // Closing the Analyze overlay should return to Find by Results (where the user
  // launched from), not strand them on the DOE Matrix builder they never opened.
  // asmCloseAnalyze honours _dsReturnView when closing over the matrix.
  _asmAnalyze._dsReturnView = 'find-results';
  // Scope the DOE Matrix to the matched formulas' project(s) BEFORE the matrix
  // renders, so the inverse-design model fits over the full study, not the whole
  // library. db.assembler is device-local view state (not cloud-synced) — same as
  // the Compare→Analyze handoff — so this repoints the user's matrix filter until
  // they change it (a visible, easily-reset local effect). Set before navigate so
  // _asmState builds from it.
  if (Array.isArray(opts.scopeFormulaIds) && opts.scopeFormulaIds.length) {
    try {
      const asm = (typeof asmInit === 'function') ? asmInit() : (db.assembler = db.assembler || {});
      asm.filterFormulationIds = opts.scopeFormulaIds.slice();
      asm.rowGrain = 'formulation';
    } catch (_) {}
  }
  const go = () => {
    try { asmInit(); } catch (_) {}
    const A = _asmAnalyze;
    try {
      A.numericCols = (typeof _asmAnalyzeNumericCols === 'function') ? _asmAnalyzeNumericCols() : [];
      A.colorByCols = (typeof _asmAnalyzeCategoricalCols === 'function') ? _asmAnalyzeCategoricalCols() : [];
      A.allCols = (typeof _asmState !== 'undefined' && _asmState) ? [..._asmState.visibleCols] : [];
    } catch (_) {}
    A.view = 'designer';
    A.open = true;
    // A deep-link is a FRESH start for THIS query's (possibly different) scoped
    // matrix. EnsureInit is guarded by _designerAutoInit and only sets inputs when
    // empty, so a 2nd Design-backward into another study would otherwise KEEP the
    // first study's inputs/model — the wrong ingredients (sparse/constant here),
    // giving a meaningless fit. Force re-selection: clear the guard + auto-derived
    // inputs/outputs/model and cached fits, so EnsureInit re-picks for this matrix.
    A._designerAutoInit = false;
    A.designerInputs = [];
    A.designerOutputs = [];
    A.designerModelType = 'quadratic-int';
    A.designerSliders = {};
    A._designerCache = null;
    if (typeof _asmDesignerEnsureInit === 'function') _asmDesignerEnsureInit();
    // Land on a model the scoped data can fit (drop quad-int → quadratic → linear).
    if (typeof _asmDesignerAutoDowngradeModel === 'function') _asmDesignerAutoDowngradeModel();
    A.designerOutputs = Array.isArray(A.designerOutputs) ? A.designerOutputs : [];
    // Fresh seed: clear targets from any previous query/session so stale goals
    // don't linger on outputs this query didn't ask for.
    A.designerTargets = {};
    const cols = A.numericCols || [];
    const isOut = (typeof _asmColIsOutput === 'function')
      ? _asmColIsOutput
      : (c => c && c.key && (c.key.startsWith('param:') || c.key === 'cost:perkg'));
    const seeded = [], missing = [];
    let goalCount = 0;
    targets.forEach(t => {
      const p = (t.param || '').trim();
      if (!p) return;
      const wantKey = (p.toLowerCase() === 'cost / kg') ? 'cost:perkg' : 'param:' + p;
      let col = cols.find(c => c.key === wantKey && isOut(c))
             || cols.find(c => isOut(c) && String(c.label || '').trim().toLowerCase() === p.toLowerCase());
      if (!col) { missing.push(p); return; }
      const hasMin = t.min !== '' && t.min != null && isFinite(parseFloat(t.min));
      const hasMax = t.max !== '' && t.max != null && isFinite(parseFloat(t.max));
      let tgt = { mode: 'off' };
      if (hasMin && hasMax) tgt = { mode: 'range', val: parseFloat(t.min), val2: parseFloat(t.max) };
      else if (hasMin) tgt = { mode: 'min', val: parseFloat(t.min) };
      else if (hasMax) tgt = { mode: 'max', val: parseFloat(t.max) };
      if (tgt.mode !== 'off') goalCount++;
      A.designerTargets[col.key] = tgt;
      seeded.push(col.key);
    });
    // Focus the model on the sought outputs (replace auto-init's every-param set)
    // so the inverse search is about these goals — but only if we matched some.
    if (seeded.length) A.designerOutputs = seeded;
    if (typeof _asmDesignerInvalidateSearch === 'function') {
      _asmDesignerInvalidateSearch(flMsg('ui.asm.seeded_find_results', null, "Seeded from Find by Results — set inputs and Find optimal."));
    }
    _asmRenderAnalyze();
    if (typeof toast === 'function') {
      let msg;
      if (goalCount) {
        msg = flMsg('ui.asm.designer_seeded_goals', { n: goalCount }, `Designer seeded with ${goalCount} target${goalCount === 1 ? '' : 's'} — set your inputs, then Find optimal to design backward.`);
      } else if (seeded.length) {
        msg = flMsg('ui.asm.outputs_seeded', null, "Outputs seeded — set a goal on each and Find optimal to design backward.");
      } else {
        msg = flMsg('ui.asm.opened_designer', null, "Opened the Designer — pick your target outputs to design backward.");
      }
      if (missing.length) msg += ' ' + flMsg('ui.asm.no_model_col', { cols: missing.join(', ') }, `No model column for: ${missing.join(', ')}.`);
      requestAnimationFrame(() => toast(msg));
    }
  };
  if (typeof currentView !== 'undefined' && currentView === 'doe-matrix') go();
  else if (typeof navigate === 'function') { navigate('doe-matrix'); requestAnimationFrame(() => requestAnimationFrame(go)); }
  else go();
}

// Quick read-only snapshot of the CURRENT matrix (rows × visible columns) in a
// modal ON TOP of the Analyze overlay — so you can check the data behind a plot
// without closing Analyze and reopening the matrix. Column headers keep the matrix
// colour code (meta blue / composition green / factor indigo / test purple).
function _asmShowDataSnapshot() {
  const cols = (_asmState && _asmState.visibleCols) || [];
  const rows = (_asmState && _asmState.rows) || [];
  if (!cols.length || !rows.length) { if (typeof toast === 'function') toast(flMsg('ui.asm.no_data_yet', null, "No matrix data to show yet.")); return; }
  const hbg = (c) => c.key.startsWith('meta:') ? 'var(--dk-blue-bg, #eff6ff)' : c.key.startsWith('ing:') ? 'var(--dk-green-bg, #f0fdf4)' : c.key.startsWith('factor:') ? 'var(--dk-indigo-bg, #e8eaff)' : 'var(--dk-violet-bg, #faf5ff)';
  const hfg = (c) => c.key.startsWith('meta:') ? 'var(--dk-blue-fg, #1d4ed8)' : c.key.startsWith('ing:') ? 'var(--dk-green-fg, #15803d)' : c.key.startsWith('factor:') ? 'var(--dk-indigo-fg, #312e81)' : 'var(--dk-violet-fg, #7e22ce)';
  const header = cols.map(c => `<th style="position:sticky;top:0;background:${hbg(c)};color:${hfg(c)};padding:6px 9px;font-size:11px;font-weight:600;text-align:left;white-space:nowrap;border-bottom:2px solid var(--dk-line-soft, #e2e8f0);z-index:1">${esc(c.label)}</th>`).join('');
  const body = rows.map(r => `<tr>${cols.map(c => {
    const v = asmCellVal(r, c);
    const num = v !== '' && v != null && !c.key.startsWith('meta:') && isFinite(parseFloat(v));
    return `<td style="padding:5px 9px;font-size:12px;white-space:nowrap;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);${num ? 'text-align:right;font-variant-numeric:tabular-nums' : ''}">${esc(String(v == null ? '' : v))}</td>`;
  }).join('')}</tr>`).join('');
  showModal(flMsg('ui.asm.matrix_data_title', { r: rows.length, c: cols.length }, `DOE matrix data · ${rows.length} row${rows.length === 1 ? '' : 's'} × ${cols.length} column${cols.length === 1 ? '' : 's'}`),
    `<div style="max-height:62vh;overflow:auto;border:1px solid var(--border);border-radius:8px"><table class="fl-band" style="border-collapse:collapse;width:100%"><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div>
     <div style="font-size:11px;color:var(--text-muted);margin-top:8px">Read-only snapshot of the matrix feeding this analysis — same rows and columns. Close to return to the plot.</div>`,
    null, true, null, 'Close');
}

// Fitted or full screen (29 Oct). Fitted, the workspace covers #content (under the topbar, beside
// the sidebar) like every other Analyze view; full screen is the old full-window overlay. Both stay
// on <body>: nested in #main, every layout inside Analyze also laid out the DOE Matrix grid under it
// (40k+ elements, 4-15 ms each, the lag Jun saw). A narrow page always gets full screen.
function _asmAnalyzeWide() {
  const main = document.getElementById('main');
  return !!main && !!document.getElementById('content') && main.clientWidth >= 760;
}
function _asmAnalyzeFits() { return !_asmAnalyze.fullScreen && _asmAnalyzeWide(); }
function _asmAnalyzePlace(overlay) {
  const fit = _asmAnalyzeFits(), st = overlay.style;
  overlay.classList.toggle('is-fit', fit);
  overlay.dataset.wide = _asmAnalyzeWide() ? '1' : '0';
  if (fit) {
    const r = document.getElementById('content').getBoundingClientRect();
    st.left = r.left + 'px'; st.top = r.top + 'px'; st.width = r.width + 'px'; st.height = r.height + 'px';
  } else st.left = st.top = st.width = st.height = '';
  _asmAnalyzeFitTabs(overlay);
  document.body.classList.add('asm-analyze-on');
  _asmAnalyzeWatchPage();
}
// The view tabs give way to the ▾ list when they don't fit their row. A fixed 1024 px line let
// them run under ⊞ Data · Full screen · ✕ beside the docked AI assistant (a 1073 px panel), and
// the Designer's AI buttons after them dropped out of sight.
function _asmAnalyzeFitTabs(overlay) {
  const bar = overlay.querySelector('.asm-analyze-tabbar');
  if (!bar) return;   // placed before its first render
  const was = overlay.dataset.tabsNarrow;   // unset on open: opening is not a change
  const moving = (was != null && !_asmReducedMotion())
    ? [...overlay.querySelectorAll('.asm-analyze-titlebar button, .asm-tabbar-actions .btn')].map(el => [el, el.getBoundingClientRect()])
    : null;
  overlay.classList.remove('is-narrow');
  const narrow = bar.scrollWidth > bar.clientWidth + 1;
  overlay.classList.toggle('is-narrow', narrow);
  overlay.dataset.tabsNarrow = narrow ? '1' : '0';
  if (moving && was !== overlay.dataset.tabsNarrow) _asmAnalyzeTabsMorph(overlay, moving, narrow);
}
// The tabs and the ▾ list swap with a short slide instead of a jump, and the buttons beside
// them glide to their new places (FLIP: from where they were drawn, to where they are now).
function _asmAnalyzeTabsMorph(overlay, moving, narrow) {
  const ms = _asmTMs(260), easing = 'cubic-bezier(.4, 0, .2, 1)';
  moving.forEach(([el, r0]) => {
    if (!el.isConnected || !r0.width) return;
    const r1 = el.getBoundingClientRect(), dx = r0.left - r1.left, dy = r0.top - r1.top;
    if (!r1.width || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) return;
    // A long trip (Designer's Ask AI, from after the tabs to beside the list) takes a little longer.
    const trip = _asmTMs(Math.min(420, 220 + Math.hypot(dx, dy) * 0.2));
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: trip, easing });
  });
  const incoming = narrow
    ? (overlay.querySelector('.fl-dd-viewswitch') || overlay.querySelector('.asm-analyze-tab-select'))
    : overlay.querySelector('.asm-analyze-tabs');
  if (incoming && incoming.getBoundingClientRect().width) {
    incoming.animate([{ opacity: 0, transform: `translateX(${narrow ? 14 : -14}px) scale(.97)` }, { opacity: 1, transform: 'none' }],
      { duration: ms, easing });
  }
}
function asmAnalyzeToggleFullScreen() {
  _asmAnalyze.fullScreen = !_asmAnalyze.fullScreen;
  _asmRenderAnalyze();
}
// A resize of the page (window, a docked pane, the sidebar) can cross the narrow-page line or move the topbar's edge.
let _asmFitRO = null;
function _asmAnalyzeWatchPage() {
  const main = document.getElementById('main');
  if (_asmFitRO || !main || typeof ResizeObserver !== 'function') return;
  _asmFitRO = new ResizeObserver(() => {
    const o = document.getElementById('asm-analyze-overlay');
    if (!o) return;
    if (o.classList.contains('is-fit') !== _asmAnalyzeFits() || (o.dataset.wide === '1') !== _asmAnalyzeWide()) _asmRenderAnalyze();
    else _asmAnalyzePlace(o);
  });
  _asmFitRO.observe(main);
  _asmFitRO.observe(document.getElementById('content'));   // the topbar's height moves its top
}
// Fitted, the sidebar is in reach: leaving the DOE Matrix closes Analyze, and Back reopens it.
window._viewLeaveHooks = window._viewLeaveHooks || {};
window._viewLeaveHooks['doe-matrix'] = (toView) => {
  // Leaving the DOE Matrix ends a Designer / Design Space route: no Cancel back to them on a later visit (13 Dec).
  if (toView !== 'doe-matrix' && typeof _asmDoeGenCancel !== 'undefined') _asmDoeGenCancel = null;
  if (toView === 'doe-matrix' || !document.getElementById('asm-analyze-overlay')) return;
  _asmAnalyze._reopenOnReturn = true;
  asmCloseAnalyze();
};

function asmCloseAnalyze() {
  _asmAnalyze.open = false;
  if (typeof _asm3DHideTip === 'function') _asm3DHideTip();
  if (window._asmScatterChart) { window._asmScatterChart.destroy(); window._asmScatterChart = null; }
  const overlay = document.getElementById('asm-analyze-overlay');
  overlay?.remove();
  document.body.classList.remove('asm-analyze-on');
  document.body.classList.remove('asm-cand-fullscreen'); // clear designer candidates full-screen
  // Remove the dark-plot theme from <body> so it can't bleed into other views
  // (Find by Results, etc.). The darkPlot STATE persists in _asmAnalyze, so
  // reopening the analyzer restores the dark theme via _asmRenderAnalyze.
  document.body.classList.remove('asm-darkplots');
  document.body.style.overflow = '';
  // Return-to-origin: if this overlay was launched from outside the DOE Matrix
  // (the Design Space entry points on the Dashboard / Formulations toolbar),
  // send the user back there. Skip during internal round-trips — the dot
  // click-through and gap→DOE handoff also call this, but they set
  // _reopenOnReturn and re-open the overlay themselves, so a navigate here would
  // fight them. One-shot: clear the flag on any genuine close.
  if (!_asmAnalyze._reopenOnReturn) {
    // A closed map ends a Formula Compare trip, highlight included.
    if (_asmAnalyze.dsReturnTo && _asmAnalyze.dsReturnTo.view === 'formula-compare') _asmDsEndFcTrip();
    const back = _asmAnalyze._dsReturnView;
    _asmAnalyze._dsReturnView = null;
    if (back && typeof navigate === 'function' && (typeof currentView === 'undefined' || currentView === 'doe-matrix')) {
      navigate(back);
    }
  }
}

function asmAnalyzeSet(field, value) {
  if (field === 'view' && value !== _asmAnalyze.view) _asmAnalyze.scatterReturnTo = null;   // same rule as asmAnalyzeSetView
  if (field === 'view') _asmAnalyze._viewFallbackFrom = null;
  if (typeof value === 'boolean') _asmAnalyze[field] = value;
  else _asmAnalyze[field] = value;
  // Landing on the 3D surface tab → give it input × input → output axes.
  if (field === 'view' && value === '3d') _asmEnsureSurfaceAxes();
  if (field === 'view' && value === 'scatter') _asmScatterOnTab();
  _asmRenderAnalyze();
}
// The single project the current matrix is scoped to, or null when it spans
// several (or none). The matrix's applied scope is `filterFormulationIds` (the
// resolved formula set behind the Filter modal / project chips); if every one
// of those formulas sits in one project, that's the project you're analyzing.
// No filter → the whole library → no single answer (null), and Design Space
// keeps its own most-populated fallback.
function _asmScopeProjectId() {
  const asm = (typeof db !== 'undefined' && db.assembler) ? db.assembler : {};
  // Rows sent to Analyze (a design's Runs) count as the scope too (17 Nov: the optimum of a one-project DOE opened on "No project").
  let ids = asm.filterFormulationIds || [];
  if (!ids.length && asm.rowGrain === 'formulation' && asm.scopeGrain === 'formulation') ids = asm.scopeRowIds || [];
  if (!ids.length) return null;
  const projs = new Set(ids
    .map(id => (db.formulations.find(f => f.id === id) || {}).projectId)
    .filter(Boolean));
  return projs.size === 1 ? [...projs][0] : null;
}

// What Analyze is narrowed to, always in view (Jun, 5 Nov): "Analyze just …" and the matrix filter stay on across tabs,
// and a plot of 60 of 232 formulas can pass for the whole library. × brings it back.
function _asmAnalyzeFilterStripHtml() {
  const asm = (typeof db !== 'undefined' && db.assembler) ? db.assembler : {};
  // A pasted table (External) isn't narrowed by a formula filter or a sent scope: the strip named the last project over
  // pasted rows (Jun, 12 Dec). The filter stays and shows again on the way back to TTLab data.
  if (asm.rowGrain === 'paste') return '';
  const ids = asm.filterFormulationIds || [], sent = asm.scopeGrain === asm.rowGrain ? (asm.scopeRowIds || []) : [];
  if (!ids.length && !sent.length) return '';
  let name, count = '';
  if (sent.length) {
    const noun = { formulation: 'formula', batch: 'batch', sample: 'sample', test: 'report', lineageRoot: 'root' }[asm.rowGrain] || 'row';
    // What is on screen: a sent id can be gone by now.
    const n = (typeof _asmState !== 'undefined' && _asmState && _asmState.rows) ? _asmState.rows.length : sent.length;
    count = `${n} ${n === 1 ? noun : noun === 'batch' ? 'batches' : noun === 'formula' ? 'formulas' : noun + 's'}`;
  } else {
    // Only formulas that still exist: a filter keeps the ids of deleted ones ("60 of 229" over 57 rows).
    const live = new Set((db.formulations || []).map(f => f.id));
    count = `${ids.filter(id => live.has(id)).length} of ${live.size} formulas`;
    const pid = _asmScopeProjectId(), proj = pid ? (db.projects || []).find(p => p.id === pid) : null;
    name = proj ? proj.name : '';
  }
  // A long name is cut in the middle; the count always shows.
  const nameHtml = name ? `${typeof flMidNameHtml === 'function' ? flMidNameHtml(name) : esc(name)}<span class="asm-filter-count">&nbsp;·&nbsp;</span>` : '';
  return `<div class="stab-picks asm-filter-strip"><span class="stab-picks-lbl">Showing:</span><span class="stab-pick-chip"${name ? ` title="${esc(name)}"` : ''}>${nameHtml}<span class="asm-filter-count">${esc(count)}</span><button type="button" onclick="_asmAnalyzeClearFilter()" aria-label="Show all formulas" data-tip="Show all formulas">×</button></span></div>`;
}
// sync-exempt: writes db.assembler (device-local analysis-view state, not synced).
function _asmAnalyzeClearFilter() {
  const asm = (typeof asmInit === 'function') ? asmInit() : db.assembler;
  if (!asm) return;
  asm.filterFormulationIds = [];
  asm.scopeRowIds = []; asm.scopeGrain = ''; asm.scopeFrom = '';
  // Sliders sat at the study's values, as they do the other way round (_asmDesignerScopeToProject).
  _asmAnalyze.contourOthers = {}; _asmAnalyze.designerSliders = {}; _asmAnalyze.designerMixtureTouched = false; _asmAnalyze._scatterPair = null;
  saveDB();
  if (typeof renderDoeMatrix === 'function') renderDoeMatrix();
  if (_asmAnalyze.open) asmOpenScatter({ keepView: true });
}

// ---- Pro preview (Free tier) -----------------------------------------
// 3D Surface and Contour are Pro. On Free they open as a PREVIEW on the user's
// own data (teaser-lock, never a blank paywall): the chart renders, the rail
// shows but is inert, the under-chart controls become an upgrade bar, exports
// are hidden and the 3D camera can't be dragged/zoomed. Hand-offs still
// navigate (each destination applies its own tier). Derived from the tier at
// render time, so a saved '3d' view on a Free install also lands in preview.
function _asmIsProPreview(view) {
  view = view || (_asmAnalyze && _asmAnalyze.view);
  if (typeof hasFeature !== 'function') return false;
  return (view === '3d' && !hasFeature('doe.surface3D')) || (view === 'contour' && !hasFeature('doe.contour'));
}
// PRO badge for a hand-off that leads into a Pro view, on Free only: sets the
// expectation before you land in its read-only preview (the tabs carry the same badge).
function _asmProBadge(featureKey) {
  return (typeof hasFeature === 'function' && !hasFeature(featureKey)) ? ' <span class="fl-pro" aria-hidden="true"></span>' : '';
}
function _asmProPreviewBarHtml(view) {
  const key = view === '3d' ? 'doe.surface3D' : 'doe.contour';
  const what = view === '3d'
    ? flMsg('ui.asm.pro_rotate_zoom', null, "Rotate, zoom and change the axes or surface with Pro.")
    : flMsg('ui.asm.pro_slide_models', null, "Slide the held-fixed inputs, switch models and change the axes with Pro.");
  return `<div class="asm-pro-preview-bar asm-hm-screen-only">
      <span class="fl-pro" aria-hidden="true"></span>
      <span><strong>Preview on your data.</strong> ${what}</span>
      <button class="btn btn-primary btn-sm" onclick="proUpsell('${key}')">Upgrade to Pro</button>
    </div>`;
}
// View switch made by a hand-off (a bridge), not a tab: keeps trip state.
function _asmBridgeSetView(view) {
  _asmAnalyze._bridgeHop = true;
  try { asmAnalyzeSetView(view); } finally { _asmAnalyze._bridgeHop = false; }
}
function asmAnalyzeSetView(view) {
  if (view === 'designspace' && !_asmDesignSpaceOn()) { if (typeof toast === 'function') toast(flMsg('ui.asm.ds_need_inputs', null, "Design Space needs 2 or more Input columns given as amounts, like Resin (g).")); return; }
  // Pro gates — contour + 3D surface are Pro; bounce to the upsell instead
  // of switching. Covers every call path, not just the tab buttons.
  // Pro-gated views bounce to the upsell without switching. Re-render so the
  // narrow-screen <select> (if it triggered this) snaps back to the live view
  // instead of staying parked on the locked option it just showed.
  if (view === 'designspace' && _asmAnalyze.view !== 'designspace') {
    // Seed the Design Space project from what the matrix (and thus the heatmap
    // you're leaving) is scoped to, so you land on the project you were just
    // analyzing instead of the most-populated one. Only when you have no valid
    // pick yet — a manual choice sticks — and only when the matrix is filtered
    // to a single mappable project (a mixed matrix has no single right answer).
    try {
      const mappable = (typeof _asmDsProjects === 'function') ? _asmDsProjects() : [];
      const cur = _asmAnalyze.dsProjectId;
      const curValid = cur && mappable.some(p => p.id === cur);
      if (!curValid) {
        const sp = _asmScopeProjectId();
        if (sp && mappable.some(p => p.id === sp)) _asmAnalyze.dsProjectId = sp;
      }
    } catch (_) {}
    try { if (window.flTrackOnce) window.flTrackOnce('design_space_opened', { source: 'tab' }); } catch (_) {}   // once per browser
  }
  // Capture the outgoing tab's geometry before _asmRenderAnalyze() replaces the
  // whole overlay, so the highlight can travel from it.
  if (view !== _asmAnalyze.view) _asmGlideCapture('view', _asmAnalyze.view);
  // Back links are a chain (Contour → Design Space → Designer): going on to the
  // Designer through its hand-off keeps Design Space's "← Back to contour" for
  // when you come back; any other exit drops the link(s) you left.
  _asmAnalyze._flatMorph = null;   // a 3D ⇄ Contour stretch never outlives its view
  // Scatter's "← Back to heatmap" belongs to a heatmap drill-down trip. A TAB
  // ends it; hand-offs (View in 3D / as scatter / …) continue it, like the
  // Design Space → Designer chain, so a 3D round trip brings the bar back. The
  // bar itself only shows while the scatter is still on that pair.
  if (view !== _asmAnalyze.view && !_asmAnalyze._bridgeHop) _asmAnalyze.scatterReturnTo = null;
  if (view !== 'designer') _asmAnalyze.designerReturnTo = null;
  if (view !== 'designspace' && _asmAnalyze.dsReturnTo && _asmAnalyze.dsReturnTo.view === 'formula-compare') _asmDsEndFcTrip();
  if (view !== 'designspace' && !(view === 'designer' && _asmAnalyze.designerReturnTo)) _asmAnalyze.dsReturnTo = null;
  if (!_asmAnalyze.dsReturnTo || _asmAnalyze.dsReturnTo.view !== 'formula-compare') _asmAnalyze.dsFocusIds = null;
  // Scatter → Heatmap by tab: flash the cell for the pair you were just on (if
  // it's in the grid), so you keep your place without a back button.
  if (view === 'heatmap' && _asmAnalyze.view === 'scatter' && _asmAnalyze.xKey && _asmAnalyze.yKey)
    _asmAnalyze._flashPair = { x: _asmAnalyze.xKey, y: _asmAnalyze.yKey };
  _asmAnalyze._viewFallbackFrom = null;   // a tab you pick is the one to remember
  _asmAnalyze.view = view;
  // Landing on the 3D surface → default its axes to input × input → output
  // (Z = a response). This is the tab/select path every user actually takes;
  // the axis defaulting used to hang off a 'surface' guard that never matched
  // the real '3d' view value, so Z kept whatever stale column it had.
  if (view === '3d') _asmEnsureSurfaceAxes();
  if (view === 'scatter') _asmScatterOnTab();
  _asmRenderAnalyze();
}
// ---- Heatmap ⇄ Scatter zoom ------------------------------------------
// A cell is a one-number summary (its r) of exactly one scatter, so drilling in
// zooms that cell, in its own colour, up into the chart area and fades into the
// plot; Back shrinks the chart back into the same cell (which then flashes as
// before). Only on a real click: Prev/Next stepping just swaps. Shift-click =
// slow motion; reduced motion = instant.
function _asmZoomGhost(from, to, color, opts) {
  const g = document.createElement('div');
  g.className = 'asm-zoom-ghost';
  // A translucent tint + outline in the cell's colour, not a solid block: at
  // chart size a saturated |r|≈1 cell would otherwise flash a wall of colour.
  const rgb = (String(color).match(/\d+(\.\d+)?/g) || [148, 163, 184]).slice(0, 3).join(',');
  g.style.background = `rgba(${rgb},0.22)`;
  g.style.border = `2px solid rgba(${rgb},0.85)`;
  document.body.appendChild(g);
  const box = r => ({ left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  const grow = g.animate([
    { ...box(from), opacity: opts.startOpacity == null ? 1 : opts.startOpacity },
    { ...box(to), opacity: 1 },
  ], { duration: opts.ms, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'forwards' });
  // The destination starts fading in before the zoom lands, so the two overlap.
  if (opts.onArrive) setTimeout(opts.onArrive, opts.ms * 0.6);
  grow.onfinish = () => {
    const fade = g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: opts.fadeMs, fill: 'forwards' });
    fade.onfinish = () => g.remove();
  };
}
function _asmInViewport(r) {
  return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
}

function asmAnalyzeOpenPair(xKey, yKey, fromView, rIdx, cIdx, pairIdx, ev) {
  // Zoom origin: the clicked cell / list row, coloured like its grid cell.
  let zoom = null;
  if (ev && fromView === 'heatmap' && !_asmReducedMotion()) {
    _asmTransitionSpeed(ev);
    const el = ev.currentTarget || ev.target;
    const cell = document.querySelector(`.asm-hm-data[data-hm-row="${rIdx}"][data-hm-col="${cIdx}"]`);
    if (el && el.getBoundingClientRect) zoom = { from: el.getBoundingClientRect(), color: cell ? getComputedStyle(cell).backgroundColor : flInk('#cbd5e1') };
  }
  _asmAnalyze.xKey = xKey;
  _asmAnalyze.yKey = yKey;
  _asmAnalyze.view = 'scatter';
  // Record drill-down source so the scatter view can render a back-arrow
  // and flash the originating cell on return.
  if (fromView === 'heatmap') {
    const r = (rIdx != null) ? +rIdx : null;
    const c = (cIdx != null) ? +cIdx : null;
    // If caller didn't supply pairIdx, look it up in the sorted-by-|r| list
    // so the Prev/Next nav and the position "K / N" indicator both work.
    let pIdx = (pairIdx != null) ? +pairIdx : null;
    const sorted = _asmAnalyze._lastMatrix?.sortedPairs;
    if (pIdx == null && sorted && r != null && c != null) {
      pIdx = sorted.findIndex(p => p.rIdx === r && p.cIdx === c);
      if (pIdx < 0) pIdx = null;
    }
    _asmAnalyze.scatterReturnTo = { view: 'heatmap', rIdx: r, cIdx: c, pairIdx: pIdx };
  } else {
    _asmAnalyze.scatterReturnTo = null;
  }
  _asmRenderAnalyze();
  const wrap = zoom && document.getElementById('asm-scatter-wrap');
  if (wrap) {
    wrap.style.opacity = '0';
    _asmZoomGhost(zoom.from, wrap.getBoundingClientRect(), zoom.color, {
      ms: _asmTMs(240), fadeMs: _asmTMs(170),
      onArrive: () => { wrap.style.opacity = ''; wrap.animate([{ opacity: 0 }, { opacity: 1 }], { duration: _asmTMs(170) }); },
    });
  }
}

// Return to the heatmap and briefly flash the originating cell so the user
// can see exactly which pair the scatter represented.
function _asmReturnFromScatter(ev) {
  const ret = _asmAnalyze.scatterReturnTo;
  let from = null;
  if (ev && ret && ret.rIdx != null && !_asmReducedMotion()) {
    _asmTransitionSpeed(ev);
    const w = document.getElementById('asm-scatter-wrap');
    if (w) from = w.getBoundingClientRect();
  }
  _asmAnalyze.scatterReturnTo = null;
  _asmAnalyze.view = 'heatmap';
  if (ret && ret.rIdx != null && ret.cIdx != null) {
    _asmAnalyze._flashCell = { rIdx: ret.rIdx, cIdx: ret.cIdx };
  }
  _asmRenderAnalyze();
  // Shrink the chart back into its cell (skipped if the cell is off-screen).
  // The grid draws a frame or two after the view switch, so wait for the cell.
  const shrink = (tries) => {
    const cell = document.querySelector(`.asm-hm-data[data-hm-row="${ret.rIdx}"][data-hm-col="${ret.cIdx}"]`);
    if (!cell) { if (tries < 12) requestAnimationFrame(() => shrink(tries + 1)); return; }
    const to = cell.getBoundingClientRect();
    if (_asmInViewport(to)) _asmZoomGhost(from, to, getComputedStyle(cell).backgroundColor, { ms: _asmTMs(260), fadeMs: _asmTMs(220), startOpacity: 0.55 });
  };
  if (from) shrink(0);
}

// Step to the previous or next pair in the heatmap's sorted-by-|r| list.
function _asmScatterStepPair(direction) {
  const ret = _asmAnalyze.scatterReturnTo;
  const m = _asmAnalyze._lastMatrix;
  const pairs = m && m.sortedPairs;
  if (!ret || !pairs || !pairs.length) return;
  const cur = (ret.pairIdx != null) ? ret.pairIdx : 0;
  const next = Math.max(0, Math.min(pairs.length - 1, cur + direction));
  if (next === cur) return;
  const p = pairs[next];
  asmAnalyzeOpenPair(m.colCols[p.cIdx].key, m.rowCols[p.rIdx].key, 'heatmap', p.rIdx, p.cIdx, next);
}

// Self-heal the overlay's column set. numericCols / allCols were snapshotted at
// OPEN (asmOpenScatter etc.); a data load, filter, grain or preset change since
// then leaves the whole overlay on a stale column universe — the Designer then
// fits against columns that no longer match the matrix, and Model health reports
// an outdated verdict. Re-derive from the CURRENT matrix, and on a real change drop
// the Designer fit/curve caches so they rebuild from live data. Returns true when
// the column universe actually changed. Extracted so the in-place designer refresh
// (below) can self-heal WITHOUT rebuilding the whole overlay shell.
function _asmAnalyzeSelfHealColumns() {
  try {
    const fresh = (typeof _asmAnalyzeNumericCols === 'function') ? _asmAnalyzeNumericCols() : (_asmAnalyze.numericCols || []);
    const freshKeys = fresh.map(c => c.key).join('|');
    const curKeys = (_asmAnalyze.numericCols || []).map(c => c.key).join('|');
    if (freshKeys === curKeys) return false;
    _asmAnalyze.numericCols = fresh;
    _asmAnalyze.colorByCols = (typeof _asmAnalyzeCategoricalCols === 'function') ? _asmAnalyzeCategoricalCols() : (_asmAnalyze.colorByCols || []);
    _asmAnalyze.allCols = (typeof _asmState !== 'undefined' && _asmState) ? [..._asmState.visibleCols] : (_asmAnalyze.allCols || []);
    // Prune the Designer's input/output SELECTIONS to columns that still exist —
    // otherwise a data change to a project without those columns leaves a
    // non-empty-but-invalid selection (all keys filtered out → empty predictions
    // with no re-pick). If a whole dimension is invalidated, clear the once-only
    // auto-init guard so _asmDesignerEnsureInit re-selects sensible defaults for
    // just that dimension (the surviving one is kept).
    const validKeys = new Set(fresh.map(c => c.key));
    const prunedIn = (_asmAnalyze.designerInputs || []).filter(k => validKeys.has(k));
    const prunedOut = (_asmAnalyze.designerOutputs || []).filter(k => validKeys.has(k));
    // Keep the surviving selection on a benign narrowing (a filter that drops one
    // now-absent column shouldn't wipe the user's whole pick and snap back to
    // defaults). Only wipe + re-init a dimension when nothing USABLE survives.
    // "Usable" for outputs excludes cost-only leftovers: a cross-project switch
    // strips every real output but keeps the shared Cost/kg key, which mustn't
    // masquerade as a still-valid selection (that's the case re-init must catch).
    const isCostKey = k => typeof k === 'string' && k.startsWith('cost:');
    const inUsable = prunedIn.length > 0;
    const outUsable = prunedOut.some(k => !isCostKey(k));
    _asmAnalyze.designerInputs = inUsable ? prunedIn : [];   // empty → EnsureInit re-picks
    _asmAnalyze.designerOutputs = outUsable ? prunedOut : [];
    if (!inUsable || !outUsable) _asmAnalyze._designerAutoInit = false;
    _asmAnalyze._designerCache = null;        // force a fresh fit from live rows
    _asmAnalyze._designerCurveCache = null;
    return true;
  } catch (_) { return false; }
}

function _asmRenderAnalyze() {
  // The 3D / Contour point card lives on <body> and hides on the canvas's
  // mouseleave, which never fires when a re-render (tab, bridge) replaces the
  // canvas under a still pointer; it then floated over the next view.
  if (typeof _asm3DHideTip === 'function') _asm3DHideTip();
  if (_asmAnalyze.view === 'scatter' && _asmAnalyze.xKey && _asmAnalyze.yKey) _asmAnalyze._scatterPair = [_asmAnalyze.xKey, _asmAnalyze.yKey];
  // Snapshot the workspace state so axes, tab, designer config, etc.
  // survive a page reload. Debounced inside _asmPersistAnalyzeState so
  // slider drags don't pound localStorage on every frame.
  _asmPersistAnalyzeState();
  _asmAnalyzeSelfHealColumns();
  // The dark-plot theme lives on <body> (the overlay is full-screen), but it
  // must only apply WHILE the analyzer is open — otherwise the unscoped
  // body.asm-darkplots rules bleed into other views (e.g. Find by Results
  // toggle buttons). darkPlot STATE persists; the body class is scoped to the
  // overlay lifecycle (applied here on open/refresh, removed in asmCloseAnalyze).
  // Dark plots and the colour-blind palette follow the app-wide choices (Preferences →
  // Appearance → Colors, 2026-10-09); the header's own ☾ Dark / ⊙ CB-safe are gone.
  _asmAnalyze.darkPlot = (typeof flIsDarkTheme === 'function') ? flIsDarkTheme() : false;
  _asmAnalyze.colorBlindMode = (typeof flColorblindSafe === 'function') ? flColorblindSafe() : false;
  document.body.classList.toggle('asm-darkplots', !!_asmAnalyze.darkPlot);
  // Preserve the left sidebar's scroll position — this is a full innerHTML
  // re-render, so without this, toggling an input/output/model option
  // snaps the sidebar back to the top (the reported "left window refocus").
  const _prevSidebar = document.querySelector('#asm-analyze-overlay .asm-analyze-sidebar');
  const _prevSidebarScroll = _prevSidebar ? _prevSidebar.scrollTop : 0;
  // Snapshot the sidebar's segmented controls BEFORE the DOM is replaced, so
  // their highlights can travel from where they were (same problem, and same
  // solution, as the tab bars).
  const _prevToggles = _asmCaptureToggleGliders();
  // The Inputs/Outputs pickers are their OWN scrollable lists (max-height +
  // overflow), so the sidebar-level restore above doesn't cover them — ticking
  // an output deep in the list would snap that list back to the top. Capture
  // each collist's scroll by index and restore after the rebuild.
  const _prevCollistScroll = [...document.querySelectorAll('#asm-analyze-overlay .asm-designer-collist')].map(el => el.scrollTop);
  // Same for the Designer's right pane: a left-side change (model / input /
  // output) re-renders the whole overlay, which would snap the predictions
  // pane to the top ("right side refocus"). Hand the scroll to _asmRenderDesigner.
  // Auto-capture the live wrap scroll — UNLESS a caller has already pre-armed it
  // (the GP two-render defer does, so the 2nd render doesn't re-capture from the
  // momentarily-empty rebuilt wrap and lose the position). _asmRenderDesigner
  // consumes + clears it, so a stale value can't linger.
  const _prevDesigner = document.querySelector('#asm-analyze-overlay .asm-designer-wrap');
  if (_prevDesigner && _asmAnalyze._designerPendingScroll == null) _asmAnalyze._designerPendingScroll = _prevDesigner.scrollTop;
  let overlay = document.getElementById('asm-analyze-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'asm-analyze-overlay';
    overlay.className = 'asm-analyze-overlay';
    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';
  }
  _asmAnalyzePlace(overlay);
  // Only what changed is rebuilt (flPatchHtml, 25 Oct): unchanged parts keep their translation and state.
  flPatchHtml(overlay, _asmAnalyzeShellHtml(), 8);
  _asmAnalyzeFitTabs(overlay);   // the view's own buttons (Designer's AI) change the row's width
  requestAnimationFrame(() => { _asmSyncToggleGliders(_prevToggles); _asmEnhanceSelects(); });
  if (_prevSidebarScroll || _prevCollistScroll.some(s => s)) {
    requestAnimationFrame(() => {
      const sb = document.querySelector('#asm-analyze-overlay .asm-analyze-sidebar');
      if (sb) sb.scrollTop = _prevSidebarScroll;
      document.querySelectorAll('#asm-analyze-overlay .asm-designer-collist').forEach((el, i) => {
        if (_prevCollistScroll[i]) el.scrollTop = _prevCollistScroll[i];
      });
    });
  }
  if (_asmAnalyze.view === 'scatter') {
    requestAnimationFrame(_asmDrawScatter);
  } else if (_asmAnalyze.view === 'heatmap') {
    requestAnimationFrame(_asmDrawHeatmap);
  } else if (_asmAnalyze.view === 'designspace') {
    requestAnimationFrame(_asmDrawDesignSpace);
  } else if (_asmAnalyze.view === 'designer') {
    requestAnimationFrame(_asmRenderDesigner);
  } else if (_asmAnalyze.view === 'contour') {
    requestAnimationFrame(_asmRenderContour);
  } else {
    requestAnimationFrame(_asmDraw3D);
  }
}

function _asmAnalyzeShellHtml() {
  const A = _asmAnalyze;
  const _asmViewGlide = _asmGlideMarkup('view', A.view);
  return `
    <div class="asm-analyze-panel">
      <div class="asm-fit-matrixtabs">${_asmMatrixTabBarHtml('analyze', true)}</div>
      <div class="asm-analyze-header">
        <!-- Row 1: title + action buttons -->
        <div class="asm-analyze-titlebar">
          <strong>${flMsg('ui.asm.analyze_title', null, "Analyze · DOE Matrix")}</strong>
          <div style="display:flex;align-items:center;gap:6px">
            <button class="asm-header-toggle" onclick="_asmShowDataSnapshot()" data-tip="Peek at the matrix without leaving Analyze."><img class="emoji-icon-sm" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> Data</button>
            ${(() => { const fit = _asmAnalyzeFits(), tip = fit ? flMsg('ui.asm.use_whole_window', null, "Use the whole window.") : flMsg('ui.asm.back_in_page', null, "Back in the page, beside the sidebar.");
              return _asmAnalyzeWide() ? `<button class="asm-header-toggle asm-icon-sq asm-fs-toggle" onclick="asmAnalyzeToggleFullScreen()" aria-label="${fit ? flMsg('ui.asm.full_screen', null, "Full screen") : flMsg('ui.asm.fit_to_page', null, "Fit to page")}" data-tip="${tip}"><span class="${fit ? 'fl-expand' : 'fl-fit'}" aria-hidden="true"></span></button>` : ''; })()}
            <button class="asm-analyze-close" onclick="asmCloseAnalyze()" data-tip="Close (Esc)" aria-label="${flMsg('ui.asm.close_analyze', null, "Close Analyze")}"><span class="fl-cross" aria-hidden="true"></span></button>
          </div>
        </div>
        <!-- Row 2: full-width tab strip. Two clusters: EXPLORE = visualizations
             (axis-driven); MODEL & OPTIMIZE = Designer engine (fits model +
             inverse design). Select is the narrow-screen fallback. -->
        <div class="asm-analyze-tabbar">
          <div class="asm-analyze-tabs">
            <!-- Category headings live OUTSIDE the backdrop, on a grid whose
                 columns mirror the strip's exactly, so each still sits above the
                 first button of its category. Spans must match the button counts
                 below: 5 Explore views, then Designer. -->
            <div class="asm-tab-lblrow">
              <span class="asm-tab-grouplbl" style="grid-column:1/6">Explore</span>
              <span class="asm-tab-grouplbl" style="grid-column:6/7">Model &amp; Optimize</span>
            </div>
            <div class="asm-tab-strip${_asmViewGlide.cls}">
              ${_asmViewGlide.glider}
              <button class="asm-tab${A.view==='heatmap'?' on':''}" data-tour="doe.view.heatmap" data-tab="heatmap" onclick="asmAnalyzeSetView('heatmap')">Correlation Heatmap</button>
              <button class="asm-tab${A.view==='scatter'?' on':''}" data-tour="doe.view.scatter" data-tab="scatter" onclick="asmAnalyzeSetView('scatter')">${flMsg('ui.asm.tab_scatter', null, "Scatter + Regression")}</button>
              <button class="asm-tab${A.view==='3d'?' on':''}" data-tab="3d" onclick="asmAnalyzeSetView('3d')"${hasFeature('doe.surface3D')?'':' data-tip="Pro · preview it on your data"'}>3D Surface${hasFeature('doe.surface3D')?'':' <span class="fl-pro" aria-hidden="true"></span>'}</button>
              <button class="asm-tab${A.view==='contour'?' on':''}" data-tour="doe.view.contour" data-tab="contour" onclick="asmAnalyzeSetView('contour')"${hasFeature('doe.contour')?'':' data-tip="Pro · preview it on your data"'}>Contour${hasFeature('doe.contour')?'':' <span class="fl-pro" aria-hidden="true"></span>'}</button>
              ${_asmDesignSpaceOn() ? `<button class="asm-tab${A.view==='designspace'?' on':''}" data-tour="doe.view.designspace" data-tab="designspace" onclick="asmAnalyzeSetView('designspace')" data-tip="Map your formulas in composition space; find gaps to fill.">Design Space</button>` : ''}
              <button class="asm-tab${A.view==='designer'?' on':''}" data-tour="doe.view.designer" data-tab="designer" onclick="asmAnalyzeSetView('designer')" data-tip="Fit a model, then find the inputs that hit your targets.">Designer</button>
            </div>
          </div>
          <select class="asm-analyze-tab-select" aria-label="${flMsg('ui.asm.analysis_view', null, "Analysis view")}" onchange="asmAnalyzeSetView(this.value)">
            <optgroup label="Explore">
              <option value="heatmap"${A.view==='heatmap'?' selected':''}>Correlation Heatmap</option>
              <option value="scatter"${A.view==='scatter'?' selected':''}>Scatter + Regression</option>
              <option value="3d"${A.view==='3d'?' selected':''}>3D Surface${hasFeature('doe.surface3D')?'':' (Pro)'}</option>
              <option value="contour"${A.view==='contour'?' selected':''}>Contour${hasFeature('doe.contour')?'':' (Pro)'}</option>
              ${_asmDesignSpaceOn() ? `<option value="designspace"${A.view==='designspace'?' selected':''}>Design Space</option>` : ''}
            </optgroup>
            <optgroup label="Model &amp; Optimize">
              <option value="designer"${A.view==='designer'?' selected':''}>Designer</option>
            </optgroup>
          </select>
          <!-- AI actions live at the RIGHT END OF THE VIEW-TAB ROW, not in the
               titlebar. They're actions, whereas the titlebar cluster is display
               toggles (Dark / CB-safe) and navigation (✕) — sitting among them,
               an outline pill of the same size read as a third toggle despite
               its violet accent. They also belong with the tabs semantically:
               "Ask AI" explains the CURRENT view's model, and only appears on
               Designer. The full-screen overlay covers the sidebar's ✦ button,
               so this stays the assistant's entry point here (the drawer is
               z-index 250, above this overlay's 200). Feedback sits alongside for
               the same reason — the overlay covers the sidebar's Feedback nav item,
               and a full-screen analysis is exactly where someone hits something
               worth reporting. The modal backdrop is z-index 300, so the form opens
               above this overlay. Secondary, not violet: it is not an AI action,
               and it should not compete with Ask AI for attention. -->
          <div class="asm-tabbar-actions">
            ${/* Full screen covers the top bar: its Views and Discuss come here too (Jun, 4 Nov). */ ''}
            ${typeof flSvTriggerHtml === 'function' ? `<span class="asm-fs-only asm-fs-views">${flSvTriggerHtml('doe', { menuSuffix: 'fs', tip: flMsg('ui.asm.save_setup_tip', null, "Save this setup under a name, load one, or share it with the workspace") })}</span>` : ''}
            ${/* Fitted, Analyze covers the page's Discussion bar too: this button shows there as well (Jun, 4 Nov). */ ''}
            ${typeof flTalkDiscussBtnHtml === 'function' ? flTalkDiscussBtnHtml('doe', 'asm-discuss') : ''}
            <button class="btn btn-secondary btn-sm asm-fs-only" onclick="openFeedbackModal()" data-tip="Report a bug or idea (press F)."><img class="svg-icon" src="icns-svg/menu-bar/mail.svg?v=571b0e2cad" alt="" aria-hidden="true"> Feedback</button>
            <button class="btn btn-ai btn-sm asm-fs-only" onclick="toggleAiDrawer()" data-tip="AI assistant chat.">✦ AI</button>
            ${A.view === 'designer' ? ((typeof hasFeature !== 'function' || hasFeature('ai.analysis'))
              ? `<button class="btn btn-ai btn-sm" onclick="asmDesignerAskAI()" data-tip="Explain the model: drivers, fit quality, next experiment.">${flMsg('ui.ai.ask_prompt', null, "✦ Ask AI")}</button>`
              : `<button class="btn btn-ai btn-sm" onclick="proUpsell('ai.analysis')" data-tip="AI model explanation is a Pro feature">${flMsg('ui.ai.ask', null, "Ask AI")} <span class="fl-pro" aria-hidden="true"></span></button>`) : ''}
            ${A.view === 'designspace' ? ((typeof hasFeature !== 'function' || hasFeature('ai.analysis'))
              ? `<button class="btn btn-ai btn-sm" onclick="_asmDsAskAI()" data-tip="Reason from the computed map: ranges, gap, axes.">${flMsg('ui.ai.ask_prompt', null, "✦ Ask AI")}</button>`
              : `<button class="btn btn-ai btn-sm" onclick="proUpsell('ai.analysis')" data-tip="AI map explanation is a Pro feature">${flMsg('ui.ai.ask', null, "Ask AI")} <span class="fl-pro" aria-hidden="true"></span></button>`) : ''}
          </div>
        </div>
      </div>
      ${_asmAnalyzeFilterStripHtml()}
      <div class="asm-analyze-body">
        <aside class="asm-analyze-sidebar${(db.assembler?.sidebarCollapsed) ? ' asm-sidebar-collapsed' : ''}">
          <div class="asm-sidebar-contents">
            <button class="asm-sidebar-close" onclick="_asmToggleSidebar()" data-tip="Collapse filter sidebar (press [)" aria-label="Collapse filter sidebar">\u2039</button>
            ${_asmIsProPreview() ? `<div class="asm-pro-preview-rail" inert>${_asmAnalyzeSidebarHtml()}</div>` : _asmAnalyzeSidebarHtml()}
          </div>
        </aside>
        <!-- The tab lives OUTSIDE the aside, as its next sibling: the aside
             scrolls (overflow-y:auto), so a child would scroll away with the
             filters, and it also clips at the panel edge when collapsed. Out
             here it's absolutely positioned against .asm-analyze-body and rides
             the panel's right edge in both states via a left offset that tweens
             on the same curve as the panel's width. -->
        <button class="asm-sidebar-toggle" onclick="_asmToggleSidebar()" data-tip="${(db.assembler?.sidebarCollapsed) ? flMsg('ui.asm.expand_sidebar', null, "Expand filter sidebar (press [)") : flMsg('ui.asm.collapse_sidebar', null, "Collapse filter sidebar (press [)")}" aria-label="${flMsg('ui.asm.toggle_sidebar', null, "Toggle filter sidebar")}" aria-expanded="${(db.assembler?.sidebarCollapsed) ? 'false' : 'true'}"><span class="asm-sidebar-tablbl">${_ASM_SIDEBAR_TAB}</span></button>
        <main class="asm-analyze-main">
          ${A.view === 'scatter' ? _asmScatterMainHtml()
            : A.view === 'heatmap' ? _asmHeatmapMainHtml()
            : A.view === 'designspace' ? _asmDesignSpaceMainHtml()
            : A.view === 'designer' ? _asmDesignerMainHtml()
            : A.view === 'contour' ? _asmContourMainHtml()
            : _asm3DMainHtml()}
        </main>
      </div>
    </div>
  `;
}

// How many of the matrix's CURRENT rows have a value in a column — numeric
// (finite) or categorical (non-blank). Cached per rows array, so a sidebar
// re-render doesn't rescan; a rebuilt matrix gets a fresh cache.
let _asmColCountCache = { rows: null, map: new Map() };
function _asmColDataCount(col, numeric) {
  const rows = (typeof _asmState !== 'undefined' && _asmState && Array.isArray(_asmState.rows)) ? _asmState.rows : [];
  if (_asmColCountCache.rows !== rows) _asmColCountCache = { rows, map: new Map() };
  const k = (numeric ? 'n|' : 'c|') + col.key;
  if (_asmColCountCache.map.has(k)) return _asmColCountCache.map.get(k);
  let n = 0;
  for (const r of rows) {
    const v = asmCellVal(r, col);
    if (numeric ? Number.isFinite(parseFloat(v)) : (v != null && String(v).trim() !== '')) n++;
  }
  _asmColCountCache.map.set(k, n);
  return n;
}
// Split a column list into the ones with data in these rows and the ones
// without (an axis needs ≥2 values; a colour/shape ≥1). The current selection
// always counts as usable, so a render never silently changes it.
// Picker order (14 Nov, as FL_PICKER_ORDER): each kind of column (test parameters, ingredients, composition,
// process factors, theoretical values) as one A–Z block where its first column stood, so a condition arm
// follows its parameter and Inputs still come before Outputs. Metadata and cost keep their place. The list
// itself is the matrix's column order (formula composition order for ingredients) and is not changed.
const _ASM_PICK_KINDS = ['param', 'ing', 'comp', 'factor', 'theo'];
function _asmPickerOrder(list) {
  const arr = (list || []).filter(Boolean);
  const kindOf = c => { const k = String(c.key || '').split(':')[0]; return _ASM_PICK_KINDS.includes(k) && String(c.key).includes(':') ? k : ''; };
  const blocks = new Map();
  arr.forEach(c => { const k = kindOf(c); if (k) { if (!blocks.has(k)) blocks.set(k, []); blocks.get(k).push(c); } });
  blocks.forEach(b => b.sort((x, y) => _flCmp(x.label || x.key, y.label || y.key)));
  const out = [], done = new Set();
  arr.forEach(c => {
    const k = kindOf(c);
    if (!k) { out.push(c); return; }
    if (done.has(k)) return;
    done.add(k); out.push(...blocks.get(k));
  });
  return out;
}
function _asmSplitRelevant(list, sel, numeric) {
  const min = numeric ? 2 : 1, rel = [], none = [];
  _asmPickerOrder(list).forEach(c => ((c.key === sel || _asmColDataCount(c, numeric) >= min) ? rel : none).push(c));
  return { rel, none };
}

function _asmAnalyzeSidebarHtml() {
  const A = _asmAnalyze;
  // Columns with data in the current rows read as choices; the rest are
  // listed greyed (disabled) at the bottom under "No data in these rows", so
  // the dropdown shows what's there without hiding what exists.
  const _o = (c, sel, dis) => `<option value="${esc(c.key)}"${c.key === sel ? ' selected' : ''}${dis ? ' disabled' : ''}>${esc(c.label)}</option>`;
  const _noneGrp = (none, sel) => none.length ? `<optgroup label="No data in these rows">${none.map(c => _o(c, sel, true)).join('')}</optgroup>` : '';
  const opt = (sel, list, includeBlank, blankLabel) => {
    const blank = includeBlank ? `<option value=""${sel===''?' selected':''}>${blankLabel||'(none)'}</option>` : '';
    const numeric = list === A.numericCols;
    const { rel, none } = _asmSplitRelevant(list, sel, numeric);
    return blank + rel.map(c => _o(c, sel, false)).join('') + _noneGrp(none, sel);
  };
  // Axis-selector options grouped by DOE role (Inputs / Outputs) so the user
  // can see at a glance which variables are factors vs measured responses —
  // useful when picking X·Y·Z. Every option stays selectable on every axis
  // (scatter is legitimately freeform); this only labels, never restricts. If
  // nothing is classified (e.g. pasted data with no roles) it falls back flat.
  const optRole = (sel, list) => {
    const { rel: cols, none } = _asmSplitRelevant(list || _asmAnalyze.numericCols || [], sel, true);
    const o = (c) => _o(c, sel, false);
    const ins   = cols.filter(_asmColIsInput);
    const outs  = cols.filter(_asmColIsOutput);
    const other = cols.filter(c => !_asmColIsInput(c) && !_asmColIsOutput(c));
    if (!ins.length && !outs.length) return cols.map(o).join('') + _noneGrp(none, sel);
    const grp = (label, l) => l.length ? `<optgroup label="${esc(label)}">${l.map(o).join('')}</optgroup>` : '';
    return grp('Inputs (factors)', ins) + grp('Outputs (responses)', outs) + grp('Other', other) + _noneGrp(none, sel);
  };
  if (A.view === 'designspace') return _asmDesignSpaceSidebarHtml();
  if (A.view === 'heatmap') {
    const allN  = A.numericCols.length;
    const inN   = A.numericCols.filter(_asmColIsInput).length;
    const outN  = A.numericCols.filter(_asmColIsOutput).length;
    const hasIO = inN > 0 && outN > 0;
    const ioLabel = hasIO ? `Inputs × Outputs<br><span style="font-size:10px;opacity:0.7">${inN} × ${outN}</span>` : 'Inputs × Outputs';
    const allLabel = `All numeric<br><span style="font-size:10px;opacity:0.7">${allN} × ${allN}</span>`;
    return `
      <div class="asm-side-section">
        <div class="asm-side-title">Layout</div>
        <div class="asm-toggle-group">
          <button class="asm-toggle${A.heatmapMode==='io' || A.heatmapMode==='oi' ?' on':''}" ${!hasIO?'disabled style="opacity:0.5;cursor:not-allowed"':''} onclick="asmAnalyzeSet('heatmapMode','io')" data-tip="Inputs on X, test parameters on Y.">${ioLabel}</button>
          <button class="asm-toggle${A.heatmapMode==='all'?' on':''}" onclick="asmAnalyzeSet('heatmapMode','all')">${allLabel}</button>
        </div>
        <label class="asm-side-check"${(A.heatmapMode==='all' || !hasIO)?' style="opacity:0.5;cursor:not-allowed"':''}><input type="checkbox" ${A.heatmapMode==='oi'?'checked':''} ${(A.heatmapMode==='all' || !hasIO)?'disabled':''} onchange="_asmHeatmapTranspose()"> Transpose axes</label>
        <label class="asm-side-check" data-tip="Puts variables that move together side by side."><input type="checkbox" ${A.hmCluster?'checked':''} onchange="asmAnalyzeSet('hmCluster', this.checked)"> ${flMsg('ui.asm.cluster_sim', null, "Cluster by similarity")}</label>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title">Filter</div>
        <input type="text" class="asm-toolbar-select" style="width:100%" placeholder="${flMsg('ui.asm.var_search_ph', null, "Search variable name…")}" value="${esc(A.hmFilter || '')}" oninput="_asmHmSetFilter(this.value)" />
      </div>
      <div class="asm-side-section">
        ${typeof _asmCorrToggleHtml === 'function' ? _asmCorrToggleHtml(A) : `<div class="asm-side-title">Correlation</div>
        <div class="asm-toggle-group">
          <button class="asm-toggle${A.corrType==='pearson'?' on':''}" onclick="asmAnalyzeSet('corrType','pearson')">Pearson</button>
          <button class="asm-toggle${A.corrType==='spearman'?' on':''}" onclick="asmAnalyzeSet('corrType','spearman')">Spearman</button>
        </div>`}
        <label class="asm-side-check"><input type="checkbox" ${A.showCorrValues?'checked':''} onchange="asmAnalyzeSet('showCorrValues', this.checked)"> Show r values</label>
        <label class="asm-side-check"><input type="checkbox" ${A.hmMaskInsig?'checked':''} onchange="asmAnalyzeSet('hmMaskInsig', this.checked)"> Fade non-significant (p ≥ 0.05)</label>
        <label class="asm-side-check" data-tip="Benjamini-Hochberg. Stars then use q-values."><input type="checkbox" ${A.hmFDR?'checked':''} onchange="asmAnalyzeSet('hmFDR', this.checked)"> FDR-adjust p-values (BH)</label>
        <label class="asm-side-check" style="gap:8px">
          <input type="checkbox" ${(A.hmMinN>0)?'checked':''} onchange="_asmHmToggleMinN(this.checked)" />
          Fade cells with n &lt;
          <input type="number" min="2" max="100" step="1" value="${A.hmMinN || 5}" style="width:50px;padding:2px 5px;border:1px solid transparent;border-radius:6px;font-size:11.5px" oninput="_asmHmSetMinN(this.value)" />
        </label>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title">Below the matrix</div>
        <label class="asm-side-check"><input type="checkbox" ${A.hmShowList?'checked':''} onchange="asmAnalyzeSet('hmShowList', this.checked)"> Show correlations list</label>
        <button type="button" class="btn btn-secondary btn-sm" style="width:100%;margin-top:8px" onclick="_asmCopyHeatmapTsv()"><img class="emoji-icon-sm" src="icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt=""> Copy matrix as TSV</button>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title">Report</div>
        <label class="asm-side-label">Study name<input type="text" value="${esc(db.assembler?.studyName || '')}" placeholder="e.g. Sourdough DOE Q2-2026" oninput="_asmSetStudyName(this.value)" class="asm-toolbar-select" style="width:100%" data-tip="Also the export filename." /></label>
        <label class="asm-side-label" style="margin-top:8px">Notes / methods
          <textarea class="asm-toolbar-select" style="width:100%;min-height:60px;resize:vertical;font-family:inherit" placeholder="e.g. n=50 formulas, Pearson r on pair-wise complete observations…" oninput="_asmSetStudyNotes(this.value)" data-tip="Caption under the title on export.">${esc(db.assembler?.studyNotes || '')}</textarea>
        </label>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-help" data-tip="Blue = positive · Red = negative · White = ~0.\nStars: *** p<0.001 · ** p<0.01 · * p<0.05.">A cell opens its scatter.</div>
      </div>`;
  }
  if (A.view === 'designer') {
    // Auto-fill a working selection on first open so the sidebar checkboxes
    // and the main pane agree (the main render also calls this, guarded).
    if (typeof _asmDesignerEnsureInit === 'function') _asmDesignerEnsureInit();
    const allCols = _asmPctCols(A);
    const inputCols  = allCols.filter(_asmColIsInput);
    const outputCols = allCols.filter(_asmColIsOutput);
    const inSet  = new Set(A.designerInputs);
    const outSet = new Set(A.designerOutputs);
    const chip = (c, on, kind) => `
      <label class="asm-side-check" style="padding:2px 0">
        <input type="checkbox" ${on?'checked':''} onchange="_asmDesignerToggle('${kind}','${escJsAttr(c.key)}', this.checked)" />
        ${esc(c.label)}
      </label>`;
    return `
      <div class="asm-side-section">
        <div class="asm-side-title">Model</div>
        <div class="asm-toggle-group">
          <button class="asm-toggle${!_asmDesignerGpOn(A)&&A.designerModelType==='linear'?' on':''}" onclick="_asmDesignerSetModel('linear')" data-tip="Linear: y = a₀ + a₁·x₁ + ... + aₙ·xₙ, fewest parameters, captures only the main effects.">Linear</button>
          <button class="asm-toggle${!_asmDesignerGpOn(A)&&A.designerModelType==='quadratic'?' on':''}" onclick="_asmDesignerSetModel('quadratic')" data-tip="Quadratic: adds xᵢ² terms — captures simple curvature on each input.">Quadratic</button>
          <button class="asm-toggle${!_asmDesignerGpOn(A)&&A.designerModelType==='quadratic-int'?' on':''}" onclick="_asmDesignerSetModel('quadratic-int')" data-tip="Quadratic + interactions: adds xᵢ·xⱼ pairwise terms — full RSM. Most expressive but needs more data.">Quad + Int</button>
        </div>
        <div class="asm-toggle-group">
          ${(() => { const _gpWhy = typeof _asmDesignerGpBlocked === 'function' ? _asmDesignerGpBlocked() : '';
            return `<button class="asm-toggle${_asmDesignerGpOn(A)?' on':''}${_gpWhy ? ' is-disabled' : ''}"${_gpWhy ? ' aria-disabled="true"' : ''} onclick="_asmDesignerSetModel('gp')" data-tip="${esc(_gpWhy || 'Gaussian process: assumes smoothness, not an equation. Uncertainty grows away from your data. Needs more runs; no coefficients.')}">Gaussian process</button>`; })()}
        </div>
        ${_asmDesignerModelHelpHtml(A)}
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title" data-tip="Composition and computed columns that vary across formulas"><span class="asm-step-badge asm-step-badge-pick">A</span> Inputs <span style="color:var(--dk-faint, #94a3b8);font-weight:400">(${inputCols.filter(c => inSet.has(c.key)).length} selected)</span></div>
        <div class="asm-designer-collist">
          ${inputCols.length ? inputCols.map(c => chip(c, inSet.has(c.key), 'input')).join('') : '<em style="color:var(--dk-faint, #94a3b8);font-size:11px">' + flMsg('ui.asm.no_inputs', null, "No input columns — mark factor columns as Input.") + '</em>'}
        </div>
        <div style="display:flex;gap:6px;margin-top:8px">
          <button class="btn btn-secondary btn-sm" style="flex:1" onclick="_asmDesignerAutoSelect()">${flMsg('ui.asm.auto_select_varying', null, "Auto-select varying")}</button>
          <button class="btn btn-secondary btn-sm" onclick="_asmDesignerClear('input')"><span class="fl-cross" aria-hidden="true"></span></button>
        </div>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title" data-tip="Test parameters to predict"><span class="asm-step-badge asm-step-badge-pick">B</span> Outputs <span style="color:var(--dk-faint, #94a3b8);font-weight:400">(${outputCols.filter(c => outSet.has(c.key)).length} selected)</span></div>
        <div class="asm-designer-collist">
          ${outputCols.length ? outputCols.map(c => chip(c, outSet.has(c.key), 'output')).join('') : '<em style="color:var(--dk-faint, #94a3b8);font-size:11px">' + flMsg('ui.asm.no_outputs', null, "No output columns — mark response columns as Output.") + '</em>'}
        </div>
        <div style="display:flex;gap:6px;margin-top:8px">
          <button class="btn btn-secondary btn-sm" style="flex:1" onclick="_asmDesignerSelectAllOutputs()">Select all</button>
          <button class="btn btn-secondary btn-sm" onclick="_asmDesignerClear('output')"><span class="fl-cross" aria-hidden="true"></span></button>
        </div>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title">${flMsg('ui.asm.mixture_constraint', null, "Mixture constraint")}</div>
        <label class="asm-side-check"><input type="checkbox" id="asm-designer-mix-check" ${A.designerMixture?'checked':''} onchange="_asmDesignerToggleMixture(this.checked)"> Treat inputs as mixture <span style="color:var(--dk-faint, #94a3b8);font-weight:400">(sum to total)</span></label>
        <label id="asm-designer-mix-total" class="asm-side-label" style="display:${A.designerMixture ? 'flex' : 'none'};align-items:center;gap:8px;margin-top:8px">
          Total
          <input id="asm-designer-mix-total-input" type="number" min="0" step="any" value="${A.designerMixtureTotal}" style="width:80px" oninput="_asmDesignerSetMixtureTotal(this.value)" />
        </label>
        <div class="asm-side-help" data-tip="On by default when every run totals the same. Sliders rebalance, and Find optimal searches recipes that hit the total inside the tested ranges.">Recipes keep this total.</div>
        <div id="asm-designer-mix-note" class="asm-side-help" style="display:none;color:var(--dk-amber-fg, #b45309)"></div>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title">Diagnostics</div>
        <label class="asm-side-check"><input type="checkbox" ${A.designerLOOCV?'checked':''} onchange="asmAnalyzeSet('designerLOOCV', this.checked)"> Show LOO-CV R² <span style="color:var(--dk-faint, #94a3b8);font-weight:400">(honest)</span></label>
        <label class="asm-side-check"><input type="checkbox" ${A.designerShowProfiles!==false?'checked':''} onchange="_asmDesignerToggleProfiles(this.checked)"> Response curves</label>
        <label class="asm-side-check"><input type="checkbox" ${A.designerShowDiag?'checked':''} onchange="asmAnalyzeSet('designerShowDiag', this.checked)"> Show residual plots</label>
        <label class="asm-side-check"><input type="checkbox" ${A.designerShowTornado?'checked':''} onchange="asmAnalyzeSet('designerShowTornado', this.checked)"> Show sensitivity tornado</label>
        <label class="asm-side-check"><input type="checkbox" ${A.designerShowCoeffs?'checked':''} onchange="asmAnalyzeSet('designerShowCoeffs', this.checked)"> Show coefficient table <span style="color:var(--dk-faint, #94a3b8);font-weight:400">(SE · t · p)</span></label>
        ${A.designerShowDiag && A.designerOutputs.length ? `
          <label class="asm-side-label" style="margin-top:8px">Output to diagnose
            <select onchange="asmAnalyzeSet('designerDiagOutput', this.value)">
              ${A.designerOutputs.map(k => {
                const c = (A.numericCols || []).find(x => x.key === k);
                return c ? `<option value="${esc(k)}" ${A.designerDiagOutput===k?'selected':''}>${esc(c.label)}</option>` : '';
              }).join('')}
            </select>
          </label>` : ''}
        <div class="asm-side-help">LOO-CV refits N times for an honest R². Residual plots (Q-Q + Resid vs Predicted) catch curvature misfit, heteroscedasticity, and outliers.</div>
      </div>`;
  }
  if (A.view === 'contour') {
    // Pick defaults: x = first input col, y = second, z = first output.
    // Role-aware (pasted data) with the key-prefix fallback for db grains.
    const inputCols  = _asmVaryingInputs((A.numericCols || []).filter(_asmColIsInput));
    const outputCols = (A.numericCols || []).filter(_asmColIsOutput);
    // Validate against the CURRENT columns, not just emptiness — a key
    // persisted from a previous grain (e.g. an ingredient col) would otherwise
    // survive into pasted data and leave the axis on a stale/blank selection.
    if (!inputCols.find(c => c.key === A.contourXKey))  A.contourXKey = inputCols[0]?.key || '';
    if (!inputCols.find(c => c.key === A.contourYKey))  A.contourYKey = (inputCols[1] || inputCols[0])?.key || '';
    if (!outputCols.find(c => c.key === A.contourZKey)) A.contourZKey = outputCols[0]?.key || '';
    // Build "other inputs" list (everything in inputCols except X/Y)
    const otherCols = inputCols.filter(c => c.key !== A.contourXKey && c.key !== A.contourYKey);
    // Initialize "others at" sliders to mean of column if unset
    const meanOf = (key) => {
      const col = A.numericCols.find(c => c.key === key);
      if (!col) return 0;
      const vs = _asmState.rows.map(r => parseFloat(asmCellVal(r, col))).filter(Number.isFinite);
      return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0;
    };
    otherCols.forEach(c => {
      if (A.contourOthers[c.key] == null) A.contourOthers[c.key] = meanOf(c.key);
    });
    const sliderHtml = otherCols.map(c => {
      const vals = _asmState.rows.map(r => parseFloat(asmCellVal(r, c))).filter(Number.isFinite);
      if (!vals.length) return '';
      const lo = Math.min(...vals), hi = Math.max(...vals);
      const step = Math.max(1e-6, (hi - lo) / 200);
      const v = A.contourOthers[c.key];
      const fmt = (x) => Math.abs(x) >= 100 ? x.toFixed(1) : Math.abs(x) >= 1 ? x.toFixed(2) : x.toFixed(3);
      return `
        <div style="margin-bottom:8px">
          <div style="font-size:11px;color:var(--dk-text-3, #475569);display:flex;justify-content:space-between;margin-bottom:2px"><span>${esc(c.label)}</span><span class="asm-contour-other-val" style="font-variant-numeric:tabular-nums;color:var(--dk-text, #0f172a)">${fmt(v)}</span></div>
          <input type="range" min="${lo}" max="${hi}" step="${step}" value="${v}" oninput="_asmContourSetOther('${escJsAttr(c.key)}', this.value, this)" style="width:100%" />
        </div>`;
    }).join('');
    return `
      <div class="asm-side-section">
        <div class="asm-side-title">Axes</div>
        <label class="asm-side-label">X axis (input)<select onchange="_asmContourSet('contourXKey', this.value)" data-tip="" data-tip-cropped>${opt(A.contourXKey, inputCols)}</select></label>
        <label class="asm-side-label">Y axis (input)<select onchange="_asmContourSet('contourYKey', this.value)" data-tip="" data-tip-cropped>${opt(A.contourYKey, inputCols)}</select></label>
        <label class="asm-side-label">Z (predicted output)<select onchange="_asmContourSet('contourZKey', this.value)" data-tip="" data-tip-cropped>${opt(A.contourZKey, outputCols)}</select></label>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title">Model</div>
        <div class="asm-toggle-group">
          <button class="asm-toggle${A.contourModelType==='linear'?' on':''}" onclick="_asmContourSet('contourModelType','linear')">Linear</button>
          <button class="asm-toggle${A.contourModelType==='quadratic'?' on':''}" onclick="_asmContourSet('contourModelType','quadratic')">Quadratic</button>
          <button class="asm-toggle${A.contourModelType==='quadratic-int'?' on':''}" onclick="_asmContourSet('contourModelType','quadratic-int')" data-tip="Quadratic plus interaction terms.">Quad + Int</button>
        </div>
      </div>
      ${otherCols.length ? `
      <div class="asm-side-section">
        <div class="asm-side-title" data-tip="The map is a slice at these values. Slide one to move the slice.">Other inputs <span style="color:var(--dk-faint, #94a3b8);font-weight:400">(held fixed)</span></div>
        ${sliderHtml}
      </div>` : ''}`;
  }
  if (A.view === '3d') {
    return `
      <div class="asm-side-section">
        <div class="asm-side-title">Axes</div>
        <label class="asm-side-label">X axis<select onchange="asmAnalyzeSet('xKey', this.value)" data-tip="" data-tip-cropped>${optRole(A.xKey)}</select></label>
        <label class="asm-side-label">Y axis<select onchange="asmAnalyzeSet('yKey', this.value)" data-tip="" data-tip-cropped>${optRole(A.yKey)}</select></label>
        <label class="asm-side-label">Z axis (response)<select onchange="asmAnalyzeSet('zKey', this.value)" data-tip="" data-tip-cropped>${optRole(A.zKey)}</select></label>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title">Series</div>
        <label class="asm-side-label">${flMsg('ui.ds.color_by', null, "Color by")}<select onchange="asmAnalyzeSet('colorKey', this.value)" data-tip="" data-tip-cropped>${opt(A.colorKey, A.colorByCols, true, flMsg('ui.asm.single_series', null, "(single series)"))}</select></label>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title">Points</div>
        <label class="asm-side-check" data-tip="Or hover a point for its name and values."><input type="checkbox" ${A.show3DLabels?'checked':''} onchange="asmAnalyzeSet('show3DLabels', this.checked)"> Show point labels</label>
        <div class="asm-side-help" style="margin-top:11px">Right-click a point to color it.</div>
      </div>
      <div class="asm-side-section">
        <div class="asm-side-title">${flMsg('ui.asm.response_surface', null, "Response Surface")}</div>
        <div class="asm-toggle-group">
          <button class="asm-toggle${A.surfaceMode==='none'?' on':''}" onclick="_asm3DSetSurface('none', event)">None</button>
          <button class="asm-toggle${A.surfaceMode==='plane'?' on':''}" onclick="_asm3DSetSurface('plane', event)" data-tip="z = a + b·x + c·y + d·xy. Needs ≥4 points.">Plane</button>
          <button class="asm-toggle${A.surfaceMode==='rsm'?' on':''}" onclick="_asm3DSetSurface('rsm', event)" data-tip="Quadratic (RSM): adds x² and y²; finds the optimum when there is one. Needs ≥6 points.">RSM</button>
          ${_asmSliceEligible(A.xKey, A.yKey, A.zKey) || A.surfaceMode === 'slice' ? `<button class="asm-toggle${A.surfaceMode==='slice'?' on':''}" onclick="_asm3DSetSurface('slice', event)" data-tip="Model slice: Contour's model on all inputs, sliced at its held-fixed values.">Slice</button>` : ''}
        </div>
        ${A.surfaceMode !== 'none' ? `
        <label class="asm-side-check" data-tip="Project iso-response lines onto the base plane."><input type="checkbox" ${A.surfaceFloorContours?'checked':''} onchange="asmAnalyzeSet('surfaceFloorContours', this.checked)"> Floor contours</label>
        ${A.surfaceMode !== 'slice' ? `<label class="asm-side-check" data-tip="Stem from each point to the surface (warm above, cool below)."><input type="checkbox" ${A.surfaceResiduals?'checked':''} onchange="asmAnalyzeSet('surfaceResiduals', this.checked)"> Residual drop-lines</label>` : ''}
        ` : ''}
      </div>`;
  }
  return `
    <div class="asm-side-section">
      <div class="asm-side-title">Axes</div>
      <label class="asm-side-label">X axis<select onchange="asmAnalyzeSet('xKey', this.value)" data-tip="" data-tip-cropped>${optRole(A.xKey)}</select></label>
      <label class="asm-side-label">Y axis<select onchange="asmAnalyzeSet('yKey', this.value)" data-tip="" data-tip-cropped>${optRole(A.yKey)}</select></label>
    </div>
    <div class="asm-side-section">
      <div class="asm-side-title">Series</div>
      <label class="asm-side-label">${flMsg('ui.ds.color_by', null, "Color by")}<select onchange="asmAnalyzeSet('colorKey', this.value)" data-tip="" data-tip-cropped>${opt(A.colorKey, A.colorByCols, true, flMsg('ui.asm.single_series', null, "(single series)"))}</select></label>
      <label class="asm-side-label">Shape by<select onchange="asmAnalyzeSet('shapeKey', this.value)" data-tip="" data-tip-cropped>${opt(A.shapeKey, A.colorByCols, true, '(circle)')}</select></label>
    </div>
    <div class="asm-side-section">
      <div class="asm-side-title">Trendline</div>
      <div class="asm-toggle-group asm-toggle-fit">
        <button class="asm-toggle${A.trendline==='none'?' on':''}" onclick="asmAnalyzeSet('trendline','none')">None</button>
        <button class="asm-toggle${A.trendline==='linear'?' on':''}" onclick="asmAnalyzeSet('trendline','linear')">Linear</button>
        <button class="asm-toggle${A.trendline==='quadratic'?' on':''}" onclick="asmAnalyzeSet('trendline','quadratic')">Quadratic</button>
        <button class="asm-toggle${A.trendline==='loess'?' on':''}" onclick="asmAnalyzeSet('trendline','loess')" data-tip="Local smoother, follows any shape.">LOESS</button>
      </div>
      ${_asmScatterCurveHint(A)}
      <label class="asm-side-check"><input type="checkbox" ${A.trendlinePerSeries?'checked':''} onchange="asmAnalyzeSet('trendlinePerSeries', this.checked)"> Fit per series</label>
      <label class="asm-side-check"><input type="checkbox" ${A.showCI?'checked':''} onchange="asmAnalyzeSet('showCI', this.checked)"> 95% confidence band <span style="color:var(--dk-faint, #94a3b8);font-weight:400">(linear only)</span></label>
      <label class="asm-side-check" data-tip="Extrapolation, drawn faded and dashed. The 95% band is not extended."><input type="checkbox" ${A.extendFit?'checked':''} onchange="asmAnalyzeSet('extendFit', this.checked)"> Extend linear fit to edges</label>
      <label class="asm-side-check" data-tip="Overlays Linear, Quadratic and LOESS."><input type="checkbox" ${A.scatterCompareAll?'checked':''} onchange="asmAnalyzeSet('scatterCompareAll', this.checked)"> Compare all models</label>
    </div>
    <div class="asm-side-section">
      <div class="asm-side-title">Selection</div>
      <label class="asm-side-check" data-tip="Drag a box to pick points; stats recompute for them. Drag selects instead of zooming."><input type="checkbox" ${A.brushMode?'checked':''} onchange="_asmToggleBrushMode()"> Brush selection${A.brushMode ? ' <span style="color:var(--dk-faint, #94a3b8);font-weight:400">(drag on the plot)</span>' : ''}</label>
      ${A.brushSelectionIds && A.brushSelectionIds.size > 0 ? `<button type="button" class="btn btn-secondary btn-sm" style="width:100%;margin-top:6px" onclick="_asmClearBrushSelection()">✕ Clear selection (${A.brushSelectionIds.size} pts)</button>` : ''}
    </div>
    <div class="asm-side-section">
      <div class="asm-side-title">Points</div>
      <label class="asm-side-check"><input type="checkbox" ${A.showLabels?'checked':''} onchange="asmAnalyzeSet('showLabels', this.checked)"> Show row labels</label>
      <label class="asm-side-check" data-tip="Needs a linear trendline."><input type="checkbox" ${A.labelOutliers?'checked':''} onchange="asmAnalyzeSet('labelOutliers', this.checked)"> Auto-label outliers (|residual| &gt; 2σ)</label>
      <label class="asm-side-check" data-tip="Spread of the points. Needs ≥3 points."><input type="checkbox" ${A.dataEllipse?'checked':''} onchange="asmAnalyzeSet('dataEllipse', this.checked)"> 95% data ellipse</label>
      ${A.dataEllipse && A.colorKey ? `<label class="asm-side-check" style="margin-left:20px" data-tip="One ellipse per color-by group."><input type="checkbox" ${A.dataEllipsePerSeries?'checked':''} onchange="asmAnalyzeSet('dataEllipsePerSeries', this.checked)"> per series</label>` : ''}
      <label class="asm-side-label">Size by<select onchange="asmAnalyzeSet('sizeKey', this.value)" data-tip="" data-tip-cropped>${opt(A.sizeKey, A.numericCols, true, '(uniform)')}</select></label>
      <label class="asm-side-label">Connect points by<select onchange="asmAnalyzeSet('linkOrderKey', this.value)" data-tip="" data-tip-cropped>${opt(A.linkOrderKey, A.numericCols, true, flMsg('ui.asm.no_line', null, "(no connecting line)"))}</select></label>
      <div class="asm-side-help" style="margin-top:11px">Right-click a point to color it. Shift-click to select several. ${_asmAnalyzeOverrideCount() ? `<a style="color:var(--primary);cursor:pointer" onclick="asmClearRowColors()">Reset ${_asmAnalyzeOverrideCount()} custom color(s)</a>` : ''}</div>
    </div>
  `;
}

function _asmAnalyzeOverrideCount() {
  const asm = db.assembler;
  if (!asm?.rowColors) return 0;
  return Object.keys(asm.rowColors).length;
}
function asmClearRowColors() {
  const asm = asmInit();
  asm.rowColors = {};
  saveDB();
  _asmDrawScatter();
  _asmRenderAnalyze();
}

// Shared title bar that appears at the top of each view, mirroring the
// pattern the heatmap already uses. Study name + view-specific subtitle
// + notes, and Save image / Print PDF buttons on the right (screen-only).
// Hand-offs to the neighbouring views live top-right, at the head of the title
// bar's actions (as Design Space's do), not in the under-chart row, which is for
// how the chart is DRAWN. Order follows the tabs: ← the earlier view first, the
// later view → last. A divider separates them from Add note / Save / Print.
function _asmHandoffBtnsHtml(viewName) {
  let html = '';
  if (viewName === 'scatter') html = _asmScatterBridgeBtnHtml();
  else if (viewName === '3d') html = `
    <button class="btn btn-secondary btn-sm asm-bridge-btn" onclick="_asmBridgeScatter3D('scatter', event)" data-tip="X against Z, seen side-on.\n\n${_ASM_SLOW_TIP}"><span class="fl-ar fl-ar-w"></span> View as scatter</button>
    ${_asmSliceEligible(_asmAnalyze.xKey, _asmAnalyze.yKey, _asmAnalyze.zKey)
      ? `<button class="btn btn-secondary btn-sm asm-bridge-btn" onclick="_asmBridgeTo('contour', event)" data-tip="Same X, Y and Z, seen from above.\n\n${_ASM_SLOW_TIP}">View as contour${_asmProBadge('doe.contour')} <span class="fl-ar fl-ar-e"></span></button>`
      : `<button class="btn btn-secondary btn-sm asm-bridge-btn" disabled data-tip="Needs X and Y inputs and a Z output.">View as contour${_asmProBadge('doe.contour')} <span class="fl-ar fl-ar-e"></span></button>`}`;
  else if (viewName === 'designspace') html = `
    ${(typeof _asmDsIsPaste === 'function' && _asmDsIsPaste(_asmDsActiveProjectId())) ? '' : `<button class="btn btn-primary btn-sm" onclick="_asmDsHandoff()" data-tip="Open the generator pre-set to fill the emptiest region with a D-optimal design. (Pro; a free full-factorial is also available.)">Design the gap → DOE</button>`}
    ${typeof _asmDsDesignerBtnHtml === 'function' ? _asmDsDesignerBtnHtml() : ''}`;
  else if (viewName === 'contour') html = `
    <button class="btn btn-secondary btn-sm asm-bridge-btn" onclick="_asmBridgeTo('3d', event)" data-tip="The same slice as a 3D surface.\n\n${_ASM_SLOW_TIP}"><span class="fl-ar fl-ar-w"></span> View in 3D${_asmProBadge('doe.surface3D')}</button>
    ${_asmDesignSpaceOn() ? `<button class="btn btn-secondary btn-sm asm-bridge-btn" onclick="_asmBridgeToDesignSpace(event)" data-tip="These formulas in Design Space, with X and Y as two of the corners.">Where these formulas sit <span class="fl-ar fl-ar-e"></span></button>` : ''}`;
  return html ? `${html}<span class="asm-hm-actions-sep" aria-hidden="true"></span>` : '';
}
// Under the Trendline buttons, only while the straight line is on and a curve fits clearly better.
function _asmScatterCurveHint(A) {
  if (A.trendline !== 'linear' || (A.trendlinePerSeries && A.colorKey) || A.scatterCompareAll || typeof _statCurveBeatsLine !== 'function') return '';
  const xCol = (A.numericCols || []).find(c => c.key === A.xKey), yCol = (A.numericCols || []).find(c => c.key === A.yKey);
  if (!xCol || !yCol || xCol === yCol) return '';
  const pts = _asmState.rows.map(r => [parseFloat(asmCellVal(r, xCol)), parseFloat(asmCellVal(r, yCol))]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const c = _statCurveBeatsLine(pts.map(p => p[0]), pts.map(p => p[1]));
  return c ? `<div id="asm-curve-hint" class="asm-side-help" style="margin:8px 0">A curve fits better: R² ${c.quad.toFixed(2)}, line ${c.lin.toFixed(2)}. <a role="button" tabindex="0" style="color:var(--primary);cursor:pointer;text-decoration:underline" onclick="asmAnalyzeSet('trendline','quadratic')" onkeydown="if(event.key==='Enter')this.click()">Use quadratic</a></div>` : '';
}
function _asmViewTitleBarHtml(viewName, opts) {
  const A = _asmAnalyze;
  const studyName = (db.assembler?.studyName || '').trim();
  const fallbackTitle =
      viewName === 'heatmap'  ? 'Correlation Heatmap'
    : viewName === 'scatter'  ? 'Scatter Plot'
    : viewName === '3d'       ? '3D Surface'
    : viewName === 'contour'  ? 'Contour'
    : viewName === 'designer' ? 'Designer'
    : viewName === 'designspace' ? 'Design Space'
    : '';
  const title = studyName || fallbackTitle;
  let subtitle = '';
  if (viewName === 'scatter') {
    const xCol = A.numericCols.find(c => c.key === A.xKey);
    const yCol = A.numericCols.find(c => c.key === A.yKey);
    subtitle = `X · ${xCol?.label || '?'}   →   Y · ${yCol?.label || '?'}   ·   ${_asmRowsLabel([xCol, yCol])}   ·   trendline: ${A.trendline}`;
  } else if (viewName === '3d') {
    const xCol = A.numericCols.find(c => c.key === A.xKey);
    const yCol = A.numericCols.find(c => c.key === A.yKey);
    const zCol = A.numericCols.find(c => c.key === A.zKey);
    subtitle = `X · ${xCol?.label || '?'}   ·   Y · ${yCol?.label || '?'}   ·   Z · ${zCol?.label || '?'}   ·   ${_asmRowsLabel([xCol, yCol, zCol])}   ·   surface: ${A.surfaceMode}`;
  }
  if (opts && opts.subtitle != null) subtitle = opts.subtitle;
  const notes = (db.assembler?.studyNotes || '').trim();
  return `
    <div class="asm-hm-titlebar${viewName === 'designer' ? ' asm-hm-titlebar--designer' : ''}">
      <div class="asm-hm-title-text">
        <div class="asm-hm-title">${esc(title)}</div>
        <div class="asm-hm-subtitle">${esc(subtitle)}</div>
        ${notes ? `<div class="asm-hm-notes">${esc(notes)}</div>` : ''}
      </div>
      ${viewName === 'designer' ? '<div class="asm-adv-hdr" id="asm-adv-hdr"></div>' : ''}
      <div class="asm-hm-actions asm-hm-screen-only">
        ${_asmHandoffBtnsHtml(viewName)}
        ${_asmIsProPreview(viewName) ? '' : `${(viewName !== 'heatmap' && viewName !== 'designer' && viewName !== 'designspace') ? `<button type="button" class="btn btn-secondary btn-sm" onclick="_asmAddNoteNow('${viewName}')" data-tip="Draggable text note, kept in saves and prints.">${ICON.edit} Add note</button>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" onclick="_asmSaveAnalyzeImage('${viewName}')" data-tip="PNG">⤓ Save image</button>
        <button type="button" class="btn btn-secondary btn-sm btn-print" onclick="_asmPrintAnalyzeReport('${viewName}')"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> Print PDF</button>`}
      </div>
    </div>`;
}

// ---- Annotations -------------------------------------------------

// New annotation flow: open the editor immediately. After saving, the
// note drops at chart center and the user drags it to where they want.
// This avoids any dependency on chart-click event timing / propagation.
function _asmAddNoteNow(viewName) {
  // Default position: pixel offsets relative to the chart-wrap (annot layer
  // is absolutely positioned at inset:8px). Center of the layer is a
  // sensible default.
  const wrap = document.querySelector(viewName === '3d' ? '#asm-3d-wrap' : '.asm-chart-wrap');
  let x = 80, y = 80;
  if (wrap) {
    const r = wrap.getBoundingClientRect();
    x = r.width  / 2 - 8;   // -8 because layer is inset 8px
    y = r.height / 2 - 8;
  }
  // For scatter, store the chart-center in DATA coords so the annotation
  // tracks if the axes change.
  let mode = 'pixel';
  if (viewName === 'scatter' && window._asmScatterChart) {
    const chart = window._asmScatterChart;
    const cx = chart.scales.x.getValueForPixel(chart.chartArea.left + chart.chartArea.width  / 2);
    const cy = chart.scales.y.getValueForPixel(chart.chartArea.top  + chart.chartArea.height / 2);
    x = cx; y = cy; mode = 'data';
  }
  _asmOpenAnnotationEditor({ id: 'a_' + Date.now(), view: viewName, x, y, mode, html: '', bg: true });
}
function _asmHandleChartClickForAnnotation() { return false; }

// Open an inline editor modal where the user can compose rich text and
// pick a background style for the new (or existing) annotation.
function _asmOpenAnnotationEditor(annot) {
  const isNew = !_asmAnalyze.annotations.some(a => a.id === annot.id);
  const bgChecked = annot.bg ? 'checked' : '';
  // Buttons use onmousedown + preventDefault so focus stays inside the
  // contenteditable editor — otherwise execCommand fires with focus on
  // the button, and any inline-style change (font size, color, …) fails
  // to apply to the cursor / subsequent typed text.
  const cmd = (c, v) => `onmousedown="event.preventDefault();document.execCommand('${c}'${v!=null?`,false,'${v}'`:''});document.getElementById('asm-annot-editor').focus()"`;
  showModal('<img class="svg-icon" src="icns-svg/actions/edit.svg?v=a518740d86" alt=""> Annotation', `
    <div class="form-group span-2">
      <label><span style="font-weight:700">Text</span> <span style="font-weight:400">(rich formatting supported)</span></label>
      <div id="asm-annot-editor" contenteditable="true" class="asm-annot-editor" style="border:1px solid var(--hairline);border-radius:8px;min-height:90px;padding:8px 10px;font-size:13px;background:var(--dk-surface, #fff);line-height:1.4">${annot.html || ''}</div>
      <div class="asm-annot-toolbar" style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap">
        <button type="button" class="btn btn-secondary btn-sm" ${cmd('bold')}><strong>B</strong></button>
        <button type="button" class="btn btn-secondary btn-sm" ${cmd('italic')}><em>I</em></button>
        <button type="button" class="btn btn-secondary btn-sm" ${cmd('underline')}><u>U</u></button>
        <button type="button" class="btn btn-secondary btn-sm" ${cmd('insertUnorderedList')}>• List</button>
        <button type="button" class="btn btn-secondary btn-sm" ${cmd('fontSize','4')}>A+</button>
        <button type="button" class="btn btn-secondary btn-sm" ${cmd('fontSize','2')}>A-</button>
        <button type="button" class="btn btn-secondary btn-sm" ${cmd('foreColor','#dc2626')} style="color:var(--dk-red-fg, #dc2626)">Red</button>
        <button type="button" class="btn btn-secondary btn-sm" ${cmd('foreColor','#2563eb')} style="color:var(--dk-blue-fg, #2563eb)">Blue</button>
        <button type="button" class="btn btn-secondary btn-sm" ${cmd('foreColor','#0f172a')}>Default</button>
      </div>
    </div>
    <div class="form-group" style="margin-top:18px">
      <label style="display:flex;align-items:center;gap:8px;color:var(--text-muted)">
        <input type="checkbox" id="asm-annot-bg" ${bgChecked} style="width:16px;height:16px" />
        <span><span style="font-weight:700">Background pill</span> <span style="font-weight:400">(opaque by default)</span></span>
      </label>
    </div>
  `, () => {
    const ed   = document.getElementById('asm-annot-editor');
    const bgEl = document.getElementById('asm-annot-bg');
    if (!ed) return;
    annot.html = ed.innerHTML.trim();
    annot.bg   = !!bgEl?.checked;
    if (!annot.html) {
      // Empty text = delete (or just don't add)
      if (!isNew) _asmDeleteAnnotation(annot.id);
      return true;
    }
    if (isNew) {
      _asmAnalyze.annotations.push(annot);
    } else {
      _asmAnalyze.annotations = _asmAnalyze.annotations.map(a => a.id === annot.id ? annot : a);
    }
    _asmRenderAnalyze();
    return true;
  });
  // Footer extras: a delete button on existing notes
  requestAnimationFrame(() => {
    if (isNew) return;
    const footer = document.querySelector('#modal-backdrop .modal-footer');
    if (!footer) return;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn-danger btn-sm';
    del.textContent = '✕ Delete';
    del.style.marginRight = 'auto';
    del.onclick = () => { _asmDeleteAnnotation(annot.id); closeModal(); };
    footer.insertBefore(del, footer.firstChild);
  });
}

function _asmDeleteAnnotation(id) {
  _asmAnalyze.annotations = _asmAnalyze.annotations.filter(a => a.id !== id);
  _asmRenderAnalyze();
}
function _asmClearAnnotations(_confirmed) {
  if (!_confirmed) { confirmDataAction({ title: flMsg('ui.asm.clear_annotations', null, "Clear annotations"), message: flMsg('ui.asm.clear_annotations_q', null, "Remove all annotations on this view?"), confirmLabel: flMsg('ui.common.clear', null, "Clear"), danger: true, onConfirm: () => _asmClearAnnotations(true) }); return; }
  _asmAnalyze.annotations = _asmAnalyze.annotations.filter(a => a.view !== _asmAnalyze.view);
  _asmRenderAnalyze();
}
function _asmAnnotationsForView(view) {
  return (_asmAnalyze.annotations || []).filter(a => a.view === view);
}

function _asmScatterMainHtml() {
  const ret = _asmAnalyze.scatterReturnTo;
  const m   = _asmAnalyze._lastMatrix;
  let nav = '';
  const onPair = !!(ret && m && m.colCols && m.rowCols && m.colCols[ret.cIdx] && m.rowCols[ret.rIdx]
    && m.colCols[ret.cIdx].key === _asmAnalyze.xKey && m.rowCols[ret.rIdx].key === _asmAnalyze.yKey);
  if (ret && ret.view === 'heatmap' && m && m.sortedPairs?.length && onPair) {
    const cur  = (ret.pairIdx != null) ? ret.pairIdx : -1;
    const total = m.sortedPairs.length;
    const hasPrev = cur > 0;
    const hasNext = cur >= 0 && cur < total - 1;
    const rIdx = ret.rIdx, cIdx = ret.cIdx;
    const srcX = m.colLabels?.[cIdx] || '';
    const srcY = m.rowLabels?.[rIdx] || '';
    nav = `
      <div class="asm-scatter-nav asm-hm-screen-only">
        <button class="btn btn-secondary btn-sm" onclick="_asmReturnFromScatter(event)" data-tip="Highlights the cell you came from.\n\n${_ASM_SLOW_TIP}"><span class="fl-ar fl-ar-w" aria-hidden="true"></span> Back to heatmap</button>
        <span class="asm-scatter-nav-crumb" data-tip-cropped data-tip="${esc(srcX)} ↔ ${esc(srcY)}">
          <strong>X:</strong> ${esc(srcX)} &nbsp;·&nbsp; <strong>Y:</strong> ${esc(srcY)}
        </span>
        <span class="asm-scatter-nav-spacer"></span>
        <button class="btn btn-secondary btn-sm asm-scatter-nav-arrow" onclick="_asmScatterStepPair(-1)" ${hasPrev ? '' : 'disabled'} data-tip="Previous pair in the heatmap's |r|-sorted list"><span class="fl-tri fl-tri-left"></span> Prev</button>
        <span class="asm-scatter-nav-pos">${cur >= 0 ? `${cur + 1} / ${total}` : '—'}</span>
        <button class="btn btn-secondary btn-sm asm-scatter-nav-arrow" onclick="_asmScatterStepPair(1)" ${hasNext ? '' : 'disabled'} data-tip="Next pair in the heatmap's |r|-sorted list">Next <span class="fl-tri fl-tri-right"></span></button>
      </div>`;
  }
  return `
    ${nav}
    ${_asmViewTitleBarHtml('scatter')}
    <div class="asm-chart-wrap${_asmAnalyze._annotPlacing ? ' asm-annot-placing' : ''}" id="asm-scatter-wrap" oncontextmenu="return false" onclick="_asmHandleChartClickForAnnotation(event, 'scatter')">
      <canvas id="asm-scatter-canvas"></canvas>
      <div class="asm-eq-overlay" id="asm-eq-overlay"></div>
      <div class="asm-annot-layer" id="asm-annot-layer"></div>
    </div>
    ${_asmScatterAxisCtlHtml()}
    <div class="asm-stats-panel asm-stats-panel--steady" id="asm-stats-panel"></div>
  `;
}
function _asmHeatmapMainHtml() {
  return `<div class="asm-heatmap-wrap" id="asm-heatmap-wrap"></div>`;
}
// ---- Designer (predictor + inverse design) ------------------------
// Moved to js/views/assembler-designer.js to keep this file
// maintainable. Its functions (_asmRenderDesigner, model build/export,
// target controls, search) are globals invoked at runtime by
// _asmRenderAnalyze / _asmDesignerMainHtml.
function _asm3DMainHtml() {
  return `
    ${_asmViewTitleBarHtml('3d')}
    <div class="asm-chart-wrap asm-3d-wrap${_asmAnalyze._annotPlacing ? ' asm-annot-placing' : ''}${_asmIsProPreview('3d') ? ' asm-3d-wrap--preview' : ''}" id="asm-3d-wrap" onclick="_asmHandleChartClickForAnnotation(event, '3d')">
      <canvas id="asm-3d-canvas" class="asm-3d-canvas"></canvas>
      <div class="asm-annot-layer" id="asm-annot-layer-3d"></div>
    </div>
    ${_asmIsProPreview('3d') ? _asmProPreviewBarHtml('3d') : _asm3DViewCtlHtml()}
    <div class="asm-stats-panel" id="asm-3d-stats"></div>
  `;
}
// 3D camera controls in ONE quiet row under the plot (like Scatter's axis row):
// they move the camera, not the data, so they sit next to it rather than in the
// rail. Sliders keep .asm-side-slider so _asm3DSet / _asm3DSyncSliders find them;
// each value chip is the .asm-cam-val inside the same group. Screen-only.
const _ASM_3D_CAM = [
  { f: 'azimuth',   label: 'Rotation', min: -180, max: 180, step: 1,    tip: flMsg('ui.asm.or_drag_plot', null, "Or drag the plot.") },
  { f: 'elevation', label: 'Tilt',     min: -89,  max: 89,  step: 1,    tip: flMsg('ui.asm.or_drag_plot', null, "Or drag the plot.") },
  { f: 'zoom',      label: 'Zoom',     min: 0.3,  max: 3,   step: 0.05, tip: flMsg('ui.asm.or_scroll_plot', null, "Or scroll on the plot.") },
  { f: 'zExag',     label: 'Z-scale',  min: 0.4,  max: 3,   step: 0.1,  tip: flMsg('ui.asm.stretch_vertical', null, "Stretch the vertical to reveal subtle curvature.") },
];
function _asm3DCamText(field, v) {
  return (field === 'zoom' || field === 'zExag') ? `${(v * 100).toFixed(0)}%` : `${v.toFixed(0)}°`;
}
function _asm3DViewCtlHtml() {
  const cam = _asmAnalyze.cam;
  const LBL = 'font-size:10.5px;font-weight:600;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em;margin-right:2px';
  const grp = (d) => {
    const v = d.f === 'zExag' ? (cam.zExag || 1) : cam[d.f];
    return `<span class="asm-axis-grp asm-cam-grp">
      <span style="${LBL}" data-tip="${d.tip}">${d.label}</span>
      <span class="asm-dual asm-cam"><input type="range" class="asm-side-slider" min="${d.min}" max="${d.max}" step="${d.step}" value="${v}" oninput="_asm3DSet('${d.f}', this.value)" aria-label="${d.label}"></span>
      <span class="asm-cam-val">${_asm3DCamText(d.f, v)}</span>
    </span>`;
  };
  return `<div class="asm-axis-ctl asm-hm-screen-only">
    ${_ASM_3D_CAM.map(grp).join('')}
    <button class="asm-axis-full" onclick="_asmReset3DView()"><span class="fl-ar fl-redo"></span> Reset view</button>
  </div>`;
}
function _asm3DValSpan(sl) {
  const g = sl.closest('.asm-cam-grp');
  return g ? g.querySelector('.asm-cam-val') : sl.nextElementSibling;
}

function _asmRender3DAnnotations() {
  const layer = document.getElementById('asm-annot-layer-3d');
  if (!layer) return;
  const notes = _asmAnnotationsForView('3d');
  if (!notes.length) { layer.innerHTML = ''; return; }
  // 3D annotations are positioned in pixel space (anchored to viewport,
  // not data) because the scene rotates. Stored x/y are pixel offsets
  // relative to the chart-wrap.
  layer.innerHTML = notes.map(a => {
    return `<div class="asm-annot${a.bg ? ' asm-annot-bg' : ' asm-annot-transparent'}" data-id="${a.id}" style="left:${a.x}px;top:${a.y}px" data-tip="Drag to move · double-click to edit">${a.html}</div>`;
  }).join('');
  layer.querySelectorAll('.asm-annot').forEach(_asmFitAnnotation);
  _asmAttachAnnotationDrag(layer, '3d');
}

// Shrink an annotation's font-size until it fits in the max box. The
// rich HTML inside (bullets, A+ size 4 fonts, etc.) can blow up beyond
// the cap; this iteratively scales font down until offsetWidth and
// offsetHeight are both within bounds, with a minimum readable floor.
function _asmFitAnnotation(el) {
  if (!el) return;
  el.style.fontSize = '';
  const MAX_W = 260, MAX_H = 200, MIN_PX = 7.5;
  for (let i = 0; i < 12; i++) {
    if (el.offsetWidth <= MAX_W && el.offsetHeight <= MAX_H) return;
    const cur = parseFloat(getComputedStyle(el).fontSize) || 12;
    if (cur <= MIN_PX) return;
    el.style.fontSize = Math.max(MIN_PX, cur * 0.92).toFixed(2) + 'px';
  }
}
// Build an axis-range slider + numeric input pair. axis is 'x' or 'y',
// col is the corresponding numeric column. Slider bounds extend ±200%
// of the data range on each side so the user can pan/zoom well past
// the actual data to give the chart breathing room or to highlight a
// far-off prediction. Step size scales with the (wider) slider span,
// so each tick is ~2.5% of the original data range — still fine-grained.
// Scatter axis options, in ONE quiet row under the chart (Y then X, then Grid
// lines) — the same shape as Stability's axis row: small-caps label, a
// Linear|Log segment, and min/max boxes whose placeholder is the auto (data)
// range; empty = auto. They lived in the rail, which then ran ~190px past its
// panel. Screen-only: never part of an image/print.
function _asmAxisDataRange(axis) {
  // Same points the scatter plots: rows where BOTH axes are finite.
  const A = _asmAnalyze;
  const xCol = A.numericCols.find(c => c.key === A.xKey);
  const yCol = A.numericCols.find(c => c.key === A.yKey);
  if (!xCol || !yCol) return null;
  let lo = Infinity, hi = -Infinity;
  for (const r of _asmState.rows) {
    const xv = parseFloat(asmCellVal(r, xCol)), yv = parseFloat(asmCellVal(r, yCol));
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    const v = axis === 'x' ? xv : yv;
    if (v < lo) lo = v; if (v > hi) hi = v;
  }
  return Number.isFinite(lo) ? { lo, hi } : null;
}
function _asmScatterAxisCtlHtml() {
  const A = _asmAnalyze;
  const LBL = 'font-size:10.5px;font-weight:600;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em;margin-right:2px';
  const fmt = v => Math.abs(v) >= 100 ? v.toFixed(1) : (Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3));
  const grp = (axis) => {
    const U = axis.toUpperCase(), logKey = axis + 'Log';
    const rng = _asmAxisDataRange(axis);
    const box = (end) => {
      const key = axis + end, cur = A[key];
      const auto = rng ? fmt(end === 'Min' ? rng.lo : rng.hi) : 'auto';
      return `<input type="number" class="asm-axis-num" data-key="${key}" value="${cur !== '' && cur != null ? esc(String(cur)) : ''}" placeholder="${auto}" onchange="_asmRangeSet('${key}', this.value)" data-tip="${U} ${end.toLowerCase()} · blank = auto" aria-label="${U} axis ${end.toLowerCase()}">`;
    };
    // Slim two-handle slider between the boxes: one thin track, two thumbs
    // (two overlaid range inputs). Track = data range padded 50%, stretched to
    // cover a range already set beyond it (a zoom, a typed value).
    const dual = (() => {
      if (!rng) return '<span class="asm-axis-dash">–</span>';
      const span = (rng.hi - rng.lo) || Math.abs(rng.lo) * 0.1 || 1;
      const nMin = parseFloat(A[axis + 'Min']), nMax = parseFloat(A[axis + 'Max']);
      const lo = Number.isFinite(nMin) ? nMin : rng.lo, hi = Number.isFinite(nMax) ? nMax : rng.hi;
      const tMin = Math.min(rng.lo - span * 0.5, lo), tMax = Math.max(rng.hi + span * 0.5, hi);
      const step = (tMax - tMin) / 400;
      const one = (end, v) => `<input type="range" min="${tMin}" max="${tMax}" step="${step}" value="${v}" oninput="_asmAxisSlide('${axis}', '${end}', this.value)" onchange="_asmAxisSlide('${axis}', '${end}', this.value, true)" aria-label="${U} axis ${end.toLowerCase()} slider">`;
      return `<span class="asm-dual">${one('Min', lo)}${one('Max', hi)}</span>`;
    })();
    const set = [A[axis + 'Min'], A[axis + 'Max']].some(v => v !== '' && v != null);
    return `<span class="asm-axis-grp">
      <span style="${LBL}">${U} axis</span>
      <span class="asm-toggle-group stab-seg" role="group">
        <button class="asm-toggle${A[logKey] ? '' : ' on'}" aria-pressed="${!A[logKey]}" onclick="asmAnalyzeSet('${logKey}', false)">Linear</button>
        <button class="asm-toggle${A[logKey] ? ' on' : ''}" aria-pressed="${!!A[logKey]}" onclick="asmAnalyzeSet('${logKey}', true)">Log</button>
      </span>
      ${box('Min')}${dual}${box('Max')}
      <button class="asm-range-reset" onclick="_asmRangeReset('${axis}')" data-tip="Auto ${U} range"${set ? '' : ' style="visibility:hidden" tabindex="-1" aria-hidden="true"'}><span class="fl-ar fl-redo"></span></button>
    </span>`;
  };
  // One click back to the full data view (both axes), shown only while a range
  // is set — the per-axis ↺ covers one axis; double-click / Esc work too.
  const anySet = ['xMin', 'xMax', 'yMin', 'yMax'].some(k => A[k] !== '' && A[k] != null);
  // Always laid out, hidden until needed, so nothing in the row shifts when a
  // range is set or cleared.
  const fullBtn = `<button class="asm-axis-full" onclick="_asmRangeReset('both')" data-tip="Or double-click the chart."${anySet ? '' : ' style="visibility:hidden" tabindex="-1" aria-hidden="true"'}><span class="fl-ar fl-redo"></span> Full view</button>`;
  return `<div class="asm-axis-ctl asm-hm-screen-only">
    ${grp('y')}${grp('x')}${fullBtn}
    <label class="stab-check"><input type="checkbox" ${A.hideGrid ? '' : 'checked'} onchange="asmAnalyzeSet('hideGrid', !this.checked)"><span>Grid lines</span></label>
  </div>`;
}
// Slider drag: redraw the chart live (cheap), write the box beside it, and only
// re-render the row on release (so ↺ appears and the state persists). The two
// handles can't cross.
function _asmAxisSlide(axis, end, value, commit) {
  const A = _asmAnalyze;
  let v = parseFloat(value);
  if (!Number.isFinite(v)) return;
  const other = end === 'Min' ? 'Max' : 'Min';
  const rng = _asmAxisDataRange(axis);
  const o = parseFloat(A[axis + other]);
  const oEff = Number.isFinite(o) ? o : (rng ? (other === 'Min' ? rng.lo : rng.hi) : NaN);
  if (Number.isFinite(oEff)) v = end === 'Min' ? Math.min(v, oEff) : Math.max(v, oEff);
  const tidy = String(Number(v.toPrecision(6)));
  A[axis + end] = tidy;
  A._zoomed = false;   // a hand-set range is not a zoom for Esc to undo
  const box = document.querySelector(`.asm-axis-num[data-key="${axis}${end}"]`);
  if (box) box.value = tidy;
  if (commit) _asmRenderAnalyze(); else _asmDrawScatter();
}
function _asmRangeSet(field, value) {
  _asmAnalyze[field] = value;
  _asmAnalyze._zoomed = false;
  _asmRenderAnalyze();   // re-renders the axis row too (reset ↺ appears once a range is set)
}
function _asmRangeReset(axis) {
  (axis === 'both' ? ['x', 'y'] : [axis]).forEach(a => { _asmAnalyze[a + 'Min'] = ''; _asmAnalyze[a + 'Max'] = ''; });
  _asmAnalyze._zoomed = false;
  _asmRenderAnalyze();
}

// Analyze redraws when the app-wide colour mode or colour-blind choice changes while it is open.
function _asmFollowColors() { if (document.getElementById('asm-analyze-overlay')) _asmRenderAnalyze(); }
if (typeof window !== 'undefined') {
  window.addEventListener('fl-themechange', _asmFollowColors);
  window.addEventListener('fl-cbchange', _asmFollowColors);
}

function _asmToggleEqMinimize() {
  _asmAnalyze._eqMinimized = !_asmAnalyze._eqMinimized;
  // Re-render just the equation overlay; no need to redraw the whole chart.
  // Pull the most recent summaries off the chart object.
  const fs = (window._asmScatterChart?.config?._config?._asmFitSummaries) || [];
  _asmRenderEquationOverlay(fs);
}

const _ASM_3D_DEFAULT_CAM = { azimuth: -35, elevation: 25, zoom: 1, zExag: 1 };
function _asmReset3DView() {
  _asmAnalyze.cam = { ..._ASM_3D_DEFAULT_CAM };
  _asmRenderAnalyze();
}
// Slider-driven camera update. Updates the matching live-value chip
// without rebuilding the whole sidebar (so dragging stays smooth).
function _asm3DSet(field, value) {
  const v = parseFloat(value);
  if (!Number.isFinite(v)) return;
  _asmAnalyze.cam[field] = v;
  _asmDraw3D();
  // Update the live-value span next to the slider that triggered the change.
  // Use the slider's own DOM sibling rather than re-rendering the sidebar.
  const sliders = document.querySelectorAll('.asm-side-slider');
  sliders.forEach(sl => {
    const onChange = sl.getAttribute('oninput') || '';
    if (!onChange.includes(`'${field}'`)) return;
    const span = _asm3DValSpan(sl);
    if (span) span.textContent = _asm3DCamText(field, _asmAnalyze.cam[field]);
  });
}

// Push the current camera state OUT to the View sliders + their value chips.
// Called after mouse drag/wheel so the Rotation/Tilt/Zoom controls track the
// view (they're two inputs for the same camera; without this they'd read stale
// numbers after a mouse rotate). Matches sliders by the field in their oninput.
function _asm3DSyncSliders() {
  const cam = _asmAnalyze.cam;
  document.querySelectorAll('.asm-side-slider').forEach(sl => {
    const m = (sl.getAttribute('oninput') || '').match(/_asm3DSet\('(\w+)'/);
    if (!m) return;
    const field = m[1];
    if (cam[field] == null) return;
    const span = _asm3DValSpan(sl);
    // zoom / Z-scale are fractions shown as %; rotation / tilt are degrees.
    sl.value = (field === 'zoom' || field === 'zExag') ? cam[field].toFixed(2) : cam[field].toFixed(0);
    if (span) span.textContent = _asm3DCamText(field, cam[field]);
  });
}

// ---- Plot renderers (scatter / heatmap / 3D) ----------------------
// Moved to js/views/assembler-plots.js to keep this file maintainable.
// Those renderers (_asmDrawScatter / _asmDrawHeatmap / _asmDraw3D, brush
// selection, heatmap list, report/image export) are globals invoked at
// runtime by _asmRenderAnalyze and the contour view.
// ============================================================
// Contour plot — 2D heatmap of predicted Z(X, Y) with other inputs
// held fixed. Reuses the Designer's _statMultiRegression engine.
// ============================================================
function _asmContourMainHtml() {
  return `
    ${_asmViewTitleBarHtml('contour')}
    <div class="asm-chart-wrap asm-contour-wrap" id="asm-contour-wrap">
      <canvas id="asm-contour-canvas" class="asm-3d-canvas"></canvas>
    </div>
    ${_asmIsProPreview('contour') ? _asmProPreviewBarHtml('contour') : _asmContourDisplayCtlHtml()}
    <div class="asm-stats-panel" id="asm-contour-stats"></div>
  `;
}
// Contour drawing options in ONE quiet row under the map (like Scatter's axis
// row and the 3D camera row); the rail keeps the data/model choices. Always the
// same controls in the same places: Point labels greys out (not vanishes) while
// points are off, so nothing in the row shifts. Screen-only.
function _asmContourDisplayCtlHtml() {
  const A = _asmAnalyze;
  const LBL = 'font-size:10.5px;font-weight:600;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em;margin-right:2px';
  const chk = (key, label, tip, extra) => `<label class="stab-check"${tip ? ` data-tip="${tip}"` : ''}${extra || ''}><input type="checkbox" ${A[key] ? 'checked' : ''} onchange="_asmContourSet('${key}', this.checked)"><span>${label}</span></label>`;
  const num = (key, label, min, max, step, dflt, tip) => `<span class="asm-axis-grp"><span style="${LBL}" data-tip="${tip}">${label}</span><input type="number" class="asm-axis-num" style="width:52px" min="${min}" max="${max}" step="${step}" value="${A[key]}" oninput="_asmContourSet('${key}', parseInt(this.value)||${dflt})" aria-label="${label}"></span>`;
  return `<div class="asm-axis-ctl asm-hm-screen-only" id="asm-contour-ctl">
    ${chk('contourShowLines', flMsg('ui.asm.contour_lines', null, "Contour lines"))}
    ${chk('contourShowPoints', flMsg('ui.asm.data_points', null, "Data points"), flMsg('ui.asm.hover_values_tip', null, "Hover for values. Right-click to recolor, Shift-click to select several."))}
    ${chk('contourShowLabels', flMsg('ui.asm.point_labels', null, "Point labels"), '', ` id="asm-contour-lbl-chk"${A.contourShowPoints ? '' : ' style="opacity:.45;pointer-events:none"'}`)}
    ${chk('contourShowOptimum', flMsg('ui.asm.min_max', null, "Min / max"), flMsg('ui.asm.marks_fitted', null, "Marks the fitted high (▲) and low (▼) in this slice."))}
    ${num('contourNumLevels', 'Levels', 3, 30, 1, 10, '3 to 30 bands.')}
    ${num('contourGrid', 'Grid', 20, 200, 10, 60, flMsg('ui.asm.grid_tip', null, "Cells per side, 20 to 200. Higher is smoother but slower."))}
  </div>`;
}
// ---- 3D ⇄ Contour bridge ------------------------------------------
// The Contour's model, sliced: Z fitted on ALL inputs with Contour's model type,
// predicted over X/Y with every other input at its held-fixed value. The 3D
// "Model slice" surface draws exactly this, so a surface seen from straight
// above IS the contour map (same model, same slice, same colour scale).
const _ASM_MODEL_LABEL = { linear: 'Linear', quadratic: 'Quadratic', 'quadratic-int': 'Quad + Int' };
function _asmSliceEligible(xKey, yKey, zKey) {
  const cols = (_asmAnalyze && _asmAnalyze.numericCols) || [];
  const c = k => cols.find(col => col.key === k);
  const x = c(xKey), y = c(yKey), z = c(zKey);
  return !!(x && y && z && xKey !== yKey && _asmColIsInput(x) && _asmColIsInput(y) && _asmColIsOutput(z));
}
function _asmSliceFit(xKey, yKey, zKey) {
  if (!_asmSliceEligible(xKey, yKey, zKey)) return null;
  const A = _asmAnalyze;
  const inputCols = _asmVaryingInputs(A.numericCols.filter(_asmColIsInput));
  const xCol = inputCols.find(c => c.key === xKey), yCol = inputCols.find(c => c.key === yKey);
  if (!xCol || !yCol) return null;
  const zCol = A.numericCols.find(c => c.key === zKey);
  const others = inputCols.filter(c => c.key !== xKey && c.key !== yKey);
  const all = [xCol, yCol, ...others];
  const X = [], Z = [];
  _asmState.rows.forEach(r => {
    const v = all.map(c => parseFloat(asmCellVal(r, c)));
    const z = parseFloat(asmCellVal(r, zCol));
    if (v.every(Number.isFinite) && Number.isFinite(z)) { X.push(v); Z.push(z); }
  });
  if (X.length < 4) return null;
  // Held-fixed values = Contour's sliders; unset ones default to the column
  // mean, exactly as the Contour rail initialises them.
  others.forEach((c, i) => {
    if (A.contourOthers[c.key] == null) A.contourOthers[c.key] = X.reduce((a, row) => a + row[i + 2], 0) / X.length;
  });
  const model = _statMultiRegression(X, Z, A.contourModelType);
  if (!model) return null;
  const held = others.map(c => +A.contourOthers[c.key] || 0);
  const pad = (vs) => { const lo = Math.min(...vs), hi = Math.max(...vs), r = hi - lo || 1; return [lo - r * 0.05, hi + r * 0.05]; };
  return {
    slice: true, r2: model.r2, n: X.length, modelType: A.contourModelType,
    xR: pad(X.map(v => v[0])), yR: pad(X.map(v => v[1])),   // = Contour's axis ranges
    predict: (x, y) => model.predict([x, y, ...held]),
    fixed: others.map((c, i) => ({ label: c.label, value: held[i] })),
  };
}

// Smooth Response-surface switch (None / Plane / RSM / Model slice): the drawn
// surface blends from whatever was on screen to the new fit over ~0.5s — shape
// (predictions lerp), colour scale and range (warm ↔ Contour), and opacity (to
// or from None). Time-based, so the bridge's camera tween can run alongside.
const _ASM_SURFACE_MORPH_MS = 480;
function _asm3DMorphState() {
  const M = _asmAnalyze._surfaceMorph;
  if (!M) return null;
  const t = Math.min(1, (performance.now() - M.t0) / M.ms);
  // `hold`: a bridge fading the surface out keeps it out until the view switches.
  if (t >= 1 && M.hold) return { from: M.from, e: 1, toNone: true };
  if (t >= 1) { _asmAnalyze._surfaceMorph = null; return null; }
  const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  return { from: M.from, e, toNone: !!M.toNone };
}
function _asm3DBlendFit(a, b, e) {
  const sw = f => f ? (f._sliceW != null ? f._sliceW : (f.slice ? 1 : 0)) : null;
  const fd = f => (f && f._fade != null) ? f._fade : 1;
  if (a && b) {
    const swA = sw(a), swB = sw(b);
    return { ...b, stationary: null, _morph: true,
      predict: (x, y) => a.predict(x, y) * (1 - e) + b.predict(x, y) * e,
      _sliceW: swA + (swB - swA) * e, _fade: fd(a) + (1 - fd(a)) * e };
  }
  if (a) return { ...a, stationary: null, _morph: true, _sliceW: sw(a), _fade: fd(a) * (1 - e) };   // → None
  if (b) return { ...b, stationary: null, _morph: true, _sliceW: sw(b), _fade: e };                 // None →
  return null;
}
function _asm3DSetSurface(mode, ev) {
  const A = _asmAnalyze;
  if (A.surfaceMode === mode) return;
  if (ev !== undefined) _asmTransitionSpeed(ev);
  const from = A._drawnSurfaceFit || null;
  A.surfaceMode = mode;
  A._surfaceMorph = _asmReducedMotion() ? null : { from, t0: performance.now(), ms: _asmTMs(_ASM_SURFACE_MORPH_MS) };
  _asmRenderAnalyze();                      // rail buttons + stats + first frame
  const tick = () => {
    if (!A._surfaceMorph || !document.getElementById('asm-3d-canvas')) return;
    _asmDraw3D();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---- Scatter ⇄ 3D bridge -------------------------------------------
// 3D seen exactly side-on (azimuth 0°, tilt 0°: Y points into the screen) is
// the scatter plot — X across, Z up — so the hand-off is a camera move, not a
// cut. Scatter's Y (a response) becomes Z; a depth input is picked for Y.
//
// Which input to add as depth: the one that explains the most of what X leaves
// over, i.e. the adjusted-R² gain of the 2-factor quadratic (RSM, 6 terms)
// over X's own quadratic (3 terms) on the same rows. Adjusted, so extra terms
// don't win on their own. Ranked by gain × coverage (the expected gain across
// ALL the scatter's points; rows lacking the input add nothing), so a sparse
// column can't win on a flattering subset and points don't vanish on arrival.
function _asmPickSurfaceY(xKey, zKey) {
  const cols = (_asmAnalyze && _asmAnalyze.numericCols) || [];
  const xCol = cols.find(c => c.key === xKey), zCol = cols.find(c => c.key === zKey);
  if (!xCol || !zCol || !_asmColIsInput(xCol) || !_asmColIsOutput(zCol)) return null;
  const base = [];
  _asmState.rows.forEach(r => {
    const x = parseFloat(asmCellVal(r, xCol)), z = parseFloat(asmCellVal(r, zCol));
    if (Number.isFinite(x) && Number.isFinite(z)) base.push({ r, x, z });
  });
  if (base.length < 7) return null;
  const adj = (r2, n, p) => (n - p > 0 ? 1 - (1 - r2) * (n - 1) / (n - p) : -Infinity);
  const cands = cols.filter(c => c.key !== xKey && _asmColIsInput(c)).map(c => {
    const xs = [], ys = [], zs = [];
    base.forEach(b => { const y = parseFloat(asmCellVal(b.r, c)); if (Number.isFinite(y)) { xs.push(b.x); ys.push(y); zs.push(b.z); } });
    if (xs.length < 7 || Math.max(...ys) === Math.min(...ys)) return null;
    const rsm = _statRSM(xs, ys, zs), p2 = _statPoly2(xs, zs);
    if (!rsm || !p2) return null;
    return { key: c.key, label: c.label, gain: adj(rsm.r2, xs.length, 6) - adj(p2.r2, xs.length, 3), coverage: xs.length / base.length, n: xs.length };
  }).filter(c => c && Number.isFinite(c.gain));
  if (!cands.length) return null;
  return cands.sort((a, b) => b.gain * b.coverage - a.gain * a.coverage || b.coverage - a.coverage)[0];
}
// Side-on zoom: the X-Z face fills the same share of the height a scatter's
// plot area does, so the fade lands on something the same size.
function _asmBridgeSideZoom() {
  const cv = document.getElementById('asm-3d-canvas');
  const r = cv ? cv.getBoundingClientRect() : { width: 800, height: 500 };
  const W = Math.max(80, r.width), H = Math.max(80, r.height);
  return Math.max(0.3, Math.min(3, (H * 0.42) / _asm3DFitScale(W, H)));
}
function _asmScatterBridgeBtnHtml() {
  const A = _asmAnalyze, cols = A.numericCols || [];
  const x = cols.find(c => c.key === A.xKey), y = cols.find(c => c.key === A.yKey);
  const arrow = '<span class="fl-ar fl-ar-e"></span>';
  if (!x || !y || !_asmColIsInput(x) || !_asmColIsOutput(y))
    return `<button class="btn btn-secondary btn-sm asm-bridge-btn" disabled data-tip="Needs an input on X and a measured output on Y.">View in 3D${_asmProBadge('doe.surface3D')} ${arrow}</button>`;
  const pick = _asmPickSurfaceY(A.xKey, A.yKey);
  if (!pick) return `<button class="btn btn-secondary btn-sm asm-bridge-btn" disabled data-tip="No other input with enough data to add as depth.">View in 3D${_asmProBadge('doe.surface3D')} ${arrow}</button>`;
  const gain = pick.gain >= 0.005 ? `adds ${pick.gain.toFixed(2)} adj. R² over X alone` : flMsg('ui.asm.little_beyond_x', null, "explains little beyond X");
  const cov = pick.coverage < 1 ? ` · ${pick.n} of ${Math.round(pick.n / pick.coverage)} points have it` : '';
  return `<button class="btn btn-secondary btn-sm asm-bridge-btn" onclick="_asmBridgeScatter3D('3d', event)" data-tip="${esc(`Depth = ${pick.label}: ${gain}${cov}.\n\n${_ASM_SLOW_TIP}`)}">View in 3D${_asmProBadge('doe.surface3D')} ${arrow}</button>`;
}
// Scatter → 3D: land side-on (= the scatter), then turn to the 3D view you last
// used (or the default) while the surface fades in. 3D → Scatter: turn side-on
// while the surface fades out, then fade into Scatter with Z as its Y.
function _asmBridgeScatter3D(target, ev) {
  const A = _asmAnalyze;
  _asmTransitionSpeed(ev);
  const side = () => ({ azimuth: 0, elevation: 0, zoom: _asmBridgeSideZoom(), zExag: 1 });
  if (target === '3d') {
    // (Free lands in the read-only 3D preview, so the hand-off runs on every
    // tier; "← View as scatter" there restores the scatter's axes.)
    const pick = _asmPickSurfaceY(A.xKey, A.yKey);
    if (!pick) return;
    const z = A.yKey;
    // Land on the default angle (predictable: an old saved camera can be from
    // below the floor, labels overlapping). A round trip (you left 3D through
    // "View as scatter") returns to the angle you left at. Opening 3D from its
    // tab still keeps your own saved angle.
    const back = A._scatterBridgeCam || { ..._ASM_3D_DEFAULT_CAM };
    _asmBridgeFade('asm-scatter-wrap', () => {
      A.zKey = z; A.yKey = pick.key;
      A.cam = { azimuth: 0, elevation: 0, zoom: 1, zExag: 1 };
      _asmBridgeSetView('3d');
      if (A.view !== '3d') return;                       // Pro gate bounced
      if (_asmReducedMotion()) { A.cam = { ...back }; _asmDraw3D(); _asm3DSyncSliders(); return; }
      A.cam = side();
      // Surface fades in from nothing as the camera turns.
      A._surfaceMorph = { from: null, t0: performance.now(), ms: _asmTMs(700) };
      _asmDraw3D();
      _asmBridgeFadeIn('asm-3d-wrap');
      _asm3DAnimateCam(back, _asmTMs(800));
    });
    return;
  }
  A._scatterBridgeCam = { ...A.cam, zExag: A.cam.zExag || 1 };
  const go = () => _asmBridgeFade('asm-3d-wrap', () => {
    A._surfaceMorph = null;
    A.cam = { ...A._scatterBridgeCam };   // saved 3D view = yours, not side-on
    A.yKey = A.zKey;
    _asmBridgeSetView('scatter');
    _asmBridgeFadeIn('asm-scatter-wrap');
  });
  if (_asmReducedMotion()) { go(); return; }
  // Fade the surface out and HOLD it out until the view switches.
  A._surfaceMorph = { from: A._drawnSurfaceFit || null, toNone: true, hold: true, t0: performance.now(), ms: _asmTMs(500) };
  _asm3DAnimateCam(side(), _asmTMs(700), go);
}

// ---- Contour → Design Space ------------------------------------------
// Not a geometric animation: Contour plots a response over two ingredients'
// actual wt%, the ternary shows each ingredient's SHARE of the three shown, so
// a morph would claim the axes line up when they don't. What carries over is
// context: the same formulas (Design Space scoped to the DOE Matrix) with
// Contour's X and Y as two of the three corners (Y top, X bottom-right: more of
// each moves the same way it did on the contour), the third the most-varying
// other ingredient. A process-factor axis just drops out (auto corners).
function _asmContourDsAxes(xKey, yKey, cands) {
  const ids = cands.map(c => c.id);
  const ing = k => { if (typeof k !== 'string') return null; if (k.startsWith('ing:') && ids.includes(k.slice(4))) return k.slice(4); return (typeof _asmDsCompColKey === 'function' && ids.find(id => String(id).startsWith('pc:') && _asmDsCompColKey(id) === k)) || null; };   // pc: = a pasted amount column (36m)
  const x = ing(xKey), y = ing(yKey);
  const keep = [y, x].filter(Boolean);
  if (!keep.length || ids.length < 3) return null;                 // nothing to carry → auto
  const rest = ids.filter(id => !keep.includes(id));
  if (keep.length === 2) return [y, rest[0], x];
  return x ? [rest[0], rest[1], x] : [y, rest[0], rest[1]];
}
function _asmDsBackToContour(ev) {
  const A = _asmAnalyze, ret = A.dsReturnTo;
  _asmTransitionSpeed(ev);
  const box = document.querySelector('.asm-ds-canvas-box');
  const go = () => {
    if (ret && ret.prev) Object.assign(A, ret.prev);
    A.dsReturnTo = null;
    _asmBridgeSetView('contour');
    _asmBridgeFadeIn('asm-contour-wrap');
  };
  if (!box || _asmReducedMotion()) { go(); return; }
  box.style.transition = `opacity ${_asmTMs(160)}ms ease-in`; box.style.opacity = '0';
  setTimeout(go, _asmTMs(160));
}
function _asmBridgeToDesignSpace(ev) {
  const A = _asmAnalyze;
  _asmTransitionSpeed(ev);
  // Remember the Design Space settings this overrides, so "Back to contour"
  // makes the round trip leave nothing changed.
  const lab = k => ((A.numericCols || []).find(c => c.key === k) || {}).label || '';
  A.dsReturnTo = {
    view: 'contour', xLabel: lab(A.contourXKey), yLabel: lab(A.contourYKey),
    prev: { dsScope: A.dsScope, dsMode: A.dsMode, dsAxesBy: A.dsAxesBy ? { ...A.dsAxesBy } : A.dsAxesBy, dsColorKey: A.dsColorKey,
            dsFitCluster: A.dsFitCluster, dsUz: A.dsUz, dsPanX: A.dsPanX, dsPanY: A.dsPanY },
  };
  A.dsScope = 'matrix'; A.dsMode = 'auto';
  _asmDsResetView();
  // The question is WHERE these formulas sit, so land zoomed to them: with
  // uneven wt% (e.g. 6% sucrose vs 0.1% acid) the cluster is otherwise a
  // squashed blob in one corner. "Reset view" still gives the whole triangle.
  A.dsFitCluster = true;
  const sid = _asmDsActiveProjectId();                 // the matrix, or a project fallback
  const axes = sid ? _asmContourDsAxes(A.contourXKey, A.contourYKey, _asmDsCands(sid)) : null;
  const by = Object.assign({}, A.dsAxesBy || {});
  if (axes) by[sid] = axes; else if (sid) delete by[sid];
  A.dsAxesBy = by;
  // Contour's Z (the response) becomes Color by, so the map shows it across the
  // same formulas. Only when it's one of the measured properties Design Space
  // lists for this scope (a derived Z like cost leaves Color by as it was).
  if (sid && A.contourZKey && _asmDsColorColumns(_asmDsScopeFormulas(sid)).some(c => c.key === A.contourZKey)) A.dsColorKey = A.contourZKey;
  _asmBridgeFade('asm-contour-wrap', () => {
    _asmBridgeSetView('designspace');
    const box = document.querySelector('.asm-ds-canvas-box');
    if (box && !_asmReducedMotion()) { box.style.animationDuration = `${_asmTMs(260)}ms`; box.classList.add('asm-bridge-in'); }
  });
}

// ---- Design Space → Designer ---------------------------------------
// Design Space's two ways forward: "Design the gap → DOE" explores (new runs
// where you haven't been); "Find the best recipe →" exploits (the Designer
// predicts from the runs you have). Lands FOCUSED: the Color by property is the
// only selected output (other outputs' targets are kept, just unselected, so
// "Find optimal" chases what you came for); inputs = your still-valid inputs,
// or every varying ingredient, plus the corners. Target is left to you.
// "← Back to Design Space" restores the Designer setup you had; leaving by a
// tab keeps the focused one.
function _asmDsDesignerEligibility() {
  const A = _asmAnalyze, sid = _asmDsActiveProjectId();
  if (!_asmDsIsMatrix(sid) && !(typeof _asmDsIsPaste === 'function' && _asmDsIsPaste(sid))) return { ok: false, why: flMsg('ui.asm.set_scope_doe', null, "Set Scope to DOE Matrix: the Designer models those formulas.") };
  const col = (A.numericCols || []).find(c => c.key === A.dsColorKey);
  if (!col || !_asmColIsOutput(col)) return { ok: false, why: 'Color by a measured property first; it becomes the output to optimize.' };
  return { ok: true, col, sid };
}
function _asmDsDesignerBtnHtml() {
  const el = _asmDsDesignerEligibility();
  const arrow = '<span class="fl-ar fl-ar-e"></span>';
  return el.ok
    ? `<button class="btn btn-secondary btn-sm asm-bridge-btn" style="white-space:nowrap" onclick="_asmBridgeToDesigner(event)" data-tip="${esc(flMsg('ui.asm.predict_recipe_tip', { col: el.col.label }, `Predict ${el.col.label} from these formulas' ingredients, then find the recipe that hits your target.`))}">Find the best recipe ${arrow}</button>`
    : `<button class="btn btn-secondary btn-sm asm-bridge-btn" style="white-space:nowrap" disabled data-tip="${esc(el.why)}">Find the best recipe ${arrow}</button>`;
}
// Point at the next step after the Design Space hand-off: the target control
// of the output you came to optimise. The Designer body renders a frame or two
// after the view switch, so wait for it. Scrolls into view if needed; never
// steals focus. Reduced motion: a static outline instead of the pulse.
function _asmDesignerPulseTarget(key, tries) {
  tries = tries || 0;
  const sel = [...document.querySelectorAll('select.asm-designer-target-mode')]
    .find(x => (x.getAttribute('onchange') || '').includes(`'${key}'`));
  if (!sel) { if (tries < 20) requestAnimationFrame(() => _asmDesignerPulseTarget(key, tries + 1)); return; }
  try { sel.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) {}
  sel.classList.remove('asm-pulse'); void sel.offsetWidth;
  sel.classList.add('asm-pulse');
  setTimeout(() => sel.classList.remove('asm-pulse'), 2200);
}
function _asmDesignerReturnNavHtml() {
  const ret = _asmAnalyze && _asmAnalyze.designerReturnTo;
  if (!ret || ret.view !== 'designspace') return '';
  return `<div class="asm-scatter-nav asm-hm-screen-only">
      <button class="btn btn-secondary btn-sm" onclick="_asmDesignerBackToDs(event)" data-tip="Restores your previous Designer setup.\n\n${_ASM_SLOW_TIP}"><span class="fl-ar fl-ar-w" aria-hidden="true"></span> Back to Design Space</button>
      <span class="asm-scatter-nav-crumb">Predicting <strong>${esc(ret.outLabel || '')}</strong> for the formulas you mapped</span>
    </div>`;
}
function _asmDesignerBackToDs(ev) {
  const A = _asmAnalyze, ret = A.designerReturnTo;
  _asmTransitionSpeed(ev);
  const go = () => {
    if (ret && ret.prev) Object.assign(A, JSON.parse(JSON.stringify(ret.prev)));
    A._designerCache = null;
    if (typeof _asmDesignerInvalidateSearch === 'function') _asmDesignerInvalidateSearch(flMsg('ui.asm.designer_restored', null, "Designer setup restored."));
    A.designerReturnTo = null;
    _asmBridgeSetView('designspace');
    const box = document.querySelector('.asm-ds-canvas-box');
    if (box && !_asmReducedMotion()) { box.style.animationDuration = `${_asmTMs(260)}ms`; box.classList.add('asm-bridge-in'); }
  };
  const w = document.getElementById('asm-designer-wrap');
  if (!w || _asmReducedMotion()) { go(); return; }
  w.style.transition = `opacity ${_asmTMs(160)}ms ease-in`; w.style.opacity = '0';
  setTimeout(go, _asmTMs(160));
}
function _asmBridgeToDesigner(ev) {
  const A = _asmAnalyze, el = _asmDsDesignerEligibility();
  if (!el.ok) return;
  _asmTransitionSpeed(ev);
  const cols = A.numericCols || [];
  // A setup left over from another matrix (its columns aren't here) counts as
  // nothing: keep only what exists now, and seed fresh when no input survives.
  const valid = new Set(cols.map(c => c.key));
  let inputs = (A.designerInputs || []).filter(k => valid.has(k));
  const outputs = (A.designerOutputs || []).filter(k => valid.has(k));
  A.designerReturnTo = {
    view: 'designspace', outLabel: el.col.label,
    prev: JSON.parse(JSON.stringify({ designerInputs: A.designerInputs || [], designerOutputs: A.designerOutputs || [],
      designerTargets: A.designerTargets || {}, designerModelType: A.designerModelType, designerSliders: A.designerSliders || {},
      _designerAutoInit: !!A._designerAutoInit })),
  };
  const fresh = !A._designerAutoInit || !inputs.length;
  if (fresh && typeof _asmDesignerEnsureInit === 'function') {
    A._designerAutoInit = false; A.designerInputs = []; A.designerOutputs = [];
    _asmDesignerEnsureInit();                    // every varying ingredient (capped by runs)
    inputs = [...(A.designerInputs || [])];
  }
  const pick = _asmDsPick(el.sid);
  const corners = (pick.roles || pick.mode === 'pca' ? [] : (pick.comps || []))
    .map(c => typeof _asmDsCompColKey === 'function' ? _asmDsCompColKey(c.id) : 'ing:' + c.id).filter(k => valid.has(k));
  corners.forEach(k => { if (!inputs.includes(k)) inputs.push(k); });
  A.designerInputs = inputs;
  const out = el.col.key;
  A.designerOutputs = [out];
  if (typeof _asmDesignerAutoDowngradeModel === 'function') _asmDesignerAutoDowngradeModel();
  if (typeof _asmDesignerInvalidateSearch === 'function') _asmDesignerInvalidateSearch(flMsg('ui.asm.seeded_ds', { col: el.col.label }, `Seeded from Design Space: set a target for ${el.col.label}, then Find optimal.`));
  const go = () => {
    _asmBridgeSetView('designer');
    const w = document.getElementById('asm-designer-wrap');
    if (w && !_asmReducedMotion()) { w.style.animationDuration = `${_asmTMs(260)}ms`; w.classList.add('asm-bridge-in'); }
    _asmDesignerPulseTarget(out);
    const pro = typeof hasFeature !== 'function' || hasFeature('doe.optimizer');
    if (typeof toast === 'function') toast(`Designer: predicting ${el.col.label} from ${A.designerInputs.length} ingredient${A.designerInputs.length === 1 ? '' : 's'}. ${pro ? flMsg('ui.asm.set_target_optimal', null, "Set its target, then Find optimal.") : flMsg('ui.asm.set_target_pro', null, "Set its target to see what Pro would recommend.")}`);
  };
  const box = document.querySelector('.asm-ds-canvas-box');
  if (!box || _asmReducedMotion()) { go(); return; }
  box.style.transition = `opacity ${_asmTMs(160)}ms ease-in`; box.style.opacity = '0';
  setTimeout(go, _asmTMs(160));
}

// Camera tween for the bridge. Azimuth takes the short way round; each frame
// redraws and syncs the camera row.
let _asm3DCamRaf = 0;
function _asm3DAnimateCam(to, ms, onDone) {
  const A = _asmAnalyze, from = { ...A.cam, zExag: A.cam.zExag || 1 };
  const dAz = ((to.azimuth - from.azimuth) % 360 + 540) % 360 - 180;
  const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const lerp = (a, b, e) => a + (b - a) * e;
  const t0 = performance.now();
  cancelAnimationFrame(_asm3DCamRaf);
  const step = (now) => {
    if (!document.getElementById('asm-3d-canvas')) return;   // view closed mid-move
    const t = Math.min(1, (now - t0) / ms), e = ease(t);
    A.cam = {
      azimuth: from.azimuth + dAz * e,
      elevation: lerp(from.elevation, to.elevation, e),
      zoom: lerp(from.zoom, to.zoom, e),
      zExag: lerp(from.zExag, to.zExag == null ? from.zExag : to.zExag, e),
    };
    _asmDraw3D(); _asm3DSyncSliders();
    if (t < 1) { _asm3DCamRaf = requestAnimationFrame(step); return; }
    A.cam.azimuth = ((A.cam.azimuth + 540) % 360) - 180;
    if (onDone) onDone();
  };
  _asm3DCamRaf = requestAnimationFrame(step);
}
// Slow motion for the view bridges and surface morphs: Shift-click any View /
// surface button (macOS-style, like Shift-clicking minimize) plays it at 1/4
// speed. The localStorage flag `formlab_slow_transitions` makes every one slow
// (for recording demo videos; see docs/DEV_FLAGS.md). Set per click, so the next
// plain click is back to normal speed.
const _ASM_SLOW_FACTOR = 4;
let _asmTransitionSlow = 1;
function _asmTransitionSpeed(ev) {
  let flag = false;
  try { flag = localStorage.getItem('formlab_slow_transitions') === '1'; } catch (_) {}
  _asmTransitionSlow = (flag || (ev && ev.shiftKey)) ? _ASM_SLOW_FACTOR : 1;
}
function _asmTMs(ms) { return ms * _asmTransitionSlow; }
const _ASM_SLOW_TIP = flMsg('ui.asm.slow_motion_tip', null, "Shift-click for slow motion.");
function _asmReducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; }
}
// Stretch tween (0 = the overhead square, 1 = the contour layout).
function _asm3DFlatMorphSetup(e) {
  const A = _asmAnalyze, fit = _asmSliceFit(A.xKey, A.yKey, A.zKey);
  const cv = document.getElementById('asm-3d-canvas');
  if (!fit || !cv) return false;
  const r = cv.getBoundingClientRect(), m = _ASM_CONTOUR_M, C = _asmContourRectCache;
  // The real contour plot area, in 3D-canvas coordinates, when we know where the
  // map sits at this window size; otherwise the same margins on the 3D canvas.
  const rect = (C && C.vw === window.innerWidth && C.vh === window.innerHeight)
    ? { l: C.left - r.left + m.l, t: C.top - r.top + m.t, w: C.width - m.l - m.r, h: C.height - m.t - m.b }
    : _asmContourPlotRect(Math.max(80, r.width), Math.max(80, r.height));
  A._flatMorph = { e, xR: fit.xR, yR: fit.yR, rect };
  return true;
}
function _asm3DAnimateFlat(from, to, ms, onDone) {
  const A = _asmAnalyze, t0 = performance.now();
  const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const step = (now) => {
    if (!A._flatMorph || !document.getElementById('asm-3d-canvas')) return;
    const t = Math.min(1, (now - t0) / ms);
    A._flatMorph.e = from + (to - from) * ease(t);
    _asmDraw3D();
    if (t < 1) { requestAnimationFrame(step); return; }
    if (onDone) onDone();
  };
  requestAnimationFrame(step);
}
// Top-down zoom that makes the 3D square about as tall as the contour's plot
// area (same canvas size; contour margins t 18 + b 44), so the fade lands on
// something the same size.
function _asmBridgeTopZoom() {
  const cv = document.getElementById('asm-3d-canvas');
  const r = cv ? cv.getBoundingClientRect() : { width: 800, height: 500 };
  const W = Math.max(80, r.width), H = Math.max(80, r.height);
  return Math.max(0.3, Math.min(3, ((H - 62) / 2) / _asm3DFitScale(W, H)));
}
function _asmBridgeFade(wrapId, then) {
  const w = document.getElementById(wrapId);
  if (!w || _asmReducedMotion()) { then(); return; }
  w.style.transition = `opacity ${_asmTMs(160)}ms ease-in`; w.style.opacity = '0';
  setTimeout(then, _asmTMs(160));
}
function _asmBridgeFadeIn(wrapId) {
  const w = document.getElementById(wrapId);
  if (w && !_asmReducedMotion()) { w.style.animationDuration = `${_asmTMs(260)}ms`; w.classList.add('asm-bridge-in'); }
}
// 3D → Contour: switch the surface to the model slice (so what tilts IS the
// map), ease the camera to straight overhead, then fade into Contour with the
// same X / Y / Z. Contour → 3D: land overhead on the same slice and tilt up to
// the camera you left from (or the default).
function _asmBridgeTo(target, ev) {
  const A = _asmAnalyze;
  _asmTransitionSpeed(ev);
  if (target === 'contour') {
    if (!_asmSliceEligible(A.xKey, A.yKey, A.zKey)) return;
    A.contourXKey = A.xKey; A.contourYKey = A.yKey; A.contourZKey = A.zKey;
    A._bridgeCam = { ...A.cam, zExag: A.cam.zExag || 1 };
    // Put the camera you were using back before leaving, so the saved 3D view
    // isn't the overhead one (opening 3D later would show a flat map).
    const go = () => _asmBridgeFade('asm-3d-wrap', () => { A._flatMorph = null; A.cam = { ...A._bridgeCam }; _asmBridgeSetView('contour'); _asmBridgeFadeIn('asm-contour-wrap'); });
    // Overhead, then stretch the square into the contour's layout, then fade.
    const stretch = () => { if (_asm3DFlatMorphSetup(0)) _asm3DAnimateFlat(0, 1, _asmTMs(450), go); else go(); };
    const tilt = () => {
      if (_asmReducedMotion()) { go(); return; }
      _asm3DAnimateCam({ azimuth: 0, elevation: 90, zoom: _asmBridgeTopZoom(), zExag: A.cam.zExag || 1 }, _asmTMs(700), stretch);
    };
    if (A.surfaceMode !== 'slice') _asm3DSetSurface('slice');   // morphs while the camera tilts
    tilt();
    return;
  }
  A.xKey = A.contourXKey; A.yKey = A.contourYKey; A.zKey = A.contourZKey;
  A.surfaceMode = 'slice';
  const back = A._bridgeCam || { ..._ASM_3D_DEFAULT_CAM };   // same rule as the Scatter bridge
  _asmBridgeFade('asm-contour-wrap', () => {
    A.cam = { azimuth: 0, elevation: 90, zoom: 1, zExag: back.zExag };
    _asmBridgeSetView('3d');
    if (_asmAnalyze.view !== '3d') return;             // Pro gate bounced
    if (_asmReducedMotion()) { A.cam = { ...back }; _asmDraw3D(); _asm3DSyncSliders(); return; }
    A.cam.zoom = _asmBridgeTopZoom();
    // Land in the contour's layout, squeeze back to the square, then tilt up.
    const tiltUp = () => { A._flatMorph = null; _asm3DAnimateCam(back, _asmTMs(750)); };
    if (_asm3DFlatMorphSetup(1)) { _asmDraw3D(); _asmBridgeFadeIn('asm-3d-wrap'); _asm3DAnimateFlat(1, 0, _asmTMs(450), tiltUp); }
    else { _asmDraw3D(); _asmBridgeFadeIn('asm-3d-wrap'); tiltUp(); }
  });
}

function _asmContourSet(key, val) {
  _asmAnalyze[key] = val;
  // X / Y / Z / model change → re-render whole pane so the
  // "Other inputs" slider list rebuilds and the canvas refits.
  if (key === 'contourXKey' || key === 'contourYKey' || key === 'contourZKey' || key === 'contourModelType') {
    _asmRenderAnalyze();
  } else {
    // Point labels only mean something while points are drawn.
    if (key === 'contourShowPoints') {
      const lbl = document.getElementById('asm-contour-lbl-chk');
      if (lbl) { lbl.style.opacity = val ? '' : '.45'; lbl.style.pointerEvents = val ? '' : 'none'; }
    }
    _asmRenderContour();
  }
}
function _asmContourSetOther(key, val, el) {
  const v = parseFloat(val);
  _asmAnalyze.contourOthers[key] = v;
  // Keep the value chip beside the slider live while dragging (it was stale).
  const chip = el && el.previousElementSibling && el.previousElementSibling.querySelector('.asm-contour-other-val');
  if (chip && Number.isFinite(v)) chip.textContent = Math.abs(v) >= 100 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3);
  _asmRenderContour();
}

// Viridis-ish 5-stop colormap. t ∈ [0,1] → rgb string.
function _asmContourColor(t) {
  if (!Number.isFinite(t)) return '#475569';
  t = Math.max(0, Math.min(1, t));
  const stops = [
    [ 68,  1, 84],   // purple
    [ 59, 82,139],   // blue
    [ 33,144,141],   // teal
    [ 94,201, 98],   // green
    [253,231, 37],   // yellow
  ];
  const seg = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(seg));
  const f = seg - i;
  const a = stops[i], b = stops[i + 1];
  const r = Math.round(a[0] + (b[0] - a[0]) * f);
  const g = Math.round(a[1] + (b[1] - a[1]) * f);
  const bl = Math.round(a[2] + (b[2] - a[2]) * f);
  return `rgb(${r},${g},${bl})`;
}

// Contour plot-area margins, shared with the 3D → Contour stretch so a point
// slides to exactly where the map draws it.
const _ASM_CONTOUR_M = { l: 56, r: 130, t: 18, b: 44 };
// Where the contour canvas last sat on screen (page coords + the window size it
// was measured at). The 3D and Contour canvases differ in height (different
// panels below them), so the stretch aims at the REAL map, not an estimate.
let _asmContourRectCache = null;
function _asmContourPlotRect(W, H) {
  const m = _ASM_CONTOUR_M;
  return { l: m.l, t: m.t, w: W - m.l - m.r, h: H - m.t - m.b };
}
function _asmRenderContour() {
  const A = _asmAnalyze;
  const canvas = document.getElementById('asm-contour-canvas');
  if (!canvas) return;
  const wrap = canvas.parentElement;
  const xCol = A.numericCols.find(c => c.key === A.contourXKey);
  const yCol = A.numericCols.find(c => c.key === A.contourYKey);
  const zCol = A.numericCols.find(c => c.key === A.contourZKey);
  const dark = A.darkPlot;
  // Size canvas to wrap (HiDPI)
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const W = Math.max(80, rect.width), H = Math.max(80, rect.height);
  _asmContourRectCache = { left: rect.left, top: rect.top, width: W, height: H, vw: window.innerWidth, vh: window.innerHeight };
  canvas.width  = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = dark ? flDk('#0f172a') : '#fff';
  ctx.fillRect(0, 0, W, H);
  const stats = document.getElementById('asm-contour-stats');
  if (!xCol || !yCol || !zCol || xCol.key === yCol.key) {
    ctx.fillStyle = flInk('#94a3b8');
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(flMsg('ui.asm.pick_xyz_contour', null, "Pick distinct X and Y inputs + a Z output to render the contour."), W/2, H/2);
    if (stats) stats.innerHTML = '';
    return;
  }
  // Collect data points; "all inputs" = every numeric column the user
  // might use. For fitting we need the X, Y, and every "other" input
  // currently held fixed (so the model can use them as features).
  const inputCols  = _asmVaryingInputs((A.numericCols || []).filter(c => (typeof _asmColIsInput === 'function' ? _asmColIsInput(c) : (c.key.startsWith('ing:') || c.key.startsWith('comp:')))));
  const others = inputCols.filter(c => c.key !== xCol.key && c.key !== yCol.key);
  const allInputs = [xCol, yCol, ...others];
  const _rowColors = (db.assembler?.rowColors) || {};
  const xyz = [];
  _asmState.rows.forEach(r => {
    const xs = allInputs.map(c => parseFloat(asmCellVal(r, c)));
    const z  = parseFloat(asmCellVal(r, zCol));
    if (xs.every(Number.isFinite) && Number.isFinite(z)) xyz.push({
      xs, z,
      rowId: r._rowId,
      label: r._meta?.['meta:formulationName'] || r._meta?.['meta:sampleId'] || r._rowId,
      override: _rowColors[r._rowId] || null,
    });
  });
  if (xyz.length < 4) {
    ctx.fillStyle = flInk('#94a3b8');
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    _asmPlotNote(wrap, _asmStudyNoteHtml(flMsg('ui.asm.contour_one_study', null, "Contour needs one study."), allInputs, [xCol, yCol, zCol]) || esc(flMsg('ui.asm.contour_need4', { n: xyz.length }, `Needs 4 rows with every input and this output (${xyz.length} here).`)));
    if (stats) stats.innerHTML = '';
    return;
  }
  _asmPlotNote(wrap, null);
  // Fit model on (allInputs) → z
  // Free's preview can't change the model, so it takes the richest one these rows can fit.
  const _preview = _asmIsProPreview('contour');
  // The chosen model first; with too few runs for it, the richest one they can fit, named on the Model line.
  const _fitTypes = [...new Set([A.contourModelType, 'quadratic', 'linear'])];
  let model = null, _fitType = A.contourModelType;
  for (const t of _fitTypes) { model = _statMultiRegression(xyz.map(p => p.xs), xyz.map(p => p.z), t); if (model) { _fitType = t; break; } }
  if (!model) {
    ctx.fillStyle = flInk('#94a3b8');
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(_preview ? flMsg('ui.asm.too_few_rows_model', { n: xyz.length }, `Too few rows to fit a model (${xyz.length}).`) : flMsg('ui.asm.not_enough_model', null, "Not enough data to fit the chosen model (try a simpler model)."), W/2, H/2);
    if (stats) stats.innerHTML = '';
    return;
  }
  // X / Y data ranges (5% pad)
  const xs  = xyz.map(p => p.xs[0]);
  const ys  = xyz.map(p => p.xs[1]);
  const zs  = xyz.map(p => p.z);
  // What was measured: a fitted max or min past it (by 5% of the span) is the model extrapolating into empty corners.
  const zLo = Math.min(...zs), zHi = Math.max(...zs), zTol = Math.max((zHi - zLo) * 0.05, Math.abs(zHi) * 1e-6, 1e-9);
  const zBeyond = (v) => v > zHi + zTol || v < zLo - zTol;
  const pad = (lo, hi) => { const r = hi - lo || 1; return [lo - r * 0.05, hi + r * 0.05]; };
  const xR = pad(Math.min(...xs), Math.max(...xs));
  const yR = pad(Math.min(...ys), Math.max(...ys));
  // Other-input values from sliders
  const otherVals = others.map(c => +A.contourOthers[c.key] || 0);
  // Inset plot area. Right margin holds: colorbar (18px) + gutter (4px) +
  // longest numeric label (~32px) + gap (8px) + rotated Z-title (~16px) +
  // edge padding (6px) ≈ 84-ish, rounded up so very wide labels still fit
  // and the rotated title never overflows the canvas edge.
  const m = _ASM_CONTOUR_M;
  const PW = W - m.l - m.r, PH = H - m.t - m.b;
  if (PW < 20 || PH < 20) return;
  // Evaluate model on N×N grid
  const N = Math.max(20, Math.min(200, +A.contourGrid || 60));
  const grid = new Float32Array(N * N);
  let zMin = Infinity, zMax = -Infinity, iMinG = 0, iMaxG = 0;
  for (let iy = 0; iy < N; iy++) {
    const ty = iy / (N - 1);
    const y  = yR[0] + ty * (yR[1] - yR[0]);
    for (let ix = 0; ix < N; ix++) {
      const tx = ix / (N - 1);
      const x  = xR[0] + tx * (xR[1] - xR[0]);
      const vec = [x, y, ...otherVals];
      const z = model.predict(vec);
      const idx = iy * N + ix;
      grid[idx] = z;
      if (z < zMin) { zMin = z; iMinG = idx; }
      if (z > zMax) { zMax = z; iMaxG = idx; }
    }
  }
  // Stash the sliced-model extremes (data coords + held-fixed context) so the AI
  // interprets the SAME min/max the on-screen markers show — not a 2D-RSM
  // stationary point that ignores the other, held-fixed inputs.
  const _gridDataXY = (idx) => ({ x: xR[0] + (idx % N) / (N - 1) * (xR[1] - xR[0]), y: yR[0] + Math.floor(idx / N) / (N - 1) * (yR[1] - yR[0]) });
  A._contourExtremes = {
    xLabel: xCol.label, yLabel: yCol.label, zLabel: zCol.label,
    max: { ...(_gridDataXY(iMaxG)), z: zMax },
    min: { ...(_gridDataXY(iMinG)), z: zMin },
    fixed: others.map(c => ({ label: c.label, value: +A.contourOthers[c.key] || 0 })),
    measured: [zLo, zHi], beyond: zBeyond(zMax) || zBeyond(zMin),
  };
  // Draw filled heatmap — quad per cell, color from value
  const cellW = PW / (N - 1), cellH = PH / (N - 1);
  const xPix = (tx) => m.l + tx * PW;
  const yPix = (ty) => m.t + (1 - ty) * PH;       // flip so y grows upward
  const dataXToTx = (x) => (x - xR[0]) / (xR[1] - xR[0]);
  const dataYToTy = (y) => (y - yR[0]) / (yR[1] - yR[0]);
  for (let iy = 0; iy < N - 1; iy++) {
    for (let ix = 0; ix < N - 1; ix++) {
      const z = (grid[iy * N + ix] + grid[iy * N + ix + 1] + grid[(iy+1) * N + ix] + grid[(iy+1) * N + ix + 1]) / 4;
      const t = (z - zMin) / Math.max(1e-9, zMax - zMin);
      ctx.fillStyle = _asmContourColor(t);
      const x0 = xPix(ix / (N - 1));
      const y0 = yPix((iy + 1) / (N - 1));
      ctx.fillRect(x0 - 0.5, y0 - 0.5, cellW + 1, cellH + 1);
    }
  }
  // Iso-contour lines via marching squares
  if (A.contourShowLines && zMax > zMin) {
    const nLevels = Math.max(3, Math.min(30, +A.contourNumLevels || 10));
    ctx.lineWidth = 1;
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.55)' : 'rgba(15,23,42,0.55)';
    ctx.font = '10px sans-serif';
    ctx.fillStyle = dark ? '#e5e7eb' : '#1e293b';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let lev = 1; lev < nLevels; lev++) {
      const levVal = zMin + (lev / nLevels) * (zMax - zMin);
      _asmContourDrawLevel(ctx, grid, N, levVal, xPix, yPix);
    }
    // Label every other contour at left edge for context
    for (let lev = 1; lev < nLevels; lev += 2) {
      const levVal = zMin + (lev / nLevels) * (zMax - zMin);
      const sigDig = Math.abs(levVal) >= 100 ? levVal.toFixed(0) : Math.abs(levVal) >= 1 ? levVal.toFixed(1) : levVal.toFixed(2);
      // Find a grid cell on the left edge near this level for a label
      // (just put labels near the top-left for simplicity)
      // Skip — too noisy. Colorbar tells the story.
    }
  }
  // Overlay data points (+ stash screen positions for hover/right-click). Point
  // color follows the value ramp, or a custom override. The point LABELS and the
  // min/max markers are drawn LAST (see the overlays block after the colorbar) so
  // they sit above the grid, axes, ticks and colorbar instead of being painted
  // over — and clamped to the plot so they never bleed off the edge.
  A._contourPick = [];
  A._contourAxes = { xCol, yCol, zCol };
  const _sel = A.brushSelectionIds || new Set(), _selOn = _sel.size > 0 && xyz.some(p => _sel.has(p.rowId));
  if (typeof _asmSelChipSync === 'function') _asmSelChipSync(canvas);
  if (A.contourShowPoints) {
    xyz.forEach(p => {
      const tx = dataXToTx(p.xs[0]);
      const ty = dataYToTy(p.xs[1]);
      if (tx < 0 || tx > 1 || ty < 0 || ty > 1) return;
      const x = xPix(tx), y = yPix(ty);
      const t = (p.z - zMin) / Math.max(1e-9, zMax - zMin);
      // A selection (shared with the Scatter) stands out: its dots larger with a heavier edge, the rest faded.
      const picked = _selOn && _sel.has(p.rowId);
      ctx.globalAlpha = _selOn && !picked ? 0.3 : 1;
      ctx.fillStyle = p.override || _asmContourColor(t);
      ctx.strokeStyle = dark ? '#fff' : '#0f172a';
      ctx.lineWidth = picked ? 2 : 1;
      ctx.beginPath();
      ctx.arc(x, y, picked ? 6.5 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 1;
      A._contourPick.push({ sx: x, sy: y, label: p.label, x: p.xs[0], y: p.xs[1], z: p.z, rowId: p.rowId });
    });
  }
  // Back from a record opened on a dot: ring it (one-shot).
  if (A._pickFlash && typeof _asmPickFlashSync === 'function') _asmPickFlashSync(canvas, A._contourPick);
  if (A._scatterFlashRowId) requestAnimationFrame(() => { try { _asmPickMaybeFlash(canvas, _asmAnalyze._contourPick); } catch (_) {} });
  // Axes border
  ctx.strokeStyle = dark ? flDk('#374151') : '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(m.l, m.t, PW, PH);
  // Tick labels — X
  ctx.fillStyle = dark ? flDk('#cbd5e1') : '#475569';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const fmt = v => Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(1) : v.toFixed(2);
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    const x = xPix(t);
    const v = xR[0] + t * (xR[1] - xR[0]);
    ctx.fillText(fmt(v), x, m.t + PH + 6);
  }
  // Tick labels — Y
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    const y = yPix(t);
    const v = yR[0] + t * (yR[1] - yR[0]);
    ctx.fillText(fmt(v), m.l - 6, y);
  }
  // Axis titles
  ctx.fillStyle = dark ? flDk('#f1f5f9') : '#0f172a';
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.fillText(xCol.label, m.l + PW / 2, H - 6);
  ctx.save();
  ctx.translate(14, m.t + PH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillText(yCol.label, 0, 0);
  ctx.restore();
  // Colorbar (right side)
  const cbX = m.l + PW + 20, cbY = m.t, cbW = 18, cbH = PH;
  const cbSteps = 64;
  for (let i = 0; i < cbSteps; i++) {
    const t = i / (cbSteps - 1);
    ctx.fillStyle = _asmContourColor(t);
    ctx.fillRect(cbX, cbY + (1 - t) * cbH - cbH / cbSteps / 2, cbW, cbH / cbSteps + 1);
  }
  ctx.strokeStyle = dark ? flDk('#374151') : '#cbd5e1';
  ctx.strokeRect(cbX, cbY, cbW, cbH);
  // Colorbar labels
  ctx.fillStyle = dark ? flDk('#cbd5e1') : '#475569';
  ctx.font = '10.5px sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const y = cbY + (1 - t) * cbH;
    const v = zMin + t * (zMax - zMin);
    ctx.fillText(fmt(v), cbX + cbW + 4, y);
  }
  // Colorbar title (Z label) — rotated 90° so it reads bottom-to-top
  // along the right edge of the colorbar. Centered axially on the
  // colorbar so it stays put regardless of canvas width, and rendered
  // far enough right (W - 8) that the longest tick labels can sit
  // between the colorbar and the title without overlap.
  ctx.save();
  ctx.fillStyle = dark ? flDk('#f1f5f9') : '#0f172a';
  ctx.font = 'bold 11px sans-serif';
  ctx.translate(W - 8, cbY + cbH / 2);
  ctx.rotate(Math.PI / 2);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(zCol.label, 0, 0);
  ctx.restore();

  // ── Overlays drawn LAST so they sit above the grid, contours, axes, ticks and
  //    colorbar — and clamped to the plot so a label never bleeds off the edge.
  const _clampLX = (anchorX, boxW) => {
    let lx = anchorX + 9;                       // prefer right of the anchor
    if (lx + boxW > m.l + PW - 2) lx = anchorX - 9 - boxW;   // flip left if it would overflow
    return Math.max(m.l + 2, Math.min(lx, m.l + PW - boxW - 2));
  };
  const _clampLY = (y) => Math.max(m.t + 10, Math.min(m.t + PH - 10, y));

  if (A.contourShowOptimum && zMax > zMin) {
    const fmtV = v => Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(1) : v.toFixed(2);
    let iMax = 0, iMin = 0;
    for (let k = 1; k < grid.length; k++) { if (grid[k] > grid[iMax]) iMax = k; if (grid[k] < grid[iMin]) iMin = k; }
    const cell = (idx) => { const iy = Math.floor(idx / N), ix = idx % N; return { x: xPix(ix / (N - 1)), y: yPix(iy / (N - 1)), z: grid[idx] }; };
    const drawMark = (idx, up) => {
      const c = cell(idx);
      // The extreme often sits ON the plot edge (a corner, for a monotonic
      // response). Pull the glyph just inside so its crosshair/triangle never
      // covers the axis tick labels or hangs off the plot; the pill follows it.
      const IN = 9;
      c.x = Math.max(m.l + IN, Math.min(m.l + PW - IN, c.x));
      c.y = Math.max(m.t + IN, Math.min(m.t + PH - IN, c.y));
      ctx.save();
      // crosshair + triangle: white fill, dark outline so it reads on any ramp colour
      ctx.strokeStyle = '#0f172a'; ctx.fillStyle = '#f8fafc'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(c.x - 8, c.y); ctx.lineTo(c.x + 8, c.y); ctx.moveTo(c.x, c.y - 8); ctx.lineTo(c.x, c.y + 8); ctx.stroke();
      ctx.beginPath();
      if (up) { ctx.moveTo(c.x, c.y - 7); ctx.lineTo(c.x - 6, c.y + 5); ctx.lineTo(c.x + 6, c.y + 5); }
      else    { ctx.moveTo(c.x, c.y + 7); ctx.lineTo(c.x - 6, c.y - 5); ctx.lineTo(c.x + 6, c.y - 5); }
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // value pill — green = high, red = low; clamped inside the plot
      const txt = `${up ? '▲ max' : '▼ min'} ${fmtV(c.z)}${zBeyond(c.z) ? ' ' + flMsg('ui.asm.beyond_data', null, "· beyond data") : ''}`;
      ctx.font = 'bold 11px sans-serif';
      const boxW = ctx.measureText(txt).width + 10;
      const lx = _clampLX(c.x, boxW), ly = _clampLY(c.y);
      ctx.fillStyle = up ? 'rgba(21,128,61,0.94)' : 'rgba(185,28,28,0.94)';
      ctx.fillRect(lx, ly - 9, boxW, 18);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
      ctx.strokeRect(lx + 0.5, ly - 8.5, boxW - 1, 17);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';   // on the green/red box
      ctx.fillText(txt, lx + 5, ly);
      ctx.restore();
    };
    drawMark(iMax, true);
    drawMark(iMin, false);
  }

  if (A.contourShowPoints && A.contourShowLabels) {
    ctx.font = '10px sans-serif';
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    (A._contourPick || []).forEach(p => {
      const txt = String(p.label || '');
      if (!txt) return;
      const tw = ctx.measureText(txt).width;
      const lx = _clampLX(p.sx, tw), ly = _clampLY(p.sy);
      ctx.lineWidth = 3;
      ctx.strokeStyle = dark ? 'rgba(15,23,42,0.9)' : 'rgba(255,255,255,0.92)';
      ctx.strokeText(txt, lx, ly);
      ctx.fillStyle = dark ? flDk('#e2e8f0') : '#0f172a';
      ctx.fillText(txt, lx, ly);
    });
  }

  // Stats panel — model R² + brief help
  if (stats) {
    const r2Cls = model.r2 > 0.9 ? '#16a34a' : model.r2 > 0.7 ? '#d97706' : '#dc2626';
    const fixedTxt = others.length
      ? others.map(c => `${esc(c.label)} = ${fmt(+A.contourOthers[c.key] || 0)}`).join(' · ')
      : flMsg('ui.asm.no_other_inputs', null, "(no other inputs)");
    _asmSetStatsHtml(stats, `
      <div class="asm-stats-title">Model</div>
      <div class="asm-stat-line">
        <span class="asm-stat-chip" style="color:${r2Cls};font-weight:600">R² = ${model.r2.toFixed(3)}</span>
        <span class="asm-stat-chip">n = ${model.n} · p = ${model.rank || model.p}</span>
        <span class="asm-stat-chip"${_fitType !== A.contourModelType ? ` style="color:var(--dk-amber-fg, #b45309)" data-tip="${esc((_ASM_MODEL_LABEL[A.contourModelType] || '') + ' ' + flMsg('ui.asm.needs_more_runs', null, "needs more runs than these."))}"` : ''}>${_fitType === 'linear' ? 'Linear' : _fitType === 'quadratic' ? 'Quadratic' : 'Quad + Int'}${_fitType !== A.contourModelType ? ' ' + flMsg('ui.asm.fits_these_runs', null, "(fits these runs)") : ''}</span>
        <span class="asm-stat-chip">Model range ${fmt(zMin)} – ${fmt(zMax)}</span>
        <span class="asm-stat-chip" data-tip="The test results themselves. The model can go past them where there are no runs.">Measured ${fmt(zLo)} – ${fmt(zHi)}</span>
      </div>
      <div class="asm-stat-line" style="margin-top:4px;color:var(--dk-muted, #64748b);font-size:11px">
        <strong>Held fixed:</strong> ${fixedTxt}
      </div>`);
  }
  _asmAttachContourInteraction(canvas);
  _asmAttachPlotResize(wrap, 'contour', _asmRenderContour);
}

// Re-render a hand-drawn canvas plot when its container resizes, so the drawn
// content AND any stashed hover hit-positions (_contourPick / _3dPick / _asmDsHit)
// stay in sync with the canvas display size. Without this, a layout shift — the
// analyze overlay settling on open, the stats panel below populating, a sidebar
// toggle, a window resize — rescales the canvas bitmap but leaves those stashed
// positions stale, so hovering a visibly-moved dot misses it and its tooltip
// lands off the real dot. Chart.js plots (scatter) handle this themselves;
// these canvas plots don't. Created ONCE per wrap element (guarded), debounced
// so a resize drag doesn't redraw every frame, and it only fires for its own
// view. Redrawing preserves each plot's own state (zoom/pan, rotation) since it
// reads that from _asmAnalyze.
function _asmAttachPlotResize(wrap, view, drawFn) {
  if (!wrap || typeof ResizeObserver === 'undefined' || wrap._asmPlotRO) return;
  wrap._asmPlotRO = new ResizeObserver(() => {
    if (_asmAnalyze.view !== view) return;
    clearTimeout(wrap._asmPlotT);
    wrap._asmPlotT = setTimeout(() => { try { drawFn(); } catch (_) {} }, 120);
  });
  wrap._asmPlotRO.observe(wrap);
}

// Hover tooltip + right-click custom colour on the contour's overlaid data
// points — parity with the scatter/3D. Hit-tests the stashed screen positions
// (A._contourPick), since the contour is a hand-drawn canvas.
function _asmAttachContourInteraction(canvas) {
  if (!canvas || canvas._asmContourBound) return;
  canvas._asmContourBound = true;
  const pickNearest = (e) => {
    const list = _asmAnalyze._contourPick || [];
    if (!list.length) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    let best = null, bestD = 100;   // 10px radius, squared
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i], dx = p.sx - mx, dy = p.sy - my, d = dx * dx + dy * dy;
      if (d <= bestD) { bestD = d; best = p; }
    }
    return best;
  };
  canvas.addEventListener('mousemove', (e) => {
    const p = pickNearest(e);
    if (!p) { _asm3DHideTip(); canvas.style.cursor = ''; return; }
    const cols = _asmAnalyze._contourAxes || {};
    const fmt = v => Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(3)) : '—';
    const line = (lbl, v) => `<div><span style="opacity:.65">${esc(lbl)}:</span> ${fmt(v)}</div>`;   // the shared tip's text color, light or dark
    _asm3DShowTip(
      `<div style="font-weight:600;margin-bottom:2px">${esc(String(p.label || ''))}</div>`
      + line(cols.xCol?.label || 'X', p.x) + line(cols.yCol?.label || 'Y', p.y) + line(cols.zCol?.label || 'Z', p.z),
      e.clientX, e.clientY);
    canvas.style.cursor = 'pointer';
  });
  canvas.addEventListener('mouseleave', () => _asm3DHideTip());
  // Click a dot: its record and the readings behind X, Y and Z, as on the scatter.
  // Shift-click adds the dot to the selection shared with the Scatter (or takes it out).
  canvas.addEventListener('click', (e) => {
    const p = pickNearest(e);
    if (e.shiftKey) { if (p && p.rowId && typeof _asmSelToggle === 'function') { _asm3DHideTip(); _asmSelToggle(p.rowId); } return; }
    _asmPickPointMenu(e, p, _asmAnalyze._contourAxes);
  });
  canvas.addEventListener('contextmenu', (e) => {
    const p = pickNearest(e);
    if (typeof _asmSelMenuFor === 'function' && _asmSelMenuFor(p && p.rowId)) { e.preventDefault(); _asm3DHideTip(); _asmOpenSelMenu(e.clientX, e.clientY); return; }
    if (!p || !p.rowId) return;
    e.preventDefault();
    _asm3DHideTip();
    if (typeof _asmOpenRowColorMenu === 'function') _asmOpenRowColorMenu(e.clientX, e.clientY, p.rowId);
  });
}

// Marching squares: draw the iso-contour line at level `lev` on the
// regular N×N grid. Each cell's 4 corners classify the cell into one
// of 16 cases; for each case we draw 0, 1, or 2 line segments by
// linearly interpolating where the iso crosses each cell edge.
function _asmContourDrawLevel(ctx, grid, N, lev, xPix, yPix) {
  ctx.beginPath();
  for (let iy = 0; iy < N - 1; iy++) {
    for (let ix = 0; ix < N - 1; ix++) {
      const v00 = grid[iy * N + ix];
      const v10 = grid[iy * N + ix + 1];
      const v11 = grid[(iy + 1) * N + ix + 1];
      const v01 = grid[(iy + 1) * N + ix];
      const c = ((v00 > lev) ? 1 : 0)
              | ((v10 > lev) ? 2 : 0)
              | ((v11 > lev) ? 4 : 0)
              | ((v01 > lev) ? 8 : 0);
      if (c === 0 || c === 15) continue;
      // Linear interp on each edge
      const ax = ix / (N - 1), ay = iy / (N - 1);
      const bx = (ix + 1) / (N - 1);
      const by = (iy + 1) / (N - 1);
      const interpX = (x1, v1, x2, v2) => x1 + (lev - v1) / (v2 - v1) * (x2 - x1);
      const edgeBot = () => [interpX(ax, v00, bx, v10), ay];      // top in image (y=iy)
      const edgeTop = () => [interpX(ax, v01, bx, v11), by];
      const edgeLft = () => [ax, interpX(ay, v00, by, v01)];
      const edgeRgt = () => [bx, interpX(ay, v10, by, v11)];
      const segs = {
        1:[edgeBot, edgeLft], 2:[edgeBot, edgeRgt], 3:[edgeLft, edgeRgt],
        4:[edgeTop, edgeRgt], 5:[edgeLft, edgeTop, edgeBot, edgeRgt], // ambiguous <span class="fl-ar fl-ar-e"></span> 2 segs
        6:[edgeBot, edgeTop], 7:[edgeLft, edgeTop],
        8:[edgeLft, edgeTop], 9:[edgeBot, edgeTop],
        10:[edgeBot, edgeLft, edgeTop, edgeRgt],                     // ambiguous <span class="fl-ar fl-ar-e"></span> 2 segs
        11:[edgeTop, edgeRgt],
        12:[edgeLft, edgeRgt], 13:[edgeBot, edgeRgt], 14:[edgeBot, edgeLft],
      }[c];
      if (!segs) continue;
      for (let s = 0; s < segs.length; s += 2) {
        const [tx1, ty1] = segs[s]();
        const [tx2, ty2] = segs[s + 1]();
        ctx.moveTo(xPix(tx1), yPix(ty1));
        ctx.lineTo(xPix(tx2), yPix(ty2));
      }
    }
  }
  ctx.stroke();
}

// World-space (x, y, z) → screen (sx, sy) + depth (for sorting).
// We normalize to [-1, 1] cube, rotate by azimuth (around Z, "up"),
// then by elevation (tilt around X), then orthographic project.
function _asm3DProject(x, y, z, cam, bounds, W, H) {
  const nx = bounds.x[1] !== bounds.x[0] ? (x - bounds.x[0]) / (bounds.x[1] - bounds.x[0]) * 2 - 1 : 0;
  const ny = bounds.y[1] !== bounds.y[0] ? (y - bounds.y[0]) / (bounds.y[1] - bounds.y[0]) * 2 - 1 : 0;
  // Z-scale exaggeration stretches the vertical uniformly (surface, points, box,
  // markers all share this projector) so the box still encloses everything.
  const zx = cam.zExag || 1;
  const nz = (bounds.z[1] !== bounds.z[0] ? (z - bounds.z[0]) / (bounds.z[1] - bounds.z[0]) * 2 - 1 : 0) * zx;
  const az = cam.azimuth   * Math.PI / 180;
  const el = cam.elevation * Math.PI / 180;
  // Rotate around vertical Z axis (azimuth)
  const rx =  nx * Math.cos(az) - ny * Math.sin(az);
  const ry =  nx * Math.sin(az) + ny * Math.cos(az);
  const rz =  nz;
  // Tilt around horizontal X axis (elevation): Y bends down to make Z point upward in view
  const ry2 = ry * Math.cos(el) - rz * Math.sin(el);
  const rz2 = ry * Math.sin(el) + rz * Math.cos(el);
  const cx = W / 2, cy = H / 2;
  const scale = _asm3DFitScale(W, H) * cam.zoom;
  const sx = cx + rx * scale, sy = cy - rz2 * scale;
  // 3D ⇄ Contour stretch: overhead, X/Y are the contour's axes in a 1:1 square;
  // blend every point toward where the contour map draws it (its ranges, its
  // plot rectangle), so the square visibly stretches into the map.
  const F = (typeof _asmAnalyze !== 'undefined' && _asmAnalyze) ? _asmAnalyze._flatMorph : null;
  if (F && F.e > 0) {
    const fx = F.rect.l + (x - F.xR[0]) / (F.xR[1] - F.xR[0]) * F.rect.w;
    const fy = F.rect.t + (1 - (y - F.yR[0]) / (F.yR[1] - F.yR[0])) * F.rect.h;
    return { sx: sx + (fx - sx) * F.e, sy: sy + (fy - sy) * F.e, depth: ry2 };
  }
  return { sx, sy, depth: ry2 };
}
// Zoom 100% = the unit cube fits _ASM_3D_FILL of the canvas at the DEFAULT tilt,
// whatever the rotation: its widest screen extent over any azimuth is 2·√2
// across and 2·(√2·sin 25° + cos 25°) ≈ 3.0 tall. Rotation-invariant so the
// plot doesn't breathe while you drag it round. (It was min(W,H)·0.36, which
// on a wide canvas ran the box 108% of the height: surface and X label clipped.)
const _ASM_3D_FILL = 0.84;
function _asm3DFitScale(W, H) {
  const el = 25 * Math.PI / 180;
  const fitW = 2 * Math.SQRT2, fitH = 2 * (Math.SQRT2 * Math.sin(el) + Math.cos(el));
  return Math.min(W * _ASM_3D_FILL / fitW, H * _ASM_3D_FILL / fitH);
}

function _asmDraw3DBox(ctx, bounds, project, xCol, yCol, zCol) {
  // 8 corners of bounding cube
  const xs = bounds.x, ys = bounds.y, zs = bounds.z;
  const c = [
    [xs[0], ys[0], zs[0]], [xs[1], ys[0], zs[0]],
    [xs[1], ys[1], zs[0]], [xs[0], ys[1], zs[0]],
    [xs[0], ys[0], zs[1]], [xs[1], ys[0], zs[1]],
    [xs[1], ys[1], zs[1]], [xs[0], ys[1], zs[1]],
  ].map(p => project(p[0], p[1], p[2]));
  // 12 edges (pairs of corner indices)
  const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  const dark = _asmAnalyze.darkPlot;
  ctx.strokeStyle = dark ? flDk('#475569') : '#cbd5e1';
  ctx.lineWidth = 1;
  edges.forEach(([a, b]) => {
    ctx.beginPath();
    ctx.moveTo(c[a].sx, c[a].sy);
    ctx.lineTo(c[b].sx, c[b].sy);
    ctx.stroke();
  });
  // Axis labels at far corners
  ctx.fillStyle = dark ? flDk('#cbd5e1') : '#475569';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  // X / Y labels: each on whichever of its two parallel floor edges is in FRONT
  // (lower on screen), pushed outward from the floor's centre. Fixed edges put
  // both labels on the same corner at some rotations (e.g. -84°) and they
  // overlapped; if they still collide, the lower one steps down a line.
  const cx = (xs[0] + xs[1]) / 2, cy = (ys[0] + ys[1]) / 2;
  const mid = project(cx, cy, zs[0]);
  const front = (a, b) => (a.sy >= b.sy ? a : b);
  const outward = (p, d) => { const dx = p.sx - mid.sx, dy = p.sy - mid.sy, L = Math.hypot(dx, dy) || 1; return { x: p.sx + dx / L * d, y: p.sy + dy / L * d + 4 }; };
  const xp = outward(front(project(cx, ys[0], zs[0]), project(cx, ys[1], zs[0])), 22);
  const yp = outward(front(project(xs[0], cy, zs[0]), project(xs[1], cy, zs[0])), 22);
  const xw = ctx.measureText(xCol.label).width, yw = ctx.measureText(yCol.label).width;
  if (Math.abs(xp.x - yp.x) < (xw + yw) / 2 + 6 && Math.abs(xp.y - yp.y) < 15) {
    if (xp.y >= yp.y) xp.y = yp.y + 15; else yp.y = xp.y + 15;
  }
  const zLabel = project(xs[0], ys[0], (zs[0]+zs[1])/2);
  ctx.fillText(xCol.label, xp.x, xp.y);
  ctx.fillText(yCol.label, yp.x, yp.y);
  ctx.save();
  ctx.translate(zLabel.sx - 24, zLabel.sy);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(zCol.label, 0, 0);
  ctx.restore();
  // Min/max value text at corners
  ctx.fillStyle = dark ? flDk('#94a3b8') : '#94a3b8';
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'right';
  const z0 = project(xs[0], ys[0], zs[0]);
  const z1 = project(xs[0], ys[0], zs[1]);
  ctx.fillText(zs[0].toFixed(2), z0.sx - 4, z0.sy + 3);
  ctx.fillText(zs[1].toFixed(2), z1.sx - 4, z1.sy + 3);
}

function _asmDraw3DSurface(ctx, fit, bounds, project) {
  // Build a grid of patches, depth-sort, then draw as colored quads + wireframe lines.
  const N = 22;
  const xs = bounds.x, ys = bounds.y;
  // Pre-compute vertices
  const verts = [];
  for (let i = 0; i <= N; i++) {
    const row = [];
    for (let j = 0; j <= N; j++) {
      const x = xs[0] + (xs[1] - xs[0]) * (i / N);
      const y = ys[0] + (ys[1] - ys[0]) * (j / N);
      const z = fit.predict(x, y);
      row.push({ x, y, z, ...project(x, y, z) });
    }
    verts.push(row);
  }
  // Build quads with avg depth
  const quads = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const a = verts[i][j], b = verts[i+1][j], c = verts[i+1][j+1], d = verts[i][j+1];
      const depth = (a.depth + b.depth + c.depth + d.depth) / 4;
      const z     = (a.z + b.z + c.z + d.z) / 4;
      quads.push({ a, b, c, d, depth, z });
    }
  }
  quads.sort((p, q) => p.depth - q.depth);
  // A model slice is coloured over its OWN predicted range (as the Contour
  // map is), not the data's, so overhead the two share one colour scale.
  // While a surface switch morphs (fit._sliceW between 0 and 1) the colour
  // range, scale and opacity all blend between the two ends.
  const sliceW = fit._sliceW != null ? fit._sliceW : (fit.slice ? 1 : 0);
  let zMin = bounds.z[0], zMax = bounds.z[1];
  if (sliceW > 0) {
    let lo = Infinity, hi = -Infinity;
    verts.forEach(row => row.forEach(v => { if (v.z < lo) lo = v.z; if (v.z > hi) hi = v.z; }));
    zMin = zMin + (lo - zMin) * sliceW; zMax = zMax + (hi - zMax) * sliceW;
  }
  const zRange = zMax - zMin || 1;
  // A model slice turns solid as the camera nears overhead (tilt 60°→90°), so
  // at the top of the 3D ⇄ Contour bridge it reads as the opaque contour map.
  const cam = _asmAnalyze.cam || {};
  const solid = sliceW * Math.max(0, Math.min(1, ((cam.elevation || 0) - 60) / 30));
  const fade = fit._fade == null ? 1 : fit._fade;
  const fillA = ((0.45 + 0.55 * solid) * fade).toFixed(3), lineA = (0.85 * fade).toFixed(3);
  // Draw each quad
  quads.forEach(q => {
    const t = Math.max(0, Math.min(1, (q.z - zMin) / zRange));
    // Shared ramp (cool→warm, or the Contour scale for a model slice).
    const [r, g, b] = _asm3DRamp(t, sliceW);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${fillA})`;
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${lineA})`;
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(q.a.sx, q.a.sy);
    ctx.lineTo(q.b.sx, q.b.sy);
    ctx.lineTo(q.c.sx, q.c.sy);
    ctx.lineTo(q.d.sx, q.d.sy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  });
  fit._colorRange = [zMin, zMax];
  // Mark stationary point if any (RSM) — the optimum/saddle the stats panel
  // computes, now placed ON the surface with a drop-line + floor tick so its
  // X/Y location reads off the base plane, and a ring so it stands out from
  // the data points.
  if (fit.stationary) {
    const s = fit.stationary;
    // Only mark if within bounds (an exterior stationary point means no interior
    // optimum — the stats panel says so; drawing it clamped would mislead).
    if (s.x >= xs[0] && s.x <= xs[1] && s.y >= ys[0] && s.y <= ys[1]) {
      const pr = project(s.x, s.y, s.z);
      const fl = project(s.x, s.y, bounds.z[0]);
      // Drop-line to the floor + a tick where it lands (its X/Y position).
      ctx.strokeStyle = 'rgba(146,64,14,0.6)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(pr.sx, pr.sy); ctx.lineTo(fl.sx, fl.sy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(146,64,14,0.55)';
      ctx.beginPath(); ctx.arc(fl.sx, fl.sy, 3, 0, Math.PI * 2); ctx.fill();
      // Marker on the surface: filled dot + outer ring.
      ctx.fillStyle = '#fbbf24';
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(pr.sx, pr.sy, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(pr.sx, pr.sy, 9.5, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#92400e';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${s.kind} · ${s.z.toFixed(0)}`, pr.sx + 13, pr.sy - 8);
    }
  }
}

// Mouse drag → rotate, wheel → zoom
function _asmAttach3DInteraction(canvas) {
  if (canvas._asm3DBound) return;
  canvas._asm3DBound = true;
  let dragging = false, lastX = 0, lastY = 0, downX = 0, downY = 0;
  canvas.addEventListener('mousedown', (e) => {
    downX = e.clientX; downY = e.clientY;
    if (_asmIsProPreview('3d')) return;          // Free preview: fixed camera
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    canvas.style.cursor = 'grabbing';
  });
  window.addEventListener('mouseup', () => { dragging = false; canvas.style.cursor = 'grab'; });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    // Drag-right should rotate the scene right (follow finger). With the
    // existing CCW-positive azimuth convention that means subtracting dx.
    // Wrap azimuth into the slider's [-180, 180] range. Rotation is periodic
    // (mod 360 = identical view), so wrapping keeps the slider + number chip in
    // sync with the view instead of the chip drifting past the slider's max.
    const az = _asmAnalyze.cam.azimuth - dx * 0.5;
    _asmAnalyze.cam.azimuth   = ((az + 180) % 360 + 360) % 360 - 180;
    _asmAnalyze.cam.elevation = Math.max(-89, Math.min(89, _asmAnalyze.cam.elevation - dy * 0.5));
    _asmDraw3D();
    _asm3DSyncSliders();
    _asmPersistAnalyzeState();
  });
  canvas.addEventListener('wheel', (e) => {
    if (_asmIsProPreview('3d')) return;          // let the page scroll instead
    e.preventDefault();
    const k = e.deltaY > 0 ? 0.9 : 1.1;
    _asmAnalyze.cam.zoom = Math.max(0.3, Math.min(3.0, _asmAnalyze.cam.zoom * k));
    _asmDraw3D();
    _asm3DSyncSliders();
    _asmPersistAnalyzeState();
  }, { passive: false });

  // Hover tooltip + right-click custom colour — parity with the scatter's point
  // actions (the 3D canvas has no Chart.js picking, so we hit-test the stashed
  // projected positions ourselves, front-most first).
  const pickNearest = (e) => {
    const list = _asmAnalyze._3dPick || [];
    if (!list.length) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    let best = null, bestD = 81;   // 9px radius, squared
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i], dx = p.sx - mx, dy = p.sy - my, d = dx * dx + dy * dy;
      if (d <= bestD) { bestD = d; best = p; }
    }
    return best;
  };
  canvas.addEventListener('mousemove', (e) => {
    if (dragging) { _asm3DHideTip(); return; }
    const p = pickNearest(e);
    if (!p) { _asm3DHideTip(); canvas.style.cursor = 'grab'; return; }
    const cols = _asmAnalyze._3dLabels || {};
    const fmt = v => Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(3)) : '—';
    const line = (lbl, v) => `<div><span style="opacity:.65">${esc(lbl)}:</span> ${fmt(v)}</div>`;   // the shared tip's text color, light or dark
    _asm3DShowTip(
      `<div style="font-weight:600;margin-bottom:2px">${esc(String(p.label || ''))}</div>`
      + line(cols.xCol?.label || 'X', p.x) + line(cols.yCol?.label || 'Y', p.y) + line(cols.zCol?.label || 'Z', p.z),
      e.clientX, e.clientY);
    canvas.style.cursor = 'pointer';
  });
  canvas.addEventListener('mouseleave', () => _asm3DHideTip());
  // Click a dot: its record and the readings behind X, Y and Z, as on the scatter. A drag rotates the view,
  // so a press that moved more than 4px is not a click.
  canvas.addEventListener('click', (e) => {
    if (Math.abs(e.clientX - downX) > 4 || Math.abs(e.clientY - downY) > 4) return;
    _asmPickPointMenu(e, pickNearest(e), _asmAnalyze._3dLabels);
  });
  canvas.addEventListener('contextmenu', (e) => {
    const p = pickNearest(e);
    if (!p || !p.rowId) return;
    e.preventDefault();
    _asm3DHideTip();
    if (typeof _asmOpenRowColorMenu === 'function') _asmOpenRowColorMenu(e.clientX, e.clientY, p.rowId);
  });

  canvas.style.cursor = 'grab';
}

// Floating tooltip for 3D point hover (the canvas has no Chart.js tooltip).
function _asm3DShowTip(html, clientX, clientY) {
  let tip = document.getElementById('asm-3d-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'asm-3d-tip';
    tip.setAttribute('role', 'tooltip');
    // Surface (fill, text color, corners, shadow) comes from the shared tooltip look in styles.css (12 Dec: it was navy in Light too).
    tip.style.cssText = 'position:fixed;z-index:10000;pointer-events:none;font-size:11.5px;line-height:1.35;padding:6px 9px;max-width:240px';
    document.body.appendChild(tip);
  }
  tip.innerHTML = html;
  tip.style.display = 'block';
  const pad = 14, w = tip.offsetWidth || 160, h = tip.offsetHeight || 60;
  let x = clientX + pad, y = clientY + pad;
  if (x + w > window.innerWidth - 4) x = clientX - w - pad;
  if (y + h > window.innerHeight - 4) y = clientY - h - pad;
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}
function _asm3DHideTip() {
  const tip = document.getElementById('asm-3d-tip');
  if (tip) tip.style.display = 'none';
}

// A stats panel under a plot is rewritten only when its content changes (24 Oct: with browser translation on, the
// 3D panel flickered between English and the translation, since every rotation step rewrote it and the browser
// translated it again). Same for Scatter and Contour.
function _asmSetStatsHtml(el, html) {
  if (!el) return;
  if (el._asmStatsHtml === html && el.childNodes.length) return;
  el._asmStatsHtml = html;
  el.innerHTML = html;
}
function _asmRender3DStats(fit, xCol, yCol, zCol, n) {
  const panel = document.getElementById('asm-3d-stats');
  if (!panel) return;
  const fmt = v => Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(4)) : '—';
  let html = `<div class="asm-stats-title">3D Statistics</div>
    <div class="asm-stat-line">
      <strong>Points</strong>
      <span class="asm-stat-chip">n = ${n}</span>
      <span class="asm-stat-chip">X = ${esc(xCol.label)}</span>
      <span class="asm-stat-chip">Y = ${esc(yCol.label)}</span>
      <span class="asm-stat-chip">Z = ${esc(zCol.label)}</span>
    </div>`;
  if (!fit) {
    html += _asmAnalyze.surfaceMode === 'slice'
      ? `<div class="asm-stat-line" style="color:var(--dk-faint, #94a3b8);font-style:italic">${flMsg('ui.asm.slice_need_axes', null, "Model slice needs X and Y inputs, a Z output and enough complete rows.")}</div>`
      : `<div class="asm-stat-line" style="color:var(--dk-faint, #94a3b8);font-style:italic">${flMsg('ui.asm.no_surface', null, 'No surface fitted. Select "Plane" or "RSM" in the sidebar to fit a response surface.')}</div>`;
  } else if (fit.slice) {
    const f4 = v => Math.abs(v) >= 100 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3);
    html += `<div class="asm-stat-line" style="border-top:1px solid var(--border);padding-top:8px;margin-top:6px"><strong>Model slice</strong> <span style="color:var(--dk-faint, #94a3b8)">(same as Contour)</span></div>
      <div class="asm-stat-line">
        <span class="asm-stat-chip">R² = ${fit.r2.toFixed(3)}</span>
        <span class="asm-stat-chip">n = ${fit.n}</span>
        <span class="asm-stat-chip">${esc(_ASM_MODEL_LABEL[fit.modelType] || fit.modelType)}</span>
      </div>
      ${fit.fixed.length ? `<div class="asm-stat-line" style="font-size:11.5px;color:var(--dk-muted, #64748b)"><strong>Held fixed:</strong>&nbsp;${fit.fixed.map(f => `${esc(f.label)} = ${f4(f.value)}`).join(' · ')}</div>` : ''}`;
  } else if (fit.coeffs.x2 !== undefined) {
    // RSM
    const c = fit.coeffs;
    html += `<div class="asm-stat-line" style="border-top:1px solid var(--border);padding-top:8px;margin-top:6px"><strong>Quadratic Response Surface</strong></div>
      <div class="asm-stat-line">
        <span class="asm-stat-chip">R² = ${fit.r2.toFixed(3)}</span>
        <span class="asm-stat-chip">n = ${fit.n}</span>
        <span class="asm-stat-chip">z = ${fmt(c.intercept)} + ${fmt(c.x)}·X + ${fmt(c.y)}·Y + ${fmt(c.xy)}·XY + ${fmt(c.x2)}·X² + ${fmt(c.y2)}·Y²</span>
      </div>`;
    if (fit.stationary) {
      const s = fit.stationary;
      const dot = s.kind === 'maximum' ? '#16a34a' : s.kind === 'minimum' ? '#dc2626' : '#64748b';
      html += `<div class="asm-stat-line">
        <span class="asm-series-dot" style="background:${dot}"></span>
        <strong>Stationary point (${esc(s.kind)})</strong>
        <span class="asm-stat-chip">X = ${fmt(s.x)}</span>
        <span class="asm-stat-chip">Y = ${fmt(s.y)}</span>
        <span class="asm-stat-chip">predicted Z = ${fmt(s.z)}</span>
      </div>`;
    }
  } else {
    // Plane
    const c = fit.coeffs;
    const title = fit.degenerate ? 'Plane (reduced — X &amp; Y collinear)' : 'Bilinear Plane';
    html += `<div class="asm-stat-line" style="border-top:1px solid var(--border);padding-top:8px;margin-top:6px"><strong>${title}</strong></div>
      <div class="asm-stat-line">
        <span class="asm-stat-chip">R² = ${fit.r2.toFixed(3)}</span>
        <span class="asm-stat-chip">n = ${fit.n}</span>
        <span class="asm-stat-chip">z = ${fmt(c.intercept)}${c.x?` + ${fmt(c.x)}·X`:''}${c.y?` + ${fmt(c.y)}·Y`:''}${c.xy?` + ${fmt(c.xy)}·XY`:''}</span>
      </div>
      ${fit.degenerate ? `<div class="asm-stat-line" style="color:var(--dk-amber-fg, #92400e);font-size:11.5px"><span class="fl-warn" aria-hidden="true"></span> X and Y are highly correlated in this data — fit reduced to the dominant factor.</div>` : ''}`;
  }
  _asmSetStatsHtml(panel, html);
}

// Close on Esc; toggle sidebar with [
document.addEventListener('keydown', (e) => {
  if (!_asmAnalyze.open) return;
  if (e.key === 'Escape') {
    // An open dropdown takes Esc first; Analyze stays open.
    if (_flDdOpen) { e.preventDefault(); _flDdClose(); return; }
    // A drag-zoom is the most recent, most local thing Esc can undo, so it
    // goes first (the scatter's zoom lives in the axis ranges, which the zoom
    // helper's own Esc can't see); the next Esc closes Analyze as before.
    if (_asmAnalyze.view === 'scatter' && _asmAnalyze._zoomed && !_asmKeyTargetIsTyping(e.target)) {
      e.preventDefault();
      _asmAnalyze.xMin = ''; _asmAnalyze.xMax = ''; _asmAnalyze.yMin = ''; _asmAnalyze.yMax = '';
      _asmAnalyze._zoomed = false;
      _asmRenderAnalyze();
      return;
    }
    asmCloseAnalyze(); return;
  }
  if (e.key === '[' && !_asmKeyTargetIsTyping(e.target)) {
    e.preventDefault();
    _asmToggleSidebar();
  }
});

// Suppress shortcut when the focus is in a form field — so typing "[" in
// a slider's numeric input doesn't collapse the sidebar mid-edit.
function _asmKeyTargetIsTyping(t) {
  if (!t) return false;
  const tag = (t.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}

// Collapse / expand the Analyze left sidebar. Persisted to db.assembler
// so the user's preference sticks across sessions.
// Label on the sidebar's folder tab (vertical text). The tab is permanent — it
// rides the panel's edge in BOTH states rather than swapping to a chevron, so
// there is only ever one control and it never changes shape.
const _ASM_SIDEBAR_TAB = 'Filters';

function _asmToggleSidebar() {
  if (!db.assembler) db.assembler = {};
  const collapsed = !db.assembler.sidebarCollapsed;
  db.assembler.sidebarCollapsed = collapsed;
  saveDB();
  const nudge = () => {
    // Charts were sized to the previous main-pane width; nudge a resize so
    // Chart.js / the 3D canvas pick up the new one.
    if (window._asmScatterChart?.resize) window._asmScatterChart.resize();
    if (_asmAnalyze.view === '3d') _asmDraw3D();
    if (_asmAnalyze.view === 'heatmap') _asmDrawHeatmap();
  };
  // Toggle IN PLACE rather than re-rendering. _asmRenderAnalyze() replaces the
  // overlay wholesale, which would hand CSS a brand-new element with no previous
  // width to interpolate from — the panel would just snap. Nothing in the
  // sidebar's contents depends on the collapsed flag (they're only hidden), so
  // mutating the existing node is both cheaper and what makes the tween possible.
  const aside = document.querySelector('#asm-analyze-overlay .asm-analyze-sidebar');
  // Sibling of the aside now, not a child — see the markup note.
  const btn = document.querySelector('#asm-analyze-overlay .asm-sidebar-toggle');
  if (!aside || !btn) { _asmRenderAnalyze(); requestAnimationFrame(nudge); return; }
  aside.classList.toggle('asm-sidebar-collapsed', collapsed);
  btn.setAttribute('data-tip', collapsed ? flMsg('ui.asm.expand_sidebar', null, "Expand filter sidebar (press [)") : flMsg('ui.asm.collapse_sidebar', null, "Collapse filter sidebar (press [)"));
  btn.setAttribute('aria-expanded', String(!collapsed));
  // Resize the charts AFTER the width tween settles, not during — mid-flight the
  // main pane is still moving, so anything measured now is immediately stale.
  let done = false;
  const finish = () => {
    if (done) return; done = true;
    aside.removeEventListener('transitionend', onEnd);
    nudge();
  };
  const onEnd = (e) => { if (e.target === aside && e.propertyName === 'width') finish(); };
  aside.addEventListener('transitionend', onEnd);
  setTimeout(finish, 420);        // fallback: transitionend can be skipped entirely
}

// ---- Saved views ----

// A filter that is exactly one project's formulas: that project's id (a view then follows the project), else null.
function _asmProjectFormulaIds(pid) { return (db.formulations || []).filter(f => f && !f._trashed && !f.deletedAt && f.projectId === pid).map(f => f.id); }
function _asmWholeProjectOf(ids) {
  if (!Array.isArray(ids) || !ids.length) return null;
  const f0 = (db.formulations || []).find(f => f.id === ids[0]);
  const pid = f0 && f0.projectId;
  if (!pid) return null;
  const all = _asmProjectFormulaIds(pid), want = new Set(ids);
  return all.length === want.size && all.every(id => want.has(id)) ? pid : null;
}
// The matrix + Analyze settings a saved view keeps (Mine or Shared).
function _asmViewConfig() {
  const asm = asmInit();
  return {
    rowGrain: asm.rowGrain, viewPreset: asm.viewPreset,
    hiddenCols: [...asm.hiddenCols],
    aggregation: { ...asm.aggregation }, reduction: { ...asm.reduction },
    pivoted: { ...asm.pivoted }, highlight: { ...asm.highlight },
    sortCol: asm.sortCol, sortDir: asm.sortDir,
    zoom: asm.zoom,
    filterFormulationIds: [...asm.filterFormulationIds],
    filterProjectId: _asmWholeProjectOf(asm.filterFormulationIds),
    // Analyze overlay settings (tab, axes, trendline, heatmap, contour,
    // designer, annotations…) so a view reopens the analysis, not just the grid.
    analyze: _asmAnalyzeSnapshot(_ASM_VIEW_SKIP_ANALYZE),
    // Jun, 4 Nov: whether the plot was up, so a view (and a discussion on it) opens on the plot it was saved on.
    analyzeOpen: !!_asmAnalyze.open,
  };
}

// Save, load, rename, share: the Views menu (js/saved-views.js). DOE's views keep their settings in config.
function asmSaveView() { if (typeof flSvSave === 'function') flSvSave('doe'); }

function asmLoadView(name) {
  if (!name) return;
  const asm = asmInit();
  const v = asm.savedViews.find(v => v.name === name);
  if (!v) return;
  _asmApplyView(asm, v, false);
}

// The matrix part of a view (no Analyze): when loading one leaves it as it was, the matrix isn't drawn again.
function _asmViewGridKey() {
  try { if (typeof _asmViewConfig !== 'function') return null; const { analyze, analyzeOpen, ...g } = _asmViewConfig(); return JSON.stringify(g); } catch (_) { return null; }
}
function _asmApplyView(asm, v, shared) {
  const { analyze: _savedAnalyze, ...gridConfig } = v.config || {};
  const _gridWas = _asmViewGridKey();
  // A shared view is someone else's: only the settings a view saves (_asmViewConfig), never other matrix state.
  if (shared) { for (const k of ['rowGrain', 'viewPreset', 'sortCol', 'sortDir', 'zoom']) if (gridConfig[k] !== undefined) asm[k] = gridConfig[k]; }
  else Object.assign(asm, gridConfig);
  // Defensive: ensure objects are fresh copies so subsequent edits don't mutate the saved view
  asm.hiddenCols = [...(v.config.hiddenCols || [])];
  asm.aggregation = { ...(v.config.aggregation || {}) };
  asm.reduction = { ...(v.config.reduction || {}) };
  asm.pivoted = { ...(v.config.pivoted || {}) };
  asm.highlight = { ...(v.config.highlight || {}) };
  const _savedIds = [...(v.config.filterFormulationIds || [])];
  const _live = new Set((db.formulations || []).map(f => f.id));
  asm.filterFormulationIds = _savedIds.filter(id => _live.has(id));
  // Saved on a whole project: the project as it is now, runs made since included (dogfood 15 Dec: a view froze 61 ids).
  const _vp = v.config.filterProjectId && (db.projects || []).find(p => p.id === v.config.filterProjectId);
  if (_vp) { const now = _asmProjectFormulaIds(_vp.id); if (now.length) { asm.filterFormulationIds = now; _savedIds.length = 0; } }
  const _dropped = _savedIds.length - asm.filterFormulationIds.length;
  if (_dropped > 0 && !shared) setTimeout(() => { if (typeof toast === 'function') toast(flMsg('ui.asm.loaded_missing_formulas', { name: v.name, n: _dropped }, `Loaded "${v.name}" — but ${_dropped} formula${_dropped === 1 ? '' : 's'} from the view couldn't be found (deleted since save). The rest were restored.`)); }, 100);
  // Views saved before Analyze settings were included leave the current ones as-is.
  if (_savedAnalyze && typeof _savedAnalyze === 'object') {
    // A setting the view doesn't have was at its default when it was saved: back to the default, not left as this
    // person had it, so the view shows what its author saw.
    const full = _asmViewAnalyzeFull(_savedAnalyze);
    for (const k of _ASM_ANALYZE_PERSIST_KEYS) {
      if (_ASM_VIEW_SKIP_ANALYZE.includes(k)) continue;
      const sv = full[k];
      _asmAnalyze[k] = (sv && typeof sv === 'object') ? JSON.parse(JSON.stringify(sv)) : sv;
    }
    _asmPersistAnalyzeState();
  }
  saveDB();
  // Jun, 4 Nov ("view loading from comments is very slow"): a comment's screen usually differs only in the plot, and
  // redrawing the whole matrix under it cost ~0.4 s. Same matrix, on its page: only the plot is drawn again.
  const _gridSame = _gridWas !== null && _asmViewGridKey() === _gridWas && typeof currentView !== 'undefined' && currentView === 'doe-matrix' && !!document.querySelector('#content .asm-wrap, #content table');
  if (!_gridSame) renderDoeMatrix();
  // Views saved before 4 Nov have no analyzeOpen and leave the plot as it is.
  const _wantOpen = typeof v.config.analyzeOpen === 'boolean' ? v.config.analyzeOpen : null;
  if (_wantOpen === true && !_asmAnalyze.open && typeof asmOpenScatter === 'function') asmOpenScatter();
  else if (_wantOpen === false && _asmAnalyze.open && typeof asmCloseAnalyze === 'function') asmCloseAnalyze();
  else if (_savedAnalyze && _asmAnalyze.open && typeof _asmRenderAnalyze === 'function') _asmRenderAnalyze();
}

if (typeof flSvRegister === 'function') flSvRegister('doe', {
  label: 'DOE Matrix', field: 'config',
  saveSub: flMsg('ui.asm.save_sub', null, "Rows, columns, statistics and plot"),
  mine: () => asmInit().savedViews,
  setMine: (list) => { asmInit().savedViews = list; },
  capture: () => _asmViewConfig(),
  // For comparing a view with the screen (js/talk.js): the Analyze settings in full, unset ones at their defaults.
  normalize: (c) => (c && c.analyze ? { ...c, analyze: _asmViewAnalyzeFull(c.analyze) } : c),
  // A shared view is someone else's: missing formulas skipped quietly, only a view's own keys taken.
  // An Analyze view always lands on Analyze: from Generate, a comment's view loaded out of sight.
  apply: (config, o) => {
    const asm = asmInit(), wasGen = asm.matrixTab === 'generate';
    if (wasGen) asm.matrixTab = 'analyze';
    _asmApplyView(asm, { name: o.name, config }, o.shared);
    if (wasGen && typeof renderDoeMatrix === 'function') renderDoeMatrix();
  },
  sub: (c) => _ASM_SV_GRAIN[c.rowGrain] || '',
  ids: (c) => c.filterFormulationIds || [],
  // Names from the setup: the plot's axes, the project the picked formulas share, the first picks, the grain.
  suggest: (c) => {
    const { fs, proj, x, y, plot } = _asmSvFacts(c), out = [];
    const grain = (_ASM_SV_GRAIN[c.rowGrain] || flMsg('ui.asm.grain_formula_rows', null, "Formula rows")).replace(' rows', '');
    if (x && y && /scatter|3d|contour/.test(plot)) out.push(`${y} vs ${x}${proj ? ` — ${proj}` : ''}`);
    // Named for the plot it opens on (dogfood 15 Dec: a Design Space view was offered "… — formula matrix").
    const _plotName = c.analyzeOpen !== false && /designspace|designer/.test(plot) ? _ASM_SV_PLOT[plot] : '';
    if (_plotName) out.push(`${proj || grain + 's'} — ${_plotName}`);
    if (proj) out.push(`${proj} — ${grain.toLowerCase()} matrix`);
    if (fs.length) out.push(flSvListNames(flSvPickNames(fs.map(f => f.name)).names, 48, ' & '));
    if (plot === 'heatmap') out.push(`Correlations — ${proj || grain.toLowerCase() + 's'}`);
    out.push(`${grain} matrix`);
    return out;
  },
  summary: (c) => {
    const { fs, x, y, plot } = _asmSvFacts(c);
    return [[flMsg('ui.asm.row_label', null, "Rows"), _ASM_SV_GRAIN[c.rowGrain] || flMsg('ui.asm.grain_formula_rows', null, "Formula rows")], ['Formulas', fs.length ? `${fs.length} picked` : flMsg('ui.asm.all', null, "All")],
      [flMsg('ui.asm.columns', null, "Columns"), (c.hiddenCols || []).length ? `${c.hiddenCols.length} hidden` : flMsg('ui.asm.all_shown', null, "All shown")],
      ['Analyze', [_ASM_SV_PLOT[plot] || '', x && y && /scatter|3d|contour/.test(plot) ? `${y} vs ${x}` : '', c.analyzeOpen === true ? flMsg('ui.asm.opens_on_plot', null, "opens on the plot") : c.analyzeOpen === false ? flMsg('ui.asm.matrix_only', null, "matrix only") : ''].filter(Boolean).join(' · ') || flMsg('ui.stab.not_set', null, "(not set)")]];
  },
});
const _ASM_SV_GRAIN = { formulation: flMsg('ui.asm.grain_formula_rows', null, "Formula rows"), batch: flMsg('ui.asm.grain_batch_rows', null, "Batch rows"), sample: flMsg('ui.asm.grain_sample_rows', null, "Sample rows"), test: flMsg('ui.asm.grain_test_rows', null, "Test rows"), testResult: flMsg('ui.asm.grain_test_rows', null, "Test rows") };
const _ASM_SV_PLOT = { scatter: flMsg('ui.asm.scatter_label', null, "Scatter"), heatmap: flMsg('ui.asm.corr_heatmap', null, "Correlation heatmap"), '3d': '3D', contour: flMsg('ui.asm.contour_label', null, "Contour"), designer: flMsg('ui.asm.designer_label', null, "Designer"), designspace: flMsg('ui.dash.panel.design_space', null, "Design Space") };
const _asmSvShort = (t) => (typeof flSvClip === 'function' ? flSvClip(t, 28) : String(t || ''));   // whole words, never "…"
function _asmSvFacts(c) {
  const byId = new Map((db.formulations || []).map(f => [f.id, f]));
  // Open records only (SV3): a restricted project's formulas and name never go into a suggested name.
  const open = typeof flSvOpenIds === 'function' ? flSvOpenIds(c.filterFormulationIds || []) : (c.filterFormulationIds || []);
  const fs = open.map(id => byId.get(id)).filter(Boolean);
  const pids = [...new Set(fs.map(f => f.projectId).filter(Boolean))];
  const proj = pids.length === 1 && typeof flSvOpenProjectName === 'function' ? flSvOpenProjectName(pids[0]) : '';
  const cols = (typeof _asmState !== 'undefined' && _asmState && _asmState.visibleCols) || [];
  const lbl = (k) => { const col = k && cols.find(x => x.key === k); return col ? String(col.label || '').replace(/\s*\(.*\)\s*$/, '') : ''; };
  const an = c.analyze || {};
  return { fs, proj, x: _asmSvShort(lbl(an.xKey)), y: _asmSvShort(lbl(an.yKey)), plot: an.view || '' };
}

// ---- Row grain selector ----

// Send a table's multi-selection to the DOE Matrix: scope the matrix to exactly
// those rows at their grain, then open it. Called from the Formulas / Samples /
// Batches (…and later Test Reports) bulk bars.
// sync-exempt: writes db.assembler (device-local analysis-view state, not synced).
function asmSendSelectionToDoe(grain, ids) {
  ids = (ids || []).filter(Boolean);
  if (!ids.length) { if (typeof toast === 'function') toast(flMsg('ui.asm.select_row_first', null, "Select at least one row first.")); return; }
  if (!['formulation','lineageRoot','batch','sample','test'].includes(grain)) return;
  const asm = (typeof asmInit === 'function') ? asmInit() : (db.assembler ||= {});
  // Coming from ELSEWHERE, navigate() pushes the back-stack entry itself. Coming
  // from inside DOE Matrix (the Runs button on a saved design sits on the
  // Generate tab) it does not: navigate() skips history when the destination is
  // the view you are already on, so the tab would flip with nothing to go back
  // to. Record the tab we are leaving in that case.
  const _prevTab = asm.matrixTab || 'analyze';
  if (typeof currentView !== 'undefined' && currentView === 'doe-matrix'
      && _prevTab !== 'analyze' && typeof pushNavHistory === 'function') {
    pushNavHistory('doe-matrix', { _restoreTab: _prevTab }, _asmDoeReturnHint);
  }
  _asmDoeReturnHint = null;
  asm.matrixTab   = 'analyze';     // rows = existing runs → the Analyze surface (not Generate)
  asm.rowGrain    = grain;
  asm.scopeGrain  = grain;
  asm.scopeRowIds = ids.slice();
  asm.scopeFrom   = 'sent';
  asm.filterFormulationIds = [];   // the scope supersedes the by-formula sidebar filter
  saveDB();
  if (typeof navigate === 'function') navigate('doe-matrix');
}
// sync-exempt: writes db.assembler (device-local analysis-view state, not synced).
function asmClearScope() {
  const asm = (typeof asmInit === 'function') ? asmInit() : db.assembler;
  if (!asm) return;
  asm.scopeRowIds = [];
  asm.scopeGrain  = '';
  asm.scopeFrom   = '';
  saveDB();
  if (typeof renderDoeMatrix === 'function') renderDoeMatrix();
}
function setAsmRowGrain(grain) {
  if (!['formulation','lineageRoot','batch','sample','test','paste'].includes(grain)) return;
  const asm = asmInit();
  const prevGrain = asm.rowGrain || 'sample';
  // Paste grain is a fundamentally different surface (the "analyze any
  // table" workspace) — switching to/from it should be on the nav back-
  // stack so the app/browser back button returns to the prior grain
  // instead of leaving DOE Matrix entirely (which would land on whatever
  // the user navigated from, e.g. Ingredients Library). Crossing between
  // the analytical grains (formulation / batch / sample / test) is just
  // a re-projection of the same data and stays off-history.
  if (grain !== prevGrain && (grain === 'paste' || prevGrain === 'paste')) {
    if (typeof pushNavHistory === 'function') {
      pushNavHistory('doe-matrix', { _restoreGrain: prevGrain });
    }
  }
  asm.rowGrain = grain;
  saveDB();
  // Each grain projects a different set of meta columns (sample has
  // sampleId/formulationName/batchId/...; batch has batchId/parentBatchId/
  // process/...; etc.). The named view presets compute hiddenCols against
  // the CURRENT grain's column list — when the grain changes, the same
  // hiddenCols list no longer covers the new grain's meta keys, so columns
  // that should be hidden by the preset (e.g. "ID + Composition + Tests"
  // should show only the ID meta col) leak through and look like the ID
  // column "expanded" with extra metadata. Reapply the preset on grain
  // switch so hiddenCols is rebuilt against the new column universe.
  // 'custom' = user has manually toggled columns; preserve their choices.
  if (grain !== prevGrain && grain !== 'paste' && prevGrain !== 'paste') {
    const preset = asm.viewPreset || 'custom';
    if (preset !== 'custom') {
      setAsmPreset(preset); // calls renderDoeMatrix internally
      return;
    }
  }
  renderDoeMatrix();
}

// (The paste shell — _asmRenderPaste / _asmPasteTableHtml / _asmOpenPasteModal
//  / _asmClearPaste / _asmPasteEmptyHtml — lives in assembler-paste.js.)

// ---- Column header popup (aggregation + reduction + hide) ----

function asmToggleColMenu(btn, colKey) {
  const menu = btn.parentElement.querySelector('.asm-col-menu');
  // Close any OTHER open menu (compare by identity — the cog is a sibling of its
  // menu, not a descendant, so a contains(btn) check would close our own menu).
  document.querySelectorAll('.asm-col-menu.open').forEach(m => { if (m !== menu) _asmCloseColMenu(m); });
  if (!menu) return;
  if (menu.classList.contains('open')) { _asmCloseColMenu(menu); return; }
  // Open with FIXED positioning anchored to the cog. The matrix lives inside an
  // overflow:auto scroll container, so an absolutely-positioned dropdown gets
  // clipped by it — position:fixed escapes every overflow ancestor. (The menu
  // also ships with inline display:none and there is no CSS backing the .open
  // class, so we must drive display + coords here rather than via a stylesheet.)
  menu.style.display = 'block';
  menu.style.position = 'fixed';
  menu.style.right = 'auto';
  menu.style.zIndex = '50';
  const r = btn.getBoundingClientRect();
  const mw = menu.offsetWidth || 260;
  const mh = menu.offsetHeight || 0;
  // Left clamp = the CONTENT area's left edge, not the viewport — otherwise a
  // left-side column's cog (factor / ID columns) right-aligns the menu under the
  // left nav panel and clips it. Clamping here makes it open rightward instead.
  const contentEl = document.getElementById('content') || document.querySelector('main');
  const contentLeft = contentEl ? contentEl.getBoundingClientRect().left : 8;
  const minLeft = Math.max(8, contentLeft + 4);
  let left = r.right - mw;                          // right-align the menu to the cog
  const maxLeft = window.innerWidth - 8 - mw;
  if (left > maxLeft) left = maxLeft;
  if (left < minLeft) left = minLeft;
  let top = r.bottom + 2;
  if (mh && top + mh > window.innerHeight - 8) {    // flip above if it would overflow the bottom
    const up = r.top - mh - 2;
    if (up > 8) top = up;
  }
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  menu.classList.add('open');
}

function _asmCloseColMenu(menu) {
  menu.classList.remove('open');
  menu.style.display = 'none';
}

(function _asmInitColMenuOutsideClick() {
  if (window._asmColMenuInit) return;
  window._asmColMenuInit = true;
  document.addEventListener('click', (e) => {
    if (e.target.closest('.asm-col-menu-wrap')) return;
    document.querySelectorAll('.asm-col-menu.open').forEach(_asmCloseColMenu);
  });
})();

function asmSetAgg(colKey, fn) {
  const asm = asmInit();
  asm.aggregation[colKey] = fn;
  saveDB();
  _asmRenderPreservingScroll();
}

// Back to default (Jun, 2026-10-18: "if the table is modified, is there a quick way to return to
// default setting for column data config: min max mean etc?"). A column's data settings are its
// statistic, reduction and run spreading (stored by base key) and its spec colouring and custom
// range (by column key). Re-picking the default value counts as default. Layout (hidden, pinned,
// widths), sort, overrides and computed / factor columns are not data settings and stay.
// The statistic only means something where a cell gathers several values: composition and test
// result columns (27f). Cost / kg, ƒx, computed and factor columns hold one value per row, so their
// menus don't offer it, and a pick saved there before doesn't count as a change.
function _asmColHasAgg(c) { return !!c && (c.key.startsWith('ing:') || c.key.startsWith('param:')); }
function _asmColCustomized(c, asm) {
  const base = c.pivotedFromKey || c.key;
  const agg = _asmColHasAgg(c) ? asm.aggregation?.[base] : null, red = asm.reduction?.[base];
  return !!((agg && agg !== _asmDefaultAgg(c))
    || (red && red !== (_asmDefaultReduction(c, c.sampleMeasurement) || ''))
    || asm.pivoted?.[base] || asm.highlight?.[c.key] || asm.highlightRules?.[c.key]);
}
// Counted as the table shows them (Jun, 2026-10-18: "reset says 1 but 3 columns have reset"): a
// result split by run condition is three columns with one shared setting, and all three carry ↺.
function _asmCustomizedCount(cols, asm) {
  return (cols || []).filter(c => _asmColCustomized(c, asm)).length;
}
function asmResetColSettings(colKey) {
  const asm = asmInit();
  const base = String(colKey).split('|')[0];
  [asm.aggregation, asm.reduction, asm.pivoted].forEach(m => { if (m) delete m[base]; });
  [asm.highlight, asm.highlightRules].forEach(m => {
    if (m) Object.keys(m).forEach(k => { if (k === colKey || k === base || k.startsWith(base + '|')) delete m[k]; });
  });
  saveDB();
  _asmRenderPreservingScroll();
}
function asmResetAllColSettings(n) {
  const go = () => {
    const asm = asmInit();
    asm.aggregation = {}; asm.reduction = {}; asm.pivoted = {}; asm.highlight = {}; asm.highlightRules = {};
    saveDB();
    _asmRenderPreservingScroll();
    if (typeof toast === 'function') toast(flMsg('ui.asm.cols_default_restored', { n }, `${n} column${n === 1 ? '' : 's'} back to their default settings.`));
  };
  if (typeof confirmDataAction !== 'function') { go(); return; }
  confirmDataAction({
    title: flMsg('ui.asm.reset_col_settings', null, "Reset column settings"),
    message: flMsg('ui.asm.reset_cols_q', { n }, `Put ${n} column${n === 1 ? '' : 's'} back to their defaults: the statistic (mean for numbers, first for text), the time-series / distribution reduction, spread runs and spec colouring. Hidden, pinned and resized columns, the sort, cell overrides and your computed and factor columns stay as they are.`),
    confirmLabel: 'Reset', onConfirm: go,
  });
}

function asmSetReduction(colKey, fn) {
  const asm = asmInit();
  asm.reduction[colKey] = fn;
  saveDB();
  _asmRenderPreservingScroll();
}

function asmHideCol(colKey) {
  const asm = asmInit();
  asm.hiddenCols = [...new Set([...(asm.hiddenCols || []), colKey])];
  asm.viewPreset = 'custom'; // manual edit <span class="fl-ar fl-ar-e"></span> switch preset to custom
  saveDB();
  _asmRenderPreservingScroll();
}

function asmTogglePivot(colKey) {
  const asm = asmInit();
  const base = colKey.split('|')[0]; // always store/lookup by the base param key
  if (asm.pivoted[base]) delete asm.pivoted[base];
  else asm.pivoted[base] = true;
  saveDB();
  _asmRenderPreservingScroll();
}

// ---- Column config + filter modals (unchanged behavior, grouped cols) ----

function asmOpenColConfig() {
  const asm = asmInit();
  const hidden = new Set(asm.hiddenCols || []);
  const { metaCols, ingCols, paramCols } = _asmCols;
  // Theoretical (ƒx) parameters are conceptually distinct from MEASURED test
  // results — they're computed/predicted, not empirical — so they get their own
  // group with a one-click show/hide-all, rather than being buried in the Test
  // Parameters list. (They still share the paramCols pool everywhere else, so
  // analysis input/output classification by the `theo:` key prefix is unchanged.)
  const theoCols = paramCols.filter(c => c.type === 'theoretical');
  const factorCols = paramCols.filter(c => c.type === 'factor');
  const testCols = paramCols.filter(c => c.type !== 'theoretical' && c.type !== 'factor');

  // gid is a plain CSS identifier (meta/comp/test/theo) so the per-group
  // All/None buttons can target [data-cgroup=<gid>] without quote nesting.
  const group = (title, cols, color, gid) => !cols.length ? '' : `
    <div style="margin-bottom:16px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
        <span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:${color}">${title}</span>
        <span style="font-size:11px;color:var(--text-muted)">${cols.length}</span>
        <span style="margin-left:auto;display:flex;gap:6px">
          <button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:1px 8px;font-size:11px" onclick="document.querySelectorAll('[data-cgroup=${gid}]').forEach(cb=>cb.checked=true)">All</button>
          <button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:1px 8px;font-size:11px" onclick="document.querySelectorAll('[data-cgroup=${gid}]').forEach(cb=>cb.checked=false)">None</button>
        </span>
      </div>
      <div style="display:grid;grid-template-columns:18px 1fr 18px 1fr;align-items:center;gap:6px 8px">
        ${cols.map(c => `
          <input type="checkbox" data-ckey="${esc(c.key)}" data-cgroup="${gid}" ${!hidden.has(c.key) ? 'checked' : ''} style="width:14px;height:14px;cursor:pointer;margin:0;justify-self:center" />
          <label style="font-size:13px;cursor:pointer;user-select:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" onclick="this.previousElementSibling.click()">${esc(c.label)}</label>
        `).join('')}
      </div>
    </div>`;

  showModal(flMsg('ui.asm.configure_cols', null, "Configure Columns"), `
    <div style="display:flex;gap:8px;margin-bottom:14px">
      <button type="button" class="btn btn-secondary btn-sm" onclick="document.querySelectorAll('#modal-backdrop input[data-ckey]').forEach(cb=>cb.checked=true)">${flMsg('ui.asm.select_all', null, "Select All")}</button>
      <button type="button" class="btn btn-secondary btn-sm" onclick="document.querySelectorAll('#modal-backdrop input[data-ckey]').forEach(cb=>cb.checked=false)">${flMsg('ui.asm.deselect_all', null, "Deselect All")}</button>
    </div>
    <div style="max-height:480px;overflow-y:auto;padding-right:6px">
      ${group('Metadata', metaCols, '#2563eb', 'meta')}
      ${group(flMsg('ui.asm.process_factors', null, "Process factors (inputs)"), factorCols, '#4338ca', 'factor')}
      ${group('Composition', ingCols, '#15803d', 'comp')}
      ${group('Test Parameters', testCols, '#7e22ce', 'test')}
      ${group(flMsg('ui.asm.theo_params', null, "ƒx Theoretical parameters"), theoCols, '#4f46e5', 'theo')}
    </div>`, () => {
    // Scope to the modal's own checkboxes — the matrix TABLE also carries
    // [data-ckey] on its <th>/<td> cells (drag-reorder + pin), and a bare
    // document-wide query would sweep those non-checkbox nodes in. They have
    // `checked === undefined` → `!cb.checked` is true → every column key would
    // land in hiddenCols and hide all columns (0/N). Narrow to modal inputs.
    const modal = document.getElementById('modal-backdrop') || document;
    asm.hiddenCols = [...modal.querySelectorAll('input[type="checkbox"][data-ckey]')]
      .filter(cb => !cb.checked).map(cb => cb.dataset.ckey);
    asm.viewPreset = 'custom';
    saveDB(); _asmRenderPreservingScroll();
  }, false);
}

// Filter modal state (lives only while the modal is open). The "selected"
// set tracks which formula IDs the user wants included in the matrix —
// "All checked" means filterFormulationIds: [] in the saved state.
let _asmFilterModalState = null;

function asmOpenFilter() {
  const asm = asmInit();
  // Initial selection: if filterFormulationIds is empty, treat as "all selected"
  const stored = new Set(asm.filterFormulationIds || []);
  // Restore previous filter UI state (chips, search, range, group-by) so the
  // user can pick up where they left off after closing the modal.
  const ui = asm.filterUi || {};
  _asmFilterModalState = {
    search: ui.search || '',
    projects:   new Set(ui.projects   || []),
    types:      new Set(ui.types      || []),
    doeFactors: new Set(ui.doeFactors || []),
    ranges: (ui.ranges || []).map(r => ({ ...r })),
    similarTo: ui.similarTo || null,
    groupBy: ui.groupBy || 'project',
    selected: stored.size ? new Set(stored) : new Set(db.formulations.map(f => f.id)),
    // With nothing picked by hand (every formula selected), the selection follows the filters: a project chip then
    // applies that project. Dogfood, 12 Dec: Dan picked the paint project, the button still read "Apply (all
    // formulas)", and only Select only made it filter. Ticking, a group or a bulk action makes the picks his own.
    follow: !stored.size || stored.size >= db.formulations.length,
  };
  const gb = _asmFilterModalState.groupBy;
  const opt = (val, label) =>
    `<option value="${val}"${gb === val ? ' selected' : ''}>${label}</option>`;
  const activeFilterCount =
    _asmFilterModalState.projects.size +
    _asmFilterModalState.types.size +
    _asmFilterModalState.doeFactors.size +
    _asmFilterModalState.ranges.length +
    (_asmFilterModalState.search ? 1 : 0) +
    (_asmFilterModalState.similarTo ? 1 : 0);
  const clearBtn = activeFilterCount
    ? `<button type="button" onclick="_asmFilterResetAll()" class="btn btn-secondary btn-sm" style="margin-left:auto" data-tip="Reset search, chips, range and similar-to back to empty (selection is unchanged)">✕ Clear all filters (${activeFilterCount})</button>`
    : '';

  showModal(flMsg('ui.asm.filter_formula', null, "Filter by Formula"), `
    <div class="asm-filter-grid">
      <!-- ① FIND — search & group -->
      <span class="asm-filter-step">1</span>
      <span class="asm-filter-title" data-tip="Type any text to narrow the list. Group-by changes how matching formulas are bucketed below.">Find</span>
      <div class="asm-filter-body">
        <input type="text" id="asm-fm-search" placeholder="${flMsg('ui.asm.filter_search_ph', null, "Search name, project, type…")}" oninput="_asmFilterUpdate()" class="asm-filter-search" value="${esc(_asmFilterModalState.search)}" />
        <label class="asm-filter-inline-lbl">Group
          <select onchange="_asmFilterModalState.groupBy=this.value;_asmFilterUpdate()" class="asm-filter-mini-select">
            ${opt('none', 'none')}
            ${opt('project', 'Project')}
            ${opt('type', 'Type')}
            ${opt('doeFactor', 'DOE Factor')}
          </select>
        </label>
        ${clearBtn}
      </div>

      <!-- ② FILTER — chips + range -->
      <span class="asm-filter-step">2</span>
      <span class="asm-filter-title" data-tip="Narrow which formulas appear in the list below. Categories combine with AND across rows, OR within a row.">Filter</span>
      <div class="asm-filter-body" id="asm-fm-chips"></div>

      <!-- ③ SELECT — bulk actions + list -->
      <span class="asm-filter-step">3</span>
      <span class="asm-filter-title" data-tip="Choose which of the visible formulas to include in the DOE Matrix.">Select</span>
      <div class="asm-filter-body">
        <div class="asm-filter-bulk-row">
          <span class="asm-filter-bulk-label">${flMsg('ui.asm.bulk_actions', null, "Bulk actions")}</span>
          <button type="button" onclick="_asmFilterBulk('all')"    class="btn btn-secondary btn-sm">${flMsg('ui.asm.select_visible', null, "Select all visible")}</button>
          <button type="button" onclick="_asmFilterBulk('none')"   class="btn btn-secondary btn-sm">${flMsg('ui.asm.deselect_visible', null, "Deselect visible")}</button>
          <button type="button" onclick="_asmFilterBulk('invert')" class="btn btn-secondary btn-sm">Invert</button>
          <button type="button" onclick="_asmFilterBulk('only')"   class="btn btn-secondary btn-sm" data-tip="Replace selection with only the currently visible formulas (deselects everything else)">Select only</button>
          <span id="asm-fm-count" class="asm-filter-count"></span>
        </div>
        <div id="asm-fm-list" class="asm-filter-list"></div>
      </div>
    </div>
  `, () => {
    const all = db.formulations.length;
    // Only formulas that still exist count (a selection can hold ids deleted since).
    const sel = db.formulations.filter(f => _asmFilterModalState.selected.has(f.id)).map(f => f.id);
    // Zero selected must not fall through to [] — that means "no filter" = all
    // formulas, the opposite of what was asked. Keep the modal open (the OK
    // button is disabled too; this also covers Enter).
    if (!sel.length) { typeof flRefuse === 'function' ? flRefuse(flMsg('ui.asm.select_formula_or_all_visible', null, "Select at least one formula, or use Select all visible.")) : toast(flMsg('ui.asm.select_formula_or_all_visible', null, "Select at least one formula, or use Select all visible.")); return false; }
    // Everything selected → store [] ("no filter"), so formulas added later are included.
    asm.filterFormulationIds = sel.length === all ? [] : sel;
    // A new filter decides the rows: drop formulas "sent here from the list" earlier. Kept, the two intersected
    // (dogfood, 12 Dec: 8 sent degreaser runs × 61 paint runs = an empty matrix that asked for numeric columns).
    if (asm.scopeGrain === 'formulation' && (asm.scopeRowIds || []).length) {
      const n = asm.scopeRowIds.length;
      asm.scopeRowIds = []; asm.scopeGrain = ''; asm.scopeFrom = '';
      if (typeof toast === 'function') toast(flMsg('ui.asm.filter_sent_unlimited', { n }, `Showing your filter. The ${n} formula${n === 1 ? '' : 's'} sent here earlier ${n === 1 ? 'is' : 'are'} no longer a limit.`));
    }
    // Persist the filter UI so reopening the modal shows the same chips,
    // search text, ranges, group-by and similar-to highlight.
    asm.filterUi = {
      search:     _asmFilterModalState.search,
      projects:   [..._asmFilterModalState.projects],
      types:      [..._asmFilterModalState.types],
      doeFactors: [..._asmFilterModalState.doeFactors],
      ranges:     _asmFilterModalState.ranges.map(r => ({ ...r })),
      similarTo:  _asmFilterModalState.similarTo,
      groupBy:    _asmFilterModalState.groupBy,
    };
    _asmFilterModalState = null;
    saveDB();
    renderDoeMatrix();
  }, true, null, flMsg('ui.asm.apply_filter', null, "Apply filter"));  // wide modal; _asmFilterUpdate keeps the label's count current
  // Initial render of chips + list
  requestAnimationFrame(_asmFilterUpdate);
}

// Reset all filter UI controls (chips, search, range, similar-to) back to
// empty without touching the user's current selection. Re-renders the modal
// in place so the chip count and Clear button refresh.
function _asmFilterResetAll() {
  const st = _asmFilterModalState;
  if (!st) return;
  st.search = '';
  st.projects.clear();
  st.types.clear();
  st.doeFactors.clear();
  st.ranges = [];
  st.similarTo = null;
  const inp = document.getElementById('asm-fm-search');
  if (inp) inp.value = '';
  // Close + reopen so the header "Clear all" badge count updates and the
  // search input value attribute reflects the empty state.
  closeModal();
  const asm = asmInit();
  asm.filterUi = { search: '', projects: [], types: [], doeFactors: [],
                    ranges: [], similarTo: null, groupBy: st.groupBy };
  saveDB();
  asmOpenFilter();
}

function _asmFilterUpdate() {
  const st = _asmFilterModalState;
  if (!st) return;
  const searchEl = document.getElementById('asm-fm-search');
  st.search = (searchEl?.value || '').trim().toLowerCase();
  // Compute visible formulas based on filters + search
  const visible = db.formulations.filter(f => _asmFilterMatches(f, st));
  if (st.follow) st.selected = new Set(visible.map(f => f.id));
  // Render chips
  const chipsEl = document.getElementById('asm-fm-chips');
  if (chipsEl) chipsEl.innerHTML = _asmFilterChipsHtml();
  // Render list
  const listEl = document.getElementById('asm-fm-list');
  if (listEl) listEl.innerHTML = _asmFilterListHtml(visible);
  // Update count
  const total = db.formulations.length;
  const liveSel = db.formulations.filter(f => st.selected.has(f.id)).length;
  const countEl = document.getElementById('asm-fm-count');
  if (countEl) {
    const inSel = visible.filter(f => st.selected.has(f.id)).length;
    countEl.innerHTML = liveSel
      ? `<strong style="color:var(--dk-blue-fg, #1d4ed8)">${liveSel}</strong> of ${total} selected · ${visible.length} shown`
      : `<strong style="color:var(--dk-red-fg, #b91c1c)">0</strong> of ${total} selected · ${visible.length} shown <span style="color:var(--dk-red-fg, #b91c1c);margin-left:6px">${flMsg('ui.asm.select_one_formula', null, "Select at least one formula, or Select all visible.")}</span>`;
  }
  // Nothing selected is NOT "no filter" (an empty list means all formulas):
  // keep Apply disabled until at least one formula is ticked.
  const okBtn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  if (okBtn) {
    const none = !liveSel;
    okBtn.disabled = none;
    okBtn.title = none ? flMsg('ui.asm.select_one_first', null, "Select at least one formula first") : '';
    // Name the action, and its size. The button read "Save", which promises a
    // thing you can find again later (that is what Saved views are) and says
    // nothing about the matrix being about to change; the 1-2-3 sections then
    // made it read as a wizard, so the obvious guess was "Next" (Jun,
    // 2026-09-20). Not Next: all three sections are on this one screen, so
    // there is no step 4 — the numbers are reading order, the same as the five
    // numbered steps in Generate DOE runs, whose primary likewise names its
    // action ("Generate runs"). Selecting EVERY formula stores [] = no filter,
    // so that case says so instead of claiming to filter to 21 of 21.
    okBtn.textContent = none ? flMsg('ui.asm.apply_filter', null, "Apply filter")
      : liveSel === total ? flMsg('ui.asm.apply_all_formulas', null, "Apply (all formulas)")
      : flMsg('ui.asm.apply_filter_n', { n: liveSel }, `Apply filter (${liveSel})`);
  }
}

function _asmFilterMatches(f, st) {
  if (st.search) {
    const proj = db.projects.find(p => p.id === f.projectId);
    const doeF = (f.customFields || []).find(c => c.name === 'DOE factor')?.value || '';
    const hay = (f.name + ' ' + (proj?.name || '') + ' ' + (f.type || '') + ' ' + doeF).toLowerCase();
    if (!hay.includes(st.search)) return false;
  }
  if (st.projects.size && !st.projects.has(f.projectId)) return false;
  if (st.types.size && !st.types.has(f.type || '')) return false;
  if (st.doeFactors.size) {
    const factor = (f.customFields || []).find(c => c.name === 'DOE factor')?.value || '';
    if (!st.doeFactors.has(factor)) return false;
  }
  if (st.ranges?.length) {
    for (const r of st.ranges) {
      const v = _asmFormulaValueForCol(f, r.colKey);
      if (v == null) return false; // formula doesn't have a value for this col <span class="fl-ar fl-ar-e"></span> excluded
      if (r.min != null && v < r.min) return false;
      if (r.max != null && v > r.max) return false;
    }
  }
  return true;
}

// Extract a numeric value for a formulation × column key. Composition reads
// the amount; parameter aggregates by mean across the formula's samples.
function _asmFormulaValueForCol(f, colKey) {
  if (f && f._pasteRow && colKey.startsWith('param:')) {   // a pasted row in Design Space reads its own cell (36m)
    const v = parseFloat(((f._pasteRow._cells) || {})[colKey]);
    return Number.isFinite(v) ? v : null;
  }
  if (colKey.startsWith('ing:')) {
    const ingId = colKey.slice(4);
    const v = _asmIngredientMap(f).get(ingId);
    return v != null ? v : null;
  }
  if (colKey.startsWith('theo:')) {
    const params = f.theoreticalParameters || [];
    if (!params.length || typeof _tpEvaluateAll !== 'function') return null;
    const name = colKey.slice(5).trim().toLowerCase();
    const hit = params.find(p => String(p.name || '').trim().toLowerCase() === name);
    if (!hit) return null;
    const r = _tpEvaluateAll(params, _tpBuildRows(f.composition || []))[hit.id];
    return (r && !r.error && Number.isFinite(r.value)) ? r.value : null;
  }
  if (colKey.startsWith('param:')) {
    const param = colKey.slice(6);
    const samples = db.samples.filter(s => s.formulationId === f.id);
    // The formula's own recipe only: a reading on an earlier recipe is not this composition's (DF-1222).
    const _all = db.testResults.filter(t => samples.some(s => s.id === t.sampleId));
    const tests = (typeof flRecipeGroups === 'function') ? ((flRecipeGroups(f, _all).find(g => g.current) || {}).tests || []) : _all;
    let ms = tests.flatMap(t => (t.measurements || []).filter(m => m.parameter === param));
    if (!ms.length) return null;
    // The DOE Matrix's own number for this column (12v): its reduction for a
    // curve (raw parseFloat read "12 points" as 12), its 1-based rank for an
    // ordinal, and the primary run-condition arm only (it pooled 25 °C with 40 °C).
    const arms = (typeof _resultArms === 'function') ? _resultArms(tests).get(param) : null;
    const ck = m => flReadingCondKey(m, _asmTestOf(m));
    if (arms && arms.length) { ms = ms.filter(m => ck(m) === arms[0].cond); if (arms[0].words) return null; }
    else {
      // A ranked scale has no numeric arms: the same rule by hand (13r) — no
      // run condition when there is any, else the condition with most readings.
      const n = new Map(); ms.forEach(m => { const k = ck(m); n.set(k, (n.get(k) || 0) + 1); });
      const k0 = [...n.keys()].sort((x, y) => ((x ? 1 : 0) - (y ? 1 : 0)) || (n.get(y) - n.get(x)) || x.localeCompare(y))[0];
      ms = ms.filter(m => ck(m) === k0);
    }
    const red = (db.assembler && db.assembler.reduction && db.assembler.reduction['param:' + param]) || _asmDefaultReduction(null, ms[0]);
    const values = ms.map(m => _toFiniteNum(_asmReduce(m, red))).filter(v => v != null);
    if (!values.length) return null;
    // A ranked scale: its middle grade's place (lower median), never an average (13r).
    if (ms.every(m => m.type === 'ordinal')) { const so = values.slice().sort((a, b) => a - b); return so[Math.floor((so.length - 1) / 2)]; }
    return values.reduce((a, b) => a + b, 0) / values.length;
  }
  return null;
}

// Numeric columns that can be range-filtered: every ingredient + every test parameter present in the library.
function _asmRangeColumnOptions() {
  const ingMap = new Map();
  db.formulations.forEach(f => {
    for (const ingId of _asmIngredientMap(f).keys()) {
      if (!ingMap.has(ingId)) ingMap.set(ingId, db.ingredients.find(i => i.id === ingId)?.name || ingId);
    }
  });
  // Test parameters that have a number (a text result can't take a range), in
  // type groups, A–Z within each, as every parameter picker (FL_PICKER_ORDER, 14 Nov); ingredients
  // A–Z before them. Both lists were one A–Z mix.
  const paramMap = new Map(), pairs = [];
  db.testResults.forEach(t => (t.measurements || []).forEach(m => {
    if (!m.parameter) return;
    if (typeof flMeasNum === 'function' && !Number.isFinite(flMeasNum(m, { ordinal: 'rank' }).value)) return;
    pairs.push({ m, t });
    if (!paramMap.has(m.parameter)) paramMap.set(m.parameter, m.unit || '');
  }));
  const order = (typeof flParamGroupsOf === 'function') ? flParamGroupsOf(pairs, FL_PICKER_ORDER).flatMap(g => g.params) : [];
  const oi = (p) => { const i = order.indexOf(String(p).trim()); return i < 0 ? 1e6 : i; };
  const ings = [...ingMap].map(([id, name]) => ({ key: 'ing:' + id, label: name + ' (%)', group: 'Ingredients' }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const params = [...paramMap].map(([param, unit]) => ({ key: 'param:' + param, label: withUnit(param, unit), group: flMsg('ui.sprint.sec_test_results', null, "Test results"), _o: oi(param) }))
    .sort((a, b) => (a._o - b._o) || a.label.localeCompare(b.label));
  return [...ings, ...params];
}

function _asmFilterAddRange() {
  const colSel = document.getElementById('asm-fm-range-col');
  const colKey = colSel?.value;
  if (!colKey) return;
  const minEl = document.getElementById('asm-fm-range-min');
  const maxEl = document.getElementById('asm-fm-range-max');
  const minRaw = minEl?.value;
  const maxRaw = maxEl?.value;
  if (minRaw === '' && maxRaw === '') {
    toast('Set at least one of min or max.');
    return;
  }
  const label = colSel.options[colSel.selectedIndex]?.text || colKey;
  _asmFilterModalState.ranges.push({
    colKey, label,
    min: minRaw !== '' ? parseFloat(minRaw) : null,
    max: maxRaw !== '' ? parseFloat(maxRaw) : null,
  });
  if (colSel) colSel.value = '';
  if (minEl) minEl.value = '';
  if (maxEl) maxEl.value = '';
  _asmFilterUpdate();
}

function _asmFilterRemoveRange(idx) {
  _asmFilterModalState.ranges.splice(idx, 1);
  _asmFilterUpdate();
}

// ---- Find similar (Euclidean distance on composition vector) ----

function _asmFormulaDistance(a, b) {
  // Compare on the flattened ingredient vector so sub-formulas are
  // judged by their actual leaf chemistry, not their reference.
  const ma = _asmIngredientMap(a);
  const mb = _asmIngredientMap(b);
  const allIngs = new Set([...ma.keys(), ...mb.keys()]);
  let sumSq = 0;
  for (const ingId of allIngs) {
    const va = ma.get(ingId) || 0;
    const vb = mb.get(ingId) || 0;
    sumSq += (va - vb) * (va - vb);
  }
  return Math.sqrt(sumSq);
}

function _asmFilterFindSimilar(fid) {
  _asmFilterModalState.similarTo = fid;
  _asmFilterModalState.similarPick = null;
  _asmFilterUpdate();
}

function _asmFilterClearSimilar() {
  _asmFilterModalState.similarTo = null;
  _asmFilterModalState.similarPick = null;
  _asmFilterUpdate();
}

// Quick picks for "Similar to": the visible formulas ranked by composition
// distance from the reference (the order the list shows). A pick REPLACES the
// selection with the reference + the matches, so it reads as "these are the
// similar ones"; ticking rows by hand afterwards still works (and drops the
// shown cut-off, which would no longer describe the selection).
function _asmFilterSimilarRanked() {
  const st = _asmFilterModalState;
  const ref = st && db.formulations.find(f => f.id === st.similarTo);
  if (!ref) return [];
  return db.formulations.filter(f => f.id !== ref.id && _asmFilterMatches(f, st))
    .map(f => ({ id: f.id, d: _asmFormulaDistance(ref, f) }))
    .sort((a, b) => a.d - b.d);
}
function _asmFilterSelectSimilar(pick) {
  const st = _asmFilterModalState;
  if (!st || !st.similarTo) return;
  const ranked = _asmFilterSimilarRanked();
  const chosen = pick === 'all' ? ranked
    : typeof pick === 'number' ? ranked.slice(0, pick)
    : ranked.filter(x => x.d <= pick.within + 1e-9);          // { within: d }
  st.follow = false;
  st.selected = new Set([st.similarTo, ...chosen.map(x => x.id)]);
  st.similarPick = { label: pick === 'all' ? 'all' : typeof pick === 'number' ? `nearest ${pick}` : 'within',
    cutoff: chosen.length ? chosen[chosen.length - 1].d : null, n: chosen.length };
  _asmFilterUpdate();
}

function _asmFilterChipsHtml() {
  const st = _asmFilterModalState;
  const projects = [...new Set(db.formulations.map(f => f.projectId).filter(Boolean))]
    .map(pid => ({ key: pid, label: db.projects.find(p => p.id === pid)?.name || pid }))
    .filter(p => p.label !== p.key)
    .sort((a, b) => a.label.localeCompare(b.label));
  const types = [...new Set(db.formulations.map(f => (f.type || '').trim()).filter(Boolean))].sort();
  const doeFactors = [...new Set(db.formulations
    .flatMap(f => (f.customFields || []).filter(c => c.name === 'DOE factor').map(c => c.value || ''))
    .filter(Boolean))].sort();

  const groupHtml = (label, items, field) => !items.length ? '' : `
    <div class="asm-filter-subrow">
      <span class="asm-filter-sublbl">${label}</span>
      <div class="asm-filter-subchips">
      ${items.map(item => {
        const key = typeof item === 'string' ? item : item.key;
        const lbl = typeof item === 'string' ? item : item.label;
        const on = st[field].has(key);
        const safe = escJsAttr(key);
        return `<button type="button" onclick="_asmFilterToggleChip('${field}','${safe}')" class="ing-filter-chip${on ? ' on' : ''}">${esc(lbl)}</button>`;
      }).join('')}
      </div>
    </div>`;

  // Range-filter row — single composer + chips for active ranges
  const rangeOpts = _asmRangeColumnOptions();
  const rangeChips = st.ranges.map((r, i) => {
    const lo = r.min != null ? r.min : '−∞';
    const hi = r.max != null ? r.max : '+∞';
    return `<span class="ing-filter-chip on" style="display:inline-flex;align-items:center;gap:6px;padding-right:4px">${esc(r.label)}: ${lo} ↔ ${hi} <span style="cursor:pointer;color:var(--dk-red-fg, #dc2626);font-weight:700;padding:0 4px" onclick="_asmFilterRemoveRange(${i})"><span class="fl-cross" aria-hidden="true"></span></span></span>`;
  }).join('');
  const rangeRow = `<div class="asm-filter-subrow asm-filter-subrow-range">
    <span class="asm-filter-sublbl">Range</span>
    <div class="asm-filter-subchips">
      <select id="asm-fm-range-col" class="asm-filter-range-col">
        <option value="">Column…</option>
        ${[flMsg('ui.col.ingredients', null, "Ingredients"), flMsg('ui.sprint.sec_test_results', null, "Test results")].map(g => { const os = rangeOpts.filter(o => o.group === g); return os.length ? `<optgroup label="${g}">${os.map(o => `<option value="${esc(o.key)}">${esc(o.label)}</option>`).join('')}</optgroup>` : ''; }).join('')}
      </select>
      <input id="asm-fm-range-min" type="number" placeholder="min" class="asm-filter-range-num" />
      <input id="asm-fm-range-max" type="number" placeholder="max" class="asm-filter-range-num" />
      <button type="button" onclick="_asmFilterAddRange()" class="btn btn-secondary btn-sm">+ Add range</button>
      ${rangeChips}
    </div>
  </div>`;

  // Similar-to banner when active
  let similarBanner = '';
  if (st.similarTo) {
    const ref = db.formulations.find(f => f.id === st.similarTo);
    if (ref) {
      // One quiet line: who we're comparing to, the quick picks, and the cut-off
      // they imply. The sort order, the selected count (list header) and the
      // "click a d value" hint live in tooltips, not on the bar.
      const pick = st.similarPick;
      const seg = (val, label) => {
        const on = pick && (val === 'all' ? pick.label === 'all' : pick.label === `nearest ${val}`);
        return `<button type="button" class="asm-sim-seg-btn${on ? ' on' : ''}" onclick="_asmFilterSelectSimilar(${val === 'all' ? "'all'" : val})">${label}</button>`;
      };
      similarBanner = `<div class="asm-filter-similar-banner">
        <span class="asm-sim-ref" data-tip="Listed by composition distance from this formula (d, lower = more alike). Click any row's d to select it and everything closer."><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> Similar to <strong>${esc(ref.name)}</strong></span>
        <span class="asm-sim-lbl">Select nearest</span>
        <span class="asm-sim-seg" role="group" aria-label="Select nearest">${seg(5, '5')}${seg(10, '10')}${seg(20, '20')}${seg('all', 'All')}</span>
        ${pick && pick.cutoff != null ? `<span class="asm-sim-cutoff" data-tip="The farthest selected match">d ≤ ${pick.cutoff.toFixed(2)}</span>` : ''}
        <button type="button" class="asm-sim-x" onclick="_asmFilterClearSimilar()" data-tip="Stop comparing" aria-label="Stop comparing"><span class="fl-cross" aria-hidden="true"></span></button>
      </div>`;
    }
  }

  return `${groupHtml('Project', projects, 'projects')}
    ${groupHtml('Type', types, 'types')}
    ${groupHtml('DOE factor', doeFactors, 'doeFactors')}
    ${rangeRow}
    ${similarBanner}`;
}

function _asmFilterToggleChip(field, value) {
  const st = _asmFilterModalState;
  if (st[field].has(value)) st[field].delete(value);
  else st[field].add(value);
  _asmFilterUpdate();
}

function _asmFilterListHtml(formulas) {
  const st = _asmFilterModalState;
  if (!formulas.length) return `<div style="text-align:center;padding:32px;color:var(--dk-faint, #94a3b8);font-size:13px">${flMsg('ui.asm.no_match', null, "No formulas match the current search / filters.")}</div>`;

  // When similarTo is set, sort by distance ascending and bypass grouping
  // (similarity ordering is the user's primary signal in this mode).
  let workingList = formulas;
  let distances = null;
  if (st.similarTo) {
    const ref = db.formulations.find(f => f.id === st.similarTo);
    if (ref) {
      distances = new Map();
      workingList = formulas.map(f => {
        const d = _asmFormulaDistance(ref, f);
        distances.set(f.id, d);
        return f;
      }).sort((a, b) => distances.get(a.id) - distances.get(b.id));
    }
  }

  const groupOf = (f) => {
    if (st.groupBy === 'project') return db.projects.find(p => p.id === f.projectId)?.name || flMsg('ui.fg.group_no_project', null, "(no project)");
    if (st.groupBy === 'type') return (f.type || flMsg('ui.fg.group_no_type', null, "(no type)")).trim();
    if (st.groupBy === 'doeFactor') return (f.customFields || []).find(c => c.name === 'DOE factor')?.value || '(no DOE factor)';
    return '';
  };

  // Banded (Jun, 7 Dec, after 31s banded the matrix): odd rows white, even rows the shared band, on a WHITE list.
  // The 23 Sep try put the stripe on a gray list, where a banded card all but vanished; the list is white now
  // (#asm-fm-list in css/styles.css). Checked / reference rows keep their own fill.
  const renderRow = (f) => {
    const proj = db.projects.find(p => p.id === f.projectId);
    const doeF = (f.customFields || []).find(c => c.name === 'DOE factor')?.value || '';
    const doeV = (f.customFields || []).find(c => c.name === 'DOE value')?.value || '';
    const sampleCount = db.samples.filter(s => s.formulationId === f.id).length;
    const checked = st.selected.has(f.id);
    const isRef = st.similarTo === f.id;
    const dist = distances?.get(f.id);
    const distChip = (dist != null && !isRef) ? `<button type="button" class="asm-sim-dchip" onclick="event.stopPropagation();event.preventDefault();_asmFilterSelectSimilar({ within: ${dist} })" data-tip="Composition distance from the reference. Click to select this one and everything closer.">d=${dist.toFixed(2)}</button>` : '';
    const refChip = isRef ? `<span style="font-size:10.5px;color:var(--dk-amber-fg, #92400e);background:#fde68a;padding:1px 6px;border-radius:3px;font-weight:700">REF</span>` : '';
    const bg = isRef ? 'background:var(--dk-amber-bg, #fffbeb);border-color:#f59e0b' : checked ? 'background:var(--dk-blue-bg2, #dbeafe);border-color:var(--dk-blue-line, #93c5fd)' : '';
    return `<label data-fid="${f.id}" class="asm-fm-row" style="display:grid;grid-template-columns:18px 1fr auto auto;align-items:center;gap:10px;padding:6px 10px;cursor:pointer;border-radius:4px;border:1px solid transparent;${bg}">
      <input type="checkbox" ${checked ? 'checked' : ''} onclick="event.stopPropagation();_asmFilterToggleOne('${f.id}')" style="width:14px;height:14px;cursor:pointer;justify-self:center" />
      <div style="min-width:0">
        <div style="font-size:13px;font-weight:500;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.name)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:3px;font-size:10.5px">
          ${refChip}
          ${distChip}
          ${proj ? `<span style="background:var(--dk-violet-bg2, #ede9fe);color:var(--dk-violet-fg, #6d28d9);padding:1px 6px;border-radius:3px">${esc(proj.name)}${flProjLockHtml(proj)}</span>` : ''}
          ${f.type ? `<span style="background:var(--dk-blue-bg2, #dbeafe);color:var(--dk-blue-fg, #1d4ed8);padding:1px 6px;border-radius:3px">${esc(f.type)}</span>` : ''}
          ${doeF ? `<span style="background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e);padding:1px 6px;border-radius:3px">${esc(doeF)} = ${esc(doeV)}</span>` : ''}
        </div>
      </div>
      <div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);white-space:nowrap">${sampleCount} sample${sampleCount === 1 ? '' : 's'}</div>
      <button type="button" onclick="event.stopPropagation();event.preventDefault();_asmFilterFindSimilar('${f.id}')" data-tip="Find similar formulas (by composition)" style="background:none;border:1px solid var(--border);border-radius:4px;cursor:pointer;color:var(--dk-muted, #64748b);padding:2px 6px;font-size:12px"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt="" style="filter:brightness(0.45)"></button>
    </label>`;
  };

  const rowsHtml = (rows) => rows.map(renderRow).join('');

  // In similarity mode, render a flat list sorted by distance (skip groupBy)
  if (st.similarTo) return rowsHtml(workingList);

  if (st.groupBy === 'none') return rowsHtml(workingList);

  const groups = new Map();
  for (const f of workingList) {
    const g = groupOf(f);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(f);
  }
  const groupKeys = [...groups.keys()].sort((a, b) => {
    if (a.startsWith('(no')) return 1;
    if (b.startsWith('(no')) return -1;
    return a.localeCompare(b);
  });
  return groupKeys.map(g => {
    const rows = groups.get(g);
    const allInGroupChecked = rows.every(f => st.selected.has(f.id));
    const someInGroupChecked = rows.some(f => st.selected.has(f.id));
    const groupCheckIcon = allInGroupChecked ? '☑' : someInGroupChecked ? '◪' : '☐';
    const safe = escJsAttr(g);
    return `<div style="margin-bottom:8px">
      <div style="display:flex;align-items:center;gap:8px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-text-3, #475569);padding:5px 8px;background:var(--dk-raised-2, #e2e8f0);border-radius:5px;margin-bottom:4px;cursor:pointer" onclick="_asmFilterToggleGroup('${safe}')">
        <span style="font-size:14px;color:#3b82f6">${groupCheckIcon}</span>
        <span style="flex:1">${esc(g)}</span>
        <span style="color:var(--dk-faint, #94a3b8);font-weight:400">${rows.length} formula${rows.length === 1 ? '' : 's'}</span>
      </div>
      ${rowsHtml(rows)}
    </div>`;
  }).join('');
}

function _asmFilterToggleOne(fid) {
  const st = _asmFilterModalState;
  st.follow = false;
  st.similarPick = null;
  if (st.selected.has(fid)) st.selected.delete(fid);
  else st.selected.add(fid);
  _asmFilterUpdate();
}

function _asmFilterToggleGroup(groupName) {
  const st = _asmFilterModalState;
  st.follow = false;
  const groupOf = (f) => {
    if (st.groupBy === 'project') return db.projects.find(p => p.id === f.projectId)?.name || flMsg('ui.fg.group_no_project', null, "(no project)");
    if (st.groupBy === 'type') return (f.type || flMsg('ui.fg.group_no_type', null, "(no type)")).trim();
    if (st.groupBy === 'doeFactor') return (f.customFields || []).find(c => c.name === 'DOE factor')?.value || '(no DOE factor)';
    return '';
  };
  const visible = db.formulations.filter(f => _asmFilterMatches(f, st));
  const inGroup = visible.filter(f => groupOf(f) === groupName);
  const allChecked = inGroup.every(f => st.selected.has(f.id));
  if (allChecked) inGroup.forEach(f => st.selected.delete(f.id));
  else inGroup.forEach(f => st.selected.add(f.id));
  _asmFilterUpdate();
}

function _asmFilterBulk(mode) {
  const st = _asmFilterModalState;
  st.follow = false;
  st.similarPick = null;
  const visible = db.formulations.filter(f => _asmFilterMatches(f, st));
  if (mode === 'all')        visible.forEach(f => st.selected.add(f.id));
  else if (mode === 'none')  visible.forEach(f => st.selected.delete(f.id));
  else if (mode === 'invert') visible.forEach(f => st.selected.has(f.id) ? st.selected.delete(f.id) : st.selected.add(f.id));
  else if (mode === 'only')  { st.selected = new Set(visible.map(f => f.id)); }
  _asmFilterUpdate();
}

// ---- Export ----

// CSV header for a matrix column: the on-screen label plus what the header
// badges say — a unit kept outside the label (Cost / kg → currency) and, for
// test parameters, the aggregation + reduction that produced the value (a
// "Viscosity" column of MEANS must not read as single readings).
function _asmCsvHeader(c) {
  let h = c.label || c.key;
  if (c.unit && !h.includes(c.unit)) h = withUnit(h, c.unit);
  if (String(c.key).startsWith('param:')) {
    const asm = (typeof db !== 'undefined' && db.assembler) || {};
    const baseKey = c.pivotedFromKey || c.key;
    const bits = [asm.aggregation?.[baseKey] || _asmDefaultAgg(c)];
    if (c.measTypes?.some(t => t === 'time_series' || t === 'distribution')) {
      const red = asm.reduction?.[baseKey] || _asmDefaultReduction(c, c.sampleMeasurement);
      if (red) bits.push(red);
    }
    const tag = bits.filter(Boolean).join(' · ');
    if (tag) h += ` [${tag}]`;
  }
  return h;
}

// EX1: the records a DOE export holds (each matrix row is a formula, batch, sample or test report, by _rowId), so an
// export from a restricted project is marked, logged under it and follows the owner's switch (found 21 Oct: the DOE
// exports passed no records, so a restricted matrix went out unmarked).
function _asmExportRecords(rows) {
  const ids = (rows || (_asmState && _asmState.rows) || []).map(r => r && _asmRowEntityId(r._rowId)).filter(Boolean);
  return typeof flRecordsByIds === 'function' ? flRecordsByIds(ids) : [];
}
// An in-page print (the matrix, an Analyze view) carries the Restricted band above what prints; returns its remover.
function _asmPrintBand(host, records, where) {
  const html = host && typeof flRestrictedMarkHtml === 'function' ? flRestrictedMarkHtml(records) : '';
  if (!html) return () => {};
  const el = document.createElement('div');
  el.className = 'asm-print-band';
  el.innerHTML = html;
  if (where === 'inside') host.insertBefore(el, host.firstChild); else host.parentNode.insertBefore(el, host);
  return () => el.remove();
}

function asmExportCSV() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV of the DOE Matrix', { records: _asmExportRecords(), format: 'CSV' })) return;   // what members can take out (0114); EX1
  const _recs = _asmExportRecords();
  const { rows, visibleCols } = _asmState;
  if (!rows.length) { toast(flMsg('ui.asm.no_export_data', null, "No data to export.")); return; }
  // Use shared csvCell helper — adds formula-injection guard on top of
  // RFC 4180 escaping. Falls back to always-quote if utils.js isn't loaded.
  const esc = (typeof csvCell === 'function')
    ? csvCell
    : s => '"' + String(s).replace(/"/g, '""') + '"';
  const hdr = visibleCols.map(c => esc(_asmCsvHeader(c))).join(',');
  const body = rows.map(row =>
    visibleCols.map(c => esc(asmCellVal(row, c))).join(',')
  );
  const csv = (typeof flRestrictedCsvPrefix === 'function' ? flRestrictedCsvPrefix(_recs) : '') + [hdr, ...body].join('\r\n');   // BOM is added on the Blob below; EX1 mark first
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' }));
  a.download = 'formlab-doe-matrix-' + flTodayIso() + '.csv';
  a.click();
}

function asmExportJSON() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a JSON file of the DOE Matrix', { records: _asmExportRecords(), format: 'JSON' })) return;   // what members can take out (0114); EX1
  const { rows, visibleCols } = _asmState;
  const data = rows.map(row => {
    const obj = {};
    visibleCols.forEach(c => { obj[c.label] = asmCellVal(row, c); });
    return obj;
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = 'formlab-doe-matrix-' + flTodayIso() + '.json';
  a.click();
}

// ---- Render ----

function _asmGuideHidden() {
  return localStorage.getItem('formlab_asm_guide_dismissed') === '1';
}
function asmDismissGuide() {
  localStorage.setItem('formlab_asm_guide_dismissed', '1');
  renderDoeMatrix();
}
function asmShowGuide() {
  localStorage.removeItem('formlab_asm_guide_dismissed');
  renderDoeMatrix();
}

function _asmGuideHtml() {
  if (_asmGuideHidden()) return '';
  return `<div style="background:linear-gradient(to right,var(--dk-blue-bg, #eff6ff),var(--dk-violet-bg, #faf5ff));border:1px solid var(--dk-indigo-line, #c7d2fe);border-radius:12px;padding:14px 18px;margin-bottom:12px;position:relative">
    <button class="asm-guide-dismiss" onclick="asmDismissGuide()" data-tip="Hide this guide (? Help brings it back)">×</button>
    <div style="font-size:12.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--dk-indigo-fg, #4338ca);margin-bottom:8px">${flMsg('ui.asm.guide_title', null, "How to build a DOE matrix")}</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;font-size:12.5px;color:var(--dk-text, #1e293b);line-height:1.45">
      <div style="display:flex;gap:8px;align-items:flex-start">
        <span style="background:#4338ca;color:#fff;border-radius:50%;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0;margin-top:1px">1</span>
        <div><strong>${flMsg('ui.doe.pick_grain', null, "Pick a grain.")}</strong> <span style="color:var(--dk-muted, #64748b)">"Rows by:" sets a row: formula, sample, test report, or <strong>Paste any table</strong> for your own data.</span></div>
      </div>
      <div style="display:flex;gap:8px;align-items:flex-start">
        <span style="background:#4338ca;color:#fff;border-radius:50%;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0;margin-top:1px">2</span>
        <div><strong>${flMsg('ui.doe.build_cols', null, "Build columns.")}</strong> <span style="color:var(--dk-muted, #64748b)">"View:" presets add columns in bulk; <strong>+ Factor</strong> adds a process input (cure temp, RPM).</span></div>
      </div>
      <div style="display:flex;gap:8px;align-items:flex-start">
        <span style="background:#4338ca;color:#fff;border-radius:50%;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0;margin-top:1px">3</span>
        <div><strong>${flMsg('ui.doe.refine_cols', null, "Refine each column.")}</strong> <span style="color:var(--dk-muted, #64748b)">${flMsg('ui.doe.refine_hint', null, "⚙︎ on a header: statistic, reduction, split runs, spec colors.")}</span></div>
      </div>
      <div style="display:flex;gap:8px;align-items:flex-start">
        <span style="background:#4338ca;color:#fff;border-radius:50%;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0;margin-top:1px">4</span>
        <div><strong>${flMsg('ui.doe.analyze_save', null, "Analyze + save.")}</strong> <span style="color:var(--dk-muted, #64748b)">Plot, add fx computed columns, and keep the setup in <strong>Views</strong>.</span></div>
      </div>
    </div>
    <div class="asm-guide-import" style="font-size:12px;color:var(--dk-muted, #64748b);margin-top:10px;line-height:1.45">Data from Excel or a CSV? Paste it, mark each column Input or Output, then Analyze. Amounts in g or % map in Design Space.</div>
  </div>`;
}

// Tiny dot-plot strip rendered under each column header when the
// "Distributions" toolbar toggle is on. One dot per row at its value's
// position along the column's data range. Non-numeric columns render an
// empty placeholder so the header heights stay aligned.
function _asmColDistributionHtml(col, rows, fg) {
  // Decide whether this column is numeric — composition/computed are
  // always numeric; test parameters honour the column's numericLike flag.
  const isMeta  = col.key.startsWith('meta:');
  const isIng   = col.key.startsWith('ing:') || col.key.startsWith('comp:');
  const isParam = col.key.startsWith('param:');
  const isTheo  = col.key.startsWith('theo:');
  const numericLikely = isIng || (isTheo && col.numericLike !== false) || (isParam && col.numericLike !== false);
  if (isMeta || !numericLikely) {
    return `<div class="asm-col-dist asm-col-dist-empty"></div>`;
  }
  // Collect (value, row-label) pairs for the visible rows.
  const samples = [];
  for (const r of rows) {
    const raw = asmCellVal(r, col);
    const v = parseFloat(raw);
    if (Number.isFinite(v)) {
      samples.push({
        v,
        label: r._meta?.['meta:formulationName'] || r._meta?.['meta:sampleId'] || r._rowId,
      });
    }
  }
  if (samples.length === 0) {
    return `<div class="asm-col-dist asm-col-dist-empty"><span class="asm-col-dist-nodata">no data</span></div>`;
  }
  const min = Math.min(...samples.map(s => s.v));
  const max = Math.max(...samples.map(s => s.v));
  const range = max - min;
  // Build dots — same X position when values tie (dots stack visually).
  const dots = samples.map(s => {
    const t = range === 0 ? 0.5 : (s.v - min) / range;
    const pct = (t * 100).toFixed(2);
    const safeLabel = esc(s.label);
    return `<span class="asm-col-dist-dot" style="left:${pct}%;background:${fg}" data-tip="${safeLabel}: ${s.v}"></span>`;
  }).join('');
  const fmt = v => Math.abs(v) >= 100 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3);
  return `<div class="asm-col-dist">
    <div class="asm-col-dist-track">${dots}</div>
    <div class="asm-col-dist-range"><span>${fmt(min)}</span><span>${fmt(max)}</span></div>
  </div>`;
}

// Tab bar at the top of the DOE Matrix view. Two peer tabs:
//   - "Analyze" — current matrix table + toolbar + analyze workspace
//                 (consumes rows/columns/filter state)
//   - "Generate" — landing page for the DOE design generator
//                  (creates new formulations, independent of state)
// ── Sliding selected-tab highlight (shared engine) ──────────────────────────
// Used by BOTH the DOE Matrix Analyze/Generate bar and the Analyze workspace
// view tabs. Each bar re-renders its container wholesale on switch, so the bar
// is a NEW element every time and a CSS transition on the button itself has
// nothing to interpolate from. The highlight is therefore its own
// absolutely-positioned element, and a switch runs: capture the outgoing
// button's geometry BEFORE the re-render → ship the new markup with the
// highlight pre-parked there → move it to the incoming button in a rAF.
// Buttons are identified by `data-tab`, which is all the engine needs to know
// about either bar.
const _ASM_GLIDERS = {
  // key → the bar's container selector
  view:   { sel: '.asm-tab-strip',   from: null, geom: null },
};
// Offsets for an absolutely-positioned child resolve against the PADDING box,
// but getBoundingClientRect is border-box — subtract the border so the glider
// lands exactly on the button.
function _asmGlideGeom(bar, btn) {
  const br = bar.getBoundingClientRect();
  if (!br.width) return null;
  const r = btn.getBoundingClientRect();
  const bw = parseFloat(getComputedStyle(bar).borderLeftWidth) || 0;
  return { x: r.left - br.left - bw, w: r.width };
}
// Call from the click handler, BEFORE the re-render tears the old bar down.
// Without the captured geometry the first paint lands before JS can place
// anything and the incoming button flashes its own fill at the destination —
// the highlight then appears to jump there, snap back, and only then travel.
function _asmGlideCapture(key, fromId) {
  const g = _ASM_GLIDERS[key]; if (!g) return;
  g.from = fromId; g.geom = null;
  try {
    const bar = document.querySelector(g.sel);
    const btn = bar && bar.querySelector(`[data-tab="${fromId}"]`);
    if (bar && btn) g.geom = _asmGlideGeom(bar, btn);
  } catch (_) {}
}
// Returns the pieces the bar's HTML needs: the glider element (pre-parked when
// we're mid-switch) and the class that suppresses the button's own fill.
// `has-glider` is only pre-set when we have geometry — on a plain render the
// button's own fill IS the correct highlight until the rAF swaps in the glider
// at the identical spot, an invisible handover.
function _asmGlideMarkup(key, activeId) {
  const g = _ASM_GLIDERS[key];
  if (!g) return { cls: '', glider: '' };
  const geom = g.geom; g.geom = null;           // one-shot, consumed per render
  const colorId = geom ? (g.from || activeId) : activeId;
  const style = geom
    ? ` style="width:${geom.w}px;transform:translateX(${geom.x}px);transition:none"` : '';
  // Callers drop this straight into innerHTML in the same task, so the bar
  // exists by the time this frame's rAF runs — one hook covers every call site.
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => _asmGlideSync(key));
  return {
    cls: geom ? ' has-glider' : '',
    glider: `<span class="asm-glider ${colorId}"${style} aria-hidden="true"></span>`,
  };
}
// Keep a placed glider on its button when the bar changes size without a re-render (24j, Jun
// 2026-10-14: "when AI drawer comes out, Generator green box doesn't slide"). The geometry is
// measured in px once, so the AI drawer narrowing the page, a window resize or the sidebar
// collapsing left the pill where the button used to be. One shared observer; each bar or toggle
// group registers how to re-place itself; nodes a re-render removed are dropped on their next
// callback. Fires through the drawer's own width animation, so the pill moves with it.
let _asmGlideRO = null;
function _asmGlideWatch(el, replace) {
  if (!el || typeof ResizeObserver === 'undefined') return;
  el._asmGlideReplace = replace;
  if (el._asmGlideWatched) return;
  el._asmGlideWatched = true;
  if (!_asmGlideRO) _asmGlideRO = new ResizeObserver(entries => {
    for (const e of entries) {
      const t = e.target;
      if (!t.isConnected) { _asmGlideRO.unobserve(t); t._asmGlideWatched = false; continue; }
      if (t.classList.contains('has-glider') && typeof t._asmGlideReplace === 'function') { try { t._asmGlideReplace(); } catch (_) {} }
    }
  });
  _asmGlideRO.observe(el);
}
// Place the glider on the active button, travelling from the outgoing one when
// this is a real switch. Any failure strips `has-glider`, so the tabs fall back
// to their plain solid look rather than losing the selected state entirely.
function _asmGlideSync(key) {
  const g = _ASM_GLIDERS[key]; if (!g) return;
  const bar = document.querySelector(g.sel);
  const from = g.from; g.from = null;           // one-shot, even if we bail below
  if (!bar) return;
  const fail = () => { bar.classList.remove('has-glider'); };
  try {
    const glider = bar.querySelector('.asm-glider');
    const active = bar.querySelector('[data-tab].on');
    if (!glider || !active) return fail();
    if (!bar.getBoundingClientRect().width) return fail();   // hidden / no layout yet
    const place = (btn, animate) => {
      const geom = _asmGlideGeom(bar, btn); if (!geom) return;
      glider.style.transition = animate ? '' : 'none';       // '' = defer to the stylesheet
      glider.style.width = geom.w + 'px';
      glider.style.transform = `translateX(${geom.x}px)`;
      glider.className = 'asm-glider ' + (btn.dataset.tab || '');
    };
    const fromBtn = (from && from !== active.dataset.tab)
      ? bar.querySelector(`[data-tab="${from}"]`) : null;
    if (fromBtn) {
      place(fromBtn, false);                    // re-park on the outgoing tab (idempotent
      void glider.offsetWidth;                  // with the inline park) + reflow so…
      place(active, true);                      // …this change actually animates
    } else {
      place(active, false);                     // first paint / plain re-render: no travel
    }
    bar.classList.add('has-glider');
    _asmGlideWatch(bar, () => { const on = bar.querySelector('[data-tab].on'); if (on) place(on, false); });
  } catch (_) { fail(); }
}
// ── Sliding highlight for the sidebar's segmented controls ──────────────────
// Same idea as the tab bars, but there are SEVERAL of these and no single click
// handler to hook — every toggle has its own onclick. So the capture is driven
// by _asmRenderAnalyze instead: it snapshots each group before replacing the
// DOM and hands the snapshot back afterwards. Groups are matched positionally;
// if the sequence changes (a different view renders different controls) the
// indexes simply won't line up and the highlight places without travelling,
// which is the safe fallback.
function _asmToggleGeom(group, btn) {
  const gr = group.getBoundingClientRect();
  if (!gr.width) return null;
  const r = btn.getBoundingClientRect();
  return { x: r.left - gr.left, w: r.width };
}
function _asmCaptureToggleGliders() {
  const out = [];
  try {
    document.querySelectorAll('#asm-analyze-overlay .asm-toggle-group').forEach(g => {
      const btns = [...g.querySelectorAll('.asm-toggle')];
      const on = g.querySelector('.asm-toggle.on');
      const geom = on ? _asmToggleGeom(g, on) : null;
      out.push(geom ? { ...geom, idx: btns.indexOf(on), n: btns.length } : null);
    });
  } catch (_) {}
  return out;
}
function _asmSyncToggleGliders(prev) {
  try {
    document.querySelectorAll('#asm-analyze-overlay .asm-toggle-group').forEach((g, i) => {
      const btns = [...g.querySelectorAll('.asm-toggle')];
      const on = g.querySelector('.asm-toggle.on');
      // No selection (or nothing to select): fall back to the plain filled look.
      if (!on) { g.classList.remove('has-glider'); return; }
      let glider = g.querySelector(':scope > .asm-glider');
      if (!glider) {
        glider = document.createElement('span');
        glider.className = 'asm-glider';
        glider.setAttribute('aria-hidden', 'true');
        g.insertBefore(glider, g.firstChild);
      }
      const now = _asmToggleGeom(g, on);
      if (!now) { g.classList.remove('has-glider'); return; }
      const place = (geom, animate) => {
        glider.style.transition = animate ? '' : 'none';
        glider.style.width = geom.w + 'px';
        glider.style.transform = `translateX(${geom.x}px)`;
      };
      const was = prev && prev[i];
      // Only travel when the SAME control changed selection — not on the many
      // unrelated re-renders this sidebar does.
      if (was && was.n === btns.length && was.idx !== btns.indexOf(on)) {
        place(was, false);
        void glider.offsetWidth;      // reflow: establishes the starting point
        place(now, true);
      } else {
        place(now, false);
      }
      g.classList.add('has-glider');
      _asmGlideWatch(g, () => { const cur = g.querySelector('.asm-toggle.on'); const geom = cur ? _asmToggleGeom(g, cur) : null; if (geom) place(geom, false); });
    });
  } catch (_) {}
}
// ── Universal TTLab dropdown for the Analyze overlay ──────────────────────
// ENHANCES the native <select>s rather than replacing them: the select stays in
// the DOM as the source of truth (hidden), and picking an option writes to it
// and dispatches a real `change` event — so every existing onchange handler
// keeps working untouched, and the control still degrades to a working native
// select if any of this fails.
// The menu is position:fixed because the sidebar scrolls — an absolutely
// positioned menu would be clipped by its overflow. It therefore closes on
// scroll/resize rather than trying to chase the trigger.
let _flDdOpen = null;                         // the menu currently open, if any

function _flDdClose(immediate) {
  const dd = _flDdOpen; _flDdOpen = null;
  if (!dd) return;
  const { menu, trigger } = dd;
  trigger.setAttribute('aria-expanded', 'false');
  // Focus was in the menu (search box or list): hand it back to the trigger.
  if (menu.contains(document.activeElement) && trigger.isConnected) { try { trigger.focus({ preventScroll: true }); } catch (_) {} }
  if (immediate) { menu.remove(); return; }
  menu.classList.add('fl-dd-closing');
  setTimeout(() => menu.remove(), 140);       // matches the .13s fade
}

function _flDdLabel(sel) {
  const o = sel.options[sel.selectedIndex];
  return o ? o.textContent : '';
}

function _flDdOpenMenu(sel, trigger) {
  _flDdClose(true);
  const menu = document.createElement('div');
  menu.className = 'fl-dd-menu fl-dd-opening';
  // A form field's list marks its pick quietly, like the parameter pickers (a tint and bold text, not a solid
  // blue bar: "the blue seems too bright", Jun, 20 Nov).
  if (trigger && trigger.closest && trigger.closest('.fl-dd-form')) menu.classList.add('fl-dd-menu-form');
  menu.setAttribute('role', 'listbox');
  // Mirror the select's structure, optgroups included.
  [...sel.children].forEach(node => {
    if (node.tagName === 'OPTGROUP') {
      const lbl = document.createElement('div');
      lbl.className = 'fl-dd-group'; lbl.textContent = node.label;
      menu.appendChild(lbl);
      [...node.children].forEach(o => menu.appendChild(_flDdOption(sel, o, menu)));
    } else if (node.tagName === 'OPTION') {
      menu.appendChild(_flDdOption(sel, node, menu));
    }
  });
  // Long lists (axis pickers run to ~100 columns) get a search box on top,
  // and every menu takes ↑ ↓ Enter; Esc closes (document listener).
  const nPick = menu.querySelectorAll('.fl-dd-opt:not(:disabled)').length;
  let search = null;
  if (nPick > 8) {
    const box = document.createElement('div');
    box.className = 'fl-dd-search';
    search = document.createElement('input');
    search.type = 'search'; search.placeholder = 'Search…';
    search.setAttribute('aria-label', flMsg('ui.fldrop.search_aria', null, "Search the list")); search.autocomplete = 'off';
    box.appendChild(search);
    menu.insertBefore(box, menu.firstChild);
    const none = document.createElement('div');
    none.className = 'fl-dd-none'; none.textContent = 'No match'; none.hidden = true;
    menu.appendChild(none);
    search.addEventListener('input', () => _flDdFilter(menu, search.value));
  }
  menu.tabIndex = -1;
  menu.addEventListener('click', e => e.stopPropagation());
  menu.addEventListener('keydown', e => _flDdKey(menu, e));
  // The highlight follows the mouse too, so pointing and the arrow keys move one marker (Enter picks it).
  menu.addEventListener('mousemove', e => _flDdHover(menu, e));
  document.body.appendChild(menu);
  // Position so the CURRENTLY SELECTED option sits on the trigger, with the rest
  // of the list extending above and below it — the menu opens "in place" around
  // your current choice instead of dropping away from it.
  const r = trigger.getBoundingClientRect();
  const EDGE = 8;
  _flDdFitWidth(menu, trigger, r.width, EDGE);
  menu.style.maxHeight = (window.innerHeight - EDGE * 2) + 'px';
  const h = menu.offsetHeight;
  const onOpt = menu.querySelector('.fl-dd-opt.on');
  // Where the selected row should end up, vertically centred on the trigger.
  const wantY = onOpt ? r.top + (r.height - onOpt.offsetHeight) / 2 : r.bottom + 4;
  let top = onOpt ? wantY - onOpt.offsetTop : wantY;
  // Clamp on BOTH sides. The trigger can be scrolled out of view entirely (the
  // sidebar scrolls), which previously drove the menu off the top of the screen.
  top = Math.max(EDGE, Math.min(top, window.innerHeight - h - EDGE));
  menu.style.top = Math.round(top) + 'px';
  // If clamping (or a list taller than the screen) moved things, scroll the menu
  // so the selected row still lands on the trigger rather than drifting.
  if (onOpt) {
    const max = Math.max(0, menu.scrollHeight - menu.clientHeight);
    menu.scrollTop = Math.max(0, Math.min(max, onOpt.offsetTop - (wantY - top)));
  }
  // Keep it on-screen horizontally too, for triggers near the right edge.
  menu.style.left = Math.round(Math.max(EDGE,
    Math.min(r.left, window.innerWidth - menu.offsetWidth - EDGE))) + 'px';
  trigger.setAttribute('aria-expanded', 'true');
  _flDdOpen = { menu, trigger, sel };
  const on = menu.querySelector('.fl-dd-opt.on:not(:disabled)');
  if (on) on.classList.add('act');
  // Touch screens: no keyboard pop-up over the list; the list takes focus.
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  try { ((search && !coarse) ? search : menu).focus({ preventScroll: true }); } catch (_) {}

}

// The list's width (16l). It was always at least as wide as its field, so a full-width form field opened a list
// with a few short words and a lot of nothing after them, and one long choice could stretch it across the screen.
// Analyze's sidebar lists keep the field's width (they unfold out of it). The rest fit their longest choice:
// the field's width when that leaves under 80px spare, else the text with a 160px floor. Every list stops at
// 380px; a longer choice wraps onto a second line.
const _FL_DD_MENU_CAP = 380;
function _flDdMenuWidth(natural, fieldW, fits, cap) {
  let w = fieldW;
  if (fits) w = (natural <= fieldW && fieldW - natural <= 80) ? fieldW : Math.max(natural, Math.min(fieldW, 160));
  else w = Math.max(natural, fieldW);
  return Math.min(Math.ceil(w), cap);
}
function _flDdFitWidth(menu, trigger, fieldW, edge) {
  const cap = Math.max(120, Math.min(_FL_DD_MENU_CAP, window.innerWidth - edge * 2));
  const fits = !!(trigger && trigger.closest && trigger.closest('.fl-dd-asis, .fl-dd-form'));
  const natural = menu.offsetWidth;
  const w = _flDdMenuWidth(natural, fieldW, fits, cap);
  if (natural > cap) menu.classList.add('fl-dd-menu-wrap');
  menu.style.width = w + 'px';
}

function _flDdOption(sel, opt, menu) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'fl-dd-opt' + (opt.selected ? ' on' : '');
  b.setAttribute('role', 'option');
  b.setAttribute('aria-selected', opt.selected ? 'true' : 'false');
  b.textContent = opt.textContent;
  if (opt.disabled) b.disabled = true;
  b.onclick = (e) => {
    e.stopPropagation();
    sel.value = opt.value;
    // The handler usually redraws the sidebar, replacing the trigger; note its
    // place so focus can land on the new one (keyboard users keep their spot).
    const all = () => [...document.querySelectorAll('#asm-analyze-overlay .fl-dd-trigger')];
    const trig = _flDdOpen && _flDdOpen.trigger, at = trig ? all().indexOf(trig) : -1;
    const hadFocus = !!(_flDdOpen && _flDdOpen.menu.contains(document.activeElement));
    // A real event, so existing onchange="..." handlers run exactly as before.
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    _flDdClose();
    // Some views redraw a frame or two later, so check again briefly.
    if (hadFocus && at >= 0) [0, 80, 250].forEach(ms => setTimeout(() => {
      const ae = document.activeElement;
      if (ae && ae !== document.body && ae.isConnected) return;
      const t = all()[at];
      if (t) try { t.focus({ preventScroll: true }); } catch (_) {}
    }, ms));
  };
  return b;
}

function _flDdFilter(menu, q) {
  const needle = String(q || '').trim().toLowerCase();
  let shown = 0, grp = null, grpHas = false;
  const closeGrp = () => { if (grp) grp.hidden = !grpHas; };
  [...menu.children].forEach(el => {
    if (el.classList.contains('fl-dd-group')) { closeGrp(); grp = el; grpHas = false; return; }
    if (!el.classList.contains('fl-dd-opt')) return;
    const hit = !needle || el.textContent.toLowerCase().includes(needle);
    el.hidden = !hit;
    if (hit) { grpHas = true; shown++; }
  });
  closeGrp();
  const none = menu.querySelector('.fl-dd-none');
  if (none) none.hidden = shown > 0;
  // Keep a highlight on a visible row so Enter always picks something sensible.
  const act = menu.querySelector('.fl-dd-opt.act');
  if (!act || act.hidden) {
    if (act) act.classList.remove('act');
    const first = menu.querySelector('.fl-dd-opt:not([hidden]):not(:disabled)');
    if (first) first.classList.add('act');
  }
  menu.scrollTop = 0;
}

// Type-ahead, as a native list does: letters typed within ~0.7 s add up and move the highlight to the first
// choice that starts with them (then to one that contains them). Returns true if the key was a letter it took.
function _flDdIsTypeKey(e) {
  return !!e && typeof e.key === 'string' && e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey;
}
function _flDdTypeJump(menu, ch) {
  const now = Date.now();
  menu._flDdTyped = (menu._flDdTypedAt && now - menu._flDdTypedAt < 700 ? (menu._flDdTyped || '') : '') + ch.toLowerCase();
  menu._flDdTypedAt = now;
  const q = menu._flDdTyped;
  const rows = [...menu.querySelectorAll('.fl-dd-opt:not([hidden]):not(:disabled)')];
  const txt = r => r.textContent.trim().toLowerCase();
  const hit = rows.find(r => txt(r).startsWith(q)) || rows.find(r => txt(r).includes(q));
  if (!hit) return;
  const act = menu.querySelector('.fl-dd-opt.act');
  if (act) act.classList.remove('act');
  hit.classList.add('act');
  hit.scrollIntoView({ block: 'nearest' });
}

// Only a real move counts: a list scrolled by the arrow keys slides rows under a still pointer, and that must
// not pull the highlight back to the mouse.
function _flDdHover(menu, e) {
  if (menu._flDdXY === e.clientX + ',' + e.clientY) return;
  menu._flDdXY = e.clientX + ',' + e.clientY;
  const row = e.target && e.target.closest && e.target.closest('.fl-dd-opt');
  if (!row || row.hidden || row.disabled || row.classList.contains('act')) return;
  const act = menu.querySelector('.fl-dd-opt.act');
  if (act) act.classList.remove('act');
  row.classList.add('act');
}

function _flDdKey(menu, e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); _flDdClose(); return; }
  // A letter in a list with no search box is type-ahead, never a page shortcut (F opened Feedback over a test
  // report, 28 Nov). Letters in the search box are the box's own; just keep them from the shortcuts too.
  if (_flDdIsTypeKey(e)) {
    e.stopPropagation();
    const inSearch = e.target && e.target.tagName === 'INPUT';
    if (!inSearch) { e.preventDefault(); _flDdTypeJump(menu, e.key); }
    return;
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
  const rows = [...menu.querySelectorAll('.fl-dd-opt:not([hidden]):not(:disabled)')];
  const act = menu.querySelector('.fl-dd-opt.act');
  if (e.key === 'Enter') {
    e.preventDefault();
    if (act && !act.hidden && !act.disabled) act.click();
    return;
  }
  e.preventDefault();
  if (!rows.length) return;
  let i = rows.indexOf(act);
  i = i < 0 ? (e.key === 'ArrowDown' ? 0 : rows.length - 1)
            : Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
  if (act) act.classList.remove('act');
  rows[i].classList.add('act');
  rows[i].scrollIntoView({ block: 'nearest' });
}

// Wrap every not-yet-enhanced <select> in the overlay.
function _asmEnhanceSelects() {
  try { document.querySelectorAll('#asm-analyze-overlay select').forEach(sel => flEnhanceSelect(sel)); } catch (_) {}
}
// One native <select> becomes the app's own dropdown (.fl-dd): the select stays in place, unseen, and keeps the
// value, the options and every change handler; a button shows the pick and opens the menu. `cls` styles the
// wrapper ('fl-dd-form': a form field's size and colors).
function flEnhanceSelect(sel, cls) {
  if (!sel || sel.dataset.flDd === '1' || sel.multiple) return;
  sel.dataset.flDd = '1';
  // 'fl-dd-asis' (14o, the Generate tab): the button takes the look this select has right now, whatever it is,
  // so nothing moves and no corner changes. Read before the select is moved into the wrapper.
  const asIs = cls === 'fl-dd-asis' && typeof getComputedStyle === 'function';
  const pre = asIs ? _flDdAsIsRead(sel) : null;
  const wrap = document.createElement('div');
  wrap.className = 'fl-dd' + (cls ? ' ' + cls : '');
  // The view-switcher <select> is mobile-only (its own CSS hides it above
  // 1024px). The wrapper we're about to build has no such rule, so mirror
  // the marker onto it — otherwise the enhanced dropdown shows on wide
  // screens right next to the full tab strip. See the .fl-dd-viewswitch CSS.
  if (sel.classList.contains('asm-analyze-tab-select')) wrap.classList.add('fl-dd-viewswitch');
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'fl-dd-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  if (sel.disabled) trigger.disabled = true;
  // The unseen select takes no pointer, so its explanation moves to the button.
  ['data-tip', 'title', 'aria-label'].forEach(k => { if (sel.hasAttribute(k)) trigger.setAttribute(k, sel.getAttribute(k)); });
  const label = document.createElement('span');
  label.className = 'fl-dd-label';
  label.textContent = _flDdLabel(sel);
  trigger.appendChild(label);
  const chev = document.createElement('span');
  chev.className = 'fl-dd-chev'; chev.setAttribute('aria-hidden', 'true');
  trigger.appendChild(chev);
  wrap.appendChild(trigger);
  trigger.onclick = (e) => {
    e.stopPropagation();
    if (_flDdOpen && _flDdOpen.trigger === trigger) { _flDdClose(); return; }
    _flDdOpenMenu(sel, trigger);
  };
  trigger.onkeydown = (e) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !(_flDdOpen && _flDdOpen.trigger === trigger)) {
      e.preventDefault(); _flDdOpenMenu(sel, trigger);
      return;
    }
    // A letter on the closed field opens its list at the matching choice, as a native select would answer it;
    // it never falls through to the page shortcuts (F, N, S).
    if (_flDdIsTypeKey(e) && !sel.disabled) {
      e.preventDefault(); e.stopPropagation();
      if (!(_flDdOpen && _flDdOpen.trigger === trigger)) _flDdOpenMenu(sel, trigger);
      const m = _flDdOpen && _flDdOpen.trigger === trigger ? _flDdOpen.menu : null;
      if (m) {
        const s = m.querySelector('input');
        if (s && document.activeElement === s) { s.value += e.key; s.dispatchEvent(new Event('input', { bubbles: true })); }
        else _flDdTypeJump(m, e.key);
      }
    }
  };
  // Keep the trigger's text honest when the value changes from anywhere —
  // our own menu, a keyboard interaction, or code elsewhere.
  sel.addEventListener('change', () => { label.textContent = _flDdLabel(sel); });
  // Code that sets .value directly fires no change event: follow it too. And focus sent to the unseen
  // select (a refusal pointing at the field) goes to the button, so the keyboard never opens the native list.
  try {
    const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (d && d.set) Object.defineProperty(sel, 'value', { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, v); label.textContent = _flDdLabel(sel); } });
  } catch (_) {}
  sel.tabIndex = -1;
  sel.addEventListener('focus', () => { try { trigger.focus(); } catch (_) {} });
  // Options or the disabled state changed in place (a list refilled by code): the button follows.
  // An "as is" button also recopies the look when the select's class or style changes: a blank
  // Ranked value picked in a test report drops tr-val-blank and turns pass-green (Jun, 26 Nov).
  try {
    new MutationObserver(() => {
      label.textContent = _flDdLabel(sel); trigger.disabled = !!sel.disabled;
      if (trigger._flDdResync) trigger._flDdResync();
    }).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected', 'class', 'style', 'data-pf'] });
  } catch (_) {}
  if (asIs) _flDdAsIsApply(sel, wrap, trigger, pre);
  return trigger;
}
// ---- "As is" dropdowns: the wrapper takes the select's place in the layout, the select (unseen, in the flow)
// keeps setting the size, and the button over it copies the select's corners, border, colors and type.
const _FL_DD_ASIS_LOOK = ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderTopStyle', 'borderRightStyle', 'borderBottomStyle', 'borderLeftStyle',
  'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor',
  'backgroundColor', 'color', 'fontSize', 'fontWeight', 'fontFamily', 'fontStyle', 'letterSpacing', 'textTransform', 'paddingLeft', 'boxShadow'];
function _flDdAsIsRead(sel) {
  const cs = getComputedStyle(sel), look = {};
  _FL_DD_ASIS_LOOK.forEach(k => { look[k] = cs[k]; });
  return {
    look, display: cs.display, verticalAlign: cs.verticalAlign, alignSelf: cs.alignSelf,
    margin: [cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft].join(' '),
    flex: [cs.flexGrow, cs.flexShrink, cs.flexBasis].join(' '),
    width: sel.style.width, minWidth: sel.style.minWidth, maxWidth: cs.maxWidth, box: sel.getBoundingClientRect(),
  };
}
function _flDdAsIsApply(sel, wrap, trigger, pre) {
  const blocky = pre.display === 'block' || pre.display === 'flex' || pre.display === 'grid';
  wrap.style.display = blocky ? 'block' : 'inline-block';
  wrap.style.verticalAlign = pre.verticalAlign;
  wrap.style.alignSelf = pre.alignSelf;
  wrap.style.margin = pre.margin;
  wrap.style.flex = pre.flex;
  if (pre.minWidth) wrap.style.minWidth = pre.minWidth;
  if (pre.maxWidth && pre.maxWidth !== 'none') wrap.style.maxWidth = pre.maxWidth;
  // The select keeps the width it had: a stated one moves to the wrapper, an automatic one is pinned if the move changed it.
  sel.style.margin = '0';
  if (pre.width) { wrap.style.width = pre.width; sel.style.width = '100%'; }
  sel.style.maxWidth = '100%';
  try {
    const now = sel.getBoundingClientRect();
    if (pre.box && pre.box.width && Math.abs(now.width - pre.box.width) > 0.5) { wrap.style.width = pre.box.width + 'px'; sel.style.width = '100%'; }
  } catch (_) {}
  Object.keys(pre.look).forEach(k => { trigger.style[k] = pre.look[k]; });
  trigger._flDdResync = () => {   // a theme switch recolors the select: copy again
    const cs = getComputedStyle(sel);
    _FL_DD_ASIS_LOOK.forEach(k => { trigger.style[k] = cs[k]; });
  };
  // A class change copies the look mid-fade (the select's border eases): copy again once it settles (18d).
  sel.addEventListener('transitionend', () => trigger._flDdResync());
}
if (typeof window !== 'undefined' && !window._flDdAsIsThemeWired) {
  window._flDdAsIsThemeWired = true;
  window.addEventListener('fl-themechange', () => setTimeout(() => {
    try { document.querySelectorAll('.fl-dd-asis > .fl-dd-trigger').forEach(t => { if (t._flDdResync) t._flDdResync(); }); } catch (_) {}
  }, 60));
}
// Form dropdowns marked data-fl-form-dd (otherSelectHtml: Status, Priority, Phase…). macOS draws a native
// list on its own grey menu background, whatever the theme (Jun, 20 Nov: the New Sample Status list in dark).
// Enhanced once the form is in the page; a select that arrives later is caught on its first press.
// The attribute's value names the look: none = a form field ('fl-dd-form'); "toolbar" = the DOE Matrix builder's
// Rows and Columns pickers ('fl-dd-toolbar', 14n).
function _flFormDdCls(sel) { return 'fl-dd-' + (sel.getAttribute('data-fl-form-dd') || 'form'); }
function flEnhanceFormSelects() {
  try { document.querySelectorAll('select[data-fl-form-dd]:not([data-fl-dd])').forEach(sel => flEnhanceSelect(sel, _flFormDdCls(sel))); } catch (_) {}
}
if (typeof document !== 'undefined' && !window._flFormDdWired) {
  window._flFormDdWired = true;
  document.addEventListener('mousedown', (e) => {
    const sel = e.target && e.target.closest ? e.target.closest('select[data-fl-form-dd]:not([data-fl-dd])') : null;
    if (!sel) return;
    e.preventDefault();
    const trigger = flEnhanceSelect(sel, _flFormDdCls(sel));
    if (trigger) setTimeout(() => _flDdOpenMenu(sel, trigger), 0);
  }, true);
  // The keys that would open the native list do the same.
  document.addEventListener('keydown', (e) => {
    if (![' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const sel = e.target && e.target.matches && e.target.matches('select[data-fl-form-dd]:not([data-fl-dd])') ? e.target : null;
    if (!sel) return;
    e.preventDefault();
    const trigger = flEnhanceSelect(sel, _flFormDdCls(sel));
    if (trigger) setTimeout(() => { try { trigger.focus(); } catch (_) {} _flDdOpenMenu(sel, trigger); }, 0);
  }, true);
}
// Every other dropdown (Jun, 23 Nov: the Settings lists in dark, then the whole app). An unmarked select still opened
// the system's list, light grey on macOS whatever the theme. On its first press it becomes the app's own dropdown too,
// "as is": the button copies the look and the select keeps setting the width, so nothing moves. Opt out with
// data-fl-native. Analyze's selects have their own enhancer and look.
const _FL_DD_REST = 'select:not([multiple]):not([size]):not([data-fl-dd]):not([data-fl-form-dd]):not([data-fl-native]):not([data-fl-engine])';   // data-fl-engine: js/fl-dropdown.js opens it
function _flDdRestTarget(el, exact) {
  const sel = el && el.closest ? (exact ? (el.matches(_FL_DD_REST) ? el : null) : el.closest(_FL_DD_REST)) : null;
  if (!sel || sel.disabled || sel.closest('#asm-analyze-overlay')) return null;
  return sel;
}
if (typeof document !== 'undefined' && !window._flDdRestWired) {
  window._flDdRestWired = true;
  document.addEventListener('mousedown', (e) => {
    if (e.button) return;
    const sel = _flDdRestTarget(e.target);
    if (!sel) return;
    e.preventDefault();
    const trigger = flEnhanceSelect(sel, 'fl-dd-asis');
    if (trigger) setTimeout(() => _flDdOpenMenu(sel, trigger), 0);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (![' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const sel = _flDdRestTarget(e.target, true);
    if (!sel) return;
    e.preventDefault();
    const trigger = flEnhanceSelect(sel, 'fl-dd-asis');
    if (trigger) setTimeout(() => { try { trigger.focus(); } catch (_) {} _flDdOpenMenu(sel, trigger); }, 0);
  }, true);
}

if (typeof window !== 'undefined' && !window._flDdWired) {
  window._flDdWired = true;
  document.addEventListener('click', () => _flDdClose());
  // Esc closes the open dropdown and nothing else: caught on window first, so the dialog (or Analyze) under it
  // doesn't also take the key and close with it.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !_flDdOpen) return;
    e.stopPropagation(); e.preventDefault();
    _flDdClose();
  }, true);
  // Fixed positioning can't follow a scrolling trigger, so close instead of drift.
  window.addEventListener('resize', () => _flDdClose(true));
  // Close on an OUTSIDE scroll (page / sidebar), but NOT on the menu's own
  // internal scroll. On open we set menu.scrollTop to centre the selected option
  // on the trigger; that fires a scroll event on the menu, and a blind
  // capture-phase listener here closed the menu the instant it opened — so any
  // selector whose current choice isn't already at the top (e.g. the Y axis)
  // "wouldn't expand". Ignore scrolls that originate from the open menu itself.
  document.addEventListener('scroll', (e) => {
    if (_flDdOpen && _flDdOpen.menu && (e.target === _flDdOpen.menu || (e.target && e.target.nodeType === 1 && _flDdOpen.menu.contains(e.target)))) return;
    _flDdClose(true);
  }, true);
}

// Keep each highlight on its button when the layout reflows (window resize,
// sidebar collapse). Repositions without animating — this isn't a tab change.
if (typeof window !== 'undefined' && !window._asmGliderResizeWired) {
  window._asmGliderResizeWired = true;
  window.addEventListener('resize', () => {
    Object.keys(_ASM_GLIDERS).forEach(k => { _ASM_GLIDERS[k].from = null; _asmGlideSync(k); });
    _asmSyncToggleGliders(null);
  });
}

function _asmMatrixTabBarHtml(active, plain) {
  // The full-width bar, on the app's sliding switch (Jun, 13 Dec: "make them animated toggle", "keep the original top
  // bar length"): .fl-seg-group gets the pill that slides between Analyze and Generate across the re-render, and can
  // be dragged (js/utils.js FL_SEG_SEL); it is blue on Analyze, green on Generate. In the fitted Analyze overlay
  // (plain) the same bar shows its plain fill.
  const tab = (id, icon, label, sub) =>
    `<button class="fl-seg asm-matrix-tab asm-matrix-tab-${id}${active===id?' on':''}" data-tab="${id}" role="tab" aria-selected="${active===id}" onclick="setAsmMatrixTab('${id}')">
       <span class="asm-matrix-tab-icon"><img class="emoji-icon" src="${icon}" alt=""></span>
       <span class="asm-matrix-tab-label">${esc(label)}</span>
       <span class="asm-matrix-tab-sub">${esc(sub)}</span>
     </button>`;
  return `
    <div class="asm-matrix-tabs${plain ? ' plain' : ''}">
      <div class="fl-seg-group asm-matrix-switch is-${active === 'generate' ? 'generate' : 'analyze'}" role="tablist" aria-label="DOE Matrix">
        ${tab('analyze',  'icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f', 'Analyze',  flMsg('ui.doe.tab_analyze', null, "view + filter + analyze existing runs"))}
        ${tab('generate', 'icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15', 'Generate', flMsg('ui.doe.tab_generate', null, "design a new batch of runs"))}
      </div>
    </div>`;
}

function setAsmMatrixTab(tab) {
  // From the switch over a fitted Analyze (29 Oct): either tab leaves Analyze, for the matrix
  // (Analyze) or Generate, and stays on the DOE Matrix.
  if (document.getElementById('asm-analyze-overlay')) { _asmAnalyze._dsReturnView = null; asmCloseAnalyze(); }
  const asm = asmInit();
  const prev = asm.matrixTab || 'analyze';
  // Analyze and Generate are two different surfaces, not two views of the same
  // data, so crossing between them belongs on the back-stack. Without this,
  // "View all in Analyze" re-rendered in place and Back left DOE Matrix
  // entirely — landing on whatever the user came from. Mirrors the paste-grain
  // rule in setAsmRowGrain; the restore marker rides in params so goBack()
  // knows which tab to come back to.
  if (tab !== prev && typeof pushNavHistory === 'function') {
    pushNavHistory('doe-matrix', { _restoreTab: prev });
  }
  asm.matrixTab = tab;
  // A plain visit to Generate builds a design by hand: no recommendation rides along (asmOpenDoeGenerator sets one
  // after routing here).
  // A plain tab change also drops the route's Cancel.
  if (tab !== prev && typeof _asmDoeGenRouting !== 'undefined' && !_asmDoeGenRouting && typeof _asmDoeGen !== 'undefined') { _asmDoeGen._sourceRecommendation = null; _asmDoeGenCancel = null; }
  saveDB();
  renderDoeMatrix();
}

// Generate-tab page — Phase 2: full-page form inlined directly into
// the tab (no modal). The form body comes from _asmDoeGenModalHtml,
// which is the same HTML the legacy modal flow renders, so changes
// to factor list / mixture mode / parameters automatically show up
// in both places. The page wraps it with a sticky header (containing
// a Generate button) and a footer Generate button so the action is
// reachable regardless of scroll position. A small "recent
// generations" strip lives below as before.
function _asmGenerateLandingHtml() {
  const A = _asmDoeGen;
  // Phase 2 needs the same default state nudges that asmOpenDoeGenerator
  // applies — without them the form would render with an empty factor
  // list on first visit. Apply them idempotently here.
  if (!A.factors.length) A.factors = [{ id: '', low: 0, high: 100, unit: '%' }];
  A._quickAddProject = false;
  if (A.balanceFactorId && !A.factors.some(f => f.id === A.balanceFactorId)) {
    A.balanceFactorId = '';
  }

  // Recent designs. This used to reverse-engineer a design list from the
  // formulations themselves, which meant a 32-run design filled all eight slots
  // with near-identical cards and showed only the two fields Generate happened
  // to stamp. Saved design records give one card per DESIGN, with the numbers
  // that actually describe it. Older workspaces have runs but no records, so the
  // formulation-derived strip stays as a fallback rather than showing nothing.
  // Newest 6 by default; "Show all N designs" expands in place (36b: a 7th or
  // older design had no card, so no Runs / Report / Delete anywhere in the app).
  const allDesigns = (db.doeDesigns || [])
    .slice()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const recentDesigns = _asmDoeShowAllDesigns ? allDesigns : allDesigns.slice(0, 6);
  const legacyDOE = recentDesigns.length ? [] : (db.formulations || [])
    .filter(f => (f.type === 'DOE' || f.doeDesign) && !f.doeDesignId)
    // String-minus-string is NaN — was a silent no-op before this fix.
    // createdAt is always ISO since the 2026 numeric-→-string migration,
    // so localeCompare gives correct newest-first ordering.
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 8);

  const _designCard = (d) => {
    const proj = d.projectId ? (db.projects || []).find(p => p.id === d.projectId) : null;
    // A project in Trash: say so instead of silently dropping the line.
    const projGone = !proj && d.projectId && typeof flTrashEntryFor === 'function' && flTrashEntryFor('project', d.projectId);
    const ixf = typeof flDoeIndexFactor === 'function' ? flDoeIndexFactor(d) : null;   // superfat at 3, 6, 9% is a factor too
    const facNames = [...(d.factors || []).map(f => f.name), ixf && ixf.name].filter(Boolean);
    const nFac = (d.factors || []).length + (ixf ? 1 : 0), nCons = (d.constraints || []).length;
    // D-efficiency only exists for D-optimal; the other types don't compute one,
    // so an absent value is normal and must not read as a failure.
    const dEff = Number.isFinite(d.dEfficiency)
      ? (() => {
          const rel = d.dEfficiencyKind ? d.dEfficiencyKind === 'relative'
            : /^scheffe-/.test(String((d.settings || {}).doptModel || ''));
          return `<span data-tip="${rel
            ? 'Relative D-efficiency: 100% = the best this model can do in this region. Not comparable with an unconstrained design.'
            : 'D-efficiency: 100% = the orthogonal ideal'}">${rel ? 'Rel. D-eff' : 'D-eff'} ${d.dEfficiency.toFixed(0)}%</span>`;
        })() : '';
    const bits = [
      `${d.runCount || 0} run${(d.runCount || 0) === 1 ? '' : 's'}`,
      `${nFac} factor${nFac === 1 ? '' : 's'}`,
      nCons ? `${nCons} constraint${nCons === 1 ? '' : 's'}` : '',
      d.mixtureMode ? 'mixture' : '',
      dEff,
      d.droppedRuns ? `${d.droppedRuns} dropped` : '',
    ].filter(Boolean);
    return `
      <div id="doe-design-${d.id}" style="padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;display:flex;flex-direction:column;gap:5px">
        <div style="display:flex;align-items:baseline;gap:6px">
          <span style="font-size:9.5px;font-weight:700;letter-spacing:.04em;color:var(--dk-blue-fg, #1e40af);background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:3px;padding:1px 5px;flex:none">${esc(_asmDoeLabel(d.designType))}</span>
          <span style="font-size:10.5px;color:var(--dk-faint, #94a3b8);flex:none">${esc(d.uid || '')}</span>
        </div>
        <div style="font-size:12.5px;font-weight:600;color:var(--dk-text, #0f172a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" data-tip="${esc(d.name || d.uid || '—')}">${esc(d.name || d.uid || '—')}</div>
        <div style="font-size:10.5px;color:var(--dk-muted, #64748b);line-height:1.5">${bits.join(' · ')}</div>
        ${facNames.length ? `<div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" data-tip="${esc(facNames.join(', '))}">${esc(facNames.join(', '))}</div>` : ''}
        ${proj ? `<div style="font-size:10.5px;color:var(--dk-faint, #94a3b8)">${esc(proj.name)}${flProjLockHtml(proj)}</div>` : projGone ? `<div style="font-size:10.5px;color:var(--dk-faint, #94a3b8)">${esc(flMissingRefText('project', d.projectId))}</div>` : ''}
        <div style="display:flex;gap:5px;margin-top:2px">
          <button class="btn btn-secondary btn-sm btn-mini" style="font-size:10.5px;padding:2px 7px" onclick="_asmDoeShowDesignRuns('${d.id}')" data-tip="Show its formulas">Runs</button>
          <button class="btn btn-secondary btn-sm btn-mini" style="font-size:10.5px;padding:2px 7px" onclick="openReportModal('doedesign','${d.id}')" data-tip="Print or export its report">Report</button>
          <button class="btn btn-secondary btn-sm btn-mini" style="font-size:10.5px;padding:2px 7px;margin-left:auto;color:var(--dk-red-fg, #b91c1c)" onclick="_asmDoeDeleteDesign('${d.id}', event)" data-tip="To Trash; its formulas stay">Delete</button>
        </div>
      </div>`;
  };

  const recentHtml = (recentDesigns.length || legacyDOE.length) ? `
    <div class="card an-card" style="padding:18px 22px;margin:14px 0 24px;background:var(--dk-surface, #fff)">
      <div style="display:flex;align-items:baseline;justify-content:space-between;margin-bottom:10px">
        <div style="font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:0.06em;font-weight:700">${recentDesigns.length ? (_asmDoeShowAllDesigns ? `DOE designs (${allDesigns.length})` : 'Recent DOE designs') : 'Recent DOE generations'}</div>
        <button class="btn btn-secondary btn-sm btn-mini" onclick="_asmDoeAllRunsInAnalyze()" data-tip="Every run in Analyze, no design scope" style="font-size:11px;padding:3px 8px">All runs in Analyze →</button>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px">
        ${recentDesigns.length
          ? recentDesigns.map(_designCard).join('')
          : legacyDOE.map(f => `
          <div style="padding:9px 11px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
            <div style="font-size:12.5px;font-weight:600;color:var(--dk-text, #0f172a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" data-tip="${esc(f.name || f.uid || '—')}">${esc(f.name || f.uid || '—')}</div>
            <div style="font-size:10.5px;color:var(--dk-muted, #64748b);margin-top:2px">${esc((f.doeDesign || '').toUpperCase())}${f.doeMixture ? ' · mixture' : ''}</div>
          </div>`).join('')}
      </div>
      ${allDesigns.length > 6 ? `<div style="margin-top:8px"><a style="font-size:12px;color:var(--primary);cursor:pointer" onclick="_asmDoeToggleAllDesigns()">${_asmDoeShowAllDesigns ? flMsg('ui.asm.show_recent6', null, "Show only the 6 most recent") : flMsg('ui.asm.show_all_designs', { n: allDesigns.length }, `Show all ${allDesigns.length} designs`)}</a></div>` : ''}
    </div>` : '';

  return `
    <div class="card an-card" style="padding:0;background:var(--dk-surface, #fff)">
      <!-- No overflow:hidden here: it would scope sticky positioning to this
           card and silently cancel the generator's sticky output rail. The
           header below does its own corner rounding instead. -->
      <!-- Header — tinted green so it visually echoes the active Generate tab above -->
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px 16px;flex-wrap:wrap;padding:7px 22px;border-bottom:1px solid var(--dk-green-line, #a7f3d0);background:var(--dk-green-bg, #ecfdf5);border-radius:var(--radius) var(--radius) 0 0">
        <div style="display:flex;align-items:baseline;gap:10px">
          <img src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt="" style="width:20px;height:20px;object-fit:contain">
          <span style="font-size:16px;font-weight:700;color:var(--dk-text, #0f172a)">${flMsg('ui.asm.gen_doe_runs', null, "Generate DOE runs")}</span>
          <span style="font-size:12px;color:var(--dk-green-fg, #065f46);cursor:help" data-tip="Each run becomes a new formula with its ingredient levels, ready to batch, sample and test like any other.">— each run becomes a formula</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="margin-right:6px">${_asmDoeGenColsToggleHtml()}</span>
          ${(typeof hasFeature === 'function' && hasFeature('ai.analysis')) ? '<button class="btn btn-ai" onclick="_asmDoeGenAskAI()" data-tip="AI picks a design from your factors and run budget, and fills the form">' + flMsg('ui.ai.ask_prompt', null, "✦ Ask AI") + '</button>'
            : '<button class="btn btn-ai" onclick="proUpsell(\'ai.analysis\')" data-tip="AI design advice is a Pro feature">' + flMsg('ui.ai.ask', null, "Ask AI") + ' <span class="fl-pro" aria-hidden="true"></span></button>'}
          <button id="asm-doegen-generate-btn" class="${_asmDoeGenerateBtnClass()}" onclick="_asmGenerateRunFromPage()" data-tip="${esc(_asmDoeGenerateBtnTip())}">
            <span class="btn-doe-cta-icon"><img src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt="" style="width:16px;height:16px;object-fit:contain;filter:brightness(0)invert(1);vertical-align:-2px"></span>
            <span>${flMsg('ui.asm.generate_runs', null, "Generate runs")}</span>
          </button>
        </div>
      </div>
      <!-- Form body (the one Generate surface: the Designer and Design Space route here, 13 Dec) -->
      <div style="padding:6px 22px 22px">
        ${_asmDoeGenModalHtml()}
      </div>
      <!-- Footer with primary commit + reset -->
      <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:14px 22px;border-top:1px solid var(--border);background:var(--dk-subtle, #f8fafc)">
        <!-- Ask AI sits once, in the header (13 Dec: two on one page). Both Generate buttons show the same state. -->
        <button class="btn btn-secondary" onclick="_asmGenerateResetForm()"><span class="fl-ar fl-redo"></span> ${flMsg('ui.asm.reset_form_btn', null, "Reset form")}</button>
        ${typeof _asmDoeGenCancel !== 'undefined' && _asmDoeGenCancel ? '<button class="btn btn-secondary" onclick="_asmDoeGenCancelRoute()">Cancel</button>' : ''}
        <button class="${_asmDoeGenerateBtnClass()}" onclick="_asmGenerateRunFromPage()" data-tip="${esc(_asmDoeGenerateBtnTip())}">
          <span class="btn-doe-cta-icon"><img src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt="" style="width:16px;height:16px;object-fit:contain;filter:brightness(0)invert(1);vertical-align:-2px"></span>
          <span>Generate runs</span>
        </button>
      </div>
    </div>
    ${recentHtml}`;
}

// Submit from the Generate page. On success, switch to the Analyze
// tab so the user immediately sees the new formulations they just
// created. _asmDoeGenSubmit handles all validation, the alert, and
// already calls renderDoeMatrix() — we just chain a tab switch.
// Open Analyze showing EVERY run. Clears the row scope first: a design's Runs
// button leaves the matrix scoped to that design, and switching tabs kept it —
// so a button labelled "all" showed a handful of rows.
function _asmDoeAllRunsInAnalyze() {
  if (typeof asmClearScope === 'function') asmClearScope();
  setAsmMatrixTab('analyze');
}

// deleteDoeDesign existed with no way to reach it, so a design record could be
// created but never removed. Deleting the RECORD deliberately keeps the
// formulations — they are real lab records with batches and results — so the
// confirm says so rather than letting the user assume a cascade.
// Shift+click skips the confirmation: the record goes to Trash whole (factors,
// constraints, model) and nothing is cascaded, so a restore undoes it exactly.
function _asmDoeDeleteDesign(designId, ev) {
  const d = (typeof getDoeDesign === 'function') ? getDoeDesign(designId) : null;
  if (!d) return;
  const go = () => { deleteDoeDesign(designId); renderDoeMatrix(); };
  if (ev && ev.shiftKey) { go(); if (typeof toast === 'function') toast(`Deleted "${d.name || d.uid}" → Trash`); return; }
  const n = (typeof getDoeDesignFormulations === 'function') ? getDoeDesignFormulations(designId).length : 0;
  confirmDataAction({
    title: `Delete "${esc(d.name || d.uid)}"?`,
    message: flMsg('ui.asm.recover_trash', null, "You can recover this in Trash with its factors, constraints and model.") + `${n ? `\n\nThe ${n === 1 ? 'formula' : `${n} formulas`} it generated ${n === 1 ? 'is' : 'are'} not deleted: ${n === 1 ? 'it keeps its' : 'they keep their'} batches and results.` : ''}`,
    confirmLabel: 'Delete',
    danger: true,
    onConfirm: go,
  });
}

let _asmDoeShowAllDesigns = false;
function _asmDoeToggleAllDesigns() {
  _asmDoeShowAllDesigns = !_asmDoeShowAllDesigns;
  if (typeof flKeepScroll === 'function') flKeepScroll(renderDoeMatrix); else renderDoeMatrix();
}

// Show a saved design's runs in the Analyze matrix, so they arrive with every
// column, chart and export the matrix already provides.
// Set just before a navigation that should come back to a specific design card.
// Kept as a one-shot rather than a parameter because asmSendSelectionToDoe is
// shared with the bulk bars, which have no card to return to.
let _asmDoeReturnHint = null;
function _asmDoeShowDesignRuns(designId) {
  const forms = (typeof getDoeDesignFormulations === 'function') ? getDoeDesignFormulations(designId) : [];
  if (!forms.length) {
    toast(flMsg('ui.asm.design_no_runs', null, "This design has no runs left — its formulas were deleted."));
    return;
  }
  // asmSendSelectionToDoe already scopes the matrix to a set of rows, switches
  // to Analyze and navigates. Reusing it keeps one code path for "show me
  // exactly these runs" instead of a second, subtly-different one here.
  _asmDoeReturnHint = { selector: '#doe-design-' + designId };
  asmSendSelectionToDoe('formulation', forms.map(f => f.id));
}

function _asmGenerateRunFromPage() {
  const projectId = _asmDoeGen.projectId;
  _asmDoeGenSubmit(false, (created) => {
    if (typeof _asmDoeGenCancel !== 'undefined') _asmDoeGenCancel = null;   // made: nothing to cancel back to
    // Land on the runs just made: the matrix scoped to them, the view their
    // design's "Runs" button opens (dogfood 11 Dec: the Formulas list opened
    // with an older comparison still showing, and the runs were nowhere).
    if (created.length && typeof asmSendSelectionToDoe === 'function') {
      asmSendSelectionToDoe('formulation', created.map(f => f.id));
      return;
    }
    // Fallback: the formulations list, filtered to the project when one was set.
    navigate('formulations');
    if (projectId) {
      if (typeof clearFormFilters === 'function') clearFormFilters();
      if (typeof toggleFormFilter === 'function') toggleFormFilter('project', projectId);
    }
    // Scroll to + yellow-flash the first created formulation.
    if (created.length && typeof flashNewRow === 'function') flashNewRow(created[0].id);
  });
}

// Reset the generator form to defaults. Confirms first if there's
// meaningful state to lose.
function _asmGenerateResetForm(_confirmed) {
  const A = _asmDoeGen;
  const hasState = (A.factors || []).some(f => f.id) || A.baseFormulaId || A.mixtureMode || A.projectId || A.namePrefix !== 'DOE-';
  if (hasState && !_confirmed) { confirmDataAction({ title: flMsg('ui.asm.reset_form', null, "Reset form"), message: flMsg('ui.asm.reset_form_q', null, "Reset the form — clear all factors, the base formula, mixture mode, project, and name prefix?"), confirmLabel: 'Reset', danger: true, onConfirm: () => _asmGenerateResetForm(true) }); return; }
  A.designType = 'full';
  A.factors = [{ id: '', low: 0, high: 100, unit: '%' }];
  A.mixtureMode = false;
  A.importAmt = null;
  A.balanceFactorId = '';
  A.levels = 2;
  A.replicates = 1;
  A.centerPoints = 3;
  A.alpha = 1.682;
  A.nRuns = 12;
  A.seed = 1;
  A.projectId = '';
  A.namePrefix = 'DOE-';
  A._quickAddProject = false;
  A.baseFormulaId = '';   // the base was left behind too (22 Oct): a "reset" form still holding a formula's rows
  A.baseBalanceId = '';
  // Everything below was left behind by the original reset. The visible
  // consequences: the constraints card still listed rules pointing at factors
  // that no longer exist, and the design-space plot still drew the PREVIOUS
  // design's runs against a now-blank region — a form that looks reset and
  // isn't.
  A.constraints = [];
  A.doptRuns = 12;
  A.doptModel = 'quadratic-int';
  A.doptAugmentFrom = '';
  A.simplexDegree = 3; A.runOrder = 'random';
  A.maxRuns = 0;
  A.responseId = '';
  A.responseText = '';
  A.spaceX = 0; A.spaceY = 1;
  if (typeof _asmDoeInvalidatePreview === 'function') _asmDoeInvalidatePreview();
  renderDoeMatrix();
}

function renderDoeMatrix() {
  // One ingredient map per formula for this render: kept until the render's synchronous work is done (13 Dec).
  if (!_asmIngMapCache) { _asmIngMapCache = new WeakMap(); queueMicrotask(() => { _asmIngMapCache = null; }); }
  // The builder's Rows and Columns pickers open the app's own menu (data-fl-form-dd="toolbar"), once they are drawn.
  setTimeout(() => { try { flEnhanceFormSelects(); } catch (_) {} }, 0);
  document.getElementById('page-title').textContent = flMsg('ui.page.doe_matrix', null, 'DOE Matrix');
  // The same top-right pair as every Analyze view (29s): Views ▾ · Export ▾ (they were toolbar step 5).
  document.getElementById('topbar-actions').innerHTML = `
    ${typeof flSvTriggerHtml !== 'function' ? '' : asmInit().matrixTab === 'generate'
      // Generate keeps its own views: the design setup, not the matrix (Jun, 22 Oct).
      ? flSvTriggerHtml('doe-gen', { attrs: 'data-tour="doe.saveview"', tip: flMsg('ui.asm.save_design_setup_tip', null, "Save this design setup (design type, factors and ranges, base formula, constraints) under a name, load one, or share it with the workspace") })
      : flSvTriggerHtml('doe', { attrs: 'data-tour="doe.saveview"', tip: flMsg('ui.asm.save_view_setup_tip', null, "Save this setup (grain, columns, statistics, sort, the Analyze plot) under a name, load one, or share it with the workspace") })}
    <button type="button" class="btn btn-secondary btn-sm" aria-haspopup="true" aria-expanded="false" onclick="flMenuToggle('asm-export-dd', event)"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> Export <span class="fl-dd-chev fl-menu-chev" aria-hidden="true"></span></button>
    <div id="asm-export-dd" class="fl-menu tc-dropdown">
      ${flMenuItemHtml({ onclick: 'asmDownloadMatrixCSV()', icon: '<img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ', label: 'CSV', tag: flMsg('ui.asm.visible_matrix', null, "visible matrix"), sub: flMsg('ui.asm.visible_matrix_sub', null, "The rows × columns on screen, with this grain, filter and columns") })}
      ${flMenuItemHtml({ onclick: 'asmPrintMatrix()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ', label: 'Print / PDF', tag: flMsg('ui.asm.visible_matrix', null, "visible matrix"), sep: true, sub: flMsg('ui.asm.print_dialog_sub', null, "Browser print dialog, with the toolbar hidden") })}
    </div>
    ${_asmGuideHidden() ? `<button class="btn btn-secondary btn-sm" onclick="asmShowGuide()" data-tip="Show workflow guide">${flMsg('ui.asm.help_btn', null, "? Help")}</button>` : ''}`;
  const asm = asmInit();
  // Restore-grain hook: when goBack() pops an entry pushed by
  // setAsmRowGrain (paste ↔ analytical transition), the router calls
  // navigate('doe-matrix', {_restoreGrain: prev}, true) which lands
  // here with _currentParams set. Apply the requested grain before
  // continuing so the prior grain is rehydrated; clear the marker so
  // it doesn't stick after a subsequent navigation.
  if (typeof _currentParams === 'object' && _currentParams && _currentParams._restoreGrain) {
    asm.rowGrain = _currentParams._restoreGrain;
    delete _currentParams._restoreGrain;
    saveDB();
  }
  // Same idea for the Analyze ↔ Generate tab (pushed by setAsmMatrixTab).
  if (typeof _currentParams === 'object' && _currentParams && _currentParams._restoreTab) {
    asm.matrixTab = _currentParams._restoreTab;
    delete _currentParams._restoreTab;
    if (typeof _asmDoeGenCancel !== 'undefined' && _asmDoeGenCancel) { _asmDoeGenCancel = null; _asmDoeGen._sourceRecommendation = null; }   // Back off a routed Generate: the route is over
    // Back from a Generate page the Designer or Design Space opened: reopen it there, as Cancel does (13 Dec).
    if (_currentParams._reopenAnalyze) { _asmAnalyze.view = _currentParams._reopenAnalyze; _asmAnalyze._reopenOnReturn = true; _asmAnalyze._dsReturnView = _currentParams._reopenReturn || null; delete _currentParams._reopenAnalyze; delete _currentParams._reopenReturn; }
    saveDB();
  }
  // Reopen the Analyze overlay if the user navigated away via "Create formula"
  // and pressed back — Designer state (_asmAnalyze) is already intact.
  if (_asmAnalyze._reopenOnReturn) {
    _asmAnalyze._reopenOnReturn = false;
    _asmAnalyze.open = true;
    requestAnimationFrame(_asmRenderAnalyze);
  }
  // If the Generate tab is active, short-circuit to its landing page —
  // doesn't depend on rows/columns/filter state at all.
  if (asm.matrixTab === 'generate') {
    document.getElementById('content').innerHTML = _asmMatrixTabBarHtml('generate') + _asmGenerateLandingHtml();
    // Canvases size from clientWidth, known once laid out. Without this a saved view, a reload or coming back to the page
    // showed an empty plot until the first change (6 Nov).
    requestAnimationFrame(() => { try { _asmDoeDrawSpace(); } catch (_) {} });
    return;
  }
  // Validate + self-heal the persisted grain: an unknown value (stale state,
  // older version, or a bad programmatic set) would make grainLabels[grain]
  // undefined and crash the whole render → the router falls back to Dashboard.
  const _VALID_GRAINS = ['formulation', 'lineageRoot', 'batch', 'sample', 'test', 'paste'];
  let grain = asm.rowGrain || 'sample';
  if (!_VALID_GRAINS.includes(grain)) { grain = 'formulation'; asm.rowGrain = grain; saveDB(); }
  // Pasted-data grain has its own self-contained shell (no db columns,
  // presets, or composition toolbar) — short-circuit before any db work.
  if (grain === 'paste') { _asmRenderPaste(); return; }
  // Apply the initial 'minimal' preset for fresh users so they start with a
  // clean meta-only view they can build up, rather than 66 columns to wade
  // through. setAsmPreset rebuilds cols itself, so we exit and let it re-render.
  if (asm._needsPresetApply) {
    delete asm._needsPresetApply;
    setAsmPreset(asm.viewPreset);
    return;
  }

  let records = buildAsmRecords(grain);
  // Off-target filter (leverages planned-vs-actual): keep only records whose
  // as-prepared composition drifts from the proposal by ≥ the threshold (%).
  // Records with no logged actual are dropped while the filter is active.
  const devThreshold = parseFloat(asm.deviationFilter);
  const devFilterActive = isFinite(devThreshold) && devThreshold >= 0;
  if (devFilterActive) {
    records = records.filter(r => { const d = _asmRecordDeviation(r); return d && d.maxAbsPct >= devThreshold; });
  }
  const customRows = devFilterActive ? [] : (asm.customRows || []).map(cr => ({
    _rowId: cr.id, _type: 'custom', _formulas: [], _measurements: [],
    _meta: { 'meta:sampleId': cr.label, 'meta:formulationName': cr.label },
  }));
  const allRecords = [...records, ...customRows];

  const { metaCols, ingCols, paramCols } = buildAsmCols(allRecords, grain);
  _asmCols = { metaCols, ingCols, paramCols };
  // Process-factor columns are DOE INPUTS, so they belong on the LEFT with the
  // other inputs — right after the ID/meta columns, ahead of composition and the
  // response (test/ƒx) columns on the right. They physically live in paramCols
  // (so every `[...meta,...ing,...param]` value/lookup spread still sees them), but
  // the rendered order pulls them forward. A user's saved drag-order still wins.
  const _factorCols = paramCols.filter(c => c.type === 'factor');
  const _nonFactorParams = paramCols.filter(c => c.type !== 'factor');
  const allCols = [...metaCols, ..._factorCols, ..._asmVaryFirst(ingCols, records), ..._nonFactorParams];
  // Self-heal named presets: re-derive their hidden set against the CURRENT column
  // universe so a filter / grain / added-factor change that introduces new columns
  // can't leak columns the preset means to hide (and can't feed Analyze a stale
  // column set — Analyze reads _asmState.visibleCols computed just below). 'custom'
  // keeps the user's manual choices. Persist only when it actually drifts.
  if (asm.viewPreset && asm.viewPreset !== 'custom') {
    const fresh = _asmPresetHiddenKeys(asm.viewPreset, metaCols, ingCols, paramCols);
    if (fresh) {
      const curSet = new Set(asm.hiddenCols || []);
      if (fresh.length !== curSet.size || fresh.some(k => !curSet.has(k))) {
        asm.hiddenCols = fresh;
        try { saveDB(); } catch (_) {}
      }
    }
  }
  const hidden = new Set(asm.hiddenCols || []);
  // For pivoted columns, the "hidden" check uses the base param key
  let visibleCols = allCols.filter(c => !hidden.has(c.key) && !hidden.has(c.pivotedFromKey || ''));
  // Apply user's saved column order + pinning so the rendered order
  // reflects drag-reorder and pin-left state.
  visibleCols = _asmApplyColOrder(visibleCols);
  const pinnedSet = new Set(asm.pinnedCols || []);

  // Auto-hide empty columns when the toggle is on. Iterate every visible
  // column once, scanning rows until we find a non-empty value — early
  // exit keeps this O(visibleCols * avgRowsUntilNonEmpty), typically fast.
  let autoHiddenCount = 0;
  if (asm.hideEmptyCols) {
    visibleCols = visibleCols.filter(c => {
      // Always keep meta columns — they're identifiers, not data
      if (c.key.startsWith('meta:')) return true;
      // Always keep process-factor columns — a just-added one is empty until the
      // user fills it in, so auto-hiding it the moment it appears is hostile.
      if (c.key.startsWith('factor:')) return true;
      for (const r of allRecords) {
        const v = asmCellVal(r, c);
        if (v !== '' && v !== null && v !== undefined) return true;
      }
      autoHiddenCount++;
      return false;
    });
  }
  const sortedRecords = _asmSortRows(allRecords, allCols);
  // Banded rows (Jun, 7 Dec): 266 formulas x 200+ columns read as one white sheet. Every other row takes the
  // shared band color; sticky cells paint it too, and a selected or custom row keeps its own color.
  const _asmBand = new Set(sortedRecords.filter((_, i) => i % 2 === 1).map(x => x._rowId));
  const _asmPlainBg = x => _asmBand.has(x._rowId) ? 'var(--dk-band, #eef1f6)' : 'var(--dk-surface, #fff)';
  // allCols too: the Designer's held rows need ingredient columns the user hid (an epoxy DOE's resin, 23 Dec).
  _asmState = { rows: sortedRecords, visibleCols, allCols };

  // If the Analyze overlay is open when the matrix re-renders (e.g. a data load or
  // scope change while analysing), refresh it against the now-current _asmState —
  // otherwise the overlay keeps the columns/rows it snapshotted at open and goes
  // stale (Designer fit + Model health lag the data). _asmRenderAnalyze self-heals
  // the column set and drops the Designer caches. Skip during the reopen-on-return
  // path (it schedules its own render below).
  if (_asmAnalyze && _asmAnalyze.open && !_asmAnalyze._reopenOnReturn
      && typeof document !== 'undefined' && document.getElementById('asm-analyze-overlay')) {
    // Synchronous (not rAF): the self-heal — re-derive columns, prune/reset the
    // Designer selection — must run even if the tab is backgrounded (rAF throttles
    // there). This never re-enters renderDoeMatrix, so it's safe mid-render.
    try {
      // For the Designer, self-heal the columns then re-render the WRAP in place —
      // a full _asmRenderAnalyze() rebuilds the whole overlay shell, blanking the
      // designer pane (and the title-bar advisor) for a frame before an rAF refills
      // it: content → blank → content, the "1-0-1" flicker on every filter change.
      // _asmRenderDesigner swaps wrap.innerHTML atomically = no blank frame. Other
      // views don't have an in-place path, so they still take the full refresh.
      if (_asmAnalyze.view === 'designer' && typeof _asmRenderDesigner === 'function'
          && document.getElementById('asm-designer-wrap')) {
        _asmAnalyzeSelfHealColumns();
        _asmPersistAnalyzeState();
        _asmRenderDesigner();
      } else {
        _asmRenderAnalyze();
      }
    } catch (_) {}
  }

  const grainLabels = { formulation: 'Formula', lineageRoot: 'Lineage Root', batch: 'Batch', sample: 'Sample', test: flMsg('ui.test.report', null, "Test Report") };
  const _fltIds = asm.filterFormulationIds || [];
  const _fltGrainIsFormula = (asm.rowGrain || 'formulation') === 'formulation';
  // Step 1's scope button carries the accent (blue outline) always: it decides
  // everything the matrix and Analyze show. It takes the solid blue (and Analyze
  // steps back to an outline, so there's still one primary) while the rows span
  // more than one project: mixing products is usually a mistake, and narrowing
  // the formulas really is the next step.
  const _matProjects = new Set();
  (_asmState.rows || []).forEach(r => (r._formulas || []).forEach(f => { if (f) _matProjects.add(f.projectId || flMsg('ui.fg.group_no_project', null, "(no project)")); }));
  const _matMixed = _matProjects.size > 1;
  const filterLabel = _fltIds.length
    ? `${_fltIds.length} formula${_fltIds.length > 1 ? 's' : ''}`
    : _fltGrainIsFormula ? flMsg('ui.doegen.all_formulas', null, "all formulas") : flMsg('ui.asm.by_formula_all', null, "by formula: all");
  // "Send to DOE" selection scope chip — shown only while a scope is active for
  // the current grain, with a one-click ✕ to clear it.
  const _scopeActive = asm.scopeGrain === grain && (asm.scopeRowIds || []).length;
  const _scopeNoun = { formulation: 'formula', batch: 'batch', sample: 'sample', test: 'report', lineageRoot: 'root' }[grain] || 'row';
  const _scopePicked = asm.scopeFrom === 'picked';   // narrowed from the selection bar, not sent from a list
  const _scopeN = (asm.scopeRowIds || []).length;
  const scopeChipHtml = _scopeActive
    ? `<button class="btn btn-sm asm-scope-chip" onclick="asmClearScope()" data-tip="Showing only ${_scopeN} ${_scopeN > 1 ? (_scopeNoun === 'batch' ? 'batches' : _scopeNoun + 's') : _scopeNoun} ${_scopePicked ? flMsg('ui.asm.kept_sel_bar', null, "kept from the selection bar") : flMsg('ui.asm.sent_from_list', null, "sent here from the list")}. ${flMsg('ui.asm.click_clear_all', null, "Click to clear and show all.")}">${_scopePicked ? '' : '<span class="fl-ar fl-ar-ne" aria-hidden="true"></span> '}${_scopeN} ${_scopePicked ? 'shown' : 'sent'} <span class="fl-cross" aria-hidden="true" style="margin-left:2px"></span></button>`
    : '';

  // Compute cumulative left offsets for pinned columns. The checkbox
  // column always sits at left:0 with width 32; pinned data cols stack
  // to its right in pin-order using their saved widths (or 140 default).
  const CHK_W = 32;
  let pinAcc = CHK_W;
  const pinOffset = {};
  visibleCols.forEach(c => {
    if (pinnedSet.has(c.key)) {
      pinOffset[c.key] = pinAcc;
      pinAcc += (asm.colWidths?.[c.key] || 140);
    }
  });

  const colHeader = (c) => {
    const isMeta  = c.key.startsWith('meta:');
    const isIng   = c.key.startsWith('ing:');
    const isParam = c.key.startsWith('param:');
    const isFactor = c.key.startsWith('factor:');
    // Process-factor columns get their own indigo identity so they're instantly
    // distinguishable from composition (green), tests/ƒx (purple) and meta (blue).
    const bg = isMeta ? 'var(--dk-blue-bg, #eff6ff)' : isIng ? 'var(--dk-green-bg, #f0fdf4)' : isFactor ? 'var(--dk-indigo-bg, #e8eaff)' : 'var(--dk-violet-bg, #faf5ff)';
    const fg = isMeta ? 'var(--dk-blue-fg, #1d4ed8)' : isIng ? 'var(--dk-green-fg, #15803d)' : isFactor ? 'var(--dk-indigo-fg, #312e81)' : 'var(--dk-violet-fg, #7e22ce)';
    const borderC = isMeta ? '#bfdbfe' : isIng ? '#bbf7d0' : isFactor ? '#a5b4fc' : '#e9d5ff';
    const baseKey = c.pivotedFromKey || c.key;
    const agg = asm.aggregation?.[baseKey] || _asmDefaultAgg(c);
    const showAgg = isParam || isIng;
    // A changed setting shows on the header itself (Jun, 2026-10-18: "each column reset is hidden
    // inside column config with no indication the column isn't default"): a non-default statistic or
    // reduction is an amber chip, and ↺ beside it puts the whole column back in one click.
    const chg = 'background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #b45309);border-radius:3px;padding:0 4px;opacity:1;font-weight:700';
    const aggChanged = !!(asm.aggregation?.[baseKey] && asm.aggregation[baseKey] !== _asmDefaultAgg(c));
    const aggBadge = showAgg ? `<span style="font-size:9.5px;color:${fg};opacity:0.7;text-transform:uppercase;letter-spacing:.04em;${aggChanged ? chg : ''}"${aggChanged ? ` title="Changed from ${esc(_asmDefaultAgg(c))}"` : ''}>${esc(agg)}</span>` : '';
    const redDefault = _asmDefaultReduction(c, c.sampleMeasurement) || '';
    const redChanged = !!(asm.reduction?.[baseKey] && asm.reduction[baseKey] !== redDefault);
    const resetBadge = _asmColCustomized(c, asm) ? `<button class="asm-col-reset" onclick="event.stopPropagation();asmResetColSettings('${escJsAttr(c.key)}')" data-tip="Changed from default. Click to reset: statistic ${esc(_asmDefaultAgg(c))}, no spread or spec colouring (layout stays)" aria-label="Reset column to default"><span class="fl-ar fl-redo"></span></button>` : '';
    // A factor is a DOE INPUT by default — label it so it reads unambiguously as a
    // factor you vary (vs. a measured response) at a glance.
    const factorBadge = isFactor ? `<span style="font-size:8.5px;color:var(--dk-indigo-fg, #3730a3);background:var(--dk-indigo-bg2, #e0e7ff);border-radius:3px;padding:0 4px;text-transform:uppercase;letter-spacing:.04em;font-weight:700">input</span>` : '';
    const redBadge = isParam && c.measTypes?.some(t => t === 'time_series' || t === 'distribution')
      ? `<span style="font-size:9.5px;color:${fg};opacity:0.6;text-transform:uppercase;letter-spacing:.04em;${redChanged ? chg : ''}"${redChanged ? ` title="Changed from ${esc(redDefault || 'default')}"` : ''}>·${esc(asm.reduction?.[baseKey] || redDefault)}</span>`
      : isParam && c.measTypes?.includes('ordinal')
        // An ordinal column holds scale POSITIONS (1 = first label), not
        // measurements: say so where the number is read (12v).
        ? `<span style="font-size:9.5px;color:${fg};opacity:0.6;text-transform:uppercase;letter-spacing:.04em" title="Ordinal scale: each value is its position on the scale${Array.isArray(c.sampleMeasurement?.scale) ? ' (' + esc(c.sampleMeasurement.scale.map((l, i) => (i + 1) + ' = ' + l).join(', ')) + ')' : ''}, so a mean is a mean of ranks.">·rank</span>`
        : '';
    const isSorted = asm.sortCol === c.key;
    // Standard app-wide indicator (triangle on the sorted column only) — the old
    // sorting/sort-*.svg trio had a near-white 'up' glyph and a ⇅ placeholder on
    // every unsorted column, which read as inconsistent across headers.
    const sortIcon = isSorted ? sortIndicatorHtml(asm.sortDir) : '';
    const userWidth = asm.colWidths?.[c.key];
    const widthStyle = userWidth ? `width:${userWidth}px;min-width:${userWidth}px;max-width:${userWidth}px;` : '';
    const labelMaxW  = userWidth ? `max-width:${userWidth - 30}px` : 'max-width:200px';
    const distStrip = asm.showDistributions ? _asmColDistributionHtml(c, sortedRecords, fg) : '';
    const isPinned = pinnedSet.has(c.key);
    const stickyStyle = isPinned
      ? `position:sticky;left:${pinOffset[c.key]}px;z-index:4;box-shadow:2px 0 6px -3px rgba(15,23,42,0.18);`
      : 'position:relative;';
    return `<th data-ckey="${esc(c.key)}"
      draggable="true"
      ondragstart="asmColDragStart(event, '${escJsAttr(c.key)}')"
      ondragover="asmColDragOver(event)"
      ondragleave="asmColDragLeave(event)"
      ondrop="asmColDrop(event, '${escJsAttr(c.key)}')"
      ondragend="asmColDragEnd(event, '${escJsAttr(c.key)}')"
      style="padding:6px 10px;font-size:11.5px;font-weight:600;white-space:nowrap;text-align:left;background:${bg};color:${fg};border-bottom:2px solid ${borderC};vertical-align:top;${stickyStyle}${widthStyle}">
      <div class="asm-col-menu-wrap" style="display:flex;align-items:center;gap:6px;justify-content:space-between">
        <div onclick="asmToggleSort('${escJsAttr(c.key)}')" style="display:flex;flex-direction:column;gap:2px;min-width:0;cursor:pointer;flex:1;user-select:none" data-tip="Click to sort · drag header to reorder">
          <span style="display:flex;align-items:center;min-width:0;${labelMaxW}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0"${c.condKey ? ` title="${esc(c.param + ' measured under ' + c.condLabel + ' ' + flMsg('ui.asm.one_col_per_cond', null, "one column per run condition; they are different responses, never averaged together"))}"` : (c.condKey === '' ? ` title="${esc(c.param + ' ' + flMsg('ui.asm.no_cond_readings', null, "with no run condition recorded. Readings taken under a run condition have their own columns beside this one."))}"` : '')}>${isPinned ? '⊙ ' : ''}${esc(c.label)}</span>${sortIcon}</span>
          ${(aggBadge || redBadge || factorBadge || resetBadge) ? `<span style="display:flex;gap:4px;align-items:center">${factorBadge}${aggBadge}${redBadge}${resetBadge}</span>` : ''}
        </div>
        ${isMeta ? '' : `<button class="asm-col-cog" onclick="event.stopPropagation();asmToggleColMenu(this,'${escJsAttr(c.key)}')" data-tip="Column settings" style="background:none;border:1px solid transparent;border-radius:6px;color:${fg};cursor:pointer;padding:0 4px;font-size:13px;flex-shrink:0"><span class="fl-gear" aria-hidden="true"></span></button>`}
        ${isMeta ? '' : _asmColMenuHtml(c, asm)}
      </div>
      ${distStrip}
      <div class="asm-col-resizer" onmousedown="asmStartColResize(event,'${escJsAttr(c.key)}')" ondblclick="asmResetColWidth('${escJsAttr(c.key)}')" data-tip="Drag to resize · double-click to reset"></div>
    </th>`;
  };

  // Checkbox column header — sticky at left:0. The header checkbox
  // selects all formulation/custom rows (the only kinds bulk-deletable).
  const allBulkable = (allRecords || []).filter(_asmRowIsSelectable);
  const allBulkableSelected = allBulkable.length > 0 && allBulkable.every(r => _asmSelectedRowIds.has(r._rowId));
  const headerCheckbox = `<th style="position:sticky;left:0;z-index:5;width:${CHK_W}px;background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border);padding:0;text-align:center">
    <input type="checkbox" ${allBulkableSelected ? 'checked' : ''} onchange="asmRowSelectAll(this.checked)" data-tip="Select all rows (bulk delete / duplicate)" style="width:14px;height:14px;cursor:pointer" />
  </th>`;
  // Show the action column only when there's something actionable in it
  // — currently only "✕ Remove" for user-added custom rows. Sample +
  // formulation rows have no actions in DOE Matrix (it's an analysis
  // workspace; data entry happens in the Test Reports / Formulations
  // workspaces). When no custom rows are visible, the column is hidden
  // entirely so the table doesn't carry a permanent empty trailing column.
  const hasCustomRows = (sortedRecords || []).some(r => r._type === 'custom');
  const headerRow = `<tr>
    ${headerCheckbox}
    ${visibleCols.map(colHeader).join('')}
    ${hasCustomRows ? '<th style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border);width:60px"></th>' : ''}
  </tr>`;

  const renderCell = (row, col, isSelectedRow) => {
    const val = asmCellVal(row, col);
    const ov = db.assembler.cellOverrides || {};
    const isOverridden = (row._rowId + '::' + col.key) in ov;
    const n = _asmCellCount(row, col);
    const isReadonly = col.key === 'meta:sampleId' && row._type === 'sample';
    const isParamMulti = col.key.startsWith('param:') && n > 1;
    const isFactorCell = col.key.startsWith('factor:');
    // Highlight by spec (per-column toggle)
    const baseKey = col.pivotedFromKey || col.key;
    const highlightOn = asm.highlight?.[baseKey] || asm.highlight?.[col.key];
    let hlBg = '', hlColor = '';
    if (highlightOn && col.key.startsWith('param:')) {
      const status = _asmHighlight(col, val, row);
      if (status === 'pass') { hlBg = 'var(--dk-green-bg2, #dcfce7)'; hlColor = 'var(--dk-green-fg, #166534)'; }
      else if (status === 'fail') { hlBg = 'var(--dk-red-bg2, #fee2e2)'; hlColor = 'var(--dk-red-fg, #991b1b)'; }
    }
    const userW = asm.colWidths?.[col.key];
    const maxW  = userW ? `max-width:${userW}px` : 'max-width:200px';
    const isPinned = pinnedSet.has(col.key);
    // Sticky cells need an opaque background so non-sticky content
    // doesn't bleed through them when scrolled horizontally. Use the
    // row's effective background (selection highlight wins).
    const rowBg = isSelectedRow ? 'var(--dk-yellow-bg2, #fef9c3)' : (row._type === 'custom' ? 'var(--dk-amber-bg, #fffbeb)' : _asmPlainBg(row));
    const stickyBg = hlBg || rowBg;
    const stickyStyle = isPinned
      ? `position:sticky;left:${pinOffset[col.key]}px;z-index:2;background:${stickyBg};box-shadow:2px 0 6px -3px rgba(15,23,42,0.18);`
      : '';
    const styles = [
      'padding:6px 10px',
      'font-size:12px',
      'white-space:nowrap',
      maxW,
      'overflow:hidden',
      'text-overflow:ellipsis',
      'cursor:' + (isReadonly ? 'default' : 'cell'),
      'font-variant-numeric:tabular-nums',
      isOverridden ? 'font-style:italic;color:var(--dk-amber-fg, #b45309)' : '',
      (col.key === 'meta:deviation' && val !== '' && val != null && isFinite(parseFloat(val)) && typeof deviationTier === 'function')
        ? `color:${deviationTier(val).color};font-weight:600` : '',
      hlBg && !isPinned ? `background:${hlBg};color:${hlColor};font-weight:500` : '',
      hlBg && isPinned ? `color:${hlColor};font-weight:500` : '',
      // Faint tint marks a process-factor cell as a fillable input (skip when the
      // column is pinned — its sticky background is set explicitly above).
      isFactorCell && !isPinned && !hlBg ? 'background:var(--dk-violet-bg, #f6f5ff)' : '',
      stickyStyle,
    ].filter(Boolean).join(';');
    // n=N on a pooled test-parameter cell opens the readings behind it.
    const nBadge = isParamMulti
      ? ((typeof flReadingsBadgeHtml === 'function') ? flReadingsBadgeHtml(n, '_asmCellReadings(this)', '', `d:${row._rowId}|${col.key}`) : `<span style="font-size:9.5px;color:${hlColor || 'var(--dk-faint, #94a3b8)'};margin-left:6px;opacity:0.7">n=${n}</span>`)
      : '';
    const cellHtml = (isFactorCell && (val === '' || val == null))
      ? '<span style="color:#8b90d9" data-tip="Double-click to enter a value">–</span>'
      : esc(col.key === 'cost:perkg' && val !== '' && val != null && isFinite(parseFloat(val)) ? parseFloat(val).toFixed(2)
        // A composition share worked out from grams or parts reads 72.68, not 72.682273 (dogfood 17 Dec, round 9).
        : (/^(ing|sub):/.test(col.key) && !isOverridden && val !== '' && val != null && /^-?\d+\.\d{5,}$/.test(String(val).trim())) ? _asmFmtNum(parseFloat(val))
        : String(val));   // money reads in cents (dogfood 11 Dec: 6.75 beside 9.836); the stored value keeps 4 dp
    return `<td style="${styles}"
        data-rid="${row._rowId}"
        data-ckey="${esc(col.key)}"
        data-readonly="${isReadonly}"
        ${isOverridden ? 'title="Overridden; right-click to clear"' : ''}
        ondblclick="asmCellEdit(this)"
        onblur="asmCellCommit(this)"
        onkeydown="asmCellKey(event,this)"
        oncontextmenu="asmCellRightClick(event,this)"
      >${cellHtml}${nBadge}</td>`;
  };

  const renderCheckCell = (row) => {
    const selectable = _asmRowIsSelectable(row);
    const checked = _asmSelectedRowIds.has(row._rowId);
    const rowBg = checked ? 'var(--dk-yellow-bg2, #fef9c3)' : (row._type === 'custom' ? 'var(--dk-amber-bg, #fffbeb)' : _asmPlainBg(row));
    return `<td style="position:sticky;left:0;z-index:2;background:${rowBg};width:${CHK_W}px;text-align:center;padding:0;box-shadow:2px 0 6px -3px rgba(15,23,42,0.18)">
      ${selectable ? `<input type="checkbox" ${checked ? 'checked' : ''} onchange="asmRowSelect('${escJsAttr(row._rowId)}', this.checked)" style="width:14px;height:14px;cursor:pointer" />` : ''}
    </td>`;
  };

  // colspan = checkbox + data cols + (action col only when shown).
  // When sortedRecords is empty, hasCustomRows is necessarily false
  // (no rows = no custom rows), so no action col.
  const emptyStateColspan = visibleCols.length + 1 + (hasCustomRows ? 1 : 0);
  const tableBody = !sortedRecords.length
    ? `<tr><td colspan="${emptyStateColspan}" style="text-align:center;padding:48px;color:var(--dk-faint, #94a3b8);font-size:13px">
         ${(db.formulations || []).some(f => f && !f.deletedAt)
           ? flMsg('ui.asm.no_data_grain', null, "No data at this grain. Try a different row grain or clear the formula filter.")
           : flMsg('ui.doe.no_formulas', null, "No formulas yet. Add one, or design runs with Generate above.")}</td></tr>`
    : sortedRecords.map(row => {
        const isCustom = row._type === 'custom';
        const isSelected = _asmSelectedRowIds.has(row._rowId);
        const rowBg = isSelected ? 'background:var(--dk-yellow-bg2, #fef9c3);' : (isCustom ? 'background:var(--dk-amber-bg, #fffbeb);' : `background:${_asmPlainBg(row)};`);
        // Action column shown only when at least one custom row exists in
        // the visible set (computed once above as hasCustomRows). DOE
        // Matrix is an analysis workspace — data entry / metadata editing
        // happens in the workspace that owns that data (Test Reports,
        // Formulations, etc.). Custom rows are the one exception because
        // they ONLY exist in DOE Matrix scope, so they need a way to be
        // removed from here.
        const actionCell = hasCustomRows
          ? `<td style="padding:4px 8px;white-space:nowrap;width:60px;text-align:center">${
              isCustom
                ? `<button class="btn btn-danger btn-sm btn-icon" onclick="asmDeleteCustomRow('${escJsAttr(row._rowId)}')" data-tip="Remove"><span class="fl-cross" aria-hidden="true"></span></button>`
                : ''
            }</td>`
          : '';
        return `<tr style="${rowBg}">
          ${renderCheckCell(row)}
          ${visibleCols.map(col => renderCell(row, col, isSelected)).join('')}
          ${actionCell}
        </tr>`;
      }).join('');

  const zoomPct = Math.round((asm.zoom || 1) * 100);
  const preset = asm.viewPreset || 'custom';

  document.getElementById('content').innerHTML = `
    ${_asmMatrixTabBarHtml('analyze')}
    ${typeof mobileWarnBannerHtml === 'function' ? mobileWarnBannerHtml(flMsg('ui.asm.mobile_warn', null, "DOE Matrix is a wide cross-sample comparison grid — open on a desktop screen for editing and column management.")) : ''}
    ${_asmGuideHtml()}
    <div class="card an-card asm-toolbar-card">
      <div class="asm-toolbar">
        <div class="asm-toolbar-left">
          <!-- ① ROWS — what each row represents -->
          <div class="asm-toolbar-group">
            <span class="asm-toolbar-step">1</span>
            <span class="asm-toolbar-grouplbl">Rows</span>
            <div class="asm-toolbar-controls">
              <select onchange="setAsmRowGrain(this.value)" data-tour="doe.grain" class="asm-toolbar-select" data-fl-form-dd="toolbar" data-tip="What one row is: a formula, lineage, batch, sample, test report, or pasted data">
                <optgroup label="TTLab data">
                  <option value="formulation" ${grain==='formulation'?'selected':''}>Formulas</option>
                  <option value="batch"       ${grain==='batch'?'selected':''}>Batch</option>
                  <option value="sample"      ${grain==='sample'?'selected':''}>Sample</option>
                  <option value="test"        ${grain==='test'?'selected':''}>${flMsg('ui.test.report', null, "Test Report")}</option>
                  <option value="lineageRoot" ${grain==='lineageRoot'?'selected':''}>${flMsg('ui.asm.grain_lineage', null, "Lineage Root (origin + descendants)")}</option>
                </optgroup>
                <optgroup label="External">
                  <option value="paste"       ${grain==='paste'?'selected':''}>⎘ ${flMsg('ui.doe.paste_any', null, "Paste any table")}</option>
                </optgroup>
              </select>
              <button class="btn btn-sm asm-scope-btn${_matMixed ? ' asm-scope-btn--cta' : ''}" onclick="asmOpenFilter()" data-tip="${_matMixed ? flMsg('ui.asm.rows_span_projects', { n: _matProjects.size }, `Rows span ${_matProjects.size} projects: narrow to one to compare like with like`) : flMsg('ui.asm.choose_formulas', null, "Choose which formulas are in the matrix")}"><img class="svg-icon" src="icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt=""> ${filterLabel} <span class="fl-tri fl-tri-down asm-scope-caret" aria-hidden="true"></span></button>
              ${scopeChipHtml}
              ${grain === 'batch' ? `<button class="btn btn-secondary btn-sm asm-toolbar-toggle${asm.batchOriginOnly?' on':''}" onclick="toggleAsmBatchOriginOnly()" data-tip="Hide derived batches, so the matrix shows one row per original mix.">${asm.batchOriginOnly?'✓':'⌥'} Origin only</button>` : ''}
              <button class="btn btn-secondary btn-sm" onclick="asmAddCustomRow()" data-tip="Add a blank row for a what-if formula">${flMsg('ui.doe.add_row', null, "+ Row")}</button>
            </div>
          </div>

          <div class="asm-toolbar-divider"></div>

          <!-- ② COLUMNS — what to display -->
          <div class="asm-toolbar-group">
            <span class="asm-toolbar-step">2</span>
            <span class="asm-toolbar-grouplbl">Columns</span>
            <div class="asm-toolbar-controls">
              <select onchange="setAsmPreset(this.value)" data-tour="doe.columns" class="asm-toolbar-select" data-fl-form-dd="toolbar" data-tip="Column presets: composition, tests, computed">
                <optgroup label="Common">
                  <option value="all"              ${preset==='all'?'selected':''}>${flMsg('ui.asm.preset_all', null, "All columns")}</option>
                  <option value="id-comp-tests-fx" ${preset==='id-comp-tests-fx'?'selected':''}>${flMsg('ui.doe.preset_comp_tests_fx', null, "Composition + Tests + ƒx")}</option>
                  <option value="id-comp-tests"    ${preset==='id-comp-tests'?'selected':''}>${flMsg('ui.doe.preset_comp_tests', null, "Composition + Tests")}</option>
                  <option value="id-comp-fx"       ${preset==='id-comp-fx'?'selected':''}>Composition + ƒx</option>
                </optgroup>
                <optgroup label="Single focus">
                  <option value="comp-only"  ${preset==='comp-only'?'selected':''}>${flMsg('ui.asm.preset_comp_only', null, "Composition only")}</option>
                  <option value="tests-only" ${preset==='tests-only'?'selected':''}>${flMsg('ui.asm.preset_tests_only', null, "Tests only")}</option>
                  <option value="fx-only"    ${preset==='fx-only'?'selected':''}>ƒx (theoretical) only</option>
                  <option value="minimal"    ${preset==='minimal'?'selected':''}>IDs only</option>
                </optgroup>
                <option value="custom" ${preset==='custom'?'selected':''} disabled>Custom (manual edit)</option>
              </select>
              <button class="btn btn-secondary btn-sm" onclick="asmOpenColConfig()" data-tip="${flMsg('ui.asm.show_hide_cols', null, "Show or hide columns")}">☰ ${visibleCols.length}/${allCols.length}${autoHiddenCount ? ` (${flMsg('ui.asm.empty_hidden', { n: autoHiddenCount }, `${autoHiddenCount} empty hidden`)})` : ''}</button>
              <button class="btn btn-secondary btn-sm asm-toolbar-toggle${asm.hideEmptyCols?' on':''}" onclick="toggleAsmHideEmpty()" data-tip="Hide columns with no values">${asm.hideEmptyCols?'✓':'☷'} ${flMsg('ui.doe.hide_empty', null, "Hide empty")}</button>
              ${(() => { const n = _asmCustomizedCount(allCols, asm); if (!n) return ''; const h = n - _asmCustomizedCount(visibleCols, asm); return `<button class="btn btn-secondary btn-sm" onclick="asmResetAllColSettings(${n})" data-tip="${flMsg('ui.asm.reset_all_cols_tip', { hiddenNote: h ? flMsg('ui.asm.hidden_now', { n: h }, `(${h} hidden now)`) : '' }, `Reset every changed column to default${h ? ` (${h} hidden now)` : ''}. Hidden, pinned and resized columns stay.`)}"><span class="fl-ar fl-redo"></span> ${flMsg('ui.asm.reset_n_cols', { n }, `Reset ${n} column${n === 1 ? '' : 's'}`)}</button>`; })()}
              ${(asm.rowGrain || 'formulation') === 'formulation' ? `<button class="btn btn-secondary btn-sm" onclick="asmOpenResultsGrid()">${flMsg('ui.doe.enter_results', null, "Enter results")}</button>` : ''}
              <button class="btn btn-secondary btn-sm" onclick="asmAddComputed()" data-tip="Add a column calculated from others, e.g. [Tensile] / [Density]">${flMsg('ui.doe.computed', null, "ƒx Computed")}</button>
              ${(asm.rowGrain === 'formulation' || asm.rowGrain === 'batch') ? `<button class="btn btn-secondary btn-sm" data-tour="doe.factor" onclick="asmAddFactorColumn()" data-tip="Add a process factor (temp, time, RPM…) per ${asm.rowGrain === 'batch' ? 'batch' : 'formula'}">${flMsg('ui.doe.add_factor', null, "+ Factor")}</button>` : ''}
            </div>
          </div>

          <div class="asm-toolbar-divider"></div>

          <!-- ③ DISPLAY — how the values in the cells are shown (not which
               columns exist). Composition data source + % vs raw + header
               distributions. -->
          <div class="asm-toolbar-group">
            <span class="asm-toolbar-step">3</span>
            <span class="asm-toolbar-grouplbl">Display</span>
            <div class="asm-toolbar-controls">
              <button class="btn btn-secondary btn-sm asm-toolbar-toggle${asm.useMeasured?' on':''}" data-tour="doe.measured" onclick="toggleAsmUseMeasured()" data-tip="Show the as-prepared composition instead of the formula's target">${asm.useMeasured?'✓':'⚖'} ${flMsg('ui.doe.use_measured', null, "Use measured")}</button>
              <button class="btn btn-secondary btn-sm asm-toolbar-toggle${_asmRawOn()?' on':''}" onclick="toggleAsmCompositionDisplay()" data-tip="${_asmPartsView ? flMsg('ui.asm.as_written_or_wt', null, "As the runs were written, or wt%") : flMsg('ui.asm.flattened_or_orig', null, "Flattened wt% or original units")}. Plots follow; the Designer uses wt%.">${_asmRawOn()?(_asmPartsView?(_asmPartsView==='parts'?'Parts':'Grams'):'<span class="fl-file" aria-hidden="true"></span> Raw'):flMsg('ui.doe.pct', null, "% Pct")}</button>
              <button class="btn btn-secondary btn-sm asm-toolbar-toggle${asm.showDistributions?' on':''}" onclick="toggleAsmDistributions()" data-tip="A small dot plot of each column's values in its header">${asm.showDistributions?'✓':'⋮'} ${flMsg('ui.doe.distributions', null, "Distributions")}</button>
              <button class="btn btn-secondary btn-sm asm-toolbar-toggle${(parseFloat(asm.deviationFilter)>=0)?' on':''}" data-tour="doe.offtarget" onclick="toggleAsmDeviationFilter()" data-tip="Only rows ≥2 wt-% off the planned composition">${(parseFloat(asm.deviationFilter)>=0)?'✓':'Δ'} ${flMsg('ui.doe.offtarget_only', null, "Off-target only")}</button>
              ${typeof deviationLegendHtml === 'function' ? `<span style="margin-left:2px;align-self:center">${deviationLegendHtml()}</span>` : ''}
            </div>
          </div>

          <div class="asm-toolbar-divider"></div>

          <!-- ④ ANALYZE — operates on the current matrix (depends on
               steps ① + ② above). Generate Runs lives separately in
               .asm-toolbar-right since it CREATES new rows independent
               of the current filter/columns. -->
          <div class="asm-toolbar-group">
            <span class="asm-toolbar-step">4</span>
            <span class="asm-toolbar-grouplbl">Analyze</span>
            <div class="asm-toolbar-controls">
              <button class="btn btn-doe-cta${_matMixed ? ' btn-doe-cta--quiet' : ''}" data-tour="doe.analyze" onclick="asmOpenScatter()">
                <span class="btn-doe-cta-icon"><img class="emoji-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt="" style="filter:brightness(0)invert(1)"></span>
                <span>Analyze</span>
                <span class="btn-doe-cta-sub">${flMsg('ui.doe.cta_sub', null, "scatter · heatmap · 3D · designer")}</span>
              </button>
            </div>
          </div>

          <!-- ⑤ OUTPUT moved to the top bar in 29s: Views ▾ · Export ▾, as on every Analyze view. -->
        </div>

      </div>
      <div style="margin-top:10px;display:flex;gap:14px;flex-wrap:wrap;font-size:11px;color:var(--dk-muted, #64748b);align-items:center">
        <span style="display:flex;align-items:center;gap:4px"><span style="width:10px;height:10px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:2px;display:inline-block"></span> Metadata</span>
        <span style="display:flex;align-items:center;gap:4px"><span style="width:10px;height:10px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:2px;display:inline-block"></span> Composition${_asmRawOn() ? (_asmPartsView ? ` (${_asmPartsView})` : '') : ' (%)'}</span>
        <span style="display:flex;align-items:center;gap:4px"><span style="width:10px;height:10px;background:var(--dk-violet-bg, #faf5ff);border:1px solid var(--dk-violet-line, #e9d5ff);border-radius:2px;display:inline-block"></span> Test Parameter</span>
        <span style="color:var(--dk-amber-fg, #b45309);font-style:italic">${flMsg('ui.doe.italic_override', null, "italic = manual override")}</span>
        <span style="cursor:help" data-tip="Click a column header to sort. ⚙︎ on a header: aggregation and spec highlight.">${flMsg('ui.doe.sort_per_col', null, "Sort · ⚙︎ per column")}</span>
      </div>
      ${asm.useMeasured ? (() => {
        // Coverage banner: how many rows resolve to a measured composition
        // through the lookup chain (sample variant → batch actual →
        // proposal). Meaningful at any grain that carries a sample or
        // batch. At Formulation grain the toggle is a no-op (no per-
        // event concept), so we warn.
        if (grain === 'formulation') {
          return `<div style="margin-top:8px;padding:6px 10px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:11.5px;color:var(--dk-amber-fg, #78350f)">⚖ <strong>Use measured</strong> is on but has no effect at Formula grain — switch to Batch, Sample, or Test Report grain to see measured composition.</div>`;
        }
        const total = sortedRecords.length;
        // A record qualifies as a "blend lineage" row when it has no proposal
        // formula (no formulationId) but does have either a sample variant or a
        // batch.actualComposition. _asmEffectiveFormulas synthesizes a pseudo-
        // formula from that actual so the row still shows real chemistry; we
        // surface the count so the user knows blends aren't being silently
        // skipped (and that those rows' "Use measured" status isn't really
        // optional — they have no proposal to fall back to).
        const sourceFor = (r) => {
          const hasProposal = !!(r._formulas && r._formulas[0] && (r._formulas[0].composition || []).length);
          if (_asmCanonicalVariant(r._sample)) return hasProposal ? 'sample' : 'blendSample';
          const b = r._batch || (r._sample?.batchId ? db.batches.find(x => x.id === r._sample.batchId) : null);
          if (b && Array.isArray(b.actualComposition) && b.actualComposition.length) return hasProposal ? 'batch' : 'blendBatch';
          return null;
        };
        let viaSample = 0, viaBatch = 0, viaBlend = 0;
        sortedRecords.forEach(r => {
          const s = sourceFor(r);
          if (s === 'sample') viaSample++;
          else if (s === 'batch') viaBatch++;
          else if (s === 'blendSample' || s === 'blendBatch') viaBlend++;
        });
        const withActual = viaSample + viaBatch + viaBlend;
        const pct = total ? Math.round(100 * withActual / total) : 0;
        const color = withActual === total ? 'var(--dk-green-fg, #15803d)' : withActual === 0 ? 'var(--dk-amber-fg, #b45309)' : 'var(--dk-sky-fg, #0369a1)';
        const bg    = withActual === total ? 'var(--dk-green-bg, #f0fdf4)' : withActual === 0 ? 'var(--dk-amber-bg2, #fef3c7)' : 'var(--dk-blue-bg, #eff6ff)';
        const bd    = withActual === total ? '#bbf7d0' : withActual === 0 ? '#fde68a' : '#bfdbfe';
        const parts = [];
        if (viaSample) parts.push(flMsg('ui.asm.via_sample_override', { via: viaSample }, `${viaSample} via sample override`));
        if (viaBatch)  parts.push(flMsg('ui.asm.via_batch', { via: viaBatch }, `${viaBatch} via batch`));
        if (viaBlend)  parts.push(`${viaBlend} blend-derived`);
        const breakdown = parts.length ? ` (${parts.join(', ')})` : '';
        const msg = withActual === 0
          ? flMsg('ui.asm.no_measured_comp', null, "No rows resolve to a measured composition — every row falls back to the proposal. Open a Batch and log its as-prepared composition, or add a sample-level variant for cases where an aliquot was further modified.")
          : withActual === total
            ? flMsg('ui.asm.all_measured_comp', { breakdown }, `Every visible row resolves to a measured composition${breakdown}.`)
            : flMsg('ui.asm.some_measured_comp', { a: withActual, b: total, pct, rest: total - withActual, breakdown }, `${withActual} of ${total} rows resolve to measured (${pct}%)${breakdown}; the remaining ${total - withActual} fall back to the proposal.`);
        return `<div style="margin-top:8px;padding:6px 10px;background:${bg};border:1px solid ${bd};border-radius:6px;font-size:11.5px;color:${color}">⚖ <strong>Use measured</strong>: ${msg}</div>`;
      })() : ''}
      ${_asmRawOn() && !_asmPartsView ? (() => {
        // Banner explaining what raw mode does and what it costs.
        // Count mixed-unit columns so the user knows how many of
        // their visible columns have the comparability problem.
        // Also count records whose proposal formula contains sub-
        // formula rows (which raw mode skips because units can't be
        // reconciled through nesting) so the user knows when their
        // table is showing partial-only chemistry.
        const ingColsLocal = (_asmCols.ingCols || []);
        const mixedCount = ingColsLocal.reduce((n, c) => n + (/mixed:/.test(c.label) ? 1 : 0), 0);
        const mixedNote = mixedCount > 0
          ? ` <strong style="color:var(--dk-amber-fg, #b45309)">${mixedCount} column${mixedCount === 1 ? '' : 's'}</strong> have mixed units across rows — values in those can't be meaningfully aggregated or regressed.`
          : '';
        let nestedCount = 0;
        (sortedRecords || []).forEach(rec => {
          (_asmEffectiveFormulas(rec) || []).forEach(f => {
            if (f && (f.composition || []).some(c => c && c.formulationId)) nestedCount++;
          });
        });
        const nestedNote = nestedCount > 0
          ? ` <strong style="color:var(--dk-amber-fg, #b45309)">${nestedCount} row${nestedCount === 1 ? '' : 's'}</strong> use nested sub-formulas — those leaves are hidden in raw mode. Switch to <strong>% Pct</strong> to see the flattened chemistry.`
          : '';
        return `<div style="margin-top:8px;padding:6px 10px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:11.5px;color:var(--dk-amber-fg, #78350f)"><span class="fl-file" aria-hidden="true"></span> <strong>Raw mode</strong>: composition cells show each row's amount in its original unit. Sub-formula rows are skipped (units can't be reconciled through nesting). Blend records are stored as pre-flattened wt-% leaves so they display correctly here. Analytics — scatter, regression, designer, range filters, find-similar — always use % regardless of this view setting.${mixedNote}${nestedNote}</div>`;
      })() : ''}
      ${!_asmRawOn() ? (() => {
        // %-mode density warning: volume-entered rows can only be turned into
        // wt-% if the ingredient has a density. Those that can't are silently
        // counted as 0% — surface them so the user knows what to fix.
        // Each ingredient behind the warning, with the formulas that use it, so
        // the warning can link straight to the fix (14l). An id with no
        // ingredient behind it is a different problem (deleted, not missing a
        // density): it was named by its raw id and had nowhere to link to.
        const noDens = new Map();
        const seen = new Set();
        (sortedRecords || []).forEach(rec => {
          _asmEffectiveFormulas(rec).forEach(f => {
            if (!f || seen.has(f.id)) return;
            seen.add(f.id);
            const hasVolAbs = (f.composition || []).some(c =>
              c && c.ingredientId && typeof isVolUnit === 'function' && isVolUnit((c.unit || '').trim()));
            if (!hasVolAbs || typeof _flattenComposition !== 'function') return;
            const { unresolved } = _flattenComposition(f);
            (unresolved || []).forEach(u => {
              if (u.reason !== 'no-density' || !u.ingredientId) return;
              if (!noDens.has(u.ingredientId)) noDens.set(u.ingredientId, { ing: db.ingredients.find(i => i.id === u.ingredientId) || null, forms: new Set() });
              noDens.get(u.ingredientId).forms.add(f);
            });
          });
        });
        if (!noDens.size) return '';
        const all = [...noDens.entries()];
        const live = all.filter(([, v]) => v.ing), gone = all.filter(([, v]) => !v.ing);
        const link = 'color:var(--dk-amber-fg, #92400e);text-decoration:underline;cursor:pointer;font-weight:600';
        const more = (arr, n, label) => arr.length > n ? `, <span title="${esc(arr.slice(n).map(label).join(', '))}" style="text-decoration:underline dotted;cursor:help">+${arr.length - n} more</span>` : '';
        const box = (html) => `<div style="margin-top:8px;padding:6px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:11.5px;color:var(--dk-amber-fg, #78350f)"><span class="fl-warn" aria-hidden="true"></span> ${html}</div>`;
        let out = '';
        if (live.length) {
          const list = live.slice(0, 3).map(([id, v]) => `<a onclick="navigate('ingredient-detail','${escJsAttr(id)}')" style="${link}" title="Open ${esc(v.ing.name)} to add its density">${esc(v.ing.name)}</a>`).join(', ')
            + more(live, 3, ([, v]) => v.ing.name);
          out += box(`<strong>${live.length} ingredient${live.length === 1 ? '' : 's'}</strong> ${flMsg('ui.asm.volume_no_density', { list }, `entered by volume can't convert to wt-% (no density). Add a density to ${list};`)} ${live.length === 1 ? 'it shows' : 'they show'} as 0% in the % view until then.`);
        }
        if (gone.length) {
          const forms = [...new Set(gone.flatMap(([, v]) => [...v.forms]))];
          const uids = forms.map(f => f.uid).filter(Boolean);
          const fl = forms.slice(0, 3).map(f => `<a onclick="navigate('formulation-detail','${escJsAttr(f.id)}')" style="${link}" title="Open ${esc(f.name || f.uid)} to replace the missing ingredient">${esc(f.uid || f.name)}</a>`).join(', ')
            + more(forms, 3, f => f.uid || f.name);
          const openAll = uids.length > 1 ? ` <a onclick="openRecordsInList('formulas','${uids.map(escJsAttr).join(',')}')" style="${link}" title="Open these formulas in the Formulas list">Open all ${uids.length}</a>` : '';
          out += box(`<strong>${gone.length} ingredient${gone.length === 1 ? '' : 's'} no longer exist${gone.length === 1 ? 's' : ''}</strong> (deleted: ${gone.map(([id]) => esc(id)).join(', ')}) but ${forms.length === 1 ? 'a formula still uses it' : `${forms.length} formulas still use ${gone.length === 1 ? 'it' : 'them'}`}: ${fl}.${openAll} ${flMsg('ui.asm.replace_gone_ing', null, "Replace it in each formula; it counts as 0% until then.")}`);
        }
        return out;
      })() : ''}
    </div>

    <div id="asm-scroll" style="overflow-x:auto;border-top-left-radius:12px;border-top-right-radius:12px;border:1px solid var(--border);border-bottom:none;background:var(--dk-surface, #fff);max-height:calc(var(--fl-vh, 100vh) - 300px);overflow-y:auto">
      <table style="border-collapse:collapse;width:max-content;min-width:100%;zoom:${asm.zoom||1}">
        <thead style="position:sticky;top:0;z-index:6">${headerRow}</thead>
        <tbody>${tableBody}</tbody>
      </table>
    </div>
    <!-- Floating bulk-action bar — only visible when ≥ 1 row is selected.
         Destructive verbs (Delete / Duplicate) were removed 2026-05-30:
         the DOE Matrix is an analytical surface and mutate ops belong on
         the canonical entity list views (Formulations / Samples / Test
         Results) where the action is contextually expected. Selection
         survives as a useful "narrow my export" gesture. -->
    <div id="asm-bulk-bar" style="display:${_asmSelectedRowIds.size ? 'flex' : 'none'};position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fff;padding:10px 14px;border-radius:10px;box-shadow:0 12px 32px rgba(15,23,42,0.35);z-index:80;align-items:center;gap:10px;font-size:13px">
      <span><strong class="asm-bulk-count" style="color:#fde68a">${_asmSelectedRowIds.size}</strong> selected</span>
      <span style="color:var(--dk-text-3, #475569)">·</span>
      ${_asmAskAiBtnHtml()}
      <button onclick="asmDownloadMatrixCSV(true)" data-tip="Download only the selected rows as a CSV file (Excel-compatible). Same columns as the visible matrix." style="background:#1f2937;color:#fff;border:1px solid #334155;border-radius:10px;padding:5px 10px;font-size:12px;cursor:pointer;font-family:inherit"><img class="svg-icon" src="icns-svg/actions/duplicate.svg?v=dcbf5dcc5c" alt="" style="filter:brightness(0)invert(1);vertical-align:-2px"> ${flMsg('ui.asm.csv_just_these', null, "CSV just these")}</button>
      <button onclick="asmKeepOnlySelected()" data-tip="Hide every other row in the matrix. Nothing is deleted." style="background:#1f2937;color:#fff;border:1px solid #334155;border-radius:10px;padding:5px 10px;font-size:12px;cursor:pointer;font-family:inherit">${flMsg('ui.asm.keep_only_these', null, "Keep only these")}</button>
      <button onclick="asmRemoveSelected()" data-tip="Hide these rows from the matrix. Nothing is deleted; bring them back from the filter or the “shown” chip." style="background:#1f2937;color:#fff;border:1px solid #334155;border-radius:10px;padding:5px 10px;font-size:12px;cursor:pointer;font-family:inherit">${flMsg('ui.asm.remove_from_matrix', null, "Remove from matrix")}</button>
      <button onclick="asmRowSelectionClear()" data-tip="Deselect all" style="background:transparent;color:var(--dk-faint, #cbd5e1);border:1px solid #334155;border-radius:10px;padding:5px 10px;font-size:12px;cursor:pointer;font-family:inherit">${flMsg('ui.asm.clear_sel', null, "× Clear")}</button>
    </div>
    <div class="asm-statusbar">
      <div class="asm-statusbar-left">
        <span><strong>${sortedRecords.length}</strong> ${grainLabels[grain].toLowerCase()} row${sortedRecords.length !== 1 ? 's' : ''}</span>
        <span class="asm-statusbar-sep">·</span>
        <span>${flMsg('ui.asm.comp_cols', { n: ingCols.length }, `${ingCols.length} composition col${ingCols.length !== 1 ? 's' : ''}`)}</span>
        <span class="asm-statusbar-sep">·</span>
        <span>${flMsg('ui.asm.param_cols', { n: paramCols.length }, `${paramCols.length} parameter col${paramCols.length !== 1 ? 's' : ''}`)}</span>
        ${Object.keys(asm.cellOverrides || {}).length ? `<span class="asm-statusbar-sep">·</span><span style="color:var(--dk-amber-fg, #b45309)">${Object.keys(asm.cellOverrides).length} override${Object.keys(asm.cellOverrides).length !== 1 ? 's' : ''}</span>` : ''}
        ${asm.sortCol ? `<span class="asm-statusbar-sep">·</span><span>sorted by ${esc(allCols.find(c => c.key === asm.sortCol)?.label || asm.sortCol)} ${asm.sortDir === 'desc' ? '<span class="fl-ar fl-ar-s"></span>' : '<span class="fl-ar fl-ar-n"></span>'}</span>` : ''}
      </div>
      <div class="asm-statusbar-right">
        <div class="asm-zoom-pill">
          <button onclick="setAsmZoom(-0.05)" data-tip="Zoom out (one step smaller)" class="asm-zoom-btn">−</button>
          <input type="range" min="0.5" max="2.0" step="0.05" value="${asm.zoom||1}" oninput="setAsmZoomTo(this.value)" aria-label="Zoom the table" class="asm-zoom-range" />
          <button onclick="setAsmZoom(0.05)" data-tip="Zoom in (one step larger)" class="asm-zoom-btn">+</button>
          <button onclick="setAsmZoom('reset')" data-tip="Reset zoom to 100%" class="asm-zoom-reset">${zoomPct}%</button>
        </div>
        <button class="btn btn-secondary btn-sm" onclick="asmExportCSV()" ${!sortedRecords.length ? 'disabled' : ''} data-tip="Download the matrix as on screen"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> CSV</button>
        <button class="btn btn-secondary btn-sm" onclick="asmExportJSON()" ${!sortedRecords.length ? 'disabled' : ''} data-tip="Download the matrix as JSON"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> JSON</button>
      </div>
    </div>`;
}

function _asmColMenuHtml(c, asm) {
  const isParam = c.key.startsWith('param:');
  const isComputed = c.key.startsWith('comp:');
  const isFactor = c.key.startsWith('factor:');
  const baseKey = c.pivotedFromKey || c.key;
  const showReduction = isParam && c.measTypes?.some(t => t === 'time_series' || t === 'distribution');
  const currentAgg = asm.aggregation?.[baseKey] || _asmDefaultAgg(c);
  const currentRed = asm.reduction?.[baseKey]   || _asmDefaultReduction(c, c.sampleMeasurement) || '';
  const isPivoted = !!asm.pivoted?.[baseKey];
  const grain = asm.rowGrain || 'sample';
  const showPivot = isParam && grain === 'formulation';
  const aggBtn = (fn) => `<button onclick="event.stopPropagation();asmSetAgg('${escJsAttr(baseKey)}','${fn}')" style="background:${fn===currentAgg?'var(--dk-blue-bg2, #dbeafe)':'transparent'};border:1px solid ${fn===currentAgg?'#3b82f6':'#e2e8f0'};border-radius:10px;padding:3px 8px;font-size:11.5px;cursor:pointer;color:${fn===currentAgg?'var(--dk-blue-fg, #1d4ed8)':'var(--dk-text, #1e293b)'};font-family:inherit">${fn}</button>`;
  const redOptions = c.measTypes?.includes('distribution') ? _ASM_RED_DIST : _ASM_RED_TS;
  const redBtn = (fn) => `<button onclick="event.stopPropagation();asmSetReduction('${escJsAttr(baseKey)}','${fn}')" style="background:${fn===currentRed?'var(--dk-blue-bg2, #dbeafe)':'transparent'};border:1px solid ${fn===currentRed?'#3b82f6':'#e2e8f0'};border-radius:4px;padding:3px 8px;font-size:11.5px;cursor:pointer;color:${fn===currentRed?'var(--dk-blue-fg, #1d4ed8)':'var(--dk-text, #1e293b)'};font-family:inherit">${fn}</button>`;
  return `<div class="asm-col-menu" style="display:none;position:absolute;top:calc(100% + 2px);right:0;z-index:5;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.15);padding:10px 12px;min-width:260px;font-weight:400;white-space:normal;text-align:left;text-transform:none;letter-spacing:normal;color:var(--text);font-size:13px">
    ${_asmColHasAgg(c) ? `<div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-muted, #64748b);margin-bottom:6px">Aggregate</div>
    <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:10px">${_ASM_AGG_FNS.map(aggBtn).join('')}</div>` : ''}
    ${showReduction ? `
      <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-muted, #64748b);margin-bottom:6px">Reduce (${esc(c.measTypes.find(t => t==='time_series' || t==='distribution'))})</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:10px">${redOptions.map(redBtn).join('')}</div>` : ''}
    ${showPivot ? `
      <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-muted, #64748b);margin-bottom:6px">Runs</div>
      <button onclick="event.stopPropagation();asmTogglePivot('${escJsAttr(baseKey)}')" style="background:${isPivoted?'var(--dk-blue-bg2, #dbeafe)':'transparent'};border:1px solid ${isPivoted?'#3b82f6':'#e2e8f0'};color:${isPivoted?'var(--dk-blue-fg, #1d4ed8)':'var(--dk-text, #1e293b)'};border-radius:4px;padding:5px 8px;font-size:11.5px;cursor:pointer;width:100%;font-family:inherit;margin-bottom:10px">
        ${isPivoted ? '✓ Spread runs into separate columns' : flMsg('ui.asm.spread_runs', null, "Spread runs into separate columns")}
      </button>` : ''}
    ${isParam ? `
      <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-muted, #64748b);margin-bottom:6px">Highlight</div>
      <button onclick="event.stopPropagation();asmToggleHighlight('${escJsAttr(c.key)}')" style="background:${asm.highlight?.[c.key]?'var(--dk-blue-bg2, #dbeafe)':'transparent'};border:1px solid ${asm.highlight?.[c.key]?'#3b82f6':'#e2e8f0'};color:${asm.highlight?.[c.key]?'var(--dk-blue-fg, #1d4ed8)':'var(--dk-text, #1e293b)'};border-radius:4px;padding:5px 8px;font-size:11.5px;cursor:pointer;width:100%;font-family:inherit;margin-bottom:6px">
        ${asm.highlight?.[c.key] ? '✓ ' + flMsg('ui.asm.color_by_spec', null, "Color by spec") : flMsg('ui.asm.color_by_spec', null, "Color by spec")}
      </button>
      <div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);margin-bottom:4px">Custom range (overrides each row's own spec):</div>
      <div style="display:flex;gap:4px;margin-bottom:10px">
        <input type="number" id="asm-rule-min-${esc(c.key)}" placeholder="min" value="${asm.highlightRules?.[c.key]?.min ?? ''}" onclick="event.stopPropagation()" style="width:60px;padding:3px 6px;border:1px solid var(--border);border-radius:4px;font-size:11.5px;font-family:inherit" />
        <input type="number" id="asm-rule-max-${esc(c.key)}" placeholder="max" value="${asm.highlightRules?.[c.key]?.max ?? ''}" onclick="event.stopPropagation()" style="width:60px;padding:3px 6px;border:1px solid var(--border);border-radius:4px;font-size:11.5px;font-family:inherit" />
        <button onclick="event.stopPropagation();asmSetHighlightRule('${escJsAttr(c.key)}',document.getElementById('asm-rule-min-${escJsAttr(c.key)}').value,document.getElementById('asm-rule-max-${escJsAttr(c.key)}').value)" style="background:var(--dk-blue-bg2, #dbeafe);border:1px solid #3b82f6;color:var(--dk-blue-fg, #1d4ed8);border-radius:4px;padding:3px 8px;font-size:11px;cursor:pointer;font-family:inherit;flex:1">Apply</button>
      </div>` : ''}
    ${isComputed ? `
      <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-muted, #64748b);margin-bottom:6px">Formula</div>
      <div style="font-size:11px;color:var(--dk-text-3, #475569);background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:4px;padding:5px 8px;margin-bottom:6px;font-family:monospace;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" data-tip="${esc(c.formula||'')}">${esc(c.formula||'')}</div>
      <button onclick="event.stopPropagation();asmEditComputed('${escJsAttr(c.computedId)}')" style="background:transparent;border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:4px;padding:5px 8px;font-size:11.5px;cursor:pointer;width:100%;font-family:inherit;margin-bottom:6px">Edit formula</button>
      <button onclick="event.stopPropagation();asmDeleteComputed('${escJsAttr(c.computedId)}')" style="background:var(--dk-red-bg, #fef2f2);border:1px solid var(--dk-red-line, #fecaca);color:var(--danger);border-radius:4px;padding:5px 8px;font-size:11.5px;cursor:pointer;width:100%;font-family:inherit;margin-bottom:6px">${flMsg('ui.asm.del_computed', null, "Delete computed column")}</button>` : ''}
    ${isFactor ? `
      <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-muted, #64748b);margin-bottom:6px">Process factor</div>
      <div style="font-size:11px;color:var(--dk-text-3, #475569);margin-bottom:6px">Editable numeric input${c.unit ? ` · unit ${esc(c.unit)}` : ''}. Double-click a cell to set it per ${grain === 'batch' ? 'batch' : 'formula'}; it acts as a DOE factor in Analyze.</div>
      <button onclick="event.stopPropagation();asmDeleteFactorColumn('${escJsAttr(c.factorId || '')}')" style="background:var(--dk-red-bg, #fef2f2);border:1px solid var(--dk-red-line, #fecaca);color:var(--danger);border-radius:4px;padding:5px 8px;font-size:11.5px;cursor:pointer;width:100%;font-family:inherit;margin-bottom:6px">${flMsg('ui.asm.del_factor', null, "Delete factor column")}</button>` : ''}
    <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-muted, #64748b);margin-bottom:6px;margin-top:4px">Layout</div>
    <button onclick="event.stopPropagation();asmTogglePinCol('${escJsAttr(c.key)}')" style="background:${(asm.pinnedCols||[]).includes(c.key) ? 'var(--dk-blue-bg2, #dbeafe)' : 'transparent'};border:1px solid ${(asm.pinnedCols||[]).includes(c.key) ? '#3b82f6' : '#e2e8f0'};color:${(asm.pinnedCols||[]).includes(c.key) ? 'var(--dk-blue-fg, #1d4ed8)' : 'var(--dk-text, #1e293b)'};border-radius:4px;padding:5px 8px;font-size:11.5px;cursor:pointer;width:100%;font-family:inherit;margin-bottom:6px">${(asm.pinnedCols||[]).includes(c.key) ? '✓ ' + flMsg('ui.asm.pinned_left', null, "⊙ Pinned to left") : flMsg('ui.asm.pin_left', null, "⊙ Pin to left")}</button>
    ${!isComputed ? `<button onclick="event.stopPropagation();asmHideCol('${escJsAttr(c.key)}')" style="background:var(--dk-red-bg, #fef2f2);border:1px solid var(--dk-red-line, #fecaca);color:var(--danger);border-radius:4px;padding:5px 8px;font-size:11.5px;cursor:pointer;width:100%;font-family:inherit">Hide column</button>` : ''}
    ${_asmColCustomized(c, asm) ? `<button onclick="event.stopPropagation();asmResetColSettings('${escJsAttr(c.key)}')" data-tip="Statistic ${esc(_asmDefaultAgg(c))}, no spread or spec colouring. Layout stays." style="background:transparent;border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:4px;padding:5px 8px;font-size:11.5px;cursor:pointer;width:100%;font-family:inherit;margin-top:6px;color:var(--dk-text, #1e293b)"><span class="fl-ar fl-redo"></span> Reset to default</button>` : ''}
  </div>`;
}

// DOE generator (asmOpenDoeGenerator, _asmDoeGen*, _asmDoeGenSubmit,
// _asmDoeGenFullFactorial/CCD/BBD/LHS, …) moved to
// js/views/assembler-doegen.js — loaded as a sibling script in
// index.html so the function names remain globally callable.


// ============================================================
// CSV export + Print the visible DOE matrix
// ============================================================
function asmDownloadMatrixCSV(selectedOnly) {
  // EX1: judged on the rows that go out (all, or just the selected ones).
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV of the DOE Matrix', { records: _asmExportRecords((_asmState?.rows || []).filter(r => !selectedOnly || (_asmSelectedRowIds && _asmSelectedRowIds.has(r._rowId)))), format: 'CSV' })) return;   // what members can take out (0114)
  // Build CSV from the same row/column shape the live matrix renders —
  // respects current grain, filter, hide-empty, computed columns.
  // _asmState's column field is named `visibleCols` (renderer sets it
  // at line ~4146); the earlier read of `_asmState.cols` was a typo
  // that caused every CSV export to short-circuit with the
  // "no matrix data" toast.
  //
  // selectedOnly: when true (from the floating bulk bar's
  // "⎘ CSV just these"), restrict to rows whose _rowId is in
  // _asmSelectedRowIds. Falsy = full visible matrix.
  if (!Array.isArray(_asmState?.rows) || !Array.isArray(_asmState?.visibleCols)) {
    toast(flMsg('ui.asm.no_matrix_export', null, "No matrix data to export — open the DOE Matrix first."));
    return;
  }
  let rows = _asmState.rows;
  const cols = _asmState.visibleCols;
  if (selectedOnly) {
    const sel = _asmSelectedRowIds;
    if (!sel || !sel.size) { toast(flMsg('ui.asm.no_rows_sel', null, "No rows selected — pick rows via the checkbox column first.")); return; }
    rows = rows.filter(r => sel.has(r._rowId));
    if (!rows.length) { toast(flMsg('ui.asm.sel_not_in_view', null, "Selected rows are not in the current matrix view.")); return; }
  }
  if (!rows.length) { toast(flMsg('ui.asm.zero_rows', null, "Matrix has zero rows.")); return; }
  const _recs = _asmExportRecords(rows);   // for the Restricted line
  const escCell = (typeof csvCell === 'function') ? csvCell : (v) => {
    if (v == null) return '';
    let s = String(v);
    // Formula-injection guard (see csvCell in js/utils.js). Quoting alone does
    // NOT protect — Excel strips the quotes, then evaluates the cell.
    if (/^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  };
  const header = cols.map(c => escCell(_asmCsvHeader(c))).join(',');
  const lines = rows.map(r => cols.map(c => escCell(asmCellVal(r, c))).join(','));
  const csv = (typeof flRestrictedCsvPrefix === 'function' ? flRestrictedCsvPrefix(_recs) : '') + [header, ...lines].join('\r\n');   // EX1 mark first
  // Trigger download
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const ts = flLocalStamp();
  const a = document.createElement('a');
  a.href = url;
  a.download = `doe-matrix${selectedOnly ? '-selected' : ''}-${ts}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function asmPrintMatrix() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a print of the DOE Matrix', { records: _asmExportRecords(), format: 'print', noBand: true })) return;   // what members can take out (0114); EX1 (band below)
  const _recs = _asmExportRecords();
  const _unband = _asmPrintBand(document.getElementById('asm-table-wrap') || document.querySelector('.asm-table-wrap'), _recs);
  // Hide every chrome element except the toolbar's column legend +
  // the matrix table itself by toggling a body class that the print
  // CSS targets.
  const origTitle = document.title;
  document.title = `doe-matrix-${flTodayIso()}`;
  document.body.classList.add('asm-printing-matrix');
  // 2× RAF + small delay so layout + title commit before the print
  // dialog snapshots the page.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    setTimeout(() => {
      window.print();
      setTimeout(() => {
        document.body.classList.remove('asm-printing-matrix');
        document.title = origTitle;
        _unband();
      }, 200);
    }, 50);
  }));
}
