// ============================================================
// REACTIVE CHEMISTRY: equivalents, index and Solve (docs/REACTIVE_CHEMISTRY_PLAN.md)
// ------------------------------------------------------------
// Jun, 26 Oct: "at least half of the customers will come from coatings, adhesive background … having some sort of
// reactive chemistry representation will go a long way". Decided 27 Oct: an index everywhere (epoxy 98, never
// 0.98 : 1); no target, no color; a polyol's acid counts toward the NCO demand; water is a later preset.
//
//   • An ingredient carries reactiveGroups = [{ group: 'epoxy', basis: 'eew', value: 187 }], the value as the
//     datasheet quotes it. meq/g is derived every time, never stored, so a corrected datasheet value can't leave a
//     stale number behind.
//   • The theoretical-parameter view (js/views/theoretical-params.js) exposes each group as ing.epoxy … ing.vinyl
//     in meq/g (0 when absent, so a solvent adds nothing), plus the datasheet terms (ing.eew, ing.ohv …, null when
//     absent, so `eew < 200` in Smart search skips ingredients without one).
//   • The formula's Composition tab shows a balance strip per reacting pair, with a target from the chip and Solve
//     (Pro: reactive.solve); a batch shows the same from what was weighed, and Pro sets it against the plan.
// Everything here reads the composition through _tpBuildRows, the same rows the Reactive presets evaluate, so the
// strip and the Params tab always agree.
// ============================================================

