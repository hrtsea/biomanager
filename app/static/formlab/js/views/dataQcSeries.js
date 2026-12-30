// ============================================================
// QC TIME SERIES DEMO — additive (your data is kept)
//
// 24 months of monthly release QC on one shampoo family, built so the
// Compare Results and Stability & Trends plots have a long, honest series to
// chew on. Everything is DETERMINISTIC (seeded pseudo-random, no Date.now in
// the values) so two loads give identical numbers and demo videos stay valid.
//
// Each planted case exercises one feature, and test/qc-series-demo.test.js
// asserts they survive (a refactor that flattens the data fails the test):
//   1. Clarifying   — viscosity drifts down, crosses its lower limit ~month 20
//                     (short of the 24-month target); its 40 °C twin crosses
//                     much sooner → accelerated vs ambient side by side.
//   2. Moisturizing — an out-of-control episode (months 9-11) that recovers,
//                     so a first-to-last drift number hides the event.
//   3. Volumizing   — pH passes but sits inside the near-limit margin.
//   4. Kids         — its own panel with a DIFFERENT pH spec → "specs differ
//                     between the selected series" on the chart / in Compare.
//   5. Repair       — viscometer swapped at month 12 → a step bias for
//                     Test Analytics → Instrument Drift.
//   6. pH is measured in TRIPLICATE (panel minReps 3); one report is one
//                     reading short → Incomplete.
//   7. Three dates carry a SECOND sample measured the same day → same-date
//                     pooling (one trend point, n= readings behind it).
// ============================================================

const QC_DEMO_KEY = 'qc-series';
const QC_DEMO_LABEL = 'QC time series demo';
const _QC_MONTHS = 24;          // ambient pulls
const _QC_ACC_MONTHS = 12;      // 40 °C pulls (accelerated studies stop earlier)

// Product number in a record ID, in genUid's 4-digit shape (FORM-QCS-0001).
function _qcsN(pi) { return String(pi + 1).padStart(4, '0'); }

