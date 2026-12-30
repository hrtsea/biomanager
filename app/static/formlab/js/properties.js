// ============================================================
// PROPERTY PREDICTIONS — derived values computed from ingredient
// data and composition. Lives between the database and view layers.
//
// What's here today:
//   - Allergen catalog + rollup (formula → which allergens are
//     present, from which ingredients)
//   - Dietary flag catalog + intersection rollup
//   - Theoretical density of a formula (mass-fraction weighted)
//
// HLB blend now exists, but as a preset in the general theoretical-parameter
// engine (js/views/theoretical-params.js → "Blend HLB"), not a dedicated
// predictor here — it's a plain weight-average over ing.hlb, which _ingHlb
// (below) resolves from the surfactant details.
//
// Deliberately NOT predicted — and not worth adding, not just "yet":
//   - theoretical pH: pH is logarithmic, so a composition weight-average is
//     simply wrong; a real value needs a pKa / buffer-equilibrium solver.
//   - theoretical viscosity: a mixing rule (Refutas / Grunberg-Nissan) only
//     holds for ideal miscible SOLVENT blends, not thickened/networked systems,
//     so it would mislead on most real formulas.
// Shipping either would hand users an untrustworthy number, against the whole
// "grounded, cite-the-record" point of the app.
// ============================================================

// US FDA Big 9 + the EU 14 (Annex II) + natural rubber latex (cosmetics /
// medical device). Kept A→Z by label so every chip row and read-out agrees
// (2026-09-13). The EU fragrance-allergen list (80+ INCI substances) is
// deliberately NOT here — that is an INCI-level lookup, not a chip row.
var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
const PROP_ALLERGEN_CATALOG = [
  { value: 'celery',     get label() { return flMsg('ui.props.allergen.celery', null, "Celery"); } },
  { value: 'eggs',       get label() { return flMsg('ui.nl.allergen.eggs', null, "Eggs"); } },
  { value: 'fish',       get label() { return flMsg('ui.nl.allergen.fish', null, "Fish"); } },
  { value: 'gluten',     get label() { return flMsg('ui.props.allergen.gluten', null, "Gluten"); } },
  { value: 'latex',      get label() { return flMsg('ui.props.allergen.latex', null, "Latex (natural rubber)"); } },
  { value: 'lupin',      get label() { return flMsg('ui.props.allergen.lupin', null, "Lupin"); } },
  { value: 'milk',       get label() { return flMsg('ui.props.allergen.milk_dairy', null, "Milk / Dairy"); } },
  { value: 'molluscs',   get label() { return flMsg('ui.props.allergen.molluscs', null, "Molluscs"); } },
  { value: 'mustard',    get label() { return flMsg('ui.props.allergen.mustard', null, "Mustard"); } },
  { value: 'peanuts',    get label() { return flMsg('ui.nl.allergen.peanuts', null, "Peanuts"); } },
  { value: 'sesame',     get label() { return flMsg('ui.nl.allergen.sesame', null, "Sesame"); } },
  { value: 'shellfish',  get label() { return flMsg('ui.nl.allergen.shellfish', null, "Shellfish"); } },
  { value: 'soy',        get label() { return flMsg('ui.nl.allergen.soy', null, "Soy"); } },
  { value: 'sulfites',   get label() { return flMsg('ui.props.allergen.sulfites', null, "Sulfites"); } },
  { value: 'tree-nuts',  get label() { return flMsg('ui.nl.allergen.tree-nuts', null, "Tree Nuts"); } },
  { value: 'wheat',      get label() { return flMsg('ui.nl.allergen.wheat', null, "Wheat"); } },
];

// Dietary classifications a formula either is or isn't. These roll up by
// INTERSECTION across composition — a formula is vegan only if every
// ingredient with a non-zero amount is vegan.
// Only flags that are TRUE PER INGREDIENT belong here (the roll-up is an
// intersection). Nutrition claims on the finished product (keto, sugar-free)
// and flags derivable from allergens (nut-free, dairy-free) are left out.
// A→Z by label.
const PROP_DIETARY_CATALOG = [
  { value: 'alcohol-free',   get label() { return flMsg('ui.props.dietary.alcohol_free', null, "Alcohol-Free"); } },
  { value: 'cruelty-free',   get label() { return flMsg('ui.props.dietary.cruelty_free', null, "Cruelty-Free"); } },
  { value: 'gluten-free',    get label() { return flMsg('ui.props.dietary.gluten_free', null, "Gluten-Free"); } },
  { value: 'halal',          get label() { return flMsg('ui.props.dietary.halal', null, "Halal"); } },
  { value: 'kosher',         get label() { return flMsg('ui.props.dietary.kosher', null, "Kosher"); } },
  { value: 'natural-origin', get label() { return flMsg('ui.props.dietary.natural_origin', null, "Natural Origin (ISO 16128)"); } },
  { value: 'non-gmo',        get label() { return flMsg('ui.props.dietary.non_gmo', null, "Non-GMO"); } },
  { value: 'organic',        get label() { return flMsg('ui.props.dietary.organic', null, "Organic"); } },
  { value: 'palm-oil-free',  get label() { return flMsg('ui.props.dietary.palm_oil_free', null, "Palm Oil-Free"); } },
  { value: 'vegan',          get label() { return flMsg('ui.props.dietary.vegan', null, "Vegan"); } },
  { value: 'vegetarian',     get label() { return flMsg('ui.props.dietary.vegetarian', null, "Vegetarian"); } },
];

