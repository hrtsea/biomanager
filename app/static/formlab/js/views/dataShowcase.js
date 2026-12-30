// ============================================================
// SHOWCASE DEMO — curated multi-industry flagship dataset
// ============================================================
// Three polished projects — Architectural Coatings, Cosmetic Skincare,
// and Food & Beverage — each lighting up EVERY major TTLab feature
// so a prospect can open one account and see the whole product:
//
//   • real ingredient chemistry (CAS, density, GHS safety, per-
//     jurisdiction regulatory status, cost)
//   • inventory LOTS with COA/SDS documents + an expiring lot
//   • nested sub-formulas (mill base / premix)
//   • THEORETICAL PARAMETERS incl. cross-references (e.g.
//     [Pigment loading] / [Binder]) and pinned summary chips
//   • batches with as-prepared ACTUAL composition + deviation flags
//   • multi-level batch LINEAGE (mix → drawdown → weathering)
//   • sample-level composition overrides
//   • time-series STABILITY test reports against spec'd panels
//     (with a planted drift + a planted out-of-spec point)
//   • equipment library
//
// Unlike the Large DOE / Stress demos (scale & breadth), this set is
// CURATED for depth and realism. Programmatic so IDs cross-reference
// cleanly and compositions mass-balance to 100 wt%. Deterministic
// (fixed anchor date, no RNG) so the dataset is identical every load.
// Applied via applyDataset() — see loadShowcaseDemoConfirmed().
//
// Schema notes (verified against js/db.js create* + the bundled JSON
// demos): cross-refs always point at a target's `id`; documents live
// on `ingredient.documents[]` and a lot links its COA via `coaDocId`;
// lot `qtyRemaining` is hardcoded here (no ledger recompute on a static
// load); exactly one sample variant carries `isCanonical: true`.

// Fixed "today" so every load is identical and dates read sensibly.
const _SC_ANCHOR = Date.parse('2026-06-09T12:00:00Z');
const _SC_DAY = 86400000;
function _scIso(daysAgo)  { return new Date(_SC_ANCHOR - (daysAgo || 0) * _SC_DAY).toISOString(); }
function _scDate(daysAgo) { return _scIso(daysAgo).slice(0, 10); }            // YYYY-MM-DD
function _scAhead(days)   { return _scDate(-(days || 0)); }                   // future date

// ---- builder state + tiny helpers ----
function _scNew() {
  return {
    seq: {},
    projects: [], ingredients: [], formulations: [], batches: [],
    samples: [], testResults: [], templates: [], parameters: [],
    equipment: [], lots: [], stockMovements: [], auditLog: [],
  };
}
function _scN(S, prefix) { S.seq[prefix] = (S.seq[prefix] || 0) + 1; return prefix + '-' + String(S.seq[prefix]).padStart(3, '0'); }
// A record's visible ID uses the app's own scheme (genUid: FORM-0001, SAMP-0001,
// TEST-0001, 4 digits), so a formula or batch created on top of the demo
// continues its sequence (FORM-0016, BATCH-0020) instead of reading as a second
// scheme (FRM-001 next to FORM-0001). Internal ids keep _scN's 3-digit form:
// they hold across releases only while the build order does, and a changed id
// would re-create records (loadDemoAdditive matches lots by lot number for that).
function _scUid(S, prefix) { S.seq['uid:' + prefix] = (S.seq['uid:' + prefix] || 0) + 1; return prefix + '-' + String(S.seq['uid:' + prefix]).padStart(4, '0'); }
function _scRound(n, dp) { const f = Math.pow(10, dp == null ? 3 : dp); return Math.round(n * f) / f; }

// Ingredient — pass a compact spec, get back the id (and push the full record).
// Commodity materials (water, glycerin, citric acid…) appear in several industry
// packs, each with its own supplier/grade record. Their NAMES must still differ:
// four ingredients called "Water (DI)" make every list, picker and AI answer
// ambiguous, and an AI correlation over the most-used ingredients paired water
// with water (2026-09-17). The first pack keeps the plain name; later packs
// suffix theirs with the line they serve. test/showcase.test.js pins uniqueness.
// The rest of a food ingredient's label nutrients per 100 g, so the Label tab has every line (62f; the first shake had
// only protein, carb, fat and sugar: sodium read 0 with salt in the list). Zero unless given. sodium, cholesterol,
// calcium, iron, potassium in mg; vit_d in mcg; the rest in g.
function _scFoodMore(v) {
  v = v || {};
  const g = (name, unit) => ({ name, value: v[name] || 0, unit });
  return [g('sat_fat', 'g/100g'), g('trans_fat', 'g/100g'), g('cholesterol', 'mg/100g'), g('sodium', 'mg/100g'), g('fiber', 'g/100g'), g('added_sugar', 'g/100g'),
    g('vit_d', 'mcg/100g'), g('calcium', 'mg/100g'), g('iron', 'mg/100g'), g('potassium', 'mg/100g')];
}
function _scIng(S, o) {
  const id = 'ing-' + o.key;
  const ing = {
    id, uid: _scUid(S, 'ING'), createdAt: _scIso(180), updatedAt: _scIso(20),
    name: o.name, cas: o.cas || '', supplier: o.supplier || '', grade: o.grade || '',
    density: o.density != null ? String(o.density) : '', densityUnit: 'g/mL',
    mw: o.mw != null ? String(o.mw) : '', smiles: o.smiles || '',
    state: o.state || 'Liquid', storage: o.storage || '', function: o.function || '',
    ingredientClass: o.class || 'small-molecule',
    cost: o.cost != null ? { value: o.cost, currency: 'USD', unit: 'kg', source: 'manual', updatedAt: _scIso(30) } : null,
    customFields: o.custom || [],
    ...(Array.isArray(o.allergens) && o.allergens.length ? { allergens: o.allergens.slice() } : {}),   // the app's allergen chips (the Label tab's Contains line reads these)
    notes: o.notes || '',
  };
  if (o.safety)            ing.safety = o.safety;
  if (o.regulatory)        ing.regulatory = o.regulatory;
  if (o.polymerDetails)    ing.polymerDetails = o.polymerDetails;
  if (o.pigmentDetails)    ing.pigmentDetails = o.pigmentDetails;
  if (o.surfactantDetails) ing.surfactantDetails = o.surfactantDetails;
  if (o.extractDetails)    ing.extractDetails = o.extractDetails;
  if (o.taxon)             ing.taxon = o.taxon;
  if (o.sequence)        { ing.sequence = o.sequence; if (o.sequenceDetails) ing.sequenceDetails = o.sequenceDetails; }
  if (o.documents)         ing.documents = o.documents;
  if (o.stockOnHand != null)      { ing.stockOnHand = o.stockOnHand; ing.stockUnit = o.stockUnit || 'kg'; }
  if (o.reorderThreshold != null)   ing.reorderThreshold = o.reorderThreshold;
  // Nominal % active for a technical/impure raw material. Drives the purity
  // gross-up in the batch weigh-out (correctAmountForPurity) — a composition
  // amount is the ACTIVE target, so <100 grosses the weighed amount up.
  if (o.purity != null)             ing.purity = o.purity;
  // General glass-transition (°C) — any class, not just polymers. Feeds the
  // Fox blend-Tg prediction on the formula card.
  if (o.tg != null)                 ing.tg = o.tg;
  // Reactive groups as the datasheet quotes them (js/reactive.js): EEW, AHEW, NCO %, MW × groups …
  if (o.reactiveGroups)             ing.reactiveGroups = o.reactiveGroups;
  S.ingredients.push(ing);
  return id;
}

// GHS safety shorthand → the canonical `safety` object.
function _scSafety(pictograms, signalWord, hCodes, pCodes) {
  const HD = {
    H225: 'Highly flammable liquid and vapour', H226: 'Flammable liquid and vapour',
    H302: 'Harmful if swallowed', H314: 'Causes severe skin burns and eye damage',
    H315: 'Causes skin irritation', H317: 'May cause an allergic skin reaction',
    H318: 'Causes serious eye damage', H319: 'Causes serious eye irritation',
    H400: 'Very toxic to aquatic life', H410: 'Very toxic to aquatic life with long lasting effects',
    H412: 'Harmful to aquatic life with long lasting effects',
    H335: 'May cause respiratory irritation', H290: 'May be corrosive to metals',
  };
  const hd = {}; (hCodes || []).forEach(c => { if (HD[c]) hd[c] = HD[c]; });
  return {
    pictograms: pictograms || [], signalWord: signalWord || '',
    hazardStatements: hCodes || [], hazardDescriptions: hd,
    precautionaryStatements: pCodes || [], source: 'manual', updatedAt: _scIso(40),
  };
}
// Regulatory shorthand → array of {jurisdiction,status,...}. Pass pairs [['REACH','listed'],...].
function _scReg(pairs, note) {
  return (pairs || []).map(([jurisdiction, status]) => ({
    jurisdiction, status, note: note || '', source: 'manual', checkedDate: _scDate(45),
  }));
}
// Document on an ingredient (SDS/PDS/COA). Returns the doc object (caller embeds + may ref its id).
function _scDoc(S, docType, filename, extra) {
  return Object.assign({
    id: _scN(S, 'DOC').toLowerCase(), docType, filename,
    size: 180000 + Math.round(filename.length * 137), type: 'application/pdf',
    source: 'upload', uploadedAt: _scIso(60),
  }, extra || {});
}
// Lot. qtyRemaining is explicit (static load — no ledger recompute).
function _scLot(S, o) {
  const lot = {
    id: _scN(S, 'LOTID').toLowerCase(), uid: _scUid(S, 'LOT'),
    ingredientId: o.ingredientId, lotNumber: o.lotNumber,
    receivedDate: _scIso(o.receivedDaysAgo || 30),
    qtyReceived: o.qtyReceived, qtyRemaining: o.qtyRemaining != null ? o.qtyRemaining : o.qtyReceived,
    unit: o.unit || 'kg', supplier: o.supplier || '',
    expiryDate: o.expiryDate || null, coaDocId: o.coaDocId || null,
    status: o.status || 'active', unitCost: o.unitCost != null ? o.unitCost : null,
    location: o.location || null, createdAt: _scIso(o.receivedDaysAgo || 30), updatedAt: _scIso(5),
  };
  // On-hold / QC-blocked lot (demo the recall workflow): reason + when.
  if (o.holdReason) { lot.holdReason = o.holdReason; lot.holdAt = _scIso(o.holdDaysAgo || 3); }
  S.lots.push(lot);
  return lot.id;
}
// Finished-goods consumption movement: a batch drew `qty` of an ingredient from a
// specific lot (reason 'batch', negative delta) — lights up lots-used traceability,
// actual consumed-lot COGS, and the recall report's upstream section.
function _scConsume(S, o) {
  S.stockMovements.push({
    id: _scN(S, 'MOV').toLowerCase(),
    ingredientId: o.ingredientId, delta: -Math.abs(o.qty), unit: o.unit || 'kg',
    reason: 'batch', batchId: o.batchId, sampleId: null, lotId: o.lotId || null,
    note: '', actor: 'Demo User', at: _scIso(o.daysAgo || 30), updatedAt: _scIso(o.daysAgo || 30),
  });
}
// Project.
function _scProject(S, o) {
  const id = 'proj-' + o.key;
  S.projects.push({
    id, uid: _scUid(S, 'PROJ'), name: o.name, status: o.status || 'Active',
    lead: o.lead || 'Demo User', startDate: o.startDate || _scDate(160), endDate: '',
    description: o.description || '', notes: o.notes || '',
    createdAt: _scIso(160), updatedAt: _scIso(10),
  });
  return id;
}
// Formulation. rows: [{ing|sub, amount?, role}]. When `qsWater` is an ing id,
// that row's amount is auto-set to make the composition sum to 100.
function _scFormula(S, o) {
  const id = 'form-' + o.key;
  let rows = (o.rows || []).map(r => ({
    [r.sub ? 'formulationId' : 'ingredientId']: r.sub || r.ing,
    amount: r.amount, unit: r.unit || 'wt%', role: r.role || '',
  }));
  if (o.qsWater) {
    const others = rows.reduce((a, r) => a + (parseFloat(r.amount) || 0), 0);
    rows.unshift({ ingredientId: o.qsWater, amount: _scRound(100 - others, 3), unit: 'wt%', role: o.qsRole || 'Solvent / q.s.' });
  }
  S.formulations.push({
    id, uid: _scUid(S, 'FORM'), name: o.name, version: o.version || '1.0',
    type: o.type || '', status: o.status || 'Approved', projectId: o.projectId,
    description: o.description || '',
    family: o.family || '', application: o.application || '', owner: o.owner || 'Demo User',
    regulatoryCategory: o.regulatoryCategory || '', tags: o.tags || [],
    costBasisUnit: 'kg', costCurrency: 'USD',
    composition: rows, steps: (o.steps || []).map(s => ({ description: s })),
    theoreticalParameters: o.theo || [], customFields: o.custom || [],
    ...(o.reactiveTargets ? { reactiveTargets: o.reactiveTargets } : {}),
    createdAt: _scIso(150), updatedAt: _scIso(8),
  });
  return id;
}
// Theoretical parameter spec → record (id auto). spec {min,max} optional; pinned optional.
function _scTheo(S, name, formula, unit, opts) {
  opts = opts || {};
  return { id: _scN(S, 'TP').toLowerCase(), name, formula, unit: unit || '', description: opts.desc || '', spec: opts.spec || null, pinned: !!opts.pinned };
}
// Batch. actual: rows like formula rows but may carry devReason/devNote.
function _scBatch(S, o) {
  const id = 'batch-' + o.key;
  const b = {
    id, uid: _scUid(S, 'BATCH'), formulationId: o.formulationId,
    status: o.status || 'Completed', preparedDate: _scDate(o.daysAgo || 30),
    preparedBy: o.preparedBy || 'Demo User', targetQuantity: o.targetQuantity || 1000,
    unit: o.unit || 'g', description: o.description || '', notes: o.notes || '',
    equipmentUsed: o.equipmentUsed || '',
    parentBatchId: o.parentBatchId || null, process: o.process || null,
    createdAt: _scIso(o.daysAgo || 30), updatedAt: _scIso(o.daysAgo || 30),
  };
  if (o.actualYield != null) b.actualYield = o.actualYield;   // Completed + a yield → stock counts the REAL amount made, not the target
  if (o.unitMass) b.unitMass = o.unitMass;   // per-count-unit mass (tablet/capsule) → enables cost/yield
  if (o.location) b.location = o.location;    // finished-goods storage location
  if (Array.isArray(o.stockLedger) && o.stockLedger.length) b.stockLedger = o.stockLedger;   // FG drawdown (shipments/adjustments)
  if (o.actual) {
    b.actualComposition = o.actual.map(r => Object.assign({
      [r.sub ? 'formulationId' : 'ingredientId']: r.sub || r.ing,
      amount: r.amount, unit: r.unit || 'wt%', role: r.role || '',
    }, r.devReason ? { devReason: r.devReason, devNote: r.devNote || '' } : {}));
  }
  S.batches.push(b);
  return id;
}
// Sample. variant: optional [{name, rows, note}] → actualVariants (first is canonical).
function _scSample(S, o) {
  const id = 'samp-' + o.key;
  const s = {
    id, uid: _scUid(S, 'SAMP'), formulationId: o.formulationId, batchId: o.batchId || '',
    status: o.status || 'Completed', preparedDate: _scDate(o.daysAgo || 28),
    preparedBy: o.preparedBy || 'Demo User', quantity: o.quantity || 100, unit: o.unit || 'g',
    storageLocation: o.storageLocation || '', notes: o.notes || '', actualVariants: [],
    createdAt: _scIso(o.daysAgo || 28), updatedAt: _scIso(o.daysAgo || 28),
  };
  if (o.variant) {
    s.actualVariants = [{
      id: _scN(S, 'VAR').toLowerCase(), name: o.variant.name, isCanonical: true,
      notes: o.variant.note || '', _autoSeeded: false, createdAt: _scIso(o.daysAgo || 28),
      composition: o.variant.rows.map(r => Object.assign({
        [r.sub ? 'formulationId' : 'ingredientId']: r.sub || r.ing,
        amount: r.amount, unit: r.unit || 'wt%', role: r.role || '',
      }, r.devReason ? { devReason: r.devReason, devNote: r.devNote || '' } : {})),
    }];
  }
  S.samples.push(s);
  return id;
}
// Template (test panel). params: [{name, unit, type?, min?, max?, required?}].
// Which instrument each demo parameter is measured on. A QC panel spans several
// instruments (viscosity on a viscometer, Tg on a DSC), so declaring it per
// PARAMETER lets a Test Report derive real per-measurement attribution
// (_trMeasInstrument in js/views/testing.js) instead of pinning every row to the
// report-level default. Names match the equipment this showcase creates, so they
// resolve to live records. A panel row can override with `equip:`; a parameter
// with no sensible instrument is deliberately absent rather than mismapped.
const _SC_PARAM_EQUIP = {
  'pH':                         'pH Meter',
  'Viscosity':                  'Brookfield Viscometer',
  'Viscosity (KU)':             'Krebs Viscometer',
  'Brix':                       'Digital Refractometer',
  'Contrast ratio':             'Opacity Meter',
  'Gloss (60°)':                '60° Glossmeter',
  'Scrub resistance':           'Scrub Abrasion Tester',
  'Peel (180°, paper)':         'Peel/Tack Tester',
  'Loop tack':                  'Peel/Tack Tester',
  'Shear (hold)':               'Peel/Tack Tester',
  'Glass transition (Tg, DSC)': 'Differential Scanning Calorimeter (DSC)',
  'Niacinamide assay':          'HPLC (assay)',
  'API assay':                  'HPLC (assay)',
  'Protein assay':              'Kjeldahl Protein Analyzer',
  'Hardness':                   'Tablet Hardness Tester',
  'Dissolution (30 min)':       'Dissolution Apparatus II',
  'Foam height (Ross–Miles)':   'Ross–Miles Foam Column',
  'Active matter':              'Automatic Titrator',
  'Microbial (TVC)':            'Microbiological Incubator',
  'Aerobic plate count':        'Microbiological Incubator',
  'Solids (NV)':                'Convection Oven',
  'Density':                    'Density Cup (ASTM D1475)',
  'Friability':                 'Friability Tester',
  'Disintegration':             'Disintegration Tester',
  'Shore D hardness':           'Shore D Durometer',
  'Pot life (100 g, 23 °C)':    'Gel Timer',
  'Taber abrasion (CS-17)':     'Taber Abraser',
};

function _scTemplate(S, o) {
  const id = 'tmpl-' + o.key;
  S.templates.push({
    id, uid: _scUid(S, 'TMPL'), name: o.name, description: o.description || '',
    parameters: o.params.map(p => {
      const ac = {};
      if (p.min != null) ac.min = p.min;
      if (p.max != null) ac.max = p.max;
      // `spec: { raw, ac }` sets a graded row's spec (">= Good"); min / max are numeric.
      const specRaw = p.spec ? p.spec.raw : p.min != null && p.max != null ? `${p.min}..${p.max}` : p.min != null ? `>=${p.min}` : p.max != null ? `<=${p.max}` : '';
      return {
        name: p.name, parameter: p.name, unit: p.unit || '', type: p.type || 'scalar',
        ...(p.scaleKey ? { scaleKey: p.scaleKey } : {}),
        valueType: p.type === 'categorical' || p.type === 'ordinal' ? 'Text' : 'Numerical',
        specRaw, acceptanceCriteria: p.spec ? Object.assign({}, p.spec.ac) : (p.min != null || p.max != null) ? ac : null,
        method: p.method || '', required: p.required !== false,
        equipment: p.equip || _SC_PARAM_EQUIP[p.name] || '',
      };
    }),
    // Panel-wide run conditions (see the panel editor's "Run conditions"),
    // declared once for every parameter the panel measures.
    ...(Array.isArray(o.conditions) ? { conditions: o.conditions } : {}),
    createdAt: _scIso(150), updatedAt: _scIso(150),
  });
  return id;
}
// Test report. meas: [{p, v, unit?, min?, max?, method?, inst?, instId?}].
// `inst`/`instId` set a per-MEASUREMENT instrument override (the 'row' source in
// _trMeasInstrument). Use it when the point of the data is WHICH unit produced
// the reading — Instrument Drift ignores anything attributed only to the
// report-level default, so a run default would make such a series invisible.
// `control: true` marks the report as a control sample (a reference material
// re-measured over time), which is the trustworthy basis for drift analysis.
function _scReport(S, o) {
  const id = 'tr-' + o.key;
  // A reading takes its panel row's type (14c): written without one, a text
  // result ("Clear, pale yellow") read as a number — no type means scalar.
  const _rows = ((S.templates.find(t => t.id === o.templateId) || {}).parameters) || [];
  const _rowType = name => { const r = _rows.find(x => x.name === name); return r && r.type !== 'scalar' ? r.type : ''; };
  S.testResults.push({
    id, uid: _scUid(S, 'TEST'), sampleId: o.sampleId, templateId: o.templateId || '',
    testDate: _scDate(o.daysAgo || 20), reportName: o.reportName || '', performedBy: o.performedBy || 'Demo User',
    lab: o.lab || 'In-house QC', instrument: o.instrument || '', notes: o.notes || '',
    controlSample: !!o.control, attachmentIds: [],
    measurements: o.meas.map(m => Object.assign({
      parameter: m.p, value: String(m.v), unit: m.unit || '', method: m.method || '',
    }, m.scale ? { type: 'ordinal', valueType: 'Numerical', scale: m.scale.slice(), scaleKey: m.scaleKey }
       : _rowType(m.p) === 'categorical' ? { type: 'categorical', valueType: 'Categorical' } : {},
       m.inst ? { instrument: m.inst } : {}, m.instId ? { equipmentId: m.instId } : {},
       (m.min != null || m.max != null) ? { acceptanceCriteria: Object.assign({ type: 'scalar' }, m.min != null ? { min: m.min } : {}, m.max != null ? { max: m.max } : {}) } : {},
       // Report-level run conditions (e.g. storage temp/RH) copied onto every
       // measurement, so a stability series can be split by storage condition.
       o.conditions ? { conditions: Object.assign({}, o.conditions) } : {}, m.conditions ? { conditions: Object.assign({}, o.conditions || {}, m.conditions) } : {})),
    createdAt: _scIso(o.daysAgo || 20), updatedAt: _scIso(o.daysAgo || 20),
  });
  return id;
}
// cal (22s): { every: months, log: [[daysAgo, result, by, notes?, certRef?], …] } — the
// calibration interval and history (js/equipment-calibration.js), dated from the anchor.
// The story, seen from a real today after the anchor: most units OK into 2027, the pH meters'
// 6-month cycles coming due, bench 3 overdue (its note says so), the titrator failed and Out
// of service, the incubator never calibrated.
function _scEquip(S, o) {
  const cal = o.cal || null;
  S.equipment.push({
    id: 'eqp-' + o.key, uid: _scUid(S, 'EQP'), name: o.name, model: o.model || '',
    serial: o.serial || '', manufacturer: o.manufacturer || '', location: o.location || 'Lab',
    owner: o.owner || '', category: o.category || '', assetTag: o.assetTag || '',
    status: o.status || 'In service', notes: o.notes || '', attachmentIds: [],
    ...(cal ? {
      calIntervalMonths: cal.every || null,
      calibrations: (cal.log || []).map(([ago, result, by, notes, cert], i) => Object.assign(
        { id: 'cal-' + o.key + '-' + (i + 1), date: _scDate(ago), by: by || 'Demo User', result: result || 'pass',
          nextDue: result === 'fail' ? '' : (cal.every && typeof _eqCalAddMonths === 'function' ? _eqCalAddMonths(_scDate(ago), cal.every) : ''),
          loggedAt: _scIso(ago), loggedBy: 'Demo User' },
        notes ? { notes } : {}, cert ? { certificateRef: cert } : {})),
    } : {}),
    createdAt: _scIso(200), updatedAt: _scIso(30),
  });
  return 'eqp-' + o.key;
}
function _scAudit(S, action, entity, entityId, detail, daysAgo) {
  // Field names must match what the Activity view (audit.js) reads: ts /
  // entityType / summary (NOT at / entity / detail — those rendered as blank "—").
  S.auditLog.push({ id: _scN(S, 'AUD').toLowerCase(), action, entityType: entity, entityId, summary: detail || '', actor: 'Demo User', ts: _scIso(daysAgo == null ? 5 : daysAgo) });
}

