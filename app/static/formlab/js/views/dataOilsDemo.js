// ============================================================
// EDIBLE OILS DEMO  (standalone, additive)
// ============================================================
// A self-contained single-project demo pack for an edible-oils prospect:
// a high-oleic frying blend with fatty-acid BLEND MATH via theoretical
// parameters, EUR costing, lots with COAs, and a 7-point oxidative-stability
// series (peroxide value rising, Rancimat OSI falling through its shelf-life
// floor). Loaded ADDITIVELY on its own key 'oils' (loadOilsDemoAdditive) and
// removable from Settings -> Data. Every internal id is prefixed (_oilsNamespaceIds)
// so the pack coexists with any other data without id collisions.
//
// Reuses the shared demo-builder helpers (_scNew / _scIng / _scFormula / ...),
// loadDemoAdditive and confirmDataAction, so this file MUST load AFTER
// js/views/dataShowcase.js and js/views/data.js in index.html.
const OILS_COLLECTIONS = [
  'projects', 'ingredients', 'templates', 'parameters', 'equipment',
  'formulations', 'batches', 'samples', 'testResults', 'lots', 'stockMovements',
];

function _scOils(S) {
  const proj = _scProject(S, {
    key: 'oils-blend', name: 'Edible Oil Blends — Premium Frying Blend',
    lead: 'R&D Product Development', startDate: _scDate(230),
    description: 'A high-oleic frying blend. Tracks the blended fatty-acid profile (oleic / saturated), raw-material cost in EUR, and oxidative shelf-life stability (peroxide value, p-anisidine, Rancimat OSI).',
  });

  _scEquip(S, { key: 'oil-tank', name: 'Oil Blending Tank', model: 'BT-5000', manufacturer: 'In-house', category: 'Mixing & dispersion', assetTag: 'OIL-MIX-01' });
  _scEquip(S, { key: 'rancimat', name: 'Rancimat', model: '892 Professional', manufacturer: 'Metrohm', category: 'Analytical', assetTag: 'OIL-ANL-01' });
  _scEquip(S, { key: 'titrator-oil', name: 'Automatic Titrator', model: '916 Ti-Touch', manufacturer: 'Metrohm', category: 'Analytical', assetTag: 'OIL-ANL-02' });
  _scEquip(S, { key: 'lovibond', name: 'Lovibond Tintometer', model: 'PFXi-195', manufacturer: 'Lovibond', category: 'Optical', assetTag: 'OIL-ANL-03' });
  _scEquip(S, { key: 'kf-oil', name: 'Karl Fischer Titrator', model: '899 Coulometer', manufacturer: 'Metrohm', category: 'Analytical', assetTag: 'OIL-ANL-04' });

  // Fatty-acid profile as custom fields (% of total fat) + smoke point.
  // Antioxidants carry zeros so the blend Σ stays numeric.
  const fa = (oleic, linoleic, sat, smoke) => [
    { name: 'oleic', value: oleic, unit: '%' }, { name: 'linoleic', value: linoleic, unit: '%' },
    { name: 'saturated', value: sat, unit: '%' }, { name: 'smokepoint', value: smoke, unit: '°C' },
  ];

  const hosoCoa = _scDoc(S, 'COA', 'HOSO_CoA_lot-HO24-118.pdf', { lotNumber: 'HO24-118', receivedDate: _scDate(60) });
  const hoso = _scIng(S, {
    key: 'hoso', name: 'High-Oleic Sunflower Oil (refined)', cas: '8001-21-6', supplier: 'Bunge', grade: 'Food',
    state: 'Liquid', function: 'Base Oil', class: 'mixture', density: 0.915, cost: 1.85,
    notes: 'High-oleic, refined/bleached/deodorised. Primary base for frying stability.',
    custom: fa(83, 9, 8, 232), stockOnHand: 4200, stockUnit: 'kg', reorderThreshold: 1000, documents: [hosoCoa],
  });
  const evooCoa = _scDoc(S, 'COA', 'EVOO_CoA_lot-OL24-233.pdf', { lotNumber: 'OL24-233', receivedDate: _scDate(50) });
  const evoo = _scIng(S, {
    key: 'evoo', name: 'Extra Virgin Olive Oil', cas: '8001-25-0', supplier: 'Oleificio partner mill', grade: 'Food',
    state: 'Liquid', function: 'Base Oil', class: 'mixture', density: 0.916, cost: 6.20,
    notes: 'Cold-pressed, for flavor + monounsaturate contribution. Acidity ≤ 0.5%.',
    custom: fa(73, 10, 15, 190), stockOnHand: 1500, stockUnit: 'kg', reorderThreshold: 400, documents: [evooCoa],
  });
  const rapeseed = _scIng(S, {
    key: 'rapeseed', name: 'Refined Rapeseed Oil (low erucic)', cas: '8002-13-9', supplier: 'Cargill', grade: 'Food',
    state: 'Liquid', function: 'Base Oil', class: 'mixture', density: 0.914, cost: 1.25,
    notes: 'Low-erucic canola. Lowers cost and saturates.',
    custom: fa(61, 20, 7, 220), stockOnHand: 2000, stockUnit: 'kg', reorderThreshold: 500,
  });
  const tocopherol = _scIng(S, {
    key: 'tocopherol', name: 'Mixed Tocopherols (E306)', cas: '1406-66-2', supplier: 'DSM', grade: 'Food',
    state: 'Liquid', function: 'Antioxidant', class: 'mixture', density: 0.95, cost: 28.0,
    notes: 'Natural antioxidant, retards primary oxidation. Typical 0.02-0.05%.',
    custom: fa(0, 0, 0, 0), stockOnHand: 60, stockUnit: 'kg', reorderThreshold: 15,
  });
  const ascorbyl = _scIng(S, {
    key: 'ascorbyl', name: 'Ascorbyl Palmitate (E304)', cas: '137-66-6', supplier: 'DSM', grade: 'Food',
    state: 'Solid', function: 'Antioxidant', class: 'small-molecule', density: 1.0, mw: 414.5, cost: 42.0,
    notes: 'Oil-soluble vitamin-C ester, synergist with tocopherols.',
    custom: fa(0, 0, 0, 0), stockOnHand: 25, stockUnit: 'kg', reorderThreshold: 8,
  });

  const hosoLot = _scLot(S, { ingredientId: hoso, lotNumber: 'HO24-118', qtyReceived: 2000, qtyRemaining: 1240, unit: 'kg', supplier: 'Bunge', receivedDaysAgo: 60, expiryDate: _scAhead(300), unitCost: 1.85, coaDocId: hosoCoa.id, location: 'Tank farm A' });
  const evooLot = _scLot(S, { ingredientId: evoo, lotNumber: 'OL24-233', qtyReceived: 800, qtyRemaining: 540, unit: 'kg', supplier: 'Oleificio partner mill', receivedDaysAgo: 50, expiryDate: _scAhead(260), unitCost: 6.20, coaDocId: evooCoa.id, location: 'Tank farm B' });
  const rapeseedLot = _scLot(S, { ingredientId: rapeseed, lotNumber: 'RS24-451', qtyReceived: 1000, qtyRemaining: 760, unit: 'kg', supplier: 'Cargill', receivedDaysAgo: 40, expiryDate: _scAhead(280), unitCost: 1.25, location: 'Tank farm A' });

  const theo = [
    _scTheo(S, 'Oleic acid', "SUM(row.amount * ing.oleic) / SUM(row.amount)", '%', { desc: 'Monounsaturated oleic acid of the blend — Σ(wt% × ingredient oleic%).', spec: { min: 60 }, pinned: true }),
    _scTheo(S, 'Saturated fat', "SUM(row.amount * ing.saturated) / SUM(row.amount)", '%', { desc: 'Saturated fatty acids of the blend.', spec: { max: 15 }, pinned: true }),
    _scTheo(S, 'Linoleic acid', "SUM(row.amount * ing.linoleic) / SUM(row.amount)", '%', { desc: 'Polyunsaturated linoleic acid — the oxidation-prone fraction.' }),
    _scTheo(S, 'Cost / kg', "SUM(row.amount * ing.cost) / SUM(row.amount)", 'EUR/kg', { desc: 'Raw-material cost per kg of blend.', pinned: true }),
  ];

  const blend = _scFormula(S, {
    key: 'frying-blend', name: 'Premium Frying Blend', projectId: proj,
    family: 'Edible oil blend', application: 'Frying / cooking oil', regulatoryCategory: 'Food',
    type: 'Blend', tags: ['high-oleic', 'frying', 'EU'],
    description: 'High-oleic frying blend: sunflower base with olive for flavor and rapeseed to balance cost and saturates. Target oleic ≥ 60%, saturated ≤ 15%.',
    qsWater: hoso, qsRole: 'Base Oil',
    rows: [
      { ing: evoo, amount: 25, role: 'Base Oil' },
      { ing: rapeseed, amount: 5, role: 'Base Oil' },
      { ing: tocopherol, amount: 0.05, role: 'Antioxidant' },
      { ing: ascorbyl, amount: 0.03, role: 'Antioxidant' },
    ],
    steps: [
      'Charge HOSO and rapeseed to the blending tank at 25-30°C.',
      'Add EVOO; recirculate 15 min under nitrogen blanket.',
      'Dose tocopherols + ascorbyl palmitate premix; blend 10 min.',
      'Check peroxide value and acidity; fill under nitrogen.',
    ],
    theo,
  });

  const batch = _scBatch(S, {
    key: 'frying-blend-1', formulationId: blend, daysAgo: 220, targetQuantity: 1000, unit: 'kg',
    equipmentUsed: 'Oil Blending Tank', description: 'Production blend, 1 tonne', actualYield: 975,
    notes: 'Blended under N2. 975 kg recovered (~2.5% loss: tank heel + filter/line retention). Release PV 0.8 meq/kg, acidity 0.09%.',
    actual: [
      { ing: hoso, amount: 69.92, role: 'Base Oil' },
      { ing: evoo, amount: 24.6, role: 'Base Oil', devReason: 'lot-variation', devNote: 'EVOO lot OL24-233 dosed 24.6% — tank level trim.' },
      { ing: rapeseed, amount: 5.4, role: 'Base Oil' },
      { ing: tocopherol, amount: 0.05, role: 'Antioxidant' },
      { ing: ascorbyl, amount: 0.03, role: 'Antioxidant' },
    ],
  });
  _scConsume(S, { ingredientId: hoso, qty: 699, unit: 'kg', batchId: batch, lotId: hosoLot, daysAgo: 220 });
  _scConsume(S, { ingredientId: evoo, qty: 246, unit: 'kg', batchId: batch, lotId: evooLot, daysAgo: 220 });
  _scConsume(S, { ingredientId: rapeseed, qty: 54, unit: 'kg', batchId: batch, lotId: rapeseedLot, daysAgo: 220 });

  const samp = _scSample(S, { key: 'frying-blend-1-a', formulationId: blend, batchId: batch, daysAgo: 218, quantity: 1, unit: 'L', notes: 'Retained for 7-month oxidative-stability study (ambient).' });

  const tmpl = _scTemplate(S, {
    key: 'oil-qc', name: 'Edible Oil QC & Stability', description: 'Release + oxidative shelf-life panel for edible oil blends.',
    params: [
      { name: 'Peroxide Value', unit: 'meq O₂/kg', max: 10, method: 'AOCS Cd 8-53', equip: 'Automatic Titrator' },
      { name: 'Free Fatty Acids', unit: '% oleic', max: 0.30, method: 'AOCS Ca 5a-40', equip: 'Automatic Titrator' },
      { name: 'p-Anisidine Value', unit: '', max: 10, method: 'AOCS Cd 18-90', equip: 'Automatic Titrator' },
      { name: 'Oxidative Stability (OSI)', unit: 'h', min: 8, method: 'AOCS Cd 12b-92 (Rancimat, 110°C)', equip: 'Rancimat' },
      { name: 'Color (Lovibond red)', unit: 'R', max: 3.0, method: 'AOCS Cc 13j-97', equip: 'Lovibond Tintometer' },
      { name: 'Moisture', unit: '%', max: 0.10, method: 'Karl Fischer', equip: 'Karl Fischer Titrator' },
    ],
  });

  const series = [
    { d: 210, pv: 0.8, ffa: 0.04, pa: 1.2, osi: 14.0, col: 1.0, moi: 0.03 },
    { d: 180, pv: 1.5, ffa: 0.05, pa: 1.8, osi: 13.1, col: 1.0, moi: 0.03 },
    { d: 150, pv: 2.6, ffa: 0.06, pa: 2.5, osi: 12.0, col: 1.1, moi: 0.04 },
    { d: 120, pv: 4.0, ffa: 0.07, pa: 3.4, osi: 10.8, col: 1.1, moi: 0.04 },
    { d: 90,  pv: 5.8, ffa: 0.08, pa: 4.6, osi: 9.6,  col: 1.2, moi: 0.04 },
    { d: 60,  pv: 7.9, ffa: 0.09, pa: 6.0, osi: 8.5,  col: 1.2, moi: 0.05, note: 'Peroxide value climbing; OSI nearing the 8 h floor.' },
    { d: 30,  pv: 9.4, ffa: 0.11, pa: 7.5, osi: 7.6,  col: 1.3, moi: 0.05, note: 'OSI 7.6 h — below the 8 h shelf-life floor; PV 9.4 near the 10 limit. Shelf life ≈ 6 months at ambient.' },
  ];
  series.forEach((p, i) => _scReport(S, {
    key: 'oil-' + i, sampleId: samp, templateId: tmpl, daysAgo: p.d, reportName: 'Oil stability — ' + _scDate(p.d),
    instrument: 'Rancimat', lab: 'In-house QC', notes: p.note || '',
    meas: [
      { p: 'Peroxide Value', v: p.pv, unit: 'meq O₂/kg', max: 10 },
      { p: 'Free Fatty Acids', v: p.ffa, unit: '% oleic', max: 0.30 },
      { p: 'p-Anisidine Value', v: p.pa, max: 10 },
      { p: 'Oxidative Stability (OSI)', v: p.osi, unit: 'h', min: 8 },
      { p: 'Color (Lovibond red)', v: p.col, unit: 'R', max: 3.0 },
      { p: 'Moisture', v: p.moi, unit: '%', max: 0.10 },
    ],
  }));

  _scAudit(S, 'create', 'formulation', blend, 'Created Premium Frying Blend', 220);
  _scAudit(S, 'update', 'formulation', blend, 'Pinned oleic / saturated / cost; oxidative-stability series logged', 25);
}