// ---- Function / Role presets + chip options ----
// The ingredient editor's Function / Role chips. Presets cover paint /
// coatings, personal care, food, pharma solid dose and polymers. The chip
// row shown to the user is the UNION of these and every value already used
// in the library (so a team's own vocabulary is always visible and
// removable), de-duplicated case-insensitively, most-used first then A→Z.
const ING_FUNCTION_PRESETS = [
  'Active Ingredient','Preservative','Emulsifier','Surfactant','Solvent','Co-solvent',
  'Humectant','Emollient','Occlusive','Thickener','Gelling Agent','Rheology Modifier',
  'pH Adjuster','Buffering Agent','Antioxidant','Chelating Agent','Stabilizer',
  'Film Former','Binder','Crosslinker','Dispersant','Plasticizer',
  'Pigment','Colorant','Defoamer','UV Filter','Penetration Enhancer','Fragrance',
  // 2026-09-13 additions
  'Filler','Bulking Agent','Sweetener','Flavor','Opacifier','Coalescing Aid','Wetting Agent',
  'Corrosion Inhibitor','Biocide','Lubricant','Disintegrant','Adhesion Promoter',
  'Conditioning Agent','Exfoliant','Foaming Agent','Foam Booster','Carrier / Diluent',
  'Catalyst','Initiator','Nucleating Agent','Flame Retardant','Anti-caking Agent',
];

// Split a stored pipe-delimited function string into trimmed labels.
function ingFunctionList(str) {
  return String(str || '').split('|').map(s => s.trim()).filter(Boolean);
}

// → { options: [label…], selected: [label…] }
// `options` = presets ∪ library values ∪ `current`, one label per
// case-insensitive key (preset casing wins, else the first seen), sorted
// by how many library ingredients carry it (desc) then A→Z.
// `selected` = `current` mapped onto those canonical labels, so a value
// stored as "pH adjuster" lights the "pH Adjuster" chip (and is
// normalised to it on save — harmless, and it stops the split spelling).
function ingFunctionChipOptions(ingredients, current) {
  const canon = new Map();                    // lower → label
  const counts = new Map();                   // lower → n
  const add = (label) => { const k = label.toLowerCase(); if (!canon.has(k)) canon.set(k, label); return k; };
  ING_FUNCTION_PRESETS.forEach(add);
  (ingredients || []).forEach(i => ingFunctionList(i.function).forEach(r => {
    const k = add(r); counts.set(k, (counts.get(k) || 0) + 1);
  }));
  const selected = ingFunctionList(Array.isArray(current) ? current.join('|') : current).map(r => canon.get(add(r)));
  const options = [...canon.values()].sort((a, b) =>
    ((counts.get(b.toLowerCase()) || 0) - (counts.get(a.toLowerCase()) || 0)) || a.localeCompare(b));
  return { options, selected: [...new Set(selected)] };
}

// ---- Rollups (read-only; computed on every render) ----

// Allergens present in this formula = union of all non-zero composition rows.
// Returns Map<allergenValue, [{ ingredientId, ingredientName }]> so the UI
// can show "soy (from Soy Lecithin, Tofu Powder)".
// Allergens — union across every leaf ingredient (recursing through any
// sub-formula rows). Source attribution captures both the ingredient and
// the sub-formula path it came from so the UI can show "via Oil Phase".
function rollupFormulaAllergens(f) {
  const out = new Map();
  if (!f) return out;
  const leaves = (typeof _flattenComposition === 'function')
    ? _flattenComposition(f).rows
    : (f.composition || []).filter(c => c.ingredientId && parseFloat(c.amount) > 0)
        .map(c => ({ ingredientId: c.ingredientId, _weight: 1, _path: [f.id] }));
  for (const r of leaves) {
    if (r._weight <= 0) continue;
    const ing = db.ingredients.find(i => i.id === r.ingredientId);
    if (!ing) continue;
    for (const a of (ing.allergens || [])) {
      if (!out.has(a)) out.set(a, []);
      // De-dupe by ingredientId so the same ingredient appearing through
      // two paths only shows up once in the source list.
      const sources = out.get(a);
      if (!sources.some(s => s.ingredientId === ing.id)) {
        sources.push({ ingredientId: ing.id, ingredientName: ing.name, path: r._path });
      }
    }
  }
  return out;
}

// What a composition change does to the formula's allergens (dogfood 12 Dec: peanut went into an approved shake and
// neither the review bar, the diff nor the reason question said so). Compares the rollup of two compositions of the
// same formula. Returns { added: [{ value, label, from: [names] }], removed: [...] }; both empty when nothing moved.
function flAllergenDelta(f, oldComp, newComp) {
  const none = { added: [], removed: [] };
  if (!f || typeof rollupFormulaAllergens !== 'function') return none;
  let a, b;
  try { a = rollupFormulaAllergens({ ...f, composition: oldComp || [] }); b = rollupFormulaAllergens({ ...f, composition: newComp || [] }); } catch (_) { return none; }
  const label = v => (PROP_ALLERGEN_CATALOG.find(x => x.value === v) || {}).label || v;
  const pick = (m, other) => [...m.keys()].filter(k => !other.has(k)).sort().map(k => ({ value: k, label: label(k), from: m.get(k).map(x => x.ingredientName) }));
  return { added: pick(b, a), removed: pick(a, b) };
}
// One sentence for the delta, '' when there is none: "New allergen: Peanuts (from Peanuts (roasted))."
function flAllergenDeltaText(d) {
  if (!d) return '';
  const one = x => `${x.label}${x.from && x.from.length ? flMsg('ui.props.delta_from_pre', null, " (from ") + x.from.join(', ') + flMsg('ui.props.delta_from_suf', null, ")") : ''}`;
  const parts = [];
  if (d.added.length) parts.push(`${d.added.length > 1
    ? flMsg('ui.props.delta_new_many', null, "New allergens:")
    : flMsg('ui.props.delta_new_one', null, "New allergen:")} ${d.added.map(one).join(', ')}${flMsg('ui.props.delta_list_end', null, ".")}`);
  if (d.removed.length) parts.push(`${flMsg('ui.props.delta_removed', null, "No longer contains:")} ${d.removed.map(x => x.label).join(', ')}${flMsg('ui.props.delta_list_end', null, ".")}`);
  return parts.join(' ');
}