// ============================================================
// PROJECT 1 — Architectural Coatings (interior latex paint)
// ============================================================
function _scPaint(S) {
  const proj = _scProject(S, {
    key: 'paint', name: 'Architectural Coatings — Interior Matte',
    lead: 'Dana Okafor', startDate: _scDate(160),
    description: 'Low-VOC interior matte wall paint line: a premium white, a value tier, and a tinted variant. Tracks PVC, pigment-to-binder ratio, opacity and scrub stability across batches.',
  });

  // ---- Equipment ----
  _scEquip(S, { key: 'cowles', name: 'Cowles Disperser', model: 'HV-5 (5 HP, VFD)', manufacturer: 'Hockmeyer', category: 'Mixing & dispersion', assetTag: 'PNT-MIX-01' });
  _scEquip(S, { key: 'kreb', name: 'Krebs Viscometer', model: 'KU-3', manufacturer: 'Brookfield', category: 'Rheology', assetTag: 'PNT-VIS-01', cal: { every: 12, log: [[430, 'pass', 'Precision Cal Services', '', 'PCS-24-1182'], [65, 'pass', 'Precision Cal Services', 'Checked at 72 / 95 / 116 KU with certified standards; all within ±1 KU.', 'PCS-26-0417']] } });
  _scEquip(S, { key: 'opac', name: 'Opacity Meter', model: 'BYK-Gardner spectro-guide', manufacturer: 'BYK', category: 'Optical', assetTag: 'PNT-OPT-01', cal: { every: 12, log: [[120, 'pass', 'BYK Service', 'White / black tile check; contrast ratio within ±0.2%.', 'BYK-26-3390']] } });
  _scEquip(S, { key: 'gloss', name: '60° Glossmeter', model: 'micro-TRI-gloss', manufacturer: 'BYK', category: 'Optical', assetTag: 'PNT-OPT-02', cal: { every: 12, log: [[200, 'pass', 'BYK Service', 'Reference tile 93.5 GU read 93.4.', 'BYK-25-7741']] } });
  _scEquip(S, { key: 'scrub', name: 'Scrub Abrasion Tester', model: 'D10V', manufacturer: 'Gardco', category: 'Mechanical', assetTag: 'PNT-MEC-01' });
  _scEquip(S, { key: 'denscup', name: 'Density Cup (ASTM D1475)', model: '83.4 mL weight-per-gallon cup', manufacturer: 'Gardco', category: 'Analytical', assetTag: 'PNT-ANL-01', cal: { every: 12, log: [[90, 'pass', 'Demo User', 'Volume verified with DI water at 25 °C: 83.21 mL.']] } });
  _scEquip(S, { key: 'quv', name: 'QUV Accelerated Weathering', model: 'QUV/spray', manufacturer: 'Q-Lab', category: 'Weathering', assetTag: 'PNT-WTH-01', cal: { every: 12, log: [[150, 'pass', 'Q-Lab Service', 'Irradiance sensors recalibrated (UVA-340, 0.89 W/m²).', 'QL-26-0215']] } });

  // ---- Ingredients (with GHS, regulatory, lots, docs) ----
  const tio2Coa = _scDoc(S, 'COA', 'TiO2_R-706_CoA_lot-A47.pdf', { lotNumber: 'R706-A47', receivedDate: _scDate(170) });
  const tio2Sds = _scDoc(S, 'SDS', 'TiO2_R-706_SDS.pdf', { version: '4.2', effectiveDate: _scDate(300), expiryDate: _scAhead(430) });
  const tio2 = _scIng(S, {
    key: 'tio2', name: 'Titanium Dioxide (rutile, R-706)', cas: '13463-67-7', supplier: 'Chemours',
    grade: 'Coatings', state: 'Solid', function: 'Pigment|Opacifier', class: 'pigment',
    density: 4.10, storage: 'Dry, ambient', cost: 3.85,
    pigmentDetails: { colorIndex: 'PW 6', hex: '#FFFFFF', particleSize: 0.28, oilAbsorption: 18, lightfastness: 8 },
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'listed'], ['DSL', 'listed']]),
    custom: [{ name: 'solids', value: 100, unit: '%' }],
    stockOnHand: 52, stockUnit: 'kg', reorderThreshold: 60,
    documents: [tio2Coa, tio2Sds],
  });
  const caco3 = _scIng(S, {
    key: 'caco3', name: 'Calcium Carbonate (ground, 3µm)', cas: '471-34-1', supplier: 'Imerys',
    grade: 'Coatings', state: 'Solid', function: 'Pigment|Filler', class: 'pigment',
    density: 2.71, cost: 0.22, pigmentDetails: { colorIndex: 'PW 18', hex: '#FAFAFA', particleSize: 3.0, oilAbsorption: 14, lightfastness: 8 },
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'exempt']]),
    custom: [{ name: 'solids', value: 100, unit: '%' }], stockOnHand: 310, stockUnit: 'kg', reorderThreshold: 100,
  });
  const binderPds = _scDoc(S, 'PDS', 'Rhoplex_acrylic_binder_PDS.pdf', { version: '2.0' });
  const binder = _scIng(S, {
    key: 'binder', name: 'Acrylic Latex Binder (50% NV)', cas: '9003-01-4', supplier: 'Dow',
    grade: 'Coatings', state: 'Liquid', function: 'Film Former|Binder', class: 'polymer',
    density: 1.06, cost: 2.40,
    polymerDetails: { mn: 50000, mw: 150000, pdi: 3.0, tg: 12, backbone: 'Styrene-acrylic', monomerRatio: '~50:50 styrene:butyl acrylate' },
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 50, unit: '%' }], stockOnHand: 88, stockUnit: 'kg', reorderThreshold: 50,
    documents: [binderPds],
  });
  const hec = _scIng(S, {
    key: 'hec', name: 'Hydroxyethyl Cellulose (thickener)', cas: '9004-62-0', supplier: 'Ashland',
    grade: 'Coatings', state: 'Solid', function: 'Rheology Modifier', class: 'polymer',
    density: 1.0, cost: 6.80, polymerDetails: { backbone: 'Cellulose ether', mw: 720000 },
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'exempt']]),
    custom: [{ name: 'solids', value: 100, unit: '%' }], stockOnHand: 12, stockUnit: 'kg', reorderThreshold: 8,
  });
  const disp = _scIng(S, {
    key: 'disp', name: 'Sodium Polyacrylate Dispersant', cas: '9003-04-7', supplier: 'BASF',
    grade: 'Coatings', state: 'Liquid', function: 'Dispersant', class: 'surfactant',
    density: 1.20, cost: 2.10, surfactantDetails: { hlb: 12, charge: 'Anionic' },
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 40, unit: '%' }], stockOnHand: 26, stockUnit: 'kg', reorderThreshold: 15,
  });
  const coal = _scIng(S, {
    key: 'coal', name: 'Coalescent (Texanol)', cas: '25265-77-4', supplier: 'Eastman',
    grade: 'Coatings', state: 'Liquid', function: 'Coalescing Aid', class: 'small-molecule',
    density: 0.95, mw: 216.3, cost: 3.10, tg: -60,
    notes: 'Transient plasticizer: temporarily depresses the wet-film Tg so the latex coalesces at ambient, then flashes off. Its low Tg (-60 °C) is a non-polymer example that feeds the Fox blend-Tg prediction — the dry film Tg rises back toward the binder Tg once the coalescent leaves.',
    safety: _scSafety(['exclamation'], 'Warning', ['H319'], ['P280', 'P305']),
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 100, unit: '%' }], stockOnHand: 34, stockUnit: 'kg', reorderThreshold: 18,
  });
  const defoam = _scIng(S, {
    key: 'defoam', name: 'Mineral-Oil Defoamer', cas: '8042-47-5', supplier: 'Münzing',
    grade: 'Coatings', state: 'Liquid', function: 'Defoamer', class: 'mixture',
    density: 0.90, cost: 4.20, custom: [{ name: 'solids', value: 100, unit: '%' }], stockOnHand: 9, stockUnit: 'kg', reorderThreshold: 6,
  });
  const bitSds = _scDoc(S, 'SDS', 'BIT_preservative_SDS.pdf', { version: '3.1', effectiveDate: _scDate(120), expiryDate: _scAhead(245) });
  const biocide = _scIng(S, {
    key: 'biocide', name: 'In-Can Preservative (BIT 20%)', cas: '2634-33-5', supplier: 'Lonza',
    grade: 'Coatings', state: 'Liquid', function: 'Preservative', class: 'small-molecule',
    density: 1.05, mw: 151.2, cost: 7.50,
    safety: _scSafety(['corrosion', 'exclamation', 'environment'], 'Danger', ['H302', 'H318', 'H315', 'H317', 'H410'], ['P280', 'P305', 'P273']),
    regulatory: _scReg([['REACH', 'restricted'], ['TSCA', 'listed'], ['ENCS', 'pending']], 'BPR-authorized in-can preservative; restricted use level.'),
    custom: [{ name: 'solids', value: 20, unit: '%' }], stockOnHand: 4.5, stockUnit: 'kg', reorderThreshold: 3,
    documents: [bitSds],
  });
  const ammonia = _scIng(S, {
    key: 'ammonia', name: 'Ammonia Solution (25%)', cas: '1336-21-6', supplier: 'Brenntag',
    grade: 'Technical', state: 'Liquid', function: 'pH Adjuster', class: 'small-molecule',
    density: 0.91, cost: 0.80,
    safety: _scSafety(['corrosion', 'environment'], 'Danger', ['H314', 'H335', 'H400'], ['P280', 'P305']),
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 0, unit: '%' }], stockOnHand: 7, stockUnit: 'kg', reorderThreshold: 4,
  });
  const water = _scIng(S, {
    key: 'water', name: 'Water (DI)', cas: '7732-18-5', supplier: 'In-house', grade: 'Technical',
    state: 'Liquid', function: 'Solvent', class: 'small-molecule', density: 1.0, mw: 18.0, smiles: 'O', cost: 0.01,
    custom: [{ name: 'solids', value: 0, unit: '%' }],
  });

  // ---- Lots (TiO2: three lots incl. one near expiry; binder x2; biocide) ----
  // A lot must be RECEIVED BEFORE any batch that draws it. The three lots feeding
  // the w1 pilot (150 days ago) used to be dated 25-70 days ago, i.e. the batch
  // consumed material that had not arrived yet, which made the recall trace read
  // as nonsense on inspection.
  // The lots must add up to no more than stockOnHand above (52, below the 60 kg
  // reorder point on purpose): 62 + 83 = 145 kg of lots against 52 on hand was
  // an impossible state that every demo load carried (build 34d).
  const lotTio2A47 = _scLot(S, { ingredientId: tio2, lotNumber: 'R706-A47', qtyReceived: 100, qtyRemaining: 7, unit: 'kg', supplier: 'Chemours', receivedDaysAgo: 170, unitCost: 3.85, coaDocId: tio2Coa.id, location: 'Pigment store A' });
  const lotTio2A52 = _scLot(S, { ingredientId: tio2, lotNumber: 'R706-A52', qtyReceived: 100, qtyRemaining: 30, unit: 'kg', supplier: 'Chemours', receivedDaysAgo: 12, unitCost: 3.90, location: 'Pigment store A' });
  const lotBinder = _scLot(S, { ingredientId: binder, lotNumber: 'AC-2291', qtyReceived: 200, qtyRemaining: 68, unit: 'kg', supplier: 'Dow', receivedDaysAgo: 165, expiryDate: _scAhead(40), unitCost: 2.40, location: 'Cold room', supplierNote: '' });
  // The two dominant materials each keep an OLDER lot, bought at a different price
  // and still part-full: 7 + 30 + 15 = 52 kg of TiO2 and 68 + 20 = 88 kg of binder,
  // matching stockOnHand above. FEFO/FIFO draws these first, which is exactly why a
  // batch made today can cost something other than today's list price: the pigment
  // was bought before the spring rise, the binder before it eased off.
  const lotTio2A39 = _scLot(S, { ingredientId: tio2, lotNumber: 'R706-A39', qtyReceived: 100, qtyRemaining: 15, unit: 'kg', supplier: 'Chemours', receivedDaysAgo: 150, unitCost: 3.45, location: 'Pigment store A' });
  const lotBinderOld = _scLot(S, { ingredientId: binder, lotNumber: 'AC-2180', qtyReceived: 200, qtyRemaining: 20, unit: 'kg', supplier: 'Dow', receivedDaysAgo: 120, expiryDate: _scAhead(90), unitCost: 2.60, location: 'Binder store' });
  // Biocide lot ON HOLD — demos the recall workflow: it fed the shipped White paint
  // batch, so that batch's recall report flags a "recall signal".
  const lotBiocide = _scLot(S, { ingredientId: biocide, lotNumber: 'BIT-7741', qtyReceived: 10, qtyRemaining: 4.5, unit: 'kg', supplier: 'Lonza', receivedDaysAgo: 160, expiryDate: _scAhead(20), unitCost: 7.50, coaDocId: bitSds.id, location: 'Flammables', status: 'hold', holdReason: 'Supplier recall notice — pending CoA re-test', holdDaysAgo: 4 });

  // Lots for the rest of the White recipe, so ONE batch (paint-w2 below) can be
  // costed end to end from the lots it actually drew rather than from list prices.
  // Two rules hold here, both learned the hard way (build 34d):
  //   • a lot's qtyRemaining must sum, per ingredient, to no more than that
  //     ingredient's stockOnHand — these sum to exactly it;
  //   • a lot must be RECEIVED BEFORE the batch that draws it.
  // Prices sit a little either side of the ingredient's current list price,
  // because that is what stock bought months ago actually looks like, and it is
  // what makes actual COGS differ from the recipe estimate at all.
  const lotCaco3   = _scLot(S, { ingredientId: caco3,   lotNumber: 'CC-5512',  qtyReceived: 500, qtyRemaining: 310, unit: 'kg', supplier: 'Imerys',   receivedDaysAgo: 55, unitCost: 0.20, location: 'Pigment store A' });
  const lotDisp    = _scLot(S, { ingredientId: disp,    lotNumber: 'DP-3140',  qtyReceived: 50,  qtyRemaining: 26,  unit: 'kg', supplier: 'BASF',     receivedDaysAgo: 48, unitCost: 2.00, location: 'Additives' });
  const lotHec     = _scLot(S, { ingredientId: hec,     lotNumber: 'HEC-8821', qtyReceived: 25,  qtyRemaining: 12,  unit: 'kg', supplier: 'Ashland',  receivedDaysAgo: 60, unitCost: 6.50, location: 'Additives' });
  const lotCoal    = _scLot(S, { ingredientId: coal,    lotNumber: 'TX-4407',  qtyReceived: 50,  qtyRemaining: 34,  unit: 'kg', supplier: 'Eastman',  receivedDaysAgo: 35, unitCost: 3.25, location: 'Solvent store' });
  const lotDefoam  = _scLot(S, { ingredientId: defoam,  lotNumber: 'MD-7790',  qtyReceived: 20,  qtyRemaining: 9,   unit: 'kg', supplier: 'Münzing',  receivedDaysAgo: 44, unitCost: 4.20, location: 'Additives' });
  const lotAmmonia = _scLot(S, { ingredientId: ammonia, lotNumber: 'AM-1203',  qtyReceived: 20,  qtyRemaining: 7,   unit: 'kg', supplier: 'Brenntag', receivedDaysAgo: 52, unitCost: 0.75, location: 'Solvent store' });

  // ---- Theoretical parameters (cross-references + pinned chips) ----
  // Hero white is FLAT so aggregations see every leaf ingredient.
  const theoWhite = [
    _scTheo(S, 'Non-volatiles (NV)', "SUM(row.amount * ing.solids) / SUM(row.amount)", '%',
      { desc: 'Weight solids — weighted ingredient solids%.', spec: { min: 52, max: 62 }, pinned: true }),
    _scTheo(S, 'Pigment loading', "SUM(row.amount WHERE ing.class == 'pigment')", 'wt%',
      { desc: 'Total pigment (TiO2 + extender).' }),
    _scTheo(S, 'Binder', "SUM(row.amount WHERE ing.class == 'polymer')", 'wt%',
      { desc: 'Total polymeric binder + thickener.' }),
    _scTheo(S, 'P:B ratio', "[Pigment loading] / [Binder]", '',
      { desc: 'Pigment-to-binder ratio — references the two parameters above.', spec: { min: 1.2, max: 2.2 }, pinned: true }),
    _scTheo(S, 'PVC', "100 * SUM(row.amount / ing.density WHERE ing.class == 'pigment') / (SUM(row.amount / ing.density WHERE ing.class == 'pigment') + SUM(row.amount * ing.solids / 100 / ing.density WHERE ing.class == 'polymer'))", '%',
      { desc: 'Pigment volume concentration — pigment volume over pigment+binder volume.', spec: { max: 55 } }),
    _scTheo(S, 'Cost / kg', "SUM(row.amount * ing.cost) / SUM(row.amount)", 'USD/kg',
      { desc: 'Raw-material cost per kg at the display currency.', pinned: true }),
  ];

  // ---- Formulas ----
  const fWhite = _scFormula(S, {
    key: 'matte-white', name: 'Interior Matte White — Premium', projectId: proj,
    family: 'Interior latex', application: 'Wall paint', regulatoryCategory: 'Industrial',
    tags: ['interior', 'matte', 'low-VOC', 'premium'], type: 'Paint',
    description: 'Premium low-VOC interior matte. High TiO2 for one-coat hide; balanced PVC for scrub + touch-up.',
    qsWater: water,
    rows: [
      { ing: disp, amount: 0.6, role: 'Dispersant' },
      { ing: tio2, amount: 22, role: 'Opacifying pigment' },
      { ing: caco3, amount: 18, role: 'Extender' },
      { ing: binder, amount: 26, role: 'Binder' },
      { ing: hec, amount: 0.5, role: 'Thickener' },
      { ing: coal, amount: 1.5, role: 'Coalescent' },
      { ing: defoam, amount: 0.3, role: 'Defoamer' },
      { ing: biocide, amount: 0.1, role: 'Preservative' },
      { ing: ammonia, amount: 0.2, role: 'pH Adjuster' },
    ],
    steps: [
      'Charge water + dispersant + ammonia; start Cowles at low shear.',
      'Add TiO2 then CaCO3 slowly; disperse 20 min at 4000 rpm to <7 Hegman.',
      'Reduce shear; let down with binder, coalescent, defoamer.',
      'Add HEC slurry to target KU; add preservative; adjust pH 8.5–9.0.',
    ],
    theo: theoWhite,
  });
  const fEcon = _scFormula(S, {
    key: 'matte-econ', name: 'Interior Matte White — Value', projectId: proj,
    family: 'Interior latex', application: 'Wall paint', regulatoryCategory: 'Industrial',
    tags: ['interior', 'matte', 'value'], type: 'Paint',
    description: 'Value tier — lower TiO2, higher extender (higher PVC), trimmed cost.',
    qsWater: water,
    rows: [
      { ing: disp, amount: 0.6, role: 'Dispersant' },
      { ing: tio2, amount: 15, role: 'Opacifying pigment' },
      { ing: caco3, amount: 26, role: 'Extender' },
      { ing: binder, amount: 20, role: 'Binder' },
      { ing: hec, amount: 0.5, role: 'Thickener' },
      { ing: coal, amount: 1.2, role: 'Coalescent' },
      { ing: defoam, amount: 0.3, role: 'Defoamer' },
      { ing: biocide, amount: 0.1, role: 'Preservative' },
      { ing: ammonia, amount: 0.2, role: 'pH Adjuster' },
    ],
    theo: theoWhite.map(t => ({ ...t, id: _scN(S, 'TP').toLowerCase() })),
  });

  // Nesting: a White Mill Base sub-formula, used by a tinted variant.
  const fMill = _scFormula(S, {
    key: 'mill-base', name: 'White Mill Base (grind)', projectId: proj,
    family: 'Intermediate', application: 'Mill base', type: 'Sub-formula',
    description: 'High-shear pigment grind — dispersed white base let down into tinted paints.',
    qsWater: water,
    rows: [
      { ing: disp, amount: 1.5, role: 'Dispersant' },
      { ing: tio2, amount: 45, role: 'Opacifying pigment' },
      { ing: caco3, amount: 30, role: 'Extender' },
      { ing: defoam, amount: 0.5, role: 'Defoamer' },
    ],
  });
  const iron = _scIng(S, {
    key: 'iron-yellow', name: 'Iron Oxide Yellow (synthetic)', cas: '51274-00-1', supplier: 'Lanxess',
    grade: 'Coatings', state: 'Solid', function: 'Colorant', class: 'pigment', density: 4.0, cost: 2.30,
    pigmentDetails: { colorIndex: 'PY 42', hex: '#C8A415', lightfastness: 8 },
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 100, unit: '%' }], stockOnHand: 18, stockUnit: 'kg', reorderThreshold: 8,
  });
  const chrome = _scIng(S, {
    key: 'chrome-green', name: 'Chromium Oxide Green', cas: '1308-38-9', supplier: 'Lanxess',
    grade: 'Coatings', state: 'Solid', function: 'Colorant', class: 'pigment', density: 5.2, cost: 4.10,
    pigmentDetails: { colorIndex: 'PG 17', hex: '#3A5F3A', lightfastness: 8 },
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 100, unit: '%' }], stockOnHand: 11, stockUnit: 'kg', reorderThreshold: 6,
  });
  const fSage = _scFormula(S, {
    key: 'matte-sage', name: 'Interior Matte — Sage', projectId: proj,
    family: 'Interior latex', application: 'Wall paint', regulatoryCategory: 'Industrial',
    tags: ['interior', 'matte', 'tinted'], type: 'Paint',
    description: 'Tinted matte built by letting down the shared White Mill Base sub-formula with binder + colorants.',
    qsWater: water,
    rows: [
      { sub: fMill, amount: 58, role: 'Mill base (sub-formula)' },
      { ing: binder, amount: 24, role: 'Binder' },
      { ing: iron, amount: 1.1, role: 'Colorant (yellow)' },
      { ing: chrome, amount: 0.6, role: 'Colorant (green)' },
      { ing: hec, amount: 0.5, role: 'Thickener' },
      { ing: coal, amount: 1.4, role: 'Coalescent' },
      { ing: biocide, amount: 0.1, role: 'Preservative' },
    ],
  });

  // ---- Batches (actuals + 3-level lineage) ----
  const bWhite = _scBatch(S, {
    key: 'paint-w1', formulationId: fWhite, daysAgo: 150, targetQuantity: 4000, unit: 'g',
    description: 'Pilot batch — Premium Matte White', equipmentUsed: 'Cowles Disperser',
    notes: 'Hegman 7.0 after grind. pH 8.7.',
    location: 'Warehouse A · Shelf 3',
    // Finished-goods shipped out (Stock tab drawdown + the recall distribution list).
    stockLedger: [{ id: 'sc-ship-w1', ts: _scDate(120), delta: -1500, unit: 'g', kind: 'shipment', note: 'Shipped to Metro Coatings — PO 4471' }],
    actual: [
      { ing: water, amount: 30.6, role: 'Solvent' },
      { ing: disp, amount: 0.62, role: 'Dispersant', devReason: 'scale-precision', devNote: 'Dosed 24.8 g vs 24.0 target.' },
      { ing: tio2, amount: 21.7, role: 'Opacifying pigment', devReason: 'lot-variation', devNote: 'Lot R706-A47 — slightly low add, adjusted to KU.' },
      { ing: caco3, amount: 18, role: 'Extender' },
      { ing: binder, amount: 26.3, role: 'Binder', devReason: 'scale-precision', devNote: '' },
      { ing: hec, amount: 0.48, role: 'Thickener' },
      { ing: coal, amount: 1.5, role: 'Coalescent' },
      { ing: defoam, amount: 0.3, role: 'Defoamer' },
      { ing: biocide, amount: 0.1, role: 'Preservative' },
      { ing: ammonia, amount: 0.2, role: 'pH Adjuster' },
    ],
  });
  // Lot draws for the White batch (4000 g @ the wt-% above → kg): lights up the
  // "Lots used" trace, actual consumed-lot COGS, and the recall report's upstream
  // section. The biocide draw is from the held lot → the recall signal.
  _scConsume(S, { batchId: bWhite, ingredientId: tio2, lotId: lotTio2A47, qty: 0.868, unit: 'kg', daysAgo: 150 });
  _scConsume(S, { batchId: bWhite, ingredientId: binder, lotId: lotBinder, qty: 1.052, unit: 'kg', daysAgo: 150 });
  _scConsume(S, { batchId: bWhite, ingredientId: biocide, lotId: lotBiocide, qty: 0.004, unit: 'kg', daysAgo: 150 });
  // Lineage: drawdown panels cast from the white batch, then QUV-weathered.
  const bDraw = _scBatch(S, {
    key: 'paint-w1-draw', formulationId: fWhite, daysAgo: 148, parentBatchId: bWhite,
    process: 'Cast 3 drawdowns @ 7 mil on Leneta', targetQuantity: 60, unit: 'g',
    description: 'Drawdown panels from BATCH paint-w1 (opacity + gloss).', status: 'Completed',
  });
  const bQuv = _scBatch(S, {
    key: 'paint-w1-quv', formulationId: fWhite, daysAgo: 120, parentBatchId: bDraw,
    process: '500 h QUV-A weathering', targetQuantity: 20, unit: 'g',
    description: '500 h accelerated weathering of the drawdown panels.', status: 'Completed',
  });
  // A SECOND White pilot, and the one batch in this demo that is costed end to
  // end: every line of the recipe is drawn from a priced lot, except the DI water,
  // which is not lot-tracked and so is valued at its list price. That last line is
  // deliberate: it is what puts the "Other materials (not lot-tracked - at list
  // cost)" row on the Lots used card, and it is the ordinary case in a real lab.
  //
  // Why a new batch rather than more draws on paint-w1: paint-w1 carries the
  // recall story (a held biocide lot, a shipment, two child batches) and its three
  // draws are what that story needs. This one carries the costing story, so
  // neither has to be read through the other.
  //
  // Quantities are the recipe's wt-% at the 4 kg batch size, the same basis the
  // app's own computeBatchConsumption uses. Yield is logged, so stock and COGS
  // divide by what was really made (3.94 kg) rather than the 4 kg target.
  const bWhite2 = _scBatch(S, {
    key: 'paint-w2', formulationId: fWhite, daysAgo: 8, targetQuantity: 4000, unit: 'g',
    actualYield: 3940, status: 'Completed',
    description: 'Pilot batch 2 — Premium Matte White', equipmentUsed: 'Cowles Disperser',
    notes: 'Repeat of the w1 pilot on current stock. Hegman 7.0, pH 8.6.',
    location: 'Warehouse A · Shelf 3',
  });
  // 4 kg at the formula's wt-% (water is the QS balance, 30.8%); the ten lines
  // sum to exactly 4.000 kg. Water carries no lot, so it prices at list.
  _scConsume(S, { batchId: bWhite2, ingredientId: water,   lotId: null,        qty: 1.232, unit: 'kg', daysAgo: 8 });
  _scConsume(S, { batchId: bWhite2, ingredientId: disp,    lotId: lotDisp,     qty: 0.024, unit: 'kg', daysAgo: 8 });
  _scConsume(S, { batchId: bWhite2, ingredientId: tio2,    lotId: lotTio2A39,  qty: 0.880, unit: 'kg', daysAgo: 8 });
  _scConsume(S, { batchId: bWhite2, ingredientId: caco3,   lotId: lotCaco3,    qty: 0.720, unit: 'kg', daysAgo: 8 });
  _scConsume(S, { batchId: bWhite2, ingredientId: binder,  lotId: lotBinderOld, qty: 1.040, unit: 'kg', daysAgo: 8 });
  _scConsume(S, { batchId: bWhite2, ingredientId: hec,     lotId: lotHec,      qty: 0.020, unit: 'kg', daysAgo: 8 });
  _scConsume(S, { batchId: bWhite2, ingredientId: coal,    lotId: lotCoal,     qty: 0.060, unit: 'kg', daysAgo: 8 });
  _scConsume(S, { batchId: bWhite2, ingredientId: defoam,  lotId: lotDefoam,   qty: 0.012, unit: 'kg', daysAgo: 8 });
  _scConsume(S, { batchId: bWhite2, ingredientId: biocide, lotId: lotBiocide,  qty: 0.004, unit: 'kg', daysAgo: 8 });
  _scConsume(S, { batchId: bWhite2, ingredientId: ammonia, lotId: lotAmmonia,  qty: 0.008, unit: 'kg', daysAgo: 8 });
  _scAudit(S, 'create', 'batch', bWhite2, 'Mixed pilot batch paint-w2', 8);

  const bEcon = _scBatch(S, { key: 'paint-e1', formulationId: fEcon, daysAgo: 90, targetQuantity: 4000, unit: 'g', description: 'Value tier pilot.' });
  const bSage = _scBatch(S, { key: 'paint-s1', formulationId: fSage, daysAgo: 60, targetQuantity: 3000, unit: 'g', description: 'Sage tint — let down from White Mill Base.', equipmentUsed: 'Cowles Disperser' });

  // ---- Samples ----
  const sWhite = _scSample(S, { key: 'paint-w1-a', formulationId: fWhite, batchId: bWhite, daysAgo: 150, quantity: 250 });
  const sWhiteOvr = _scSample(S, {
    key: 'paint-w1-b', formulationId: fWhite, batchId: bWhite, daysAgo: 149, quantity: 200,
    notes: 'Aliquot with a defoamer boost after a foam complaint on the line.',
    variant: {
      name: 'As-prepared — batch w1 + defoamer boost', note: 'Post-batch +0.2% defoamer to kill micro-foam.',
      rows: [
        { ing: water, amount: 30.4, role: 'Solvent' }, { ing: disp, amount: 0.62, role: 'Dispersant' },
        { ing: tio2, amount: 21.7, role: 'Opacifying pigment' }, { ing: caco3, amount: 18, role: 'Extender' },
        { ing: binder, amount: 26.3, role: 'Binder' }, { ing: hec, amount: 0.48, role: 'Thickener' },
        { ing: coal, amount: 1.5, role: 'Coalescent' },
        { ing: defoam, amount: 0.5, role: 'Defoamer', devReason: 'other', devNote: 'Boosted from 0.3 to 0.5%.' },
        { ing: biocide, amount: 0.1, role: 'Preservative' }, { ing: ammonia, amount: 0.2, role: 'pH Adjuster' },
      ],
    },
  });
  const sDraw = _scSample(S, { key: 'paint-w1-draw-a', formulationId: fWhite, batchId: bDraw, daysAgo: 148, quantity: 1, unit: 'panel', notes: 'Leneta panel #1.' });
  const sQuv = _scSample(S, { key: 'paint-w1-quv-a', formulationId: fWhite, batchId: bQuv, daysAgo: 120, quantity: 1, unit: 'panel', notes: 'Weathered panel.' });
  const sEcon = _scSample(S, { key: 'paint-e1-a', formulationId: fEcon, batchId: bEcon, daysAgo: 90, quantity: 250 });
  const sSage = _scSample(S, { key: 'paint-s1-a', formulationId: fSage, batchId: bSage, daysAgo: 60, quantity: 250 });

  // ---- Test panel ----
  const tmpl = _scTemplate(S, {
    key: 'paint-qc', name: 'Interior Paint QC', description: 'Release + stability panel for interior latex paint.',
    params: [
      { name: 'pH', unit: '', min: 8.0, max: 9.5, method: 'In-house' },
      { name: 'Viscosity (KU)', unit: 'KU', min: 85, max: 105, method: 'ASTM D562' },
      { name: 'Density', unit: 'g/mL', min: 1.20, max: 1.45, method: 'ASTM D1475' },
      { name: 'Contrast ratio', unit: '', min: 0.95, method: 'ASTM D2805' },
      { name: 'Gloss (60°)', unit: 'GU', max: 10, method: 'ASTM D523' },
      { name: 'Scrub resistance', unit: 'cycles', min: 400, method: 'ASTM D2486' },
      { name: 'Dry-to-touch', unit: 'min', max: 60, method: 'ASTM D1640' },
      { name: 'Glass transition (Tg, DSC)', unit: '°C', min: 8, max: 18, method: 'ASTM E1356 (DSC)' },
    ],
  });

  // ---- Test reports: 6-month stability on the hero white, plus the others ----
  // Planted: viscosity creeps upward over time; one contrast-ratio point dips below spec.
  const whiteSeries = [
    { d: 150, ph: 8.7, ku: 92, dens: 1.36, cr: 0.972, gl: 6, scr: 540, dry: 38, tg: 13.2 },
    { d: 118, ph: 8.7, ku: 94, dens: 1.36, cr: 0.970, gl: 6, scr: 535, dry: 39, tg: 13.0 },
    { d: 86,  ph: 8.6, ku: 97, dens: 1.37, cr: 0.968, gl: 7, scr: 528, dry: 41, tg: 12.8 },
    { d: 54,  ph: 8.6, ku: 101, dens: 1.37, cr: 0.949, gl: 7, scr: 521, dry: 42, tg: 12.9, note: 'Contrast ratio 0.949 — below 0.95 spec (TiO2 lot R706-A47 ran lean).' },
    { d: 22,  ph: 8.5, ku: 104, dens: 1.38, cr: 0.966, gl: 7, scr: 516, dry: 44, tg: 13.1 },
  ];
  whiteSeries.forEach((p, i) => {
    _scReport(S, {
      key: 'paint-w-' + i, sampleId: sWhite, templateId: tmpl, daysAgo: p.d,
      reportName: 'Matte White QC — ' + _scDate(p.d), instrument: 'Krebs Viscometer', notes: p.note || '',
      meas: [
        { p: 'pH', v: p.ph, min: 8.0, max: 9.5 },
        { p: 'Viscosity (KU)', v: p.ku, unit: 'KU', min: 85, max: 105, method: 'ASTM D562' },
        { p: 'Density', v: p.dens, unit: 'g/mL', min: 1.20, max: 1.45, method: 'ASTM D1475' },
        { p: 'Contrast ratio', v: p.cr, min: 0.95, method: 'ASTM D2805' },
        { p: 'Gloss (60°)', v: p.gl, unit: 'GU', max: 10, method: 'ASTM D523' },
        { p: 'Scrub resistance', v: p.scr, unit: 'cycles', min: 400, method: 'ASTM D2486' },
        { p: 'Dry-to-touch', v: p.dry, unit: 'min', max: 60, method: 'ASTM D1640' },
        { p: 'Glass transition (Tg, DSC)', v: p.tg, unit: '°C', min: 8, max: 18, method: 'ASTM E1356 (DSC)' },
      ],
    });
  });
  _scReport(S, {
    key: 'paint-e-0', sampleId: sEcon, templateId: tmpl, daysAgo: 88, reportName: 'Value tier QC',
    meas: [
      { p: 'pH', v: 8.6, min: 8.0, max: 9.5 }, { p: 'Viscosity (KU)', v: 96, unit: 'KU', min: 85, max: 105 },
      { p: 'Density', v: 1.41, unit: 'g/mL', min: 1.20, max: 1.45 }, { p: 'Contrast ratio', v: 0.958, min: 0.95 },
      { p: 'Gloss (60°)', v: 5, unit: 'GU', max: 10 }, { p: 'Scrub resistance', v: 392, unit: 'cycles', min: 400, method: 'ASTM D2486' },
      { p: 'Dry-to-touch', v: 46, unit: 'min', max: 60 },
      { p: 'Glass transition (Tg, DSC)', v: 11.8, unit: '°C', min: 8, max: 18, method: 'ASTM E1356 (DSC)' },
    ], notes: 'Scrub 392 cycles — just below 400 (higher PVC value tier).',
  });
  _scReport(S, {
    key: 'paint-s-0', sampleId: sSage, templateId: tmpl, daysAgo: 58, reportName: 'Sage tint QC',
    meas: [
      { p: 'pH', v: 8.7, min: 8.0, max: 9.5 }, { p: 'Viscosity (KU)', v: 99, unit: 'KU', min: 85, max: 105 },
      { p: 'Density', v: 1.38, unit: 'g/mL', min: 1.20, max: 1.45 }, { p: 'Contrast ratio', v: 0.978, min: 0.95 },
      { p: 'Gloss (60°)', v: 6, unit: 'GU', max: 10 }, { p: 'Scrub resistance', v: 505, unit: 'cycles', min: 400 },
      { p: 'Dry-to-touch', v: 43, unit: 'min', max: 60 },
      { p: 'Glass transition (Tg, DSC)', v: 13.4, unit: '°C', min: 8, max: 18, method: 'ASTM E1356 (DSC)' },
    ],
  });
  // Release-QC replicates (triplicate lab runs of the same retained sample) so the
  // Value and Sage tiers carry a real spread, not a single point — this is what makes
  // the Compare box-plot / mean±σ (reproducibility) views read across all three paints.
  const econReps = [
    { d: 87, ph: 8.5, ku: 98, dens: 1.40, cr: 0.955, gl: 5, scr: 388, dry: 47, tg: 11.6 },
    { d: 86, ph: 8.6, ku: 95, dens: 1.42, cr: 0.961, gl: 6, scr: 396, dry: 45, tg: 12.0 },
  ];
  econReps.forEach((p, i) => _scReport(S, {
    key: 'paint-e-rep-' + i, sampleId: sEcon, templateId: tmpl, daysAgo: p.d,
    reportName: 'Value tier QC — replicate ' + (i + 2),
    meas: [
      { p: 'pH', v: p.ph, min: 8.0, max: 9.5 }, { p: 'Viscosity (KU)', v: p.ku, unit: 'KU', min: 85, max: 105 },
      { p: 'Density', v: p.dens, unit: 'g/mL', min: 1.20, max: 1.45 }, { p: 'Contrast ratio', v: p.cr, min: 0.95 },
      { p: 'Gloss (60°)', v: p.gl, unit: 'GU', max: 10 }, { p: 'Scrub resistance', v: p.scr, unit: 'cycles', min: 400, method: 'ASTM D2486' },
      { p: 'Dry-to-touch', v: p.dry, unit: 'min', max: 60 },
      { p: 'Glass transition (Tg, DSC)', v: p.tg, unit: '°C', min: 8, max: 18, method: 'ASTM E1356 (DSC)' },
    ],
  }));
  const sageReps = [
    { d: 57, ph: 8.6, ku: 101, dens: 1.39, cr: 0.975, gl: 6, scr: 498, dry: 44, tg: 13.2 },
    { d: 56, ph: 8.8, ku: 98,  dens: 1.37, cr: 0.981, gl: 5, scr: 512, dry: 42, tg: 13.6 },
  ];
  sageReps.forEach((p, i) => _scReport(S, {
    key: 'paint-s-rep-' + i, sampleId: sSage, templateId: tmpl, daysAgo: p.d,
    reportName: 'Sage tint QC — replicate ' + (i + 2),
    meas: [
      { p: 'pH', v: p.ph, min: 8.0, max: 9.5 }, { p: 'Viscosity (KU)', v: p.ku, unit: 'KU', min: 85, max: 105 },
      { p: 'Density', v: p.dens, unit: 'g/mL', min: 1.20, max: 1.45 }, { p: 'Contrast ratio', v: p.cr, min: 0.95 },
      { p: 'Gloss (60°)', v: p.gl, unit: 'GU', max: 10 }, { p: 'Scrub resistance', v: p.scr, unit: 'cycles', min: 400 },
      { p: 'Dry-to-touch', v: p.dry, unit: 'min', max: 60 },
      { p: 'Glass transition (Tg, DSC)', v: p.tg, unit: '°C', min: 8, max: 18, method: 'ASTM E1356 (DSC)' },
    ],
  }));

  // ---- A little audit history ----
  _scAudit(S, 'create', 'formulation', fWhite, 'Created Interior Matte White — Premium', 150);
  _scAudit(S, 'update', 'formulation', fWhite, 'Pinned NV, P:B ratio, Cost/kg to summary', 30);
  _scAudit(S, 'create', 'batch', bWhite, 'Mixed pilot batch paint-w1', 150);
  _scAudit(S, 'update', 'ingredient', biocide, 'Updated GHS + REACH restricted status', 45);
}