// How a datasheet quotes a group, and its meq/g. `f` (groups per molecule) needs the ingredient's MW.
const FL_RX_BASES = {
  eew:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.14acbf672d", { defaultValue: "EEW, g/eq" }) : ('EEW, g/eq')),             short: 'EEW',         unit: 'g/eq',     toMeq: v => 1000 / v,     fromMeq: m => 1000 / m },
  ahew:   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.dfe91d5351", { defaultValue: "AHEW, g/eq" }) : ('AHEW, g/eq')),            short: 'AHEW',        unit: 'g/eq',     toMeq: v => 1000 / v,     fromMeq: m => 1000 / m },
  eqw:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.e78e9caac9", { defaultValue: "Equivalent weight, g/eq" }) : ('Equivalent weight, g/eq')), short: 'Eq. wt',    unit: 'g/eq',     toMeq: v => 1000 / v,     fromMeq: m => 1000 / m },
  ohv:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.a2b265b756", { defaultValue: "OH number, mg KOH/g" }) : ('OH number, mg KOH/g')),   short: 'OHV',         unit: '',         toMeq: v => v / 56.1,     fromMeq: m => m * 56.1 },
  av:     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.5292a725a5", { defaultValue: "Acid value, mg KOH/g" }) : ('Acid value, mg KOH/g')),  short: 'AV',          unit: '',         toMeq: v => v / 56.1,     fromMeq: m => m * 56.1 },
  amv:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.577330664e", { defaultValue: "Amine value, mg KOH/g" }) : ('Amine value, mg KOH/g')), short: 'Amine value', unit: '',         toMeq: v => v / 56.1,     fromMeq: m => m * 56.1 },
  ncopct: { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.17ff5212f0", { defaultValue: "NCO, %" }) : ('NCO, %')),                short: 'NCO',         unit: '%',        toMeq: v => v * 10 / 42.02, fromMeq: m => m * 4.202 },
  // Water: H2O + 2 NCO → urea + CO2, so 18.02 / 2 = 9.008 g/eq; 1 % water = 1.11 meq/g.
  wpct:   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.264c7db134", { defaultValue: "Water content, %" }) : ('Water content, %')),      short: 'Water',       unit: '%',        toMeq: v => v * 10 / 9.008, fromMeq: m => m * 0.9008 },
  // Soap (1 Dec, Jun): an oil's saponification (SAP) value, as a datasheet gives it (mg KOH/g) or as soap calculators do
  // (g of NaOH or KOH per g of oil). KOH = NaOH × 56.1 / 40.0. All three are the oil's ester equivalents per gram.
  sap:     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.4cc5516ad9", { defaultValue: "SAP value, mg KOH/g" }) : ('SAP value, mg KOH/g')),   short: 'SAP',         unit: '',         toMeq: v => v / 56.1,     fromMeq: m => m * 56.1 },
  sapnaoh: { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.a81b9be3a1", { defaultValue: "NaOH SAP, g/g" }) : ('NaOH SAP, g/g')),         short: 'NaOH SAP',    unit: '',         toMeq: v => v * 1000 / 40.0, fromMeq: m => m * 0.040 },
  sapkoh:  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.2f28e8f582", { defaultValue: "KOH SAP, g/g" }) : ('KOH SAP, g/g')),          short: 'KOH SAP',     unit: '',         toMeq: v => v * 1000 / 56.1, fromMeq: m => m * 0.0561 },
  // A lye given as its strength: flakes at 90 % KOH, a 50 % NaOH solution.
  naohpct: { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.e06117d332", { defaultValue: "NaOH, %" }) : ('NaOH, %')),               short: 'NaOH',        unit: '%',        toMeq: v => v * 10 / 40.0, fromMeq: m => m * 4.0 },
  kohpct:  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.cc6ee78d8d", { defaultValue: "KOH, %" }) : ('KOH, %')),                short: 'KOH',         unit: '%',        toMeq: v => v * 10 / 56.1, fromMeq: m => m * 5.61 },
  mmol:   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.8b686bba0a", { defaultValue: "mmol/g" }) : ('mmol/g')),                short: '',            unit: 'mmol/g',   toMeq: v => v,            fromMeq: m => m },
  f:      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.44843022d3", { defaultValue: "MW + groups / molecule" }) : ('MW + groups / molecule')), short: '',           unit: 'per molecule', toMeq: (v, mw) => (mw > 0 ? v * 1000 / mw : null) },
};
// The groups, the bases each offers (the first is the datasheet's usual one) and the term its chip uses.
const FL_RX_GROUPS = {
  epoxy:  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.07999dfb0b", { defaultValue: "Epoxy" }) : ('Epoxy')),              bases: ['eew', 'mmol', 'f'],           term: 'eew' },
  amineH: { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.020526c520", { defaultValue: "Amine H (active H)" }) : ('Amine H (active H)')), bases: ['ahew', 'mmol', 'f'],          term: 'ahew' },
  oh:     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.ec7757c45d", { defaultValue: "Hydroxyl" }) : ('Hydroxyl')),           bases: ['ohv', 'eqw', 'mmol', 'f'],    term: 'ohv' },
  nco:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.08aebbcb93", { defaultValue: "Isocyanate" }) : ('Isocyanate')),         bases: ['ncopct', 'eqw', 'mmol', 'f'], term: 'ncopct' },
  cooh:   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.271ee4ebd7", { defaultValue: "Carboxyl" }) : ('Carboxyl')),           bases: ['av', 'eqw', 'mmol', 'f'],     term: 'av' },
  amine:  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.2d48208875", { defaultValue: "Amine (basic N)" }) : ('Amine (basic N)')),    bases: ['amv', 'mmol', 'f'],           term: 'amv' },
  sih:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.13d4d54d5d", { defaultValue: "Si-H" }) : ('Si-H')),               bases: ['mmol', 'eqw', 'f'],           term: 'mmol' },
  vinyl:  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.c306297bbd", { defaultValue: "Vinyl" }) : ('Vinyl')),              bases: ['mmol', 'eqw', 'f'],           term: 'mmol' },
  // Water reacts with NCO (foams, moisture cure; Jun 27 Oct: "later preset", built 28 Oct). `h2o`, not `water`: food
  // workspaces keep a custom field called water.
  h2o:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.792d68634e", { defaultValue: "Water" }) : ('Water')), bases: ['wpct', 'mmol'],          term: 'wpct' },
  // Soap (1 Dec): oils, butters and waxes carry a SAP value; NaOH and KOH are known by CAS (recipe amounts are pure lye).
  ester:  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.8943593e25", { defaultValue: "Oil / fat (SAP)" }) : ('Oil / fat (SAP)')), bases: ['sapnaoh', 'sap', 'sapkoh', 'mmol'], term: 'sap' },
  base:   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.ui.object.575169af28", { defaultValue: "Lye (NaOH / KOH)" }) : ('Lye (NaOH / KOH)')),   bases: ['naohpct', 'kohpct', 'mmol'],  term: 'mmol' },
};
const FL_RX_GROUP_KEYS = Object.keys(FL_RX_GROUPS);
// The datasheet terms the ingredient view and Smart search expose (null when the ingredient has none).
const FL_RX_TERMS = { eew: 'epoxy', ahew: 'amineH', ohv: 'oh', ncoPct: 'nco', av: 'cooh', amineValue: 'amine', sap: 'ester' };

// The pairs that react. index = 100 × Σ num eq / Σ den eq. `preset` names the Params preset with the same formula.
const FL_RX_PAIRS = [
  { key: 'epoxy:amineH', label: 'Amine H : epoxy',  num: ['amineH'], den: ['epoxy'],              numLabel: 'amine H', denLabel: 'epoxy', preset: 'Amine H : epoxy index' },
  { key: 'nco:oh',       label: 'Isocyanate index', num: ['nco'],    den: ['oh', 'amineH', 'cooh'], numLabel: 'NCO',    denLabel: 'OH + NH + COOH', preset: 'Isocyanate index' },
  { key: 'sih:vinyl',    label: 'Si-H : vinyl',     num: ['sih'],    den: ['vinyl'],              numLabel: 'Si-H',    denLabel: 'vinyl', preset: 'Si-H : vinyl index' },
  // Shown only when the formula holds water: the index foams and moisture-cure systems are set by.
  { key: 'nco:ohw',      label: 'Isocyanate index (with water)', num: ['nco'], den: ['oh', 'amineH', 'cooh', 'h2o'], needs: ['h2o'], numLabel: 'NCO', denLabel: 'OH + NH + COOH + water', preset: 'Isocyanate index (with water)' },
  // Soap: lye against the oils' SAP. Read as superfat = 100 − index (5 % superfat = index 95), the soap maker's number.
  { key: 'base:ester',   label: 'Superfat',         num: ['base'],   den: ['ester'],              numLabel: 'lye',     denLabel: 'oils (SAP)', soap: true },
  // NaOH and KOH neutralize an acid too (dogfooding 22 Dec, DF-1222: a carbomer gel on NaOH showed no neutralization).
  // In a soap the lye is the oils' (flRxNumGroups), so an acid beside them never reads as thousands of %.
  { key: 'amine:cooh',   label: 'Neutralization',   num: ['amine', 'base'], den: ['cooh'],        numLabel: 'base',    denLabel: 'COOH', preset: 'Degree of neutralization', unit: '%' },
];

// ---- Numbers ----
function _flRxNum(v) { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : null; }
// 187 · 42.6 · 5.35 · 0.0267: three significant figures, whole numbers from 100 up.
function flRxFmt(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 100) return String(Math.round(v));
  return String(+v.toPrecision(3));
}
function flRxFmtIndex(v) { return (v == null || !Number.isFinite(v)) ? '—' : String(Math.round(v * 10) / 10); }

// meq/g of one stored group row, or null when it can't be worked out (no value, or `f` without an MW).
function flRxMeq(entry, mw) {
  if (!entry) return null;
  const b = FL_RX_BASES[entry.basis], v = _flRxNum(entry.value);
  if (!b || v == null || v <= 0) return null;
  const m = b.toMeq(v, _flRxNum(mw));
  return (m != null && Number.isFinite(m) && m > 0) ? m : null;
}
// Every group of an ingredient in meq/g (absent groups left out). One row per group; a second is ignored.
const FL_RX_WATER_CAS = '7732-18-5';
// NaOH and KOH count as lye by CAS. A recipe amount is the active amount (the app's purity rule: the weigh-out grosses
// up for purity), so a recipe row counts at 100 %; a batch's weighed row is flakes, so flRxAsActive takes its purity
// off first. A stored Lye row (a 50 % solution) describes the material as weighed and still wins.
const FL_RX_LYE_CAS = { '1310-73-2': 40.0, '1310-58-3': 56.1 };
function flRxLyeKind(ing) {
  const mw = ing && FL_RX_LYE_CAS[String(ing.cas || '').trim()];
  return mw === 40.0 ? 'NaOH' : mw === 56.1 ? 'KOH' : '';
}
function flRxIngMeq(ing) {
  const out = {};
  const lyeMw = ing && FL_RX_LYE_CAS[String(ing.cas || '').trim()];
  if (lyeMw && !((ing.reactiveGroups || []).some(g => g && g.group === 'base'))) {
    out.base = 1000 / lyeMw;
  }
  // Water itself counts without being told (a foam's blowing water); a stored h2o row still wins.
  if (ing && String(ing.cas || '').trim() === FL_RX_WATER_CAS && !((ing.reactiveGroups || []).some(g => g && g.group === 'h2o'))) out.h2o = FL_RX_BASES.wpct.toMeq(100);
  ((ing && ing.reactiveGroups) || []).forEach(g => {
    if (!g || !FL_RX_GROUPS[g.group] || out[g.group] != null) return;
    const m = flRxMeq(g, ing.mw);
    if (m != null) out[g.group] = m;
  });
  return out;
}
// The group in its datasheet's own terms: EEW 187 g/eq, OHV 112, NCO 21.8 %, Si-H 7.5 mmol/g.
function flRxTermText(group, meq, basis) {
  const g = FL_RX_GROUPS[group];
  // A SAP value reads in the form it was entered: soap calculators' NaOH SAP 0.135, a datasheet's SAP 190.
  const b = FL_RX_BASES[(basis && /^sap/.test(basis)) ? basis : (g && g.term)];
  if (!g || !b || meq == null) return '';
  if (group === 'base' && !basis) return `Lye ${flRxFmt(meq)} meq/g`;
  const v = flRxFmt(b.fromMeq(meq));
  if (g.term === 'mmol') return `${g.label} ${flRxFmt(meq)} mmol/g`;
  return `${b.short} ${v}${b.unit ? ' ' + b.unit : ''}`;
}
// For the ingredient view: the meq/g fields (0 when absent) and the datasheet terms (null when absent).
function flRxViewFields(ing) { return _flRxFieldsFromMeq(flRxIngMeq(ing), flRxLyeFrac(ing)); }
// Grams of pure lye per gram (soap's lye concentration counts pure NaOH / KOH, so a premixed 50 % lye solution reads
// right): a Lye row's NaOH % / KOH %, mmol/g as NaOH, else 1 for NaOH / KOH by CAS (active, see above). 0 for the rest.
function flRxLyeFrac(ing) {
  if (!ing) return 0;
  const e = (ing.reactiveGroups || []).find(g => g && g.group === 'base' && flRxMeq(g, ing.mw) != null);
  if (e) return e.basis === 'naohpct' || e.basis === 'kohpct' ? Math.min(_flRxNum(e.value), 100) / 100 : flRxMeq(e, ing.mw) * 0.040;
  return flRxLyeKind(ing) ? 1 : 0;
}
function _flRxFieldsFromMeq(meq, lyeFrac) {
  const out = { lyeMass: lyeFrac > 0 ? lyeFrac : 0 };
  FL_RX_GROUP_KEYS.forEach(k => { out[k] = meq[k] || 0; });
  Object.entries(FL_RX_TERMS).forEach(([t, grp]) => {
    const b = FL_RX_BASES[FL_RX_GROUPS[grp].term];
    out[t] = meq[grp] != null ? +b.fromMeq(meq[grp]).toPrecision(4) : null;
  });
  return out;
}
// A sub-formula row's groups (step 4, Jun 28 Oct): its own composition's meq/g, weighted by mass, so a premix or a
// kit's Part A / Part B counts. Nested premixes roll up through _tpBuildRows; a cycle reads as no groups. Cached for
// the current task only (a Solve re-reads the same premix 80 times; the next edit is a new task).
const _flRxSubStack = new Set();
let _flRxSubCache = null;
function flRxSubViewFields(sub) {
  if (!sub || !sub.id || _flRxSubStack.has(sub.id)) return _flRxFieldsFromMeq({});
  if (!_flRxSubCache) { _flRxSubCache = new Map(); Promise.resolve().then(() => { _flRxSubCache = null; }); }
  if (_flRxSubCache.has(sub.id)) return { ..._flRxSubCache.get(sub.id) };
  _flRxSubStack.add(sub.id);
  try {
    const rows = _flRxRows(sub.composition);
    const total = rows.reduce((t, r) => t + (r.amount > 0 ? r.amount : 0), 0);
    const meq = {};
    if (total > 0) FL_RX_GROUP_KEYS.forEach(g => {
      let t = 0;
      rows.forEach(r => { const m = r && r.ing ? _flRxNum(r.ing[g]) : null; if (m) t += r.amount * m; });
      if (t > 0) meq[g] = t / total;
    });
    let lt = 0;
    if (total > 0) rows.forEach(r => { const m = r && r.ing ? _flRxNum(r.ing.lyeMass) : null; if (m) lt += r.amount * m; });
    const out = _flRxFieldsFromMeq(meq, total > 0 ? lt / total : 0);
    _flRxSubCache.set(sub.id, out);
    return { ...out };
  } finally { _flRxSubStack.delete(sub.id); }
}

// ---- The ingredient's chips (detail page, list column) ----
function flRxChipsHtml(ing) {
  const meq = flRxIngMeq(ing);
  const rows = ((ing && ing.reactiveGroups) || []).filter(g => g && meq[g.group] != null);
  // NaOH / KOH count as lye by their CAS with nothing stored (soap, 1 Dec): say so on the page, or nothing would.
  const lye = (meq.base != null && !rows.some(g => g.group === 'base')) ? _flRxLyeChip(ing, meq.base) : '';
  if (!rows.length) return lye;
  return lye + rows.map(g => {
    const how = g.basis === 'f' ? `MW ${_flRxNum(ing.mw)} × ${_flRxNum(g.value)} per molecule · ` : '';   // the MW as recorded (170.3), not rounded
    return `<span class="fl-rx-chip" title="${esc(FL_RX_GROUPS[g.group].label)}: ${esc(how)}${flRxFmt(meq[g.group])} meq/g">${esc(flRxTermText(g.group, meq[g.group], g.basis))}</span>`;
  }).join('');
}
function flRxListText(ing) {
  const meq = flRxIngMeq(ing);
  const stored = (ing && ing.reactiveGroups) || [];
  return Object.keys(meq).map(k => {
    const e = stored.find(x => x && x.group === k);
    if (k === 'base' && !e && flRxLyeKind(ing)) return `${flRxLyeKind(ing)} lye`;
    return flRxTermText(k, meq[k], e && e.basis);
  }).join(' · ');
}
function _flRxLyePurity(ing) { const p = _flRxNum(ing && ing.purity); return (p != null && p > 0 && p <= 100) ? p : 100; }
// A batch's weighed rows as active amounts: NaOH / KOH found by CAS (no stored Lye row) count at their purity, since
// 111 g of 90 % flakes is 100 g of KOH. Everything else passes through. A recipe is already active: never call it there.
function flRxAsActive(comp) {
  return (comp || []).map(c => {
    const ing = c && c.ingredientId && (db.ingredients || []).find(i => i.id === c.ingredientId);
    if (!ing || !flRxLyeKind(ing) || (ing.reactiveGroups || []).some(g => g && g.group === 'base')) return c;
    const p = _flRxLyePurity(ing), a = parseFloat(c.amount);
    return p < 100 && Number.isFinite(a) ? { ...c, amount: a * p / 100 } : c;
  });
}
function _flRxLyeChip(ing, meq) {
  const kind = flRxLyeKind(ing), pur = _flRxLyePurity(ing);
  return `<span class="fl-rx-chip" title="Counts as lye by its CAS number: ${flRxFmt(meq)} meq/g${pur < 100 ? `; recipe amounts are pure ${esc(kind)}, the weigh-out grosses up for ${pur} %` : ''}">${esc(kind)} lye</span>`;
}

// ---- A composition's pairs and index ----
// Rows as the Reactive presets see them (a sub-formula row carries its own composition's groups: flRxSubViewFields).
function _flRxRows(comp) { return typeof _tpBuildRows === 'function' ? _tpBuildRows(comp || []) : []; }
function _flRxSum(rows, groups) {
  let s = 0;
  rows.forEach(r => { if (!r || !r.ing) return; groups.forEach(g => { const m = _flRxNum(r.ing[g]); if (m) s += r.amount * m; }); });
  return s / 1000;   // eq per Σ amount (per 100 g when the rows are wt%)
}
// The groups that count on top: a neutralizer's lye only where no oil (SAP) takes it.
function flRxNumGroups(pair, rows) {
  return pair.key === 'amine:cooh' && _flRxSum(rows, ['ester']) > 0 ? pair.num.filter(g => g !== 'base') : pair.num;
}
function flRxEval(pair, rows) {
  const num = _flRxSum(rows, flRxNumGroups(pair, rows)), den = _flRxSum(rows, pair.den);
  return { num, den, index: den > 0 ? 100 * num / den : null };
}
// ---- Soap (1 Dec, Jun): the lye pair reads as superfat, and the lye's share of lye + water ----
// Superfat = 100 − index: 5 % less lye than the oils take is index 95. Below 0 is lye excess, which burns skin, so it
// shows red with or without a target (the one exception to "no target, no color").
function flRxShown(pair, index) { return (pair && pair.soap && index != null) ? 100 - index : index; }
function flRxLyeExcess(pair, index) { return !!(pair && pair.soap && index != null && index > 100.05); }
// Lye concentration as weighed: the lye rows' mass over lye + water. Water counts by CAS, or by an ingredient's Water
// group (1 meq/g of h2o = 9.008 mg of water per g). null when there is no lye or no water.
function flRxLyeConc(rows) {
  let lye = 0, water = 0;
  (rows || []).forEach(r => {
    if (!r || !r.ing || !(r.amount > 0)) return;
    // Pure lye: the row's lyeMass (g per g); a row whose lye share is unknown counts whole.
    if (_flRxNum(r.ing.base) > 0) lye += r.amount * (_flRxNum(r.ing.lyeMass) > 0 ? r.ing.lyeMass : 1);
    const h = _flRxNum(r.ing.h2o);
    if (h > 0) water += r.amount * h * 0.009008;
  });
  return lye > 0 && water > 0 ? 100 * lye / (lye + water) : null;
}
// Oils, butters and fats in a soap with no SAP value: left out of the lye, so the superfat reads wrong. Fragrance,
// essential, mineral and silicone oils don't saponify (or barely) and are not named.
function flRxMissingSap(comp, depth) {
  const out = [], d = depth || 0;
  if (d > 6) return out;
  (comp || []).forEach(c => {
    if (!c || !(parseFloat(c.amount) > 0)) return;
    if (c.formulationId) {   // an oil premix: its oils count too
      const sub = (db.formulations || []).find(x => x.id === c.formulationId);
      if (sub) flRxMissingSap(sub.composition, d + 1).forEach(n => { if (!out.includes(n)) out.push(n); });
      return;
    }
    const ing = c.ingredientId && (db.ingredients || []).find(i => i.id === c.ingredientId);
    const m = ing ? flRxIngMeq(ing) : null;
    if (!ing || (m.ester || 0) > 0 || (m.base || 0) > 0) return;   // has a SAP value, or is the lye itself
    const name = String(ing.name || ''), cls = String(ing.ingredientClass || '').toLowerCase(), fn = String(ing.function || '');
    if (/essential|fragrance|mineral|silicone|paraffin|petrolat|perfume/i.test(name + ' ' + fn) || cls === 'fragrance') return;
    if ((cls === 'oil' || /\b(oil|butter|tallow|lard|fat)\b/i.test(name) || /saponif/i.test(fn)) && !out.includes(name || 'an oil')) out.push(name || 'an oil');
  });
  return out;
}
// Rows whose name, function or role says they react, with no Reactive group: left out of the index, so it reads wrong
// (DF-1214c #3: a glycidyl-ether diluent with no EEW sat outside index 106, and an epoxy resin with none hid the strip).
// Only for a pair the formula plainly holds: both sides present or named. A polyol is named only beside an isocyanate.
const _FL_RX_HINTS = [
  { group: 'amineH', term: 'AHEW', rx: /\b(?:di|tri|poly(?:ether)?)?amines?\b|amidoamine|polyamide|hardener|curing agent|curative|\bIPDA\b|\bDETA\b|\bTETA\b|\bMXDA\b|jeffamine/i },
  { group: 'nco',    term: 'NCO %', rx: /isocyanat|\b(?:p?MDI|HDI|TDI|IPDI|H12MDI)\b/i },
  { group: 'epoxy',  term: 'EEW', rx: /epox|glycid|oxiran|\bDGEB[AF]\b/i },
  { group: 'oh',     term: 'OH number', rx: /polyol|\b(?:butane|hexane)diol\b|polyether diol|polyester diol/i, only: 'nco' },
  // A gel polymer and the amine that neutralizes it.
  { group: 'cooh',   term: 'acid value', rx: /\bcarbomers?\b|carbopol|poly\(?acrylic acid/i },
  { group: 'amine',  term: 'amine value', rx: /triethanolamine|\bTEA\b|aminomethyl[ -]?propanol|\bAMP(?:-9\d)?\b|tromethamine/i },
];
const _FL_RX_HINT_PAIRS = [['epoxy', 'amineH'], ['nco', 'oh'], ['cooh', 'amine']];
function flRxMissingGroups(comp, depth) {
  const d = depth || 0, rows = [];
  const walk = (list, dd) => (list || []).forEach(c => {
    if (!c || !(parseFloat(c.amount) > 0)) return;
    if (c.formulationId) { if (dd < 6) { const sub = (db.formulations || []).find(x => x.id === c.formulationId); if (sub) walk(sub.composition, dd + 1); } return; }
    const ing = c.ingredientId && (db.ingredients || []).find(i => i.id === c.ingredientId);
    if (!ing) return;
    const m = flRxIngMeq(ing) || {};
    const held = FL_RX_GROUP_KEYS.filter(g => (m[g] || 0) > 0);
    const text = [ing.name, ing.function, c.role].filter(Boolean).join(' ');
    const hint = held.length ? null : _FL_RX_HINTS.find(h => h.rx.test(text));
    rows.push({ name: String(ing.name || 'an ingredient'), held, hint });
  });
  walk(comp, d);
  const has = g => rows.some(r => r.held.includes(g) || (g === 'amine' && r.held.includes('base')) || (r.hint && r.hint.group === g));
  const out = [];
  rows.forEach(r => {
    if (!r.hint) return;
    const pair = _FL_RX_HINT_PAIRS.find(p => p.includes(r.hint.group));
    const other = pair && pair.find(g => g !== r.hint.group);
    if (!other || !has(other) || (r.hint.only && !has(r.hint.only))) return;
    if (!out.some(x => x.name === r.name)) out.push({ name: r.name, group: r.hint.group, term: r.hint.term });
  });
  return out;
}
function _flRxMissGroupsHtml(miss) {
  if (!miss || !miss.length) return '';
  const byTerm = new Map();
  miss.forEach(x => { if (!byTerm.has(x.term)) byTerm.set(x.term, []); byTerm.get(x.term).push(x.name); });
  const txt = [...byTerm.entries()].map(([t, n]) => `No ${t}: ${n.length > 2 ? `${n.slice(0, 2).join(', ')} +${n.length - 2}` : n.join(' and ')}`).join(' · ');
  return `<span class="fl-rx-warn" title="Give it a Reactive group on its ingredient page (Edit › Reactive groups); until then it isn't counted in the index">${esc(txt)}</span>`;
}
function _flRxPct(v) { return (v == null || !Number.isFinite(v)) ? '—' : String(Math.round(v * 10) / 10); }
// Every reacting pair of a composition as plain numbers (the AI context and the MCP server read this, so app, AI and
// MCP say the same): [{ pair, label, index, superfat?, lyeExcess?, lyeConcentration? }], or { error } for mixed units.
function flRxBalance(comp) {
  const found = flRxPairsFor(comp);
  if (!found.length) return [];
  if (flRxMixedUnits(comp)) return { error: 'Rows in different units (% and g, or mL without a density): no index.' };
  const rows = _flRxRows(comp);
  return found.map(({ pair, index }) => {
    const o = { pair: pair.key, label: pair.label, index: index == null ? null : +index.toFixed(2) };
    if (pair.unit) o.unit = pair.unit;
    if (pair.soap) {
      o.superfat = index == null ? null : +(100 - index).toFixed(2);
      o.lyeExcess = flRxLyeExcess(pair, index);
      const c = flRxLyeConc(rows);
      o.lyeConcentration = c == null ? null : +c.toFixed(2);
      const miss = flRxMissingSap(comp);
      if (miss.length) o.oilsWithoutSap = miss;
    } else {
      const gs = new Set([...pair.num, ...pair.den]);
      const miss = flRxMissingGroups(comp).filter(x => gs.has(x.group)).map(x => `${x.name} (no ${x.term})`);
      if (miss.length) o.rowsWithoutGroups = miss;
    }
    return o;
  });
}
// One basis or the index means nothing: % rows next to grams, or mL without a density, don't share a unit.
function _flRxUnitBasis(u) { u = String(u || '').trim().toLowerCase(); return /^(wt\s*%|%|w\/w|%\s*w\/w|w\/w\s*%)$/.test(u) ? '%' : u; }
// Two checks: the rows as typed (% beside g, which _tpBuildRows turns into one wt% set), and as built (mL it couldn't
// convert for want of a density). A row with no unit takes any.
function flRxMixedUnits(comp) {
  // A part Not mixed in (a wick) is outside the mix; a piece counts by its weight like grams (12-04). _tpBuildRows
  // names a piece it can't weigh (needsDensity), and that is a mixed set too.
  const pc = u => typeof flIsPieceUnit === 'function' && flIsPieceUnit(u);
  const abs = u => (typeof isMassUnit === 'function' && isMassUnit(u)) || (typeof isVolUnit === 'function' && isVolUnit(u)) || pc(u);
  const mix = typeof flMixRows === 'function' ? flMixRows(comp || []) : (comp || []);
  const typed = new Set(mix.filter(c => c && (c.ingredientId || c.formulationId) && _flRxNum(c.amount) > 0)
    .map(c => (abs(c.unit) ? 'abs' : _flRxUnitBasis(c.unit))).filter(Boolean));
  if (typed.size > 1) return true;
  const all = _flRxRows(comp);
  if (all.needsDensity && all.needsDensity.length && typeof flNeedsPieceText === 'function' && flNeedsPieceText(all.needsDensity)) return true;
  const built = all.filter(r => r && r.amount > 0);
  // A row still in mL once built had no density, so none were made masses: an all-mL recipe multiplied millilitres
  // by meq per gram (QA sweep, Jun 1 Nov: 100 mL of a 1.16 g/mL epoxy counted as 100 g).
  if (typeof isVolUnit === 'function' && built.some(r => isVolUnit(r.unit))) return true;
  return new Set(built.map(r => _flRxUnitBasis(r.unit)).filter(Boolean)).size > 1;
}
// Does the water in these rows take isocyanate? A foam's blowing water (a few tenths of a % to about 6 %) does; a
// waterborne coating's water (a fifth of it or more) is the carrier, and a polyol's trace moisture is left to its own
// index. Between the two, 10 % of the rows' mass.
function flRxWaterReacts(rows) {
  let w = 0, all = 0;
  (rows || []).forEach(r => {
    const a = r && _flRxNum(r.amount); if (!(a > 0)) return;
    all += a; w += a * (_flRxNum(r.ing && r.ing.h2o) || 0) * 0.009008;
  });
  return all > 0 && w / all >= 0.001 && w / all <= 0.10;
}
// The pairs a composition holds: both sides present. The first is the one DOE, the Overview, and the matrix read, so a
// foam leads with the index that counts its water (19 Dec: DOE read 556 for a foam at 85).
function flRxPairsFor(comp) {
  const rows = _flRxRows(comp);
  let list = FL_RX_PAIRS;
  if (flRxWaterReacts(rows)) {
    const wet = list.find(p => p.key === 'nco:ohw');
    list = list.filter(p => p !== wet);
    list.splice(list.findIndex(p => p.key === 'nco:oh'), 0, wet);
  }
  return list.map(p => ({ pair: p, ...flRxEval(p, rows) })).filter(x => x.num > 0 && x.den > 0 && (!x.pair.needs || _flRxSum(rows, x.pair.needs) > 0));
}
function flRxFormulaOn(f) { return !!flRxEqGroups(f); }   // the eq column
function flRxTarget(f, key) { return ((f && f.reactiveTargets) || []).find(t => t && t.pair === key) || null; }
// 'ok' inside the band, 'off' outside, '' with no target (no color, Jun 27 Oct).
function flRxBand(index, t) {
  if (!t || index == null || !Number.isFinite(_flRxNum(t.index))) return '';
  return Math.abs(index - t.index) <= (_flRxNum(t.tol) || 0) + 1e-9 ? 'ok' : 'off';
}
function _flRxTargetText(t, pair) {
  if (!t) return '';
  if (pair && pair.soap) return `target ${_flRxPct(100 - +t.index)}${_flRxNum(t.tol) ? ' ± ' + flRxFmtIndex(+t.tol) : ''} %`;
  return `target ${flRxFmtIndex(+t.index)}${_flRxNum(t.tol) ? ' ± ' + flRxFmtIndex(+t.tol) : ''}`;
}
function _flRxMissHtml(comp) {
  const m = flRxMissingSap(comp);
  if (!m.length) return '';
  const names = m.length > 2 ? `${m.slice(0, 2).join(', ')} +${m.length - 2}` : m.join(' and ');
  return `<span class="fl-rx-warn" title="Give each oil a SAP value (Reactive groups › Oil / fat (SAP)); until then it isn't counted in the lye">No SAP value: ${esc(names)}</span>`;
}
// The soap chip's lye concentration, with its target when one is set (amber more than half a point off).
function _flRxConcHtml(rows, t) {
  const c = flRxLyeConc(rows), want = t ? _flRxNum(t.conc) : null;
  if (c == null) return '';
  const off = want != null && Math.abs(c - want) > 0.5;
  return `<span class="fl-rx-dim" title="Lye ÷ (lye + water), as weighed">lye concentration <b class="${off ? 'fl-rx-off' : ''}">${_flRxPct(c)} %</b>${want != null ? ` (target ${_flRxPct(want)} %)` : ''}</span>`;
}
// A 2K kit: a formula whose rows are all sub-formulas (Part A, Part B …). Its mix ratio, the first part = 100: by
// weight, and by volume when every part has a density (the parts' planning densities).
function flRxKitRatio(comp) {
  const parts = (comp || []).filter(c => c && (c.ingredientId || c.formulationId));
  if (parts.length < 2 || !parts.every(c => c.formulationId)) return null;
  const rows = _flRxRows(comp).filter(r => r && r.ing && r.ing._isSubFormula);
  if (rows.length !== parts.length || !(rows[0].amount > 0)) return null;
  const subs = parts.map(c => (db.formulations || []).find(g => g.id === c.formulationId));
  if (subs.some(g => !g || g._trashed || g.deletedAt)) return null;   // a part deleted or in Trash: no ratio to quote (QA sweep)
  const dens = subs.map(g => (g && typeof _rolledUpDensity === 'function') ? _rolledUpDensity(g) : null);
  const vol = dens.every(d => d > 0) ? rows.map((r, i) => r.amount / dens[i]) : null;
  return {
    names: subs.map((g, i) => (g && (g.name || g.uid)) || `Part ${String.fromCharCode(65 + i)}`),
    weight: rows.map(r => 100 * r.amount / rows[0].amount),
    volume: vol ? vol.map(v => 100 * v / vol[0]) : null,
  };
}
function _flRxRatioText(list) { return list.map((x, i) => (i ? flRxFmtIndex(x) : '100')).join(' : '); }
function flRxKitHtml(comp, prefix) {
  const k = flRxKitRatio(comp);
  if (!k) return '';
  return `<span class="fl-rx-kit" title="${esc(k.names.join(' : '))}"><span class="fl-rx-name">${esc(prefix || 'Mix ratio')}</span> <b>${_flRxRatioText(k.weight)}</b> by weight${k.volume ? ` <span class="fl-rx-dim">· ${_flRxRatioText(k.volume)} by volume</span>` : ''}</span>`;
}

// The groups taking part in a composition's reacting pairs (IPDA's amine value is no part of an epoxy balance).
function flRxActiveGroups(comp) { return new Set(flRxPairsFor(comp).flatMap(x => [...x.pair.num, ...x.pair.den])); }
// The eq column's groups, or null for none. A reacting pair: its groups. A part on its own (Part A, a hardener): the
// groups its kits react, or else every group it holds bar water (Jun, 29 Oct).
const _FL_RX_PAIR_GROUPS = new Set(FL_RX_PAIRS.flatMap(p => [...p.num, ...p.den]).filter(g => g !== 'h2o'));
function flRxEqGroups(f) {
  if (!f || flRxMixedUnits(f.composition)) return null;
  const active = flRxActiveGroups(f.composition);
  if (active.size) return active;
  const held = new Set();
  _flRxRows(f.composition).forEach(r => { if (r && r.ing) _FL_RX_PAIR_GROUPS.forEach(g => { if (_flRxNum(r.ing[g]) > 0) held.add(g); }); });
  if (!held.size) return null;
  const kit = new Set();
  if (f.id) (db.formulations || []).forEach(p => {
    if (p && p.id !== f.id && (p.composition || []).some(c => c && c.formulationId === f.id))
      flRxActiveGroups(p.composition).forEach(g => { if (held.has(g)) kit.add(g); });
  });
  if (kit.size) return kit;
  // On its own, a part shows its reactive groups, but not oils (SAP), hydroxyls or acids alone: a lotion's
  // triglycerides, a glycol, a carbomer are no reacting part (dogfooding 14 Dec, DF-1214 #7: a body lotion
  // showed "eq / 100 g · oil" on its emollients).
  const own = new Set([...held].filter(g => !_FL_RX_PASSIVE_ALONE.has(g)));
  return own.size ? own : null;
}
const _FL_RX_PASSIVE_ALONE = new Set(['ester', 'oh', 'cooh']);
// Each composition row's equivalents, by its index in the composition: [{ eq, group }] (the eq column),
// only for `groups` when given.
function flRxRowEq(comp, groups) {
  const rows = _flRxRows(comp), out = new Map();
  let k = 0;
  (comp || []).forEach((c, i) => {
    if (!c || !(c.ingredientId || c.formulationId)) return;
    const r = rows[k++];
    if (!r || !r.ing) return;
    const list = FL_RX_GROUP_KEYS.filter(g => !groups || groups.has(g))
      .map(g => { const meq = _flRxNum(r.ing[g]) || 0; return { group: g, eq: r.amount * meq / 1000, amount: r.amount, meq }; }).filter(x => x.eq > 0 && Number.isFinite(x.eq));
    if (list.length) out.set(i, list);
  });
  return out;
}
// A sub-formula's rows under its parent row (the expand): each row's share of the parent row's eq, by composition
// index. `parentAmount` is the parent row as the eq column counts it (g, or wt% of the parent).
function flRxSubRowEq(sub, parentAmount, groups) {
  const out = new Map();
  const total = sub ? _flRxRows(sub.composition).reduce((t, r) => t + (r && r.amount > 0 ? r.amount : 0), 0) : 0;
  if (!(parentAmount > 0) || !(total > 0)) return out;
  const k = parentAmount / total;
  flRxRowEq(sub.composition, groups).forEach((list, i) => out.set(i, list.map(x => ({ ...x, eq: x.eq * k, amount: x.amount * k }))));
  return out;
}
const _FL_RX_SHORT = { epoxy: 'epoxy', amineH: 'amine H', oh: 'OH', nco: 'NCO', cooh: 'COOH', amine: 'amine', sih: 'Si-H', vinyl: 'vinyl', h2o: 'water', ester: 'oil', base: 'lye' };
function flRxEqCellHtml(list) {
  // The dash sits in the numbers' column, not under the group names (25l).
  if (!list || !list.length) return '<span class="fl-rx-eqs"><span class="fl-rx-eq fl-rx-dim">—</span><i></i></span>';
  // The arithmetic on hover (Jun, 28 Oct): 14.6 g × 23.5 meq/g = 0.343 eq (AHEW 42.6 g/eq). The TOTAL cell has no amount.
  const tip = x => (x.amount != null ? `${flRxFmt(x.amount)} g × ${flRxFmt(x.meq)} meq/g = ${x.eq.toFixed(3)} eq (${flRxTermText(x.group, x.meq)})` : `Σ ${_FL_RX_SHORT[x.group]} = ${x.eq.toFixed(3)} eq per 100 g`);
  // Two columns (Jun, 28 Oct: "epoxy and amine H should align by the number"): the numbers right-aligned, the group
  // in a fixed-width column after them, so every row's numbers line up whatever the group's name.
  return `<span class="fl-rx-eqs">${list.map(x => `<span class="fl-rx-eq" title="${esc(tip(x))}">${x.eq.toFixed(3)}</span><i title="${esc(tip(x))}">${esc(_FL_RX_SHORT[x.group])}</i>`).join('')}</span>`;
}

// ---- The formula's balance strip (Composition tab) ----
const _flRxSolveOpen = {};   // fId → { pair, row: composition index, tag }
function flRxStripHtml(f) {
  if (!f) return '';
  const found = flRxPairsFor(f.composition);
  const missG = flRxMissingGroups(f.composition);
  if (!found.length) {
    // One side has its group, the other is named but has none: say what's missing instead of showing nothing.
    return missG.length ? `<div class="fl-rx-strip" id="fl-rx-strip-${esc(f.id)}"><span class="fl-rx-kicker">Reactive balance</span>${_flRxMissGroupsHtml(missG)}</div>` : '';
  }
  const pro = typeof hasFeature !== 'function' || hasFeature('reactive.solve');
  const kit = flRxKitHtml(f.composition, '');
  const kicker = found.every(x => x.pair.soap) ? 'Soap' : 'Reactive balance';
  if (flRxMixedUnits(f.composition)) return `<div class="fl-rx-strip" id="fl-rx-strip-${esc(f.id)}"><span class="fl-rx-kicker">${kicker}</span><span class="fl-rx-warn">Rows in different units (% and g, or mL without a density): put them on one basis for an index.</span></div>`;
  const rows = _flRxRows(f.composition);
  const chips = found.map(({ pair, num, den, index }) => {
    const t = flRxTarget(f, pair.key), band = flRxBand(index, t), bad = flRxLyeExcess(pair, index);
    const cls = bad ? ' is-bad' : band ? ' is-' + band : '';
    const value = pair.soap
      ? `<span class="fl-rx-idx"><b>${_flRxPct(flRxShown(pair, index))}</b> %${bad ? ' <span class="fl-rx-bad">lye excess</span>' : ''}</span>`
      : `<span class="fl-rx-idx">${/^nco:/.test(pair.key) ? '' : 'index '}<b>${flRxFmtIndex(index)}</b>${pair.unit ? ' ' + pair.unit : ''}</span>`;
    return `<div class="fl-rx-pair${cls}" data-rx-pair="${esc(pair.key)}">
        <span class="fl-rx-name">${esc(pair.label)}</span>
        ${value}
        <span class="fl-rx-dim" title="Equivalents per 100 g of formula: ${esc(pair.numLabel)} / ${esc(pair.denLabel)}${pair.soap ? `; lye index ${flRxFmtIndex(index)}` : ''}">${num.toFixed(3)} / ${den.toFixed(3)} eq</span>
        ${pair.soap ? _flRxConcHtml(rows, t) + _flRxMissHtml(f.composition) : ''}
        <button type="button" class="fl-rx-target${t ? ' is-set' : ''}" onclick="flRxOpenTarget('${escJsAttr(f.id)}','${escJsAttr(pair.key)}')" title="${t ? 'Change or clear the target' : pair.soap ? 'Set a target superfat; the strip turns green inside it, amber outside' : 'Set a target index; the strip turns green inside it, amber outside'}">${t ? esc(_flRxTargetText(t, pair)) : '+ target'}</button>
        <button type="button" class="btn btn-secondary btn-sm fl-rx-solve-btn" onclick="${pro ? `flRxOpenSolve('${escJsAttr(f.id)}','${escJsAttr(pair.key)}')` : `proUpsell('reactive.solve')`}" title="${pair.soap ? 'Work out the lye for a target superfat, and the water for a lye concentration' : 'Work out the amount that hits a target index'}">Solve…${pro ? '' : ' <span class="fl-pro" aria-hidden="true"></span>'}</button>
      </div>`;
  }).join('');
  const open = _flRxSolveOpen[f.id];
  const solve = open && found.some(x => x.pair.key === open.pair) ? _flRxSolveRowHtml(f, open) : '';
  return `<div class="fl-rx-strip" id="fl-rx-strip-${esc(f.id)}"><span class="fl-rx-kicker">${kicker}</span>${chips}${_flRxMissGroupsHtml(missG)}${kit}</div>${solve}`;
}
// Leaving the formula closes an open Solve row: it used to stay open in memory and come back with the page (Jun, 1 Dec:
// "the second time the composition table loads, the solver shows up"). A redraw of the same page keeps it (25l).
if (typeof window !== 'undefined') {
  window._viewLeaveHooks = window._viewLeaveHooks || {};
  const _prevLeave = window._viewLeaveHooks['formulation-detail'];
  window._viewLeaveHooks['formulation-detail'] = (toView, toParams) => {
    Object.keys(_flRxSolveOpen).forEach(k => { delete _flRxSolveOpen[k]; });
    if (typeof _prevLeave === 'function') _prevLeave(toView, toParams);
  };
}
// formulations.js holds the strip in #fl-rx-wrap-<id>; a target or the Solve row redraws only that.
function flRxStripWrapHtml(f) { return f ? `<div class="fl-rx-wrap" id="fl-rx-wrap-${esc(f.id)}">${flRxStripHtml(f)}</div>` : ''; }
function _flRxRefreshStrip(fId) {
  const el = document.getElementById('fl-rx-wrap-' + fId), f = typeof getFormulation === 'function' ? getFormulation(fId) : null;
  if (el && f) el.innerHTML = flRxStripHtml(f);
}

// ---- Target (from the chip) ----
function flRxOpenTarget(fId, key) {
  const f = getFormulation(fId), pair = FL_RX_PAIRS.find(p => p.key === key);
  if (!f || !pair) return;
  const t = flRxTarget(f, key);
  if (pair.soap) {
    showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.dialog.modal.6b4cfa2dde", { defaultValue: "Target · Superfat" }) : ('Target · Superfat')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.dialog.modal.93a80ba522", { defaultValue: "<div class=\"form-grid\" style=\"grid-template-columns:1fr 1fr 1fr;gap:12px\"> <div class=\"form-group\"><label for=\"fl-rx-t-index\">Superfat, %</label><input id=\"fl-rx-t-index\" type=\"number\" step=\"any\" value=\"{{p0}}\"></div> <div class=\"form-group\"><label for=\"fl-rx-t-tol\">± band</label><input id=\"fl-rx-t-tol\" type=\"number\" step=\"any\" min=\"0\" value=\"{{p1}}\"></div> <div class=\"form-group\"><label for=\"fl-rx-t-conc\">Lye concentration, %</label><input id=\"fl-rx-t-conc\" type=\"number\" step=\"any\" min=\"0\" max=\"100\" placeholder=\"e.g. 33\" value=\"{{p2}}\"></div> </div> <p class=\"fl-rx-note\">Green inside the band, amber outside; lye excess is always red. Batches of this formula use it too.</p> {{p3}}", p0: esc(t ? String(+(100 - t.index).toFixed(2)) : '5'), p1: esc(t && t.tol != null ? String(t.tol) : '1'), p2: esc(t && t.conc != null ? String(t.conc) : ''), p3: t ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.dialog.modal.a1291fa668", { defaultValue: "<button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"flRxSaveTarget('{{p0}}','{{p1}}',true)\">Clear target</button>", p0: escJsAttr(fId), p1: escJsAttr(key) }) : (`<button type="button" class="btn btn-secondary btn-sm" onclick="flRxSaveTarget('${escJsAttr(fId)}','${escJsAttr(key)}',true)">Clear target</button>`)) : '' }) : (`
    <div class="form-grid" style="grid-template-columns:1fr 1fr 1fr;gap:12px">
      <div class="form-group"><label for="fl-rx-t-index">Superfat, %</label><input id="fl-rx-t-index" type="number" step="any" value="${esc(t ? String(+(100 - t.index).toFixed(2)) : '5')}"></div>
      <div class="form-group"><label for="fl-rx-t-tol">± band</label><input id="fl-rx-t-tol" type="number" step="any" min="0" value="${esc(t && t.tol != null ? String(t.tol) : '1')}"></div>
      <div class="form-group"><label for="fl-rx-t-conc">Lye concentration, %</label><input id="fl-rx-t-conc" type="number" step="any" min="0" max="100" placeholder="e.g. 33" value="${esc(t && t.conc != null ? String(t.conc) : '')}"></div>
    </div>
    <p class="fl-rx-note">Green inside the band, amber outside; lye excess is always red. Batches of this formula use it too.</p>
    ${t ? `<button type="button" class="btn btn-secondary btn-sm" onclick="flRxSaveTarget('${escJsAttr(fId)}','${escJsAttr(key)}',true)">Clear target</button>` : ''}`)),
    () => flRxSaveTarget(fId, key, false), false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.dialog.modal.5d05869ff6", { defaultValue: "Save target" }) : ('Save target')));
    return;
  }
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.dialog.modal.67a6ea7c69", { defaultValue: "Target · {{p0}}", p0: pair.label }) : (`Target · ${pair.label}`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.dialog.modal.1b0cf6386f", { defaultValue: "<div class=\"form-grid\" style=\"grid-template-columns:1fr 1fr;gap:12px\"> <div class=\"form-group\"><label for=\"fl-rx-t-index\">Index</label><input id=\"fl-rx-t-index\" type=\"number\" step=\"any\" min=\"0\" value=\"{{p0}}\"></div> <div class=\"form-group\"><label for=\"fl-rx-t-tol\">± band</label><input id=\"fl-rx-t-tol\" type=\"number\" step=\"any\" min=\"0\" value=\"{{p1}}\"></div> </div> <p class=\"fl-rx-note\">Green inside the band, amber outside. Batches of this formula use it too.</p> {{p2}}", p0: esc(t ? String(t.index) : '100'), p1: esc(t && t.tol != null ? String(t.tol) : '5'), p2: t ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.dialog.modal.a1291fa668", { defaultValue: "<button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"flRxSaveTarget('{{p0}}','{{p1}}',true)\">Clear target</button>", p0: escJsAttr(fId), p1: escJsAttr(key) }) : (`<button type="button" class="btn btn-secondary btn-sm" onclick="flRxSaveTarget('${escJsAttr(fId)}','${escJsAttr(key)}',true)">Clear target</button>`)) : '' }) : (`
    <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:12px">
      <div class="form-group"><label for="fl-rx-t-index">Index</label><input id="fl-rx-t-index" type="number" step="any" min="0" value="${esc(t ? String(t.index) : '100')}"></div>
      <div class="form-group"><label for="fl-rx-t-tol">± band</label><input id="fl-rx-t-tol" type="number" step="any" min="0" value="${esc(t && t.tol != null ? String(t.tol) : '5')}"></div>
    </div>
    <p class="fl-rx-note">Green inside the band, amber outside. Batches of this formula use it too.</p>
    ${t ? `<button type="button" class="btn btn-secondary btn-sm" onclick="flRxSaveTarget('${escJsAttr(fId)}','${escJsAttr(key)}',true)">Clear target</button>` : ''}`)),
  () => flRxSaveTarget(fId, key, false), false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.dialog.modal.5d05869ff6", { defaultValue: "Save target" }) : ('Save target')));
}
function flRxSaveTarget(fId, key, clear) {
  const f = getFormulation(fId);
  if (!f) return false;
  let list = ((f.reactiveTargets || []).filter(t => t && t.pair !== key));
  const pair = FL_RX_PAIRS.find(p => p.key === key);
  if (!clear) {
    let idx = _flRxNum((document.getElementById('fl-rx-t-index') || {}).value);
    const tol = _flRxNum((document.getElementById('fl-rx-t-tol') || {}).value);
    const entry = { pair: key, tol: tol != null && tol >= 0 ? tol : 0 };
    if (pair && pair.soap) {
      // Typed as superfat, kept as the index (5 % → 95), so the band and batches read it like any other pair.
      if (idx == null || idx >= 100 || idx < -50) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.message.toast.4b93a53e11", { defaultValue: "Enter a superfat below 100 %." }) : ('Enter a superfat below 100 %.'))); return false; }
      idx = +(100 - idx).toFixed(4);
      const conc = _flRxNum((document.getElementById('fl-rx-t-conc') || {}).value);
      if (conc != null && (conc <= 0 || conc >= 100)) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.message.toast.63d7205b17", { defaultValue: "Enter a lye concentration between 0 and 100 %." }) : ('Enter a lye concentration between 0 and 100 %.'))); return false; }
      if (conc != null) entry.conc = conc;
    } else if (idx == null || idx <= 0) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.message.toast.1c84fec3b2", { defaultValue: "Enter a target index above 0." }) : ('Enter a target index above 0.'))); return false; }
    else if (idx < 5) {
      // Typed as a ratio, NCO/OH 1.05 ± 0.03: the same target on the index's scale, 105 ± 3 (24 Dec: it read "1.1 ± 0").
      const said = idx;
      idx = +(idx * 100).toFixed(4);
      if (entry.tol < 1) entry.tol = +(entry.tol * 100).toFixed(4);
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.message.toast.018ac11b50", { defaultValue: "{{p0}} read as index {{p1}}{{p2}}.", p0: said, p1: flRxFmtIndex(idx), p2: entry.tol ? ` ± ${flRxFmtIndex(entry.tol)}` : '' }) : (`${said} read as index ${flRxFmtIndex(idx)}${entry.tol ? ` ± ${flRxFmtIndex(entry.tol)}` : ''}.`)), 'info');
    }
    entry.index = idx;
    list = list.concat([entry]);
  }
  updateFormulation(fId, { reactiveTargets: list.length ? list : undefined, versionNote: `${clear ? 'Cleared' : 'Set'} the ${pair ? pair.label : 'reactive'} target` });
  if (clear && typeof closeModal === 'function') closeModal();
  _flRxRefreshStrip(fId);
  return true;
}