// Dietary status by intersection. A formula carries flag X only if EVERY
// non-zero leaf ingredient is tagged with X. Recurses through sub-formula
// rows. Returns Map<flag, true>.
function rollupFormulaDietary(f) {
  if (!f) return new Map();
  const leaves = (typeof _flattenComposition === 'function')
    ? _flattenComposition(f).rows
    : (f.composition || []).filter(c => c.ingredientId && parseFloat(c.amount) > 0)
        .map(c => ({ ingredientId: c.ingredientId, _weight: 1 }));
  const ingFor = id => db.ingredients.find(i => i.id === id);
  let intersect = null;
  for (const r of leaves) {
    if (r._weight <= 0) continue;
    const ing = ingFor(r.ingredientId);
    if (!ing) { intersect = new Set(); break; }
    const flags = new Set(ing.dietaryFlags || []);
    if (intersect == null) {
      intersect = flags;
    } else {
      intersect = new Set([...intersect].filter(x => flags.has(x)));
    }
    if (!intersect.size) break;
  }
  if (!intersect) return new Map();
  return new Map([...intersect].map(f => [f, true]));
}

// GHS pictograms — union across every leaf ingredient.
function rollupFormulaPictograms(f) {
  const out = new Map();
  if (!f) return out;
  const leaves = (typeof _flattenComposition === 'function')
    ? _flattenComposition(f).rows
    : (f.composition || []).filter(c => c.ingredientId && parseFloat(c.amount) > 0)
        .map(c => ({ ingredientId: c.ingredientId, _weight: 1, _path: [f.id] }));
  for (const r of leaves) {
    if (r._weight <= 0) continue;
    const ing = db.ingredients.find(i => i.id === r.ingredientId);
    if (!ing) continue;
    for (const p of (ing.safety?.pictograms || [])) {
      if (!out.has(p)) out.set(p, []);
      const sources = out.get(p);
      if (!sources.some(s => s.ingredientId === ing.id)) {
        sources.push({ ingredientId: ing.id, ingredientName: ing.name, path: r._path });
      }
    }
  }
  return out;
}

// Theoretical density via mass-fraction weighted reciprocal of density.
// 1/ρ_mix = Σ (w_i / ρ_i) for ideal mixing. Only counts ingredients with
// known density. Returns { densityKgPerL, coverageFraction } or null.
//
// Uses each row's massFraction, which computeCompositionFractions populates for
// EVERY recipe kind — wt% / vol% / absolute mass / absolute volume. (An earlier
// version read row.massKg, which the helper only sets for absolute-unit recipes;
// for the common wt% / vol% case massKg is null, so it silently returned "not
// enough density data" even when every ingredient had a density.) Sub-formula
// rows contribute via their rolled-up density.
function predictTheoreticalDensity(f) {
  if (typeof computeCompositionFractions !== 'function') return null;
  const fracs = computeCompositionFractions(f);
  if (!fracs?.rows?.length) return null;
  let totalMass   = 0;  // Σ massFraction over all resolvable rows
  let coveredMass = 0;  // Σ massFraction over rows WITH a known density
  let coveredVol  = 0;  // Σ massFraction / density over those same rows
  const terms = [];     // per-contributor breakdown for the "show the math" panel
  for (const row of fracs.rows) {
    const w = row?.massFraction;
    if (w == null || !isFinite(w) || w <= 0) continue;
    totalMass += w;
    const density = row?.density;
    if (density && density > 0) {
      coveredMass += w;
      coveredVol  += w / density;
      const label = row.ingredient ? (row.ingredient.name || row.ingredient.uid || flMsg('ui.props.fallback_ingredient', null, "(ingredient)"))
        : row.subFormula ? ((row.subFormula.name || flMsg('ui.props.fallback_sub_formula', null, "(sub-formula)")) + flMsg('ui.props.sub_suffix', null, " (sub)")) : flMsg('ui.props.fallback_row', null, "(row)");
      terms.push({ label, w: w, density: density, term: w / density });
    }
  }
  if (coveredVol <= 0 || totalMass <= 0) return null;
  return {
    // Density of the covered portion (best estimate for the whole when coverage < 1).
    densityKgPerL: coveredMass / coveredVol,
    coverageFraction: coveredMass / totalMass,
    // Extra detail for the expandable breakdown (ignored by density-only callers):
    terms: terms, coveredMass: coveredMass, coveredVol: coveredVol, totalMass: totalMass,
  };
}