// Prefix every internal id (and every cross-reference to it) so this pack is
// self-contained and can't collide with Showcase. Without it the shared _scN
// ids (lotid-001…, mov-…) and shared ingredient keys (ing-tocopherol) that
// Showcase also uses are skipped as duplicate-id when oils loads on top of it —
// silently repointing a movement at a Showcase lot (the exact trap the additive
// loader's header warns about). Theoretical-param cross-refs are by NAME and
// equipment is referenced by NAME, so both are unaffected.
function _oilsNamespaceIds(ds) {
  const PFX = 'oilz-';
  const COLLS = ['projects', 'ingredients', 'formulations', 'batches', 'samples', 'testResults', 'templates', 'parameters', 'equipment', 'lots', 'stockMovements', 'auditLog'];
  const map = {};
  const claim = o => { if (o && typeof o.id === 'string' && !map[o.id]) map[o.id] = PFX + o.id; };
  COLLS.forEach(c => (ds[c] || []).forEach(claim));
  (ds.ingredients || []).forEach(i => (i.documents || []).forEach(claim));       // embedded COA/SDS docs
  (ds.formulations || []).forEach(f => (f.theoreticalParameters || []).forEach(claim));
  const RX = v => (typeof v === 'string' && map[v]) ? map[v] : v;
  const REFS = ['id', 'projectId', 'ingredientId', 'formulationId', 'batchId', 'parentBatchId', 'sampleId', 'templateId', 'lotId', 'coaDocId', 'equipmentId', 'entityId'];
  const fix = o => { if (o && typeof o === 'object') REFS.forEach(f => { if (f in o) o[f] = RX(o[f]); }); };
  COLLS.forEach(c => (ds[c] || []).forEach(r => {
    fix(r);
    (r.documents || []).forEach(fix);
    (r.composition || []).forEach(fix);
    (r.actualComposition || []).forEach(fix);
    (r.theoreticalParameters || []).forEach(fix);
    (r.measurements || []).forEach(fix);
    (r.actualVariants || []).forEach(v => { fix(v); (v.composition || []).forEach(fix); });
  }));
  return ds;
}
function buildOilsDemo() {
  const S = _scNew();
  _scOils(S);
  S.ingredients.forEach(i => { if (i.cost) i.cost.currency = 'EUR'; });
  S.formulations.forEach(f => { f.costCurrency = 'EUR'; });
  return _oilsNamespaceIds({
    version: (typeof db !== 'undefined' && db.version) || 1,
    projects: S.projects, ingredients: S.ingredients, formulations: S.formulations,
    batches: S.batches, samples: S.samples, testResults: S.testResults,
    templates: S.templates, parameters: S.parameters, equipment: S.equipment,
    lots: S.lots, stockMovements: S.stockMovements, auditLog: S.auditLog,
  });
}
async function loadOilsDemoAdditive(_confirmed) {
  const big = buildOilsDemo();
  const counts = {
    ingredients: big.ingredients.length, formulations: big.formulations.length,
    batches: big.batches.length, lots: big.lots.length, testResults: big.testResults.length,
  };
  if (!_confirmed) {
    confirmDataAction({
      title: 'Add Edible Oils demo',
      message: `Adds one project: ${counts.ingredients} oils & additives · ${counts.formulations} blend formula · `
        + `${counts.batches} batch · ${counts.lots} lots · ${counts.testResults} stability reports.\n\n`
        + 'Your existing data is kept, untouched — nothing is replaced. "Remove demo data" (Settings → Data) takes it back out again.'
        + ((typeof bulkReplaceHitsCloud === 'function' && bulkReplaceHitsCloud())
            ? '\n\nNote: this is a Pro cloud workspace — the added records sync to your other devices and any members.'
            : ''),
      confirmLabel: 'Add demo data',
      onConfirm: () => loadOilsDemoAdditive(true),
    });
    return;
  }
  try {
    const res = await loadDemoAdditive({
      key: 'oils', label: 'Edible Oils demo',
      fetchDataset: async () => big,
      collections: OILS_COLLECTIONS,
      namespace: 'OIL',
    });
    if (!res) return;   // already loaded — loadDemoAdditive already toasted
    counts.ingredients = (res.raw.ingredients || []).length;   // reused by name not counted (54h)
    const bootBit = res.boot && (res.boot.methodsCreated || res.boot.equipmentCreated)
      ? `\n  • ${res.boot.methodsCreated} Test Methods + ${res.boot.equipmentCreated} Equipment (library bootstrap)` : '';
    toast(`Added Edible Oils demo:\n  • ${counts.ingredients} ingredients\n  • ${counts.formulations} formula\n  • ${counts.batches} batch\n  • ${counts.lots} lots\n  • ${counts.testResults} stability reports${bootBit}${_demoSkippedNote(res)}`);
    if (typeof navigate === 'function') navigate('dashboard');
  } catch (e) {
    toast('Failed to add Edible Oils demo: ' + (e?.message || e));
    console.error(e);
  }
}
