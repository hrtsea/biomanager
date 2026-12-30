var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// Nutrition label — a formula's US Nutrition Facts (Pro; Jun, 15 Nov, phase 3 of food labels)
// ------------------------------------------------------------
// A formula whose ingredients carry nutrition (typed, or filled by Look up in USDA) gets a Label tab: the serving,
// the Nutrition Facts panel with FDA rounding and % Daily Value (21 CFR 101.9), the ingredient statement in
// descending order by weight, and the "Contains" line from the ingredients' allergens. PNG and print.
// The numbers are the formula's composition × each ingredient's per-100 g fields, the same rows the Params tab
// reads (_tpBuildRows), so a premix rolls up and mixed units are converted. Nothing here is a substitute for a
// regulatory review; the page says so.
// The serving is saved on the shared formula as f.label = { serving, household, servings }.
// ============================================================

// key → the label line. unit = what the label declares; also = other field names; dv = Daily Value (2016 rule).
const FL_NL_NUTRIENTS = [
  { key: 'energy',      label: flMsg('ui.nl.nut.energy', null, "Calories"),           unit: 'kcal', also: ['calories', 'kcal'], round: 'cal' },
  { key: 'fat',         label: flMsg('ui.nl.nut.fat', null, "Total Fat"),          unit: 'g',  also: ['total fat', 'total_fat', 'lipid'], round: 'fat', dv: 78, bold: true },
  { key: 'sat_fat',     label: flMsg('ui.nl.nut.sat_fat', null, "Saturated Fat"),      unit: 'g',  also: ['saturated fat', 'saturated_fat', 'satfat'], round: 'fat', dv: 20, indent: 1 },
  { key: 'trans_fat',   label: flMsg('ui.nl.nut.trans_fat', null, "Trans Fat"),          unit: 'g',  also: ['trans fat', 'transfat'], round: 'fat', indent: 1, italicFirst: true },
  { key: 'cholesterol', label: flMsg('ui.nl.nut.cholesterol', null, "Cholesterol"),        unit: 'mg', also: [], round: 'chol', dv: 300, bold: true },
  { key: 'sodium',      label: flMsg('ui.nl.nut.sodium', null, "Sodium"),             unit: 'mg', also: [], round: 'sodium', dv: 2300, bold: true },
  { key: 'carb',        label: flMsg('ui.nl.nut.carb', null, "Total Carbohydrate"), unit: 'g',  also: ['carbs', 'carbohydrate', 'carbohydrates'], round: 'gram', dv: 275, bold: true },
  { key: 'fiber',       label: flMsg('ui.nl.nut.fiber', null, "Dietary Fiber"),      unit: 'g',  also: ['fibre', 'dietary fiber'], round: 'gram', dv: 28, indent: 1 },
  { key: 'sugar',       label: flMsg('ui.nl.nut.sugar', null, "Total Sugars"),       unit: 'g',  also: ['sugars', 'total sugars'], round: 'gram', indent: 1 },
  { key: 'added_sugar', label: flMsg('ui.nl.nut.added_sugar', null, "Added Sugars"),       unit: 'g',  also: ['added sugars', 'added sugar'], round: 'gram', dv: 50, indent: 2, includes: true },
  { key: 'protein',     label: flMsg('ui.nl.nut.protein', null, "Protein"),            unit: 'g',  also: [], round: 'gram', dvRef: 50, bold: true },
  { key: 'vit_d',       label: flMsg('ui.nl.nut.vit_d', null, "Vitamin D"),          unit: 'mcg', also: ['vitamin d', 'vitd'], round: 'tenth', dv: 20, micro: true },
  { key: 'calcium',     label: flMsg('ui.nl.nut.calcium', null, "Calcium"),            unit: 'mg', also: [], round: 'ten', dv: 1300, micro: true },
  { key: 'iron',        label: flMsg('ui.nl.nut.iron', null, "Iron"),               unit: 'mg', also: [], round: 'tenth', dv: 18, micro: true },
  { key: 'potassium',   label: flMsg('ui.nl.nut.potassium', null, "Potassium"),          unit: 'mg', also: [], round: 'ten', dv: 4700, micro: true },
];
// The other vitamins and minerals (1.16.20 36q; Jun, 11 Dec: Supplement Facts, and optional lines on Nutrition Facts).
// Daily Values and rounding steps from FDA's table "Recommendations for declaration of quantitative amounts of vitamins
// and minerals" (Nutrition and Supplement Facts Labels Q&A guidance, 2016 rule): `step` is the increment the amount is
// declared to; `tag` follows the unit on the label (mcg RAE, mg NE, mcg DFE). One is declared only at 2 % DV or more.
const FL_NL_VITMIN = [
  { key: 'vit_a',       label: flMsg('ui.nl.nut.vit_a', null, "Vitamin A"),        unit: 'mcg', tag: 'RAE', also: ['vitamin a', 'vita', 'vitamin a rae'], step: 10, dv: 900 },
  { key: 'vit_c',       label: flMsg('ui.nl.nut.vit_c', null, "Vitamin C"),        unit: 'mg',  also: ['vitamin c', 'vitc'], step: 1, dv: 90 },
  { key: 'vit_e',       label: flMsg('ui.nl.nut.vit_e', null, "Vitamin E"),        unit: 'mg',  also: ['vitamin e', 'vite'], step: 0.1, dv: 15 },
  { key: 'vit_k',       label: flMsg('ui.nl.nut.vit_k', null, "Vitamin K"),        unit: 'mcg', also: ['vitamin k', 'vitk'], step: 1, dv: 120 },
  { key: 'thiamin',     label: flMsg('ui.nl.nut.thiamin', null, "Thiamin"),          unit: 'mg',  also: ['thiamine', 'vitamin b1', 'vit_b1'], step: 0.01, dv: 1.2 },
  { key: 'riboflavin',  label: flMsg('ui.nl.nut.riboflavin', null, "Riboflavin"),       unit: 'mg',  also: ['vitamin b2', 'vit_b2'], step: 0.01, dv: 1.3 },
  { key: 'niacin',      label: flMsg('ui.nl.nut.niacin', null, "Niacin"),           unit: 'mg',  tag: 'NE', also: ['vitamin b3', 'vit_b3'], step: 0.1, dv: 16 },
  { key: 'vit_b6',      label: flMsg('ui.nl.nut.vit_b6', null, "Vitamin B6"),       unit: 'mg',  also: ['vitamin b6', 'vitb6'], step: 0.01, dv: 1.7 },
  { key: 'folate',      label: flMsg('ui.nl.nut.folate', null, "Folate"),           unit: 'mcg', tag: 'DFE', also: ['folate dfe', 'folate_dfe'], step: 5, dv: 400 },
  { key: 'vit_b12',     label: flMsg('ui.nl.nut.vit_b12', null, "Vitamin B12"),      unit: 'mcg', also: ['vitamin b12', 'vitb12'], step: 0.01, dv: 2.4 },
  { key: 'biotin',      label: flMsg('ui.nl.nut.biotin', null, "Biotin"),           unit: 'mcg', also: ['vitamin b7', 'vit_b7'], step: 0.1, dv: 30 },
  { key: 'pantothenic', label: flMsg('ui.nl.nut.pantothenic', null, "Pantothenic Acid"), unit: 'mg',  also: ['pantothenic acid', 'pantothenic_acid', 'vitamin b5', 'vit_b5'], step: 0.1, dv: 5 },
  { key: 'choline',     label: flMsg('ui.nl.nut.choline', null, "Choline"),          unit: 'mg',  also: [], step: 10, dv: 550 },
  { key: 'phosphorus',  label: flMsg('ui.nl.nut.phosphorus', null, "Phosphorus"),       unit: 'mg',  also: [], step: 10, dv: 1250 },
  { key: 'iodine',      label: flMsg('ui.nl.nut.iodine', null, "Iodine"),           unit: 'mcg', also: [], step: 1, dv: 150 },
  { key: 'magnesium',   label: flMsg('ui.nl.nut.magnesium', null, "Magnesium"),        unit: 'mg',  also: [], step: 5, dv: 420 },
  { key: 'zinc',        label: flMsg('ui.nl.nut.zinc', null, "Zinc"),             unit: 'mg',  also: [], step: 0.1, dv: 11 },
  { key: 'selenium',    label: flMsg('ui.nl.nut.selenium', null, "Selenium"),         unit: 'mcg', also: [], step: 1, dv: 55 },
  { key: 'copper',      label: flMsg('ui.nl.nut.copper', null, "Copper"),           unit: 'mg',  also: [], step: 0.01, dv: 0.9 },
  { key: 'manganese',   label: flMsg('ui.nl.nut.manganese', null, "Manganese"),        unit: 'mg',  also: [], step: 0.01, dv: 2.3 },
  { key: 'chromium',    label: flMsg('ui.nl.nut.chromium', null, "Chromium"),         unit: 'mcg', also: [], step: 0.1, dv: 35 },
  { key: 'molybdenum',  label: flMsg('ui.nl.nut.molybdenum', null, "Molybdenum"),       unit: 'mcg', also: [], step: 0.1, dv: 45 },
  { key: 'chloride',    label: flMsg('ui.nl.nut.chloride', null, "Chloride"),         unit: 'mg',  also: [], step: 10, dv: 2300 },
].map(n => ({ ...n, round: n.step, micro: true, extra: true }));
const FL_NL_ALL = FL_NL_NUTRIENTS.concat(FL_NL_VITMIN);
// Their order on Nutrition Facts, after potassium (21 CFR 101.9(c)(8)(iv)), and on Supplement Facts (101.36(b)(2)(i)(B)).
const FL_NL_NF_EXTRA = ['vit_a', 'vit_c', 'vit_e', 'vit_k', 'thiamin', 'riboflavin', 'niacin', 'vit_b6', 'folate', 'vit_b12', 'biotin', 'pantothenic', 'phosphorus', 'iodine', 'magnesium', 'zinc', 'selenium', 'copper', 'manganese', 'chromium', 'molybdenum', 'chloride', 'choline'];
const FL_NL_SF_ORDER = ['energy', 'fat', 'sat_fat', 'trans_fat', 'cholesterol', 'sodium', 'carb', 'fiber', 'sugar', 'added_sugar', 'protein',
  'vit_a', 'vit_c', 'vit_d', 'vit_e', 'vit_k', 'thiamin', 'riboflavin', 'niacin', 'vit_b6', 'folate', 'vit_b12', 'biotin', 'pantothenic', 'choline',
  'calcium', 'iron', 'phosphorus', 'iodine', 'magnesium', 'zinc', 'selenium', 'copper', 'manganese', 'chromium', 'molybdenum', 'chloride', 'potassium'];
// The nine major US food allergens (FALCPA + FASTER Act), by the app's allergen chips.
const FL_NL_US_ALLERGENS = { milk: flMsg('ui.nl.allergen.milk', null, "Milk"), eggs: flMsg('ui.nl.allergen.eggs', null, "Eggs"), fish: flMsg('ui.nl.allergen.fish', null, "Fish"), shellfish: flMsg('ui.nl.allergen.shellfish', null, "Shellfish"), 'tree-nuts': flMsg('ui.nl.allergen.tree-nuts', null, "Tree Nuts"), peanuts: flMsg('ui.nl.allergen.peanuts', null, "Peanuts"), wheat: flMsg('ui.nl.allergen.wheat', null, "Wheat"), soy: flMsg('ui.nl.allergen.soy', null, "Soy"), sesame: flMsg('ui.nl.allergen.sesame', null, "Sesame") };

// ── FDA rounding (21 CFR 101.9(c)) ──────────────────────────
// Returns { n: the declared number, text: as printed, lt: true for "less than" }.
const _nlStep = (v, s) => Math.round(v / s + 1e-9) * s;
const _nlNum = (n) => String(+(+n).toFixed(1));
function flNlRound(kind, v) {
  if (v == null || !Number.isFinite(v) || v < 0) v = 0;
  const out = (n) => ({ n, text: _nlNum(n) });
  // A number is the step itself (the vitamins and minerals above): declared to it, printed with its decimals.
  if (typeof kind === 'number' && kind > 0) { const d = kind < 1 ? Math.round(-Math.log10(kind)) : 0, n = +_nlStep(v, kind).toFixed(d); return { n, text: String(n) }; }
  switch (kind) {
    case 'cal':    return out(v < 5 ? 0 : v <= 50 ? _nlStep(v, 5) : _nlStep(v, 10));
    case 'fat':    return out(v < 0.5 ? 0 : v < 5 ? _nlStep(v, 0.5) : _nlStep(v, 1));
    case 'chol':   return v < 2 ? out(0) : v <= 5 ? { n: v, text: flMsg('ui.nl.lt5', null, "less than 5"), lt: true } : out(_nlStep(v, 5));
    case 'sodium': return out(v < 5 ? 0 : v <= 140 ? _nlStep(v, 5) : _nlStep(v, 10));
    case 'gram':   return v < 0.5 ? out(0) : v < 1 ? { n: v, text: flMsg('ui.nl.lt1', null, "less than 1"), lt: true } : out(_nlStep(v, 1));
    case 'tenth':  return out(_nlStep(v, 0.1));
    case 'ten':    return out(_nlStep(v, 10));
  }
  return out(v);
}
// % Daily Value: whole percents for the macros (from the declared amount); vitamins and minerals in steps of
// 2 up to 10 %, 5 up to 50 %, 10 above (from the amount before rounding).
function flNlPctDv(n, raw, declared) {
  if (!n.dv) return null;
  if (n.micro) {
    const p = raw / n.dv * 100;
    return p < 2 ? 0 : p <= 10 ? _nlStep(p, 2) : p <= 50 ? _nlStep(p, 5) : _nlStep(p, 10);
  }
  return Math.round(declared / n.dv * 100 + 1e-9);
}

// ── The numbers ─────────────────────────────────────────────
// One row's value for a nutrient, in the label's unit per 100 g; null when the ingredient has none.
function _nlRowValue(row, n) {
  const ing = row.ing || {};
  const names = [n.key].concat(n.also);
  for (const name of names) {
    const v = ing[name];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) continue;   // a negative amount of a nutrient is a typo: not filled
    const u = (row._cfUnits || {})[name.toLowerCase()] || '';
    const fam = u && typeof _tpUnitFactor === 'function' ? _tpUnitFactor(u) : null;
    if (n.key === 'energy') {
      if (!u) return v;
      if (fam && fam[0] === 'e') return v * fam[1] * 100 / 4.184;   // kJ per gram → kcal / 100 g
      break;   // a unit that isn't energy per mass: the Atwater energy below
    }
    const per = n.unit === 'g' ? 100 : n.unit === 'mg' ? 1e5 : 1e8;   // grams per gram → the label unit per 100 g
    if (!u) return v;
    return fam && fam[0] === 'm' ? v * fam[1] * per : null;
  }
  // No energy field: the ingredient's Atwater energy (its own factors where USDA gave them, 61i).
  if (n.key === 'energy' && typeof ing.atwater === 'number' && Number.isFinite(ing.atwater) && ing.atwater >= 0) return ing.atwater;
  return null;
}
// No energy field and not all three macros (61p): the energy of the macros it does have, as the Params tab's Energy
// counts it, so a blank protein on maltodextrin doesn't drop its carbohydrate calories. null when it has none.
function _nlPartialEnergy(row) {
  const fx = (row.ing && Array.isArray(row.ing._fxKcal)) ? row.ing._fxKcal : [_TP_GENERAL_FACTORS.protein, _TP_GENERAL_FACTORS.fat, _TP_GENERAL_FACTORS.carb];
  let sum = 0, any = false;
  ['protein', 'fat', 'carb'].forEach((k, i) => {
    const v = _nlRowValue(row, FL_NL_NUTRIENTS.find(n => n.key === k));
    if (v != null) { sum += fx[i] * v; any = true; }
  });
  return any ? sum : null;
}
function _nlRowName(row) { const g = row.ing || {}; return g._isSubFormula ? (row._subName || flMsg('ui.pt.sub_formula', null, "sub-formula")) : (g.name || flMsg('ui.inst.unnamed', null, "(unnamed)")); }

// { ok, per100: {key: value}, missing: {key: [names]}, noData: [names], rows: n, withData: n, why? }
function flNlCompute(f) {
  const out = { ok: false, per100: {}, missing: {}, partial: [], noData: [], rows: 0, withData: 0 };
  if (!f || typeof _tpBuildRows !== 'function') return out;
  const built = _tpBuildRows(f.composition || []);
  // A volume row with no density leaves every row as typed (mL beside g): no numbers, and the tab says why.
  if (built.needsDensity) { out.why = 'density'; out.needsDensity = [...built.needsDensity]; return out; }
  const rows = built.filter(r => r.amount > 0);
  if (!rows.length) { out.why = 'empty'; return out; }
  const total = rows.reduce((a, r) => a + r.amount, 0);
  if (!(total > 0)) { out.why = 'empty'; return out; }
  // Every nutrient, the extra vitamins and minerals too; "missing" stays about the fifteen label lines, judged on rows
  // that carry one of them, so a vitamin premix row isn't flagged for its blank fat.
  const vals = rows.map(r => FL_NL_ALL.map(n => _nlRowValue(r, n)));
  const NC = FL_NL_NUTRIENTS.length, core = (v) => v.slice(0, NC).some(x => x != null);
  const eIdx = FL_NL_NUTRIENTS.findIndex(n => n.key === 'energy');
  rows.forEach((r, i) => {
    if (vals[i][eIdx] != null) return;
    const e = _nlPartialEnergy(r);
    if (e != null) { vals[i][eIdx] = e; out.partial.push(_nlRowName(r)); }
  });
  out.rows = rows.length;
  rows.forEach((r, i) => { if (vals[i].some(v => v != null)) out.withData++; else out.noData.push(_nlRowName(r)); });
  FL_NL_ALL.forEach((n, j) => {
    let sum = 0; const miss = [];
    rows.forEach((r, i) => { const v = vals[i][j]; if (v == null) { if (!n.extra && core(vals[i])) miss.push(_nlRowName(r)); } else sum += r.amount * v; });
    // An impossible figure (an amount or a field near 1e308 overflows to Infinity) counts as 0, not "Infinity%" (QA, 17 Nov).
    const v = sum / total;
    out.per100[n.key] = Number.isFinite(v) && v <= 1e9 ? v : 0;
    if (miss.length) out.missing[n.key] = miss;
  });
  out.ok = out.withData > 0;
  if (!out.ok) out.why = 'nodata';
  // Cooking yield is a food's; a supplement is sold as made.
  const st0 = out.ok ? _nlSettings(f) : null, y = st0 && !st0.supp ? st0.yield : null;
  if (y) { out.yield = y; FL_NL_ALL.forEach(n => { out.per100[n.key] = out.per100[n.key] * 100 / y; }); }
  return out;
}
// Which label a formula gets. The old rule was "any ingredient carries a nutrient", so one edible raw material (shea
// butter, coconut oil, a USDA lookup on sunflower oil) turned a body lotion into a Nutrition Facts label and hid its
// INCI list (Jun, 17 Dec: "body lotion formula has a food label, is it ok?"). It is judged on the WEIGHT that carries
// nutrition now, so a food reads as food and a cosmetic with one edible oil does not.
const FL_NL_FOOD_SHARE = 0.5;   // most of the formula by weight must carry nutrition
// Water is left out of the share on both sides: it carries no nutrients by nature, and a drink is mostly water, so
// counting it would read a protein shake (86% water) as 9% food. A lotion is mostly water too, but its oils still
// don't carry nutrition, so leaving water out doesn't turn one into a food.
const _FL_NL_WATER_NAME = /^\s*((de-?ioni[sz]ed|purified|distilled|di|demineral[iy][sz]ed|process|tap)\s+)?(water|aqua)\b/i;
function _nlIsWater(ing) {
  if (!ing) return false;
  return String(ing.cas || '').trim() === '7732-18-5' || _FL_NL_WATER_NAME.test(String(ing.name || '').trim());
}
// Baking soda carries sodium but says nothing about food: a bath bomb is half of it. Left out of the share, as water is.
function _nlIsSoda(ing) { return !!ing && String(ing.cas || '').trim() === '144-55-8'; }
// The ingredients counted as 0, named (water left out, it has none), or ''.
function _nlNoDataNames(c) {
  const a = (c.noData || []).filter(n => !_FL_NL_WATER_NAME.test(String(n).trim()));
  return a.slice(0, 3).join(', ') + (a.length > 3 ? flMsg('ui.nl.more', { p0: a.length - 3 }, "and {{p0}} more") : '');
}
// The share of the formula's weight whose rows carry a label nutrient (0 when it can't be worked out).
function flNlFoodShare(f) {
  try {
    if (!f || typeof _tpBuildRows !== 'function') return 0;
    const names = new Set(FL_NL_ALL.flatMap(n => [n.key].concat(n.also)));
    const hasNut = (r) => {
      if (FL_NL_ALL.some(n => _nlRowValue(r, n) != null)) return true;
      const ing = r && r.ing;
      return !!ing && (ing.customFields || []).some(cf => cf && names.has(String(cf.name || '').trim().toLowerCase()));
    };
    const built = _tpBuildRows(f.composition || []);
    const rows = (built.needsDensity ? [] : built).filter(r => r.amount > 0 && !(hasNut(r) === false && _nlIsWater(r.ing)) && !_nlIsSoda(r.ing));
    if (rows.length) {
      const total = rows.reduce((a, r) => a + r.amount, 0);
      if (total > 0) return rows.reduce((a, r) => a + (hasNut(r) ? r.amount : 0), 0) / total;
    }
    // Rows it can't weigh yet (a volume row with no density): fall back to the share of ROWS that carry one.
    const comp = (typeof _flattenComposition === 'function') ? _flattenComposition(f).rows : (f.composition || []);
    if (!comp.length) return 0;
    const ingOf = (r) => (db.ingredients || []).find(i => i.id === r.ingredientId);
    const judged = comp.filter(r => !_nlIsWater(ingOf(r)) && !_nlIsSoda(ingOf(r)));
    if (!judged.length) return 0;
    const n = judged.filter(r => {
      const ing = ingOf(r);
      return !!ing && (ing.customFields || []).some(cf => cf && names.has(String(cf.name || '').trim().toLowerCase()));
    }).length;
    return n / judged.length;
  } catch (_) { return 0; }
}
// Has the user already set this formula up as a food (servings, yield, a supplement panel)? Then it is one, whatever
// the share says: a deliberate choice outranks the guess.
function flNlSetUpAsFood(f) {
  try { const st = typeof _nlSettings === 'function' && _nlSettings(f); return !!(st && (st.supp || st.yield || st.serving || st.servings)); } catch (_) { return false; }
}
// Does this formula get the Nutrition Facts label? (Shows the Label tab.)
function flNlHasFoodData(f) {
  try {
    if (!f) return false;
    const c = flNlCompute(f);
    if (!c.ok && c.why !== 'density') return false;
    if (flNlSetUpAsFood(f)) return true;
    return flNlFoodShare(f) >= FL_NL_FOOD_SHARE;
  } catch (_) { return false; }
}

const FL_NL_MAX_SERVING = 5000;   // g; a larger serving is a typo
// Typed text only: a stored object or array is not a household measure ("[object Object]"; QA, 17 Nov).
const _nlStr = (v) => (typeof v === 'string' || typeof v === 'number') ? String(v).trim() : '';
// Packaging cost per container (1.16.20 11b): { value, currency } as typed, or null. One pack holds servings-per-container
// servings, so it only counts when that number is set.
const FL_NL_PACK_MAX = 1e6;
// Labor per batch is money like the pack ({ value, currency }), the batch is kg of mix, overhead a percent on top of
// everything else (1.16.20 11d).
const FL_NL_OVERHEAD_MAX = 500;
function _nlPack(p) {
  const v = p && typeof p === 'object' ? parseFloat(p.value) : NaN;
  if (!Number.isFinite(v) || !(v > 0) || v > FL_NL_PACK_MAX) return null;
  return { value: v, currency: typeof p.currency === 'string' && /^[A-Z]{3}$/.test(p.currency) ? p.currency : 'USD' };
}
function _nlClaims(c) {
  const out = {};
  if (!c || typeof c !== 'object' || Array.isArray(c)) return out;
  Object.keys(c).slice(0, 80).forEach(k => { const v = parseFloat(c[k]); if (typeof k === 'string' && k.length <= 90 && Number.isFinite(v) && v > 0 && v <= 1e7) out[k] = v; });
  return out;
}
function _nlSettings(f) {
  const l = (f && f.label) || {};
  const s = parseFloat(l.serving), y = parseFloat(l.yield);
  return { yield: Number.isFinite(y) && y >= FL_NL_YIELD[0] && y <= FL_NL_YIELD[1] && y !== 100 ? y : null, serving: Number.isFinite(s) && s > 0 && s <= FL_NL_MAX_SERVING ? s : null, unit: l.unit === 'mL' ? 'mL' : 'g', region: ['eu', 'uk', 'anz', 'ca'].includes(l.region) ? l.region : 'us', householdFr: _nlStr(l.householdFr), format: ['simplified', 'tabular', 'linear', 'dual'].includes(l.format) ? l.format : 'standard', household: _nlStr(l.household), servings: _nlStr(l.servings), pack: _nlPack(l.pack), goal: (g => Number.isFinite(g) && g >= 1 && g <= 99 ? g : null)(parseFloat(l.goal)),
    labor: _nlPack(l.labor), batch: (b => Number.isFinite(b) && b >= 0.001 && b <= FL_NL_PACK_MAX ? b : null)(parseFloat(l.batch)),
    overhead: (o => Number.isFinite(o) && o > 0 && o <= FL_NL_OVERHEAD_MAX ? o : null)(parseFloat(l.overhead)), ri: l.ri === true,
    // Supplement Facts (36q): the panel a dietary supplement carries instead, and the ingredients named on it.
    supp: l.kind === 'supplement', declare: Array.isArray(l.declare) ? l.declare.filter(x => typeof x === 'string').slice(0, 60) : [],
    // Phase 2 (36t): sub-formulas printed as proprietary blends, and whether a vitamin line names its source.
    blends: Array.isArray(l.blends) ? l.blends.filter(x => typeof x === 'string').slice(0, 20) : [], sources: l.sources !== false,
    // Phase 3 (36u): the label claim per line, in the line's unit (a named ingredient or blend in mg): key = nutrient
    // key, or "ing:<id>" / "blend:<id>". What the panel prints; the formula's own amount is then the formulated amount.
    claims: _nlClaims(l.claims),
    // Supplement Facts per day (36z): servings a day, 2-10, when the directions say more than one ("1 capsule twice daily").
    perDay: (n => Number.isInteger(n) && n >= 2 && n <= 10 ? n : null)(parseInt(l.perDay, 10)),
    population: FL_NL_POPS[l.population] ? l.population : null };
}
// A serving in grams. A drink's serving is in mL (61r): grams = mL × the formula's density, the finished density
// when it has one, else the ideal-mix estimate; with neither, 1 g/mL and `noDensity` so the tab can say so.
//   → { amount, unit, g, density, source: 'finished' | 'ideal' | null, noDensity }
function flNlServing(f) {
  const st = _nlSettings(f), amount = st.serving || 100;
  if (st.unit !== 'mL') return { amount, unit: 'g', g: amount, density: null, source: null, noDensity: false };
  const pd = (typeof formulaPlanningDensity === 'function') ? formulaPlanningDensity(f) : null;
  const d = pd && Number.isFinite(pd.kgPerL) && pd.kgPerL > 0 ? pd.kgPerL : null;
  return { amount, unit: 'mL', g: amount * (d || 1), density: d, source: d ? pd.source : null, noDensity: !d };
}
// The label's lines for a serving: [{ ...nutrient, raw, declared, text, pct }]
// times (61v): the dual column's second column is the whole container, servings × the serving.
function flNlLines(f, calc, times) {
  const c = calc || flNlCompute(f);
  const g = flNlServing(f).g * (times > 0 ? times : 1);
  return FL_NL_NUTRIENTS.map(n => {
    const raw = (c.per100[n.key] || 0) * g / 100;
    const r = flNlRound(n.round, raw);
    return { ...n, raw, declared: r.n, text: r.text, lt: !!r.lt, pct: flNlPctDv(n, raw, r.n) };
  });
}

