var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// Fragrance compliance — IFRA limits and EU fragrance allergens (Jun, 23 Nov; docs/FRAGRANCE_COMPLIANCE_SCOPE.md)
// ------------------------------------------------------------
// Phase 1, the data (free): the product category on a formula, a material's IFRA limits per category and its
// allergen content, each tied to the supplier document it was read from. Phase 2, the checks (Pro): a formula's
// Fragrance tab with every material's % in the product against its limit, the highest dosage that passes, and the
// regulated allergens summed across materials with the ones to name on the label.
//
// Two rules hold everywhere here:
//   1. No bundled limits. Every limit is one the lab typed from a certificate; FL_FR_ALLERGENS below is the EU's
//      list of names and CAS numbers (regulation text), with no limits in it.
//   2. Unknown is never a pass. A material with no limit row for the category, no allergen declaration, or a number
//      with no document behind it is listed, and the verdict cannot be "conforms" while one remains.
//
// Saved on the shared records:
//   formula.ifraCategory ('5A'), formula.productUse ('leave-on' | 'rinse-off'), formula.ifraDosagePct (2)
//   ingredient.fragranceDetails.ifraLimits [{ category: '5A' | 'all', maxPct } | { …, prohibited: true } |
//     { …, unrestricted: true }], .ifraAmendment ('51st'), .ifraCertDocId (one of ingredient.documents)
//   ingredient.fragranceAllergens [{ substance, cas, pct }]  ([] = "declares none"; absent = no declaration)
//   ingredient.allergenDeclDocId
// ============================================================

// IFRA product categories (Amendment 49 onward). The words are a reminder, not the Standard's definitions.
const FL_FR_CATEGORIES = ['1', '2', '3', '4', '5A', '5B', '5C', '5D', '6', '7A', '7B', '8', '9', '10A', '10B', '11A', '11B', '12'];
const FL_FR_CAT_WORDS = {
  '1': 'Lip products', '2': 'Deodorant, antiperspirant', '3': 'Eye and face products', '4': 'Fine fragrance',
  '5A': 'Body lotion', '5B': 'Face moisturizer', '5C': 'Hand cream', '5D': 'Baby cream, oil, talc', '6': 'Oral care',
  '7A': 'Rinse-off hair, hand contact', '7B': 'Leave-on hair', '8': 'Intimate and baby wipes', '9': 'Rinse-off soap, shampoo',
  '10A': 'Household, hand contact', '10B': 'Household sprays', '11A': 'Diapers, pads', '11B': 'Scented clothing',
  '12': 'No skin contact (candles, air care)',
};
const FL_FR_USES = { 'leave-on': flMsg('ui.frg.use_leave_on', null, "Leave-on"), 'rinse-off': flMsg('ui.frg.use_rinse_off', null, "Rinse-off") };
// Label when the allergen in the finished product is ABOVE this (% w/w): Annex III, column h.
const FL_FR_LABEL_OVER = { 'leave-on': 0.001, 'rinse-off': 0.01 };
// A stored or passed value is a use only when it is one of the two keys themselves: FL_FR_USES['constructor'] is truthy.
// Category 12 (candles, air care) has no skin contact: the cosmetic leave-on / rinse-off labelling does not apply.
const _frgUseApplies = (cat) => String(cat || '').toUpperCase() !== '12';
const _frgIsUse = (v) => typeof v === 'string' && Object.prototype.hasOwnProperty.call(FL_FR_USES, v);

// The individually labelled fragrance allergens: Annex III of Regulation (EC) No 1223/2009 as amended by Regulation
// (EU) 2023/1545. [Annex III reference number, the name to print on the label, CAS numbers, other names].
// Entries 45 to 324 (the 17 replaced) and 327 to 371 (the 45 added) are from the 2023 regulation's Annex; the 19
// others are the entries of 67 to 92 it left as they were. Entries 79 and 83 (HICC, BMHCA) are gone: both are banned.
// Checked 23 Nov 2026 against the consolidated text of 24.04.2024 on EUR-Lex (CELEX 02009R1223-20240424): all 81
// reference numbers present, and every CAS number the same in both directions, the 19 older entries included.
const FL_FR_ALLERGENS = [
  [45, 'Benzyl Alcohol', ['100-51-6']],
  [46, '6-Methyl Coumarin', ['92-48-8'], ['6-Methylcoumarin']],
  [67, 'Amyl Cinnamal', ['122-40-7']],
  [69, 'Cinnamyl Alcohol', ['104-54-1']],
  [70, 'Citral', ['5392-40-5', '141-27-5', '106-26-3'], ['Geranial', 'Neral']],
  [71, 'Eugenol', ['97-53-0']],
  [72, 'Hydroxycitronellal', ['107-75-5']],
  [73, 'Isoeugenol', ['97-54-1', '5932-68-3', '5912-86-7'], ['trans-Isoeugenol', 'cis-Isoeugenol']],
  [74, 'Amylcinnamyl Alcohol', ['101-85-9']],
  [75, 'Benzyl Salicylate', ['118-58-1']],
  [76, 'Cinnamal', ['104-55-2'], ['Cinnamaldehyde']],
  [77, 'Coumarin', ['91-64-5']],
  [78, 'Geraniol', ['106-24-1']],
  [80, 'Anise Alcohol', ['105-13-5'], ['Anisyl Alcohol']],
  [81, 'Benzyl Cinnamate', ['103-41-3']],
  [82, 'Farnesol', ['4602-84-0']],
  [84, 'Linalool', ['78-70-6']],
  [85, 'Benzyl Benzoate', ['120-51-4']],
  [86, 'Citronellol', ['106-22-9', '26489-01-0', '1117-61-9', '7540-51-4']],
  [87, 'Hexyl Cinnamal', ['101-86-0']],
  [88, 'Limonene', ['138-86-3', '7705-14-8', '5989-27-5', '5989-54-8'], ['d-Limonene', 'l-Limonene', 'dl-Limonene', 'Dipentene']],
  [89, 'Methyl 2-Octynoate', ['111-12-6'], ['Methyl Heptine Carbonate']],
  [90, 'Alpha-Isomethyl Ionone', ['127-51-5']],
  [91, 'Evernia Prunastri Extract', ['90028-68-5'], ['Oakmoss Extract']],
  [92, 'Evernia Furfuracea Extract', ['90028-67-4'], ['Treemoss Extract']],
  [109, 'Pinus Mugo', ['90082-72-7'], ['Pinus Mugo Leaf Oil', 'Pinus Mugo Twig Leaf Extract', 'Pinus Mugo Twig Oil']],
  [114, 'Pinus Pumila', ['97676-05-6'], ['Pinus Pumila Needle Extract', 'Pinus Pumila Twig Leaf Extract', 'Pinus Pumila Twig Leaf Oil']],
  [122, 'Cedrus Atlantica Oil/Extract', ['92201-55-3', '8023-85-6'], ['Cedrus Atlantica Bark Extract', 'Cedrus Atlantica Bark Oil', 'Cedrus Atlantica Bark Water', 'Cedrus Atlantica Leaf Extract', 'Cedrus Atlantica Wood Extract', 'Cedrus Atlantica Wood Oil']],
  [124, 'Turpentine', ['9005-90-7', '8006-64-2', '8052-14-0']],
  [131, 'Alpha-Terpinene', ['99-86-5']],
  [133, 'Terpinolene', ['586-62-9']],
  [154, 'Myroxylon Pereirae Oil/Extract', ['8007-00-9'], ['Myroxylon Balsamum Pereirae Balsam Extract', 'Myroxylon Balsamum Pereirae Balsam Oil', 'Myroxylon Pereirae Oil', 'Myroxylon Pereirae Resin Extract', 'Myroxylon Pereirae Resin', 'Balsam Peru']],
  [157, 'Rose Ketones', ['43052-87-5', '23726-94-5', '24720-09-0', '23696-85-7', '57378-68-4', '71048-82-3', '23726-92-3', '23726-91-2'], ['Alpha-Damascone', 'Beta-Damascone', 'Delta-Damascone', 'Damascenone', 'Rose Ketone 1', 'Rose Ketone 2', 'Rose Ketone 3', 'Rose Ketone 4']],
  [175, '3-Propylidenephthalide', ['17369-59-4']],
  [196, 'Lippia Citriodora Absolute', ['8024-12-2', '85116-63-8'], ['Verbena Absolute']],
  [324, 'Methyl Salicylate', ['119-36-8']],
  [327, 'Acetyl Cedrene', ['32388-55-9']],
  [328, 'Amyl Salicylate', ['2050-08-0']],
  [329, 'Anethole', ['104-46-1', '4180-23-8'], ['trans-Anethole']],
  [330, 'Benzaldehyde', ['100-52-7']],
  [331, 'Camphor', ['76-22-2', '21368-68-3', '464-49-3', '464-48-2']],
  [332, 'Beta-Caryophyllene', ['87-44-5']],
  [333, 'Carvone', ['99-49-0', '6485-40-1', '2244-16-8']],
  [334, 'Dimethyl Phenethyl Acetate', ['151-05-3'], ['Dimethylbenzyl Carbinyl Acetate']],
  [335, 'Hexadecanolactone', ['109-29-5']],
  [336, 'Hexamethylindanopyran', ['1222-05-5']],
  [337, 'Linalyl Acetate', ['115-95-7']],
  [338, 'Menthol', ['89-78-1', '1490-04-6', '2216-51-5', '15356-60-2'], ['l-Menthol', 'd-Menthol', 'dl-Menthol']],
  [339, 'Trimethylcyclopentenyl Methylisopentenol', ['67801-20-1']],
  [340, 'Salicylaldehyde', ['90-02-8']],
  [341, 'Santalol', ['11031-45-1', '115-71-9', '77-42-9'], ['Alpha-Santalol', 'Beta-Santalol']],
  [342, 'Sclareol', ['515-03-7']],
  [343, 'Terpineol', ['8000-41-7', '98-55-5', '138-87-4', '586-81-2'], ['Alpha-Terpineol', 'Beta-Terpineol', 'Gamma-Terpineol']],
  [344, 'Tetramethyl Acetyloctahydronaphthalenes', ['54464-57-2', '54464-59-4', '68155-66-8', '68155-67-9']],
  [345, 'Trimethylbenzenepropanol', ['103694-68-4']],
  [346, 'Vanillin', ['121-33-5']],
  [347, 'Cananga Odorata Oil/Extract', ['83863-30-3', '8006-81-3', '68606-83-7', '93686-30-7'], ['Cananga Odorata Flower Extract', 'Cananga Odorata Flower Oil', 'Ylang Ylang Oil']],
  [348, 'Cinnamomum Cassia Leaf Oil', ['8007-80-5', '84961-46-6']],
  [349, 'Cinnamomum Zeylanicum Bark Oil', ['8015-91-6', '84649-98-9']],
  [350, 'Citrus Aurantium Flower Oil', ['72968-50-4', '8028-48-6', '8016-38-4'], ['Citrus Aurantium Amara Flower Oil', 'Citrus Aurantium Dulcis Flower Oil']],
  [351, 'Citrus Aurantium Peel Oil', ['68916-04-1', '72968-50-4', '97766-30-8', '8028-48-6', '8008-57-9'], ['Citrus Aurantium Amara Peel Oil', 'Citrus Aurantium Dulcis Peel Oil', 'Citrus Sinensis Peel Oil']],
  [352, 'Citrus Aurantium Bergamia Peel Oil', ['8007-75-8', '89957-91-5', '68648-33-9', '85049-52-1'], ['Bergamot Oil']],
  [353, 'Citrus Limon Peel Oil', ['84929-31-7', '8008-56-8'], ['Lemon Oil']],
  [354, 'Lemongrass Oil', ['8007-02-1', '89998-16-3', '91844-92-7'], ['Cymbopogon Schoenanthus Oil', 'Cymbopogon Flexuosus Oil', 'Cymbopogon Citratus Leaf Oil']],
  [355, 'Eucalyptus Globulus Oil', ['97926-40-4', '8000-48-4'], ['Eucalyptus Globulus Leaf Oil', 'Eucalyptus Globulus Leaf/Twig Oil']],
  [356, 'Eugenia Caryophyllus Oil', ['8000-34-8', '8015-97-2', '84961-50-2'], ['Eugenia Caryophyllus Leaf Oil', 'Eugenia Caryophyllus Flower Oil', 'Eugenia Caryophyllus Stem Oil', 'Eugenia Caryophyllus Bud Oil', 'Clove Oil']],
  [357, 'Jasmine Oil/Extract', ['84776-64-7', '90045-94-6', '8022-96-6', '8024-43-9'], ['Jasminum Grandiflorum Flower Extract', 'Jasminum Officinale Oil', 'Jasminum Officinale Flower Extract']],
  [358, 'Juniperus Virginiana Oil', ['8000-27-9', '85085-41-2'], ['Juniperus Virginiana Wood Oil']],
  [359, 'Laurus Nobilis Leaf Oil', ['8002-41-3', '8007-48-5', '84603-73-6']],
  [360, 'Lavandula Oil/Extract', ['91722-69-9', '8022-15-9', '93455-96-0', '93455-97-1', '92623-76-2', '84776-65-8', '8000-28-0', '90063-37-9'], ['Lavandula Hybrida Oil', 'Lavandula Hybrida Extract', 'Lavandula Hybrida Flower Extract', 'Lavandula Intermedia Oil', 'Lavandula Intermedia Flower/Leaf/Stem Extract', 'Lavandula Intermedia Flower/Leaf/Stem Oil', 'Lavandula Angustifolia Oil', 'Lavandula Angustifolia Flower/Leaf/Stem Extract']],
  [361, 'Mentha Piperita Oil', ['8006-90-4', '84082-70-2'], ['Peppermint Oil']],
  [362, 'Mentha Viridis Leaf Oil', ['8008-79-5', '84696-51-5'], ['Spearmint Oil', 'Mentha Spicata Oil']],
  [363, 'Narcissus Extract', ['90064-26-9', '68917-12-4', '90064-27-0', '90064-25-8'], ['Narcissus Poeticus Extract', 'Narcissus Pseudonarcissus Flower Extract', 'Narcissus Jonquilla Extract', 'Narcissus Tazetta Extract']],
  [364, 'Pelargonium Graveolens Flower Oil', ['90082-51-2', '8000-46-2'], ['Geranium Oil']],
  [365, 'Pogostemon Cablin Oil', ['8014-09-3', '84238-39-1'], ['Patchouli Oil']],
  [366, 'Rose Flower Oil/Extract', ['8007-01-0', '90106-38-0', '93334-48-6', '84696-47-9', '84604-12-6', '84604-13-7', '92347-25-6'], ['Rosa Damascena Flower Oil', 'Rosa Damascena Flower Extract', 'Rosa Alba Flower Oil', 'Rosa Alba Flower Extract', 'Rosa Canina Flower Oil', 'Rosa Centifolia Flower Oil', 'Rosa Centifolia Flower Extract', 'Rosa Gallica Flower Oil', 'Rosa Moschata Flower Oil', 'Rosa Rugosa Flower Oil']],
  [367, 'Santalum Album Oil', ['8006-87-9', '84787-70-2'], ['Sandalwood Oil']],
  [368, 'Eugenyl Acetate', ['93-28-7']],
  [369, 'Geranyl Acetate', ['105-87-3']],
  [370, 'Isoeugenyl Acetate', ['93-29-8']],
  [371, 'Pinene', ['80-56-8', '7785-70-8', '127-91-3', '18172-67-3'], ['Alpha-Pinene', 'Beta-Pinene']],
].map(([ref, name, cas, aka]) => ({ ref, name, cas, aka: aka || [] }));

const FL_FR_NAME_MAX = 120, FL_FR_ROWS_MAX = 200, FL_FR_PASTE_MAX = 20000;   // a typed name, the rows of one table, a pasted table
const _frgKey = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');
const _frgCas = (s) => { const m = /\d{2,7}-\d{2}-\d/.exec(String(s == null ? '' : s)); return m ? m[0] : ''; };
let _frgByName = null, _frgByCas = null;
function _frgIndex() {
  if (_frgByName) return;
  _frgByName = new Map(); _frgByCas = new Map();
  FL_FR_ALLERGENS.forEach(a => {
    [a.name].concat(a.aka).forEach(n => { const k = _frgKey(n); if (k && !_frgByName.has(k)) _frgByName.set(k, a); });
    a.cas.forEach(c => { if (!_frgByCas.has(c)) _frgByCas.set(c, a); });   // a CAS two entries share goes to the first
  });
}
// The list entry a substance belongs to: by its name first (two citrus entries share CAS numbers), then by CAS.
function flFrAllergenFor(name, cas) {
  _frgIndex();
  return _frgByName.get(_frgKey(name)) || _frgByCas.get(_frgCas(cas)) || null;
}