// ---- Solve (Pro): the amount of one row that hits a target index ----
// The rows that carry the pair's groups can be solved for.
function _flRxSolvableRows(f, pair) {
  const eq = flRxRowEq(f.composition), want = new Set([...pair.num, ...pair.den]);
  return [...eq.entries()].filter(([, list]) => list.some(x => want.has(x.group))).map(([i]) => i);
}
function _flRxQsIdx(comp) { const qs = typeof QS_ROLE !== 'undefined' ? QS_ROLE : 'Balance (q.s.)'; return (comp || []).findIndex(c => c && c.role === qs); }
// "Keep the total" moves the q.s. row by the same amount, so only when both rows are in one unit.
function _flRxQsFor(comp, row) { const qi = _flRxQsIdx(comp); return qi >= 0 && qi !== row && String((comp[qi] || {}).unit || '') === String((comp[row] || {}).unit || '') ? qi : -1; }
// The total a Solve leaves (Jun, 1 Dec): in a % formula off 100 it is a warning that says how to keep 100, else the
// plain readout (25m).
function _flRxTotalHtml(comp, total, qi, keepQs) {
  const rows = (comp || []).filter(c => c && (c.ingredientId || c.formulationId));
  const pct = rows.length && rows.every(c => /%/.test(String(c.unit || '')));
  if (!pct || Math.abs(total - 100) < 0.05) return ` <span class="fl-rx-dim">· total ${+total.toFixed(2)}</span>`;
  const how = qi >= 0 && !keepQs ? 'tick keep the total' : _flRxQsIdx(comp) < 0 ? 'set one row’s role to Balance (q.s.) to keep 100' : '';
  return ` <span class="fl-rx-warn">· total ${+total.toFixed(2)} ${esc(rows[0].unit)}${how ? ': ' + how : ''}</span>`;
}
function _flRxIndexWith(comp, pair) { return flRxEval(pair, _flRxRows(comp)).index; }
// Pure: the amount of comp[rowIdx] (and the q.s. row's, when keepQs) at which the index is `target`.
// The index is a ratio, so it moves one way as one row's amount grows: a bisection finds it, through the same rows
// (units, densities, wt% basis) the strip reads.
function flRxSolve(comp, pairKey, rowIdx, target, keepQs) {
  const run = () => _flRxSolveCalc(comp, pairKey, rowIdx, target, keepQs);
  return typeof _tpWithSubMemo === 'function' ? _tpWithSubMemo(run) : run();
}
function _flRxSolveCalc(comp, pairKey, rowIdx, target, keepQs) {
  const pair = FL_RX_PAIRS.find(p => p.key === pairKey), row = (comp || [])[rowIdx];
  if (!pair || !row || !(target > 0)) return { error: 'bad' };
  const a0 = _flRxNum(row.amount) || 0, qi = keepQs ? _flRxQsFor(comp, rowIdx) : -1;
  const q0 = qi >= 0 ? (_flRxNum(comp[qi].amount) || 0) : 0;
  const withA = a => comp.map((c, i) => (i === rowIdx ? { ...c, amount: a } : (i === qi && qi !== rowIdx ? { ...c, amount: q0 - (a - a0) } : c)));
  const g = a => { const v = _flRxIndexWith(withA(a), pair); return v == null ? NaN : v - target; };
  let lo = 0, hi = Math.max(a0, 1) * 2, glo = g(lo), ghi = g(hi);
  if (!Number.isFinite(glo)) { lo = Math.max(a0, 1) * 1e-6; glo = g(lo); }
  let grow = 0, qsOut = false;
  while (Number.isFinite(glo) && Number.isFinite(ghi) && glo * ghi > 0 && grow++ < 40) { hi *= 2; ghi = g(hi); if (qi >= 0 && q0 - (hi - a0) < 0) { qsOut = true; break; } }
  if (!(Number.isFinite(glo) && Number.isFinite(ghi)) || glo * ghi > 0) return { error: qsOut ? 'qs' : 'unreachable' };
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2, gm = g(mid); if (!Number.isFinite(gm)) break; if (gm * glo > 0) { lo = mid; glo = gm; } else hi = mid; }
  // As many decimals as typed (at least 2), and enough for 3 significant figures: 0.178 g, not 0.18 (index 101).
  const mid = (lo + hi) / 2, sig = mid > 0 ? Math.min(6, Math.ceil(-Math.log10(mid)) + 2) : 0;
  const dec = Math.max(2, ((String(row.amount).split('.')[1]) || '').length, sig);
  const a = +mid.toFixed(dec);
  const qs = qi >= 0 && qi !== rowIdx ? +(q0 - (a - a0)).toFixed(dec) : null;
  if (qs != null && qs < 0) return { error: 'qs' };
  return { amount: a, from: a0, qsIdx: qi >= 0 && qi !== rowIdx ? qi : -1, qsAmount: qs, qsFrom: q0, index: _flRxIndexWith(withA(a), pair) };
}
// Soap: the amount of one water row at which the lye concentration is `conc` %. Concentration falls as water grows, so
// a bisection through the same rows the strip reads (units, densities, wt% basis).
function flRxSolveWater(comp, rowIdx, conc) {
  const run = () => {
    const row = (comp || [])[rowIdx];
    if (!row || !(conc > 0 && conc < 100)) return { error: 'bad' };
    const a0 = _flRxNum(row.amount) || 0;
    const withA = a => comp.map((c, i) => (i === rowIdx ? { ...c, amount: a } : c));
    const g = a => { const v = flRxLyeConc(_flRxRows(withA(a))); return v == null ? NaN : v - conc; };
    let lo = 0, hi = Math.max(a0, 1) * 2, glo = g(lo), ghi = g(hi), grow = 0;
    if (!Number.isFinite(glo)) { lo = Math.max(a0, 1) * 1e-6; glo = g(lo); }
    while (Number.isFinite(glo) && Number.isFinite(ghi) && glo * ghi > 0 && grow++ < 40) { hi *= 2; ghi = g(hi); }
    if (!(Number.isFinite(glo) && Number.isFinite(ghi)) || glo * ghi > 0) return { error: 'unreachable' };
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2, gm = g(mid); if (!Number.isFinite(gm)) break; if (gm * glo > 0) { lo = mid; glo = gm; } else hi = mid; }
    const mid = (lo + hi) / 2, sig = mid > 0 ? Math.min(6, Math.ceil(-Math.log10(mid)) + 2) : 0;
    const dec = Math.max(2, ((String(row.amount).split('.')[1]) || '').length, sig);
    const a = +mid.toFixed(dec);
    return { amount: a, from: a0, conc: flRxLyeConc(_flRxRows(withA(a))) };
  };
  return typeof _tpWithSubMemo === 'function' ? _tpWithSubMemo(run) : run();
}
// The rows that hold water (by CAS or a Water group), by composition index.
function _flRxWaterRows(comp) {
  const rows = _flRxRows(comp), out = [];
  let k = 0;
  (comp || []).forEach((c, i) => {
    if (!c || !(c.ingredientId || c.formulationId)) return;
    const r = rows[k++];
    if (r && r.ing && _flRxNum(r.ing.h2o) > 0) out.push(i);
  });
  return out;
}
// A soap Solve: lye first (with the q.s. row when asked), then water on the result. Pure.
function flRxSolveSoap(comp, st) {
  const r = flRxSolve(comp, st.pair, st.row, st.target, st.keepQs);
  if (r.error) return { lye: r };
  const comp1 = comp.map((c, i) => (i === st.row ? { ...c, amount: r.amount } : i === r.qsIdx ? { ...c, amount: r.qsAmount } : c));
  if (st.conc == null || st.wrow == null || st.wrow < 0) return { lye: r, comp: comp1 };
  const w = flRxSolveWater(comp1, st.wrow, st.conc);
  if (w.error) return { lye: r, water: w, comp: comp1 };
  return { lye: r, water: w, comp: comp1.map((c, i) => (i === st.wrow ? { ...c, amount: w.amount } : c)) };
}
function flRxOpenSolve(fId, key) {
  const f = getFormulation(fId), pair = FL_RX_PAIRS.find(p => p.key === key);
  if (!f || !pair) return;
  if (_flRxSolveOpen[fId] && _flRxSolveOpen[fId].pair === key) { delete _flRxSolveOpen[fId]; _flRxRefreshStrip(fId); return; }
  const rows = _flRxSolvableRows(f, pair);
  // Default: the hardener / isocyanate side (the row people usually adjust), else the first.
  const num = rows.find(i => (flRxRowEq(f.composition).get(i) || []).some(x => pair.num.includes(x.group)));
  const row = num != null ? num : rows[0];
  const t = flRxTarget(f, key);
  _flRxSolveOpen[fId] = { pair: key, row, tag: typeof flRowTag === 'function' ? flRowTag(f.composition, row) : '', target: t ? +t.index : (pair.soap ? 95 : 100), keepQs: _flRxQsIdx(f.composition) >= 0 };
  if (pair.soap) {
    const w = _flRxWaterRows(f.composition);
    // Water by concentration when the formula holds water: the target's, else the 33 % most bars start from.
    Object.assign(_flRxSolveOpen[fId], { wrow: w.length ? w[0] : -1, conc: w.length ? ((t && _flRxNum(t.conc)) || 33) : null,
      // Setting the water by concentration and keeping the total from a water q.s. row pull against each other:
      // the water wins, so "keep the total" starts off when the q.s. row is water.
      keepQs: _flRxQsIdx(f.composition) >= 0 && !w.includes(_flRxQsIdx(f.composition)) });
  }
  _flRxRefreshStrip(fId);
}
function _flRxRowName(c) {
  if (!c) return 'a row';
  const r = c.formulationId ? (db.formulations || []).find(x => x.id === c.formulationId) : (db.ingredients || []).find(x => x.id === c.ingredientId);
  return r ? (r.name || r.uid) : 'a row';   // a kit's Part A / Part B is a sub-formula row
}
function _flRxSolveRowHtml(f, st) {
  const pair0 = FL_RX_PAIRS.find(p => p.key === st.pair);
  if (pair0 && pair0.soap) return _flRxSoapSolveRowHtml(f, st);
  const pair = pair0, comp = f.composition || [];
  const rows = _flRxSolvableRows(f, pair), qi = _flRxQsFor(comp, st.row);
  const r = flRxSolve(comp, st.pair, st.row, st.target, st.keepQs && qi >= 0);
  const c = comp[st.row] || {}, unit = esc(c.unit || '');
  let out, ok = false;
  if (r.error === 'unreachable') out = `<span class="fl-rx-warn">${esc(_flRxRowName(c))} alone can’t reach ${flRxFmtIndex(st.target)}.</span>`;
  else if (r.error === 'qs') out = '<span class="fl-rx-warn">The q.s. row would go below 0.</span>';
  else if (r.error) out = '<span class="fl-rx-warn">Enter a target above 0.</span>';
  else {
    const d = r.amount - r.from, lo = _flRxNum(c.minAmount), hi = _flRxNum(c.maxAmount);
    const outRange = (lo != null && r.amount < lo) || (hi != null && r.amount > hi);
    const total = comp.reduce((s, x, i) => s + (i === st.row ? r.amount : i === r.qsIdx ? r.qsAmount : (_flRxNum(x.amount) || 0)), 0);
    // The amounts as typed (18.05 → 20.06), not rounded to three figures: both sides of the arrow read alike.
    out = `${esc(_flRxRowName(c))} ${+r.from} → <b>${esc(r.amount)}</b> ${unit} <span class="fl-rx-dim">(${d >= 0 ? '+' : ''}${+d.toFixed(4)})</span>`
      + (r.qsIdx >= 0 ? ` <span class="fl-rx-dim">· ${esc(_flRxRowName(comp[r.qsIdx]))} ${+r.qsFrom} → ${r.qsAmount}</span>` : '')
      + _flRxTotalHtml(comp, total, _flRxQsFor(comp, st.row), st.keepQs)
      + (() => { const k = flRxKitRatio(comp.map((x, i) => (i === st.row ? { ...x, amount: r.amount } : i === r.qsIdx ? { ...x, amount: r.qsAmount } : x))); return k ? ` <span class="fl-rx-dim">· mix ${_flRxRatioText(k.weight)}</span>` : ''; })()
      + (outRange ? ` <span class="fl-rx-warn">outside its range (${lo ?? '…'}–${hi ?? '…'})</span>` : '');
    ok = !outRange;
  }
  const opt = i => `<option value="${i}"${i === st.row ? ' selected' : ''}>${esc(_flRxRowName(comp[i]))}</option>`;
  return `<div class="fl-rx-solve" id="fl-rx-solve-${esc(f.id)}">
      <b>Solve</b>
      <label>index <input type="number" step="any" min="0" value="${esc(String(st.target))}" oninput="_flRxSolveSet('${escJsAttr(f.id)}','target',this.value)" onkeydown="if(event.key==='Enter'&&!event.isComposing)flRxApplySolve('${escJsAttr(f.id)}')"></label>
      <label>by changing <select onchange="_flRxSolveSet('${escJsAttr(f.id)}','row',this.value)">${rows.map(opt).join('')}</select></label>
      ${qi >= 0 ? `<label class="fl-rx-check"><input type="checkbox"${st.keepQs ? ' checked' : ''} onchange="_flRxSolveSet('${escJsAttr(f.id)}','keepQs',this.checked)"> keep the total (from the q.s. row)</label>` : ''}
      <span class="fl-rx-solve-act">
        <button type="button" class="btn btn-secondary btn-sm" onclick="flRxOpenSolve('${escJsAttr(f.id)}','${escJsAttr(st.pair)}')">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm" onclick="flRxApplySolve('${escJsAttr(f.id)}')"${ok ? '' : ' disabled'}>Apply</button>
      </span>
      <span class="fl-rx-result" id="fl-rx-result-${esc(f.id)}">${out}</span>
    </div>`;
}
// The soap Solve row: superfat by changing the lye, then lye concentration by changing a water row.
function _flRxSoapSolveRowHtml(f, st) {
  const pair = FL_RX_PAIRS.find(p => p.key === st.pair), comp = f.composition || [];
  const rows = _flRxSolvableRows(f, pair).filter(i => (flRxRowEq(comp).get(i) || []).some(x => x.group === 'base'));
  const waters = _flRxWaterRows(comp), qi = _flRxQsFor(comp, st.row);
  const res = flRxSolveSoap(comp, { ...st, keepQs: st.keepQs && qi >= 0 });
  const r = res.lye, w = res.water, c = comp[st.row] || {}, sf = 100 - st.target;
  const move = (name, from, to, unit) => `${esc(name)} ${+from} → <b>${esc(to)}</b> ${esc(unit || '')} <span class="fl-rx-dim">(${to - from >= 0 ? '+' : ''}${+(to - from).toFixed(4)})</span>`;
  let out, ok = false;
  if (r.error === 'unreachable') out = `<span class="fl-rx-warn">${esc(_flRxRowName(c))} alone can’t reach ${_flRxPct(sf)} % superfat.</span>`;
  else if (r.error === 'qs') out = '<span class="fl-rx-warn">The q.s. row would go below 0.</span>';
  else if (r.error) out = '<span class="fl-rx-warn">Enter a superfat below 100 %.</span>';
  else {
    const lo = _flRxNum(c.minAmount), hi = _flRxNum(c.maxAmount), outRange = (lo != null && r.amount < lo) || (hi != null && r.amount > hi);
    const wc = st.wrow >= 0 ? comp[st.wrow] : null;
    out = move(_flRxRowName(c), r.from, r.amount, c.unit)
      + (r.qsIdx >= 0 ? ` <span class="fl-rx-dim">· ${esc(_flRxRowName(comp[r.qsIdx]))} ${+r.qsFrom} → ${r.qsAmount}</span>` : '')
      + (w && !w.error && wc ? ` · ${move(_flRxRowName(wc), _flRxNum(wc.amount) || 0, w.amount, wc.unit)}` : '')
      + (w && w.error ? ` <span class="fl-rx-warn">${w.error === 'bad' ? 'Enter a lye concentration between 0 and 100 %.' : `${esc(_flRxRowName(wc))} alone can’t reach ${_flRxPct(st.conc)} %.`}</span>` : '')
      + (res.comp ? _flRxTotalHtml(res.comp, res.comp.reduce((s, x) => s + (_flRxNum(x.amount) || 0), 0), qi, st.keepQs) : '')
      + (outRange ? ` <span class="fl-rx-warn">outside its range (${lo ?? '…'}–${hi ?? '…'})</span>` : '');
    ok = !outRange && !(w && w.error);
  }
  const opt = (i, cur) => `<option value="${i}"${i === cur ? ' selected' : ''}>${esc(_flRxRowName(comp[i]))}</option>`;
  const fid = escJsAttr(f.id);
  return `<div class="fl-rx-solve" id="fl-rx-solve-${esc(f.id)}">
      <b>Solve</b>
      <span class="fl-rx-sgrp"><label>superfat <input type="number" step="any" value="${esc(String(+sf.toFixed(4)))}" oninput="_flRxSolveSet('${fid}','superfat',this.value)" onkeydown="if(event.key==='Enter'&&!event.isComposing)flRxApplySolve('${fid}')"> %</label>
      <label>by changing <select onchange="_flRxSolveSet('${fid}','row',this.value)">${rows.map(i => opt(i, st.row)).join('')}</select></label></span>
      ${waters.length ? `<span class="fl-rx-sgrp"><label>lye concentration <input type="number" step="any" min="0" max="100" placeholder="keep" value="${esc(st.conc == null ? '' : String(st.conc))}" oninput="_flRxSolveSet('${fid}','conc',this.value)" onkeydown="if(event.key==='Enter'&&!event.isComposing)flRxApplySolve('${fid}')"> %</label>
      <label>by changing <select onchange="_flRxSolveSet('${fid}','wrow',this.value)">${waters.map(i => opt(i, st.wrow)).join('')}</select></label></span>` : ''}
      ${qi >= 0 ? `<label class="fl-rx-check"><input type="checkbox"${st.keepQs ? ' checked' : ''} onchange="_flRxSolveSet('${fid}','keepQs',this.checked)"> keep the total (from the q.s. row)</label>` : ''}
      <span class="fl-rx-solve-act">
        <button type="button" class="btn btn-secondary btn-sm" onclick="flRxOpenSolve('${fid}','${escJsAttr(st.pair)}')">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm" onclick="flRxApplySolve('${fid}')"${ok ? '' : ' disabled'}>Apply</button>
      </span>
      <span class="fl-rx-result" id="fl-rx-result-${esc(f.id)}">${out}</span>
    </div>`;
}
function _flRxSolveSet(fId, k, v) {
  const st = _flRxSolveOpen[fId], f = getFormulation(fId);
  if (!st || !f) return;
  if (k === 'superfat') { const n = _flRxNum(v); st.target = n == null ? 0 : 100 - n; k = 'target'; }
  else if (k === 'conc') { const n = _flRxNum(v); st.conc = n; k = 'target'; }
  else if (k === 'wrow') st.wrow = +v;
  else if (k === 'target') st.target = _flRxNum(v) || 0;
  else if (k === 'row') { st.row = +v; st.tag = typeof flRowTag === 'function' ? flRowTag(f.composition, st.row) : ''; }
  else st.keepQs = !!v;
  if (k === 'target') {
    // Typing: redraw only the result and Apply, so the field keeps its caret.
    const tmp = document.createElement('div');
    tmp.innerHTML = _flRxSolveRowHtml(f, st);
    const res = document.getElementById('fl-rx-result-' + fId), btn = document.querySelector(`#fl-rx-solve-${CSS.escape(fId)} .btn-primary`);
    if (res) res.innerHTML = tmp.querySelector('.fl-rx-result').innerHTML;
    if (btn) btn.disabled = tmp.querySelector('.btn-primary').disabled;
    return;
  }
  _flRxRefreshStrip(fId);
}
// Apply = a normal composition edit: a version, the undo toast and ↶ ↷ (formulations.js _fmCompUndoToast).
function flRxApplySolve(fId) {
  const st = _flRxSolveOpen[fId], f = getFormulation(fId);
  if (!st || !f) return;
  const at = typeof flRowAt === 'function' ? flRowAt(f.composition, st.row, st.tag, () => renderFormulationDetail(fId)) : st.row;
  if (at < 0) return;
  const pair = FL_RX_PAIRS.find(p => p.key === st.pair);
  const keep = st.keepQs && _flRxQsFor(f.composition, at) >= 0;
  let comp, label;
  if (pair.soap) {
    const res = flRxSolveSoap(f.composition, { ...st, row: at, keepQs: keep });
    if (res.lye.error || !res.comp || (res.water && res.water.error)) return;
    comp = res.comp;
    label = `Solved superfat ${_flRxPct(100 - st.target)} %: ${_flRxRowName(f.composition[at])} ${+res.lye.from} → ${res.lye.amount}`
      + (res.water ? `; lye concentration ${_flRxPct(st.conc)} %: ${_flRxRowName(f.composition[st.wrow])} ${+(_flRxNum((f.composition[st.wrow] || {}).amount) || 0)} → ${res.water.amount}` : '');
  } else {
    const r = flRxSolve(f.composition, st.pair, at, st.target, keep);
    if (r.error) return;
    comp = f.composition.map((c, i) => (i === at ? { ...c, amount: r.amount } : i === r.qsIdx ? { ...c, amount: r.qsAmount } : c));
    label = `Solved ${pair.label} ${flRxFmtIndex(st.target)}: ${_flRxRowName(f.composition[at])} ${+r.from} → ${r.amount}`;
  }
  const prev = JSON.parse(JSON.stringify(f.composition || []));
  delete _flRxSolveOpen[fId];
  updateFormulation(fId, { composition: comp, versionNote: label });
  renderFormulationDetail(fId);
  if (typeof switchFormTab === 'function') switchFormTab('composition');
  if (typeof _fmCompUndoToast === 'function') _fmCompUndoToast(fId, prev, label);
}