// The other vitamins and minerals this formula supplies at 2 % DV or more (36q), as Nutrition Facts lines in their
// order after potassium. Voluntary on a food; shown when the ingredients carry them.
function flNlExtraLines(f, calc, times) {
  const c = calc || flNlCompute(f);
  const g = flNlServing(f).g * (times > 0 ? times : 1);
  const one = (key) => {
    const n = FL_NL_VITMIN.find(x => x.key === key);
    const raw = (c.per100[key] || 0) * g / 100, r = flNlRound(n.round, raw);
    return { ...n, raw, declared: r.n, text: r.text, lt: false, pct: flNlPctDv(n, raw, r.n) };
  };
  if (times > 0) return FL_NL_NF_EXTRA.map(one);   // the dual column's container side: every key, matched by the caller
  return FL_NL_NF_EXTRA.map(one).filter(l => l.raw / l.dv >= 0.02 && l.declared > 0);
}
// The unit as printed: "mcg RAE", "mg NE".
const _nlUnit = (l) => l.tag ? `${l.unit} ${l.tag}` : l.unit;

// ── Supplement Facts (21 CFR 101.36; 36q) ───────────────────
// What a dietary supplement declares per serving, in the regulation's order:
// - calories, fats, sodium, carbohydrates and protein only when present (declared above zero);
// - vitamins and minerals at 2 % DV or more, to FDA's steps;
// - % DV in whole percents ("<1%" for a macro under 1 %), from the amount before rounding for vitamins and minerals;
//   a line with no Daily Value (trans fat, total sugars, protein) gets "†";
// - then the ingredients named on the panel (the person ticks them, f.label.declare), each per serving, with "†";
// - then each proprietary blend (36t; a sub-formula ticked as a blend, f.label.blends): its name and total weight with
//   "†", its parts by weight without amounts (101.36(c));
// - a vitamin or mineral names its source, "Zinc (as zinc gluconate)" (101.36(b)(2)(i)(B)), when one ingredient of the
//   formula gives a quarter or more of it; f.label.sources === false turns that off.
// Named ingredients, sources and blend parts are on the panel, so the list under it leaves them out (101.4(h)).
//   → { lines: [{ key, label, unit, text, pct, pctText, as, indent, includes }], other: [{ id, name, text }],
//       blends: [{ id, name, text, parts }], named: Set of ingredient ids on the panel, star, dagger }
const FL_NL_SF_DRV = ['fat', 'sat_fat', 'cholesterol', 'sodium', 'carb', 'fiber', 'added_sugar'];
// Supplement Facts for another group (37d; 21 CFR 101.9(c)(8)(iv) RDIs and (c)(9) DRVs, the infant, child 1-3 and
// pregnant/lactating columns). null = no Daily Value for that group (the line shows †). Protein keeps † as for adults.
// The % DV heading names the group (101.36(b)(2)(iii)(E)); children's DRVs rest on 1,000 calories ((b)(2)(iii)(D)).
const FL_NL_POPS = {
  infant:   { label: flMsg('ui.nl.pop.infant.label', null, "Infants through 12 months"), short: flMsg('ui.nl.pop.infant.short', null, "Infants"), head: flMsg('ui.nl.pop.infant.head', null, "for Infants through 12 Months"), kcal: null },
  child:    { label: flMsg('ui.nl.pop.child.label', null, "Children 1 through 3 years"), short: flMsg('ui.nl.pop.child.short', null, "Children 1–3"), head: flMsg('ui.nl.pop.child.head', null, "for Children 1 through 3 Years"), kcal: '1,000' },
  pregnant: { label: flMsg('ui.nl.pop.pregnant.label', null, "Pregnant and lactating women"), short: flMsg('ui.nl.pop.pregnant.short', null, "Pregnant, lactating"), head: flMsg('ui.nl.pop.pregnant.head', null, "for Pregnant and Lactating Women"), kcal: '2,000' },
};
const FL_NL_DV_POP = {
  //            infant  child  pregnant
  fat:         [30,     39,    78],
  sat_fat:     [null,   10,    20],
  cholesterol: [null,   300,   300],
  sodium:      [null,   1500,  2300],
  carb:        [95,     150,   275],
  fiber:       [null,   14,    28],
  added_sugar: [null,   25,    50],
  vit_d:       [10,     15,    15],
  calcium:     [260,    700,   1300],
  iron:        [11,     7,     27],
  potassium:   [700,    3000,  5100],
  vit_a:       [500,    300,   1300],
  vit_c:       [50,     15,    120],
  vit_e:       [5,      6,     19],
  vit_k:       [2.5,    30,    90],
  thiamin:     [0.3,    0.5,   1.4],
  riboflavin:  [0.4,    0.5,   1.6],
  niacin:      [4,      6,     18],
  vit_b6:      [0.3,    0.5,   2.0],
  folate:      [80,     150,   600],
  vit_b12:     [0.5,    0.9,   2.8],
  biotin:      [6,      8,     35],
  pantothenic: [1.8,    2,     7],
  choline:     [150,    200,   550],
  phosphorus:  [275,    460,   1250],
  iodine:      [130,    90,    290],
  magnesium:   [75,     80,    400],
  zinc:        [3,      3,     13],
  selenium:    [20,     20,    70],
  copper:      [0.2,    0.3,   1.3],
  manganese:   [0.6,    1.2,   2.6],
  chromium:    [5.5,    11,    45],
  molybdenum:  [3,      17,    50],
  chloride:    [570,    1500,  2300],
};
// The Daily Value of nutrient n for a group (null/undefined = adults and children 4 and over).
function _nlDvFor(n, pop) {
  if (!pop || !FL_NL_POPS[pop]) return n.dv || null;
  const row = FL_NL_DV_POP[n.key];
  return row ? row[['infant', 'child', 'pregnant'].indexOf(pop)] : null;
}
function _nlMass(mg) {
  if (!(mg > 0)) return '0 mg';
  const sig = (v) => String(+v.toPrecision(3));
  return mg >= 1000 ? sig(mg / 1000) + ' g' : mg >= 1 ? sig(mg) + ' mg' : sig(mg * 1000) + ' mcg';
}
// A name as the panel prints it: label_name when set, then the botanical fields (36t) when the ingredient has them:
// "Ashwagandha (Withania somnifera) (root) 10:1 extract".
function _nlCf(ing, re) {
  const c = ((ing && ing.customFields) || []).find(x => x && re.test(String(x.name || '').trim()) && String(x.value == null ? '' : x.value).trim());
  return c ? String(c.value).trim() : '';
}
function _nlPanelName(ing) {
  const base = _nlCf(ing, /^label[ _]?name$/i) || (ing && ing.name) || '';
  const latin = _nlCf(ing, /^latin[ _]?name$/i), part = _nlCf(ing, /^plant[ _]?part$/i), ex = _nlCf(ing, /^extract$/i);
  return [base, latin && `(${latin})`, part && `(${part})`, ex].filter(Boolean).join(' ');
}
// A supplement's leaves, split: the blends (a top-level sub-formula ticked as one; its leaves carry its id at _path[1])
// with their parts heaviest first, and every other ingredient by id. w = fraction of the formula.
function _nlSuppParts(f) {
  const st = _nlSettings(f), blends = new Set(st.blends);
  const leaves = (typeof _flattenComposition === 'function') ? _flattenComposition(f).rows : [];
  const items = new Map(), groups = new Map();
  leaves.forEach(r => {
    if (!r.ingredientId || !(r._weight > 0)) return;
    const b = Array.isArray(r._path) ? r._path[1] : null;
    const into = b && blends.has(b) ? (groups.get(b) || groups.set(b, new Map()).get(b)) : items;
    into.set(r.ingredientId, (into.get(r.ingredientId) || 0) + r._weight);
  });
  const ingOf = (id) => (db.ingredients || []).find(i => i.id === id);
  const list = (m) => [...m.entries()].map(([id, w]) => { const ing = ingOf(id); return ing ? { id, w, name: _nlPanelName(ing), allergens: Array.isArray(ing.allergens) ? ing.allergens : [] } : null; })
    .filter(x => x && x.name).sort((a, b) => b.w - a.w);
  const bl = [...groups.entries()].map(([id, m]) => {
    const sub = (db.formulations || []).find(x => x.id === id), parts = list(m);
    return { id, name: (sub && sub.name) || flMsg('ui.nl.blend', null, "Proprietary blend"), w: parts.reduce((a, x) => a + x.w, 0), parts };
  }).filter(b => b.parts.length).sort((a, b) => b.w - a.w);
  return { items: list(items), blends: bl };
}
// The ingredients a vitamin or mineral comes from: top-level ingredients (not inside a sub-formula) giving a quarter or
// more of it, from the formula's leaves by weight.
function _nlSources(f, key) {
  const n = FL_NL_ALL.find(x => x.key === key);
  const leaves = (typeof _flattenComposition === 'function') ? _flattenComposition(f).rows : [];
  if (!n || typeof _tpIngredientView !== 'function') return [];
  const by = new Map(); let total = 0;
  leaves.forEach(r => {
    const ing = r.ingredientId && (db.ingredients || []).find(i => i.id === r.ingredientId);
    if (!ing || !(r._weight > 0)) return;
    const units = {};
    (ing.customFields || []).forEach(c => { if (c && c.name && c.unit) units[String(c.name).trim().toLowerCase()] = String(c.unit).trim(); });
    const v = _nlRowValue({ ing: _tpIngredientView(ing), _cfUnits: units }, n);
    if (!(v > 0)) return;
    const part = r._weight * v; total += part;
    if (Array.isArray(r._path) && r._path.length === 1) by.set(ing.id, { ing, p: ((by.get(ing.id) || {}).p || 0) + part });
  });
  if (!(total > 0)) return [];
  return [...by.values()].filter(x => x.p / total >= 0.25).sort((a, b) => b.p - a.p)
    .map(x => ({ id: x.ing.id, name: _nlCf(x.ing, /^label[ _]?name$/i) || x.ing.name || '' })).filter(x => x.name);
}
function flNlSupplement(f, calc) {
  const c = calc || flNlCompute(f), st = _nlSettings(f), g = flNlServing(f).g;
  const named = new Set();
  const all = Object.fromEntries(FL_NL_ALL.map(n => [n.key, n]));
  const lines = [];
  let star = false, dagger = false;
  FL_NL_SF_ORDER.forEach(key => {
    const n = all[key];
    const raw = c.ok ? (c.per100[key] || 0) * g / 100 : 0;
    if (n.micro) {
      // A label claim (36u) is what the panel declares; the formula's own amount is what goes in (overage above it).
      const claim = st.claims[key] || null, decl = claim || raw;
      const ndv = _nlDvFor(n, st.population);
      if (!ndv || !(decl / ndv >= 0.02)) return;
      const r = flNlRound(n.round, decl);
      if (!(r.n > 0)) return;
      const p = Math.round(decl / ndv * 100 + 1e-9);
      const src = st.sources ? _nlSources(f, key) : [];
      src.forEach(x => named.add(x.id));
      const as = src.length ? `(as ${_nlList(src.map(x => x.name.charAt(0).toLowerCase() + x.name.slice(1)))})` : '';
      lines.push({ key, label: n.label, unit: _nlUnit(n), raw, text: r.text, pct: p, pctText: p + '%', micro: true, as, srcIds: src.map(x => x.id),
        claimKey: key, claim, overage: claim ? (raw / claim - 1) * 100 : null });
      return;
    }
    const r = flNlRound(n.round, raw);
    if (!(r.n > 0) && !r.lt) return;
    const dv = key === 'protein' ? null : _nlDvFor(n, st.population), drv = FL_NL_SF_DRV.includes(key) && !!dv && !!(st.population ? FL_NL_POPS[st.population].kcal : '2,000');
    let pctText = '', pct = null;
    if (dv) { const p = raw / dv * 100; pct = Math.round(r.n / dv * 100 + 1e-9); pctText = pct < 1 && p > 0 ? '<1%' : pct + '%'; }
    const noDv = !dv && key !== 'energy';
    if (drv) star = true;
    if (noDv) dagger = true;
    lines.push({ key, label: n.label, unit: key === 'energy' ? '' : n.unit, raw, text: r.text, pct, pctText: noDv ? '†' : pctText + (drv && pctText ? '*' : ''),
      indent: n.indent || 0, includes: !!n.includes, italicFirst: !!n.italicFirst });
  });
  const ticked = new Set(st.declare), P = _nlSuppParts(f);
  const claimed = (ck, mg) => { const cl = st.claims[ck] || null; return { claimKey: ck, claim: cl, raw: mg, unit: 'mg', text: _nlMass(cl || mg), overage: cl ? (mg / cl - 1) * 100 : null }; };
  const other = P.items.filter(it => ticked.has(it.id)).map(it => { named.add(it.id); return { id: it.id, name: it.name, ...claimed('ing:' + it.id, it.w * g * 1000) }; });
  const blends = P.blends.map(b => { b.parts.forEach(x => named.add(x.id)); return { id: b.id, name: b.name, parts: b.parts.map(x => x.name), ...claimed('blend:' + b.id, b.w * g * 1000) }; });
  if (other.length || blends.length) dagger = true;
  // Per day (36z, 21 CFR 101.36(e)(9)): each amount times the servings a day, rounded and % DV'd on its own.
  const N = st.perDay;
  if (N) {
    lines.forEach(l => {
      const n = all[l.key];
      if (l.includes) return;
      const v = (l.micro ? (l.claim || l.raw) : l.raw) * N, r = flNlRound(n.round, v);
      let pctText = '', pct = null;
      const ddv = _nlDvFor(n, st.population);
      if (l.micro) { pct = Math.round(v / ddv * 100 + 1e-9); pctText = pct + '%'; }
      else if (l.pctText === '†') pctText = '†';
      else if (ddv) { pct = Math.round(r.n / ddv * 100 + 1e-9); pctText = (pct < 1 && v > 0 ? '<1%' : pct + '%') + (l.pctText.endsWith('*') ? '*' : ''); }
      l.day = { text: r.text, pct, pctText };
    });
    other.concat(blends).forEach(o => { o.day = { text: _nlMass((o.claim || o.raw) * N), pctText: '†' }; });
  }
  return { lines, other, blends, named, star, dagger, perDay: N, population: st.population };
}

// ── Label claim vs stability (36u) ──────────────────────────
// Each claimed line against this formula's test readings: a measurement whose parameter is the line's name ("Vitamin C",
// "Vitamin C assay", "Zinc content"), on a sample of this formula. A reading in % is a percent of claim; in mg, mcg or g
// (bare, or "/serving") an amount per serving; "/capsule" and the like count per unit, times the units in "2 Capsules".
// A retest stands for the reading it repeats. → [{ claimKey, label, claim, unit, n, lowest, latest, below }] where a
// point is { pct, value, day, cond, sample }; only lines with readings.
const _nlMassUnit = { mcg: 1e-3, 'µg': 1e-3, ug: 1e-3, mg: 1, g: 1000 };
function _nlParamName(p) { return String(p || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/\b(assay|content|potency|level|amount)\b/g, ' ').replace(/\s+/g, ' ').trim(); }
function flNlClaimStability(f, sup) {
  const S = sup || flNlSupplement(f), st = _nlSettings(f);
  const lines = S.lines.filter(l => l.claim).concat(S.other.filter(o => o.claim).map(o => ({ ...o, label: o.name })), S.blends.filter(b => b.claim).map(b => ({ ...b, label: b.name })));
  if (!lines.length) return [];
  const samples = (db.samples || []).filter(x => x && !x._trashed && x.formulationId === f.id), sid = new Set(samples.map(x => x.id));
  const tests = (db.testResults || []).filter(t => t && !t._trashed && sid.has(t.sampleId));
  const done = new Set();
  (db.testResults || []).forEach(t => { if (t && t.retestOf && !t._trashed) (t.measurements || []).forEach(m => { if (m) done.add(t.retestOf + '|' + String(m.parameter || '').trim()); }); });
  const units = (m => m ? parseFloat(m[1]) : 1)(/^\s*(\d+(?:\.\d+)?)/.exec(st.household));
  // The shelf life to judge against: the formula's own, else the workspace default (as Stability does).
  const target = (() => { const own = parseFloat(f.shelfLifeMonths), d = parseFloat(db.defaultShelfLifeMonths);
    return own > 0 ? { months: own, source: 'formula' } : d > 0 ? { months: d, source: 'workspace' } : null; })();
  const nameSet = (l) => {
    const n = FL_NL_ALL.find(x => x.key === l.claimKey);
    const ing = l.claimKey.startsWith('ing:') ? (db.ingredients || []).find(i => i.id === l.claimKey.slice(4)) : null;
    return new Set([l.label, n && n.key, ...(n ? n.also : []), ing && ing.name].filter(Boolean).map(_nlParamName));
  };
  return lines.map(l => {
    const names = nameSet(l), unitMg = l.unit === 'mg' ? 1 : l.unit.startsWith('mcg') ? 1e-3 : l.unit === 'g' ? 1000 : null;
    const pts = [];
    tests.forEach(t => (t.measurements || []).forEach(m => {
      if (!m || !names.has(_nlParamName(m.parameter)) || done.has(t.id + '|' + String(m.parameter || '').trim())) return;
      const v = typeof flMeasNum === 'function' ? flMeasNum(m).value : parseFloat(m.value); if (!Number.isFinite(v)) return;
      const u = String(m.unit || '').trim().toLowerCase();
      let pct = null;
      if (/^%/.test(u) || /claim|\blc\b/.test(u)) pct = v;
      else {
        const mm = /^(mcg|µg|ug|mg|g)\s*(?:\/\s*(\w+))?$/.exec(u);
        if (mm && unitMg) { const per = !mm[2] || /^serving/.test(mm[2]) ? 1 : units; pct = v * _nlMassUnit[mm[1]] * per / unitMg / l.claim * 100; }
      }
      if (pct == null) return;
      const smp = samples.find(x => x.id === t.sampleId);
      pts.push({ pct: +pct.toFixed(1), value: v, unit: m.unit || '', day: t.testDate || (t.createdAt && typeof flLocalDay === 'function' ? flLocalDay(t.createdAt) : ''), cond: (smp && smp.storageCondition) || '', sample: (smp && smp.uid) || '' });
    }));
    if (!pts.length) return null;
    const lowest = pts.reduce((a, x) => x.pct < a.pct ? x : a), latest = pts.reduce((a, x) => x.day > a.day ? x : a);
    const conds = [...new Set(pts.map(x => x.cond))];
    const projections = conds.map(c => _nlProject(pts.filter(x => x.cond === c), target)).filter(Boolean);
    // The card's one number: shelf life comes from the long-term condition (ICH Q1E), so the coolest one with a
    // projection; 40 °C accelerated data stays in the list for AI and MCP. Without temperatures, the shortest.
    const temp = (c) => { const m = /(-?\d+(?:\.\d+)?)\s*°?\s*C\b/.exec(c || ''); return m ? parseFloat(m[1]) : null; };
    const shortest = (a, b) => target ? a.lowerAtTarget - b.lowerAtTarget : (a.ciBelowAt ?? 1e9) - (b.ciBelowAt ?? 1e9);
    const warm = projections.filter(p => temp(p.cond) != null);
    const worst = (warm.length ? warm.slice().sort((a, b) => (temp(a.cond) - temp(b.cond)) || shortest(a, b)) : projections.slice().sort(shortest))[0] || null;
    return { claimKey: l.claimKey, label: l.label, claim: l.claim, unit: l.unit, n: pts.length, lowest, latest, below: lowest.pct < 100, target, projections, worst };
  }).filter(Boolean);
}

// Shelf life vs claim (36y): one storage condition's readings, % of claim over months from its first reading, fit
// by least squares and judged the ICH Q1E way, the same math as Stability's shelf life (js/views/stability.js
// _stabShelfLife; one-sided 95% t, months of 30.4375 days). Needs 3 readings on 2 or more days.
// → { cond, n, r2, slopePerMonth, atTarget, lowerAtTarget, belowAt, ciBelowAt, verdict } where the *At values
// are months from the first reading (null: not within 10 years) and verdict is meets / marginal / short (vs the
// target) or null with no target or no clear trend (R² < 0.3 on a falling line).
const _NL_T95 = [null, 6.314, 2.920, 2.353, 2.132, 2.015, 1.943, 1.895, 1.860, 1.833, 1.812, 1.796, 1.782, 1.771, 1.761, 1.753, 1.746, 1.740, 1.734, 1.729, 1.725, 1.721, 1.717, 1.714, 1.711, 1.708, 1.706, 1.703, 1.701, 1.699, 1.697];
function _nlT95(df) {
  if (!(df >= 1)) return Infinity;
  if (df < _NL_T95.length) return _NL_T95[Math.floor(df)];
  const z = 1.6448536; return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df);
}
function _nlProject(pts, target) {
  const P = pts.filter(x => /^\d{4}-\d{2}-\d{2}/.test(x.day));
  if (P.length < 3 || new Set(P.map(x => x.day)).size < 2) return null;
  const MS = 30.4375 * 86400000, t0 = Math.min(...P.map(x => Date.parse(x.day.slice(0, 10))));
  const xs = P.map(x => (Date.parse(x.day.slice(0, 10)) - t0) / MS), ys = P.map(x => x.pct), n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, ssX = 0, ssT = 0; xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); ssX += (x - mx) ** 2; ssT += (ys[i] - my) ** 2; });
  if (!(ssX > 0)) return null;
  const slope = sxy / ssX, icpt = my - slope * mx;
  let ssR = 0; xs.forEach((x, i) => { ssR += (ys[i] - (icpt + slope * x)) ** 2; });
  const r2 = ssT === 0 ? 1 : 1 - ssR / ssT, s = Math.sqrt(ssR / Math.max(1, n - 2)), t = _nlT95(n - 2);
  const line = (m) => icpt + slope * m, lower = (m) => line(m) - t * s * Math.sqrt(1 / n + (m - mx) ** 2 / ssX);
  const lastX = Math.max(...xs), r1 = (v) => Math.round(v * 10) / 10;
  const first = (fn) => { for (let m = 0; m <= lastX + 120; m += 0.25) if (fn(m) < 100) return r1(m); return null; };
  const T = target && target.months, clear = !(slope < 0) || r2 >= 0.3;
  const out = { cond: P[0].cond, n, r2: +r2.toFixed(3), slopePerMonth: +slope.toFixed(3), months: r1(lastX),
    belowAt: slope < 0 ? r1(Math.max(0, (100 - icpt) / slope)) : null, ciBelowAt: first(lower), atTarget: null, lowerAtTarget: null, verdict: null };
  if (T) { out.atTarget = r1(Math.max(0, line(T))); out.lowerAtTarget = r1(Math.max(0, lower(T))); if (clear) out.verdict = out.atTarget < 100 ? 'short' : out.lowerAtTarget < 100 ? 'marginal' : 'meets'; }
  return out;
}

// ── Simplified format (21 CFR 101.9(f); 61s) ────────────────
// Allowed when eight or more of the fifteen label nutrients are insignificant: an amount declared as zero, or for
// total carbohydrate, dietary fiber and protein "less than 1 gram". It always prints calories, total fat, sodium,
// total carbohydrate and protein, then whatever else is significant, and names the rest in "Not a significant
// source of …". The footnote is not required.
//   → { eligible, count, insignificant: [keys], use: the format the panel prints }
// Cooking yield (61w): finished weight as a percent of the mixed weight. Baking drives water off (under 100), boiling
// takes it up (over). Only water moves, so every nutrient per 100 g as sold is the mixed figure ÷ yield.
const FL_NL_YIELD = [10, 400];
// A household measure longer than this gets the Serving card's whole row to itself ("1/4 cup dry mix (makes about 2
// pancakes)"; Jun, 17 Nov). On the panel a serving text too long for the line (nl-flow) runs on as one sentence after
// "Serving size", its second line back at the left edge under it; a short one stays at the right.
const FL_NL_HH_LONG = 18;
// What this formula's completed batches yielded, on average: mass batches only, against what was weighed in (else the
// target), and only losses (a yield over 100 % of the inputs is a data slip, not cooking). → { pct, n } | null
function flNlBatchYield(f) {
  const ps = [];
  (db.batches || []).forEach(b => {
    if (!b || b.deleted || b.formulationId !== f.id || b.status !== 'Completed') return;
    const y = parseFloat(b.actualYield);
    if (!(y > 0) || typeof isMassUnit !== 'function' || !isMassUnit(b.unit)) return;
    const inp = typeof _batchWeighedInTotal === 'function' ? _batchWeighedInTotal(b) : null;
    const base = inp ? inp.total : parseFloat(b.targetQuantity);
    const p = base > 0 ? y / base * 100 : NaN;
    if (p >= FL_NL_YIELD[0] && p < 99.5) ps.push(p);
  });
  return ps.length ? { pct: Math.round(ps.reduce((a, x) => a + x, 0) / ps.length), n: ps.length } : null;
}
const FL_NL_SIMPLE_CORE = ['energy', 'fat', 'sodium', 'carb', 'protein'];
function flNlSimplified(f, lines) {
  const ls = lines || flNlLines(f);
  const ins = ls.filter(l => l.declared === 0 || (l.lt && ['carb', 'fiber', 'protein'].includes(l.key))).map(l => l.key);
  const eligible = ins.length >= 8;
  const want = _nlSettings(f).format, n = flNlServingsCount(f);
  const use = want === 'tabular' || want === 'linear' ? want : want === 'dual' && n > 1 ? 'dual' : eligible && want === 'simplified' ? 'simplified' : 'standard';
  return { eligible, count: ins.length, insignificant: ins, servings: n, use };
}
// Servings per container as a number ("8", "about 8", "2.5"); 0 when it has none. The dual column needs more than one.
function flNlServingsCount(f) {
  const m = /(\d+(?:[.,]\d+)?)/.exec(_nlSettings(f).servings);
  const n = m ? parseFloat(m[1].replace(',', '.')) : 0;
  return Number.isFinite(n) && n > 0 && n <= 1000 ? n : 0;
}
function _nlNotSource(lines, sim) {
  const names = lines.filter(l => sim.insignificant.includes(l.key) && !FL_NL_SIMPLE_CORE.includes(l.key))
    .map(l => /^Vitamin/.test(l.label) ? l.label.replace(/^V/, 'v') : l.label === 'Trans Fat' ? flMsg('ui.nl.trans_html', null, "<i>trans</i> fat") : l.label.toLowerCase());
  if (!names.length) return '';
  return flMsg('ui.nl.notsrc', null, "Not a significant source of ") + (names.length > 1 ? names.slice(0, -1).join(', ') + flMsg('ui.nl.join_and', null, " and ") + names[names.length - 1] : names[0]) + '.';
}