// ============================================================
// PROJECT 2 — Cosmetic Skincare (brightening serum)
// ============================================================
function _scCosmetic(S) {
  const proj = _scProject(S, {
    key: 'cosmetic', name: 'Cosmetic Skincare — Brightening Serum',
    lead: 'Priya Nair', startDate: _scDate(140),
    description: 'Niacinamide + peptide brightening serum. Tracks active load, active-to-humectant balance, preservative efficacy and 40°C accelerated stability (pH + assay).',
  });

  _scEquip(S, { key: 'homog', name: 'Lab Homogeniser', model: 'L5M-A', manufacturer: 'Silverson', category: 'Mixing & dispersion', assetTag: 'COS-MIX-01' });
  _scEquip(S, { key: 'rheo', name: 'Rotational Rheometer', model: 'DV2T', manufacturer: 'Brookfield', category: 'Rheology', assetTag: 'COS-VIS-01', cal: { every: 12, log: [[40, 'adjusted', 'Precision Cal Services', 'As found +2.4% on the 5,000 cP standard; adjusted, as left +0.3%.', 'PCS-26-0503']] } });
  _scEquip(S, { key: 'hplc', name: 'HPLC (assay)', model: '1260 Infinity II', manufacturer: 'Agilent', category: 'Analytical', assetTag: 'COS-ANL-01', cal: { every: 12, log: [[180, 'pass', 'Agilent Service', 'Annual PQ: flow, wavelength, injector precision and column oven all within limits.', 'AG-25-PQ-118']] } });
  _scEquip(S, { key: 'stab40', name: 'Stability Chamber 40°C/75%RH', model: 'KBF-720', manufacturer: 'Binder', category: 'Stability', assetTag: 'COS-STB-01', cal: { every: 12, log: [[160, 'pass', 'Binder Service', 'Temperature / RH mapping, 9 points: 40.0 ± 0.6 °C, 75 ± 3 %RH.', 'BND-25-0921']] } });
  _scEquip(S, { key: 'stab25', name: 'Stability Chamber 25°C/60%RH', model: 'KBF-720', manufacturer: 'Binder', category: 'Stability', assetTag: 'COS-STB-02', cal: { every: 12, log: [[100, 'pass', 'Binder Service', 'Temperature / RH mapping, 9 points: 25.0 ± 0.5 °C, 60 ± 3 %RH.', 'BND-26-0228']] } });
  // Declare "Storage" as a CHOICE run condition on the stability-indicating
  // assay method, so its measurements capture a structured 25/40 °C condition
  // (a real declared field, not just free text) — this powers the By-condition
  // split cleanly. Pre-seeded into the Test Method library; the panel→method
  // migration finds it by name and keeps the conditions. (Run conditions are
  // values, not links — the storage chamber lives separately as Equipment
  // above; linking the two is a future "equipment-referencing condition"
  // feature, see docs/RUN_CONDITIONS_EQUIPMENT_LINK.md.)
  S.parameters.push({
    id: 'param-niacinamide-assay', uid: _scUid(S, 'PARAM'), name: 'Niacinamide assay',
    type: 'scalar', defaultUnit: '%', defaultMethod: 'HPLC', specRaw: '4.5..5.5',
    acceptanceCriteria: { min: 4.5, max: 5.5 }, decimals: null, scaleKey: '',
    sopText: '', samplePrep: '', equipment: '', calcFormula: '', attachmentIds: [],
    version: 1, approvedBy: 'Priya Nair', retired: false, notes: '',
    conditions: [{ key: 'Storage', label: 'Storage', type: 'choice', options: ['25 °C / 60% RH', '40 °C / 75% RH'], default: '25 °C / 60% RH' }],
    createdAt: _scIso(150), updatedAt: _scIso(150),
  });
  // Storage is declared ONCE on the Test Panel that measures stability retains,
  // not on each of its five methods: it belongs to the RUN, not to the pH
  // method, and five copies both duplicated the declaration and offered a
  // Storage field on every unrelated report that happened to measure pH. The
  // panel declaration is entered once per report and stamped onto every
  // measurement (see _trPanelCondsHtml + the merge in the report save), so the
  // roll-ups still read it per reading. Applied to the QC panel in
  // js/views/dataQcSeries.js, which owns that template.
  _scEquip(S, { key: 'phm', name: 'pH Meter', model: 'FiveEasy', manufacturer: 'Mettler Toledo', category: 'Analytical', assetTag: 'COS-ANL-02', cal: { every: 6, log: [[230, 'pass', 'Demo User', 'Electrode slope 98.6%, offset −3 mV.'], [50, 'pass', 'Demo User', 'Electrode slope 98.1%, offset −5 mV.']] } });
  _scEquip(S, { key: 'incub', name: 'Microbiological Incubator', model: 'IN160', manufacturer: 'Memmert', category: 'Microbiology', assetTag: 'COS-MIC-01', cal: { every: 12, log: [] } });

  const aqua = _scIng(S, { key: 'aqua', name: 'Water (Aqua)', cas: '7732-18-5', supplier: 'In-house', grade: 'Purified', state: 'Liquid', function: 'Solvent', class: 'small-molecule', density: 1.0, mw: 18, smiles: 'O', cost: 0.02, custom: [{ name: 'INCI', value: 'Aqua', unit: '' }] });
  const niaCoa = _scDoc(S, 'COA', 'Niacinamide_PC_CoA.pdf', { lotNumber: 'NIA-2204', receivedDate: _scDate(35) });
  const niacin = _scIng(S, {
    key: 'niacinamide', name: 'Niacinamide (Vitamin B3)', cas: '98-92-0', supplier: 'Lonza', grade: 'PharmaCosmetic',
    state: 'Solid', function: 'Active Ingredient', class: 'small-molecule', density: 1.40, mw: 122.1, smiles: 'C1=CC(=CN=C1)C(=O)N', cost: 22.0,
    regulatory: _scReg([['REACH', 'listed'], ['TSCA', 'listed'], ['IECSC', 'listed']]),
    custom: [{ name: 'INCI', value: 'Niacinamide', unit: '' }, { name: 'assayTarget', value: 5, unit: '%' }],
    stockOnHand: 6, stockUnit: 'kg', reorderThreshold: 2, documents: [niaCoa],
  });
  const ha = _scIng(S, {
    key: 'ha', name: 'Sodium Hyaluronate (LMW)', cas: '9067-32-7', supplier: 'Bloomage', grade: 'Cosmetic',
    state: 'Solid', function: 'Humectant', class: 'polymer', density: 1.2, cost: 320.0,
    polymerDetails: { backbone: 'Glycosaminoglycan', mw: 50000 },
    regulatory: _scReg([['REACH', 'listed'], ['TSCA', 'listed']]),
    custom: [{ name: 'INCI', value: 'Sodium Hyaluronate', unit: '' }], stockOnHand: 0.5, stockUnit: 'kg', reorderThreshold: 0.2,
  });
  const pepCoa = _scDoc(S, 'COA', 'Palmitoyl_Tripeptide-1_CoA.pdf', { lotNumber: 'PTP-0492', receivedDate: _scDate(25) });
  const peptide = _scIng(S, {
    key: 'peptide', name: 'Palmitoyl Tripeptide-1 (5% sol.)', cas: '147732-56-7', supplier: 'Croda', grade: 'Cosmetic',
    state: 'Liquid', function: 'Active Ingredient', class: 'sequence', density: 1.02, cost: 480.0,
    sequence: { type: 'peptide', raw: 'Pal-GHK' },
    sequenceDetails: { purity: 95.0, saltForm: 'Acetate', modifications: ['N-palmitoylation'] },
    regulatory: _scReg([['REACH', 'listed'], ['TSCA', 'listed']]),
    custom: [{ name: 'INCI', value: 'Palmitoyl Tripeptide-1', unit: '' }], stockOnHand: 0.8, stockUnit: 'kg', reorderThreshold: 0.3, documents: [pepCoa],
  });
  const glyc = _scIng(S, { key: 'glycerin', name: 'Glycerin', cas: '56-81-5', supplier: 'IOI', grade: 'Cosmetic', state: 'Liquid', function: 'Humectant', class: 'small-molecule', density: 1.26, mw: 92.1, smiles: 'C(C(CO)O)O', cost: 1.6, regulatory: _scReg([['REACH', 'listed'], ['TSCA', 'listed']]), custom: [{ name: 'INCI', value: 'Glycerin', unit: '' }], stockOnHand: 40, stockUnit: 'kg', reorderThreshold: 15 });
  const pdo = _scIng(S, { key: 'pentylene', name: 'Pentylene Glycol', cas: '5343-92-0', supplier: 'Symrise', grade: 'Cosmetic', state: 'Liquid', function: 'Humectant', class: 'small-molecule', density: 0.99, mw: 104.2, cost: 9.5, regulatory: _scReg([['REACH', 'listed'], ['TSCA', 'listed']]), custom: [{ name: 'INCI', value: 'Pentylene Glycol', unit: '' }], stockOnHand: 12, stockUnit: 'kg', reorderThreshold: 5 });
  const cica = _scIng(S, {
    key: 'cica', name: 'Centella Asiatica Extract', cas: '84696-21-9', supplier: 'Provital', grade: 'Cosmetic',
    state: 'Liquid', function: 'Active Ingredient', class: 'extract', density: 1.01, cost: 65.0,
    taxon: { ncbiId: 13954, scientificName: 'Centella asiatica' },
    extractDetails: { sourceType: 'plant', plantPart: 'Aerial parts', extractionMethod: 'Hydroglycolic', extractRatio: '4:1', activeMarker: '≥ 0.5% Asiaticoside', certifications: ['COSMOS'] },
    regulatory: _scReg([['REACH', 'exempt'], ['TSCA', 'listed']]),
    custom: [{ name: 'INCI', value: 'Centella Asiatica Extract', unit: '' }], stockOnHand: 3, stockUnit: 'kg', reorderThreshold: 1,
  });
  const tocoph = _scIng(S, { key: 'tocopherol', name: 'Tocopherol (Vitamin E)', cas: '59-02-9', supplier: 'BASF', grade: 'Cosmetic', state: 'Liquid', function: 'Antioxidant', class: 'small-molecule', density: 0.95, mw: 430.7, cost: 38.0, regulatory: _scReg([['REACH', 'listed'], ['TSCA', 'listed']]), custom: [{ name: 'INCI', value: 'Tocopherol', unit: '' }], stockOnHand: 2, stockUnit: 'kg', reorderThreshold: 1 });
  const xanthan = _scIng(S, { key: 'xanthan', name: 'Xanthan Gum', cas: '11138-66-2', supplier: 'CP Kelco', grade: 'Cosmetic', state: 'Solid', function: 'Thickener', class: 'polymer', density: 1.5, cost: 12.0, polymerDetails: { backbone: 'Polysaccharide' }, regulatory: _scReg([['REACH', 'exempt'], ['TSCA', 'listed']]), custom: [{ name: 'INCI', value: 'Xanthan Gum', unit: '' }], stockOnHand: 1.6, stockUnit: 'kg', reorderThreshold: 2 });
  const phenSds = _scDoc(S, 'SDS', 'Phenoxyethanol_SDS.pdf', { version: '5.0', effectiveDate: _scDate(150), expiryDate: _scAhead(215) });
  const phenox = _scIng(S, {
    key: 'phenox', name: 'Phenoxyethanol', cas: '122-99-6', supplier: 'Clariant', grade: 'Cosmetic',
    state: 'Liquid', function: 'Preservative', class: 'small-molecule', density: 1.10, mw: 138.2, cost: 6.0,
    safety: _scSafety(['exclamation'], 'Warning', ['H302', 'H319'], ['P280', 'P305']),
    regulatory: _scReg([['REACH', 'listed'], ['TSCA', 'listed'], ['ENCS', 'listed']]),
    custom: [{ name: 'INCI', value: 'Phenoxyethanol', unit: '' }], stockOnHand: 8, stockUnit: 'kg', reorderThreshold: 3, documents: [phenSds],
  });
  const ehg = _scIng(S, { key: 'ehg', name: 'Ethylhexylglycerin', cas: '70445-33-9', supplier: 'Schülke', grade: 'Cosmetic', state: 'Liquid', function: 'Preservative', class: 'small-molecule', density: 0.95, cost: 14.0, regulatory: _scReg([['REACH', 'listed'], ['TSCA', 'listed']]), custom: [{ name: 'INCI', value: 'Ethylhexylglycerin', unit: '' }], stockOnHand: 3, stockUnit: 'kg', reorderThreshold: 1 });
  const edta = _scIng(S, { key: 'edta', name: 'Disodium EDTA', cas: '139-33-3', supplier: 'Dow', grade: 'Cosmetic', state: 'Solid', function: 'Chelating Agent', class: 'small-molecule', density: 1.3, mw: 336.2, cost: 4.0, regulatory: _scReg([['REACH', 'listed'], ['TSCA', 'listed']]), custom: [{ name: 'INCI', value: 'Disodium EDTA', unit: '' }], stockOnHand: 2, stockUnit: 'kg', reorderThreshold: 1 });
  const citCos = _scIng(S, { key: 'citric-cos', name: 'Citric Acid (anhydrous)', cas: '77-92-9', supplier: 'Jungbunzlauer', grade: 'Cosmetic', state: 'Solid', function: 'pH Adjuster', class: 'small-molecule', density: 1.66, mw: 192.1, cost: 1.9, regulatory: _scReg([['REACH', 'listed'], ['TSCA', 'listed']]), custom: [{ name: 'INCI', value: 'Citric Acid', unit: '' }], stockOnHand: 5, stockUnit: 'kg', reorderThreshold: 2 });

  // Lots (peptide cold-chain + near-expiry; niacinamide; phenoxyethanol)
  _scLot(S, { ingredientId: peptide, lotNumber: 'PTP-0492', qtyReceived: 1, qtyRemaining: 0.55, unit: 'kg', supplier: 'Croda', receivedDaysAgo: 25, expiryDate: _scAhead(35), unitCost: 480, coaDocId: pepCoa.id, location: 'Cold room 4°C' });
  _scLot(S, { ingredientId: niacin, lotNumber: 'NIA-2204', qtyReceived: 5, qtyRemaining: 2.4, unit: 'kg', supplier: 'Lonza', receivedDaysAgo: 35, unitCost: 22, coaDocId: niaCoa.id, location: 'Actives store' });
  _scLot(S, { ingredientId: phenox, lotNumber: 'PHX-8810', qtyReceived: 10, qtyRemaining: 8, unit: 'kg', supplier: 'Clariant', receivedDaysAgo: 50, unitCost: 6, location: 'Preservatives' });

  // Theoretical parameters (function-filtered aggregations + cross-ref + pins)
  const theo = [
    _scTheo(S, 'Total actives', "SUM(row.amount WHERE ing.function == 'Active Ingredient')", '%', { desc: 'Sum of actives (niacinamide + peptide + Centella).', spec: { min: 5, max: 15 }, pinned: true }),
    _scTheo(S, 'Humectants', "SUM(row.amount WHERE ing.function == 'Humectant')", '%', { desc: 'Glycerin + pentylene glycol + HA.' }),
    _scTheo(S, 'Preservative load', "SUM(row.amount WHERE ing.function == 'Preservative')", '%', { desc: 'Phenoxyethanol + ethylhexylglycerin.', spec: { min: 0.8, max: 1.5 } }),
    _scTheo(S, 'Active:Humectant', "[Total actives] / [Humectants]", '', { desc: 'Balance of actives to humectants — references both parameters.', pinned: true }),
    _scTheo(S, 'Cost / kg', "SUM(row.amount * ing.cost) / SUM(row.amount)", 'USD/kg', { desc: 'Raw-material cost per kg.', pinned: true }),
  ];

  const serum = _scFormula(S, {
    key: 'bright-serum', name: 'Brightening Serum 5% — Niacinamide + Peptide', projectId: proj,
    family: 'Serum', application: 'Facial serum', regulatoryCategory: 'Cosmetic',
    tags: ['brightening', 'niacinamide', 'peptide', 'leave-on'], type: 'Serum',
    description: 'Water-based brightening serum: 5% niacinamide, Palmitoyl Tripeptide-1, Centella, HA humectant system; phenoxyethanol/EHG preservative.',
    qsWater: aqua,
    rows: [
      { ing: edta, amount: 0.1, role: 'Chelator' },
      { ing: glyc, amount: 4, role: 'Humectant' },
      { ing: pdo, amount: 3, role: 'Humectant' },
      { ing: niacin, amount: 5, role: 'Active Ingredient' },
      { ing: ha, amount: 0.1, role: 'Humectant' },
      { ing: peptide, amount: 3, role: 'Active Ingredient' },
      { ing: cica, amount: 2, role: 'Active Ingredient' },
      { ing: xanthan, amount: 0.3, role: 'Thickener' },
      { ing: tocoph, amount: 0.2, role: 'Antioxidant' },
      { ing: phenox, amount: 0.9, role: 'Preservative' },
      { ing: ehg, amount: 0.3, role: 'Preservative' },
      { ing: citCos, amount: 0.1, role: 'pH Adjuster' },
    ],
    steps: [
      'Water phase: disperse EDTA, glycerin, pentylene glycol; add xanthan slurry under homogenisation.',
      'Add niacinamide; mix to clear. Cool below 40°C.',
      'Add peptide, Centella, HA, tocopherol; gentle mix.',
      'Add phenoxyethanol + EHG; adjust pH to 5.2–5.6 with citric acid.',
    ],
    theo,
  });

  // Batch + accelerated-stability lineage (40°C pull)
  const bSerum = _scBatch(S, {
    key: 'serum-1', formulationId: serum, daysAgo: 130, targetQuantity: 2000, unit: 'g',
    description: 'Pilot serum batch', equipmentUsed: 'Lab Homogeniser', notes: 'pH 5.4, clear, slightly yellow.',
    actual: [
      { ing: aqua, amount: 81.0, role: 'Solvent' }, { ing: edta, amount: 0.1, role: 'Chelator' },
      { ing: glyc, amount: 4, role: 'Humectant' }, { ing: pdo, amount: 3, role: 'Humectant' },
      { ing: niacin, amount: 4.95, role: 'Active Ingredient', devReason: 'scale-precision', devNote: 'Weighed 99.0 g vs 100.0 target.' },
      { ing: ha, amount: 0.1, role: 'Humectant' }, { ing: peptide, amount: 3, role: 'Active Ingredient' },
      { ing: cica, amount: 2, role: 'Active Ingredient' }, { ing: xanthan, amount: 0.3, role: 'Thickener' },
      { ing: tocoph, amount: 0.2, role: 'Antioxidant' }, { ing: phenox, amount: 0.9, role: 'Preservative' },
      { ing: ehg, amount: 0.3, role: 'Preservative' }, { ing: citCos, amount: 0.1, role: 'pH Adjuster' },
    ],
  });
  const bSerum40 = _scBatch(S, { key: 'serum-1-40c', formulationId: serum, daysAgo: 128, parentBatchId: bSerum, process: 'Accelerated stability — 40°C / 75% RH', targetQuantity: 200, unit: 'g', description: '40°C stability pull from serum-1.' });

  const sSerum = _scSample(S, { key: 'serum-1-a', formulationId: serum, batchId: bSerum, daysAgo: 130, quantity: 150, notes: '25 °C / 60% RH ambient control (retained sample).' });
  const sSerum40 = _scSample(S, { key: 'serum-1-40-a', formulationId: serum, batchId: bSerum40, daysAgo: 128, quantity: 30, notes: '40 °C / 75% RH accelerated pull.' });

  const tmpl = _scTemplate(S, {
    key: 'cos-qc', name: 'Skincare Serum QC', description: 'Release + 25/40 °C stability panel for leave-on serum.',
    // Every reading on this panel is taken under a storage condition, and the
    // long-term one is the default: the arm a bare "pH" means when the two arms
    // have equally long records (flCondDefaultScore).
    conditions: [{ key: 'Storage', label: 'Storage', type: 'choice', options: ['25 °C / 60% RH', '40 °C / 75% RH'], default: '25 °C / 60% RH' }],
    params: [
      { name: 'pH', unit: '', min: 5.0, max: 5.8, method: 'In-house' },
      { name: 'Viscosity', unit: 'cP', min: 1500, max: 6000, method: 'Brookfield DV2T' },
      { name: 'Niacinamide assay', unit: '%', min: 4.5, max: 5.5, method: 'HPLC' },
      { name: 'Appearance', unit: '', type: 'categorical', required: false },
      { name: 'Microbial (TVC)', unit: 'CFU/g', max: 100, method: 'USP <61>' },
    ],
  });

  // Two-condition accelerated stability: the SAME serum, split across 25 °C
  // (ambient control) and 40 °C (accelerated), each tested ~monthly for ~4
  // months. The 25 °C line stays in spec (long projected shelf life); the
  // 40 °C line degrades and crosses the 4.5 % niacinamide-assay spec at
  // ~3.8 mo. Pooled they look noisy — split "by condition" and the whole
  // stability story (levels · elapsed axis · shelf life) reads in one chart.
  const _serumStab = (samp, cond, instr, rows) => rows.forEach((p, i) => _scReport(S, {
    key: `serum-${cond}-${i}`, sampleId: samp, templateId: tmpl, daysAgo: p.d,
    reportName: `Serum QC (${cond} °C) — ` + _scDate(p.d),
    instrument: instr, lab: 'In-house QC', notes: p.note || '',
    conditions: { Storage: cond === '25' ? '25 °C / 60% RH' : '40 °C / 75% RH' },
    meas: [
      { p: 'pH', v: p.ph, min: 5.0, max: 5.8 },
      { p: 'Viscosity', v: p.vis, unit: 'cP', min: 1500, max: 6000, method: 'Brookfield DV2T' },
      { p: 'Niacinamide assay', v: p.assay, unit: '%', min: 4.5, max: 5.5, method: 'HPLC' },
      { p: 'Appearance', v: p.app },
      { p: 'Microbial (TVC)', v: p.tvc, unit: 'CFU/g', max: 100, method: 'USP <61>' },
    ],
  }));
  // 25 °C / 60% RH — ambient control (slow decline, stays in spec)
  _serumStab(sSerum, '25', '', [
    { d: 130, ph: 5.40, vis: 3200, assay: 5.05, app: 'Clear, pale yellow', tvc: 10 },
    { d: 100, ph: 5.39, vis: 3220, assay: 5.03, app: 'Clear, pale yellow', tvc: 10 },
    { d: 70,  ph: 5.38, vis: 3250, assay: 5.00, app: 'Clear, pale yellow', tvc: 10 },
    { d: 40,  ph: 5.37, vis: 3280, assay: 4.97, app: 'Clear, pale yellow', tvc: 10 },
    { d: 14,  ph: 5.36, vis: 3300, assay: 4.95, app: 'Clear, pale yellow', tvc: 20 },
  ]);
  // 40 °C / 75% RH — accelerated: assay declines ~5× faster than ambient,
  // still (just) in spec at the last pull but projected to cross the 4.5 %
  // lower spec in ~2 months — a short shelf life vs. the 25 °C control.
  _serumStab(sSerum40, '40', '', [
    { d: 130, ph: 5.40, vis: 3200, assay: 5.05, app: 'Clear, pale yellow', tvc: 10 },
    { d: 100, ph: 5.30, vis: 3300, assay: 4.96, app: 'Clear, pale yellow', tvc: 10 },
    { d: 70,  ph: 5.20, vis: 3500, assay: 4.86, app: 'Clear, pale yellow', tvc: 20 },
    { d: 40,  ph: 5.10, vis: 3700, assay: 4.76, app: 'Slight yellowing', tvc: 30, note: 'Assay 4.76% trending down; pH drift to 5.1 under 40 °C stress.' },
    { d: 14,  ph: 5.05, vis: 3900, assay: 4.67, app: 'Slight yellowing', tvc: 40, note: 'Assay 4.67% — still in spec but projected to cross the 4.5% lower limit in ~2 months at 40 °C.' },
  ]);

  _scAudit(S, 'create', 'formulation', serum, 'Created Brightening Serum 5%', 130);
  _scAudit(S, 'update', 'ingredient', phenox, 'Confirmed GHS + REACH listed', 40);
}