// ── Reading an ingredient ───────────────────────────────────
const _frgNum = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
// The limit rows that can be used: a known category, and a max of 0 to 100 unless the row says otherwise.
function flFrLimitRows(ing) {
  const rows = ing && ing.fragranceDetails && Array.isArray(ing.fragranceDetails.ifraLimits) ? ing.fragranceDetails.ifraLimits : [];
  return rows.map(r => {
    if (!r || typeof r !== 'object') return null;
    const raw = String(r.category == null ? '' : r.category).trim(), category = raw.toLowerCase() === 'all' ? 'all' : raw.toUpperCase();
    if (category !== 'all' && !FL_FR_CATEGORIES.includes(category)) return null;
    if (r.unrestricted === true) return { category, kind: 'unrestricted' };
    const m = _frgNum(r.maxPct);
    if (r.prohibited === true || m === 0) return { category, kind: 'prohibited', maxPct: 0 };
    if (!(m > 0) || m > 100) return null;
    return { category, kind: 'limit', maxPct: m };
  }).filter(Boolean);
}
// This material's limit in a category: the row for that category, else its "all categories" row, else null (unknown).
function flFrIngLimit(ing, category) {
  const rows = flFrLimitRows(ing);
  return rows.find(r => r.category === category) || rows.find(r => r.category === 'all') || null;
}
// A material's allergen content. → { declared, auto, rows: [{ entry | null, name, cas, pct }] }
//   declared: a declaration is on file (an empty one says "none"). auto: a single substance on the EU list, 100% itself.
function flFrIngAllergens(ing) {
  if (ing && Array.isArray(ing.fragranceAllergens)) {
    const rows = ing.fragranceAllergens.map(r => {
      const pct = r ? _frgNum(r.pct) : NaN;
      if (!r || !(pct > 0) || pct > 100) return null;
      const entry = flFrAllergenFor(r.substance, r.cas);
      return { entry, name: entry ? entry.name : (_frgText(r.substance) || _frgText(r.cas)).slice(0, FL_FR_NAME_MAX), cas: _frgCas(r.cas) || (entry ? entry.cas[0] : ''), pct };
    }).filter(r => r && r.name);
    return { declared: true, auto: false, rows };
  }
  _frgIndex();
  const self = ing ? _frgByCas.get(_frgCas(ing.cas)) : null;
  if (self) return { declared: true, auto: true, rows: [{ entry: self, name: self.name, cas: _frgCas(ing.cas), pct: 100 }] };
  return { declared: false, auto: false, rows: [] };
}
// A fragrance material: its class or function says so, or it carries fragrance data. (A CAS on the EU list alone is
// not enough: see flFrIsListed.)
function flFrIsMaterial(ing) {
  if (!ing) return false;
  const fd = ing.fragranceDetails;
  if ((fd && Array.isArray(fd.ifraLimits) && fd.ifraLimits.length) || Array.isArray(ing.fragranceAllergens)) return true;
  // A food flavor shares the Fragrance class (the note pyramid) but is not an IFRA material until it carries IFRA data.
  if (/^flavou?r/i.test(String(ing.function || '').trim())) return false;
  if (ing.ingredientClass === 'fragrance' || /^fragrance$/i.test(String(ing.function || '').trim())) return true;
  return !!fd;
}
// A substance on the EU list by its CAS that nothing else marks as a fragrance material: benzyl alcohol as an epoxy
// accelerator, limonene as a cleaner's solvent. It is checked only in a cosmetic or fragrance product, in a formula
// with an IFRA category, or inside a fragrance oil.
function flFrIsListed(ing) {
  if (!ing) return false;
  _frgIndex();
  return _frgByCas.has(_frgCas(ing.cas));
}
// A cosmetic, personal-care or fragrance product, by what the formula says it is.
function flFrIsCosmetic(f) {
  return !!f && /\b(cosmetics?|personal[ -]care|toiletr(?:y|ies)|fragrances?|perfume\w*|parfum|cologne|lotions?|creams?|shampoos?|conditioners?|soaps?|serums?|deodorants?|body wash|lip|makeup|skin ?care|hair ?care)\b/i
    .test([f.regulatoryCategory, f.type, f.family, f.application].map(x => String(x || '')).join(' | '));
}
const _frgText = (v) => (typeof v === 'string' || typeof v === 'number') ? String(v).trim() : '';
const _frgName = (rec) => _frgText(rec && rec.name) || _frgText(rec && rec.uid) || flMsg('ui.frg.unnamed', null, "Unnamed");
const _frgIng = (id) => (typeof db !== 'undefined' && db.ingredients || []).find(i => i && i.id === id) || null;
const _frgFormula = (id) => (typeof db !== 'undefined' && db.formulations || []).find(f => f && f.id === id && !f.deleted) || null;
const _frgRows = (f) => (f && Array.isArray(f.composition) ? f.composition : []).filter(c => c && (c.ingredientId || c.formulationId));
// A fragrance oil: its type or family says fragrance, or at least half of it by weight is fragrance materials added
// directly (a premix that holds an oil is not one; the oil inside it is). Every ingredient inside an oil is checked,
// its solvent included.
function flFrIsOil(f) {
  if (!f) return false;
  if (/fragrance|perfum|parfum|cologne|eau de/i.test(String(f.type || '') + ' ' + String(f.family || ''))) return true;
  const rows = _frgRows(f);
  if (!rows.length) return false;
  const fr = _rowWtFractionsWithin(f, []);
  let share = 0;
  rows.forEach((c, i) => { if (!c.formulationId && flFrIsMaterial(_frgIng(c.ingredientId))) share += fr[i] || 0; });
  return share >= 0.5 - 1e-9;
}

// ── A formula's settings ────────────────────────────────────
const FL_FR_DOSAGE_MAX = 100;
function _frgSettings(f) {
  const cat = String((f && f.ifraCategory) || '').toUpperCase(), d = _frgNum(f && f.ifraDosagePct);
  return {
    category: FL_FR_CATEGORIES.includes(cat) ? cat : '',
    use: f && _frgIsUse(f.productUse) ? f.productUse : '',
    dosage: d > 0 && d <= FL_FR_DOSAGE_MAX ? d : 100,
  };
}

// ── The check ───────────────────────────────────────────────
// Every leaf ingredient of the formula with its weight share of the whole, through sub-formulas. A leaf knows whether
// it sits inside a fragrance oil, and which oil (the outermost one below the formula itself) it came through.
function _frgWalk(root) {
  const leaves = [], unresolved = [], oils = new Map();
  const maxDepth = typeof MAX_NESTING_DEPTH !== 'undefined' ? MAX_NESTING_DEPTH : 5;
  const rootOil = flFrIsOil(root);
  const walk = (f, w, path, depth, inOil, oilId) => {
    if (!f || !(w > 0)) return;
    if (depth > maxDepth) { unresolved.push({ reason: 'depth-limit' }); return; }
    const rows = _frgRows(f);
    if (!rows.length) return;
    const fr = _rowWtFractionsWithin(f, unresolved);
    rows.forEach((c, i) => {
      const x = fr[i] || 0;
      if (!(x > 0)) return;
      if (c.formulationId) {
        if (path.includes(c.formulationId)) { unresolved.push({ reason: 'cycle' }); return; }
        const child = _frgFormula(c.formulationId);
        if (!child) { unresolved.push({ reason: 'deleted-subformula' }); return; }
        const oil = inOil || flFrIsOil(child);
        let id = oilId;
        if (!id && !rootOil && oil) { id = child.id; const o = oils.get(id) || { id, name: _frgText(child.name) || _frgText(child.uid) || flMsg('ui.frg.fragrance_oil', null, "Fragrance oil"), uid: _frgText(child.uid), share: 0 }; o.share += w * x; oils.set(id, o); }
        walk(child, w * x, path.concat(child.id), depth + 1, oil, id);
      } else leaves.push({ ingredientId: c.ingredientId, w: w * x, inOil, oilId });
    });
  };
  walk(root, 1, [root.id], 0, rootOil, null);
  return { leaves, unresolved, oils: [...oils.values()], rootOil };
}
const _FRG_EPS = 1e-9;
// → { has, category, use, dosage, rootOil, rows, others, noLimit, noDecl, noSource, unresolved, max, allergens,
//     unlisted, toLabel, over, verdict: 'setup' | 'over' | 'unknown' | 'conforms', why: [text] }
//   rows: one per fragrance material: { id, name, uid, pct (in the product), pctIn (in this formula), limit, status:
//     'pass' | 'over' | 'prohibited' | 'unrestricted' | 'unknown' | 'nocat', headroom, amendment, cert }
//   max:  [{ id | null, name, current, max, capped, limitedBy, partial }] the highest dosage that passes
//   opts: { category, use, dosage } to ask "what if" without saving.
function flFrCompute(f, opts) {
  const st = { ..._frgSettings(f), ...(opts || {}) };
  // What-if values get the same checks as stored ones.
  st.category = FL_FR_CATEGORIES.includes(String(st.category || '').toUpperCase()) ? String(st.category).toUpperCase() : '';
  // Category 12 has no product use: a use kept from another category is ignored, not shown (2 Dec: 11A, leave-on, then 12).
  st.use = _frgIsUse(st.use) && _frgUseApplies(st.category) ? st.use : '';
  st.dosage = _frgNum(st.dosage) > 0 && _frgNum(st.dosage) <= FL_FR_DOSAGE_MAX ? _frgNum(st.dosage) : 100;
  const out = { has: false, category: st.category, use: st.use, dosage: st.dosage, rootOil: false, rows: [], others: [], noLimit: [], noDecl: [],
    noSource: [], unresolved: 0, max: [], allergens: [], unlisted: [], toLabel: [], over: [], verdict: 'setup', why: [], useApplies: _frgUseApplies(st.category) };
  if (!f) return out;
  const wk = _frgWalk(f), k = st.dosage / 100;
  out.rootOil = wk.rootOil; out.unresolved = wk.unresolved.length;
  // What could not be weighed, by name (dogfood 6 Dec: a lotion read "check the units and densities" when its xanthan
  // row pointed at an ingredient in Trash).
  out.unresolvedWhy = wk.unresolved.map(_frgUnresolvedText).filter(Boolean);
  const mats = new Map(), others = new Set();
  const listedCount = !!st.category || flFrIsCosmetic(f);   // a listed substance counts here by its CAS alone
  wk.leaves.forEach(l => {
    const ing = _frgIng(l.ingredientId);
    if (!ing) { out.unresolved++; out.unresolvedWhy.push(_frgUnresolvedText({ reason: 'missing-ingredient', ingredientId: l.ingredientId })); return; }
    if (!l.inOil && !flFrIsMaterial(ing) && !(listedCount && flFrIsListed(ing))) { others.add(_frgName(ing)); return; }
    const m = mats.get(ing.id) || { ing, w: 0, byOil: new Map() };
    m.w += l.w;
    if (l.oilId) m.byOil.set(l.oilId, (m.byOil.get(l.oilId) || 0) + l.w);
    mats.set(ing.id, m);
  });
  out.others = [...others].sort();
  out.has = mats.size > 0;
  const docOf = (ing, id) => (id && Array.isArray(ing.documents) ? ing.documents.find(d => d && d.id === id && !d.deleted) : null) || null;
  const allergens = new Map(), unlisted = new Map();
  mats.forEach(m => {
    const ing = m.ing, name = _frgName(ing), fd = (ing.fragranceDetails && typeof ing.fragranceDetails === 'object') ? ing.fragranceDetails : {};
    const pctIn = m.w * 100, pct = pctIn * k;
    const limit = st.category ? flFrIngLimit(ing, st.category) : null;
    const cert = docOf(ing, fd.ifraCertDocId);
    let status = 'nocat', headroom = null;
    if (st.category) {
      if (!limit) { status = 'unknown'; out.noLimit.push(name); }
      else if (limit.kind === 'unrestricted') status = 'unrestricted';
      else if (limit.kind === 'prohibited') status = pct > 0 ? 'prohibited' : 'pass';
      else { headroom = limit.maxPct - pct; if (Math.abs(headroom) < 1e-9) headroom = 0; status = pct <= limit.maxPct * (1 + _FRG_EPS) ? 'pass' : 'over'; }
      if (limit && !cert) out.noSource.push({ name, what: flMsg('ui.frg.doc_ifra_certificate', null, "IFRA certificate") });
    }
    if (status === 'over' || status === 'prohibited') out.over.push(name);
    out.rows.push({ id: ing.id, name, uid: _frgText(ing.uid), pct, pctIn, limit, status, headroom, amendment: String(fd.ifraAmendment || '').trim(),
      cert: cert ? { id: cert.id, name: _frgText(cert.filename) || _frgText(cert.name) || flMsg('ui.frg.certificate', null, "Certificate") } : null, byOil: m.byOil });
    const al = flFrIngAllergens(ing);
    if (!al.declared) { out.noDecl.push(name); return; }
    const decl = docOf(ing, ing.allergenDeclDocId);
    if (!al.auto && !decl) out.noSource.push({ name, what: flMsg('ui.frg.doc_allergen_declaration', null, "allergen declaration") });
    al.rows.forEach(r => {
      const map = r.entry ? allergens : unlisted, key = r.entry ? r.entry.ref : _frgKey(r.name);
      const a = map.get(key) || { ref: r.entry ? r.entry.ref : null, name: r.name, cas: r.cas, pct: 0, sources: [] };
      const p = pct * r.pct / 100;
      a.pct += p; a.sources.push({ name, pct: p, doc: decl ? (_frgText(decl.filename) || _frgText(decl.name) || flMsg('ui.frg.declaration', null, "Declaration")) : al.auto ? flMsg('ui.frg.the_substance_itself', null, "the substance itself") : '' });
      map.set(key, a);
    });
  });
  // What needs attention first: over, then unknown, then the rest by how much there is.
  const rank = { prohibited: 0, over: 0, unknown: 1 };
  out.rows.sort((a, b) => (rank[a.status] ?? 2) - (rank[b.status] ?? 2) || b.pct - a.pct || a.name.localeCompare(b.name));
  const thr = st.use ? FL_FR_LABEL_OVER[st.use] : null;
  out.allergens = [...allergens.values()].map(a => ({ ...a, label: thr == null ? null : a.pct > thr * (1 + _FRG_EPS) })).sort((a, b) => b.pct - a.pct || a.name.localeCompare(b.name));
  out.unlisted = [...unlisted.values()].sort((a, b) => b.pct - a.pct);
  out.toLabel = out.allergens.filter(a => a.label).map(a => a.name);

  // The highest dosage that passes. An oil on its own: scale the whole formula. A product holding oils: each oil's
  // share, with everything else in the product left as it is.
  const partial = out.noLimit.length > 0;
  const best = (cands) => cands.reduce((lo, c) => (lo == null || c.max < lo.max ? c : lo), null);
  if (st.category && out.has) {
    if (wk.rootOil) {
      const lo = best(out.rows.filter(r => r.limit && r.limit.kind !== 'unrestricted' && r.pctIn > 0).map(r => ({ max: r.limit.maxPct / r.pctIn * 100, name: r.name })));
      out.max.push({ id: null, name: _frgText(f.name) || _frgText(f.uid) || flMsg('ui.frg.this_oil', null, "This oil"), current: st.dosage, max: lo ? Math.min(100, lo.max) : 100, capped: !lo || lo.max >= 100, limitedBy: lo && lo.max < 100 ? lo.name : '', partial });
    } else wk.oils.forEach(o => {
      const share = o.share * 100 * k;
      const lo = best(out.rows.filter(r => r.limit && r.limit.kind !== 'unrestricted' && (r.byOil.get(o.id) || 0) > 0).map(r => {
        const inOil = r.byOil.get(o.id) * 100 * k, outside = r.pct - inOil;
        return { max: Math.max(0, r.limit.maxPct - outside) / (inOil / share), name: r.name };
      }));
      out.max.push({ id: o.id, name: o.name, uid: o.uid, current: share, max: lo ? Math.min(100, lo.max) : 100, capped: !lo || lo.max >= 100, limitedBy: lo && lo.max < 100 ? lo.name : '', partial });
    });
    // A fragrance held as a plain ingredient (a bought compound, dosed as it is; the film session's review, 23 Nov):
    // its own limit, less what the same material brings in through an oil. Fragrance materials only, not a substance
    // counted by its CAS alone; the five with the least room, so a long list of aroma chemicals stays a table.
    if (!wk.rootOil) {
      const own = [];
      out.rows.forEach(r => {
        const m = mats.get(r.id);
        if (!r.limit || !m || !flFrIsMaterial(m.ing)) return;
        let via = 0; r.byOil.forEach(w => { via += w * 100 * k; });
        const direct = r.pct - via;
        if (!(direct > 1e-9)) return;
        const free = r.limit.kind === 'unrestricted';
        const max = free ? 100 : r.limit.kind === 'prohibited' ? 0 : Math.min(100, Math.max(0, r.limit.maxPct - via));
        own.push({ id: null, ingredientId: r.id, name: r.name, uid: r.uid, current: direct, max, capped: free || max >= 100, limitedBy: '', own: true, partial: false });
      });
      own.sort((x, y) => (x.max - x.current) - (y.max - y.current) || x.name.localeCompare(y.name));
      out.max.push(...own.slice(0, 5));
    }
  }

  if (!st.category) out.why.push(flMsg('ui.frg.why_choose_category', null, "Choose the product category."));
  if (!st.use && out.useApplies) out.why.push(flMsg('ui.frg.why_choose_use', null, "Choose leave-on or rinse-off."));
  if (out.over.length) out.why.push(out.over.length === 1 ? flMsg('ui.frg.why_over_one', { p0: out.over.length }, "{{p0}} material is over the limit.") : flMsg('ui.frg.why_over_many', { p0: out.over.length }, "{{p0}} materials are over the limit."));
  if (out.noLimit.length) out.why.push(out.noLimit.length === 1 ? flMsg('ui.frg.why_no_limit_one', { p0: out.noLimit.length, p1: st.category }, "{{p0}} material has no limit on file for category {{p1}}.") : flMsg('ui.frg.why_no_limit_many', { p0: out.noLimit.length, p1: st.category }, "{{p0}} materials have no limit on file for category {{p1}}."));
  if (out.noDecl.length) out.why.push(out.noDecl.length === 1 ? flMsg('ui.frg.why_no_decl_one', { p0: out.noDecl.length }, "{{p0}} material has no allergen declaration.") : flMsg('ui.frg.why_no_decl_many', { p0: out.noDecl.length }, "{{p0}} materials have no allergen declaration."));
  if (out.noSource.length) out.why.push(out.noSource.length === 1 ? flMsg('ui.frg.why_no_source_one', { p0: out.noSource.length }, "{{p0}} entry has no source document.") : flMsg('ui.frg.why_no_source_many', { p0: out.noSource.length }, "{{p0}} entries have no source document."));
  if (out.unresolved) out.why.push(flMsg('ui.frg.why_unweighed', null, "Part of the composition could not be weighed."));
  out.verdict = !st.category ? 'setup' : out.over.length ? 'over'
    : ((!st.use && out.useApplies) || out.noLimit.length || out.noDecl.length || out.noSource.length || out.unresolved) ? 'unknown' : 'conforms';
  return out;
}
// A food, drink or supplement: IFRA and the cosmetic allergen list do not apply to it.
function flFrIsFood(f) {
  return !!f && /\b(food|foods|beverage|beverages|drink|drinks|supplement|supplements|nutrition|nutritional|confectionery|bakery|dairy)\b/i
    .test([f.regulatoryCategory, f.type, f.family, f.application].map(x => String(x || '')).join(' | '));
}
// Shows the Fragrance tab: the formula already has a category, or it holds a fragrance material and is not a food.
function flFrHasData(f) {
  try { return !!f && (!!_frgSettings(f).category || (!flFrIsFood(f) && flFrCompute(f).has)); } catch (_) { return false; }
}
// Any fragrance material in the workspace: the formula form offers the category then.
function flFrLabUsesFragrance() {
  try { return (db.ingredients || []).some(i => i && !i.deleted && flFrIsMaterial(i)); } catch (_) { return false; }
}