// ---- A batch: as weighed, and (Pro) against the plan ----
function flRxBatchStripHtml(b) {
  if (!b) return '';
  const f = (typeof flBatchFormula === 'function' ? flBatchFormula(b) : db.formulations.find(x => x.id === b.formulationId));
  const hasActual = Array.isArray(b.actualComposition) && b.actualComposition.length;
  const comp = hasActual ? flRxAsActive(b.actualComposition) : (f ? f.composition : []);
  const found = flRxPairsFor(comp);
  if (!found.length) return '';
  const kicker = found.every(x => x.pair.soap) ? 'Soap' : 'Reactive balance';
  if (flRxMixedUnits(comp)) return `<div class="fl-rx-strip" id="fl-rx-bstrip-${esc(b.id)}"><span class="fl-rx-kicker">${kicker}</span><span class="fl-rx-warn">Rows in different units (% and g, or mL without a density): put them on one basis for an index.</span></div>`;
  const pro = typeof hasFeature !== 'function' || hasFeature('reactive.solve');
  const planned = f && hasActual && !flRxMixedUnits(f.composition) ? flRxPairsFor(f.composition) : [];
  const rows = _flRxRows(comp);
  const chips = found.map(({ pair, index }) => {
    const t = flRxTarget(f, pair.key), band = flRxBand(index, t), bad = flRxLyeExcess(pair, index);
    // Soap reads in superfat (%), everything else in index; the arrow follows the number shown.
    const show = v => (pair.soap ? _flRxPct(flRxShown(pair, v)) + ' %' : flRxFmtIndex(v));
    const p = planned.find(x => x.pair.key === pair.key);
    const d = p && p.index != null && index != null ? (pair.soap ? +_flRxPct(flRxShown(pair, index)) - +_flRxPct(flRxShown(pair, p.index)) : +flRxFmtIndex(index) - +flRxFmtIndex(p.index)) : null;   // the difference of the two numbers shown
    const vs = !hasActual ? '<span class="fl-rx-dim">planned (nothing weighed yet)</span>'
      : pro ? (p ? `<span class="fl-rx-dim">planned ${show(p.index)}</span> · as weighed <b>${show(index)}</b>${d != null && Math.abs(d) >= 0.05 ? ` <span class="fl-rx-delta">${d < 0 ? '▼' : '▲'}${flRxFmtIndex(Math.abs(d))}</span>` : ''}` : `as weighed <b>${show(index)}</b>`)
      : `as weighed <b>${show(index)}</b> <button type="button" class="fl-rx-target" onclick="proUpsell('reactive.solve')" title="Set it against the plan">vs planned <span class="fl-pro" aria-hidden="true"></span></button>`;
    // Lye excess is red on every tier: it is a safety reading, not a comparison with the plan.
    const cls = bad ? ' is-bad' : (band && (pro || !hasActual) ? ' is-' + band : '');
    const below = pair.soap ? (index > t?.index ? 'below ' : 'above ') : (index < t?.index ? 'below ' : 'above ');
    return `<div class="fl-rx-pair${cls}" data-rx-pair="${esc(pair.key)}">
        <span class="fl-rx-name">${esc(pair.label)}</span>${!hasActual ? ` <span class="fl-rx-idx"><b>${show(index)}</b></span>` : ''}
        <span class="fl-rx-idx">${vs}${bad ? ' <span class="fl-rx-bad">lye excess</span>' : ''}</span>
        ${pair.soap ? _flRxConcHtml(rows, t) + _flRxMissHtml(comp) : ''}
        ${t && (pro || !hasActual) ? `<span class="fl-rx-dim">${esc(band === 'off' ? below : '')}${esc(_flRxTargetText(t, pair))}</span>` : ''}
      </div>`;
  }).join('');
  return `<div class="fl-rx-strip" id="fl-rx-bstrip-${esc(b.id)}"><span class="fl-rx-kicker">${kicker}</span>${chips}${flRxKitHtml(comp, hasActual ? 'Mix as weighed' : 'Mix ratio')}</div>`;
}
function flRxRefreshBatchStrip(batchId) {
  const el = document.getElementById('fl-rx-bwrap-' + batchId);
  const b = typeof getBatch === 'function' ? getBatch(batchId) : null;
  if (el && b) el.innerHTML = flRxBatchStripHtml(b);
}