// ============================================================
// PROJECT 3 — Food & Beverage (RTD vanilla protein shake)
// ============================================================
function _scFood(S) {
  const proj = _scProject(S, {
    key: 'food', name: 'Food & Beverage — Vanilla Protein Shake (RTD)',
    lead: 'Marco Rossi', startDate: _scDate(120),
    description: 'Ready-to-drink vanilla protein shake. Tracks protein content, protein-to-sugar ratio, energy density, allergen flags (milk + soy), and ambient shelf-life stability.',
  });

  _scEquip(S, { key: 'inline-mix', name: 'High-Shear Inline Mixer', model: 'DRS 2000', manufacturer: 'IKA', category: 'Mixing & dispersion', assetTag: 'FB-MIX-01' });
  _scEquip(S, { key: 'uht', name: 'UHT / Aseptic Unit', model: 'VTIS pilot', manufacturer: 'Tetra Pak', category: 'Processing', assetTag: 'FB-PRC-01' });
  _scEquip(S, { key: 'brix', name: 'Digital Refractometer', model: 'PAL-3', manufacturer: 'Atago', category: 'Analytical', assetTag: 'FB-ANL-01', cal: { every: 12, log: [[30, 'pass', 'Demo User', 'DI water 0.0 °Bx, 10.00 °Bx sucrose standard read 10.0.']] } });
  _scEquip(S, { key: 'kjel', name: 'Kjeldahl Protein Analyzer', model: 'KjelMaster K-375', manufacturer: 'Büchi', category: 'Analytical', assetTag: 'FB-ANL-02', cal: { every: 12, log: [[200, 'pass', 'Büchi Service', 'Recovery on ammonium sulfate 99.6%.', 'BU-25-6610']] } });

  // protein/carb/fat/sugar = grams per 100 g of that ingredient (for nutrition math)
  const waterF = _scIng(S, { key: 'water-f', name: 'Water', cas: '7732-18-5', supplier: 'In-house', grade: 'Food', state: 'Liquid', function: 'Solvent', class: 'small-molecule', density: 1.0, cost: 0.01, custom: [{ name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 0, unit: 'g/100g' }, { name: 'fat', value: 0, unit: 'g/100g' }, { name: 'sugar', value: 0, unit: 'g/100g' }, ..._scFoodMore()] });
  const wpcCoa = _scDoc(S, 'COA', 'WPC80_CoA_lot-WP331.pdf', { lotNumber: 'WP-331', receivedDate: _scDate(30) });
  const wpc = _scIng(S, {
    key: 'wpc', name: 'Whey Protein Concentrate (WPC80)', cas: '', supplier: 'Glanbia', grade: 'Food',
    state: 'Solid', function: 'Protein', class: 'mixture', density: 1.3, cost: 8.5,
    notes: 'ALLERGEN: Milk. Spray-dried WPC, 80% protein.',
    custom: [{ name: 'allergen', value: 'Milk', unit: '' }, { name: 'protein', value: 80, unit: 'g/100g' }, { name: 'carb', value: 8, unit: 'g/100g' }, { name: 'fat', value: 6, unit: 'g/100g' }, { name: 'sugar', value: 4, unit: 'g/100g' }, ..._scFoodMore({ sat_fat: 3.5, cholesterol: 200, sodium: 180, calcium: 500, iron: 1, potassium: 500 })],
    allergens: ['milk'],
    stockOnHand: 120, stockUnit: 'kg', reorderThreshold: 40, documents: [wpcCoa],
  });
  const sucrose = _scIng(S, { key: 'sucrose', name: 'Cane Sugar (sucrose)', cas: '57-50-1', supplier: 'Tate & Lyle', grade: 'Food', state: 'Solid', function: 'Sweetener', class: 'small-molecule', density: 1.59, mw: 342.3, cost: 0.9, custom: [{ name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 100, unit: 'g/100g' }, { name: 'fat', value: 0, unit: 'g/100g' }, { name: 'sugar', value: 100, unit: 'g/100g' }, ..._scFoodMore({ added_sugar: 100 })], stockOnHand: 200, stockUnit: 'kg', reorderThreshold: 60 });
  const malto = _scIng(S, { key: 'malto', name: 'Maltodextrin DE12', cas: '9050-36-6', supplier: 'Cargill', grade: 'Food', state: 'Solid', function: 'Bulking Agent', class: 'polymer', density: 1.4, cost: 1.2, custom: [{ name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 95, unit: 'g/100g' }, { name: 'fat', value: 0, unit: 'g/100g' }, { name: 'sugar', value: 1, unit: 'g/100g' }, ..._scFoodMore({ added_sugar: 1 })], stockOnHand: 80, stockUnit: 'kg', reorderThreshold: 25 });
  const oil = _scIng(S, { key: 'oil', name: 'High-Oleic Sunflower Oil', cas: '8001-21-6', supplier: 'Bunge', grade: 'Food', state: 'Liquid', function: 'Fat source', class: 'mixture', density: 0.92, cost: 2.4, custom: [{ name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 0, unit: 'g/100g' }, { name: 'fat', value: 100, unit: 'g/100g' }, { name: 'sugar', value: 0, unit: 'g/100g' }, ..._scFoodMore({ sat_fat: 9 })], stockOnHand: 50, stockUnit: 'kg', reorderThreshold: 20 });
  const lecithin = _scIng(S, {
    key: 'lecithin', name: 'Soy Lecithin', cas: '8002-43-5', supplier: 'ADM', grade: 'Food',
    state: 'Liquid', function: 'Emulsifier', class: 'mixture', density: 1.03, cost: 3.1,
    notes: 'ALLERGEN: Soy.',
    custom: [{ name: 'allergen', value: 'Soy', unit: '' }, { name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 0, unit: 'g/100g' }, { name: 'fat', value: 95, unit: 'g/100g' }, { name: 'sugar', value: 0, unit: 'g/100g' }, ..._scFoodMore({ sat_fat: 15 })],
    allergens: ['soy'],
    stockOnHand: 8, stockUnit: 'kg', reorderThreshold: 3,
  });
  const carrageenan = _scIng(S, { key: 'carrageenan', name: 'Carrageenan (kappa)', cas: '9000-07-1', supplier: 'CP Kelco', grade: 'Food', state: 'Solid', function: 'Stabilizer', class: 'polymer', density: 1.4, cost: 14.0, custom: [{ name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 0, unit: 'g/100g' }, { name: 'fat', value: 0, unit: 'g/100g' }, { name: 'sugar', value: 0, unit: 'g/100g' }, ..._scFoodMore()], stockOnHand: 4, stockUnit: 'kg', reorderThreshold: 2 });
  const dkp = _scIng(S, { key: 'dkp', name: 'Dipotassium Phosphate', cas: '7758-11-4', supplier: 'ICL', grade: 'Food', state: 'Solid', function: 'Stabilizer', class: 'small-molecule', density: 2.4, mw: 174.2, cost: 2.2, regulatory: _scReg([['TSCA', 'listed']]), custom: [{ name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 0, unit: 'g/100g' }, { name: 'fat', value: 0, unit: 'g/100g' }, { name: 'sugar', value: 0, unit: 'g/100g' }, ..._scFoodMore({ potassium: 44900 })], stockOnHand: 6, stockUnit: 'kg', reorderThreshold: 2 });
  const vanilla = _scIng(S, { key: 'vanilla', name: 'Natural Vanilla Flavor', cas: '', supplier: 'Givaudan', grade: 'Food', state: 'Liquid', function: 'Flavor', class: 'fragrance', density: 1.05, cost: 60.0, custom: [{ name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 0, unit: 'g/100g' }, { name: 'fat', value: 0, unit: 'g/100g' }, { name: 'sugar', value: 0, unit: 'g/100g' }, ..._scFoodMore()], stockOnHand: 0.8, stockUnit: 'kg', reorderThreshold: 1 });
  const salt = _scIng(S, { key: 'salt', name: 'Salt (NaCl)', cas: '7647-14-5', supplier: 'Morton', grade: 'Food', state: 'Solid', function: 'Flavor', class: 'small-molecule', density: 2.16, mw: 58.4, cost: 0.3, custom: [{ name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 0, unit: 'g/100g' }, { name: 'fat', value: 0, unit: 'g/100g' }, { name: 'sugar', value: 0, unit: 'g/100g' }, ..._scFoodMore({ sodium: 38758 })], stockOnHand: 20, stockUnit: 'kg', reorderThreshold: 5 });
  const sucralose = _scIng(S, { key: 'sucralose', name: 'Sucralose', cas: '56038-13-2', supplier: 'Tate & Lyle', grade: 'Food', state: 'Solid', function: 'Sweetener', class: 'small-molecule', density: 1.6, mw: 397.6, cost: 95.0, custom: [{ name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 0, unit: 'g/100g' }, { name: 'fat', value: 0, unit: 'g/100g' }, { name: 'sugar', value: 0, unit: 'g/100g' }, ..._scFoodMore()], stockOnHand: 1, stockUnit: 'kg', reorderThreshold: 0.5 });
  const citF = _scIng(S, { key: 'citric-f', name: 'Citric Acid (food)', cas: '77-92-9', supplier: 'Jungbunzlauer', grade: 'Food', state: 'Solid', function: 'pH Adjuster', class: 'small-molecule', density: 1.66, mw: 192.1, cost: 1.7, custom: [{ name: 'protein', value: 0, unit: 'g/100g' }, { name: 'carb', value: 0, unit: 'g/100g' }, { name: 'fat', value: 0, unit: 'g/100g' }, { name: 'sugar', value: 0, unit: 'g/100g' }, ..._scFoodMore()], stockOnHand: 5, stockUnit: 'kg', reorderThreshold: 2 });

  _scLot(S, { ingredientId: wpc, lotNumber: 'WP-331', qtyReceived: 100, qtyRemaining: 58, unit: 'kg', supplier: 'Glanbia', receivedDaysAgo: 30, expiryDate: _scAhead(300), unitCost: 8.5, coaDocId: wpcCoa.id, location: 'Dry store 1' });
  _scLot(S, { ingredientId: oil, lotNumber: 'HOSO-1188', qtyReceived: 50, qtyRemaining: 31, unit: 'kg', supplier: 'Bunge', receivedDaysAgo: 20, expiryDate: _scAhead(120), unitCost: 2.4, location: 'Dry store 2' });

  // Theoretical parameters — nutrition math via custom fields + cross-ref + pins
  const theo = [
    _scTheo(S, 'Protein content', "SUM(row.amount * ing.protein) / 100", 'g/100g', { desc: 'Protein grams per 100 g — Σ(wt% × ingredient protein%).', spec: { min: 5 }, pinned: true }),
    _scTheo(S, 'Total sugars', "SUM(row.amount * ing.sugar) / 100", 'g/100g', { desc: 'Sugars grams per 100 g.' }),
    _scTheo(S, 'Energy', "SUM(row.amount * (4 * ing.protein + 4 * ing.carb + 9 * ing.fat)) / 100", 'kcal/100g', { desc: 'Atwater energy: 4·protein + 4·carb + 9·fat.', pinned: true }),
    _scTheo(S, 'Protein:Sugar', "[Protein content] / [Total sugars]", '', { desc: 'Protein-to-sugar ratio — references both parameters.', spec: { min: 1.0 }, pinned: true }),
    _scTheo(S, 'Cost / kg', "SUM(row.amount * ing.cost) / SUM(row.amount)", 'USD/kg', { desc: 'Raw-material cost per kg.', pinned: true }),
  ];

  const shake = _scFormula(S, {
    key: 'protein-shake', name: 'Vanilla Protein Shake — RTD', projectId: proj,
    family: 'RTD beverage', application: 'Protein drink', regulatoryCategory: 'Food',
    tags: ['RTD', 'protein', 'contains-milk', 'contains-soy', 'UHT'], type: 'Beverage',
    description: 'Aseptic RTD vanilla protein shake, ~6.5 g protein/100 g. Contains milk (WPC) and soy (lecithin) allergens.',
    qsWater: waterF,
    qsRole: 'Balance (q.s.)',   // the real q.s. role: the RTD shake is made up to volume (see make-up-to-volume on the weigh-out)
    rows: [
      { ing: wpc, amount: 8, role: 'Protein' },
      { ing: sucrose, amount: 4, role: 'Sweetener' },
      { ing: oil, amount: 3, role: 'Fat source' },
      { ing: malto, amount: 2, role: 'Bulking agent' },
      { ing: lecithin, amount: 0.3, role: 'Emulsifier' },
      { ing: dkp, amount: 0.2, role: 'Stabilizer' },
      { ing: vanilla, amount: 0.2, role: 'Flavor' },
      { ing: salt, amount: 0.1, role: 'Flavor' },
      { ing: carrageenan, amount: 0.05, role: 'Stabilizer' },
      { ing: citF, amount: 0.05, role: 'pH Adjuster' },
      { ing: sucralose, amount: 0.02, role: 'Sweetener' },
    ],
    steps: [
      'Hydrate WPC + maltodextrin in water at 55°C under high shear.',
      'Add sugar, salt, DKP, carrageenan; disperse.',
      'Pre-emulsify oil with lecithin; inject into base; homogenise 2-stage.',
      'Add vanilla, sucralose; standardize pH ~6.7; UHT 140°C/4s; aseptic fill.',
    ],
    theo,
  });

  const bShake = _scBatch(S, {
    key: 'shake-1', formulationId: shake, daysAgo: 110, targetQuantity: 50000, unit: 'g',
    description: 'Pilot UHT run', equipmentUsed: 'High-Shear Inline Mixer', notes: 'Brix 13.8, pH 6.7, smooth mouthfeel.',
    actual: [
      { ing: waterF, amount: 82.05, role: 'Solvent' }, { ing: wpc, amount: 8.05, role: 'Protein', devReason: 'lot-variation', devNote: 'WPC lot WP-331 protein 79.2% — bumped add 0.05%.' },
      { ing: sucrose, amount: 4, role: 'Sweetener' }, { ing: oil, amount: 3, role: 'Fat source' },
      { ing: malto, amount: 2, role: 'Bulking agent' }, { ing: lecithin, amount: 0.3, role: 'Emulsifier' },
      { ing: dkp, amount: 0.2, role: 'Stabilizer' }, { ing: vanilla, amount: 0.2, role: 'Flavor' },
      { ing: salt, amount: 0.1, role: 'Flavor' }, { ing: carrageenan, amount: 0.05, role: 'Stabilizer' },
      { ing: citF, amount: 0.05, role: 'pH Adjuster' }, { ing: sucralose, amount: 0.02, role: 'Sweetener' },
    ],
  });
  const bShakeAged = _scBatch(S, { key: 'shake-1-shelf', formulationId: shake, daysAgo: 108, parentBatchId: bShake, process: 'Ambient shelf-life — 35°C accelerated', targetQuantity: 2000, unit: 'g', description: 'Accelerated shelf-life pull from shake-1.' });

  const sShake = _scSample(S, { key: 'shake-1-a', formulationId: shake, batchId: bShake, daysAgo: 110, quantity: 500, unit: 'mL' });
  const sShakeAged = _scSample(S, { key: 'shake-1-aged-a', formulationId: shake, batchId: bShakeAged, daysAgo: 108, quantity: 250, unit: 'mL', notes: '35°C shelf-life pull.' });

  // Sensory is graded on the panel's own five words, worst first — a custom
  // ranked scale on the method (registered as 'custom:<id>' like the built-in
  // ASTM scales), so the readings rank and trend instead of sitting as text.
  // Passes at Good or better, so the 3-month accelerated pull's Fair fails
  // beside its pH — the ranked trend shows its spec floor (14d).
  const sensScale = ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
  const sensSpec = { raw: '>= Good', ac: { minValue: 'Good', minRank: sensScale.indexOf('Good') } };
  S.parameters.push({
    id: 'param-sensory-vanilla', uid: _scUid(S, 'PARAM'), name: 'Sensory (vanilla)',
    type: 'ordinal', defaultUnit: '', defaultMethod: 'Sensory panel', specRaw: sensSpec.raw,
    acceptanceCriteria: Object.assign({}, sensSpec.ac), decimals: null, scaleKey: 'custom:param-sensory-vanilla', customScale: sensScale.slice(),
    category: 'Sensory', sopText: '', samplePrep: '', equipment: '', calcFormula: '', attachmentIds: [],
    version: 1, approvedBy: '', retired: false, notes: 'Trained panel, 5-point hedonic.',
    createdAt: _scIso(150), updatedAt: _scIso(150),
  });
  const tmpl = _scTemplate(S, {
    key: 'fb-qc', name: 'Beverage QC', description: 'Release + ambient shelf-life panel for RTD protein shake.',
    params: [
      { name: 'pH', unit: '', min: 6.4, max: 7.0, method: 'In-house' },
      { name: 'Brix', unit: '°Bx', min: 12, max: 16, method: 'Refractometer' },
      { name: 'Protein assay', unit: 'g/100g', min: 6.0, max: 7.5, method: 'Kjeldahl (AOAC 991.20)' },
      { name: 'Viscosity', unit: 'cP', min: 8, max: 40, method: 'Brookfield' },
      { name: 'Sensory (vanilla)', unit: '', type: 'ordinal', scaleKey: 'custom:param-sensory-vanilla', spec: sensSpec, required: false },
      { name: 'Aerobic plate count', unit: 'CFU/mL', max: 10, method: 'AOAC 990.12' },
    ],
  });

  const series = [
    { d: 110, ph: 6.7, bx: 13.8, prot: 6.6, vis: 22, sens: 'Excellent', apc: 1, samp: sShake },
    { d: 80,  ph: 6.6, bx: 13.8, prot: 6.5, vis: 25, sens: 'Good', apc: 1, samp: sShakeAged },
    { d: 50,  ph: 6.5, bx: 13.9, prot: 6.5, vis: 30, sens: 'Good', apc: 2, samp: sShakeAged, note: 'Slight viscosity build (protein-stabilizer interaction) at 35°C.' },
    { d: 20,  ph: 6.3, bx: 13.9, prot: 6.4, vis: 38, sens: 'Fair', apc: 4, samp: sShakeAged, note: 'pH 6.3 — below 6.4 spec; sediment forming and flavor down to Fair at accelerated 35°C, 3 mo.' },
  ];
  series.forEach((p, i) => _scReport(S, {
    key: 'shake-' + i, sampleId: p.samp, templateId: tmpl, daysAgo: p.d, reportName: 'Shake QC — ' + _scDate(p.d),
    instrument: i === 0 ? 'Digital Refractometer' : 'Stability Chamber', lab: 'In-house QC', notes: p.note || '',
    meas: [
      { p: 'pH', v: p.ph, min: 6.4, max: 7.0 },
      { p: 'Brix', v: p.bx, unit: '°Bx', min: 12, max: 16 },
      { p: 'Protein assay', v: p.prot, unit: 'g/100g', min: 6.0, max: 7.5, method: 'Kjeldahl (AOAC 991.20)' },
      { p: 'Viscosity', v: p.vis, unit: 'cP', min: 8, max: 40, method: 'Brookfield' },
      { p: 'Sensory (vanilla)', v: p.sens, scale: sensScale, scaleKey: 'custom:param-sensory-vanilla' },
      { p: 'Aerobic plate count', v: p.apc, unit: 'CFU/mL', max: 10, method: 'AOAC 990.12' },
    ],
  }));

  _scAudit(S, 'create', 'formulation', shake, 'Created Vanilla Protein Shake — RTD', 110);
  _scAudit(S, 'update', 'formulation', shake, 'Tagged allergens (milk, soy); pinned protein + energy', 30);
}