// ── Phase 3: finding the sources ────────────────────────────
// The names an ingredient's allergen content goes by: the label names, for the list filter and the smart query.
function flFrIngAllergenNames(ing) {
  try { return [...new Set(flFrIngAllergens(ing).rows.map(r => r.name).filter(Boolean))]; } catch (_) { return []; }
}
// Fields a smart query can use on the Ingredients list (js/views/theoretical-params.js _tpIngredientView):
//   fragranceAllergens contains linalool     ifra5A < 0.5     ifra4 == 0 (prohibited)
// An ifra field is the material's max % in that category; absent where it has no row or is not restricted.
function flFrViewFields(ing) {
  const out = {};
  try {
    const names = flFrIngAllergenNames(ing);
    if (names.length) out.fragranceAllergens = names.join(', ');
    flFrLimitRows(ing).forEach(r => { if (r.category !== 'all' && r.kind !== 'unrestricted') out['ifra' + r.category] = r.kind === 'prohibited' ? 0 : r.maxPct; });
  } catch (_) {}
  return out;
}
// Every allergen named anywhere in the library, for the filter's chips.
function flFrLibraryAllergens() {
  const out = new Set();
  try { (db.ingredients || []).forEach(i => { if (i && !i.deleted) flFrIngAllergenNames(i).forEach(n => out.add(n)); }); } catch (_) {}
  return [...out].sort((a, b) => a.localeCompare(b));
}
// The plain search box: "linalool" also finds the materials that contain it (by label name, another name, or CAS).
function flFrIngSearchHit(ing, q) {
  const k = _frgKey(q);
  if (k.length < 3) return false;
  try {
    return flFrIngAllergens(ing).rows.some(r => _frgKey(r.name).includes(k) || (r.cas && r.cas.replace(/-/g, '').includes(k))
      || (r.entry && (r.entry.aka.some(a => _frgKey(a).includes(k)) || r.entry.cas.some(c => c === String(q).trim()))));
  } catch (_) { return false; }
}
// From the Fragrance tab: open the Ingredients list filtered to the materials that contain this allergen.
function flFrFindSources(name) {
  if (typeof _ingFilters === 'undefined' || !_ingFilters.frAllergen || typeof _ingFilters.frAllergen.add !== 'function') return;
  if (typeof clearIngFilters === 'function') { try { clearIngFilters(); } catch (_) {} }
  _ingFilters.frAllergen.add(String(name));
  if (typeof _ingSearchQuery !== 'undefined') _ingSearchQuery = '';
  if (typeof _persistIngFilters === 'function') _persistIngFilters();
  if (typeof navigate === 'function') navigate('ingredients');
}