// Effective glass-transition temperature (°C) for an ingredient, or null.
// Tg is a general thermal property (polymers, but ALSO plasticizers,
// coalescents, waxes, small-molecule glass-formers), so the canonical home is
// the top-level `ing.tg`. Legacy polymer records stored it at
// `polymerDetails.tg`; we fall back to that so old data still resolves (and it
// migrates to the top level on the next save). This is THE single read site —
// smart-query, theoretical formulas, the AI context, and predictBlendTg all
// call it, so no caller has to know where Tg lives.
function _ingTg(ing) {
  if (!ing) return null;
  let t = (ing.tg != null && ing.tg !== '') ? ing.tg : (ing.polymerDetails ? ing.polymerDetails.tg : null);
  const n = (typeof t === 'number') ? t : (t != null && t !== '' && !isNaN(parseFloat(t)) ? parseFloat(t) : null);
  return n;
}

// Effective HLB (Hydrophilic-Lipophilic Balance) for an ingredient, or null.
// Canonical home is the Surfactant details (ing.surfactantDetails.hlb), edited
// via #f-surfd-hlb and auto-detectable from the name. A top-level ing.hlb is
// honoured as a fallback (imports / future field moves), mirroring _ingTg. This
// is THE single read site — the theoretical-parameter blend-HLB, the ingredient
// smart-query (hlb < 10), and the AI context all resolve HLB through here.
function _ingHlb(ing) {
  if (!ing) return null;
  let h = (ing.hlb != null && ing.hlb !== '') ? ing.hlb
        : (ing.surfactantDetails ? ing.surfactantDetails.hlb : null);
  const n = (typeof h === 'number') ? h : (h != null && h !== '' && !isNaN(parseFloat(h)) ? parseFloat(h) : null);
  return n;
}

// Do a set of measurements being compared / trended carry DIFFERENT declared run
// conditions? If so, part of any value spread is method, not material (a first-
// heat Tg vs a second-heat one; a 25 °C vs 40 °C reading). Returns
//   { mixed: bool, detail: string }
// where detail names WHICH condition differs and its values, e.g.
//   "Storage: 25 °C / 60% RH vs 40 °C / 75% RH · Heat cycle: 1st vs 2nd".
// Only measurements that actually recorded conditions are considered, so legacy /
// unconditioned data never trips a false alarm. Shared by the Compare
// "conditions differ" badge and the formula/sample "mixed conditions" trend pill,
// which all used to compute just the boolean and show a generic tooltip.
function _condDiffDetail(measurements) {
  const maps = (measurements || [])
    .map(m => (m && m.conditions) || {})
    .filter(c => c && Object.keys(c).length);
  if (maps.length < 2) return { mixed: false, detail: '' };
  const sig = (c) => Object.keys(c).sort().map(k => k + '=' + c[k]).join('|');
  const sigs = maps.map(sig);
  if (sigs.every(s => s === sigs[0])) return { mixed: false, detail: '' };
  // Per-condition-key breakdown: for each key, the distinct values seen. A key
  // that some measurements declare and others leave off (or blank) is a real
  // difference too, so a missing/blank value reads as "not recorded" rather than
  // being dropped — otherwise a presence-only mismatch flagged the badge but gave
  // it nothing to say. Because signatures differ here, at least one key always
  // yields distinct presented values, so `detail` is never empty when mixed.
  const keys = Array.from(new Set(maps.flatMap(c => Object.keys(c)))).sort();
  const parts = [];
  keys.forEach(k => {
    const notRec = flMsg('ui.props.not_recorded', null, "not recorded");
    const shown = maps.map(c => (c[k] != null && c[k] !== '') ? String(c[k]) : notRec);
    const distinct = Array.from(new Set(shown));
    if (distinct.length > 1) parts.push(`${k}: ${distinct.join(flMsg('ui.props.vs', null, " vs "))}`);
  });
  return { mixed: true, detail: parts.join(' · ') };
}

// Theoretical blend glass-transition temperature via the Fox equation:
//   1/Tg_blend = Σ (w_i / Tg_i)   — all Tg in KELVIN, w_i = mass fraction.
// Only rows carrying a Tg (polymer ingredients' polymerDetails.tg) are counted;
// the result is the Tg of that covered portion — the best estimate for the whole
// when coverage < 1, exactly as predictTheoreticalDensity treats partial density
// coverage. Sub-formula rows contribute via their own rolled-up blend Tg
// (recursive, cycle-guarded). Returns { tgC, coverageFraction } or null when no
// row has a Tg. Tg matters for film formation / MFFT, tack, and hardness, so this
// predicts sample performance straight from the recipe.
function predictBlendTg(f, _seen) {
  if (typeof computeCompositionFractions !== 'function') return null;
  const fracs = computeCompositionFractions(f);
  if (!fracs?.rows?.length) return null;
  _seen = _seen || new Set();
  if (f.id) { if (_seen.has(f.id)) return null; _seen.add(f.id); }
  let totalMass = 0, coveredMass = 0, invSum = 0;   // invSum = Σ (w_i / Tg_i[K])
  const terms = [];   // per-contributor breakdown for the "show the math" panel
  for (const row of fracs.rows) {
    const w = row?.massFraction;
    if (w == null || !isFinite(w) || w <= 0) continue;
    totalMass += w;
    let tgC = null, label = null;
    if (row.ingredient) {
      tgC = _ingTg(row.ingredient);   // any class: polymer, plasticizer, coalescent, wax…
      label = row.ingredient.name || row.ingredient.uid || flMsg('ui.props.fallback_ingredient', null, "(ingredient)");
    } else if (row.subFormula) {
      const sub = predictBlendTg(row.subFormula, _seen);
      tgC = sub ? sub.tgC : null;
      label = (row.subFormula.name || flMsg('ui.props.fallback_sub_formula', null, "(sub-formula)")) + flMsg('ui.props.sub_suffix', null, " (sub)");
    }
    if (tgC == null) continue;
    const tgK = tgC + 273.15;
    if (tgK <= 0) continue;
    coveredMass += w;
    invSum += w / tgK;
    terms.push({ label, w: w, tgC: tgC, tgK: +tgK.toFixed(2), term: w / tgK });
  }
  if (coveredMass <= 0 || invSum <= 0 || totalMass <= 0) return null;
  // Fox uses fractions normalized within the covered portion, so 1/Tg_blend =
  // invSum / coveredMass  ⇒  Tg_blend[K] = coveredMass / invSum.
  const tgBlendK = coveredMass / invSum;
  return {
    tgC: +(tgBlendK - 273.15).toFixed(1),
    coverageFraction: coveredMass / totalMass,
    // Extra detail for the expandable Fox breakdown (ignored by callers that
    // only read .tgC — smart-query, etc.):
    terms: terms, invSum: invSum, coveredMass: coveredMass, totalMass: totalMass, tgBlendK: tgBlendK,
  };
}