// ── EU nutrition declaration (Regulation (EU) No 1169/2011, Annex XV; 61z) ──
// Per 100 g, or per 100 ml when the serving is in mL, with the portion beside it when a serving is typed. What differs
// from the US panel: energy in kJ and kcal from the regulation's factors (Annex XIV: fat 37 / 9, carbohydrate and
// protein 17 / 4, fibre 8 / 2), carbohydrate without the fibre (the US "total" includes it), and salt = sodium × 2.5.
// Rounding follows the Commission's guidance (2012): 1 g at 10 g and over, 0.1 g under, "<0.5" at 0.5 g and under
// (saturates "<0.1" at 0.1 g; salt 0.1 g at 1 g and over, 0.01 g under, "<0.01" at 0.0125 g).
function _nlEuRound(kind, v) {
  if (!(v > 0)) return '0';
  if (kind === 'salt') return v <= 0.0125 ? '<0.01' : v < 1 ? v.toFixed(2) : v.toFixed(1);
  const low = kind === 'sat' ? 0.1 : 0.5;
  return v <= low ? '<' + low : v < 10 ? v.toFixed(1) : String(Math.round(v));
}
//   → { basis: '100 g' | '100 ml', portion: text | null, rows: [{ key, label, indent, per, portion }] } (texts as declared)
// Reference intakes of an average adult (Annex XIII, Part B). Fibre has none. Shown per portion when a serving is
// typed, else per 100 g / 100 ml, with the statement the regulation asks for under the table (Art. 32(4), 33).
const FL_NL_EU_RI = { energy: 2000, fat: 70, sat_fat: 20, carb: 260, sugar: 90, protein: 50, salt: 6 };
const FL_NL_EU_RI_NOTE = flMsg('ui.nl.eu.ri_note', null, "Reference intake of an average adult (8 400 kJ / 2 000 kcal)");
function _nlEuRi(key, v) {
  const ref = FL_NL_EU_RI[key];
  if (!ref || !Number.isFinite(v)) return null;
  const p = v / ref * 100;
  return p <= 0 ? '0%' : p < 0.5 ? '<1%' : Math.round(p) + '%';
}
function flNlEu(f, calc) {
  const c = calc || flNlCompute(f), st = _nlSettings(f), sv = flNlServing(f), p = c.per100 || {};
  const ml = sv.unit === 'mL';
  const col = (k) => {            // k = grams of food in the column
    const m = (key) => (p[key] || 0) * k / 100;
    const fat = m('fat'), fib = m('fiber'), carb = Math.max(0, m('carb') - fib), prot = m('protein');
    const macros = fat + carb + prot + fib > 0;
    const kcal = macros ? 9 * fat + 4 * carb + 4 * prot + 2 * fib : m('energy');
    const kJ = macros ? 37 * fat + 17 * carb + 17 * prot + 8 * fib : m('energy') * 4.184;
    return { energy: `${Math.round(kJ)} kJ / ${Math.round(kcal)} kcal`, fat: _nlEuRound('g', fat) + ' g', sat_fat: _nlEuRound('sat', m('sat_fat')) + ' g',
      carb: _nlEuRound('g', carb) + ' g', sugar: _nlEuRound('g', m('sugar')) + ' g', fiber: _nlEuRound('g', fib) + ' g', protein: _nlEuRound('g', prot) + ' g',
      salt: _nlEuRound('salt', m('sodium') * 2.5 / 1000) + ' g',
      raw: { energy: kcal, fat, sat_fat: m('sat_fat'), carb, sugar: m('sugar'), protein: prot, salt: m('sodium') * 2.5 / 1000 } };
  };
  const per = col(ml ? 100 * (sv.density || 1) : 100);
  const portion = st.serving != null ? col(sv.g) : null;
  const defs = [['energy', flMsg('ui.nl.lbl.energy', null, "Energy")], ['fat', flMsg('ui.nl.lbl.fat', null, "Fat")], ['sat_fat', flMsg('ui.nl.lbl.saturates', null, "of which saturates"), 1], ['carb', flMsg('ui.nl.lbl.carb', null, "Carbohydrate")], ['sugar', flMsg('ui.nl.lbl.sugars', null, "of which sugars"), 1],
    ...(p.fiber > 0 ? [['fiber', flMsg('ui.nl.lbl.fibre', null, "Fibre")]] : []), ['protein', flMsg('ui.nl.nut.protein', null, "Protein")], ['salt', flMsg('ui.nl.lbl.salt', null, "Salt")]];
  const riOf = st.ri ? (portion || per) : null;
  return { basis: ml ? '100 ml' : '100 g', portion: portion ? `${_nlNum(sv.amount)} ${ml ? 'ml' : 'g'}` : null,
    ri: riOf ? (portion ? 'portion' : 'basis') : null, riNote: riOf ? FL_NL_EU_RI_NOTE : null,
    rows: defs.map(([key, label, indent]) => ({ key, label, indent: indent || 0, per: per[key], portion: portion ? portion[key] : null, ri: riOf ? _nlEuRi(key, riOf.raw[key]) : null })) };
}
function flNlEuPanelHtml(f, calc) {
  const e = flNlEu(f, calc);
  const cols = 2 + (e.portion ? 1 : 0) + (e.ri ? 1 : 0);
  const nb = (t) => !e.ri ? t : String(t).replace(/ (kJ|kcal|g)\b/g, '\u00a0$1');   // a narrow column breaks at the slash, never inside "359 kJ"
  return `<div class="nl-panel nl-eu${e.ri ? ' nl-ri' : ''}" id="nl-panel" translate="no"><table>
    <thead><tr><th>${flMsg('ui.nl.eu.declaration', null, "Nutrition declaration")}</th><th>${flMsg('ui.nl.eu.per_pre', null, "每 ")}${e.basis}</th>${e.portion ? `<th>${flMsg('ui.nl.eu.per_portion_pre', null, "每份（")}${esc(e.portion)})</th>` : ''}${e.ri ? '<th class="nl-e-ri">%RI*</th>' : ''}</tr></thead>
    <tbody>${e.rows.map(r => `<tr${r.indent ? ' class="nl-e-in"' : ''}><td>${r.label}</td><td>${nb(r.per)}</td>${e.portion ? `<td>${nb(r.portion)}</td>` : ''}${e.ri ? `<td>${r.ri || ''}</td>` : ''}</tr>`).join('')}${e.ri ? `<tr class="nl-e-note"><td colspan="${cols}">*${e.riNote}${e.ri === 'portion' ? `, ${flMsg('ui.nl.eu.per_portion_suf', null, "按每份计")}` : ''}</td></tr>` : ''}</tbody>
  </table></div>`;
}

// ── UK front-of-pack traffic light (37i; Jun, 11 Dec: "do 7") ──
// DH/FSA "Guide to creating a front of pack (FoP) nutrition label" (2016), Tables 2 and 3: per 100 g of food (or
// 100 ml of a drink) LOW at or under the first figure (the EU "low" claim limits), HIGH over the second; a portion over
// 100 g (drinks 150 ml) is also HIGH when it gives more than 30% (drinks 15%) of the reference intake, the third
// figure. Energy carries no colour. The back of the pack is the EU table, so 'uk' shows both.
const FL_NL_UK_FOP = {
  food:  { fat: [3, 17.5, 21], sat_fat: [1.5, 5, 6], sugar: [5, 22.5, 27], salt: [0.3, 1.5, 1.8], portion: 100 },
  drink: { fat: [1.5, 8.75, 10.5], sat_fat: [0.75, 2.5, 3], sugar: [2.5, 11.25, 13.5], salt: [0.3, 0.75, 0.9], portion: 150 },
};
//   → { drink, each: '1 portion (30 g)' | '100 g', per100: 'Energy 756kJ / 213kcal', energy: { kJ, kcal, ri },
//       items: [{ key, label, text, ri, level: 'low' | 'medium' | 'high' }] }
function flNlUkFop(f, calc) {
  const c = calc || flNlCompute(f), st = _nlSettings(f), sv = flNlServing(f), p = c.per100 || {}, drink = sv.unit === 'mL';
  const T = FL_NL_UK_FOP[drink ? 'drink' : 'food'];
  const at = (g) => {
    const m = (k) => (p[k] || 0) * g / 100;
    const fat = m('fat'), fib = m('fiber'), carb = Math.max(0, m('carb') - fib), prot = m('protein'), macros = fat + carb + prot + fib > 0;
    return { kcal: macros ? 9 * fat + 4 * carb + 4 * prot + 2 * fib : m('energy'), kJ: macros ? 37 * fat + 17 * carb + 17 * prot + 8 * fib : m('energy') * 4.184,
      fat, sat_fat: m('sat_fat'), sugar: m('sugar'), salt: m('sodium') * 2.5 / 1000 };
  };
  const base = drink ? 100 * (sv.density || 1) : 100, per = at(base);
  const portion = st.serving != null ? at(sv.g) : null, shown = portion || per;
  const big = portion && sv.amount > T.portion;
  const items = [['fat', 'Fat', 'g'], ['sat_fat', 'Saturates', 'sat'], ['sugar', 'Sugars', 'g'], ['salt', 'Salt', 'salt']].map(([key, label, kind]) => {
    const t = T[key], v = per[key];
    let level = v <= t[0] ? 'low' : v > t[1] ? 'high' : 'medium';
    if (big && portion[key] > t[2]) level = 'high';
    return { key, label, text: _nlEuRound(kind, shown[key]) + '\u00a0g', ri: _nlEuRi(key, shown[key]), level };
  });
  // Mid-sentence, so the household measure starts lower case ("Each 2 capsule (0.5g) contains"; Jun, 11 Dec).
  const hh = st.household ? st.household.replace(/[A-Za-z]/, ch => ch.toLowerCase()) : '';
  return { drink, each: portion ? `${hh || flMsg('ui.nl.portion', null, "portion")} (${_nlNum(sv.amount)}\u00a0${drink ? 'ml' : 'g'})` : (drink ? '100\u00a0ml' : '100\u00a0g'),
    per100: `${flMsg('ui.nl.lbl.energy', null, "Energy")} ${Math.round(per.kJ)}\u00a0kJ / ${Math.round(per.kcal)}\u00a0kcal`,
    energy: { kJ: Math.round(shown.kJ), kcal: Math.round(shown.kcal), ri: _nlEuRi('energy', shown.kcal) }, items };
}
function flNlUkFopHtml(f, calc) {
  const u = flNlUkFop(f, calc), lv = { low: flMsg('ui.nl.fop.low', null, "LOW"), medium: flMsg('ui.nl.fop.med', null, "MED"), high: flMsg('ui.nl.fop.high', null, "HIGH") };
  return `<div class="nl-fop" id="nl-fop" translate="no"><div class="nl-fop-h">${flMsg('ui.nl.fop.each', { p0: esc(u.each) }, "Each {{p0}} contains")}</div>
    <div class="nl-fop-row"><div class="nl-fop-l"><span>${flMsg('ui.nl.lbl.energy', null, "Energy")}</span><b>${u.energy.kJ}\u00a0kJ</b><b>${u.energy.kcal}\u00a0kcal</b><i>${u.energy.ri || ''}</i></div>${u.items.map(x => `<div class="nl-fop-l nl-fop-${x.level}"><span>${x.label}</span><b>${x.text}</b><em>${lv[x.level]}</em><i>${x.ri || ''}</i></div>`).join('')}</div>
    <div class="nl-fop-f">${flMsg('ui.nl.fop.ri', null, "of an adult’s reference intake")}<br>${flMsg('ui.nl.fop.typical_pre', null, "Typical values (as sold) per ")}${u.drink ? '100\u00a0ml' : '100\u00a0g'}: ${esc(u.per100)}</div></div>`;
}

// ── Australia / New Zealand nutrition information panel (37i) ──
// Food Standards Code Standard 1.2.8 and Schedule 12 (S12—2): per serving and per 100 g (100 mL for a liquid), energy
// in kJ, sodium in mg, no more than 3 significant figures (1.2.8—7(3)), averages marked as such (1.2.8—7(1)).
// Energy from the Schedule 11 factors (fat 37, carbohydrate and protein 17, fibre 8 kJ/g); carbohydrate is available
// carbohydrate, without fibre. The optional % daily intake (1.2.8—8) against an 8700 kJ adult diet.
const FL_NL_ANZ_DI = { energy: 8700, protein: 50, fat: 70, sat_fat: 24, carb: 310, sugar: 90, fiber: 30, sodium: 2300 };
const FL_NL_ANZ_DI_NOTE = flMsg('ui.nl.anz.di_note', null, "Percentage daily intakes are based on an average adult diet of 8700 kJ.");
function _nlAnzNum(v) { return v > 0 ? String(Number(v.toPrecision(3))) : '0'; }
//   → { basis: '100 g' | '100 mL', portion: '30 g', servings, ri: 'portion' | null, riNote, rows: [{ key, label, indent, per, portion, ri }] }
function flNlAnz(f, calc) {
  const c = calc || flNlCompute(f), st = _nlSettings(f), sv = flNlServing(f), p = c.per100 || {}, ml = sv.unit === 'mL';
  const col = (g) => {
    const m = (k) => (p[k] || 0) * g / 100;
    const fat = m('fat'), fib = m('fiber'), carb = Math.max(0, m('carb') - fib), prot = m('protein'), macros = fat + carb + prot + fib > 0;
    const raw = { energy: macros ? 37 * fat + 17 * carb + 17 * prot + 8 * fib : m('energy') * 4.184, protein: prot, fat, sat_fat: m('sat_fat'), carb, sugar: m('sugar'), fiber: fib, sodium: m('sodium') };
    const out = { raw };
    Object.keys(raw).forEach(k => { out[k] = _nlAnzNum(raw[k]) + (k === 'energy' ? ' kJ' : k === 'sodium' ? ' mg' : ' g'); });
    return out;
  };
  const per = col(ml ? 100 * (sv.density || 1) : 100), serve = col(sv.g);
  const di = (k) => { const v = serve.raw[k] / FL_NL_ANZ_DI[k] * 100; return !(v > 0) ? '0%' : v < 0.5 ? '<1%' : Math.round(v) + '%'; };
  const defs = [['energy', flMsg('ui.nl.lbl.energy', null, "Energy")], ['protein', flMsg('ui.nl.nut.protein', null, "Protein")], ['fat', flMsg('ui.nl.lbl.fat_total', null, "Fat, total")], ['sat_fat', flMsg('ui.nl.lbl.dash_sat', null, "– saturated"), 1], ['carb', flMsg('ui.nl.lbl.carb', null, "Carbohydrate")], ['sugar', flMsg('ui.nl.lbl.dash_sugars', null, "– sugars"), 1],
    ...(p.fiber > 0 ? [['fiber', flMsg('ui.nl.lbl.dietary_fibre', null, "Dietary fibre")]] : []), ['sodium', flMsg('ui.nl.nut.sodium', null, "Sodium")]];
  return { basis: ml ? '100 mL' : '100 g', portion: `${_nlNum(sv.amount)} ${ml ? 'mL' : 'g'}`, servings: st.servings || '', ri: st.ri ? 'portion' : null, riNote: st.ri ? FL_NL_ANZ_DI_NOTE : null,
    rows: defs.map(([key, label, indent]) => ({ key, label, indent: indent || 0, per: per[key], portion: serve[key], ri: st.ri ? di(key) : null })) };
}
function flNlAnzPanelHtml(f, calc) {
  const a = flNlAnz(f, calc);
  return `<div class="nl-panel nl-anz${a.ri ? ' nl-ri' : ''}" id="nl-panel" translate="no"><div class="nl-a-t">${flMsg('ui.nl.anz.title', null, "NUTRITION INFORMATION")}</div>
    <div class="nl-a-s">${flMsg('ui.nl.anz.servings_per', null, "Servings per package: ")}${esc(a.servings) || '–'}<br>${flMsg('ui.nl.anz.serving_size', null, "Serving size: ")}${esc(a.portion)}</div><table>
    <thead><tr><th></th><th>${flMsg('ui.nl.anz.avg_serving', null, "Avg. Quantity per Serving")}</th>${a.ri ? '<th>' + flMsg('ui.nl.anz.di_per', null, "% Daily Intake* per Serving") + '</th>' : ''}<th>${flMsg('ui.nl.anz.avg_per', { p0: a.basis }, "Avg. Quantity per {{p0}}")}</th></tr></thead>
    <tbody>${a.rows.map(r => `<tr${r.indent ? ' class="nl-a-in"' : ''}><td>${r.label}</td><td>${r.portion}</td>${a.ri ? `<td>${r.ri}</td>` : ''}<td>${r.per}</td></tr>`).join('')}</tbody></table>
    ${a.ri ? `<div class="nl-a-n">*${a.riNote}</div>` : ''}</div>`;
}

// ── Canada: bilingual Nutrition Facts table and the "High in" symbol (37k) ──
// Food and Drug Regulations B.01.401 as CFIA's Industry Labelling Tool sets it out (nutrition facts table, rounding
// rules; Health Canada Table of Daily Values, 2022): the standard bilingual format, English then French. Carbohydrate
// is total (fibre in it). % DV to the nearest 1 % of the declared amount; saturated + trans share one % DV.
// Front of package (Health Canada guide, Table 4.1): "High in" when saturated fat (against the 20 g sat + trans DV),
// sugars or sodium reach 15 % DV per serving, 10 % for a serving of 30 g or less. Main dishes (30 %) and the
// exemptions are not modelled: the hint says to check them.
const FL_NL_CA_DV = { fat: 75, satTrans: 20, fiber: 28, sugar: 100, sodium: 2300, potassium: 3400, calcium: 1300, iron: 18 };
function _nlCaRound(kind, v) {
  if (!(v > 0)) return 0;
  const st = (x, s) => +(Math.round(x / s + 1e-9) * s).toFixed(2);
  switch (kind) {
    case 'cal':   return v < 5 ? st(v, 1) : v <= 50 ? st(v, 5) : st(v, 10);
    case 'fat':   return v < 0.5 ? st(v, 0.1) : v <= 5 ? st(v, 0.5) : st(v, 1);
    case 'chol':  return v < 2 ? 0 : st(v, 5);
    case 'sodium': return v < 5 ? st(v, 1) : v <= 140 ? st(v, 5) : st(v, 10);
    case 'gram':  return v < 0.5 ? 0 : st(v, 1);
    case 'prot':  return v < 0.5 ? st(v, 0.1) : st(v, 1);
    case 'min':   return v < 5 ? 0 : v < 50 ? st(v, 10) : v < 250 ? st(v, 25) : st(v, 50);
    case 'iron':  return v < 0.05 ? 0 : v < 0.5 ? st(v, 0.1) : v < 2.5 ? st(v, 0.25) : st(v, 0.5);
  }
  return v;
}
//   → { per: 'Per 2/3 cup (55 g)', pour: 'pour 2/3 tasse (55 g)', calories, rows: [{ key, en, fr, unit, text, pct, indent, bold }],
//       satTransPct, high: ['sat', 'sugar', 'sodium'] subset, highPct: 15 | 10 }
function flNlCa(f, calc) {
  const c = calc || flNlCompute(f), st = _nlSettings(f), sv = flNlServing(f), p = c.per100 || {};
  const m = (k) => (p[k] || 0) * sv.g / 100;
  const amt = Math.round(sv.amount * (sv.amount < 10 ? 10 : 1)) / (sv.amount < 10 ? 10 : 1);
  const metric = `${_nlNum(amt)} ${sv.unit === 'mL' ? 'mL' : 'g'}`;
  const R = { fat: _nlCaRound('fat', m('fat')), sat: _nlCaRound('fat', m('sat_fat')), trans: _nlCaRound('fat', m('trans_fat')), carb: _nlCaRound('gram', m('carb')),
    fiber: _nlCaRound('gram', m('fiber')), sugar: _nlCaRound('gram', m('sugar')), protein: _nlCaRound('prot', m('protein')), chol: _nlCaRound('chol', m('cholesterol')),
    sodium: _nlCaRound('sodium', m('sodium')), potassium: _nlCaRound('min', m('potassium')), calcium: _nlCaRound('min', m('calcium')), iron: _nlCaRound('iron', m('iron')) };
  const pct = (v, dv) => Math.round(v / dv * 100 + 1e-9);
  const raws = { sat_fat: m('sat_fat'), trans_fat: m('trans_fat'), cholesterol: m('cholesterol') };
  const g = (v) => _nlNum(v) + ' g', mg = (v) => String(+v.toFixed(2)) + ' mg';
  const rows = [
    { key: 'fat', en: flMsg('ui.nl.lbl.fat', null, "Fat"), fr: 'Lipides', text: g(R.fat), pct: pct(R.fat, FL_NL_CA_DV.fat), bold: true },
    { key: 'sat_fat', en: flMsg('ui.nl.ca.sat_fat', null, "Saturated"), fr: 'saturés', text: g(R.sat), indent: 1 },
    { key: 'trans_fat', en: flMsg('ui.nl.ca.trans_fat', null, "+ Trans"), fr: 'trans', text: g(R.trans), indent: 1 },
    { key: 'carb', en: flMsg('ui.nl.ca.carb', null, "Carbohydrate"), fr: 'Glucides', text: g(R.carb), bold: true },
    { key: 'fiber', en: flMsg('ui.nl.ca.fiber', null, "Fibre"), fr: 'Fibres', text: g(R.fiber), pct: pct(R.fiber, FL_NL_CA_DV.fiber), indent: 1 },
    { key: 'sugar', en: flMsg('ui.nl.ca.sugar', null, "Sugars"), fr: 'Sucres', text: g(R.sugar), pct: pct(R.sugar, FL_NL_CA_DV.sugar), indent: 1 },
    { key: 'protein', en: flMsg('ui.nl.ca.protein', null, "Protein"), fr: 'Protéines', text: g(R.protein), bold: true },
    { key: 'cholesterol', en: flMsg('ui.nl.nut.cholesterol', null, "Cholesterol"), fr: 'Cholestérol', text: mg(R.chol), bold: true },
    { key: 'sodium', en: flMsg('ui.nl.nut.sodium', null, "Sodium"), fr: '', text: mg(R.sodium), pct: pct(R.sodium, FL_NL_CA_DV.sodium), bold: true, rule: true },
    { key: 'potassium', en: flMsg('ui.nl.nut.potassium', null, "Potassium"), fr: '', text: mg(R.potassium), pct: pct(R.potassium, FL_NL_CA_DV.potassium) },
    { key: 'calcium', en: flMsg('ui.nl.nut.calcium', null, "Calcium"), fr: '', text: mg(R.calcium), pct: pct(R.calcium, FL_NL_CA_DV.calcium) },
    { key: 'iron', en: flMsg('ui.nl.nut.iron', null, "Iron"), fr: 'Fer', text: mg(R.iron), pct: pct(R.iron, FL_NL_CA_DV.iron) },
  ];
  // Front of package: the amounts before rounding (the guide sets no rounding for the thresholds), per serving.
  const highPct = sv.g <= 30 ? 10 : 15;
  const high = [['sat', m('sat_fat') / FL_NL_CA_DV.satTrans], ['sugar', m('sugar') / FL_NL_CA_DV.sugar], ['sodium', m('sodium') / FL_NL_CA_DV.sodium]]
    .filter(([, r]) => r * 100 >= highPct).map(([k]) => k);
  return { per: `${flMsg('ui.nl.ca.per_pre', null, "每 ")}${st.household ? `${st.household} (${metric})` : metric}`, pour: `pour ${st.household ? `${st.householdFr || st.household} (${metric})` : metric}`, frMissing: !!st.household && !st.householdFr,
    calories: _nlCaRound('cal', m('energy')), caloriesRaw: m('energy'), rows: rows.map(r => ({ ...r, raw: r.key in raws ? raws[r.key] : m(r.key), unit: /mg$/.test(r.text) ? 'mg' : 'g' })), satTransPct: pct(R.sat + R.trans, FL_NL_CA_DV.satTrans), high, highPct };
}
function flNlCaPanelHtml(f, calc) {
  const a = flNlCa(f, calc);
  const row = (r) => {
    const sp = (t) => t.replace(' ', '\u00a0'), name = `<span class="${r.bold ? 'nl-c-b' : ''}">${r.en}${r.fr ? ` / ${r.fr}` : ''}</span> ${sp(r.text)}`;
    if (r.key === 'sat_fat') return `<div class="nl-c-row nl-c-in nl-c-st"><span class="nl-c-n">${name}<br>${`<span>${a.rows[2].en} / ${a.rows[2].fr}</span> ${sp(a.rows[2].text)}`}</span><b>${a.satTransPct}\u00a0%</b></div>`;
    if (r.key === 'trans_fat') return '';
    return `<div class="nl-c-row${r.indent ? ' nl-c-in' : ''}${r.rule ? ' nl-c-rule' : ''}"><span class="nl-c-n">${name}</span>${r.pct != null ? `<b>${r.pct}\u00a0%</b>` : ''}</div>`;
  };
  const fop = a.high.length ? `<div class="nl-hi" id="nl-hi"><div class="nl-hi-h">${flMsg('ui.nl.ca.high', null, "High in<br>Élevé en")}</div>${a.high.map(k => `<div class="nl-hi-b">${{ sat: flMsg('ui.nl.ca.high_sat', null, "Sat fat<br>Gras sat."), sugar: flMsg('ui.nl.ca.high_sugar', null, "Sugars<br>Sucres"), sodium: flMsg('ui.nl.nut.sodium', null, "Sodium") }[k]}</div>`).join('')}<div class="nl-hi-f">Health Canada<br>Santé Canada</div></div>` : '';
  return `<div class="nl-pack" id="nl-pack"><div class="nl-panel nl-ca" id="nl-panel" translate="no">
    <div class="nl-c-t">${flMsg('ui.audit.value.nutrition_facts', null, "Nutrition Facts")}<br>Valeur nutritive</div>
    <div class="nl-c-s">${esc(a.per)}<br>${esc(a.pour)}</div>
    <div class="nl-c-cal"><span><b>${flMsg('ui.nl.nut.energy', null, "Calories")}</b> ${a.calories}</span><span class="nl-c-dv">${flMsg('ui.nl.ca.dv', null, "% Daily Value*")}<br>% valeur quotidienne*</span></div>
    ${a.rows.map(row).join('')}
    <div class="nl-c-foot">${flMsg('ui.nl.ca.foot', null, "*5% or less is <b>a little</b>, 15% or more is <b>a lot</b>")}<br>*5\u00a0% ou moins c’est <b>peu</b>, 15\u00a0% ou plus c’est <b>beaucoup</b></div>
  </div>${fop}</div>`;
}