// ============================================================
// PROJECT 4 — Pharmaceutical (oral solid dose / immediate-release tablet)
// ============================================================
// No solvent: a tablet blend balances to 100 wt% by hand. Showcases assay /
// disintegration / dissolution QC and an API-to-filler cross-ref parameter.
function _scPharma(S) {
  const proj = _scProject(S, {
    key: 'pharma', name: 'Pharmaceutical — Immediate-Release Tablet',
    lead: 'Dr. Sarah Chen', startDate: _scDate(140),
    description: 'Oral solid dose: a 250 mg and a 400 mg immediate-release tablet of the same API. Tracks API content, disintegrant load, API-to-filler ratio, and release-rate stability (assay / hardness / friability / disintegration / dissolution).',
  });

  _scEquip(S, { key: 'vblend', name: 'V-Blender', model: 'PK 8-qt', manufacturer: 'Patterson-Kelley', category: 'Blending', assetTag: 'RX-BLD-01' });
  _scEquip(S, { key: 'tabpress', name: 'Rotary Tablet Press', model: 'Piccola B', manufacturer: 'Riva', category: 'Compression', assetTag: 'RX-CMP-01' });
  _scEquip(S, { key: 'dissol', name: 'Dissolution Apparatus II', model: '708-DS', manufacturer: 'Agilent', category: 'Dissolution', assetTag: 'RX-DIS-01', cal: { every: 6, log: [[20, 'pass', 'Precision Cal Services', 'Mechanical qualification: paddle height, wobble, rpm and temperature in spec.', 'PCS-26-0588']] } });
  _scEquip(S, { key: 'hardness', name: 'Tablet Hardness Tester', model: 'MultiTest 50', manufacturer: 'Sotax', category: 'Mechanical', assetTag: 'RX-MEC-01', cal: { every: 12, log: [[110, 'pass', 'Sotax Service', 'Load cell verified 20–300 N.', 'SX-26-0144']] } });
  _scEquip(S, { key: 'friab', name: 'Friability Tester', model: 'FT2', manufacturer: 'Sotax', category: 'Mechanical', assetTag: 'RX-MEC-02', cal: { every: 12, log: [[110, 'pass', 'Sotax Service', 'Drum speed 25 rpm, 100 turns verified.']] } });
  _scEquip(S, { key: 'disint', name: 'Disintegration Tester', model: 'DT3', manufacturer: 'Sotax', category: 'Dissolution', assetTag: 'RX-DIS-02', cal: { every: 12, log: [[110, 'pass', 'Sotax Service', 'Stroke rate and bath temperature verified.']] } });

  const apiCoa = _scDoc(S, 'COA', 'API-XR_CoA_lot-API2601.pdf', { lotNumber: 'API-2601', receivedDate: _scDate(45) });
  const apiSds = _scDoc(S, 'SDS', 'API-XR_SDS.pdf', { version: '2.1', effectiveDate: _scDate(200) });
  const api = _scIng(S, {
    key: 'api-xr', name: 'API-XR (active pharmaceutical ingredient)', cas: '', supplier: 'Aurum Pharma Chem',
    grade: 'USP', state: 'Solid', function: 'Active Ingredient', class: 'small-molecule', density: 1.34, mw: 318.4, cost: 240,
    notes: 'BCS Class II small molecule. Micronised, d90 ≈ 12 µm.',
    safety: _scSafety(['exclamation', 'health-hazard'], 'Warning', ['H302', 'H317'], ['P261', 'P280']),
    regulatory: _scReg([['USP', 'listed'], ['EP', 'listed'], ['TSCA', 'exempt']]),
    documents: [apiCoa, apiSds], stockOnHand: 18, stockUnit: 'kg', reorderThreshold: 5,
  });
  const mcc = _scIng(S, { key: 'mcc', name: 'Microcrystalline Cellulose (PH-102)', cas: '9004-34-6', supplier: 'DuPont', grade: 'NF', state: 'Solid', function: 'Filler', class: 'polymer', density: 1.51, cost: 4.2, regulatory: _scReg([['USP', 'listed'], ['EP', 'listed']]), stockOnHand: 95, stockUnit: 'kg', reorderThreshold: 30 });
  const lactose = _scIng(S, { key: 'lactose', name: 'Lactose Monohydrate (spray-dried)', cas: '64044-51-5', supplier: 'DFE Pharma', grade: 'NF', state: 'Solid', function: 'Filler', class: 'small-molecule', density: 1.52, cost: 1.8, notes: 'ALLERGEN: Milk-derived.', stockOnHand: 140, stockUnit: 'kg', reorderThreshold: 40 });
  const ccs = _scIng(S, { key: 'ccs', name: 'Croscarmellose Sodium', cas: '74811-65-7', supplier: 'DuPont', grade: 'NF', state: 'Solid', function: 'Disintegrant', class: 'polymer', density: 1.54, cost: 9.5, stockOnHand: 22, stockUnit: 'kg', reorderThreshold: 6 });
  const mgst = _scIng(S, { key: 'mgst', name: 'Magnesium Stearate', cas: '557-04-0', supplier: 'Peter Greven', grade: 'NF', state: 'Solid', function: 'Lubricant', class: 'small-molecule', density: 1.09, cost: 6.0, notes: 'Add last; blend ≤3 min to avoid over-lubrication.', stockOnHand: 14, stockUnit: 'kg', reorderThreshold: 4 });

  _scLot(S, { ingredientId: api, lotNumber: 'API-2601', qtyReceived: 10, qtyRemaining: 6.4, unit: 'kg', supplier: 'Aurum Pharma Chem', receivedDaysAgo: 45, expiryDate: _scAhead(540), unitCost: 240, coaDocId: apiCoa.id, location: 'Controlled store' });
  _scLot(S, { ingredientId: mgst, lotNumber: 'MGST-7720', qtyReceived: 5, qtyRemaining: 3.1, unit: 'kg', supplier: 'Peter Greven', receivedDaysAgo: 60, expiryDate: _scAhead(300), unitCost: 6.0, location: 'Excipient store' });

  const theo = [
    _scTheo(S, 'API content', "SUM(row.amount WHERE ing.function == 'Active Ingredient')", 'wt%', { desc: 'Label claim of active in the blend.', spec: { min: 20, max: 45 }, pinned: true }),
    _scTheo(S, 'Filler load', "SUM(row.amount WHERE ing.function == 'Filler')", 'wt%', { desc: 'MCC + lactose diluent.' }),
    _scTheo(S, 'Disintegrant load', "SUM(row.amount WHERE ing.function == 'Disintegrant')", 'wt%', { desc: 'Croscarmellose sodium.', spec: { min: 3, max: 8 } }),
    _scTheo(S, 'API:Filler', "[API content] / [Filler load]", '', { desc: 'Active-to-diluent ratio — references both parameters.', spec: { min: 0.3, max: 0.9 }, pinned: true }),
    _scTheo(S, 'Cost / kg', "SUM(row.amount * ing.cost) / SUM(row.amount)", 'USD/kg', { desc: 'Raw-material cost per kg of blend.', pinned: true }),
  ];

  const f250 = _scFormula(S, {
    key: 'tab-250', name: 'IR Tablet 250 mg — Standard', projectId: proj,
    family: 'Immediate release', application: 'Oral tablet', regulatoryCategory: 'Pharmaceutical',
    tags: ['immediate-release', 'oral', '250mg'], type: 'Tablet',
    description: '250 mg API immediate-release tablet, direct-compression blend.',
    rows: [
      { ing: api, amount: 25, role: 'Active Ingredient' }, { ing: mcc, amount: 41.5, role: 'Filler / binder' },
      { ing: lactose, amount: 27, role: 'Filler' }, { ing: ccs, amount: 5, role: 'Disintegrant' },
      { ing: mgst, amount: 1.5, role: 'Lubricant' },
    ],
    steps: ['Screen API + MCC + lactose + CCS through 30 mesh.', 'Blend 15 min in V-blender.', 'Add Mg stearate; blend 3 min.', 'Compress to 500 mg target, 10 kp hardness.'],
    theo,
  });
  const f400 = _scFormula(S, {
    key: 'tab-400', name: 'IR Tablet 400 mg — High dose', projectId: proj,
    family: 'Immediate release', application: 'Oral tablet', regulatoryCategory: 'Pharmaceutical',
    tags: ['immediate-release', 'oral', '400mg'], type: 'Tablet',
    description: 'Higher-dose variant; richer API, less diluent.',
    rows: [
      { ing: api, amount: 40, role: 'Active Ingredient' }, { ing: mcc, amount: 35, role: 'Filler / binder' },
      { ing: lactose, amount: 18.5, role: 'Filler' }, { ing: ccs, amount: 5, role: 'Disintegrant' },
      { ing: mgst, amount: 1.5, role: 'Lubricant' },
    ],
    steps: ['As 250 mg; longer final blend for higher drug load.'],
    theo,
  });

  const b250 = _scBatch(S, {
    key: 'rx-250-1', formulationId: f250, daysAgo: 120, targetQuantity: 100000, unit: 'tablet',
    unitMass: { value: 500, unit: 'mg' },   // 500 mg/tablet (per the compression step) → 100k × 500 mg = 50 kg
    description: 'Compression batch — 250 mg', equipmentUsed: 'Rotary Tablet Press', notes: 'Hardness 11 kp, friability 0.2%. Assay 99.4%.',
    actual: [
      { ing: api, amount: 24.9, role: 'Active Ingredient', devReason: 'lot-variation', devNote: 'API lot assay 99.4% — within blend tolerance.' },
      { ing: mcc, amount: 41.6, role: 'Filler / binder' }, { ing: lactose, amount: 27, role: 'Filler' },
      { ing: ccs, amount: 5, role: 'Disintegrant' }, { ing: mgst, amount: 1.5, role: 'Lubricant' },
    ],
  });
  const b400 = _scBatch(S, { key: 'rx-400-1', formulationId: f400, daysAgo: 96, targetQuantity: 60000, unit: 'tablet', unitMass: { value: 500, unit: 'mg' }, description: 'Compression batch — 400 mg', equipmentUsed: 'Rotary Tablet Press', notes: 'Hardness 13 kp; slightly slower disintegration.' });

  const s250 = _scSample(S, { key: 'rx-250-1-a', formulationId: f250, batchId: b250, daysAgo: 120, quantity: 200, unit: 'tablet', notes: 'Release + stability pull.' });
  const s400 = _scSample(S, { key: 'rx-400-1-a', formulationId: f400, batchId: b400, daysAgo: 96, quantity: 120, unit: 'tablet' });

  const tmpl = _scTemplate(S, {
    key: 'rx-qc', name: 'Tablet QC', description: 'Release + ICH stability panel for IR tablets.',
    params: [
      { name: 'API assay', unit: '%', min: 95, max: 105, method: 'HPLC (USP <621>)' },
      { name: 'Hardness', unit: 'kp', min: 8, max: 16, method: 'USP <1217>' },
      { name: 'Friability', unit: '%', max: 1.0, method: 'USP <1216>' },
      { name: 'Disintegration', unit: 'min', max: 15, method: 'USP <701>' },
      { name: 'Dissolution (30 min)', unit: '%', min: 80, method: 'USP <711> App. II' },
    ],
  });

  const rx = [
    { d: 120, assay: 99.4, hard: 11, fri: 0.2, dis: 4.5, dsl: 94, samp: s250, inst: 'Dissolution Apparatus II' },
    { d: 60,  assay: 99.0, hard: 11.5, fri: 0.2, dis: 5.2, dsl: 92, samp: s250, inst: 'Stability Chamber', note: '25°C/60%RH, 2 mo — within spec.' },
    { d: 20,  assay: 98.3, hard: 12.4, fri: 0.3, dis: 7.8, dsl: 86, samp: s250, inst: 'Stability Chamber', note: '40°C/75%RH accelerated — disintegration & release slowing (hardness creep).' },
  ];
  rx.forEach((p, i) => _scReport(S, {
    key: 'rx-250-' + i, sampleId: p.samp, templateId: tmpl, daysAgo: p.d, reportName: 'Tablet QC — ' + _scDate(p.d),
    instrument: p.inst, lab: 'QC Lab', notes: p.note || '',
    meas: [
      { p: 'API assay', v: p.assay, unit: '%', min: 95, max: 105, method: 'HPLC (USP <621>)' },
      { p: 'Hardness', v: p.hard, unit: 'kp', min: 8, max: 16 },
      { p: 'Friability', v: p.fri, unit: '%', max: 1.0 },
      { p: 'Disintegration', v: p.dis, unit: 'min', max: 15 },
      { p: 'Dissolution (30 min)', v: p.dsl, unit: '%', min: 80, method: 'USP <711> App. II' },
    ],
  }));
  _scReport(S, {
    key: 'rx-400-0', sampleId: s400, templateId: tmpl, daysAgo: 96, reportName: 'Tablet QC (400 mg) — ' + _scDate(96), instrument: 'Dissolution Apparatus II', lab: 'QC Lab',
    meas: [
      { p: 'API assay', v: 100.2, unit: '%', min: 95, max: 105 }, { p: 'Hardness', v: 13, unit: 'kp', min: 8, max: 16 },
      { p: 'Friability', v: 0.3, unit: '%', max: 1.0 }, { p: 'Disintegration', v: 8.5, unit: 'min', max: 15 },
      { p: 'Dissolution (30 min)', v: 83, unit: '%', min: 80 },
    ],
  });
  _scAudit(S, 'create', 'formulation', f250, 'Created IR Tablet 250 mg', 120);
}