// Latest MEASURED glass-transition (Tg) reading for a formula, pulled from the
// generic Test Report parameters on its samples — any parameter whose name is
// "Tg" or "glass transition" (e.g. the "Glass transition (Tg, DSC)" starter
// method). Returns { value, unit, date, param } or null. This is what lets the
// card show the Fox PREDICTION next to measured REALITY.
function _measuredTgForFormula(f) {
  if (!f) return null;
  const sampleIds = new Set((db.samples || []).filter(s => s.formulationId === f.id).map(s => s.id));
  if (!sampleIds.size) return null;
  const isTg = name => {
    const n = String(name || '').toLowerCase();
    return /(^|[^a-z])tg([^a-z]|$)/.test(n) || n.includes('glass transition');
  };
  let best = null;
  (db.testResults || []).forEach(t => {
    if (!sampleIds.has(t.sampleId)) return;
    const date = t.testDate ? new Date(t.testDate).getTime() : (Date.parse(t.createdAt) || 0);
    (t.measurements || []).forEach(m => {
      if (!isTg(m.parameter)) return;
      const v = flMeasNum(m).value;   // not "12 points" (12v)
      if (!Number.isFinite(v)) return;
      if (!best || date >= best.date) best = { value: v, unit: (m.unit || '°C'), date, param: m.parameter || 'Tg' };
    });
  });
  return best;
}

// Collapsible "show the math" panel for a Fox blend-Tg result. Progressive
// disclosure — hidden behind a <details> so the card stays clean, but a curious
// user can see every contributing term and the arithmetic.
function _foxMathHtml(bt) {
  if (!bt || !Array.isArray(bt.terms) || !bt.terms.length) return '';
  const num = (v, d) => (typeof v === 'number' ? v : 0).toFixed(d);
  const covPct = (bt.coverageFraction * 100).toFixed(0);
  const rows = bt.terms.map(t => `<tr style="text-align:right">
      <td style="text-align:left;padding:2px 8px 2px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:150px" title="${esc(t.label)}">${esc(t.label)}</td>
      <td style="padding:2px 8px">${num(t.w, 4)}</td>
      <td style="padding:2px 8px">${t.tgC}</td>
      <td style="padding:2px 8px">${num(t.tgK, 2)}</td>
      <td style="padding:2px 0 2px 8px">${num(t.term, 6)}</td>
    </tr>`).join('');
  return `<details style="margin-top:8px">
    <summary style="cursor:pointer;color:var(--primary);font-size:11px;user-select:none">${flMsg('ui.props.fox_summary', null, "Show the Fox calculation")}</summary>
    <div style="margin-top:8px;padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:11.5px;color:var(--text);overflow-x:auto">
      <div style="font-family:ui-monospace,monospace;margin-bottom:8px;color:var(--text-muted)">1 / T<sub>g</sub> = Σ ( w<sub>i</sub> / T<sub>g,i</sub> ) &nbsp;·&nbsp; T<sub>g</sub> ${flMsg('ui.props.in_kelvin', null, "in Kelvin")} &nbsp;·&nbsp; w<sub>i</sub> = ${flMsg('ui.props.mass_fraction', null, "mass fraction")}</div>
      <table style="border-collapse:collapse;font-variant-numeric:tabular-nums;white-space:nowrap">
        <thead><tr style="color:var(--text-muted);text-align:right">
          <th style="text-align:left;font-weight:500;padding:2px 8px 6px 0">${flMsg('ui.props.col_contributor', null, "Contributor")}</th>
          <th style="text-align:right;text-transform:none;font-weight:500;padding:2px 8px 6px">w</th>
          <th style="text-align:right;text-transform:none;font-weight:500;padding:2px 8px 6px">T<sub>g</sub> °C</th>
          <th style="text-align:right;text-transform:none;font-weight:500;padding:2px 8px 6px">T<sub>g</sub> K</th>
          <th style="text-align:right;text-transform:none;font-weight:500;padding:2px 0 6px 8px">w / T<sub>g</sub></th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div style="margin-top:8px;border-top:1px solid var(--border);padding-top:8px;line-height:1.8">
        Σ ( w / T<sub>g</sub> ) = <strong>${num(bt.invSum, 6)}</strong> &nbsp;·&nbsp; ${flMsg('ui.props.covered_mass', null, "covered mass")} = <strong>${num(bt.coveredMass, 3)}</strong> ${flMsg('ui.props.pct_of_formula', { p0: covPct }, "({{p0}}% of formula)")}<br>
        T<sub>g,blend</sub> = ${flMsg('ui.props.covered_mass', null, "covered mass")} ÷ Σ = ${num(bt.coveredMass, 3)} ÷ ${num(bt.invSum, 6)} = <strong>${num(bt.tgBlendK, 2)} K</strong> = <strong>${_tgFmt1(bt.tgC)} °C</strong>
      </div>
      ${bt.coverageFraction < 1 ? `<div style="margin-top:6px;color:var(--dk-amber-fg, #b45309)">${flMsg('ui.props.fox_partial', { p0: covPct }, "Only {{p0}}% of the mass carries a Tg — this is the Tg of that covered portion (the best estimate for the whole).")}</div>` : ''}
    </div>
  </details>`;
}
function _tgFmt1(v) { return (Math.round(v * 10) / 10).toFixed(1); }