// ── Cost per serving (project 20, 1.16.20 11a) ──────────────
// What one serving and one container cost to make, from the formula's ingredient cost per kg (computeFormulationCost,
// the number the Composition tab totals), the serving's weight and the cooking yield: a kilogram sold took 1 ÷ yield
// kilograms of mix. Ingredients only: no packaging, labor or overhead. With a target sell price on the Pricing &
// Margin panel, the same per serving, and the margin. Money is in the viewer's display currency (the MCP server: the price's
// currency when one is set).
//   → { ok, currency, perKgMixed, perKgSold, perServing, perContainer, servings, unpriced: [names],
//       price: { perKg, perServing, perContainer, profitServing, marginPct } | null } ; ok false: why
const FL_NL_MAIN = ['energy', 'fat', 'carb', 'protein', 'sodium'];
function flNlCost(f) {
  const out = { ok: false, why: 'nocost', unpriced: [], price: null };
  if (!f || typeof computeFormulationCost !== 'function' || (typeof flCostHidden === 'function' && flCostHidden())) return out;   // 0267: no cost, price or margin for a Viewer with cost hidden
  const pr = (f.pricing && typeof f.pricing === 'object') ? f.pricing : {};
  const target0 = parseFloat(pr.targetPrice);
  const hasPrice = Number.isFinite(target0) && target0 > 0;
  // In the app the card follows the viewer's display currency, the price converted to it (Jun, 17 Nov, 11j: it stayed
  // in the price's USD whatever Settings said). No viewer (the MCP server) or no rate: the price's own currency.
  let c = null, ccy = hasPrice && pr.currency ? pr.currency : undefined, target = target0;
  const disp = typeof window !== 'undefined' && typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : null;
  if (ccy && disp && disp !== ccy) {
    const conv = typeof convertCurrencySync === 'function' ? convertCurrencySync(target0, ccy, disp) : null;
    if (Number.isFinite(conv) && conv > 0) { ccy = disp; target = conv; }
  }
  try { c = computeFormulationCost(f, ccy, 'kg'); } catch (_) { c = null; }
  if (!c || !Number.isFinite(c.perKg) || !(c.perKg > 0)) return out;
  const st = _nlSettings(f), sv = flNlServing(f), y = st.yield || 100, n = flNlServingsCount(f);
  out.ok = true; delete out.why;
  out.currency = c.currency;
  out.perKgMixed = c.perKg;
  out.perKgSold = c.perKg * 100 / y;
  out.perServing = out.perKgSold * sv.g / 1000;
  out.servings = n;
  // Packaging: in the card's currency, added to the container; a serving's share is the container ÷ servings.
  out.pack = null; out.packIdle = false;
  if (st.pack) {
    const conv = st.pack.currency === c.currency ? st.pack.value : (typeof convertCurrencySync === 'function' ? convertCurrencySync(st.pack.value, st.pack.currency, c.currency) : null);
    if (n > 0 && Number.isFinite(conv)) out.pack = conv; else out.packIdle = true;   // no servings per container (or no rate): not counted
  }
  out.perServingPacked = out.pack ? out.perServing + out.pack / n : null;
  // Labor: per batch of mix, so a serving's share is labor ÷ batch kg × the kg of mix a serving took. Overhead: a
  // percent on top of ingredients, packaging and labor (1.16.20 11d).
  const k1 = 100 / y * sv.g / 1000;
  out.labor = null; out.laborIdle = false; out.laborServing = 0;
  if (st.labor) {
    const conv = st.labor.currency === c.currency ? st.labor.value : (typeof convertCurrencySync === 'function' ? convertCurrencySync(st.labor.value, st.labor.currency, c.currency) : null);
    if (st.batch && Number.isFinite(conv) && Number.isFinite(conv / st.batch * k1)) { out.labor = conv; out.laborServing = conv / st.batch * k1; } else out.laborIdle = true;
  }
  const before = out.perServing + (out.pack ? out.pack / n : 0) + out.laborServing;
  out.overheadPct = st.overhead; out.overheadServing = st.overhead ? before * st.overhead / 100 : 0;
  out.perServingFull = before + out.overheadServing;   // everything counted: what the tiles, the margin and the goal use
  out.perContainer = n > 0 ? out.perServingFull * n : null;
  out.basis = ['ingredients', out.pack ? 'packaging' : '', out.labor ? 'labor' : '', st.overhead ? 'overhead' : ''].filter(Boolean);
  // Where a serving's cost goes (1.16.20 11c): each priced row's share, largest first, the pack's share last in the list of
  // its size. A row's contribution is per kg of mix, so it scales the same way the total does.
  const parts = [];
  (c.breakdown || []).forEach(b => {
    const v = (b && Number.isFinite(b.contribution) ? b.contribution : 0) * k1;
    const name = b && ((b.ingredient && b.ingredient.name) || (b.subFormula && b.subFormula.name)) || '';
    if (v > 0 && name) { const hit = parts.find(p => p.name === name && p.kind === 'row'); if (hit) hit.perServing += v; else parts.push({ name, perServing: v, kind: 'row' }); }
  });
  if (out.pack) parts.push({ name: flMsg('ui.nl.cost.packaging', null, "Packaging"), perServing: out.pack / n, kind: 'pack' });
  if (out.labor) parts.push({ name: flMsg('ui.nl.cost.labor', null, "Labor"), perServing: out.laborServing, kind: 'labor' });
  if (out.overheadServing > 0) parts.push({ name: flMsg('ui.nl.cost.overhead', null, "Overhead"), perServing: out.overheadServing, kind: 'over' });
  const whole = parts.reduce((a, p) => a + p.perServing, 0);
  parts.forEach(p => { p.share = whole > 0 ? p.perServing / whole * 100 : 0; });
  out.parts = parts.sort((a, b) => b.perServing - a.perServing);
  out.unpriced = (c.missing || []).map(m => (m && ((m.ingredient && m.ingredient.name) || (m.subFormula && m.subFormula.name) || m.reason)) || '').filter(Boolean);
  if (hasPrice) {
    const basis = pr.basisUnit || 'kg';
    const perKg = basis === 'kg' ? target : (typeof convertPricePerBasis === 'function' ? convertPricePerBasis(target, basis, 'kg', sv.density || (typeof _rolledUpDensity === 'function' ? _rolledUpDensity(f) : null), pr.fill) : null);
    if (Number.isFinite(perKg) && perKg > 0) {
      const ps = perKg * sv.g / 1000, cs = out.perServingFull;   // with packaging, labor and overhead
      out.price = { perKg, perServing: ps, perContainer: n > 0 ? ps * n : null, profitServing: ps - cs, marginPct: (ps - cs) / ps * 100 };
      // The margin goal (1.16.20 11c): the most a serving may cost to keep it, and how far the serving is from that.
      if (st.goal) { const cap = ps * (1 - st.goal / 100); out.goal = { pct: st.goal, costCap: cap, gap: cs - cap, met: cs <= cap + 1e-12 }; }
    }
  }
  return out;
}
// Small amounts keep their cents: a serving often costs under a dollar ("$0.2351" reads better than "$0.24" when
// the next line multiplies it by twelve).
function _nlMoney(v, ccy) {
  if (!Number.isFinite(v)) return '—';
  if (v < 0) return '−' + _nlMoney(-v, ccy);   // the sign before the symbol: −$0.17, not $-0.17
  if (typeof formatMoney !== 'function') return (Math.abs(v) < 1 ? v.toFixed(4) : v.toFixed(2)) + ' ' + (ccy || '');
  if (Math.abs(v) >= 1 || v === 0) return formatMoney(v, ccy);
  const whole = formatMoney(1, ccy), digits = +v.toPrecision(3);
  return whole.replace(/1([.,]0+)?/, String(digits));
}
const _nlList = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
// The cost as lines of text, for the print and for the MCP tool's reader: [[label, value], …]; [] with no cost.
function flNlCostLines(f) {
  const k = flNlCost(f);
  if (!k.ok) return [];
  const sv = flNlServing(f), st = _nlSettings(f), m = v => _nlMoney(v, k.currency);
  const more = k.basis.length > 1;
  const out = [[flMsg('ui.nl.cost.per_serving', { p0: _nlNum(sv.amount), p1: sv.unit, p2: more ? flMsg('ui.nl.cost.ing_suf', null, ", ingredients") : '' }, "Cost per serving ({{p0}} {{p1}}){{p2}}"), m(k.perServing)]];
  if (k.pack) out.push([flMsg('ui.nl.cost.pack_per', null, "Packaging per container"), m(k.pack)]);
  if (k.labor) out.push([flMsg('ui.nl.cost.labor_batch', { p0: _nlNum(st.batch) }, "Labor per batch ({{p0}} kg)"), m(k.labor)], [flMsg('ui.nl.cost.labor_serving', null, "Labor per serving"), m(k.laborServing)]);
  if (k.overheadPct) out.push([flMsg('ui.nl.cost.over_serving', { p0: _nlNum(k.overheadPct) }, "Overhead {{p0}}% per serving"), m(k.overheadServing)]);
  if (more) out.push([flMsg('ui.nl.cost.per_serving_with', { p0: _nlList(k.basis.slice(1)) }, "Cost per serving with {{p0}}"), m(k.perServingFull)]);
  if (k.perContainer != null) out.push([flMsg('ui.nl.cost.per_container', { p0: st.servings }, "Cost per container ({{p0}} servings)"), m(k.perContainer)]);
  out.push([`${flMsg('ui.nl.cost.per_kg', null, "Cost per kg")}${st.yield ? flMsg('ui.nl.cost.as_sold', { p0: _nlNum(st.yield) }, "as sold ({{p0}}% yield)") : ''}`, m(k.perKgSold)]);
  if (k.price) {
    out.push([flMsg('ui.nl.cost.price_serving', null, "Sell price per serving"), m(k.price.perServing)]);
    if (k.price.perContainer != null) out.push([flMsg('ui.nl.cost.price_container', null, "Sell price per container"), m(k.price.perContainer)]);
    out.push([flMsg('ui.nl.cost.margin', null, "Margin"), `${+k.price.marginPct.toFixed(1)}%`]);
    if (k.goal) out.push([flMsg('ui.nl.cost.goal_val', { p0: _nlNum(k.goal.pct) }, "Margin goal {{p0}}%"), flMsg('ui.nl.cost.gap', { p0: m(Math.abs(k.goal.gap)), p1: k.goal.met ? flMsg('ui.nl.cost.under', null, "under") : flMsg('ui.nl.cost.over', null, "over") }, "{{p0}} {{p1}} per serving")]);
  }
  if (k.unpriced.length) out.push([flMsg('ui.nl.cost.unpriced', null, "Rows with no price (counted as 0)"), k.unpriced.slice(0, 12).join(', ')]);
  return out;
}
function _nlCostCardHtml(f) {
  if ((typeof flCostHidden === 'function' && flCostHidden())) return '';   // 0267
  const k = flNlCost(f);
  if (!k.ok) return `<div class="card">
        <div class="card-header"><h2>${flMsg('ui.col.cost', null, "Cost")}</h2></div>
        <div class="card-body"><div class="nl-dim" data-tip="${flMsg('ui.nl.cost.no_price_tip', null, "Set a price on the ingredients (Ingredient › Cost & Pricing), then the cost per serving shows here.")}">${flMsg('ui.nl.cost.no_price', null, "No ingredient prices yet.")}</div></div>
      </div>`;
  const sv = flNlServing(f), st = _nlSettings(f), m = v => esc(_nlMoney(v, k.currency)), id = esc(f.id), p = k.price;
  const one = k.perServingFull, extras = k.basis.slice(1);
  // Three numbers first, the working behind them under it (Jun, 17 Nov: "pretty and organized", not deep).
  const tile = (label, val, sub, cls) => `<div class="nl-tile${cls ? ' ' + cls : ''}"><div class="nl-tile-l">${label}</div><div class="nl-tile-v">${val}</div><div class="nl-tile-s">${sub}</div></div>`;
  const tiles = [
    tile(flMsg('ui.nl.cost.tile_serving', null, "Per serving"), m(one), `${esc(_nlNum(sv.amount))} ${sv.unit}${extras.length > 1 ? flMsg('ui.nl.cost.all_in', null, " · all in") : extras.length ? ' · ' + flMsg('ui.nl.cost.with_pre', null, "with ") + esc(extras[0]) : ''}`),
    k.perContainer != null ? tile(flMsg('ui.nl.cost.tile_container', null, "Per container"), m(k.perContainer), flMsg('ui.nl.cost.n_servings', { p0: esc(st.servings) }, "{{p0}} servings")) : tile('Per container', '—', flMsg('ui.nl.cost.set_servings', null, "Set Servings per container"), 'off'),
    p ? tile(flMsg('ui.nl.cost.margin', null, "Margin"), `${esc(String(+p.marginPct.toFixed(1)))}%`, flMsg('ui.nl.cost.profit_serving', { p0: esc(_nlMoney(p.profitServing, k.currency)) }, "{{p0}} per serving"), p.marginPct >= 0 ? 'good' : 'bad')
      : tile(flMsg('ui.nl.cost.margin', null, "Margin"), '—', flMsg('ui.nl.cost.add_price', null, "Add a sell price in Pricing &amp; Margin"), 'off'),
  ].join('');
  const kv = (label, val, tip) => `<div class="nl-kv-l"${tip ? ` data-tip="${esc(tip)}"` : ''}>${label}</div><div class="nl-kv-v">${val}</div>`;
  const goalState = !st.goal ? '' : !p ? `<span class="nl-chip off">${flMsg('ui.nl.cost.need_price', null, "needs a sell price")}</span>`
    : `<span class="nl-chip ${k.goal.met ? 'good' : 'bad'}" data-tip="${esc(flMsg('ui.nl.cost.goal_tip', { p0: _nlNum(st.goal), p1: _nlMoney(k.goal.costCap, k.currency), p2: _nlMoney(one, k.currency) }, "To keep {{p0}}%, a serving may cost up to {{p1}}. It costs {{p2}}."))}">${esc(_nlMoney(Math.abs(k.goal.gap), k.currency))} ${k.goal.met ? flMsg('ui.nl.cost.under', null, "under") : flMsg('ui.nl.cost.over', null, "over")}</span>`;
  const grid = [
    kv(flMsg('ui.nl.cost.ing_serving', null, "Ingredients per serving"), `<strong>${m(k.perServing)}</strong>`),
    kv(`<label for="nl-pack-in">${flMsg('ui.nl.cost.pack_per', null, "Packaging per container")}</label>`, `<span class="nl-kv-in"><input id="nl-pack-in" type="number" min="0" step="any" value="${st.pack ? esc(String(st.pack.currency === k.currency ? st.pack.value : +(+k.pack || st.pack.value).toFixed(4))) : ''}" placeholder="0" onchange="flNlSet('${id}','pack',this.value)"><em>${esc(k.currency)}</em></span>`),
    kv(`<label for="nl-labor-in" data-tip="${flMsg('ui.nl.cost.labor_tip', null, "What one batch costs in wages.")}">${flMsg('ui.nl.cost.labor_batch_lbl', null, "Labor per batch")}</label>`, `<span class="nl-kv-in"><input id="nl-labor-in" type="number" min="0" step="any" value="${st.labor ? esc(String(st.labor.currency === k.currency ? st.labor.value : +(+k.labor || st.labor.value).toFixed(4))) : ''}" placeholder="0" onchange="flNlSet('${id}','labor',this.value)"><em>${esc(k.currency)}</em></span>`),
    kv(`<label for="nl-batch-in" data-tip="${flMsg('ui.nl.cost.batch_tip', null, "The weight of mix one batch makes.")}">${flMsg('ui.nl.cost.batch_size', null, "Batch size")}</label>`, `<span class="nl-kv-in"><input id="nl-batch-in" type="number" min="0" step="any" value="${st.batch != null ? esc(String(st.batch)) : ''}" placeholder="0" onchange="flNlSet('${id}','batch',this.value)"><em>kg</em></span>`),
    kv(`<label for="nl-over-in" data-tip="${flMsg('ui.nl.cost.over_tip', null, "Rent, energy and the rest, as a percent on top of ingredients, packaging and labor.")}">${flMsg('ui.nl.cost.overhead', null, "Overhead")}</label>`, `<span class="nl-kv-in"><input id="nl-over-in" type="number" min="0" max="${FL_NL_OVERHEAD_MAX}" step="any" value="${st.overhead != null ? esc(String(st.overhead)) : ''}" placeholder="0" onchange="flNlSet('${id}','overhead',this.value)"><em>%</em></span>`),
    kv(flMsg('ui.nl.cost.labor_over_serving', null, "Labor and overhead per serving"), k.labor || k.overheadPct ? `<strong>${m(k.laborServing + k.overheadServing)}</strong>` : '<span class="nl-dim">—</span>'),
    kv(`${flMsg('ui.nl.cost.per_kg', null, "Cost per kg").replace('Cost ', '')}${st.yield ? flMsg('ui.nl.cost.as_sold_short', null, " as sold") : ''}`, `<strong>${m(k.perKgSold)}</strong>`, st.yield ? flMsg('ui.nl.cost.as_mixed', { p0: _nlMoney(k.perKgMixed, k.currency), p1: _nlNum(st.yield) }, "As mixed: {{p0}} / kg, at {{p1}}% yield.") : ''),
    kv(flMsg('ui.nl.cost.price_serving', null, "Sell price per serving"), p ? `<strong>${m(p.perServing)}</strong>` : '<span class="nl-dim">—</span>', p && p.perContainer != null ? flMsg('ui.nl.cost.price_per_container', { p0: _nlMoney(p.perContainer, k.currency) }, "{{p0}} per container.") : ''),
    kv(`<label for="nl-goal-in" data-tip="${flMsg('ui.nl.cost.goal_tip2', null, "The margin you want to keep. The chip says how far a serving’s cost is from it.")}">${flMsg('ui.nl.cost.goal_lbl', null, "Margin goal")}</label>`, `<span class="nl-kv-in"><input id="nl-goal-in" type="number" min="1" max="99" step="any" value="${st.goal != null ? esc(String(st.goal)) : ''}" placeholder="60" onchange="flNlSet('${id}','goal',this.value)"><em>%</em></span>`),
    kv(flMsg('ui.nl.cost.vs_goal', null, "Against the goal"), goalState || '<span class="nl-dim">—</span>'),
  ].join('');
  const idle = (k.packIdle ? `<div class="nl-note warn">${flMsg('ui.nl.cost.pack_idle', null, "Packaging needs Servings per container. Not counted.")}</div>` : '')
    + (k.laborIdle ? `<div class="nl-note warn">${flMsg('ui.nl.cost.labor_idle', null, "Labor needs a batch size. Not counted.")}</div>` : '');
  const warn = k.unpriced.length ? `<div class="nl-note warn" data-tip="${esc(k.unpriced.slice(0, 12).join(', '))}">${k.unpriced.length} ${k.unpriced.length === 1 ? flMsg('ui.nl.cost.row_has', null, "row has") : flMsg('ui.nl.cost.rows_have', null, "rows have")} ${flMsg('ui.nl.cost.no_price_tail', null, "no price. Counted as 0.")}</div>` : '';
  // Where it goes: the six largest, the rest as one line.
  const TOP = 6, parts = k.parts || [], head = parts.slice(0, TOP), rest = parts.slice(TOP);
  const most = head.length ? head[0].perServing : 0;
  const bar = (name, v, share, kind, tip) => `<div class="nl-bar-n"${tip ? ` data-tip="${esc(tip)}"` : ' data-tip-cropped data-tip="' + esc(name) + '"'}>${esc(name)}</div><div class="nl-bar-t"><span class="nl-bar-f${kind === 'pack' || kind === 'labor' || kind === 'over' ? ' pack' : kind === 'rest' ? ' rest' : ''}" style="width:${Math.max(2, Math.round(v / (most || 1) * 100))}%"></span></div><div class="nl-bar-v">${m(v)}</div><div class="nl-bar-p">${esc(String(share >= 10 ? Math.round(share) : +share.toFixed(1)))}%</div>`;
  const bars = head.map(x => bar(x.name, x.perServing, x.share, x.kind)).join('')
    + (rest.length ? bar(flMsg('ui.nl.cost.more', { p0: rest.length }, "{{p0}} more"), rest.reduce((a, x) => a + x.perServing, 0), rest.reduce((a, x) => a + x.share, 0), 'rest', rest.map(x => `${x.name} ${_nlMoney(x.perServing, k.currency)}`).join(', ')) : '');
  return `<div class="card nl-costcard">
        <div class="card-header"><h2>${flMsg('ui.col.cost', null, "Cost")}</h2><span id="nl-cost-saved" class="fl-saved-tick" role="status"></span></div>
        <div class="card-body">
          <div class="nl-tiles">${tiles}</div>
          <div class="nl-kv">${grid}</div>
          ${warn}${idle}
          <div class="nl-dim nl-hint" data-tip="From each ingredient’s price and the amounts in the Composition tab${extras.length ? `, ${flMsg('ui.nl.cost.plus_typed', { p0: _nlList(extras) }, "plus the {{p0}} you typed")}` : ''}.${p ? '' :  flMsg('ui.nl.cost.set_target_tip', null, " Set a target sell price on the Composition tab’s Pricing & Margin panel to see the margin per serving.")}">${extras.length ? esc(_nlList(k.basis).replace(/^i/, 'I')) + '.' : flMsg('ui.nl.cost.ing_only', null, "Ingredients only.")}</div>
        </div>
      </div>
      ${parts.length > 1 ? `<div class="card">
        <div class="card-header"><h2>${flMsg('ui.nl.cost.where', null, "Where a serving’s cost goes")}</h2></div>
        <div class="card-body"><div class="nl-bars">${bars}</div></div>
      </div>` : ''}`;
}

// ── Ingredient statement and Contains ───────────────────────
// Leaves in descending order by weight; those at 2 % or less may follow "Contains 2% or less of".
// The formula's leaves, heaviest first: [{ name (label_name when set), w, allergens }]
function _nlStatementItems(f) {
  const leaves = (typeof _flattenComposition === 'function') ? _flattenComposition(f).rows : [];
  const by = new Map();
  leaves.forEach(r => { if (r.ingredientId && r._weight > 0) by.set(r.ingredientId, (by.get(r.ingredientId) || 0) + r._weight); });
  return [...by.entries()].map(([id, w]) => {
    const ing = (db.ingredients || []).find(i => i.id === id);
    if (!ing) return null;
    const cf = (ing.customFields || []).find(c => c && /^label[ _]?name$/i.test(String(c.name || '').trim()) && String(c.value || '').trim());
    // Canada's French list (12 Dec): a label_name_fr custom field, as label_name gives the English one.
    const fr = (ing.customFields || []).find(c => c && /^label[ _]?name[ _]?fr$/i.test(String(c.name || '').trim()) && String(c.value || '').trim());
    return { id, name: cf ? String(cf.value).trim() : (ing.name || ''), nameFr: fr ? String(fr.value).trim() : '', w, allergens: Array.isArray(ing.allergens) ? ing.allergens : [] };
  }).filter(x => x && x.name).sort((a, b) => b.w - a.w);
}

// ── EU ingredient list: allergens emphasised (Regulation (EU) No 1169/2011, Art. 21 and Annex II; 62c) ──
// The app's allergen chip → the word the list must show, and the words in an ingredient's own name that already say
// it. A name that says it gets that word emphasised ("WHEAT flour"); one that doesn't gets it added ("whey protein
// (MILK)"). On the page the emphasis is bold; in copied text, capitals. Latex is not a food allergen.
const FL_NL_EU_ALLERGENS = {
  celery: ['celery', /celery|celeriac/i], eggs: ['egg', /eggs?/i], fish: ['fish', /fish/i],
  gluten: ['gluten', /wheat|rye|barley|oats?|spelt|kamut|gluten/i], wheat: ['wheat', /wheat|spelt|durum/i],
  lupin: ['lupin', /lupine?s?/i], milk: ['milk', /milk/i], molluscs: ['molluscs', /mollusc?ks?|oysters?|mussels?|squid|clams?|octopus/i],
  mustard: ['mustard', /mustard/i], peanuts: ['peanuts', /peanuts?/i], sesame: ['sesame', /sesame/i],
  shellfish: ['crustaceans', /crustaceans?|shrimps?|prawns?|crabs?|lobsters?|crayfish/i], soy: ['soya', /soya|soybeans?|soy/i],
  sulfites: ['sulphites', /sulphites?|sulfites?|sul(?:ph|f)ur dioxide|(?:meta)?bisul(?:ph|f)ite/i],
  'tree-nuts': ['nuts', /almonds?|hazelnuts?|walnuts?|cashews?|pecans?|pistachios?|macadamias?|brazil nuts?|nuts?/i],
};
// Australia / New Zealand (37i, Standard 1.2.3, PEAL): the same list with the allergens in bold, under their PEAL
// names, without celery and mustard (not declared there); the panel adds a "Contains:" summary.
const FL_NL_ANZ_ALLERGEN_NAMES = { eggs: 'egg', peanuts: 'peanut', shellfish: 'crustacean', soy: 'soy', molluscs: 'mollusc', 'tree-nuts': 'tree nut' };
//   → { html, text, allergens: [words], count }: every ingredient in descending order by weight.
const FL_NL_CA_ALLERGEN_NAMES = { eggs: 'egg', peanuts: 'peanut', shellfish: 'crustacean', soy: 'soy', molluscs: 'mollusc', 'tree-nuts': 'tree nut', sulfites: 'sulphites', sesame: 'sesame', milk: 'milk', fish: 'fish', wheat: 'wheat', mustard: 'mustard', gluten: 'gluten' };
// The tree nut by its kind (dogfood 12 Dec: a bar with almonds read "Contains: Milk, Tree Nuts, Peanuts"). The US
// (FALCPA), Australia / New Zealand (PEAL) and Canada name the nut, not the group. Read from the ingredient's label
// name; one whose name doesn't say the kind keeps the group word and is listed in `unknown`, so the tab can ask.
// [words, US, ANZ / Canada English, Canada French]
const FL_NL_NUTS = [
  [/almonds?/i, 'Almonds', 'almond', 'amande'], [/hazelnuts?|filberts?/i, 'Hazelnuts', 'hazelnut', 'noisette'],
  [/walnuts?/i, 'Walnuts', 'walnut', 'noix'], [/cashews?/i, 'Cashews', 'cashew', 'noix de cajou'], [/pecans?/i, 'Pecans', 'pecan', 'pacane'],
  [/pistachios?/i, 'Pistachios', 'pistachio', 'pistache'], [/macadamias?/i, 'Macadamia nuts', 'macadamia', 'noix de macadamia'],
  [/brazil nuts?/i, 'Brazil nuts', 'brazil nut', 'noix du Brésil'], [/pine nuts?/i, 'Pine nuts', 'pine nut', 'pignon'],
  [/coconuts?/i, 'Coconut', 'coconut', 'noix de coco'],
];
// The nuts an ingredient name says: [[us, anz, fr], …] in list order.
function _nlNutsIn(name) { return FL_NL_NUTS.filter(n => new RegExp('\\b(?:' + n[0].source + ')\\b', 'i').test(String(name || ''))).map(n => n.slice(1)); }
// → { us: ['Almonds'], anz: ['almond'], fr: ['amande'], unknown: ['Nut paste'] } over the formula's tree-nut ingredients.
function flNlTreeNuts(f) {
  const out = { us: [], anz: [], fr: [], unknown: [] };
  _nlStatementItems(f).filter(it => it.allergens.includes('tree-nuts')).forEach(it => {
    const nuts = _nlNutsIn(it.name);
    if (!nuts.length) { out.unknown.push(it.name); return; }
    nuts.forEach(([us, anz, fr]) => { if (!out.us.includes(us)) { out.us.push(us); out.anz.push(anz); out.fr.push(fr); } });
  });
  return out;
}
// The US Contains words, the tree nut by its kind.
function _nlUsContains(f, al) {
  const nuts = al.has('tree-nuts') ? flNlTreeNuts(f) : null;
  return Object.keys(FL_NL_US_ALLERGENS).filter(k => al.has(k)).flatMap(k =>
    k !== 'tree-nuts' ? [FL_NL_US_ALLERGENS[k]] : [...nuts.us, ...(nuts.unknown.length || !nuts.us.length ? [FL_NL_US_ALLERGENS[k]] : [])]);
}
function flNlEuStatement(f, mode) {
  const anz = mode === true || mode === 'anz', ca = mode === 'ca';
  const items = _nlStatementItems(f), found = [];
  const one = (it, mark, safe) => {
    const spans = [], add = [];
    it.allergens.forEach(k => {
      // Own keys only: a stored chip named "constructor" found Object's own and took the tab down (QA, 17 Nov).
      const d0 = typeof k === 'string' && Object.prototype.hasOwnProperty.call(FL_NL_EU_ALLERGENS, k) ? FL_NL_EU_ALLERGENS[k] : null;
      if (!d0 || (anz && (k === 'celery' || k === 'mustard')) || (ca && (k === 'celery' || k === 'lupin'))) return;
      const nm = anz ? FL_NL_ANZ_ALLERGEN_NAMES[k] : ca ? FL_NL_CA_ALLERGEN_NAMES[k] : null, d = nm ? [nm, d0[1]] : d0;
      // PEAL and Canada name the nut ("almond"), when the name says which.
      const nuts = (anz || ca) && k === 'tree-nuts' ? _nlNutsIn(it.name).map(n => n[1]) : [];
      (nuts.length ? nuts : [d[0]]).forEach(w => { if (!found.includes(w)) found.push(w); });
      const m = new RegExp('\\b(?:' + d[1].source + ')\\b', 'i').exec(it.name);
      if (m) { if (!spans.some(x => m.index < x[1] && m.index + m[0].length > x[0])) spans.push([m.index, m.index + m[0].length]); }
      else if (!add.includes(d[0])) add.push(d[0]);
    });
    spans.sort((a, b) => a[0] - b[0]);
    let out = '', at = 0;
    spans.forEach(([a, b]) => { out += safe(it.name.slice(at, a)) + mark(it.name.slice(a, b)); at = b; });
    out += safe(it.name.slice(at));
    return out + (add.length ? ' (' + add.map(mark).join(', ') + ')' : '');
  };
  const list = (mark, safe) => items.map(it => one(it, mark, safe)).join(', ');
  const html = list(w => `<b>${esc(w)}</b>`, esc), text = list(w => w.toUpperCase(), x => x);
  const plain = list(w => w, x => x);   // Canada (37k): no bold in the list, the allergens go in the Contains statement
  return { html: html ? html + '.' : '', text: text ? text + '.' : '', plain: plain ? plain + '.' : '', allergens: found, count: items.length };
}