// ============================================================
// PROJECT 5 — Household & Industrial cleaning (surfactant cleaner)
// ============================================================
function _scClean(S) {
  const proj = _scProject(S, {
    key: 'clean', name: 'Household & Industrial — Surfactant Cleaner',
    lead: 'Owen Brooks', startDate: _scDate(135),
    description: 'Dilutable surfactant cleaners: an everyday all-purpose citrus spray, a heavy-duty degreaser, and a QAC sanitizer dosed by active biocide. Tracks total surfactant, active matter, surfactant-to-builder ratio, and pH / foam stability.',
  });

  _scEquip(S, { key: 'propmix', name: 'Propeller Mixer', model: 'Lightnin XJ', manufacturer: 'SPX', category: 'Mixing & dispersion', assetTag: 'CLN-MIX-01' });
  _scEquip(S, { key: 'phmeter', name: 'Benchtop pH Meter', model: 'SevenCompact', manufacturer: 'Mettler Toledo', category: 'Analytical', assetTag: 'CLN-ANL-01', cal: { every: 6, log: [[30, 'pass', 'Demo User', 'Electrode slope 97.9%.']] } });
  _scEquip(S, { key: 'rossfoam', name: 'Ross–Miles Foam Column', model: 'RM-100', manufacturer: 'Phipps & Bird', category: 'Surface', assetTag: 'CLN-SRF-01' });

  const waterC = _scIng(S, { key: 'water-c', name: 'Water (DI) — cleaning', cas: '7732-18-5', supplier: 'In-house', grade: 'Tech', state: 'Liquid', function: 'Solvent', class: 'small-molecule', density: 1.0, cost: 0.01, custom: [{ name: 'solids', value: 0 }] });
  const slesC = _scIng(S, {
    key: 'sles-c', name: 'Sodium Laureth Sulfate (70%)', cas: '9004-82-4', supplier: 'Stepan', grade: 'Tech',
    state: 'Liquid', function: 'Surfactant', class: 'surfactant', density: 1.05, cost: 1.4,
    surfactantDetails: { type: 'Anionic', activeMatter: 70, hlb: 40 },
    safety: _scSafety(['exclamation'], 'Warning', ['H315', 'H319'], ['P280', 'P305']),
    regulatory: _scReg([['TSCA', 'listed'], ['DSL', 'listed']]),
    custom: [{ name: 'solids', value: 70 }], stockOnHand: 210, stockUnit: 'kg', reorderThreshold: 60,
  });
  const capb = _scIng(S, { key: 'capb-c', name: 'Cocamidopropyl Betaine (30%)', cas: '61789-40-0', supplier: 'Solvay', grade: 'Tech', state: 'Liquid', function: 'Surfactant', class: 'surfactant', density: 1.04, cost: 1.9, surfactantDetails: { type: 'Amphoteric', activeMatter: 30, hlb: 13 }, custom: [{ name: 'solids', value: 30 }], stockOnHand: 90, stockUnit: 'kg', reorderThreshold: 25 });
  const naCit = _scIng(S, { key: 'na-citrate', name: 'Sodium Citrate', cas: '68-04-2', supplier: 'Jungbunzlauer', grade: 'Tech', state: 'Solid', function: 'Builder', class: 'small-molecule', density: 1.7, mw: 258.1, cost: 1.2, custom: [{ name: 'solids', value: 100 }], stockOnHand: 60, stockUnit: 'kg', reorderThreshold: 20 });
  const citC = _scIng(S, { key: 'citric-c', name: 'Citric Acid', cas: '77-92-9', supplier: 'Jungbunzlauer', grade: 'Tech', state: 'Solid', function: 'pH Adjuster', class: 'small-molecule', density: 1.66, mw: 192.1, cost: 1.1, custom: [{ name: 'solids', value: 100 }], stockOnHand: 40, stockUnit: 'kg', reorderThreshold: 12 });
  const bitC = _scIng(S, {
    key: 'bit-c', name: 'Benzisothiazolinone (preservative)', cas: '2634-33-5', supplier: 'Thor', grade: 'Tech',
    state: 'Liquid', function: 'Preservative', class: 'small-molecule', density: 1.0, cost: 12.0,
    safety: _scSafety(['exclamation', 'corrosion', 'environment'], 'Danger', ['H302', 'H317', 'H318', 'H400'], ['P273', 'P280', 'P305']),
    regulatory: _scReg([['EPA-FIFRA', 'registered'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 20 }], stockOnHand: 5, stockUnit: 'kg', reorderThreshold: 2,
  });
  const fragC = _scIng(S, { key: 'frag-c', name: 'Citrus Fragrance', cas: '', supplier: 'Firmenich', grade: 'Tech', state: 'Liquid', function: 'Fragrance', class: 'fragrance', density: 0.95, cost: 25.0, safety: _scSafety(['exclamation', 'environment'], 'Warning', ['H317', 'H412'], ['P273']), custom: [{ name: 'solids', value: 100 }], stockOnHand: 6, stockUnit: 'kg', reorderThreshold: 2 });
  const bgly = _scIng(S, { key: 'butyl-glycol', name: 'Butyl Glycol (2-butoxyethanol)', cas: '111-76-2', supplier: 'Dow', grade: 'Tech', state: 'Liquid', function: 'Solvent', class: 'small-molecule', density: 0.9, mw: 118.2, cost: 1.6, safety: _scSafety(['exclamation'], 'Warning', ['H302', 'H315', 'H319'], ['P280']), custom: [{ name: 'solids', value: 0 }], stockOnHand: 30, stockUnit: 'kg', reorderThreshold: 10 });
  // Quaternary-ammonium sanitizer active, supplied at 50% active — the marquee
  // example for purity-corrected weigh-out: dosed by ACTIVE content, so a batch
  // grosses the weighed amount up to as-supplied and the q.s. water absorbs it.
  const bkc = _scIng(S, {
    key: 'bkc-c', name: 'Benzalkonium Chloride (50%)', cas: '8001-54-5', supplier: 'Stepan', grade: 'Tech',
    state: 'Liquid', function: 'Biocide', class: 'small-molecule', density: 0.98, cost: 3.6, purity: 50,
    safety: _scSafety(['exclamation', 'corrosion', 'environment'], 'Danger', ['H302', 'H314', 'H400'], ['P280', 'P305']),
    regulatory: _scReg([['EPA-FIFRA', 'registered'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 50 }], stockOnHand: 25, stockUnit: 'kg', reorderThreshold: 8,
    notes: 'Supplied at 50% active in water. Dose by ACTIVE benzalkonium content — TTLab grosses the weigh-out up to the as-supplied amount using the Purity (% active) field.',
  });

  _scLot(S, { ingredientId: slesC, lotNumber: 'SLES-3380', qtyReceived: 200, qtyRemaining: 132, unit: 'kg', supplier: 'Stepan', receivedDaysAgo: 35, expiryDate: _scAhead(365), unitCost: 1.4, location: 'Surfactant store' });
  _scLot(S, { ingredientId: bitC, lotNumber: 'BIT-9912', qtyReceived: 5, qtyRemaining: 2.2, unit: 'kg', supplier: 'Thor', receivedDaysAgo: 25, expiryDate: _scAhead(45), unitCost: 12.0, location: 'Biocide cabinet' });
  _scLot(S, { ingredientId: bkc, lotNumber: 'BKC-2207', qtyReceived: 25, qtyRemaining: 18, unit: 'kg', supplier: 'Stepan', receivedDaysAgo: 20, expiryDate: _scAhead(540), unitCost: 3.6, location: 'Biocide cabinet' });

  const theo = [
    _scTheo(S, 'Total surfactant', "SUM(row.amount WHERE ing.class == 'surfactant')", 'wt%', { desc: 'As-supplied surfactant (SLES + betaine).', pinned: true }),
    _scTheo(S, 'Active matter', "SUM(row.amount * ing.solids / 100)", 'wt%', { desc: 'Non-volatile actives across the whole formula.', pinned: true }),
    _scTheo(S, 'Builder load', "SUM(row.amount WHERE ing.function == 'Builder')", 'wt%', { desc: 'Sodium citrate sequestrant.' }),
    _scTheo(S, 'Surfactant:Builder', "[Total surfactant] / [Builder load]", '', { desc: 'Cleaning-to-sequestration balance — references both parameters.', pinned: true }),
    _scTheo(S, 'Cost / kg', "SUM(row.amount * ing.cost) / SUM(row.amount)", 'USD/kg', { desc: 'Raw-material cost per kg.', pinned: true }),
  ];

  const fAllpurpose = _scFormula(S, {
    key: 'apc-citrus', name: 'All-Purpose Cleaner — Citrus', projectId: proj,
    family: 'Hard-surface cleaner', application: 'Spray cleaner', regulatoryCategory: 'Consumer',
    tags: ['all-purpose', 'dilutable', 'citrus'], type: 'Cleaner',
    description: 'Everyday hard-surface spray; mild surfactant system, citrate builder, pH ~6.',
    qsWater: waterC,
    rows: [
      { ing: slesC, amount: 8, role: 'Anionic surfactant' }, { ing: capb, amount: 4, role: 'Amphoteric surfactant' },
      { ing: naCit, amount: 2, role: 'Builder' }, { ing: citC, amount: 0.5, role: 'pH Adjuster' },
      { ing: bitC, amount: 0.1, role: 'Preservative' }, { ing: fragC, amount: 0.3, role: 'Fragrance' },
    ],
    steps: ['Charge water; add SLES + betaine under gentle stir (avoid foam).', 'Dissolve sodium citrate; adjust pH ~6 with citric acid.', 'Add preservative + fragrance; QS to 100.'],
    theo,
  });
  const fDegreaser = _scFormula(S, {
    key: 'degreaser', name: 'Heavy-Duty Degreaser', projectId: proj,
    family: 'Hard-surface cleaner', application: 'Degreaser', regulatoryCategory: 'Industrial',
    tags: ['degreaser', 'solvent-boosted', 'industrial'], type: 'Cleaner',
    description: 'Glycol-ether-boosted degreaser for shop floors; higher surfactant + builder.',
    qsWater: waterC,
    rows: [
      { ing: slesC, amount: 12, role: 'Anionic surfactant' }, { ing: capb, amount: 6, role: 'Amphoteric surfactant' },
      { ing: bgly, amount: 3, role: 'Coupling solvent' }, { ing: naCit, amount: 3, role: 'Builder' },
      { ing: citC, amount: 0.8, role: 'pH Adjuster' }, { ing: bitC, amount: 0.1, role: 'Preservative' },
      { ing: fragC, amount: 0.4, role: 'Fragrance' },
    ],
    steps: ['Charge water; add surfactants, then butyl glycol.', 'Dissolve citrate; adjust pH; preserve + fragrance; QS to 100.'],
    theo,
  });
  // Purity showcase: BKC is dosed by ACTIVE (0.5 wt%) but supplied at 50%, so the
  // batch weigh-out grosses it up to 1.0 wt% as-supplied. The water row carries
  // the exact QS_ROLE ('Balance (q.s.)') so the weigh-out sets it to hold the
  // batch at target, absorbing the +0.5 wt% gross-up. Composition sums to 100.
  const sanTheo = [
    _scTheo(S, 'Active QAC', "SUM(row.amount WHERE ing.function == 'Biocide')", 'wt%', { desc: 'Benzalkonium chloride as ACTIVE content. The batch weigh-out grosses this up to as-supplied via the ingredient Purity (50%), and the q.s. water balances back to target.', pinned: true }),
    _scTheo(S, 'Cost / kg', "SUM(row.amount * ing.cost) / SUM(row.amount)", 'USD/kg', { desc: 'Raw-material cost per kg.', pinned: true }),
  ];
  const fSanitizer = _scFormula(S, {
    key: 'sanitizer-qac', name: 'Antibacterial Surface Sanitizer — QAC', projectId: proj,
    family: 'Hard-surface cleaner', application: 'Sanitizer', regulatoryCategory: 'Consumer',
    tags: ['sanitizer', 'antibacterial', 'no-rinse', 'dose-by-active'], type: 'Cleaner',
    description: 'No-rinse QAC sanitizer dosed by ACTIVE benzalkonium chloride. Because the BKC concentrate is 50% active, TTLab grosses up its weigh-out to the as-supplied amount and the q.s. water balance row holds the batch at target.',
    rows: [
      { ing: waterC, amount: 98.2, role: 'Balance (q.s.)' },
      { ing: bkc, amount: 0.5, role: 'Biocide (active)' },
      { ing: capb, amount: 1.0, role: 'Wetting surfactant' },
      { ing: citC, amount: 0.1, role: 'pH Adjuster' },
      { ing: fragC, amount: 0.2, role: 'Fragrance' },
    ],
    steps: ['Charge ~90% of the water.', 'Add BKC — weigh the grossed-up as-supplied amount, not the active target — then the wetting surfactant.', 'Adjust pH ~6.5 with citric acid; add fragrance.', 'Q.s. to target with the balance water.'],
    theo: sanTheo,
  });

  const bApc = _scBatch(S, {
    key: 'cln-apc-1', formulationId: fAllpurpose, daysAgo: 110, targetQuantity: 20000, unit: 'g',
    description: 'Pilot — All-Purpose Citrus', equipmentUsed: 'Propeller Mixer', notes: 'pH 6.1; clear; Ross–Miles foam 145 mm.',
    actual: [
      { ing: waterC, amount: 85.0, role: 'Solvent' }, { ing: slesC, amount: 8.1, role: 'Anionic surfactant', devReason: 'scale-precision', devNote: 'Dosed 8.1 vs 8.0 target.' },
      { ing: capb, amount: 4, role: 'Amphoteric surfactant' }, { ing: naCit, amount: 2, role: 'Builder' },
      { ing: citC, amount: 0.5, role: 'pH Adjuster' }, { ing: bitC, amount: 0.1, role: 'Preservative' }, { ing: fragC, amount: 0.3, role: 'Fragrance' },
    ],
  });
  const bDeg = _scBatch(S, { key: 'cln-deg-1', formulationId: fDegreaser, daysAgo: 80, targetQuantity: 15000, unit: 'g', description: 'Pilot — Heavy-Duty Degreaser', equipmentUsed: 'Propeller Mixer', notes: 'pH 6.4; cuts motor oil in 30 s soak.' });
  // Planned-only (no as-prepared) so the weigh-out sheet cleanly shows the purity
  // gross-up: 10 kg target → BKC active 50 g, weighed 100 g of 50% concentrate,
  // q.s. water 9.77 kg (absorbs the +50 g), total holds at 10 kg.
  const bSan = _scBatch(S, {
    key: 'cln-san-1', formulationId: fSanitizer, daysAgo: 24, targetQuantity: 10, unit: 'kg',
    description: 'Pilot — QAC Sanitizer (purity-corrected weigh-out)', equipmentUsed: 'Propeller Mixer',
    notes: 'BKC dosed by active: target 0.5% active = 50 g in 10 kg; weighed 100 g of the 50% concentrate; q.s. water absorbed the +50 g so the batch held at 10 kg.',
  });

  const sApc = _scSample(S, { key: 'cln-apc-1-a', formulationId: fAllpurpose, batchId: bApc, daysAgo: 110, quantity: 500, unit: 'mL' });
  const sDeg = _scSample(S, { key: 'cln-deg-1-a', formulationId: fDegreaser, batchId: bDeg, daysAgo: 80, quantity: 500, unit: 'mL' });

  const tmpl = _scTemplate(S, {
    key: 'cln-qc', name: 'Cleaner QC', description: 'Release + storage-stability panel for liquid cleaners.',
    params: [
      { name: 'pH', unit: '', min: 5.5, max: 7.5, method: 'In-house' },
      { name: 'Viscosity', unit: 'cP', min: 5, max: 80, method: 'Brookfield' },
      { name: 'Active matter', unit: '%', min: 3, max: 25, method: 'Titration' },
      { name: 'Foam height (Ross–Miles)', unit: 'mm', min: 80, method: 'ASTM D1173' },
      { name: 'Appearance', unit: '', type: 'categorical', required: false },
    ],
  });

  const cl = [
    { d: 110, ph: 6.1, vis: 18, am: 5.6, foam: 145, app: 'Clear', samp: sApc, inst: 'Benchtop pH Meter' },
    { d: 45,  ph: 6.0, vis: 19, am: 5.6, foam: 140, app: 'Clear', samp: sApc, inst: 'Stability Chamber', note: '40°C/4 wk — stable, no phase separation.' },
  ];
  cl.forEach((p, i) => _scReport(S, {
    key: 'cln-apc-' + i, sampleId: p.samp, templateId: tmpl, daysAgo: p.d, reportName: 'APC QC — ' + _scDate(p.d), instrument: p.inst, lab: 'In-house QC', notes: p.note || '',
    meas: [
      { p: 'pH', v: p.ph, min: 5.5, max: 7.5 }, { p: 'Viscosity', v: p.vis, unit: 'cP', min: 5, max: 80 },
      { p: 'Active matter', v: p.am, unit: '%', min: 3, max: 25 }, { p: 'Foam height (Ross–Miles)', v: p.foam, unit: 'mm', min: 80 },
      { p: 'Appearance', v: p.app },
    ],
  }));
  _scReport(S, { key: 'cln-deg-0', sampleId: sDeg, templateId: tmpl, daysAgo: 80, reportName: 'Degreaser QC — ' + _scDate(80), instrument: 'Benchtop pH Meter', lab: 'In-house QC',
    meas: [ { p: 'pH', v: 6.4, min: 5.5, max: 7.5 }, { p: 'Viscosity', v: 22, unit: 'cP', min: 5, max: 80 }, { p: 'Active matter', v: 8.5, unit: '%', min: 3, max: 25 }, { p: 'Foam height (Ross–Miles)', v: 120, unit: 'mm', min: 80 }, { p: 'Appearance', v: 'Clear' } ] });
  _scAudit(S, 'create', 'formulation', fAllpurpose, 'Created All-Purpose Cleaner — Citrus', 110);
  _scAudit(S, 'create', 'formulation', fSanitizer, 'Created Antibacterial Surface Sanitizer — QAC', 26);
}

// ============================================================
// PROJECT 6 — Adhesives & sealants (waterborne acrylic PSA)
// ============================================================
function _scAdhesive(S) {
  const proj = _scProject(S, {
    key: 'adhesive', name: 'Adhesives & Sealants — Waterborne PSA',
    lead: 'Lena Vogt', startDate: _scDate(125),
    description: 'Waterborne acrylic pressure-sensitive adhesives: a label grade and a high-tack tape grade. Tracks solids (NV), tackifier-to-binder ratio, and peel/tack/shear performance.',
  });

  _scEquip(S, { key: 'dissolver', name: 'Lab Dissolver', model: 'Dispermat LC', manufacturer: 'VMA-Getzmann', category: 'Mixing & dispersion', assetTag: 'ADH-MIX-01' });
  _scEquip(S, { key: 'coater', name: 'Bench Coater / Drawdown', model: 'K-Control 626', manufacturer: 'RK PrintCoat', category: 'Coating', assetTag: 'ADH-COA-01' });
  _scEquip(S, { key: 'peeltest', name: 'Peel/Tack Tester', model: 'TA.XTplus', manufacturer: 'Stable Micro Systems', category: 'Mechanical', assetTag: 'ADH-MEC-01', cal: { every: 12, log: [[95, 'pass', 'Stable Micro Systems', 'Load cell and distance verified.', 'SMS-26-0309']] } });
  // Tg is measured by DSC in both the PSA and Interior Paint panels, so the demo
  // lab needs to actually own one — otherwise those measurements can't attribute.
  _scEquip(S, { key: 'dsc', name: 'Differential Scanning Calorimeter (DSC)', model: 'DSC 250', manufacturer: 'TA Instruments', category: 'Analytical', assetTag: 'ADH-ANL-01', cal: { every: 12, log: [[160, 'pass', 'TA Instruments', 'Indium onset 156.6 °C, enthalpy 28.6 J/g.', 'TA-26-0101']] } });
  _scEquip(S, { key: 'oven', name: 'Convection Oven', model: 'UF110', manufacturer: 'Memmert', category: 'Thermal', assetTag: 'ADH-THM-01', cal: { every: 12, log: [[140, 'pass', 'Demo User', 'Three-point temperature check at 60 / 105 / 150 °C, ±1 °C.']] } });

  const waterA = _scIng(S, { key: 'water-a', name: 'Water (DI) — adhesives', cas: '7732-18-5', supplier: 'In-house', grade: 'Tech', state: 'Liquid', function: 'Solvent', class: 'small-molecule', density: 1.0, cost: 0.01, custom: [{ name: 'solids', value: 0 }] });
  const acryl = _scIng(S, {
    key: 'acryl-emul', name: 'Acrylic Emulsion (PSA base, 55%)', cas: '', supplier: 'BASF', grade: 'Tech',
    state: 'Liquid', function: 'Binder', class: 'polymer', density: 1.05, cost: 2.1,
    polymerDetails: { tg: -45, backbone: '2-EHA / BA / AA', monomerRatio: '60/35/5' },
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 55 }], stockOnHand: 180, stockUnit: 'kg', reorderThreshold: 50,
  });
  const tack = _scIng(S, { key: 'tackifier', name: 'Tackifier Dispersion (rosin ester, 50%)', cas: '', supplier: 'Kraton', grade: 'Tech', state: 'Liquid', function: 'Tackifier', class: 'polymer', density: 1.0, cost: 2.8, polymerDetails: { tg: 35, backbone: 'Rosin ester' }, custom: [{ name: 'solids', value: 50 }], stockOnHand: 70, stockUnit: 'kg', reorderThreshold: 20 });
  const wetA = _scIng(S, { key: 'wetting-a', name: 'Wetting Agent (nonionic)', cas: '', supplier: 'Evonik', grade: 'Tech', state: 'Liquid', function: 'Surfactant', class: 'surfactant', density: 1.0, cost: 3.5, surfactantDetails: { type: 'Nonionic', activeMatter: 100, hlb: 13 }, custom: [{ name: 'solids', value: 100 }], stockOnHand: 12, stockUnit: 'kg', reorderThreshold: 4 });
  const defoamA = _scIng(S, { key: 'defoam-a', name: 'Mineral-Oil Defoamer — adhesives', cas: '', supplier: 'BYK', grade: 'Tech', state: 'Liquid', function: 'Defoamer', class: 'small-molecule', density: 0.92, cost: 4.0, custom: [{ name: 'solids', value: 100 }], stockOnHand: 2.4, stockUnit: 'kg', reorderThreshold: 3 });
  const thickA = _scIng(S, { key: 'thick-a', name: 'ASE Thickener (30%)', cas: '', supplier: 'Dow', grade: 'Tech', state: 'Liquid', function: 'Thickener', class: 'polymer', density: 1.0, cost: 5.0, custom: [{ name: 'solids', value: 30 }], stockOnHand: 10, stockUnit: 'kg', reorderThreshold: 3 });
  const ammoniaA = _scIng(S, { key: 'ammonia-a', name: 'Ammonia Solution (25%) — adhesives', cas: '1336-21-6', supplier: 'Brenntag', grade: 'Tech', state: 'Liquid', function: 'pH Adjuster', class: 'small-molecule', density: 0.9, cost: 0.8, safety: _scSafety(['corrosion', 'environment', 'exclamation'], 'Danger', ['H314', 'H335', 'H400'], ['P280', 'P305']), custom: [{ name: 'solids', value: 25 }], stockOnHand: 20, stockUnit: 'kg', reorderThreshold: 6 });

  _scLot(S, { ingredientId: acryl, lotNumber: 'ACX-5521', qtyReceived: 200, qtyRemaining: 118, unit: 'kg', supplier: 'BASF', receivedDaysAgo: 40, expiryDate: _scAhead(180), unitCost: 2.1, location: 'Cold store (5–30°C)' });
  _scLot(S, { ingredientId: tack, lotNumber: 'TKF-2207', qtyReceived: 60, qtyRemaining: 41, unit: 'kg', supplier: 'Kraton', receivedDaysAgo: 30, expiryDate: _scAhead(150), unitCost: 2.8, location: 'Resin store' });

  const theo = [
    _scTheo(S, 'Solids (NV)', "SUM(row.amount * ing.solids) / 100", 'wt%', { desc: 'Non-volatile content — dry adhesive after water flash-off.', spec: { min: 45, max: 62 }, pinned: true }),
    _scTheo(S, 'Binder', "SUM(row.amount WHERE ing.function == 'Binder')", 'wt%', { desc: 'Acrylic emulsion (as supplied).' }),
    _scTheo(S, 'Tackifier', "SUM(row.amount WHERE ing.function == 'Tackifier')", 'wt%', { desc: 'Tackifier dispersion (as supplied).' }),
    _scTheo(S, 'Tackifier:Binder', "[Tackifier] / [Binder]", '', { desc: 'Tack-vs-cohesion lever — references both parameters.', spec: { min: 0.2, max: 0.6 }, pinned: true }),
    _scTheo(S, 'Cost / kg', "SUM(row.amount * ing.cost) / SUM(row.amount)", 'USD/kg', { desc: 'Raw-material cost per kg (wet).', pinned: true }),
  ];

  const fLabel = _scFormula(S, {
    key: 'psa-label', name: 'Waterborne PSA — Label', projectId: proj,
    family: 'Pressure-sensitive adhesive', application: 'Label coating', regulatoryCategory: 'Industrial',
    tags: ['PSA', 'waterborne', 'label'], type: 'Adhesive',
    description: 'Permanent label PSA; balanced tack and peel on paper face stock.',
    qsWater: waterA,
    rows: [
      { ing: acryl, amount: 70, role: 'Binder' }, { ing: tack, amount: 18, role: 'Tackifier' },
      { ing: wetA, amount: 0.5, role: 'Wetting agent' }, { ing: defoamA, amount: 0.3, role: 'Defoamer' },
      { ing: thickA, amount: 1.5, role: 'Thickener' }, { ing: ammoniaA, amount: 0.2, role: 'pH Adjuster' },
    ],
    steps: ['Charge acrylic emulsion; add wetting agent + defoamer under low shear.', 'Blend in tackifier dispersion slowly.', 'Adjust pH to 7.5–8.5 with ammonia; thicken to ~1500 cP; QS to 100.'],
    theo,
  });
  const fTape = _scFormula(S, {
    key: 'psa-tape', name: 'Waterborne PSA — Tape (high tack)', projectId: proj,
    family: 'Pressure-sensitive adhesive', application: 'Tape coating', regulatoryCategory: 'Industrial',
    tags: ['PSA', 'waterborne', 'tape', 'high-tack'], type: 'Adhesive',
    description: 'High-tack packaging-tape PSA; richer tackifier for aggressive grab.',
    qsWater: waterA,
    rows: [
      { ing: acryl, amount: 60, role: 'Binder' }, { ing: tack, amount: 28, role: 'Tackifier' },
      { ing: wetA, amount: 0.5, role: 'Wetting agent' }, { ing: defoamA, amount: 0.3, role: 'Defoamer' },
      { ing: thickA, amount: 2.0, role: 'Thickener' }, { ing: ammoniaA, amount: 0.2, role: 'pH Adjuster' },
    ],
    steps: ['As label grade; higher tackifier loading, slightly higher thickener.'],
    theo,
  });

  const bLabel = _scBatch(S, {
    key: 'adh-label-1', formulationId: fLabel, daysAgo: 115, targetQuantity: 10000, unit: 'g',
    description: 'Pilot — Label PSA', equipmentUsed: 'Lab Dissolver', notes: 'NV 49.6%; pH 8.1; 1480 cP. Coated @ 20 g/m².',
    actual: [
      { ing: waterA, amount: 9.6, role: 'Solvent' }, { ing: acryl, amount: 70, role: 'Binder' },
      { ing: tack, amount: 18, role: 'Tackifier', devReason: 'lot-variation', devNote: 'Tackifier lot TKF-2207 solids 49.2% — within tolerance.' },
      { ing: wetA, amount: 0.5, role: 'Wetting agent' }, { ing: defoamA, amount: 0.3, role: 'Defoamer' },
      { ing: thickA, amount: 1.5, role: 'Thickener' }, { ing: ammoniaA, amount: 0.2, role: 'pH Adjuster' },
    ],
  });
  const bTape = _scBatch(S, { key: 'adh-tape-1', formulationId: fTape, daysAgo: 85, targetQuantity: 8000, unit: 'g', description: 'Pilot — Tape PSA', equipmentUsed: 'Lab Dissolver', notes: 'Aggressive tack; lower shear hold as expected.' });

  const sLabel = _scSample(S, { key: 'adh-label-1-a', formulationId: fLabel, batchId: bLabel, daysAgo: 115, quantity: 300, unit: 'g' });
  const sTape = _scSample(S, { key: 'adh-tape-1-a', formulationId: fTape, batchId: bTape, daysAgo: 85, quantity: 300, unit: 'g' });

  const tmpl = _scTemplate(S, {
    key: 'adh-qc', name: 'PSA QC', description: 'Release + aging panel for waterborne PSAs.',
    params: [
      { name: 'Solids (NV)', unit: '%', min: 45, max: 62, method: 'Oven 1 h / 105°C' },
      { name: 'Viscosity', unit: 'cP', min: 800, max: 3000, method: 'Brookfield RV' },
      { name: 'pH', unit: '', min: 7.5, max: 8.8, method: 'In-house' },
      { name: 'Peel (180°, paper)', unit: 'N/25mm', min: 4, method: 'FINAT FTM 1' },
      { name: 'Loop tack', unit: 'N', min: 3, method: 'FINAT FTM 9' },
      { name: 'Shear (hold)', unit: 'min', min: 200, method: 'FINAT FTM 8' },
      { name: 'Glass transition (Tg, DSC)', unit: '°C', min: -40, max: -20, method: 'ASTM E1356 (DSC)' },
    ],
  });

  const ad = [
    { d: 115, nv: 49.6, vis: 1480, ph: 8.1, peel: 6.8, tack: 5.2, shear: 950, tg: -31, samp: sLabel, inst: 'Peel/Tack Tester' },
    { d: 45,  nv: 49.5, vis: 1560, ph: 8.0, peel: 6.5, tack: 5.0, shear: 870, tg: -30, samp: sLabel, inst: 'Oven (50°C aged)', note: '50°C/6 wk heat-age — slight viscosity rise, peel holding.' },
  ];
  ad.forEach((p, i) => _scReport(S, {
    key: 'adh-label-' + i, sampleId: p.samp, templateId: tmpl, daysAgo: p.d, reportName: 'Label PSA QC — ' + _scDate(p.d), instrument: p.inst, lab: 'In-house QC', notes: p.note || '',
    meas: [
      { p: 'Solids (NV)', v: p.nv, unit: '%', min: 45, max: 62 }, { p: 'Viscosity', v: p.vis, unit: 'cP', min: 800, max: 3000 },
      { p: 'pH', v: p.ph, min: 7.5, max: 8.8 }, { p: 'Peel (180°, paper)', v: p.peel, unit: 'N/25mm', min: 4 },
      { p: 'Loop tack', v: p.tack, unit: 'N', min: 3 }, { p: 'Shear (hold)', v: p.shear, unit: 'min', min: 200 },
      { p: 'Glass transition (Tg, DSC)', v: p.tg, unit: '°C', min: -40, max: -20, method: 'ASTM E1356 (DSC)' },
    ],
  }));
  _scReport(S, { key: 'adh-tape-0', sampleId: sTape, templateId: tmpl, daysAgo: 85, reportName: 'Tape PSA QC — ' + _scDate(85), instrument: 'Peel/Tack Tester', lab: 'In-house QC',
    meas: [ { p: 'Solids (NV)', v: 51.2, unit: '%', min: 45, max: 62 }, { p: 'Viscosity', v: 1850, unit: 'cP', min: 800, max: 3000 }, { p: 'pH', v: 8.0, min: 7.5, max: 8.8 }, { p: 'Peel (180°, paper)', v: 9.1, unit: 'N/25mm', min: 4 }, { p: 'Loop tack', v: 7.4, unit: 'N', min: 3 }, { p: 'Shear (hold)', v: 240, unit: 'min', min: 200 }, { p: 'Glass transition (Tg, DSC)', v: -25, unit: '°C', min: -40, max: -20, method: 'ASTM E1356 (DSC)' } ] });
  _scAudit(S, 'create', 'formulation', fLabel, 'Created Waterborne PSA — Label', 115);
}

// ============================================================
// PROJECT 8 — 2K epoxy floor coating (reactive chemistry, 28 Oct)
// ============================================================
// Shows js/reactive.js end to end: ingredients with their datasheet groups (EEW, MW × active H), a Part A and a
// Part B, and five kits mixed at amine H : epoxy index 90 / 95 / 100 / 105 / 110, each made, sampled and cured. The
// cure results peak at 100, so the DOE Matrix plots hardness and Tg against the index (an ƒx column) as the classic
// curve. The index-100 kit's first batch was weighed short on Part B (as weighed 92 against planned 100, amber), held
// at QC and remade; the remake carries its cure results.
function _scEpoxy(S) {
  const proj = _scProject(S, {
    key: 'epoxy', name: 'Industrial Coatings — 2K Epoxy Floor',
    lead: 'Priya Natarajan', startDate: _scDate(70),
    description: 'Solvent-free 2K epoxy floor coating, Part A resin + Part B amine hardener. An index ladder (90–110) maps hardness, Tg, pot life and abrasion against the mix ratio.',
  });
  _scEquip(S, { key: 'durometer', name: 'Shore D Durometer', model: 'HD3000', manufacturer: 'Hildebrand', category: 'Mechanical', assetTag: 'EPX-MEC-01', cal: { every: 12, log: [[60, 'pass', 'Demo User', 'Test blocks 30 / 60 / 90 D within ±1.']] } });
  _scEquip(S, { key: 'geltimer', name: 'Gel Timer', model: 'GT-5', manufacturer: 'Techne', category: 'Thermal', assetTag: 'EPX-THM-01' });
  _scEquip(S, { key: 'taber', name: 'Taber Abraser', model: '5135', manufacturer: 'Taber Industries', category: 'Mechanical', assetTag: 'EPX-MEC-02' });

  const resin = _scIng(S, {
    key: 'epoxy-ler', name: 'Liquid Epoxy Resin (BPA, EEW 187)', cas: '25068-38-6', supplier: 'Olin', grade: 'Coatings',
    state: 'Liquid', function: 'Epoxy resin|Binder', class: 'polymer', density: 1.16, cost: 3.4,
    safety: _scSafety(['exclamation', 'environment'], 'Warning', ['H315', 'H317', 'H319', 'H411'], ['P261', 'P280', 'P305']),
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 100, unit: '%' }], stockOnHand: 140, stockUnit: 'kg', reorderThreshold: 60,
    reactiveGroups: [{ group: 'epoxy', basis: 'eew', value: 187 }],
    notes: 'Standard liquid BPA epoxy resin; EEW 182–192 on the datasheet, 187 typical.',
  });
  const diluent = _scIng(S, {
    key: 'epoxy-diluent', name: 'C12–C14 Alkyl Glycidyl Ether', cas: '68609-97-2', supplier: 'Hexion', grade: 'Coatings',
    state: 'Liquid', function: 'Reactive diluent', class: 'mixture', density: 0.89, cost: 4.1,
    safety: _scSafety(['exclamation'], 'Warning', ['H315', 'H317'], ['P261', 'P280']),
    custom: [{ name: 'solids', value: 100, unit: '%' }], reactiveGroups: [{ group: 'epoxy', basis: 'eew', value: 285 }],
  });
  const baso4 = _scIng(S, { key: 'epoxy-baso4', name: 'Barium Sulfate (blanc fixe)', cas: '7727-43-7', supplier: 'Sachtleben', grade: 'Coatings', state: 'Powder', function: 'Filler', class: 'pigment', density: 4.4, cost: 0.6, custom: [{ name: 'solids', value: 100, unit: '%' }] });
  const silica = _scIng(S, { key: 'epoxy-silica', name: 'Fumed Silica (hydrophobic) — epoxy', cas: '68611-44-9', supplier: 'Evonik', grade: 'Coatings', state: 'Powder', function: 'Rheology Modifier', class: 'pigment', density: 2.2, cost: 14, custom: [{ name: 'solids', value: 100, unit: '%' }] });
  const defoam = _scIng(S, { key: 'epoxy-defoam', name: 'Polymeric Defoamer — epoxy', cas: '', supplier: 'BYK', grade: 'Coatings', state: 'Liquid', function: 'Defoamer', class: 'mixture', density: 0.9, cost: 9, custom: [{ name: 'solids', value: 100, unit: '%' }] });
  const ipda = _scIng(S, {
    key: 'epoxy-ipda', name: 'Isophorone Diamine (IPDA)', cas: '2855-13-2', supplier: 'Evonik', grade: 'Technical',
    state: 'Liquid', function: 'Epoxy hardener', class: 'small-molecule', density: 0.922, mw: 170.3, cost: 6.2,
    smiles: 'CC1(C)CC(N)CC(C)(CN)C1',
    safety: _scSafety(['corrosion', 'exclamation'], 'Danger', ['H302', 'H312', 'H314', 'H317', 'H412'], ['P260', 'P280', 'P303', 'P305']),
    regulatory: _scReg([['TSCA', 'listed'], ['REACH', 'listed']]),
    custom: [{ name: 'solids', value: 100, unit: '%' }], stockOnHand: 38, stockUnit: 'kg', reorderThreshold: 15,
    reactiveGroups: [{ group: 'amineH', basis: 'f', value: 4 }],
    notes: 'Cycloaliphatic diamine: 4 active H, AHEW 42.6.',
  });
  const benzyl = _scIng(S, { key: 'epoxy-benzyl', name: 'Benzyl Alcohol (plasticizer)', cas: '100-51-6', supplier: 'Lanxess', grade: 'Technical', state: 'Liquid', function: 'Plasticizer|Accelerator', class: 'small-molecule', density: 1.045, mw: 108.14, cost: 2.9, safety: _scSafety(['exclamation'], 'Warning', ['H302', 'H332'], ['P261', 'P301']), custom: [{ name: 'solids', value: 100, unit: '%' }] });
  const dmp30 = _scIng(S, { key: 'epoxy-dmp30', name: 'DMP-30 Accelerator', cas: '90-72-2', supplier: 'Evonik', grade: 'Technical', state: 'Liquid', function: 'Accelerator', class: 'small-molecule', density: 0.97, mw: 265.4, cost: 11, safety: _scSafety(['corrosion', 'exclamation'], 'Danger', ['H302', 'H314'], ['P280', 'P305']), custom: [{ name: 'solids', value: 100, unit: '%' }], notes: 'Tertiary amine: catalyses the cure, carries no active H.' });

  const idx = { name: 'Amine H : epoxy index', formula: '100 * SUM(row.amount * ing.amineH) / SUM(row.amount * ing.epoxy)' };
  const fA = _scFormula(S, {
    key: 'epoxy-part-a', name: 'Floor Coat 2K — Part A (resin)', projectId: proj, type: 'Coating', family: '2K epoxy',
    application: 'Floor coating', regulatoryCategory: 'Industrial', tags: ['2K', 'epoxy', 'Part A'],
    description: 'Resin side: BPA epoxy, reactive diluent, filled with barium sulfate.',
    qsWater: baso4, qsRole: 'Balance (q.s.)',
    rows: [{ ing: resin, amount: 70, role: 'Binder' }, { ing: diluent, amount: 8, role: 'Reactive diluent' }, { ing: silica, amount: 1.5, role: 'Rheology' }, { ing: defoam, amount: 0.5, role: 'Defoamer' }],
    steps: ['Charge resin and diluent; add defoamer.', 'Disperse fumed silica at high speed, 10 min.', 'Let down with barium sulfate to 100.'],
    theo: [
      _scTheo(S, 'Blend EEW', '1000 * SUM(row.amount WHERE ing.epoxy > 0) / SUM(row.amount * ing.epoxy)', 'g/eq', { desc: 'Epoxy equivalent weight of the epoxy-bearing part.', pinned: true }),
      _scTheo(S, 'Part A EEW (as supplied)', '1000 * SUM(row.amount) / SUM(row.amount * ing.epoxy)', 'g/eq', { desc: 'Grams of Part A per epoxy equivalent, fillers included: what the mix ratio is set from.' }),
    ],
  });
  const fB = _scFormula(S, {
    key: 'epoxy-part-b', name: 'Floor Coat 2K — Part B (hardener)', projectId: proj, type: 'Coating', family: '2K epoxy',
    application: 'Floor coating', regulatoryCategory: 'Industrial', tags: ['2K', 'epoxy', 'Part B'],
    description: 'Amine side: IPDA with benzyl alcohol and a DMP-30 accelerator.',
    rows: [{ ing: ipda, amount: 70, role: 'Hardener' }, { ing: benzyl, amount: 26, role: 'Plasticizer' }, { ing: dmp30, amount: 4, role: 'Accelerator' }],
    steps: ['Blend IPDA and benzyl alcohol under nitrogen; add DMP-30.'],
    theo: [_scTheo(S, 'Part B AHEW', '1000 * SUM(row.amount) / SUM(row.amount * ing.amineH)', 'g/eq', { desc: 'Grams of Part B per active-hydrogen equivalent.', pinned: true })],
  });
  // Equivalents per 100 g of each part, from the same datasheet numbers the app reads.
  const epA = (70 * 1000 / 187 + 8 * 1000 / 285) / 1000 / 100, ahB = 70 * (4 * 1000 / 170.3) / 1000 / 100;
  const partB = index => _scRound(100 * epA / ahB * index / 100, 2);   // g of Part B per 100 g of Part A
  // Cure response around the stoichiometric point: everything peaks (or bottoms) at 100.
  const cure = x => {
    const d = x - 100;
    return {
      shore: _scRound(82 - 0.06 * d * d, 1), tg: _scRound(108 - 0.12 * d * d - (d < 0 ? -0.4 * d : 0.15 * d), 1),
      pot: _scRound(40 - 0.9 * d, 0), taber: _scRound(55 + 0.25 * d * d, 0),
    };
  };
  const tmpl = _scTemplate(S, {
    key: 'epoxy-cure', name: '2K Epoxy Floor — 7-day cure', description: 'Cured film properties after 7 days at 23 °C / 50 % RH.',
    params: [
      { name: 'Shore D hardness', unit: 'D', min: 78, method: 'ASTM D2240' },
      { name: 'Glass transition (Tg, DSC)', unit: '°C', min: 95, method: 'ASTM E1356 (DSC)' },
      { name: 'Pot life (100 g, 23 °C)', unit: 'min', min: 30, method: 'ASTM D2471' },
      { name: 'Taber abrasion (CS-17)', unit: 'mg / 1000 cycles', max: 75, method: 'ASTM D4060' },
    ],
  });
  [90, 95, 100, 105, 110].forEach((x, i) => {
    const kit = _scFormula(S, {
      key: 'epoxy-kit-' + x, name: `Floor Coat 2K — index ${x}`, projectId: proj, type: 'Coating', family: '2K epoxy',
      application: 'Floor coating', regulatoryCategory: 'Industrial', tags: ['2K', 'epoxy', 'kit', 'index ladder'],
      status: x === 100 ? 'Approved' : 'Draft',
      description: `Part A + Part B mixed at amine H : epoxy index ${x}.`,
      // In wt% like every showcase recipe; the strip reads the mix ratio as 100 : partB(x).
      rows: [{ sub: fA, amount: _scRound(10000 / (100 + partB(x)), 2), role: 'Part A' }, { sub: fB, amount: _scRound(100 - 10000 / (100 + partB(x)), 2), role: 'Part B' }],
      steps: ['Stir Part B into Part A for 2 min; scrape and stir 1 min more.', 'Apply within the pot life at 300–400 µm.'],
      theo: [_scTheo(S, idx.name, idx.formula, '', { desc: '100 = stoichiometric. From each ingredient’s EEW and AHEW, through Part A and Part B.', spec: { min: 95, max: 105 }, pinned: true })],
      reactiveTargets: [{ pair: 'epoxy:amineH', index: 100, tol: 5 }],
    });
    // The index-100 kit was weighed short on Part B (a lab slip): 92 as weighed. QC held it, so it was never cure-
    // tested, and it was remade as planned; the remake carries the cure results. (Testing the short one put its
    // softer film on the 100 row of the DOE Matrix, a dip exactly where the curve peaks: Jun's walkthrough, 28 Oct.)
    if (x === 100) {
      const short = _scRound(partB(92), 2);
      _scBatch(S, {
        key: 'epoxy-kit-100-1', formulationId: kit, daysAgo: 40 - i * 4, targetQuantity: _scRound(100 + partB(x), 1) * 4, unit: 'g',
        description: 'Index ladder — 100 (short on Part B)', equipmentUsed: 'Lab Dissolver', status: 'Failed',
        notes: `Part B under-dosed: ${short} g weighed against ${partB(x)} g per 100 g Part A. Held at QC, not cure-tested; remade.`,
        actual: [
          { sub: fA, amount: 400, unit: 'g', role: 'Part A' },
          { sub: fB, amount: _scRound(short * 4, 1), unit: 'g', role: 'Part B', devReason: 'other', devNote: 'Part B under-dosed (weighing slip); flagged at QC.' },
        ],
      });
    }
    const b = _scBatch(S, {
      key: 'epoxy-kit-' + x + (x === 100 ? '-2' : '-1'), formulationId: kit, daysAgo: 40 - i * 4 - (x === 100 ? 2 : 0), targetQuantity: _scRound(100 + partB(x), 1) * 4, unit: 'g',
      description: x === 100 ? 'Index ladder — 100 (remake)' : `Index ladder — ${x}`, equipmentUsed: 'Lab Dissolver',
    });
    const smp = _scSample(S, { key: 'epoxy-kit-' + x + '-a', formulationId: kit, batchId: b, daysAgo: 40 - i * 4, quantity: 200, unit: 'g' });
    const c = cure(x);
    _scReport(S, {
      key: 'epoxy-kit-' + x, sampleId: smp, templateId: tmpl, daysAgo: 33 - i * 4, reportName: `7-day cure — index ${x}`, lab: 'In-house QC', instrument: 'Shore D Durometer',
      meas: [
        { p: 'Shore D hardness', v: c.shore, unit: 'D', min: 78 }, { p: 'Glass transition (Tg, DSC)', v: c.tg, unit: '°C', min: 95, method: 'ASTM E1356 (DSC)' },
        { p: 'Pot life (100 g, 23 °C)', v: c.pot, unit: 'min', min: 30 }, { p: 'Taber abrasion (CS-17)', v: c.taber, unit: 'mg / 1000 cycles', max: 75 },
      ],
    });
  });
  _scAudit(S, 'create', 'formulation', fA, 'Created Floor Coat 2K — Part A (resin)', 70);
}