// Collapsible "show the math" panel for a theoretical-density result. Ideal
// (volume-additive) mixing: 1/ρ = Σ(wᵢ/ρᵢ). Same progressive-disclosure shape
// as _foxMathHtml.
function _densityMathHtml(d) {
  if (!d || !Array.isArray(d.terms) || !d.terms.length) return '';
  const num = (v, dp) => (typeof v === 'number' ? v : 0).toFixed(dp);
  const covPct = (d.coverageFraction * 100).toFixed(0);
  const rows = d.terms.map(t => `<tr style="text-align:right">
      <td style="text-align:left;padding:2px 8px 2px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:150px" title="${esc(t.label)}">${esc(t.label)}</td>
      <td style="padding:2px 8px">${num(t.w, 4)}</td>
      <td style="padding:2px 8px">${num(t.density, 3)}</td>
      <td style="padding:2px 0 2px 8px">${num(t.term, 5)}</td>
    </tr>`).join('');
  return `<details style="margin-top:8px">
    <summary style="cursor:pointer;color:var(--primary);font-size:11px;user-select:none">${flMsg('ui.props.density_summary', null, "Show the density calculation")}</summary>
    <div style="margin-top:8px;padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:11.5px;color:var(--text);overflow-x:auto">
      <div style="font-family:ui-monospace,monospace;margin-bottom:8px;color:var(--text-muted)">1 / ρ = Σ ( w<sub>i</sub> / ρ<sub>i</sub> ) &nbsp;·&nbsp; ${flMsg('ui.props.ideal_mixing', null, "ideal (volume-additive) mixing")} &nbsp;·&nbsp; w<sub>i</sub> = ${flMsg('ui.props.mass_fraction', null, "mass fraction")}</div>
      <table style="border-collapse:collapse;font-variant-numeric:tabular-nums;white-space:nowrap">
        <thead><tr style="color:var(--text-muted);text-align:right">
          <th style="text-align:left;font-weight:500;padding:2px 8px 6px 0">${flMsg('ui.props.col_contributor', null, "Contributor")}</th>
          <th style="text-align:right;text-transform:none;font-weight:500;padding:2px 8px 6px">w</th>
          <th style="text-align:right;text-transform:none;font-weight:500;padding:2px 8px 6px">ρ (kg/L)</th>
          <th style="text-align:right;text-transform:none;font-weight:500;padding:2px 0 6px 8px">w / ρ</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div style="margin-top:8px;border-top:1px solid var(--border);padding-top:8px;line-height:1.8">
        Σ ( w / ρ ) = <strong>${num(d.coveredVol, 5)}</strong> L &nbsp;·&nbsp; ${flMsg('ui.props.covered_mass', null, "covered mass")} = <strong>${num(d.coveredMass, 3)}</strong> kg ${flMsg('ui.props.pct_of_formula', { p0: covPct }, "({{p0}}% of formula)")}<br>
        ρ = ${flMsg('ui.props.covered_mass', null, "covered mass")} ÷ Σ = ${num(d.coveredMass, 3)} ÷ ${num(d.coveredVol, 5)} = <strong>${num(d.densityKgPerL, 3)} kg/L</strong>
      </div>
      ${d.coverageFraction < 1 ? `<div style="margin-top:6px;color:var(--dk-amber-fg, #b45309)">${flMsg('ui.props.density_partial', { p0: covPct }, "Only {{p0}}% of the mass has a known density — this is the density of that covered portion.")}</div>` : ''}
    </div>
  </details>`;
}

// ---- Rendering ----

