var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// STRESS TEST DEMO GENERATOR
// ------------------------------------------------------------
// Procedural builder for a large, schema-realistic dataset that
// exercises TTLab's perf + UX surfaces at "enterprise" scale.
//
// Design choices:
//   - PROCEDURAL not bundled — stays in sync with schema, can be
//     re-run any time after a migration, no megabyte JSON in the
//     repo, supports multiple sizes via one button.
//   - SYNTHETIC names — clearly fictional tradenames, realistic
//     chemistry shorthand pulled from category templates. No real
//     supplier names or copyrighted catalog numbers.
//   - REALISTIC SHAPES — names look like chemistry (CAS format,
//     plausible density / cost / MW ranges), compositions mass-
//     balance to 100% wt%, some formulas use sub-formula nesting.
//   - GOES THROUGH saveDB — exercises the actual quota guard, multi-
//     tab tag, migration code paths. No shortcuts.
//
// Sizing — kept under the ~5 MB localStorage cap by the test result
// count, which dominates payload size:
//
//   tier   | ingredients | formulas | tests | ~payload
//   -------|-------------|----------|-------|----------
//   Small  | 200         | 100      | 300   | ~1.2 MB
//   Medium | 500         | 300      | 800   | ~3.0 MB  ← default
//   Large  | 1000        | 500      | 1500  | ~5.5 MB  (may trip quota)
//
// The quota guard from da37574 will surface a clear error if Large
// trips it on a particular browser — by design, since exercising
// the guard is itself part of the stress test value.
// ============================================================

// ---- Deterministic RNG so a re-generate is reproducible ----
// XorShift32 seeded from a fixed value. Lets perf comparisons across
// runs be apples-to-apples (e.g. "did the picker filter time change
// after my last commit?") without random noise.
function _stressRng(seed) {
  let s = seed | 0 || 0x12345678;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return ((s >>> 0) / 0xFFFFFFFF);
  };
}
function _pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
function _rand(rng, min, max) { return min + rng() * (max - min); }
function _randInt(rng, min, max) { return Math.floor(_rand(rng, min, max + 1)); }
function _round(n, dp) { const p = Math.pow(10, dp || 2); return Math.round(n * p) / p; }

// ---- Ingredient name templates ----
// Categories cover the chemistry domains a typical TTLab user
// works in: cosmetics, paints/coatings, polymers, adhesives,
// personal care, pharma. Synonyms in the L2 dictionary will then
// match against these.
const _STRESS_CATIONS = ['Sodium', 'Potassium', 'Calcium', 'Magnesium', 'Aluminum', 'Zinc', 'Iron', 'Copper', 'Manganese', 'Ammonium', 'Barium'];
const _STRESS_ANIONS = ['chloride', 'sulfate', 'carbonate', 'phosphate', 'nitrate', 'hydroxide', 'silicate', 'oxide', 'fluoride', 'bromide', 'iodide', 'acetate', 'citrate', 'lactate', 'benzoate', 'stearate'];
const _STRESS_ELEMENTAL_OXIDES = [
  { name: 'Titanium Dioxide', formula: 'TiO2', density: 4.23, mw: 79.87, func: 'White pigment' },
  { name: 'Zinc Oxide', formula: 'ZnO', density: 5.61, mw: 81.38, func: 'White pigment' },
  { name: 'Iron Oxide Red', formula: 'Fe2O3', density: 5.24, mw: 159.69, func: 'Pigment' },
  { name: 'Iron Oxide Yellow', formula: 'FeO(OH)', density: 4.0, mw: 88.85, func: 'Pigment' },
  { name: 'Iron Oxide Black', formula: 'Fe3O4', density: 5.17, mw: 231.53, func: 'Pigment' },
  { name: 'Silicon Dioxide', formula: 'SiO2', density: 2.65, mw: 60.08, func: 'Filler' },
  { name: 'Calcium Carbonate', formula: 'CaCO3', density: 2.71, mw: 100.09, func: 'Filler' },
  { name: 'Magnesium Oxide', formula: 'MgO', density: 3.58, mw: 40.30, func: 'Filler' },
  { name: 'Aluminum Hydroxide', formula: 'Al(OH)3', density: 2.42, mw: 78.00, func: 'Flame retardant' },
  { name: 'Aluminum Oxide', formula: 'Al2O3', density: 3.95, mw: 101.96, func: 'Abrasive' },
  { name: 'Chromium Oxide Green', formula: 'Cr2O3', density: 5.22, mw: 151.99, func: 'Pigment' },
  { name: 'Ultramarine Blue', formula: 'Na8Al6Si6O24S2', density: 2.35, mw: 970, func: 'Pigment' },
];
const _STRESS_SOLVENTS = [
  { name: 'Water', cas: '7732-18-5', density: 1.00, func: 'Solvent' },
  { name: 'Ethanol', cas: '64-17-5', density: 0.789, func: 'Solvent' },
  { name: 'Methanol', cas: '67-56-1', density: 0.791, func: 'Solvent' },
  { name: 'Isopropyl Alcohol', cas: '67-63-0', density: 0.786, func: 'Solvent' },
  { name: 'Acetone', cas: '67-64-1', density: 0.791, func: 'Solvent' },
  { name: 'Methyl Ethyl Ketone', cas: '78-93-3', density: 0.805, func: 'Solvent' },
  { name: 'Toluene', cas: '108-88-3', density: 0.867, func: 'Solvent' },
  { name: 'Xylene', cas: '1330-20-7', density: 0.862, func: 'Solvent' },
  { name: 'Ethyl Acetate', cas: '141-78-6', density: 0.902, func: 'Solvent' },
  { name: 'Butyl Acetate', cas: '123-86-4', density: 0.881, func: 'Solvent' },
  { name: 'n-Hexane', cas: '110-54-3', density: 0.659, func: 'Solvent' },
  { name: 'n-Heptane', cas: '142-82-5', density: 0.684, func: 'Solvent' },
  { name: 'Dimethyl Sulfoxide', cas: '67-68-5', density: 1.10, func: 'Solvent' },
  { name: 'Dimethylformamide', cas: '68-12-2', density: 0.944, func: 'Solvent' },
  { name: 'Tetrahydrofuran', cas: '109-99-9', density: 0.889, func: 'Solvent' },
  { name: 'Glycerin', cas: '56-81-5', density: 1.261, func: 'Humectant' },
  { name: 'Propylene Glycol', cas: '57-55-6', density: 1.036, func: 'Humectant' },
  { name: 'Polyethylene Glycol 400', cas: '25322-68-3', density: 1.128, func: 'Humectant' },
];
const _STRESS_ACIDS = [
  { name: 'Acetic Acid', cas: '64-19-7' }, { name: 'Citric Acid', cas: '77-92-9' },
  { name: 'Lactic Acid', cas: '50-21-5' }, { name: 'Formic Acid', cas: '64-18-6' },
  { name: 'Oxalic Acid', cas: '144-62-7' }, { name: 'Tartaric Acid', cas: '87-69-4' },
  { name: 'Succinic Acid', cas: '110-15-6' }, { name: 'Fumaric Acid', cas: '110-17-8' },
  { name: 'Malic Acid', cas: '6915-15-7' }, { name: 'Gluconic Acid', cas: '526-95-4' },
  { name: 'Ascorbic Acid', cas: '50-81-7' }, { name: 'Salicylic Acid', cas: '69-72-7' },
  { name: 'Benzoic Acid', cas: '65-85-0' }, { name: 'Stearic Acid', cas: '57-11-4' },
  { name: 'Palmitic Acid', cas: '57-10-3' }, { name: 'Oleic Acid', cas: '112-80-1' },
  { name: 'Lauric Acid', cas: '143-07-7' }, { name: 'Capric Acid', cas: '334-48-5' },
];
const _STRESS_SURFACTANTS_BASE = [
  'Sodium Lauryl Sulfate', 'Sodium Laureth Sulfate', 'Cocamidopropyl Betaine',
  'Decyl Glucoside', 'Coco-Glucoside', 'Cetyl Alcohol', 'Cetearyl Alcohol',
  'Polysorbate 20', 'Polysorbate 60', 'Polysorbate 80',
  'Sorbitan Monostearate', 'Sorbitan Monooleate',
  'Glyceryl Stearate', 'PEG-100 Stearate',
];
const _STRESS_POLYMER_TYPES = [
  'Acrylic Resin', 'Vinyl Acetate Copolymer', 'Styrene Acrylic',
  'Polyurethane Dispersion', 'Alkyd Resin', 'Epoxy Resin',
  'Polyester Resin', 'Silicone Polymer', 'Polyvinyl Alcohol',
  'Polyvinylpyrrolidone', 'Hydroxyethyl Cellulose', 'Hydroxypropyl Methylcellulose',
  'Carboxymethyl Cellulose', 'Xanthan Gum', 'Guar Gum',
  'Carbomer', 'Polyacrylate', 'Polyethylene Wax',
];
const _STRESS_ACTIVES = [
  'Niacinamide', 'Retinol', 'Tocopherol', 'Panthenol', 'Hyaluronic Acid',
  'Sodium Hyaluronate', 'Allantoin', 'Bisabolol', 'Caffeine',
  'Glycolic Acid', 'Lactic Acid', 'Mandelic Acid', 'Salicylic Acid',
  'Azelaic Acid', 'Tranexamic Acid', 'Resveratrol', 'Coenzyme Q10',
  'Squalane', 'Argan Oil', 'Jojoba Oil',
];