// Tiny deterministic LCG — same sequence every load.
function _qcRand(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
const _qcRound = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
// Month m of the series as a date string, counting back from the 1st of this
// month so the newest reading is always "now" and the series is 24 months long.
function _qcDate(m, months) {
  const d = new Date();
  d.setUTCDate(1); d.setUTCHours(0, 0, 0, 0);
  d.setUTCMonth(d.getUTCMonth() - (months - 1 - m));
  return d.toISOString().slice(0, 10);
}

const _QC_INGS = [
  { key: 'water', name: 'Water (DI)', cas: '7732-18-5', cls: 'small-molecule', state: 'Liquid', fn: 'Solvent', density: 1.0, pct: 62 },
  { key: 'sles', name: 'Sodium Laureth Sulfate (70%)', cas: '9004-82-4', cls: 'surfactant', state: 'Liquid', fn: 'Surfactant', density: 1.05, pct: 22 },
  { key: 'capb', name: 'Cocamidopropyl Betaine (30%)', cas: '61789-40-0', cls: 'surfactant', state: 'Liquid', fn: 'Co-surfactant', density: 1.04, pct: 10 },
  { key: 'glyc', name: 'Glycerin', cas: '56-81-5', cls: 'small-molecule', state: 'Liquid', fn: 'Humectant', density: 1.26, pct: 5 },
  { key: 'pres', name: 'Phenoxyethanol', cas: '122-99-6', cls: 'small-molecule', state: 'Liquid', fn: 'Preservative', density: 1.1, pct: 1 },
];

// The five products. `story` drives the planted behaviour; `acc` adds a 40 °C
// series. `kidsPanel` puts that product on the panel with the other pH spec.
const _QC_PRODUCTS = [
  // 18 months of record with the crossing ~4 months AHEAD: a projection only
  // means something while the spec is still in front of the data.
  { key: 'clar', name: 'Clarifying Shampoo — QC', story: 'drift', acc: true,  visc0: 4800, ph0: 6.05, months: 18, accMonths: 9 },
  { key: 'mois', name: 'Moisturizing Shampoo — QC', story: 'ooc',   acc: false, visc0: 5200, ph0: 6.10 },
  { key: 'volu', name: 'Volumizing Shampoo — QC', story: 'near',  acc: false, visc0: 4400, ph0: 5.62 },
  { key: 'kids', name: 'Kids Shampoo — QC', story: 'other-spec', acc: false, visc0: 3900, ph0: 6.50, kidsPanel: true },
  { key: 'repa', name: 'Repair Shampoo — QC', story: 'instrument', acc: true, visc0: 5000, ph0: 6.00 },
];

// PURE: the planted numbers for one product × one series (ambient | acc).
// Returns [{ m, date, ph: [3 readings], visc, active, foam, tvc, appearance }].
//
// Both arms are set down at the SAME T0 (the batch date) and the accelerated one
// simply stops earlier — which is how a real protocol runs, and how ICH reads
// them. `_qcDate` counts back from this month, so anchoring BOTH arms to the
// ambient span is what lines up their month 0; anchoring each to its own length
// made the 9-month accelerated arm appear to start 9 months after the batch
// (caught 2026-09-20: BATCH-QCS-1, now BATCH-QCS-0001, made 2025-04-01, its 40 °C pulls starting
// 2026-01-01). The Elapsed axis hid it, because each series starts at its own
// T0 there; the Date axis showed it, and it was wrong.
function _qcSeriesPoints(prod, kind) {
  const months = kind === 'acc' ? (prod.accMonths || _QC_ACC_MONTHS) : (prod.months || _QC_MONTHS);
  const anchor = prod.months || _QC_MONTHS;   // the ambient span = the shared T0
  const rnd = _qcRand(prod.key.charCodeAt(0) * 7919 + (kind === 'acc' ? 31 : 17));
  const out = [];
  for (let m = 0; m < months; m++) {
    const jit = (s) => (rnd() - 0.5) * s;
    let visc = prod.visc0, ph = prod.ph0, active = 14.1, foam = 152, tvc = 20;
    // Ambient/accelerated ageing: everything loses a little viscosity + actives.
    const age = kind === 'acc' ? m * 2 : m;         // 40 °C ≈ 2× the ambient rate
    if (prod.story === 'drift') {
      // Crosses the 3000 cP lower limit at ~month 22 ambient (≈ -82 cP/month),
      // i.e. ~4 months past the last reading → a projection, not a breach.
      // Real release scatter on top (about ±100 cP): with only the shared
      // ±22 the line read R² = 1.00, which no bench ever produces.
      visc = prod.visc0 - 82 * age + jit(320);
      active = 14.1 - 0.02 * age;
    } else if (prod.story === 'ooc') {
      // Flat, except an excursion in months 9-11 that then recovers.
      visc = prod.visc0 + jit(60);
      if (m >= 9 && m <= 11) visc = prod.visc0 + 780 + jit(40);
    } else if (prod.story === 'instrument') {
      // Same material; the bench changes at month 12 (+8% step).
      visc = (prod.visc0 - 18 * age) * (m >= 12 ? 1.08 : 1);
    } else {
      // Flat products: ordinary QC scatter, no systematic march. A smooth
      // series makes σ tiny, so every point trips a Nelson rule and the
      // control chart cries wolf — real release data is noisy.
      visc = prod.visc0 + jit(220);
    }
    visc += jit(45);
    const ageing = (prod.story === 'drift' || prod.story === 'instrument') ? age : 0;
    ph = prod.ph0 - 0.004 * ageing + jit(0.07);
    active = active - 0.015 * ageing + jit(0.22);
    foam = foam - 0.9 * ageing + jit(9);
    tvc = Math.max(1, Math.round(tvc + ageing * (kind === 'acc' ? 1.8 : 0.4) + jit(14)));
    // pH in triplicate — genuine replicate scatter, so mean ± SD is real.
    const phs = [ph + jit(0.05), ph + jit(0.05), ph + jit(0.05)].map(v => _qcRound(v, 2));
    out.push({
      m, date: _qcDate(m, anchor),
      ph: phs, visc: _qcRound(visc, 0), active: _qcRound(active, 2),
      foam: _qcRound(foam, 0), tvc, appearance: 'pass',
    });
  }
  return out;
}

// PURE: the whole plan (records to insert), so a test can assert the planted
// cases without touching the DOM or the live db.
function _qcSeriesPlan(tag, sfx) {
  tag = tag || '';
  sfx = sfx || '';
  const id = (s) => `demo-qc-${s}${tag}`;
  const now = new Date().toISOString();
  const PANEL_PARAMS = (phSpec) => ([
    { parameter: 'pH', type: 'scalar', valueType: 'Numerical', unit: '', method: 'USP <791>',
      specRaw: `${phSpec[0]}..${phSpec[1]}`, acceptanceCriteria: { min: phSpec[0], max: phSpec[1] }, required: true, minReps: 3 },
    { parameter: 'Viscosity', type: 'scalar', valueType: 'Numerical', unit: 'cP', method: 'ASTM D2196',
      specRaw: '3000..6000', acceptanceCriteria: { min: 3000, max: 6000 }, required: true },
    { parameter: 'Active matter', type: 'scalar', valueType: 'Numerical', unit: '%', method: 'ASTM D1173',
      specRaw: '12..16', acceptanceCriteria: { min: 12, max: 16 } },
    { parameter: 'Foam height (cylinder)', type: 'scalar', valueType: 'Numerical', unit: 'mm', method: 'ASTM D1173',
      specRaw: '>=120', acceptanceCriteria: { min: 120 } },
    { parameter: 'Microbial (TVC)', type: 'scalar', valueType: 'Numerical', unit: 'CFU/g', method: 'ISO 21149',
      specRaw: '<=100', acceptanceCriteria: { max: 100 } },
    { parameter: 'Appearance', type: 'categorical', valueType: 'Text', method: 'Visual inspection',
      // `requiredValue` is what a text spec parses to (_parseSpec) and what
      // _evalPassFail reads; `equals` was never read, so this panel's Appearance
      // was never judged (14q).
      specRaw: '=pass', acceptanceCriteria: { requiredValue: 'pass' } },
  ]);

  const project = {
    id: id('proj'), uid: 'PROJ-QCS' + sfx, name: 'QC Time Series Demo' + (sfx ? ' (copy)' : ''),
    status: 'Active', lead: 'qc-lab',
    description: '24 months of monthly release QC on one shampoo family — built for the Compare Results and Stability & Trends plots: a drift that crosses spec, an out-of-control episode that recovers, a near-limit pass, two storage conditions, an instrument swap, pH triplicates.',
    createdAt: now, updatedAt: now,
  };
  const ingredients = _QC_INGS.map(i => ({
    id: id('ing-' + i.key), uid: `ING-QCS-${i.key.toUpperCase()}${sfx}`, name: i.name + (sfx ? sfx : ''),
    cas: i.cas, class: i.cls, physicalState: i.state, function: i.fn, density: i.density,
    createdAt: now, updatedAt: now,
  }));
  // Declared ONCE for the whole panel, because which storage arm a pull came
  // from belongs to the run, not to the pH method. The report editor shows it
  // once per report and stamps it onto every measurement, so the roll-ups still
  // group by it per reading. Key `Storage` matches what the measurements below
  // capture (the editor also matches case-insensitively, so a hand-authored
  // declaration slugged to `storage` finds the same values).
  const STORAGE_COND = [{ key: 'Storage', label: 'Storage', type: 'choice',
    options: ['25 °C / 60% RH', '40 °C / 75% RH'], default: '25 °C / 60% RH' }];
  const templates = [
    { id: id('tmpl'), uid: 'TMPL-QCS' + sfx, name: 'Shampoo Release QC' + (sfx ? sfx : ''),
      industry: 'Cosmetics & Personal Care',
      description: 'Monthly release QC — pH in triplicate, viscosity, active matter, foam, microbial limits, appearance.',
      parameters: PANEL_PARAMS([5.5, 6.5]), conditions: STORAGE_COND, createdAt: now, updatedAt: now },
    { id: id('tmpl-kids'), uid: 'TMPL-QCS-K' + sfx, name: 'Shampoo Release QC — Kids' + (sfx ? sfx : ''),
      industry: 'Cosmetics & Personal Care',
      description: 'Same panel, milder pH window (6.0–7.0) — so a Kids product compared with the others has a DIFFERENT spec.',
      parameters: PANEL_PARAMS([6.0, 7.0]), conditions: STORAGE_COND, createdAt: now, updatedAt: now },
  ];
  const equipment = [
    { id: id('eq-v1'), uid: 'EQP-QCS-V1' + sfx, name: 'QC viscometer VIS-1' + (sfx ? sfx : ''), category: 'Viscometers & rheology', model: 'DV2T', manufacturer: 'Brookfield', status: 'In service', createdAt: now, updatedAt: now },
    { id: id('eq-v2'), uid: 'EQP-QCS-V2' + sfx, name: 'QC viscometer VIS-2' + (sfx ? sfx : ''), category: 'Viscometers & rheology', model: 'DV2T', manufacturer: 'Brookfield', status: 'In service', createdAt: now, updatedAt: now },
  ];

  const formulations = [], batches = [], samples = [], testResults = [];
  _QC_PRODUCTS.forEach((prod, pi) => {
    const fId = id('form-' + prod.key), bId = id('batch-' + prod.key);
    formulations.push({
      id: fId, uid: `FORM-QCS-${_qcsN(pi)}${sfx}`, name: prod.name + (sfx ? sfx : ''),
      status: 'Approved', family: 'Shampoo', application: 'Hair care', projectId: project.id,
      shelfLifeMonths: 24,              // so the projection gets a verdict
      composition: _QC_INGS.map(i => ({ ingredientId: id('ing-' + i.key), amount: i.pct, unit: 'wt%' })),
      createdAt: now, updatedAt: now,
    });
    batches.push({
      id: bId, uid: `BATCH-QCS-${_qcsN(pi)}${sfx}`, formulationId: fId, status: 'Completed',
      targetQuantity: 20000, unit: 'g', preparedBy: 'QC Lab', preparedDate: _qcDate(0, prod.months || _QC_MONTHS),
      equipmentUsedId: equipment[0].id, equipmentUsed: equipment[0].name,
      createdAt: now, updatedAt: now,
    });
    const tmplId = prod.kidsPanel ? templates[1].id : templates[0].id;
    const series = [['amb', _qcSeriesPoints(prod, 'amb')]];
    if (prod.acc) series.push(['acc', _qcSeriesPoints(prod, 'acc')]);
    series.forEach(([kind, pts]) => {
      const sId = id(`samp-${prod.key}-${kind}`);
      samples.push({
        id: sId, uid: `SAMP-QCS-${_qcsN(pi)}${kind === 'acc' ? 'A' : ''}${sfx}`, formulationId: fId, batchId: bId,
        status: 'Completed', quantity: 250, unit: 'mL', preparedBy: 'QC Lab',
        // Both retains are pulled from the batch on day one.
        preparedDate: _qcDate(0, prod.months || _QC_MONTHS),
        description: kind === 'acc' ? 'Accelerated stability pull — 40 °C / 75% RH' : 'Ambient retain — 25 °C / 60% RH',
        createdAt: now, updatedAt: now,
      });
      // The VALUE captured on every measurement. Its vocabulary is DECLARED on
      // the PANEL above (STORAGE_COND) — that is what makes the field appear in
      // the report editor, once per report, and what resolves the label. Key and
      // options must match that declaration.
      const cond = kind === 'acc' ? { Storage: '40 °C / 75% RH' } : { Storage: '25 °C / 60% RH' };
      pts.forEach((pt, i) => {
        // The instrument swap: VIS-2 from month 12 on (that product only).
        const eqId = (prod.story === 'instrument' && pt.m >= 12) ? equipment[1].id : equipment[0].id;
        // One report is a replicate short → Incomplete (pH needs 3).
        const shortReps = prod.story === 'drift' && kind === 'amb' && pt.m === 7;
        const phReads = shortReps ? pt.ph.slice(0, 2) : pt.ph;
        const ms = [];
        phReads.forEach(v => ms.push({ parameter: 'pH', value: String(v), unit: '', type: 'scalar', conditions: cond }));
        ms.push({ parameter: 'Viscosity', value: String(pt.visc), unit: 'cP', type: 'scalar', conditions: cond, equipmentId: eqId });
        ms.push({ parameter: 'Active matter', value: String(pt.active), unit: '%', type: 'scalar', conditions: cond });
        ms.push({ parameter: 'Foam height (cylinder)', value: String(pt.foam), unit: 'mm', type: 'scalar', conditions: cond });
        ms.push({ parameter: 'Microbial (TVC)', value: String(pt.tvc), unit: 'CFU/g', type: 'scalar', conditions: cond });
        ms.push({ parameter: 'Appearance', value: pt.appearance, type: 'categorical', conditions: cond });
        testResults.push({
          id: id(`tr-${prod.key}-${kind}-${pt.m}`), uid: `TEST-QCS-${_qcsN(pi)}${kind === 'acc' ? 'A' : ''}-${String(pt.m + 1).padStart(2, '0')}${sfx}`,
          reportName: `${prod.name.replace(' — QC', '')} QC — ${pt.date}`,
          sampleId: sId, templateId: tmplId, testDate: pt.date, lab: 'In-house QC', performedBy: 'QC Lab',
          equipmentId: equipment[0].id, measurements: ms, createdAt: now, updatedAt: now,
        });
        // Same-date pooling: a second retain measured the same day, 3 times.
        if (prod.story === 'ooc' && kind === 'amb' && (pt.m === 6 || pt.m === 12 || pt.m === 18)) {
          const s2 = id(`samp-${prod.key}-dup${pt.m}`);
          samples.push({
            id: s2, uid: `SAMP-QCS-${_qcsN(pi)}D${pt.m}${sfx}`, formulationId: fId, batchId: bId,
            status: 'Completed', quantity: 250, unit: 'mL', preparedBy: 'QC Lab', preparedDate: pt.date,
            description: 'Second retain pulled the same day (pooled with its twin on the trend)',
            createdAt: now, updatedAt: now,
          });
          testResults.push({
            id: id(`tr-${prod.key}-dup-${pt.m}`), uid: `TEST-QCS-${_qcsN(pi)}D-${String(pt.m + 1).padStart(2, '0')}${sfx}`,
            reportName: `${prod.name.replace(' — QC', '')} QC (retain B) — ${pt.date}`,
            sampleId: s2, templateId: tmplId, testDate: pt.date, lab: 'In-house QC', performedBy: 'QC Lab',
            measurements: [
              ...pt.ph.map(v => ({ parameter: 'pH', value: String(_qcRound(v + 0.03, 2)), unit: '', type: 'scalar', conditions: cond })),
              { parameter: 'Viscosity', value: String(pt.visc + 120), unit: 'cP', type: 'scalar', conditions: cond, equipmentId: eqId },
              { parameter: 'Active matter', value: String(_qcRound(pt.active - 0.05, 2)), unit: '%', type: 'scalar', conditions: cond },
            ],
            createdAt: now, updatedAt: now,
          });
        }
      });
    });
  });

  return { project, ingredients, templates, equipment, formulations, batches, samples, testResults };
}

function _qcSeriesCounts(plan) {
  return {
    formulas: plan.formulations.length, batches: plan.batches.length, samples: plan.samples.length,
    reports: plan.testResults.length,
    measurements: plan.testResults.reduce((n, t) => n + t.measurements.length, 0),
    months: _QC_MONTHS,
  };
}

// Load it. ADDITIVE: nothing existing is touched, and the load is recorded in
// the demo manifest so Settings → Data → "Remove demo data" takes it out again.
function loadQcSeriesDemo(_confirmed) {
  const existing = (db.projects || []).some(p => (p.name || '').startsWith('QC Time Series Demo'));
  const counts = _qcSeriesCounts(_qcSeriesPlan());
  if (!_confirmed) {
    confirmDataAction({
      title: 'Add QC time series demo',
      message: (existing ? 'The QC time series demo is already loaded — this adds another copy.\n\n' : '') +
        `Adds 1 project · ${counts.formulas} formulas · ${counts.batches} batches · ${counts.samples} samples · ${counts.reports} test reports (${counts.measurements} measurements) covering ${counts.months} months of monthly QC. Your existing data is kept, and "Remove demo data" takes it out again.`,
      confirmLabel: 'Add demo data',
      onConfirm: () => loadQcSeriesDemo(true),
    });
    return;
  }
  const before = (typeof demoIdSnapshot === 'function') ? demoIdSnapshot() : null;
  const _demoSnap = (typeof _demoSyncSnapshot === 'function') ? _demoSyncSnapshot() : null;
  const tag = existing ? '-' + Date.now().toString(36) : '';
  const plan = _qcSeriesPlan(tag, existing ? tag.toUpperCase() : '');

  db.projects.push(plan.project);
  // Reuse an ingredient the user already has by name; otherwise add ours.
  const byName = new Map((db.ingredients || []).map(i => [String(i.name || '').trim().toLowerCase(), i]));
  const idMap = new Map();
  plan.ingredients.forEach(ing => {
    const hit = byName.get(String(ing.name || '').trim().toLowerCase());
    if (hit) { idMap.set(ing.id, hit.id); return; }
    db.ingredients.push(ing);
  });
  plan.formulations.forEach(f => {
    f.composition = (f.composition || []).map(r => ({ ...r, ingredientId: idMap.get(r.ingredientId) || r.ingredientId }));
    db.formulations.push(f);
  });
  plan.templates.forEach(t => db.templates.push(t));
  plan.equipment.forEach(e => db.equipment.push(e));
  plan.batches.forEach(b => db.batches.push(b));
  plan.samples.forEach(s => db.samples.push(s));
  plan.testResults.forEach(t => db.testResults.push(t));

  if (typeof recordDemoLoad === 'function') recordDemoLoad(QC_DEMO_KEY, QC_DEMO_LABEL, { mode: 'add', before });
  if (typeof _demoSyncNewRecords === 'function') _demoSyncNewRecords(_demoSnap);
  saveDB();
  const c = _qcSeriesCounts(plan);
  const msg = `QC time series demo added — ${c.reports} reports over ${c.months} months. Try Stability & Trends or Compare Results.`;
  if (typeof _demoAddedToast === 'function') _demoAddedToast(msg, 'Open Stability', () => navigate('stability'));
  else if (typeof toast === 'function') toast('✓ ' + msg);
}