function renderFormulaPropertiesHtml(f) {
  const allergens  = rollupFormulaAllergens(f);
  const dietary    = rollupFormulaDietary(f);
  const pictograms = (typeof rollupFormulaPictograms === 'function') ? rollupFormulaPictograms(f) : new Map();
  const density    = predictTheoreticalDensity(f);
  const blendTg    = predictBlendTg(f);
  const aChips = [...allergens.entries()].map(([key, sources]) => {
    const cat = PROP_ALLERGEN_CATALOG.find(c => c.value === key);
    const label = cat ? cat.label : key;
    const fromList = sources.map(s => s.ingredientName).join(', ');
    return `<span style="display:inline-flex;align-items:center;gap:4px;padding:3px 10px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #b91c1c);border-radius:9999px;font-size:12px;font-weight:500" title="${flMsg('ui.props.from', { from: esc(fromList) }, "From: {{from}}")}"><span class="fl-warn" aria-hidden="true"></span> ${esc(label)}</span>`;
  }).join(' ');
  // Only what every ingredient declares (dogfood 15 Dec): a struck-out "✗ Vegetarian" on a granola bar read as "not
  // vegetarian", when it meant only that some ingredient hadn't said. A claim the formula can't make is left off.
  const dChips = PROP_DIETARY_CATALOG.filter(d => dietary.has(d.value)).map(d =>
    `<span style="display:inline-flex;align-items:center;padding:3px 10px;border-radius:9999px;font-size:12px;font-weight:500;background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d)">✓ ${esc(d.label)}</span>`).join(' ')
    || `<span style="color:var(--text-muted);font-size:12.5px">${flMsg('ui.props.no_dietary_claim', null, "No dietary claim that every ingredient declares.")}</span>`;
  const densityRow = density
    ? `<div><strong>${density.densityKgPerL.toFixed(3)} kg/L</strong>${density.coverageFraction < 1 ? `<span style="font-size:11px;color:var(--dk-amber-fg, #d97706);margin-left:6px" title="${flMsg('ui.props.density_no_data_tip', { p0: ((1-density.coverageFraction)*100).toFixed(0) }, "{{p0}}% of mass has no density data, prediction may be off")}"><span class="fl-warn" aria-hidden="true"></span> ${flMsg('ui.props.coverage', { p0: (density.coverageFraction*100).toFixed(0) }, "{{p0}}% coverage")}</span>` : ''}</div>${(density.terms && density.terms.length) ? _densityMathHtml(density) : ''}`
    : `<div style="color:var(--text-muted);font-style:italic">${flMsg('ui.props.density_not_enough', null, "Not enough density data on ingredients")}</div>`;
  const measTg = (typeof _measuredTgForFormula === 'function') ? _measuredTgForFormula(f) : null;
  const _tg1 = v => (Math.round(v * 10) / 10).toFixed(1);
  let tgRow;
  if (blendTg || measTg) {
    const parts = [];
    if (blendTg) {
      const cov = blendTg.coverageFraction < 1
        ? `<span style="font-size:11px;color:var(--dk-amber-fg, #d97706);margin-left:4px" title="${flMsg('ui.props.tg_no_data_tip', { p0: ((1-blendTg.coverageFraction)*100).toFixed(0) }, "{{p0}}% of mass has no Tg data, prediction may be off")}"><span class="fl-warn" aria-hidden="true"></span> ${(blendTg.coverageFraction*100).toFixed(0)}%</span>`
        : '';
      parts.push(`<span title="${flMsg('ui.props.fox_eq_tip', null, "Fox equation, mass-weighted from ingredient Tg")}">${flMsg('ui.props.predicted', null, "Predicted")} <strong>${_tg1(blendTg.tgC)} °C</strong> <span style="font-size:11px;color:var(--text-muted)">Fox</span>${cov}</span>`);
    }
    if (measTg) {
      const measIsC = !measTg.unit || /^°?\s*c$/i.test(String(measTg.unit).trim());
      let delta = '';
      if (blendTg && measIsC) {
        const d = measTg.value - blendTg.tgC;
        delta = ` <span style="font-size:11px;color:var(--text-muted)" title="${flMsg('ui.props.measured_minus_predicted', null, "Measured minus predicted")}">(Δ ${d >= 0 ? '+' : '−'}${_tg1(Math.abs(d))} °C)</span>`;
      }
      parts.push(`<span title="${flMsg('ui.props.measured_tg_tip', { param: esc(measTg.param) }, "Latest measured Tg on this formula's samples ({{param}})")}">${flMsg('ui.props.measured', null, "Measured")} <strong>${_tg1(measTg.value)} ${esc(measTg.unit || '°C')}</strong>${delta}</span>`);
    }
    tgRow = `<div style="display:flex;flex-wrap:wrap;gap:2px 16px;align-items:baseline">${parts.join('')}</div>`
      + ((blendTg && blendTg.terms && blendTg.terms.length) ? _foxMathHtml(blendTg) : '');
  } else {
    tgRow = `<div style="color:var(--text-muted);font-style:italic">${flMsg('ui.props.tg_none', null, "No Tg data yet; add it to polymer/plasticizer ingredients (predicted) or record a Tg test (measured)")}</div>`;
  }
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header">
      <h2>${flMsg('ui.props.card_title', null, "Predicted Properties &amp; Regulatory")}</h2>
      <span style="font-size:11px;color:var(--text-muted)">${flMsg('ui.props.card_subtitle', null, "Auto-rolled up from ingredient data")}</span>
    </div>
    <div class="card-body" style="display:grid;grid-template-columns:1fr 1fr;gap:18px 24px">
      <div>
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">${flMsg('ui.frg.heading_allergens', null, "Allergens")}</div>
        ${allergens.size ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${aChips}</div>` : `<div style="color:var(--text-muted);font-style:italic;font-size:13px">${flMsg('ui.props.none_declared', null, "None declared on any ingredient.")}</div>`}
      </div>
      <div>
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">${flMsg('ui.props.section_dietary', null, "Dietary")}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">${dChips}</div>
      </div>
      <div style="grid-column:span 2">
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">${flMsg('ui.props.section_ghs', null, "GHS Pictograms")}</div>
        ${pictograms.size
          ? `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">${
              [...pictograms.entries()].map(([key, sources]) => {
                const fromList = sources.map(s => s.ingredientName).join(', ');
                const svg = (typeof ghsPictogramHtml === 'function') ? ghsPictogramHtml(key, { size: 32, withLabel: true }) : esc(key);
                return `<span title="${flMsg('ui.props.from', { from: esc(fromList) }, "From: {{from}}")}" style="display:inline-flex;align-items:center;gap:6px">${svg}</span>`;
              }).join('')
            }</div>`
          : `<div style="color:var(--text-muted);font-style:italic;font-size:13px">${flMsg('ui.props.no_pictograms', null, "No pictograms declared on any ingredient.")}</div>`}
      </div>
      <div>
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">${flMsg('ui.props.section_density', null, "Theoretical Density")}</div>
        ${densityRow}
      </div>
      <div>
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">${flMsg('ui.props.section_tg', null, "Glass Transition (Tg)")}</div>
        ${tgRow}
      </div>
    </div>
  </div>`;
}