// Tier 1 expansion seeds — peptide actives ship with a `sequence` field so
// the picker can match on 1-letter codes ("KTTKS" → Matrixyl). Mod tokens
// follow the Pal-/Ac-/-NH2 vocabulary TTLab's research workflow surfaced.
const _STRESS_PEPTIDES = [
  { name: 'Matrixyl 3000',  chem: 'Palmitoyl Pentapeptide-4',  seq: 'Pal-KTTKS',
    details: { purity: 95.0, saltForm: 'TFA',     pI: 9.7, lotAssay: 98.2, endotoxin: '< 0.25 EU/mg', modifications: ['N-terminal acetylation'] } },
  { name: 'Argireline',     chem: 'Acetyl Hexapeptide-8',      seq: 'Ac-EEMQRR-NH2',
    details: { purity: 98.0, saltForm: 'Acetate', pI: 5.6, lotAssay: 99.1, modifications: ['N-terminal acetylation', 'C-terminal amidation'] } },
  { name: 'Copper Tripeptide-1', chem: 'GHK-Cu',                seq: 'GHK',
    details: { purity: 97.5, saltForm: 'Free base', pI: 7.6, lotAssay: 98.0 } },
  { name: 'Snap-8',         chem: 'Acetyl Octapeptide-3',      seq: 'Ac-EEMQRRADL-NH2',
    details: { purity: 96.0, saltForm: 'Acetate', pI: 5.3, lotAssay: 97.8, modifications: ['N-terminal acetylation', 'C-terminal amidation'] } },
  { name: 'Syn-Coll',       chem: 'Palmitoyl Tripeptide-5',    seq: 'Pal-KVK',
    details: { purity: 95.5, saltForm: 'TFA',     pI: 10.2, lotAssay: 97.0, modifications: ['N-terminal acetylation'] } },
  { name: 'Eyeseryl',       chem: 'Acetyl Tetrapeptide-5',     seq: 'Ac-AHSH-NH2',
    details: { purity: 97.0, saltForm: 'Acetate', pI: 6.9, lotAssay: 98.4, modifications: ['N-terminal acetylation', 'C-terminal amidation'] } },
  { name: 'Leuphasyl',      chem: 'Pentapeptide-18',           seq: 'YAGFL',
    details: { purity: 96.5, saltForm: 'Acetate', pI: 5.7, lotAssay: 97.5 } },
  { name: 'Vialox',         chem: 'Pentapeptide-3',            seq: 'GPRPA',
    details: { purity: 95.0, saltForm: 'Acetate', pI: 9.1, lotAssay: 97.0 } },
  { name: 'Dermaxyl',       chem: 'Palmitoyl Tripeptide-30',   seq: 'Pal-VGV',
    details: { purity: 95.5, saltForm: 'TFA',     pI: 6.2, lotAssay: 97.2, modifications: ['N-terminal acetylation'] } },
  { name: 'Biopeptide CL',  chem: 'Palmitoyl Oligopeptide',    seq: 'Pal-GHK',
    details: { purity: 95.0, saltForm: 'TFA',     pI: 8.5, lotAssay: 96.8, modifications: ['N-terminal acetylation'] } },
];

// Tier II demo seeds for the new class panels — populate a handful of
// representative ingredients so users see what a fully-recorded
// surfactant / polymer / pigment / fragrance looks like out of the box.
const _STRESS_SURFACTANT_DETAILS = {
  'Sodium Lauryl Sulfate':           { hlb: 40,   charge: 'Anionic',     cmc: '8.2 mM',     cloudPoint: null },
  'Cocamidopropyl Betaine':          { hlb: 12.5, charge: 'Amphoteric',  cmc: '0.06 mM',    cloudPoint: null },
  'Polysorbate 20':                  { hlb: 16.7, charge: 'Nonionic',    cmc: '0.06 mM',    cloudPoint: 76 },
  'Polysorbate 80':                  { hlb: 15.0, charge: 'Nonionic',    cmc: '0.012 mM',   cloudPoint: 65 },
  'Decyl Glucoside':                 { hlb: 11.5, charge: 'Nonionic',    cmc: '2.2 mM',     cloudPoint: null },
  'Sodium Cocoyl Isethionate':       { hlb: 13.0, charge: 'Anionic',     cmc: '1.4 mM',     cloudPoint: null },
  'Lecithin':                        { hlb: 4.0,  charge: 'Zwitterionic',cmc: '0.013 mM',   cloudPoint: null },
};

// Keyed by the tradename strings actually present in _STRESS_POLYMER_TYPES,
// so the lookup in the generator hits without translating names. Values
// are realistic ballpark Mn/Mw/Tg for each polymer family — the generator
// jitters them per grade so the demo doesn't look identical across rows.
const _STRESS_POLYMER_DETAILS_BY_TYPE = {
  'Acrylic Resin':                { mn: 12000,  mw: 35000,    tg: 105, backbone: 'Polyacrylate',   endGroup: '-OH' },
  'Vinyl Acetate Copolymer':      { mn: 35000,  mw: 110000,   tg: 30,  backbone: 'Other',          endGroup: '-COOH' },
  'Styrene Acrylic':              { mn: 28000,  mw: 95000,    tg: 60,  backbone: 'Polyacrylate',   endGroup: '-COOH' },
  'Polyurethane Dispersion':      { mn: 18000,  mw: 52000,    tg: -25, backbone: 'Polyurethane',   endGroup: '-NCO' },
  'Alkyd Resin':                  { mn: 5500,   mw: 18000,    tg: 5,   backbone: 'Polyester',      endGroup: '-COOH' },
  'Epoxy Resin':                  { mn: 2200,   mw: 4500,     tg: 120, backbone: 'Other',          endGroup: '-OH' },
  'Polyester Resin':              { mn: 22000,  mw: 65000,    tg: 70,  backbone: 'Polyester',      endGroup: '-COOH' },
  'Silicone Polymer':             { mn: 50000,  mw: 150000,   tg: -125,backbone: 'Silicone',       endGroup: '-OH' },
  'Polyvinyl Alcohol':            { mn: 31000,  mw: 89000,    tg: 85,  backbone: 'Other',          endGroup: '-OH' },
  'Polyvinylpyrrolidone':         { mn: 14000,  mw: 36000,    tg: 175, backbone: 'Other',          endGroup: '' },
  'Hydroxyethyl Cellulose':       { mn: 90000,  mw: 220000,   tg: null,backbone: 'Cellulose',      endGroup: '-OH' },
  'Hydroxypropyl Methylcellulose':{ mn: 50000,  mw: 110000,   tg: null,backbone: 'Cellulose',      endGroup: '-OH' },
  'Carboxymethyl Cellulose':      { mn: 90000,  mw: 250000,   tg: null,backbone: 'Cellulose',      endGroup: '-COOH' },
  'Xanthan Gum':                  { mn: 500000, mw: 2000000,  tg: null,backbone: 'Other',          endGroup: '-OH' },
  'Guar Gum':                     { mn: 220000, mw: 800000,   tg: null,backbone: 'Other',          endGroup: '-OH' },
  'Carbomer':                     { mn: 17000,  mw: 4000000,  tg: null,backbone: 'Polyacrylate',   endGroup: '-COOH' },
  'Polyacrylate':                 { mn: 12000,  mw: 35000,    tg: 105, backbone: 'Polyacrylate',   endGroup: '-OH' },
  'Polyethylene Wax':             { mn: 1500,   mw: 4000,     tg: -110,backbone: 'Polyethylene',   endGroup: '' },
};