// ── Phase 3: the statement ──────────────────────────────────
// One plain object behind the report, the print sheet, the assistant and the MCP tool, so they cannot disagree with
// the tab. It is a conformity statement only when the verdict is "conforms"; otherwise it says what stands in the way.
//   → null when the formula has no fragrance to check, else { state: 'conforms' | 'over' | 'incomplete', heading,
//     statement, basis, category, categoryWords, use, dosage, asSold, amendments, maxDosage, materials, documents,
//     reasons, allergens: { use, threshold, complete, toLabel, rows, missing } }
const FL_FR_BASIS = flMsg('ui.frg.basis', null, "Based on the certificates and declarations on file. Not a certification.");
function flFrSummary(f, opts) {
  if (!f || !flFrHasData(f)) return null;
  const c = flFrCompute(f, opts);
  if (!c.has) return null;
  const name = _frgText(f.name) || _frgText(f.uid) || flMsg('ui.frg.this_formula', null, "This formula");
  const where = c.category ? `${flMsg('ui.audit.field.ifra_category', null, "IFRA category")} ${c.category}${FL_FR_CAT_WORDS[c.category] ? ' (' + FL_FR_CAT_WORDS[c.category] + ')' : ''}` : '';
  const at = c.rootOil ? `${flMsg('ui.frg.at_in_finished', { p0: _frgPct(c.dosage) }, " at {{p0}}% in the finished product")}` : '';
  const state = c.verdict === 'conforms' ? 'conforms' : c.verdict === 'over' ? 'over' : 'incomplete';
  const limitText = (r) => !r.limit ? flMsg('ui.frg.no_limit_on_file', null, "No limit on file") : r.limit.kind === 'unrestricted' ? flMsg('ui.frg.not_restricted', null, "Not restricted") : r.limit.kind === 'prohibited' ? flMsg('ui.frg.prohibited', null, "Prohibited") : _frgPct(r.limit.maxPct) + '%';
  const statusText = { pass: flMsg('ui.audit.cal.pass', null, "Pass"), over: flMsg('ui.frg.status_over', null, "Over"), prohibited: flMsg('ui.frg.prohibited', null, "Prohibited"), unrestricted: flMsg('ui.frg.not_restricted', null, "Not restricted"), unknown: flMsg('ui.frg.no_limit_on_file', null, "No limit on file"), nocat: flMsg('ui.frg.not_checked', null, "Not checked") };
  const materials = c.rows.map(r => ({ name: r.name, pctInProduct: +r.pct.toPrecision(6), limit: limitText(r), maxPct: r.limit && r.limit.kind !== 'unrestricted' ? r.limit.maxPct : null,
    status: statusText[r.status], amendment: r.amendment || '', document: r.cert ? r.cert.name : '' }));
  const amendments = [...new Set(c.rows.map(r => r.amendment).filter(Boolean))];
  const documents = [...new Set(c.rows.filter(r => r.cert).map(r => `${r.name}: ${r.cert.name}`))];
  const thr = c.use ? FL_FR_LABEL_OVER[c.use] : null;
  return {
    state,
    heading: state === 'conforms' ? flMsg('ui.frg.heading_conforms', null, "IFRA conformity statement") : state === 'over' ? flMsg('ui.frg.heading_over', null, "IFRA check: does not conform") : flMsg('ui.frg.heading_incomplete', null, "IFRA check: incomplete"),
    statement: state === 'conforms' ? flMsg('ui.frg.statement_conforms', { p0: name, p1: where, p2: at }, "{{p0}} conforms to the IFRA limits on file for {{p1}}{{p2}}.")
      // What is unknown is said with what is over (Jun, 23 Nov: "list the ones with no limit in report"): fixing the
      // material over its limit would not make the formula conform while another has no limit on file.
      : state === 'over' ? flMsg('ui.frg.statement_over', { p0: name, p1: where, p2: at, p3: c.over.join(', '), p4: c.why.filter(w => !/over the limit\.$|超标。$/.test(w)).map(w => ' ' + w).join('') }, "{{p0}} does not conform in {{p1}}{{p2}}: {{p3}} over the limit.{{p4}}")
        : flMsg('ui.frg.statement_incomplete', { p0: name, p1: where ? ' ' + flMsg('ui.frg.statement_incomplete_where', { p0: where, p1: at }, "in {{p0}}{{p1}}") : '', p2: c.why.join(' ') }, "No conformity statement can be made for {{p0}}{{p1}}. {{p2}}"),
    basis: FL_FR_BASIS,
    category: c.category, categoryWords: FL_FR_CAT_WORDS[c.category] || '', use: c.use, dosage: c.dosage, asSold: !c.rootOil || c.dosage === 100,
    amendments,
    maxDosage: c.max.map(m => ({ of: m.name, currentPct: +m.current.toPrecision(6), maxPct: +m.max.toPrecision(6), anyDosage: !!m.capped, limitedBy: m.limitedBy, partial: !!m.partial })),
    materials, documents,
    reasons: c.why.slice(),
    unknown: { noLimit: c.noLimit.slice(), noDeclaration: c.noDecl.slice(), noSourceDocument: c.noSource.map(x => `${x.name} (${x.what})`), notChecked: c.others.slice() },
    allergens: {
      use: c.use, applies: c.useApplies !== false, threshold: thr, complete: !c.noDecl.length && (!!c.use || c.useApplies === false),
      toLabel: c.toLabel.slice(),
      rows: c.allergens.map(a => ({ name: a.name, cas: a.cas, pctInProduct: +a.pct.toPrecision(6), label: a.label, from: a.sources.map(x => x.name) })),
      notOnEuList: c.unlisted.map(a => ({ name: a.name, cas: a.cas, pctInProduct: +a.pct.toPrecision(6) })),
      missing: c.noDecl.slice(),
    },
  };
}
// The two blocks as HTML for a printed page. `table(headers, rows)` draws a table in the page's own style.
function _frgStatementBlocks(f, table) {
  const s = flFrSummary(f);
  if (!s) return null;
  const e = _frgEsc, p = (v) => _frgPct(v) + '%';
  const by = (m, pre) => m.limitedBy ? pre + e(m.limitedBy) : '';   // a plain fragrance ingredient is limited by its own limit: nothing to name
  const max = s.maxDosage.map(m => m.maxPct <= 0 ? flMsg('ui.frg.no_dosage_passes', { p0: e(m.of), p1: m.limitedBy ? flMsg('ui.frg.limited_by', { p0: e(m.limitedBy) }, " (limited by {{p0}})") : '' }, "{{p0}}: no dosage passes{{p1}}.")
    : m.anyDosage ? flMsg('ui.frg.passes_any_dosage', { p0: e(m.of) }, "{{p0}}: passes at any dosage.") : flMsg('ui.frg.passes_up_to', { p0: e(m.of), p1: p(m.maxPct), p2: by(m, flMsg('ui.frg.limited_by_comma', null, ", limited by ")) }, "{{p0}}: passes up to {{p1}}{{p2}}.")).join(' ');
  const ifra = `<p class="fr-st fr-st-${s.state}"><strong>${e(s.statement)}</strong></p>
    <p class="muted">${e(s.basis)}${s.amendments.length ? flMsg('ui.frg.amendment_cited', null, " IFRA amendment cited: ") + e(s.amendments.join(', ')) + '.' : ''}${s.use ? flMsg('ui.frg.product_use_prefix', null, " Product use: ") + e(FL_FR_USES[s.use].toLowerCase()) + '.' : ''}</p>
    ${max ? `<p class="muted">${flMsg('ui.frg.highest_dosage', null, "Highest dosage")}${s.maxDosage.some(m => m.partial) ? flMsg('ui.frg.among_limited', null, " (among the materials with a limit on file)") : ''}: ${max}</p>` : ''}
    ${s.unknown.noLimit.length ? flMsg('ui.frg.unknown_no_limit', { p0: e(s.category), p1: e(s.unknown.noLimit.join(', ')) }, "Not confirmed: no limit on file for category {{p0}} for {{p1}}.") : ''}
    ${s.unknown.noSourceDocument.length ? `<p class="fr-st fr-st-incomplete"><strong>${flMsg('ui.frg.no_source_document', null, "No source document:")}</strong> ${e(s.unknown.noSourceDocument.join(', '))}.</p>` : ''}
    ${table([{ t: flMsg('ui.dash.col.material', null, "Material"), i: 'name' }, { t: flMsg('ui.frg.col_in_product', null, "In product"), i: 'pct', num: true }, { t: flMsg('ui.frg.col_limit', null, "Limit"), i: 'limit', num: true }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }, { t: flMsg('ui.frg.col_amendment', null, "Amendment"), i: 'amendment' }, { t: flMsg('ui.frg.col_source_document', null, "Source document"), i: 'document' }],
      s.materials.map(m => ({ name: m.name, pct: p(m.pctInProduct), limit: m.limit, status: m.status, amendment: m.amendment || '—', document: m.document || flMsg('ui.frg.none_on_file', null, "None on file") })))}
    ${s.unknown.notChecked.length ? `<p class="muted">${flMsg('ui.frg.not_fragrance_not_checked', null, "Not fragrance materials, not checked: ")}${e(s.unknown.notChecked.join(', '))}.</p>` : ''}`;
  const a = s.allergens;
  const lead = !a.use && !a.applies ? flMsg('ui.frg.lead_cat12', null, "Cosmetic allergen labelling (leave-on or rinse-off) does not apply to category 12, no skin contact.")
    : !a.use ? flMsg('ui.frg.lead_use_unset', null, "Leave-on or rinse-off is not set on the formula, so the label column cannot be decided.")
    : a.toLabel.length ? flMsg('ui.frg.lead_to_label', { p0: a.threshold, p1: (a.use === 'leave-on' ? flMsg('ui.frg.use_leave_on', null, "Leave-on") : flMsg('ui.frg.use_rinse_off', null, "Rinse-off")), p2: a.toLabel.join(', ') }, "To name on the label (above {{p0}}% in a {{p1}} product): {{p2}}.") : flMsg('ui.frg.lead_none_above', { p0: a.threshold, p1: (a.use === 'leave-on' ? flMsg('ui.frg.use_leave_on', null, "Leave-on") : flMsg('ui.frg.use_rinse_off', null, "Rinse-off")) }, "None above {{p0}}% in a {{p1}} product.");
  const rows = a.rows.map(r => ({ name: r.name, cas: r.cas || '—', pct: p(r.pctInProduct), label: r.label == null ? '—' : r.label ? flMsg('ui.frg.word_label', null, "Label") : flMsg('ui.frg.word_below', null, "Below"), from: r.from.join(', ') }))
    .concat(a.notOnEuList.map(r => ({ name: r.name, cas: r.cas || '—', pct: p(r.pctInProduct), label: flMsg('ui.frg.not_on_eu_list', null, "Not on the EU list"), from: '' })));
  const allergens = `<p class="fr-st"><strong>${e(lead)}</strong></p>
    ${a.missing.length ? `<p class="fr-st fr-st-incomplete"><strong>${flMsg('ui.frg.incomplete', null, "Incomplete:")}</strong> ${flMsg('ui.frg.no_decl_for', { p0: e(a.missing.join(', ')) }, "no allergen declaration on file for {{p0}}.")}</p>` : ''}
    ${rows.length ? table([{ t: flMsg('ui.frg.col_allergen', null, "Allergen"), i: 'name' }, { t: 'CAS', i: 'cas' }, { t: flMsg('ui.frg.col_in_product', null, "In product"), i: 'pct', num: true }, { t: flMsg('ui.frg.word_label', null, "Label"), i: 'label' }, { t: flMsg('ui.frg.col_from', null, "From"), i: 'from' }], rows) : '<p class="muted">' + flMsg('ui.frg.no_regulated_allergens', null, "No regulated allergens declared.") + '</p>'}
    <p class="muted">${flMsg('ui.frg.eu_annex_note', null, "EU fragrance allergens: Annex III of Regulation (EC) No 1223/2009.")} ${e(s.basis)}</p>`;
  return { s, ifra, allergens };
}
const _frgPlainTable = (cls) => (headers, rows) => `<table class="${cls}"><thead><tr>${headers.map(h => `<th${h.num ? ' class="num"' : ''}>${_frgEsc(h.t)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${headers.map(h => `<td${h.num ? ' class="num"' : ''}>${_frgEsc(r[h.i] == null ? '—' : r[h.i])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
// Sections for the Formula Dossier (js/report-engine.js) and the print sheet (js/views/formulations-print.js). Pro,
// like the tab: [] on Free, and [] for a formula with no fragrance to check.
function flFrReportSections(f, which) {
  if (!_frgPro()) return [];
  let b = null;
  try { b = _frgStatementBlocks(f, typeof _rTable === 'function' ? _rTable : _frgPlainTable('grid')); } catch (_) { return []; }
  if (!b) return [];
  const out = [];
  if (!which || which.ifra) out.push({ title: b.s.heading, html: b.ifra });
  if (!which || which.allergens) out.push({ title: flMsg('ui.frg.title_allergen_declaration', null, "Fragrance allergen declaration"), html: b.allergens });
  return out;
}
function flFrPrintSectionsHtml(f, which) {
  if (!_frgPro()) return [];
  const b = _frgStatementBlocks(f, _frgPlainTable('grid'));
  if (!b) return [];
  return [which.ifra ? { title: b.s.heading, html: b.ifra } : null, which.allergens ? { title: flMsg('ui.frg.title_allergen_declaration', null, "Fragrance allergen declaration"), html: b.allergens } : null].filter(Boolean);
}
// One line for the assistant's context (js/gemini.js), under the formula. Pro, like the tab.
function flFrAiLine(f) {
  try {
    if (!_frgPro()) return '';
    const s = flFrSummary(f);
    if (!s) return '';
    const max = s.maxDosage.map(m => `${m.of} max ${m.maxPct <= 0 ? flMsg('ui.frg.no_dosage_passes_short', null, "0 (no dosage passes)") : m.anyDosage ? flMsg('ui.frg.any_dosage', null, "any dosage") : _frgPct(m.maxPct) + '%'}${m.limitedBy ? flMsg('ui.frg.limited_by_plain', null, " limited by ") + m.limitedBy : ''}${s.asSold ? '' : ''}`).join('; ');
    const mats = s.materials.slice(0, 12).map(m => `${m.name} ${_frgPct(m.pctInProduct)}%${flMsg('ui.frg.word_vs', null, " vs ")}${m.limit}${m.status === flMsg('ui.audit.cal.pass', null, "Pass") || m.status === flMsg('ui.frg.not_restricted', null, "Not restricted") ? '' : ' [' + m.status + ']'}`).join(', ');
    const al = s.allergens;
    return `${s.statement} ${max ? flMsg('ui.frg.max_dosage_label', null, "Max dosage: ") + max + '. ' : ''}${flMsg('ui.frg.materials_vs_limit', null, "Materials (% in product vs limit): ")}${mats}${s.materials.length > 12 ? flMsg('ui.frg.more_materials', { p0: s.materials.length - 12 }, "(+{{p0}} more)") : ''}.`
      + (al.use ?  flMsg('ui.frg.ai_allergens_to_label', { p0: (al.use === 'leave-on' ? flMsg('ui.frg.use_leave_on', null, "Leave-on") : flMsg('ui.frg.use_rinse_off', null, "Rinse-off")), p1: al.threshold, p2: al.toLabel.length ? al.toLabel.join(', ') : flMsg('ui.frg.word_none_lower', null, "none"), p3: al.missing.length ? flMsg('ui.frg.ai_incomplete_missing', { p0: al.missing.length }, " [incomplete: {{p0}} without a declaration]") : '' }, "Allergens to label ({{p0}}, above {{p1}}%): {{p2}}{{p3}}.") : al.applies ? flMsg('ui.frg.ai_allergen_undecided', null, " Allergen labelling undecided: leave-on or rinse-off not set.") : flMsg('ui.frg.ai_allergen_cat12', null, " Cosmetic allergen labelling does not apply (category 12, no skin contact)."))
      + ` ${s.basis}`;
  } catch (_) { return ''; }
}

// ── Pasted tables ───────────────────────────────────────────
// An IFRA certificate's category table: "Category 5A  0.50 %", "4: 1.2", "12  No restriction", "6  Prohibited".
// → { rows: [limit row], skipped: lines that looked like data but could not be read }
function flFrParseLimits(text) {
  const rows = [], seen = new Set();
  let skipped = 0;
  String(text || '').slice(0, FL_FR_PASTE_MAX).split(/\r?\n/).forEach(line => {
    if (!line.trim()) return;
    const m = /^\s*(?:(?:IFRA\s+)?(?:cat(?:egory)?|class)\.?\s*)?(1[0-2]|[1-9])\s*([A-Da-d])?(?:\s*[:\-–|;\t]\s*|\s+)(.*)$/i.exec(line);
    if (!m) { if (/\d/.test(line)) skipped++; return; }
    const category = m[1] + (m[2] || '').toUpperCase(), rest = m[3];
    if (!FL_FR_CATEGORIES.includes(category) || seen.has(category)) { skipped++; return; }
    let row = null;
    if (/prohibit|not permitted|not allowed|banned/i.test(rest)) row = { category, prohibited: true };
    else if (/no restriction|not restricted|unrestricted|no limit|not limited/i.test(rest)) row = { category, unrestricted: true };
    else { const v = /(\d+(?:[.,]\d+)?)\s*%?/.exec(rest), x = v ? _frgNum(v[1]) : NaN; if (x === 0) row = { category, prohibited: true }; else if (x > 0 && x <= 100) row = { category, maxPct: x }; }
    if (!row) { skipped++; return; }
    seen.add(category); rows.push(row);
  });
  return { rows, skipped };
}
// An allergen declaration's table: a name, a CAS number and a percent on each line, in any order.
function flFrParseAllergens(text) {
  const rows = [];
  let skipped = 0;
  String(text || '').slice(0, FL_FR_PASTE_MAX).split(/\r?\n/).forEach(line => {
    if (!line.trim() || rows.length >= FL_FR_ROWS_MAX) return;
    const cas = _frgCas(line), rest = cas ? line.replace(cas, ' ') : line;
    const nums = [...rest.matchAll(/(?:^|[\s|;:\t(<])(\d+(?:[.,]\d+)?)\s*%?(?=$|[\s|;)\t])/g)];
    const last = nums[nums.length - 1], pct = last ? _frgNum(last[1]) : NaN;
    const name = (last ? rest.slice(0, last.index) : rest).replace(/[|;\t]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s:,-]+|[\s:,-]+$/g, '');
    if (!(pct > 0) || pct > 100 || !(name || cas)) { if (/\d/.test(line) && !/cas|%\s*$|percent/i.test(line)) skipped++; return; }
    const entry = flFrAllergenFor(name, cas);
    rows.push({ substance: entry ? entry.name : name.slice(0, FL_FR_NAME_MAX), cas: cas || (entry ? entry.cas[0] : ''), pct });
  });
  return { rows, skipped };
}

// ── Formatting ──────────────────────────────────────────────
function _frgPct(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const a = Math.abs(v);
  const s = a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : a >= 0.01 ? v.toFixed(3) : v.toFixed(Math.min(8, 1 - Math.floor(Math.log10(a))));
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}
const _frgCatText = (c) => c ? c + (FL_FR_CAT_WORDS[c] ? ' · ' + FL_FR_CAT_WORDS[c] : '') : '';
const _frgPro = () => typeof hasFeature !== 'function' || hasFeature('formulations.fragranceCompliance');
const _frgEsc = (s) => typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ── The formula's Fragrance tab (Pro) ───────────────────────
function flFrTabButtonHtml(f) {
  if (!f || !flFrHasData(f)) return '';
  return `<div class="tab" data-tab="fragrance" onclick="switchFormTab('fragrance')">${flMsg('ui.frg.tab_fragrance', null, "Fragrance")}${_frgPro() ? '' : ' <span class="asm-designer-pro-badge usda-pro">Pro</span>'}</div>`;
}
const _FRG_STATUS = { pass: ['green', flMsg('ui.audit.cal.pass', null, "Pass")], over: ['red', flMsg('ui.frg.status_over', null, "Over")], prohibited: ['red', flMsg('ui.frg.prohibited', null, "Prohibited")], unrestricted: ['green', flMsg('ui.frg.not_restricted', null, "Not restricted")], unknown: ['amber', flMsg('ui.frg.no_limit_on_file', null, "No limit on file")], nocat: ['gray', ''] };
function _frgVerdictHtml(c) {
  const at = c.rootOil ? flMsg('ui.frg.at_dosage', { p0: _frgPct(c.dosage) }, " at {{p0}}%") : '';
  if (c.verdict === 'conforms') return `<div class="fr-verdict ok"><strong>${flMsg('ui.frg.verdict_conforms', { p0: _frgEsc(c.category), p1: at }, "Conforms in category {{p0}}{{p1}}.")}</strong> ${flMsg('ui.frg.verdict_conforms_suf', null, "Every material is within the limit on file.")}</div>`;
  if (c.verdict === 'over') return `<div class="fr-verdict bad"><strong>${flMsg('ui.frg.verdict_over', { p0: _frgEsc(c.category), p1: at, p2: _frgEsc(c.over.slice(0, 4).join(', ')), p3: c.over.length > 4 ? flMsg('ui.frg.and_more', { p0: c.over.length - 4 }, " and {{p0}} more") : '' }, "Over the limit in category {{p0}}{{p1}}: {{p2}}{{p3}}.")}</strong></div>`;
  if (c.verdict === 'setup') return `<div class="fr-verdict warn"><strong>${flMsg('ui.frg.verdict_setup', null, "No verdict yet.")}</strong> ${_frgEsc(c.why.join(' '))}</div>`;
  return `<div class="fr-verdict warn"><strong>${flMsg('ui.frg.verdict_not_confirmed', { p0: c.category ? ' ' + flMsg('ui.frg.in_category', null, "in category") + ' ' + _frgEsc(c.category) + at : '' }, "Not confirmed{{p0}}.")}</strong> ${_frgEsc(c.why.join(' '))}</div>`;
}
function _frgMaxHtml(c) {
  if (!c.max.length) return '';
  return c.max.map(m => {
    const part = m.partial ? ' <span class="fr-dim">' + flMsg('ui.frg.among_limited_sentence', null, "Among the materials with a limit on file.") + '</span>' : '';
    const who = c.rootOil ? '' : `<span class="fr-max-who" translate="no">${_frgEsc(m.name)}</span> `;
    const now = c.rootOil ? '' : flMsg('ui.frg.now_pct', { p0: _frgPct(m.current) }, " Now {{p0}}%.");
    const body = m.own ? (m.max <= 0 ? `${who}<strong>${flMsg('ui.frg.no_dosage_passes_strong', null, "No dosage passes")}</strong>${flMsg('ui.frg.in_category_dynamic', { p0: _frgEsc(c.category) }, " in category {{p0}}")}.${now}`
      : m.capped ? `${who}<strong>${flMsg('ui.frg.passes_any_dosage_strong', null, "Passes at any dosage")}</strong>${flMsg('ui.frg.in_category_dynamic', { p0: _frgEsc(c.category) }, " in category {{p0}}")}.${now}`
        : `${who}${flMsg('ui.frg.passes_up_to_own', { p0: _frgEsc(c.category), p1: _frgPct(m.max) }, "Passes in category {{p0}} up to <strong class=\"fl-val\">{{p1}}%</strong>, its limit on file.")}${now}`)
      : m.max <= 0 ? `${who}<strong>${flMsg('ui.frg.no_dosage_passes_strong', null, "No dosage passes")}</strong>${flMsg('ui.frg.in_category_dynamic', { p0: _frgEsc(c.category) }, " in category {{p0}}")}. ${flMsg('ui.frg.limited_by_sentence', { p0: _frgEsc(m.limitedBy) }, "Limited by {{p0}}.")}`
      : m.capped ? `${who}<strong>${flMsg('ui.frg.passes_any_dosage_strong', null, "Passes at any dosage")}</strong>${flMsg('ui.frg.in_category_dynamic', { p0: _frgEsc(c.category) }, " in category {{p0}}")}.${now}`
        : `${who}${flMsg('ui.frg.passes_up_to_limited', { p0: _frgEsc(c.category), p1: _frgPct(m.max), p2: _frgEsc(m.limitedBy) }, "Passes in category {{p0}} up to <strong class=\"fl-val\">{{p1}}%</strong>. Limited by {{p2}}.")}${now}`;
    return `<div class="fr-max ${m.max + 1e-9 < m.current ? 'bad' : ''}">${body}${part}</div>`;
  }).join('');
}
function _frgSourceHtml(r) {
  if (!r.limit) return '<span class="fr-dim">—</span>';
  const am = r.amendment ? _frgEsc(r.amendment) : '';   // the column is under the IFRA card: "51st" says enough
  if (!r.cert) return `${am ? am + ' · ' : ''}<span class="fr-warn">${flMsg('ui.frg.no_certificate', null, "no certificate")}</span>`;
  return `${am ? am + ' · ' : ''}<a class="fr-doc" onclick="downloadIngredientDoc('${escJsAttr(r.id)}','${escJsAttr(r.cert.id)}',true)">${_frgEsc(r.cert.name)}</a>`;
}
// Both tables sort by a header click (Shift+click for a second key) and take column widths, like the app's other
// tables (Jun, 23 Nov). Never sorted: the tab's own order, what needs attention first. Views 'frIfra', 'frAllergens'.
const _FRG_STATUS_ORDER = { prohibited: 0, over: 1, unknown: 2, pass: 3, unrestricted: 4, nocat: 5 };
const _frgLimitSort = (r) => !r.limit ? -1 : r.limit.kind === 'prohibited' ? 0 : r.limit.kind === 'unrestricted' ? Infinity : r.limit.maxPct;
function _frgIfraSortVal(r, col) {
  switch (col) {
    case 'name': return r.name;
    case 'pct': return r.pct;
    case 'limit': return _frgLimitSort(r);
    case 'headroom': return r.headroom == null ? Infinity : r.headroom;
    case 'status': return _FRG_STATUS_ORDER[r.status] != null ? _FRG_STATUS_ORDER[r.status] : 9;
    case 'source': return (r.amendment || '') + ' ' + ((r.cert && r.cert.name) || '');
    default: return '';
  }
}
function _frgAllergenSortVal(a, col) {
  switch (col) {
    case 'name': return a.name;
    case 'cas': return a.cas || '';
    case 'pct': return a.pct;
    case 'label': return !a._listed ? 3 : a.label == null ? 2 : a.label ? 0 : 1;
    case 'from': return (a.sources.slice().sort((x, y) => y.pct - x.pct)[0] || {}).name || '';
    default: return '';
  }
}
const _frgSorted = (list, view, acc) => (typeof sortData === 'function' ? sortData(list, view, acc) : list);
// A header through the app's sort helper; a right-aligned one for numbers.
const _frgTh = (view, col, label, num) => typeof thSort === 'function'
  ? thSort(view, col, label, num ? 'text-align:right' : '').replace('<th ', num ? '<th class="num" ' : '<th ')
  : `<th data-col="${col}"${num ? ' class="num"' : ''}>${label}</th>`;
// After the tab is drawn: the resize handles and each column's saved width.
function _frgTablesWire() {
  ['frIfra', 'frAllergens'].forEach(v => {
    const t = document.getElementById('fr-table-' + v);
    if (t && typeof enableColResize === 'function') try { enableColResize(t, v); } catch (_) {}
  });
}
// A header click redraws the tab (sorting.js asks this map).
function _frgRedrawTables() {
  const el = document.getElementById('tab-fragrance'), f = el && _frgFormula(el.dataset.fid);
  if (!f) return;
  el.innerHTML = flFrTabHtml(f);
  _frgTablesWire();
}
if (typeof _SORT_RENDER_MAP !== 'undefined') { _SORT_RENDER_MAP.frIfra = _frgRedrawTables; _SORT_RENDER_MAP.frAllergens = _frgRedrawTables; }
function _frgIfraTableHtml(c) {
  const body = _frgSorted(c.rows, 'frIfra', _frgIfraSortVal).map(r => {
    const [cls, word] = _FRG_STATUS[r.status];
    const lim = !r.limit ? '—' : r.limit.kind === 'unrestricted' ? flMsg('ui.common.none', null, "None") : r.limit.kind === 'prohibited' ? '0' : _frgPct(r.limit.maxPct) + '%';
    return `<tr><td data-col="name"><a class="fr-name" translate="no" onclick="navigate('ingredient-detail','${escJsAttr(r.id)}')">${_frgEsc(r.name)}</a></td>
      <td data-col="pct" class="num">${_frgPct(r.pct)}%</td><td data-col="limit" class="num">${lim}</td>
      <td data-col="headroom" class="num">${r.headroom == null ? '' : (r.headroom < 0 ? '−' : '') + _frgPct(Math.abs(r.headroom)) + '%'}</td>
      <td data-col="status">${word ? `<span class="badge badge-${cls}">${word}</span>` : ''}</td><td data-col="source" class="fr-src fr-nw">${_frgSourceHtml(r)}</td></tr>`;
  }).join('');
  const v = 'frIfra';
  return `<div class="table-wrapper"><table class="fr-table fl-band" id="fr-table-${v}"><thead><tr>${_frgTh(v, 'name', flMsg('ui.dash.col.material', null, "Material"))}${_frgTh(v, 'pct', flMsg('ui.frg.col_in_product', null, "In product"), true)}${_frgTh(v, 'limit', flMsg('ui.frg.col_limit', null, "Limit"), true)}${_frgTh(v, 'headroom', flMsg('ui.frg.col_headroom', null, "Headroom"), true)}${_frgTh(v, 'status', flMsg('ui.col.status', null, "Status"))}${_frgTh(v, 'source', flMsg('ui.col.source', null, "Source"))}</tr></thead><tbody>${body}</tbody></table></div>`;
}
function _frgAllergenTableHtml(c) {
  if (!c.allergens.length && !c.unlisted.length) return `<div class="fr-dim">${c.noDecl.length ? flMsg('ui.frg.no_allergens_on_declarations', null, "No allergens on the declarations on file.") : flMsg('ui.frg.no_regulated_allergens', null, "No regulated allergens declared.")}</div>`;
  const src = (a) => a.sources.slice().sort((x, y) => y.pct - x.pct).map(s => `${_frgEsc(s.name)} ${_frgPct(s.pct)}%`).join(', ');
  const row = (a) => { const listed = a._listed; return `<tr><td data-col="name" translate="no">${listed ? `<a class="fr-name" onclick="flFrFindSources('${escJsAttr(a.name)}')">${_frgEsc(a.name)}</a>` : _frgEsc(a.name)}</td><td data-col="cas" class="fr-cas" translate="no">${_frgEsc(a.cas)}</td><td data-col="pct" class="num">${_frgPct(a.pct)}%</td>
    <td data-col="label">${!listed ? '<span class="badge badge-gray">' + flMsg('ui.frg.not_on_eu_list', null, "Not on the EU list") + '</span>' : a.label == null ? '' : a.label ? '<span class="badge badge-amber">' + flMsg('ui.frg.word_label', null, "Label") + '</span>' : '<span class="badge badge-gray">' + flMsg('ui.frg.word_below', null, "Below") + '</span>'}</td><td data-col="from" class="fr-src">${src(a)}</td></tr>`; };
  const all = c.allergens.map(a => ({ ...a, _listed: true })).concat(c.unlisted.map(a => ({ ...a, _listed: false, sources: a.sources || [] })));
  const v = 'frAllergens';
  return `<div class="table-wrapper"><table class="fr-table fl-band" id="fr-table-${v}"><thead><tr>${_frgTh(v, 'name', flMsg('ui.frg.col_allergen', null, "Allergen"))}${_frgTh(v, 'cas', 'CAS')}${_frgTh(v, 'pct', flMsg('ui.frg.col_in_product', null, "In product"), true)}${_frgTh(v, 'label', c.use ? _frgEsc(FL_FR_USES[c.use]) : flMsg('ui.frg.word_label', null, "Label"))}${_frgTh(v, 'from', flMsg('ui.frg.col_from', null, "From"))}</tr></thead>
    <tbody>${_frgSorted(all, v, _frgAllergenSortVal).map(row).join('')}</tbody></table></div>`;
}
// One unweighable row in words: "Xanthan Gum is in Trash", "Glycerin: no density".
function _frgUnresolvedText(u) {
  if (!u) return '';
  const ingName = id => { const i = _frgIng(id); if (i) return _frgName(i); const t = typeof flTrashEntryFor === 'function' ? flTrashEntryFor('ingredient', id) : null; return t && t.item ? t.item.name : ''; };
  const formName = id => { const f = (db.formulations || []).find(x => x && x.id === id); if (f) return f.name || f.uid; const t = typeof flTrashEntryFor === 'function' ? flTrashEntryFor('formulation', id) : null; return t && t.item ? t.item.name : ''; };
  switch (u.reason) {
    case 'missing-ingredient': { const n = ingName(u.ingredientId); return n ? flMsg('ui.frg.in_trash', { p0: n }, "{{p0}} is in Trash") : flMsg('ui.frg.ingredient_gone', null, "an ingredient that is no longer here"); }
    case 'deleted-subformula': { const n = formName(u.formulationId); return n ? flMsg('ui.frg.in_trash', { p0: n }, "{{p0}} is in Trash") : flMsg('ui.frg.subformula_gone', null, "a sub-formula that is no longer here"); }
    case 'no-density': return `${ingName(u.ingredientId) || flMsg('ui.frg.an_ingredient', null, "an ingredient")}${flMsg('ui.frg.no_density_suf', null, ": no density")}`;
    case 'no-subformula-density': return `${formName(u.formulationId) || flMsg('ui.frg.a_subformula', null, "a sub-formula")}${flMsg('ui.frg.no_density_suf', null, ": no density")}`;
    case 'no-weight': return `${u.ingredientId ? ingName(u.ingredientId) : formName(u.formulationId) || flMsg('ui.frg.a_row', null, "a row")}${flMsg('ui.frg.no_weight_per_piece', null, ": no weight per piece")}`;
    case 'unknown-unit': return `${ingName(u.ingredientId) || flMsg('ui.frg.a_row', null, "a row")}${flMsg('ui.frg.unit_quote', null, ": unit \"")}${u.unit || ''}"`;
    case 'mixed-basis': return flMsg('ui.frg.mixed_basis', null, "percent rows mixed with weight rows");
    case 'cycle': return flMsg('ui.frg.cycle', null, "a sub-formula that contains itself");
    case 'bad-amount': return `${u.ingredientId ? ingName(u.ingredientId) : formName(u.formulationId) || flMsg('ui.frg.a_row', null, "a row")}${flMsg('ui.frg.amount_quote', null, ": amount \"")}${u.amount}"`;
    default: return '';
  }
}
function _frgUnknownsHtml(c) {
  const list = (a) => `<span translate="no">${_frgEsc(a.slice(0, 12).join(', '))}${a.length > 12 ? flMsg('ui.frg.and_more', { p0: a.length - 12 }, " and {{p0}} more") : ''}</span>`;
  const parts = [];
  if (c.noLimit.length) parts.push(`<div><strong>${flMsg('ui.frg.unknown_no_limit_head', { p0: _frgEsc(c.category) }, "No limit on file for category {{p0}}:")}</strong> ${list(c.noLimit)}</div>`);
  if (c.noDecl.length) parts.push(`<div><strong>${flMsg('ui.frg.unknown_no_decl_head', null, "No allergen declaration:")}</strong> ${list(c.noDecl)}</div>`);
  if (c.noSource.length) parts.push(`<div><strong>${flMsg('ui.frg.unknown_no_source_head', null, "No source document:")}</strong> ${list(c.noSource.map(s => `${s.name} (${s.what})`))}</div>`);
  if (c.unresolved) parts.push(c.unresolvedWhy && c.unresolvedWhy.length
    ? `<div><strong>${flMsg('ui.frg.unknown_compound_head', null, "Composition:")}</strong> ${flMsg('ui.frg.unknown_compound_colon', null, "part of it could not be weighed:")} ${list([...new Set(c.unresolvedWhy)])}.</div>`
    : '<div><strong>' + flMsg('ui.frg.unknown_compound_head', null, "Composition:") + '</strong> ' + flMsg('ui.frg.unknown_compound_hint', null, "part of it could not be weighed. Check the units and densities on the Composition tab.") + '</div>');
  if (!parts.length) return '';
  return `<div class="card"><div class="card-header"><h2>${flMsg('ui.frg.unknown_heading', null, "Unknown")}</h2></div><div class="card-body fr-unknowns">${parts.join('')}
    <div class="fr-dim">${flMsg('ui.frg.unknown_fix_hint', null, "Add the limits, the declaration, and their documents on each ingredient (Edit, Fragrance details).")}</div></div></div>`;
}
function _frgControlsHtml(f, c) {
  const id = escJsAttr(f.id), st = _frgSettings(f);   // inside '…' in an onclick: quotes and backslashes too
  const seg = (u) => `<button type="button" class="fl-seg${c.use === u ? ' on' : ''}" aria-pressed="${c.use === u}" onclick="flFrSet('${id}','use','${u}')">${FL_FR_USES[u]}</button>`;
  return `<div class="card"><div class="card-header"><h2>${flMsg('ui.frg.product_heading', null, "Product")}</h2><span id="fr-saved" class="fl-saved-tick" role="status"></span></div>
    <div class="card-body nl-form fr-form-side">
      <label>${flMsg('ui.audit.field.ifra_category', null, "IFRA category")}<select id="fr-cat-in" onchange="flFrSet('${id}','category',this.value)"><option value="">${flMsg('ui.tt.choose', null, "Choose…")}</option>${FL_FR_CATEGORIES.map(k => `<option value="${k}"${c.category === k ? ' selected' : ''}>${_frgEsc(_frgCatText(k))}</option>`).join('')}</select></label>
      ${c.useApplies || c.use ? `<label>${flMsg('ui.audit.field.product_use', null, "Product use")}<span class="nl-unit"><span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.audit.field.product_use', null, "Product use")}">${seg('leave-on')}${seg('rinse-off')}</span></span></label>` : ''}
      ${c.rootOil ? `<label data-tip="${flMsg('ui.frg.tip_dosage', null, "How much of this oil goes into the finished product. 100 checks it as sold.")}">${flMsg('ui.frg.dosage_in_product', null, "Dosage in the product")}<span class="nl-unit"><input id="fr-dose-in" type="number" min="0" max="100" step="any" inputmode="decimal" value="${st.dosage !== 100 ? _frgEsc(String(st.dosage)) : ''}" placeholder="100" onchange="flFrSet('${id}','dosage',this.value)"><em>%</em></span></label>` : ''}
      ${c.others.length ? `<div class="fr-dim" data-tip="${_frgEsc(c.others.slice(0, 12).join(', ') + (c.others.length > 12 ? ` +${c.others.length - 12} more` : ''))}">${c.others.length === 1 ? flMsg('ui.frg.other_ing_one', { p0: c.others.length }, "{{p0}} other ingredient is not a fragrance material. Not checked.") : flMsg('ui.frg.other_ing_many', { p0: c.others.length }, "{{p0}} other ingredients are not fragrance materials. Not checked.")}</div>` : ''}
    </div></div>`;
}
// The Free teaser's backdrop: a sample, not the formula's data. Same table markup as the real tab, sorting off.
const _FRG_TEASE_ROWS = [
  ['Citrus oil blend', 0.42, '0.60%', '0.18%', 'pass'], ['Rose absolute', 0.15, '0.10%', '−0.05%', 'over'],
  ['Vanilla extract', 0.30, 'None', '', 'unrestricted'], ['Woody accord', 0.22, '—', '', 'unknown'],
  ['Lavender oil', 0.38, '1.20%', '0.82%', 'pass'],
];
function _frgTeaseSampleHtml() {
  const rows = _FRG_TEASE_ROWS.map(([name, pct, lim, head, st]) => { const [cls, word] = _FRG_STATUS[st];
    return `<tr><td>${name}</td><td class="num">${pct.toFixed(2)}%</td><td class="num">${lim}</td><td class="num">${head}</td><td><span class="badge badge-${cls}">${word}</span></td><td class="fr-src">${flMsg('ui.frg.doc_ifra_certificate', null, "IFRA certificate")}</td></tr>`; }).join('');
  return `<div class="fr-tease-sample" aria-hidden="true" inert><div class="fr-verdict bad"><strong>${flMsg('ui.frg.verdict_over_cat5a', null, "Over the limit in category 5A at 1%.")}</strong> Rose absolute.</div>
    <div class="table-wrapper"><table class="fr-table fl-band"><thead><tr><th>${flMsg('ui.dash.col.material', null, "Material")}</th><th class="num">${flMsg('ui.frg.col_in_product', null, "In product")}</th><th class="num">${flMsg('ui.frg.col_limit', null, "Limit")}</th><th class="num">${flMsg('ui.frg.col_headroom', null, "Headroom")}</th><th>${flMsg('ui.col.status', null, "Status")}</th><th>${flMsg('ui.col.source', null, "Source")}</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
function flFrTabHtml(f) {
  if (!f || !flFrHasData(f)) return '';
  const c = flFrCompute(f);
  if (!_frgPro()) {
    // A made-up IFRA check, faded under the offer (Jun, 28 Nov): shows the shape of the tab, none of this formula's results.
    return `<div class="card nl-tease"><div class="card-body nl-tease-stage"><div class="nl-tease-wrap">${_frgTeaseSampleHtml()}<div class="nl-tease-card">
        <div class="nl-tease-t">${flMsg('ui.frg.tab_title', null, "Fragrance compliance")} <span class="asm-designer-pro-badge usda-pro">Pro</span></div>
        <div class="nl-tease-s">${c.rows.length ? (c.rows.length === 1 ? flMsg('ui.frg.tease_count_one', { p0: c.rows.length }, "{{p0}} fragrance material to check against IFRA.") : flMsg('ui.frg.tease_count_many', { p0: c.rows.length }, "{{p0}} fragrance materials to check against IFRA.")) : flMsg('ui.frg.tease_generic', null, "IFRA limits and allergens for this formula.")}</div>
        <button class="btn btn-primary btn-sm" onclick="proUpsell('formulations.fragranceCompliance')">${flMsg('ui.frg.see_pro_adds', null, "See what Pro adds")}</button>
      </div></div></div></div>`;
  }
  if (!c.has) return `<div class="fr-wrap"><div class="fr-side">${_frgControlsHtml(f, c)}</div><div class="fr-main"><div class="card"><div class="card-body"><div class="fr-verdict warn"><strong>${flMsg('ui.frg.no_fragrance_materials', null, "No fragrance materials on this formula.")}</strong> ${flMsg('ui.frg.add_on_composition', null, "Add them on the Composition tab.")}</div></div></div></div></div>`;
  return `<div class="fr-wrap">
    <div class="fr-side">${_frgControlsHtml(f, c)}${_frgUnknownsHtml(c)}</div>
    <div class="fr-main">
      <div class="card"><div class="card-header"><h2>IFRA</h2></div>
        <div class="card-body">${_frgVerdictHtml(c)}${_frgMaxHtml(c)}${_frgIfraTableHtml(c)}</div></div>
      <div class="card"><div class="card-header"><h2>${flMsg('ui.frg.heading_allergens', null, "Allergens")} <span class="nl-sub">EU</span></h2></div>
        <div class="card-body">${c.use ? `<div class="fr-dim fr-lead">${c.toLabel.length ? `<strong>${flMsg('ui.frg.to_label_count', { p0: c.toLabel.length }, "{{p0}} to name on the label")}</strong> ${flMsg('ui.frg.above_use', { p0: FL_FR_LABEL_OVER[c.use], p1: (c.use === 'leave-on' ? flMsg('ui.frg.use_leave_on', null, "Leave-on") : flMsg('ui.frg.use_rinse_off', null, "Rinse-off")) }, "(above {{p0}}% {{p1}})")}.` : flMsg('ui.frg.none_above_use', { p0: FL_FR_LABEL_OVER[c.use], p1: (c.use === 'leave-on' ? flMsg('ui.frg.use_leave_on', null, "Leave-on") : flMsg('ui.frg.use_rinse_off', null, "Rinse-off")) }, "None above {{p0}}% {{p1}}.")}${c.noDecl.length ? ' ' + flMsg('ui.frg.incomplete_without_decl', { p0: c.noDecl.length }, "Incomplete: {{p0}} without a declaration.") : ''}</div>` : `<div class="fr-dim fr-lead">${c.useApplies ? flMsg('ui.frg.choose_use_to_label', null, "Choose leave-on or rinse-off to see which to label.") : flMsg('ui.frg.cat12_no_labelling', null, "Cosmetic allergen labelling does not apply to category 12 (no skin contact).")}</div>`}
          ${_frgAllergenTableHtml(c)}
          <div class="fr-dim fr-legal">${flMsg('ui.frg.basis', null, "Based on the certificates and declarations on file. Not a certification.")}</div></div></div>
    </div>
  </div>`;
}
function flFrRepaint() {
  const el = document.getElementById('tab-fragrance'), f = el && _frgFormula(el.dataset.fid);
  if (!f || !el || el.contains(document.activeElement)) return;
  el.innerHTML = flFrTabHtml(f);
  _frgTablesWire();
}
// Save the category, the use or the dosage on the formula, then redraw the tab.
function flFrSet(fid, key, value) {
  const f = _frgFormula(fid);
  if (!f || !['category', 'use', 'dosage'].includes(key)) return;
  // Refused before anything changes, as flNlSet (Team, 12 Dec); drawn again so a typed dosage shows the saved one.
  if (typeof flWriteRefused === 'function' && flWriteRefused(`flFrSet('${fid}')`)) {
    const el = typeof document !== 'undefined' ? document.getElementById('tab-fragrance') : null;
    if (el) { el.innerHTML = flFrTabHtml(f); _frgTablesWire(); }
    return;
  }
  if (key === 'category') { const v = String(value || '').toUpperCase(); if (FL_FR_CATEGORIES.includes(v)) f.ifraCategory = v; else delete f.ifraCategory; }
  else if (key === 'use') { if (_frgIsUse(value)) f.productUse = value; else delete f.productUse; }
  else {
    const n = _frgNum(value);
    if (n > 0 && n < FL_FR_DOSAGE_MAX) f.ifraDosagePct = n;
    else { delete f.ifraDosagePct; if (String(value == null ? '' : value).trim() && n !== 100 && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.fragrance.message.toast.f5fd736719", { defaultValue: "Dosage: above 0, up to 100 %." }) : ('Dosage: above 0, up to 100 %.'))); }
  }
  const saved = typeof _fmlSyncSave === 'function' && _fmlSyncSave(f, [key === 'category' ? 'ifraCategory' : key === 'use' ? 'productUse' : 'ifraDosagePct']);
  const el = typeof document !== 'undefined' ? document.getElementById('tab-fragrance') : null;
  if (el) { el.innerHTML = flFrTabHtml(f); _frgTablesWire(); }
  const ov = typeof document !== 'undefined' ? document.getElementById('fr-overview') : null;
  if (ov) ov.outerHTML = flFrOverviewHtml(f);
  const tick = typeof document !== 'undefined' ? document.getElementById('fr-saved') : null;
  if (tick && saved) { tick.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.fragrance.text.assigned.a774865fdb", { defaultValue: "Saved" }) : ('Saved')); setTimeout(() => { const t = document.getElementById('fr-saved'); if (t) t.textContent = ''; }, 1500); }
}

// ── Formula: Overview fields and the edit form (free) ───────
function flFrOverviewHtml(f) {
  const st = _frgSettings(f);
  if (!st.category && !st.use && !(f && flFrHasData(f))) return '';
  let line = '';
  if (_frgPro() && flFrHasData(f)) {
    const c = flFrCompute(f);
    if (c.has) {
      const [cls, word] = c.verdict === 'conforms' ? ['green', flMsg('ui.frg.word_conforms', null, "Conforms")] : c.verdict === 'over' ? ['red', flMsg('ui.frg.over_count', { p0: c.over.length }, "{{p0}} over the limit")]
        : c.verdict === 'setup' ? ['amber', flMsg('ui.frg.category_not_set', null, "Category not set")] : ['amber', flMsg('ui.frg.word_not_confirmed', null, "Not confirmed")];
      line = `<div class="detail-field"><div class="label">${flMsg('ui.frg.tab_title', null, "Fragrance compliance")}</div><div class="value"><a class="badge badge-${cls} fr-link" onclick="switchFormTab('fragrance')">${word}</a>${c.toLabel.length ? ` <span class="fr-dim">${c.toLabel.length === 1 ? flMsg('ui.frg.allergen_to_label_one', { p0: c.toLabel.length }, "{{p0}} allergen to label") : flMsg('ui.frg.allergen_to_label_many', { p0: c.toLabel.length }, "{{p0}} allergens to label")}</span>` : ''}</div></div>`;
    }
  }
  return `<div id="fr-overview" style="display:contents">
    ${st.category ? `<div class="detail-field"><div class="label">${flMsg('ui.audit.field.ifra_category', null, "IFRA category")}</div><div class="value">${_frgEsc(_frgCatText(st.category))}</div></div>` : ''}
    ${st.use && _frgUseApplies(st.category) ? `<div class="detail-field"><div class="label">${flMsg('ui.audit.field.product_use', null, "Product use")}</div><div class="value">${FL_FR_USES[st.use]}</div></div>` : ''}
    ${st.dosage !== 100 ? `<div class="detail-field"><div class="label">${flMsg('ui.frg.fragrance_dosage', null, "Fragrance dosage")}</div><div class="value">${flMsg('ui.frg.pct_in_product', { p0: _frgPct(st.dosage) }, "{{p0}}% in the product")}</div></div>` : ''}
    ${line}</div>`;
}
function flFrFormulaFieldsHtml(f) {
  const st = _frgSettings(f);
  if (!st.category && !st.use && !flFrLabUsesFragrance()) return '';
  return `<div class="form-group">
      <label data-tip="${flMsg('ui.frg.tip_ifra_category', null, "The finished product this formula is, or goes into. Each material's IFRA limit is read for it.")}">${flMsg('ui.audit.field.ifra_category', null, "IFRA category")}</label>
      <select id="ff-ifra-cat"><option value="">${flMsg('ui.common.none', null, "None")}</option>${FL_FR_CATEGORIES.map(k => `<option value="${k}"${st.category === k ? ' selected' : ''}>${_frgEsc(_frgCatText(k))}</option>`).join('')}</select>
    </div>
    <div class="form-group">
      <label data-tip="${flMsg('ui.frg.tip_product_use', null, "Sets when a fragrance allergen must be named on the label: above 0.001% leave-on, 0.01% rinse-off.")}">${flMsg('ui.audit.field.product_use', null, "Product use")}</label>
      <select id="ff-product-use"><option value="">None</option>${Object.keys(FL_FR_USES).map(k => `<option value="${k}"${st.use === k ? ' selected' : ''}>${FL_FR_USES[k]}</option>`).join('')}</select>
    </div>`;
}
// What the formula form saves: only when the fields were on the form.
function flFrFormulaCollect() {
  const c = document.getElementById('ff-ifra-cat'), u = document.getElementById('ff-product-use');
  if (!c || !u) return {};
  return { ifraCategory: FL_FR_CATEGORIES.includes(c.value) ? c.value : null, productUse: _frgIsUse(u.value) ? u.value : null };
}

// ── Ingredient: the form (free) ─────────────────────────────
// Two small tables with fixed columns and a header row each, so a number always sits under its heading. Rows are
// checked as they are typed (_frgFormCheck): a category used twice, a percent outside 0 to 100, and the allergen total.
const _FRG_KINDS = [['limit', flMsg('ui.frg.max_pct', null, "Max %")], ['prohibited', flMsg('ui.frg.prohibited', null, "Prohibited")], ['unrestricted', flMsg('ui.frg.not_restricted', null, "Not restricted")]];
const _frgCatRank = (c) => { const k = String(c || '').toLowerCase() === 'all' ? -1 : FL_FR_CATEGORIES.indexOf(String(c || '').toUpperCase()); return k === -1 && String(c || '').toLowerCase() !== 'all' ? 99 : k; };
const _frgX = '<button type="button" class="fr-x" onclick="_frgRemoveRow(this)" aria-label="' + flMsg('ui.inst.remove', null, "Remove") + '"><span class="fl-cross" aria-hidden="true"></span></button>';
function _frgLimitRowHtml(r) {
  const kind = r && r.unrestricted ? 'unrestricted' : r && (r.prohibited || _frgNum(r.maxPct) === 0) ? 'prohibited' : 'limit';
  const cat = r ? String(r.category || '').toLowerCase() === 'all' ? 'all' : String(r.category || '').toUpperCase() : '';
  return `<div class="fr-row fr-limit-row">
    <select class="fr-l-cat" aria-label="${flMsg('ui.col.category', null, "Category")}"><option value="">${flMsg('ui.tt.choose', null, "Choose…")}</option><option value="all"${cat === 'all' ? ' selected' : ''}>${flMsg('ui.frg.all_categories', null, "All categories")}</option>${FL_FR_CATEGORIES.map(k => `<option value="${k}"${cat === k ? ' selected' : ''}>${_frgEsc(_frgCatText(k))}</option>`).join('')}</select>
    <select class="fr-l-kind" aria-label="${flMsg('ui.frg.col_limit', null, "Limit")}" onchange="_frgLimitKind(this)">${_FRG_KINDS.map(([k, t]) => `<option value="${k}"${kind === k ? ' selected' : ''}>${t}</option>`).join('')}</select>
    <span class="fr-pct"><input class="fr-l-max" type="number" min="0" max="100" step="any" inputmode="decimal" aria-label="${flMsg('ui.frg.max_pct', null, "Max %")}" placeholder="${kind === 'limit' ? '0.00' : '—'}" value="${kind === 'limit' && r && r.maxPct != null ? _frgEsc(String(r.maxPct)) : ''}"${kind === 'limit' ? '' : ' disabled'} /><em>%</em></span>
    ${_frgX}
  </div>`;
}
function _frgLimitKind(sel) {
  const i = sel.closest('.fr-row').querySelector('.fr-l-max');
  i.disabled = sel.value !== 'limit'; i.placeholder = i.disabled ? '—' : '0.00';
  if (i.disabled) i.value = ''; else i.focus();
  _frgFormCheck();
}
function _frgAllergenRowHtml(r) {
  return `<div class="fr-row fr-al-row">
    <input class="fr-a-name" list="f-fr-al-list" maxlength="${FL_FR_NAME_MAX}" aria-label="${flMsg('ui.frg.col_allergen', null, "Allergen")}" placeholder="${flMsg('ui.frg.ph_allergen_name', null, "Name, or pick from the EU list")}" value="${_frgEsc(r ? r.substance || '' : '')}" onchange="_frgAllergenPicked(this)" />
    <input class="fr-a-cas" maxlength="20" aria-label="CAS" placeholder="000-00-0" value="${_frgEsc(r ? r.cas || '' : '')}" onchange="_frgAllergenPicked(this)" />
    <span class="fr-pct"><input class="fr-a-pct" type="number" min="0" max="100" step="any" inputmode="decimal" aria-label="${flMsg('ui.frg.aria_pct_in_material', null, "Percent in this material")}" placeholder="0.00" value="${r && r.pct != null ? _frgEsc(String(r.pct)) : ''}" /><em>%</em></span>
    ${_frgX}
  </div>`;
}
// A name picked fills its CAS; a CAS typed fills its name. Neither overwrites what is already there.
function _frgAllergenPicked(inp) {
  const row = inp.closest('.fr-row'), name = row.querySelector('.fr-a-name'), cas = row.querySelector('.fr-a-cas');
  const e = flFrAllergenFor(name.value, cas.value);
  if (e && !cas.value.trim()) cas.value = e.cas[0];
  if (e && !name.value.trim()) name.value = e.name;
  _frgFormCheck();
}
function _frgRemoveRow(btn) { btn.closest('.fr-row').remove(); _frgFormCheck(); }
function _frgAddRow(listId, html) {
  const list = document.getElementById(listId);
  if (!list) return;
  list.insertAdjacentHTML('beforeend', html);
  const f = list.lastElementChild && list.lastElementChild.querySelector('select, input');
  _frgFormCheck();
  if (f) f.focus();
}
function _frgAddLimit() { _frgAddRow('f-fr-limits', _frgLimitRowHtml(null)); }
function _frgAddAllergen() { const n = document.getElementById('f-fr-none'); if (n) n.checked = false; _frgAddRow('f-fr-allergens', _frgAllergenRowHtml(null)); }
function _frgNoneTicked(box) { if (box.checked) document.getElementById('f-fr-allergens').innerHTML = ''; _frgFormCheck(); }
// Marks what Save would refuse, as it is typed, and keeps the two summary lines current.
function _frgFormCheck() {
  const lim = document.getElementById('f-fr-limits'), al = document.getElementById('f-fr-allergens');
  if (!lim || !al) return;
  const bad = (el, on, why) => { el.classList.toggle('fr-bad', !!on); if (on) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid'); el.title = on ? why : ''; };
  const pctBad = (inp, zeroOk) => { const raw = inp.value.trim(), n = _frgNum(raw); return !inp.disabled && raw !== '' && (!(zeroOk ? n >= 0 : n > 0) || n > 100); };
  const seen = new Map();
  lim.querySelectorAll('.fr-limit-row').forEach(row => { const c = row.querySelector('.fr-l-cat').value; if (c) seen.set(c, (seen.get(c) || 0) + 1); });
  let nLim = 0;
  lim.querySelectorAll('.fr-limit-row').forEach(row => {
    const c = row.querySelector('.fr-l-cat'), m = row.querySelector('.fr-l-max');
    bad(c, c.value && seen.get(c.value) > 1, flMsg('ui.frg.err_dup_category', null, "This category is there twice."));
    bad(m, pctBad(m, true), flMsg('ui.frg.err_between_0_100', null, "Between 0 and 100."));
    if (c.value) nLim++;
  });
  let total = 0, nAl = 0;
  al.querySelectorAll('.fr-al-row').forEach(row => {
    const p = row.querySelector('.fr-a-pct'), n = _frgNum(p.value);
    bad(p, pctBad(p, false), flMsg('ui.frg.err_above_0_100', null, "Above 0, up to 100."));
    if (n > 0 && n <= 100) { total += n; nAl++; }
  });
  const heads = document.querySelectorAll('.fr-form .fr-cols');
  if (heads[0]) heads[0].hidden = !lim.children.length;
  if (heads[1]) heads[1].hidden = !al.children.length;
  const as = document.getElementById('f-fr-al-sum');
  const picked = (id) => { const e = document.getElementById(id), o = e && e.value ? e.selectedOptions[0] : null; return o ? o.textContent : ''; };
  const hint = (id, text, warn) => { const h = document.querySelector('#' + id + ' > .fl-fold-h .fl-fold-hint'); if (h) { h.textContent = text; h.classList.toggle('fr-warn', !!warn); } };
  const am = document.getElementById('f-fr-amend'), none = document.getElementById('f-fr-none');
  const anyBad = (list) => !!list.querySelector('.fr-bad');
  hint('f-fr-fold-limits', _frgLimitsHint(nLim, am ? am.value.trim() : '', picked('f-fr-cert')) + (anyBad(lim) ? flMsg('ui.frg.check_a_row', null, " · check a row") : ''), anyBad(lim) || (nLim && !picked('f-fr-cert')));
  hint('f-fr-fold-allergens', _frgAllergensHint(nAl, total, !!(none && none.checked) && !al.children.length, picked('f-fr-decl'), !!document.querySelector('.fr-form [data-fr-auto]')) + (anyBad(al) ? flMsg('ui.frg.check_a_row', null, " · check a row") : ''), anyBad(al) || total > 100 + 1e-9 || ((nAl || (none && none.checked)) && !picked('f-fr-decl')));
  if (as) { const over = total > 100 + 1e-9; as.classList.toggle('fr-warn', over); as.textContent = !al.children.length ? '' : nAl ? flMsg('ui.frg.total_pre', { p0: _frgPct(total), p1: over ? flMsg('ui.frg.more_than_whole', null, ": more than the whole material") : '' }, "Total {{p0}}%{{p1}}") : ''; }
}
function _frgPasteToggle(which) { const b = document.getElementById('f-fr-paste-' + which); if (b) { b.hidden = !b.hidden; if (!b.hidden) b.querySelector('textarea').focus(); } }
function _frgPasteRead(which) {
  const box = document.getElementById('f-fr-paste-' + which), ta = box && box.querySelector('textarea');
  if (!ta) return;
  const res = which === 'limits' ? flFrParseLimits(ta.value) : flFrParseAllergens(ta.value);
  const list = document.getElementById(which === 'limits' ? 'f-fr-limits' : 'f-fr-allergens');
  if (!res.rows.length) { if (typeof toast === 'function') toast(which === 'limits' ? flMsg('ui.frg.paste_no_rows_limits', null, "No rows read. One per line: category, then the max %.") : flMsg('ui.frg.paste_no_rows_allergens', null, "No rows read. One per line: name, CAS, %.")); return; }
  list.insertAdjacentHTML('beforeend', res.rows.map(which === 'limits' ? _frgLimitRowHtml : _frgAllergenRowHtml).join(''));
  if (which === 'allergens') { const n = document.getElementById('f-fr-none'); if (n) n.checked = false; }
  ta.value = ''; box.hidden = true;
  _frgFormCheck();
  if (typeof toast === 'function') toast(flMsg('ui.frg.paste_read_one', { p0: res.rows.length, p1: res.rows.length === 1 ? flMsg('ui.frg.word_row_one', null, "row") : flMsg('ui.frg.word_row_many', null, "rows"), p2: res.skipped ? flMsg('ui.frg.paste_skipped', { p0: res.skipped }, ", {{p0}} skipped") : '' }, "{{p0}} {{p1}} read{{p2}}. Check them against the document."));
}
// The ingredient's documents, the Fragrance Compliance ones first (Documents › Fragrance Compliance, 23 Nov); the rest
// stay pickable under their own heading, since older certificates were filed under Other.
function _frgDocSelectHtml(id, ing, picked, none) {
  const docs = (ing && Array.isArray(ing.documents) ? ing.documents : []).filter(d => d && !d.deleted);
  const opt = d => `<option value="${_frgEsc(d.id)}"${d.id === picked ? ' selected' : ''}>${_frgEsc(d.filename || d.name || d.id)}</option>`;
  const frag = docs.filter(d => d.docType === 'FRAG'), rest = docs.filter(d => d.docType !== 'FRAG');
  const body = frag.length && rest.length
    ? `<optgroup label="${flMsg('ui.frg.tab_title', null, "Fragrance compliance")}">${frag.map(opt).join('')}</optgroup><optgroup label="${flMsg('ui.frg.other_documents', null, "Other documents")}">${rest.map(opt).join('')}</optgroup>`
    : frag.concat(rest).map(opt).join('');
  return `<select id="${id}"${docs.length ? '' : ' disabled'}><option value="">${docs.length ? none : flMsg('ui.frg.no_documents_yet', null, "No documents yet")}</option>${body}</select>`;
}
// Upload right where the certificate is picked (Jun, 5 Dec: "in class details card, when edit, it is unclear how to
// upload these docs"). The PDF is filed under Documents › Fragrance Compliance and picked here. A new ingredient has
// nowhere to file it yet: it says to save first.
// Quiet links beside the picker, as in the other form dialogs (Jun, 5 Dec: "maybe use subtle upload and Read in Class &
// Details?"): Upload · Read from PDF. The Documents tab keeps its buttons.
function _frgDocLinksHtml(ing, selId, which) {
  const saved = !!(ing && ing.id && (db.ingredients || []).some(i => i && i.id === ing.id));
  const link = (text, onclick, title, extra) => `<span class="fl-dq-link" role="button" tabindex="0"${extra || ''} onclick="${onclick}" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}"${title ? ` title="${title}"` : ''}>${text}</span>`;
  const up = saved ? link(flMsg('ui.att.upload', null, "Upload"), `_frgUploadDoc('${escJsAttr(ing.id)}', '${selId}')`, flMsg('ui.frg.tip_upload_pdf', null, "Upload a PDF to Documents › Fragrance Compliance")) : '';
  const read = _frgCanRead() ? link(flMsg('ui.frg.read_from_pdf', null, "Read from PDF"), `flFrReadDoc('${which}')`, '', ` id="f-fr-read-${which}"`)
    : link(flMsg('ui.frg.read_from_pdf', null, "Read from PDF") + ' <span class="asm-designer-pro-badge usda-pro">Pro</span>', 'docProUpsell()', '');
  return `<span class="fl-dq fr-doc-links">${up}${up ? '<span class="fl-dq-sep" aria-hidden="true">·</span>' : ''}${read}</span>${saved ? '' : '<span class="fr-dim fr-up-hint">' + flMsg('ui.frg.save_to_upload', null, "Save the ingredient to upload its PDF here.") + '</span>'}`;
}
function _frgUploadDoc(ingId, selId) {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'application/pdf';
  input.onchange = async e => {
    const file = e.target.files && e.target.files[0];
    if (!file || typeof docAttach !== 'function') return;
    const res = await docAttach(ingId, 'FRAG', file);
    if (!res || res.error) { if (typeof toast === 'function') toast((res && res.error) || flMsg('ui.frg.upload_failed', null, "Upload failed."), 'error'); return; }
    const ing = (db.ingredients || []).find(i => i && i.id === ingId);
    // Both pickers list the new file; this one takes it. What the other had picked stays.
    ['f-fr-cert', 'f-fr-decl'].forEach(id => {
      const sel = document.getElementById(id); if (!sel) return;
      const keep = id === selId ? res.docId : sel.value;
      sel.outerHTML = _frgDocSelectHtml(id, ing, keep, 'Choose\u2026');
    });
    if (typeof toast === 'function') toast(flMsg('ui.frg.filed_under', { p0: file.name }, "{{p0}} filed under Documents › Fragrance Compliance"));
  };
  input.click();
}
// The two blocks inside the ingredient form's Fragrance Details panel.
function flFrIngFormHtml(ing) {
  const fd = (ing && ing.fragranceDetails) || {};
  const limits = (Array.isArray(fd.ifraLimits) ? fd.ifraLimits.filter(r => r && typeof r === 'object') : []).slice().sort((x, y) => _frgCatRank(x.category) - _frgCatRank(y.category));
  const declared = !!ing && Array.isArray(ing.fragranceAllergens), al = declared ? ing.fragranceAllergens.filter(r => r && typeof r === 'object') : [];
  const auto = !declared && ing && flFrIngAllergens(ing).auto;
  const hasDocs = !!(ing && Array.isArray(ing.documents) && ing.documents.some(d => d && !d.deleted));
  const total = al.reduce((t, r) => t + (_frgNum(r.pct) > 0 ? _frgNum(r.pct) : 0), 0);
  const limitsBody = `<div class="fr-block">
      <div class="fr-dim fr-from">${flMsg('ui.frg.from_supplier_cert', null, "From the supplier’s IFRA certificate.")}</div>
      <div class="fr-form-top">
        <label class="fr-f-short">${flMsg('ui.frg.amendment', null, "Amendment")}<input id="f-fr-amend" maxlength="20" placeholder="51st" value="${_frgEsc(fd.ifraAmendment || '')}" /></label>
        <label class="fr-f-doc">${flMsg('ui.frg.certificate', null, "Certificate")}${_frgDocSelectHtml('f-fr-cert', ing, fd.ifraCertDocId, 'Choose\u2026')}</label>${_frgDocLinksHtml(ing, 'f-fr-cert', 'limits')}
      </div>
      <div class="fr-row fr-cols"${limits.length ? '' : ' hidden'}><span>${flMsg('ui.col.category', null, "Category")}</span><span>${flMsg('ui.frg.col_limit', null, "Limit")}</span><span class="num">${flMsg('ui.frg.max_col', null, "Max")}</span><span></span></div>
      <div id="f-fr-limits">${limits.map(_frgLimitRowHtml).join('')}</div>
      <div class="fr-form-act"><button type="button" class="btn btn-secondary btn-sm" onclick="_frgAddLimit()">${flMsg('ui.frg.add_limit', null, "+ Add limit")}</button><button type="button" class="btn btn-secondary btn-sm" onclick="_frgPasteToggle('limits')">${flMsg('ui.frg.paste_table', null, "Paste table")}</button></div>
      <div id="f-fr-paste-limits" class="fr-paste" hidden><textarea rows="4" aria-label="${flMsg('ui.frg.aria_certificate_table', null, "Certificate table")}" placeholder="4   1.2&#10;5A  0.5&#10;9   No restriction"></textarea><button type="button" class="btn btn-secondary btn-sm" onclick="_frgPasteRead('limits')">${flMsg('ui.frg.read_rows', null, "Read rows")}</button></div>
    </div>`;
  const allergensBody = `<div class="fr-block">
      <div class="fr-dim fr-from">${flMsg('ui.frg.pct_from_decl', null, "% in this material, from the allergen declaration.")}</div>
      <div class="fr-form-top">
        <label class="fr-f-doc">${flMsg('ui.frg.declaration', null, "Declaration")}${_frgDocSelectHtml('f-fr-decl', ing, ing && ing.allergenDeclDocId, 'Choose\u2026')}</label>${_frgDocLinksHtml(ing, 'f-fr-decl', 'allergens')}
        <label class="fr-check"><input type="checkbox" id="f-fr-none"${declared && !al.length ? ' checked' : ''} onchange="_frgNoneTicked(this)" /> ${flMsg('ui.frg.declares_none', null, "Declares none")}</label>
      </div>
      ${auto ? '<div class="fr-dim" data-fr-auto>' + flMsg('ui.frg.on_eu_list_by_cas', null, "On the EU list by its CAS: counted as 100% of itself. Add rows only to say otherwise.") + '</div>' : ''}
      <div class="fr-row fr-cols"${al.length ? '' : ' hidden'}><span>${flMsg('ui.frg.col_allergen', null, "Allergen")}</span><span>CAS</span><span class="num">${flMsg('ui.frg.col_in_material', null, "In material")}</span><span></span></div>
      <div id="f-fr-allergens">${al.map(_frgAllergenRowHtml).join('')}</div>
      <div class="fr-form-act"><button type="button" class="btn btn-secondary btn-sm" onclick="_frgAddAllergen()">${flMsg('ui.frg.add_allergen', null, "+ Add allergen")}</button><button type="button" class="btn btn-secondary btn-sm" onclick="_frgPasteToggle('allergens')">${flMsg('ui.frg.paste_table', null, "Paste table")}</button><span id="f-fr-al-sum" class="fr-dim"></span></div>
      <div id="f-fr-paste-allergens" class="fr-paste" hidden><textarea rows="4" aria-label="${flMsg('ui.frg.aria_declaration_table', null, "Declaration table")}" placeholder="Linalool  78-70-6  12.5&#10;Limonene  5989-27-5  3.1"></textarea><button type="button" class="btn btn-secondary btn-sm" onclick="_frgPasteRead('allergens')">${flMsg('ui.frg.read_rows', null, "Read rows")}</button></div>
    </div>`;
  // Both start folded (Jun, 23 Nov): one line each says what is inside, so the class details stay short for someone
  // who only sets the family and the note. The lines are kept current by _frgFormCheck.
  const certName = (id) => { const d = id && ing && Array.isArray(ing.documents) ? ing.documents.find(x => x && x.id === id && !x.deleted) : null; return d ? d.filename || d.name || '' : ''; };
  const limHint = _frgLimitsHint(limits.length, String(fd.ifraAmendment || '').trim(), certName(fd.ifraCertDocId));
  const alHint = _frgAllergensHint(al.length, total, declared && !al.length, certName(ing && ing.allergenDeclDocId), !!auto);
  return `<div class="form-group span-2 fr-form" data-ing="${_frgEsc(ing && ing.id || '')}" oninput="_frgFormCheck()" onchange="_frgFormCheck()">
    ${fd.ifraCategory ? `<div class="fr-legacy">${flMsg('ui.frg.legacy_category_pre', null, "Category on file (legacy):")}<strong class="fl-val">${_frgEsc(String(fd.ifraCategory))}</strong>${flMsg('ui.frg.legacy_category_suf', null, ". Not used in any check.")}</div>` : ''}
    ${flFoldHtml('f-fr-fold-limits', flMsg('ui.audit.field.ifra_limits', null, "IFRA limits"), _frgEsc(limHint), false, limitsBody)}
    ${flFoldHtml('f-fr-fold-allergens', flMsg('ui.audit.field.fragrance_allergens', null, "Fragrance allergens"), _frgEsc(alHint), false, allergensBody)}
    <datalist id="f-fr-al-list">${FL_FR_ALLERGENS.map(a => `<option value="${_frgEsc(a.name)}"></option>`).join('')}</datalist>
    ${hasDocs ? '' : '<div class="fr-dim">' + flMsg('ui.frg.attach_docs_hint', null, "Attach the certificate and the declaration on the Documents tab, under Fragrance Compliance, then choose them here.") + '</div>'}
  </div>`;
}
// The folded line of each block: what is inside, and what is missing.
function _frgLimitsHint(n, amendment, cert) {
  if (!n) return 'None yet';
  return [(n === 1 ? flMsg('ui.frg.count_category_one', { p0: n }, "{{p0}} category") : flMsg('ui.frg.count_category_many', { p0: n }, "{{p0}} categories")), amendment, cert || flMsg('ui.frg.no_certificate_chosen', null, "no certificate chosen")].filter(Boolean).join(' · ');
}
function _frgAllergensHint(n, total, none, decl, auto) {
  if (none) return [flMsg('ui.frg.declares_none', null, "Declares none"), decl || flMsg('ui.frg.no_declaration_chosen', null, "no declaration chosen")].join(' · ');
  if (!n) return auto ? flMsg('ui.frg.auto_by_cas', null, "100% of itself, by its CAS") : flMsg('ui.frg.none_yet', null, "None yet");
  return [(n === 1 ? flMsg('ui.frg.count_allergen_one', { p0: n }, "{{p0}} allergen") : flMsg('ui.frg.count_allergen_many', { p0: n }, "{{p0}} allergens")), flMsg('ui.frg.hint_total', { p0: _frgPct(total) }, "total {{p0}}%"), decl || flMsg('ui.frg.no_declaration_chosen', null, "no declaration chosen")].join(' · ');
}
// ── Read the rows from the PDF (Pro, the lab's own AI key) ──
// The certificate or declaration picked above is sent to the AI provider the lab has set up (js/doc-extract.js: the
// same call, key and gate as Extract on the Documents tab) and the rows it returns are ADDED to the form, marked, and
// left unsaved: the form is the review step, and Save is the person's own. Nothing is read without a document picked,
// so every row that arrives already has its source. A row already in the form is never replaced.
const _frgCanRead = () => typeof hasFeature !== 'function' || hasFeature('docs.extract');
function _frgReadPrompt(which, ing) {
  const name = _frgName(ing);
  if (which === 'limits') return [
    `The attached document is a supplier's IFRA certificate (or IFRA conformity statement) for the fragrance material "${name}".`,
    'Extract the maximum use level for each IFRA product category the document states.',
    'Return ONLY JSON: {"amendment": string|null, "limits": [{"category": string, "status": "limit"|"prohibited"|"not restricted", "maxPct": number|null}]}.',
    'category is the IFRA category exactly as printed: 1, 2, 3, 4, 5A, 5B, 5C, 5D, 6, 7A, 7B, 8, 9, 10A, 10B, 11A, 11B or 12. amendment is the IFRA amendment the certificate cites, such as "51st".',
    'maxPct is the percent in the finished product as a plain number (0.5, not "0.5%"). Use status "not restricted" with maxPct null when the document says no restriction applies in that category, and "prohibited" when it says not permitted.',
    'Include only categories the document states. Do NOT guess, interpolate, or fill a category from general knowledge of IFRA Standards: if the document gives no figure for a category, leave that category out.',
  ].join('\n');
  return [
    `The attached document is a supplier's fragrance allergen declaration for the material "${name}".`,
    'Extract each declared fragrance allergen and its concentration in this material.',
    'Return ONLY JSON: {"none": boolean, "allergens": [{"name": string, "cas": string|null, "pct": number}]}.',
    'pct is the percent by weight in the material as a plain number; convert ppm to percent (1000 ppm = 0.1). Skip a substance given only as "not detected", "absent", or below a detection limit with no figure.',
    'Set "none" to true only when the document states that no regulated allergens are present. Do NOT add a substance the document does not list, and do NOT guess a concentration.',
  ].join('\n');
}
// Canned answers for the "mock" AI key (no network, no tokens): made-up numbers, for trying the flow.
function _frgReadMock(which) {
  if (which === 'limits') return { amendment: '51st', limits: [{ category: '4', status: 'limit', maxPct: 1.2 }, { category: '5A', status: 'limit', maxPct: 0.3 },
    { category: '9', status: 'limit', maxPct: 2.5 }, { category: '12', status: 'not restricted', maxPct: null }, { category: '1', status: 'prohibited', maxPct: null }, { category: '5', status: 'limit', maxPct: 9 }] };
  return { none: false, allergens: [{ name: 'Linalool', cas: '78-70-6', pct: 12.5 }, { name: 'd-Limonene', cas: '5989-27-5', pct: 3.1 }, { name: 'Geraniol', cas: null, pct: 0.4 }] };
}
// What the model returned → limit rows. Held to the same rules as a typed row; anything else is counted as skipped.
function flFrLimitsFromExtract(raw) {
  const rows = [], seen = new Set();
  let skipped = 0;
  (raw && Array.isArray(raw.limits) ? raw.limits : []).slice(0, 60).forEach(r => {
    if (!r || typeof r !== 'object') { skipped++; return; }
    const category = String(_frgText(r.category)).replace(/^(?:ifra\s*)?(?:cat(?:egory)?|class)\.?\s*/i, '').replace(/\s+/g, '').toUpperCase();
    if (!FL_FR_CATEGORIES.includes(category) || seen.has(category)) { skipped++; return; }
    const status = _frgText(r.status).toLowerCase(), m = _frgNum(r.maxPct);
    let row = null;
    if (/prohibit|not permitted|banned/.test(status)) row = { category, maxPct: 0, prohibited: true };
    else if (/not restricted|no restriction|unrestricted|no limit/.test(status)) row = { category, unrestricted: true };
    else if (m === 0) row = { category, maxPct: 0, prohibited: true };
    else if (m > 0 && m <= 100) row = { category, maxPct: m };
    if (!row) { skipped++; return; }
    seen.add(category); rows.push(row);
  });
  return { rows, skipped, amendment: _frgText(raw && raw.amendment).slice(0, 20) };
}
function flFrAllergensFromExtract(raw) {
  const rows = [], seen = new Set();
  let skipped = 0;
  (raw && Array.isArray(raw.allergens) ? raw.allergens : []).slice(0, FL_FR_ROWS_MAX).forEach(r => {
    if (!r || typeof r !== 'object') { skipped++; return; }
    const name = _frgText(r.name).slice(0, FL_FR_NAME_MAX), cas = _frgCas(_frgText(r.cas)), p = _frgNum(r.pct);
    const entry = flFrAllergenFor(name, cas), key = entry ? 'e' + entry.ref : _frgKey(name) || cas;
    if (!(p > 0) || p > 100 || !key || seen.has(key)) { skipped++; return; }
    seen.add(key); rows.push({ substance: entry ? entry.name : name, cas: cas || (entry ? entry.cas[0] : ''), pct: p });
  });
  return { rows, skipped, none: !!(raw && raw.none === true) && !rows.length };
}
let _frgReading = false;
async function flFrReadDoc(which) {
  if (which !== 'limits' && which !== 'allergens') return;
  if (!_frgCanRead()) { if (typeof docProUpsell === 'function') docProUpsell(); return; }
  if (_frgReading) return;
  const form = document.querySelector('.fr-form'), ing = form ? _frgIng(form.dataset.ing) : null;
  const sel = document.getElementById(which === 'limits' ? 'f-fr-cert' : 'f-fr-decl');
  const doc = ing && sel && Array.isArray(ing.documents) ? ing.documents.find(d => d && d.id === sel.value && !d.deleted) : null;
  const say = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  if (!doc) { say(which === 'limits' ? flMsg('ui.frg.choose_certificate_first', null, "Choose the certificate first.") : flMsg('ui.frg.choose_declaration_first', null, "Choose the declaration first.")); if (sel) sel.focus(); return; }
  const ap = typeof _aiKeyAndProvider === 'function' ? _aiKeyAndProvider() : null;
  if (!ap) return;
  const btn = document.getElementById('f-fr-read-' + which);
  _frgReading = true;
  if (btn) { btn.disabled = true; btn.setAttribute('aria-disabled', 'true'); btn.textContent = flMsg('ui.frg.reading', null, "Reading…"); }
  let raw;
  try { raw = ap.provider === 'mock' ? _frgReadMock(which) : await _runPdfExtract(ap.provider, ap.key, _frgReadPrompt(which, ing), doc); }
  catch (e) { say(flMsg('ui.frg.could_not_read', null, "Could not read the document: ") + ((e && e.message) || e)); return; }
  finally { _frgReading = false; const b = document.getElementById('f-fr-read-' + which); if (b) { b.disabled = false; b.removeAttribute('aria-disabled'); b.textContent = flMsg('ui.frg.read_from_pdf', null, "Read from PDF"); } }
  // The form may have closed, or another document been picked, while the call was out.
  const list = document.getElementById(which === 'limits' ? 'f-fr-limits' : 'f-fr-allergens'), sel2 = document.getElementById(which === 'limits' ? 'f-fr-cert' : 'f-fr-decl');
  if (!list || !sel2 || sel2.value !== doc.id) return;
  const file = _frgText(doc.filename) || flMsg('ui.frg.the_document', null, "the document");
  // A row already here that the document says otherwise is updated and marked (dogfood 6 Dec: a 52nd Amendment
  // certificate read over the 51st kept 5A at 0.15 % where it said 0.40 %, and "2 already here" hid it).
  let added = 0, had = 0, res;
  const changed = [];
  if (which === 'limits') {
    res = flFrLimitsFromExtract(raw);
    const kindOf = r => r.unrestricted ? 'unrestricted' : (r.prohibited || _frgNum(r.maxPct) === 0) ? 'prohibited' : 'limit';
    const textOf = (kind, m) => kind === 'limit' ? `${m} %` : kind === 'prohibited' ? flMsg('ui.frg.word_prohibited_lower', null, "prohibited") : flMsg('ui.frg.word_unrestricted_lower', null, "not restricted");
    const byCat = new Map([...list.querySelectorAll('.fr-limit-row')].map(x => [x.querySelector('.fr-l-cat').value, x]));
    res.rows.forEach(r => {
      const old = byCat.get(r.category);
      if (!old) { list.insertAdjacentHTML('beforeend', _frgLimitRowHtml(r)); list.lastElementChild.classList.add('fr-new'); added++; return; }
      const k0 = old.querySelector('.fr-l-kind').value, m0 = _frgNum(old.querySelector('.fr-l-max').value), k1 = kindOf(r), m1 = _frgNum(r.maxPct);
      if (k0 === k1 && (k1 !== 'limit' || m0 === m1)) { had++; return; }
      old.insertAdjacentHTML('afterend', _frgLimitRowHtml(r));
      const nw = old.nextElementSibling; old.remove(); nw.classList.add('fr-new');
      changed.push(`${r.category} ${textOf(k0, m0)} → ${textOf(k1, m1)}`);
    });
    const am = document.getElementById('f-fr-amend');
    if (am && res.amendment && am.value.trim() !== res.amendment) {
      if (am.value.trim()) changed.push(flMsg('ui.frg.changed_amendment', { p0: am.value.trim(), p1: res.amendment }, "amendment {{p0}} → {{p1}}"));
      am.value = res.amendment;
    }
  } else {
    res = flFrAllergensFromExtract(raw);
    const keyOf = (n, c) => { const e = flFrAllergenFor(n, c); return e ? 'e' + e.ref : _frgKey(n) || _frgCas(c); };
    const byKey = new Map([...list.querySelectorAll('.fr-al-row')].map(x => [keyOf(x.querySelector('.fr-a-name').value, x.querySelector('.fr-a-cas').value), x]));
    res.rows.forEach(r => {
      const old = byKey.get(keyOf(r.substance, r.cas));
      if (!old) { list.insertAdjacentHTML('beforeend', _frgAllergenRowHtml(r)); list.lastElementChild.classList.add('fr-new'); added++; return; }
      const pin = old.querySelector('.fr-a-pct'), p0 = _frgNum(pin.value), p1 = _frgNum(r.pct);
      if (p0 === p1) { had++; return; }
      pin.value = String(r.pct); old.classList.add('fr-new');
      changed.push(`${old.querySelector('.fr-a-name').value || r.substance} ${pin.defaultValue || '?'} → ${r.pct} %`);
    });
    const none = document.getElementById('f-fr-none');
    if (none) { if (added) none.checked = false; else if (res.none && !list.children.length) none.checked = true; }
  }
  if (typeof flOpenFold === 'function') flOpenFold(which === 'limits' ? 'f-fr-fold-limits' : 'f-fr-fold-allergens');
  _frgFormCheck();
  if ((added || changed.length) && typeof _ingMarkDirty === 'function') { try { _ingMarkDirty(); } catch (_) {} }
  const what = which === 'limits' ? [flMsg('ui.frg.word_limit_one', null, "limit"), flMsg('ui.frg.word_limit_many', null, "limits")] : [flMsg('ui.frg.word_allergen_one', null, "allergen"), flMsg('ui.frg.word_allergen_many', null, "allergens")];
  const bits = [added ? flMsg('ui.frg.read_added', { p0: added, p1: what[added === 1 ? 0 : 1], p2: file }, "{{p0}} {{p1}} read from {{p2}}") : changed.length ? flMsg('ui.frg.read_from_file', { p0: file }, "Read from {{p0}}") : (which === 'allergens' && res.none ? flMsg('ui.frg.file_declares_none', { p0: file }, "{{p0}} declares none") : flMsg('ui.frg.nothing_new_read', { p0: file }, "Nothing new read from {{p0}}"))];
  if (changed.length) bits.push(flMsg('ui.frg.changed_items', { p0: changed.length, p1: changed.slice(0, 3).join('; ') + (changed.length > 3 ? '; …' : '') }, "{{p0}} changed ({{p1}})"));
  if (had) bits.push(flMsg('ui.frg.unchanged', { p0: had }, "{{p0}} unchanged"));
  if (res.skipped) bits.push(flMsg('ui.frg.skipped', { p0: res.skipped }, "{{p0}} skipped"));
  say(bits.join(', ') + (added || changed.length ? flMsg('ui.frg.check_then_save', null, ". Check each against the document, then Save.") : '.'), added || changed.length ? 'info' : undefined);
}

// What the ingredient form saves. → { error } | { details: fields for fragranceDetails, fragranceAllergens, allergenDeclDocId }
//   prev: the ingredient being edited (its legacy category is kept as it is).
function flFrIngFormCollect(prev) {
  const q = (id) => document.getElementById(id), val = (id) => { const e = q(id); return e ? String(e.value || '').trim() : ''; };
  if (!q('f-fr-limits')) return null;   // the panel is not on this form
  const limits = [], seen = new Set();
  let error = '';
  document.querySelectorAll('#f-fr-limits .fr-limit-row').forEach(row => {
    const category = row.querySelector('.fr-l-cat').value, kind = row.querySelector('.fr-l-kind').value, raw = row.querySelector('.fr-l-max').value.trim();
    if (!category && !raw && kind === 'limit') return;   // an empty row
    if (!category || (category !== 'all' && !FL_FR_CATEGORIES.includes(category))) { error = error || flMsg('ui.frg.err_ifra_choose_category', null, "IFRA limits: choose a category on each row."); return; }
    if (!_FRG_KINDS.some(([k]) => k === kind)) { error = error || flMsg('ui.frg.err_ifra_choose_kind', null, "IFRA limits: choose a limit type on each row."); return; }
    if (seen.has(category)) { error = error || flMsg('ui.frg.err_ifra_dup_category', { p0: category === 'all' ? flMsg('ui.frg.all_categories', null, "All categories") : flMsg('ui.frg.in_category_plain', { p0: category }, "category {{p0}}") }, "IFRA limits: {{p0}} is there twice."); return; }
    seen.add(category);
    if (kind === 'unrestricted') { limits.push({ category, unrestricted: true }); return; }
    if (kind === 'prohibited') { limits.push({ category, maxPct: 0, prohibited: true }); return; }
    const m = _frgNum(raw);
    if (!(m >= 0) || m > 100) { error = error || flMsg('ui.frg.err_ifra_max_range', { p0: category }, "IFRA limits: category {{p0}} needs a max between 0 and 100 %."); return; }
    limits.push(m === 0 ? { category, maxPct: 0, prohibited: true } : { category, maxPct: m });
  });
  const allergens = [];
  document.querySelectorAll('#f-fr-allergens .fr-al-row').forEach(row => {
    const substance = row.querySelector('.fr-a-name').value.trim(), cas = row.querySelector('.fr-a-cas').value.trim(), raw = row.querySelector('.fr-a-pct').value.trim();
    if (!substance && !cas && !raw) return;
    const p = _frgNum(raw);
    if (!substance && !cas) { error = error || flMsg('ui.frg.err_allergen_name', null, "Fragrance allergens: name each row."); return; }
    if (!(p > 0) || p > 100) { error = error || flMsg('ui.frg.err_allergen_pct', { p0: substance || cas }, "Fragrance allergens: {{p0}} needs a percent above 0, up to 100."); return; }
    const e = flFrAllergenFor(substance, cas);
    if (allergens.length >= FL_FR_ROWS_MAX) { error = error || flMsg('ui.frg.err_allergen_max_rows', { p0: FL_FR_ROWS_MAX }, "Fragrance allergens: {{p0}} rows at most."); return; }
    allergens.push({ substance: e ? e.name : substance.slice(0, FL_FR_NAME_MAX), cas: _frgCas(cas) || (e ? e.cas[0] : ''), pct: p });
  });
  if (error) { ['f-fr-fold-limits', 'f-fr-fold-allergens'].forEach(id => { if (typeof flOpenFold === 'function') flOpenFold(id); }); _frgFormCheck(); return { error }; }
  const none = !!(q('f-fr-none') && q('f-fr-none').checked);
  const legacy = prev && prev.fragranceDetails && prev.fragranceDetails.ifraCategory;
  // A document id is kept only when it is one of this ingredient's own documents.
  const mine = (id) => !!id && !!prev && Array.isArray(prev.documents) && prev.documents.some(d => d && d.id === id && !d.deleted);
  const amend = val('f-fr-amend'), cert = mine(val('f-fr-cert')) ? val('f-fr-cert') : '', decl = mine(val('f-fr-decl')) ? val('f-fr-decl') : '';
  return {
    details: { ...(legacy ? { ifraCategory: legacy } : {}), ...(limits.length ? { ifraLimits: limits } : {}), ...(amend ? { ifraAmendment: amend.slice(0, 20) } : {}), ...(cert ? { ifraCertDocId: cert } : {}) },
    fragranceAllergens: allergens.length ? allergens : none ? [] : undefined,
    allergenDeclDocId: decl || undefined,
  };
}

// ── Ingredient: the detail page ─────────────────────────────
function flFrIngDetailHtml(ing) {
  if (!ing) return '';
  const fd = ing.fragranceDetails || {}, rows = flFrLimitRows(ing), al = flFrIngAllergens(ing);
  const doc = (id, word) => { const d = id && Array.isArray(ing.documents) ? ing.documents.find(x => x && x.id === id && !x.deleted) : null;
    return d ? `<a class="fr-doc" onclick="downloadIngredientDoc('${escJsAttr(ing.id)}','${escJsAttr(d.id)}',true)">${_frgEsc(d.filename || d.name || word)}</a>` : `<span class="fr-warn">${flMsg('ui.frg.no_doc_attached', { p0: word }, "no {{p0}} attached")}</span>`; };
  const parts = [];
  if (fd.ifraCategory) parts.push(`<div class="fr-legacy">${flMsg('ui.frg.legacy_category_pre', null, "Category on file (legacy):")}<strong class="fl-val">${_frgEsc(String(fd.ifraCategory))}</strong>${flMsg('ui.frg.legacy_category_suf', null, ". Not used in any check.")}</div>`);
  if (rows.length || fd.ifraAmendment || fd.ifraCertDocId) {
    parts.push(`<div class="fr-d-h">${flMsg('ui.audit.field.ifra_limits', null, "IFRA limits")} <span>${fd.ifraAmendment ? 'IFRA ' + _frgEsc(String(fd.ifraAmendment)) + ' · ' : ''}${doc(fd.ifraCertDocId, flMsg('ui.frg.word_certificate', null, "certificate"))}</span></div>
      ${rows.length ? `<div class="fr-d-chips">${rows.map(r => `<span class="fr-d-chip ${r.kind === 'prohibited' ? 'bad' : ''}" translate="no"><b>${r.category === 'all' ? flMsg('ui.common.all', null, "All") : _frgEsc(r.category)}</b> ${r.kind === 'unrestricted' ? flMsg('ui.frg.word_unrestricted_lower', null, "not restricted") : r.kind === 'prohibited' ? flMsg('ui.frg.word_prohibited_lower', null, "prohibited") : _frgPct(r.maxPct) + '%'}</span>`).join('')}</div>` : '<div class="fr-dim">' + flMsg('ui.frg.no_limits_typed', null, "No limits typed yet.") + '</div>'}`);
  }
  if (al.declared || ing.allergenDeclDocId) {
    parts.push(`<div class="fr-d-h">${flMsg('ui.audit.field.fragrance_allergens', null, "Fragrance allergens")} <span>${al.auto ? flMsg('ui.frg.on_eu_list_by_cas_short', null, "on the EU list by its CAS") : doc(ing.allergenDeclDocId, flMsg('ui.frg.word_declaration', null, "declaration"))}</span></div>
      ${al.rows.length ? `<div class="fr-d-chips">${al.rows.map(r => `<span class="fr-d-chip" translate="no"><b>${_frgEsc(r.name)}</b> ${_frgPct(r.pct)}%${r.entry ? '' : flMsg('ui.frg.not_on_eu_list_short', null, " · not on the EU list")}</span>`).join('')}</div>` : `<div class="fr-dim">${al.declared ? flMsg('ui.frg.declares_none_sentence', null, "Declares none.") : flMsg('ui.frg.no_rows_typed', null, "No rows typed yet.")}</div>`}`);
  }
  return parts.length ? `<div class="fr-detail">${parts.join('')}</div>` : '';
}

// ── Cosmetic ingredient list (INCI) ──────────────────────────
// A formula with no food data whose ingredients carry INCI names gets a Label tab holding the ingredient list as a
// cosmetic label prints it: INCI names by weight, largest first, the same name summed across sub-formulas; at 1% and
// under the order is free, so the list says where that begins (dogfood 17 Dec, round 10: a sunscreen had no label).
function flInciName(ing) {
  if (!ing) return '';
  const own = String(ing.inci || '').trim();
  if (own) return own;
  const cf = (ing.customFields || []).find(c => c && /^inci( name)?$/i.test(String(c.name || '').trim()) && String(c.value || '').trim());
  if (cf) return String(cf.value).trim();
  // An example imported before the field existed kept its INCI only in aliases: take it from the example itself.
  const ex = ing.exampleKey && typeof _ingExCache !== 'undefined' && _ingExCache ? (_ingExCache.ingredients || []).find(e => e.key === ing.exampleKey) : null;
  return ex && ex.inci ? String(ex.inci).trim() : '';
}
// The examples file loads on demand; a formula that needs it for its list redraws once it is in.
function flInciNeedsExamples(f) {
  if (typeof _ingExCache === 'undefined' || _ingExCache || typeof _ingExLoad !== 'function') return false;
  const rows = (typeof _flattenComposition === 'function') ? _flattenComposition(f).rows : [];
  return rows.some(r => { const i = (db.ingredients || []).find(x => x.id === r.ingredientId); return i && i.exampleKey && !i.inci; });
}
function flInciList(f) {
  const rows = (typeof _flattenComposition === 'function') ? _flattenComposition(f).rows : [];
  const byName = new Map(), missing = [];
  rows.forEach(r => {
    const ing = (db.ingredients || []).find(i => i.id === r.ingredientId);
    if (!ing || !(r._weight > 0)) return;
    const n = flInciName(ing);
    if (!n) { if (!missing.includes(ing.name)) missing.push(ing.name); return; }
    const k = n.toLowerCase();
    if (!byName.has(k)) byName.set(k, { name: n, pct: 0 });
    byName.get(k).pct += r._weight * 100;
  });
  const items = [...byName.values()].sort((a, b) => b.pct - a.pct);
  return { items, missing, firstLow: items.findIndex(x => x.pct <= 1) };
}
// Most of the formula by weight needs an INCI name before the tab appears. A 2K epoxy floor coat used to offer an
// "ingredient list" built from 3 of its 6 rows (filler, benzyl alcohol, silica) while the resin, hardener and diluent
// were missing (Jun, 17 Dec): an industrial coating has no INCI list, and a partial one is worse than none.
const FL_INCI_SHARE = 0.5;
// The share of the formula's weight that has an INCI name, water left out on both sides. Water is "Aqua" in every
// list, so counting it would let a 93% water cleaner pass on water alone while its actives stayed unnamed.
function flInciShare(f) {
  try {
    const rows = (typeof _flattenComposition === 'function') ? _flattenComposition(f).rows : [];
    let named = 0, total = 0;
    rows.forEach(r => {
      const ing = (db.ingredients || []).find(i => i.id === r.ingredientId);
      if (!ing || !(r._weight > 0)) return;
      if (typeof _nlIsWater === 'function' && _nlIsWater(ing)) return;
      total += r._weight;
      if (flInciName(ing)) named += r._weight;
    });
    return total > 0 ? named / total : 0;
  } catch (_) { return 0; }
}
function flInciHasData(f) {
  try {
    if (!f || (typeof flNlHasFoodData === 'function' && flNlHasFoodData(f))) return false;
    return flInciList(f).items.length > 0 && flInciShare(f) >= FL_INCI_SHARE;
  } catch (_) { return false; }
}
// Which label a formula gets is DECLARED, not guessed (Jun, 17 Dec: "Build the labelKind field with Lab defaults").
// No ingredient rule can tell a wall paint from a face cream: titanium dioxide, calcium carbonate and soy wax all
// carry INCI names because cosmetics use them too. So the formula says, the workspace sets what new ones assume, and
// 'auto' keeps the share guess below for the clear cases.
const FL_LABEL_KINDS = ['auto', 'food', 'inci', 'none'];
const FL_LABEL_KIND_LABELS = { auto: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.fragrance.ui.object.5a0c0c3309", { defaultValue: "Auto" }) : ('Auto')), food: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.fragrance.ui.object.438a962176", { defaultValue: "Nutrition Facts" }) : ('Nutrition Facts')), inci: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.fragrance.ui.object.cf7396b7bc", { defaultValue: "Ingredient list (INCI)" }) : ('Ingredient list (INCI)')), none: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.fragrance.ui.object.cf80d66a67", { defaultValue: "No label" }) : ('No label')) };
// The workspace default for new formulas (Lab defaults); 'auto' unless the lab set one.
function flLabelKindDefault() {
  const v = (typeof db !== 'undefined' && db && db.labelKindDefault) || 'auto';
  return FL_LABEL_KINDS.includes(v) ? v : 'auto';
}
function setLabelKindDefault(v) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  if (!FL_LABEL_KINDS.includes(v)) return;
  if (typeof db === 'undefined' || !db) return;
  db.labelKindDefault = v;
  if (typeof saveDB === 'function') saveDB();
  // sync-exempt: a workspace setting, not a record — it rides the workspace_settings blob like lotStrategy.
  try { if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.onSettingsChanged === 'function') window.__pro.onSettingsChanged(); } catch (_) {}
}
// What this formula declares, falling back to the workspace default.
function flLabelKind(f) {
  const v = f && f.labelKind;
  if (FL_LABEL_KINDS.includes(v)) return v;
  return flLabelKindDefault();
}
// What it resolves to after 'auto' is worked out: 'food', 'inci' or 'none'.
function flLabelResolved(f) {
  const k = flLabelKind(f);
  if (k === 'food' || k === 'inci') return k;
  if (k === 'none') return 'none';
  if (typeof flNlHasFoodData === 'function' && flNlHasFoodData(f)) return 'food';
  // A formula whose Reg Category (or type) says food is a food, even before its ingredients carry nutrition:
  // a hot sauce under Auto was offered no label at all (dogfood 25 Dec). The tab then says what it needs.
  if (flFrIsFood(f)) return 'food';
  return flInciHasData(f) ? 'inci' : 'none';
}
// The panel in view: what the formula resolves to, unless the switch is showing the other one this session.
let _flLabelView = 'food';
// Both panels are offered only where the formula hasn't declared one: a declared kind is the answer, not a guess.
function flLabelBoth(f) {
  try {
    if (flLabelKind(f) !== 'auto') return false;
    return !!(typeof flNlHasFoodData === 'function' && flNlHasFoodData(f))
      && flInciList(f).items.length > 0 && flInciShare(f) >= FL_INCI_SHARE;
  } catch (_) { return false; }
}
function flLabelSwitchHtml(f) {
  if (!flLabelBoth(f)) return '';
  const b = (k, t) => `<button type="button" class="btn btn-sm ${_flLabelView === k ? 'btn-primary' : 'btn-secondary'}" onclick="flLabelSwitch('${escJsAttr(f.id)}','${k}')">${t}</button>`;
  return `<div class="fl-label-switch" style="display:flex;gap:6px;margin-bottom:12px">${b('food', flMsg('ui.frg.label_food', null, "Nutrition Facts"))}${b('inci', flMsg('ui.frg.label_inci', null, "Ingredient list (INCI)"))}</div>`;
}
// Picking a panel on an 'auto' formula DECLARES it, so the choice sticks instead of lasting one session.
function flLabelSwitch(fid, view) {
  const v = view === 'inci' ? 'inci' : 'food';
  _flLabelView = v;
  const f = (db.formulations || []).find(x => x.id === fid);
  if (!f) return;
  if (typeof flWriteRefused === 'function' && flWriteRefused("flLabelSwitch('" + fid + "','" + v + "')")) return;
  if (typeof updateFormulation === 'function') updateFormulation(f.id, { labelKind: v });
  const el = document.getElementById('tab-label');
  const f2 = (db.formulations || []).find(x => x.id === fid) || f;
  if (el) el.innerHTML = flLabelTabHtml(f2);
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.fragrance.message.toast.3da37bac94", { defaultValue: "Label set to {{p0}}. Change it on the formula, under Label.", p0: FL_LABEL_KIND_LABELS[v] }) : (`Label set to ${FL_LABEL_KIND_LABELS[v]}. Change it on the formula, under Label.`)));
}
// The whole Label tab: the switch where nothing is declared yet, then the panel in view.
function flLabelTabHtml(f) {
  const kind = flLabelResolved(f), both = flLabelBoth(f);
  const food = kind === 'food' && !(both && _flLabelView === 'inci');
  const body = food ? (typeof flNlTabHtml === 'function' ? flNlTabHtml(f) : '') : flInciTabHtml(f);
  return flLabelSwitchHtml(f) + body;
}
// Does this formula get a Label tab at all?
function flLabelHasData(f) {
  const k = flLabelResolved(f);
  if (k === 'none') return false;
  if (k === 'food') return typeof flNlTabHtml === 'function';
  return flInciList(f).items.length > 0;
}
// One Label tab button for both panels, driven by what the formula resolves to. The Pro badge belongs to the
// nutrition panel (formulations.nutritionLabel); the INCI list is free.
function flLabelTabButtonHtml(f) {
  if (!f) return '';
  // The examples hold the INCI names, so ask for them BEFORE the gate: judging first would answer "no label" on a
  // cold page load and the tab would never appear.
  if (flInciNeedsExamples(f)) _ingExLoad().then(() => { if (typeof currentView !== 'undefined' && currentView === 'formulation-detail' && typeof renderFormulationDetail === 'function' && document.getElementById('form-tabs') && !document.getElementById('tab-label')) renderFormulationDetail(f.id); });
  if (!flLabelHasData(f)) return '';
  const food = flLabelResolved(f) === 'food';
  const pro = !food || typeof hasFeature !== 'function' || hasFeature('formulations.nutritionLabel');
  return `<div class="tab" data-tab="label" onclick="switchFormTab('label')">Label${pro ? '' : ' <span class="asm-designer-pro-badge usda-pro">Pro</span>'}</div>`;
}
function flInciTabButtonHtml(f) {
  if (flInciNeedsExamples(f)) _ingExLoad().then(() => { if (typeof currentView !== 'undefined' && currentView === 'formulation-detail' && typeof renderFormulationDetail === 'function' && document.getElementById('form-tabs') && !document.getElementById('tab-label')) renderFormulationDetail(f.id); }).catch(() => {});
  return flInciHasData(f) ? `<div class="tab" data-tab="label" onclick="switchFormTab('label')">Label</div>` : '';
}
function flInciTabHtml(f) {
  const L = flInciList(f);
  const text = L.items.map(x => x.name).join(', ');
  const rows = L.items.map((x, i) => `${i === L.firstLow && i > 0 ? `<tr><td colspan="2" class="inci-low">${flMsg('ui.frg.inci_1pct_any_order', null, "1% and under: any order")}</td></tr>` : ''}<tr><td translate="no">${_frgEsc(x.name)}</td><td class="num fl-val" data-sort="${x.pct}">${x.pct >= 0.1 ? x.pct.toFixed(2) : x.pct.toPrecision(2)}%</td></tr>`).join('');
  const miss = L.missing.length ? `<div style="margin-top:10px;font-size:12px;color:var(--dk-amber-fg, #b45309)"><span class="fl-warn" aria-hidden="true"></span> ${flMsg('ui.frg.no_inci_name_pre', null, "No INCI name:")}${_frgEsc(L.missing.join(', '))}${flMsg('ui.frg.add_on_ingredient', null, ". Add it on the ingredient.")}</div>` : '';
  return `<div class="card" id="inci-panel"><div class="card-header"><h2>${flMsg('ui.frg.label_inci', null, "Ingredient list (INCI)")}</h2>
      <button class="btn btn-secondary btn-sm" onclick="flInciCopy('${typeof escJsAttr === 'function' ? escJsAttr(f.id) : _frgEsc(f.id)}')">${flMsg('ui.common.copy', null, "Copy")}</button></div>
    <div class="card-body">
      <p id="inci-text" class="inci-text" translate="no" style="margin:0 0 12px;line-height:1.6">${_frgEsc(L.missing.length ? text : text ? text + '.' : '')}</p>
      <div class="table-wrapper"><table data-std="inciList" class="inci-table"><thead><tr><th>INCI name</th><th class="num">% w/w</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${miss}
    </div></div>`;
}
// Copy goes through the export gate like the nutrition statement does.
function flInciCopy(fid) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', flMsg('ui.frg.an_ingredient_list', null, "an ingredient list"), { records: (db.formulations || []).filter(x => x.id === fid), format: 'text' })) return;
  const el = document.getElementById('inci-text');
  // A row with no INCI name is left out of the list, so the copy is not the whole label: the toast says which
  // (dogfood 28 Dec, round 17).
  const f = (db.formulations || []).find(x => x.id === fid);
  const gone = f ? flInciList(f).missing : [];
  const note = gone.length ? flMsg('ui.frg.left_out_no_inci', { p0: gone.join(', ') }, `. Left out, no INCI name: ${gone.join(', ')}`) : '';
  if (el && navigator.clipboard) navigator.clipboard.writeText(el.innerText).then(() => { if (typeof toast === 'function') toast(flMsg('ui.frg.ingredient_list_copied', null, "Ingredient list copied") + note); });
}