// Compact variant of the formula rollup — intended to sit side-by-side with
// the Notebook card in a 2-column layout rather than as a full-width banner.
// Drops the theoretical-density row to keep the card slim; allergens and
// dietary chips only.
function renderFormulaPropertiesCompactHtml(f) {
  const allergens = rollupFormulaAllergens(f);
  const dietary = rollupFormulaDietary(f);
  const aChips = [...allergens.entries()].map(([key, sources]) => {
    const cat = PROP_ALLERGEN_CATALOG.find(c => c.value === key);
    const label = cat ? cat.label : key;
    const fromList = sources.map(s => s.ingredientName).join(', ');
    return `<span style="display:inline-flex;align-items:center;padding:2px 8px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #b91c1c);border-radius:9999px;font-size:11.5px;font-weight:500" title="${flMsg('ui.props.from', { from: esc(fromList) }, "From: {{from}}")}"><span class="fl-warn" aria-hidden="true"></span> ${esc(label)}</span>`;
  }).join(' ');
  const dChips = [...dietary.keys()].map(key => {
    const cat = PROP_DIETARY_CATALOG.find(c => c.value === key);
    const label = cat ? cat.label : key;
    return `<span style="display:inline-flex;align-items:center;padding:2px 8px;background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d);border-radius:9999px;font-size:11.5px;font-weight:500">✓ ${esc(label)}</span>`;
  }).join(' ');
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header"><h2>${flMsg('ui.ingf.allergens_dietary', null, "Allergens &amp; Dietary")}</h2></div>
    <div class="card-body" style="display:flex;flex-direction:column;gap:12px;font-size:12.5px">
      <div>
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:4px">${flMsg('ui.frg.heading_allergens', null, "Allergens")}</div>
        ${allergens.size ? `<div style="display:flex;flex-wrap:wrap;gap:5px">${aChips}</div>` : `<div style="color:var(--text-muted);font-style:italic">${flMsg('ui.props.none_declared', null, "None declared on any ingredient.")}</div>`}
      </div>
      <div>
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:4px">${flMsg('ui.props.section_dietary', null, "Dietary")}</div>
        ${dietary.size ? `<div style="display:flex;flex-wrap:wrap;gap:5px">${dChips}</div>` : `<div style="color:var(--text-muted);font-style:italic">${flMsg('ui.props.no_common_dietary', null, "No common dietary flags across all ingredients.")}</div>`}
      </div>
    </div>
  </div>`;
}

// ---- Ingredient-modal helpers ----

// Build the chip toggles + "add custom" input for the Allergens & Dietary
// section in the ingredient modal. Reads from the live ing record on open.
function renderIngAllergensSectionHtml(ing) {
  const aHas = new Set(ing?.allergens || []);
  const dHas = new Set(ing?.dietaryFlags || []);
  const aChips = PROP_ALLERGEN_CATALOG.map(c =>
    `<button type="button" class="ing-filter-chip${aHas.has(c.value) ? ' on' : ''}" onclick="this.classList.toggle('on')" data-allergen="${c.value}">${esc(c.label)}</button>`
  ).join('');
  const dChips = PROP_DIETARY_CATALOG.map(c =>
    `<button type="button" class="ing-filter-chip${dHas.has(c.value) ? ' on' : ''}" onclick="this.classList.toggle('on')" data-dietary="${c.value}">${esc(c.label)}</button>`
  ).join('');
  return `
    <div class="form-grid">
      <div class="form-group span-2">
        <label>${flMsg('ui.frg.heading_allergens', null, "Allergens")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">${flMsg('ui.props.ing_allergens_hint', null, "(toggle ones present in this material)")}</span></label>
        <div id="f-allergen-chips" style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px">${aChips}</div>
      </div>
      <div class="form-group span-2">
        <label>${flMsg('ui.props.ing_dietary_label', null, "Dietary Flags")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">${flMsg('ui.props.ing_dietary_hint', null, "(toggle ones this material satisfies; affects roll-up on formulas)")}</span></label>
        <div id="f-dietary-chips" style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px">${dChips}</div>
      </div>
    </div>`;
}

// Read chip selections back out of the modal at save time.
function readIngAllergensFromModal() {
  return {
    allergens: Array.from(document.querySelectorAll('#f-allergen-chips .ing-filter-chip.on'))
      .map(b => b.dataset.allergen).filter(Boolean),
    dietaryFlags: Array.from(document.querySelectorAll('#f-dietary-chips .ing-filter-chip.on'))
      .map(b => b.dataset.dietary).filter(Boolean),
  };
}