// Named fragrance ingredients with full Tier II data. Limonene + Linalool
// + Vanillin are the most-used single-molecule fragrances in cosmetics
// + food; covering top / heart / base across citrus / floral / gourmand
// gives the pyramid demo every variant.
const _STRESS_FRAGRANCES = [
  { name: 'Limonene',          chem: 'd-Limonene',             family: 'Citrus',   note: 'Top',   ifra: '4' },
  { name: 'Linalool',          chem: 'Linalool',               family: 'Floral',   note: 'Heart', ifra: '5A' },
  { name: 'Vanillin',          chem: '4-Hydroxy-3-methoxybenzaldehyde', family: 'Gourmand', note: 'Base',  ifra: '8' },
  { name: 'Citronellol',       chem: 'Citronellol',            family: 'Floral',   note: 'Heart', ifra: '4' },
  { name: 'Eugenol',           chem: 'Eugenol',                family: 'Spicy',    note: 'Heart', ifra: '5C' },
  { name: 'Geraniol',          chem: 'Geraniol',               family: 'Floral',   note: 'Heart', ifra: '4' },
  { name: 'Coumarin',          chem: 'Coumarin',               family: 'Fougère',  note: 'Base',  ifra: '7B' },
  { name: 'Phenethyl Alcohol', chem: '2-Phenylethanol',        family: 'Floral',   note: 'Heart', ifra: '7B' },
  { name: 'Hexyl Cinnamal',    chem: 'α-Hexylcinnamaldehyde',  family: 'Floral',   note: 'Heart', ifra: '4' },
  { name: 'Benzyl Salicylate', chem: 'Benzyl Salicylate',      family: 'Floral',   note: 'Base',  ifra: '7B' },
  { name: 'Iso E Super',       chem: 'Isohexylcyclohex-isomerene', family: 'Woody', note: 'Base', ifra: '4' },
  { name: 'Cinnamaldehyde',    chem: 'Cinnamaldehyde',         family: 'Spicy',    note: 'Heart', ifra: '5A' },
  { name: 'Hedione',           chem: 'Methyl Dihydrojasmonate', family: 'Floral',  note: 'Heart', ifra: '4' },
  { name: 'Galaxolide',        chem: 'HHCB',                   family: 'Musk',     note: 'Base',  ifra: '4' },
];

const _STRESS_PIGMENT_DETAILS = {
  'Titanium Dioxide': { colorIndex: 'PW 6',  hex: '#ffffff', particleSize: 0.25, oilAbsorption: 18, lightfastness: 8 },
  'Zinc Oxide':       { colorIndex: 'PW 4',  hex: '#fafaf5', particleSize: 0.30, oilAbsorption: 15, lightfastness: 8 },
  'Iron Oxide Red':   { colorIndex: 'PR 101',hex: '#a04030', particleSize: 0.50, oilAbsorption: 25, lightfastness: 8 },
  'Iron Oxide Yellow':{ colorIndex: 'PY 42', hex: '#d4a040', particleSize: 0.40, oilAbsorption: 35, lightfastness: 8 },
  'Iron Oxide Black': { colorIndex: 'PBk 11',hex: '#202020', particleSize: 0.20, oilAbsorption: 22, lightfastness: 8 },
  'Carbon Black':     { colorIndex: 'PBk 7', hex: '#000000', particleSize: 0.03, oilAbsorption: 60, lightfastness: 8 },
  'Ultramarine Blue': { colorIndex: 'PB 29', hex: '#3050a0', particleSize: 0.80, oilAbsorption: 32, lightfastness: 7 },
};

// Fragrance compliance on the named set (js/fragrance.js): MADE-UP limits and declarations, to exercise every state
// of the Fragrance tab. No certificate is attached, so each one lists under "No source document" and nothing built on
// this data can read "Conforms". No rng here: the numbers come from the index, so the rest of the set is unchanged.
//   every 5th: not restricted in any category · every 7th: prohibited in 5A · the last: nothing on file (unknown).
function _stressFragranceCompliance(f, k) {
  const fd = { olfactiveFamily: f.family, note: f.note, ifraCategory: f.ifra };   // ifraCategory: the legacy field
  if (k === _STRESS_FRAGRANCES.length - 1) return { fragranceDetails: fd };
  const base = [0.4, 1.2, 2.5, 5, 8][k % 5];
  fd.ifraAmendment = 'stress data';
  fd.ifraLimits = k % 5 === 4 ? [{ category: 'all', unrestricted: true }]
    : [{ category: '4', maxPct: base * 4 }, k % 7 === 3 ? { category: '5A', maxPct: 0, prohibited: true } : { category: '5A', maxPct: base },
       { category: '5B', maxPct: base / 2 }, { category: '9', maxPct: base * 2 }, { category: '12', unrestricted: true }];
  // A single substance on the EU list names itself; Phenethyl Alcohol declares none; Hedione has no declaration.
  const self = typeof flFrAllergenFor === 'function' ? flFrAllergenFor(f.name === 'Cinnamaldehyde' ? 'Cinnamal' : f.name === 'Iso E Super' ? 'Tetramethyl Acetyloctahydronaphthalenes' : f.name, '') : null;
  const fragranceAllergens = self ? [{ substance: self.name, cas: self.cas[0], pct: 100 }] : f.name === 'Phenethyl Alcohol' ? [] : undefined;
  return { fragranceDetails: fd, ...(fragranceAllergens ? { fragranceAllergens } : {}) };
}