// Canada's French ingredient list and Contains statement (Jun, 12 Dec: "add the French ingredient list"). Same order and
// allergens as the English one (flNlEuStatement 'ca'). Each name comes from the ingredient's label_name_fr custom field;
// one without it is listed under its English name and counted in `missing`, so the tab can say which to fill. An
// allergen the French name doesn't already say is added in brackets, as in English. French spacing: "Ingrédients :".
const FL_NL_CA_ALLERGEN_FR = { eggs: 'œuf', peanuts: 'arachide', shellfish: 'crustacés', soy: 'soja', molluscs: 'mollusques', 'tree-nuts': 'noix',
  sulfites: 'sulfites', sesame: 'sésame', milk: 'lait', fish: 'poisson', wheat: 'blé', mustard: 'moutarde', gluten: 'gluten' };
const _nlFold = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').toLowerCase();
function flNlCaFrStatement(f) {
  const items = _nlStatementItems(f), found = [], missing = [];
  const parts = items.map(it => {
    const nm = it.nameFr || it.name;
    if (!it.nameFr) missing.push(it.name);
    const add = [];
    it.allergens.forEach(k => {
      if (typeof k !== 'string' || !Object.prototype.hasOwnProperty.call(FL_NL_CA_ALLERGEN_FR, k)) return;
      const nuts = k === 'tree-nuts' ? _nlNutsIn(it.name).map(n => n[2]) : [];
      (nuts.length ? nuts : [FL_NL_CA_ALLERGEN_FR[k]]).forEach(w => {
        if (!found.includes(w)) found.push(w);
        // "œuf" is in "œufs entiers", "lait" in "lait écrémé": the name already says it.
        if (!_nlFold(nm).includes(_nlFold(w)) && !add.includes(w)) add.push(w);
      });
    });
    return nm + (add.length ? ' (' + add.join(', ') + ')' : '');
  });
  const plain = parts.join(', ');
  return { plain: plain ? plain + '.' : '', allergens: found, missing, count: items.length };
}
const FL_NL_FR_COLON = '\u00a0:';   // French puts a space before the colon; non-breaking, so it never starts a line

// An ingredient whose NAME says an allergen its chips don't carry (17 Nov: a shake with whey and soy lecithin read "No
// major US allergens", because neither ingredient had its allergens set). The statement still comes only from the chips;
// this asks the person to check, and the all-clear line is not shown while any remain.
const FL_NL_ALLERGEN_WORDS = {
  milk: /\b(milk|whey|casein(ate)?|lactose|butter(milk)?|cream|cheese|yog(h)?urt|ghee|lactalbumin)\b/i,
  eggs: /\b(eggs?|albumen|ovalbumin|egg yolk)\b/i, fish: /\b(fish|anchov(y|ies)|cod|salmon|tuna)\b/i,
  shellfish: /\b(shrimps?|prawns?|crabs?|lobsters?|crayfish|krill)\b/i,
  'tree-nuts': /\b(almonds?|hazelnuts?|walnuts?|cashews?|pecans?|pistachios?|macadamias?|brazil nuts?|coconut)\b/i,
  peanuts: /\b(peanuts?|groundnuts?|arachis)\b/i, wheat: /\b(wheat|spelt|durum|semolina|farina)\b/i,
  soy: /\b(soy|soya|soybeans?|edamame|tofu)\b/i, sesame: /\b(sesame|tahini)\b/i,
};
function flNlAllergenSuspects(f) {
  return _nlStatementItems(f).map(it => {
    const miss = Object.keys(FL_NL_ALLERGEN_WORDS).filter(k => FL_NL_ALLERGEN_WORDS[k].test(it.name) && !it.allergens.includes(k));
    return miss.length ? { name: it.name, miss: miss.map(k => FL_NL_US_ALLERGENS[k] || k) } : null;
  }).filter(Boolean);
}
function _nlSuspectHtml(f) {
  const sus = flNlAllergenSuspects(f);
  // US, AU/NZ and Canada say which tree nut; a name that doesn't is asked about (EU and UK list it as "nuts").
  const reg = _nlSettings(f).region, nutsAsk = !['eu', 'uk'].includes(reg) ? flNlTreeNuts(f).unknown : [];
  const nutHtml = nutsAsk.length ? `<div class="nl-note warn nl-keep nl-nut-check">${flMsg('ui.nl.allergen.nut_ask', { p0: esc(nutsAsk.join(', ')) }, "Say which tree nut {{p0}}: the Contains line names the nut (almond, cashew). Put it in the ingredient's name or a label_name custom field.")}</div>` : '';
  if (!sus.length) return nutHtml;
  return nutHtml + `<div class="nl-note warn nl-keep nl-allergen-check">${flMsg('ui.nl.allergen.check', { p0: esc(sus.map(x => `${x.name} (${x.miss.join(', ').toLowerCase()}?)`).join(', ')) }, "Check the allergens on {{p0}}. Their names suggest one, but their allergen chips don't have it, so it isn't in the statement. Set it on the ingredient.")}</div>`;
}
function flNlStatement(f) {
  const items = _nlStatementItems(f);
  const major = items.filter(x => x.w > 0.02), minor = items.filter(x => x.w <= 0.02);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  let text = major.map(x => x.name).join(', ');
  if (minor.length) text += (text ? '. ' : '') + (major.length ? flMsg('ui.nl.stmt.minor', null, "Contains 2% or less of: ") : '') + minor.map(x => x.name).join(', ');
  const al = (typeof rollupFormulaAllergens === 'function') ? rollupFormulaAllergens(f) : new Map();
  const contains = _nlUsContains(f, al);
  return { text: text ? cap(text) + '.' : '', contains, count: items.length };
}
function _nlStatementText(f) {
  if (_nlSettings(f).supp) { const p = flNlSuppStatement(f); return (p.text ? p.head + ': ' + p.text : '') + (p.contains.length ? flMsg('ui.nl.stmt.contains', null, "\nCONTAINS: ") + p.contains.join(', ') + '.' : ''); }
  if (_nlSettings(f).region === 'ca') {
    const e = flNlEuStatement(f, 'ca'), fr = flNlCaFrStatement(f);
    return e.plain ? flMsg('ui.nl.stmt.ingredients', null, "Ingredients: ") + e.plain + (e.allergens.length ? flMsg('ui.nl.stmt.contains_mixed', null, "\nContains: ") + e.allergens.join(', ') + '.' : '')
      + '\nIngrédients' + FL_NL_FR_COLON + ' ' + fr.plain + (fr.allergens.length ? '\nContient' + FL_NL_FR_COLON + ' ' + fr.allergens.join(', ') + '.' : '') : '';
  }
  if (_nlSettings(f).region === 'anz') { const e = flNlEuStatement(f, true); return e.text ? flMsg('ui.nl.stmt.ingredients', null, "Ingredients: ") + e.text + (e.allergens.length ? flMsg('ui.nl.stmt.contains_inline', null, " Contains: ") + e.allergens.join(', ') + '.' : '') : ''; }
  if (['eu', 'uk'].includes(_nlSettings(f).region)) { const e = flNlEuStatement(f); return e.text ? flMsg('ui.nl.stmt.ingredients_cap', null, "INGREDIENTS: ") + e.text : ''; }
  const s = flNlStatement(f);
  return (s.text ? flMsg('ui.nl.stmt.ingredients_cap', null, "INGREDIENTS: ") + s.text : '') + (s.contains.length ? flMsg('ui.nl.stmt.contains', null, "\nCONTAINS: ") + s.contains.join(', ') + '.' : '');
}

// ── The panel ───────────────────────────────────────────────
function _nlServingText(st) {
  const g = _nlNum(st.serving || 100) + st.unit;
  return st.household ? `${st.household} (${g})` : g;
}
// Every label sits on the same white mat (.nl-pack, 8 px) on the page, in the PNG and in print. Only UK and Canada had
// one (for the traffic light and High in), so their box had a margin the others didn't (Jun, 12 Dec: "make sure label
// in all regions and layouts share the same margin outside the box"). The Free teaser keeps its bare panel.
function flNlPanelHtml(f, calc, tease) {
  const h = _nlPanelInner(f, calc, tease);
  return tease || /^<div class="nl-pack"/.test(h) ? h : `<div class="nl-pack" id="nl-pack">${h}</div>`;
}
function _nlPanelInner(f, calc, tease) {
  const st = _nlSettings(f);
  if (st.supp) return flNlSuppPanelHtml(f, calc, tease);
  if (st.region === 'eu' && !tease) return flNlEuPanelHtml(f, calc);   // the Free teaser keeps the US panel
  if (st.region === 'uk' && !tease) return `<div class="nl-pack" id="nl-pack">${flNlEuPanelHtml(f, calc)}${flNlUkFopHtml(f, calc)}</div>`;   // one PNG: the table and the traffic light
  if (st.region === 'anz' && !tease) return flNlAnzPanelHtml(f, calc);
  if (st.region === 'ca' && !tease) return flNlCaPanelHtml(f, calc);
  const lines = flNlLines(f, calc);
  const L = Object.fromEntries(lines.map(l => [l.key, l]));
  const X = flNlExtraLines(f, calc);   // the other vitamins and minerals it supplies, after potassium (36q)
  const amt = (l) => `${l.text}${l.tag ? _nlUnit(l) : l.unit}`;
  const pct = (l) => l.pct == null ? '' : `<b>${l.pct}%</b>`;
  const row = (l) => {
    const name = l.italicFirst ? l.label.replace(/^(\S+)/, '<i>$1</i>') : l.label;
    const left = l.includes ? flMsg('ui.nl.panel.includes', { p0: amt(l), p1: name }, "Includes {{p0}} {{p1}}") : `${l.bold ? `<b>${name}</b>` : name} ${amt(l)}`;
    return `<div class="nl-row${l.indent ? ' nl-in' + l.indent : ''}"><span>${left}</span><span>${pct(l)}</span></div>`;
  };
  const sim = flNlSimplified(f, lines), simple = sim.use === 'simplified';
  const shown = (l) => !simple || FL_NL_SIMPLE_CORE.includes(l.key) || !sim.insignificant.includes(l.key);
  const main = lines.filter(l => l.key !== 'energy' && !l.micro && shown(l)).map(row).join('');
  const micro = lines.filter(l => l.micro && shown(l)).concat(X).map(l => `<div class="nl-row"><span>${l.label} ${amt(l)}</span><span>${l.pct}%</span></div>`).join('');
  // Tabular (21 CFR 101.9(d)(11)(iii); 61u): the same lines side by side, for a package without the height. The Free
  // teaser keeps the standard panel.
  if (sim.use === 'tabular' && !tease) {
    const head = '<div class="nl-t-h"><span>' + flMsg('ui.nl.panel.amount_serving', null, "Amount/serving") + '</span><span>' + flMsg('ui.nl.panel.dv_star', null, "% Daily Value*") + '</span></div>';
    const col = (keys) => `<div class="nl-t-col">${head}${lines.filter(l => keys.includes(l.key)).map(row).join('')}</div>`;
    // Each item holds together; the line wraps between them (37b: with the extra vitamins it ran off the label).
    const mic = lines.filter(l => l.micro).concat(X).map(l => `<span class="nl-t-mi">${l.label} ${amt(l)} ${l.pct}%</span>`).join(' &bull; ');
    return `<div class="nl-panel nl-tab" id="nl-panel" translate="no">
    <div class="nl-t-left">
      <div class="nl-title">${flMsg('ui.nl.panel.nf_br', null, "Nutrition<br>Facts")}</div>
      ${st.servings ? `<div class="nl-servings">${flMsg('ui.nl.panel.per_container', { p0: esc(st.servings), p1: st.servings === '1' ? flMsg('ui.nl.panel.serving_one', null, "serving") : flMsg('ui.nl.panel.servings_many', null, "servings") }, "{{p0}} {{p1}} per container")}` : ''}
      <div class="nl-t-serv"><b>${flMsg('ui.nl.panel.serving_size', null, "Serving size")}</b><br><b>${esc(_nlServingText(st))}</b></div>
      <div class="nl-bar nl-bar-m"></div>
      <div class="nl-t-cal"><span><b>${flMsg('ui.nl.nut.energy', null, "Calories")}</b><br>${flMsg('ui.nl.panel.per_serving', null, "per serving")}</span><span class="nl-t-num">${L.energy.text}</span></div>
    </div>
    <div class="nl-t-mid">
      <div class="nl-t-cols">${col(['fat', 'sat_fat', 'trans_fat', 'cholesterol', 'sodium'])}${col(['carb', 'fiber', 'sugar', 'added_sugar', 'protein'])}</div>
      <div class="nl-bar nl-bar-m"></div>
      <div class="nl-t-micro">${mic}</div>
    </div>
    <div class="nl-foot nl-t-foot">${flMsg('ui.nl.panel.dv_foot', null, "* The % Daily Value (DV) tells you how much a nutrient in a serving of food contributes to a daily diet. 2,000 calories a day is used for general nutrition advice.")}</div>
  </div>`;
  }
  // Linear (21 CFR 101.9(j)(13)(ii)(A)(2); 61v): one run of text for a small package, with FDA's abbreviations.
  if (sim.use === 'linear' && !tease) {
    const ab = { sat_fat: flMsg('ui.nl.panel.ab_sat', null, "Sat. Fat"), trans_fat: flMsg('ui.nl.panel.ab_trans', null, "<i>Trans</i> Fat"), cholesterol: flMsg('ui.nl.panel.ab_chol', null, "Cholest."), carb: flMsg('ui.nl.panel.ab_carb', null, "Total Carb."), fiber: flMsg('ui.nl.panel.ab_fiber', null, "Fiber"), vit_d: flMsg('ui.nl.panel.ab_vitd', null, "Vit. D"), potassium: flMsg('ui.nl.panel.ab_potas', null, "Potas.") };
    const dv = (l) => l.pct == null ? '' : ` (${l.pct}% DV)`;
    const item = (l) => l.key === 'added_sugar' ? null
      : l.key === 'sugar' ? flMsg('ui.nl.panel.lin_sugar', { p0: amt(l), p1: amt(L.added_sugar), p2: L.added_sugar.pct }, "Total Sugars {{p0}} (Incl. {{p1}} Added Sugars, {{p2}}% DV)")
      : `${l.bold ? `<b>${ab[l.key] || l.label}</b>` : (ab[l.key] || l.label)} ${amt(l)}${dv(l)}`;
    return `<div class="nl-panel nl-lin" id="nl-panel" translate="no"><span class="nl-l-t">${flMsg('ui.audit.value.nutrition_facts', null, "Nutrition Facts")}</span> ${st.servings ? flMsg('ui.nl.panel.lin_servings', { p0: esc(st.servings) }, "Servings: {{p0}}, ") : ''}<b>${flMsg('ui.nl.panel.lin_serving_size', null, "Serv. size:")}</b> ${esc(_nlServingText(st))}, ${flMsg('ui.nl.panel.amount_per_serving', null, "Amount per serving")}: <b class="nl-l-c">${flMsg('ui.nl.nut.energy', null, "Calories")} ${L.energy.text}</b>, ${lines.filter(l => l.key !== 'energy').concat(X).map(item).filter(Boolean).join(', ')}.</div>`;
  }
  // Dual column (21 CFR 101.9(b)(12)(i); 61v): per serving beside the whole container.
  if (sim.use === 'dual' && !tease) {
    const C = Object.fromEntries(flNlLines(f, calc, sim.servings).concat(flNlExtraLines(f, calc, sim.servings)).map(l => [l.key, l]));
    const cell = (l) => `<span class="nl-d-a">${amt(l)}</span><span class="nl-d-p">${l.pct == null ? '' : `<b>${l.pct}%</b>`}</span>`;
    const drow = (l) => {
      const name = l.italicFirst ? l.label.replace(/^(\S+)/, '<i>$1</i>') : l.label;
      return `<div class="nl-d-row${l.indent ? ' nl-in' + l.indent : ''}"><span class="nl-d-n">${l.includes ? flMsg('ui.nl.panel.includes_pre', null, "Includes ") + name : l.bold ? `<b>${name}</b>` : name}</span>${cell(l)}${cell(C[l.key])}</div>`;
    };
    // The amount columns are as wide as their longest text: "less than 5mg" ran under the % beside it at the fixed
    // 46px (Jun, 17 Nov). The panel grows by what the columns gain, so the names keep their room.
    const colW = (ls, min) => Math.max(min, Math.ceil(Math.max(0, ...ls.filter(l => l.key !== 'energy').map(l => amt(l).length)) * 6.4) + 8);
    const da = colW(lines.concat(X), 46), dc = colW(lines.concat(X).map(l => C[l.key]), 52);
    return `<div class="nl-panel nl-dual" id="nl-panel" translate="no" style="--da:${da}px;--dc:${dc}px;width:${380 + (da - 46) + (dc - 52)}px">
    <div class="nl-title">${flMsg('ui.audit.value.nutrition_facts', null, "Nutrition Facts")}</div>
    <div class="nl-servings">${flMsg('ui.nl.panel.per_container', { p0: esc(st.servings), p1: flMsg('ui.nl.panel.servings_many', null, "servings") }, "{{p0}} {{p1}} per container")}</div>
    <div class="nl-serving${_nlServingText(st).length > 38 ? ' nl-flow' : ''}"><span>${flMsg('ui.nl.panel.serving_size', null, "Serving size")}</span> <span>${esc(_nlServingText(st))}</span></div>
    <div class="nl-bar nl-bar-l"></div>
    <div class="nl-d-row nl-d-cal"><span class="nl-d-n"><b>${flMsg('ui.nl.nut.energy', null, "Calories")}</b></span><span class="nl-d-k"><small>${flMsg('ui.nl.cost.tile_serving', null, "Per serving")}</small><b>${L.energy.text}</b></span><span class="nl-d-k"><small>${flMsg('ui.nl.panel.per_container_short', null, "Per container")}</small><b>${C.energy.text}</b></span></div>
    <div class="nl-bar nl-bar-m"></div>
    <div class="nl-d-row nl-d-h"><span class="nl-d-n"></span><span class="nl-d-a"></span><span class="nl-d-p">${flMsg('ui.nl.panel.dv_star_short', null, "% DV*")}</span><span class="nl-d-a"></span><span class="nl-d-p">${flMsg('ui.nl.panel.dv_star_short', null, "% DV*")}</span></div>
    ${lines.filter(l => l.key !== 'energy' && !l.micro).map(drow).join('')}
    <div class="nl-bar nl-bar-l"></div>
    ${lines.filter(l => l.micro).concat(X).map(drow).join('')}
    <div class="nl-bar nl-bar-m"></div>
    <div class="nl-foot">${flMsg('ui.nl.panel.dv_foot', null, "* The % Daily Value (DV) tells you how much a nutrient in a serving of food contributes to a daily diet. 2,000 calories a day is used for general nutrition advice.")}</div>
  </div>`;
  }
  // tease (Free): the title and serving stay sharp, the numbers under them are blurred and out of reach.
  return `<div class="nl-panel"${tease ? '' : ' id="nl-panel"'} translate="no">
    <div class="nl-title">${flMsg('ui.audit.value.nutrition_facts', null, "Nutrition Facts")}</div>
    ${st.servings ? `<div class="nl-servings">${flMsg('ui.nl.panel.per_container', { p0: esc(st.servings), p1: st.servings === '1' ? flMsg('ui.nl.panel.serving_one', null, "serving") : flMsg('ui.nl.panel.servings_many', null, "servings") }, "{{p0}} {{p1}} per container")}</div>` : ''}
    <div class="nl-serving${_nlServingText(st).length > 24 ? ' nl-flow' : ''}"><span>${flMsg('ui.nl.panel.serving_size', null, "Serving size")}</span> <span>${esc(_nlServingText(st))}</span></div>
    <div class="nl-bar nl-bar-l"></div>
    ${tease ? '<div class="nl-blur" aria-hidden="true" inert>' : ''}
    <div class="nl-aps">${flMsg('ui.nl.panel.amount_per_serving', null, "Amount per serving")}</div>
    <div class="nl-cal"><span>${flMsg('ui.nl.nut.energy', null, "Calories")}</span><span>${L.energy.text}</span></div>
    <div class="nl-bar nl-bar-m"></div>
    <div class="nl-dvh">${flMsg('ui.nl.panel.dv_dvh', null, "% Daily Value")}${simple ? '' : '*'}</div>
    ${main}
    ${simple ? `${micro ? `<div class="nl-bar nl-bar-l"></div>${micro}` : ''}<div class="nl-bar nl-bar-m"></div><div class="nl-foot nl-notsrc">${_nlNotSource(lines, sim)}</div>` : `<div class="nl-bar nl-bar-l"></div>
    ${micro}
    <div class="nl-bar nl-bar-m"></div>
    <div class="nl-foot">${flMsg('ui.nl.panel.dv_foot', null, "* The % Daily Value (DV) tells you how much a nutrient in a serving of food contributes to a daily diet. 2,000 calories a day is used for general nutrition advice.")}</div>`}
    ${tease ? '</div>' : ''}
  </div>`;
}

// Supplement Facts panel (21 CFR 101.36(e)): name, amount, % DV in three columns; the ingredients named on it under a
// bar; the footnotes the lines call for. Serving Size is the household text ("2 Capsules"), else the weight.
function flNlSuppPanelHtml(f, calc, tease) {
  const st = _nlSettings(f), S = flNlSupplement(f, calc);
  const serv = st.household || _nlNum(st.serving || 100) + ' ' + st.unit;
  const row = (l) => {
    const name = (l.italicFirst ? l.label.replace(/^(\S+)/, '<i>$1</i>') : l.label) + (l.as ? ' ' + esc(l.as) : '');
    const amount = l.text + (l.unit ? ' ' + l.unit : '');
    const day = S.perDay ? (l.day ? `<span>${l.day.text + (l.unit ? ' ' + l.unit : '')}</span><span>${l.day.pctText}</span>` : '<span></span><span></span>') : '';
    return `<div class="nl-s-row${l.indent ? ' nl-in' + l.indent : ''}"><span>${l.includes ? flMsg('ui.nl.panel.includes_added', { p0: amount }, "Includes {{p0}} Added Sugars") : name}</span><span>${l.includes ? '' : amount}</span><span>${l.pctText}</span>${day}</div>`;
  };
  const dayOf = (o) => S.perDay ? `<span>${o.day.text}</span><span>†</span>` : '';
  const vit = S.lines.filter(l => l.micro), mac = S.lines.filter(l => !l.micro);
  const named = S.other.map(o => `<div class="nl-s-row"><span>${esc(o.name)}</span><span>${o.text}</span><span>†</span>${dayOf(o)}</div>`).join('')
    + S.blends.map(b => `<div class="nl-s-row nl-s-blend"><span>${esc(b.name)}</span><span>${b.text}</span><span>†</span>${dayOf(b)}</div><div class="nl-s-parts">${esc(b.parts.join(', '))}</div>`).join('');
  const body = [mac.map(row).join(''), vit.map(row).join(''), named].filter(Boolean).join('<div class="nl-bar nl-bar-m"></div>');
  const P = S.population ? FL_NL_POPS[S.population] : null, dvh = flMsg('ui.nl.sf.pct_dv', null, "% Daily Value") + (P ? ' ' + P.head : '');
  const foot = [S.star ? flMsg('ui.nl.sf.pct_dv_foot', { p0: P ? P.kcal : '2,000' }, "* Percent Daily Values are based on a {{p0}} calorie diet.") : '', S.dagger ? flMsg('ui.nl.sf.no_dv', null, "† Daily Value not established.") : ''].filter(Boolean);
  return `<div class="nl-panel nl-sf${S.perDay ? ' nl-sf-day' : ''}${P ? ' nl-sf-pop' : ''}"${tease ? '' : ' id="nl-panel"'} translate="no">
    <div class="nl-title">${flMsg('ui.audit.value.supplement_facts', null, "Supplement Facts")}</div>
    <div class="nl-s-serv">${flMsg('ui.nl.sf.serving_size', null, "Serving Size")} ${esc(serv)}</div>
    ${st.servings ? `<div class="nl-s-serv">${flMsg('ui.nl.sf.servings_per', { p0: esc(st.servings) }, "Servings Per Container {{p0}}")}</div>` : ''}
    <div class="nl-bar nl-bar-l"></div>
    ${tease ? '<div class="nl-blur" aria-hidden="true" inert>' : ''}
    <div class="nl-s-row nl-s-h"><span></span><span>${flMsg('ui.nl.sf.amount_serving', null, "Amount Per Serving")}</span><span>${dvh}</span>${S.perDay ? `<span>${flMsg('ui.nl.sf.amount_day', null, "Amount Per Day")}</span><span>${dvh}</span>` : ''}</div>
    ${body || '<div class="nl-s-empty">' + flMsg('ui.nl.sf.empty', null, "Nothing to declare yet.") + '</div>'}
    <div class="nl-bar nl-bar-l"></div>
    ${foot.length ? `<div class="nl-foot">${foot.join('<br>')}</div>` : ''}
    ${tease ? '</div>' : ''}
  </div>`;
}
// The ingredient list under Supplement Facts (21 CFR 101.4(g), (h)): every ingredient not on the panel (named, a source,
// or in a blend), heaviest first, headed "Other ingredients" when the panel names some, else "Ingredients".
// The Contains line as for a food.
function flNlSuppStatement(f, sup) {
  const S = sup || flNlSupplement(f), P = _nlSuppParts(f);
  const rest = P.items.filter(it => !S.named.has(it.id));
  const text = rest.map(x => x.name).join(', ');
  const al = (typeof rollupFormulaAllergens === 'function') ? rollupFormulaAllergens(f) : new Map();
  const contains = _nlUsContains(f, al);
  return { head: S.named.size ? flMsg('ui.nl.sf.other_ing', null, "Other ingredients") : flMsg('ui.col.ingredients', null, "Ingredients"), text: text ? text.charAt(0).toUpperCase() + text.slice(1) + '.' : '', contains, items: P.items };
}