// ============================================================
// PROJECT 7 — Haircare (rinse-off shampoo)
// ============================================================
function _scHair(S) {
  const proj = _scProject(S, {
    key: 'hair', name: 'Haircare — Shampoo',
    lead: 'Aisha Karim', startDate: _scDate(118),
    description: 'Rinse-off shampoos: a daily clarifying base and a moisturizing variant. Tracks total surfactant, active matter, surfactant-to-conditioner balance, and pH / viscosity stability.',
  });

  _scEquip(S, { key: 'sweepmix', name: 'Sweep/Anchor Mixer', model: 'Silverson AX5', manufacturer: 'Silverson', category: 'Mixing & dispersion', assetTag: 'HC-MIX-01' });
  // Three viscometers, because a QC lab that runs viscosity on every release
  // genuinely has more than one bench — and that is what makes the Instrument
  // Drift mode answerable: bias only exists relative to PEERS measuring the
  // same parameter. Bench 1 is the reference unit; benches 2 and 3 each carry a
  // different fault (see the reference-check series below).
  _scEquip(S, { key: 'brookhc', name: 'Brookfield Viscometer', model: 'DV2T', manufacturer: 'AMETEK', category: 'Rheology', assetTag: 'HC-VIS-01', cal: { every: 12, log: [[480, 'pass', 'Precision Cal Services', '', 'PCS-24-0931'], [115, 'pass', 'Precision Cal Services', 'Checked on 500 / 5,000 / 50,000 cP standards; all within ±1%.', 'PCS-26-0212']] } });
  _scEquip(S, { key: 'brookhc2', name: 'Brookfield Viscometer (bench 2)', model: 'DV2T', manufacturer: 'AMETEK', category: 'Rheology', assetTag: 'HC-VIS-02', notes: 'Spindle guard replaced at last service; reads consistently high against the house reference.', cal: { every: 12, log: [[200, 'pass', 'Precision Cal Services', 'Passed on the certified standards (+0.8%), yet reads high against the house reference: see Instrument Drift.', 'PCS-25-1120']] } });
  _scEquip(S, { key: 'brookhc3', name: 'Brookfield Viscometer (bench 3)', model: 'DV-E', manufacturer: 'AMETEK', category: 'Rheology', assetTag: 'HC-VIS-03', notes: 'Oldest unit — due for recalibration.', cal: { every: 12, log: [[390, 'pass', 'Precision Cal Services', 'Passed at the edge of tolerance (+1.9%).', 'PCS-25-0505']] } });
  _scEquip(S, { key: 'phhc', name: 'Benchtop pH Meter — haircare', model: 'FiveEasy', manufacturer: 'Mettler Toledo', category: 'Analytical', assetTag: 'HC-ANL-01', cal: { every: 6, log: [[45, 'pass', 'Demo User', 'Electrode slope 98.4%.']] } });
  _scEquip(S, { key: 'titrhc', name: 'Automatic Titrator', model: '916 Ti-Touch', manufacturer: 'Metrohm', category: 'Analytical', assetTag: 'HC-ANL-02', status: 'Out of service', cal: { every: 12, log: [[375, 'pass', 'Metrohm Service', '', 'MT-25-0412'], [10, 'fail', 'Metrohm Service', 'Burette dosing accuracy out of tolerance (−1.2% at 10 mL); unit sent for repair.', 'MT-26-0607']] } });

  const waterH = _scIng(S, { key: 'water-h', name: 'Water (DI) — haircare', cas: '7732-18-5', supplier: 'In-house', grade: 'Cosmetic', state: 'Liquid', function: 'Solvent', class: 'small-molecule', density: 1.0, cost: 0.01, custom: [{ name: 'solids', value: 0 }] });
  const slesH = _scIng(S, {
    key: 'sles-h', name: 'Sodium Laureth Sulfate (70%) — haircare', cas: '9004-82-4', supplier: 'BASF', grade: 'Cosmetic',
    state: 'Liquid', function: 'Surfactant', class: 'surfactant', density: 1.05, cost: 1.5,
    surfactantDetails: { type: 'Anionic', activeMatter: 70, hlb: 40 },
    safety: _scSafety(['exclamation'], 'Warning', ['H315', 'H319'], ['P280', 'P305']),
    custom: [{ name: 'solids', value: 70 }, { name: 'INCI', value: 'Sodium Laureth Sulfate', unit: '' }], stockOnHand: 160, stockUnit: 'kg', reorderThreshold: 50,
  });
  const capbH = _scIng(S, { key: 'capb-h', name: 'Cocamidopropyl Betaine (30%) — haircare', cas: '61789-40-0', supplier: 'BASF', grade: 'Cosmetic', state: 'Liquid', function: 'Surfactant', class: 'surfactant', density: 1.04, cost: 2.0, surfactantDetails: { type: 'Amphoteric', activeMatter: 30, hlb: 13 }, custom: [{ name: 'solids', value: 30 }, { name: 'INCI', value: 'Cocamidopropyl Betaine', unit: '' }], stockOnHand: 80, stockUnit: 'kg', reorderThreshold: 25 });
  const cmea = _scIng(S, { key: 'cmea', name: 'Cocamide MEA', cas: '68140-00-1', supplier: 'Stepan', grade: 'Cosmetic', state: 'Solid', function: 'Surfactant', class: 'surfactant', density: 1.0, cost: 2.5, surfactantDetails: { type: 'Nonionic', activeMatter: 100, hlb: 14 }, custom: [{ name: 'solids', value: 100 }, { name: 'INCI', value: 'Cocamide MEA', unit: '' }], stockOnHand: 25, stockUnit: 'kg', reorderThreshold: 8 });
  const pq10 = _scIng(S, { key: 'pq10', name: 'Polyquaternium-10', cas: '68610-92-4', supplier: 'Nouryon', grade: 'Cosmetic', state: 'Solid', function: 'Conditioning Agent', class: 'polymer', density: 1.0, cost: 8.0, custom: [{ name: 'solids', value: 100 }, { name: 'INCI', value: 'Polyquaternium-10', unit: '' }], stockOnHand: 10, stockUnit: 'kg', reorderThreshold: 3 });
  const glyH = _scIng(S, { key: 'glycerin-h', name: 'Glycerin — haircare', cas: '56-81-5', supplier: 'IOI Oleo', grade: 'Cosmetic', state: 'Liquid', function: 'Humectant', class: 'small-molecule', density: 1.26, mw: 92.1, cost: 1.5, custom: [{ name: 'solids', value: 100 }, { name: 'INCI', value: 'Glycerin', unit: '' }], stockOnHand: 40, stockUnit: 'kg', reorderThreshold: 12 });
  const naclH = _scIng(S, { key: 'nacl-h', name: 'Sodium Chloride', cas: '7647-14-5', supplier: 'Morton', grade: 'Cosmetic', state: 'Solid', function: 'Thickener', class: 'small-molecule', density: 2.16, mw: 58.4, cost: 0.3, custom: [{ name: 'solids', value: 100 }, { name: 'INCI', value: 'Sodium Chloride', unit: '' }], stockOnHand: 30, stockUnit: 'kg', reorderThreshold: 10 });
  const citH = _scIng(S, { key: 'citric-h', name: 'Citric Acid — haircare', cas: '77-92-9', supplier: 'Jungbunzlauer', grade: 'Cosmetic', state: 'Solid', function: 'pH Adjuster', class: 'small-molecule', density: 1.66, mw: 192.1, cost: 1.1, custom: [{ name: 'solids', value: 100 }, { name: 'INCI', value: 'Citric Acid', unit: '' }], stockOnHand: 12, stockUnit: 'kg', reorderThreshold: 4 });
  const presH = _scIng(S, {
    key: 'preserv-h', name: 'Phenoxyethanol + Ethylhexylglycerin', cas: '', supplier: 'Schülke', grade: 'Cosmetic',
    state: 'Liquid', function: 'Preservative', class: 'small-molecule', density: 1.1, cost: 12.0,
    safety: _scSafety(['exclamation'], 'Warning', ['H302', 'H319'], ['P280']),
    custom: [{ name: 'solids', value: 30 }, { name: 'INCI', value: 'Phenoxyethanol, Ethylhexylglycerin', unit: '' }], stockOnHand: 6, stockUnit: 'kg', reorderThreshold: 2,
  });
  const fragH = _scIng(S, { key: 'frag-h', name: 'Fragrance (cosmetic)', cas: '', supplier: 'Givaudan', grade: 'Cosmetic', state: 'Liquid', function: 'Fragrance', class: 'fragrance', density: 0.95, cost: 28.0, safety: _scSafety(['exclamation'], 'Warning', ['H317', 'H412'], ['P273']), custom: [{ name: 'solids', value: 100 }, { name: 'INCI', value: 'Parfum', unit: '' }], stockOnHand: 4, stockUnit: 'kg', reorderThreshold: 1 });

  _scLot(S, { ingredientId: slesH, lotNumber: 'SLES-H-4410', qtyReceived: 150, qtyRemaining: 96, unit: 'kg', supplier: 'BASF', receivedDaysAgo: 30, expiryDate: _scAhead(330), unitCost: 1.5, location: 'Surfactant store' });
  _scLot(S, { ingredientId: presH, lotNumber: 'PRES-2280', qtyReceived: 5, qtyRemaining: 3.4, unit: 'kg', supplier: 'Schülke', receivedDaysAgo: 22, expiryDate: _scAhead(420), unitCost: 12.0, location: 'Preservative cabinet' });

  const theo = [
    _scTheo(S, 'Total surfactant', "SUM(row.amount WHERE ing.class == 'surfactant')", 'wt%', { desc: 'As-supplied surfactant blend (SLES + betaine + cocamide MEA).', pinned: true }),
    _scTheo(S, 'Active surfactant', "SUM(row.amount * ing.solids / 100 WHERE ing.class == 'surfactant')", 'wt%', { desc: 'Active matter from the surfactant blend.', spec: { min: 10, max: 20 }, pinned: true }),
    _scTheo(S, 'Conditioner load', "SUM(row.amount WHERE ing.function == 'Conditioning Agent')", 'wt%', { desc: 'Polyquaternium-10 cationic conditioner.' }),
    _scTheo(S, 'Surfactant:Conditioner', "[Total surfactant] / [Conditioner load]", '', { desc: 'Cleansing-vs-conditioning balance — references both parameters.', pinned: true }),
    _scTheo(S, 'Cost / kg', "SUM(row.amount * ing.cost) / SUM(row.amount)", 'USD/kg', { desc: 'Raw-material cost per kg.', pinned: true }),
  ];

  const fClarify = _scFormula(S, {
    key: 'shampoo-clarify', name: 'Daily Clarifying Shampoo', projectId: proj,
    family: 'Rinse-off', application: 'Shampoo', regulatoryCategory: 'Cosmetic',
    tags: ['shampoo', 'clarifying', 'daily'], type: 'Shampoo',
    description: 'Everyday clarifying shampoo; high foam, light conditioning, pH ~5.5.',
    qsWater: waterH,
    rows: [
      { ing: slesH, amount: 30, role: 'Primary surfactant' }, { ing: capbH, amount: 8, role: 'Co-surfactant' },
      { ing: cmea, amount: 2, role: 'Foam booster' }, { ing: pq10, amount: 0.4, role: 'Conditioner' },
      { ing: glyH, amount: 1, role: 'Humectant' }, { ing: naclH, amount: 1.5, role: 'Thickener' },
      { ing: citH, amount: 0.3, role: 'pH Adjuster' }, { ing: presH, amount: 0.1, role: 'Preservative' },
      { ing: fragH, amount: 0.5, role: 'Fragrance' },
    ],
    steps: ['Disperse PQ-10 in water; hydrate fully.', 'Add SLES, betaine, cocamide MEA under sweep mixing (minimize aeration).', 'Add glycerin; salt-thicken to target; adjust pH ~5.5 with citric acid.', 'Add preservative + fragrance; QS to 100.'],
    theo,
  });
  const fMoisture = _scFormula(S, {
    key: 'shampoo-moisture', name: 'Moisturizing Shampoo', projectId: proj,
    family: 'Rinse-off', application: 'Shampoo', regulatoryCategory: 'Cosmetic',
    tags: ['shampoo', 'moisturizing', 'conditioning'], type: 'Shampoo',
    description: 'Milder surfactant load, more conditioning + humectant for dry hair.',
    qsWater: waterH,
    rows: [
      { ing: slesH, amount: 24, role: 'Primary surfactant' }, { ing: capbH, amount: 10, role: 'Co-surfactant' },
      { ing: cmea, amount: 2.5, role: 'Foam booster' }, { ing: pq10, amount: 0.6, role: 'Conditioner' },
      { ing: glyH, amount: 2, role: 'Humectant' }, { ing: naclH, amount: 1.2, role: 'Thickener' },
      { ing: citH, amount: 0.3, role: 'pH Adjuster' }, { ing: presH, amount: 0.1, role: 'Preservative' },
      { ing: fragH, amount: 0.5, role: 'Fragrance' },
    ],
    steps: ['As clarifying base; lower SLES, higher betaine + PQ-10 + glycerin.'],
    theo,
  });

  const bClarify = _scBatch(S, {
    key: 'hc-clarify-1', formulationId: fClarify, daysAgo: 108, targetQuantity: 20000, unit: 'g',
    description: 'Pilot — Daily Clarifying', equipmentUsed: 'Sweep/Anchor Mixer', notes: 'pH 5.5; 4200 cP; foam 165 mm; clear.',
    actual: [
      { ing: waterH, amount: 56.1, role: 'Solvent' }, { ing: slesH, amount: 30, role: 'Primary surfactant' },
      { ing: capbH, amount: 8, role: 'Co-surfactant' }, { ing: cmea, amount: 2, role: 'Foam booster' },
      { ing: pq10, amount: 0.4, role: 'Conditioner' }, { ing: glyH, amount: 1, role: 'Humectant' },
      { ing: naclH, amount: 1.6, role: 'Thickener', devReason: 'other', devNote: 'Salt bumped 1.5→1.6% to hit 4200 cP.' },
      { ing: citH, amount: 0.3, role: 'pH Adjuster' }, { ing: presH, amount: 0.1, role: 'Preservative' }, { ing: fragH, amount: 0.5, role: 'Fragrance' },
    ],
  });
  const bMoisture = _scBatch(S, { key: 'hc-moisture-1', formulationId: fMoisture, daysAgo: 78, targetQuantity: 18000, unit: 'g', description: 'Pilot — Moisturizing', equipmentUsed: 'Sweep/Anchor Mixer', notes: 'Creamier feel; pH 5.6; 5200 cP.' });

  const sClarify = _scSample(S, { key: 'hc-clarify-1-a', formulationId: fClarify, batchId: bClarify, daysAgo: 108, quantity: 250, unit: 'mL' });
  const sClarifyVar = _scSample(S, {
    key: 'hc-clarify-1-b', formulationId: fClarify, batchId: bClarify, daysAgo: 107, quantity: 200, unit: 'mL',
    notes: 'Pearlised marketing variant pulled from the same batch.',
    variant: {
      name: 'As-prepared — clarifying + pearliser', note: 'Post-batch +0.3% glycol distearate pearliser for a richer shelf look.',
      rows: [
        { ing: waterH, amount: 55.8, role: 'Solvent' }, { ing: slesH, amount: 30, role: 'Primary surfactant' },
        { ing: capbH, amount: 8, role: 'Co-surfactant' }, { ing: cmea, amount: 2, role: 'Foam booster' },
        { ing: pq10, amount: 0.4, role: 'Conditioner' }, { ing: glyH, amount: 1.3, role: 'Humectant', devReason: 'other', devNote: 'Glycerin proxy for pearliser carry-in.' },
        { ing: naclH, amount: 1.6, role: 'Thickener' }, { ing: citH, amount: 0.3, role: 'pH Adjuster' },
        { ing: presH, amount: 0.1, role: 'Preservative' }, { ing: fragH, amount: 0.5, role: 'Fragrance' },
      ],
    },
  });
  const sMoisture = _scSample(S, { key: 'hc-moisture-1-a', formulationId: fMoisture, batchId: bMoisture, daysAgo: 78, quantity: 250, unit: 'mL' });

  const tmpl = _scTemplate(S, {
    key: 'hc-qc', name: 'Shampoo QC', description: 'Release + stability panel for rinse-off shampoo.',
    params: [
      { name: 'pH', unit: '', min: 5.0, max: 6.0, method: 'In-house' },
      { name: 'Viscosity', unit: 'cP', min: 3000, max: 8000, method: 'Brookfield RV' },
      { name: 'Active matter', unit: '%', min: 10, max: 20, method: 'Titration' },
      { name: 'Foam height (cylinder)', unit: 'mm', min: 120, method: 'In-house shake test' },
      { name: 'Appearance', unit: '', type: 'categorical', required: false },
    ],
  });

  const hc = [
    { d: 108, ph: 5.5, vis: 4200, am: 14.2, foam: 165, app: 'Clear', samp: sClarify, inst: '' },
    { d: 60,  ph: 5.5, vis: 4350, am: 14.1, foam: 162, app: 'Clear', samp: sClarify, inst: 'Stability Chamber', note: '45°C/8 wk — stable, no separation.' },
    { d: 20,  ph: 5.7, vis: 3850, am: 14.0, foam: 150, app: 'Slightly hazy', samp: sClarify, inst: 'Stability Chamber', note: '45°C accelerated — slight thinning + haze onset at 3 mo.' },
  ];
  hc.forEach((p, i) => _scReport(S, {
    key: 'hc-clarify-' + i, sampleId: p.samp, templateId: tmpl, daysAgo: p.d, reportName: 'Clarifying QC — ' + _scDate(p.d), instrument: p.inst, lab: 'In-house QC', notes: p.note || '',
    meas: [
      { p: 'pH', v: p.ph, min: 5.0, max: 6.0 }, { p: 'Viscosity', v: p.vis, unit: 'cP', min: 3000, max: 8000 },
      { p: 'Active matter', v: p.am, unit: '%', min: 10, max: 20 }, { p: 'Foam height (cylinder)', v: p.foam, unit: 'mm', min: 120 },
      { p: 'Appearance', v: p.app },
    ],
  }));
  _scReport(S, { key: 'hc-moisture-0', sampleId: sMoisture, templateId: tmpl, daysAgo: 78, reportName: 'Moisturizing QC — ' + _scDate(78), instrument: '', lab: 'In-house QC',
    meas: [ { p: 'pH', v: 5.6, min: 5.0, max: 6.0 }, { p: 'Viscosity', v: 5200, unit: 'cP', min: 3000, max: 8000 }, { p: 'Active matter', v: 12.3, unit: '%', min: 10, max: 20 }, { p: 'Foam height (cylinder)', v: 148, unit: 'mm', min: 120 }, { p: 'Appearance', v: 'Pearly' } ] });
  _scAudit(S, 'create', 'formulation', fClarify, 'Created Daily Clarifying Shampoo', 108);

  // ---- House viscosity reference — the control series behind Instrument Drift ----
  // A retained lot of the clarifying pilot, re-measured on every viscometer at a
  // monthly cadence. This is what makes the drift analysis honest: the SAME
  // material each time, so any spread between benches (or movement within one
  // bench) is the instrument, not the product.
  //
  // Two rules the analysis enforces, both respected here:
  //   • attribution is per MEASUREMENT (`inst`/`instId` below), never the
  //     report-level default — a run default is an assumption about which unit
  //     was used, and the mode deliberately discards those.
  //   • drift needs ≥3 dated points per instrument, so each bench gets five.
  //
  // The three benches tell deliberately different stories, because bias and
  // drift are INDEPENDENT failure modes:
  //   bench 1 — agrees with peers, flat over time            → healthy
  //   bench 2 — reads ~8% high, flat over time               → calibration OFFSET
  //   bench 3 — agrees on average, climbs ~9% across the run → DRIFT since cal
  const sRefStd = _scSample(S, {
    key: 'hc-ref-std', formulationId: fClarify, batchId: bClarify, daysAgo: 106,
    quantity: 2000, unit: 'mL', status: 'In Testing', storageLocation: 'QC bench — reference cabinet',
    notes: 'House viscosity reference. Retained from the clarifying pilot lot, sealed and held at 25 °C; re-measured monthly on each viscometer to check the benches against each other.',
  });

  const tmplRef = _scTemplate(S, {
    key: 'hc-viscref', name: 'Viscosity Reference Check',
    description: 'Monthly instrument check: the house reference material read on one viscometer. No product spec — this panel qualifies the bench, not the batch.',
    params: [{ name: 'Viscosity', unit: 'cP', method: 'ASTM D2196 (Brookfield RV, 20 rpm, 25 °C)', required: false }],
  });

  // [daysAgo, bench1, bench2, bench3]
  const refRuns = [
    [100, 4200, 4540, 4010],
    [80,  4185, 4520, 4100],
    [60,  4210, 4550, 4200],
    [40,  4195, 4530, 4300],
    [20,  4205, 4545, 4390],
  ];
  const refBenches = [
    { n: 1, eq: 'eqp-brookhc',  name: 'Brookfield Viscometer' },
    { n: 2, eq: 'eqp-brookhc2', name: 'Brookfield Viscometer (bench 2)' },
    { n: 3, eq: 'eqp-brookhc3', name: 'Brookfield Viscometer (bench 3)' },
  ];
  refRuns.forEach(([d, ...vals]) => refBenches.forEach((b, bi) => _scReport(S, {
    key: `hc-viscref-${d}-b${b.n}`, sampleId: sRefStd, templateId: tmplRef, daysAgo: d,
    reportName: `Viscosity reference check — bench ${b.n} — ` + _scDate(d),
    lab: 'In-house QC', control: true,
    // NOTE: report-level `instrument` is deliberately left blank. Naming the
    // bench here instead of on the row would attribute it as a run default,
    // which Instrument Drift discards — the series would vanish from the mode.
    notes: b.n === 2 ? 'Reads high against the house reference again — raise a calibration request.'
         : b.n === 3 ? 'Trending up month over month; overdue for recalibration.' : '',
    meas: [{ p: 'Viscosity', v: vals[bi], unit: 'cP', method: 'ASTM D2196 (Brookfield RV, 20 rpm, 25 °C)', inst: b.name, instId: b.eq }],
  })));
  _scAudit(S, 'create', 'equipment', 'eqp-brookhc3', 'Bench 3 viscometer flagged: +9% across the reference series since last calibration', 19);

  // ---- The look-alike: routine QC on the drifting bench ----------------------
  // Instrument drift and genuine batch-to-batch variation produce the SAME
  // picture in a product time-series — a number that walks in one direction.
  // The reference series above proves the mode works; this series is what makes
  // it teachable, because it is the ambiguous case a chemist actually meets.
  //
  // Routine release testing of the Moisturizing Shampoo, run on BENCH 3 on the
  // same five dates as the reference checks. The material is stable at ~5200 cP;
  // every reading is that true value scaled by bench 3's drift on that date, so
  // the QC trend (+9.5%) matches the reference trend (+9.5%) almost exactly.
  //
  // Read alone, this looks like a product thickening batch over batch — the
  // obvious move is to go hunting through the process. The control series on the
  // SAME bench over the SAME dates is what settles it: the reference material
  // cannot thicken, so the movement is the instrument, and the product was fine
  // the whole time. Contrast with the Brightening Serum, which also climbs on
  // bench 1 while bench 1's reference stays flat — there the process really did
  // move. Same shape, opposite conclusion; the control is the only thing that
  // separates them.
  const qcRuns = [
    [100, 4970],   // [daysAgo, viscosity as READ on bench 3]
    [80,  5070],
    [60,  5205],
    [40,  5320],
    [20,  5440],
  ];
  qcRuns.forEach(([d, v], i) => _scReport(S, {
    key: `hc-moisture-b3-${d}`, sampleId: sMoisture, templateId: tmpl, daysAgo: d,
    reportName: 'Moisturizing QC — ' + _scDate(d), lab: 'In-house QC',
    notes: i === qcRuns.length - 1
      ? 'Viscosity has climbed ~9% since February. Check the bench against the house reference before opening a process investigation.'
      : '',
    meas: [
      { p: 'pH', v: (5.6 + (i % 2 ? 0.1 : 0)).toFixed(1), min: 5.0, max: 6.0 },
      // Row-level attribution: this is the whole point of the series, so it must
      // not rely on a report default (which Instrument Drift discards).
      { p: 'Viscosity', v: v, unit: 'cP', min: 3000, max: 8000,
        method: 'ASTM D2196 (Brookfield RV, 20 rpm, 25 °C)',
        inst: 'Brookfield Viscometer (bench 3)', instId: 'eqp-brookhc3' },
      // The panel's other required rows, steady: only the bench moves (49g, so no report reads Incomplete).
      { p: 'Active matter', v: (12.2 + (i % 2 ? 0.1 : 0)).toFixed(1), unit: '%', min: 10, max: 20 },
      { p: 'Foam height (cylinder)', v: 148 - (i % 2), unit: 'mm', min: 120 },
      { p: 'Appearance', v: 'Pearly' },
    ],
  }));
}