// Named pigments beyond the elemental-oxides list — common cosmetic /
// food / coatings pigments with their Color Index codes and hex colors.
// Pushed up alongside peptides/fragrances/botanicals so the color
// swatch cover demos out of the box at any N.
const _STRESS_NAMED_PIGMENTS = [
  { name: 'Mica',                        ci: '-',        hex: '#e8e2d8', particleSize: 30,   oilAbsorption: 28, lightfastness: 8 },
  { name: 'Chromium Oxide Green',        ci: 'PG 17',    hex: '#3e6b3a', particleSize: 0.40, oilAbsorption: 22, lightfastness: 8 },
  { name: 'Prussian Blue',               ci: 'PB 27',    hex: '#1f3a93', particleSize: 0.10, oilAbsorption: 60, lightfastness: 7 },
  { name: 'Cobalt Blue',                 ci: 'PB 28',    hex: '#0047ab', particleSize: 0.40, oilAbsorption: 25, lightfastness: 8 },
  { name: 'C.I. Pigment Red 254',        ci: 'PR 254',   hex: '#d22f2f', particleSize: 0.08, oilAbsorption: 38, lightfastness: 7 },
  { name: 'C.I. Pigment Yellow 74',      ci: 'PY 74',    hex: '#e8c100', particleSize: 0.06, oilAbsorption: 55, lightfastness: 6 },
  { name: 'C.I. Pigment Violet 23',      ci: 'PV 23',    hex: '#5b3296', particleSize: 0.08, oilAbsorption: 48, lightfastness: 7 },
  { name: 'C.I. Pigment Blue 15:3',      ci: 'PB 15:3',  hex: '#1565a0', particleSize: 0.07, oilAbsorption: 45, lightfastness: 8 },
  { name: 'D&C Red No. 7 Lake',          ci: 'PR 57:1',  hex: '#c63a3a', particleSize: 0.40, oilAbsorption: 30, lightfastness: 5 },
  { name: 'FD&C Yellow No. 5 Lake',      ci: 'PY 100',   hex: '#f9d342', particleSize: 0.30, oilAbsorption: 28, lightfastness: 4 },
  { name: 'Pearl Mica (Interference)',   ci: '-',        hex: '#f5e9d3', particleSize: 25,   oilAbsorption: 30, lightfastness: 8 },
  { name: 'Bismuth Oxychloride',         ci: 'PW 14',    hex: '#dcdcdc', particleSize: 12,   oilAbsorption: 24, lightfastness: 7 },
];

// Botanical extracts with NCBI taxonomy provenance so the demo dataset
// exercises the new taxon field end-to-end. Each carries an extractDetails
// sub-object so the Tier II.extract panel renders out of the box without
// the user having to enter anything.
const _STRESS_BOTANICALS = [
  {
    name: 'Centella Asiatica Extract', taxonId: 13954, sci: 'Centella asiatica',
    details: { sourceType: 'plant', plantPart: 'Aerial parts', extractionMethod: 'Hydroglycolic', extractRatio: '4:1', activeMarker: '≥ 0.5% Asiaticoside', origin: 'Madagascar', certifications: ['COSMOS', 'Organic'] },
  },
  {
    name: 'Camellia Sinensis Extract', taxonId: 4442, sci: 'Camellia sinensis',
    details: { sourceType: 'plant', plantPart: 'Leaf', extractionMethod: 'Water', extractRatio: '10:1', activeMarker: '≥ 80% Polyphenols, ≥ 50% EGCG', origin: 'China — Fujian', certifications: ['Organic'] },
  },
  {
    name: 'Aloe Barbadensis Leaf Juice', taxonId: 4624, sci: 'Aloe vera',
    details: { sourceType: 'plant', plantPart: 'Leaf', extractionMethod: 'Cold-press', extractRatio: '1:1', activeMarker: 'Polysaccharides ≥ 1200 mg/kg', origin: 'Mexico — Yucatán', certifications: ['Organic', 'Fair Trade'] },
  },
  {
    name: 'Rosmarinus Officinalis Extract', taxonId: 39367, sci: 'Salvia rosmarinus',
    details: { sourceType: 'plant', plantPart: 'Leaf', extractionMethod: 'Supercritical CO₂', extractRatio: '20:1', activeMarker: '≥ 6% Carnosic acid', origin: 'Spain — Andalusia', certifications: ['EcoCert'] },
  },
  {
    name: 'Calendula Officinalis Extract', taxonId: 41265, sci: 'Calendula officinalis',
    details: { sourceType: 'plant', plantPart: 'Flower', extractionMethod: 'Oil (macerated)', extractRatio: '5:1', activeMarker: '≥ 0.4% Faradiol esters', origin: 'Germany — Bavaria', certifications: ['Organic', 'COSMOS'] },
  },
  // Non-plant biological sources — demos the generalized extract panel.
  // Fruit-fly larvae powder is a real ingredient in alternative-protein
  // research; the EFSA Novel Food cert reflects insect-protein
  // regulatory status in the EU.
  {
    name: 'Drosophila Larvae Powder', taxonId: 7227, sci: 'Drosophila melanogaster',
    details: { sourceType: 'animal', plantPart: 'Larvae', extractionMethod: 'Lyophilization', extractRatio: '4:1', activeMarker: 'Crude protein ≥ 65%', origin: 'Belgium — Insect Farm Co.', certifications: ['EFSA Novel Food', 'GMP'] },
  },
  // Yeast extract is the workhorse fungal-source ingredient in food /
  // fermentation — Saccharomyces cerevisiae taxon 4932.
  {
    name: 'Yeast Extract Autolysate', taxonId: 4932, sci: 'Saccharomyces cerevisiae',
    details: { sourceType: 'fungal', plantPart: 'Whole culture', extractionMethod: 'Hot-water extraction', extractRatio: '6:1', activeMarker: 'Glutamic acid ≥ 4%', origin: 'France — Strasbourg', certifications: ['Kosher', 'Halal'] },
  },
  // Bacillus subtilis fermentation supernatant — a microbial biocontrol
  // product with NCBI taxon 1423.
  {
    name: 'Bacillus subtilis Filtrate', taxonId: 1423, sci: 'Bacillus subtilis',
    details: { sourceType: 'microbial', plantPart: 'Supernatant', extractionMethod: 'Ultrafiltration', extractRatio: '10:1', activeMarker: 'Lipopeptides ≥ 0.5%', origin: 'Bacillus subtilis ATCC 6633', certifications: ['GMP'] },
  },
];
const _STRESS_PRESERVATIVES = [
  'Phenoxyethanol', 'Benzyl Alcohol', 'Sorbic Acid', 'Potassium Sorbate',
  'Sodium Benzoate', 'Dehydroacetic Acid', 'Ethylhexylglycerin',
  'Methylparaben', 'Propylparaben', 'Butylparaben',
];
const _STRESS_TRADENAME_PREFIXES = [
  'TTLab', 'StressTech', 'PolyMax', 'ChemSure', 'Synthex', 'AquaCore',
  'NovaBlend', 'PrimeMatter', 'ElastoBase', 'GlideMax', 'TerraChem',
  'Catalysta', 'Verisyn', 'Acromer',
];
const _STRESS_SUPPLIERS = [
  'ChemCorp', 'PolymerWorks Industries', 'SpecialtyMatters Inc', 'GlobalChem Trading',
  'RawMatter X', 'IndustrialBase Ltd', 'EuroChem Distribution', 'Pacific Polymers',
  'NovaSource Materials', 'ChemAlliance', 'Triton Specialty', 'Synthex Industries',
];
const _STRESS_GRADES = ['Industrial', 'Technical', 'Laboratory', 'Pharmaceutical', 'Food', 'Cosmetic'];

function _genCas(rng) {
  return `${_randInt(rng, 100, 999999)}-${_randInt(rng, 10, 99)}-${_randInt(rng, 0, 9)}`;
}

