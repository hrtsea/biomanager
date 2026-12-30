// ============================================================
// LARGE DOE DEMO DATASET GENERATOR
// ============================================================
// Three focused Design-of-Experiments studies — an Interior Architectural
// Paint, a Sports Drink, and a Brightening Serum — each with ~60
// formulations whose FIVE
// ingredient factors are varied across the design space via Latin-
// hypercube sampling (good marginal coverage for fitting 5-factor
// models). Each formula's test responses are computed from realistic
// factor models — main effects, a couple of interactions, and an
// interior OPTIMUM per project (paint scrub/PVC trade-off, drink taste
// score, serum sensory acceptance) — plus Gaussian measurement noise.
// Analytical responses (Brix, Sodium) carry low noise; physical/sensory
// ones (scrub, taste, sensory) carry more, mimicking real signal-to-noise.
// Each formula also carries theoretical parameters (with a cross-reference
// and pinned chips) so the ƒx DOE-Matrix columns have data to show.
//
// The point: the DOE Matrix, correlation/regression, and the Designer's
// inverse search all find genuine, mineable signal — and a real optimum.
//
// Fully deterministic (fixed seeds) → reproducible. Wired to the
// "⚗ Large DOE Demo" button via loadLargeDemoConfirmed().
// ============================================================

// -------------------- Seeded RNG + math helpers --------------------
function _doeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function _doeGauss(rng) {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function _doeClamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
function _doeRound(x, d) { const p = Math.pow(10, d); return Math.round(x * p) / p; }
// Latin-hypercube: n stratified-then-shuffled values across [lo, hi].
function _doeLHS(n, lo, hi, rng) {
  const out = [];
  for (let k = 0; k < n; k++) out.push(lo + ((k + rng()) / n) * (hi - lo));
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
function _demoUid(prefix, n) { return `${prefix}-${String(n).padStart(4, '0')}`; }   // genUid's shape

// -------------------- Ingredient catalog (factors + balances) ----------
// Just the ingredients the two studies need — every one is either a DOE
// factor or a q.s.-to-100% balance.
const _DOE_INGREDIENTS = [
  // Paint
  { n: 'Titanium Dioxide (R-706)',       cas: '13463-67-7', density: 4.10, supplier: 'Chemours',   grade: 'Technical', func: 'Pigment',    state: 'Solid',  solids: 100 },
  { n: 'Acrylic Latex Binder',           cas: '9003-01-4',  density: 1.06, supplier: 'Dow',        grade: 'Technical', func: 'Binder',     state: 'Liquid', solids: 50 },
  { n: 'Calcium Carbonate (extender)',   cas: '471-34-1',   density: 2.71, supplier: 'Omya',       grade: 'Technical', func: 'Extender',   state: 'Solid',  solids: 100 },
  { n: 'HEC Thickener',                  cas: '9004-62-0',  density: 0.60, supplier: 'Ashland',    grade: 'Technical', func: 'Thickener',  state: 'Solid',  solids: 100 },
  { n: 'Dispersant (Na polyacrylate)',   cas: '9003-04-7',  density: 1.18, supplier: 'BASF',       grade: 'Technical', func: 'Dispersant', state: 'Liquid', solids: 40 },
  { n: 'Deionized Water',                cas: '7732-18-5',  density: 1.00, supplier: 'In-house',   grade: 'Technical', func: 'Solvent',    state: 'Liquid', solids: 0 },
  // Sports drink
  { n: 'Sucrose',                        cas: '57-50-1',    density: 1.59, supplier: 'C&H',        grade: 'Food',      func: 'Sweetener',  state: 'Solid'  },
  { n: 'Sodium Citrate',                 cas: '68-04-2',    density: 1.76, supplier: 'Jungbunzlauer', grade: 'Food',  func: 'Electrolyte',state: 'Solid'  },
  { n: 'Potassium Citrate',              cas: '866-84-2',   density: 1.98, supplier: 'Jungbunzlauer', grade: 'Food',  func: 'Electrolyte',state: 'Solid'  },
  { n: 'Citric Acid (anhydrous)',        cas: '77-92-9',    density: 1.66, supplier: 'Jungbunzlauer', grade: 'Food',  func: 'Acidulant',  state: 'Solid'  },
  { n: 'Natural Flavor Blend',           cas: '',           density: 1.05, supplier: 'Givaudan',   grade: 'Food',      func: 'Flavor',     state: 'Liquid' },
  { n: 'Water (potable)',                cas: '7732-18-5',  density: 1.00, supplier: 'Municipal',   grade: 'Food',      func: 'Solvent',    state: 'Liquid' },
  // Cosmetic serum
  { n: 'Niacinamide (Vitamin B3)',       cas: '98-92-0',    density: 1.40, supplier: 'Lonza',      grade: 'Cosmetic',  func: 'Active',     state: 'Solid'  },
  { n: 'Palmitoyl Tripeptide-1',         cas: '147732-56-7',density: 1.02, supplier: 'Croda',      grade: 'Cosmetic',  func: 'Active',     state: 'Liquid' },
  { n: 'Glycerin (cosmetic)',            cas: '56-81-5',    density: 1.26, supplier: 'IOI',         grade: 'Cosmetic',  func: 'Humectant',  state: 'Liquid' },
  { n: 'Pentylene Glycol',               cas: '5343-92-0',  density: 0.99, supplier: 'Symrise',    grade: 'Cosmetic',  func: 'Humectant',  state: 'Liquid' },
  { n: 'Phenoxyethanol',                 cas: '122-99-6',   density: 1.10, supplier: 'Clariant',   grade: 'Cosmetic',  func: 'Preservative',state: 'Liquid' },
  { n: 'Aqua (cosmetic)',                cas: '7732-18-5',  density: 1.00, supplier: 'In-house',   grade: 'Purified',  func: 'Solvent',    state: 'Liquid' },
  // Degreaser — the CONSTRAINED + REPLICATED study (see _DOE_PROJECTS).
  { n: 'LAS (linear alkylbenzene sulfonate)', cas: '68411-30-3', density: 1.06, supplier: 'Stepan', grade: 'Technical', func: 'Anionic surfactant',  state: 'Liquid' },
  { n: 'Nonionic surfactant (C12-14 AE7)',    cas: '68439-50-9', density: 0.99, supplier: 'BASF',   grade: 'Technical', func: 'Nonionic surfactant', state: 'Liquid' },
  { n: 'Dipropylene glycol n-butyl ether',    cas: '29911-28-2', density: 0.91, supplier: 'Dow',    grade: 'Technical', func: 'Coupling solvent',    state: 'Liquid' },
  { n: 'Sodium metasilicate (builder)',       cas: '6834-92-0',  density: 2.61, supplier: 'PQ Corp', grade: 'Technical', func: 'Alkaline builder',   state: 'Solid'  },
];
const _DOE_SMILES = {
  '13463-67-7': 'O=[Ti]=O', '7732-18-5': 'O', '77-92-9': 'OC(=O)CC(O)(CC(=O)O)C(=O)O',
  '57-50-1': 'OC[C@H]1O[C@](CO)(O[C@H]2[C@H](O)[C@@H](O)[C@@H](O)[C@@H]2CO)[C@@H](O)[C@@H]1O',
};

// -------------------- Project / DOE definitions --------------------
// Each project: 5 factors (ingredient + range), a balance ingredient
// (q.s. to 100 wt%), and a response model mapping the factor levels +
// a Gaussian noise source g() → measured responses.
const _DOE_PROJECTS = [
  {
    id: 'doe-paint', uid: 'PROJ-0001', seed: 0x9E3779B1,
    name: 'Interior Architectural Paint — DOE', type: 'Paint', namePrefix: 'Interior Matte',
    businessUnit: 'Architectural Coatings', site: 'Cleveland R&D', customer: 'Internal R&D',
    priority: 'High', phase: 'Development',
    description: '60-run DOE varying TiO₂, binder, extender, thickener, and dispersant to map opacity, gloss, viscosity, scrub resistance, and dry time. Latin-hypercube design; water is q.s. to 100%.',
    panelId: 'doe-panel-paint', panelName: 'Paint Performance DOE Panel',
    balanceIng: 'Deionized Water',
    factors: [
      { key: 'tio2',   ing: 'Titanium Dioxide (R-706)',     lo: 12,  hi: 26,  dp: 1 },
      { key: 'binder', ing: 'Acrylic Latex Binder',         lo: 22,  hi: 42,  dp: 1 },
      { key: 'ext',    ing: 'Calcium Carbonate (extender)', lo: 4,   hi: 24,  dp: 1 },
      { key: 'hec',    ing: 'HEC Thickener',                lo: 0.2, hi: 1.0, dp: 2 },
      { key: 'disp',   ing: 'Dispersant (Na polyacrylate)', lo: 0.3, hi: 1.4, dp: 2 },
    ],
    responses: (f, g) => {
      const opacity = _doeClamp(0.860 + 0.0065 * f.tio2 + 0.0016 * f.ext - 0.0009 * f.binder + 0.010 * g(), 0.80, 0.998);
      const gloss   = _doeClamp(72 + 1.05 * f.binder - 1.70 * f.tio2 - 1.25 * f.ext + 3.0 * g(), 2, 95);
      const visc    = _doeClamp(70 + 46 * f.hec + 0.60 * f.ext + 7 * f.hec * f.disp - 0.18 * f.water + 3 * g(), 60, 140);
      const scrub   = _doeClamp(120 + 22 * f.binder - 8.5 * f.ext - 0.06 * f.binder * f.ext + 40 * g(), 50, 1100);
      const dry     = _doeClamp(26 + 0.55 * f.binder + 26 * f.hec + 0.45 * f.water + 5 * g(), 20, 130);
      return [
        ['Opacity (contrast ratio)', _doeRound(opacity, 3), '',       'ASTM D2805', { min: 0.95 },          '>=0.95'],
        ['Gloss @60°',               _doeRound(gloss, 1),   'GU',     'ASTM D523',  { min: 5 },             '>=5'],
        // "(KU)": Krebs units aren't convertible to cP, and methods link BY NAME —
        // a plain "Viscosity" here joined the Showcase's cP method, so charts and
        // Compare put 94 KU beside 1200 cP as one measurement.
        ['Viscosity (KU)',           _doeRound(visc, 0),    'KU',     'ASTM D562',  { min: 90, max: 110 },  '90..110'],
        ['Scrub resistance',         _doeRound(scrub, 0),   'cycles', 'ASTM D2486', { min: 400 },           '>=400'],
        ['Dry-to-touch',             _doeRound(dry, 0),     'min',    'ASTM D1640', null,                   ''],
      ];
    },
    // Theoretical parameters — formula-defined, with a cross-reference
    // (P:B ratio references the two parameters above it) and pinned chips.
    theo: [
      { name: 'Pigment load', formula: "SUM(row.amount WHERE ing.function == 'Pigment' || ing.function == 'Extender')", unit: 'wt%' },
      { name: 'Binder load',  formula: "SUM(row.amount WHERE ing.function == 'Binder')", unit: 'wt%' },
      { name: 'P:B ratio',    formula: "[Pigment load] / [Binder load]", unit: '', pinned: true, spec: { min: 0.5, max: 2.0 } },
      // The Coatings preset (28 Oct): pigment + extender volume over dry film volume, from density and solids.
      { name: 'PVC',          formula: "100 * SUM(row.amount * ing.pigmentVolume) / SUM(row.amount * ing.dryVolume)", unit: '%' },
      { name: 'Cost / kg',    formula: "SUM(row.amount * ing.cost) / SUM(row.amount)", unit: 'USD/kg', pinned: true },
    ],
  },
  {
    id: 'doe-drink', uid: 'PROJ-0002', seed: 0x85EBCA77,
    name: 'Sports Drink / Electrolyte — DOE', type: 'Beverage', namePrefix: 'Electrolyte Drink',
    businessUnit: 'Food & Beverage', site: 'Atlanta R&D', customer: 'Internal R&D',
    priority: 'High', phase: 'Feasibility',
    description: '60-run DOE varying sugar, sodium/potassium citrate, citric acid, and flavor to map Brix, pH, osmolality, sodium content, and sensory taste. Taste has an interior optimum (balanced sweet/tart). Latin-hypercube design; water is q.s. to 100%.',
    panelId: 'doe-panel-drink', panelName: 'Beverage QC DOE Panel',
    balanceIng: 'Water (potable)',
    factors: [
      { key: 'sugar',  ing: 'Sucrose',                 lo: 3,    hi: 11,   dp: 1 },
      { key: 'naCit',  ing: 'Sodium Citrate',          lo: 0.02, hi: 0.07, dp: 3 },
      { key: 'kCit',   ing: 'Potassium Citrate',       lo: 0.008,hi: 0.040,dp: 3 },
      { key: 'acid',   ing: 'Citric Acid (anhydrous)', lo: 0.05, hi: 0.45, dp: 3 },
      { key: 'flavor', ing: 'Natural Flavor Blend',    lo: 0.03, hi: 0.30, dp: 3 },
    ],
    responses: (f, g) => {
      const brix = _doeClamp(0.98 * f.sugar + 0.4 * (f.naCit + f.kCit + f.acid) + 0.06 * g(), 0, 20);
      const pH   = _doeClamp(3.85 - 2.0 * f.acid + 0.04 * g(), 2.6, 4.4);
      const osm  = _doeClamp(29 * f.sugar + 320 * (f.naCit + f.kCit) + 38 * f.acid + 8 * g(), 80, 460);
      const naMg = _doeClamp(3200 * f.naCit + 4 * g(), 20, 280);
      const idealAcid = 0.04 * f.sugar;  // sweet drinks need proportionally more acid
      const taste = _doeClamp(
        8.7 - 0.07 * Math.pow(f.sugar - 7, 2)
            - 95 * Math.pow(f.acid - idealAcid, 2)
            - 0.00004 * Math.pow(osm - 300, 2)
            + (10 * f.flavor - 14 * f.flavor * f.flavor)
            + 0.5 * g(),
        1, 10);
      return [
        ['Brix',         _doeRound(brix, 2), '°Bx',     'ASTM E471',      null,                  ''],
        ['pH',           _doeRound(pH, 2),   '',        'ASTM E70',       { min: 3.0, max: 4.0 }, '3.0..4.0'],
        ['Osmolality',   _doeRound(osm, 0),  'mOsm/kg', 'Freezing-point', { min: 270, max: 330 }, '270..330'],
        ['Sodium',       _doeRound(naMg, 0), 'mg/serv', 'ICP-OES',        { min: 80 },            '>=80'],
        ['Taste score',  _doeRound(taste, 1),'pts',     'Sensory panel',  { min: 7 },             '>=7'],
      ];
    },
    theo: [
      { name: 'Sugar load',        formula: "SUM(row.amount WHERE ing.function == 'Sweetener')", unit: 'wt%' },
      { name: 'Electrolytes',      formula: "SUM(row.amount WHERE ing.function == 'Electrolyte')", unit: 'wt%' },
      { name: 'Sugar:Electrolyte', formula: "[Sugar load] / [Electrolytes]", unit: '', pinned: true },
      { name: 'Cost / kg',         formula: "SUM(row.amount * ing.cost) / SUM(row.amount)", unit: 'USD/kg', pinned: true },
    ],
  },
  {
    id: 'doe-serum', uid: 'PROJ-0003', seed: 0xC2B2AE35,
    name: 'Brightening Serum — DOE', type: 'Serum', namePrefix: 'Brightening Serum',
    businessUnit: 'Personal Care', site: 'Paris R&D', customer: 'Internal R&D',
    priority: 'High', phase: 'Development',
    description: '60-run DOE varying niacinamide, peptide, glycerin, pentylene glycol and phenoxyethanol to map viscosity, pH, brightening index, stickiness and a sensory-acceptance interior optimum. Latin-hypercube design; water (aqua) is q.s. to 100%.',
    panelId: 'doe-panel-serum', panelName: 'Serum DOE Panel',
    balanceIng: 'Aqua (cosmetic)',
    factors: [
      { key: 'nia', ing: 'Niacinamide (Vitamin B3)', lo: 2,   hi: 10,  dp: 1 },
      { key: 'pep', ing: 'Palmitoyl Tripeptide-1',   lo: 0.5, hi: 4,   dp: 2 },
      { key: 'gly', ing: 'Glycerin (cosmetic)',      lo: 2,   hi: 8,   dp: 1 },
      { key: 'pdo', ing: 'Pentylene Glycol',         lo: 1,   hi: 5,   dp: 1 },
      { key: 'phx', ing: 'Phenoxyethanol',           lo: 0.5, hi: 1.2, dp: 2 },
    ],
    responses: (f, g) => {
      const visc   = _doeClamp(1500 + 620 * f.gly + 380 * f.pdo + 150 * f.nia + 120 * g(), 800, 9000);
      const pH     = _doeClamp(5.05 + 0.045 * f.nia - 0.10 * f.phx + 0.04 * g(), 4.2, 6.2);
      const bright = _doeClamp(18 + 5.6 * f.nia - 0.30 * f.nia * f.nia + 3.4 * f.pep + 0.9 * g(), 0, 60);
      const sticky = _doeClamp(2.0 + 0.55 * f.gly + 0.40 * f.pdo + 0.25 * g(), 1, 10);
      // Interior optimum: sensory peaks at moderate glycerin (~4.5) and
      // niacinamide (~5), rewards peptide, penalised by stickiness + excess
      // preservative.
      const sensory = _doeClamp(
        9.0 - 0.060 * Math.pow(f.gly - 4.5, 2)
            - 0.045 * Math.pow(f.nia - 5, 2)
            + 0.18 * f.pep - 0.22 * sticky
            - 6 * Math.max(0, f.phx - 1.0)
            + 0.35 * g(),
        1, 10);
      return [
        ['Viscosity',           _doeRound(visc, 0),   'cP', 'Brookfield', { min: 1500, max: 6000 }, '1500..6000'],
        ['pH',                  _doeRound(pH, 2),     '',   'In-house',   { min: 5.0, max: 5.8 },   '5.0..5.8'],
        ['Brightening index',   _doeRound(bright, 1), '%',  'In-vitro',   { min: 30 },              '>=30'],
        ['Stickiness',          _doeRound(sticky, 1), 'pts','Sensory',    { max: 6 },               '<=6'],
        ['Sensory acceptance',  _doeRound(sensory, 1),'pts','Sensory panel', { min: 7 },            '>=7'],
      ];
    },
    theo: [
      { name: 'Total actives',    formula: "SUM(row.amount WHERE ing.function == 'Active')", unit: 'wt%' },
      { name: 'Humectants',       formula: "SUM(row.amount WHERE ing.function == 'Humectant')", unit: 'wt%' },
      { name: 'Active:Humectant', formula: "[Total actives] / [Humectants]", unit: '', pinned: true },
      { name: 'Cost / kg',        formula: "SUM(row.amount * ing.cost) / SUM(row.amount)", unit: 'USD/kg', pinned: true },
    ],
  },
  // ── The awkward one, on purpose ──────────────────────────────────────────
  // The other three studies are large, clean and unconstrained, which leaves
  // several newer code paths with no data behind them. This one is deliberately
  // small and difficult so those paths are reachable:
  //
  //   • CONSTRAINED region  — actives ≤ 35 wt%, so a design must respect a
  //     linear constraint (and D-efficiency has to be read region-relative).
  //   • REPLICATED centre   — 4 runs at one composition give a PURE-ERROR
  //     estimate, so lack-of-fit is separable from noise. The other studies
  //     have zero replicates, so none of that was testable.
  //   • 20 runs / 5 components — sits on three boundaries at once:
  //       GP gate      n ≥ 20 and n ≥ 3k → 20 ≥ 20, 20 ≥ 15: passes, barely
  //       Scheffé quad 5 + C(5,2) = 15 terms: fits
  //       Quad + Int   1+5+5+10 = 21 terms > 20 runs: DOES NOT FIT, so the
  //                    "not enough data for this model" path finally has a case
  //   • Ships a SAVED DESIGN RECORD (see _doeDegreaserDesign) so design records,
  //     the design report and the constraint rendering have demo data — nobody
  //     should have to hand-generate a design in a live workspace to test them.
  {
    id: 'doe-degreaser', uid: 'PROJ-0004', seed: 0x517CC1B7,
    name: 'Degreaser Concentrate — constrained DOE', type: 'Cleaning', namePrefix: 'Degreaser',
    businessUnit: 'Home & Industrial Care', site: 'Cleveland R&D', customer: 'Internal R&D',
    priority: 'Medium', phase: 'Feasibility',
    description: '20-run CONSTRAINED mixture study. Actives (both surfactants + coupling solvent) are capped at 35 wt% for cost and VOC reasons, so the design region is a cut simplex rather than the full one. Includes 4 replicated center points for a pure-error estimate — the only study here that can separate lack-of-fit from noise.',
    panelId: 'doe-panel-degreaser', panelName: 'Degreaser Performance Panel',
    balanceIng: 'Deionized Water',
    runs: 20,
    replicateCentre: 4,        // of the 20, four are the SAME centre composition
    constraint: {
      label: 'Total actives ≤ 35 wt%',
      keys: ['las', 'nonionic', 'solvent'],
      max: 35,
    },
    factors: [
      { key: 'las',      ing: 'LAS (linear alkylbenzene sulfonate)',    lo: 4,  hi: 18, dp: 2 },
      { key: 'nonionic', ing: 'Nonionic surfactant (C12-14 AE7)',       lo: 2,  hi: 14, dp: 2 },
      { key: 'solvent',  ing: 'Dipropylene glycol n-butyl ether',       lo: 1,  hi: 12, dp: 2 },
      { key: 'builder',  ing: 'Sodium metasilicate (builder)',          lo: 0.5, hi: 6, dp: 2 },
    ],
    responses: (f, g) => {
      // Soil removal rises with actives but saturates — the coupling solvent
      // matters most when surfactant is low (a real interaction, so the model
      // comparison has something to find beyond main effects).
      const actives = f.las + f.nonionic + f.solvent;
      // Tuned so the response SPANS its spec across the design region rather than
      // sitting wholly one side of it — a demo where every run passes (or every
      // run fails) teaches nothing and makes the spec colouring meaningless.
      const soil = _doeClamp(
        48 + 2.35 * f.las + 1.90 * f.nonionic + 2.60 * f.solvent
           - 0.030 * actives * actives
           - 0.085 * f.las * f.solvent
           + 1.15 * f.builder + 1.6 * g(),
        20, 99);
      // Foam: anionic drives it, solvent suppresses it. Low foam is desirable in
      // machine cleaning, so this genuinely trades off against soil removal —
      // which is what makes a two-target search here worth running.
      const foam = _doeClamp(18 + 7.4 * f.las - 2.1 * f.solvent + 1.3 * f.nonionic + 4 * g(), 5, 180);
      // Cloud point, NOT surface tension. Every run here sits far above the CMC,
      // where surface tension plateaus — it pinned to the clamp floor at the
      // centre, giving four identical replicates (zero pure error) and a
      // degenerate model. Cloud point actually moves with the nonionic/solvent
      // balance, which is the real formulation lever in a degreaser.
      const cloud = _doeClamp(42 + 1.90 * f.solvent - 0.85 * f.nonionic + 0.40 * f.las + 0.6 * g(), 20, 85);
      const pH = _doeClamp(9.1 + 0.42 * f.builder + 0.05 * g(), 8.0, 12.5);
      return [
        ['Soil removal', _doeRound(soil, 1),  '%',  'ASTM D4488',  { min: 80 },  '>=80'],
        ['Foam height',  _doeRound(foam, 0),  'mm', 'Ross-Miles',  { max: 60 },  '<=60'],
        ['Cloud point',  _doeRound(cloud, 1), '°C', 'ISO 1065',    { min: 45 },  '>=45'],
        ['pH',           _doeRound(pH, 2),    '',   'In-house',    { min: 9.0, max: 11.5 }, '9.0..11.5'],
      ];
    },
    theo: [
      { name: 'Total actives',  formula: "SUM(row.amount WHERE ing.function == 'Anionic surfactant') + SUM(row.amount WHERE ing.function == 'Nonionic surfactant') + SUM(row.amount WHERE ing.function == 'Coupling solvent')", unit: 'wt%', spec: { max: 35 }, pinned: true },
      { name: 'Anionic:Nonionic', formula: "SUM(row.amount WHERE ing.function == 'Anionic surfactant') / SUM(row.amount WHERE ing.function == 'Nonionic surfactant')", unit: '' },
      { name: 'Cost / kg',      formula: "SUM(row.amount * ing.cost) / SUM(row.amount)", unit: 'USD/kg', pinned: true },
    ],
  },
];

const _DOE_RUNS_PER_PROJECT = 60;

// USD/kg, typical bulk.
const _DOE_PRICES = {
  'Titanium Dioxide (R-706)': 3.8,
  'Acrylic Latex Binder': 2.4,
  'Calcium Carbonate (extender)': 0.2,
  'HEC Thickener': 9.0,
  'Dispersant (Na polyacrylate)': 3.5,
  'Deionized Water': 0.01,
  'Sucrose': 0.8,
  'Sodium Citrate': 1.6,
  'Potassium Citrate': 2.2,
  'Citric Acid (anhydrous)': 1.4,
  'Natural Flavor Blend': 28.0,
  'Water (potable)': 0.005,
  'Niacinamide (Vitamin B3)': 18.0,
  'Palmitoyl Tripeptide-1': 2400.0,
  'Glycerin (cosmetic)': 1.6,
  'Pentylene Glycol': 12.0,
  'Phenoxyethanol': 6.5,
  'Aqua (cosmetic)': 0.01,
  'LAS (linear alkylbenzene sulfonate)': 1.5,
  'Nonionic surfactant (C12-14 AE7)': 2.1,
  'Dipropylene glycol n-butyl ether': 3.2,
  'Sodium metasilicate (builder)': 0.9,
};

// -------------------- Main generator --------------------
function _generateLargeDemo() {
  const now = new Date();
  const today = flTodayIso(now);
  const ts = now.toISOString();
  const daysAgoIso = (d) => flTodayIso(new Date(now.getTime() - d * 86400000));

  // ---- Ingredients ----
  const ingredients = _DOE_INGREDIENTS.map((spec, i) => ({
    id: `doe-ing-${i}`, uid: _demoUid('ING', i + 1),
    name: spec.n, cas: spec.cas || '', smiles: _DOE_SMILES[spec.cas] || '',
    supplier: spec.supplier || '', grade: spec.grade || '', physicalState: spec.state || '',
    density: spec.density, densityUnit: 'g/mL', function: spec.func || '',
    // Typical bulk prices (dogfood 15 Dec: priced by list position, DI water came out at $2.80/kg and TiO2 at $0.80/kg,
    // so the paint heatmap's top pair was "more water, more cost").
    cost: { value: _DOE_PRICES[spec.n] != null ? _DOE_PRICES[spec.n] : _doeRound(0.8 + i * 0.4, 2), unit: 'kg', currency: 'USD' },
    allergens: [], dietaryFlags: [], safety: { pictograms: [] },
    // Paint ingredients carry their solids (28 Oct), so NV and the PVC preset compute on every run.
    customFields: spec.solids != null ? [{ name: 'solids', value: spec.solids, unit: '%' }] : [],
    createdAt: ts, updatedAt: ts,
  }));
  const ingId = (name) => ingredients.find(x => x.name === name)?.id;

  // ---- Measurement helper ----
  const _scalar = (param, value, unit, method, criteria, specRaw) => {
    const m = { type: 'scalar', valueType: 'Numerical', parameter: param, value: String(value), unit, method };
    if (criteria) { m.acceptanceCriteria = criteria; m.specRaw = specRaw; }
    return m;
  };

  // ---- Test Panels (one per project, mirrors the response set) ----
  const templates = _DOE_PROJECTS.map(p => {
    // Build panel params from a representative response row (param/unit/spec).
    const sample = p.responses(Object.fromEntries(p.factors.map(fc => [fc.key, (fc.lo + fc.hi) / 2]).concat([['water', 50]])), () => 0);
    return {
      id: p.panelId, uid: _demoUid('TMPL', _DOE_PROJECTS.indexOf(p) + 1),
      name: p.panelName,
      description: `DOE characterization panel for ${p.name}.`,
      createdAt: ts,
      parameters: sample.map(([param, , unit, method, crit, specRaw]) => ({
        parameter: param, type: 'scalar', valueType: 'Numerical', unit, method,
        ...(crit ? { acceptanceCriteria: crit, specRaw, required: true } : {}),
      })),
    };
  });

  // ---- Projects ----
  const projects = _DOE_PROJECTS.map(p => ({
    id: p.id, uid: p.uid, name: p.name, status: 'Active', lead: 'R&D Team',
    description: p.description, businessUnit: p.businessUnit, site: p.site,
    customer: p.customer, priority: p.priority, phase: p.phase,
    startDate: daysAgoIso(90), targetLaunchDate: daysAgoIso(-120),
    customFields: [], createdAt: ts, updatedAt: ts,
  }));

  // ---- Formulas + batches + samples + tests, per project ----
  const formulations = [], batches = [], samples = [], testResults = [];
  let fIdx = 0, bIdx = 0, sIdx = 0, tIdx = 0;

  _DOE_PROJECTS.forEach(p => {
    const designRng = _doeRng(p.seed);
    const N = p.runs || _DOE_RUNS_PER_PROJECT;
    const nRep = p.replicateCentre || 0;          // trailing runs that repeat the centre
    const nDesign = N - nRep;
    // One Latin-hypercube column per factor, over the DESIGN points only.
    const cols = p.factors.map(fc => _doeLHS(nDesign, fc.lo, fc.hi, designRng));

    // CONSTRAINED region: scale the constrained factors down proportionally
    // whenever a sampled point breaches the cap. Scaling rather than rejecting
    // keeps the run count exact and deterministic, and it lands points ON the
    // constraint boundary — which is where a constrained design should be dense
    // and where D-efficiency has to be read region-relative.
    if (p.constraint) {
      for (let k = 0; k < nDesign; k++) {
        const idx = p.constraint.keys.map(key => p.factors.findIndex(fc => fc.key === key)).filter(i => i >= 0);
        let sum = idx.reduce((s, i) => s + cols[i][k], 0);
        if (sum > p.constraint.max) {
          const scale = p.constraint.max / sum;
          idx.forEach(i => { cols[i][k] = cols[i][k] * scale; });
        }
      }
    }
    // The centre point, replicated: identical composition every time, so the
    // spread in its MEASURED responses is pure error and nothing else.
    const centre = p.factors.map(fc => (fc.lo + fc.hi) / 2);
    if (p.constraint) {
      const idx = p.constraint.keys.map(key => p.factors.findIndex(fc => fc.key === key)).filter(i => i >= 0);
      const sum = idx.reduce((s, i) => s + centre[i], 0);
      if (sum > p.constraint.max) { const sc = p.constraint.max / sum; idx.forEach(i => { centre[i] = centre[i] * sc; }); }
    }

    for (let k = 0; k < N; k++) {
      // Factor levels for this run.
      const f = {};
      const isRep = k >= nDesign;
      p.factors.forEach((fc, ci) => {
        f[fc.key] = _doeRound(isRep ? centre[ci] : cols[ci][k], fc.dp);
      });
      const sumF = p.factors.reduce((s, fc) => s + f[fc.key], 0);
      const water = _doeRound(Math.max(1, 100 - sumF), 2);
      f.water = water;

      // Composition rows: factors + water balance.
      const composition = p.factors.map(fc => ({ ingredientId: ingId(fc.ing), amount: f[fc.key], unit: 'wt%' }));
      composition.push({ ingredientId: ingId(p.balanceIng), amount: water, unit: 'wt%' });

      const formId = `doe-form-${fIdx}`;
      // Per-formula theoretical parameters from the project's specs — same
      // structure across the study (so they're a comparable ƒx column in the
      // DOE Matrix) with per-formula ids. Cross-references resolve by name.
      const theoreticalParameters = (p.theo || []).map((t, ti) => ({
        id: `${formId}-tp-${ti}`, name: t.name, formula: t.formula,
        unit: t.unit || '', description: t.desc || '', spec: t.spec || null, pinned: !!t.pinned,
      }));
      formulations.push({
        id: formId, uid: _demoUid('FORM', fIdx + 1),
        // Replicates are named so they are recognisable as repeats at a glance —
        // four rows with identical composition and different results look like a
        // data-entry error unless the name says otherwise.
        name: isRep
          ? `${p.namePrefix} #${String(k + 1).padStart(2, '0')} (center rep ${k - nDesign + 1})`
          : `${p.namePrefix} #${String(k + 1).padStart(2, '0')}`,
        projectId: p.id, type: p.type, status: 'Active', version: '1.0',
        composition, steps: [], theoreticalParameters,
        customFields: [{ name: 'DOE run', value: String(k + 1) }],
        createdAt: ts, updatedAt: ts,
      });
      fIdx++;

      const batchId = `doe-batch-${bIdx}`;
      batches.push({
        id: batchId, uid: _demoUid('BATCH', bIdx + 1), formulationId: formId,
        description: `${p.namePrefix} #${k + 1} — pilot run`,
        preparedDate: today, preparedBy: 'demo', targetQuantity: 1, unit: 'kg',
        status: 'Completed', createdAt: ts, updatedAt: ts,
      });
      bIdx++;

      const sampleId = `doe-samp-${sIdx}`;
      samples.push({
        // No name: it only repeated the formula's ("Interior Matte #1" beside
        // formula "Interior Matte #01"). A sample name should say what sets
        // this sample apart (a retain, a 40 °C pull), so the demo leaves it blank.
        id: sampleId, uid: _demoUid('SAMP', sIdx + 1), formulationId: formId, batchId,
        preparedDate: today, preparedBy: 'demo', quantity: 50, unit: 'g',
        status: 'Completed', actualVariants: [], createdAt: ts, updatedAt: ts,
      });
      sIdx++;

      // Replicate test runs: ~20% of formulas get 3 dated reports (independent
      // noise) so the Stability / repeatability views have data; the rest get 1.
      const nReps = (k % 5 === 0) ? 3 : 1;
      for (let rep = 0; rep < nReps; rep++) {
        const repRng = _doeRng((p.seed ^ 0x5bd1e995) + k * 101 + rep * 7 + 1);
        const g = () => _doeGauss(repRng);
        const rows = p.responses(f, g);
        const measurements = rows.map(([param, val, unit, method, crit, specRaw]) =>
          _scalar(param, val, unit, method, crit, specRaw));
        const testDate = daysAgoIso(rep * 7);  // rep 0 = today, then −7, −14
        testResults.push({
          id: `doe-test-${tIdx}`, uid: _demoUid('TEST', tIdx + 1),
          sampleId, templateId: p.panelId,
          reportName: `${p.namePrefix} #${k + 1}${nReps > 1 ? ` — rep ${rep + 1}` : ''}`,
          testDate, performedBy: 'demo', lab: 'In-house', instrument: 'Mixed instruments',
          notes: `DOE run ${k + 1}/${N}${nReps > 1 ? ` (replicate ${rep + 1} of ${nReps})` : ''}`,
          measurements, createdAt: ts, updatedAt: ts,
        });
        tIdx++;
      }
    }
  });

  // ---- Light audit log so Recent Activity / footers have data ----
  const actors = ['lab-tech-alice', 'qa-bob', 'rd-carol', 'production-dan'];
  const baseTs = Date.parse(ts) || Date.now();
  const auditLog = [];
  const audit = (action, entityType, entityId, name, daysAgo, actorIdx) => auditLog.push({
    id: `doe-audit-${entityType}-${entityId}-${action}`,
    ts: new Date(baseTs - daysAgo * 86400000).toISOString(),
    actor: actors[actorIdx % actors.length], action, entityType, entityId,
    summary: `${action === 'create' ? 'Created' : 'Updated'} ${entityType} "${name}"`,
  });
  templates.forEach((t, i) => audit('create', 'template', t.id, t.name, 40 - i, i));
  projects.forEach((p, i) => audit('create', 'project', p.id, p.name, 35 - i, i));
  formulations.slice(0, 10).forEach((f, i) => audit('create', 'formulation', f.id, f.name, 20 - i * 0.5, i));
  testResults.slice(0, 10).forEach((t, i) => audit('create', 'testResult', t.id, t.reportName, 6 - i * 0.4, i));
  auditLog.sort((a, b) => b.ts.localeCompare(a.ts));

  // ---- Saved DOE design record for the constrained study ----------------
  // Design records, the design report and the constraint rendering previously had
  // NO demo data — you had to generate a design by hand in a live workspace to
  // exercise them, which is how a stray DOE-0001 ended up in production. This
  // ships one, linked to the runs it produced.
  const doeDesigns = [];
  const degreaser = _DOE_PROJECTS.find(p => p.id === 'doe-degreaser');
  if (degreaser) {
    const dForms = formulations.filter(f => f.projectId === degreaser.id);
    const ingOf = (key) => {
      const fc = degreaser.factors.find(x => x.key === key);
      return fc ? fc.ing : key;
    };
    doeDesigns.push({
      id: 'doe-design-degreaser', uid: 'DOE-0001',
      name: 'Constrained mixture · 20 runs (4 center replicates)',
      projectId: degreaser.id,
      designType: 'dopt',
      model: 'scheffe-quadratic',
      mixtureMode: true,
      runCount: dForms.length,
      factors: degreaser.factors.map(fc => ({ ingredient: fc.ing, low: fc.lo, high: fc.hi, unit: '%' })),
      constraints: [{
        type: 'linear', op: '<=', bound: degreaser.constraint.max, label: degreaser.constraint.label,
        terms: degreaser.constraint.keys.map(k => ({ ingredient: ingOf(k), coef: 1 })),
      }],
      // Region-RELATIVE, which is the honest measure for a constrained mixture:
      // an orthogonal ideal does not survive the cut, so the absolute figure
      // reads like a failing grade for a perfectly good design.
      dEfficiency: 100, dEfficiencyKind: 'relative', dEfficiencyAbsolute: 0.031,
      droppedRuns: 0,
      settings: { replicates: 1, centrePointReplicates: degreaser.replicateCentre, runBudget: dForms.length },
      formulationsGenerated: dForms.length,
      formulationIds: dForms.map(f => f.id),
      createdAt: ts, updatedAt: ts,
    });
  }

  return {
    version: 1,
    projects, ingredients, formulations, batches, samples, testResults,
    templates, procedureTemplates: [], formulaVersions: [],
    assembler: { filterFormulationIds: [], hiddenCols: [], cellOverrides: {}, customRows: [] },
    colConfig: {}, customUnits: {},
    auditLog, trash: [], notebookEntries: [], doeDesigns,
  };
}

// ---- Loader UI hook (called from the Import/Export view) ----
async function loadLargeDemoConfirmed(_confirmed) {
  const counts = {
    projects:     db.projects.length,
    ingredients:  db.ingredients.length,
    formulations: db.formulations.length,
    batches:      db.batches.length,
    samples:      db.samples.length,
    testResults:  db.testResults.length,
  };
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  // Confirm when there is local data to lose OR when the replace would publish
  // to the shared cloud workspace — an empty device says nothing about what is
  // in the cloud. See bulkReplaceHitsCloud() in js/db.js.
  const hitsCloud = (typeof bulkReplaceHitsCloud === 'function') && bulkReplaceHitsCloud();
  if ((total > 0 || hitsCloud) && !_confirmed) {
    // Adaptive framing, mirroring the Showcase loader: listing six zeros under
    // "all of this is deleted" reads as nonsense, and it buries the reason the
    // dialog actually opened — the cloud, not the device.
    const summary = (total > 0
      ? ('Loading the LARGE DOE demo will REPLACE all current data.\n\n' +
         'Your workspace right now — all of this is deleted:\n\n' +
         `  • ${counts.projects} project(s)\n` +
         `  • ${counts.ingredients} ingredient(s)\n` +
         `  • ${counts.formulations} formula(s)\n` +
         `  • ${counts.batches} batch(es)\n` +
         `  • ${counts.samples} sample(s)\n` +
         `  • ${counts.testResults} test result(s)\n\n` +
         'Recoverable: a one-click “Restore previous data” snapshot is saved so you can undo this and get your current data back.\n\nTo keep your data, use Add instead: it puts the demo alongside what you have.')
      : 'This loads the LARGE DOE demo — 4 studies, 22 ingredients, 200 formulas — into your workspace.\n\nThere is nothing on this device to replace.')
      + (hitsCloud && typeof cloudReplaceWarning === 'function' ? cloudReplaceWarning() : '');
    // Cooldown + danger styling stay ON even with an empty device: when the
    // replace publishes we cannot know whether the CLOUD is empty without a
    // network round-trip, so we assume it holds real work. A Free user with an
    // empty store never reaches this dialog at all.
    confirmDataAction({
      title: 'Replace all with Large DOE Demo',
      message: summary,
      cooldownMs: 5000,
      confirmLabel: 'Replace & load',
      danger: true,
      onConfirm: () => loadLargeDemoConfirmed(true),
    });
    return;
  }

  try {
    const big = _generateLargeDemo();
    // Undo slot — this loader was the only replacing demo without one (Showcase,
    // Test Reports and Nested Actuals all capture). No-ops when the local store
    // is empty (nothing to snapshot), which is exactly the cloud case the
    // confirm above now covers instead.
    if (typeof captureRestorePoint === 'function' && typeof dbHasUserData === 'function' && dbHasUserData()) {
      captureRestorePoint('Load Large DOE demo');
    }
    applyDataset(big);
    const boot = (typeof _demoBootstrapLibraries === 'function') ? await _demoBootstrapLibraries(db) : null;
    // Record what this load owns so Settings → Data can remove exactly it later,
    // leaving anything added afterwards alone. After the library bootstrap, so
    // the Test Methods / Equipment it mints are covered too.
    if (typeof recordDemoLoad === 'function') recordDemoLoad('large-doe', 'Large DOE demo', { mode: 'replace' });
    saveDB();
    const bootBit = boot && (boot.methodsCreated || boot.equipmentCreated)
      ? `\n  • ${boot.methodsCreated} Test Methods + ${boot.equipmentCreated} Equipment (library bootstrap)`
      : '';
    toast(`Loaded large DOE demo:\n  • ${big.projects.length} projects\n  • ${big.ingredients.length} ingredients\n  • ${big.formulations.length} formulas\n  • ${big.batches.length} batches\n  • ${big.samples.length} samples\n  • ${big.testResults.length} test reports${bootBit}`);
    _closeSettingsAndGo('dashboard');
  } catch (e) {
    toast('Failed to generate demo: ' + (e?.message || e));
    console.error(e);
  }
}

const _LARGE_DOE_ADDITIVE_COLLECTIONS = [
  'projects', 'ingredients', 'templates', 'formulations', 'batches', 'samples', 'testResults', 'doeDesigns',
];
// Additive sibling of loadLargeDemoConfirmed. _generateLargeDemo()'s uids
// (PROJ-0001, ING-0001, DOE-0001, …) use the app's own plain sequential
// scheme, same as Bread + Paint — namespaced (-LD-) before anything is
// pushed, or they'd read as on-screen duplicates of the user's real
// PROJ-001, ING-001.
async function loadLargeDemoAdditive(_confirmed) {
  if (!_confirmed) {
    confirmDataAction({
      title: 'Add Large DOE demo',
      message: 'Adds 4 DOE studies · 22 ingredients · 200 formulas · 200 batches · 200 samples · 280 test reports.\n\n'
        + 'Your existing data is kept, untouched — nothing is replaced. "Remove demo data" (Settings → Data) takes it back out again.'
        + ((typeof bulkReplaceHitsCloud === 'function' && bulkReplaceHitsCloud())
            ? '\n\nNote: this is a Pro cloud workspace — the added records sync to your other devices and any members, same as anything else you create.'
            : ''),
      confirmLabel: 'Add demo data',
      onConfirm: () => loadLargeDemoAdditive(true),
    });
    return;
  }
  try {
    const res = await loadDemoAdditive({
      key: 'large-doe', label: 'Large DOE demo',
      fetchDataset: async () => _generateLargeDemo(),
      collections: _LARGE_DOE_ADDITIVE_COLLECTIONS,
      namespace: 'LD',
    });
    if (!res) return;
    const bootBit = res.boot && (res.boot.methodsCreated || res.boot.equipmentCreated)
      ? `\n  • ${res.boot.methodsCreated} Test Methods + ${res.boot.equipmentCreated} Equipment (library bootstrap)` : '';
    toast(`Added Large DOE demo:\n  • ${res.raw.projects.length} projects\n  • ${res.raw.formulations.length} formulas\n  • ${res.raw.testResults.length} test reports${bootBit}${_demoSkippedNote(res)}`);
  } catch (e) {
    toast('Failed to add Large DOE demo: ' + (e?.message || e));
    console.error(e);
  }
}