// ============================================================
// Assemble + finish
// ============================================================
// Volume-targeted batch (planning side of batch volume <-> mass). The RTD
// shake's pilot batch carries a measured density, adopted as the formula's
// finished density, and a later fill run is targeted in LITRES, so the
// weigh-out shows "200 L = 211.2 kg at finished density ... (measured on
// BATCH-x)" and the q.s. row made up to the mark. Runs LAST so it takes the
// next BATCH uid and every existing demo uid stays where it was.
function _scVolumeFill(S) {
  const pilot = S.batches.find(b => b.id === 'batch-shake-1');
  const shake = S.formulations.find(f => f.id === 'form-protein-shake');
  if (!pilot || !shake) return;
  pilot.measuredDensity = 1.056;
  pilot.densityTemp = '20';
  shake.finishedDensity = { value: 1.056, temp: '20', source: 'measured', batchId: pilot.id, date: _scDate(109) };
  // Its Label tab opens on a real serving: a cup, weighed by that measured density (62f).
  shake.label = { serving: 240, unit: 'mL', household: '1 cup', servings: 'about 4', pack: { value: 0.18, currency: 'USD' }, goal: 60,
    labor: { value: 12, currency: 'USD' }, batch: 200, overhead: 5 };   // 11e: wages for a 200 kg batch and 5% overhead, still inside the 60% goal
  // A sell price, so its Cost view shows a margin (1.16.20 11c): about $3.50 a litre against about $1.04 of ingredients.
  shake.pricing = { targetPrice: 3.5, targetMargin: 70.4, currency: 'USD', basisUnit: 'L', updatedAt: _scIso(20) };
  _scBatch(S, {
    key: 'shake-2-fill', formulationId: shake.id, status: 'Planned', daysAgo: 2,
    targetQuantity: 200, unit: 'L', equipmentUsed: 'High-Shear Inline Mixer',
    description: 'Retail fill run, made up to 200 L',
    notes: 'Planned by volume: the fill line meters liters. Weigh the solids, fill water to the mark, log what went in.',
  });
}

// A third storage arm for the serum (13 Nov): 50 °C, three monthly pulls. With 25 °C and 40 °C it gives Arrhenius the
// three temperatures it needs to predict room-temperature shelf life. Its rates follow the Arrhenius line through the
// 25 °C and 40 °C arms (assay Ea ~70 kJ/mol), so the 25 °C prediction agrees with the real-time 25 °C trend. Built LAST
// so every record made before it keeps its UID (published clips and guides show BATCH-0020, TEST-0036 and so on).
function _scSerum50(S) {
  const serum = 'form-bright-serum', parent = S.batches.find(b => b.id === 'batch-serum-1');
  const tmpl = (S.templates.find(t => (t.name || '') === 'Skincare Serum QC') || {}).id;
  if (!parent || !tmpl) return;
  const b50 = _scBatch(S, { key: 'serum-1-50c', formulationId: serum, daysAgo: 128, parentBatchId: parent.id, process: 'Accelerated stability — 50°C', targetQuantity: 200, unit: 'g', description: '50°C stability pull from serum-1.' });
  const s50 = _scSample(S, { key: 'serum-1-50-a', formulationId: serum, batchId: b50, daysAgo: 128, quantity: 30, notes: '50 °C accelerated pull (third Arrhenius arm).' });
  [
    { d: 130, ph: 5.40, vis: 3200, assay: 5.05, app: 'Clear, pale yellow', tvc: 10 },
    { d: 100, ph: 5.08, vis: 3760, assay: 4.81, app: 'Slight yellowing', tvc: 10 },
    { d: 70,  ph: 4.69, vis: 4450, assay: 4.57, app: 'Yellow', tvc: 10, note: 'pH below 5.0 at 50 °C; assay 4.57% and falling fast.' },
    { d: 40,  ph: 4.38, vis: 4980, assay: 4.32, app: 'Yellow', tvc: 10, note: 'Assay 4.32%, below the 4.5% limit: 50 °C arm stopped.' },
  ].forEach((p, i) => _scReport(S, {
    key: `serum-50-${i}`, sampleId: s50, templateId: tmpl, daysAgo: p.d,
    reportName: 'Serum QC (50 °C) — ' + _scDate(p.d), instrument: '', lab: 'In-house QC', notes: p.note || '',
    conditions: { Storage: '50 °C' },
    meas: [
      { p: 'pH', v: p.ph, min: 5.0, max: 5.8 },
      { p: 'Viscosity', v: p.vis, unit: 'cP', min: 1500, max: 6000, method: 'Brookfield DV2T' },
      { p: 'Niacinamide assay', v: p.assay, unit: '%', min: 4.5, max: 5.5, method: 'HPLC' },
      { p: 'Appearance', v: p.app },
      { p: 'Microbial (TVC)', v: p.tvc, unit: 'CFU/g', max: 100, method: 'USP <61>' },
    ],
  }));
}

// ============================================================
// Fine fragrance: IFRA limits and EU fragrance allergens (Jun, 23 Nov: "Yes, add them")
// ============================================================
// A fragrance oil and the body lotion that carries it at 2%, so the Fragrance tab has something to show: every
// material has its limits, its amendment, its certificate and its allergen declaration, and both formulas conform.
// LAST in the build order on purpose: a pack added in the middle would renumber every -SC- ID after it.
// The supplier is made up and so is every figure: no real supplier's certificate is being quoted.
function _scFragrance(S) {
  const SUP = 'Meridian Aroma Works';
  const proj = _scProject(S, {
    key: 'fragrance', name: 'Fine Fragrance: Citrus Bloom',
    lead: 'Priya Nair', startDate: _scDate(90),
    description: 'A citrus-lavender fragrance oil and the body lotion scented with it. Shows the IFRA check per product category, the highest dosage that passes, and the EU fragrance allergens to name on the label.',
  });
  // A fragrance material with its compliance file: limits [[category, max % | 'NR' | 'X']], allergens [[name, CAS, %]]
  // (an empty list = the declaration says none; null = a single substance, counted by its CAS).
  const mat = (o) => {
    const cert = _scDoc(S, 'FRAG', `${o.file}_IFRA-Certificate-51.pdf`, { version: '51st Amendment', effectiveDate: _scDate(70) });
    const decl = o.allergens === null ? null : _scDoc(S, 'FRAG', `${o.file}_Allergen-Declaration.pdf`, { effectiveDate: _scDate(70) });
    const id = _scIng(S, { key: o.key, name: o.name, cas: o.cas || '', supplier: SUP, grade: 'Fragrance', state: 'Liquid', function: o.function || 'Fragrance',
      class: o.class || 'fragrance', density: o.density, cost: o.cost, documents: decl ? [cert, decl] : [cert],
      stockOnHand: o.stock, stockUnit: 'kg', reorderThreshold: o.reorder, notes: o.notes || '' });
    const ing = S.ingredients.find(i => i.id === id);
    ing.fragranceDetails = { ifraAmendment: '51st', ifraCertDocId: cert.id,
      ifraLimits: o.limits.map(([category, v]) => v === 'NR' ? { category, unrestricted: true } : v === 'X' ? { category, maxPct: 0, prohibited: true } : { category, maxPct: v }) };
    if (o.allergens !== null) { ing.fragranceAllergens = o.allergens.map(([substance, cas, pct]) => ({ substance, cas, pct })); ing.allergenDeclDocId = decl.id; }
    return id;
  };
  const accord = mat({ key: 'fr-accord', file: 'Citrus-Bloom-Accord-CB-7', name: 'Citrus Bloom Accord CB-7', density: 0.89, cost: 96, stock: 6, reorder: 2,
    limits: [['1', 'X'], ['4', 12], ['5A', 2.8], ['5B', 1.4], ['5C', 2], ['9', 10], ['12', 'NR']],
    allergens: [['Limonene', '5989-27-5', 42], ['Linalool', '78-70-6', 6.5], ['Citral', '5392-40-5', 3.2], ['Geraniol', '106-24-1', 0.8], ['Citronellol', '106-22-9', 0.4]],
    notes: 'Bergamot, lemon and petitgrain top. Not permitted in lip products (category 1).' });
  const lavandin = mat({ key: 'fr-lavandin', file: 'Lavandin-Oil-Grosso', name: 'Lavandin Oil Grosso', density: 0.89, cost: 54, stock: 4, reorder: 1.5,
    limits: [['4', 20], ['5A', 5], ['5B', 2.5], ['5C', 5], ['9', 20], ['12', 'NR']],
    allergens: [['Linalool', '78-70-6', 32], ['Linalyl Acetate', '115-95-7', 28], ['Camphor', '76-22-2', 7], ['Terpineol', '98-55-5', 1.2], ['Limonene', '5989-27-5', 0.9], ['Geraniol', '106-24-1', 0.4]] });
  const linalool = mat({ key: 'fr-linalool', file: 'Linalool', name: 'Linalool', cas: '78-70-6', density: 0.86, cost: 22, stock: 5, reorder: 1,
    limits: [['all', 'NR']], allergens: null, notes: 'A single aroma chemical on the EU allergen list: counted as 100% of itself.' });
  const musk = mat({ key: 'fr-musk', file: 'White-Musk-Accord-WM-2', name: 'White Musk Accord WM-2', density: 1.0, cost: 140, stock: 3, reorder: 1,
    limits: [['all', 'NR']], allergens: [], notes: 'The declaration states no Annex III allergens.' });
  const dpg = mat({ key: 'fr-dpg', file: 'Dipropylene-Glycol', name: 'Dipropylene Glycol (fragrance grade)', cas: '25265-71-8', function: 'Solvent', class: 'small-molecule',
    density: 1.02, cost: 4.2, stock: 20, reorder: 5, limits: [['all', 'NR']], allergens: [] });
  const waterFr = _scIng(S, { key: 'water-fr', name: 'Water (DI) — fragrance', cas: '7732-18-5', supplier: 'In-house', grade: 'Cosmetic', state: 'Liquid', function: 'Solvent', class: 'small-molecule', density: 1.0, cost: 0.02 });

  const settle = (id, more) => Object.assign(S.formulations.find(f => f.id === id), more);
  const oil = _scFormula(S, {
    key: 'citrus-bloom-oil', name: 'Citrus Bloom Fragrance Oil', projectId: proj, type: 'Fragrance', family: 'Fine fragrance', application: 'Eau de parfum',
    regulatoryCategory: 'Cosmetic', owner: 'Priya Nair', tags: ['fragrance', 'IFRA'],
    description: 'Citrus-lavender oil, dosed at 15% in the eau de parfum (IFRA category 4). Open the Fragrance tab for the limits, the highest dosage that passes, and the allergens to label.',
    rows: [{ ing: accord, amount: 35, role: 'Fragrance' }, { ing: lavandin, amount: 10, role: 'Fragrance' }, { ing: linalool, amount: 5, role: 'Fragrance' },
           { ing: musk, amount: 20, role: 'Fragrance' }, { ing: dpg, amount: 30, role: 'Solvent' }],
    steps: ['Weigh the accord, lavandin oil and linalool into the vessel.', 'Add the musk accord and mix 10 min.', 'Dilute with dipropylene glycol, mix 15 min, and mature 48 h at 15 °C before filtering.'],
  });
  settle(oil, { ifraCategory: '4', productUse: 'leave-on', ifraDosagePct: 15 });
  const lotion = _scFormula(S, {
    key: 'citrus-bloom-lotion', name: 'Citrus Bloom Body Lotion', projectId: proj, type: 'Lotion', family: 'Body care', application: 'Body lotion',
    regulatoryCategory: 'Cosmetic', owner: 'Priya Nair', tags: ['fragrance', 'IFRA'],
    description: 'Body lotion scented with the Citrus Bloom oil at 2% (IFRA category 5A, leave-on). The oil is a sub-formula, so its materials are checked at their share of the lotion.',
    qsWater: waterFr,
    rows: [{ sub: oil, amount: 2, role: 'Fragrance' }, { ing: 'ing-glycerin', amount: 4, role: 'Humectant' }, { ing: 'ing-xanthan', amount: 0.3, role: 'Thickener' },
           { ing: 'ing-phenox', amount: 0.8, role: 'Preservative' }],
    steps: ['Disperse xanthan gum in glycerin, add to the water with stirring.', 'Add phenoxyethanol below 40 °C.', 'Add the fragrance oil last, mix 10 min.'],
  });
  settle(lotion, { ifraCategory: '5A', productUse: 'leave-on' });
}

function buildShowcaseDemo() {
  const S = _scNew();
  _scPaint(S);
  _scCosmetic(S);
  _scFood(S);
  _scPharma(S);
  _scClean(S);
  _scAdhesive(S);
  _scEpoxy(S);
  _scHair(S);
  _scVolumeFill(S);
  _scSerum50(S);
  _scFragrance(S);   // last: its IDs follow everyone else's
  return {
    version: (typeof db !== 'undefined' && db.version) || 1,
    projects: S.projects, ingredients: S.ingredients, formulations: S.formulations,
    batches: S.batches, samples: S.samples, testResults: S.testResults,
    templates: S.templates, parameters: S.parameters, equipment: S.equipment,
    lots: S.lots, stockMovements: S.stockMovements, auditLog: S.auditLog,
  };
}

// ---- Loader UI hook ----
async function loadShowcaseDemoConfirmed(_confirmed) {
  const counts = {
    projects: db.projects.length, ingredients: db.ingredients.length,
    formulations: db.formulations.length, batches: db.batches.length,
    samples: db.samples.length, testResults: db.testResults.length,
  };
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  // Cloud-awareness (Pro): applyDataset()+saveDB() write to the local db, which
  // the Pro sync hook then pushes to the CLOUD workspace — and to any shared
  // members. So the demo is NOT a throwaway sandbox: it's real data that syncs.
  // Guard data integrity:
  //   • a member of someone else's workspace must not replace everyone's data;
  //   • a Pro owner gets a heads-up that it lands in the cloud + how to wipe it,
  //     EVEN on an empty workspace (where there's nothing to "replace", so the
  //     loader would otherwise skip the confirm — which is exactly the path the
  //     first-run "Explore the demo" hero hits).
  let _proUser = null;
  try { _proUser = (typeof window !== 'undefined' && window.__pro && window.__pro.getCurrentUser) ? window.__pro.getCurrentUser() : null; } catch (_) {}
  const cloudActive = !!(_proUser && _proUser.workspaceId);
  const sharedNonOwner = !!(cloudActive && _proUser.role && _proUser.role !== 'owner');

  if (sharedNonOwner) {
    toast('This is a shared workspace you don’t own — loading the demo would replace everyone’s data. Switch to your own workspace first.');
    return;
  }

  if (!_confirmed && (total > 0 || cloudActive)) {
    const replacePart = total > 0
      // Naming WHOSE numbers these are is the whole point: they are the current
      // workspace, about to be destroyed. Unlabelled, under a heading about the
      // Showcase demo, they read as the demo's contents — and Showcase actually
      // loads 9 projects / 82 ingredients / 24 formulas, nothing like them.
      ? ('Loading the SHOWCASE demo will REPLACE all current data.\n\n'
         + 'Your workspace right now — all of this is deleted:\n\n' +
         `  • ${counts.projects} project(s)\n  • ${counts.ingredients} ingredient(s)\n` +
         `  • ${counts.formulations} formula(s)\n  • ${counts.batches} batch(es)\n` +
         `  • ${counts.samples} sample(s)\n  • ${counts.testResults} test report(s)\n\n`)
      : 'This loads the Showcase demo — a realistic multi-industry dataset — into your workspace.\n\n';
    const cloudPart = cloudActive
      ? 'Note: this is real data in your CLOUD workspace — it syncs to your other devices and any members. Great for exploring; “Remove demo data” (Settings → Data) takes it out again and keeps anything you added.\n\n'
      : '';
    const tailPart = total > 0
      ? 'Recoverable: a one-click “Restore previous data” snapshot is saved so you can undo this and get your current data back.\n\nTo keep your data, use Add instead: it puts the demo alongside what you have.'
      : 'Continue?';
    confirmDataAction({
      title: 'Replace all with Showcase Demo',
      message: replacePart + cloudPart + tailPart,
      cooldownMs: total > 0 ? 5000 : 0,             // 5s cooldown only when DESTROYING existing data
      confirmLabel: total > 0 ? 'Replace & load' : 'Load demo',
      danger: total > 0,
      onConfirm: () => loadShowcaseDemoConfirmed(true),
    });
    return;
  }
  try {
    const big = buildShowcaseDemo();
    if (typeof captureRestorePoint === 'function' && dbHasUserData()) captureRestorePoint('Load showcase demo');
    applyDataset(big);
    // Clean slate: the demo reuses stable ids, so applyDataset's prune would KEEP
    // matching stars/recents from a prior session. Wipe favorites (local + cloud)
    // and recents outright so the demo starts star-free.
    if (typeof favoritesClearAll === 'function') favoritesClearAll();
    if (typeof recentsClearAll === 'function') recentsClearAll();
    // Fresh DOE Matrix view: drop any column state a prior session left so the
    // demo opens on the first-init default ("Composition + Tests"), not a stale
    // "Custom / all columns" view. Next asmInit() re-applies the default.
    delete db.assembler;
    const boot = (typeof _demoBootstrapLibraries === 'function') ? await _demoBootstrapLibraries(db) : null;
    if (typeof recordDemoLoad === 'function') recordDemoLoad('showcase', 'Showcase demo', { mode: 'replace' });
    saveDB();
    const bootBit = boot && (boot.methodsCreated || boot.equipmentCreated)
      ? `\n  • ${boot.methodsCreated} Test Methods + ${boot.equipmentCreated} Equipment (library bootstrap)` : '';
    toast(`Loaded Showcase demo:\n  • ${big.projects.length} projects\n  • ${big.ingredients.length} ingredients\n  • ${big.formulations.length} formulas\n  • ${big.batches.length} batches\n  • ${big.lots.length} lots\n  • ${big.testResults.length} test reports${bootBit}`);
    _closeSettingsAndGo('dashboard');
  } catch (e) {
    toast('Failed to generate showcase: ' + (e?.message || e));
    console.error(e);
  }
}

// ADDITIVE variant — same dataset as loadShowcaseDemoConfirmed, but nothing
// existing is touched: same shape as loadQcSeriesDemo (js/views/dataQcSeries.js),
// which this mirrors. Existing was replace-only, which is the wrong tool for
// "let me see the showcase alongside my own work" — asked for directly
// (Jun, 2026-09-22) rather than built ahead of a request.
//
// buildShowcaseDemo() bakes fixed ids (`ing-titanium-dioxide`, `form-…`) that
// cross-reference each other consistently, so — UNLIKE the QC series demo,
// which reuses an ingredient the user already has by NAME — this does NOT
// dedupe ingredients. Deduping would let a showcase batch/lot land its stock
// movements on the user's REAL ingredient (same name, e.g. "Titanium
// Dioxide"), silently corrupting real on-hand quantities. Every ingredient
// (and everything else) is created fresh; the visual cost is a possible
// duplicate-looking name, which is the safe trade.
//
// The other real collision risk is cosmetic but real: buildShowcaseDemo()'s
// uid()s (ING-001, PROJ-001, …) use the SAME sequential scheme as the app's
// own genUid(), starting back at 1 — so they'd read as duplicates of the
// user's real ING-001, PROJ-001 on screen (not a hard conflict; ids, the
// actual link mechanism, stay unique — see the header comment on that field
// above). Namespaced with an -SC- infix before anything is pushed, the same
// role the QC series demo's own ING-QCS-* scheme plays, just applied as a
// rewrite instead of baked into a second builder.
const _SHOWCASE_ADDITIVE_COLLECTIONS = [
  'projects', 'ingredients', 'templates', 'parameters', 'equipment',
  'formulations', 'batches', 'samples', 'testResults', 'lots', 'stockMovements',
];
async function loadShowcaseDemoAdditive(_confirmed) {
  const big = buildShowcaseDemo();
  const counts = {
    projects: big.projects.length, ingredients: big.ingredients.length,
    formulations: big.formulations.length, batches: big.batches.length,
    samples: big.samples.length, testResults: big.testResults.length,
    lots: big.lots.length,
  };
  if (!_confirmed) {
    confirmDataAction({
      title: 'Add Showcase demo',
      message: `Adds ${counts.projects} projects · ${counts.ingredients} ingredients · `
        + `${counts.formulations} formulas · ${counts.batches} batches · ${counts.samples} samples · `
        + `${counts.testResults} test reports · ${counts.lots} lots.\n\n`
        + 'Your existing data is kept, untouched — nothing is replaced. "Remove demo data" '
        + '(Settings → Data) takes it back out again.'
        + ((typeof bulkReplaceHitsCloud === 'function' && bulkReplaceHitsCloud())
            ? '\n\nNote: this is a Pro cloud workspace — the added records sync to your other devices and any members, same as anything else you create.'
            : ''),
      confirmLabel: 'Add demo data',
      onConfirm: () => loadShowcaseDemoAdditive(true),
    });
    return;
  }
  try {
    // buildShowcaseDemo() bakes FIXED ids (unlike the QC series demo's tag
    // parameter), so a second additive load would collide id-for-id with the
    // first instead of adding a copy — loadDemoAdditive blocks that (checks
    // db.demoLoads for the 'showcase' key before doing anything else).
    // No ingredient dedup-by-name here (unlike loadQcSeriesDemo): Showcase
    // carries lots + stockMovements, and reusing an ingredient by name would
    // let a showcase batch's stock consumption land on the user's REAL
    // ingredient of the same name, corrupting real on-hand quantities. Every
    // record is created fresh; a duplicate-looking ingredient name is the
    // safe trade. Its own library-bootstrap pass (test methods / equipment
    // auto-created from free-text references) does the opposite — reusing
    // "pH Meter" by name is a feature there, not a risk, since a method/
    // equipment record has no stock to corrupt.
    const res = await loadDemoAdditive({
      key: 'showcase', label: 'Showcase demo',
      fetchDataset: async () => big,
      collections: _SHOWCASE_ADDITIVE_COLLECTIONS,
      namespace: 'SC',
    });
    if (!res) return;   // already loaded — loadDemoAdditive already toasted
    counts.ingredients = (res.raw.ingredients || []).length;   // reused by name not counted (54h)
    counts.lots = (res.raw.lots || []).length;
    const bootBit = res.boot && (res.boot.methodsCreated || res.boot.equipmentCreated)
      ? `\n  • ${res.boot.methodsCreated} Test Methods + ${res.boot.equipmentCreated} Equipment (library bootstrap)` : '';
    toast(`Added Showcase demo:\n  • ${counts.projects} projects\n  • ${counts.ingredients} ingredients\n  • ${counts.formulations} formulas\n  • ${counts.batches} batches\n  • ${counts.lots} lots\n  • ${counts.testResults} test reports${bootBit}${_demoSkippedNote(res)}`);
  } catch (e) {
    toast('Failed to add showcase: ' + (e?.message || e));
    console.error(e);
  }
}