// ---- The ingredient form's Reactive groups section ----
// The form's picker names the value and the box beside it carries the unit (Jun, 28 Oct: "make this card prettier"),
// so the unit is said once: AHEW [42.6 g/eq], Amine value [660 mg KOH/g].
const _FL_RX_FORM_PICK = { eew: 'EEW', ahew: 'AHEW', eqw: 'Equivalent weight', ohv: 'OH number', av: 'Acid value', amv: 'Amine value',
  sap: 'SAP value', sapnaoh: 'NaOH SAP', sapkoh: 'KOH SAP', naohpct: 'NaOH content', kohpct: 'KOH content',
  ncopct: 'NCO content', wpct: 'Water content', mmol: 'Groups per gram', f: 'Groups per molecule' };
const _FL_RX_FORM_UNIT = { eew: 'g/eq', ahew: 'g/eq', eqw: 'g/eq', ohv: 'mg KOH/g', av: 'mg KOH/g', amv: 'mg KOH/g',
  sap: 'mg KOH/g', sapnaoh: 'g NaOH/g', sapkoh: 'g KOH/g', naohpct: '%', kohpct: '%',
  ncopct: '%', wpct: '%', mmol: 'mmol/g', f: 'per molecule' };
function _flRxBasisOpts(group, cur) {
  return (FL_RX_GROUPS[group] || FL_RX_GROUPS.epoxy).bases.map(k => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(_FL_RX_FORM_PICK[k] || FL_RX_BASES[k].label)}</option>`).join('');
}
function _flRxFormRowHtml(g) {
  const group = (g && FL_RX_GROUPS[g.group]) ? g.group : 'epoxy';
  const basis = (g && FL_RX_GROUPS[group].bases.includes(g.basis)) ? g.basis : FL_RX_GROUPS[group].bases[0];
  return `<div class="fl-rx-frow">
      <select class="fl-rx-fgroup" aria-label="Group" onchange="_flRxFormGroup(this)">${FL_RX_GROUP_KEYS.map(k => `<option value="${k}"${k === group ? ' selected' : ''}>${esc(FL_RX_GROUPS[k].label)}</option>`).join('')}</select>
      <select class="fl-rx-fbasis" aria-label="Datasheet value" onchange="_flRxFormCalc(this)">${_flRxBasisOpts(group, basis)}</select>
      <label class="fl-rx-fbox"><input class="fl-rx-fval" type="number" step="any" min="0" aria-label="Value" value="${esc(g && g.value != null ? String(g.value) : '')}" oninput="_flRxFormCalc(this)"><span class="fl-rx-funit"></span></label>
      <span class="fl-rx-fconv"></span>
      <button type="button" class="fl-rx-fdel" onclick="_flRxFormRemove(this)" title="Remove this group" aria-label="Remove"><span class="fl-cross" aria-hidden="true"></span></button>
    </div>`;
}
function flRxFormSectionHtml(ing) {
  const list = (ing && ing.reactiveGroups) || [];
  return `<div class="fl-rx-form" id="fl-rx-form">
      <div class="fl-rx-frows" id="fl-rx-frows">${list.map(_flRxFormRowHtml).join('')}</div>
      <div class="fl-rx-fhead">
        <button type="button" class="btn btn-secondary btn-sm" onclick="_flRxFormAdd()">+ Add group</button>
        <span class="fl-rx-note" data-tip="EEW, AHEW, OH number, NCO %, acid or amine value, an oil's SAP value; or groups per molecule (with the MW). NaOH and KOH count as lye by CAS.">As the datasheet quotes it, or groups per molecule for a pure chemical.</span>
      </div>
    </div>`;
}
function _flRxFormAdd() {
  const box = document.getElementById('fl-rx-frows');
  if (!box) return;
  const used = new Set([...box.querySelectorAll('.fl-rx-fgroup')].map(s => s.value));
  // The first group follows the ingredient's role: a fat source starts at Oil / fat (SAP), not Epoxy (dogfood 17 Dec, round 9).
  const fn = String(((document.getElementById('f-function') || {}).value || '') + ' ' + ((document.getElementById('f-name') || {}).value || '')).toLowerCase();
  const guess = /\b(fat|oil|butter|wax|lipid)\b/.test(fn) ? 'ester' : /lye|sodium hydroxide|potassium hydroxide|naoh|koh/.test(fn) ? 'base'
    : /hardener|curing agent|amine/.test(fn) ? 'amineH' : /isocyanate|nco|\b(?:[p4]?mdi|hdi|ipdi|h12mdi|tdi)\b/.test(fn) ? 'nco' : /polyol|hydroxyl/.test(fn) ? 'oh'
    : /resin|epoxy|glycidyl/.test(fn) ? 'epoxy' : null;
  const first = guess && !used.has(guess) ? guess : FL_RX_GROUP_KEYS.find(k => !used.has(k)) || 'epoxy';
  box.insertAdjacentHTML('beforeend', _flRxFormRowHtml({ group: first }));
  const row = box.lastElementChild;
  _flRxFormCalc(row.querySelector('.fl-rx-fval'));
  row.querySelector('.fl-rx-fval').focus();
}
// ✕ takes a row out at once, so it leaves "Removed Amine (basic N) · Undo" in its place; Undo puts the same row back,
// typed value and all (Jun, 28 Oct). A row with nothing typed just goes. Save and Cancel redraw the form, which ends it.
const _flRxGone = new Map();
let _flRxGoneN = 0;
function _flRxFormRemove(btn) {
  const row = btn && btn.closest('.fl-rx-frow');
  if (!row) return;
  const val = row.querySelector('.fl-rx-fval'), sel = row.querySelector('.fl-rx-fgroup');
  if (!val || String(val.value).trim() === '') { row.remove(); return; }
  const key = String(++_flRxGoneN), name = sel && sel.selectedOptions && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : 'group';
  const gone = document.createElement('div');
  gone.className = 'fl-rx-fgone';
  gone.setAttribute('data-rx-gone', key);
  gone.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.html.template.69ec84f3c5", { defaultValue: "<span>Removed <b>{{p0}}</b></span><button type=\"button\" class=\"fl-rx-fundo\" onclick=\"_flRxFormUndo('{{p1}}')\">Undo</button>", p0: esc(name), p1: key }) : (`<span>Removed <b>${esc(name)}</b></span><button type="button" class="fl-rx-fundo" onclick="_flRxFormUndo('${key}')">Undo</button>`));
  _flRxGone.set(key, row);
  row.replaceWith(gone);
  const u = gone.querySelector('.fl-rx-fundo');
  if (u && u.focus) u.focus();
}
function _flRxFormUndo(key) {
  const row = _flRxGone.get(key), gone = document.querySelector(`[data-rx-gone="${key}"]`);
  _flRxGone.delete(key);
  if (!row || !gone) { if (gone) gone.remove(); return; }
  gone.replaceWith(row);
  _flRxFormCalc(row.querySelector('.fl-rx-fval'));
  const d = row.querySelector('.fl-rx-fdel');
  if (d && d.focus) d.focus();
}
function _flRxFormGroup(sel) {
  const row = sel.closest('.fl-rx-frow'), b = row.querySelector('.fl-rx-fbasis');
  b.innerHTML = _flRxBasisOpts(sel.value, FL_RX_GROUPS[sel.value].bases[0]);
  _flRxFormCalc(sel);
}
// The conversion under the row: = 5.35 meq/g; with MW × groups also the datasheet term (AHEW 42.6 g/eq).
function _flRxFormCalc(el) {
  const row = el && el.closest('.fl-rx-frow');
  if (!row) return;
  const group = row.querySelector('.fl-rx-fgroup').value, basis = row.querySelector('.fl-rx-fbasis').value;
  const value = row.querySelector('.fl-rx-fval'), conv = row.querySelector('.fl-rx-fconv'), unit = row.querySelector('.fl-rx-funit');
  value.placeholder = '';
  if (unit) unit.textContent = _FL_RX_FORM_UNIT[basis] || FL_RX_BASES[basis].unit || '';
  const mw = _flRxNum((document.getElementById('f-mw') || {}).value);
  const meq = flRxMeq({ group, basis, value: value.value }, mw);
  conv.className = 'fl-rx-fconv';
  conv.removeAttribute('data-tip');
  if (meq == null) {
    if (basis === 'f' && !(mw > 0) && value.value !== '') { conv.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.text.assigned.ca11584d26", { defaultValue: "Needs the MW" }) : ('Needs the MW')); conv.className = 'fl-rx-fconv is-warn'; conv.setAttribute('data-tip', 'Enter the molecular weight under Physical Properties.'); }
    else conv.textContent = '';
    return;
  }
  // A soap calculator's 0.135 typed as mg KOH/g reads 0.0024 meq/g: almost no lye. Say so.
  if (basis === 'sap' && _flRxNum(value.value) < 1) { conv.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.text.assigned.61bec791c8", { defaultValue: "Looks like g/g: pick NaOH SAP" }) : ('Looks like g/g: pick NaOH SAP')); conv.className = 'fl-rx-fconv is-warn'; conv.setAttribute('data-tip', 'A SAP value in mg KOH/g is about 130–260; 0.13–0.19 is grams of NaOH per gram of oil.'); return; }
  // The other way round: 189 (mg KOH/g) typed as KOH SAP in g/g reads 3369 meq/g (dogfood 17 Dec, round 9). The importer
  // already refuses a g/g SAP of 1 or more; the form says so.
  if ((basis === 'sapkoh' || basis === 'sapnaoh') && _flRxNum(value.value) >= 1) { conv.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.text.assigned.1ab7d2c74e", { defaultValue: "Looks like mg KOH/g: pick SAP value" }) : ('Looks like mg KOH/g: pick SAP value')); conv.className = 'fl-rx-fconv is-warn'; conv.setAttribute('data-tip', 'A g/g SAP is below 1 (0.13–0.28); 130–260 is a SAP value in mg KOH/g.'); return; }
  // The chip: the result, and with groups per molecule the datasheet term it stands for. The arithmetic on hover.
  conv.className = 'fl-rx-fconv is-on';
  conv.textContent = basis === 'f' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.text.assigned.71643a47a8", { defaultValue: "{{p0}} · {{p1}} meq/g", p0: flRxTermText(group, meq), p1: flRxFmt(meq) }) : (`${flRxTermText(group, meq)} · ${flRxFmt(meq)} meq/g`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.reactive.text.assigned.31bc04be9a", { defaultValue: "{{p0}} meq/g", p0: flRxFmt(meq) }) : (`${flRxFmt(meq)} meq/g`));
  conv.setAttribute('data-tip', basis === 'f' ? `MW ${mw} ÷ ${value.value} groups → ${flRxTermText(group, meq)}; 1000 ÷ that = ${flRxFmt(meq)} meq/g`
    : `${value.value} ${_FL_RX_FORM_UNIT[basis] || ''} = ${flRxFmt(meq)} meq/g`);
}
function flRxFormWire() { document.querySelectorAll('#fl-rx-frows .fl-rx-fval').forEach(_flRxFormCalc); }
// The rows as stored: valid values only, one per group.
function flRxFormCollect() {
  const seen = new Set(), out = [];
  document.querySelectorAll('#fl-rx-frows .fl-rx-frow').forEach(row => {
    const group = row.querySelector('.fl-rx-fgroup').value, basis = row.querySelector('.fl-rx-fbasis').value;
    const value = _flRxNum(row.querySelector('.fl-rx-fval').value);
    if (!FL_RX_GROUPS[group] || !FL_RX_BASES[basis] || value == null || value <= 0 || seen.has(group)) return;
    seen.add(group);
    out.push({ group, basis, value });
  });
  return out;
}

// ---- CSV import: datasheet columns → reactiveGroups ----
const FL_RX_CSV = [
  // A header may carry its unit: "EEW (g/eq)", "OH number [mg KOH/g]", "NCO, %".
  { key: 'rx:eew',  label: 'EEW (g/eq)',             group: 'epoxy',  basis: 'eew',    match: /^(eew|epoxy\s*(equivalent\s*weight|eq\.?\s*wt\.?))\s*([(\[,].*)?$/i },
  { key: 'rx:ahew', label: 'AHEW (g/eq)',            group: 'amineH', basis: 'ahew',   match: /^(ahew|amine\s*h(ydrogen)?\s*(equivalent\s*weight|eq\.?\s*wt\.?))\s*([(\[,].*)?$/i },
  { key: 'rx:ohv',  label: 'OH number (mg KOH/g)',   group: 'oh',     basis: 'ohv',    match: /^(ohv|oh\s*(number|value|no\.?)|hydroxyl\s*(number|value))\s*([(\[,].*)?$/i },
  { key: 'rx:nco',  label: 'NCO %',                  group: 'nco',    basis: 'ncopct', match: /^(nco\s*%?|nco\s*content|%\s*nco)\s*([(\[,].*)?$/i },
  { key: 'rx:av',   label: 'Acid value (mg KOH/g)',  group: 'cooh',   basis: 'av',     match: /^(av|acid\s*(value|number|no\.?))\s*([(\[,].*)?$/i },
  { key: 'rx:amv',  label: 'Amine value (mg KOH/g)', group: 'amine',  basis: 'amv',    match: /^(amine\s*(value|number|no\.?))\s*([(\[,].*)?$/i },
  // Soap: "SAP" / "Saponification value" is mg KOH/g on a datasheet; "NaOH SAP" / "KOH SAP" are a soap calculator's g/g.
  { key: 'rx:sapnaoh', label: 'NaOH SAP (g/g)',      group: 'ester',  basis: 'sapnaoh', match: /^(naoh\s*sap|sap\s*\(?naoh\)?)\s*([(\[,].*)?$/i },
  { key: 'rx:sapkoh',  label: 'KOH SAP (g/g)',       group: 'ester',  basis: 'sapkoh',  match: /^(koh\s*sap\s*([(\[,].*)?|sap\s*\(koh\))\s*$/i },
  // Not "SAP number" / "SAP no.": an ERP's material number. A bare "SAP" column must hold a plausible value (below).
  { key: 'rx:sap',  label: 'SAP value (mg KOH/g)',   group: 'ester',  basis: 'sap',    match: /^(sap(\s*value)?|saponification\s*(value|number|no\.?))\s*([(\[,].*)?$/i },
];
// Moves rx:* fields of an import row into reactiveGroups, merged over the existing record's (same group replaced).
function flRxCsvFold(data, existing) {
  const add = FL_RX_CSV.filter(c => typeof data[c.key] === 'number' && data[c.key] > 0).map(c => {
    const v = data[c.key];
    // A SAP column: under 1 is a soap calculator's g NaOH per g; over 500 mg KOH/g is no oil (an ERP number): skipped.
    if (c.basis === 'sap') return v < 1 ? { group: c.group, basis: 'sapnaoh', value: v } : v <= 500 ? { group: c.group, basis: 'sap', value: v } : null;
    if ((c.basis === 'sapnaoh' || c.basis === 'sapkoh') && v >= 1) return null;
    return { group: c.group, basis: c.basis, value: v };
  }).filter(Boolean);
  FL_RX_CSV.forEach(c => { delete data[c.key]; });
  if (!add.length) return data;
  const keep = ((existing && existing.reactiveGroups) || []).filter(g => g && !add.some(a => a.group === g.group));
  data.reactiveGroups = keep.concat(add);
  return data;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { FL_RX_BASES, FL_RX_GROUPS, FL_RX_PAIRS, flRxSubViewFields, flRxKitRatio, flRxMeq, flRxIngMeq, flRxTermText, flRxViewFields, flRxEval, flRxSolve, flRxBand, flRxFmt, flRxCsvFold,
    flRxShown, flRxLyeExcess, flRxLyeConc, flRxBalance, flRxSolveWater, flRxSolveSoap, flRxLyeKind, flRxLyeFrac, flRxMissingSap, flRxMissingGroups, flRxAsActive };
}