function _genIngredients(rng, n) {
  const out = [];
  let i = 0;
  // Anchor with the well-known elemental oxides + solvents + acids
  // so the synonym dictionary matches against real demo data.
  _STRESS_ELEMENTAL_OXIDES.forEach(e => {
    if (i >= n) return;
    const pigDetails = _STRESS_PIGMENT_DETAILS[e.name];
    const isPigment = !!pigDetails || /pigment/i.test(e.func || '');
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: e.name, chemicalName: e.formula, cas: _genCas(rng),
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
      state: 'Powder', density: e.density, mw: e.mw, function: e.func,
      ingredientClass: isPigment ? 'pigment' : 'small-molecule',
      ...(pigDetails ? { pigmentDetails: pigDetails } : {}),
      cost: { value: _round(_rand(rng, 1.5, 18.0), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 5, 500), 1), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 5, 50), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });
  _STRESS_SOLVENTS.forEach(s => {
    if (i >= n) return;
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: s.name, chemicalName: s.name, cas: s.cas,
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
      state: 'Liquid', density: s.density, function: s.func,
      ingredientClass: 'small-molecule',
      cost: { value: _round(_rand(rng, 0.5, 25.0), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 10, 1000), 1), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 20, 100), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });
  _STRESS_ACIDS.forEach(a => {
    if (i >= n) return;
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: a.name, chemicalName: a.name, cas: a.cas,
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
      state: rng() > 0.4 ? 'Powder' : 'Liquid', density: _round(_rand(rng, 0.95, 1.6), 3),
      function: 'pH Adjuster', ingredientClass: 'small-molecule',
      cost: { value: _round(_rand(rng, 3, 50), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 2, 200), 1), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 5, 50), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });

  // Tier 1 expansion seeds pushed BEFORE the combinatorial salts/polymers
  // so they're guaranteed to land regardless of N. Small (~10 rows total).
  _STRESS_PEPTIDES.forEach(p => {
    if (i >= n) return;
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: p.name, chemicalName: p.chem, cas: _genCas(rng),
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: 'Cosmetic',
      state: 'Liquid', density: _round(_rand(rng, 1.02, 1.10), 3), function: 'Active Ingredient',
      ingredientClass: 'sequence',
      sequence: { type: 'peptide', raw: p.seq },
      sequenceDetails: p.details,
      cost: { value: _round(_rand(rng, 200, 1200), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 0.5, 20), 2), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 1, 5), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });
  // Named pigments — pushed up so the color-swatch cover renders out
  // of the box at any N. Decoupled from the elemental-oxides loop so
  // organic / lake / interference pigments land in the library too.
  _STRESS_NAMED_PIGMENTS.forEach(p => {
    if (i >= n) return;
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: p.name, chemicalName: p.name, cas: _genCas(rng),
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
      state: 'Powder', density: _round(_rand(rng, 1.8, 4.8), 3), function: 'Pigment',
      ingredientClass: 'pigment',
      pigmentDetails: {
        colorIndex: p.ci, hex: p.hex,
        particleSize: p.particleSize, oilAbsorption: p.oilAbsorption, lightfastness: p.lightfastness,
      },
      cost: { value: _round(_rand(rng, 8, 280), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 1, 80), 1), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 2, 20), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });
  _STRESS_BOTANICALS.forEach(b => {
    if (i >= n) return;
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: b.name, chemicalName: b.name, cas: _genCas(rng),
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: 'Cosmetic',
      state: 'Liquid', density: _round(_rand(rng, 0.98, 1.05), 3), function: 'Botanical Extract',
      ingredientClass: 'extract',
      taxon: { ncbiId: b.taxonId, scientificName: b.sci },
      extractDetails: b.details,
      cost: { value: _round(_rand(rng, 30, 250), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 2, 80), 1), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 2, 15), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });

  // Surfactants pushed up too so they survive the small-mode N cap.
  // Only 13 entries total; the polymer loop below is combinatorial and
  // happily fills the rest of the ingredient pool.
  _STRESS_SURFACTANTS_BASE.forEach(s => {
    if (i >= n) return;
    const sd = _STRESS_SURFACTANT_DETAILS[s];
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: s, chemicalName: s, cas: _genCas(rng),
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
      state: rng() > 0.5 ? 'Liquid' : 'Paste', density: _round(_rand(rng, 0.95, 1.15), 3),
      function: 'Surfactant', ingredientClass: 'surfactant',
      ...(sd ? { surfactantDetails: sd } : {}),
      cost: { value: _round(_rand(rng, 4, 35), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 5, 500), 1), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 10, 50), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });

  // Named fragrances with full Tier II details — pushed up alongside the
  // other small named lists so the pyramid + olfactive family glyph
  // demos out of the box at any N.
  _STRESS_FRAGRANCES.forEach(f => {
    if (i >= n) return;
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: f.name, chemicalName: f.chem, cas: _genCas(rng),
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
      state: 'Liquid', density: _round(_rand(rng, 0.85, 1.10), 3),
      function: 'Fragrance', ingredientClass: 'fragrance',
      ..._stressFragranceCompliance(f, _STRESS_FRAGRANCES.indexOf(f)),
      cost: { value: _round(_rand(rng, 15, 250), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 0.5, 50), 2), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 1, 10), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });

  // Push a few representative polymers BEFORE the salts loop so polymer
  // panel demos at small size. The full type × grade fan-out still runs
  // below for medium/large.
  for (const type of _STRESS_POLYMER_TYPES.slice(0, 5)) {
    if (i >= n) break;
    const prefix = _pick(rng, _STRESS_TRADENAME_PREFIXES);
    const code = _randInt(rng, 100, 9999);
    const baseDetails = _STRESS_POLYMER_DETAILS_BY_TYPE[type];
    const polyDetails = baseDetails ? {
      mn: Math.round(baseDetails.mn * _rand(rng, 0.85, 1.15)),
      mw: Math.round(baseDetails.mw * _rand(rng, 0.85, 1.15)),
      ...(baseDetails.tg != null ? { tg: Math.round((baseDetails.tg + _rand(rng, -5, 5)) * 10) / 10 } : {}),
      ...(baseDetails.backbone ? { backbone: baseDetails.backbone } : {}),
      ...(baseDetails.endGroup ? { endGroup: baseDetails.endGroup } : {}),
    } : null;
    if (polyDetails && polyDetails.mn > 0) polyDetails.pdi = Math.round((polyDetails.mw / polyDetails.mn) * 100) / 100;
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: `${prefix} ${code} (${type})`, chemicalName: type, cas: _genCas(rng),
      catalog: `${prefix.slice(0, 3).toUpperCase()}-${code}`,
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
      state: rng() > 0.6 ? 'Liquid' : 'Powder', density: _round(_rand(rng, 0.9, 1.4), 3),
      function: 'Polymer', ingredientClass: 'polymer',
      ...(polyDetails ? { polymerDetails: polyDetails } : {}),
      cost: { value: _round(_rand(rng, 5, 80), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 10, 500), 1), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 20, 100), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  }

  // Salts — combinatorial cation × anion. Fills a chunk fast.
  for (const c of _STRESS_CATIONS) {
    for (const a of _STRESS_ANIONS) {
      if (i >= n) break;
      const name = `${c} ${a}`;
      out.push({
        id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
        name, chemicalName: name, cas: _genCas(rng),
        supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
        state: 'Powder', density: _round(_rand(rng, 1.5, 4.5), 2),
        function: rng() > 0.5 ? 'Filler' : 'pH Adjuster',
        ingredientClass: 'small-molecule',
        cost: { value: _round(_rand(rng, 0.8, 30), 2), currency: 'USD', unit: 'kg', source: 'manual' },
        stockOnHand: _round(_rand(rng, 1, 300), 1), stockUnit: 'kg',
        reorderThreshold: _round(_rand(rng, 5, 50), 1),
        createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
      });
      i++;
    }
    if (i >= n) break;
  }

  // Surfactants
  _STRESS_SURFACTANTS_BASE.forEach(s => {
    if (i >= n) return;
    const sd = _STRESS_SURFACTANT_DETAILS[s];
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: s, chemicalName: s, cas: _genCas(rng),
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
      state: rng() > 0.5 ? 'Liquid' : 'Paste', density: _round(_rand(rng, 0.95, 1.15), 3),
      function: 'Surfactant', ingredientClass: 'surfactant',
      ...(sd ? { surfactantDetails: sd } : {}),
      cost: { value: _round(_rand(rng, 4, 35), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 5, 500), 1), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 10, 50), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });

  // Polymers — type × grade combinations w/ synthetic tradenames
  const polyGrades = ['Grade A', 'Grade B', 'Grade C', 'HV', 'LV', 'Premium', 'Standard'];
  for (const type of _STRESS_POLYMER_TYPES) {
    for (const grade of polyGrades) {
      if (i >= n) break;
      const prefix = _pick(rng, _STRESS_TRADENAME_PREFIXES);
      const code = _randInt(rng, 100, 9999);
      // Pull canonical Mn / Mw / Tg / backbone for the polymer type and
      // jitter the MW values so grades within a type aren't identical.
      const baseDetails = _STRESS_POLYMER_DETAILS_BY_TYPE[type];
      const polyDetails = baseDetails ? {
        mn: Math.round(baseDetails.mn * _rand(rng, 0.85, 1.15)),
        mw: Math.round(baseDetails.mw * _rand(rng, 0.85, 1.15)),
        ...(baseDetails.tg != null ? { tg: Math.round((baseDetails.tg + _rand(rng, -5, 5)) * 10) / 10 } : {}),
        ...(baseDetails.backbone ? { backbone: baseDetails.backbone } : {}),
        ...(baseDetails.endGroup ? { endGroup: baseDetails.endGroup } : {}),
      } : null;
      // Derive PDI from the jittered values so it stays self-consistent.
      if (polyDetails && polyDetails.mn > 0) polyDetails.pdi = Math.round((polyDetails.mw / polyDetails.mn) * 100) / 100;
      out.push({
        id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
        name: `${prefix} ${code} (${type} ${grade})`, chemicalName: type, cas: _genCas(rng),
        catalog: `${prefix.slice(0, 3).toUpperCase()}-${code}`,
        supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
        state: rng() > 0.6 ? 'Liquid' : 'Powder', density: _round(_rand(rng, 0.9, 1.4), 3),
        function: rng() > 0.5 ? 'Binder' : 'Polymer',
        ingredientClass: 'polymer',
        ...(polyDetails ? { polymerDetails: polyDetails } : {}),
        cost: { value: _round(_rand(rng, 5, 80), 2), currency: 'USD', unit: 'kg', source: 'manual' },
        stockOnHand: _round(_rand(rng, 10, 500), 1), stockUnit: 'kg',
        reorderThreshold: _round(_rand(rng, 20, 100), 1),
        createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
      });
      i++;
    }
    if (i >= n) break;
  }

  // Actives, preservatives — cosmetic / pharma
  _STRESS_ACTIVES.forEach(a => {
    if (i >= n) return;
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: a, chemicalName: a, cas: _genCas(rng),
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: 'Cosmetic',
      state: 'Liquid', density: _round(_rand(rng, 0.85, 1.2), 3), function: 'Active Ingredient',
      ingredientClass: 'small-molecule',
      cost: { value: _round(_rand(rng, 20, 400), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 1, 100), 2), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 2, 20), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });

  _STRESS_PRESERVATIVES.forEach(p => {
    if (i >= n) return;
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: p, chemicalName: p, cas: _genCas(rng),
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
      state: 'Liquid', density: _round(_rand(rng, 0.95, 1.15), 3), function: 'Preservative',
      ingredientClass: 'small-molecule',
      cost: { value: _round(_rand(rng, 8, 60), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 1, 50), 1), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 2, 10), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  });

  // Generic specialty raw materials — fictional tradenames to fill to N
  const specialtyFns = ['Emulsifier', 'Co-emulsifier', 'Defoamer', 'Dispersant', 'Rheology modifier', 'Wetting agent', 'Coupling agent', 'Plasticizer', 'Stabilizer', 'Antioxidant', 'UV absorber', 'Light stabilizer', 'Crosslinker'];
  while (i < n) {
    const prefix = _pick(rng, _STRESS_TRADENAME_PREFIXES);
    const code = _randInt(rng, 100, 9999);
    const fn = _pick(rng, specialtyFns);
    out.push({
      id: `stress-ing-${i.toString(36).padStart(4, '0')}`, uid: `ING-S-${(i + 1).toString().padStart(4, '0')}`,
      name: `${prefix} ${code}`, chemicalName: `Proprietary ${fn.toLowerCase()} blend`, cas: _genCas(rng),
      catalog: `${prefix.slice(0, 3).toUpperCase()}-${code}`,
      supplier: _pick(rng, _STRESS_SUPPLIERS), grade: _pick(rng, _STRESS_GRADES),
      state: rng() > 0.5 ? 'Liquid' : 'Powder', density: _round(_rand(rng, 0.9, 1.5), 3), function: fn,
      cost: { value: _round(_rand(rng, 3, 120), 2), currency: 'USD', unit: 'kg', source: 'manual' },
      stockOnHand: _round(_rand(rng, 5, 300), 1), stockUnit: 'kg',
      reorderThreshold: _round(_rand(rng, 10, 50), 1),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  }
  return out;
}

// ---- Project templates ----
const _STRESS_PROJECT_TYPES = [
  'Interior Paint Reformulation', 'Exterior Coating Development', 'Adhesive R&D',
  'Body Lotion Line', 'Hair Care Series', 'Face Serum Family',
  'Industrial Sealant', 'Marine Coating', 'Automotive Topcoat',
  'Pharma Excipient Study', 'Polymer Blend Optimization', 'Resin Cost Reduction',
];

function _genProjects(rng, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const base = _pick(rng, _STRESS_PROJECT_TYPES);
    out.push({
      id: `stress-proj-${i.toString(36).padStart(3, '0')}`, uid: `PROJ-S-${(i + 1).toString().padStart(4, '0')}`,
      name: `${base} ${2024 + _randInt(rng, 0, 1)} Q${_randInt(rng, 1, 4)}`,
      description: flMsg('ui.dst.gen_project_desc', null, "Generated for stress test — exercises pickers, search, and rollups at scale."),
      status: _pick(rng, ['Active', 'Active', 'Active', 'On Hold', 'Completed']),
      lead: `${_pick(rng, ['Dr', 'Eng', 'Tech'])} ${_pick(rng, ['Anderson', 'Chen', 'Kovac', 'Patel', 'Rodriguez', 'Yamamoto'])}`,
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
      updatedAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
  }
  return out;
}

// ---- Formula templates ----
const _STRESS_FORMULA_FAMILIES = [
  { family: 'Interior Paint', type: 'Paint', application: 'Wall coating' },
  { family: 'Exterior Coating', type: 'Paint', application: 'Outdoor surfaces' },
  { family: 'Body Lotion', type: 'Cream', application: 'Topical body care' },
  { family: 'Face Serum', type: 'Serum', application: 'Topical face care' },
  { family: 'Shampoo', type: 'Liquid wash', application: 'Hair cleansing' },
  { family: 'Adhesive', type: 'Glue', application: 'Bonding' },
  { family: 'Sealant', type: 'Paste', application: 'Joint filling' },
  { family: 'Tablet Coating', type: 'Suspension', application: 'Oral drug delivery' },
];

function _genFormulations(rng, n, ingredients, projects) {
  const out = [];
  // First ~10% are sub-formula chassis (Base Premix, Color Concentrate)
  // for nesting use cases.
  const nSubs = Math.min(20, Math.floor(n * 0.06));
  for (let i = 0; i < nSubs; i++) {
    const fam = _pick(rng, _STRESS_FORMULA_FAMILIES);
    const compRows = _genCompositionRows(rng, ingredients, _randInt(rng, 4, 8), false);
    out.push({
      id: `stress-form-${i.toString(36).padStart(4, '0')}`, uid: `FORM-SUB-${(i + 1).toString().padStart(4, '0')}`,
      name: `${fam.family} Base Premix ${i + 1}`,
      type: 'Sub-formula', family: fam.family, application: 'Reusable chassis',
      projectId: _pick(rng, projects).id,
      status: 'Active', version: '1.0',
      composition: compRows,
      theoreticalParameters: _genTheoreticalParams(rng),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
      updatedAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
      tags: [],
    });
  }
  // Remaining are top-level formulas, some referencing the sub-formulas.
  for (let i = nSubs; i < n; i++) {
    const fam = _pick(rng, _STRESS_FORMULA_FAMILIES);
    const useSub = nSubs > 0 && rng() < 0.18;  // ~18% nested
    const compRows = _genCompositionRows(rng, ingredients, _randInt(rng, 6, 16), useSub, out.slice(0, nSubs));
    out.push({
      id: `stress-form-${i.toString(36).padStart(4, '0')}`, uid: `FORM-S-${(i + 1).toString().padStart(4, '0')}`,
      name: `${fam.family} #${i - nSubs + 1}`,
      type: fam.type, family: fam.family, application: fam.application,
      projectId: _pick(rng, projects).id,
      status: _pick(rng, ['Active', 'Active', 'Active', 'Draft', 'Under Review', 'Approved']),
      version: `${_randInt(rng, 1, 3)}.${_randInt(rng, 0, 9)}`,
      composition: compRows,
      theoreticalParameters: _genTheoreticalParams(rng),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
      updatedAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
      tags: rng() > 0.6 ? [_pick(rng, ['trial', 'pilot', 'EU-compliant', 'customer-A', 'reformulation', 'cost-reduced'])] : [],
    });
  }
  return out;
}

// One composition: 4-16 rows. Mass-balanced to 100% wt%. Optionally
// includes one sub-formula row (when subPool provided).
function _genCompositionRows(rng, ingredients, nRows, includeSub, subPool) {
  const picks = [];
  if (includeSub && subPool && subPool.length) {
    picks.push({ formulationId: _pick(rng, subPool).id, amount: 0, unit: 'wt%' });
  }
  for (let i = 0; i < nRows; i++) {
    picks.push({ ingredientId: _pick(rng, ingredients).id, amount: 0, unit: 'wt%' });
  }
  // Assign weights — heavy main carrier, mid-range workhorses, trace
  // additives. Sum to 100%.
  const weights = picks.map((_, idx) => {
    if (idx === 0) return _rand(rng, 30, 65);
    if (idx < 3) return _rand(rng, 8, 25);
    if (idx < 6) return _rand(rng, 2, 8);
    return _rand(rng, 0.05, 2);
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  picks.forEach((p, idx) => { p.amount = _round(100 * weights[idx] / sum, 2); });
  return picks;
}

function _genTheoreticalParams(rng) {
  // 3-5 params per formula. Common physical properties so DOE Matrix
  // / Test Analytics / Compare have something to mine.
  const pool = [
    { name: 'Viscosity', unit: 'cP', range: [50, 50000] },
    { name: 'Density', unit: 'g/mL', range: [0.85, 1.4] },
    { name: 'pH', unit: '', range: [4.0, 9.0] },
    { name: 'NonVolatiles', unit: '%', range: [20, 80] },
    { name: 'Tg', unit: '°C', range: [-30, 120] },
    { name: 'Hardness', unit: 'Shore A', range: [10, 90] },
    { name: 'Opacity', unit: 'contrast ratio', range: [0.85, 0.99] },
  ];
  const n = _randInt(rng, 3, 5);
  const out = [];
  const used = new Set();
  while (out.length < n) {
    const p = _pick(rng, pool);
    if (used.has(p.name)) continue;
    used.add(p.name);
    const v = _round(_rand(rng, p.range[0], p.range[1]), 2);
    out.push({ name: p.name, value: v, unit: p.unit });
  }
  return out;
}

// ---- Equipment ----
const _STRESS_EQUIPMENT = [
  { category: 'Mixer', names: ['High-shear mixer', 'Planetary mixer', 'Disperser', 'Homogenizer', 'Ribbon blender'] },
  { category: 'Viscometer', names: ['Brookfield viscometer', 'Krebs viscometer', 'ICI cone-and-plate'] },
  { category: 'Oven', names: ['Convection oven', 'Vacuum oven', 'Forced-air oven'] },
  { category: 'Scale', names: ['Analytical balance', 'Precision balance', 'Top-loading balance'] },
  { category: 'Spectrophotometer', names: ['UV-Vis spectrophotometer', 'FTIR spectrometer', 'Colorimeter'] },
  { category: 'Test', names: ['Tensile tester', 'Adhesion tester', 'Impact tester'] },
];

function _genEquipment(rng, n) {
  const out = [];
  let i = 0;
  for (const cat of _STRESS_EQUIPMENT) {
    for (const name of cat.names) {
      if (i >= n) break;
      out.push({
        id: `stress-eqp-${i.toString(36).padStart(3, '0')}`, uid: `EQP-S-${(i + 1).toString().padStart(4, '0')}`,
        name: `${name} #${i + 1}`,
        category: cat.category, assetTag: `AT-${(i + 1).toString().padStart(4, '0')}`,
        status: 'In service', location: _pick(rng, ['Lab A', 'Lab B', 'Lab C', 'Pilot Plant']),
        createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
        updatedAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
      });
      i++;
    }
    if (i >= n) break;
  }
  // Fill remaining as generic instruments
  while (i < n) {
    const prefix = _pick(rng, _STRESS_TRADENAME_PREFIXES);
    out.push({
      id: `stress-eqp-${i.toString(36).padStart(3, '0')}`, uid: `EQP-S-${(i + 1).toString().padStart(4, '0')}`,
      name: `${prefix} Instrument ${i + 1}`,
      category: _pick(rng, ['Mixer', 'Oven', 'Test', 'Other']),
      assetTag: `AT-${(i + 1).toString().padStart(4, '0')}`, status: 'In service',
      location: _pick(rng, ['Lab A', 'Lab B', 'Pilot Plant']),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
      updatedAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
    i++;
  }
  return out;
}

function _genBatches(rng, n, formulations) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = _pick(rng, formulations);
    out.push({
      id: `stress-batch-${i.toString(36).padStart(4, '0')}`, uid: `BATCH-S-${(i + 1).toString().padStart(4, '0')}`,
      formulationId: f.id, status: _pick(rng, ['Mixed', 'Mixed', 'Released', 'QC Hold']),
      targetQuantity: _round(_rand(rng, 1, 100), 1), unit: _pick(rng, ['kg', 'g', 'lb']),
      description: flMsg('ui.dst.gen_batch_desc', { p0: i + 1 }, "Stress-test batch {{p0}}"),
      preparedBy: `Tech-${_randInt(rng, 1, 20)}`,
      preparedDate: flTodayIso(new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28))),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
      updatedAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
  }
  return out;
}

function _genSamples(rng, n, batches, formulations) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = _pick(rng, batches);
    const f = formulations.find(x => x.id === b.formulationId);
    out.push({
      id: `stress-samp-${i.toString(36).padStart(4, '0')}`, uid: `SAMP-S-${(i + 1).toString().padStart(4, '0')}`,
      formulationId: f?.id || b.formulationId, batchId: b.id,
      status: _pick(rng, ['Active', 'Tested', 'Archived']),
      quantity: _round(_rand(rng, 10, 500), 1), unit: 'g',
      storageLocation: _pick(rng, ['Cabinet A1', 'Cabinet A2', 'Cabinet B1', 'Cold room', 'Pilot store']),
      preparedBy: `Tech-${_randInt(rng, 1, 20)}`,
      preparedDate: flTodayIso(new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28))),
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
  }
  return out;
}

function _genTestResults(rng, n, samples, batches, formulations) {
  const paramPool = [
    { name: 'Viscosity', unit: 'cP', range: [50, 50000] },
    { name: 'pH', unit: '', range: [4, 9] },
    { name: 'Density', unit: 'g/mL', range: [0.85, 1.4] },
    { name: 'Gloss (60°)', unit: 'GU', range: [40, 95] },
    { name: 'Opacity', unit: 'contrast ratio', range: [0.85, 0.99] },
    { name: 'Color L*', unit: '', range: [50, 95] },
    { name: 'Color a*', unit: '', range: [-15, 15] },
    { name: 'Color b*', unit: '', range: [-15, 15] },
    { name: 'NonVolatiles', unit: '%', range: [20, 80] },
    { name: 'Tg', unit: '°C', range: [-30, 120] },
    { name: 'Hardness', unit: 'Shore A', range: [10, 90] },
    { name: 'Tensile strength', unit: 'MPa', range: [5, 80] },
  ];
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = _pick(rng, samples);
    const f = formulations.find(x => x.id === s.formulationId) || null;
    const nMeas = _randInt(rng, 2, 6);
    const used = new Set();
    const measurements = [];
    while (measurements.length < nMeas) {
      const p = _pick(rng, paramPool);
      if (used.has(p.name)) continue;
      used.add(p.name);
      const v = _round(_rand(rng, p.range[0], p.range[1]), 2);
      measurements.push({
        type: 'scalar', valueType: 'Numerical',
        parameter: p.name, value: v, unit: p.unit,
      });
    }
    out.push({
      id: `stress-test-${i.toString(36).padStart(4, '0')}`, uid: `TEST-S-${(i + 1).toString().padStart(4, '0')}`,
      sampleId: s.id, batchId: s.batchId, formulationId: s.formulationId,
      reportName: `${f ? f.name : 'Sample'} QC ${i + 1}`,
      testDate: flTodayIso(new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28))),
      performedBy: `Tech-${_randInt(rng, 1, 20)}`, lab: _pick(rng, ['QC', 'R&D', 'Pilot']),
      measurements, attachmentIds: [],
      createdAt: new Date(2024, _randInt(rng, 0, 11), _randInt(rng, 1, 28)).toISOString(),
    });
  }
  return out;
}