// ── The tab ─────────────────────────────────────────────────
function flNlTabButtonHtml(f) {
  if (!f || !flNlHasFoodData(f)) return '';
  const pro = typeof hasFeature !== 'function' || hasFeature('formulations.nutritionLabel');
  return `<div class="tab" data-tab="label" onclick="switchFormTab('label')">${flMsg('ui.nl.tab.label', null, "Label")}${pro ? '' : ' <span class="asm-designer-pro-badge usda-pro">Pro</span>'}</div>`;
}
function _nlFmt(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  return a === 0 ? '0' : a >= 100 ? String(Math.round(v)) : a >= 10 ? String(Math.round(v * 10) / 10) : a >= 1 ? String(Math.round(v * 100) / 100) : String(+v.toPrecision(2));
}
// Supplement Facts mode, the left column (36q, 36t): what the panel names (vitamin sources, ingredients, blends), the
// ingredient list under it, and the numbers behind each line.
function _nlSuppCardsHtml(f, c, id) {
  const st = _nlSettings(f), S = flNlSupplement(f, c), P = flNlSuppStatement(f, S), g = flNlServing(f).g;
  const ticked = new Set(st.declare), blends = new Set(st.blends);
  const srcOf = new Map();
  S.lines.forEach(l => (l.srcIds || []).forEach(i => srcOf.set(i, (srcOf.get(i) || []).concat(l.label))));
  const box = (on, js, dis, tip) => `<input type="checkbox"${on ? ' checked' : ''}${dis ? ' disabled' : ''}${tip ? ` data-tip="${esc(tip)}"` : ''}${js ? ` onchange="${js}"` : ''}>`;
  const pick = P.items.map(it => {
    const src = srcOf.get(it.id);
    return `<label class="nl-decl${src ? ' nl-decl-src' : ''}">${box(!!src || ticked.has(it.id), src ? '' : `flNlSet('${id}','declare','${escJsAttr(it.id)}')`, !!src, src ? flMsg('ui.nl.card.source_tip_pre', null, "On the panel as the source of ") + _nlList(src) + '.' : '')}<span>${esc(it.name)}</span><span class="nl-dim">${_nlMass(it.w * g * 1000)}</span></label>`;
  }).join('');
  const subs = (f.composition || []).filter(r => r && r.formulationId && !r.ingredientId).map(r => (db.formulations || []).find(x => x.id === r.formulationId)).filter(Boolean);
  const bl = [...new Map(subs.map(x => [x.id, x])).values()].map(x => {
    const b = S.blends.find(y => y.id === x.id);
    return `<label class="nl-decl">${box(blends.has(x.id), `flNlSet('${id}','blend','${escJsAttr(x.id)}')`)}<span>${esc(x.name || x.uid || flMsg('ui.cost.col_sub_formula', null, "Sub-formula"))}</span><span class="nl-dim">${b ? b.text : ''}</span></label>`;
  }).join('');
  return `<div class="card">
        <div class="card-header"><h2>${flMsg('ui.nl.card.panel_name', null, "Name on the panel")}</h2></div>
        <div class="card-body nl-decls">
          <label class="nl-decl">${box(st.sources, `flNlSet('${id}','sources',this.checked?'on':'off')`)}<span>${flMsg('ui.nl.card.sources', null, "Vitamin and mineral sources")}</span><span class="nl-dim">(as …)</span></label>
          <div class="nl-decl-h">${flMsg('ui.col.ingredients', null, "Ingredients")}</div>
          ${pick || '<span class="nl-dim">' + flMsg('ui.nl.card.no_ing', null, "No ingredients yet.") + '</span>'}
          ${bl ? `<div class="nl-decl-h">${flMsg('ui.nl.card.blends', null, "Proprietary blends")}</div>${bl}` : ''}
          <div class="nl-dim nl-hint" data-tip="${flMsg('ui.nl.card.botanical_tip', null, "Custom fields on the ingredient: latin_name, plant_part, extract.")}">${flMsg('ui.nl.card.botanical', null, "Botanical names come from the ingredient.")}</div>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><h2>${flMsg('ui.nl.card.stmt', null, "Ingredient statement")}</h2>
          <button class="btn btn-secondary btn-sm" onclick="flNlCopyStatement('${id}')">${flMsg('ui.common.copy', null, "Copy")}</button></div>
        <div class="card-body nl-stmt">
          <div><strong>${P.head}:</strong> ${esc(P.text) || '<span class="nl-dim">' + flMsg('ui.nl.card.all_listed', null, "Every ingredient is on the panel.") + '</span>'}</div>
          ${P.contains.length ? `<div class="nl-contains"><strong>${flMsg('ui.nl.stmt.contains_cap', null, "CONTAINS:")}</strong> ${esc(P.contains.join(', '))}.</div>` : ''}${_nlSuspectHtml(f) || (P.contains.length ? '' : '<div class="nl-dim">' + flMsg('ui.nl.card.no_us_allergens', null, "No major US allergens on the ingredients.") + '</div>')}
        </div>
      </div>
      ${_nlClaimCardsHtml(f, S, id)}`;
}
// The Numbers card in Supplement mode (36u): per line, what the formula puts in, the label claim (typed; blank = print
// the formulated amount), the overage over the claim, and % DV. Then readings of this formula against each claim.
function _nlClaimCardsHtml(f, S, id) {
  const fmtPct = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Math.round(v * 10) / 10) + '%';
  let ix = 0;
  const claimIn = (l) => `<span class="nl-claim"><input id="nl-claim-${ix++}" type="number" min="0" step="any" aria-label="${flMsg('ui.nl.card.claim_aria', null, "Label claim")}, ${esc(l.label || l.name)}" value="${l.claim != null ? esc(String(l.claim)) : ''}" placeholder="${esc(_nlFmt(l.raw))}" onchange="flNlSet('${id}','claim','${escJsAttr(l.claimKey)}|'+this.value)"><span class="u">${esc(l.unit)}</span></span>`;
  const ov = (l) => l.overage == null ? '' : `<span class="${l.overage < 0 ? 'nl-under' : ''}">${fmtPct(l.overage)}</span>`;
  const rows = S.lines.map(l => `<tr><td class="${l.indent ? 'nl-t-in' + l.indent : ''}">${esc(l.label)}</td><td class="num">${_nlFmt(l.raw)} <span class="u">${esc(l.unit)}</span></td><td class="num">${l.micro ? claimIn(l) : `<strong>${l.text}</strong> <span class="u">${esc(l.unit)}</span>`}</td><td class="num">${ov(l)}</td><td class="num">${l.pctText.replace('*', '')}</td></tr>`).join('')
    + S.other.concat(S.blends).map(o => `<tr><td>${esc(o.name)}</td><td class="num">${_nlFmt(o.raw)} <span class="u">mg</span></td><td class="num">${claimIn(o)}</td><td class="num">${ov(o)}</td><td class="num">†</td></tr>`).join('');
  const under = S.lines.concat(S.other, S.blends).filter(l => l.overage != null && l.overage < 0).map(l => l.label || l.name);
  const stab = flNlClaimStability(f, S), T = stab.length ? stab[0].target : null;
  // The projection cell: the condition that falls shortest, its verdict as color, the condition under it.
  const proj = (x) => {
    const w = x.worst; if (!w) return '<span class="nl-dim">\u2014</span>';
    const val = T ? `${w.lowerAtTarget}%` : w.ciBelowAt != null ? flMsg('ui.nl.claim.months', { p0: _nlFmt(w.ciBelowAt) }, "{{p0}} mo") : flMsg('ui.nl.claim.not_in_10', null, "Not in 10 yr");
    const cls = T ? (w.verdict === 'short' || w.verdict === 'marginal' ? 'nl-under' : '') : (w.ciBelowAt != null ? 'nl-under' : '');
    return `<span class="${cls}">${val}</span>${w.cond ? `<span class="u">${esc(w.cond)}</span>` : ''}`;
  };
  return `<div class="card">
        <div class="card-header"><h2>Numbers</h2></div>
        <div class="card-body">
          ${under.length ? `<div class="nl-note warn">${flMsg('ui.nl.claim.below_pre', null, "Formulated below the claim")}: ${esc(_nlList(under))}.</div>` : ''}
          <div class="table-wrapper"><table class="nl-table nl-claims" data-std="nlClaims" data-std-sort="off"><thead><tr><th>${flMsg('ui.nl.claim.line', null, "Line")}</th><th class="num">${flMsg('ui.nl.claim.formulated', null, "Formulated")}</th><th class="num">${flMsg('ui.nl.claim.claim', null, "Claim")}</th><th class="num">${flMsg('ui.nl.claim.overage', null, "Overage")}</th><th class="num">${flMsg('ui.nl.panel.dv_short', null, "% DV")}</th></tr></thead><tbody>${rows}</tbody></table></div>
          <div class="nl-dim nl-hint">${flMsg('ui.nl.claim.blank', null, "Blank prints the formulated amount.")}</div>
        </div>
      </div>
      ${stab.length ? `<div class="card">
        <div class="card-header"><h2>${flMsg('ui.nl.claim.stability', null, "Stability vs claim")}</h2></div>
        <div class="card-body">
          <div class="table-wrapper"><table class="nl-table" data-std="nlStability"><thead><tr><th>${flMsg('ui.nl.claim.line', null, "Line")}</th><th class="num">${flMsg('ui.nl.claim.lowest', null, "Lowest")}</th><th>${flMsg('ui.col.when', null, "When")}</th><th class="num">${flMsg('ui.col.latest', null, "Latest")}</th><th class="num" data-col="projected">${T ? flMsg('ui.nl.claim.at_month', { p0: _nlFmt(T.months) }, "At {{p0}} mo") : flMsg('ui.nl.claim.below_claim', null, "Below claim")}</th><th class="num">${flMsg('ui.tpl.readings', null, "Readings")}</th></tr></thead><tbody>${stab.map(x => `<tr><td>${esc(x.label)}</td><td class="num"><span class="${x.below ? 'nl-under' : ''}">${x.lowest.pct}%</span></td><td class="nl-when">${esc(x.lowest.day || '')}${x.lowest.cond ? `<span class="u">${esc(x.lowest.cond)}</span>` : ''}</td><td class="num">${x.latest.pct}%</td><td class="num nl-when">${proj(x)}</td><td class="num">${x.n}</td></tr>`).join('')}</tbody></table></div>
          <div class="nl-dim nl-hint">${flMsg('ui.nl.claim.hint_pre', null, "Percent of claim, from this formula's samples.")} ${T ? flMsg('ui.nl.claim.at_month', { p0: _nlFmt(T.months) }, "At {{p0}} mo") : flMsg('ui.nl.claim.below_claim', null, "Below claim")} ${flMsg('ui.nl.claim.hint_suf', null, "uses the lower 95% bound of 3 or more readings per condition.")}</div>
        </div>
      </div>` : ''}`;
}
// Declared a food, but nothing to weigh yet: the tab said nothing at all and opened blank (dogfood 25 Dec,
// a hot sauce whose peppers and vinegar had no nutrition). Say what is missing and where it goes.
function _nlNeedsDataHtml(f) {
  const c = flNlCompute(f);
  const why = c.why === 'density' ? 'A volume row needs a density before the rows can be weighed together.'
    : c.why === 'empty' ? 'This formula has no rows with an amount yet.'
    : 'None of these ingredients carries nutrition yet.';
  const names = (c.noData || []).slice(0, 3).join(', ') + ((c.noData || []).length > 3 ? ` and ${c.noData.length - 3} more` : '');
  return `<div class="card"><div class="card-body">
      <div style="font-weight:600;margin-bottom:4px">Nutrition Facts needs nutrition on the ingredients</div>
      <div class="nl-dim" style="font-size:12.5px;line-height:1.5">${esc(why)}${names ? ` Nothing yet on ${esc(names)}.` : ''}
        Open an ingredient and fill Nutrition (energy, protein, fat, carbohydrate per 100 g); the label builds itself from there.
        Set Label to Auto or No label on this formula if it isn’t a food.</div>
    </div></div>`;
}
function flNlTabHtml(f) {
  if (!f) return '';
  // A formula that resolves to a food (declared, or Reg Category Food) keeps its tab and says what it needs.
  if (!flNlHasFoodData(f)) return (typeof flLabelResolved === 'function' && flLabelResolved(f) === 'food') ? _nlNeedsDataHtml(f) : '';
  if (typeof hasFeature === 'function' && !hasFeature('formulations.nutritionLabel')) {
    // Their own label, blurred under the offer (Jun, 15 Nov). Only a formula it can weigh has one to show.
    const tc = flNlCompute(f);
    const offer = `<div class="nl-tease-card">
        <div class="nl-tease-t">${_nlSettings(f).supp ? flMsg('ui.audit.value.supplement_facts', null, "Supplement Facts") : flMsg('ui.audit.field.nutrition_label', null, "Nutrition label")} <span class="asm-designer-pro-badge usda-pro">Pro</span></div>
        <div class="nl-tease-s">${tc.ok && _nlNoDataNames(tc) ? `${flMsg('ui.nl.tease.zero', { p0: esc(_nlNoDataNames(tc)) }, "Counted as 0, with no nutrition yet: {{p0}}.")}` : flMsg('ui.nl.tease.ready', null, "This formula’s label is ready.")}</div>
        <button class="btn btn-primary btn-sm" onclick="proUpsell('formulations.nutritionLabel')">${flMsg('ui.frg.see_pro_adds', null, "See what Pro adds")}</button>
      </div>`;
    if (!tc.ok) return `<div class="card nl-tease"><div class="card-body">${offer}</div></div>`;
    return `<div class="card nl-tease"><div class="card-body nl-stage nl-tease-stage"><style>${FL_NL_PANEL_CSS}</style>
      <div class="nl-tease-wrap">${flNlPanelHtml(f, tc, true)}${offer}</div>
    </div></div>`;
  }
  const c = flNlCompute(f);
  if (!c.ok) {
    // Pieces (12-04): a weight per piece, or Not mixed in for a part outside the food. The advice says what to
    // set, so the names drop their bracketed reason (Jun, 12-04: "shorten the label message").
    const pcs = typeof flNeedsPieceText === 'function' && flNeedsPieceText(c.needsDensity);
    const who = [...new Set((c.needsDensity || []).map(n => pcs ? String(n).replace(/ \((?:no weight per piece|pieces in a % recipe)\)$/, '') : n))].slice(0, 6).join(', ');
    return `<div class="card"><div class="card-body"><div class="nl-note warn nl-keep">${flMsg('ui.nl.warn.no_label', null, "No label yet.")} ${pcs ? flMsg('ui.nl.warn.cant_weigh', { p0: esc(who) }, "Can't weigh {{p0}}: set a weight per piece, or tick Not mixed in.") : flMsg('ui.nl.warn.need_density', { p0: esc(who) || flMsg('ui.nl.warn.by_volume', null, "the rows measured by volume") }, "Add a density to {{p0}}.")}</div></div></div>`;
  }
  const st = _nlSettings(f);
  const lines = flNlLines(f, c);
  const s = flNlStatement(f);
  const id = esc(f.id);
  const sv = flNlServing(f), g = sv.g, per = `${_nlNum(sv.amount)} ${sv.unit}`;
  const seg = (u) => `<button type="button" class="fl-seg${sv.unit === u ? ' on' : ''}" aria-pressed="${sv.unit === u}" onclick="flNlSet('${id}','unit','${u}')">${u}</button>`;
  const dens = sv.unit !== 'mL' ? '' : sv.noDensity
    ? `<div class="nl-note warn nl-dens" data-tip="${flMsg('ui.nl.warn.density_tip', null, "Set Finished Density on the formula (Edit), or a density on every ingredient.")}">${flMsg('ui.nl.warn.no_density', null, "No density on this formula. Counted as 1 g/mL.")}</div>`
    : `<div class="nl-dim nl-dens"${sv.source === 'ideal' ? ' data-tip="' + flMsg('ui.nl.warn.ideal_tip', null, "Estimated from the ingredients’ densities. Set Finished Density on the formula (Edit) to use a measured one.") + '"' : ''}>${_nlNum(sv.amount)} mL = ${_nlFmt(sv.g)} g at ${+sv.density.toFixed(4)} g/mL (${sv.source === 'finished' ? 'finished density' : 'estimated'}).</div>`;
  const sim = flNlSimplified(f, lines);
  // The left column shows one of two sets under Serving, so the tab stays short: the label's text and numbers, or
  // what it costs (1.16.20 11c). A viewer's own choice, kept in the browser; nothing is saved on the formula.
  const view = flNlView();
  // Insignificant only because no ingredient has the field: say so before anyone prints a simplified label on it.
  const blank = lines.filter(l => sim.insignificant.includes(l.key) && (c.missing[l.key] || []).length >= c.withData).map(l => l.label);
  const fseg = (k, t, tip) => `<button type="button" class="fl-seg${sim.use === k ? ' on' : ''}" aria-pressed="${sim.use === k}" data-tip="${tip}" onclick="flNlSet('${id}','format','${k}')">${t}</button>`;
  // Simplified is offered only to a food that qualifies. Dual needs more than one serving per container: without it
  // the choice is greyed, says what it needs, and a click goes to that field (Jun, 17 Nov: "show it greyed").
  const eu = ['eu', 'uk'].includes(st.region) && !st.supp, anz = st.region === 'anz' && !st.supp, ca = st.region === 'ca' && !st.supp, supp = st.supp;
  const regionName = { us: 'US', eu: 'EU', uk: 'UK', anz: 'AU/NZ', ca: 'CA' }[st.region];
  const rseg = (k, t, tip) => `<button type="button" class="fl-seg${st.region === k ? ' on' : ''}" aria-pressed="${st.region === k}" data-tip="${tip}" onclick="flNlSet('${id}','region','${k}')">${t}</button>`;
  const region = `<span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.nl.reg.aria', null, "Label region")}">${rseg('us', 'US', flMsg('ui.nl.reg.us_tip', null, "Nutrition Facts (FDA)."))}${rseg('eu', 'EU', flMsg('ui.nl.reg.eu_tip', null, "Nutrition declaration per 100 g: kJ and kcal, salt."))}${rseg('uk', 'UK', flMsg('ui.nl.reg.uk_tip', null, "The EU table and the front-of-pack traffic light."))}${rseg('anz', 'AU/NZ', flMsg('ui.nl.reg.anz_tip', null, "Nutrition information panel: per serving and per 100 g, kJ."))}${rseg('ca', 'CA', flMsg('ui.nl.reg.ca_tip', null, "Bilingual Nutrition Facts table, and the High in symbol when it applies."))}</span>`;
  const fmt = supp ? '' : ca ? `<div class="nl-fmt">${region}</div>` : eu || anz ? `<div class="nl-fmt">${region}<span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.nl.reg.ri_aria', null, "Reference intake")}"><button type="button" class="fl-seg${st.ri ? '' : ' on'}" aria-pressed="${!st.ri}" data-tip="${flMsg('ui.nl.reg.ri_plain_tip', null, "The values only.")}" onclick="flNlSet('${id}','ri','')">${flMsg('ui.nl.reg.plain', null, "Plain")}</button><button type="button" class="fl-seg${st.ri ? ' on' : ''}" aria-pressed="${st.ri}" data-tip="${anz ? flMsg('ui.nl.reg.ri_di_tip', null, "Adds the percent of an adult’s daily intake, per serving.") : `${flMsg('ui.nl.reg.ri_tip', null, "Adds the percent of an adult’s reference intake")}${st.serving != null ? flMsg('ui.nl.reg.ri_tip_portion', null, ", per portion") : ''}.`}" onclick="flNlSet('${id}','ri','on')">${anz ? '% DI' : '% RI'}</button></span></div>` : `<div class="nl-fmt">${region}<span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.nl.reg.fmt_aria', null, "Label format")}">${fseg('standard', flMsg('ui.rpt.detail_std', null, "Standard"), flMsg('ui.nl.reg.standard_tip', null, "The vertical panel."))}${fseg('tabular', flMsg('ui.nl.reg.tabular', null, "Tabular"), flMsg('ui.nl.reg.tabular_tip', null, "Horizontal, for a package without the height."))}${fseg('linear', flMsg('ui.nl.reg.linear', null, "Linear"), flMsg('ui.nl.reg.linear_tip', null, "One paragraph, for a small package where Tabular won’t fit."))}${sim.servings > 1 ? fseg('dual', flMsg('ui.nl.reg.dual', null, "Dual"), flMsg('ui.nl.reg.dual_tip', null, "Per serving beside the whole container.")) : `<button type="button" class="fl-seg nl-seg-off" aria-disabled="true" data-tip="${flMsg('ui.nl.reg.dual_need', null, "Needs Servings per container above 1.")}" onclick="var e=document.getElementById('nl-servings-in');if(e)e.focus()">${flMsg('ui.nl.reg.dual', null, "Dual")}</button>`}${sim.eligible ? fseg('simplified', flMsg('ui.nl.reg.simplified', null, "Simplified"), flMsg('ui.nl.reg.simplified_tip', { p0: sim.count }, "{{p0}} of 15 nutrients are insignificant here; 8 or more allow it.")) : ''}</span></div>${blank.length && sim.use === 'simplified' ? `<div class="nl-note warn nl-fmt-warn" data-tip="${esc(blank.join(', '))}">${blank.length === sim.count ? flMsg('ui.nl.reg.all_pre', null, "All ") + sim.count : blank.length + flMsg('ui.nl.reg.of_the', null, " of the ") + sim.count} ${flMsg('ui.nl.reg.blank_warn', null, "have no data. Blank is not zero.")}</div>` : ''}`;
  const by = c.yield || supp ? null : flNlBatchYield(f);
  const yld = c.yield
    ? `<div class="nl-dim nl-dens" data-tip="${flMsg('ui.nl.yield_tip', null, "Only water is lost or gained in cooking, so each nutrient per 100 g is the mixed figure ÷ yield. The Params tab stays as mixed.")}">${flMsg('ui.nl.yield.as_sold', null, "As sold")}: ${_nlNum(c.yield)}%${flMsg('ui.nl.yield_mul', null, " of the mixed weight. Nutrients × ")}${+(100 / c.yield).toFixed(2)}.</div>`
    : by ? `<div class="nl-dim nl-dens">${by.n === 1 ? flMsg('ui.nl.yield.batch_one', null, "1 batch") : by.n + flMsg('ui.stk.n_batches_suf', null, " batches")} ${flMsg('ui.nl.yield.yielded', null, "yielded")} ${by.pct}%.  <a href="#" onclick="flNlSet('${id}','yield',${by.pct});return false">${flMsg('ui.test.use', null, "Use")} ${by.pct}%</a></div>` : '';
  const tipList = (a) => esc(a.slice(0, 12).join(', ') + (a.length > 12 ? `+${flMsg('ui.nl.more', { p0: a.length - 12 }, "+{{p0}} more")}` : ''));
  // Every ingredient has some nutrition, yet one lacks calories, fat, carbohydrate, protein or sodium: not "all good"
  // (17 Nov: a USDA food with only minerals and sugars sat under a green note).
  const gaps = [...new Set(FL_NL_MAIN.flatMap(k => c.missing[k] || []))];
  const cover = c.noData.length
    ? `<div class="nl-note warn" data-tip="${tipList(c.noData)}">${flMsg('ui.nl.cover.some', { p0: c.withData, p1: c.rows }, "{{p0}} of {{p1}} ingredients have nutrition.")} ${_nlNoDataNames(c) ? flMsg('ui.nl.cover.zero_named', { p0: esc(_nlNoDataNames(c)) }, "Counted as 0: {{p0}}.") : flMsg('ui.nl.cover.water_zero', null, "Water counts as 0.")}</div>`
    : gaps.length
      ? `<div class="nl-note warn" data-tip="${tipList(gaps)}">${flMsg('ui.nl.cover.all', { p0: c.rows }, "All {{p0}} ingredients have nutrition.")} ${gaps.length} ${gaps.length === 1 ? flMsg('ui.nl.cover.has', null, "has") : flMsg('ui.nl.cover.have', null, "have")} ${flMsg('ui.nl.cover.blank_line', null, "a main line blank.")}</div>`
      : `<div class="nl-note ok">${flMsg('ui.nl.cover.all', { p0: c.rows }, "All {{p0}} ingredients have nutrition.")}</div>`;
  const E = eu ? flNlEu(f, c) : anz ? flNlAnz(f, c) : null, CA = ca ? flNlCa(f, c) : null;
  const tbl = eu || anz || ca ? '' : lines.map(l => {
    const miss = c.missing[l.key];
    const part = l.key === 'energy' && c.partial.length ? ` <span class="nl-miss" data-tip="${flMsg('ui.nl.cover.partial_tip', null, "From the macros filled, the blank ones as 0")}: ${tipList(c.partial)}">${c.partial.length} ${flMsg('ui.nl.cover.partial', null, "partial")}</span>` : '';
    return `<tr><td class="${l.indent ? 'nl-t-in' + l.indent : ''}">${esc(l.label)}${part}${miss ? ` <span class="nl-miss" data-tip="${flMsg('ui.nl.cover.miss_tip', null, "Not filled on")}: ${tipList(miss)}">${miss.length >= c.withData ? flMsg('ui.viz.no_data', null, "no data") : miss.length + flMsg('ui.nl.cover.missing', null, " missing")}</span>` : ''}</td>
      <td class="num">${_nlFmt(c.per100[l.key])} <span class="u">${esc(l.unit)}</span></td>
      <td class="num">${_nlFmt(l.raw)} <span class="u">${esc(l.unit)}</span></td>
      <td class="num"><strong>${l.text}</strong> <span class="u">${esc(l.unit)}</span></td>
      <td class="num">${l.pct == null ? '' : l.pct + '%'}</td></tr>`;
  }).join('');
  return _nlNotesWrap(`<div class="nl-wrap${supp ? (st.perDay ? ' nl-roomy' : '') : eu || anz || ca ? '' : ['tabular', 'linear'].includes(sim.use) ? ' nl-wide' : sim.use === 'dual' ? ' nl-roomy' : ''}">
    <div class="nl-side">
      <div class="card">
        <div class="card-header"><h2>Serving</h2><span id="nl-saved" class="fl-saved-tick" role="status"></span></div>
        <div class="card-body nl-form">
          <div class="nl-kind"><span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.col.product', null, "Product")}">${['food', 'supplement'].map(k => `<button type="button" class="fl-seg${(k === 'supplement') === supp ? ' on' : ''}" aria-pressed="${(k === 'supplement') === supp}" onclick="flNlSet('${id}','kind','${k}')">${k === 'food' ? flMsg('ui.tour.ch.pick_food', null, "Food") : flMsg('ui.nl.form.supp', null, "Supplement")}</button>`).join('')}</span></div>
          <label>${supp ? flMsg('ui.nl.form.serving_weight', null, "Serving weight") : flMsg('ui.nl.panel.serving_size', null, "Serving size")}<span class="nl-unit"><input id="nl-serving-in" type="number" min="0" step="any" value="${st.serving != null ? esc(String(st.serving)) : ''}" placeholder="100" onchange="flNlSet('${id}','serving',this.value)"><span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.nl.form.serving_unit', null, "Serving unit")}">${seg('g')}${seg('mL')}</span></span></label>
          <label class="nl-hh${st.household.length > FL_NL_HH_LONG ? ' nl-long' : ''}">${supp ? flMsg('ui.nl.panel.serving_size', null, "Serving size") : flMsg('ui.nl.form.hh', null, "Household measure")}<input id="nl-hh-in" type="text" maxlength="80" oninput="this.parentElement.classList.toggle('nl-long', this.value.length > ${FL_NL_HH_LONG})" value="${esc(st.household)}" placeholder="${supp ? flMsg('ui.nl.form.hh_caps', null, "2 Capsules") : flMsg('ui.nl.form.hh_cup', null, "2/3 cup")}" onchange="flNlSet('${id}','household',this.value)"></label>
          ${ca ? `<label>${flMsg('ui.nl.form.hh_fr', null, "Household measure, French")}<input id="nl-hhfr-in" type="text" maxlength="80" value="${esc(st.householdFr)}" placeholder="2/3 tasse" onchange="flNlSet('${id}','householdFr',this.value)"></label>` : ''}
          <label>${flMsg('ui.nl.form.servings_per', null, "Servings per container")}<input id="nl-servings-in" type="text" maxlength="20" value="${esc(st.servings)}" placeholder="${supp ? '60' : flMsg('ui.nl.form.servings_ex', null, "8, or about 8")}" onchange="flNlSet('${id}','servings',this.value)"></label>
          ${supp ? `<label>${flMsg('ui.nl.form.for', null, "For")}<select id="nl-pop-in" aria-label="${flMsg('ui.nl.form.dv_for', null, "Daily Values for")}" onchange="flNlSet('${id}','population',this.value)">${[['', flMsg('ui.nl.pop.adults', null, "Adults, 4+")], ...Object.entries(FL_NL_POPS).map(([k, v]) => [k, v.short])].map(([k, v]) => `<option value="${k}"${(st.population || '') === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>` : ''}
          ${supp ? `<label data-tip="${flMsg('ui.nl.form.perday_tip', null, "Above 1 adds Amount Per Day to the panel.")}">${flMsg('ui.nl.form.perday', null, "Servings per day")}<input id="nl-perday-in" type="number" min="1" max="10" step="1" value="${st.perDay || ''}" placeholder="1" onchange="flNlSet('${id}','perDay',this.value)"></label>` : ''}
          ${supp ? '' : `<label data-tip="${flMsg('ui.nl.form.yield_tip', null, "Finished weight ÷ mixed weight. Under 100 when baking or drying drives water off.")}">${flMsg('ui.nl.form.yield', null, "Cooking yield")}<span class="nl-unit"><input id="nl-yield-in" type="number" min="${FL_NL_YIELD[0]}" max="${FL_NL_YIELD[1]}" step="any" value="${st.yield != null ? esc(String(st.yield)) : ''}" placeholder="100" onchange="flNlSet('${id}','yield',this.value)"><em>%</em></span></label>`}
          ${dens}${yld}
        </div>
      </div>
      <div class="nl-view"><span class="nl-notes-ctl"><span class="nl-notes-lbl" id="nl-notes-lbl">${flMsg('ui.col.notes', null, "Notes")}</span><span class="fl-seg-group" role="group" aria-labelledby="nl-notes-lbl">${[[true, flMsg('ui.nl.view.on', null, "On")], [false, flMsg('ui.rpt.mixture_off', null, "Off")]].map(([on, t]) => `<button type="button" class="fl-seg${flNlNotesOn() === on ? ' on' : ''}" aria-pressed="${flNlNotesOn() === on}" onclick="flNlSetNotes('${id}', ${on})">${t}</button>`).join('')}</span><!--nl-hidden--></span><span class="fl-seg-group fl-cost" role="group" aria-label="${flMsg('ui.common.show', null, "Show")}">${['nutrition', 'cost'].map(v => `<button type="button" class="fl-seg${view === v ? ' on' : ''}" aria-pressed="${view === v}" onclick="flNlSetView('${id}','${v}')">${v === 'cost' ? flMsg('ui.col.cost', null, "Cost") : flMsg('ui.nl.view.nutrition', null, "Nutrition")}</button>`).join('')}</span></div>
      ${view === 'cost' ? _nlCostCardHtml(f) : supp ? _nlSuppCardsHtml(f, c, id) : `<div class="card">
        <div class="card-header"><h2>${flMsg('ui.nl.stmt.title', null, "Ingredient statement")}</h2>
          <button class="btn btn-secondary btn-sm" onclick="flNlCopyStatement('${id}')">${flMsg('ui.common.copy', null, "Copy")}</button></div>
        <div class="card-body nl-stmt">
          ${ca ? (() => { const es = flNlEuStatement(f, 'ca'), fr = flNlCaFrStatement(f); return `<div><strong>${flMsg('ui.nl.stmt.html_ingredients', null, "Ingredients:")}</strong> ${esc(es.plain) || '<span class="nl-dim">' + flMsg('ui.nl.stmt.none', null, "No ingredients yet.") + '</span>'}</div>
          ${es.allergens.length ? `<div class="nl-contains"><strong>${flMsg('ui.nl.stmt.html_contains', null, "Contains:")}</strong> ${esc(es.allergens.join(', '))}.</div>` : ''}
          ${fr.plain ? `<div class="nl-fr" lang="fr"><strong>Ingrédients${FL_NL_FR_COLON}</strong> ${esc(fr.plain)}</div>
          ${fr.allergens.length ? `<div class="nl-contains" lang="fr"><strong>Contient${FL_NL_FR_COLON}</strong> ${esc(fr.allergens.join(', '))}.</div>` : ''}` : ''}${_nlSuspectHtml(f) || (es.allergens.length ? '' : '<div class="nl-dim">' + flMsg('ui.nl.stmt.no_priority', null, "No priority allergens on the ingredients.") + '</div>')}
          ${fr.missing.length ? `<div class="nl-note warn nl-fr-missing">${_nlFrMissingText(fr)}</div>` : ''}
          ${_nlFrNamesHtml(f, fr)}
          <div class="nl-dim nl-hint">${flMsg('ui.nl.stmt.by_weight', null, "By weight, most first.")}</div>`; })() : anz ? (() => { const es = flNlEuStatement(f, true); return `<div class="nl-eu-stmt"><strong>${flMsg('ui.nl.stmt.html_ingredients', null, "Ingredients:")}</strong> ${es.html || '<span class="nl-dim">' + flMsg('ui.nl.stmt.none', null, "No ingredients yet.") + '</span>'}</div>
          ${es.allergens.length ? `<div class="nl-contains"><strong>${flMsg('ui.nl.stmt.html_contains', null, "Contains:")}</strong> ${esc(es.allergens.join(', '))}.</div>` : ''}${_nlSuspectHtml(f) || (es.allergens.length ? '' : '<div class="nl-dim">' + flMsg('ui.nl.stmt.no_decl', null, "No declarable allergens on the ingredients.") + '</div>')}
          <div class="nl-dim nl-hint">${flMsg('ui.nl.stmt.by_weight_bold', null, "By weight, most first. Allergens in bold.")}</div>`; })() : eu ? (() => { const es = flNlEuStatement(f); return `<div class="nl-eu-stmt"><strong>${flMsg('ui.nl.stmt.html_ingredients_cap', null, "INGREDIENTS:")}</strong> ${es.html || '<span class="nl-dim">' + flMsg('ui.nl.stmt.none', null, "No ingredients yet.") + '</span>'}</div>
          ${_nlSuspectHtml(f) || (es.allergens.length ? '' : '<div class="nl-dim">' + flMsg('ui.nl.stmt.no_eu', null, "No EU allergens on the ingredients.") + '</div>')}
          <div class="nl-dim nl-hint" data-tip="${flMsg('ui.nl.stmt.eu_tip', null, "The 14 EU allergens from each ingredient’s chips, in CAPITALS on Copy. A label_name custom field prints another name.")}">${flMsg('ui.nl.stmt.by_weight_bold', null, "By weight, most first. Allergens in bold.")}</div>`; })() : `<div><strong>${flMsg('ui.nl.stmt.html_ingredients_cap', null, "INGREDIENTS:")}</strong> ${esc(s.text) || '<span class="nl-dim">' + flMsg('ui.nl.stmt.none', null, "No ingredients yet.") + '</span>'}</div>
          ${s.contains.length ? `<div class="nl-contains"><strong>${flMsg('ui.nl.stmt.html_contains_cap', null, "CONTAINS:")}</strong> ${esc(s.contains.join(', '))}.</div>` : ''}${_nlSuspectHtml(f) || (s.contains.length ? '' : '<div class="nl-dim">' + flMsg('ui.nl.stmt.no_us', null, "No major US allergens on the ingredients.") + '</div>')}
          <div class="nl-dim nl-hint" data-tip="${flMsg('ui.nl.stmt.label_name_tip', null, "Add a custom field named label_name to an ingredient to print another name here.")}">${flMsg('ui.nl.stmt.by_weight_2pct', null, "By weight, most first. 2% or less grouped.")}</div>`}
        </div>
      </div>
      <div class="card">
        <div class="card-header"><h2>${flMsg('ui.find.sec_numbers', null, "Numbers")}</h2></div>
        <div class="card-body">
          ${cover}
          ${ca ? `<div class="table-wrapper"><table class="nl-table" data-std="nlNumbers" data-std-sort="off"><thead><tr><th>${flMsg('ui.nl.numbers.nutrient', null, "Nutrient")}</th><th class="num">${flMsg('ui.nl.cost.tile_serving', null, "Per serving")}</th><th class="num">${flMsg('ui.nl.numbers.on_label', null, "On label")}</th><th class="num">${flMsg('ui.nl.panel.dv_short', null, "% DV")}</th></tr></thead><tbody><tr><td>${flMsg('ui.nl.nut.energy', null, "Calories")}</td><td class="num">${_nlFmt(CA.caloriesRaw)}</td><td class="num"><strong>${CA.calories}</strong></td><td class="num"></td></tr>${CA.rows.map(r => `<tr><td class="${r.indent ? 'nl-t-in1' : ''}">${r.en}</td><td class="num">${_nlFmt(r.raw)} <span class="u">${esc(r.unit)}</span></td><td class="num"><strong>${r.text.replace(/ (m?g)$/, '')}</strong> <span class="u">${esc(r.unit)}</span></td><td class="num">${r.key === 'sat_fat' ? CA.satTransPct + '%' : r.pct != null ? r.pct + '%' : ''}</td></tr>`).join('')}</tbody></table></div>
          <div class="nl-dim nl-hint" data-tip="${flMsg('ui.nl.numbers.ca_tip_pre', null, "Saturated and trans share one % DV against 20 g. High in: saturated fat, sugars or sodium at ")}${CA.highPct}${flMsg('ui.nl.numbers.ca_tip_suf', null, "% DV or more per serving.")}">${flMsg('ui.nl.numbers.ca_hint', null, "CFIA rounding. Check main dishes and exemptions before using High in.")}</div>` : eu || anz ? `<div class="table-wrapper"><table class="nl-table" data-std="nlNumbers" data-std-sort="off"><thead><tr><th>${flMsg('ui.nl.numbers.nutrient', null, "Nutrient")}</th><th class="num">${flMsg('ui.nl.numbers.per_pre', null, "Per ")}${E.basis}</th>${E.portion ? `<th class="num">${flMsg('ui.nl.numbers.per_pre', null, "Per ")}${anz ? flMsg('ui.nl.panel.serving_one', null, "serving") : flMsg('ui.nl.portion', null, "portion")} (${esc(E.portion)})</th>` : ''}${E.ri ? `<th class="num">${anz ? flMsg('ui.nl.numbers.di', null, "% DI") : flMsg('ui.nl.numbers.ri', null, "% RI")}</th>` : ''}</tr></thead><tbody>${E.rows.map(r => `<tr><td class="${r.indent ? 'nl-t-in1' : ''}">${r.label}</td><td class="num"><strong>${r.per}</strong></td>${E.portion ? `<td class="num"><strong>${r.portion}</strong></td>` : ''}${E.ri ? `<td class="num">${r.ri || ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>
          ${anz ? '<div class="nl-dim nl-hint" data-tip="' + flMsg('ui.nl.numbers.anz_tip', null, "Energy from fat 37, carbohydrate and protein 17, fibre 8 kJ/g. Carbohydrate leaves the fibre out.") + '">' + flMsg('ui.nl.numbers.anz_hint', null, "As declared, to 3 significant figures.") + '</div>' : '<div class="nl-dim nl-hint" data-tip="' + flMsg('ui.nl.numbers.eu_tip', null, "Energy from the EU factors (fat 37 kJ / 9 kcal, carbohydrate and protein 17 / 4, fibre 8 / 2). Carbohydrate leaves the fibre out. Salt = sodium × 2.5.") + '">' + flMsg('ui.nl.numbers.eu_hint', null, "As declared. Carbohydrate without fibre; salt from sodium.") + '</div>'}` : `<div class="table-wrapper"><table class="nl-table" data-std="nlNumbers" data-std-sort="off"><thead><tr><th>${flMsg('ui.nl.numbers.nutrient', null, "Nutrient")}</th><th class="num">${flMsg('ui.nl.numbers.per100', null, "Per 100 g")}${c.yield ? flMsg('ui.nl.numbers.sold', null, " sold") : ''}</th><th class="num">${flMsg('ui.nl.numbers.per_pre', null, "Per ")}${per}</th><th class="num">${flMsg('ui.nl.numbers.on_label', null, "On label")}</th><th class="num">${flMsg('ui.nl.panel.dv_short', null, "% DV")}</th></tr></thead><tbody>${tbl}</tbody></table></div>`}
        </div>
      </div>`}
    </div>
    <div class="nl-main">
      <div class="card">
        <div class="card-header"><h2>${supp ? flMsg('ui.audit.value.supplement_facts', null, "Supplement Facts") : eu || anz ? flMsg('ui.nl.view.nutrition', null, "Nutrition") : flMsg('ui.audit.value.nutrition_facts', null, "Nutrition Facts")} <span class="nl-sub">${supp ? 'US' : regionName}</span></h2>
          <div class="nl-actions"><span id="nl-fmt-saved" class="fl-saved-tick" role="status"></span>
            <button class="btn btn-secondary btn-sm" onclick="flNlSavePng('${id}')">${flMsg('ui.nl.main.save_png', null, "Save PNG")}</button>
            <button class="btn btn-secondary btn-sm" onclick="flNlPrint('${id}')">${flMsg('ui.nl.main.print', null, "Print")}</button>
          </div></div>
        <div class="card-body nl-stage"><style>${FL_NL_PANEL_CSS}</style>${fmt}${flNlPanelHtml(f, c)}
          ${!supp && !eu && !anz && !ca && sim.use === 'dual' && sim.servings > 3 ? `<div class="nl-note warn nl-dual-warn">${flMsg('ui.nl.main.dual_warn', { p0: _nlFmt(sim.servings) }, "Dual columns are meant for packages of 2 to 3 servings. This one has {{p0}}.")}</div>` : ''}
          ${eu || anz || ca || supp ? '' : `<div class="nl-per100" data-tip="${flMsg('ui.nl.main.per100_tip', null, "The Params tab's Energy is per 100 g. The label is per serving, rounded.")}">${flMsg('ui.nl.main.unrounded', null, "Unrounded: ")}${_nlFmt(c.per100.energy)} kcal / 100 g${c.yield ? flMsg('ui.nl.cost.as_sold_short', null, " as sold") : ''}${g === 100 && sv.unit === 'g' ? '' : ` · ${_nlFmt(c.per100.energy * g / 100)} kcal / ${per}`}</div>
`}
          <div class="nl-dim nl-legal">${flMsg('ui.nl.main.legal', null, "Calculated from ingredient data. Check before you print packaging.")}</div>
        </div>
      </div>
    </div>
  </div>`, id);
}

// Amber notes on or off (Jun, 17 Nov: "a global switch to hide/unhide amber warnings in Label tab"). Per person, every
// formula, synced with the other view preferences. Off hides the notes about missing data; the allergen check and the
// "no label yet" note (the tab's only content then) always show, and a quiet line says how many are hidden.
function flNlNotesOn() { try { return localStorage.getItem('formlab_nl_notes') !== 'off'; } catch (_) { return true; } }
function flNlSetNotes(fid, on) {
  if (typeof saveViewPref === 'function') saveViewPref('formlab_nl_notes', on ? 'on' : 'off');
  else try { localStorage.setItem('formlab_nl_notes', on ? 'on' : 'off'); } catch (_) {}
  const f = (db.formulations || []).find(x => x.id === fid), el = document.getElementById('tab-label');
  if (f && el) el.innerHTML = flNlTabHtml(f);
}
function _nlNotesWrap(html, id) {
  if (flNlNotesOn()) return html;
  const n = (html.match(/class="nl-note warn(?![^"]*\bnl-keep\b)/g) || []).length;
  // The count sits beside the switch (Jun, 11 Dec: "should be in the same row as Notes").
  const line = n ? `<span class="nl-notes-hidden">${flMsg('ui.nl.notes.hidden', { p0: n }, "{{p0}} hidden")}</span>` : '';
  return `<div class="nl-notes-off">${html.replace('<!--nl-hidden-->', line)}</div>`;
}
function flNlView() { try { return localStorage.getItem('formlab_nl_view') === 'cost' && !(typeof flCostHidden === 'function' && flCostHidden()) ? 'cost' : 'nutrition'; } catch (_) { return 'nutrition'; } }
function flNlSetView(fid, v) {
  try { localStorage.setItem('formlab_nl_view', v === 'cost' ? 'cost' : 'nutrition'); } catch (_) {}
  const f = (db.formulations || []).find(x => x.id === fid), el = document.getElementById('tab-label');
  if (f && el) el.innerHTML = flNlTabHtml(f);
}
// Redraw the tab from the formula as it is now, e.g. on coming back from Composition after a sell price changed (11h).
// Not while a field in it has the focus: that would throw away what is being typed.
function flNlRepaint() {
  const el = document.getElementById('tab-label'), f = el && (db.formulations || []).find(x => x.id === el.dataset.fid);
  if (!f || !el || el.contains(document.activeElement)) return;
  // A cosmetic formula's Label tab holds the INCI list (js/fragrance.js), not a nutrition panel.
  if (typeof flLabelTabHtml === 'function') { el.innerHTML = flLabelTabHtml(f); return; }
  if (!flNlHasFoodData(f)) { if (typeof flInciTabHtml === 'function') el.innerHTML = flInciTabHtml(f); return; }
  el.innerHTML = flNlTabHtml(f);
}
// French names (Jun, 12 Dec: "build it"): one box per ingredient, under the French list, opened by itself while any is
// missing. Each saves to that ingredient's label_name_fr custom field, so every formula that uses it gets the name.
function _nlFrNamesHtml(f, fr) {
  const items = _nlStatementItems(f);
  if (!items.length) return '';
  const rows = items.map((it, n) => `<label class="nl-fr-row" for="nl-fr-${n}"><span>${esc(it.name)}</span><input id="nl-fr-${n}" type="text" lang="fr" maxlength="120" value="${esc(it.nameFr)}" placeholder="${esc(it.name)}" onchange="flNlSetFr('${f.id}','${it.id}',this.value)"></label>`).join('');
  return `<details class="nl-fr-names"${fr.missing.length ? ' open' : ''}><summary>${flMsg('ui.nl.fr.names', null, "French names")}</summary><div class="nl-fr-grid">${rows}</div></details>`;
}
const _nlFrMissingText = fr => (fr.missing.length === fr.count ? flMsg('ui.nl.fr.none', null, "No French names yet") : fr.missing.length === 1 ? flMsg('ui.nl.fr.missing_one', { p0: fr.count }, "1 of {{p0}} ingredients has no French name") : flMsg('ui.nl.fr.missing_many', { p0: fr.missing.length, p1: fr.count }, "{{p0}} of {{p1}} ingredients have no French name")) + flMsg('ui.nl.fr.add_below', null, ". Add them below.");
// Save one ingredient's French label name (label_name_fr), then redraw the tab. Blank removes it.
function flNlSetFr(fid, ingId, value) {
  const f = (db.formulations || []).find(x => x.id === fid), ing = (db.ingredients || []).find(x => x.id === ingId);
  const el = typeof document !== 'undefined' && document.getElementById('tab-label');
  if (!f || !ing) return;
  if (typeof flWriteRefused === 'function' && flWriteRefused(`flNlSetFr('${fid}')`)) { if (el) el.innerHTML = flNlTabHtml(f); return; }
  const v = String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, 120);   // a pasted tab or line break is a space
  const rest = (ing.customFields || []).filter(c => !(c && /^label[ _]?name[ _]?fr$/i.test(String(c.name || '').trim())));
  const had = (ing.customFields || []).find(c => c && /^label[ _]?name[ _]?fr$/i.test(String(c.name || '').trim()));
  if ((had ? String(had.value || '').trim() : '') === v) return;
  updateIngredient(ingId, { customFields: v ? [...rest, { ...(had || {}), name: had ? had.name : 'label_name_fr', value: v }] : rest });
  // Only the French lines change, in place: a redraw would drop the focus on Tab to the next box. (Chrome has already
  // moved the focus off the box when its change event runs, so "is a box focused" can't decide it; Dan, 12 Dec.)
  if (!el) return;
  if (!el.querySelector('.nl-fr-names')) { el.innerHTML = flNlTabHtml(f); return; }
  const fr = flNlCaFrStatement(f), line = el.querySelector('.nl-fr'), note = el.querySelector('.nl-fr-missing');
  if (line) line.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.nutrition-label.html.template.e805fddba8", { defaultValue: "<strong>Ingrédients{{p0}}</strong> {{p1}}", p0: FL_NL_FR_COLON, p1: esc(fr.plain) }) : (`<strong>Ingrédients${FL_NL_FR_COLON}</strong> ${esc(fr.plain)}`));
  if (note) { if (fr.missing.length) note.firstChild.textContent = _nlFrMissingText(fr); else note.remove(); }
}
// Save one serving field on the formula, then redraw the tab.
function flNlSet(fid, key, value) {
  const f = (db.formulations || []).find(x => x.id === fid);
  if (!f || !['serving', 'unit', 'format', 'region', 'yield', 'pack', 'goal', 'labor', 'batch', 'overhead', 'ri', 'household', 'householdFr', 'servings', 'kind', 'declare', 'blend', 'sources', 'claim', 'perDay', 'population'].includes(key)) return;
  // A role that can't edit formulas (Team Technician, QA reviewer, Viewer) is refused before anything changes, and the
  // tab is drawn again so a typed field shows the saved value (Team, 12 Dec: Leo's region moved; the server refused it).
  if (typeof flWriteRefused === 'function' && flWriteRefused(`flNlSet('${fid}')`)) {
    const el = typeof document !== 'undefined' && document.getElementById('tab-label');
    if (el) el.innerHTML = flNlTabHtml(f);
    return;
  }
  const l = { ...(f.label || {}) };
  if (key === 'serving') { const n = parseFloat(String(value).replace(',', '.')); if (Number.isFinite(n) && n > 0 && n <= FL_NL_MAX_SERVING) l.serving = n; else { delete l.serving; if (String(value).trim() && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.nutrition-label.message.toast.14442f8a04", { defaultValue: "Serving size: 0 to {{p0}}.", p0: FL_NL_MAX_SERVING }) : ('Serving size: 0 to ' + FL_NL_MAX_SERVING + '.'))); } }
  else if (key === 'format') { if (['simplified', 'tabular', 'linear', 'dual'].includes(value)) l.format = value; else delete l.format; }
  else if (key === 'yield') { const n = parseFloat(String(value).replace(',', '.')); if (Number.isFinite(n) && n >= FL_NL_YIELD[0] && n <= FL_NL_YIELD[1] && n !== 100) l.yield = n; else { delete l.yield; if (String(value).trim() && n !== 100 && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.nutrition-label.message.toast.2b7627fcfa", { defaultValue: "Cooking yield: {{p0}} to {{p1}} %.", p0: FL_NL_YIELD[0], p1: FL_NL_YIELD[1] }) : ('Cooking yield: ' + FL_NL_YIELD[0] + ' to ' + FL_NL_YIELD[1] + ' %.'))); } }
  else if (key === 'goal') { const n = parseFloat(String(value).replace(',', '.')); if (Number.isFinite(n) && n >= 1 && n <= 99) l.goal = n; else { delete l.goal; if (String(value).trim() && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.nutrition-label.message.toast.9c6f800ef0", { defaultValue: "Margin goal: 1 to 99 %." }) : ('Margin goal: 1 to 99 %.'))); } }
  else if (key === 'ri') { if (value === 'on') l.ri = true; else delete l.ri; }
  else if (key === 'kind') { if (value === 'supplement') l.kind = 'supplement'; else delete l.kind; }
  else if (key === 'population') { if (FL_NL_POPS[value]) l.population = value; else delete l.population; }
  else if (key === 'perDay') { const n = parseInt(value, 10); if (Number.isInteger(n) && n >= 2 && n <= 10) l.perDay = n; else delete l.perDay; }
  else if (key === 'sources') { if (value === 'off') l.sources = false; else delete l.sources; }
  else if (key === 'claim') {
    // "key|amount": a blank or zero amount clears the claim.
    const i = String(value).lastIndexOf('|'), k = String(value).slice(0, i), n = parseFloat(String(value).slice(i + 1).replace(',', '.'));
    const c = { ...(l.claims && typeof l.claims === 'object' ? l.claims : {}) };
    if (i > 0 && k.length <= 90) { if (Number.isFinite(n) && n > 0 && n <= 1e7) c[k] = n; else delete c[k]; }
    if (Object.keys(c).length) l.claims = c; else delete l.claims;
  }
  else if (key === 'blend') {
    const set = new Set(Array.isArray(l.blends) ? l.blends : []);
    if (set.has(value)) set.delete(value); else if (typeof value === 'string' && value) set.add(value);
    if (set.size) l.blends = [...set].slice(0, 20); else delete l.blends;
  }
  else if (key === 'declare') {
    // A tick toggles one ingredient: named on the panel, or back in the ingredient list.
    const set = new Set(Array.isArray(l.declare) ? l.declare : []);
    if (set.has(value)) set.delete(value); else if (typeof value === 'string' && value) set.add(value);
    if (set.size) l.declare = [...set].slice(0, 60); else delete l.declare;
  }
  else if (key === 'batch') { const n = parseFloat(String(value).replace(',', '.')); if (Number.isFinite(n) && n >= 0.001 && n <= FL_NL_PACK_MAX) l.batch = n; else { delete l.batch; if (String(value).trim() && n !== 0 && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.nutrition-label.message.toast.f4ea6a4d26", { defaultValue: "Batch size: 0.001 to {{p0}} kg.", p0: FL_NL_PACK_MAX.toLocaleString() }) : ('Batch size: 0.001 to ' + FL_NL_PACK_MAX.toLocaleString() + ' kg.'))); } }
  else if (key === 'overhead') { const n = parseFloat(String(value).replace(',', '.')); if (Number.isFinite(n) && n > 0 && n <= FL_NL_OVERHEAD_MAX) l.overhead = n; else { delete l.overhead; if (String(value).trim() && n !== 0 && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.nutrition-label.message.toast.c2b832a280", { defaultValue: "Overhead: 0 to {{p0}} %.", p0: FL_NL_OVERHEAD_MAX }) : ('Overhead: 0 to ' + FL_NL_OVERHEAD_MAX + ' %.'))); } }
  else if (key === 'pack' || key === 'labor') {
    const n = parseFloat(String(value).replace(',', '.'));
    if (Number.isFinite(n) && n > 0 && n <= FL_NL_PACK_MAX) { const k0 = flNlCost(f); l[key] = { value: n, currency: (k0.ok && k0.currency) || (typeof getDisplayCurrency === 'function' && getDisplayCurrency()) || 'USD' }; }
    else { delete l[key]; if (String(value).trim() && n !== 0 && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.nutrition-label.message.toast.477788edfa", { defaultValue: "{{p0}}: 0 to {{p1}}.", p0: key === 'labor' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.nutrition-label.message.toast.e4acf0e8d4", { defaultValue: "Labor" }) : ('Labor')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.nutrition-label.message.toast.3d3b7444fb", { defaultValue: "Packaging" }) : ('Packaging')), p1: FL_NL_PACK_MAX.toLocaleString() }) : ((key === 'labor' ? 'Labor' : 'Packaging') + ': 0 to ' + FL_NL_PACK_MAX.toLocaleString() + '.'))); }
  }
  else if (key === 'region') { if (['eu', 'uk', 'anz', 'ca'].includes(value)) l.region = value; else delete l.region; }
  else if (key === 'unit') { if (value === 'mL') l.unit = 'mL'; else delete l.unit; }
  else { const t = String(value || '').trim().slice(0, key === 'household' || key === 'householdFr' ? 80 : 40); if (t) l[key] = t; else delete l[key]; }
  f.label = l;
  const saved = typeof _fmlSyncSave === 'function' && _fmlSyncSave(f, ['label']);
  // The redraw replaces every field. From a typed field it waits one tick, so the focus has already moved to the field
  // the person tabbed or clicked to, and then puts the focus back there (11h: "make sure cost input boxes are steady").
  const paint = () => {
    const el = document.getElementById('tab-label');
    const act = el && document.activeElement && el.contains(document.activeElement) ? document.activeElement : null;
    // A control without an id (the g / mL buttons right after Serving size, dogfood 12 Dec) is found again by its place.
    const FOC = 'input, select, textarea, button';
    const aid = act ? act.id : '', at = act && !aid ? [...el.querySelectorAll(FOC)].indexOf(act) : -1;
    if (el) el.innerHTML = flNlTabHtml(f);
    const n = aid ? document.getElementById(aid) : at >= 0 && el ? el.querySelectorAll(FOC)[at] : null;
    if (n && typeof n.focus === 'function') { n.focus({ preventScroll: true }); if (n.tagName === 'INPUT' && typeof n.select === 'function') n.select(); }
    _nlTick();
  };
  const _nlTick = () => {
  if (saved && typeof flSavedTick === 'function') flSavedTick(key === 'format' || key === 'region' || key === 'ri' ? 'nl-fmt-saved' : ['pack', 'goal', 'labor', 'batch', 'overhead'].includes(key) ? 'nl-cost-saved' : 'nl-saved');
  };
  const ev = typeof window !== 'undefined' ? window.event : null;
  if (ev && ev.type === 'change' && typeof setTimeout === 'function') setTimeout(paint, 0); else paint();
}

function _nlFile(f) { return (_nlSettings(f).supp ? 'supplement-facts-' : 'nutrition-facts-') + String(f.uid || f.name || 'formula').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase(); }
function _nlGate() {
  if (typeof hasFeature === 'function' && !hasFeature('formulations.nutritionLabel')) { if (typeof proUpsell === 'function') proUpsell('formulations.nutritionLabel'); return false; }
  return true;
}
function flNlCopyStatement(fid) {
  if (!_nlGate()) return;
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', flMsg('ui.nl.export.stmt', null, "an ingredient statement"), { records: (db.formulations || []).filter(x => x.id === fid), format: 'text' })) return;   // what members can take out (0114); EX1
  const f = (db.formulations || []).find(x => x.id === fid);
  if (!f) return;
  const text = _nlStatementText(f);
  const done = () => { if (typeof toast === 'function') toast(flMsg('ui.nl.toast.copied', null, "Ingredient statement copied.")); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => { if (typeof toast === 'function') toast(flMsg('ui.nl.toast.copy_fail', null, "Couldn’t copy. Select the text instead.")); });
}
function flNlSavePng(fid) {
  if (!_nlGate()) return;
  if (typeof flExportAllowed === 'function' && !flExportAllowed('image', flMsg('ui.nl.export.image', null, "a nutrition label image"), { records: (db.formulations || []).filter(x => x.id === fid), format: 'PNG' })) return;   // what members can take out (0114); EX1
  const f = (db.formulations || []).find(x => x.id === fid);
  const el = document.getElementById('nl-pack') || document.getElementById('nl-panel');
  if (!f || !el) return;
  if (typeof html2canvas !== 'function') { if (typeof toast === 'function') toast(flMsg('ui.nl.toast.png_lib', null, "PNG export needs the html2canvas library, which didn’t load.")); return; }
  html2canvas(el, { backgroundColor: 'white', scale: 4, useCORS: true }).then(canvas => {
    canvas.toBlob(blob => {
      if (!blob) { if (typeof toast === 'function') toast(flMsg('ui.nl.toast.png_fail', null, "Couldn’t generate PNG.")); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = _nlFile(f) + '.png';
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    }, 'image/png');
  }).catch(() => { if (typeof toast === 'function') toast(flMsg('ui.nl.toast.png_fail', null, "Couldn’t generate PNG.")); });
}
// The panel's own look, shared by the page and the print window (always black on white, whatever the theme).
// The thick rules are borders, not background fills: a browser leaves backgrounds off paper unless "Background
// graphics" is ticked, and the bars went missing from prints (Jun, 17 Nov).
const FL_NL_PANEL_CSS = `.nl-panel{box-sizing:border-box;width:280px;padding:4px 7px 6px;border:1.5px solid #000;background:rgb(255,255,255);color:#000;font:400 11.5px/1.25 Helvetica,Arial,sans-serif;text-align:left}
.nl-panel *{box-sizing:border-box}.nl-panel b{font-weight:800}
.nl-title{font-weight:900;font-size:35px;line-height:1.02;letter-spacing:-.6px;border-bottom:1px solid #000;padding-bottom:2px;white-space:nowrap}
.nl-servings{font-size:13px;padding-top:3px}
.nl-serving{display:flex;justify-content:space-between;gap:10px;font-weight:800;font-size:13.5px;line-height:1.15;padding-bottom:2px}
.nl-serving span:first-child{flex:none;white-space:nowrap}.nl-serving span:last-child{min-width:0;text-align:left;overflow-wrap:anywhere}
.nl-t-serv,.nl-lin,.nl-eu th{overflow-wrap:anywhere}
.nl-serving.nl-flow{display:block;overflow-wrap:anywhere}
.nl-bar{height:0;border-top:0 solid #000}.nl-bar-l{border-top-width:9px}.nl-bar-m{border-top-width:4px}
.nl-aps{font-weight:800;font-size:10.5px;line-height:1.35;padding:3px 0 2px}
.nl-cal{display:flex;justify-content:space-between;align-items:flex-end;font-weight:900;font-size:26px;line-height:1.1;padding-bottom:1px}
.nl-cal span:last-child{font-size:38px;line-height:1;margin-top:-14px}
.nl-dvh{text-align:right;font-weight:800;font-size:10.5px;padding:2px 0;border-bottom:1px solid #000}
.nl-row{display:flex;justify-content:space-between;gap:8px;padding:2px 0;border-bottom:1px solid #000}
.nl-row.nl-in1{padding-left:14px}.nl-row.nl-in2{padding-left:28px;margin-left:0}
.nl-panel .nl-bar + .nl-row{border-top:0}.nl-panel .nl-row:has(+ .nl-bar){border-bottom:0}
.nl-foot{font-size:9px;line-height:1.2;padding-top:4px}
.nl-panel.nl-tab{width:740px;display:grid;grid-template-columns:154px minmax(0,1fr) 104px;column-gap:10px;padding:5px 8px 6px;align-items:start}
.nl-tab .nl-title{font-size:31px;line-height:.98;border-bottom:0;padding-bottom:3px;white-space:normal}
.nl-tab .nl-servings{font-size:11.5px;padding-top:0}.nl-t-serv{font-size:12px;line-height:1.2;padding:1px 0 3px}
.nl-t-cal{display:flex;justify-content:space-between;align-items:flex-end;gap:6px;font-size:11px;line-height:1.15;padding-top:3px}
.nl-t-cal b{font-weight:900;font-size:19px}.nl-t-num{font-weight:900;font-size:36px;line-height:.9}
.nl-t-cols{display:grid;grid-template-columns:1fr 1fr;column-gap:12px}
.nl-t-h{display:flex;justify-content:space-between;gap:6px;font-weight:800;font-size:9.5px;padding:1px 0 2px;border-bottom:4px solid #000}
.nl-t-col .nl-row:last-child{border-bottom:0}
.nl-t-micro{font-size:10.5px;padding-top:3px;line-height:1.35}.nl-t-mi{white-space:nowrap}
.nl-tab .nl-row{white-space:nowrap}.nl-tab .nl-row.nl-in1{padding-left:10px}.nl-tab .nl-row.nl-in2{padding-left:20px}
.nl-tab .nl-t-foot{padding-top:2px;align-self:center}
.nl-tab .nl-t-left,.nl-tab .nl-t-mid{display:contents}
.nl-tab .nl-t-left>*{grid-column:1}.nl-tab .nl-t-mid>*{grid-column:2}
.nl-tab .nl-t-left>.nl-bar,.nl-tab .nl-t-mid>.nl-bar{grid-row:4}.nl-tab .nl-t-cal,.nl-tab .nl-t-micro{grid-row:5}
.nl-tab .nl-title{grid-row:1}.nl-tab .nl-servings{grid-row:2}.nl-tab .nl-t-serv{grid-row:3;align-self:end}.nl-tab .nl-t-cols{grid-row:1 / 4}
.nl-tab .nl-t-foot{grid-column:3;grid-row:1 / 6}
.nl-panel.nl-lin{width:430px;padding:5px 8px 6px;font-size:11px;line-height:1.3}
.nl-l-t{font-weight:900;font-size:19px;line-height:1;letter-spacing:-.3px;margin-right:2px}.nl-l-c{font-weight:900;font-size:13px}
.nl-panel.nl-dual{width:380px}
.nl-d-row{display:grid;grid-template-columns:minmax(0,1fr) var(--da,46px) 40px var(--dc,52px) 40px;align-items:end;padding:2px 0;border-bottom:1px solid #000}
.nl-d-row.nl-in1 .nl-d-n{padding-left:12px}.nl-d-row.nl-in2 .nl-d-n{padding-left:24px}
.nl-d-a,.nl-d-p{text-align:right;white-space:nowrap}.nl-d-a{border-left:1px solid #000;margin:-2px 0;padding:2px 0;align-self:stretch;display:flex;align-items:flex-end;justify-content:flex-end}.nl-d-p{padding-right:3px}
.nl-d-row .nl-d-p:last-child{padding-right:0}
.nl-d-h{font-weight:800;font-size:10px}
.nl-d-cal{grid-template-columns:minmax(0,1fr) calc(var(--da,46px) + 40px) calc(var(--dc,52px) + 40px);border-bottom:0;padding-bottom:1px}
.nl-d-cal .nl-d-n b{font-weight:900;font-size:24px;line-height:1}
.nl-d-k{display:flex;flex-direction:column;align-items:flex-end;justify-content:flex-end;align-self:stretch;margin:-2px 0 -1px;padding:2px 3px 1px 0;border-left:1px solid #000}.nl-d-k:last-child{padding-right:0}
.nl-d-k small{font-weight:800;font-size:9.5px}.nl-d-k b{font-weight:900;font-size:30px;line-height:1}
.nl-panel .nl-bar + .nl-d-row{border-top:0}.nl-panel .nl-d-row:has(+ .nl-bar){border-bottom:0}
.nl-panel.nl-sf{width:300px}.nl-sf .nl-title{font-size:31px}
.nl-s-serv{font-size:12px;line-height:1.3;padding-top:2px}
.nl-s-row{display:grid;grid-template-columns:minmax(0,1fr) 70px 64px;column-gap:8px;align-items:end;padding:2px 0;border-bottom:1px solid #000}
.nl-s-row span + span{text-align:right;white-space:nowrap}.nl-s-row.nl-in1 span:first-child{padding-left:12px}.nl-s-row.nl-in2 span:first-child{padding-left:24px}
.nl-s-h{font-weight:800;font-size:9.5px}.nl-s-h>span:first-child{display:none}.nl-s-h>span:nth-child(2){grid-column:1 / 3}
.nl-panel .nl-bar + .nl-s-row{border-top:0}.nl-panel .nl-s-row:has(+ .nl-bar){border-bottom:0}
.nl-s-empty{padding:6px 0;font-size:11px}
.nl-s-row.nl-s-blend{border-bottom:0}.nl-s-parts{font-size:10.5px;line-height:1.3;padding:0 0 3px 12px;border-bottom:1px solid #000}
.nl-panel .nl-s-parts:has(+ .nl-bar){border-bottom:0}
.nl-panel.nl-sf-day{width:380px}.nl-sf-day .nl-s-row{grid-template-columns:minmax(0,1fr) 62px 46px 62px 46px}.nl-sf-day .nl-s-h span{white-space:normal;line-height:1.15}
.nl-panel.nl-sf-pop{width:320px}.nl-sf-pop .nl-s-row{grid-template-columns:minmax(0,1fr) 70px 84px}.nl-sf-pop .nl-s-h span{white-space:normal;line-height:1.15}
.nl-panel.nl-sf-day.nl-sf-pop{width:420px}.nl-sf-day.nl-sf-pop .nl-s-row{grid-template-columns:minmax(0,1fr) 62px 72px 62px 72px}
.nl-panel.nl-eu{width:316px;padding:0;border-width:1px}
.nl-eu table{width:100%;table-layout:fixed;border-collapse:collapse;margin:0;background:none;font:400 11.5px/1.25 Helvetica,Arial,sans-serif}
.nl-eu th,.nl-eu td{padding:3px 5px;border:0;border-bottom:1px solid #000;background:none;color:#000;font:400 11.5px/1.25 Helvetica,Arial,sans-serif;text-align:right;vertical-align:bottom;text-transform:none;letter-spacing:0;white-space:nowrap}
.nl-panel.nl-eu th,.nl-panel.nl-eu td{background:rgb(255,255,255)!important;color:#000!important}
.nl-eu th{font-weight:700;border-bottom-width:1.5px;white-space:normal}.nl-eu th:first-child{width:38%}.nl-eu th:first-child,.nl-eu td:first-child{text-align:left}
.nl-eu th + th,.nl-eu td + td{border-left:1px solid #000}
.nl-eu tr:last-child td{border-bottom:0}.nl-ri th:first-child{width:37%}.nl-eu th.nl-e-ri{width:13%}.nl-eu.nl-ri td{white-space:normal}.nl-eu.nl-ri .nl-e-in td:first-child{padding-left:12px}.nl-eu .nl-e-note td{text-align:left;font-size:9.5px;white-space:normal}.nl-eu .nl-e-note td + td{border-left:0}.nl-eu .nl-e-in td:first-child{padding-left:16px}
.nl-panel.nl-anz{width:330px;padding:6px 8px 7px;border-width:1px}
.nl-a-t{font-weight:800;font-size:14px;letter-spacing:.4px;text-align:center;padding-bottom:4px;border-bottom:1px solid #000}
.nl-a-s{padding:4px 0;border-bottom:1.5px solid #000;line-height:1.35}
.nl-anz table{width:100%;table-layout:fixed;border-collapse:collapse;margin:0;background:none}
.nl-anz th,.nl-anz td{padding:2px 0 2px 4px;border:0;border-bottom:1px solid #000;background:rgb(255,255,255)!important;color:#000!important;font:400 11.5px/1.25 Helvetica,Arial,sans-serif;text-align:right;vertical-align:bottom;text-transform:none;letter-spacing:0;white-space:nowrap}
.nl-anz th{font-weight:700;font-size:10.5px;white-space:normal;border-bottom-width:1.5px}.nl-anz th:first-child{width:30%}.nl-anz th:first-child,.nl-anz td:first-child{text-align:left;padding-left:0}
.nl-anz tr:last-child td{border-bottom:0}.nl-anz .nl-a-in td:first-child{padding-left:10px}
.nl-a-n{margin-top:3px;padding-top:3px;border-top:1px solid #000;font-size:9.5px;line-height:1.3}
.nl-pack{display:flex;flex-direction:column;align-items:center;background:rgb(255,255,255);padding:8px}
.nl-fop{box-sizing:border-box;width:316px;margin-top:18px;color:#000;font:400 11px/1.2 Helvetica,Arial,sans-serif;text-align:center}
.nl-fop-h{font-weight:700;font-size:11.5px;margin-bottom:4px}
.nl-fop-row{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px}
.nl-fop-l{display:flex;flex-direction:column;align-items:center;gap:1px;padding:5px 2px 6px;border:1px solid #000;border-radius:14px;background:rgb(255,255,255)}
.nl-fop-l span{font-size:10.5px;line-height:14px}.nl-fop-l b,.nl-fop-l em{display:block;height:15px;line-height:15px}.nl-fop-l b{font-weight:800;font-size:12px;font-variant-numeric:tabular-nums}.nl-fop-l em{font-style:normal;font-weight:800;font-size:9.5px;letter-spacing:.3px}
.nl-fop-l i{font-style:normal;margin-top:3px;padding:2px 6px;border-radius:9px;background:rgb(255,255,255);font-weight:700;font-variant-numeric:tabular-nums}
.nl-fop-low{background:rgb(140,198,63)}.nl-fop-medium{background:rgb(255,191,0)}.nl-fop-high{background:rgb(230,60,47)}
.nl-fop-f{margin-top:5px;font-size:10px;line-height:1.35}
.nl-panel.nl-ca{width:300px;padding:5px 7px 6px}
.nl-c-t{font-weight:900;font-size:20px;line-height:1.05;letter-spacing:-.2px}
.nl-c-s{padding:3px 0 2px;border-bottom:1px solid #000;line-height:1.3}
.nl-c-cal{display:flex;justify-content:space-between;align-items:flex-end;gap:8px;padding:2px 0 3px;border-bottom:4px solid #000}
.nl-c-cal>span:first-child{font-size:15px}.nl-c-cal>span:first-child b{font-weight:800}.nl-c-dv{font-size:10px;font-weight:700;text-align:right;line-height:1.2}
.nl-c-row{display:flex;justify-content:space-between;align-items:flex-end;gap:8px;padding:1.5px 0;border-bottom:1px solid #000}
.nl-c-row>b{font-weight:800;white-space:nowrap;font-variant-numeric:tabular-nums}.nl-c-in .nl-c-n{padding-left:10px}.nl-c-b{font-weight:800}
.nl-c-st{align-items:center}.nl-c-st .nl-c-n{line-height:1.35}
.nl-c-rule{border-bottom-width:4px}
.nl-c-foot{border-top:3px solid #000;padding-top:3px;font-size:9.5px;line-height:1.35}.nl-c-foot b{font-weight:800}
.nl-hi{box-sizing:border-box;width:92px;margin-top:16px;border:1.5px solid #000;border-radius:4px;background:rgb(255,255,255);color:#000;font:400 11px/1.15 Helvetica,Arial,sans-serif;text-align:center;overflow:hidden}
.nl-hi-h{padding:5px 4px;font-weight:800;font-size:12px}
.nl-hi-b{padding:4px;border-top:1.5px solid #000;background:rgb(0,0,0);color:rgb(255,255,255);font-weight:800;font-size:11px}
.nl-hi-b + .nl-hi-b{border-top-color:rgb(255,255,255)}
.nl-hi-f{padding:3px 4px;border-top:1.5px solid #000;font-size:8.5px}`;
function flNlPrint(fid) {
  if (!_nlGate()) return;
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', flMsg('ui.nl.export.print', null, "a nutrition label print"), { records: (db.formulations || []).filter(x => x.id === fid), format: 'print' })) return;   // what members can take out (0114); EX1
  const f = (db.formulations || []).find(x => x.id === fid);
  if (!f) return;
  const s = flNlStatement(f);
  const win = typeof flOpenPrintWindow === 'function' ? flOpenPrintWindow('width=720,height=820') : null;
  if (!win) { if (typeof toast === 'function') toast(flMsg('ui.mdl.print_open_failed', null, "Couldn’t open the print view. Try again.")); return; }
  const css = `body{font:12px Helvetica,Arial,sans-serif;color:#000;margin:28px}h1{font-size:15px;margin:0 0 2px}.meta{font-size:11px;opacity:.65;margin-bottom:16px}
    .stmt{max-width:420px;margin-top:16px;font-size:11.5px;line-height:1.4}.stmt div{margin-bottom:4px}
    .cost{margin-top:14px;border-collapse:collapse;font-size:11.5px}.cost td{padding:2px 14px 2px 0}.cost td + td{text-align:right;font-weight:700}.cost caption{text-align:left;font-weight:700;padding-bottom:3px}
    ${FL_NL_PANEL_CSS}
    ${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}`;
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(f.name || (_nlSettings(f).supp ? flMsg('ui.audit.value.supplement_facts', null, "Supplement Facts") : flMsg('ui.audit.value.nutrition_facts', null, "Nutrition Facts")))}</title><style>${css}</style></head><body>
    <h1>${esc(f.name || '')}</h1><div class="meta">${esc([f.uid, flMsg('ui.nl.print.calc', null, "calculated from ingredient data"), flMsg('ui.nl.print.printed', null, "printed ") + new Date().toLocaleDateString()].filter(Boolean).join(' · '))}</div>
    ${flNlPanelHtml(f)}
    <div class="stmt">${_nlSettings(f).supp ? (() => { const p = flNlSuppStatement(f); return `${p.text ? `<div><b>${p.head}:</b> ${esc(p.text)}</div>` : ''}${p.contains.length ? `<div><b>${flMsg('ui.nl.stmt.html_contains_cap', null, "CONTAINS:")}</b> ${esc(p.contains.join(', '))}.</div>` : ''}`; })() : _nlSettings(f).region === 'ca' ? (() => { const es = flNlEuStatement(f, 'ca'), fr = flNlCaFrStatement(f); return es.plain ? `<div><b>${flMsg('ui.nl.stmt.html_ingredients', null, "Ingredients:")}</b> ${esc(es.plain)}</div>${es.allergens.length ? `<div><b>${flMsg('ui.nl.stmt.html_contains', null, "Contains:")}</b> ${esc(es.allergens.join(', '))}.</div>` : ''}<div lang="fr"><b>Ingrédients${FL_NL_FR_COLON}</b> ${esc(fr.plain)}</div>${fr.allergens.length ? `<div lang="fr"><b>Contient${FL_NL_FR_COLON}</b> ${esc(fr.allergens.join(', '))}.</div>` : ''}` : ''; })() : _nlSettings(f).region === 'anz' ? (() => { const es = flNlEuStatement(f, true); return es.html ? `<div><b>${flMsg('ui.nl.stmt.html_ingredients', null, "Ingredients:")}</b> ${es.html}</div>${es.allergens.length ? `<div><b>${flMsg('ui.nl.stmt.html_contains', null, "Contains:")}</b> ${esc(es.allergens.join(', '))}.</div>` : ''}` : ''; })() : ['eu', 'uk'].includes(_nlSettings(f).region) ? (() => { const es = flNlEuStatement(f); return es.html ? `<div><b>${flMsg('ui.nl.stmt.html_ingredients_cap', null, "INGREDIENTS:")}</b> ${es.html}</div>` : ''; })() : `${s.text ? `<div><b>${flMsg('ui.nl.stmt.html_ingredients_cap', null, "INGREDIENTS:")}</b> ${esc(s.text)}</div>` : ''}${s.contains.length ? `<div><b>${flMsg('ui.nl.stmt.html_contains_cap', null, "CONTAINS:")}</b> ${esc(s.contains.join(', '))}.</div>` : ''}`}</div>
    ${(() => { const cl = flNlCostLines(f); return cl.length ? `<table class="cost"><caption>${flMsg('ui.nl.print.cost_pre', null, "Cost to make (")}${(b => b.length > 1 ? _nlList(b) : flMsg('ui.nl.print.ing_only', null, "ingredients only"))(flNlCost(f).basis)})</caption>${cl.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>` : ''; })()}
    <script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`);
  win.document.close();
  if (typeof flPreparePrintWindow === 'function') flPreparePrintWindow(win);
}