// ============================================================
// Top-level generator + UI loader
// ============================================================
function generateStressDemo(tier) {
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
  const sizes = {
    small:  { ingredients: 200,  formulas: 100, batches: 40,  samples: 80,  testResults: 300, equipment: 12, projects: 6 },
    medium: { ingredients: 500,  formulas: 300, batches: 120, samples: 200, testResults: 800, equipment: 25, projects: 12 },
    large:  { ingredients: 1000, formulas: 500, batches: 200, samples: 350, testResults: 1500, equipment: 40, projects: 20 },
  };
  const sz = sizes[tier] || sizes.medium;
  const rng = _stressRng(0x5A555C13);
  const ingredients = _genIngredients(rng, sz.ingredients);
  const projects    = _genProjects(rng, sz.projects);
  const formulations = _genFormulations(rng, sz.formulas, ingredients, projects);
  const equipment   = _genEquipment(rng, sz.equipment);
  const batches     = _genBatches(rng, sz.batches, formulations);
  const samples     = _genSamples(rng, sz.samples, batches, formulations);
  const testResults = _genTestResults(rng, sz.testResults, samples, batches, formulations);
  const elapsed = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : 0) - t0;
  return {
    version: 1,
    projects, ingredients, formulations, equipment, batches, samples, testResults,
    templates: [], parameters: [], procedureTemplates: [],
    assembler: { filterFormulationIds: [], hiddenCols: [], cellOverrides: {}, customRows: [] },
    colConfig: {}, customUnits: {},
    trash: [], auditLog: [], notebookEntries: [], attachments: [],
    formulaVersions: [], stockMovements: [], savedCompares: [],
    _stressGeneratedAt: new Date().toISOString(),
    _stressGenerationMs: Math.round(elapsed),
    _stressTier: tier,
  };
}

async function loadStressDemoConfirmed(tier, _confirmed) {
  const counts = {
    projects:     db.projects?.length || 0,
    ingredients:  db.ingredients?.length || 0,
    formulations: db.formulations?.length || 0,
    batches:      db.batches?.length || 0,
    samples:      db.samples?.length || 0,
    testResults:  db.testResults?.length || 0,
  };
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  // Also confirm when the replace would publish to the shared cloud workspace —
  // an empty device says nothing about the cloud (js/db.js bulkReplaceHitsCloud).
  const hitsCloud = (typeof bulkReplaceHitsCloud === 'function') && bulkReplaceHitsCloud();
  if ((total > 0 || hitsCloud) && !_confirmed) {
    const sizes = { small: flMsg('ui.dst.size_small', null, "Small (~1 MB)"), medium: flMsg('ui.dst.size_medium', null, "Medium (~3 MB)"), large: flMsg('ui.dst.size_large', null, "Large (~5+ MB · may trip quota)") };
    const summary = (total > 0
      ? (flMsg('ui.dst.replace_head', { p0: sizes[tier] || sizes.medium }, "Loading the {{p0}} stress demo will REPLACE all current data.\n\n") +
         flMsg('ui.dst.replace_list_head', null, "Your workspace right now — all of this is deleted:\n\n") +
         flMsg('ui.dst.count_projects', { p0: counts.projects }, "  • {{p0}} project(s)\n") +
         flMsg('ui.dst.count_ingredients', { p0: counts.ingredients }, "  • {{p0}} ingredient(s)\n") +
         flMsg('ui.dst.count_formulations', { p0: counts.formulations }, "  • {{p0}} formula(s)\n") +
         flMsg('ui.dst.count_batches', { p0: counts.batches }, "  • {{p0}} batch(es)\n") +
         flMsg('ui.dst.count_samples', { p0: counts.samples }, "  • {{p0}} sample(s)\n") +
         flMsg('ui.dst.count_tests', { p0: counts.testResults }, "  • {{p0}} test result(s)\n\n") +
         flMsg('ui.dst.replace_warn', null, "This is for engineering perf testing, not real lab data. Export first if you need to keep current data."))
      : flMsg('ui.dst.empty_head', { p0: sizes[tier] || sizes.medium }, "This loads the {{p0}} stress dataset — engineering perf testing, not real lab data.\n\nThere is nothing on this device to replace."))
      + (hitsCloud && typeof cloudReplaceWarning === 'function' ? cloudReplaceWarning() : '');
    confirmDataAction({
      title: flMsg('ui.dst.confirm_title', null, "Load Stress Test Demo"),
      message: summary,
      confirmWord: flMsg('ui.dst.confirm_word', null, "STRESS"),
      confirmLabel: flMsg('ui.dst.confirm_label', null, "Load stress dataset"),
      danger: true,
      onConfirm: () => loadStressDemoConfirmed(tier, true),
    });
    return;
  }
  try {
    const big = generateStressDemo(tier);
    if (typeof captureRestorePoint === 'function' && typeof dbHasUserData === 'function' && dbHasUserData()) {
      captureRestorePoint(flMsg('ui.dst.restore_label', null, "Load stress demo"));
    }
    applyDataset(big);
    if (typeof recordDemoLoad === 'function') recordDemoLoad('stress', flMsg('ui.dst.demo_label', null, "Stress test demo"), { mode: 'replace' });
    saveDB();
    toast(flMsg('ui.dst.loaded_head', { p0: tier, p1: big._stressGenerationMs }, "Loaded {{p0}} stress demo in {{p1}}ms:\n") +
      flMsg('ui.dst.loaded_ingredients', { p0: big.ingredients.length }, "  • {{p0}} ingredients\n") +
      flMsg('ui.dst.loaded_formulas', { p0: big.formulations.length }, "  • {{p0}} formulas\n") +
      flMsg('ui.dst.loaded_batches', { p0: big.batches.length }, "  • {{p0}} batches\n") +
      flMsg('ui.dst.loaded_samples', { p0: big.samples.length }, "  • {{p0}} samples\n") +
      flMsg('ui.dst.loaded_test_reports', { p0: big.testResults.length }, "  • {{p0}} test reports\n") +
      flMsg('ui.dst.loaded_equipment', { p0: big.equipment.length }, "  • {{p0}} equipment\n") +
      flMsg('ui.dst.loaded_projects', { p0: big.projects.length }, "  • {{p0}} projects"));
    _closeSettingsAndGo('dashboard');
  } catch (e) {
    toast(flMsg('ui.dst.failed', null, "Failed to generate stress demo: ") + (e?.message || e));
    if (typeof console !== 'undefined' && console.error) console.error(e);
  }
}
