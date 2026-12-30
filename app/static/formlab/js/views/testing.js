// ============================================================
// TEST RESULTS (all)
// ============================================================
// ============================================================
// MEASUREMENT TYPES — Tier 1 of the polymorphic test data model
//
// Each measurement carries a `type` discriminator. Legacy records use
// `valueType: 'Numerical' | 'Categorical'` — _measType() reads either,
// returning the canonical Tier-1 type. On save the editor writes both
// `type` and `valueType` (back-compat for anything still reading the
// old field).
// ============================================================
const TEST_MEAS_TYPES = ['scalar', 'ordinal', 'categorical', 'time_series', 'distribution'];

const TEST_ORDINAL_SCALES = {
  'pencil-hardness': {
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.254ff73aff", { defaultValue: "Pencil hardness (D3363)" }) : ('Pencil hardness (D3363)')),
    values: ['6B','5B','4B','3B','2B','B','HB','F','H','2H','3H','4H','5H','6H','7H','8H','9H'],
  },
  'adhesion-astm': {
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.588055afd7", { defaultValue: "Adhesion ASTM D3359 (5B best)" }) : ('Adhesion ASTM D3359 (5B best)')),
    values: ['0B','1B','2B','3B','4B','5B'],
  },
  'adhesion-iso': {
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.be96918439", { defaultValue: "Adhesion ISO 2409 (0 best)" }) : ('Adhesion ISO 2409 (0 best)')),
    values: ['5','4','3','2','1','0'],
  },
  // Each scale runs WORST → BEST: an ordinal spec ">=X" means "X or better".
  'rust-astm-d610': {
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.c58ee4474a", { defaultValue: "Rust grade ASTM D610 (10 best)" }) : ('Rust grade ASTM D610 (10 best)')),
    values: ['0','1','2','3','4','5','6','7','8','9','10'],
  },
  // ASTM D714: blister SIZE 2 (largest) … 8 (smallest), FREQUENCY D (dense),
  // MD, M, F (few); 10 = no blisters. Ordered size first, then frequency — so
  // ">=8F" (the usual acceptance) is exactly "no worse than a few size-8".
  'blister-astm-d714': {
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.6b47a88094", { defaultValue: "Blistering ASTM D714 (10 = none)" }) : ('Blistering ASTM D714 (10 = none)')),
    values: ['2D','2MD','2M','2F','4D','4MD','4M','4F','6D','6MD','6M','6F','8D','8MD','8M','8F','10'],
  },
  'hegman-astm-d1210': {
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.9542934e7e", { defaultValue: "Hegman fineness ASTM D1210 (8 finest)" }) : ('Hegman fineness ASTM D1210 (8 finest)')),
    values: ['0','0.5','1','1.5','2','2.5','3','3.5','4','4.5','5','5.5','6','6.5','7','7.5','8'],
  },
  'chalking-astm-d4214': {
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.b1189fbbe6", { defaultValue: "Chalking ASTM D4214 (10 = none)" }) : ('Chalking ASTM D4214 (10 = none)')),
    values: ['0','1','2','3','4','5','6','7','8','9','10'],
  },
};
// Custom scales (13u): a ranked Test Method may define its own grades, worst →
// best, in `customScale`. Each one is registered here under 'custom:<method id>'
// beside the built-in scales, so everything that resolves a scale by key —
// the report editor, saving a reading, the assistant, imports — takes it with
// no special case; a reading copies the grades into its own m.scale, so it
// stays readable if the method's scale is edited later. Re-run whenever the
// methods change (memoised on their count + newest update, so cheap to call).
let _trCustomScalesSig = '';
function _trSyncCustomScales() {
  const ps = (typeof db !== 'undefined' && db && Array.isArray(db.parameters)) ? db.parameters : [];
  const sig = ps.length + '|' + ps.reduce((mx, p) => (p && p.updatedAt && p.updatedAt > mx ? p.updatedAt : mx), '');
  if (sig === _trCustomScalesSig) return;
  _trCustomScalesSig = sig;
  Object.keys(TEST_ORDINAL_SCALES).forEach(k => { if (k.startsWith('custom:')) delete TEST_ORDINAL_SCALES[k]; });
  ps.forEach(p => {
    if (!p || p.type !== 'ordinal' || !Array.isArray(p.customScale) || p.customScale.length < 2) return;
    TEST_ORDINAL_SCALES['custom:' + p.id] = { label: `${p.name || p.uid || 'Method'} (custom)`, values: p.customScale.map(String), custom: true, methodId: p.id };
  });
}

// The scale a measurement row uses: its own, else its linked Test Method's
// (a row from a panel carries the method, not a scale — panels have no scale
// of their own), else none (the editor then offers the default).
function _trRowScaleKey(row) {
  if (!row) return '';
  _trSyncCustomScales();
  if (row.scaleKey && TEST_ORDINAL_SCALES[row.scaleKey]) return row.scaleKey;
  if (row.scale && typeof _findScaleKeyByValues === 'function') { const k = _findScaleKeyByValues(row.scale); if (k) return k; }
  const params = (typeof db !== 'undefined' && db && db.parameters) || [];
  const byId = row.parameterId ? params.find(p => p && p.id === row.parameterId) : null;
  const nm = String(row.parameter || row.name || '').trim().toLowerCase();
  const m = byId || (nm ? params.find(p => p && !p.retired && String(p.name || '').trim().toLowerCase() === nm) : null);
  if (m && m.scaleKey && TEST_ORDINAL_SCALES[m.scaleKey]) return m.scaleKey;
  // A method saved with its own grades but no scale key (made outside the method form) reads on those grades.
  return (m && !m.scaleKey && TEST_ORDINAL_SCALES['custom:' + m.id]) ? 'custom:' + m.id : '';
}

// Resolve a legacy or new measurement to its Tier-1 type.
function _measType(m) {
  if (!m) return 'scalar';
  if (m.type && TEST_MEAS_TYPES.includes(m.type)) return m.type;
  return m.valueType === 'Categorical' ? 'categorical' : 'scalar';
}

// Text (categorical) results (24b, Jun 2026-10-13: "pass = green etc"). A spec may accept
// several results, "=Clear | Slightly hazy"; Pass / Passed and Fail / Failed read as one word
// each. With no spec anywhere, a result that IS a verdict (Pass / Fail) is judged as written:
// _resolveSpec gives it an implied "=pass" (source 'result'). mcp/tools/analytics.js mirrors these.
function _catNorm(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return /^pass(ed)?$/.test(s) ? 'pass' : /^fail(ed)?$/.test(s) ? 'fail' : s;
}
function _catAccepted(required) { return String(required == null ? '' : required).split('|').map(_catNorm).filter(Boolean); }
function _catPasses(required, value) { return _catAccepted(required).includes(_catNorm(value)); }
function _catSelfVerdictSpec(m) {
  return _measType(m) === 'categorical' && /^(pass|fail)$/.test(_catNorm(m && m.value))
    ? { requiredValue: 'pass', fromResult: true } : null;
}

// Parse a spec / acceptance-criteria string entered in the editor into
// a structured object. The string format depends on the measurement's
// type:
//   scalar       "1400..1600"   "min..max", either bound optional
//                 ">=1400"       lower bound only
//                 "<=1600"       upper bound only
//                 "=14.5"        single target
//   ordinal      ">=4B"         minimum rank (value must come at or
//                                after this on the scale)
//   categorical  "=pass"        exact match
// Returns null when nothing meaningful was entered.
// A range as people write it (24b): "5.0 - 7.5", "5.0 – 7.5", "5 to 7.5", "≥ 8", "≤ 9.5" read
// like 5.0..7.5, >=8 and <=9.5. Most example specs were written "a - b" and imported unjudged.
function _specRangeNorm(x) {
  // "8,000 - 15,000": a thousands comma is not a rule (24 Dec: the spec was saved and never judged). A leading 0
  // ("0,125") is a decimal comma, and stays unread.
  return String(x || '').trim()
    .replace(/(^|\.\.|[^\d.,])([1-9]\d{0,2}(?:,\d{3})+)(?![\d,])/g, (_, a, n) => a + n.replace(/,/g, ''))
    .replace(/^(-?\d*\.?\d+)\s*(?:-|–|—|to)\s*(-?\d*\.?\d+)$/i, '$1..$2')
    .replace(/^≥\s*/, '>=').replace(/^≤\s*/, '<=');
}
function _parseSpec(specStr, type, scale) {
  let s = String(specStr || '').trim();
  if (!s) return null;
  if (type === 'scalar') {
    s = _specRangeNorm(s);
    let m;
    if ((m = s.match(/^(-?\d*\.?\d+)\s*\.\.\s*(-?\d*\.?\d+)$/))) return { min: +m[1], max: +m[2] };
    if ((m = s.match(/^\.\.\s*(-?\d*\.?\d+)$/))) return { max: +m[1] };
    if ((m = s.match(/^(-?\d*\.?\d+)\s*\.\.$/))) return { min: +m[1] };
    if ((m = s.match(/^>=\s*(-?\d*\.?\d+)$/))) return { min: +m[1] };
    if ((m = s.match(/^<=\s*(-?\d*\.?\d+)$/))) return { max: +m[1] };
    if ((m = s.match(/^=\s*(-?\d*\.?\d+)$/))) return { target: +m[1] };
    return null;
  }
  if (type === 'ordinal') {
    const m = s.match(/^>=\s*(.+)$/);
    if (!m) return null;
    const arr = Array.isArray(scale) ? scale : [];
    // Any case ("good" is Good); saved in the scale's own spelling (14e).
    const target = (typeof flGradeOf === 'function' ? flGradeOf(arr, m[1]) : null) || m[1].trim();
    const minRank = arr.indexOf(target);
    // `minValue` (the LABEL) is authoritative; `minRank` is written only for
    // back-compat with consumers that still read the index directly. Storing a
    // resolved index alone made the spec scale-dependent: reorder or edit a
    // scale in TEST_ORDINAL_SCALES and every stored minRank silently shifts
    // meaning (">=4B" quietly becomes ">=3B"). See _ordinalMinRank().
    return minRank >= 0 ? { minValue: target, minRank } : null;
  }
  if (type === 'categorical') {
    const m = s.match(/^=\s*(.+)$/);
    if (!m) return null;
    const vals = m[1].split('|').map(x => x.trim()).filter(Boolean);   // "=Clear | Slightly hazy": any of them passes
    return vals.length ? { requiredValue: vals.join(' | ') } : null;
  }
  // Time-series / distribution (12y): a numeric range for ONE representative
  // value — a curve's final point, a distribution's named statistic. A
  // distribution spec may name it first: "D90 <=30", "D50 10..20", "D10: >=2"
  // (no name = D50). Same range syntax as scalar; "=x" means exactly x.
  // (Until 12y the range applied to EVERY point / bin, so a drying curve that
  // starts at 0 failed ">=3", and one "<=30" judged D10, D50 and D90 alike.)
  if (type === 'time_series' || type === 'distribution') {
    let rest = s, stat = null, m;
    if (type === 'distribution' && (m = s.match(/^(D\d{1,2})\s*:?\s*(.*)$/i))) { stat = m[1].toUpperCase(); rest = m[2].trim(); }
    rest = _specRangeNorm(rest);
    let out = null;
    if ((m = rest.match(/^(-?\d*\.?\d+)\s*\.\.\s*(-?\d*\.?\d+)$/))) out = { min: +m[1], max: +m[2] };
    else if ((m = rest.match(/^\.\.\s*(-?\d*\.?\d+)$/))) out = { max: +m[1] };
    else if ((m = rest.match(/^(-?\d*\.?\d+)\s*\.\.$/))) out = { min: +m[1] };
    else if ((m = rest.match(/^>=\s*(-?\d*\.?\d+)$/))) out = { min: +m[1] };
    else if ((m = rest.match(/^<=\s*(-?\d*\.?\d+)$/))) out = { max: +m[1] };
    else if ((m = rest.match(/^=\s*(-?\d*\.?\d+)$/)))  { const v = +m[1]; out = { min: v, max: v }; }
    if (out && stat && stat !== 'D50') out.stat = stat;
    return out;
  }
  return null;
}

// Specs that were saved as text but never got a rule (24c). Until 24b "8.0 - 9.5" didn't parse, so a
// Test Method or panel row could keep its spec text (specRaw) with acceptanceCriteria null, and its
// readings were never judged. This lists each one with the rule its text reads as now, the ones in
// Trash too (`trashed`), since a trashed method or panel still judges its readings (35x). The Appearance
// example's "Conforms to standard" still can't be read, so it gets a suggested rule instead, unticked
// (Jun, 2026-10-13). Settings › Data › "Re-read specs" (js/views/data.js) previews and applies these.
const _SPEC_REREAD_OFFER = { 'conforms to standard': '=Conforms | Pass' };
function _specRereadPlan() {
  const scaleOf = (o) => {
    const k = o && o.scaleKey;
    return k && typeof TEST_ORDINAL_SCALES !== 'undefined' && TEST_ORDINAL_SCALES[k] ? TEST_ORDINAL_SCALES[k].values : null;
  };
  const read = (o, type) => {
    const raw = String(o.specRaw || '').trim();
    if (!raw || o.acceptanceCriteria) return null;
    let crit = null;
    try { crit = _parseSpec(raw, type, scaleOf(o)); } catch (_) {}
    if (crit) return { type, specRaw: o.specRaw, crit, newSpecRaw: null, offered: false };
    const alt = type === 'categorical' && _SPEC_REREAD_OFFER[raw.toLowerCase()];
    return alt ? { type, specRaw: o.specRaw, crit: _parseSpec(alt, type), newSpecRaw: alt, offered: true } : null;
  };
  const out = [];
  const method = (p, trashed) => {
    const r = p && read(p, p.type || 'scalar');
    if (r) out.push({ key: (trashed ? 'tm:' : 'm:') + p.id, kind: 'method', trashed, id: p.id, name: p.name || p.uid || 'Test method', ...r });
  };
  const panel = (t, trashed) => (t && t.parameters || []).forEach((row, idx) => {
    const r = row && read(row, row.type || (row.valueType === 'Categorical' ? 'categorical' : 'scalar'));
    if (r) out.push({ key: (trashed ? 'tr:' : 'r:') + t.id + ':' + idx, kind: 'row', trashed, id: t.id, idx, panel: t.name || t.uid || 'Test panel',
      name: row.parameter || row.name || 'Row ' + (idx + 1), ...r });
  });
  (db.parameters || []).forEach(p => method(p, false));
  (db.templates || []).forEach(t => panel(t, false));
  (db.trash || []).forEach(e => {
    if (e && e.type === 'parameter') method(e.item, true);
    else if (e && e.type === 'template') panel(e.item, true);
  });
  return out;
}
// The record a plan item names: live, or its Trash entry's copy.
function _specRereadRecord(it) {
  const coll = it.kind === 'method' ? 'parameter' : 'template';
  const rec = it.trashed
    ? ((db.trash || []).find(e => e && e.type === coll && e.item && e.item.id === it.id) || {}).item
    : (db[coll === 'parameter' ? 'parameters' : 'templates'] || []).find(x => x && x.id === it.id);
  if (!rec) return null;
  return it.kind === 'method' ? rec : (rec.parameters || [])[it.idx] || null;
}
// What giving `items` their rules would do to the readings they reach: each reading judged by
// _evalPassFail before and after, with the rules set in memory and put back at once (nothing saved).
// { toFail, toPass, reached }: readings that newly fail / newly pass.
function _specRereadEffect(items) {
  const mIds = new Set(), tIds = new Set();
  (items || []).forEach(it => (it.kind === 'method' ? mIds : tIds).add(it.id));
  const reached = [];
  (db.testResults || []).forEach(t => (t && t.measurements || []).forEach(m => {
    if (m && (mIds.has(m.parameterId) || tIds.has(t.templateId))) reached.push([m, t.templateId]);
  }));
  const judge = () => reached.map(([m, tid]) => _evalPassFail(m, tid));
  const before = judge();
  const undo = [];
  let after;
  try {
    (items || []).forEach(it => {
      const o = _specRereadRecord(it);
      if (!o) return;
      undo.push([o, Object.prototype.hasOwnProperty.call(o, 'acceptanceCriteria'), o.acceptanceCriteria]);
      o.acceptanceCriteria = it.crit;
    });
    after = judge();
  } finally {
    undo.reverse().forEach(([o, had, v]) => { if (had) o.acceptanceCriteria = v; else delete o.acceptanceCriteria; });
  }
  let toFail = 0, toPass = 0;
  before.forEach((b, i) => {
    if (after[i] === b) return;
    if (after[i] === 'fail') toFail++;
    else if (after[i] === 'pass') toPass++;
  });
  return { toFail, toPass, reached: reached.length };
}

// Resolve an ordinal spec to a rank index AGAINST THE SCALE IN HAND, rather
// than trusting an index frozen at entry time.
//
// Precedence:
//   1. crit.minValue — the label ('4B'). Resolved against `scale` on every
//      evaluation, so a reordered / edited scale re-resolves correctly.
//   2. crit.minRank  — legacy records written before minValue existed. The
//      stored index is all we have, so it's used as-is.
// Returns null when the spec can't be resolved — including a minValue that no
// longer appears on the scale. Callers treat null as 'no-criteria', which is
// the safe direction: a spec naming a rank the scale no longer has must not
// assert pass or fail.
function _ordinalMinRank(crit, scale) {
  if (!crit) return null;
  if (crit.minValue != null) {
    const arr = Array.isArray(scale) ? scale : [];
    const g = typeof flGradeOf === 'function' ? flGradeOf(arr, crit.minValue) : crit.minValue;
    const i = arr.indexOf(g);
    return i >= 0 ? i : null;
  }
  return crit.minRank != null ? crit.minRank : null;
}

// Human-readable label for an ordinal spec's floor — the stored label when we
// have it, else the legacy index resolved against the scale. '' when neither
// resolves, so callers can fall back to their own placeholder.
function _ordinalMinLabel(crit, scale) {
  if (!crit) return '';
  if (crit.minValue != null) return String(crit.minValue);
  const arr = Array.isArray(scale) ? scale : [];
  return (crit.minRank != null && arr[crit.minRank] != null) ? String(arr[crit.minRank]) : '';
}

// Resolve the EFFECTIVE acceptance criteria for a measurement.
// Order of precedence:
//   1. Measurement's own `acceptanceCriteria` → use it            (source 'override')
//   2. Parent test's panel template, matched by parameterId then
//      name, → inherit                                           (source 'template')
//   3. Shared Test Method library (db.parameters), by parameterId (source 'parameter')
//   4. No spec defined → spec null, measurement is informational  (source 'none')
// Which measurement row the user drilled out of (clicking its Test Method link),
// so returning to the report re-finds it instead of landing at the top of a long
// table. Cleared as soon as it's used. { testId, idx }
let _trReturnFlash = null;

// Measurement rows whose values actually changed in the last save, so the
// read-only view can point at them. Cleared as soon as it's used.
// { testId, idxs: [origIdx, …] }
let _trSavedFlash = null;

// Which Group-view card's Compare/Stability button sent you away, so
// returning (the in-app Go back, not the browser's) flashes that card
// instead of leaving the round trip with no visual cue at all — same
// convention as _trReturnFlash above, just at the list level instead of
// inside one report. Cleared as soon as it's used. { key }
let _trGroupReturnFlash = null;

// Same round trip, but for the Table / Cards views (and Group when the
// SHARED top-bar Compare/Stability buttons are used instead of a per-group
// one): there's no single card to flash, just whichever reports were
// selected when you launched. Flashes each one still present on return
// (a filter change while you were away can drop some — that's fine, they
// just don't flash). Cleared as soon as it's used. { ids: [testId, …] }
let _trSelReturnFlash = null;

// A Test Method by id: the live record, else its Trash snapshot (build 35x).
// Readings inherit their spec, instrument and condition labels from their
// method, so deleting one quietly re-judged reports (Brix: 12 of 88 flipped
// fail → pass) and moved readings to another instrument. While the method is
// in Trash it keeps supplying them; a permanent delete first copies them onto
// the readings (_methodKeepOnReadings). Trash lookups are indexed per Trash
// array state, since this runs once per reading in list and analysis loops.
let _trTrashIdx = null;
function _trTrashItem(type, id) {
  const tr = (typeof db !== 'undefined' && db && db.trash) || [];
  if (!_trTrashIdx || _trTrashIdx.arr !== tr || _trTrashIdx.n !== tr.length) {
    const map = new Map();
    tr.forEach(e => { if (e && e.item && e.item.id) map.set(e.type + ':' + e.item.id, e.item); });
    _trTrashIdx = { arr: tr, n: tr.length, map };
  }
  return _trTrashIdx.map.get(type + ':' + id) || null;
}
function _trMethodById(id) {
  if (!id) return null;
  const live = (db.parameters || []).find(p => p && p.id === id);
  if (live) return live;
  return _trTrashItem('parameter', id);
}

// A Test Panel by id (build 35z): live, else its Trash snapshot, else the copy
// its reports kept when it was deleted for good (t.panelSnap). Reports take
// their spec, required readings and panel-wide conditions from the panel at
// read time, so trashing "Shampoo Release QC" turned 112 passing reports into
// 114 failing ones (the pH method's default 8–9.5 replaced the panel's
// 5.5–6.5) and hid every "incomplete" flag. Every report-side panel lookup
// goes through here, never db.templates directly.
let _trPanelSnapIdx = null;
function _trTemplateById(id) {
  if (!id) return null;
  const live = (db.templates || []).find(x => x && x.id === id);
  if (live) return live;
  return _trTrashItem('template', id) || _trPanelSnapOf(id);
}
function _trPanelSnapOf(id) {
  const arr = db.testResults || [];
  const at = Date.now();
  let idx = _trPanelSnapIdx;
  // A snapshot never changes once written, so a hit can't be stale; a miss
  // rebuilds at most every 2 s (reports pointing at a panel purged before
  // snapshots existed would otherwise rescan on every lookup).
  if (!idx || idx.arr !== arr || idx.n !== arr.length || (!idx.map.has(id) && at - idx.at > 2000)) {
    const map = new Map();
    arr.forEach(r => { if (r && r.panelSnap && r.panelSnap.id && !map.has(r.panelSnap.id)) map.set(r.panelSnap.id, r.panelSnap); });
    idx = _trPanelSnapIdx = { arr, n: arr.length, at, map };
  }
  return idx.map.get(id) || null;
}

// Before a Test Panel in Trash is deleted for good (35z): each of its reports
// keeps a copy of what it reads from the panel (name, parameter rows with
// spec / required / minReps, panel-wide conditions), so no result changes.
// Does NOT saveDB (caller does); each changed report is pushed for Pro sync.
function _panelKeepOnReports(panel) {
  const out = { reports: 0 };
  if (!panel || !panel.id) return out;
  const snap = JSON.parse(JSON.stringify({ id: panel.id, uid: panel.uid || '', name: panel.name || '',
    parameters: panel.parameters || [], conditions: panel.conditions || [] }));
  (db.testResults || []).forEach(t => {
    if (!t || t.templateId !== panel.id || t.panelSnap) return;
    t.panelSnap = snap;
    t.updatedAt = (typeof now === 'function') ? now() : new Date().toISOString();
    out.reports++;
    if (typeof _proHook === 'function') _proHook('testResult', 'update', t);
  });
  _trPanelSnapIdx = null;
  if (out.reports && typeof _audit === 'function') {
    _audit('update', 'template', panel.id, `Kept Test Panel "${panel.name || panel.uid}" specs, requirements and conditions on ${out.reports} report${out.reports === 1 ? '' : 's'} before deleting it permanently`);
  }
  return out;
}

// A reading's condition declarations: its method's, else the copy a permanent
// delete of that method left on the reading (condDefs, 35x).
function _trCondDefs(m) {
  const method = (typeof _trMethodOf === 'function') ? _trMethodOf(m) : null;
  if (method && Array.isArray(method.conditions) && method.conditions.length) return method.conditions;
  return (m && Array.isArray(m.condDefs)) ? m.condDefs : [];
}

// Before a Test Method in Trash is deleted for good (35x): every reading that
// still takes its spec, instrument or condition labels from it gets its own
// copy, so no result changes when the method is gone. Must run while the
// method is still in Trash (the resolvers read the snapshot). Only readings
// linked by id; returns { readings, reports }. Does NOT saveDB (caller does);
// each changed report is pushed for Pro sync.
function _methodKeepOnReadings(method) {
  const out = { readings: 0, reports: 0 };
  if (!method || !method.id) return out;
  const pid = method.id;
  const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));
  (db.testResults || []).forEach(t => {
    if (!t || !Array.isArray(t.measurements)) return;
    let changed = false;
    t.measurements.forEach(m => {
      if (!m || m.parameterId !== pid) return;
      let hit = false;
      const sp = _resolveSpec(m, t.templateId);
      if (sp.source === 'parameter' && sp.spec) {
        m.acceptanceCriteria = clone(sp.spec);
        m.specRaw = method.specRaw || (typeof _formatSpec === 'function' ? _formatSpec(sp.spec, method.type || m.type || 'scalar') : '');
        hit = true;
      }
      const ins = _trMeasInstrument(m, t);
      if (ins.source === 'method' && ins.name) {
        m.instrument = ins.name;
        if (ins.equipmentId) m.equipmentId = ins.equipmentId;
        hit = true;
      }
      if (m.conditions && typeof m.conditions === 'object' && Array.isArray(method.conditions)) {
        const keys = new Set(Object.keys(m.conditions).map(k => k.toLowerCase()));
        const defs = method.conditions.filter(c => c && c.key && keys.has(String(c.key).toLowerCase()));
        if (defs.length) { m.condDefs = clone(defs); hit = true; }
      }
      if (hit) { out.readings++; changed = true; }
    });
    if (changed) {
      out.reports++;
      t.updatedAt = (typeof now === 'function') ? now() : new Date().toISOString();
      if (typeof _proHook === 'function') _proHook('testResult', 'update', t);
    }
  });
  if (out.readings && typeof _audit === 'function') {
    _audit('update', 'parameter', pid, `Kept Test Method "${method.name || method.uid}" spec, instrument and conditions on ${out.readings} reading${out.readings === 1 ? '' : 's'} in ${out.reports} report${out.reports === 1 ? '' : 's'} before deleting it permanently`);
  }
  return out;
}

// The canonical Test Method (db.parameters) behind a measurement — by id when
// the row is linked (live or in Trash), else by exact name. Shared by the
// instrument resolver.
function _trMethodOf(m) {
  if (!m) return null;
  const ps = db.parameters || [];
  if (m.parameterId) { const byId = _trMethodById(m.parameterId); if (byId) return byId; }
  const nm = (m.parameter || '').trim().toLowerCase();
  return nm ? (ps.find(p => p && (p.name || '').trim().toLowerCase() === nm) || null) : null;
}

// The key in `obj` that means the same condition as `key`, or ''. Exact first,
// then case-insensitively: a declaration authored by hand slugs its label, so
// "Storage" becomes `storage`, while values written by code or by an older
// declaration may carry `Storage`. Matching loosely and REUSING the spelling
// already stored is what stops a report ending up with both keys, which would
// then read as two conditions that look identical.
function _condMatchKey(obj, key) {
  if (!obj || !key) return '';
  if (Object.prototype.hasOwnProperty.call(obj, key)) return key;
  const want = String(key).toLowerCase();
  return Object.keys(obj).find(k => String(k).toLowerCase() === want) || '';
}

// Run conditions declared on the PANEL, entered once for the whole report.
//
// A condition that belongs to the run rather than to one method — which storage
// arm a stability pull came from, the ambient conditions that day — used to have
// to be declared on every method in the panel and then typed into every
// measurement's sub-row. Measured on the QC shampoo demo: 1094 of 1094
// measurements carried a Storage value and not one report held two different
// ones, so it was the same two strings stored 1094 times and five duplicate
// declarations to make the field appear at all.
//
// Declared once on the Test Panel, entered once here, and STAMPED onto every
// measurement on save (see the merge in the save path) — so every reader
// downstream keeps reading `measurement.conditions` and nothing else changes.
// A row's own value still wins, which is what the paste importer writes.
function _trPanelCondsHtml(t) {
  const tmplId = (document.getElementById('tr-tmpl-sel') || {}).value || (t && t.templateId) || '';
  const tmpl = tmplId ? _trTemplateById(tmplId) : null;
  const defs = (tmpl && Array.isArray(tmpl.conditions)) ? tmpl.conditions.filter(c => c && c.key) : [];
  if (!defs.length) return '';
  // Prefill from what the report already carries, else the declared default.
  const existing = {};
  ((t && t.measurements) || []).forEach(m => {
    if (!m || !m.conditions) return;
    defs.forEach(c => {
      if (existing[c.key] != null) return;
      const k = _condMatchKey(m.conditions, c.key);
      if (k && m.conditions[k] != null && m.conditions[k] !== '') existing[c.key] = m.conditions[k];
    });
  });
  const field = (c) => {
    const val = existing[c.key] != null ? existing[c.key] : (c.default != null ? c.default : '');
    const base = 'padding:6px 9px;border:1px solid var(--border);border-radius:5px;font-size:13px;height:32px;box-sizing:border-box;min-width:180px';
    if (c.type === 'choice') {
      const opts = ['', ...(c.options || [])].map(o =>
        `<option value="${esc(o)}" ${String(o) === String(val) ? 'selected' : ''}>${o === '' ? '—' : esc(o)}</option>`).join('');
      return `<select class="tr-pcond" data-cond-key="${esc(c.key)}" style="${base}">${opts}</select>`;
    }
    const vl = c.type === 'number' ? { attr: '', html: '' } : _trCondValuesList(c.key);
    return `<input class="tr-pcond" data-cond-key="${esc(c.key)}" type="${c.type === 'number' ? 'number' : 'text'}" step="any"${vl.attr}
                   value="${esc(val)}" placeholder="${esc(c.unit || '')}" style="${base}" />${vl.html}`;
  };
  return `<label>Run conditions <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(${esc(tmpl.name)} — applies to every measurement in this report)</span></label>
    <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-end">
      ${defs.map(c => `<div style="display:flex;flex-direction:column;gap:3px">
        <span style="font-size:11px;color:var(--text-muted)">${esc(c.label || c.key)}${c.unit ? ` (${esc(c.unit)})` : ''}</span>
        ${field(c)}
      </div>`).join('')}
    </div>
    <div style="font-size:11px;color:var(--text-muted);margin-top:5px">Saved onto every measurement, so the value travels with each reading through the roll-ups, the charts and search. A measurement that carries its own value for the same condition keeps it.</div>`;
}
// Keys the currently selected panel declares.
function _trPanelCondKeys() {
  const tmplId = (document.getElementById('tr-tmpl-sel') || {}).value || (_trCondSource() || {}).templateId || '';
  const tmpl = tmplId ? _trTemplateById(tmplId) : null;
  return ((tmpl && tmpl.conditions) || []).map(c => c && c.key).filter(Boolean);
}
function _trRefreshPanelConds() {
  const host = document.getElementById('tr-panel-conds');
  if (!host) return;
  host.innerHTML = _trPanelCondsHtml(_trCondSource());
}
// The report whose run conditions prefill the form: the one being edited, a Retest /
// Duplicate draft, else the report a new one copies its rows from. A new report used to
// get none: the panel picker isn't mounted when the form is built, so a panel's Storage
// field never showed and the reading saved with no condition, off its arm's trend.
// Another sample's report lends only its panel: its arm may not be this sample's.
function _trCondSource() {
  if (_trEditingTestId) return (db.testResults || []).find(x => x.id === _trEditingTestId) || null;
  if (_trDraft) return _trDraft;
  const src = _trPrefillSource && _trPrefillSource.srcTest;
  return src ? { templateId: src.templateId || null, measurements: _trPrefillSource.sameSample ? (src.measurements || []) : [] } : null;
}

// ── Reports missing a run condition their sample's other reports carry (47z) ──
// Before 47m a new report on a sample showed no panel Run conditions field, so it saved with no Storage and sat
// off its arm's trend. One row per report × panel-declared key the report has no value for, on a sample whose
// other reports do. `value` is the guess only when those reports agree; otherwise the person picks.
function _trCondOf(rec, key) {
  for (const m of (rec && rec.measurements) || []) {
    const k = m && m.conditions ? _condMatchKey(m.conditions, key) : '';
    if (k && m.conditions[k] != null && m.conditions[k] !== '') return String(m.conditions[k]);
  }
  return '';
}
function _trCondGapScan() {
  const all = db.testResults || [], bySample = new Map(), out = [];
  all.forEach(t => { if (t && t.sampleId) { if (!bySample.has(t.sampleId)) bySample.set(t.sampleId, []); bySample.get(t.sampleId).push(t); } });
  all.forEach(t => {
    if (!t || !t.templateId || !(t.measurements || []).length) return;
    const tmpl = _trTemplateById(t.templateId);
    const defs = (tmpl && Array.isArray(tmpl.conditions)) ? tmpl.conditions.filter(c => c && c.key) : [];
    defs.forEach(c => {
      if (_trCondOf(t, c.key)) return;
      const seen = [...new Set((bySample.get(t.sampleId) || []).filter(x => x !== t).map(x => _trCondOf(x, c.key)).filter(Boolean))];
      if (!seen.length) return;
      const s = (db.samples || []).find(x => x.id === t.sampleId);
      out.push({
        t, key: c.key, label: c.label || c.key, sampleUid: (s && (s.uid || s.name)) || '',
        value: seen.length === 1 ? seen[0] : '', seen,
        options: [...new Set([...(c.options || []).map(String), ...seen])],
        approved: typeof flReviewState === 'function' && flReviewState(t) === 'approved',
      });
    });
  });
  return out.sort((a, b) => flNewestTest(a.t, b.t));
}
let _trCondGap = null;
function openCondGapModal() {
  _trCondGap = _trCondGapScan();
  if (!_trCondGap.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.06d8f62c38", { defaultValue: "Every report carries the conditions its sample’s other reports have." }) : ('Every report carries the conditions its sample’s other reports have.'))); return; }
  const rows = _trCondGap.map((g, i) => {
    const opts = ['', ...g.options].map(o => `<option value="${esc(o)}"${o === g.value ? ' selected' : ''}>${o === '' ? 'Leave blank' : esc(o)}</option>`).join('');
    const why = g.value ? 'The sample’s other reports all say this.' : `The sample’s other reports differ: ${g.seen.join(', ')}.`;
    return `<tr>
      <td><span class="fl-val" translate="no">${esc(g.t.reportName || g.t.uid || '')}</span>${g.approved ? ' <span class="sc-tag" data-tip="Approved reports change through their own Edit, so the change is reviewed.">Approved</span>' : ''}</td>
      <td style="white-space:nowrap">${esc((g.t.testDate || '').slice(0, 10))}</td>
      <td><span class="fl-val" translate="no">${esc(g.sampleUid)}</span></td>
      <td>${esc(g.label)}</td>
      <td>${g.approved
        ? `<button type="button" class="btn btn-secondary btn-sm" onclick="closeModal();openTestModal('${g.t.id}')">Edit</button>`
        : `<select class="tr-cg-pick" data-i="${i}" data-tip="${esc(why)}" style="height:32px;padding:4px 28px 4px 10px;font-size:13px;min-width:170px">${opts}</select>`}</td>
    </tr>`;
  }).join('');
  const n = _trCondGap.length;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.dfd0ac2e5c", { defaultValue: "Missing run conditions" }) : ('Missing run conditions')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.35ccfb8f69", { defaultValue: "<div style=\"font-size:12.5px;color:var(--text-muted);margin-bottom:10px\">{{p0}} report{{p1}} with no value for a condition the same sample’s other reports carry. Filled in, they join that arm’s trend.</div> <div style=\"max-height:56vh;overflow:auto;border:1px solid var(--border);border-radius:8px\"> <table class=\"fl-band\" style=\"border-collapse:collapse;width:100%;font-size:13px\"> <thead><tr><th style=\"text-align:left;padding:6px 9px\">Report</th><th style=\"text-align:left;padding:6px 9px\">Date</th><th style=\"text-align:left;padding:6px 9px\">Sample</th><th style=\"text-align:left;padding:6px 9px\">Condition</th><th style=\"text-align:left;padding:6px 9px\">Value</th></tr></thead> <tbody>{{p2}}</tbody> </table> </div>", p0: n, p1: n === 1 ? '' : 's', p2: rows }) : (`
    <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px">${n} report${n === 1 ? '' : 's'} with no value for a condition the same sample’s other reports carry. Filled in, they join that arm’s trend.</div>
    <div style="max-height:56vh;overflow:auto;border:1px solid var(--border);border-radius:8px">
      <table class="fl-band" style="border-collapse:collapse;width:100%;font-size:13px">
        <thead><tr><th style="text-align:left;padding:6px 9px">Report</th><th style="text-align:left;padding:6px 9px">Date</th><th style="text-align:left;padding:6px 9px">Sample</th><th style="text-align:left;padding:6px 9px">Condition</th><th style="text-align:left;padding:6px 9px">Value</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`)), () => _trCondGapApply(), true, () => { _trCondGap = null; }, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.c428ba9a79", { defaultValue: "Fill in" }) : ('Fill in')));
}
function _trCondGapApply() {
  if (!_trCondGap) return true;
  const caps = typeof window !== 'undefined' && Array.isArray(window.flMyCaps) ? window.flMyCaps : null;
  if (caps && !caps.includes('result.enter')) {
    const g = typeof window !== 'undefined' && window.FL_ROLE_GATE;
    flRefuse(g && typeof g.message === 'function' ? g.message(caps, 'result.enter') : 'Your role can’t change test reports.');
    return false;
  }
  const picks = [...document.querySelectorAll('.tr-cg-pick')]
    .map(el => ({ g: _trCondGap[+el.dataset.i], v: String(el.value || '').trim() }))
    .filter(p => p.g && p.v && !p.g.approved);
  if (!picks.length) { flRefuse('Pick a value for at least one report.'); return false; }
  const byId = new Map();
  picks.forEach(p => { if (!byId.has(p.g.t.id)) byId.set(p.g.t.id, []); byId.get(p.g.t.id).push(p); });
  const undo = [], refused = [];
  byId.forEach((ps, id) => {
    const t = (db.testResults || []).find(x => x.id === id); if (!t) return;
    const before = JSON.parse(JSON.stringify(t.measurements || []));
    const ms = (t.measurements || []).map(m => {
      const c = { ...((m && m.conditions) || {}) };
      ps.forEach(p => { const k = _condMatchKey(c, p.g.key); if (!k || c[k] == null || c[k] === '') c[k || p.g.key] = p.v; });
      return { ...m, conditions: c };
    });
    updateTestResult(id, { measurements: ms }, { reason: ps.map(p => `${p.g.label} filled in: ${p.v}, as on the sample’s other reports`).join('; ') });
    const now = (db.testResults || []).find(x => x.id === id);
    if (now && ps.every(p => _trCondOf(now, p.g.key) === p.v)) undo.push([id, before]);
    else refused.push(t.uid || t.reportName || id);
  });
  _trCondGap = null;
  const refresh = () => { try { if (typeof navigate === 'function' && typeof currentView !== 'undefined') navigate(currentView, _currentParams, true); } catch (_) {} };
  if (!undo.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.245f3e874a", { defaultValue: "Nothing changed: {{p0}}{{p1}} weren’t saved. Check you can edit test reports here.", p0: refused.slice(0, 3).join(', '), p1: refused.length > 3 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.6dabe1b1b8", { defaultValue: "and more" }) : (' and more')) : '' }) : (`Nothing changed: ${refused.slice(0, 3).join(', ')}${refused.length > 3 ? ' and more' : ''} weren’t saved. Check you can edit test reports here.`))); return true; }
  if (refused.length) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.82c2d25b21", { defaultValue: "{{p0}} report{{p1}} saved: {{p2}}{{p3}}.", p0: refused.length, p1: refused.length === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.a1ed75f4cf", { defaultValue: "wasn’t" }) : (' wasn’t')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.26e870300c", { defaultValue: "s weren’t" }) : ('s weren’t')), p2: refused.slice(0, 3).join(', '), p3: refused.length > 3 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.6dabe1b1b8", { defaultValue: "and more" }) : (' and more')) : '' }) : (`${refused.length} report${refused.length === 1 ? ' wasn’t' : 's weren’t'} saved: ${refused.slice(0, 3).join(', ')}${refused.length > 3 ? ' and more' : ''}.`)));
  const el = toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.a7e5c040c0", { defaultValue: "✓ Filled in the condition on {{p0}} report{{p1}}.", p0: undo.length, p1: undo.length === 1 ? '' : 's' }) : (`✓ Filled in the condition on ${undo.length} report${undo.length === 1 ? '' : 's'}.`)), 'success', { duration: 15000 });
  if (el && typeof document !== 'undefined') {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'toast-action'; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.9d49bc89fb", { defaultValue: "Undo" }) : ('Undo'));
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation(); const x = el.querySelector('.toast-close'); if (x) x.click();
      undo.forEach(([id, ms]) => { try { updateTestResult(id, { measurements: ms }, { reason: 'Condition fill-in undone' }); } catch (_) {} });
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.9d0e42a23f", { defaultValue: "Undone on {{p0}} report{{p1}}.", p0: undo.length, p1: undo.length === 1 ? '' : 's' }) : (`Undone on ${undo.length} report${undo.length === 1 ? '' : 's'}.`))); refresh();
    });
    el.appendChild(btn);
  }
  refresh();
  return true;
}
// The values entered above, ready to merge onto each measurement.
// A text run condition's ▾ list: the values already recorded for that condition on
// other reports (panel-level values are copied onto each measurement, so one source
// covers both boxes). Rows of one report share the list, so it may appear more than
// once with the same id and the same options.
function _trCondValuesList(key) {
  if (typeof flUsedValuesListHtml !== 'function' || key == null) return { attr: '', html: '' };
  const id = 'tr-cond-list-' + String(key).replace(/[^\w-]/g, '_');
  const vals = (db.testResults || []).filter(t => t && !t._trashed && !t.deletedAt)
    .flatMap(t => (t.measurements || []).map(m => (m && m.conditions) ? m.conditions[key] : null));
  return { attr: ` list="${id}"`, html: flUsedValuesListHtml(id, '', vals) };
}

function _trReadPanelConds() {
  const out = {};
  document.querySelectorAll('#tr-panel-conds .tr-pcond').forEach(el => {
    const key = el.dataset.condKey, val = (el.value || '').trim();
    if (key && val !== '') out[key] = val;
  });
  return out;
}

// Does this report capture any run condition? The Measurements table only grows
// a Conditions column when the answer is yes — the same rule the printed report
// already uses (_rResultsTable), because a twelfth column that is empty on most
// reports is noise, while a value that every roll-up groups by being invisible
// on the one page where you read a single report is worse. Until 2026-09-20 the
// screen showed it nowhere: the PDF and the CSV export both had the column, the
// report page did not, so a QC pull measured at 40 °C looked identical to its
// 25 °C twin.
function _trAnyConditions(t) {
  return (t && t.measurements || []).some(m => (typeof _condSummary === 'function' ? _condSummary(m) : '') !== '');
}

// Human-readable summary of a measurement's captured run conditions, resolving
// each stored key back to its Test Method's declared label + unit — e.g.
// "Heating rate 10 K/min · Heat second". Empty string when the measurement has
// none. Shared by Compare, the report engine, and the AI context so the phrasing
// is identical everywhere. Falls back to the raw key when no method/label
// resolves (a measurement whose method was deleted still reads sensibly).
function _condSummary(m) {
  if (!m || !m.conditions || typeof m.conditions !== 'object') return '';
  const keys = Object.keys(m.conditions);
  if (!keys.length) return '';
  const byKey = {};
  _trCondDefs(m).forEach(c => { if (c && c.key) byKey[c.key] = c; });
  const parts = keys.map(k => {
    const v = m.conditions[k];
    if (v == null || v === '') return null;
    const c = byKey[k];
    const label = c ? (c.label || k) : k;
    const unit = (c && c.unit) ? ' ' + c.unit : '';
    return `${label} ${v}${unit}`;
  }).filter(Boolean);
  return parts.join(' · ');
}

// Which instrument produced ONE measurement. A report can span several
// instruments (a QC panel measures viscosity on a viscometer, Tg on a DSC…),
// so attribution is per-measurement, resolved by a cascade — mirroring how
// _resolveSpec inherits specs, so "empty means inherit":
//   1. 'row'    — an explicit per-measurement override
//   2. 'method' — the parameter's Test Method equipment (the DERIVED default:
//                 the library already knows what each method runs on, so this
//                 costs the user zero typing)
//   3. 'run'    — the report-level instrument (the "whole run" default)
// Returns { name, equipmentId, source }; source '' when nothing is known.
function _trMeasInstrument(m, t) {
  if (!m) return { name: '', equipmentId: '', source: '' };
  if (m.instrument || m.equipmentId) {
    return { name: m.instrument || '', equipmentId: m.equipmentId || '', source: 'row' };
  }
  const pm = _trMethodOf(m);
  if (pm && (pm.equipment || pm.equipmentId)) {
    return { name: pm.equipment || '', equipmentId: pm.equipmentId || '', source: 'method' };
  }
  if (t && (t.instrument || t.equipmentId)) {
    return { name: t.instrument || '', equipmentId: t.equipmentId || '', source: 'run' };
  }
  return { name: '', equipmentId: '', source: '' };
}

// A row's Instrument hint: what a blank cell would use, said in the cell (Jun, 2 Nov: rows filled after they were
// drawn kept saying "Inherit" although their Test Methods name an instrument). Called when the row's parameter is
// picked and whenever the run's instrument changes; the value typed in the cell is never touched.
function _trSyncRowInstrumentHint(tr) {
  const el = tr && tr.querySelector('.tr-inst-row');
  if (!el) return;
  const run = { instrument: (document.getElementById('tr-inst')?.value || '').trim(), equipmentId: document.getElementById('tr-inst')?.dataset.equipmentId || '' };
  const d = _trMeasInstrument({ parameter: tr.querySelector('.tr-param')?.value || '', parameterId: tr.dataset.paramId || '' }, run);
  const from = d.source === 'method' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.cf2ff162a1", { defaultValue: "from the Test Method" }) : ('from the Test Method')) : d.source === 'run' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.cf79000a2f", { defaultValue: "the run’s instrument, above" }) : ('the run’s instrument, above')) : '';
  el.placeholder = d.name || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.attr.placeholder.425c367a75", { defaultValue: "Inherit" }) : ('Inherit'));
  el.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.attr.title.b5612b2496", { defaultValue: "Instrument for THIS measurement. Leave blank to inherit{{p0}}. An exact Equipment name links the record.", p0: d.name ? ` (“${d.name}”, ${from})` : '' }) : (`Instrument for THIS measurement. Leave blank to inherit${d.name ? ` (“${d.name}”, ${from})` : ''}. An exact Equipment name links the record.`));
  const reset = tr.querySelector('.tr-inst-reset');
  if (reset) reset.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.attr.title.6227849a21", { defaultValue: "Clear the override and go back to inheriting{{p0}}", p0: d.name ? ` (“${d.name}”, ${from})` : '' }) : (`Clear the override and go back to inheriting${d.name ? ` (“${d.name}”, ${from})` : ''}`));
}
function _trSyncAllInstrumentHints() {
  document.querySelectorAll('#tr-meas-body tr[data-row-idx]').forEach(_trSyncRowInstrumentHint);
  _trLastInstLabel();
}

// Dogfooding, 22 Nov (Equipment out of calibration): Leo failed the pH meter's calibration and set it Out of service;
// the next report still took its pH on that meter, through the Test Method, with nothing said. The form now names
// every instrument its rows would use that is not In service, or whose latest calibration failed. It warns; it does
// not stop the save (enforcing is the reserved slice `equipment.calibrationOps`).
//   e → '' when the instrument is fit to use, else the reason in words.
function _trInstrumentUnfit(e) {
  if (!e) return '';
  const st = e.status || '';
  if (st && st !== 'In service') return `is ${st}`;
  try {
    if (typeof eqCalOn === 'function' && eqCalOn() && typeof eqCalStatus === 'function') {
      const c = eqCalStatus(e);
      if (c.state === 'failed') return `failed its last calibration${c.last ? ' (' + c.last + ')' : ''}`;
    }
  } catch (_) {}
  return '';
}
// rows: [{ parameter, parameterId, instrument, equipmentId }], run: { instrument, equipmentId }
//   → [{ eq, reason, params: [names] }], one per unfit instrument, in first-seen order.
function _trUnfitInstruments(rows, run) {
  const out = [], byId = new Map();
  const list = (typeof db !== 'undefined' && db && Array.isArray(db.equipment)) ? db.equipment : [];
  (rows || []).forEach(m => {
    if (!m || !(m.parameter || m.parameterId)) return;
    [_trMeasInstrument(m, run), ...(m.alsoUsed || [])].forEach(r => {
      let eq = r.equipmentId ? list.find(e => e && e.id === r.equipmentId) : null;
      if (!eq && r.name) { const nm = r.name.trim().toLowerCase(); eq = list.find(e => e && (e.name || '').trim().toLowerCase() === nm) || null; }
      const reason = _trInstrumentUnfit(eq);
      if (!reason) return;
      let hit = byId.get(eq.id);
      if (!hit) { hit = { eq, reason, params: [] }; byId.set(eq.id, hit); out.push(hit); }
      if (m.parameter && !hit.params.includes(m.parameter)) hit.params.push(m.parameter);
    });
  });
  return out;
}
function _trInstWarnRefresh() {
  _trLastInstLabel();   // rows came or went: which ones "Use last" would fill
  const host = document.getElementById('tr-inst-warn');
  if (!host) return;
  const runEl = document.getElementById('tr-inst');
  const run = { instrument: (runEl?.value || '').trim(), equipmentId: runEl?.dataset.equipmentId || '' };
  const trs = [...document.querySelectorAll('#tr-meas-body tr[data-row-idx]')];
  const rows = trs.map(tr => {
    const el = tr.querySelector('.tr-inst-row');
    return { parameter: (tr.querySelector('.tr-param')?.value || '').trim(), parameterId: tr.dataset.paramId || '',
             instrument: (el?.value || '').trim(), equipmentId: el?.dataset.equipmentId || '', alsoUsed: _trAlsoUsed(tr) };
  });
  const bad = _trUnfitInstruments(rows, run);
  // Fit today but the report's date falls in a failed-calibration window: those readings save in doubt (dogfood 17 Dec,
  // round 10: Dan back-dated pulls to 20 Nov on a viscometer that failed on 30 Nov, and nothing said so until Stability).
  const tDate = (document.getElementById('tr-date')?.value || '').trim();
  if (tDate && typeof eqCalWindows === 'function' && typeof _eqCalWindowTests === 'function' && (typeof eqCalOn !== 'function' || eqCalOn())) {
    const list = (db.equipment || []), today = typeof flTodayIso === 'function' ? flTodayIso() : undefined;
    const draft = { id: '__draft', testDate: tDate, createdAt: new Date().toISOString(), instrument: run.instrument, equipmentId: run.equipmentId };
    rows.forEach(m => {
      if (!m.parameter) return;
      const r = _trMeasInstrument(m, run);
      const nm = String(r.name || '').trim().toLowerCase();
      const eq = (r.equipmentId && list.find(e => e && e.id === r.equipmentId)) || (nm && list.find(e => e && (e.name || '').trim().toLowerCase() === nm));
      if (!eq || eq._trashed) return;
      const w = eqCalWindows(eq, today).filter(x => !x.review).find(x => _eqCalWindowTests(x, [{ ...draft, measurements: [m] }]).length);
      if (!w) return;
      let hit = bad.find(x => x.eq.id === eq.id);
      if (!hit) { hit = { eq, reason: `${w.kind === 'adjusted' ? 'was found out of tolerance' : 'failed calibration'} on ${w.at}, so readings dated ${tDate} save in doubt`, params: [] }; bad.push(hit); }
      if (!hit.params.includes(m.parameter)) hit.params.push(m.parameter);
    });
  }
  const badIds = new Set(bad.map(b => b.eq.id));
  trs.forEach((tr, i) => {   // the row's own Instrument cell, amber
    const el = tr.querySelector('.tr-inst-row');
    if (!el) return;
    const one = _trUnfitInstruments([rows[i]], run)[0] || bad.find(b => rows[i].parameter && b.params.includes(rows[i].parameter));
    el.style.borderColor = one && badIds.has(one.eq.id) ? 'var(--dk-amber-fg, #b45309)' : '';
  });
  host.style.display = bad.length ? '' : 'none';
  host.innerHTML = bad.map(b =>
    `<div><span class="fl-warn" aria-hidden="true"></span> <strong translate="no">${esc(b.eq.name || b.eq.uid || 'Instrument')}</strong>` +
    `${b.eq.uid ? ` <span translate="no" style="font-family:ui-monospace,Menlo,monospace;font-size:11px">${esc(b.eq.uid)}</span>` : ''} ` +
    `${esc(b.reason)}${b.params.length ? `. Used here for ${esc(b.params.join(', '))}` : ''}.</div>`).join('');
}
let _trInstWarnTimer = 0;
function _trInstWarnSoon() { clearTimeout(_trInstWarnTimer); _trInstWarnTimer = setTimeout(_trInstWarnRefresh, 60); }

// Linked-record chip under the run-default instrument field. Makes it obvious
// whether the typed name actually resolved to an Equipment record — and shows
// that record's SERVICE STATUS, because recording data against out-of-service
// gear is exactly what a reviewer flags. (Enforcing that is the reserved Team
// slice `equipment.calibrationOps`; here we only surface it.)
function _trInstChipRefresh() {
  const host = document.getElementById('tr-inst-chip');
  const inp = document.getElementById('tr-inst');
  if (!host || !inp) return;
  const eid = inp.dataset.equipmentId || '';
  const eq = (eid && typeof getEquipment === 'function') ? getEquipment(eid) : null;
  if (!eq) {
    const tr = (eid && typeof flTrashEntryFor === 'function') ? flTrashEntryFor('equipment', eid) : null;
    if (tr) {   // linked record is in Trash (35w): saving keeps the link
      host.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.693947e7e3", { defaultValue: "<span style=\"font-size:11px;color:var(--text-muted)\">🔗 Linked to <strong style=\"font-family:ui-monospace,Menlo,monospace\">{{p0}}</strong> {{p1}} (in Trash). Saving keeps the link; restore it from Trash to reconnect.</span>", p0: esc(tr.item.uid || ''), p1: esc(tr.item.name || '') }) : (`<span style="font-size:11px;color:var(--text-muted)">🔗 Linked to <strong style="font-family:ui-monospace,Menlo,monospace">${esc(tr.item.uid || '')}</strong> ${esc(tr.item.name || '')} (in Trash). Saving keeps the link; restore it from Trash to reconnect.</span>`));
      return;
    }
    host.innerHTML = inp.value.trim()
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.e9a7883668", { defaultValue: "<span style=\"font-size:11px;color:var(--text-muted)\">Free text — not linked to an Equipment record.</span>" }) : ('<span style="font-size:11px;color:var(--text-muted)">Free text — not linked to an Equipment record.</span>')) : '';
    return;
  }
  const st = eq.status || '';
  const stStyle = (typeof _EQUIP_STATUS_STYLE !== 'undefined' && _EQUIP_STATUS_STYLE[st]) || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.197da69a27", { defaultValue: "background:var(--dk-raised, #f1f5f9);color:var(--dk-muted, #64748b)" }) : ('background:var(--dk-raised, #f1f5f9);color:var(--dk-muted, #64748b)'));
  const notReady = st && st !== 'In service';
  host.innerHTML = `<span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;color:var(--text-muted)">
      <span title="Linked to an Equipment record">🔗 <strong style="color:var(--text);font-family:ui-monospace,Menlo,monospace;font-size:11px">${esc(eq.uid || '')}</strong> ${esc(eq.name || '')}</span>
      ${st ? `<span class="badge" style="${stStyle};font-size:10px">${esc(st)}</span>` : ''}
      ${notReady ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.91db636dbf", { defaultValue: "<span style=\"color:var(--dk-amber-fg, #b45309)\" title=\"This instrument is not marked In service\">⚠ not in service</span>" }) : (`<span style="color:var(--dk-amber-fg, #b45309)" title="This instrument is not marked In service">⚠ not in service</span>`)) : ''}
    </span>`;
}

// Show/hide a measurement row's ↺ affordance — it only makes sense when the row
// actually carries an override.
function _trInstRowSync(inp) {
  const btn = (inp && inp.parentElement) ? inp.parentElement.querySelector('.tr-inst-reset') : null;
  if (btn) btn.style.display = (inp.value || '').trim() ? 'inline-flex' : 'none';
}

// "Regret" an instrument override: clear it so the row goes back to INHERITING
// (Test Method → report-level default). Blanking the field already did this, but
// undiscoverably — after picking from the library the link lives in a data-
// attribute the user can't see, so there was no visible way back.
function trResetMeasInstrument(inputId) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  inp.value = '';
  inp.dataset.equipmentId = '';
  if (typeof _eqPickerLink === 'function') _eqPickerLink(inp);   // drops the link highlight too
  _trInstRowSync(inp);
  inp.focus();
}

// Distinct instruments actually used across a report's measurements, in first
// -seen order → [{ name, equipmentId }]. Powers the report-level roll-up.
function _trInstrumentsUsed(t) {
  const out = [], seen = new Set();
  (t && t.measurements || []).flatMap(m => [_trMeasInstrument(m, t), ...((m && m.alsoUsed) || [])]).forEach(r => {
    if (!r.name && !r.equipmentId) return;
    // Normalize BEFORE dedup: the same instrument can arrive both with an id
    // (derived from a Test Method) and without one (a legacy free-text run
    // default). Keying on id-or-name would then list it twice, so resolve the
    // name to a record first and let both collapse onto the same key.
    let eid = r.equipmentId || '';
    if (!eid && r.name && typeof db !== 'undefined' && Array.isArray(db.equipment)) {
      const nm = r.name.trim().toLowerCase();
      const hit = db.equipment.find(e => e && (e.name || '').trim().toLowerCase() === nm);
      if (hit) eid = hit.id;
    }
    const key = eid || (r.name || '').trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key); out.push({ name: r.name, equipmentId: eid });
  });
  return out;
}

// Returns { spec, source } where source is
// 'override' | 'template' | 'parameter' | 'none' — see the precedence list above.
// Adding this resolver is Phase A of "spec lives on the template, not the
// measurement" — gives us one choke point so the rest of the codebase
// stops reading `m.acceptanceCriteria` directly. Existing per-measurement
// specs keep working unchanged (they classify as 'override'), so this
// is a forward-compat addition with zero behavior change until templates
// start carrying acceptanceCriteria of their own (Phase B).
function _resolveSpec(measurement, templateId) {
  if (!measurement) return { spec: null, source: 'none' };
  if (measurement.acceptanceCriteria) {
    return { spec: measurement.acceptanceCriteria, source: 'override' };
  }
  // Template spec is the test's contextual acceptance. Match the panel
  // parameter by stable parameterId first (rename-proof), then by name for
  // legacy rows that pre-date the Test Methods library.
  if (templateId) {
    const tmpl = _trTemplateById(templateId);
    const pid = measurement.parameterId || '';
    const paramName = (measurement.parameter || '').trim();
    // A dangling id (method purged) must not block the by-name match; one in
    // Trash still matches by id (35x).
    const pidLive = !!(pid && _trMethodById(pid));
    const param = (tmpl?.parameters || []).find(p =>
      (pidLive && p.parameterId === pid) ||
      (!pidLive && ((p.parameter || p.name) || '').trim() === paramName)
    );
    if (param?.acceptanceCriteria) {
      return { spec: param.acceptanceCriteria, source: 'template' };
    }
  }
  // No panel context (or panel had no spec): fall back to the shared Test
  // Method's default acceptance, resolved by the measurement's parameterId.
  if (measurement.parameterId) {
    const lib = _trMethodById(measurement.parameterId);   // live, or in Trash (35x)
    if (lib?.acceptanceCriteria) {
      return { spec: lib.acceptanceCriteria, source: 'parameter' };
    }
  }
  // No spec anywhere: a text result that is itself a verdict (Pass / Fail) is judged as written.
  const self = _catSelfVerdictSpec(measurement);
  if (self) return { spec: self, source: 'result' };
  return { spec: null, source: 'none' };
}

// Template completeness — given a test + its templateId, returns
// { missingRequired: [paramName...], underReplicated: [{ param, expected, actual }...] }
// based on the template's `required` and `minReps` fields. Used by:
//   - _testRollupStatus to flag a test as 'incomplete' (alongside
//     pass / fail / untested / no-criteria)
//   - The test-save confirmation dialog to warn the user before they
//     submit an incomplete test
// Returns { missingRequired: [], underReplicated: [] } when no template
// or no completeness fields are set — backward compat with templates
// that pre-date this feature.
// True when a report has rows and none of them is one of the panel's parameters (by id, else by name).
function _trPanelUnused(measurements, tmpl) {
  const ms = (measurements || []).filter(m => m && (m.parameterId || String(m.parameter || '').trim()));
  if (!ms.length || !tmpl || !Array.isArray(tmpl.parameters) || !tmpl.parameters.length) return false;
  const ids = new Set(), names = new Set();
  tmpl.parameters.forEach(p => { if (!p) return; if (p.parameterId) ids.add(p.parameterId); const n = String(p.parameter || p.name || '').trim().toLowerCase(); if (n) names.add(n); });
  return !ms.some(m => (m.parameterId && ids.has(m.parameterId)) || names.has(String(m.parameter || '').trim().toLowerCase()));
}
function _resolveCompleteness(test, templateId) {
  const out = { missingRequired: [], underReplicated: [] };
  if (!test || !templateId) return out;
  const tmpl = _trTemplateById(templateId);
  if (!tmpl?.parameters?.length) return out;
  // Key measurements by the panel parameter they satisfy. Prefer the stable
  // parameterId (rename-proof); fall back to the trimmed name for legacy
  // rows that predate the Test Methods library.
  const measurementsByParam = new Map();
  (test.measurements || []).forEach(m => {
    const key = m.parameterId || (m.parameter || '').trim();
    if (!key) return;
    if (!measurementsByParam.has(key)) measurementsByParam.set(key, []);
    measurementsByParam.get(key).push(m);
  });
  tmpl.parameters.forEach(p => {
    const name = (p.parameter || p.name || '').trim();
    if (!name && !p.parameterId) return;
    const key = p.parameterId || name;
    const meas = measurementsByParam.get(key) || [];
    // "Missing" = required but no measurement OR the measurement has
    // no value entered (a row with the param name but blank value
    // counts as missing — the row exists as scaffolding but no data
    // was recorded).
    const hasAnyValue = meas.some(m => {
      if (m.value !== undefined && String(m.value).trim() !== '') return true;
      if (Array.isArray(m.points) && m.points.length) return true;
      if (Array.isArray(m.bins)   && m.bins.length)   return true;
      return false;
    });
    // A retest of out-of-spec values (retestOf) answers for what it repeats; the rest stand on the report it retests.
    if (p.required && !hasAnyValue && !(test.retestOf && !meas.length)) {
      out.missingRequired.push(name);
    }
    // Under-replicated check only counts measurements WITH values
    if (p.minReps && p.minReps > 1) {
      const filledCount = meas.filter(m => m.value !== undefined && String(m.value).trim() !== '').length;
      if (filledCount > 0 && filledCount < p.minReps) {
        out.underReplicated.push({ param: name, expected: p.minReps, actual: filledCount });
      }
    }
  });
  return out;
}

// Round-trip a stored acceptance-criteria object back to the editor
// string form, so editing an existing record shows the original text.
function _formatSpec(crit, type) {
  if (!crit) return '';
  if (type === 'scalar') {
    if (crit.target != null) return `=${crit.target}`;
    if (crit.min != null && crit.max != null) return `${crit.min}..${crit.max}`;
    if (crit.min != null) return `>=${crit.min}`;
    if (crit.max != null) return `<=${crit.max}`;
    return '';
  }
  if (type === 'ordinal') {
    // Round-trips only when the spec stores its label. A legacy minRank-only
    // record needs the scale to resolve, which this signature doesn't carry —
    // callers that have one use _ordinalMinLabel() directly.
    return crit.minValue != null ? `>=${crit.minValue}` : '';
  }
  if (type === 'categorical') {
    return crit.requiredValue ? `=${crit.requiredValue}` : '';
  }
  if (type === 'time_series' || type === 'distribution') {
    const pre = (type === 'distribution' && crit.stat) ? crit.stat + ' ' : '';
    if (crit.min != null && crit.max != null) return pre + (crit.min === crit.max ? `=${crit.min}` : `${crit.min}..${crit.max}`);
    if (crit.min != null) return `${pre}>=${crit.min}`;
    if (crit.max != null) return `${pre}<=${crit.max}`;
    return '';
  }
  return '';
}

// The one value a curve / distribution is judged on (12y): a curve's final
// point; a distribution's statistic named by its spec (crit.stat), D50 when
// unnamed. NaN when it has no such value (no points; no such bin).
function _measJudgedValue(m, crit) {
  const type = _measType(m);
  if (type === 'time_series') return flMeasNum(m, { ts: 'final' }).value;
  if (type === 'distribution') return flMeasNum(m, { dist: (crit && crit.stat) || 'D50' }).value;
  return flMeasNum(m).value;
}

// A measurement's result as plain text, for exports, tables and reports (13p):
// a scalar / grade / text as recorded; a curve as its final point and a
// distribution at the statistic its spec names (D90), else D50, with that label
// — "34.2 (final)", "31 (D90)"; a distribution without the bin lists its bins.
// m.value of a curve or distribution is a count ("12 points", "8 bins"), which
// several exports and tables printed as the result.
function _measResultText(m, templateId) {
  if (!m) return '';
  const type = _measType(m);
  if (type === 'time_series' || type === 'distribution') {
    const spec = (typeof _resolveSpec === 'function') ? _resolveSpec(m, templateId).spec : (m.acceptanceCriteria || null);
    const v = _measJudgedValue(m, spec);
    const lbl = type === 'time_series' ? 'final' : String((spec && spec.stat) || 'D50');
    if (Number.isFinite(v)) return `${+v.toPrecision(6)} (${lbl})`;
    if (type === 'distribution' && Array.isArray(m.bins) && m.bins.length)
      return m.bins.map(b => `${b.label == null ? '' : b.label} ${b.value == null ? '' : b.value}`).join(' · ');
    return '';
  }
  return m.value == null ? '' : String(m.value);
}

// Pass / fail evaluation for one measurement. Returns:
//   'pass'           — value within spec
//   'fail'           — value outside spec
//   'no-criteria'    — no acceptance criteria attached
//   'untested'       — value missing / unparseable
function _evalPassFail(m, templateId) {
  // Resolve spec via the resolver (measurement override → template
  // inheritance → none). Callers that have the parent test in scope
  // should pass `t.templateId` so template-level specs apply. When
  // omitted, falls back to the measurement's own acceptanceCriteria
  // only (= pre-Phase-A behavior).
  const type = _measType(m);
  const crit = _resolveSpec(m, templateId).spec;
  if (!crit) return 'no-criteria';
  if (type === 'scalar') {
    const raw = (m?.value ?? '').toString().trim();
    if (!raw) return 'untested';
    const v = parseFloat(raw);
    if (!isFinite(v)) return 'untested';
    if (crit.target != null && v !== crit.target) return 'fail';
    if (crit.min != null && v < crit.min) return 'fail';
    if (crit.max != null && v > crit.max) return 'fail';
    return 'pass';
  }
  if (type === 'ordinal') {
    const raw = (m?.value ?? '').toString().trim();
    if (!raw) return 'untested';
    const scale = Array.isArray(m.scale) ? m.scale : [];
    // Case-insensitive, as flMeasNum places a grade (13r): "hb" was judged untested but plotted at HB.
    const idx = scale.map(g => String(g).trim().toUpperCase()).indexOf(raw.toUpperCase());
    if (idx < 0) return 'untested';
    // Resolve the floor against THIS measurement's scale, not a frozen index.
    const minRank = _ordinalMinRank(crit, scale);
    if (minRank == null) return 'no-criteria';
    return idx >= minRank ? 'pass' : 'fail';
  }
  if (type === 'categorical') {
    const raw = (m?.value ?? '').toString().trim();
    if (!raw) return 'untested';
    if (!crit.requiredValue) return 'no-criteria';
    return _catPasses(crit.requiredValue, raw) ? 'pass' : 'fail';
  }
  if (type === 'time_series' || type === 'distribution') {
    // One representative value against the range (12y): a curve's FINAL point,
    // a distribution's named statistic (D50 unless the spec says D90 / D10).
    const has = type === 'time_series' ? (Array.isArray(m.points) && m.points.length) : (Array.isArray(m.bins) && m.bins.length);
    if (!has) return 'untested';
    const v = _measJudgedValue(m, crit);
    if (!isFinite(v)) return 'untested';
    if (crit.min != null && v < crit.min) return 'fail';
    if (crit.max != null && v > crit.max) return 'fail';
    return 'pass';
  }
  return 'no-criteria';
}

// Parse the textarea content for a time_series measurement. Accepts two
// columns (t, value) separated by comma, tab, whitespace, or '='. Empty
// lines and lines beginning with '#' are skipped.
function _parseTimeSeriesText(text) {
  const points = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/[\s,\t=]+/).filter(Boolean);
    if (parts.length < 2) continue;
    const t = parseFloat(parts[0]);
    const v = parseFloat(parts[1]);
    if (!isFinite(t) || !isFinite(v)) continue;
    points.push({ t, value: v });
  }
  return points;
}

// Parse the textarea content for a distribution measurement. Accepts
// "label = value" or "label : value" or "label  value" per line.
function _parseDistributionText(text) {
  const bins = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(\S.*?)[\s:=,]+(-?\d*\.?\d+)\s*$/);
    if (!m) continue;
    bins.push({ label: m[1].trim(), value: parseFloat(m[2]) });
  }
  return bins;
}

// Round-trip time_series points back to textarea form.
function _formatTimeSeriesText(points) {
  if (!Array.isArray(points)) return '';
  return points.map(p => `${p.t}, ${p.value}`).join('\n');
}

function _formatDistributionText(bins) {
  if (!Array.isArray(bins)) return '';
  return bins.map(b => `${b.label} = ${b.value}`).join('\n');
}

// ── Time-series POINT replicates (Reading B) ─────────────────────────────────
// Data model (decided): a time series stays a flat `points: [{t, value}]` list;
// any timestamp appearing 2+ times IS a set of replicate readings for that t.
// Aggregation is DERIVED here on read — never stored — so every existing series
// (and every reader of raw `points`) is unaffected. See
// docs/TIMESERIES_POINT_REPLICATES_PLAN.md.
//
// Returns one entry per distinct t, sorted by t:
//   { t, n, mean, sd, min, max, values:[…] }   (sd = sample stdev; 0 when n<2)
// A series with no duplicate t aggregates to itself — a strict no-op.
function _tsAggregateByT(points) {
  const groups = new Map();
  for (const p of (Array.isArray(points) ? points : [])) {
    const t = parseFloat(p && (p.t ?? p.x));
    const v = parseFloat(p && (p.value ?? p.y));
    if (!isFinite(t) || !isFinite(v)) continue;
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(v);
  }
  const out = [];
  [...groups.keys()].sort((a, b) => a - b).forEach(t => {
    const vals = groups.get(t);
    const n = vals.length;
    const mean = vals.reduce((a, b) => a + b, 0) / n;
    const sd = n >= 2 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
    out.push({ t, n, mean, sd, min: Math.min(...vals), max: Math.max(...vals), values: vals.slice() });
  });
  return out;
}

// True when at least one timestamp carries 2+ readings — i.e. this run has
// point-level replicates. Cheap gate for chart error bars / UI chips / MCP flag.
function _tsHasPointReplicates(points) {
  return _tsAggregateByT(points).some(g => g.n >= 2);
}

// Summary line for the time-series editor: how many distinct timestamps, and how
// many are replicated. '' when there's nothing to say (no points).
function _tsReplicatePreviewText(points) {
  const agg = _tsAggregateByT(points);
  if (!agg.length) return '';
  const reps = agg.filter(g => g.n >= 2).length;
  const base = `${agg.length} timestamp${agg.length === 1 ? '' : 's'}`;
  return reps
    ? `${base} · ${reps} replicated (averaged to mean ± SD)`
    : `${base} · no replicates`;
}

// Live-update the preview line under a time-series textarea as the user types.
function _tsReplicatePreview(textarea) {
  const sub = textarea && textarea.closest('td');
  const el = sub && sub.querySelector('.ts-rep-preview');
  if (el && typeof _parseTimeSeriesText === 'function') el.textContent = _tsReplicatePreviewText(_parseTimeSeriesText(textarea.value));
}

// Detail-view rendering of a measurement's value, branching on type.
// For time_series → inline chart + summary; distribution → bin table;
// scalar / ordinal / categorical → plain text.
function _measValueDetailHtml(m, type, canvasId) {
  if (type === 'time_series') {
    const points = Array.isArray(m.points) ? m.points : [];
    if (!points.length) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const ts = points.map(p => parseFloat(p.t)).filter(isFinite);
    const vs = points.map(p => parseFloat(p.value)).filter(isFinite);
    const summary = ts.length
      ? `<div style="font-size:11px;color:var(--text-muted);margin-bottom:4px">${points.length} pts · t∈[${Math.min(...ts)}..${Math.max(...ts)}] · y∈[${Math.min(...vs).toFixed(2)}..${Math.max(...vs).toFixed(2)}]</div>`
      : '';
    return `${summary}<canvas id="${canvasId}" data-chart-type="ts" width="200" height="80" style="max-width:240px;display:block"></canvas>`;
  }
  if (type === 'distribution') {
    const bins = Array.isArray(m.bins) ? m.bins : [];
    if (!bins.length) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    return `<table style="font-size:12px;border-collapse:collapse">
      <tbody>
        ${bins.map(b => `<tr><td style="padding:1px 8px 1px 0;color:var(--text-muted)">${esc(b.label)}</td><td style="padding:1px 0;font-weight:600;font-family:monospace">${esc(String(b.value))}</td></tr>`).join('')}
      </tbody>
    </table>`;
  }
  return esc(m.value || '—');
}

// After renderTestDetail mounts the DOM, find every <canvas data-chart-type>
// and instantiate Chart.js inline plots. Called via requestAnimationFrame.
function _mountTestCharts(test) {
  if (typeof Chart === 'undefined') return;
  (test.measurements || []).forEach((m, i) => {
    if (_measType(m) !== 'time_series') return;
    const canvas = document.getElementById(`tsplot-${test.id}-${i}`);
    if (!canvas) return;
    const points = Array.isArray(m.points) ? m.points : [];
    if (!points.length) return;
    // Point replicates (Reading B): when any timestamp has 2+ readings, plot the
    // per-t MEAN with ±SD error-bar whiskers instead of the raw scatter, so a
    // replicated run reads as a precision curve. No-op for a plain series.
    const agg = (typeof _tsAggregateByT === 'function') ? _tsAggregateByT(points) : null;
    const replicated = !!agg && agg.some(g => g.n >= 2);
    try {
      if (replicated) {
        const sds = agg.map(g => g.sd);
        const ns  = agg.map(g => g.n);
        const errBarPlugin = {
          id: 'tsErrBars',
          afterDatasetsDraw(chart) {
            const { ctx } = chart; const meta = chart.getDatasetMeta(0); const ys = chart.scales.y;
            ctx.save(); ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 1;
            agg.forEach((g, k) => {
              if (!(g.sd > 0)) return;
              const pt = meta.data[k]; if (!pt) return;
              const x = pt.x, yTop = ys.getPixelForValue(g.mean + g.sd), yBot = ys.getPixelForValue(g.mean - g.sd);
              ctx.beginPath(); ctx.moveTo(x, yTop); ctx.lineTo(x, yBot);
              ctx.moveTo(x - 2.5, yTop); ctx.lineTo(x + 2.5, yTop);   // top cap
              ctx.moveTo(x - 2.5, yBot); ctx.lineTo(x + 2.5, yBot);   // bottom cap
              ctx.stroke();
            });
            ctx.restore();
          },
        };
        new Chart(canvas.getContext('2d'), {
          type: 'line',
          data: {
            labels: agg.map(g => g.t),
            datasets: [{
              data: agg.map(g => g.mean),
              borderColor: '#2563eb', backgroundColor: 'rgba(37,99,235,0.1)',
              borderWidth: 1.5, pointRadius: 2, tension: 0.2,
            }],
          },
          options: {
            responsive: false,
            plugins: {
              legend: { display: false },
              tooltip: { callbacks: {
                label: (c) => {
                  const k = c.dataIndex;
                  return ns[k] >= 2 ? `mean ${_fmtPerfValue ? _fmtPerfValue(agg[k].mean) : agg[k].mean} ± ${_fmtPerfValue ? _fmtPerfValue(sds[k]) : sds[k]} (n=${ns[k]})`
                                    : String(agg[k].mean);
                },
              } },
            },
            scales: { x: { display: false, grid: { display: false } }, y: { display: false, grid: { display: false } } },
          },
          plugins: [errBarPlugin],
        });
      } else {
        new Chart(canvas.getContext('2d'), {
          type: 'line',
          data: {
            labels: points.map(p => p.t),
            datasets: [{
              data: points.map(p => p.value),
              borderColor: '#2563eb', backgroundColor: 'rgba(37,99,235,0.1)',
              borderWidth: 1.5, pointRadius: 2, tension: 0.2,
            }],
          },
          options: {
            responsive: false,
            plugins: { legend: { display: false } },
            scales: { x: { display: false, grid: { display: false } }, y: { display: false, grid: { display: false } } },
          },
        });
      }
    } catch {}
  });
}

// Replicate rollup: when 2+ scalar measurements share the same parameter +
// method + unit, compute mean ± stdev across their replicate values.
// Returns a Map keyed by parameter, value = { count, mean, stdev, unit }.
// A plain number reading for a report's own bar chart: a scalar with a value.
// A time series is valueType 'Numerical' too, but its m.value is "12 points"
// — this chart drew it as 12 (12v).
function _trIsPlainNumber(m) {
  return !!m && m.valueType !== 'Categorical' && _measType(m) === 'scalar' && m.value !== '' && Number.isFinite(parseFloat(m.value));
}

// Replicates are readings under the SAME run condition (13r): a report whose
// rows carry their own conditions (25 °C and 40 °C pulls pasted into one
// report) pooled them. The key carries the condition; the shown name says it.
function _repCondKey(m) { return (typeof _resultCondKey === 'function') ? _resultCondKey(m) : ''; }
function _repName(m) { const c = _repCondKey(m); return (m.parameter || '') + (c ? ' · ' + (typeof flCondKeyLabel === 'function' ? flCondKeyLabel(c) : c) : ''); }

function _measReplicateRollup(measurements) {
  const groups = new Map();
  for (const m of (measurements || [])) {
    if (_measType(m) !== 'scalar') continue;
    const v = parseFloat(m.value);
    if (!isFinite(v)) continue;
    const key = `${m.parameter || ''}|${m.method || ''}|${m.unit || ''}|${_repCondKey(m)}`;
    if (!groups.has(key)) groups.set(key, { parameter: _repName(m), method: m.method, unit: m.unit, values: [] });
    groups.get(key).values.push(v);
  }
  const out = new Map();
  for (const [k, g] of groups) {
    if (g.values.length < 2) continue;
    const n = g.values.length;
    const mean = g.values.reduce((a, b) => a + b, 0) / n;
    const variance = g.values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1);
    const stdev = Math.sqrt(variance);
    out.set(k, { parameter: g.parameter, method: g.method, unit: g.unit, n, mean, stdev });
  }
  return out;
}

// Ordinal replicate rollup — the ordinal analogue of _measReplicateRollup.
// Mean ± stdev is meaningless on an ordered-category scale (there's no metric
// distance between HB and F), so for 2+ ordinal measurements sharing the same
// parameter + method + scale we summarise the distribution's SHAPE instead:
//   mode      — the consensus grade (most-frequent; all-distinct → the median)
//   median    — middle grade by rank (lower median for even n, so it lands on a
//               real grade rather than between two)
//   min–max   — the observed spread of grades
//   agreement — % of readings equal to the mode
// Ranks are resolved against each measurement's OWN scale (same as _evalPassFail),
// so a reordered scale can't silently shift the summary. Keyed by
// parameter|method|scaleKey.
function _measOrdinalReplicateRollup(measurements) {
  const groups = new Map();
  for (const m of (measurements || [])) {
    if (_measType(m) !== 'ordinal') continue;
    const scale = Array.isArray(m.scale) ? m.scale : null;
    if (!scale) continue;
    // Case-insensitive, as flMeasNum reads a grade ("hb" is HB).
    const idx = scale.map(g => String(g).trim().toUpperCase()).indexOf(String(m.value ?? '').trim().toUpperCase());
    if (idx < 0) continue;   // blank / off-scale reading — not counted
    const key = `${m.parameter || ''}|${m.method || ''}|${m.scaleKey || scale.join(',')}|${_repCondKey(m)}`;
    if (!groups.has(key)) groups.set(key, { parameter: _repName(m), method: m.method, scale, ranks: [] });
    groups.get(key).ranks.push(idx);
  }
  const out = new Map();
  for (const [k, g] of groups) {
    if (g.ranks.length < 2) continue;
    const ranks = g.ranks.slice().sort((a, b) => a - b);
    const n = ranks.length;
    const median = ranks[Math.floor((n - 1) / 2)];   // lower median → a real grade
    // Mode: highest-frequency rank. Tie → the tied rank nearest the median, so
    // the consensus reads sensibly. No repeat (all distinct) → fall back to median.
    const freq = new Map();
    ranks.forEach(r => freq.set(r, (freq.get(r) || 0) + 1));
    let maxCount = 0; freq.forEach(c => { if (c > maxCount) maxCount = c; });
    let mode;
    if (maxCount <= 1) {
      mode = median;
    } else {
      const cands = [...freq.entries()].filter(([, c]) => c === maxCount).map(([r]) => r);
      mode = cands.reduce((best, r) => (Math.abs(r - median) < Math.abs(best - median) ? r : best), cands[0]);
    }
    const min = ranks[0], max = ranks[n - 1];
    out.set(k, {
      parameter: g.parameter, method: g.method, n,
      modeLabel: g.scale[mode], medianLabel: g.scale[median],
      minLabel: g.scale[min], maxLabel: g.scale[max],
      spread: max - min, agreement: 100 * maxCount / n,
    });
  }
  return out;
}

// Categorical replicate rollup — for 2+ categorical measurements (Pass/Fail,
// Gel/Clear…) sharing the same parameter + method. Categories are unordered, so
// neither a mean nor a median/range applies; the useful summary is the MODE
// (most-frequent verdict), the AGREEMENT (% of readings equal to it), and a full
// BREAKDOWN of the vote ("Pass 2 · Fail 1"). Values are grouped case-insensitively
// (matching _evalPassFail) but displayed in their first-seen casing. Keyed by
// parameter|method|run condition.
// templateId (optional): so a panel spec judges each value — a top tie goes
// to a FAILING value (13r, the app's rule for several text readings), else the
// first by count and name. It read "mixed".
function _measCategoricalReplicateRollup(measurements, templateId) {
  const groups = new Map();
  for (const m of (measurements || [])) {
    if (_measType(m) !== 'categorical') continue;
    const raw = String(m.value ?? '').trim();
    if (!raw) continue;   // blank reading — not counted
    const key = `${m.parameter || ''}|${m.method || ''}|${_repCondKey(m)}`;
    if (!groups.has(key)) groups.set(key, { parameter: _repName(m), method: m.method, counts: new Map() });
    const counts = groups.get(key).counts;
    const norm = raw.toLowerCase();
    const e = counts.get(norm) || { label: raw, count: 0, fail: false };
    e.count++;
    if (typeof _evalPassFail === 'function' && _evalPassFail(m, templateId) === 'fail') e.fail = true;
    counts.set(norm, e);
  }
  const out = new Map();
  for (const [k, g] of groups) {
    const entries = [...g.counts.values()];
    const n = entries.reduce((a, e) => a + e.count, 0);
    if (n < 2) continue;
    // Sort by count desc, then label for a stable, order-independent breakdown.
    entries.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    const maxCount = entries[0].count;
    const tied = entries.filter(e => e.count === maxCount);
    out.set(k, {
      parameter: g.parameter, method: g.method, n,
      modeLabel: (tied.find(e => e.fail) || tied[0]).label, tie: tied.length > 1,
      agreement: 100 * maxCount / n,
      breakdown: entries.map(e => `${e.label} ${e.count}`).join(' · '),
    });
  }
  return out;
}

// Series / distribution replicate rollup. A time_series or distribution has no
// metric "mean of the curve", but every analysis surface already reduces one to
// a single representative scalar — a time_series to its FINAL point, a
// distribution to its D50 (see _perfTrendScalar) — so replicate PRECISION for
// these types is the mean ± stdev of that representative across repeat runs.
// This is what makes the Replicate statistics card AGREE with the minReps
// completeness check, which counts a series/distribution row as a filled
// replicate: without this, 3 repeat series would satisfy minReps yet show no
// consensus. Keyed by parameter|method|unit; carries the reduction label
// (final / D50) so the card can say what was pooled.
function _measSeriesReplicateRollup(measurements) {
  const groups = new Map();
  for (const m of (measurements || [])) {
    const type = _measType(m);
    if (type !== 'time_series' && type !== 'distribution') continue;
    const rep = (typeof _perfTrendScalar === 'function') ? _perfTrendScalar(m) : { value: parseFloat(m.value), redLabel: '' };
    const v = rep.value;
    if (!isFinite(v)) continue;   // an empty / unparseable series — not counted
    const key = `${m.parameter || ''}|${m.method || ''}|${m.unit || ''}|${_repCondKey(m)}`;
    if (!groups.has(key)) groups.set(key, {
      parameter: _repName(m), method: m.method, unit: m.unit,
      redLabel: rep.redLabel || (type === 'distribution' ? 'D50' : 'final'), values: [] });
    groups.get(key).values.push(v);
  }
  const out = new Map();
  for (const [k, g] of groups) {
    if (g.values.length < 2) continue;
    const n = g.values.length;
    const mean = g.values.reduce((a, b) => a + b, 0) / n;
    const variance = g.values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1);
    const stdev = Math.sqrt(variance);
    out.set(k, { parameter: g.parameter, method: g.method, unit: g.unit, redLabel: g.redLabel, n, mean, stdev });
  }
  return out;
}

// Render a pass/fail badge for a single measurement.
// `templateId` (optional) — when provided, lets the spec be inherited
// from the test's template if the measurement has no explicit override.
// Without it, falls back to the measurement's own acceptanceCriteria
// only (pre-Phase-A behavior). All callers that have a test in scope
// should pass `t.templateId`.
// Scroll a test report's measurement row into view and flash it — used when
// arriving from a Needs Attention alert about that parameter.
function trFocusMeasurement(param) {
  const want = String(param || '').trim().toLowerCase();
  const tryIt = (n) => {
    const row = [...document.querySelectorAll('tr[data-meas-param]')].find(r => (r.getAttribute('data-meas-param') || '').toLowerCase() === want);
    if (!row) { if (n < 10) setTimeout(() => tryIt(n + 1), 80); return; }
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof flPaintRowFlash === 'function' && typeof FL_RETURN_FLASH !== 'undefined') flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
  };
  tryIt(0);
}

// NEAR A SPEC LIMIT: a passing value within 15% of the spec range from an edge
// (one-sided spec: 15% of the limit's magnitude). One rule for the report's
// Result cell, its header chip, and the Dashboard's "near a spec limit" alert.
const SPEC_NEAR_FRAC = 0.15;
// A one-sided limit is sized by its own value, except a percent floor: "≥ 98.5 %" can only run to 100, so its room
// is 1.5, not 98.5 (replacement-lot sim, 21 Nov: an assay of 99.6 % read "within 1% of lower spec edge").
function specOneSidedRange(limit, isMin, unit) {
  const a = Math.abs(limit);
  return (isMin && /%/.test(String(unit || '')) && limit > 0 && limit < 100) ? Math.min(a, 100 - limit) : a;
}
function specNearEdge(v, spec, unit) {
  v = parseFloat(v);
  if (!spec || !Number.isFinite(v)) return null;
  const min = Number.isFinite(spec.min) ? spec.min : null, max = Number.isFinite(spec.max) ? spec.max : null;
  let side = null, dist = null, frac = null;
  if (min != null && max != null && max > min) {
    const dLo = v - min, dHi = max - v;
    if (dLo < 0 || dHi < 0) return null;                       // out of spec, not "near"
    const range = max - min;
    if (dHi <= dLo) { side = 'upper'; dist = dHi; } else { side = 'lower'; dist = dLo; }
    frac = dist / range;
  } else if (min != null && max != null) {
    return null;                                               // a point spec (min = max): a pass is the value itself
  } else if (max != null) {
    // One limit of 0 ("≤ 0", "≥ 0") has no size to take 15% of: never near (QA sweep, 48z).
    if (v > max || max === 0) return null; side = 'upper'; dist = max - v; frac = dist / Math.abs(max);
  } else if (min != null) {
    if (v < min || min === 0) return null; side = 'lower'; dist = v - min; frac = dist / specOneSidedRange(min, true, unit);
  } else return null;
  // Exactly 15% away is not near, either side (6.775 in 5.5–7.0 was, 5.725 too, by float noise).
  if (!(frac < SPEC_NEAR_FRAC - 1e-9)) return null;
  // twoSided: only then is there a real range to be a share of — a one-sided spec's frac is against a proxy,
  // and "11% of the range away" read as if a range existed (dogfood 25 Dec).
  return { side, dist, frac, limit: side === 'upper' ? max : min, twoSided: min != null && max != null };
}
// Near-limit check for a recorded measurement (scalar, or reduced scalar).
function measNearEdge(m, templateId) {
  if (!m || _evalPassFail(m, templateId) !== 'pass') return null;
  const r = (typeof _resolveSpec === 'function') ? _resolveSpec(m, templateId) : null;
  // The value it was judged on (12y): final point / the spec's statistic.
  return specNearEdge(_measJudgedValue(m, r && r.spec), r && r.spec, m.unit);
}
function specNearTip(ne, unit) {
  const u = unit ? ' ' + unit : '';
  const d = +(+ne.dist).toPrecision(3);
  return `Within spec, but ${d}${u} from the ${ne.side} limit (${ne.limit}${u}) — inside the ${Math.round(SPEC_NEAR_FRAC * 100)}% early-warning margin`;
}

function _passFailBadgeHtml(m, { size = 'sm' } = {}, templateId) {
  const r = _evalPassFail(m, templateId);
  if (r === 'no-criteria') return '';
  const styles = {
    pass:     'background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d)',
    fail:     'background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #b91c1c)',
    untested: 'background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);color:var(--dk-faint, #94a3b8)',
  };
  const labels = { pass: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.a51d97065c", { defaultValue: "✓ Pass" }) : ('✓ Pass')), fail: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.5443043e2f", { defaultValue: "✕ Fail" }) : ('✕ Fail')), untested: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.1a84d31f95", { defaultValue: "— Untested" }) : ('— Untested')) };
  // A pass inside the early-warning margin says so (amber), with the distance.
  const ne = r === 'pass' ? measNearEdge(m, templateId) : null;
  if (ne) return `<span title="${esc(specNearTip(ne, m.unit))}" style="display:inline-flex;align-items:center;padding:1px 8px;border-radius:9999px;font-size:${size==='lg'?'12px':'10.5px'};font-weight:500;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e);white-space:nowrap">✓ Pass · near limit</span>`;
  return `<span style="display:inline-flex;align-items:center;padding:1px 8px;border-radius:9999px;font-size:${size==='lg'?'12px':'10.5px'};font-weight:500;${styles[r]}">${labels[r]}</span>`;
}

// Values of report t that a linked retest (retestOf === t.id) has since read within spec and not in doubt: their keys
// (parameterId, else the trimmed name). Dogfooding 9 Dec: TEST-0288's pH was retested in TEST-0289 and its viscosity in
// TEST-0290, both within spec, yet a second Retest offered pH again and the header still read "Out-of-spec · 1 in doubt".
// A failing report on the sample page gets Retest beside it (DF-1215b L7: it was only on the report's own page), until
// a retest of it is on record.
function _trRowRetestBtn(t) {
  if (!t || typeof _testRollupStatus !== 'function' || _testRollupStatus(t.measurements, t.templateId, t) !== 'fail') return '';
  if ((db.testResults || []).some(x => x && !x._trashed && x.retestOf === t.id)) return '';
  const caps = typeof window !== 'undefined' && Array.isArray(window.flMyCaps) ? window.flMyCaps : null;
  if (caps && !caps.includes('result.enter')) return '';   // a Viewer can't start one (QA 15 Dec)
  return `<button class="btn btn-secondary btn-sm" onclick="duplicateTestResultUI('${escJsAttr(t.id)}',{retest:true})">Retest</button>`;
}
function _trRetestClearedKeys(t) {
  const out = new Set();
  if (!t || !t.id) return out;
  const key = m => m.parameterId || String(m.parameter || '').trim();
  (db.testResults || []).forEach(k => {
    if (!k || k._trashed || k.retestOf !== t.id) return;
    (k.measurements || []).forEach(m => {
      if (!m) return;
      const fail = typeof _evalPassFail === 'function' && _evalPassFail(m, k.templateId) === 'fail';
      let doubt = false;
      try { doubt = typeof flReadingDoubt === 'function' && !!flReadingDoubt(m, k); } catch (_) {}
      const hasValue = m.value != null && String(m.value).trim() !== '';
      if (hasValue && !fail && !doubt) out.add(key(m));
    });
  });
  return out;
}
// Roll up a list of measurements into a single status chip for the
// test-list row. 'fail' wins over 'untested' wins over 'pass'.
// Pill summarising the test's overall pass/fail status across its
// measurements. Returns an empty string when no measurement has any
// acceptance criteria attached (nothing to roll up).
function _passFailRollupChip(measurements, templateId, test, opts) {
  const r = _testRollupStatus(measurements, templateId, test);
  if (r === 'no-criteria') return '';
  const styles = {
    pass:       'background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d)',
    fail:       'background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #b91c1c)',
    untested:   'background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e)',
    incomplete: 'background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e)',
  };
  const labels = { pass: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.3b5cadc8ef", { defaultValue: "✓ All within spec" }) : ('✓ All within spec')), fail: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.a1131fc0f8", { defaultValue: "✕ Out-of-spec" }) : ('✕ Out-of-spec')), untested: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.18d47db5d6", { defaultValue: "⊘ Incomplete" }) : ('⊘ Incomplete')), incomplete: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.18d47db5d6", { defaultValue: "⊘ Incomplete" }) : ('⊘ Incomplete')) };
  // Detail header (opts.nearNote): "All within spec · 1 near a limit".
  let near = 0;
  if (opts && opts.nearNote && r === 'pass') near = (measurements || []).filter(m => measNearEdge(m, templateId)).length;
  // A failing report that is also missing a required parameter says both (49g), as Needs Attention counts it.
  let missing = 0;
  if (r === 'fail' && templateId && test && typeof _resolveCompleteness === 'function') {
    const c = _resolveCompleteness(test, templateId); missing = c.missingRequired.length + c.underReplicated.length;
  }
  // Readings in doubt, counted in the same header (dogfooding 30 Nov: "All within spec · 1 near a limit" over two
  // readings marked In doubt below it).
  let doubt = 0;
  // In every list too, not only the header (28 Dec: the reports list said "All within spec" over a report whose page said 1 in doubt).
  if (test && typeof flReadingDoubt === 'function') doubt = (measurements || []).filter(m => { try { return !!flReadingDoubt(m, test); } catch (_) { return false; } }).length;
  // Every out-of-spec or in-doubt value retested within spec (a failed report only on its own page): say so, not a red alarm. The
  // values themselves stay as read; the retests' links sit just below.
  if (test && !missing && (opts && opts.nearNote ? (r === 'fail' || doubt) : (doubt && r === 'pass')) && typeof _trRetestClearedKeys === 'function') {
    const cleared = _trRetestClearedKeys(test);
    const flagged = (measurements || []).filter(m => { if (!m) return false; let d = false; try { d = typeof flReadingDoubt === 'function' && !!flReadingDoubt(m, test); } catch (_) {} return d || (typeof _evalPassFail === 'function' && _evalPassFail(m, templateId) === 'fail'); });
    if (cleared.size && flagged.length && flagged.every(m => cleared.has(m.parameterId || String(m.parameter || '').trim()))) {
      return `<span style="display:inline-flex;align-items:center;padding:3px 10px;border-radius:9999px;font-size:11.5px;font-weight:500;${styles.pass}">✓ Retested · within spec</span>`;
    }
  }
  const label = labels[r] + (near ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.cfacf2a949", { defaultValue: "· {{p0}} near a limit", p0: near }) : (` · ${near} near a limit`)) : '') + (missing ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.1c60b470d9", { defaultValue: "· incomplete" }) : (` · incomplete`)) : '') + (doubt ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.09c940f4f9", { defaultValue: "· {{p0}} in doubt", p0: doubt }) : (` · ${doubt} in doubt`)) : '');
  const st = (near || (doubt && r === 'pass')) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.0ce7dd26f6", { defaultValue: "background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e)" }) : ('background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e)')) : styles[r];
  const tip = [near ? `${near} passing value${near === 1 ? ' sits' : 's sit'} within the ${Math.round(SPEC_NEAR_FRAC * 100)}% early-warning margin of a spec limit` : '',
    doubt ? `${doubt} reading${doubt === 1 ? '' : 's'} in doubt: taken on an instrument that failed calibration in that window, or was Out of service` : ''].filter(Boolean).join('. ');
  return `<span style="display:inline-flex;align-items:center;padding:3px 10px;border-radius:9999px;font-size:11.5px;font-weight:500;${st}"${tip ? ` title="${esc(tip)}"` : ''}>${label}</span>`;
}

// Why a report is "Incomplete", said on the report itself. The badge alone
// left users guessing (a missing required parameter looked like a replicate
// shortfall). Names each required parameter the panel expects but the report
// never recorded, and each one with fewer replicates than the panel asks for.
// "Retest of TEST-0224" on a retest; "Retested in TEST-0225 (Fail)" on the report it retests.
// What the retest replaced, with its unit, so a reviewer needn't open the first report.
function _trRetestWas(t, of) {
  const key = m => String(m && m.parameter || '').trim().toLowerCase();
  const was = [...new Set((t.measurements || []).map(key))].map(k => (of.measurements || []).find(m => k && key(m) === k && String(m.value ?? '').trim() !== ''))
    .filter(Boolean).map(m => `${esc(m.parameter)} <strong>${esc(String(m.value))}${m.unit ? ' ' + esc(m.unit) : ''}</strong>`);
  return was.length ? ` Was ${was.join(', ')}.` : '';
}
function _trRetestLinksHtml(t) {
  if (!t) return '';
  const link = r => `<a style="cursor:pointer;font-weight:600" onclick="navigate('test-detail','${escJsAttr(r.id)}')">${esc(r.uid || r.reportName || 'a report')}</a>`;
  const verdict = r => { const v = _testRollupStatus(r.measurements, r.templateId, r); return v === 'pass' ? 'within spec' : v === 'fail' ? 'out of spec' : ''; };
  const parts = [];
  const of = t.retestOf ? (db.testResults || []).find(x => x && x.id === t.retestOf) : null;
  if (of) parts.push(`Retest of ${link(of)}: replaces the values it repeats.${_trRetestWas(t, of)}`);
  const kids = (db.testResults || []).filter(x => x && x.retestOf === t.id);
  if (kids.length) parts.push(`Retested in ${kids.map(k => { const v = verdict(k); return link(k) + (v ? ` (${v})` : ''); }).join(', ')}.`);
  // L4: the batch was reworked after this was measured.
  const _b = typeof _flTestBatch === 'function' ? _flTestBatch(t) : null;
  if (_b && typeof flTestBeforeRework === 'function' && flTestBeforeRework(t, _b)) {
    const at = flBatchReworkAt(_b);
    parts.push(`Measured before the ${typeof flBatchReworkWord === 'function' ? flBatchReworkWord(_b) : 'rework addition'} to ${esc(_b.uid || 'its batch')} on ${esc(typeof flLocalDay === 'function' ? flLocalDay(at) : String(at).slice(0, 10))}.`);
  }
  if (!parts.length) return '';
  return `<div class="tr-retest-links" style="margin:12px 16px 0;font-size:12.5px;color:var(--text-muted);line-height:1.6">${parts.join(' ')}</div>`;
}
function _testCompletenessNoticeHtml(t) {
  if (!t || !t.templateId || typeof _resolveCompleteness !== 'function') return '';
  const c = _resolveCompleteness(t, t.templateId);
  const miss = c.missingRequired || [], under = c.underReplicated || [];
  if (!miss.length && !under.length) return '';
  const tmpl = _trTemplateById(t.templateId);
  // Link only a live panel; one in Trash or deleted for good has no page (35z).
  const tmplLive = tmpl && (db.templates || []).some(x => x && x.id === tmpl.id);
  const panel = tmpl && !tmplLive ? `<strong style="font-weight:600">${esc(tmpl.name || tmpl.uid || 'its panel')}</strong>`
    : tmpl
    ? `<a style="color:var(--dk-amber-fg, #92400e);font-weight:600;cursor:pointer;text-decoration:underline" onclick="navigate('template-detail','${escJsAttr(tmpl.id)}')">${esc(tmpl.name || tmpl.uid || 'its panel')}</a>`
    : 'its panel';
  // Two rows: the headline + what to do, then every finding on one line.
  const bits = [];
  if (miss.length) bits.push(`<strong>Not recorded</strong> — required by ${panel}: ${miss.map(n => `<strong>${esc(n)}</strong>`).join(', ')}`);
  if (under.length) bits.push(`<strong>Too few replicates</strong> — ${under.map(u => `<strong>${esc(u.param)}</strong> ${u.actual} of ${u.expected}`).join(', ')}`);
  const what = (miss.length && under.length) ? 'them' : miss.length ? (miss.length === 1 ? 'it' : 'them') : 'the missing replicates';
  return `<div class="tr-completeness-note" style="margin:12px 16px 10px;padding:8px 12px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:8px;font-size:12.5px;color:var(--dk-amber-fg, #78350f);line-height:1.6">
    <div><span class="fl-warn" aria-hidden="true"></span> This report is incomplete. <span style="color:var(--dk-amber-fg, #92400e);opacity:.85">Use <strong>Edit</strong> to add ${what}.</span></div>
    <div>${bits.join('<span style="color:var(--dk-amber-fg, #d97706)"> · </span>')}</div>
  </div>`;
}

// The Material cell of a report on a raw-material lot's QC sample: the ingredient and the lot, each a link, and Hold
// lot beside them while the report is out of spec and the lot is still in use (food QC sim, 26 Nov).
function _trLotHtml(ctx, t) {
  const { lot, ing } = ctx;
  const no = esc(lot.lotNumber || lot.uid || '');
  const ingA = ing ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail','${escJsAttr(ing.id)}')">${esc(ing.name)}</a>` : '—';
  const lotA = ing ? `<a style="color:var(--primary);cursor:pointer" onclick="_dashOpenLot('${escJsAttr(ing.id)}','${escJsAttr(lot.id)}')">lot ${no}</a>` : `lot ${no}`;
  const failed = _testRollupStatus(t.measurements, t.templateId, t) === 'fail';
  const depleted = typeof lotStatus === 'function' && lotStatus(lot, Date.now()).depleted;
  const held = lot.status === 'hold';
  const canHold = failed && !held && !depleted && typeof holdLotUI === 'function' && typeof _inventoryFeatureOn === 'function' && _inventoryFeatureOn();
  return `${ingA} · ${lotA}${held ? ' <span class="badge badge-amber">On hold</span>' : ''}${canHold
    ? ` <button type="button" class="btn btn-secondary btn-sm" style="margin-left:4px" onclick="holdLotUI('${escJsAttr(lot.id)}','${escJsAttr(lot.ingredientId || '')}')">Hold lot</button>` : ''}`;
}
function _testRollupStatus(measurements, templateId, test) {
  let hasCriteria = false, hasFail = false, hasUntested = false;
  for (const m of (measurements || [])) {
    // Spec check uses the resolver so template-level specs count too,
    // not just per-measurement overrides.
    if (!_resolveSpec(m, templateId).spec) continue;
    hasCriteria = true;
    const r = _evalPassFail(m, templateId);
    if (r === 'fail') hasFail = true;
    else if (r === 'untested') hasUntested = true;
  }
  // Fail beats everything (data-quality story).
  if (hasCriteria && hasFail) return 'fail';
  // Completeness check (template-driven). 'incomplete' ranks between
  // fail and pass: if a test has all-passing values but is missing a
  // required parameter, we want to surface that — a "Pass" rollup on
  // an incomplete test would silently overlook the gap.
  if (templateId && test) {
    const c = _resolveCompleteness(test, templateId);
    if (c.missingRequired.length || c.underReplicated.length) return 'incomplete';
  }
  if (!hasCriteria) return 'no-criteria';
  if (hasUntested) return 'untested';
  return 'pass';
}

// ---- Test Reports list-shell state ----
// Default to Group view — tests naturally cluster by sample (stability
// time points) or by date / lab. Group view makes the list coherent
// instead of a flat scroll. Existing users keep their saved choice.
let _testViewMode       = lsNormalizeViewMode(localStorage.getItem('formlab_test_view_mode'), 'group');
let _testGroupField     = localStorage.getItem('formlab_test_group_field')     || 'passfailLabel';
let _testGroupColumnSort= localStorage.getItem('formlab_test_group_col_sort')  || 'auto';
// Persistent bulk selection — the DOM checkboxes reset on every re-render (view
// switch / filter / sort), so keep the selected ids here and render the
// checkboxes checked from it. Kept in sync via the bulk-select hook, exactly
// like Formulas' _fCompareIds. Table + Cards share the 'all-test-tbody' id, so
// one registration covers both.
let _testSelectedIds = [];
if (typeof registerBulkSelHook === 'function') {
  registerBulkSelHook('all-test-tbody', ids => { _testSelectedIds = ids.slice(); });
}
// After a re-render the checkboxes come back checked from _testSelectedIds, but
// the derived visuals (table row outline, sel-pill count, bulk bar) don't sync
// themselves — do it here. Called at the tail of both render paths.
function _trSyncSel() {
  const tb = document.getElementById('all-test-tbody');
  if (tb && typeof _bulkSyncRowSel === 'function') _bulkSyncRowSel(tb);
  if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar('all-test-tbody');
}
registerViewPrefRehydrator(function () {   // Pro cross-device view-pref sync
  _testViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_test_view_mode'), 'group');
  _testGroupField = localStorage.getItem('formlab_test_group_field') || 'passfailLabel';
  _testGroupColumnSort = localStorage.getItem('formlab_test_group_col_sort') || 'auto';
});
let _testSearchQuery    = '';
let _testFilterRowVisible = false;
const _testFilters = { lab: new Set(), performedBy: new Set(), formulationId: new Set(), passfail: new Set() };

// ---- Dark mode (Test Reports suite) --------------------------------
// The test-workflow trio (Test Reports list, Stability, Test Compare) has its own dark styling
// (body.testing-dark, scoped in CSS by [data-view]). It used to have its own ☾ Dark switch too
// (formlab_test_dark); since 2026-10-09 it follows the app-wide colour mode (Preferences →
// Appearance → Colors, flApplyColorMode in js/utils.js), so the switch is gone.
let _testDarkMode = (typeof flIsDarkTheme === 'function') ? flIsDarkTheme() : false;
(function _applyTestDarkOnLoad() {
  document.body.classList.toggle('testing-dark', _testDarkMode);
})();

function setTestDarkMode(on) {
  _testDarkMode = !!on;
  document.body.classList.toggle('testing-dark', _testDarkMode);
  // Re-render the current view so inline-styled tiles flip flavour.
  if (typeof currentView === 'string') {
    if (currentView === 'testing')      renderTesting();
    else if (currentView === 'test-compare') renderTestCompare();
    else if (currentView === 'stability' && typeof renderStability === 'function') renderStability();
  }
  // If the Stability modal is open, refresh the chart so its scale colours switch.
  if (document.getElementById('stab-chart') && typeof _asmStabilityRefreshChart === 'function') {
    _asmStabilityRefreshChart();
  }
}
if (typeof window !== 'undefined') window.addEventListener('fl-themechange', (e) => setTestDarkMode(!!(e.detail && e.detail.dark)));
const _TEST_GROUP_OPTIONS = [
  { value: 'lab',             label: 'Lab' },
  { value: 'performedBy',     label: 'Performed By' },
  { value: 'sampleName',      label: 'Sample' },
  { value: 'formulationName', label: 'Formula' },
  { value: 'passfailLabel',   label: 'Pass / Fail' },
  { value: 'projectName',     label: 'Project' },
];
const _TEST_FILTER_LS_KEY = 'formlab_test_filter_v1';

(function _loadTestFiltersFromLS() {
  try {
    const raw = localStorage.getItem(_TEST_FILTER_LS_KEY);
    if (!raw) return;
    const s = JSON.parse(raw) || {};
    ['lab','performedBy','formulationId','passfail'].forEach(k => {
      if (Array.isArray(s[k])) _testFilters[k] = new Set(s[k]);
    });
    _testFilterRowVisible = !!s.rowVisible;
  } catch {}
})();

function _persistTestFilters() {
  try {
    localStorage.setItem(_TEST_FILTER_LS_KEY, JSON.stringify({
      lab:           [..._testFilters.lab],
      performedBy:   [..._testFilters.performedBy],
      formulationId: [..._testFilters.formulationId],
      passfail:      [..._testFilters.passfail],
      rowVisible:    _testFilterRowVisible,
    }));
  } catch {}
}

function _testActiveFilterCount() {
  return _testFilters.lab.size + _testFilters.performedBy.size + _testFilters.formulationId.size + _testFilters.passfail.size;
}

function _testChipsHtml(field, values, labelFn) {
  if (!values.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">none</span>`;
  return values.map(v => {
    const on = _testFilters[field].has(v);
    const safe = escJsAttr(v);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="toggleTestFilter('${field}','${safe}')">${esc(labelFn ? labelFn(v) : String(v))}</button>`;
  }).join('');
}

// Groups sit side by side with the label above the chips, as on every other list (Jun, 20 Nov: it was the one
// list with a group per line and the label to the left).
function _testFilterRowHtml() {
  const labs   = [...new Set(db.testResults.map(t => t.lab).filter(Boolean))].sort();
  const peeps  = [...new Set(db.testResults.map(t => t.performedBy).filter(Boolean))].sort();
  const formLabel = id => db.formulations.find(f => f.id === id)?.name || id;
  const formIdsUsed = flSortByLabel([...new Set(db.testResults.map(t => {
    const s = db.samples.find(x => x.id === t.sampleId);
    return s?.formulationId;
  }).filter(Boolean))], formLabel);
  return `<div class="ing-filter-row" id="test-filter-row" style="${_testFilterRowVisible ? '' : 'display:none'}">${flFilterRowCloseHtml('toggleTestFilterRow()')}
    <div class="ing-filter-group"><span class="ing-filter-label">Pass / Fail</span><div class="ing-filter-chips">${_testChipsHtml('passfail', ['pass','fail','incomplete','untested','no-criteria'], v => _passfailLabelOf(v))}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">Lab</span><div class="ing-filter-chips">${_testChipsHtml('lab', labs)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">Performed By</span><div class="ing-filter-chips">${_testChipsHtml('performedBy', peeps)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">Formula</span><div class="ing-filter-chips">${_testChipsHtml('formulationId', formIdsUsed, formLabel)}</div></div>
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearTestFilters()">× Clear all</button></div>
  </div>`;
}

function toggleTestFilterRow() {
  _testFilterRowVisible = !_testFilterRowVisible;
  const row = document.getElementById('test-filter-row');
  if (row) { if (typeof flFilterRowShow === 'function') flFilterRowShow(row, _testFilterRowVisible); else row.style.display = _testFilterRowVisible ? '' : 'none'; }
  _updateTestFilterBadge();
  _persistTestFilters();
}

function toggleTestFilter(field, value) {
  const set = _testFilters[field];
  if (!set) return;
  if (set.has(value)) set.delete(value); else set.add(value);
  const wrap = document.getElementById('test-filter-row');
  if (wrap) wrap.outerHTML = _testFilterRowHtml();
  filterTestResults();
}

function clearTestFilters() {
  Object.values(_testFilters).forEach(s => s.clear());
  const wrap = document.getElementById('test-filter-row');
  if (wrap) wrap.outerHTML = _testFilterRowHtml();
  filterTestResults();
}

function _updateTestFilterBadge() {
  const btn = document.getElementById('test-filter-toggle');
  if (!btn) return;
  _applyFilterToggleVisualState(btn, _testFilterRowVisible, _testActiveFilterCount(), true);
}

function setTestViewMode(mode) {
  const next = (mode === 'cards' || mode === 'group') ? mode : 'table';
  if (next === _testViewMode) return;
  _testViewMode = next;
  saveViewPref('formlab_test_view_mode', next);
  renderTesting();
}
function setTestGroupField(field) {
  _testGroupField = field;
  saveViewPref('formlab_test_group_field', field);
  filterTestResults();
}
function setTestGroupColumnSort(mode) {
  _testGroupColumnSort = mode;
  saveViewPref('formlab_test_group_col_sort', mode);
  filterTestResults();
}

const _PASSFAIL_SORT_ORDER = { fail: 0, incomplete: 1, 'no-criteria': 2, untested: 3, pass: 4 };

function _sortTestResults(list) {
  return sortData(list, 'testing', (t, col) => {
    if (col === 'projectName') return _projectOfRecord(t)?.name || '';
    if (col === 'sampleUid') return db.samples.find(x => x.id === t.sampleId)?.uid || '';
    if (col === 'batchUid') { const s = db.samples.find(x => x.id === t.sampleId); const b = s && s.batchId ? db.batches.find(x => x.id === s.batchId) : null; return b?.uid || ''; }
    if (col === 'formulationName') {
      const s = db.samples.find(x => x.id === t.sampleId);
      return s ? (db.formulations.find(x => x.id === s.formulationId)?.name || '') : '';
    }
    if (col === 'measurementsCount') return (t.measurements||[]).length;
    if (col === 'passfail') return _PASSFAIL_SORT_ORDER[_testRollupStatus(t.measurements, t.templateId, t)] ?? 99;
    return t[col] ?? '';
  });
}

function _testResultsToolbarHtml() {
  const fieldsBtn = `<span class="ing-cols-btn">${(_testViewMode === 'cards' || _testViewMode === 'group')
    ? colsBtn('testing-cards', 'Card fields', true)
    : colsBtn('testing', 'Columns', true)}</span>`;
  return lsListToolbarHtml({
    view: 'testing',
    tableId: 'test-table',
    csvFilename: 'test-results',
    pdfOnclick: 'printTestResultsView()',
    fieldsBtn,
    exportMenu: false,   // CSV/PDF live in the top action bar's Export ▾
    compact: true,
  });
}

// Page title carries the count: "Test Reports (N)" / "(X of Y)" when filtered.
function _updateTestHeaderCount(total, shown) {
  const el = document.getElementById('page-title');
  if (!el) return;
  el.textContent = (shown != null && shown !== total) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.ebb9a4ee8c", { defaultValue: "Test Reports ({{p0}} of {{p1}})", p0: shown, p1: total }) : (`Test Reports (${shown} of ${total})`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.6aab4b0afd", { defaultValue: "Test Reports ({{p0}})", p0: total }) : (`Test Reports (${total})`));
}

// Zebra-band the visible table rows (table mode; skips group-header/empty rows).
function _stripeTestRows() { flStripeRows('#test-table tbody'); }

// In cards/group view the card grid / group board carry id="all-test-tbody" (the
// shared selection region), so the table's tbody can't ALSO use it (duplicate id).
// But the Sort panel reads its column list from this table's <th>s — so instead of
// dropping the whole table (which left "Sort by" empty in cards/group), we always
// render the HEADERS and only render the id'd tbody + rows in table mode.
function _renderTestTableHtml(list, opts) {
  const headOnly = !!(opts && opts.headOnly);
  const thead = `<thead><tr>
        ${bulkCheckboxTh('all-test-tbody')}
        ${thSort('testing','uid','ID')}
        ${thSort('testing','sampleUid','Sample')}
        ${thSort('testing','batchUid','Batch')}
        ${thSort('testing','projectName','Project')}
        ${thSort('testing','reportName','Report Name')}
        ${thSort('testing','formulationName','Formula')}
        ${thSort('testing','testDate','Date')}
        ${thSort('testing','performedBy','Performed By')}
        ${thSort('testing','lab','Lab')}
        ${thSort('testing','instrument','Instrument')}
        ${thSort('testing','measurementsCount','Measurements')}
        ${thSort('testing','passfail','Pass / Fail')}
        <th data-col="expand"></th>
      </tr></thead>`;
  const tbody = headOnly
    ? '<tbody></tbody>'   // no all-test-tbody id (belongs to the card grid/board in these modes)
    : `<tbody id="all-test-tbody" data-fl-multiselect>${renderAllTestRows(list)}</tbody>`;
  return `<div class="table-wrap"><table id="test-table">${thead}${tbody}</table></div>`;
}


// The top-bar "Compare" and "Stability view" buttons operate on the currently
// selected reports when there's a selection (they show a count pill so it's
// clear they correspond to it), and fall back to the full picker when nothing
// is selected.
function testCompareAction() {
  const ids = getBulkSelected('all-test-tbody');
  if (ids.length && typeof openTestCompareWith === 'function') {
    _trSelReturnFlash = { ids };
    openTestCompareWith('tests', ids);
    return;
  }
  openTestCompare();
}
function testStabilityAction() {
  const ids = getBulkSelected('all-test-tbody');
  if (ids.length) _trSelReturnFlash = { ids };
  _trStabilityWithIds(ids);
}
// Seed the stability view from a set of report ids (the formulations behind them).
// Stability trends a formulation OVER TIME, so a formulation with fewer than 2
// reports can't be plotted. If the selection maps only to such formulations, the
// view would silently fall back to an unrelated default — so warn instead of
// leaving the user staring at a formulation they never picked.
function _trStabilityWithIds(ids) {
  if (Array.isArray(ids) && ids.length && typeof _stabState !== 'undefined') {
    const formIds = [...new Set(ids.map(id => {
      const t = db.testResults.find(r => r.id === id);
      const s = t && db.samples.find(x => x.id === t.sampleId);
      return s ? s.formulationId : null;
    }).filter(Boolean))];
    if (formIds.length) {
      // Fresh entry: seed at the formula level and wipe any prior-session
      // Sample/Batch stash (so switching levels won't resurrect stale picks).
      if (typeof _stabSeedFormulation === 'function') _stabSeedFormulation(formIds);
      else _stabState.formulationIds = formIds;
      const eligible = (typeof _stabilityFormulationOptions === 'function')
        ? new Set(_stabilityFormulationOptions().map(f => f.id)) : null;
      if (eligible) {
        const kept = formIds.filter(id => eligible.has(id));
        if (!kept.length && typeof toast === 'function') {
          toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.c3f6c21a57", { defaultValue: "The selected report(s) belong to formula(s) with only one test each — a stability trend needs 2+ reports per formula. Showing a default instead." }) : ('The selected report(s) belong to formula(s) with only one test each — a stability trend needs 2+ reports per formula. Showing a default instead.')));
        } else if (kept.length < formIds.length && typeof toast === 'function') {
          toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.954e1b3c64", { defaultValue: "{{p0}} of the selected formula(s) have too few reports to trend and were skipped.", p0: formIds.length - kept.length }) : (`${formIds.length - kept.length} of the selected formula(s) have too few reports to trend and were skipped.`)));
        }
      }
    }
  }
  navigate('stability');
}
// Per-GROUP actions in the Group view: Compare / Stability a whole cluster
// (e.g. all of one sample's reports) in one click, without ticking each. The
// ids ride in a data attribute (comma-joined) so no quote-escaping is needed.
// `key` (the group's own dataset attribute, same reasoning) is the group
// this launched from — stashed so Go back can flash the right card.
function _trGroupCompare(ids, key) {
  if (key) _trGroupReturnFlash = { key };
  if (Array.isArray(ids) && ids.length >= 2 && typeof openTestCompareWith === 'function') openTestCompareWith('tests', ids);
}
function _trGroupStability(ids, key) {
  if (key) _trGroupReturnFlash = { key };
  if (Array.isArray(ids) && ids.length) _trStabilityWithIds(ids);
}
// Export the selected reports to CSV — one row PER MEASUREMENT (report
// metadata + pass/fail repeated), which keeps the measurement values that a
// flat one-row-per-report export would drop. Reports with no measurements
// still get a single row so nothing selected is silently omitted.
// CSV-safe spec text for a measurement (resolved like the report does: row
// override, else the panel's). Never starts with = + - @ — the injection guard
// would prefix an apostrophe that Excel then shows: "5 to 10", "≥ 5", "target 5".
function specCsvText(m, templateId) {
  const r = (typeof _resolveSpec === 'function') ? _resolveSpec(m, templateId) : null;
  const c = r && r.spec;
  if (!c) return '';
  if (c.target != null) return `target ${c.target}`;
  if (c.fromResult) return '';   // no spec: the Pass / Fail result judged itself
  if (c.requiredValue) return `must be ${String(c.requiredValue).split('|').map(x => x.trim()).join(' or ')}`;
  if (c.minValue != null) return `≥ ${c.minValue}`;
  if (c.min != null && c.max != null) return `${c.min} to ${c.max}`;
  if (c.min != null) return `≥ ${c.min}`;
  if (c.max != null) return `≤ ${c.max}`;
  return '';
}
// A measurement's captured run condition ("25 °C · 60% RH"), or ''.
function measConditionText(m) {
  const c = m && m.conditions;
  if (!c || typeof c !== 'object') return '';
  return Object.keys(c).filter(k => c[k] != null && c[k] !== '').sort().map(k => c[k]).join(' · ');
}

function bulkExportTests() {
  const ids = getBulkSelected('all-test-tbody');
  if (!ids.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.98a9f25c51", { defaultValue: "Pick at least 1 test report to export." }) : ('Pick at least 1 test report to export.'))); return; }   // before the gate: nothing is logged for it
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV of test reports', { records: flRecordsByIds(ids), format: 'CSV' })) return;   // what members can take out (0114); EX1
  const sel = ids.map(id => db.testResults.find(t => t.id === id)).filter(Boolean);
  // "Report result" is the whole report's roll-up, repeated per row; "Result" is
  // THIS measurement against its spec (a passing value in a failing report).
  const headers = ['UID', 'Report Name', 'Sample', 'Formula', 'Date', 'Performed By', 'Lab', 'Report result', 'Parameter', 'Value', 'Unit', 'Spec', 'Result', 'Condition', 'Method'];
  const rows = [];
  sel.forEach(t => {
    const s = db.samples.find(x => x.id === t.sampleId);
    const f = s ? db.formulations.find(x => x.id === s.formulationId) : null;
    const pf = (typeof _testRollupStatus === 'function') ? _testRollupStatus(t.measurements, t.templateId, t) : '';
    const base = [t.uid || '', t.reportName || '', s?.uid || '', f?.name || '', t.testDate || '', t.performedBy || '', t.lab || '', pf || ''];
    const meas = t.measurements || [];
    if (!meas.length) rows.push([...base, '', '', '', '', '', '', '']);
    else meas.forEach(m => rows.push([...base, m.parameter || '', _measResultText(m, t.templateId), m.unit || '',
      specCsvText(m, t.templateId), (typeof _evalPassFail === 'function') ? (_evalPassFail(m, t.templateId) || '') : '',
      measConditionText(m), m.method || '']));
  });
  const esc = (typeof csvCell === 'function') ? csvCell : (v => `"${String(v).replace(/"/g, '""')}"`);
  const csv = [headers, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + flTakeCsvMark() + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `test-reports-selected-${sel.length}.csv`;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.60b8171bee", { defaultValue: "Exported {{p0}} test report{{p1}} ({{p2}} measurement row{{p3}}) to CSV.", p0: sel.length, p1: sel.length !== 1 ? 's' : '', p2: rows.length, p3: rows.length !== 1 ? 's' : '' }) : (`Exported ${sel.length} test report${sel.length !== 1 ? 's' : ''} (${rows.length} measurement row${rows.length !== 1 ? 's' : ''}) to CSV.`)));
}
// A report's files go to Trash with it and come back on restore (35p); say so,
// so deleting a report with attachments is never a surprise. '' when none.
function _testDeleteFilesLine(ids) {
  const set = new Set(ids);
  const n = (db.attachments || []).filter(a => a && set.has(a.testResultId)).length;
  if (!n) return '';
  const it = ids.length === 1 ? 'it' : 'them';
  return `• ${n} attached file${n === 1 ? '' : 's'} go${n === 1 ? 'es' : ''} to Trash with ${it} and come${n === 1 ? 's' : ''} back when you restore ${it}.`;
}

function bulkDeleteTests(_confirmed) {
  const ids = getBulkSelected('all-test-tbody');
  if (!ids.length) return;
  if (!_confirmed) {
    confirmDataAction({
      title: `Delete ${ids.length} test report${ids.length !== 1 ? 's' : ''}?`,
      message: `${(ids.length === 1 ? 'You can recover this in Trash.' : 'You can recover these in Trash.')}${_testDeleteFilesLine(ids) ? `\n\nThis also affects:\n${_testDeleteFilesLine(ids)}` : ''}`,
      confirmLabel: ids.length > 1 ? `Delete ${ids.length}` : 'Delete', danger: true,
      onConfirm: () => bulkDeleteTests(true),
    });
    return;
  }
  ids.forEach(id => deleteTestResult(id));
  flKeepScroll(renderTesting);
}

function _renderTestVisualContent(list) {
  if (_testViewMode === 'cards') return _renderTestCardsHtml(list);
  if (_testViewMode === 'group') return _renderTestGroupsHtml(list, _testGroupField);
  return '';
}

function _renderTestCardsHtml(list) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flNoMatchMsg('test reports', 'testResults')}</div>`;
  const hidden = flColHidden('testing-cards');
  // Same id + multiselect attr as the Table tbody (only one view renders at a
  // time), so the hover checkboxes below drive the SAME selection the top-bar
  // Compare / Stability buttons and bulk bar already read via 'all-test-tbody'.
  return `<div id="all-test-tbody" data-fl-multiselect class="ing-card-grid">${list.map(t => _renderTestCardHtml(t, hidden)).join('')}</div>`;
}

function _passfailLabelOf(rollup) {
  // Incomplete (a required parameter missing, a replicate short) is its own group and chip (49g: it read "—").
  return ({ pass:'Pass', fail:'Fail', incomplete:'Incomplete', untested:'Untested', 'no-criteria':'No criteria' })[rollup] || '—';
}

function _renderTestCardHtml(t, hidden) {
  hidden = hidden || flColHidden('testing-cards');
  const show = k => !hidden.has(k);
  const s = db.samples.find(x => x.id === t.sampleId);
  const f = s ? db.formulations.find(x => x.id === s.formulationId) : null;
  const measCount = (t.measurements||[]).length;
  const rollup = _passFailRollupChip(t.measurements, t.templateId, t) || '';
  const safeLabel = escJsAttr(t.reportName || t.uid || t.id);
  return `<div class="ing-card" data-row-id="${t.id}" onclick="navigate('test-detail','${t.id}')">
    <label class="card-select" onclick="event.stopPropagation()" title="Select for Compare / Stability"><input type="checkbox" class="bulk-row-cb" value="${t.id}"${_testSelectedIds.includes(t.id)?' checked':''} onclick="event.stopPropagation()" onchange="bulkCbChange('all-test-tbody')"></label>
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);navigate('test-detail','${t.id}')">${ICON.open} View</button>
        <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateTestResultUI('${t.id}')" title="Clone the parameter list with blank values, handy for repeat / stability runs">${ICON.dup} Clone</button>
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('testResult','${t.id}','${safeLabel}',event)">✕ Delete</button>
      </div>
    </div>
    <div class="ing-card-body" style="padding:12px">
      <!-- Full-width name, at most three lines (rest on hover); the ID on its own line. -->
      <div class="fl-card-name" style="font-weight:600;font-size:14px;line-height:1.25;color:var(--text);word-break:break-word" data-tip-cropped data-tip="${esc(t.reportName || '(unnamed report)')}"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('test', t.id)}</span>${esc(t.reportName || '(unnamed report)')}${flNameLockHtml(_projectOfRecord(t), show('projectName'))}</div>
      ${show('sampleUid') && s ? `<div style="font-size:11.5px;color:var(--primary);margin-top:2px">${esc(s.uid)}${typeof flBatchHoldTagHtml === 'function' && s.batchId ? flBatchHoldTagHtml(db.batches.find(x => x.id === s.batchId)) : ''}</div>` : ''}
      ${show('uid') ? `<div style="margin-top:4px;min-width:0"><span style="font-family:monospace;font-size:10.5px;color:var(--text-muted);white-space:nowrap;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:1px 6px;display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:middle">${esc(t.uid || '')}</span></div>` : ''}
      ${show('projectName') && _projectOfRecord(t) ? `<div style="font-size:11.5px;color:var(--dk-violet-fg, #7e22ce);margin-top:4px">▣ ${esc(_projectOfRecord(t).name)}${flProjLockHtml(_projectOfRecord(t))}</div>` : ''}
      ${show('formulationName') && f ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px">${esc(f.name)}</div>` : ''}
      ${show('passfail') && rollup ? `<div style="margin-top:6px">${rollup}${typeof flReviewBadgeHtml === 'function' ? flReviewBadgeHtml('testResult', t) : ''}</div>` : (typeof flReviewBadgeHtml === 'function' && flReviewBadgeHtml('testResult', t) ? `<div style="margin-top:6px">${typeof flReviewBadgeHtml === 'function' ? flReviewBadgeHtml('testResult', t) : ''}</div>` : '')}
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;font-size:11.5px;color:var(--text-muted)">
        ${show('testDate') && t.testDate ? `<span title="Test date">${esc(String(t.testDate))}</span>` : ''}
        ${show('measurementsCount') ? `<span title="Measurements"><img class="emoji-icon-sm" src="icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="opacity:.5"> ${measCount}</span>` : ''}
        ${show('performedBy') && t.performedBy ? `<span title="Performed by">${esc(t.performedBy)}</span>` : ''}
      </div>
      ${show('lab') && t.lab ? `<div style="margin-top:6px;font-size:11.5px;color:var(--text-muted)">Lab: ${esc(t.lab)}</div>` : ''}
      <div class="card-select-gutter" aria-hidden="true"></div>
    </div>
  </div>`;
}

function _renderTestGroupsHtml(list, field) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flNoMatchMsg('test reports', 'testResults')}</div>`;
  const keyFor = t => {
    if (field === 'projectName') { const _p = _projectOfRecord(t); return _p ? _p.name : ''; }
    if (field === 'sampleName') {
      const s = db.samples.find(x => x.id === t.sampleId);
      return s ? (s.uid || s.name || '') : '';
    }
    if (field === 'formulationName') {
      const s = db.samples.find(x => x.id === t.sampleId);
      const f = s ? db.formulations.find(x => x.id === s.formulationId) : null;
      return f?.name || '';
    }
    if (field === 'passfailLabel') return _passfailLabelOf(_testRollupStatus(t.measurements, t.templateId, t));
    return (t[field] || '').toString().trim();
  };
  const groups = new Map();
  for (const t of list) {
    const key = keyFor(t).trim() || 'Unspecified';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  let sortedKeys = [...groups.keys()];
  const mode = _testGroupColumnSort || 'auto';
  if (mode === 'az')         sortedKeys.sort((a, b) => a.localeCompare(b));
  else if (mode === 'za')    sortedKeys.sort((a, b) => b.localeCompare(a));
  else if (mode === 'count-desc') sortedKeys.sort((a, b) => groups.get(b).length - groups.get(a).length || a.localeCompare(b));
  else if (mode === 'count-asc')  sortedKeys.sort((a, b) => groups.get(a).length - groups.get(b).length || a.localeCompare(b));
  const unspecIdx = sortedKeys.indexOf('Unspecified');
  if (unspecIdx >= 0) { sortedKeys.splice(unspecIdx, 1); sortedKeys.push('Unspecified'); }
  const fieldLabel = _TEST_GROUP_OPTIONS.find(o => o.value === field)?.label || field;
  const hidden = flColHidden('testing-cards');
  // The board carries the shared 'all-test-tbody' id so the top-bar Compare /
  // Stability buttons + bulk bar read the card checkboxes here exactly as they do
  // in Table / Cards (only one region is populated at a time, so no dup id). The
  // per-group Compare / Stability buttons stay as the one-click whole-cluster fast
  // path; the header select-all + card checkboxes add cherry-pick / cross-group.
  return `<div id="all-test-tbody" class="ing-group-board">
    ${sortedKeys.map(key => {
      const ids = groups.get(key).map(t => t.id);
      const actBtn = 'font-size:11px;font-weight:600;padding:3px 9px;border-radius:5px;background:rgba(255,255,255,0.16);color:#fff;border:1px solid rgba(255,255,255,0.32);cursor:pointer;line-height:1.3';
      const groupActions = ids.length >= 2 ? `
          <div style="display:flex;gap:6px;margin-top:8px">
            <button data-ids="${ids.join(',')}" data-key="${esc(key)}" onclick="event.stopPropagation();_trGroupCompare(this.dataset.ids.split(','), this.dataset.key)" style="${actBtn}"><span class="fl-compare" aria-hidden="true"></span> Compare</button>
            <button data-ids="${ids.join(',')}" data-key="${esc(key)}" onclick="event.stopPropagation();_trGroupStability(this.dataset.ids.split(','), this.dataset.key)" style="${actBtn}">Stability</button>
          </div>` : '';
      return `
      <div class="ing-group-col" data-fl-group="${esc(key)}">
        <div class="ing-group-head" style="display:flex;align-items:flex-start;gap:8px">
          <div style="flex:1;min-width:0">
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:rgba(255,255,255,0.65);font-weight:600">${esc(fieldLabel)}</div>
            <div style="font-weight:600;font-size:13.5px;margin-top:2px;color:#fff">${esc(key)}</div>
            <div style="font-size:11px;color:rgba(255,255,255,0.7);margin-top:2px">${groups.get(key).length} test${groups.get(key).length===1?'':'s'}</div>
            ${groupActions}
          </div>
          <label class="fl-group-all" title="Select all in this group for Compare / Stability" onclick="event.stopPropagation()"><input type="checkbox" class="fl-group-all-cb" onclick="event.stopPropagation();flGroupSelectToggle(this,'all-test-tbody')"></label>
        </div>
        <div class="ing-group-list">
          ${groups.get(key).map(t => _renderTestGroupCardHtml(t, hidden)).join('')}
        </div>
      </div>
    `;
    }).join('')}
  </div>`;
}

function _renderTestGroupCardHtml(t, hidden) {
  hidden = hidden || flColHidden('testing-cards');
  const show = k => !hidden.has(k);
  const s = db.samples.find(x => x.id === t.sampleId);
  const f = s ? db.formulations.find(x => x.id === s.formulationId) : null;
  const measCount = (t.measurements||[]).length;
  const rollup = _passFailRollupChip(t.measurements, t.templateId, t) || '';
  const safeLabel = escJsAttr(t.reportName || t.uid || t.id);
  return `<div class="ing-group-card" data-row-id="${t.id}" onclick="navigate('test-detail','${t.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="Select for Compare / Stability"><input type="checkbox" class="bulk-row-cb" value="${t.id}"${_testSelectedIds.includes(t.id)?' checked':''} onclick="event.stopPropagation()" onchange="bulkCbChange('all-test-tbody')"></label>
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);navigate('test-detail','${t.id}')">${ICON.open} View</button>
        <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateTestResultUI('${t.id}')" title="Clone the parameter list with blank values, handy for repeat / stability runs">${ICON.dup} Clone</button>
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('testResult','${t.id}','${safeLabel}',event)">✕ Delete</button>
      </div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px">
      <div style="min-width:0;flex:1">
        <div style="font-weight:500;font-size:13px;color:var(--text);word-break:break-word"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('test', t.id)}</span>${esc(t.reportName || '(unnamed)')}${flNameLockHtml(_projectOfRecord(t), show('projectName'))}</div>
        ${show('sampleUid') && s ? `<div style="font-size:11px;color:var(--primary);margin-top:1px">${esc(s.uid)}${typeof flBatchHoldTagHtml === 'function' && s.batchId ? flBatchHoldTagHtml(db.batches.find(x => x.id === s.batchId)) : ''}</div>` : ''}
      </div>
      ${show('uid') ? `<span style="font-family:monospace;font-size:10px;color:var(--text-muted);white-space:nowrap">${esc(t.uid || '')}</span>` : ''}
    </div>
    ${show('passfail') && rollup ? `<div style="margin-top:4px">${rollup}${typeof flReviewBadgeHtml === 'function' ? flReviewBadgeHtml('testResult', t) : ''}</div>` : (typeof flReviewBadgeHtml === 'function' && flReviewBadgeHtml('testResult', t) ? `<div style="margin-top:4px">${typeof flReviewBadgeHtml === 'function' ? flReviewBadgeHtml('testResult', t) : ''}</div>` : '')}
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;font-size:11px;color:var(--text-muted)">
      ${show('testDate') && t.testDate ? `<span>${esc(String(t.testDate))}</span>` : ''}
      ${show('measurementsCount') ? `<span><img class="emoji-icon-sm" src="icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="opacity:.5"> ${measCount}</span>` : ''}
      ${show('projectName') && _projectOfRecord(t) ? `<span style="color:var(--dk-violet-fg, #7e22ce)">▣ ${esc(_projectOfRecord(t).name)}${flProjLockHtml(_projectOfRecord(t))}</span>` : ''}
      ${show('formulationName') && f ? `<span>${esc(f.name)}</span>` : ''}
    </div>
      <div class="card-select-gutter" aria-hidden="true"></div>
  </div>`;
}

function printTestResultsView() {
  if (_testViewMode === 'table') return printTable('test-table', 'Test Reports');
  const region = document.getElementById('test-visual-region');
  if (!region || !region.children.length) return printTable('test-table', 'Test Reports');
  const count = _testViewMode === 'cards'
    ? region.querySelectorAll('.ing-card').length
    : region.querySelectorAll('.ing-group-card').length;
  const extraMeta = _testViewMode === 'group'
    ? `grouped by ${_TEST_GROUP_OPTIONS.find(o => o.value === _testGroupField)?.label || _testGroupField}`
    : '';
  lsPrintViewWindow({ title: 'Test Reports', regionHtml: region.innerHTML, mode: _testViewMode, count, extraMeta });
}

// Pass/fail dashboard period — persisted to localStorage so the user
// doesn't lose their view choice across reloads.
let _testDashboardPeriod = localStorage.getItem('formlab_test_dashboard_period') || '30d';
function setTestDashboardPeriod(p) {
  _testDashboardPeriod = p;
  localStorage.setItem('formlab_test_dashboard_period', p);
  renderTesting();
}
// 37v: the strip is the page's "Overview" and folds like the Dashboard /
// Inventory / Documents ones (flKpiFoldHtml, js/utils.js). A Show/Hide choice
// made before carries over once from its old key.
try {
  const _old = localStorage.getItem('formlab_test_dashboard_collapsed');
  if (_old != null && localStorage.getItem('formlab_kpi_fold_test-reports') == null) {
    localStorage.setItem('formlab_kpi_fold_test-reports', _old === '1' ? '1' : '0');   // sync-exempt: per-device view preference
  }
} catch (_) {}
// Kept for anything still calling it: flips the fold and redraws.
function toggleTestDashboard() {
  let folded = false;
  try { folded = localStorage.getItem('formlab_kpi_fold_test-reports') === '1'; } catch (_) {}
  try { localStorage.setItem('formlab_kpi_fold_test-reports', folded ? '0' : '1'); } catch (_) {}   // sync-exempt: per-device view preference
  renderTesting();
}

// Dashboard strip at the top of the Test Reports page. Replaces the
// "flat list" first impression with at-a-glance pass/fail health:
// total / pass / fail / untested counts, a pass-rate progress bar,
// recent failures with click-to-detail, and a time-period chip.
function _testDashboardHtml() {
  const all = db.testResults || [];
  // Period filter
  const now = Date.now();
  const periodMs = _testDashboardPeriod === '7d'  ? 7  * 24*60*60*1000
                 : _testDashboardPeriod === '30d' ? 30 * 24*60*60*1000
                 : _testDashboardPeriod === '90d' ? 90 * 24*60*60*1000
                 : Infinity;
  const periodLabel = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', 'all': 'All time' }[_testDashboardPeriod] || 'All time';
  const inPeriod = (t) => {
    if (periodMs === Infinity) return true;
    const d = t.testDate ? new Date(t.testDate).getTime() : (t.createdAt || 0);
    return Number.isFinite(d) && (now - d) <= periodMs;
  };
  const filtered = all.filter(inPeriod);
  // Exploration runs (DOE / screening, 12b) fail specs by design. As in Needs Attention, their
  // graded reports step out of Pass, Fail, the pass rate and Recent failures, into one quiet
  // line; Tests and Untested still count them, and the list below shows every verdict.
  const fidOfSample = new Map(), fidOfBatch = new Map();
  if (typeof flIsExplorationFormula === 'function') {
    (db.batches || []).forEach(b => { if (b) fidOfBatch.set(b.id, b.formulationId); });
    (db.samples || []).forEach(s => { if (s) fidOfSample.set(s.id, s.formulationId || fidOfBatch.get(s.batchId)); });
  }
  const isExploration = (t) => typeof flIsExplorationFormula === 'function'
    && flIsExplorationFormula(t.formulationId || fidOfSample.get(t.sampleId) || fidOfBatch.get(t.batchId));
  // Bucket by rollup status
  const stats = { pass: 0, fail: 0, untested: 0, noCrit: 0 };
  const held = { pass: 0, fail: 0 };
  const failures = [];
  filtered.forEach(t => {
    const st = _testRollupStatus(t.measurements, t.templateId, t);
    if ((st === 'pass' || st === 'fail') && isExploration(t)) held[st]++;
    else if (st === 'pass') stats.pass++;
    else if (st === 'fail') { stats.fail++; failures.push(t); }
    else if (st === 'untested') stats.untested++;
    else stats.noCrit++;
  });
  const heldN = held.pass + held.fail;
  const heldLine = held.fail
    ? `<div class="tr-explore-held" style="font-size:11.5px;color:var(--dk-faint, #94a3b8);padding:6px 10px 2px" data-tip="Their reports still show their verdicts in the list.">${held.fail} failure${held.fail === 1 ? '' : 's'} from exploration runs (DOE, screening), expected while exploring</div>`
    : '';
  // Recent failures: most-recently dated, top 5
  failures.sort((a, b) => {
    const da = a.testDate ? new Date(a.testDate).getTime() : (a.createdAt || 0);
    const db_ = b.testDate ? new Date(b.testDate).getTime() : (b.createdAt || 0);
    return db_ - da;
  });
  const recentFailHtml = failures.length === 0
    ? `<div style="font-size:12px;color:var(--dk-faint, #94a3b8);padding:10px 0;font-style:italic">No failures in the selected window. ✦</div>`
    : failures.slice(0, 5).map(t => {
        const sample = (db.samples || []).find(s => s.id === t.sampleId);
        const formula = sample ? (db.formulations || []).find(f => f.id === sample.formulationId) : null;
        const failedParams = (t.measurements || [])
          .filter(m => _resolveSpec(m, t.templateId).spec && _evalPassFail(m, t.templateId) === 'fail')
          .slice(0, 3)
          .map(m => m.parameter)
          .filter(Boolean);
        return `
          <div onclick="navigate('test-detail','${escJsAttr(t.id)}')" style="display:flex;gap:10px;align-items:center;padding:6px 10px;cursor:pointer;border-radius:5px;font-size:12px" onmouseover="this.style.background='var(--dk-red-bg, #fef2f2)'" onmouseout="this.style.background=''">
            <span style="background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b);padding:1px 7px;border-radius:9999px;font-size:10.5px;font-weight:700">FAIL</span>
            <span style="font-weight:600;color:var(--dk-text, #0f172a);min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${flRecordLockHtml(_projectOfRecord(t), true)}${esc(t.reportName || t.uid || '—')}</span>
            <span style="color:var(--dk-muted, #64748b);font-size:11px;white-space:nowrap">${esc(formula?.name || sample?.uid || '—')}</span>
            <span style="color:var(--dk-faint, #94a3b8);font-size:11px;white-space:nowrap">${esc(t.testDate || '—')}</span>
            <span style="color:var(--dk-red-fg, #b91c1c);font-size:11px;white-space:nowrap;max-width:200px;overflow:hidden;text-overflow:ellipsis" title="${esc(failedParams.join(', '))}">${esc(failedParams.slice(0,2).join(', '))}${failedParams.length > 2 ? ` +${failedParams.length-2}` : ''}</span>
          </div>`;
      }).join('');
  // Pass rate (only counts tests with criteria — pass + fail)
  const totalGraded = stats.pass + stats.fail;
  const passRate = totalGraded === 0 ? null : Math.round((stats.pass / totalGraded) * 100);
  const passRateColor = passRate == null ? '#94a3b8' : passRate >= 95 ? '#16a34a' : passRate >= 80 ? '#d97706' : '#dc2626';
  const periodChip = (val, lbl) => `<button onclick="setTestDashboardPeriod('${val}')" class="btn btn-secondary btn-sm btn-mini" style="padding:3px 10px;font-size:11.5px;${_testDashboardPeriod===val?'background:#0f172a;color:#fff;border-color:#0f172a':''}">${esc(lbl)}</button>`;
  const card = `
    <div class="card" style="margin-bottom:0;padding:14px 24px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:8px">
        <div style="display:flex;align-items:baseline;gap:10px">
          <span style="font-size:13px;font-weight:700;color:var(--dk-text, #0f172a);text-transform:uppercase;letter-spacing:0.04em"><img class="emoji-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> Pass / fail</span>
          <span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${esc(periodLabel)}</span>
        </div>
        <div style="display:flex;gap:4px;align-items:center">
          ${periodChip('7d', '7d')}
          ${periodChip('30d', '30d')}
          ${periodChip('90d', '90d')}
          ${periodChip('all', 'All')}
        </div>
      </div>
      <!-- Stat tiles row -->
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr 2fr;gap:10px;margin-bottom:12px">
        <div style="padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:7px">
          <div style="font-size:10.5px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:0.05em;font-weight:600">Tests</div>
          <div style="font-size:22px;font-weight:700;color:var(--dk-text, #0f172a);font-variant-numeric:tabular-nums">${filtered.length}</div>
        </div>
        <div style="padding:10px 12px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:7px">
          <div style="font-size:10.5px;color:var(--dk-green-fg, #15803d);text-transform:uppercase;letter-spacing:0.05em;font-weight:600">Pass</div>
          <div style="font-size:22px;font-weight:700;color:var(--dk-green-fg, #166534);font-variant-numeric:tabular-nums">${stats.pass}</div>
        </div>
        <div style="padding:10px 12px;background:${stats.fail ? 'var(--dk-red-bg, #fef2f2)' : 'var(--dk-subtle, #f8fafc)'};border:1px solid ${stats.fail ? '#fecaca' : 'var(--border)'};border-radius:7px">
          <div style="font-size:10.5px;color:${stats.fail ? 'var(--dk-red-fg, #b91c1c)' : 'var(--dk-muted, #64748b)'};text-transform:uppercase;letter-spacing:0.05em;font-weight:600">Fail</div>
          <div style="font-size:22px;font-weight:700;color:${stats.fail ? 'var(--dk-red-fg, #991b1b)' : 'var(--dk-text, #0f172a)'};font-variant-numeric:tabular-nums">${stats.fail}</div>
        </div>
        <div style="padding:10px 12px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:7px">
          <div style="font-size:10.5px;color:var(--dk-amber-fg, #b45309);text-transform:uppercase;letter-spacing:0.05em;font-weight:600">Untested</div>
          <div style="font-size:22px;font-weight:700;color:var(--dk-amber-fg, #92400e);font-variant-numeric:tabular-nums">${stats.untested}</div>
        </div>
        <!-- Pass rate progress bar tile -->
        <div style="padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:7px;display:flex;flex-direction:column;justify-content:center">
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:4px">
            <span style="font-size:10.5px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:0.05em;font-weight:600">Pass rate</span>
            <span style="font-size:18px;font-weight:700;color:${passRateColor};font-variant-numeric:tabular-nums">${passRate == null ? '—' : passRate + '%'}</span>
          </div>
          <div style="height:8px;background:var(--dk-raised-2, #e2e8f0);border-radius:4px;overflow:hidden">
            <div style="width:${passRate == null ? 0 : passRate}%;height:100%;background:${passRateColor};transition:width 0.3s"></div>
          </div>
          <div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);margin-top:3px">of ${totalGraded} graded test${totalGraded===1?'':'s'} (excl. untested + no-criteria${heldN ? ` + ${heldN} exploration` : ''})</div>
        </div>
      </div>
      <!-- Recent failures -->
      <div style="border-top:1px solid var(--border);padding-top:10px">
        <div style="font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:4px">Recent failures (top 5)</div>
        ${recentFailHtml}${heldLine}
      </div>
    </div>`;
  // Folded, the line reads the problems first: "3 failed · 12 untested · …".
  const items = [
    { label: 'Failed', n: stats.fail, tone: 'red' }, { label: 'Untested', n: stats.untested, tone: 'amber' },
    { label: `Reports (${periodLabel.toLowerCase()})`, n: filtered.length }, { label: 'Passed', n: stats.pass },
    { label: 'Pass rate', n: passRate == null ? '—' : passRate + '%' },
  ];
  // Inset like Documents and Inventory (12px top, 24px sides), so the fold button isn't clipped at the page edge (Jun, 22 Oct).
  return `<div style="margin-bottom:12px;padding:12px 24px 0">${flKpiFoldHtml('test-reports', card, items)}</div>`;
}

// ---- Stability / over-time view ------------------------------------
// Plots a single parameter's measurement over testDate for a chosen
// formulation. Spec band drawn underneath as a shaded "pass" region.
// Trend line + slope summary so drift jumps out.

// Formulations with ≥ 2 tests across their samples — the only ones
// worth offering for a stability plot.
// Linear (build 12a): it filtered every sample and every report once PER
// formula — formulas × records, ~1 s of the Dashboard's Needs Attention at 20k
// records. Counted from two indexes now, once per draw (flPassMemo).
function _stabilityFormulationOptions() {
  const compute = () => {
    const sampByF = new Map(), testsBySample = new Map();
    (db.samples || []).forEach(s => { if (!s) return; let a = sampByF.get(s.formulationId); if (!a) sampByF.set(s.formulationId, a = new Set()); a.add(s.id); });
    (db.testResults || []).forEach(t => { if (t) testsBySample.set(t.sampleId, (testsBySample.get(t.sampleId) || 0) + 1); });
    const out = [];
    (db.formulations || []).forEach(f => {
      const sampleIds = sampByF.get(f.id);
      if (!sampleIds || !sampleIds.size) return;
      let testCount = 0;
      sampleIds.forEach(id => { testCount += testsBySample.get(id) || 0; });
      if (testCount >= 2) out.push({ id: f.id, name: f.name || f.uid || '—', testCount });
    });
    return out.sort((a, b) => b.testCount - a.testCount);
  };
  return (typeof flPassMemo === 'function') ? flPassMemo('stabFormOpts', compute).slice() : compute();
}

// Parameters with ≥ 2 numeric measurements for the given formulation.
// Indexed and once per draw per formula (12a), like _stabilityDataFor.
function _stabilityParameterOptions(formulationId) {
  const compute = () => {
    const samples = (typeof flGroupBy === 'function') ? (flGroupBy('samples', 'formulationId').get(formulationId) || [])
      : (db.samples || []).filter(s => s.formulationId === formulationId);
    return _stabilityParameterOptionsForSamples(new Set(samples.map(s => s.id)));
  };
  return (typeof flPassMemo === 'function') ? flPassMemo('stabParamOpts:' + formulationId, compute).slice() : compute();
}
function _stabilityParameterOptionsForSamples(sampleIds) {
  const tests = (typeof flWhereIn === 'function') ? flWhereIn('testResults', 'sampleId', sampleIds)
    : (db.testResults || []).filter(t => sampleIds.has(t.sampleId));
  const paramCounts = {}, graded = {};
  tests.forEach(t => {
    (t.measurements || []).forEach(m => {
      const name = (m.parameter || '').trim();
      if (!name) return;
      // Count any measurement that can produce a scalar — directly
      // (scalar) or via reduction (time_series, distribution). Ordinal
      // + categorical still excluded because no meaningful scalar
      // reduction exists for stability plotting.
      const type = (typeof _measType === 'function') ? _measType(m) : (m.type || 'scalar');
      let usable = false;
      if (type === 'scalar') {
        usable = Number.isFinite(parseFloat(m.value));
      } else if (type === 'time_series') {
        usable = Array.isArray(m.points) && m.points.length > 0;
      } else if (type === 'distribution') {
        usable = Array.isArray(m.bins) && m.bins.length > 0;
      }
      if (!usable) {
        // A ranked scale or a text result has no number, but it can still be
        // trended — as steps on its scale or a pass/fail strip (12w).
        if (type === 'ordinal' || type === 'categorical') {
          if (!graded[name]) graded[name] = { n: 0, ordinal: 0, categorical: 0 };
          graded[name].n++; graded[name][type]++;
        }
        return;
      }
      paramCounts[name] = (paramCounts[name] || 0) + 1;
    });
  });
  const numeric = Object.entries(paramCounts)
    .filter(([_, n]) => n >= 2)
    .map(([name, n]) => ({ name, n, kind: 'numeric' }));
  const seen = new Set(numeric.map(p => p.name));
  const gradedOpts = Object.entries(graded)
    .filter(([name, g]) => g.n >= 2 && !seen.has(name))
    .map(([name, g]) => ({ name, n: g.n, kind: g.ordinal >= g.categorical ? 'ordinal' : 'categorical' }));
  // Numbers first, so the default parameter stays a numeric one.
  return numeric.sort((a, b) => b.n - a.n).concat(gradedOpts.sort((a, b) => b.n - a.n));
}

// The readings a linked retest repeated (retestOf, 21p): "<reportId>|<parameter>". A retest replaces what it repeats
// on a stability plot too (Jun, 9 Dec: a failed 6.6 and its 5.3 retest plotted as one 5.95 point), as in Test
// Performance and on the CoA. A retest in Trash replaces nothing.
function _stabRetestedKeys() {
  const done = new Set();
  (db.testResults || []).forEach(t => { if (t && t.retestOf && !t._trashed) (t.measurements || []).forEach(m => { if (m) done.add(t.retestOf + '|' + (m.parameterId || String(m.parameter || '').trim())); }); });
  return done;
}
function _stabIsRetested(done, t, m) {
  return !!(done.size && t && m && done.has(t.id + '|' + (m.parameterId || String(m.parameter || '').trim())));
}

// The ranked-scale (ordinal) or text (categorical) readings of one parameter
// for a set of samples (12w), for Stability's step / strip trend. One point per
// test date × run condition: an ordinal date's value is the MEDIAN rank of its
// readings (rank = 1-based position on the reading's own scale), a text date's
// is its readings' value (or "mixed"); either fails when any reading fails.
//   { kind, scale, points: [{ date, day, cond, label, rank, pf, n, readings }],
//     spec: { floorLabel, floorRank, required, labels } | null }
function _stabilityGradedForSamples(sampleIds, parameter) {
  const tests = (typeof flWhereIn === 'function') ? flWhereIn('testResults', 'sampleId', sampleIds)
    : (db.testResults || []).filter(t => sampleIds.has(t.sampleId));
  const readings = [];
  let scale = null, nOrd = 0, nCat = 0, spec = null;
  const _retested = typeof _stabRetestedKeys === 'function' ? _stabRetestedKeys() : new Set();
  tests.forEach(t => {
    const dStr = t.testDate || (t.createdAt ? flLocalDay(t.createdAt) : null);
    if (!dStr) return;
    (t.measurements || []).forEach(m => {
      if ((m.parameter || '').trim() !== parameter) return;
      if (_retested.size && _stabIsRetested(_retested, t, m)) return;
      const type = _measType(m);
      if (type !== 'ordinal' && type !== 'categorical') return;
      if (type === 'ordinal') nOrd++; else nCat++;
      if (type === 'ordinal' && !scale && Array.isArray(m.scale) && m.scale.length) scale = m.scale;
      const label = String(m.value == null ? '' : m.value).trim();
      if (!label) return;
      const rank = type === 'ordinal' && typeof flMeasNum === 'function' ? flMeasNum(m, { ordinal: 'rank' }).value : NaN;
      const rs = _resolveSpec(m, t.templateId);
      const pf = rs.spec ? _evalPassFail(m, t.templateId) : null;
      if (rs.spec && !spec) spec = rs.spec;
      const smp = (db.samples || []).find(x => x.id === t.sampleId);
      readings.push({ day: dStr, label, rank, pf, fullSpec: rs.spec || null, enteredAt: t.createdAt || '', testId: t.id, reportName: t.reportName || t.uid || '—', sampleUid: smp ? smp.uid : null,
        cond: (typeof _condSummary === 'function' ? _condSummary(m) : '') || '', type });
    });
  });
  const kind = nOrd >= nCat ? 'ordinal' : 'categorical';
  const byKey = new Map();
  readings.filter(r => r.type === kind).forEach(r => {
    const k = r.day + '\u0000' + r.cond;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
  });
  const _one = typeof flStabDayReadings === 'function' ? flStabDayReadings : g => g;   // same day, different specs: the later report
  const points = [...byKey.values()].map(_one).map(g => {
    const first = g[0];
    let label, rank = NaN;
    if (kind === 'ordinal') {
      const ranks = g.map(r => r.rank).filter(Number.isFinite).sort((a, b) => a - b);
      rank = ranks.length ? ranks[Math.floor((ranks.length - 1) / 2)] : NaN;
      label = Number.isFinite(rank) && scale ? scale[rank - 1] : first.label;
    } else {
      // The most frequent value, a tie to a failing one (13r) — "mixed: a / b" said
      // nothing about which reading counts. The chip's tooltip lists them all.
      const k = r => String(r.label).toLowerCase(); const cnt = new Map(); g.forEach(r => cnt.set(k(r), (cnt.get(k(r)) || 0) + 1));
      const top = Math.max(...cnt.values()); const tied = g.filter(r => cnt.get(k(r)) === top);
      label = (tied.find(r => r.pf === 'fail') || tied[0]).label;
    }
    return { date: new Date(first.day), day: first.day, cond: first.cond, label, rank, n: g.length, readings: g,
      pf: g.some(r => r.pf === 'fail') ? 'fail' : g.some(r => r.pf === 'pass') ? 'pass' : null };
  }).sort((a, b) => (a.date - b.date) || String(a.cond).localeCompare(String(b.cond)));
  let specOut = null;
  if (spec) {
    const floorLabel = spec.minValue != null ? spec.minValue : (spec.minRank != null && scale ? scale[spec.minRank] : null);
    const floorRank = floorLabel != null && scale ? scale.indexOf(floorLabel) + 1 : null;
    specOut = { floorLabel, floorRank: floorRank > 0 ? floorRank : null, required: spec.requiredValue != null ? spec.requiredValue : null };
  }
  return { kind, scale: kind === 'ordinal' ? scale : null, points, readings: readings.filter(r => r.type === kind), spec: specOut };
}

// Gather data points for the chart: date, value, testId, plus the
// best spec band we can infer (most restrictive scalar min / max
// across all measurements that match the parameter).
function _stabilityDataFor(formulationId, parameter) {
  const sampleIds = new Set(((typeof flGroupBy === 'function') ? (flGroupBy('samples', 'formulationId').get(formulationId) || [])
    : (db.samples || []).filter(s => s.formulationId === formulationId)).map(s => s.id));
  return _stabilityDataForSamples(sampleIds, parameter);
}
// Generalized core: build the stability point series from an ARBITRARY set of
// sample ids. Lets the same reduction/spec logic drive formulation-level (all
// of a formula's samples), sample-level (one sample), and batch-level (every
// sample drawn from a batch) stability plots.
function _stabilityDataForSamples(sampleIds, parameter) {
  // Same records, same order; indexed during a draw (utils.js flWhereIn, 11l).
  const tests = (typeof flWhereIn === 'function') ? flWhereIn('testResults', 'sampleId', sampleIds)
    : (db.testResults || []).filter(t => sampleIds.has(t.sampleId));
  const points = [];
  // Type-aware reduction: time-series / distribution measurements get
  // collapsed to a single scalar via _asmReduce (peak / final / D50 /
  // …) using the user's per-type reduction picks in _stabState.
  // Ordinal + categorical are dropped — no meaningful scalar.
  // Stats below let the UI surface "N skipped" / "M reduced" banners.
  const typeCounts = { scalar: 0, time_series: 0, distribution: 0, ordinal: 0, categorical: 0, unknown: 0 };
  const reducedCount = { time_series: 0, distribution: 0, bySpec: {} };
  let droppedCount = 0;
  const redTS   = (typeof _stabState !== 'undefined' && _stabState?.reduceTS)   || 'final';
  const redDist = (typeof _stabState !== 'undefined' && _stabState?.reduceDist) || 'D50';
  let unit = '';
  // Each reading is judged against ITS OWN spec (reading → panel row → method
  // default). A formula tested under two panels can carry two different specs;
  // intersecting them used to make an impossible band (>= 6.5 AND <= 4). Now:
  // one agreed band when every spec'd reading agrees, else none + the list.
  const specByKey = new Map();
  // Words where a number was expected ("separated"): no point on the line, but the pull was tested and this is its result.
  const texts = [];
  const _retested = typeof _stabRetestedKeys === 'function' ? _stabRetestedKeys() : new Set();
  tests.forEach(t => {
    const dStr = t.testDate || (t.createdAt ? flLocalDay(t.createdAt) : null);
    if (!dStr) return;
    // Fold in the optional time-of-day so same-day points order correctly
    // (e.g. the control chart's time-sorted series, run order).
    const date = (t.testTime && /^\d{4}-\d{2}-\d{2}$/.test(dStr))
      ? new Date(dStr + 'T' + t.testTime)
      : new Date(dStr);
    if (!Number.isFinite(date.getTime())) return;
    (t.measurements || []).forEach(m => {
      if ((m.parameter || '').trim() !== parameter) return;
      if (_retested.size && _stabIsRetested(_retested, t, m)) return;   // a linked retest stands for this reading
      const type = (typeof _measType === 'function') ? _measType(m) : (m.type || 'scalar');
      typeCounts[type] = (typeCounts[type] || 0) + 1;

      let value = null;
      if (type === 'scalar') {
        const v = parseFloat(m.value);
        if (Number.isFinite(v)) value = v;
      } else if (type === 'time_series') {
        // Use _asmReduce from assembler.js — it knows how to read
        // m.points + apply the reduction function. We reduce ONLY if
        // there's something to reduce; an empty time-series gets
        // counted as dropped.
        if (Array.isArray(m.points) && m.points.length && typeof _asmReduce === 'function') {
          const v = parseFloat(_asmReduce(m, redTS));
          if (Number.isFinite(v)) { value = v; reducedCount.time_series++; }
        }
      } else if (type === 'distribution') {
        // A spec that names its statistic ("D90 <=35") is judged on it, so the
        // chart plots it too — a D50 line under a D90 band would put red
        // points inside the band (12y). Otherwise the user's reduction.
        const _st = (_resolveSpec(m, t.templateId).spec || {}).stat;
        if (Array.isArray(m.bins) && m.bins.length) {
          const v = flMeasNum(m, { dist: _st || redDist }).value;
          if (Number.isFinite(v)) {
            value = v; reducedCount.distribution++;
            if (_st) reducedCount.bySpec[_st] = (reducedCount.bySpec[_st] || 0) + 1;   // for the banner
          }
        }
      }
      // ordinal / categorical: value stays null. No scalar reduction
      // is meaningful for these on a time-series plot — they're
      // dropped from stability and the UI banner surfaces the count.

      if (value == null) {
        droppedCount++;
        const label = type === 'categorical' ? String(m.value == null ? '' : m.value).trim() : '';
        if (label) {
          const s = (db.samples || []).find(x => x.id === t.sampleId), b = s && s.batchId ? (db.batches || []).find(x => x.id === s.batchId) : null;
          texts.push({ date: new Date(dStr), day: dStr, label, text: true, cond: (typeof _condSummary === 'function' ? _condSummary(m) : '') || '', testId: t.id, reportName: t.reportName || t.uid || '—',
            sampleUid: s ? s.uid : null, batchUid: b ? b.uid : null, pf: _resolveSpec(m, t.templateId).spec && typeof _evalPassFail === 'function' ? _evalPassFail(m, t.templateId) : null });
        }
        return;
      }
      // Carry source identity + pass/fail so the chart can show point
      // provenance on hover and click through to the test report.
      const _samp  = db.samples.find(x => x.id === t.sampleId);
      const _batch = (_samp && _samp.batchId) ? db.batches.find(b => b.id === _samp.batchId) : null;
      const _pf    = (typeof _evalPassFail === 'function' && _resolveSpec(m, t.templateId).spec)
                      ? _evalPassFail(m, t.templateId) : null;
      const _rs = _resolveSpec(m, t.templateId);
      const _c = _rs.spec;
      const _sp = (_c && (_c.type === 'scalar' || _c.type == null) && (Number.isFinite(_c.min) || Number.isFinite(_c.max)))
        ? { min: Number.isFinite(_c.min) ? _c.min : null, max: Number.isFinite(_c.max) ? _c.max : null } : null;
      if (_sp) {
        const k = `${_sp.min}|${_sp.max}`;
        if (!specByKey.has(k)) specByKey.set(k, { ..._sp, labels: new Set(), n: 0 });
        const tmpl = _rs.source === 'template' ? _trTemplateById(t.templateId) : null;
        const e = specByKey.get(k); e.n++;
        e.labels.add(tmpl ? (tmpl.name || tmpl.uid || 'panel') : _rs.source === 'parameter' ? 'Test Method default' : 'set on the reading');
      }
      const _dbt = typeof flReadingDoubt === 'function' ? flReadingDoubt(m, t) : null;
      points.push({
        date, day: dStr, value, unit: m.unit || '', testId: t.id, spec: _sp, fullSpec: _c || null, enteredAt: t.createdAt || '',
        reportName: t.reportName || t.uid || '—', measType: type,
        sampleUid: _samp?.uid || null, batchUid: _batch?.uid || null, pf: _pf,
        // Captured run conditions (e.g. "Temperature 40 °C · Humidity 75 %"),
        // so a stability series can be split by storage condition.
        cond: (typeof _condSummary === 'function' ? _condSummary(m) : '') || '',
        // Taken under the condition its method / panel declares as the default?
        // Picks the control chart's default series on a tie (flCondDefaultScore).
        isDefault: (typeof flCondDefaultScore === 'function') ? flCondDefaultScore(m, t) : 0,
        // A reading in doubt (its instrument failed calibration): drawn hollow, and a shelf-life projection built on it
        // says so (dogfood 17 Dec, round 10: three 1-month viscosity pulls fed a "~4.5 mo" with no word).
        doubt: !!_dbt, ...(_dbt ? { doubtWhy: _dbt.short || _dbt.why || '' } : {}),   // the reason shows on hover
      });
      if (m.unit && !unit) unit = m.unit;
    });
  });
  points.sort((a, b) => a.date - b.date);
  const specs = [...specByKey.values()].map(e => ({ min: e.min, max: e.max, n: e.n, labels: [...e.labels] }));
  const agreed = specs.length === 1 ? specs[0] : null;
  // ONE POINT PER TEST DATE PER RUN CONDITION. Every reading taken on a date
  // under one condition is averaged into that date's point (value = mean, with
  // n and sd), and the readings ride along for the tooltip and readings menu.
  //
  // Until 2026-09-21 each REPLICATE was its own point here, and every
  // statistic downstream treated the three pH readings of one pull as three
  // consecutive observations — pseudo-replication. The individuals chart took
  // its sigma from within-day replicate differences (too small) and flagged
  // artefacts: Clarifying Shampoo's ambient pH showed 10 out-of-control points
  // on 53 readings and 1 on its 18 test dates. The drift fit and the shelf-life
  // confidence bound likewise claimed degrees of freedom they did not have.
  // Now every consumer — trend, control chart, insights, drift table,
  // histogram, shelf life, Stability Watch, the AI line — sees the same points
  // the Trend plot always drew, and the arms stay apart (condition is part of
  // the key, so a date both arms were pulled on is two points, one per arm).
  const byDay = new Map();
  points.forEach(p => {
    const k = p.day + '\u0000' + (p.cond || '');
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(p);
  });
  // Two reports of one day under different specs don't average: the later one stands (flSameDayOneSpec). `readings`
  // keeps them all, since the storage split (flStabApplyStorageConds) may put them on different arms.
  const _one = typeof flStabDayReadings === 'function' ? flStabDayReadings : g => g;
  const datePoints = [...byDay.values()].map(_one).map(g => {
    const vals = g.map(r => r.value);
    const n = vals.length, mean = vals.reduce((a, b) => a + b, 0) / n;
    const sd = n >= 2 ? Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1)) : 0;
    const first = g[0];
    const one = (f) => { const set = new Set(g.map(r => r[f])); return set.size === 1 ? first[f] : null; };
    return {
      // The calendar day (UTC midnight) — the same instant every reading of
      // the day maps to, so elapsed time and date labels agree.
      date: new Date(first.day), day: first.day, value: mean, unit: first.unit, n, sd, readings: g,
      testId: first.testId, reportName: first.reportName, measType: first.measType,
      spec: (g.find(r => r.spec) || {}).spec || null,
      sampleUid: one('sampleUid'), batchUid: one('batchUid'),
      pf: g.some(r => r.pf === 'fail') ? 'fail' : g.some(r => r.pf === 'pass') ? 'pass' : null,
      cond: first.cond, isDefault: first.isDefault || 0,
      doubt: g.some(r => r.doubt),
    };
  }).sort((a, b) => (a.date - b.date) || String(a.cond).localeCompare(String(b.cond)));
  const lastWithSpec = [...datePoints].reverse().find(p => p.spec);
  return {
    points: datePoints,
    // Every reading, one per replicate, for anything that genuinely needs them.
    readings: points,
    // The band: only when every reading with a spec agrees on it.
    spec: agreed ? { min: agreed.min, max: agreed.max } : { min: null, max: null },
    // 2+ different specs (e.g. two panels): listed for the UI; no band drawn.
    specVaries: specs.length > 1 ? specs : null,
    // The spec the most recent reading was judged against (for "is the latest
    // value in spec" when the specs vary).
    latestSpec: lastWithSpec ? lastWithSpec.spec : null,
    unit,
    texts: texts.sort((a, b) => a.day.localeCompare(b.day)),
    // Diagnostics consumed by the stability UI banner.
    types: typeCounts,
    reduced: reducedCount,
    dropped: droppedCount,
    hasMixedTypes: (typeCounts.time_series + typeCounts.distribution + typeCounts.ordinal + typeCounts.categorical) > 0,
  };
}

let _stabilityChart = null;
let _stabilityState = { formulationId: '', parameter: '', showControl: false };

function openStabilityView() {
  const forms = _stabilityFormulationOptions();
  if (!forms.length) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.7729fa5589", { defaultValue: "Need at least one formula with 2+ test reports across its samples to build a stability view." }) : ('Need at least one formula with 2+ test reports across its samples to build a stability view.')));
    return;
  }
  if (!_stabilityState.formulationId || !forms.some(f => f.id === _stabilityState.formulationId)) {
    _stabilityState.formulationId = forms[0].id;
    _stabilityState.parameter = '';
  }
  const formOpts = forms.map(f => `<option value="${esc(f.id)}"${_stabilityState.formulationId===f.id?' selected':''}>${esc(f.name)} (${f.testCount} tests)</option>`).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.86395a17aa", { defaultValue: "∿ Stability view — over-time plot" }) : ('∿ Stability view — over-time plot')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.5da9c9250e", { defaultValue: "<div class=\"form-grid\"> <div class=\"form-group\"> <label>Formula</label> <select id=\"stab-form\" onchange=\"_asmStabilityPickForm(this.value)\" class=\"asm-toolbar-select\" style=\"width:100%\">{{p0}}</select> <div style=\"font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px\">{{p1}} formula{{p2}} eligible (must have ≥ 2 test reports).</div> </div> <div class=\"form-group\"> <label>Parameter</label> <select id=\"stab-param\" onchange=\"_asmStabilityPickParam(this.value)\" class=\"asm-toolbar-select\" style=\"width:100%\"></select> <div id=\"stab-param-hint\" style=\"font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px\"></div> </div> </div> <div style=\"display:flex;gap:14px;align-items:center;margin-top:8px;padding:6px 10px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px\"> <label style=\"display:flex;align-items:center;gap:6px;cursor:pointer;text-transform:none;letter-spacing:0;font-weight:400;font-size:12.5px\"> <input type=\"checkbox\" id=\"stab-control\" {{p3}} onchange=\"_asmStabilityToggleControl(this.checked)\" style=\"width:14px;height:14px;cursor:pointer\" /> <strong style=\"font-weight:600\">⊿ Show control limits</strong> <span style=\"color:var(--dk-muted, #64748b)\">— overlay X̄ + ±3σ (UCL / LCL) computed from moving range; flags out-of-control points (Nelson rules 1-3).</span> </label> </div> <div style=\"position:relative;height:340px;margin-top:14px;border:1px solid var(--border);border-radius:6px;background:var(--dk-surface, #fff);padding:8px\"> <canvas id=\"stab-chart\"></canvas> </div> <div id=\"stab-info\" style=\"margin-top:10px;font-size:12px;color:var(--dk-text-3, #475569);line-height:1.5\"></div>", p0: formOpts, p1: forms.length, p2: forms.length===1?'':'s', p3: _stabilityState.showControl?'checked':'' }) : (`
    <div class="form-grid">
      <div class="form-group">
        <label>Formula</label>
        <select id="stab-form" onchange="_asmStabilityPickForm(this.value)" class="asm-toolbar-select" style="width:100%">${formOpts}</select>
        <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px">${forms.length} formula${forms.length===1?'':'s'} eligible (must have ≥ 2 test reports).</div>
      </div>
      <div class="form-group">
        <label>Parameter</label>
        <select id="stab-param" onchange="_asmStabilityPickParam(this.value)" class="asm-toolbar-select" style="width:100%"></select>
        <div id="stab-param-hint" style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px"></div>
      </div>
    </div>
    <div style="display:flex;gap:14px;align-items:center;margin-top:8px;padding:6px 10px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;text-transform:none;letter-spacing:0;font-weight:400;font-size:12.5px">
        <input type="checkbox" id="stab-control" ${_stabilityState.showControl?'checked':''} onchange="_asmStabilityToggleControl(this.checked)" style="width:14px;height:14px;cursor:pointer" />
        <strong style="font-weight:600">⊿ Show control limits</strong>
        <span style="color:var(--dk-muted, #64748b)">— overlay X̄ + ±3σ (UCL / LCL) computed from moving range; flags out-of-control points (Nelson rules 1-3).</span>
      </label>
    </div>
    <div style="position:relative;height:340px;margin-top:14px;border:1px solid var(--border);border-radius:6px;background:var(--dk-surface, #fff);padding:8px">
      <canvas id="stab-chart"></canvas>
    </div>
    <div id="stab-info" style="margin-top:10px;font-size:12px;color:var(--dk-text-3, #475569);line-height:1.5"></div>
  `)), () => true, /*wide*/ true);
  // Populate parameter list + render chart on next frame
  requestAnimationFrame(() => _asmStabilityRefresh());
}

function _asmStabilityPickForm(id) {
  _stabilityState.formulationId = id;
  _stabilityState.parameter = '';  // reset — new formulation's params may not include the old one
  _asmStabilityRefresh();
}
function _asmStabilityPickParam(name) {
  _stabilityState.parameter = name;
  _asmStabilityRefreshChart();
}
function _asmStabilityToggleControl(on) {
  _stabilityState.showControl = !!on;
  _asmStabilityRefreshChart();
}

// Compute Individuals control chart limits from a series of values.
//   σ̂ = MR̄ / d₂  with d₂ = 1.128 for moving range of pairs
//   UCL = X̄ + 3σ̂,  LCL = X̄ − 3σ̂
// Returns { mean, sigma, ucl, lcl, ucl2s, lcl2s, oocFlags } where
// oocFlags is an array (same length as values) of Nelson-rule
// violations:
//   1 = point beyond 3σ
//   2 = nine consecutive on same side of mean
//   3 = six in a row trending up or down
//   '' = in control
// opts.center === 'median' puts the centre line at the median instead of X̄.
// The rules are then judged against THAT line: R2 counts sides of whichever
// centre is drawn. (It used to re-derive only the limits for median, so the
// chart drew a median line while R2 still flagged runs "below" the mean: one
// excursion dragged X̄ up and every healthy month read as a run below it.)
function _computeIChart(values, opts) {
  const n = values.length;
  if (n < 2) return null;
  let mean = values.reduce((a, b) => a + b, 0) / n;
  if (opts && opts.center === 'median') {
    const s = values.slice().sort((a, b) => a - b);
    mean = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  }
  let mrSum = 0;
  for (let i = 1; i < n; i++) mrSum += Math.abs(values[i] - values[i-1]);
  const mrBar = mrSum / (n - 1);
  const sigma = mrBar / 1.128;
  const ucl = mean + 3 * sigma;
  const lcl = mean - 3 * sigma;
  const ucl2s = mean + 2 * sigma;
  const lcl2s = mean - 2 * sigma;
  // Nelson rules. Each point collects EVERY rule it breaks, with the direction
  // that broke it — "R1 above UCL" and "R3 six falling in a row" are what a
  // reader needs; a bare "rule 3" asks them to remember the numbering. A point
  // can break more than one at once (the end of a long run that also steps past
  // 3σ), so `rules` is a list per point.
  //   rules[i] = [{ r: '1'|'2'|'3', dir: 'above'|'below'|'up'|'down' }, …]
  // `flags[i]` stays the first rule as a bare character: it is what the AI
  // context line, the insight row and the drift table already read.
  const rules = Array.from({ length: n }, () => []);
  const hit = (i, r, dir) => { if (!rules[i].some(x => x.r === r)) rules[i].push({ r, dir }); };
  // Rule 1: beyond ±3σ
  for (let i = 0; i < n; i++) {
    if (values[i] > ucl) hit(i, '1', 'above');
    else if (values[i] < lcl) hit(i, '1', 'below');
  }
  // Rule 2: nine consecutive same side of CL
  let sameSideRun = 0; let lastSide = 0;
  for (let i = 0; i < n; i++) {
    const side = values[i] > mean ? 1 : values[i] < mean ? -1 : 0;
    if (side !== 0 && side === lastSide) sameSideRun++;
    else { sameSideRun = side !== 0 ? 1 : 0; lastSide = side; }
    // Flag the 9th + later points
    if (sameSideRun >= 9) hit(i, '2', side > 0 ? 'above' : 'below');
  }
  // Rule 3: six in a row trending up or down (strictly)
  let upRun = 1, downRun = 1;
  for (let i = 1; i < n; i++) {
    if (values[i] > values[i-1]) { upRun++; downRun = 1; }
    else if (values[i] < values[i-1]) { downRun++; upRun = 1; }
    else { upRun = 1; downRun = 1; }
    if (upRun >= 6) hit(i, '3', 'up');
    else if (downRun >= 6) hit(i, '3', 'down');
  }
  const flags = rules.map(list => (list[0] ? list[0].r : ''));
  return { mean, sigma, ucl, lcl, ucl2s, lcl2s, flags, rules, mrBar };
}

function _asmStabilityRefresh() {
  // Refresh parameter dropdown for current formulation
  const params = _stabilityParameterOptions(_stabilityState.formulationId);
  const sel = document.getElementById('stab-param');
  if (!sel) return;
  if (!params.length) {
    sel.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.75d812e540", { defaultValue: "<option value=\"\">— no numeric parameters with ≥ 2 measurements —</option>" }) : ('<option value="">— no numeric parameters with ≥ 2 measurements —</option>'));
    document.getElementById('stab-param-hint').textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.a3da699d26", { defaultValue: "This formula has no parameters measured twice yet. Run more tests, or pick a different formula." }) : ('This formula has no parameters measured twice yet. Run more tests, or pick a different formula.'));
    _asmStabilityRefreshChart();
    return;
  }
  if (!_stabilityState.parameter) _stabilityState.parameter = params[0].name;
  sel.innerHTML = params.map(p => `<option value="${esc(p.name)}"${p.name===_stabilityState.parameter?' selected':''}>${esc(p.name)} (${p.n} pts)</option>`).join('');
  document.getElementById('stab-param-hint').textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.33ff3d9b11", { defaultValue: "{{p0}} parameter{{p1}} eligible.", p0: params.length, p1: params.length===1?'':'s' }) : (`${params.length} parameter${params.length===1?'':'s'} eligible.`));
  _asmStabilityRefreshChart();
}

function _asmStabilityRefreshChart() {
  const canvas = document.getElementById('stab-chart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (_stabilityChart) { _stabilityChart.destroy(); _stabilityChart = null; }
  const info = document.getElementById('stab-info');
  if (!_stabilityState.formulationId || !_stabilityState.parameter) {
    if (info) info.innerHTML = '';
    return;
  }
  const data = _stabilityDataFor(_stabilityState.formulationId, _stabilityState.parameter);
  if (data.points.length < 2) {
    if (info) info.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.a87586bb42", { defaultValue: "<em style=\"color:var(--dk-faint, #94a3b8)\">Not enough numeric measurements (need ≥ 2).</em>" }) : ('<em style="color:var(--dk-faint, #94a3b8)">Not enough numeric measurements (need ≥ 2).</em>'));
    return;
  }
  // Trend line via OLS on (days-from-first, value)
  const t0 = data.points[0].date.getTime();
  const xs = data.points.map(p => (p.date.getTime() - t0) / (24 * 60 * 60 * 1000));
  const ys = data.points.map(p => p.value);
  const fit = (typeof _statOLS === 'function') ? _statOLS(xs, ys) : null;
  const slopePerDay = fit ? fit.slope : null;
  const slopePerMonth = slopePerDay != null ? slopePerDay * 30 : null;
  const r2 = fit ? fit.r2 : null;
  // Build Chart.js datasets — use category scale (date strings as
  // labels) since we haven't loaded a Chart.js date adapter. The
  // x-positions are evenly-spaced category indices; tooltips show
  // the actual date.
  const sigDigits = (v) => Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3)) : '—';
  const labels = data.points.map(p => p.date.toISOString().slice(0, 10));
  const values = data.points.map(p => p.value);
  const reportNames = data.points.map(p => p.reportName);
  const datasets = [{
    label: _stabilityState.parameter + (data.unit ? ` (${data.unit})` : ''),
    data: values,
    borderColor: '#2563eb', backgroundColor: 'rgba(37,99,235,0.10)',
    pointRadius: 5, pointHoverRadius: 7,
    showLine: true, tension: 0.15, fill: false,
  }];
  // Trend line — from intercept (at day 0 = first measurement) to
  // intercept + slope × days-to-last
  if (fit) {
    const trendVals = new Array(values.length);
    trendVals[0] = fit.intercept + fit.slope * xs[0];
    trendVals[trendVals.length - 1] = fit.intercept + fit.slope * xs[xs.length - 1];
    // Linearly interpolate so the line is drawn end-to-end even though
    // most intermediate cells are null (Chart.js connects nulls when
    // `spanGaps: true`).
    datasets.push({
      label: 'Trend',
      data: trendVals,
      borderColor: flInk('#94a3b8'), borderDash: [6, 4], borderWidth: 1.5,
      pointRadius: 0, showLine: true, fill: false, spanGaps: true,
    });
  }
  // Control chart computation (if toggle is on)
  const cc = _stabilityState.showControl ? _computeIChart(values) : null;
  // Override point colors when OOC: red ring for flagged
  if (cc) {
    const baseColor = '#2563eb';
    const oocColor = '#dc2626';
    datasets[0].pointBorderColor = cc.flags.map(f => f ? oocColor : baseColor);
    datasets[0].pointBackgroundColor = cc.flags.map(f => f ? oocColor : 'rgba(37,99,235,0.10)');
    datasets[0].pointBorderWidth = cc.flags.map(f => f ? 2.5 : 1);
    datasets[0].pointRadius = cc.flags.map(f => f ? 6 : 5);
  }
  // Spec / axis range — shade pass zone behind data
  const yPad = (Math.max(...values) - Math.min(...values) || Math.abs(values[0]) || 1) * 0.15;
  const yMinAuto = Math.min(...values) - yPad;
  const yMaxAuto = Math.max(...values) + yPad;
  let specAnnotations = [];
  if (data.spec.min != null) {
    specAnnotations.push({ y: data.spec.min, label: `≥ ${sigDigits(data.spec.min)}`, color: 'rgba(220, 38, 38, 0.45)' });
  }
  if (data.spec.max != null) {
    specAnnotations.push({ y: data.spec.max, label: `≤ ${sigDigits(data.spec.max)}`, color: 'rgba(220, 38, 38, 0.45)' });
  }
  // Build the horizontal-line list for the plugin: spec band (red
  // dashed) + control limits (purple dashed) if the toggle is on.
  const hLines = [...specAnnotations];
  if (cc) {
    hLines.push({ y: cc.ucl,   label: `UCL ${sigDigits(cc.ucl)}`,   color: 'rgba(124, 58, 237, 0.65)', dash: [2, 4] });
    hLines.push({ y: cc.ucl2s, label: `+2σ`,                       color: 'rgba(124, 58, 237, 0.35)', dash: [1, 3] });
    hLines.push({ y: cc.mean,  label: `X̄ ${sigDigits(cc.mean)}`,    color: 'rgba(124, 58, 237, 0.55)', dash: [] });
    hLines.push({ y: cc.lcl2s, label: `−2σ`,                       color: 'rgba(124, 58, 237, 0.35)', dash: [1, 3] });
    hLines.push({ y: cc.lcl,   label: `LCL ${sigDigits(cc.lcl)}`,   color: 'rgba(124, 58, 237, 0.65)', dash: [2, 4] });
  }
  // Chart.js with custom afterDraw to draw spec + control lines
  // (we avoid the annotation plugin since it's not loaded).
  const specPlugin = {
    id: 'specBand',
    afterDatasetsDraw(chart) {
      if (!hLines.length) return;
      const { ctx, chartArea, scales } = chart;
      hLines.forEach(a => {
        const y = scales.y.getPixelForValue(a.y);
        if (y < chartArea.top || y > chartArea.bottom) return;
        ctx.save();
        ctx.strokeStyle = a.color;
        ctx.setLineDash(a.dash != null ? a.dash : [4, 4]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(chartArea.left, y);
        ctx.lineTo(chartArea.right, y);
        ctx.stroke();
        ctx.fillStyle = a.color;
        ctx.font = 'bold 10.5px sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        const prefix = a.label.startsWith('UCL') || a.label.startsWith('LCL') || a.label.startsWith('X̄') || a.label.startsWith('+') || a.label.startsWith('−') ? '' : 'spec ';
        ctx.fillText(prefix + a.label, chartArea.right - 6, y - 3);
        ctx.restore();
      });
    }
  };
  _stabilityChart = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      // Dark-mode aware axis colors — when testing-dark is on we
      // need light text + faint grid lines for readability on the
      // dark modal background.
      scales: {
        x: {
          title: { display: true, text: 'Test date',
                   color: _testDarkMode ? '#e5e7eb' : '#1e293b' },
          ticks: { color: _testDarkMode ? flDk('#cbd5e1') : '#475569' },
          grid:  { color: _testDarkMode ? 'rgba(148,163,184,0.15)' : 'rgba(0,0,0,0.06)' },
        },
        y: {
          title: { display: true,
                   text: _stabilityState.parameter + (data.unit ? ` (${data.unit})` : ''),
                   color: _testDarkMode ? '#e5e7eb' : '#1e293b' },
          ticks: { color: _testDarkMode ? flDk('#cbd5e1') : '#475569' },
          grid:  { color: _testDarkMode ? 'rgba(148,163,184,0.15)' : 'rgba(0,0,0,0.06)' },
          suggestedMin: yMinAuto, suggestedMax: yMaxAuto,
        },
      },
      plugins: {
        legend: {
          position: 'top',
          labels: { boxWidth: 12, font: { size: 11 },
                    color: _testDarkMode ? '#e5e7eb' : '#1e293b' },
        },
        tooltip: {
          callbacks: {
            title: (items) => {
              const idx = items[0]?.dataIndex;
              const dateStr = labels[idx] || '';
              const rep = reportNames[idx] ? ` — ${reportNames[idx]}` : '';
              return dateStr + rep;
            },
            label: (ctx) => {
              if (ctx.dataset.label === 'Trend') return null;
              return `${sigDigits(ctx.parsed.y)}${data.unit ? ' ' + data.unit : ''}`;
            }
          }
        }
      }
    },
    plugins: [specPlugin]
  });
  // Info line below chart
  let trendStr = '';
  if (fit) {
    const dirArrow = slopePerMonth > 0 ? '<span class="fl-ar fl-ar-ne"></span>' : slopePerMonth < 0 ? '<span class="fl-ar fl-ar-se"></span>' : '<span class="fl-ar fl-ar-e"></span>';
    const dirCol   = Math.abs(slopePerMonth || 0) < 1e-9 ? '#94a3b8' : (slopePerMonth > 0 ? '#16a34a' : '#dc2626');
    trendStr = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.72569effc6", { defaultValue: "<strong style=\"color:{{p0}}\">{{p1}} {{p2}}{{p3}}/month</strong> · R² = {{p4}}", p0: dirCol, p1: dirArrow, p2: sigDigits(slopePerMonth), p3: data.unit ? ' ' + data.unit : '', p4: r2.toFixed(3) }) : (`<strong style="color:${dirCol}">${dirArrow} ${sigDigits(slopePerMonth)}${data.unit ? ' ' + data.unit : ''}/month</strong> · R² = ${r2.toFixed(3)}`));
  }
  const specStr = (data.spec.min != null || data.spec.max != null)
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.7b578328f7", { defaultValue: "· Spec: {{p0}}{{p1}}{{p2}}", p0: data.spec.min != null ? '≥ ' + sigDigits(data.spec.min) : '', p1: (data.spec.min != null && data.spec.max != null) ? ', ' : '', p2: data.spec.max != null ? '≤ ' + sigDigits(data.spec.max) : '' }) : (` · Spec: ${data.spec.min != null ? '≥ ' + sigDigits(data.spec.min) : ''}${(data.spec.min != null && data.spec.max != null) ? ', ' : ''}${data.spec.max != null ? '≤ ' + sigDigits(data.spec.max) : ''}`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.8ea4b7d9fb", { defaultValue: "· no numeric spec found in these measurements" }) : (' · no numeric spec found in these measurements'));
  let ccStr = '';
  if (cc) {
    const oocCount = cc.flags.filter(f => f).length;
    const ruleNames = { '1': 'beyond 3σ', '2': '9 same-side', '3': '6 trending' };
    const oocByRule = cc.flags.reduce((acc, f) => { if (f) acc[f] = (acc[f]||0) + 1; return acc; }, {});
    const oocDetail = Object.entries(oocByRule).map(([r, n]) => `${n}×${ruleNames[r] || r}`).join(', ');
    ccStr = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.6d23350ccf", { defaultValue: "<div style=\"margin-top:6px;padding-top:6px;border-top:1px dashed var(--border)\"> <strong style=\"color:var(--dk-violet-fg, #7c3aed)\">⊿ Control chart:</strong> X̄ = {{p0}}, σ̂ = {{p1}} (MR̄ = {{p2}}) · UCL = {{p3}}, LCL = {{p4}} · <strong style=\"color:{{p5}}\">{{p6}} out-of-control point{{p7}}</strong>{{p8}} </div>", p0: sigDigits(cc.mean), p1: sigDigits(cc.sigma), p2: sigDigits(cc.mrBar), p3: sigDigits(cc.ucl), p4: sigDigits(cc.lcl), p5: oocCount?(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.27170847d5", { defaultValue: "var(--dk-red-fg, #dc2626)" }) : ('var(--dk-red-fg, #dc2626)')):(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.915e6f02fa", { defaultValue: "var(--dk-green-fg, #16a34a)" }) : ('var(--dk-green-fg, #16a34a)')), p6: oocCount, p7: oocCount===1?'':'s', p8: oocCount?` (${oocDetail})`:'' }) : (`<div style="margin-top:6px;padding-top:6px;border-top:1px dashed var(--border)">
      <strong style="color:var(--dk-violet-fg, #7c3aed)">⊿ Control chart:</strong>
      X̄ = ${sigDigits(cc.mean)}, σ̂ = ${sigDigits(cc.sigma)} (MR̄ = ${sigDigits(cc.mrBar)}) ·
      UCL = ${sigDigits(cc.ucl)}, LCL = ${sigDigits(cc.lcl)} ·
      <strong style="color:${oocCount?'var(--dk-red-fg, #dc2626)':'var(--dk-green-fg, #16a34a)'}">${oocCount} out-of-control point${oocCount===1?'':'s'}</strong>${oocCount?` (${oocDetail})`:''}
    </div>`));
  }
  if (info) info.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.02820db6c2", { defaultValue: "<strong>{{p0}} measurements</strong> from {{p1}} <span class=\"fl-ar fl-ar-e\"></span> {{p2}}{{p3}}{{p4}}{{p5}}", p0: data.points.length, p1: data.points[0].date.toISOString().slice(0,10), p2: data.points[data.points.length-1].date.toISOString().slice(0,10), p3: trendStr ? ' · ' + trendStr : '', p4: specStr, p5: ccStr }) : (`<strong>${data.points.length} measurements</strong> from ${data.points[0].date.toISOString().slice(0,10)} <span class="fl-ar fl-ar-e"></span> ${data.points[data.points.length-1].date.toISOString().slice(0,10)}${trendStr ? ' · ' + trendStr : ''}${specStr}${ccStr}`));
}

// ---- Test compare ---------------------------------------------------
// The Test Compare workspace lives in js/views/testing-compare.js
// (extracted to keep this file maintainable). It references the shared
// helpers below (_resolveSpec, _evalPassFail, _measType, …) at runtime.
function renderTesting() {
  _updateTestHeaderCount(db.testResults.length);   // count now lives in the page title
  // Dark-mode toggle removed from the top banner — was visually
  // out of place on a list/table page and easy to hit by mistake.
  // The toggle still lives inside the Compare workspace where dark
  // mode actually helps the chart-heavy panels read better.
  // Strip the body.testing-dark class so this list page is always
  // light, even if the user enabled dark from Compare/Stability.
  // localStorage preference is left intact — re-entering Compare/
  // Stability still restores the dark theme.
  document.body.classList.remove('testing-dark');
  // One blue button per top bar, the "+ New" (11 Dec, Jun: "Tests list view has many blue buttons"). Stability view and
  // Compare are views like Analyze elsewhere: secondary, with a blue count pill when rows are checked.
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.e0dba5e1bd", { defaultValue: "<button id=\"test-stability-btn\" data-keep-selection class=\"btn btn-secondary\" onclick=\"testStabilityAction()\"><img class=\"emoji-icon\" src=\"icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00\" alt=\"\"> Stability view<span class=\"sel-pill\" data-selcount=\"all-test-tbody\"></span></button> <button id=\"test-compare-btn\" data-keep-selection class=\"btn btn-secondary\" onclick=\"testCompareAction()\"><span class=\"fl-compare\" aria-hidden=\"true\"></span> Compare<span class=\"sel-pill\" data-selcount=\"all-test-tbody\"></span></button> {{p0}} <button class=\"btn btn-primary\" onclick=\"openNewTestReportPicker()\" aria-label=\"New Test Report\">+<span class=\"tb-cta-label\">&nbsp;Test Report</span></button>", p0: typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'test-table', csvFilename: 'test-reports', pdfOnclick: "printTable('test-table','Test Reports')", btnClass: 'btn btn-secondary',
      importTitle: 'Bring results in from Excel, or take the current view out (CSV, Excel, PDF)',
      importItems: `
        <button onclick="_closeAllCardKebabs();openPasteResultsModal()">${ICON.upload} Paste results from Excel…</button>` }) : '' }) : (`
    <button id="test-stability-btn" data-keep-selection class="btn btn-secondary" onclick="testStabilityAction()"><img class="emoji-icon" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt=""> Stability view<span class="sel-pill" data-selcount="all-test-tbody"></span></button>
    <button id="test-compare-btn" data-keep-selection class="btn btn-secondary" onclick="testCompareAction()"><span class="fl-compare" aria-hidden="true"></span> Compare<span class="sel-pill" data-selcount="all-test-tbody"></span></button>
    ${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'test-table', csvFilename: 'test-reports', pdfOnclick: "printTable('test-table','Test Reports')", btnClass: 'btn btn-secondary',
      importTitle: 'Bring results in from Excel, or take the current view out (CSV, Excel, PDF)',
      importItems: `
        <button onclick="_closeAllCardKebabs();openPasteResultsModal()">${ICON.upload} Paste results from Excel…</button>` }) : ''}
    <button class="btn btn-primary" onclick="openNewTestReportPicker()" aria-label="New Test Report">+<span class="tb-cta-label">&nbsp;Test Report</span></button>
  `));
  const viewToggle = lsViewToggleHtml(_testViewMode, 'setTestViewMode');
  const groupSelector = _testViewMode === 'group'
    ? `<span class="ing-group-ctl">${lsGroupFieldHtml(_TEST_GROUP_OPTIONS, _testGroupField, 'setTestGroupField')
      + lsGroupColSortHtml(_testGroupColumnSort, 'setTestGroupColumnSort')}</span>`
    : '';
  const activeCount = _testActiveFilterCount();
  const initialSorted = _sortTestResults(db.testResults);
  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.894f9a18c4", { defaultValue: "{{p0}} <div class=\"card list-card\"> <div class=\"card-header\"> <div class=\"ing-toolbar\" style=\"display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1\"> <span class=\"ing-search-wrap\"><input id=\"tr-filter-q\" type=\"text\" placeholder=\"Search & filter\" value=\"{{p1}}\" oninput=\"flFilterDebounced('test', filterTestResults)\" title=\"Search, or a query: Viscosity > 100 AND lab == QC. Fields: reportName, performedBy, lab, sampleUid, batchUid.\" /><button type=\"button\" class=\"ing-search-clear\" onclick=\"_sfClear('tr-filter-q')\" title=\"Clear search\" aria-label=\"Clear search\">✕</button><button type=\"button\" class=\"ing-search-info\" aria-label=\"Search and filter help\" data-help=\"<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by report / lab / sample / formula, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• Viscosity &gt; 100 AND lab == 'QC'</div><div>• Opacity &gt;= 0.8</div><div>• instrument contains Brookfield</div><div style='margin-top:8px;opacity:.8'>Each measurement parameter is a field. Other: reportName, performedBy, lab, instrument, sample, batch, formula, measurements, controlSample.</div>\" onmouseenter=\"_ingSearchInfoEnter(this)\" onmouseleave=\"_ingSearchInfoHide()\" onclick=\"_ingSearchInfoToggle(this)\"><span class=\"fl-info\" aria-hidden=\"true\" style=\"width:15px;height:15px\"></span></button></span> {{p2}} <button id=\"test-filter-toggle\" class=\"btn btn-secondary btn-sm ing-filter-btn\" onclick=\"toggleTestFilterRow()\" title=\"Show filters\" aria-label=\"Filter\">{{p3}}{{p4}}</button> {{p5}} {{p6}} </div> </div> {{p7}} <div id=\"test-search-status\" style=\"display:none\"></div> <div id=\"test-bulk-bar-wrap\">{{p8}}</div> <div id=\"test-table-region\" style=\"display:{{p9}}\">{{p10}}</div> <div id=\"test-visual-region\" style=\"display:{{p11}}\">{{p12}}</div> </div>", p0: _testDashboardHtml(), p1: esc(_testSearchQuery), p2: groupSelector, p3: ICON.funnel, p4: activeCount ? ` <span class="ing-filter-badge">${activeCount}</span>` : '', p5: viewToggle, p6: _testResultsToolbarHtml(), p7: _testFilterRowHtml(), p8: _bulkBarHtml('all-test-tbody', null, '<button class="btn btn-secondary btn-sm" onclick="asmSendSelectionToDoe(\'test\', getBulkSelected(\'all-test-tbody\'))" title="Open these test reports in the DOE Matrix, one row per report (measurements as responses), scoped to your selection"><span class="fl-ar fl-ar-ne" aria-hidden="true"></span> Send to DOE</button><button class="btn btn-secondary btn-sm" onclick="bulkExportTests()" title="Export the selected test reports to CSV, one row per measurement, with report metadata + pass/fail.">'+(typeof ICON!=="undefined"&&ICON.export?ICON.export:"")+' Export CSV</button><button class="btn btn-secondary btn-sm" onclick="openSpecChangeModal({ reportIds: getBulkSelected(\'all-test-tbody\'), origin: \'list\' })" title="Change a parameter\u2019s spec on the selected reports only">Change spec…</button>'), p9: _testViewMode==='table'?'':'none', p10: _renderTestTableHtml(initialSorted, { headOnly: _testViewMode !== 'table' }), p11: _testViewMode==='table'?'none':'', p12: _testViewMode==='table'?'':_renderTestVisualContent(initialSorted) }) : (`
    ${_testDashboardHtml()}
    <div class="card list-card">
      <div class="card-header">
        <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
          <span class="ing-search-wrap"><input id="tr-filter-q" type="text" placeholder="Search & filter" value="${esc(_testSearchQuery)}" oninput="flFilterDebounced('test', filterTestResults)" title="Search, or a query: Viscosity > 100 AND lab == QC. Fields: reportName, performedBy, lab, sampleUid, batchUid." /><button type="button" class="ing-search-clear" onclick="_sfClear('tr-filter-q')" title="Clear search" aria-label="Clear search">✕</button><button type="button" class="ing-search-info" aria-label="Search and filter help" data-help="<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by report / lab / sample / formula, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• Viscosity &gt; 100 AND lab == 'QC'</div><div>• Opacity &gt;= 0.8</div><div>• instrument contains Brookfield</div><div style='margin-top:8px;opacity:.8'>Each measurement parameter is a field. Other: reportName, performedBy, lab, instrument, sample, batch, formula, measurements, controlSample.</div>" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
          ${groupSelector}
          <button id="test-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleTestFilterRow()" title="Show filters" aria-label="Filter">${ICON.funnel}${activeCount ? ` <span class="ing-filter-badge">${activeCount}</span>` : ''}</button>
          ${viewToggle}
          ${_testResultsToolbarHtml()}
        </div>
      </div>
      ${_testFilterRowHtml()}
      <div id="test-search-status" style="display:none"></div>
      <div id="test-bulk-bar-wrap">${_bulkBarHtml('all-test-tbody', null, '<button class="btn btn-secondary btn-sm" onclick="asmSendSelectionToDoe(\'test\', getBulkSelected(\'all-test-tbody\'))" title="Open these test reports in the DOE Matrix, one row per report (measurements as responses), scoped to your selection"><span class="fl-ar fl-ar-ne" aria-hidden="true"></span> Send to DOE</button><button class="btn btn-secondary btn-sm" onclick="bulkExportTests()" title="Export the selected test reports to CSV, one row per measurement, with report metadata + pass/fail.">'+(typeof ICON!=="undefined"&&ICON.export?ICON.export:"")+' Export CSV</button><button class="btn btn-secondary btn-sm" onclick="openSpecChangeModal({ reportIds: getBulkSelected(\'all-test-tbody\'), origin: \'list\' })" title="Change a parameter\u2019s spec on the selected reports only">Change spec…</button>')}</div>
      <div id="test-table-region" style="display:${_testViewMode==='table'?'':'none'}">${_renderTestTableHtml(initialSorted, { headOnly: _testViewMode !== 'table' })}</div>
      <div id="test-visual-region" style="display:${_testViewMode==='table'?'none':''}">${_testViewMode==='table'?'':_renderTestVisualContent(initialSorted)}</div>
    </div>
  `));
  if (_testSearchQuery || _testActiveFilterCount()) filterTestResults();
  requestAnimationFrame(() => {
    applyColConfig('test-table','testing'); _stripeTestRows(); _trSyncSel();
    // Drill-out / come-back at the Group-view card level (mirrors the
    // measurement-row flash inside a single report's detail, above). Only
    // fires in Group view, since that's the only mode with a per-group
    // Compare/Stability button to have launched from.
    if (_trGroupReturnFlash && _testViewMode === 'group') {
      const key = _trGroupReturnFlash.key;
      _trGroupReturnFlash = null;
      const col = document.querySelector(`#all-test-tbody [data-fl-group="${CSS.escape(key)}"]`);
      if (col && typeof flPaintRowFlash === 'function') {
        col.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        flPaintRowFlash(col, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
      }
    }
    // Table / Cards (and Group via the shared top-bar buttons): flash every
    // report that was selected when Compare/Stability launched, still
    // present after whatever filter state is live now. Same shape as the
    // saved-edit flash below — scroll to the first, flash the rest in place.
    if (_trSelReturnFlash) {
      const ids = _trSelReturnFlash.ids || [];
      _trSelReturnFlash = null;
      const els = ids.map(id => document.querySelector(`#all-test-tbody [data-row-id="${CSS.escape(id)}"]`)).filter(Boolean);
      els.forEach((el, i) => {
        if (i === 0 && typeof flFlashRow === 'function') flFlashRow(el, 2500);
        else if (typeof flPaintRowFlash === 'function') flPaintRowFlash(el, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
      });
    }
  });
}

// Extract a short representative value string for a measurement, suitable
// for embedding in a chip. Returns '' (not null) when the measurement has
// no value yet (untested) or the type doesn't reduce to a scalar — the
// chip renderer treats falsy as "show name only."
//
// Reduction matches the Stability workspace:
//   scalar      → parseFloat(m.value), formatted to 2-3 sig figs
//   ordinal     → the value string as-is ("HB", "4B")
//   categorical → the value string as-is ("pass", "cloudy")
//   time_series → _asmReduce 'final' (last point of the curve)
//   distribution → _asmReduce 'D50' (median bin)
function _measDisplayValueShort(m) {
  if (!m) return '';
  const type = _measType(m);
  const fmtNum = (v) => {
    const a = Math.abs(v);
    if (a === 0) return '0';
    if (a >= 100) return String(+v.toFixed(1));
    if (a >= 1)   return String(+v.toFixed(2));
    return String(+v.toFixed(3));
  };
  if (type === 'scalar') {
    const v = parseFloat(m.value);
    return Number.isFinite(v) ? fmtNum(v) : '';
  }
  if (type === 'ordinal' || type === 'categorical') {
    return (m.value || '').toString().trim();
  }
  if (type === 'time_series') {
    if (Array.isArray(m.points) && m.points.length && typeof _asmReduce === 'function') {
      const v = parseFloat(_asmReduce(m, 'final'));
      if (Number.isFinite(v)) return fmtNum(v);
    }
    return '';
  }
  if (type === 'distribution') {
    if (Array.isArray(m.bins) && m.bins.length) {
      // Its D50 bin (flMeasNum — _asmReduce's middle-bin stand-in is not a
      // D50); with none, its bins (13s) — it showed nothing, so a list chip
      // read as the name alone and the Columns view as "not measured".
      const v = (typeof flMeasNum === 'function') ? flMeasNum(m).value : NaN;
      if (Number.isFinite(v)) return fmtNum(v);
      return m.bins.slice(0, 3).map(b => `${b.label} ${b.value}`).join(' · ') + (m.bins.length > 3 ? ' …' : '');
    }
    return '';
  }
  return '';
}

// Compact chip-row summary for the Measurements column on the test list.
// Each chip is `name value unit` so a user can scan reports for "the one
// with viscosity ~1500" without clicking ▶ Expand. The bare-count
// rendering this replaced was scan-hostile.
//
// Trade-offs picked here:
//   - Cap at MAX_CHIPS to keep the column from blowing the row height on
//     reports with 20+ params. Overflow shown as "+N more" with a tooltip
//     listing the rest (names only — value-aware tooltip would re-do the
//     reduction work here, deferred).
//   - Parameters are de-duplicated by name (replicates share a parameter
//     name; we show ONE chip with the first non-empty value rather than
//     "pH 7.2 · pH 7.3 · pH 7.1" for a triplicate run — mean+stdev rollup
//     is already visible inside the test detail's replicate card).
//   - Time-series / distribution measurements reduce to a representative
//     scalar via the same logic Stability uses (final / D50).
//   - Untested measurements (parameter set, value blank) render as
//     name-only chips — still useful for "what's planned" scanning.
//   - The count is preserved as the cell's title attribute (tooltip) so
//     the sortable column (sort key = measurementsCount) still reads as
//     "this many measurements" on hover.
//   - Cell width capped at 320px so a busy report doesn't shove the
//     Pass/Fail and Actions columns off-screen.
// Collapse replicate measurements of the same parameter for compact list/card
// summaries, so 3 Viscosity rows read as one entry (×3 + mean) instead of
// "Viscosity · Viscosity · Viscosity". Returns ordered
//   [{ name, count, rep, mean, unit }]
// where `rep` is the first row that carries a display value, `count` is how many
// rows share the parameter name, and `mean` is the scalar-replicate average
// (null for a single reading or a non-scalar group).
function _dedupMeasParams(measurements) {
  const order = [];
  const groups = new Map();
  for (const m of (measurements || [])) {
    const name = (m?.parameter || '').trim() || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.8e7b856345", { defaultValue: "(empty)" }) : ('(empty)'));
    if (!groups.has(name)) { groups.set(name, { name, rows: [] }); order.push(name); }
    groups.get(name).rows.push(m);
  }
  return order.map(name => {
    const g = groups.get(name);
    const rep = g.rows.find(m => _measDisplayValueShort(m)) || g.rows[0];
    let mean = null;
    if (g.rows.length > 1) {
      const nums = g.rows
        .filter(m => (typeof _measType === 'function' ? _measType(m) : (m.type || 'scalar')) === 'scalar')
        .map(m => parseFloat(m.value)).filter(Number.isFinite);
      if (nums.length >= 2) mean = nums.reduce((a, b) => a + b, 0) / nums.length;
    }
    return { name, count: g.rows.length, rep, mean, unit: (rep && rep.unit) || '' };
  });
}

// The Measurements cell as text: every parameter for a file, the first `max` then "+N more" for a print, as on screen.
function _testMeasExportText(measurements, max) {
  const groups = _dedupMeasParams(measurements || []);
  if (!groups.length) return '—';
  const one = g => {
    if (g.count > 1) return `${g.name} ×${g.count}`;
    const v = _measDisplayValueShort(g.rep), u = String(g.unit || '').trim();
    return g.name + (v ? ` ${v}${u ? ' ' + u : ''}` : '');
  };
  const shown = max ? groups.slice(0, max) : groups;
  return shown.map(one).join('; ') + (groups.length > shown.length ? `; +${groups.length - shown.length} more` : '');
}

function _testMeasSummaryChipsHtml(measurements, testId) {
  const meas = measurements || [];
  if (!meas.length) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  // Replicates of one parameter collapse to a single chip (×N + the mean for a
  // scalar replicate set) instead of repeating the name — see _dedupMeasParams.
  const groups = _dedupMeasParams(meas);
  const order  = groups.map(g => g.name);

  // One line (build 31o): up to 2 chips that SHRINK name-first (full text in
  // each chip's tooltip) plus a "+N more" that never shrinks. Four wrapping
  // chips made every list row ~105px tall in a 225px column, against the
  // list's single-line-rows rule; three on one line cut names to "G…".
  const MAX_CHIPS = 2;
  const shown = groups.slice(0, MAX_CHIPS);
  const rest  = order.slice(MAX_CHIPS);

  const chipHtml = (g) => {
    // A single reading shows its actual value; a replicate group has no single
    // "value" (the mean would be misleading in a one-line summary) so it shows
    // just the parameter + ×N — the report's Replicate statistics card carries
    // the mean ± SD.
    let valSpan = '';
    if (g.count === 1) {
      const val = _measDisplayValueShort(g.rep);
      const unit = (g.unit || '').toString().trim();
      if (val) valSpan = `<span style="flex:0 0 auto;white-space:nowrap"><span style="color:var(--dk-text, #0f172a);font-weight:500">${esc(val)}</span>${unit ? ` <span translate="no" style="color:var(--dk-faint, #94a3b8)">${esc(unit)}</span>` : ''}</span>`;
    }
    const repTag = g.count > 1 ? `<span style="flex:0 0 auto;color:var(--dk-faint, #94a3b8);font-weight:400" title="${g.count} replicate readings — see the report for mean ± SD">×${g.count}</span>` : '';
    const tip = `${g.name}${g.count === 1 ? (() => { const v = _measDisplayValueShort(g.rep); return v ? ': ' + v + (g.unit ? ' ' + g.unit : '') : ''; })() : ` ×${g.count}`}`;
    // The NAME gives way first (ellipsis); the value and unit never truncate —
    // "Visc… 94 KU" reads, "Viscosi…" does not.
    return `<span title="${esc(tip)}" style="display:inline-flex;gap:4px;flex:0 1 auto;min-width:0;padding:1px 7px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:4px;font-size:11px;color:var(--dk-text-3, #475569);white-space:nowrap;max-width:200px;overflow:hidden;vertical-align:middle"><span style="flex:0 1 auto;min-width:18px;overflow:hidden;text-overflow:ellipsis">${esc(g.name)}</span>${valSpan}${repTag}</span>`;
  };

  // "+N more" — click triggers the same Expand-row toggle the Expand
  // button on the right-hand side of the row uses, so the user sees the
  // full measurement table inline. testId is required for the wiring;
  // when callers don't pass it (defensive), the chip stays informational
  // with a title tooltip and no click action.
  const overflow = rest.length
    ? (testId
        ? `<span onclick="event.stopPropagation();_expandTestFromChip('${escJsAttr(testId)}')" title="${esc(rest.join(', '))}, click to expand" style="display:inline-block;flex:0 0 auto;white-space:nowrap;padding:1px 7px;font-size:11px;color:var(--primary);cursor:pointer;vertical-align:middle;text-decoration:underline;text-decoration-style:dotted">+${rest.length} more</span>`
        : `<span title="${esc(rest.join(', '))}" style="display:inline-block;flex:0 0 auto;white-space:nowrap;padding:1px 7px;font-size:11px;color:var(--dk-faint, #94a3b8);vertical-align:middle">+${rest.length} more</span>`)
    : '';
  return `<div style="display:flex;flex-wrap:nowrap;gap:4px;align-items:center;max-width:320px;min-width:0;overflow:hidden">${shown.map(chipHtml).join('')}${overflow}</div>`;
}

// Wrapper called by the "+N more" chip — finds the Expand button on
// the same row and calls its toggle handler. Kept as its own function so
// the inline onclick handler doesn't have to do DOM lookups inline.
function _expandTestFromChip(testId) {
  // The Expand button doesn't carry an id we can target directly, so
  // search every button on the page whose onclick mentions this test's
  // expand call. There's at most one per test, so this is O(visible rows).
  const btns = document.querySelectorAll('button[onclick*="toggleTestMeasurements"]');
  for (const b of btns) {
    const oc = b.getAttribute('onclick') || '';
    if (oc.includes(`'${testId}'`) || oc.includes(`"${testId}"`)) {
      toggleTestMeasurements(testId, b);
      return;
    }
  }
}

// The instruments its readings name, themselves or through their test method; the report's own field alone read "—" on
// most reports (dogfood 28 Dec). The first, then how many more.
function _trInstrumentTd(t) {
  const used = _trInstrumentsUsed(t).map(x => ({ ...x, name: x.name || ((db.equipment || []).find(e => e && e.id === x.equipmentId) || {}).name || '' })).filter(x => x.name);
  if (!used.length) return '<td>—</td>';
  const all = used.map(x => x.name).join(', '), one = used[0];
  return `<td style="max-width:150px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(all)}" data-export-value="${esc(all)}">${used.length > 1 ? `<span style="color:var(--text-muted);float:right;margin-left:4px">+${used.length - 1}</span>` : ''}${typeof equipmentRefHtml === 'function' ? equipmentRefHtml(one.name, one.equipmentId, { withGlyph: false }) : esc(one.name)}</td>`;
}

function renderAllTestRows(tests) {
  tests = sortData(tests, 'testing', (t, col) => {
    if (col === 'sampleUid') return db.samples.find(x => x.id === t.sampleId)?.uid || '';
    if (col === 'batchUid') { const s = db.samples.find(x => x.id === t.sampleId); const b = s && s.batchId ? db.batches.find(x => x.id === s.batchId) : null; return b?.uid || ''; }
    if (col === 'formulationName') {
      const s = db.samples.find(x => x.id === t.sampleId);
      return s ? (db.formulations.find(x => x.id === s.formulationId)?.name || '') : '';
    }
    if (col === 'measurementsCount') return (t.measurements||[]).length;
    if (col === 'instrument') return _trInstrumentsUsed(t).map(x => x.name).join(', ');
    return t[col] ?? '';
  });
  if (!tests.length) return '<tr class="empty-row"><td colspan="14">No test reports yet. Add via sample detail pages.</td></tr>';
  return tests.map(t => {
    const s = db.samples.find(x => x.id === t.sampleId);
    const f = s ? db.formulations.find(x => x.id === s.formulationId) : null;
    const b = s && s.batchId ? db.batches.find(x => x.id === s.batchId) : null;
    const meas = t.measurements || [];
    const measRows = meas.length
      ? meas.map(m => `<tr style="background:var(--dk-subtle, #f8fafc)">
          <td style="padding:6px 10px;font-size:12px;color:var(--dk-text-3, #475569)">${esc(m.parameter||'')}</td>
          <td style="padding:6px 10px;font-size:12px;color:var(--dk-text-3, #475569)">${esc(({ scalar: 'Number', time_series: 'Curve', distribution: 'Distribution', ordinal: 'Ranked', categorical: 'Text' })[_measType(m)] || '')}</td>
          <td style="padding:6px 10px;font-size:12px;color:var(--dk-text-3, #475569)">${esc(_measResultText(m, t.templateId))}</td>
          <td style="padding:6px 10px;font-size:12px;color:var(--dk-text-3, #475569)">${esc(m.unit||'')}</td>
          <td style="padding:6px 10px;font-size:12px;color:var(--dk-text-3, #475569)">${esc(m.method||'')}</td>
          <td style="padding:6px 10px;font-size:12px;color:var(--dk-text-3, #475569)" colspan="4">${esc(m.notes||'')}</td>
        </tr>`).join('')
      : `<tr style="background:var(--dk-subtle, #f8fafc)"><td colspan="9" style="padding:8px 10px;font-size:12px;color:var(--dk-faint, #94a3b8)">No measurements recorded.</td></tr>`;
    return `<tr data-row-id="${t.id}">
      ${bulkCheckboxTd(t.id, 'all-test-tbody', _testSelectedIds.includes(t.id))}
      <td data-export-value="${esc(t.uid || '')}">${uidNavBadge(t.uid, 'test-detail', t.id)}${flNameLockHtml(_projectOfRecord(t), flRowLockSpot('testing') !== 'id')}</td>
      <td>${s ? `<a class="sample-cell-link" onclick="navigate('sample-detail','${s.id}')" data-sample-popover-id="${s.id}">${esc(s.uid||s.id)}</a>` : '—'}</td>
      <td>${s && s.batchId ? batchCellHtml(s.batchId, b ? (b.uid || b.id) : undefined) : '—'}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : ''}</td>
      <td>${(function(){ const _pr = _projectOfRecord(t); return _pr ? `<a class="proj-chip" onclick="event.stopPropagation();navigate('project-detail','${_pr.id}')"><span data-export-skip aria-hidden="true">▣</span> ${esc(_pr.name)}${flProjLockHtml(_pr)}</a>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'; })()}</td>
      <td>${flNameLockHtml(_projectOfRecord(t), flRowLockSpot('testing') !== 'name', true)}<a style="color:var(--primary);cursor:pointer" onclick="navigate('test-detail','${t.id}')">${esc(t.reportName||'(unnamed report)')}</a></td>
      <td>${formulaCellHtml(s?.formulationId, f?.name)}</td>
      <td>${esc(String(t.testDate||'—'))}</td>
      <td>${esc(t.performedBy||'—')}</td>
      <td>${esc(t.lab||'—')}</td>
      ${_trInstrumentTd(t)}
      <td title="${meas.length} measurement${meas.length === 1 ? '' : 's'}" data-print-value="${esc(_testMeasExportText(meas, 2))}" data-export-value="${esc(_testMeasExportText(meas))}">${_testMeasSummaryChipsHtml(meas, t.id)}</td>
      <td>${_passFailRollupChip(meas, t.templateId, t) || '<span style="color:var(--dk-dim, #cbd5e1);font-size:11px">—</span>'}${typeof flReviewBadgeHtml === 'function' ? flReviewBadgeHtml('testResult', t) : ''}</td>
      <td data-col="expand" style="white-space:nowrap;text-align:right">${rowActionKebabHtml([
        { label: 'Expand / collapse measurements', icon: '<span class="fl-tri fl-tri-down"></span>', onclick: `toggleTestMeasurements('${t.id}')` },
        { label: 'Duplicate', icon: ICON.dup, onclick: `duplicateTestResultUI('${t.id}')` },
      ])}</td>
    </tr>
    <tr id="meas-expand-${t.id}" style="display:none">
      <td colspan="14" style="padding:0 0 0 32px;background:var(--dk-raised, #f1f5f9)">
        <div style="padding:8px 16px 12px 0;display:grid;grid-template-columns:${meas.filter(m=>_trIsPlainNumber(m)).length>=2?'1fr 1fr':'1fr'};gap:16px;align-items:start">
          <div>
            <div style="font-size:12px;font-weight:600;color:var(--dk-muted, #64748b);margin-bottom:6px">Measurements — ${esc(t.reportName||t.uid)}</div>
            <table style="width:100%;border-collapse:collapse;font-size:12px">
              <thead><tr style="background:var(--dk-raised-2, #e2e8f0)">
                <th style="padding:5px 10px;text-align:left;font-weight:400;color:var(--dk-text-3, #475569)">Parameter</th>
                <th style="padding:5px 10px;text-align:left;font-weight:400;color:var(--dk-text-3, #475569)">Type</th>
                <th style="padding:5px 10px;text-align:left;font-weight:400;color:var(--dk-text-3, #475569)">Value</th>
                <th style="padding:5px 10px;text-align:left;font-weight:400;color:var(--dk-text-3, #475569)">Unit</th>
                <th style="padding:5px 10px;text-align:left;font-weight:400;color:var(--dk-text-3, #475569)">Method</th>
                <th style="padding:5px 10px;text-align:left;font-weight:400;color:var(--dk-text-3, #475569)">Notes</th>
              </tr></thead>
              <tbody>${measRows}</tbody>
            </table>
          </div>
          ${meas.filter(m=>_trIsPlainNumber(m)).length>=2?`
          <div>
            <div style="font-size:12px;font-weight:600;color:var(--dk-muted, #64748b);margin-bottom:6px">Numerical Values</div>
            <div style="position:relative;height:${Math.max(120, meas.filter(m=>_trIsPlainNumber(m)).length*28)}px">
              <canvas id="chart-meas-${t.id}"></canvas>
            </div>
          </div>` : ''}
        </div>
      </td>
    </tr>`;
  }).join('');
}

function _testTextMatch(t, q) {
  const s = t.sampleId ? db.samples.find(x => x.id === t.sampleId) : null;
  const b = s?.batchId ? db.batches.find(x => x.id === s.batchId) : null;
  const fid = t.formulationId || s?.formulationId || b?.formulationId;
  const f = fid ? db.formulations.find(x => x.id === fid) : null;
  return [t.uid, t.reportName, t.performedBy, t.lab, s?.uid, b?.uid, f?.uid, f?.name]
      .some(v => (v || '').toLowerCase().includes(q)) ||
    (t.measurements || []).some(m => (m.parameter || '').toLowerCase().includes(q));
}

function filterTestResults() {
  _testSearchQuery = document.getElementById('tr-filter-q')?.value || '';
  const rawQ = _testSearchQuery.trim();
  let filtered = db.testResults;
  // Smart-query branch via shared engine
  const smart = (typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, db.testResults, _smartTestResultView, _smartTestResultVocab)
    : { filtered: db.testResults, isSmart: false, error: '', analysis: null };
  if (smart.isSmart) {
    filtered = smart.filtered;
  } else if (rawQ) {
    const q = rawQ.toLowerCase();
    filtered = filtered.filter(t => _testTextMatch(t, q));
  }
  _renderSmartStatusInto('test-search-status', smart);
  if (_testFilters.lab.size)         filtered = filtered.filter(t => _testFilters.lab.has(t.lab));
  if (_testFilters.performedBy.size) filtered = filtered.filter(t => _testFilters.performedBy.has(t.performedBy));
  if (_testFilters.formulationId.size) filtered = filtered.filter(t => {
    const s = db.samples.find(x => x.id === t.sampleId);
    return s && _testFilters.formulationId.has(s.formulationId);
  });
  if (_testFilters.passfail.size) filtered = filtered.filter(t =>
    _testFilters.passfail.has(_testRollupStatus(t.measurements, t.templateId, t))
  );
  const sorted = _sortTestResults(filtered);
  const tableRegion = document.getElementById('test-table-region');
  // Only render the table in table mode — its tbody shares the id 'all-test-tbody'
  // with the cards grid, so keeping both in the DOM would duplicate the id and
  // break selection reads (getElementById returns the hidden table).
  if (tableRegion) tableRegion.innerHTML = _renderTestTableHtml(sorted, { headOnly: _testViewMode !== 'table' });
  const visualRegion = document.getElementById('test-visual-region');
  if (visualRegion) visualRegion.innerHTML = _renderTestVisualContent(sorted);
  applyColConfig('test-table','testing');
  _stripeTestRows();   // after applyColConfig — it rewrites rows and would drop the band classes
  _trSyncSel();        // boxes re-render checked from _testSelectedIds → sync outline + pill + bar
  _updateTestFilterBadge();
  _updateTestHeaderCount(db.testResults.length, filtered.length);
  _persistTestFilters();
}

function toggleTestMeasurements(testId, btn) {
  const row = document.getElementById('meas-expand-' + testId);
  if (!row) return;
  const expanded = row.style.display !== 'none';
  row.style.display = expanded ? 'none' : '';
  // btn is optional now (the row action moved into a ⋮ kebab whose button
  // closes on click); update the caret label only when an inline button is passed.
  if (btn) btn.innerHTML = expanded ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.f75fa071c1", { defaultValue: "<span class=\"fl-tri fl-tri-right\"></span> Expand" }) : ('<span class="fl-tri fl-tri-right"></span> Expand')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.53feef000d", { defaultValue: "<span class=\"fl-tri fl-tri-down\"></span> Collapse" }) : ('<span class="fl-tri fl-tri-down"></span> Collapse'));
  if (!expanded) {
    const t = db.testResults.find(x => x.id === testId);
    if (!t) return;
    const numerical = (t.measurements||[]).filter(_trIsPlainNumber);
    if (numerical.length >= 2) {
      requestAnimationFrame(() => chartHBar(
        'meas-' + testId, 'chart-meas-' + testId,
        numerical.map(m => m.parameter),
        numerical.map(m => parseFloat(m.value)),
        '#f9a8d4',
        numerical[0]?.unit || ''
      ));
    }
  }
}

function renderTestRows(tests, sId) {
  if (!tests.length) return '<tr class="empty-row"><td colspan="7">No test reports yet. Click "+ Add Test Report" to start.</td></tr>';
  const sorted = (typeof sortData === 'function')
    ? sortData(tests, 'sampleTests', (t, col) => {
        if (col === 'uid')          return t.uid || '';
        if (col === 'reportName')   return t.reportName || '';
        if (col === 'testDate')     return t.testDate || '';
        if (col === 'performedBy')  return t.performedBy || '';
        if (col === 'lab')          return t.lab || '';
        if (col === 'measurements') return (t.measurements || []).length;
        return '';
      })
    : tests;
  return sorted.map(t => {
    const ms = t.measurements || [];
    // Collapse replicates: "Viscosity ×3" (with the mean when scalar) instead of
    // "Viscosity · Viscosity · Viscosity". Cap at 4 distinct parameters.
    const _dd = _dedupMeasParams(ms);
    const paramSummary = _dd.length
      ? _dd.slice(0, 4).map(g => `${esc(g.name)}${g.count > 1 ? ` <span style="color:var(--dk-faint, #94a3b8)" title="${g.count} replicate readings — see the report for mean ± SD">×${g.count}</span>` : ''}`).join(' · ')
          + (_dd.length > 4 ? ` · +${_dd.length - 4}` : '')
      : '0 measurements';
    const rollup = _passFailRollupChip(ms, t.templateId, t);
    return `
      <tr data-row-id="${t.id}">
        <td data-col="uid">${uidBadge(t.uid)}</td>
        <td data-col="reportName"><span onclick="event.stopPropagation()" style="margin-right:5px">${favStarHtml('test', t.id)}</span><a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="navigate('test-detail','${t.id}')">${esc(t.reportName||'(unnamed report)')}</a></td>
        <td data-col="testDate">${esc(String(t.testDate||'—'))}</td>
        <td data-col="performedBy">${esc(t.performedBy||'—')}</td>
        <td data-col="lab">${esc(t.lab||'—')}</td>
        <td data-col="measurements" style="color:var(--text-muted);white-space:normal;line-height:1.5">${paramSummary}${rollup ? '<br>' + rollup : ''}</td>
        <td data-col="actions" style="white-space:nowrap">
          <button class="btn btn-secondary btn-sm btn-icon" onclick="navigate('test-detail','${t.id}')" title="View">${ICON.open}</button>
          <button class="btn btn-secondary btn-sm btn-icon" onclick="openTestModal('${t.id}','${sId}')" title="Edit">${ICON.edit}</button>
          <button class="btn btn-secondary btn-sm btn-icon" onclick="duplicateTestResultUI('${t.id}')" title="Clone: same panel, blank values, today's date">${ICON.dup}</button>
          ${_trRowRetestBtn(t)}
          <button class="btn btn-danger btn-sm btn-icon" onclick="deleteTestAndRefresh('${t.id}','${sId}')" title="Delete"><span class="fl-cross" aria-hidden="true"></span></button>
        </td>
      </tr>
    `;
  }).join('');
}

// Trigger the browser's Print dialog, set up for "Save as PDF". The
// test detail page already renders a hidden .test-print-header block
// (revealed by @media print rules) so the saved PDF has report identity
// at the top. We also briefly override document.title so the default
// PDF filename in the Save dialog reads "TTLab — {report name}".
function printTestReport() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', 'a print of a test report', { records: typeof flRecordsByIds === 'function' ? flRecordsByIds([_currentParams]) : [], format: 'print' })) return;   // what members can take out (0114); EX1
  // Page title becomes the default filename — Chrome / Safari pull it
  // from <title> at print time. Restore after the dialog closes (which
  // fires synchronously for window.print()).
  const prev = document.title;
  const pageTitle = document.getElementById('page-title')?.textContent || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.ed0183231e", { defaultValue: "Test Report" }) : ('Test Report'));
  document.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.attr.title.5b6397265f", { defaultValue: "TTLab, {{p0}}", p0: pageTitle }) : (`TTLab, ${pageTitle}`));
  // ES1: the report's signature printed at the end of the page (the review bar itself is hidden in print).
  if (typeof _flPendingSign !== 'undefined') _flPendingSign = null;   // this print is in-page: no window takes it
  let sigEl = null;
  const tr = (db.testResults || []).find(x => x && x.id === _currentParams);
  const sigHtml = typeof flSignatureBlockHtml === 'function' && tr ? flSignatureBlockHtml([tr]) : '';
  const content = document.getElementById('content');
  if (sigHtml && content) { sigEl = document.createElement('div'); sigEl.innerHTML = sigHtml; content.appendChild(sigEl); }
  try {
    window.print();
  } finally {
    document.title = prev;
    if (sigEl) sigEl.remove();
  }
}

// A reading whose parameter is in no Test Method shows plain black text (dogfooding 26 Nov: "Water resistance is black
// text" beside two blue links). Someone who may edit the library gets "+ Test Method" beside it: a new method with
// this row's name, unit and spec, after which the name links (it resolves by name). Numbers only; never on paper.
function _trNeedsMethod(m) {
  const n = String((m && m.parameter) || '').trim().toLowerCase();
  if (!n) return false;
  if (m.parameterId && ((typeof getParameter === 'function' && getParameter(m.parameterId))
    || (typeof flTrashEntryFor === 'function' && flTrashEntryFor('parameter', m.parameterId)))) return false;
  return !(db.parameters || []).some(p => p && !p.retired && String(p.name || '').trim().toLowerCase() === n);
}
function _trAddMethodLinkHtml(t, m, idx, type) {
  if (type !== 'scalar' || !_trNeedsMethod(m) || typeof openParameterModal !== 'function') return '';
  const c = (typeof window !== 'undefined') ? window.flMyCaps : null;
  if (Array.isArray(c) && !c.includes('library.edit')) return '';
  return ` <a class="fl-print-hide" style="font-size:11px;font-weight:500;color:var(--primary);cursor:pointer;white-space:nowrap" onclick="event.stopPropagation();openParameterModal(null,_trMethodPrefill('${escJsAttr(t.id)}',${idx}))">+ Test Method</a>`;
}
function _trMethodPrefill(testId, idx) {
  const t = (db.testResults || []).find(x => x && x.id === testId), m = t && (t.measurements || [])[idx];
  if (!m) return null;
  return { name: String(m.parameter || '').trim(), unit: m.unit || '', spec: m.specRaw || '',
    after: () => { if (currentView === 'test-detail' && typeof renderTestDetail === 'function') renderTestDetail(testId); } };
}
// The page's tabs (Jun, 24 Dec): Overview keeps the notebook, as on a batch; files and history have their own. A redraw of
// the page keeps the tab; leaving it doesn't, so a link always opens Overview and Back opens the tab you left.
const TEST_DETAIL_TABS = ['overview', 'documents', 'history'];
let _activeTestTab = 'overview', _lastTestDetailId = null, _testTabFresh = false;
window._viewReturnCapturers = window._viewReturnCapturers || {};
window._viewReturnCapturers['test-detail'] = () => (_lastTestDetailId ? { id: _lastTestDetailId, tab: _activeTestTab } : null);
window._viewLeaveHooks = window._viewLeaveHooks || {};
window._viewLeaveHooks['test-detail'] = () => { _testTabFresh = true; };
function testTabClick(tab) {
  _activeTestTab = TEST_DETAIL_TABS.includes(tab) ? tab : 'overview';
  document.querySelectorAll('#test-tabs .tab').forEach(el => el.classList.toggle('active', el.dataset.tab === _activeTestTab));
  TEST_DETAIL_TABS.forEach(t => {
    const el = document.getElementById('tab-test-' + t);
    if (el) el.style.display = t === _activeTestTab ? '' : 'none';
  });
  if (typeof flRecordTabOpened === 'function') flRecordTabOpened('tab-test-' + _activeTestTab);
  if (typeof flRecordPageRedrawn === 'function') setTimeout(flRecordPageRedrawn, 0);
}
// A bare id, or {id, tab} to land on a tab: then the plain id is kept, so a later redraw keeps the tab picked since.
function _testTabFor(params) {
  const obj = params && typeof params === 'object', id = obj ? params.id : params, want = obj ? params.tab : null;
  if (_lastTestDetailId !== id || _testTabFresh) _activeTestTab = 'overview';
  _lastTestDetailId = id; _testTabFresh = false;
  if (want && TEST_DETAIL_TABS.includes(want)) _activeTestTab = want;
  if (obj && typeof _currentParams !== 'undefined' && _currentParams === params) _currentParams = id;
  return id;
}
function renderTestDetail(id) {
  id = _testTabFor(id);
  if (_trSavedFlash && _trSavedFlash.testId === id) _activeTestTab = 'overview';   // the rows an edit changed are there
  window._trDetailId = id;   // Hold lot redraws this report (inventory.js holdLotUI)
  const t = db.testResults.find(x => x.id === id);
  if (!t) { navigate('testing'); return; }
  const s = db.samples.find(x => x.id === t.sampleId);
  const f = s ? db.formulations.find(x => x.id === s.formulationId) : null;
  // Same as renderTesting: no dark toggle on this view, so don't
  // apply dark-mode body class here. Preserves preference for
  // Compare/Stability re-entry.
  document.body.classList.remove('testing-dark');

  {
    const _star = (typeof favStarHtml === 'function') ? favStarHtml('test', t.id) + ' ' : '';
    document.getElementById('page-title').innerHTML = _star + esc(t.reportName || t.uid || '') + flRecordLockHtml(_projectOfRecord(t));
  }
  // House order: Edit · Report (Print PDF) · ⋯ (Duplicate | Share | Delete) · blue primary.
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.845a3d0bfa", { defaultValue: "<button class=\"btn btn-secondary\" onclick=\"openTestModal('{{p0}}','{{p1}}')\">{{p2}} Edit</button> <button class=\"btn btn-secondary btn-print\" data-of=\"always\" onclick=\"printTestReport()\" title=\"Save this test report as PDF (uses browser's Print → Save as PDF)\"><img class=\"print-icon\" src=\"icns-svg/actions/printer.svg?v=c22bc95dcb\" alt=\"\"> Print PDF</button> <button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"duplicateTestResultUI('{{p3}}')\" title=\"Copy this report as a new one: same panel, specs, methods and notes, values blank.\">{{p4}} Duplicate</button> {{p5}} <button class=\"btn btn-danger\" data-of=\"always\" onclick=\"deleteTestAndRefresh('{{p6}}','{{p7}}')\">✕ Delete</button> {{p8}}", p0: t.id, p1: t.sampleId, p2: ICON.edit, p3: t.id, p4: ICON.dup, p5: typeof flShareBtnHtml === 'function' ? flShareBtnHtml('testResult', t.id) : '', p6: t.id, p7: t.sampleId, p8: (() => {
      // One blue primary, by state: an incomplete report's next step is to
      // finish it; a complete one's is the next time point.
      const cc = (t.templateId && typeof _resolveCompleteness === 'function') ? _resolveCompleteness(t, t.templateId) : null;
      const gaps = cc ? (cc.missingRequired.length + cc.underReplicated.length) : 0;
      return gaps
        ? `<button class="btn btn-primary" onclick="completeTestReportUI('${t.id}')" title="Open Edit with a blank row for each missing required parameter or replicate">Complete report</button>`
        : `<button class="btn btn-primary" onclick="duplicateTestResultUI('${t.id}',{retest:true})" title="New report for the same sample and panel, dated today, values blank: a new time point">Retest</button>`;
    })() }) : (`
    <button class="btn btn-secondary" onclick="openTestModal('${t.id}','${t.sampleId}')">${ICON.edit} Edit</button>
    <button class="btn btn-secondary btn-print" data-of="always" onclick="printTestReport()" title="Save this test report as PDF (uses browser's Print → Save as PDF)"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> Print PDF</button>
    <button class="btn btn-secondary" data-of="always" onclick="duplicateTestResultUI('${t.id}')" title="Copy this report as a new one: same panel, specs, methods and notes, values blank.">${ICON.dup} Duplicate</button>
    ${typeof flShareBtnHtml === 'function' ? flShareBtnHtml('testResult', t.id) : ''}
    <button class="btn btn-danger" data-of="always" onclick="deleteTestAndRefresh('${t.id}','${t.sampleId}')">✕ Delete</button>
    ${(() => {
      // One blue primary, by state: an incomplete report's next step is to
      // finish it; a complete one's is the next time point.
      const cc = (t.templateId && typeof _resolveCompleteness === 'function') ? _resolveCompleteness(t, t.templateId) : null;
      const gaps = cc ? (cc.missingRequired.length + cc.underReplicated.length) : 0;
      return gaps
        ? `<button class="btn btn-primary" onclick="completeTestReportUI('${t.id}')" title="Open Edit with a blank row for each missing required parameter or replicate">Complete report</button>`
        : `<button class="btn btn-primary" onclick="duplicateTestResultUI('${t.id}',{retest:true})" title="New report for the same sample and panel, dated today, values blank: a new time point">Retest</button>`;
    })()}
  `));

  // A raw-material lot's QC sample has no formula: the report names the material and lot instead (food QC sim, 26 Nov).
  const _trLot = (!f && s && s.lotId) ? (() => {
    const lot = (db.lots || []).find(l => l.id === s.lotId);
    return lot ? { lot, ing: (db.ingredients || []).find(i => i.id === (lot.ingredientId || s.ingredientId)) || null } : null;
  })() : null;
  document.getElementById('content').innerHTML = `
    <!-- Print-only header. Hidden on screen via .print-only class;
         revealed by @media print rules. Carries the report identity
         (name + sample + formula + date + lab) so the saved PDF has
         context at the top of page 1 even when the topbar is hidden. -->
    <div class="print-only test-print-header">
      <div class="test-print-brand">TTLab · Test Report</div>
      <h1 class="test-print-title">${esc(t.reportName || t.uid)}</h1>
      <div class="test-print-meta">
        <div><span>Sample</span> ${esc(s?.uid || s?.id || '—')}</div>
        ${_trLot ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.5b6b6602f7", { defaultValue: "<div><span>Material</span> {{p0}} · lot {{p1}}</div>", p0: esc(_trLot.ing ? _trLot.ing.name : '—'), p1: esc(_trLot.lot.lotNumber || _trLot.lot.uid || '') }) : (`<div><span>Material</span> ${esc(_trLot.ing ? _trLot.ing.name : '—')} · lot ${esc(_trLot.lot.lotNumber || _trLot.lot.uid || '')}</div>`))
          : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.b4f73f8c5f", { defaultValue: "<div><span>Formula</span> {{p0}}</div>", p0: f ? esc(f.name) : esc(flMissingRefText('formulation', s && s.formulationId)) }) : (`<div><span>Formula</span> ${f ? esc(f.name) : esc(flMissingRefText('formulation', s && s.formulationId))}</div>`))}
        <div><span>Test Date</span> ${esc(_fmtDateTime(t.testDate, t.testTime))}${t.tzOffset ? ' (' + esc(t.tzOffset) + ')' : ''}</div>
        <div><span>Performed By</span> ${esc(t.performedBy || '—')}</div>
        <div><span>Lab</span> ${esc(t.lab || '—')}</div>
        ${typeof flReviewOn === 'function' && flReviewOn() ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.82f40f478f", { defaultValue: "<div><span>Review</span> {{p0}}</div>", p0: esc(flReviewPrintText(t)) }) : (`<div><span>Review</span> ${esc(flReviewPrintText(t))}</div>`)) : ''}
        ${typeof flRestrictedMarkText === 'function' && flRestrictedMarkText([t]) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.4ff73c1a3c", { defaultValue: "<div><span>Restricted</span> {{p0}}</div>", p0: esc(flRestrictedMarkText([t]).replace(/^Restricted · /, '')) }) : (`<div><span>Restricted</span> ${esc(flRestrictedMarkText([t]).replace(/^Restricted · /, ''))}</div>`)) : ''}
        <div><span>Generated</span> ${new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</div>
      </div>
    </div>

    <div class="breadcrumb">
      ${s ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.d192c4a80a", { defaultValue: "<a onclick=\"navigate('sample-detail','{{p0}}')\" data-sample-popover-id=\"{{p1}}\">Sample {{p2}}</a><span class=\"sep\">›</span>", p0: s.id, p1: s.id, p2: esc(s.uid||s.id) }) : (`<a onclick="navigate('sample-detail','${s.id}')" data-sample-popover-id="${s.id}">Sample ${esc(s.uid||s.id)}</a><span class="sep">›</span>`)) : ''}
      <span>${esc(t.reportName || t.uid)}</span>
    </div>
    ${typeof flStatusOpen === 'function' ? flStatusOpen('testResult', t.id) : ''}
    ${typeof flReviewBarHtml === 'function' ? flReviewBarHtml('testResult', t) : ''}
    ${typeof flTalkBarHtml === 'function' ? flTalkBarHtml('testResult', t) : ''}
    ${typeof flStatusClose === 'function' ? flStatusClose() : ''}
    <div class="tabs" id="test-tabs">
      <div class="tab active" data-tab="overview" onclick="testTabClick('overview')">Overview</div>
      <div class="tab" data-tab="documents" onclick="testTabClick('documents')">Documents<span id="attach-tab-n-${esc(t.id)}">${flTabCount(_testLevelFiles(t.id).length || null)}</span></div>
      <div class="tab" data-tab="history" onclick="testTabClick('history')">${typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('testResult', t.id) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.608a5dbb3f", { defaultValue: "History" }) : ('History'))}</div>
    </div>

    <div id="tab-test-overview">
    <div class="card" style="margin-bottom:16px">
      <div class="card-body">
        <div class="detail-grid" style="grid-template-columns:repeat(4,1fr)">
          <div class="detail-field" data-print-dup><div class="label">ID</div><div class="value">${uidBadge(t.uid)}</div></div>
          <div class="detail-field" data-print-dup><div class="label">Sample</div><div class="value">${s ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('sample-detail','${s.id}')" data-sample-popover-id="${s.id}">${esc(s.uid||s.id)}</a>` : flMissingRefHtml('sample', t.sampleId)}${s && s.batchId && typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(db.batches.find(x => x.id === s.batchId)) : ''}</div></div>
          ${_trLot ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.6245e919a6", { defaultValue: "<div class=\"detail-field\" data-print-dup><div class=\"label\">Material</div><div class=\"value\">{{p0}}</div></div>", p0: _trLotHtml(_trLot, t) }) : (`<div class="detail-field" data-print-dup><div class="label">Material</div><div class="value">${_trLotHtml(_trLot, t)}</div></div>`))
            : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.c9a6d46524", { defaultValue: "<div class=\"detail-field\" data-print-dup><div class=\"label\">Formula</div><div class=\"value\">{{p0}}</div></div>", p0: f ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}">${esc(f.name)}</a>` : flMissingRefHtml('formulation', s && s.formulationId) }) : (`<div class="detail-field" data-print-dup><div class="label">Formula</div><div class="value">${f ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}">${esc(f.name)}</a>` : flMissingRefHtml('formulation', s && s.formulationId)}</div></div>`))}
          <div class="detail-field"><div class="label">Panel</div><div class="value">${(() => {
            const tmpl = t.templateId && typeof getTemplate === 'function' ? getTemplate(t.templateId) : null;
            return tmpl ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('template-detail','${tmpl.id}')">${esc(tmpl.name || tmpl.uid || 'panel')}</a>` : flMissingRefHtml('template', t.templateId,
              t.panelSnap ? `<span style="color:var(--text-muted)" title="This panel was deleted permanently; the report kept a copy of its specs and requirements">${esc(t.panelSnap.name || t.panelSnap.uid || 'Panel')} (deleted)</span>` : '—');   // a deleted panel says where it went (35t)
          })()}</div></div>
          <div class="detail-field" data-print-dup><div class="label">Test Date</div><div class="value"${t.tzOffset?` title="${esc(t.tzOffset)}"`:''}>${esc(_fmtDateTime(t.testDate, t.testTime))}</div></div>
          <div class="detail-field" data-print-dup><div class="label">Performed By</div><div class="value">${esc(t.performedBy||'—')}</div></div>
          ${t.controlSample ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.74a4ac0d9a", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Control sample</div><div class=\"value\"><span class=\"badge badge-blue\" data-tip=\"A QC reference standard re-measured over time. Test Analytics reads instrument drift from these.\">QC control</span></div></div>" }) : (`<div class="detail-field"><div class="label">Control sample</div><div class="value"><span class="badge badge-blue" data-tip="A QC reference standard re-measured over time. Test Analytics reads instrument drift from these.">QC control</span></div></div>`)) : ''}
          <div class="detail-field" data-print-dup><div class="label">Lab</div><div class="value">${esc(t.lab||'—')}</div></div>
          <div class="detail-field"><div class="label">Instrument</div><div class="value">${t.instrument ? (typeof equipmentRefHtml === 'function' ? equipmentRefHtml(t.instrument, t.equipmentId, { withGlyph: false }) : esc(t.instrument)) : '—'}</div></div>
          <div class="detail-field"><div class="label">Notes</div><div class="value">${esc(t.notes||'—')}</div></div>
        </div>
        ${typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('testResult', t.id, { historyJs: "testTabClick('history')" }) : ''}
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2>Measurements (${(t.measurements||[]).length})</h2>
        ${(() => {
          // Roll-up: a panel usually spans several instruments, so say so up
          // front rather than letting the single report-level field imply one.
          const used = _trInstrumentsUsed(t);
          if (used.length < 2) return '';
          const chips = used.map(u => (typeof equipmentRefHtml === 'function')
            ? equipmentRefHtml(u.name, u.equipmentId, { withGlyph: false }) : esc(u.name)).join('<span style="color:var(--dk-dim, #cbd5e1)"> · </span>');
          return `<span style="font-size:11.5px;color:var(--text-muted)" title="Distinct instruments across this report's measurements">${used.length} instruments: ${chips}</span>`;
        })()}
        ${_passFailRollupChip(t.measurements, t.templateId, t, { nearNote: true })}
      </div>
      ${_trRetestLinksHtml(t)}
      ${_testCompletenessNoticeHtml(t)}
      <div class="table-wrap">
        <table id="test-meas-table" data-no-freeze${(t.measurements || []).some(m => m && String(m.notes || '').trim()) ? '' : ' data-no-notes'}>
          <thead>
            <tr>
              ${thSort('testMeas','idx','#', '', 'Report order — click to return to the order the measurements were recorded in')}
              ${thSort('testMeas','parameter','Parameter')}
              ${thSort('testMeas','type','Type')}
              ${thSort('testMeas','value','Value')}
              ${thSort('testMeas','unit','Unit')}
              <th data-col="spec" title="Acceptance criteria">Spec</th>
              ${thSort('testMeas','result','Result')}
              ${thSort('testMeas','method','Method')}
              ${thSort('testMeas','instrument','Instrument')}
              ${_trAnyConditions(t) ? thSort('testMeas','conditions','Conditions', '', 'The run conditions captured on each measurement (e.g. Storage 40 °C / 75% RH). Declared on the Test Method, captured per measurement in Edit.') : ''}
              ${thSort('testMeas','notes','Notes')}
              <th data-col="attachments" title="Per-measurement attachments: chromatograms, photos of failures, instrument output">${ICON.paperclip}</th>
            </tr>
          </thead>
          <tbody>
            ${(t.measurements||[]).length ? (() => {
              const _measRows = (t.measurements||[]).map((m, origIdx) => ({ m, origIdx }));
              const _sortedMeas = (typeof sortData === 'function')
                ? sortData(_measRows, 'testMeas', ({ m, origIdx }, col) => {
                    if (col === 'idx')       return origIdx;   // report order — the way back after sorting
                    if (col === 'parameter') return m.parameter || '';
                    if (col === 'type')      return _measType(m);
                    if (col === 'unit')      return m.unit || '';
                    if (col === 'method')    return m.method || '';
                    if (col === 'instrument') return _trMeasInstrument(m, t).name || '';
                    if (col === 'conditions') return (typeof _condSummary === 'function' ? _condSummary(m) : '') || '';
                    if (col === 'notes')     return m.notes || '';
                    if (col === 'result')    return (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '';
                    if (col === 'value') {
                      const v = (typeof _perfTrendScalar === 'function') ? _perfTrendScalar(m).value : parseFloat(m.value);
                      return Number.isFinite(v) ? v : (m.value || '');
                    }
                    return '';
                  })
                : _measRows;
              return _sortedMeas.map(({ m, origIdx }, i) => {
              const type = _measType(m);
              const typeBadge = flMeasTypePill(type);   // shared colours (14b)
              // Spec display: prefer raw text, fall back to formatted
              // override, then formatted template-inherited.
              let specStr = m.specRaw;
              const _resolved = _resolveSpec(m, t.templateId);
              if (!specStr && _resolved.spec) {
                const _ordLbl = (type === 'ordinal' && m.scale)
                  ? _ordinalMinLabel(_resolved.spec, m.scale) : '';
                if (_ordLbl) {
                  specStr = `≥ ${_ordLbl}`;
                } else {
                  specStr = _formatSpec(_resolved.spec, type);
                }
              }
              // Tag inherited specs visually so the user knows they're
              // coming from the panel template, not the measurement row.
              if (!m.specRaw && _resolved.source === 'result') specStr = '';
              const specSuffix = (_resolved.source === 'template')
                ? ' <span style="font-size:10px;color:var(--dk-faint, #94a3b8);font-style:italic" title="Inherited from panel template">(template)</span>'
                : (_resolved.source === 'result')
                ? '<span style="font-size:10px;color:var(--dk-faint, #94a3b8);font-style:italic" title="No spec: a Pass / Fail result is judged as written. Set a spec on the panel or Test Method to judge other results.">Pass / Fail as written</span>'
                : '';
              // Canvas id keyed to the ORIGINAL measurement index so it
              // matches _mountTestCharts (which iterates t.measurements in
              // original order) even when the table is sorted.
              const valueCell = _measValueDetailHtml(m, type, `tsplot-${t.id}-${origIdx}`);
              return `<tr data-meas-idx="${origIdx}" data-meas-param="${esc((m.parameter || '').trim())}">
                <td data-col="idx" style="color:var(--text-muted);vertical-align:top">${i+1}</td>
                <td data-col="parameter" style="vertical-align:top"><strong>${typeof paramRefHtml === 'function' ? paramRefHtml(m.parameter, m.parameterId) : esc(m.parameter)}</strong>${_trAddMethodLinkHtml(t, m, origIdx, type)}</td>
                <td data-col="type" style="vertical-align:top">${typeBadge}</td>
                <td data-col="value" style="font-weight:600;vertical-align:top">${valueCell}</td>
                <td data-col="unit" style="vertical-align:top">${(type==='scalar'||type==='time_series'||type==='distribution') && m.unit ? esc(m.unit) : '—'}</td>
                <td data-col="spec" style="font-size:12px;color:var(--text-muted);vertical-align:top">${specStr ? esc(typeof flSpecDisplay === 'function' ? flSpecDisplay(specStr) : specStr) + specSuffix : (_resolved.source === 'result' ? specSuffix : '—')}</td>
                <td data-col="result" style="vertical-align:top">${_passFailBadgeHtml(m, { size: 'lg' }, t.templateId) || '<span style="color:var(--dk-dim, #cbd5e1);font-size:11px">—</span>'}${typeof flReadingDoubt === 'function' ? flDoubtPillHtml(flReadingDoubt(m, t)) : ''}</td>
                <td data-col="method" style="vertical-align:top">${esc(m.method||'—')}</td>
                <td data-col="instrument" style="vertical-align:top;font-size:12px">${(() => {
                  const ins = _trMeasInstrument(m, t);
                  const also = (m.alsoUsed || []).filter(x => x && x.name).map(x => `<div class="tr-also">+ ${typeof equipmentRefHtml === 'function' ? equipmentRefHtml(x.name, x.equipmentId, { withGlyph: false }) : esc(x.name)}</div>`).join('');
                  if (!ins.name) return also || '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
                  const link = (typeof equipmentRefHtml === 'function')
                    ? equipmentRefHtml(ins.name, ins.equipmentId, { withGlyph: false })
                    : esc(ins.name);
                  // Only an explicit row override is stated outright; a derived
                  // value is muted + tagged so nobody reads an inherited guess
                  // as a recorded fact.
                  if (ins.source === 'row') return link + also;
                  const tag = ins.source === 'method' ? 'from Test Method' : 'report-level default';
                  return `<span class="tr-inherited" title="Not recorded on this measurement, inherited (${tag})">${link}</span>`
                       + `<div style="font-size:9.5px;color:var(--dk-faint, #94a3b8);font-style:italic;margin-top:1px">${ins.source === 'method' ? 'via method' : 'run default'}</div>` + also;
                })()}</td>
                ${_trAnyConditions(t) ? `<td data-col="conditions" style="vertical-align:top;font-size:12px;color:var(--text)">${_condSummary(m) ? esc(_condSummary(m)) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>` : ''}
                <td data-col="notes" style="color:var(--text-muted);font-size:12px;vertical-align:top;white-space:pre-line">${esc(m.notes||'')}</td>
                <td data-col="attachments" style="vertical-align:top;min-width:140px">${_measAttachmentsHtml(t.id, m.parameter, m.id)}</td>
              </tr>`;
            }).join(''); })() : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.5718636918", { defaultValue: "<tr class=\"empty-row\"><td colspan=\"11\">No measurements recorded.</td></tr>" }) : ('<tr class="empty-row"><td colspan="11">No measurements recorded.</td></tr>'))}
          </tbody>
        </table>
      </div>
    </div>

    ${_replicateRollupCardHtml(t.measurements, t.templateId)}

    ${typeof renderNotebookHtml === 'function' ? renderNotebookHtml('testResult', t.id) : ''}
    </div><!-- /#tab-test-overview -->

    <div id="tab-test-documents" style="display:none">${_testAttachmentsCardHtml(t)}</div>
    <div id="tab-test-history" style="display:none"${typeof flHistoryCount === 'function' && flHistoryCount('testResult', t.id) ? '' : ' data-print-empty'}><h2 class="print-only">History</h2>${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('testResult', t.id, { hostId: 'test-history' }) : ''}</div>
  `;
  testTabClick(_activeTestTab);
  requestAnimationFrame(() => {
    _mountTestCharts(t);
    if (typeof applyColConfig === 'function') applyColConfig('test-meas-table', 'testMeas');
    // Drill-out / come-back: clicking a measurement's Test Method (or any link in
    // its row) navigates away; on the way back a long measurements table would
    // otherwise dump you at the top with no cue about where you'd been. Remember
    // the row on the way out, flash it on the way in.
    const _mtbl = document.getElementById('test-meas-table');
    if (_mtbl) {
      if (_trReturnFlash && _trReturnFlash.testId === t.id) {
        const back = _mtbl.querySelector(`tr[data-meas-idx="${_trReturnFlash.idx}"]`);
        _trReturnFlash = null;
        if (back && typeof flFlashRow === 'function') flFlashRow(back);
      }
      // Just saved an edit → mark the rows that actually changed. Scroll only to
      // the FIRST one (scrollIntoView on each would fight itself), flash the rest
      // in place so a multi-row edit is fully accounted for.
      if (_trSavedFlash && _trSavedFlash.testId === t.id) {
        const idxs = _trSavedFlash.idxs || [];
        _trSavedFlash = null;
        idxs.forEach((ix, k) => {
          const el = _mtbl.querySelector(`tr[data-meas-idx="${ix}"]`);
          if (!el) return;
          if (k === 0 && typeof flFlashRow === 'function') flFlashRow(el);
          else {
            if (typeof flPaintRowFlash === 'function') flPaintRowFlash(el, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
          }
        });
      }
      // CAPTURE phase: paramRefHtml's own onclick calls event.stopPropagation(),
      // so a bubbling listener would never see the click that matters most here.
      _mtbl.addEventListener('click', (e) => {
        const a = e.target.closest && e.target.closest('a');
        if (!a) return;
        const tr = a.closest('tr[data-meas-idx]');
        if (tr) _trReturnFlash = { testId: t.id, idx: tr.dataset.measIdx };
      }, true);
    }
    _hydrateAttachThumbs();   // async-resolve image thumbnails (blobRef <span class="fl-ar fl-ar-e"></span> blob URL)
  });
}

// Resolve + open/download an attachment by id. Handles both legacy inline
// dataUrl and the blobRef (IndexedDB / Storage) path via the doc-blobs resolver.
window.openAttachment = async function (id, download) {
  const a = (db.attachments || []).find(x => x && x.id === id);
  const t = a && (db.testResults || []).find(x => x && x.id === a.testResultId);
  if (typeof flExportAllowed === 'function' && !flExportAllowed('file', 'a test report attachment',
    typeof flFileExportOpts === 'function' ? flViewExportOpts(flFileExportOpts(t, 'testResult', a && a.fileName, '', !!download), !download) : undefined)) return;   // what members can take out (0114); EX1
  if (!a) return;
  if (typeof openDocBlob === 'function') { await openDocBlob(a, a.fileName, !!download, { checked: true }); return; }
  const url = (typeof resolveDocBlobUrl === 'function') ? await resolveDocBlobUrl(a) : a.dataUrl;
  if (!url) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.34be0f4cdc", { defaultValue: "File not available on this device." }) : ('File not available on this device.'))); return; }
  const el = document.createElement('a');
  el.href = url; if (download) el.download = a.fileName || 'file'; else el.target = '_blank';
  document.body.appendChild(el); el.click(); el.remove();
};

// After a test-detail render, fill in image thumbnails whose src was left blank
// (blobRef files resolve asynchronously; legacy dataUrl resolves instantly).
async function _hydrateAttachThumbs(root) {
  const imgs = (root || document).querySelectorAll('img[data-att-thumb]');
  const scope = root || document;
  imgs.forEach(img => {
    const id = img.getAttribute('data-att-thumb');
    const a = (db.attachments || []).find(x => x && x.id === id);
    if (!a || typeof resolveDocBlobUrl !== 'function') return;
    resolveDocBlobUrl(a).then(url => {
      if (!url) return;
      img.src = url;
      // Reuse the SAME object URL for the hover-zoom copy (measurement chips)
      // so we don't mint a second blob URL per attachment.
      const sel = (window.CSS && CSS.escape) ? CSS.escape(id) : id;
      const zoom = scope.querySelector(`img[data-att-zoom="${sel}"]`);
      if (zoom) zoom.src = url;
    }).catch(() => {});
  });
}

// ---- Per-measurement attachments -----------------------------------
// Files (chromatogram PDFs, gel-failure photos, instrument output)
// attached to a specific parameter within a test, not to the test as
// a whole. Reuses the existing db.attachments infrastructure — same
// storage, same size budgeting, same delete handler — with the new
// `measurementParameter` field scoping each attachment to a row.
//
// Rendered as a compact cell in the test-detail measurements table:
//   - Existing attachments → thumbnail (image) or file-icon chip (PDF)
//     with click-to-view + ✕ delete
//   - "+ Attach" button → opens file picker scoped to this measurement
// Test-level attachments (no measurementParameter) still live in
// _testAttachmentsCardHtml below, unaffected.
function _measAttachmentsHtml(testId, paramName, measId) {
  const list = (typeof getAttachmentsForMeasurement === 'function')
    ? getAttachmentsForMeasurement(testId, paramName, measId)
    : [];
  const chips = list.map(a => {
    const type = (a.fileType || '').toLowerCase();
    const isImg = type.startsWith('image/');
    const isPdf = type === 'application/pdf';
    // Viewable formats open in a tab (a real preview); the rest (xlsx/csv/…)
    // download, since we don't render untrusted spreadsheet content inline.
    const viewable = isImg || isPdf || typeof window.flViewFile === 'function';   // the app's viewer tries any type (Dan, 14 Dec)
    const kb = (a.fileSize / 1024).toFixed(0);
    const thumb = isImg
      ? `<img data-att-thumb="${esc(a.id)}" alt="" class="meas-att-ico" />`
      : `<span class="meas-att-ico meas-att-fileico"><img src="icns-svg/menu-bar/file.svg?v=8f35aeef55" alt=""></span>`;
    // Hover-zoom preview — images only. Reuses the thumbnail's resolved blob
    // URL (filled in by _hydrateAttachThumbs), so no extra fetch/decode.
    const zoom = isImg
      ? `<span class="meas-att-zoom"><img data-att-zoom="${esc(a.id)}" alt="${esc(a.fileName)}"></span>`
      : '';
    // Who and when (12s) ride the tooltip: the chip has no room for a line.
    const addedTip = a.addedBy ? ` · added by ${a.addedBy}${a.uploadedAt ? ', ' + shortDateTime(a.uploadedAt) : ''}` : (a.uploadedAt ? ` · added ${shortDateTime(a.uploadedAt)}` : '');
    return `<span class="meas-att-chip" title="${esc(a.fileName)} (${kb} KB)${esc(addedTip)} — click to ${viewable ? 'view' : 'download'}">
       <a href="#" class="meas-att-open" onclick="event.preventDefault();openAttachment('${escJsAttr(a.id)}',${viewable ? 'false' : 'true'})">
         ${thumb}<span class="meas-att-name">${esc(a.fileName)}</span>
       </a>
       <button type="button" class="meas-att-del" onclick="event.preventDefault();event.stopPropagation();deleteMeasAttachmentUI('${escJsAttr(a.id)}','${escJsAttr(testId)}')" title="Remove this attachment" aria-label="Remove attachment"><span class="fl-cross" aria-hidden="true"></span></button>
       ${zoom}
     </span>`;
  }).join('');
  // Encode parameter for the onclick attribute (single-quote safe).
  const safeParam = escJsAttr(paramName || '');
  const addBtn = `<button type="button" class="meas-att-add" onclick="addMeasAttachmentClick('${escJsAttr(testId)}','${safeParam}','${escJsAttr(measId || '')}')"
                    title="Attach a file (image, PDF, Excel, CSV, or text — max ${(typeof ATTACH_PER_FILE_MAX === 'number' && typeof attachFormatBytes === 'function') ? attachFormatBytes(ATTACH_PER_FILE_MAX) : '10 MB'}) to this measurement">+ Attach</button>`;
  return `<div class="meas-att-list">${chips}${addBtn}</div>`;
}

// Open a one-shot file picker and route the selected file(s) to the
// per-measurement attachment processor.
function addMeasAttachmentClick(testId, paramName, measId) {
  let input = document.createElement('input');
  input.type = 'file';
  // Raw instrument output often arrives as a spreadsheet or CSV, not just a
  // PDF/photo — accept those too. The createAttachment security gate still
  // blocks SVG/HTML/executables regardless of what the picker offers.
  input.accept = 'image/*,application/pdf,.csv,.tsv,.txt,.dat,.xlsx,.xls,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';
  input.multiple = true;
  input.onchange = e => {
    const files = [...(e.target.files || [])];
    if (!files.length) return;
    _processMeasAttachmentFiles(files, testId, paramName, measId);
  };
  input.click();
}

// Shared size guard for the test-report / measurement "+ Attach" flow. Aligned
// with the general per-entity attachment card (attachments.js): these files live
// in IndexedDB (createAttachment → storeDocFile), NOT the ~5 MB localStorage
// record store, so the old 3 MB/file + 5 MB-localStorage cap was both too tight
// and measured against the wrong budget. Reuse the shared caps: 10 MB per file,
// 50 MB per test report (summed across its test-level + measurement attachments).
function _testAttachSizeGuard(files, testId) {
  const perFile   = (typeof ATTACH_PER_FILE_MAX   === 'number') ? ATTACH_PER_FILE_MAX   : 10 * 1024 * 1024;
  const perReport = (typeof ATTACH_PER_ENTITY_MAX === 'number') ? ATTACH_PER_ENTITY_MAX : 50 * 1024 * 1024;
  const fmt = (n) => (typeof attachFormatBytes === 'function') ? attachFormatBytes(n) : `${(n / 1024 / 1024).toFixed(1)} MB`;
  const tooBig = files.filter(f => f.size > perFile);
  if (tooBig.length) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.a1f5bac842", { defaultValue: "File{{p0}} too large (max {{p1}} per file): {{p2}}", p0: tooBig.length === 1 ? '' : 's', p1: fmt(perFile), p2: tooBig.map(f => `• ${f.name} — ${fmt(f.size)}`).join('\n') }) : (`File${tooBig.length === 1 ? '' : 's'} too large (max ${fmt(perFile)} per file):\n\n${tooBig.map(f => `• ${f.name} — ${fmt(f.size)}`).join('\n')}`)));
    return false;
  }
  const used = (db.attachments || []).filter(a => a.testResultId === testId).reduce((s, a) => s + (a.fileSize || 0), 0);
  const adding = files.reduce((s, f) => s + f.size, 0);
  if (used + adding > perReport) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.8adc1c4a26", { defaultValue: "This test report would exceed {{p0}} of attachments (currently {{p1}}; adding {{p2}}). Remove some first.", p0: fmt(perReport), p1: fmt(used), p2: fmt(adding) }) : (`This test report would exceed ${fmt(perReport)} of attachments (currently ${fmt(used)}; adding ${fmt(adding)}). Remove some first.`)));
    return false;
  }
  return true;
}

// Scopes each attachment via measurementParameter so getAttachmentsForMeasurement
// can find it later.
function _processMeasAttachmentFiles(files, testId, paramName, measId) {
  if (!_testAttachSizeGuard(files, testId)) return;
  let done = 0;
  files.forEach(async file => {
    try {
      await createAttachment({
        testResultId:        testId,
        measurementParameter: paramName,
        measurementId:        measId || null,
        fileName: file.name,
        fileType: file.type,
        fileSize: file.size,
        file:     file,            // offloaded to IndexedDB + Storage (blobRef)
      });
    } catch (e) {
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.8bfc8d3723", { defaultValue: "Failed to save {{p0}}: {{p1}}", p0: file.name, p1: e?.message || e }) : (`Failed to save ${file.name}: ${e?.message || e}`)));
    }
    done++;
    if (done === files.length) renderTestDetail(testId);
  });
}

function deleteMeasAttachmentUI(attachmentId, testId, _confirmed) {
  const a = (db.attachments || []).find(x => x.id === attachmentId);
  if (!a) return;
  if (!_confirmed) { confirmDataAction({ title: `Delete "${esc(a.fileName)}"?`, message: 'You can recover this in Trash.', confirmLabel: 'Delete', danger: true, onConfirm: () => deleteMeasAttachmentUI(attachmentId, testId, true) }); return; }
  deleteAttachment(attachmentId);
  renderTestDetail(testId);
}

// ---- Attachments card (W4) -----------------------------------------
// Drag-drop CSV / PDF / image onto a test report. Files stored as
// base64 data URLs in db.attachments; localStorage budget is shared
// across the whole DB so we warn at 80% / refuse to add over 100%.

// The files on the report itself (its Documents tab); a measurement's own files stay in its row.
function _testLevelFiles(testId) {
  return (typeof getAttachmentsForTest === 'function' ? getAttachmentsForTest(testId) : []).filter(a => !a.measurementParameter);
}
function _testAttachmentsCardHtml(t) {
  // Test-LEVEL attachments only — per-measurement attachments are
  // rendered inline in the measurements table (_measAttachmentsHtml).
  // Filter so a per-measurement file doesn't double-render here.
  const attachments = _testLevelFiles(t.id);
  const fmtSize = (b) => b < 1024 ? `${b} B`
                       : b < 1024*1024 ? `${(b/1024).toFixed(1)} KB`
                       : `${(b/1024/1024).toFixed(2)} MB`;
  const iconFor = (mime) => {
    if (typeof _attachFileSvg !== 'function') return '';
    if (!mime) return _attachFileSvg('file');
    if (mime.startsWith('image/')) return _attachFileSvg('image');
    if (mime.includes('excel') || mime.includes('spreadsheetml') || mime.includes('csv')) return _attachFileSvg('sheet');
    if (mime === 'application/pdf' || mime.startsWith('text/') || mime.includes('word')) return _attachFileSvg('doc');
    return _attachFileSvg('file');
  };
  // Attachment usage for THIS report (test-level + measurement files), against
  // the shared per-report cap — mirrors the general attachment card's "X of 50 MB"
  // chip. Files live in IndexedDB, so this is the real budget (not the old, wrong
  // "% of the 5 MB localStorage record store" framing).
  const _attachBudget = (typeof ATTACH_PER_ENTITY_MAX === 'number') ? ATTACH_PER_ENTITY_MAX : 50 * 1024 * 1024;
  const _attachUsedBytes = (db.attachments || []).filter(a => a.testResultId === t.id).reduce((s, a) => s + (a.fileSize || 0), 0);
  const _attachPct = _attachBudget > 0 ? (_attachUsedBytes / _attachBudget) * 100 : 0;
  const storageColor = _attachPct > 80 ? 'var(--dk-red-fg, #dc2626)' : _attachPct > 60 ? 'var(--dk-amber-fg, #d97706)' : 'var(--dk-muted, #64748b)';
  const _fmtAttachB = (n) => (typeof attachFormatBytes === 'function') ? attachFormatBytes(n) : `${(n / 1024 / 1024).toFixed(1)} MB`;
  const items = attachments.length
    ? attachments.map(a => `
        <div class="test-attachment-row" style="display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--border);border-radius:6px;background:var(--dk-surface, #fff);margin-bottom:6px">
          <span style="font-size:20px;flex-shrink:0">${iconFor(a.fileType)}</span>
          <div style="flex:1;min-width:0">
            <div style="font-weight:500;color:var(--dk-text, #0f172a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(a.fileName)}">${esc(a.fileName)}</div>
            <div style="font-size:11px;color:var(--dk-muted, #64748b)">${esc(a.fileType || 'unknown')} · ${fmtSize(a.fileSize)}</div>
            ${typeof flFileAddedHtml === 'function' ? flFileAddedHtml(a.addedBy, a.uploadedAt, a.addedByName) : ''}
          </div>
          ${typeof window.flViewFile === 'function' || (a.fileType && (a.fileType.startsWith('image/') || a.fileType === 'application/pdf')) ? `<button onclick="openAttachment('${escJsAttr(a.id)}',false)" class="btn btn-secondary btn-sm btn-mini" style="font-size:11px">⊙ View</button>` : ''}
          <button onclick="openAttachment('${escJsAttr(a.id)}',true)" class="btn btn-secondary btn-sm btn-mini" style="font-size:11px"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> Save</button>
          <button class="btn btn-danger btn-sm btn-mini" onclick="deleteTestAttachmentUI('${escJsAttr(a.id)}','${escJsAttr(t.id)}')" title="Remove" style="font-size:11px;padding:3px 8px"><span class="fl-cross" aria-hidden="true"></span></button>
        </div>`).join('')
    : '';
  return `
    <div class="card" style="margin-top:16px"${attachments.length ? '' : ' data-print-empty'}>
      <div class="card-header">
        <h2 style="display:flex;align-items:center;gap:8px">${typeof ICON !== 'undefined' && ICON.paperclip ? ICON.paperclip : ''} Attachments${attachments.length ? ` (${attachments.length})` : ''}</h2>
        <div style="display:flex;align-items:center;gap:14px">
          <span class="fl-print-hide" style="font-size:11px;color:var(--dk-muted, #64748b)">Attachments: <strong style="color:${storageColor}">${_fmtAttachB(_attachUsedBytes)}</strong> of ${_fmtAttachB(_attachBudget)}</span>
          <button class="btn btn-secondary btn-sm" onclick="pickTestAttachment('${escJsAttr(t.id)}')">+ Add file</button>
        </div>
      </div>
      <div class="card-body">
        <input type="file" id="test-attach-input-${esc(t.id)}" multiple style="display:none" onchange="handleTestAttachmentInput(event,'${escJsAttr(t.id)}')" />
        <div id="test-attach-drop-${esc(t.id)}"
             ondragover="event.preventDefault();this.style.background='var(--dk-blue-bg, #eff6ff)';this.style.borderColor='#3b82f6';"
             ondragleave="this.style.background='';this.style.borderColor='';"
             ondrop="event.preventDefault();this.style.background='';this.style.borderColor='';handleTestAttachmentDrop(event,'${escJsAttr(t.id)}')"
             style="border:2px dashed var(--border);border-radius:8px;padding:28px 20px;text-align:center;color:var(--dk-muted, #64748b);font-size:12.5px;cursor:pointer;transition:background 0.15s,border-color 0.15s;margin-bottom:${attachments.length?'14px':'0'}"
             onclick="pickTestAttachment('${escJsAttr(t.id)}')">
          <div style="margin-bottom:10px;line-height:1;color:var(--dk-faint, #94a3b8)">${typeof ICON !== 'undefined' && ICON.paperclip ? ICON.paperclip.replace('width:16px;height:16px;vertical-align:-3px', 'width:30px;height:30px') : ''}</div>
          <div style="margin-bottom:6px"><strong style="color:var(--dk-text, #0f172a);font-size:13px">Drag files here</strong> or click to browse</div>
          <div style="font-size:11px;color:var(--dk-faint, #94a3b8);line-height:1.5">CSV · PDF · images · instrument output. ${(typeof _dataCloudActive === 'function' && _dataCloudActive()) ? 'Synced to your TTLab cloud' : 'Stored on this device'} · up to ${(typeof ATTACH_PER_FILE_MAX === 'number' && typeof attachFormatBytes === 'function') ? attachFormatBytes(ATTACH_PER_FILE_MAX) : '10 MB'} per file.</div>
        </div>
        ${items}
      </div>
    </div>`;
}

// Opens the file picker for a report's attachments. A named call, so the view-only / role gate greys "+ Add file" and
// the drop zone like any other write (dogfooding 9 Dec: Ava, the auditor, saw both live, and a pick was refused after).
function pickTestAttachment(testId) {
  document.getElementById('test-attach-input-' + testId)?.click();
}
function handleTestAttachmentInput(ev, testId) {
  const files = ev.target?.files;
  if (!files || !files.length) return;
  _processTestAttachmentFiles([...files], testId);
  ev.target.value = '';  // reset so re-selecting the same file fires onchange
}
function handleTestAttachmentDrop(ev, testId) {
  const files = ev.dataTransfer?.files;
  if (!files || !files.length) return;
  _processTestAttachmentFiles([...files], testId);
}

// Files offload to IndexedDB (createAttachment → storeDocFile); size limits are
// the shared 10 MB/file + 50 MB/report caps (see _testAttachSizeGuard).
function _processTestAttachmentFiles(files, testId) {
  if (!_testAttachSizeGuard(files, testId)) return;
  // Read sequentially so we can fail mid-batch on errors
  let done = 0;
  files.forEach(async file => {
    try {
      await createAttachment({
        testResultId: testId,
        fileName: file.name,
        fileType: file.type,
        fileSize: file.size,
        file:     file,            // offloaded to IndexedDB + Storage (blobRef)
      });
    } catch (e) {
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.8bfc8d3723", { defaultValue: "Failed to save {{p0}}: {{p1}}", p0: file.name, p1: e?.message || e }) : (`Failed to save ${file.name}: ${e?.message || e}`)));
    }
    done++;
    if (done === files.length) renderTestDetail(testId);
  });
}

function deleteTestAttachmentUI(attachmentId, testId, _confirmed) {
  const a = (db.attachments || []).find(x => x.id === attachmentId);
  if (!a) return;
  if (!_confirmed) { confirmDataAction({ title: `Delete "${esc(a.fileName)}"?`, message: 'You can recover this in Trash.', confirmLabel: 'Delete', danger: true, onConfirm: () => deleteTestAttachmentUI(attachmentId, testId, true) }); return; }
  deleteAttachment(attachmentId);
  renderTestDetail(testId);
}

// Card showing mean ± stdev for every parameter that has 2+ scalar
// replicates. Hidden when there are no replicated measurements.
function _replicateRollupCardHtml(measurements, templateId) {
  const rollup = _measReplicateRollup(measurements);
  const ordRollup = (typeof _measOrdinalReplicateRollup === 'function')
    ? _measOrdinalReplicateRollup(measurements) : new Map();
  const catRollup = (typeof _measCategoricalReplicateRollup === 'function')
    ? _measCategoricalReplicateRollup(measurements, templateId) : new Map();
  const serRollup = (typeof _measSeriesReplicateRollup === 'function')
    ? _measSeriesReplicateRollup(measurements) : new Map();
  if (!rollup.size && !ordRollup.size && !catRollup.size && !serRollup.size) return '';

  // Section headings appear only when more than one measurement KIND has
  // replicates — a single-kind card needs no "Scalar" label above its one table.
  const multi = [rollup.size, ordRollup.size, catRollup.size, serRollup.size].filter(Boolean).length > 1;
  const _lbl = (text, first) => multi
    ? `<div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin:${first ? '2' : '14'}px 4px 4px">${text}</div>`
    : '';
  const _paramCell = g => `<td><strong>${esc(g.parameter)}</strong>${g.method ? `<div style="font-size:11px;color:var(--text-muted)">${esc(g.method)}</div>` : ''}</td>`;

  // Scalar — mean ± stdev ± CV%.
  const scalarSection = rollup.size ? `
    ${_lbl('Number', true)}
    <div class="table-wrap"><table style="font-size:13px">
      <thead><tr>
        <th>Parameter</th><th style="text-align:right">N</th><th style="text-align:right">Mean</th>
        <th style="text-align:right">Std Dev</th><th style="text-align:right">CV %</th><th>Unit</th>
      </tr></thead>
      <tbody>${[...rollup.values()].map(g => `<tr>
        ${_paramCell(g)}
        <td style="text-align:right;font-family:monospace">${g.n}</td>
        <td style="text-align:right;font-weight:600;font-family:monospace">${g.mean.toPrecision(4)}</td>
        <td style="text-align:right;font-family:monospace;color:var(--text-muted)">± ${g.stdev.toPrecision(3)}</td>
        <td style="text-align:right;font-family:monospace;color:var(--text-muted)">${g.stdev > 0 && g.mean !== 0 ? (100 * g.stdev / Math.abs(g.mean)).toFixed(1) + ' %' : '—'}</td>
        <td>${esc(g.unit || '—')}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : '';

  // Ordinal — the MEDIAN grade first (lower median: the grade a ranked result
  // reads as everywhere, 13r), then the most frequent, range and agreement
  // (mean is undefined on an ordered-category scale).
  const ordSection = ordRollup.size ? `
    ${_lbl('Ranked scale', !rollup.size)}
    <div class="table-wrap"><table style="font-size:13px">
      <thead><tr>
        <th>Parameter</th><th style="text-align:right">N</th><th style="text-align:center" title="Lower median by place on the scale: the grade these readings count as">Median grade</th>
        <th style="text-align:center">Most frequent</th><th style="text-align:center">Range</th><th style="text-align:right">Agreement</th>
      </tr></thead>
      <tbody>${[...ordRollup.values()].map(g => `<tr>
        ${_paramCell(g)}
        <td style="text-align:right;font-family:monospace">${g.n}</td>
        <td style="text-align:center;font-weight:600;font-family:monospace">${esc(g.medianLabel)}</td>
        <td style="text-align:center;font-family:monospace">${esc(g.modeLabel)}</td>
        <td style="text-align:center;font-family:monospace;color:var(--text-muted)">${g.spread === 0 ? esc(g.minLabel) : esc(g.minLabel) + '–' + esc(g.maxLabel)}</td>
        <td style="text-align:right;font-family:monospace;color:var(--text-muted)">${g.agreement.toFixed(0)} %</td>
      </tr>`).join('')}</tbody>
    </table></div>` : '';

  // Categorical — mode / agreement / vote breakdown (categories are unordered,
  // so no mean and no median/range).
  const catSection = catRollup.size ? `
    ${_lbl('Text', !rollup.size && !ordRollup.size)}
    <div class="table-wrap"><table style="font-size:13px">
      <thead><tr>
        <th>Parameter</th><th style="text-align:right">N</th><th style="text-align:center">Mode</th>
        <th style="text-align:right">Agreement</th><th>Breakdown</th>
      </tr></thead>
      <tbody>${[...catRollup.values()].map(g => `<tr>
        ${_paramCell(g)}
        <td style="text-align:right;font-family:monospace">${g.n}</td>
        <td style="text-align:center;font-weight:600;font-family:monospace"${g.tie ? ' title="A tie: the failing value counts, else the first"' : ''}>${esc(g.modeLabel)}${g.tie ? ' <span style="font-weight:400;color:var(--text-muted)">(tie)</span>' : ''}</td>
        <td style="text-align:right;font-family:monospace;color:var(--text-muted)">${g.agreement.toFixed(0)} %</td>
        <td style="font-family:monospace;color:var(--text-muted)">${esc(g.breakdown)}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : '';

  // Series / distribution — mean ± stdev of the REPRESENTATIVE value (time series
  // → final point, distribution → D50), which is how these types are reduced
  // everywhere else. Tagged so it's clear the stat is on the representative, not
  // the whole curve. This is what makes the card agree with minReps for series.
  const serSection = serRollup.size ? `
    ${_lbl('Series / distribution', !rollup.size && !ordRollup.size && !catRollup.size)}
    <div class="table-wrap"><table style="font-size:13px">
      <thead><tr>
        <th>Parameter</th><th style="text-align:right">N</th><th style="text-align:right">Mean</th>
        <th style="text-align:right">Std Dev</th><th style="text-align:right">CV %</th><th>Unit</th>
      </tr></thead>
      <tbody>${[...serRollup.values()].map(g => `<tr>
        ${_paramCell(g)}
        <td style="text-align:right;font-family:monospace">${g.n}</td>
        <td style="text-align:right;font-weight:600;font-family:monospace">${g.mean.toPrecision(4)} <span style="font-weight:400;color:var(--text-muted);font-size:11px" title="Statistic is on the representative value">(${esc(g.redLabel)})</span></td>
        <td style="text-align:right;font-family:monospace;color:var(--text-muted)">± ${g.stdev.toPrecision(3)}</td>
        <td style="text-align:right;font-family:monospace;color:var(--text-muted)">${g.stdev > 0 && g.mean !== 0 ? (100 * g.stdev / Math.abs(g.mean)).toFixed(1) + ' %' : '—'}</td>
        <td>${esc(g.unit || '—')}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : '';

  const parts = [];
  if (rollup.size)    parts.push('Number: mean ± stdev');
  if (ordRollup.size) parts.push('Ranked scale: mode / median / range');
  if (catRollup.size) parts.push('Text: mode / agreement');
  if (serRollup.size) parts.push('Series/dist: mean ± stdev of representative');
  const sub = multi
    ? parts.join(' · ') + ' (2+ readings)'
    : rollup.size    ? 'Mean ± stdev for parameters measured 2+ times'
    : ordRollup.size ? 'Mode / median / range for ranked-scale parameters measured 2+ times'
    : catRollup.size ? 'Mode / agreement for text parameters measured 2+ times'
    :                  'Mean ± stdev of the representative value (curve → final, distribution → D50), 2+ readings';
  return `<div class="card replicate-card" style="margin-top:16px">
    <div class="card-header">
      <h2>Replicate statistics</h2>
      <span style="font-size:11px;color:var(--text-muted)">${sub}</span>
    </div>
    ${scalarSection}${ordSection}${catSection}${serSection}
  </div>`;
}

// Session-level pre-fill — remember the last-used performedBy / lab /
// instrument values per browser. A tech generally has the same answer
// for "who ran this" and "which instrument" across a whole day's worth
// of tests; pre-filling these saves a click on every entry.
const _TR_SESSION_DEFAULTS_KEY = 'formlab_tr_session_defaults_v1';
// Remembered per ACCOUNT when signed in (build 32z): on a shared lab computer
// the next person no longer inherits the previous person's name / lab. Free
// (no account) keeps the per-browser key; a signed-in user's first read falls
// back to it once so existing values aren't lost.
function _trMe() {
  try { const p = (typeof window !== 'undefined') ? window.__pro : null; return (p && p.getCurrentUser) ? p.getCurrentUser() : null; } catch (_) { return null; }
}
function _trDefaultsKey() {
  const me = _trMe();
  return me && me.userId ? `${_TR_SESSION_DEFAULTS_KEY}:${me.userId}` : _TR_SESSION_DEFAULTS_KEY;
}
function _trGetSessionDefaults() {
  try {
    const raw = localStorage.getItem(_trDefaultsKey()) || localStorage.getItem(_TR_SESSION_DEFAULTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}
// A carried-over value the user edits is no longer "from your last report".
function _trDropLastNote(inp) {
  inp?.closest('.form-group')?.querySelector('.tr-last-note')?.remove();
}
// "Use last: <instrument>" — fill the run instrument on request (never silently). The run's instrument is the fallback
// for every row whose Test Method names none, so the link says which rows those are (dogfooding 8 Dec: Leo took "Use
// last: Benchtop pH Meter" for his pH reading, his pH method already named a meter, and the one row that took it was
// Gloss 60°). No row would take it: no link.
//   → the parameter names of the filled rows that would use the run's instrument.
function _trRunInstRows() {
  return [...document.querySelectorAll('#tr-meas-body tr[data-row-idx]')].map(tr => {
    const p = (tr.querySelector('.tr-param')?.value || '').trim();
    if (!p || (tr.querySelector('.tr-inst-row')?.value || '').trim()) return '';
    return _trMeasInstrument({ parameter: p, parameterId: tr.dataset.paramId || '' }, {}).source === 'method' ? '' : p;
  }).filter(Boolean);
}
// Was <param>'s most recent reading taken on <name> (its row's instrument, else its report's)? "Use last" offers itself
// only for those rows (dogfooding 9 Dec: "Use last: Benchtop pH Meter (for Gloss 60°)" while the last gloss reading,
// TEST-0286, used the 60° Glossmeter; the one gloss on the pH meter was the 8 Dec slip this hint caused).
function _trInstMeasured(name, param) {
  const n = String(name || '').trim().toLowerCase(), p = String(param || '').trim().toLowerCase();
  if (!n || !p) return false;
  let best = null, bestKey = '';
  (db.testResults || []).forEach(t => {
    if (!t || t._trashed) return;
    const key = String(t.testDate || '').slice(0, 10) + '|' + String(t.createdAt || '');
    (t.measurements || []).forEach(m => {
      if (!m || String(m.parameter || '').trim().toLowerCase() !== p) return;
      if (best === null || key > bestKey) { bestKey = key; best = String(m.instrument || t.instrument || '').trim().toLowerCase(); }
    });
  });
  return best === n;
}
function _trLastInstLabel() {
  const box = document.getElementById('tr-inst-last');
  const a = box && box.querySelector('a');
  if (!a) return;
  const name = a.dataset.inst || '';
  const filled = [...document.querySelectorAll('#tr-meas-body tr[data-row-idx]')].some(tr => (tr.querySelector('.tr-param')?.value || '').trim());
  const rows = _trRunInstRows().filter(p => typeof _trInstMeasured !== 'function' || _trInstMeasured(name, p));
  box.style.display = filled && !rows.length ? 'none' : '';
  a.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.a2a33352f9", { defaultValue: "Use last: {{p0}}", p0: name }) : (`Use last: ${name}`)) + (rows.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.b7958410fa", { defaultValue: "(for {{p0}})", p0: rows.length > 3 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.b244e4f5b1", { defaultValue: "{{p0}} and {{p1}} more", p0: rows.slice(0, 3).join(', '), p1: rows.length - 3 }) : (rows.slice(0, 3).join(', ') + ' and ' + (rows.length - 3) + ' more')) : rows.join(', ') }) : (` (for ${rows.length > 3 ? rows.slice(0, 3).join(', ') + ' and ' + (rows.length - 3) + ' more' : rows.join(', ')})`)) : '');
}
function _trUseLastInstrument(a) {
  const inp = document.getElementById('tr-inst');
  if (!inp || !a) return;
  inp.value = a.dataset.inst || '';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  document.getElementById('tr-inst-last')?.remove();
}

function _trSaveSessionDefaults(d) {
  try {
    const cur = _trGetSessionDefaults();
    const next = { ...cur };
    ['performedBy', 'lab', 'instrument'].forEach(k => {
      if (d[k] && d[k].trim()) next[k] = d[k].trim();
    });
    localStorage.setItem(_trDefaultsKey(), JSON.stringify(next));
  } catch {}
}

// Sample-level pre-fill — find the most recent prior test that would
// give the most useful default measurement values for a NEW test entry.
// Priority:
//   1. Most recent test of the SAME sample (best signal; usually you're
//      re-testing the same physical specimen at a later time point).
//   2. Otherwise, most recent test of any sample on the SAME formulation
//      (still useful — same recipe, different batch/specimen).
// Returns { srcTest, srcSampleId, srcSampleUid, daysAgo, sameSample } or null.
// Whole calendar days in the lab's own day, negative when dated ahead: measured from UTC midnight, a report dated today
// read "1 day ago" in a US evening (dogfood 20 Dec, round 13).
function _trDaysAgo(t) {
  const day = t && t.testDate ? String(t.testDate).slice(0, 10) : t && t.createdAt ? flLocalDay(t.createdAt) : '';
  return day ? Math.round((Date.parse(flTodayIso() + 'T00:00:00Z') - Date.parse(day + 'T00:00:00Z')) / 864e5) : NaN;
}
function _trFindPrefillSource(targetSampleId) {
  if (!targetSampleId) return null;
  const all = db.testResults || [];
  const targetSample = (db.samples || []).find(s => s.id === targetSampleId);
  const ts = (t) => t.testDate ? new Date(t.testDate).getTime() : (t.createdAt ? new Date(t.createdAt).getTime() : 0);
  // Same test date: the later entered wins (dogfood 5 Dec: two reports on 30 Nov, the stale Cleaner QC one was copied).
  // A retest repeats only some rows, so a full report comes ahead of it (DF-1216 T4: a new report pre-filled only the
  // pH a retest had repeated, though the panel has three parameters).
  const newest = (a, b) => ((!!a.retestOf) - (!!b.retestOf)) || (ts(b) - ts(a)) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  // Priority 1: same sample
  const sameSampleTests = all
    .filter(t => t.sampleId === targetSampleId && (t.measurements || []).length > 0)
    .sort(newest);
  if (sameSampleTests.length) {
    const src = sameSampleTests[0];
    return {
      srcTest:      src,
      srcSampleId:  src.sampleId,
      srcSampleUid: targetSample?.uid || '',
      daysAgo:      _trDaysAgo(src),
      sameSample:   true,
    };
  }
  // Priority 2: same formulation, different sample
  if (!targetSample?.formulationId) return null;
  const sibSampleIds = new Set(
    (db.samples || []).filter(s => s.formulationId === targetSample.formulationId).map(s => s.id)
  );
  // A sibling report on the formula's release panel comes first: a new sample of a repeat batch is tested on it.
  const relId = ((db.formulations || []).find(f => f.id === targetSample.formulationId) || {}).releasePanelId || '';
  const sameFormulaTests = all
    .filter(t => sibSampleIds.has(t.sampleId) && (t.measurements || []).length > 0)
    // Then one on a panel over an ad hoc one (DF-1215b L3: an October report typed by hand, pH 5.0–7.0, came ahead of
    // the Floor Polish QC panel's 7.5–9.0).
    .sort((a, b) => (relId ? ((b.templateId === relId) - (a.templateId === relId)) : 0) || ((!!b.templateId) - (!!a.templateId)) || newest(a, b));
  if (sameFormulaTests.length) {
    const src = sameFormulaTests[0];
    const srcSample = (db.samples || []).find(s => s.id === src.sampleId);
    return {
      srcTest:      src,
      srcSampleId:  src.sampleId,
      srcSampleUid: srcSample?.uid || '',
      daysAgo:      _trDaysAgo(src),
      sameSample:   false,
    };
  }
  return null;
}

// Track which test we pre-filled from, so the banner can name it and
// the "Clear values" link knows what to reset to (just empty values,
// keep the structure).
let _trPrefillSource = null;

// Sample being tested in the active modal — stashed by openTestModal so
// downstream validators (specifically the outlier check) can look up
// the formulation and compute a cohort of prior measurements without
// having to pass the id through every call.
let _trSampleId = null;
// Id of the test being edited (null for a new test). Used to EXCLUDE
// the test's own prior measurements from the outlier cohort when
// editing, otherwise editing a value would compare it to itself and
// always look "in range".
let _trEditingTestId = null;
// An UNSAVED new report handed to the editor by Retest / Duplicate (build 39s):
// { reportName, templateId, lab, instrument, equipmentId, measurements, title }.
// Those used to createTestResult() first and open the editor on the saved copy,
// so Cancel left a blank report behind. Now the editor opens as New, filled
// from this, and nothing is written until Save. Reset on every editor open.
let _trDraft = null;
// A new report on a sample with nothing to copy starts on its formula's release panel (dogfooding 9 Dec: BATCH-0224's
// first sample opened on one blank row although FORM-0169 names Floor Polish QC). '' when it did not.
let _trStartPanelId = '';
// A copied formula with no release panel and no reports yet: the panel of the formula it was started from (Jun, 10 Dec):
// its release panel, else the panel of its latest report. Follows "started from" up to 3 steps. { tm, src } or null.
let _trStartPanelSrc = null;
function _trSourceFormulaPanelFor(sampleId) {
  const s = sampleId ? (db.samples || []).find(x => x.id === sampleId) : null;
  let f = s && s.formulationId ? (db.formulations || []).find(x => x.id === s.formulationId) : null;
  const live = id => { const tm = id ? (db.templates || []).find(x => x && x.id === id && !x._trashed) : null; return tm && (tm.parameters || []).length ? tm : null; };
  for (let hop = 0; f && f.startedFromId && hop < 3; hop++) {
    const src = (db.formulations || []).find(x => x && x.id === f.startedFromId);
    if (!src) return null;
    const sids = new Set((db.samples || []).filter(x => x && x.formulationId === src.id).map(x => x.id));
    const ts = t => String(t.testDate || t.createdAt || '');
    const reports = (db.testResults || []).filter(t => t && !t._trashed && sids.has(t.sampleId) && live(t.templateId)).sort((a, b) => ts(b).localeCompare(ts(a)));
    const rel = live(src.releasePanelId);
    if (rel) return { tm: rel, src, last: reports.find(t => t.templateId === rel.id) || null };
    if (reports[0]) return { tm: live(reports[0].templateId), src, last: reports[0] };
    f = src;
  }
  return null;
}
// The rows of a copied formula's first report: as on the original's last report on that panel, so the specs typed there
// and its replicate rows come along (24 Dec: three specimens and "≥ 10" were set up again for each index), then any
// panel parameter that report left out. No readings, notes or instrument: those belong to the other sample.
function _trSourceRows(sp) {
  const fresh = sp.tm.parameters.map(r => _trPanelRowDefaults(r));
  if (!sp.last) return fresh;
  const keep = ['parameter', 'parameterId', 'type', 'valueType', 'unit', 'method', 'specRaw', 'acceptanceCriteria', 'scaleKey', 'scale', 'conditions'];
  const rows = (sp.last.measurements || []).filter(m => m && m.parameter).map(m => {
    const o = { value: '' };
    keep.forEach(k => { if (m[k] != null) o[k] = JSON.parse(JSON.stringify(m[k])); });
    return o;
  });
  const has = p => rows.some(m => (p.parameterId && m.parameterId === p.parameterId) || String(m.parameter).trim().toLowerCase() === String(p.parameter || '').trim().toLowerCase());
  const out = [...rows, ...fresh.filter(p => !has(p))];
  _trRefreshCopiedUnits(out, sp.tm.id);
  return out;
}
// Panels to offer first in the picker (Jun, 10 Dec): this formula's release panel, panels used on it, on the formula it
// was started from, then the 5 you used last. Up to 8, live panels only.
function _trSuggestedPanelIds(sampleId) {
  const out = [], add = id => { if (id && !out.includes(id) && (db.templates || []).some(t => t && t.id === id && !t._trashed)) out.push(id); };
  const ts = t => String(t.testDate || t.createdAt || '');
  const usedOn = fid => { const sids = new Set((db.samples || []).filter(x => x && x.formulationId === fid).map(x => x.id));
    return (db.testResults || []).filter(t => t && !t._trashed && t.templateId && sids.has(t.sampleId)).sort((a, b) => ts(b).localeCompare(ts(a))).map(t => t.templateId); };
  const s = sampleId ? (db.samples || []).find(x => x.id === sampleId) : null;
  const f = s && s.formulationId ? (db.formulations || []).find(x => x.id === s.formulationId) : null;
  if (f) {
    add(f.releasePanelId); usedOn(f.id).forEach(add);
    const src = f.startedFromId ? (db.formulations || []).find(x => x && x.id === f.startedFromId) : null;
    if (src) { add(src.releasePanelId); usedOn(src.id).forEach(add); }
  }
  const recent = [];
  (db.testResults || []).filter(t => t && !t._trashed && t.templateId).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .forEach(t => { if (recent.length < 5 && !recent.includes(t.templateId)) recent.push(t.templateId); });
  recent.forEach(add);
  return out.slice(0, 8);
}
function _trStartPanelBannerHtml() {
  const p = _trStartPanelSrc;
  if (!p || !p.src) return '';
  return `
    <div id="tr-prefill-banner" style="display:flex;align-items:center;gap:10px;padding:9px 12px;margin-bottom:10px;background:var(--dk-sky-bg, #f0f9ff);border:1px solid var(--dk-sky-line, #bae6fd);border-radius:6px;font-size:12.5px;color:var(--dk-sky-fg, #0c4a6e)">
      <span style="font-size:15px">✶</span>
      <span style="flex:1;line-height:1.45">Panel <strong>${esc(p.tm.name || '')}</strong> from <strong>${esc(p.src.uid || '')}</strong> · ${esc(p.src.name || '')}, the formula this one was copied from.${p.last ? ` Rows and specs as on <strong>${esc(p.last.uid || p.last.reportName || '')}</strong>.` : ''}</span>
      <button type="button" onclick="document.getElementById('tr-prefill-banner').style.display='none'" aria-label="Dismiss"
              style="background:none;border:none;color:var(--dk-sky-fg, #0c4a6e);cursor:pointer;font-size:16px;line-height:1;padding:0 4px">×</button>
    </div>`;
}
// The live release panel of the sample's formula, or null.
function _trReleasePanelFor(sampleId) {
  const s = sampleId ? (db.samples || []).find(x => x.id === sampleId) : null;
  const f = s && s.formulationId ? (db.formulations || []).find(x => x.id === s.formulationId) : null;
  const tm = f && f.releasePanelId ? (db.templates || []).find(x => x.id === f.releasePanelId && !x._trashed) : null;
  return tm && (tm.parameters || []).length ? tm : null;
}

// ----- Outlier detection -----
// Statistical check that catches transcription errors / calibration
// drift / wrong-sample-mix-up — values that are within spec but
// inconsistent with the same parameter on similar samples. Surfaces
// as a soft inline warning, never blocks save.
//
// Cohort: prior numeric measurements of the same parameter on any
// sample belonging to the same formulation. Falls back to "no check"
// when N < MIN_HISTORY (sigma is too noisy on small samples).
//
// Threshold: mean ± 3σ. Distribution is assumed roughly Gaussian,
// which is a fine first-pass for most lab measurements; can be
// replaced with MAD/IQR later if real-world data shows heavy tails.
const _OUTLIER_MIN_HISTORY = 5;
const _OUTLIER_SIGMA       = 3;

// condKey (optional, a _resultCondKey): only readings under the same run
// condition (13q) — a new 40 °C reading was judged against ambient history.
function _outlierCohort(parameter, formulationId, excludeTestId, condKey) {
  if (!parameter || !formulationId) return [];
  const sampleIds = new Set(
    (db.samples || []).filter(s => s.formulationId === formulationId).map(s => s.id)
  );
  const values = [];
  (db.testResults || []).forEach(t => {
    if (!sampleIds.has(t.sampleId)) return;
    if (excludeTestId && t.id === excludeTestId) return;  // don't compare to self when editing
    (t.measurements || []).forEach(m => {
      if ((m.parameter || '').trim() !== parameter) return;
      if (condKey != null && typeof _resultCondKey === 'function' && _resultCondKey(m) !== condKey) return;
      const v = flMeasNum(m).value;   // a curve's representative, not its point count (12v)
      if (Number.isFinite(v)) values.push(v);
    });
  });
  return values;
}

function _outlierThresholds(parameter, formulationId, excludeTestId, condKey) {
  const values = _outlierCohort(parameter, formulationId, excludeTestId, condKey);
  if (values.length < _OUTLIER_MIN_HISTORY) return null;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  // Sample standard deviation (n-1 denominator) — slightly less biased
  // than population sigma on small N. Falls back to 0 when all values
  // are identical, in which case we suppress the check (can't flag
  // anything if every prior value was the same).
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, values.length - 1);
  const sigma = Math.sqrt(variance);
  if (sigma === 0 || !Number.isFinite(sigma)) return null;
  return {
    mean, sigma, n: values.length,
    low:  mean - _OUTLIER_SIGMA * sigma,
    high: mean + _OUTLIER_SIGMA * sigma,
  };
}

// Returns { isOutlier, info } where info has descriptive numbers for
// the tooltip. Tolerates non-numeric / blank input by returning null.
function _checkOutlier(rawValue, parameter, formulationId, excludeTestId, condKey) {
  const v = parseFloat(rawValue);
  if (!Number.isFinite(v)) return null;
  const t = _outlierThresholds(parameter, formulationId, excludeTestId, condKey);
  if (!t) return null;
  const isOutlier = v < t.low || v > t.high;
  return { isOutlier, value: v, ...t };
}

// A prior report's rows for a new one: structure kept (parameter, type,
// unit, method, spec, notes), readings dropped, the reading kept as a hint
// for the placeholder. The ids go too, so the new rows mint their own.
function _trBlankPrefillRows(measurements) {
  return JSON.parse(JSON.stringify(measurements || [])).map(m => {
    const last = _trLastValueHint(m);
    ['id', 'value', 'numericValue', 'points', 'pointsRaw', 'bins', 'binsRaw'].forEach(k => { delete m[k]; });
    if (last) m._last = last;
    return m;
  });
}
function _trLastValueHint(m) {
  const type = (typeof _measType === 'function') ? _measType(m) : 'scalar';
  if (type === 'time_series') { const n = Array.isArray(m.points) ? m.points.length : 0; return n ? `${n} pts` : ''; }
  if (type === 'distribution') { const n = Array.isArray(m.bins) ? m.bins.length : 0; return n ? `${n} bins` : ''; }
  const v = (typeof _measDisplayValueShort === 'function') ? _measDisplayValueShort(m) : '';
  return String(v || (m.value == null ? '' : m.value)).trim();
}

// Render the pre-fill banner. Tells the user the rows came from a prior
// test and distinguishes "same sample" from "same formulation, different
// sample". The readings are not copied (11r): they show as grey hints.
function _trPrefillBannerHtml(src) {
  if (!src) return '';
  const srcName = src.srcTest.reportName || src.srcTest.uid || 'previous test';
  // Build a "when" phrase. Prefer "N days ago" for recent past tests
  // (the common case), fall back to the raw date for future-dated or
  // missing-date tests (sometimes seen in demo / future-stability data).
  const daysAgo = src.daysAgo;
  const dateStr = src.srcTest.testDate || '';
  let whenStr;
  if (!Number.isFinite(daysAgo) || daysAgo < 0) {
    whenStr = dateStr ? `dated ${dateStr}` : 'previously';
  } else if (daysAgo === 0)  whenStr = 'today';
  else if (daysAgo === 1)    whenStr = '1 day ago';
  else                       whenStr = `${daysAgo} days ago`;
  const sampleNote = src.sameSample
    ? `on this sample`
    : `on similar sample <strong>${esc(src.srcSampleUid || src.srcSampleId)}</strong> (same formula)`;
  return `
    <div id="tr-prefill-banner" style="display:flex;align-items:center;gap:10px;padding:9px 12px;margin-bottom:10px;background:var(--dk-sky-bg, #f0f9ff);border:1px solid var(--dk-sky-line, #bae6fd);border-radius:6px;font-size:12.5px;color:var(--dk-sky-fg, #0c4a6e)">
      <span style="font-size:15px">✶</span>
      <span style="flex:1;line-height:1.45">
        Rows from <strong>${esc(srcName)}</strong> (${esc(whenStr)}) ${sampleNote}.
        Values start blank; its readings show in gray.
      </span>
      <button type="button" onclick="document.getElementById('tr-prefill-banner').style.display='none'" title="Dismiss this notice"
              style="background:none;border:none;color:var(--dk-sky-fg, #0c4a6e);cursor:pointer;font-size:16px;line-height:1;padding:0 4px">×</button>
    </div>`;
}

// Set true by a "Save anyway?" confirm so the next save pass skips the
// incomplete-test gate. Reset on modal open + after a successful save.
let _testModalForceSave = false;

// A report belongs to a sample, so "+ Test Report" on the list asks which one first (most recent at the top).
// Dogfood 11 Dec: the list had no add button; reports could only start from a sample.
function _newTestSampleOptions(samples, formulations) {
  const fName = id => { const f = (formulations || []).find(x => x && x.id === id); return f ? (f.name || f.uid || '') : ''; };
  return (samples || []).filter(s => s && !s.deletedAt)
    // Newest prepared first; samples prepared the same day, newest made first (rerun 11 Dec: SAMP-0001 led 14 same-day samples).
    .slice().sort((a, b) => String(b.preparedDate || b.createdAt || '').localeCompare(String(a.preparedDate || a.createdAt || ''))
      || String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .map(s => ({ id: s.id, label: [s.uid, s.name, fName(s.formulationId)].filter(Boolean).join(' · ') }));
}
let _trReportAfterSample = false;
function openNewTestReportPicker() {
  const opts = _newTestSampleOptions(db.samples, db.formulations);
  if (!opts.length) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.be5be1e7fa", { defaultValue: "A test report is for a sample. Add a sample first." }) : ('A test report is for a sample. Add a sample first.')));
    // Saving that sample comes back to its report (24 Dec: it ended on the sample's page).
    if (typeof openSampleModal === 'function') { openSampleModal(); _trReportAfterSample = true; const was = _modalOnCancel; _modalOnCancel = () => { _trReportAfterSample = false; if (was) was(); }; }
    return;
  }
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.04201f0408", { defaultValue: "New Test Report" }) : ('New Test Report')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.04a2846714", { defaultValue: "<div class=\"form-group\"><label class=\"form-label\" for=\"ntr-sample\">Sample</label> <select id=\"ntr-sample\" class=\"form-control\">{{p0}}</select></div>", p0: opts.map(o => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('') }) : (`<div class="form-group"><label class="form-label" for="ntr-sample">Sample</label>
      <select id="ntr-sample" class="form-control">${opts.map(o => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('')}</select></div>`)),
    () => { const sid = document.getElementById('ntr-sample').value; setTimeout(() => openTestModal(null, sid), 0); return true; },
    false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.fa4d82b70d", { defaultValue: "Continue" }) : ('Continue')));
}

function openTestModal(id, sId, draft) {
  _testModalForceSave = false;
  // Belt-and-suspenders: tear down any lingering serial connection from a
  // prior editor session before opening a fresh one.
  if (typeof serialDisconnect === 'function') serialDisconnect();
  const t = id ? db.testResults.find(x => x.id === id) : null;
  // An edit keeps the report on its own sample: the save writes sId, and a caller that passed none (or the text
  // 'undefined') used to cut the report loose from its sample and formula (out-of-spec sim, 19 Nov).
  if (t && (!sId || sId === 'undefined' || sId === 'null')) sId = t.sampleId || null;

  // Stash sample context for downstream validators (outlier check uses
  // this to resolve formulation → cohort of prior measurements).
  _trSampleId = sId || t?.sampleId || null;
  _trEditingTestId = t?.id || null;
  _trDraft = (!t && draft && typeof draft === 'object') ? draft : null;

  // Determine initial measurements. For an EDIT, use the existing test's
  // measurements verbatim. For a NEW test, try pre-fill from the most
  // recent prior test (same sample first, then same formulation).
  _trPrefillSource = null;
  _trStartPanelId = '';
  _trStartPanelSrc = null;
  if (t?.measurements?.length) {
    _trMeasurements = JSON.parse(JSON.stringify(t.measurements));
    // EDIT: measurements whose spec is INHERITED from the panel carry no specRaw
    // of their own (matching specs aren't persisted — see the save path), and the
    // editor's spec cell reads only the row's own spec. Without this the spec cell
    // would show BLANK when re-opening a report saved from a panel. Stamp the
    // template's exact specRaw so the inherited spec shows AND the save path still
    // detects "matches template" and keeps it inherited.
    _trStampTemplateSpecs(_trMeasurements, t.templateId);
  } else if (_trDraft) {
    // Retest / Duplicate: the draft's rows (values already blanked), no
    // "pre-filled from" banner — nothing was carried over but the structure.
    _trMeasurements = JSON.parse(JSON.stringify(_trDraft.measurements || []));
    if (!_trMeasurements.length) _trMeasurements = [{ parameter: '', valueType: 'Numerical', value: '', unit: '', method: '', notes: '' }];
    _trRefreshCopiedUnits(_trMeasurements, _trDraft.templateId);
    _trStampTemplateSpecs(_trMeasurements, _trDraft.templateId);
  } else {
    const pre = _trFindPrefillSource(sId);
    if (pre) {
      _trPrefillSource = pre;
      // Copy the rows from the source test, NOT its readings (build 11r).
      // Copied values used to sit in the boxes as if typed: a row nobody
      // re-measured saved as today's result, and on a stability trend a
      // repeated value reads as perfect stability. Each value starts blank,
      // with the previous reading as a grey placeholder (row._last).
      _trMeasurements = _trBlankPrefillRows(pre.srcTest.measurements);
      _trRefreshCopiedUnits(_trMeasurements, pre.srcTest.templateId);
      // Same inherited-spec stamping as the edit path (from the SOURCE test's
      // template) so a prefilled row shows its spec immediately.
      _trStampTemplateSpecs(_trMeasurements, pre.srcTest.templateId);
    } else if (typeof _trReleasePanelFor === 'function' && _trReleasePanelFor(sId)) {
      const rel = _trReleasePanelFor(sId);
      _trStartPanelId = rel.id;
      _trMeasurements = rel.parameters.map(r => _trPanelRowDefaults(r));
      _trStampTemplateSpecs(_trMeasurements, rel.id);
    } else if (typeof _trSourceFormulaPanelFor === 'function' && _trSourceFormulaPanelFor(sId)) {
      const sp = _trSourceFormulaPanelFor(sId);
      _trStartPanelId = sp.tm.id; _trStartPanelSrc = sp;
      _trMeasurements = _trSourceRows(sp);
      _trStampTemplateSpecs(_trMeasurements, sp.tm.id);
    } else {
      _trMeasurements = [{ parameter: '', valueType: 'Numerical', value: '', unit: '', method: '', notes: '' }];
    }
  }
  // Reset per-modal expansion state so a previous edit session doesn't
  // leak expansion preferences into this one.
  _trMeasExpanded.clear();
  _trCondNudged = false;
  // Rebuild parameter history once per editor open. Powers the
  // parameter-name datalist + the on-blur unit/method/spec auto-fill.
  _trBuildParamHistory();

  // For NEW reports, pre-fill the name as
  //   {SampleUID}_{ISODate}_{TestKind}
  // where TestKind is the slugified Test Panel name once a panel is
  // loaded (e.g. "LatexPaintPhysQC"), else the generic "Test". Underscores
  // separate every segment so the name is filename-safe — no spaces, no
  // parens, no em-dash. Same-sample/same-day duplicates get a "_2", "_3"
  // suffix. Skip when editing an existing report (preserve whatever was
  // saved). The auto-default is stashed on the input's dataset so
  // trLoadTemplate can recompute it on panel load only when the user
  // hasn't customized the field.
  const todayIso = _trTodayLocalIso();
  const sample = sId ? db.samples.find(x => x.id === sId) : null;
  const sampleUid = sample?.uid || sample?.id || '';
  let defaultName = '';
  if (_trDraft) {
    // Retest / Duplicate already chose the name ("… — <today>", "… (copy)").
  } else if (!t && sampleUid) {
    // Pre-pick: prefill source carries a templateId when the user is
    // duplicating an earlier test → use that panel's name slug as the
    // initial kind. Otherwise the generic "Test" marker holds the slot
    // until the user clicks Load on a panel.
    const prefillPanel = (_trPrefillSource?.srcTest?.templateId || _trStartPanelId)
      ? _trTemplateById(_trPrefillSource?.srcTest?.templateId || _trStartPanelId)
      : null;
    // No panel: the rows it starts with name it (dogfooding 26 Nov: the form opened on "…_Test" with viscosity and pH filled in).
    const initialSlug = prefillPanel?.name ? _trSlugifyPanelName(prefillPanel.name, 30)
      : _trParamsSlug(((_trPrefillSource && _trPrefillSource.srcTest && _trPrefillSource.srcTest.measurements) || []).map(m => m && m.parameter));
    const base = _trReportNameBase(sampleUid, todayIso, initialSlug);
    const sameDay = (db.testResults || []).filter(r =>
      r.sampleId === sId &&
      (r.testDate || '').slice(0, 10) === todayIso
    ).length;
    defaultName = sameDay > 0 ? `${base}_${sameDay + 1}` : base;
  }
  // Start with the report series this sample (or its formula) already uses —
  // "Clarifying Shampoo QC — <today>" — when there is one (build 11q); the
  // automatic name above stays one Suggest click away. It is the first
  // suggestion, so it follows Test Date / panel changes until edited.
  const seriesName = (!t && !_trDraft && sId) ? (_trSuggestReportNames({ sampleId: sId, date: todayIso, editingId: null })[0] || '') : '';

  // Wire up Excel-style keyboard navigation + auto-name change handler
  // after the modal mounts. Event delegation on tbody means the listeners
  // auto-clean when the modal is removed.
  requestAnimationFrame(() => {
    // Linked-equipment chip for the run-default instrument. `fl-eq-link` fires
    // from _eqPickerLink, so typing AND "Pick from library" both refresh it.
    const instInp = document.getElementById('tr-inst');
    if (instInp) {
      instInp.addEventListener('fl-eq-link', _trInstChipRefresh);
      instInp.addEventListener('input', _trInstChipRefresh);
      _trInstChipRefresh();
      // Rows with no instrument of their own (and none from their method) fall back to the run's: say so as it changes.
      instInp.addEventListener('input', _trSyncAllInstrumentHints);
      instInp.addEventListener('fl-eq-link', _trSyncAllInstrumentHints);
    }
    _trSyncAllInstrumentHints();
    const tbody = document.getElementById('tr-meas-body');
    if (instInp) { instInp.addEventListener('input', _trInstWarnSoon); instInp.addEventListener('fl-eq-link', _trInstWarnSoon); }
    if (tbody) {
      _trValidateAllRows();
      // Rows come and go by many paths (Load panel, paste, Add row, delete): watch the body, not each path.
      tbody.addEventListener('input', _trInstWarnSoon); tbody.addEventListener('change', _trInstWarnSoon);
      tbody.addEventListener('fl-eq-link', _trInstWarnSoon);
      try { new MutationObserver(_trInstWarnSoon).observe(tbody, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-param-id', 'data-equipment-id'] }); } catch (_) {}
      _trInstWarnRefresh();
      tbody.addEventListener('keydown', _trMeasKeydown);
      // When the user blurs a parameter input (change fires on commit),
      // re-evaluate the auto-generated Report Name. The helper itself
      // decides whether anything actually needs updating — it's a no-op
      // if a panel is already loaded OR the user has customized the name.
      tbody.addEventListener('change', e => {
        if (e.target.classList && e.target.classList.contains('tr-param')) {
          _trUpdateAutoReportName();
        }
      });
    }
  });

  // New-report defaults (build 32z). Performed by = the signed-in user's name,
  // else what this account/browser used last, else the account email. Lab =
  // last used. Instrument is NOT carried over: it's the fallback instrument for
  // every measurement whose Test Method has none, so a stale one would quietly
  // credit readings to the wrong equipment (drift-by-instrument). A one-click
  // "Use last" link offers it instead. Carried-over values say so.
  const _trDef = t ? {} : _trGetSessionDefaults();
  const _trMeNow = t ? null : _trMe();
  const _trByVal = t ? (t.performedBy || '') : ((_trMeNow && _trMeNow.displayName) || _trDef.performedBy || (_trMeNow && _trMeNow.email) || '');
  const _trByLast = !t && !(_trMeNow && _trMeNow.displayName) && !!_trDef.performedBy;
  const _trLabVal = t ? (t.lab || '') : ((_trDraft && _trDraft.lab) || _trDef.lab || '');
  const _trLabLast = !t && !(_trDraft && _trDraft.lab) && !!_trDef.lab;
  // The run's instrument comes along on a Retest / Duplicate (same set-up), and
  // the draft names it, so no "Use last" offer.
  const _trInstVal = t ? (t.instrument || '') : ((_trDraft && _trDraft.instrument) || '');
  const _trEqVal = t ? (t.equipmentId || '') : ((_trDraft && _trDraft.equipmentId) || '');
  const _trTmplVal = t ? (t.templateId || '') : ((_trDraft && _trDraft.templateId) || _trPrefillSource?.srcTest?.templateId || _trStartPanelId || '');
  const _trLastInst = (!t && !_trDraft && _trDef.instrument) ? _trDef.instrument : '';
  const _trLastNote = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.55f0e8e962", { defaultValue: "<span class=\"tr-last-note\">from your last report</span>" }) : ('<span class="tr-last-note">from your last report</span>'));
  showModal(t ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.abe014aba3", { defaultValue: "Edit Test Report" }) : ('Edit Test Report')) : (_trDraft && _trDraft.title) || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.04201f0408", { defaultValue: "New Test Report" }) : ('New Test Report')), `
    ${_trParamDatalistHtml()}
    ${methodDatalistHtml('tr-method-list')}
    <div class="form-grid">
      ${uidFieldHtml('TEST', db.testResults, t?.uid, { compact: true })}
      <div class="form-group">
        <label>Report Name</label>
        ${t ? `<input id="tr-rname" value="${esc(t.reportName || '')}" data-auto-default="" placeholder="e.g. SAMP-001_2026-05-28_LatexPaintPhysQC" />`
          : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.9ed5da635a", { defaultValue: "<div style=\"display:flex;gap:6px;align-items:center\"> <input id=\"tr-rname\" value=\"{{p0}}\" data-auto-default=\"{{p1}}\"{{p2}} placeholder=\"e.g. SAMP-001_2026-05-28_LatexPaintPhysQC\" style=\"flex:1;min-width:0\" /> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"trSuggestReportName()\" data-tip=\"The next name in this sample's (or formula's) report series, the panel and date, or the automatic name. Click again for another\" style=\"white-space:nowrap;height:38px\"><span class=\"fl-ar fl-redo\"></span> Suggest</button> </div>", p0: esc((_trDraft && _trDraft.reportName) || seriesName || defaultName), p1: esc((_trDraft && _trDraft.nameFollows && _trDraft.reportName) || defaultName), p2: seriesName ? ` data-suggested="${esc(seriesName)}" data-suggest-at="0"` : '' }) : (`<div style="display:flex;gap:6px;align-items:center">
          <input id="tr-rname" value="${esc((_trDraft && _trDraft.reportName) || seriesName || defaultName)}" data-auto-default="${esc((_trDraft && _trDraft.nameFollows && _trDraft.reportName) || defaultName)}"${seriesName ? ` data-suggested="${esc(seriesName)}" data-suggest-at="0"` : ''} placeholder="e.g. SAMP-001_2026-05-28_LatexPaintPhysQC" style="flex:1;min-width:0" />
          <button type="button" class="btn btn-secondary btn-sm" onclick="trSuggestReportName()" data-tip="The next name in this sample's (or formula's) report series, the panel and date, or the automatic name. Click again for another" style="white-space:nowrap;height:38px"><span class="fl-ar fl-redo"></span> Suggest</button>
        </div>`))}
      </div>
      <div class="form-group">
        <label>Test Date / Time${flDateQuickHtml('tr-date', { now: 'tr-time' })}</label>
        <div style="display:flex;gap:6px">
          <input id="tr-date" type="date" value="${esc(t ? (t.testDate || '') : todayIso)}" style="flex:1;min-width:0" onchange="_trUpdateAutoReportName();_trInstWarnSoon()" />
          <input id="tr-time" type="time" value="${t?.testTime||''}" style="width:9.5em;flex:0 0 auto" title="Optional time of day (local). Stored with your current UTC offset; orders same-day points on the Stability chart." />
        </div>
      </div>
      <div class="form-group">
        <label>Performed By ${_trByLast ? _trLastNote : ''}</label>
        <input id="tr-by" value="${esc(_trByVal)}" placeholder="Name" oninput="_trDropLastNote(this)" data-fl-person="testResults.performedBy batches.preparedBy samples.preparedBy" />
      </div>
      <div class="form-group">
        <label>Lab / Facility ${_trLabLast ? _trLastNote : ''}</label>
        <input id="tr-lab" list="tr-lab-list" value="${esc(_trLabVal)}" placeholder="Internal, External lab name…" oninput="_trDropLastNote(this)" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('tr-lab-list', 'testResults.lab') : ''}
      </div>
      <div class="form-group span-2">
        <label>Instrument / Equipment <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:normal;cursor:help;border-bottom:1px dotted currentColor" data-tip="Used by any measurement without its own instrument. Rows inherit from their Test Method; override below.">(default for the run)</span></label>
        <div style="display:flex;gap:6px;align-items:stretch">
          <div style="flex:1;min-width:0">
            ${typeof equipmentPickerInputHtml === 'function'
              ? equipmentPickerInputHtml('tr-inst', _trInstVal, _trEqVal, 'e.g. Rheometer, pH meter', { noDatalist: true })
              : `<input id="tr-inst" value="${esc(_trInstVal)}" placeholder="e.g. Rheometer, pH meter" />`}
          </div>
          ${typeof eqOpenSingleEquipmentPicker === 'function'
            ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.81d1f58a01", { defaultValue: "<button type=\"button\" class=\"eq-pick-trigger btn btn-secondary\" style=\"white-space:nowrap;flex-shrink:0\" onclick=\"eqOpenSingleEquipmentPicker(this,'tr-inst')\" title=\"Pick from your Equipment library (search, categories, recents), fills + links the record\"><span class=\"fl-gear\" aria-hidden=\"true\"></span> Pick from library</button>" }) : (`<button type="button" class="eq-pick-trigger btn btn-secondary" style="white-space:nowrap;flex-shrink:0" onclick="eqOpenSingleEquipmentPicker(this,'tr-inst')" title="Pick from your Equipment library (search, categories, recents), fills + links the record"><span class="fl-gear" aria-hidden="true"></span> Pick from library</button>`))
            : ''}
        </div>
        <div id="tr-inst-chip" style="margin-top:5px"></div>
        ${_trLastInst ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.5407cfc9c1", { defaultValue: "<div id=\"tr-inst-last\" style=\"font-size:11.5px;color:var(--text-muted);margin-top:4px\">Blank uses each method’s instrument. <a href=\"#\" onclick=\"event.preventDefault();_trUseLastInstrument(this)\" data-inst=\"{{p0}}\">Use last: {{p1}}</a></div>", p0: esc(_trLastInst), p1: esc(_trLastInst) }) : (`<div id="tr-inst-last" style="font-size:11.5px;color:var(--text-muted);margin-top:4px">Blank uses each method’s instrument. <a href="#" onclick="event.preventDefault();_trUseLastInstrument(this)" data-inst="${esc(_trLastInst)}">Use last: ${esc(_trLastInst)}</a></div>`)) : ''}
      </div>
      ${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('tr-unit-list', 'testResults.measurements[].unit parameters.defaultUnit') : ''}
      <div class="form-group span-2" id="tr-panel-conds">${_trPanelCondsHtml(_trCondSource())}</div>
    </div>

    <hr class="section-divider" />
    <!-- Wrapper so a highlight (the tour's Measurements stop) can cover the whole
         section: its header, the paste / live-capture drawers and the rows table.
         The header alone lit a 24px strip and left the grid it is about dark. -->
    <div id="tr-meas-section">
    <div id="tr-meas-header" style="display:flex;align-items:center;justify-content:space-between">
      <span class="section-title">Measurements</span>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end">
        ${db.templates.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.e5479562cd", { defaultValue: "<select id=\"tr-tmpl-sel\" onchange=\"_trPanelPicked()\" style=\"padding:5px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px;max-width:220px;text-overflow:ellipsis\"> <option value=\"\">{{p0}}</option> {{p1}} {{p2}} </select> <button type=\"button\" id=\"tr-tmpl-load\" class=\"btn btn-secondary btn-sm\" onclick=\"_trPanelLoadDone();trLoadTemplate();_trRefreshPanelConds()\">Load</button> <span id=\"tr-tmpl-hint\" style=\"display:none;font-size:12px;color:var(--text-muted);white-space:nowrap\">Press Load to add this panel</span>", p0: _trTmplVal ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.9a60267eec", { defaultValue: "No panel" }) : ('No panel')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.d8e4951879", { defaultValue: "— Load panel —" }) : ('— Load panel —')), p1: typeof flTrashedOptionHtml === 'function' ? flTrashedOptionHtml('template', _trTmplVal, db.templates) : '', p2: (() => {
              // Suggested first (this formula, the one it was copied from, your recent), then every panel A–Z.
              const opt = (tmpl, sel) => `<option value="${tmpl.id}" ${sel && _trTmplVal === tmpl.id ? 'selected' : ''}>${esc(tmpl.name)} (${(tmpl.parameters||[]).length} params)</option>`;
              const all = flSortByLabel((db.templates || []).filter(x => x && !x._trashed), 'name');
              const sug = (typeof _trSuggestedPanelIds === 'function' && all.length > 6 ? _trSuggestedPanelIds(sId) : []).map(id => all.find(x => x.id === id)).filter(Boolean);
              if (!sug.length) return all.map(x => opt(x, true)).join('');
              const inSug = sug.some(x => x.id === _trTmplVal);
              return `<optgroup label="Suggested">${sug.map(x => opt(x, true)).join('')}</optgroup><optgroup label="All panels">${all.map(x => opt(x, !inSug)).join('')}</optgroup>`;
            })() }) : (`
          <select id="tr-tmpl-sel" onchange="_trPanelPicked()" style="padding:5px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px;max-width:220px;text-overflow:ellipsis">
            <option value="">${_trTmplVal ? 'No panel' : '— Load panel —'}</option>
            ${typeof flTrashedOptionHtml === 'function' ? flTrashedOptionHtml('template', _trTmplVal, db.templates) : ''}
            ${(() => {
              // Suggested first (this formula, the one it was copied from, your recent), then every panel A–Z.
              const opt = (tmpl, sel) => `<option value="${tmpl.id}" ${sel && _trTmplVal === tmpl.id ? 'selected' : ''}>${esc(tmpl.name)} (${(tmpl.parameters||[]).length} params)</option>`;
              const all = flSortByLabel((db.templates || []).filter(x => x && !x._trashed), 'name');
              const sug = (typeof _trSuggestedPanelIds === 'function' && all.length > 6 ? _trSuggestedPanelIds(sId) : []).map(id => all.find(x => x.id === id)).filter(Boolean);
              if (!sug.length) return all.map(x => opt(x, true)).join('');
              const inSug = sug.some(x => x.id === _trTmplVal);
              return `<optgroup label="Suggested">${sug.map(x => opt(x, true)).join('')}</optgroup><optgroup label="All panels">${all.map(x => opt(x, !inSug)).join('')}</optgroup>`;
            })()}
          </select>
          <button type="button" id="tr-tmpl-load" class="btn btn-secondary btn-sm" onclick="_trPanelLoadDone();trLoadTemplate();_trRefreshPanelConds()">Load</button>
          <span id="tr-tmpl-hint" style="display:none;font-size:12px;color:var(--text-muted);white-space:nowrap">Press Load to add this panel</span>
        `)) : ''}
        <button type="button" class="btn btn-secondary btn-sm" onclick="trTogglePaste()" title="Bulk-paste measurement values from Excel / CSV / instrument output"><img class="emoji-icon-sm" src="icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt=""> Paste data</button>
        ${(typeof instrumentSerialAvailable === 'function' && instrumentSerialAvailable())
          ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.aa75e99fe4", { defaultValue: "<button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"trToggleSerial()\" title=\"Connect a USB / serial instrument (balance, pH meter…) and capture live readings straight onto a measurement row. Chrome / Edge only.\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/equipment.svg?v=075c0cbf03\" alt=\"\"> Connect</button>" }) : (`<button type="button" class="btn btn-secondary btn-sm" onclick="trToggleSerial()" title="Connect a USB / serial instrument (balance, pH meter…) and capture live readings straight onto a measurement row. Chrome / Edge only."><img class="svg-icon" src="icns-svg/menu-bar/equipment.svg?v=075c0cbf03" alt=""> Connect</button>`))
          : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.0b145a3ba9", { defaultValue: "<button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"_trSerialHint()\" title=\"Live instrument capture options on this browser\" style=\"color:var(--text-muted)\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/equipment.svg?v=075c0cbf03\" alt=\"\"> Live capture?</button>" }) : (`<button type="button" class="btn btn-secondary btn-sm" onclick="_trSerialHint()" title="Live instrument capture options on this browser" style="color:var(--text-muted)"><img class="svg-icon" src="icns-svg/menu-bar/equipment.svg?v=075c0cbf03" alt=""> Live capture?</button>`))}
        <button type="button" class="btn btn-secondary btn-sm" onclick="trAddMeasRow()">+ Add Row</button>
      </div>
    </div>
    ${_trPrefillBannerHtml(_trPrefillSource) || _trStartPanelBannerHtml()}
    ${_trRetestScopeHtml(_trDraft)}
    <!-- Bulk-paste drawer — toggled by the ▤ Paste data button.
         Live-preview: textarea changes immediately repaint the
         format banner + preview table + import button summary, so
         the user can see exactly what will happen before committing. -->
    <div id="tr-paste-drawer" style="display:none;margin-bottom:12px;padding:14px 16px;background:var(--dk-sky-bg, #f0f9ff);border:1px solid var(--dk-sky-line, #bae6fd);border-radius:8px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;gap:8px;flex-wrap:wrap">
        <strong style="font-size:13px;color:var(--dk-sky-fg, #0c4a6e)"><img class="svg-icon" src="icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt=""> Paste from Excel / CSV / instrument output</strong>
        <div style="display:flex;gap:6px;align-items:center">
          <button type="button" class="btn btn-secondary btn-sm btn-mini" onclick="trPasteChooseFile()" title="Pick a CSV/TSV/TXT file from your computer, same as dropping one on the textarea" style="padding:2px 10px">❏ Choose file…</button>
          <button type="button" class="btn btn-secondary btn-sm btn-mini" onclick="trTogglePaste()" style="padding:2px 8px"><span class="fl-cross" aria-hidden="true"></span></button>
        </div>
      </div>
      <!-- Drop a CSV/TSV/TXT file onto the textarea to load its contents.
           A subtle blue ring on dragover + a hint badge below tell the
           user the textarea is a drop target. -->
      <div style="position:relative">
        <textarea id="tr-paste-input"
          oninput="_trPasteRefreshPreview()"
          ondragenter="_trPasteDragEnter(event)"
          ondragover="_trPasteDragOver(event)"
          ondragleave="_trPasteDragLeave(event)"
          ondrop="_trPasteDrop(event)"
          placeholder="Paste a tab-separated or comma-separated block, or DROP a CSV / TSV / TXT file here.&#10;Single columns fill downwards sequentially.&#10;European decimal notation (1,5) is handled automatically. Examples:&#10;&#10;Viscosity&#9;105.3&#9;cP&#10;Hardness&#9;4H&#10;Gloss (60°)&#9;82&#10;&#10;"
          style="width:100%;height:110px;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:12px;padding:8px 10px;border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:10px;background:var(--dk-surface, #fff);resize:vertical;transition:border-color 0.15s, box-shadow 0.15s"></textarea>
        <div id="tr-paste-drop-hint" style="position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(219,234,254,0.92);border:2px dashed #2563eb;border-radius:6px;pointer-events:none;font-size:13px;font-weight:700;color:var(--dk-blue-fg, #1d4ed8)">
          ❏ Drop file to load
        </div>
      </div>

      <!-- Format banner: shows what we parsed (delimiter, row/col counts, header guess) -->
      <div id="tr-paste-format" style="margin-top:8px;padding:6px 10px;background:var(--dk-surface, #fff);border:1px dashed var(--dk-blue-line, #bfdbfe);border-radius:5px;font-size:11.5px;color:var(--dk-sky-fg, #0c4a6e);line-height:1.4">
        Paste something above to see a preview…
      </div>

      <!-- Mode + header controls (saved choices persisted across sessions) -->
      <div style="display:flex;gap:14px;align-items:center;margin-top:8px;flex-wrap:wrap;font-size:12px">
        <label style="display:flex;align-items:center;gap:5px;text-transform:none;letter-spacing:0;font-weight:400;cursor:pointer">
          <input type="radio" name="tr-paste-mode" value="match" ${_trPastePrefs.mode === 'match' ? 'checked' : ''} onchange="_trPasteSetPref('mode', this.value)" style="width:14px;height:14px" />
          <span>Match by parameter name <em style="color:var(--dk-muted, #64748b)">(fill existing rows)</em></span>
        </label>
        <label style="display:flex;align-items:center;gap:5px;text-transform:none;letter-spacing:0;font-weight:400;cursor:pointer">
          <input type="radio" name="tr-paste-mode" value="append" ${_trPastePrefs.mode === 'append' ? 'checked' : ''} onchange="_trPasteSetPref('mode', this.value)" style="width:14px;height:14px" />
          <span>Append as new rows</span>
        </label>
        <span style="color:var(--dk-dim, #cbd5e1)">·</span>
        <span style="color:var(--dk-text-3, #475569);font-weight:600">Header row:</span>
        <label style="display:flex;align-items:center;gap:4px;text-transform:none;letter-spacing:0;font-weight:400;cursor:pointer">
          <input type="radio" name="tr-paste-header-mode" value="auto" ${_trPastePrefs.headerMode === 'auto' ? 'checked' : ''} onchange="_trPasteSetPref('headerMode', this.value)" style="width:14px;height:14px" /> <span>auto</span>
        </label>
        <label style="display:flex;align-items:center;gap:4px;text-transform:none;letter-spacing:0;font-weight:400;cursor:pointer">
          <input type="radio" name="tr-paste-header-mode" value="yes" ${_trPastePrefs.headerMode === 'yes' ? 'checked' : ''} onchange="_trPasteSetPref('headerMode', this.value)" style="width:14px;height:14px" /> <span>yes</span>
        </label>
        <label style="display:flex;align-items:center;gap:4px;text-transform:none;letter-spacing:0;font-weight:400;cursor:pointer">
          <input type="radio" name="tr-paste-header-mode" value="no" ${_trPastePrefs.headerMode === 'no' ? 'checked' : ''} onchange="_trPasteSetPref('headerMode', this.value)" style="width:14px;height:14px" /> <span>no</span>
        </label>
      </div>

      <!-- Recognized-format chip (appears when a saved instrument format matches) -->
      <div id="tr-paste-recognized" style="margin-top:8px"></div>

      <!-- Run-conditions chip (Slice D: conditions parsed from the export header
           that match a declared Test Method condition, applied to matching rows on import) -->
      <div id="tr-paste-conditions" style="margin-top:8px"></div>

      <!-- Column-map override (multi-column pastes only) — lets the user correct
           which column is which, then Save the format so it's auto-applied next time. -->
      <div id="tr-paste-colmap" style="margin-top:8px"></div>

      <!-- Preview table (per-row status badges) -->
      <div id="tr-paste-preview" style="margin-top:10px"></div>

      <!-- Footer: import button (with live summary) + cancel -->
      <div style="display:flex;gap:8px;align-items:center;margin-top:10px">
        <button id="tr-paste-import-btn" type="button" class="btn btn-primary btn-sm" onclick="trPasteImport()" disabled style="opacity:0.5">Import</button>
        <button id="tr-paste-save-btn" type="button" class="btn btn-secondary btn-sm" onclick="_trPasteSaveFormat()" style="display:none" title="Remember this instrument's column layout so a matching paste is recognized and mapped automatically next time">☆ Save format…</button>
        <button type="button" class="btn btn-secondary btn-sm" onclick="trTogglePaste()">Cancel</button>
        <span id="tr-paste-import-hint" style="font-size:11px;color:var(--dk-text-3, #475569);margin-left:auto"></span>
      </div>
    </div>

    <!-- Live instrument capture drawer (Web Serial, Phase 2) — toggled by the
         Connect button. Connect a balance / pH meter over USB / RS-232 and
         capture streamed readings straight onto a measurement row. -->
    <div id="tr-serial-drawer" style="display:none;margin-bottom:12px;padding:14px 16px;background:var(--dk-yellow-bg, #fefce8);border:1px solid var(--dk-amber-line, #fde68a);border-radius:8px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;gap:8px;flex-wrap:wrap">
        <strong style="font-size:13px;color:var(--dk-amber-fg, #854d0e)"><img class="svg-icon" src="icns-svg/menu-bar/equipment.svg?v=075c0cbf03" alt=""> Live instrument capture</strong>
        <button type="button" class="btn btn-secondary btn-sm btn-mini" onclick="trToggleSerial()" style="padding:2px 8px"><span class="fl-cross" aria-hidden="true"></span></button>
      </div>
      <!-- Connection controls (+ optional command toggle, right-aligned) -->
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
        <label style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--dk-yellow-fg, #713f12);font-weight:500;white-space:nowrap">
          Baud
          <select id="tr-serial-baud" style="padding:4px 6px;border:1px solid var(--dk-amber-line, #fcd34d);border-radius:5px;font-size:12px;background:var(--dk-surface, #fff)"></select>
        </label>
        <button id="tr-serial-connect-btn" type="button" class="btn btn-primary btn-sm" onclick="_trSerialToggleConnect()">Connect…</button>
        <span id="tr-serial-status" style="font-size:11.5px;color:var(--dk-amber-fg, #a16207);display:inline-flex;align-items:center;gap:5px;white-space:nowrap"><span id="tr-serial-dot" style="width:8px;height:8px;border-radius:50%;background:#cbd5e1;display:inline-block"></span>Not connected</span>
        <button id="tr-serial-cmd-toggle" type="button" onclick="_trSerialToggleCmd()" title="Send a command to an instrument that replies only when asked (Mettler SI). Most just stream." style="margin-left:auto;padding:2px 9px;font-size:11.5px;color:var(--dk-amber-fg, #854d0e);background:var(--dk-surface, #fff);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:6px;cursor:pointer;white-space:nowrap">⌨ Command</button>
      </div>
      <!-- Send command — collapsed by default; only polled instruments need it -->
      <div id="tr-serial-cmd-row" style="display:none;gap:6px;align-items:center;margin-bottom:8px">
        <input id="tr-serial-cmd" type="text" placeholder="Command (e.g. SI · P · ?)" onkeydown="if(event.key==='Enter'){event.preventDefault();_trSerialSend();}" style="flex:1;min-width:0;padding:4px 8px;border:1px solid var(--dk-amber-line, #fcd34d);border-radius:5px;font-size:12px;font-family:'SF Mono',Menlo,Consolas,monospace;background:var(--dk-surface, #fff)" />
        <label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--dk-yellow-fg, #713f12);white-space:nowrap;cursor:pointer" title="Append a carriage-return + line-feed — most instruments expect it. Uncheck to send exactly what you typed."><input type="checkbox" id="tr-serial-cmd-crlf" checked style="width:13px;height:13px;cursor:pointer"> CR/LF</label>
        <button type="button" class="btn btn-secondary btn-sm" onclick="_trSerialSend()" title="Send over serial. The instrument's reply appears in the live reading below.">Send</button>
      </div>
      <!-- Live readout -->
      <div style="display:flex;gap:14px;align-items:center;background:var(--dk-surface, #fff);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;padding:8px 12px;margin-bottom:8px">
        <div style="flex-shrink:0">
          <div style="font-size:10px;color:var(--dk-amber-fg, #a16207);text-transform:uppercase;letter-spacing:.05em;font-weight:600">Live reading</div>
          <div id="tr-serial-readout" style="font-size:26px;font-weight:700;color:var(--dk-text, #1e293b);font-variant-numeric:tabular-nums;line-height:1.15">—</div>
        </div>
        <div style="min-width:0;flex:1">
          <div style="font-size:10px;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.05em;font-weight:600">Raw line</div>
          <div id="tr-serial-raw" style="font-family:'SF Mono',Menlo,Consolas,monospace;font-size:11px;color:var(--dk-muted, #64748b);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Connect an instrument to see readings…</div>
        </div>
      </div>
      <!-- Column picker (multi-column / CSV streams: pick which column is the reading) -->
      <div id="tr-serial-cols" style="display:none;margin-bottom:8px"></div>
      <!-- Capture target + action (single line) -->
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--dk-yellow-fg, #713f12);font-weight:500;white-space:nowrap">
          Capture into
          <select id="tr-serial-target" onchange="_trCapMarkNext()" style="padding:4px 6px;border:1px solid var(--dk-amber-line, #fcd34d);border-radius:5px;font-size:12px;background:var(--dk-surface, #fff);max-width:200px"></select>
        </label>
        <button id="tr-serial-capture-btn" type="button" class="btn btn-primary btn-sm" onclick="_trSerialCapture()" disabled style="opacity:.5"><img class="svg-icon" src="icns-svg/actions/import.svg?v=6ecba9920d" alt="" style="filter:brightness(0) invert(1)"> Capture</button>
        <label style="display:flex;align-items:center;gap:5px;font-size:11.5px;color:var(--dk-yellow-fg, #713f12);cursor:pointer;white-space:nowrap" title="Capture only readings the instrument reports as stable. Instruments that report no stability always capture.">
          <input type="checkbox" id="tr-serial-stable-only" checked onchange="_trSerialSetStableOnly(this.checked)" style="width:14px;height:14px;cursor:pointer" /> Stable only
        </label>
        <label style="display:flex;align-items:center;gap:5px;font-size:11.5px;color:var(--dk-yellow-fg, #713f12);cursor:pointer;white-space:nowrap" title="After each capture, move to the next row. Off: stay on the row for repeat readings.">
          <input type="checkbox" id="tr-serial-advance" ${_trSerialAdvanceOn() ? 'checked' : ''} onchange="_trSerialSetAdvance(this.checked)" style="width:14px;height:14px;cursor:pointer" /> Auto-advance
        </label>
        <span id="tr-serial-log" style="font-size:11px;color:var(--dk-text-3, #475569);margin-left:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:45%"></span>
      </div>
    </div>
    <div id="tr-inst-warn" role="status" style="display:none;margin:0 0 6px;padding:7px 10px;border-radius:8px;font-size:12.5px;line-height:1.5;background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e)"></div>
    <div id="tr-meas-scroll" style="overflow:auto;max-height:46vh;border:1px solid var(--border);border-radius:8px;overflow-anchor:none">
      <style>#tr-meas-scroll thead th{position:sticky;top:0;z-index:2;background:var(--dk-raised, #f1f5f9);box-shadow:inset 0 -2px 0 var(--border)}</style>
      <table class="tr-meas-table" style="width:100%;border-collapse:collapse;font-size:13px">
        <thead>
          <tr style="background:var(--dk-subtle, #f8fafc)">
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:20%">Parameter</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:12%">Type</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:13%">Value</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:7%">Unit</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:14%" title="Acceptance criteria, e.g. 1400..1600, >=1400, =pass, >=4B">Spec</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:16%">Method</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:18%" title="Instrument for THIS measurement. Blank inherits — from the parameter's Test Method, else the report-level instrument above.">Instrument</th>
            <th style="width:30px;border-bottom:2px solid var(--border)" title="Notes, click a row's note button to expand"></th>
            <th style="width:32px;border-bottom:2px solid var(--border)"></th>
          </tr>
        </thead>
        <tbody id="tr-meas-body">
          ${_trMeasurements.map((row, i) => trMeasRowHtml(row, i)).join('')}
        </tbody>
      </table>
    </div>
    <div id="tr-meas-warning" style="color:var(--danger);font-size:12px;margin-top:6px;display:none">At least one measurement row is required.</div>
    </div><!-- /tr-meas-section -->

    <hr class="section-divider" />
    <div class="form-grid">
      <div class="form-group span-2">
        <label>Notes</label>
        <textarea id="tr-notes">${esc(t?.notes||'')}</textarea>
      </div>
      <div class="form-group span-2">
        <label style="display:flex;align-items:flex-start;gap:8px;text-transform:none;letter-spacing:0;font-weight:400;cursor:pointer">
          <input type="checkbox" id="tr-control-sample" ${t?.controlSample ? 'checked' : ''} style="width:16px;height:16px;cursor:pointer" />
          <span><strong style="font-weight:700">Control sample.</strong><br><span style="color:var(--dk-faint, #94a3b8)">Mark if this is a QC reference standard instead of a product sample. Test Analytics judges instrument drift from control samples, and Compare Results can filter them in or out.</span></span>
        </label>
      </div>
      ${t ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.6fde62e853", { defaultValue: "<div class=\"form-group span-2\" style=\"margin-top:4px;border-top:1px solid var(--border);padding-top:12px\"> <label>Reason for change <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">{{p0}}</span></label> <input id=\"tr-change-reason\" maxlength=\"300\" placeholder=\"e.g. transcription error: instrument printout reads 0.959\" /> </div>", p0: typeof flReasonNeeded === 'function' && flReasonNeeded('testResult', t) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.94d79780bd", { defaultValue: "(required: this report is approved; recorded in the audit trail)" }) : ('(required: this report is approved; recorded in the audit trail)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.d428de700f", { defaultValue: "(optional; recorded in the audit log)" }) : ('(optional; recorded in the audit log)')) }) : (`<div class="form-group span-2" style="margin-top:4px;border-top:1px solid var(--border);padding-top:12px">
        <label>Reason for change <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">${typeof flReasonNeeded === 'function' && flReasonNeeded('testResult', t) ? '(required: this report is approved; recorded in the audit trail)' : '(optional; recorded in the audit log)'}</span></label>
        <input id="tr-change-reason" maxlength="300" placeholder="e.g. transcription error: instrument printout reads 0.959" />
      </div>`)) : ''}
    </div>
  `, () => {
    const uid = v('modal-uid').trim();
    const uidErr = validateUid(uid, t?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }
    // Several readings still in one box (Save by keyboard): a row each, before anything is read.
    document.querySelectorAll('#tr-meas-body input.tr-val').forEach(el => trSplitReadings(el));
    document.querySelectorAll('#tr-meas-body input.tr-val').forEach(el => trTextValue(el));
    const _unclear = [...document.querySelectorAll('#tr-meas-body tr[data-row-idx]')].map(tr => (tr.querySelector('.tr-type')?.value || 'scalar') === 'scalar' ? tr.querySelector('input.tr-val') : null)
      .find(el => el && flReadingUnclear(el.value));
    if (_unclear) { flRefuse(`"${_unclear.value.trim()}" could be one number or several readings. Take the space out, or put ; between readings.`); _unclear.focus(); return false; }
    if (_trCondGapStop()) return false;

    // Read measurements from DOM. Each row carries the type-discriminator
    // and (for ordinal) the active ordinal scale; the Spec input is parsed
    // through _parseSpec into structured acceptance criteria.
    //
    // Iterate ONLY main rows (sub-rows live alongside them but don't carry
    // a data-row-idx). For complex types, the textarea lives in the linked
    // sub-row identified by data-sub-for matching this row's index.
    const rows = document.querySelectorAll('#tr-meas-body tr[data-row-idx]');
    // Pick up the template the user loaded from (if any) so the saved
    // test carries the templateId and per-measurement specs can stay
    // inherited from the template (instead of being copied to every row).
    // A panel loaded into this form still judges the report after the picker is set back to "No panel" (Jun, 9 Dec:
    // load a panel, remove a required test, clear the picker, and the Incomplete prompt was gone). It lets go only
    // when none of its rows are left (_trPanelUnused below).
    const tmplId = document.getElementById('tr-tmpl-sel')?.value || (document.getElementById('tr-meas-body')?.dataset.loadedPanel || '')
      || (t?.templateId || '') || (_trDraft?.templateId || '');
    const tmpl = tmplId ? _trTemplateById(tmplId) : null;
    const measurements = [];
    const _notRepeated = [];
    rows.forEach(tr => {
      const param = tr.querySelector('.tr-param')?.value?.trim();
      if (!param) return;
      // A passing value left blank on a retest isn't repeated: saved blank, it would replace the reading it stands for.
      if (!t && _trRetestLinked(_trDraft) && _trRetestRestRow(tr) && !_trRowTyped(tr)) { if (!_notRepeated.includes(param)) _notRepeated.push(param); return; }
      const type = tr.querySelector('.tr-type')?.value || 'scalar';
      const scaleKey = tr.querySelector('.tr-scale')?.value || (type === 'ordinal' ? 'pencil-hardness' : '');
      const scale = scaleKey ? TEST_ORDINAL_SCALES[scaleKey]?.values || null : null;
      const specRaw = tr.querySelector('.tr-spec')?.value?.trim() || '';
      const acceptanceCriteria = specRaw ? _parseSpec(specRaw, type, scale) : null;
      // Check if this entered spec actually OVERRIDES the template's
      // spec for this parameter. If they're identical, don't persist
      // acceptanceCriteria/specRaw on the measurement — let the resolver
      // inherit at read time. This is what makes Phase B's "spec lives
      // on the template" mean anything: edit the template, every test
      // updates. Without this skip, every measurement would carry its
      // own copy and template-edit would propagate to zero tests.
      const tmplParam = tmpl?.parameters?.find(p =>
        ((p.parameter || p.name) || '').trim() === param
      );
      const tmplSpecRaw = tmplParam?.specRaw || '';
      const inheritsCleanly = !!tmplParam && specRaw === tmplSpecRaw;
      const unitEnabled = type === 'scalar' || type === 'time_series' || type === 'distribution';
      const m = {
        // Preserved from the row, so renaming `parameter` keeps the identity
        // that attachments bind to. A brand-new row mints one.
        id: tr.dataset.measId || (typeof uid === 'function' ? uid() : String(Date.now()) + Math.random().toString(36).slice(2)),
        parameter: param,
        type,
        valueType: type === 'categorical' ? 'Categorical' : 'Numerical',  // back-compat field
        unit: unitEnabled ? (tr.querySelector('.tr-unit')?.value?.trim() || '') : '',
        method: tr.querySelector('.tr-method')?.value?.trim() || '',
        notes: _trNotesEl(tr)?.value?.trim() || '',
      };
      // Per-measurement instrument OVERRIDE. Only persisted when the user
      // actually typed one — blank keeps the row inheriting (from the Test
      // Method, else the report-level instrument), the same way a spec that
      // matches its template isn't copied onto the measurement.
      {
        const instEl = tr.querySelector('.tr-inst-row');
        const instName = instEl?.value?.trim() || '';
        if (instName) {
          m.instrument = instName;
          const eid = instEl.dataset.equipmentId || '';
          // Link only to a record that exists (live, or in Trash so a restore
          // reconnects it, 35w) — free text never mints one.
          if (eid && (typeof _eqLinkTarget === 'function' ? _eqLinkTarget(eid) : (db.equipment || []).some(e => e.id === eid))) m.equipmentId = eid;
        }
        const also = _trAlsoUsed(tr);
        if (also.length) m.alsoUsed = also;
      }
      // Type-specific value extraction — for complex types the textarea
      // lives in the sub-row.
      if (type === 'time_series') {
        const sub = document.querySelector(`#tr-meas-body tr[data-sub-for="${tr.dataset.rowIdx}"]`);
        const raw = sub?.querySelector('textarea.tr-val')?.value || '';
        m.points = _parseTimeSeriesText(raw);
        m.pointsRaw = raw;
        m.value = m.points.length ? `${m.points.length} points` : '';
      } else if (type === 'distribution') {
        const sub = document.querySelector(`#tr-meas-body tr[data-sub-for="${tr.dataset.rowIdx}"]`);
        const raw = sub?.querySelector('textarea.tr-val')?.value || '';
        m.bins = _parseDistributionText(raw);
        m.binsRaw = raw;
        m.value = m.bins.length ? `${m.bins.length} bins` : '';
      } else {
        m.value = tr.querySelector('.tr-val')?.value?.trim() || '';
        if (type === 'scalar') m.value = flNumText(m.value);
      }
      if (scale) { m.scale = scale; m.scaleKey = scaleKey; }
      // Link this measurement to the shared Test Method. Order: the row's
      // stored parameterId (seeded from the panel) → the matching panel
      // parameter's id → an existing library entry by name. Link-only (no
      // create): ad-hoc names typed during data entry stay free-text and
      // still resolve by name everywhere. Stable id makes analysis +
      // spec inheritance rename-proof.
      const rowPid = tr.dataset.paramId || '';
      const pid = rowPid
        || (tmplParam && tmplParam.parameterId)
        || (db.parameters || []).find(p => !p.retired && (p.name || '').trim().toLowerCase() === param.toLowerCase())?.id
        || '';
      if (pid) m.parameterId = pid;
      // Only persist the spec on the measurement when it's a real override
      // (different from the template's spec). When the entered spec matches
      // the template, leave the measurement spec-less so it inherits.
      if (acceptanceCriteria && !inheritsCleanly) {
        m.acceptanceCriteria = acceptanceCriteria;
        m.specRaw = specRaw;
      }
      // Structured run conditions. Three sources, in increasing authority:
      //   1. whatever this measurement already carried (m.conditions, copied in
      //      when the editor opened),
      //   2. the PANEL-wide field entered once for the report,
      //   3. the per-condition inputs in THIS row's sub-row (method-declared).
      //
      // The order matters and the first version got it wrong: it let any value
      // already on the measurement beat the panel field, so editing the report's
      // Storage from 40 °C to 25 °C left the rows that already had a value at
      // 40 °C and wrote 25 °C only onto the rows that had none — one report
      // holding both (caught by saving a QC report in the preview). A value that
      // came FROM the panel field on an earlier save must not outrank the same
      // field now; only a row-level input the user just edited does.
      // On a Retest / Duplicate the draft's rows play the part of the saved ones,
      // so a condition with no input on the form still comes along.
      // A new report whose rows came from this sample's last report carries that report's conditions
      // the same way: its rows were copied without ids, so they match by parameter. A stability pull saved
      // with no Storage, so the pull stayed due and the reading sat off its arm's trend (dogfooding 3 Dec).
      // Another sample's report lends nothing: its arm may not be this sample's.
      const _preSrc = !t && !_trDraft && _trPrefillSource && _trPrefillSource.sameSample ? _trPrefillSource.srcTest : null;
      const _origSrc = t || _trDraft || _preSrc;
      const _pKey = s => String(s || '').trim().toLowerCase();
      const _origM = _origSrc && ((_origSrc.measurements || []).concat(_origSrc.retestRest || []).find(x => x && x.id === m.id)
        || (_preSrc ? (_preSrc.measurements || []).find(x => x && _pKey(x.parameter) === _pKey(param)) : null));
      {
        const rowConds = {};
        const inputKeys = new Set(_trPanelCondKeys().map(k => String(k).toLowerCase()));
        const condSub = document.querySelector(`#tr-meas-body tr[data-sub-for="${tr.dataset.rowIdx}"]`);
        if (condSub) {
          condSub.querySelectorAll('.tr-cond').forEach(el => {
            const key = el.dataset.condKey, val = (el.value || '').trim();
            if (key) inputKeys.add(String(key).toLowerCase());
            if (key && val !== '') rowConds[key] = val;
          });
        }
        const panelConds = _trReadPanelConds();
        // Source 1: what this measurement already carried, for keys the form
        // has NO input for. The fresh `m` never carried anything, so a
        // condition no input showed (its method doesn't declare it, or the
        // method is gone) was dropped by every save: an Appearance reading lost
        // "Storage 25 °C" on a plain re-save (found 2026-09-28). A key with an
        // input is the input's call, so clearing it still removes it.
        const merged = {};
        if (_origM && _origM.conditions && typeof _origM.conditions === 'object') {
          Object.keys(_origM.conditions).forEach(k => {
            if (!inputKeys.has(String(k).toLowerCase())) merged[k] = _origM.conditions[k];
          });
        }
        // Panel values replace the equivalent key under whatever spelling this
        // measurement already used, so no near-duplicate ('Storage'/'storage')
        // can appear.
        Object.keys(panelConds).forEach(k => {
          const had = _condMatchKey(merged, k);
          merged[had || k] = panelConds[k];
        });
        Object.keys(rowConds).forEach(k => {
          const had = _condMatchKey(merged, k);
          merged[had || k] = rowConds[k];
        });
        if (Object.keys(merged).length) m.conditions = merged;
        else delete m.conditions;
      }
      // Condition declarations kept from a permanently deleted method (35x):
      // not an editor field, so carry them over or a save would drop them.
      if (_origM && Array.isArray(_origM.condDefs) && m.conditions) m.condDefs = _origM.condDefs;
      measurements.push(m);
    });

    if (measurements.length === 0) {
      document.getElementById('tr-meas-warning').style.display = '';
      return false;
    }
    document.getElementById('tr-meas-warning').style.display = 'none';

    // Group replicates adjacently before saving (stable; no-op when all params
    // are unique) so the report table + a reopened editor keep repeat readings
    // of the same parameter together — even if they were entered out of order.
    { const _grouped = _groupReplicatesStable(measurements); measurements.length = 0; measurements.push(..._grouped); }

    const data = {
      uid, sampleId: sId,
      reportName: v('tr-rname'),
      testDate: v('tr-date'), testTime: v('tr-time'),
      tzOffset: v('tr-time') ? (t?.tzOffset || _eventTzOffset()) : '',
      performedBy: v('tr-by'),
      lab: v('tr-lab'),
      instrument: v('tr-inst'),
      // Link the instrument to an Equipment record when the name resolves.
      // noCreate: free text stays free text (a typed "Rheometer" must not mint
      // a library record) — matches the picker's own hint.
      equipmentId: (typeof equipmentPickerRead === 'function'
        ? equipmentPickerRead('tr-inst', { noCreate: true }).equipmentId : (t?.equipmentId || '')),
      notes: v('tr-notes'),
      controlSample: !!document.getElementById('tr-control-sample')?.checked,
      // Persist the template the test was based on so spec inheritance
      // works at read time (the resolver looks up the template via
      // t.templateId). Tests not associated with a template stay
      // template-less and behave exactly as before (measurement-level
      // specs only).
      // A report that keeps none of its panel's rows isn't that panel's report (dogfooding 28 Nov: a one-off foam
      // retest on a sample opened with the release panel's four rows; deleting them still flagged it INCOMPLETE).
      templateId: (tmpl && _trPanelUnused(measurements, tmpl)) ? null : (tmplId || null),
      measurements
    };
    // A retest of out-of-spec values names the report it retests (kept on edit).
    const _retestOf = t ? t.retestOf : (_trRetestLinked(_trDraft) ? _trDraft.retestOf : null);
    if (_retestOf) data.retestOf = _retestOf;
    // Completeness check — if the template flags any required params
    // as missing values or under-replicated, warn the user before
    // saving. Soft warning (allow save) rather than a hard block:
    // sometimes there's a real reason to record a partial test (e.g.
    // a parameter is being measured in a different lab and will be
    // added later). The 'incomplete' rollup flag stays on the saved
    // record so analytics can still surface it.
    if (data.templateId) {
      const completeness = _resolveCompleteness(data, data.templateId);
      const issues = [];
      if (completeness.missingRequired.length) {
        issues.push(`Required parameters missing values:\n  • ${completeness.missingRequired.map(esc).join('\n  • ')}`);
      }
      if (completeness.underReplicated.length) {
        issues.push(`Under-replicated parameters:\n  • ${completeness.underReplicated.map(u => `${esc(u.param)}: ${u.actual} of ${u.expected} expected`).join('\n  • ')}`);
      }
      if (issues.length && !_testModalForceSave) {
        const msg = `This test will be flagged as INCOMPLETE because:\n\n${issues.join('\n\n')}\n\nSave anyway?`;
        confirmDataAction({ title: 'Save anyway?', message: msg, confirmLabel: 'Save anyway', danger: true, onConfirm: () => { _testModalForceSave = true; submitModal(); } });
        return false;
      }
    }
    // Which measurement rows ACTUALLY changed — so the read-only view we return
    // to can point at them instead of leaving you to scan a long table. Matched
    // by parameter name (rows can be added/removed/reordered), and only for an
    // EDIT: on a brand-new report every row is new, so flashing all of them is
    // just noise. A no-op save flashes nothing, which is itself informative.
    if (t) {
      const _sig = m => JSON.stringify([m.parameter, m.value, m.unit, m.specRaw, m.method,
        m.notes, m.instrument, m.equipmentId, m.alsoUsed, m.pointsRaw, m.binsRaw, m.points, m.bins]);
      const prevByName = new Map((t.measurements || []).map(m => [(m.parameter || '').trim().toLowerCase(), m]));
      const changed = [];
      data.measurements.forEach((m, idx) => {
        const prev = prevByName.get((m.parameter || '').trim().toLowerCase());
        if (!prev || _sig(prev) !== _sig(m)) changed.push(idx);
      });
      _trSavedFlash = changed.length ? { testId: t.id, idxs: changed } : null;
    }
    // Reason for change (edit only, build 33b) rides on the audit entry, not the record.
    let _trCreated = null;
    // A draft's rows still carry the SOURCE report's measurement ids (they key
    // the condition carry-over above); the new report gets ids of its own.
    if (!t && _trDraft) data.measurements = data.measurements.map(m => ({ ...m, id: (typeof window.uid === 'function' ? window.uid() : String(Date.now()) + Math.random().toString(36).slice(2)) }));
    // A reading taken on an instrument that is Out of service keeps a mark of it (Jun, 30 Nov: "Flag doubtful readings").
    if (typeof flStampOosReadings === 'function') flStampOosReadings(data.measurements, data, t ? t.measurements : null);
    if (t) updateTestResult(t.id, data, { reason: (v('tr-change-reason') || '').trim() }); else _trCreated = createTestResult(data);
    if (!t) flCreatedToast(_trCreated); else if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.a506ad6a4a", { defaultValue: "Test report saved." }) : ('Test report saved.')));
    _trDraft = null;
    _testModalForceSave = false;
    // Readings left blank: a quiet note, never a block (a later lab, a partial
    // retest). Blanks don't count as readings anywhere (54e).
    { const _bl = _trBlankNames(data.measurements);
      if (_bl.length && typeof toast === 'function') toast(_trBlankToastText(_bl, data.measurements.filter(m => m.parameter && _trBlankMeas(m)).length), 'info');
      else if (_notRepeated.length && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.68f420a009", { defaultValue: "Left blank, so not retested: {{p0}}{{p1}}", p0: _notRepeated.slice(0, 3).join(', '), p1: _notRepeated.length > 3 ? ` +${_notRepeated.length - 3}` : '' }) : (`Left blank, so not retested: ${_notRepeated.slice(0, 3).join(', ')}${_notRepeated.length > 3 ? ` +${_notRepeated.length - 3}` : ''}`)), 'info'); }
    // Remember session-level fields for next test entry. Saved AFTER
    // the test write so a failed save doesn't pollute defaults.
    _trSaveSessionDefaults({
      performedBy: data.performedBy,
      lab:         data.lab,
      instrument:  data.instrument,
    });
    // Re-render the page the user is actually on — don't dump them onto
    // the parent sample. Editing from the test-detail page kept them on
    // 'test-detail' (currentView), but the old code always rendered the
    // sample detail, which both jumped the view AND left currentView
    // inconsistent (breaking the Back button afterward).
    const view = (typeof currentView !== 'undefined') ? currentView : '';
    if (view === 'test-detail' && t) {
      renderTestDetail(t.id);
    } else if (view === 'testing') {
      renderTesting();
    } else if (view === 'sample-detail' || typeof navigate !== 'function') {
      renderSampleDetail(sId);
    } else if (!t && _trCreated && _trCreated.id) {
      // A new report from another page (Columns' "+ Test report") lands on
      // its own page, like a new batch or sample does (38a); it used to paint
      // the sample page in place without a history entry, breaking Back.
      navigate('test-detail', _trCreated.id);
    } else {
      navigate(view, (typeof _currentParams !== 'undefined') ? _currentParams : undefined, true);
    }
    // Close any live instrument connection when the report is saved.
    if (typeof serialDisconnect === 'function') serialDisconnect();
  }, true, () => {
    // …and when the editor is cancelled / closed, so the serial port isn't
    // left open.
    if (typeof serialDisconnect === 'function') serialDisconnect();
  }); // wide modal + cancel cleanup

  // Upgrade to extra-wide — the 8-column measurements grid needs more room
  // than the standard wide modal. (showModal appended it synchronously.)
  document.querySelector('#modal-backdrop .modal')?.classList.add('xwide');
}

let _trMeasurements = [];

// ---- Paste preferences (persisted) ---------------------------------
// Remembers the user's last-used mode (match vs append) and header
// mode (auto / yes / no) so repeated pastes from the same kind of
// source don't require re-toggling.
const _TR_PASTE_PREFS_KEY = 'formlab_test_paste_prefs';
let _trPastePrefs = (function () {
  try {
    const raw = localStorage.getItem(_TR_PASTE_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        mode:       ['match', 'append'].includes(p.mode) ? p.mode : 'match',
        headerMode: ['auto', 'yes', 'no'].includes(p.headerMode) ? p.headerMode : 'auto',
      };
    }
  } catch (_) {}
  return { mode: 'match', headerMode: 'auto' };
})();
function _trPasteSetPref(key, val) {
  _trPastePrefs[key] = val;
  try { localStorage.setItem(_TR_PASTE_PREFS_KEY, JSON.stringify(_trPastePrefs)); } catch (_) {}
  _trPasteRefreshPreview();
}

// ---- Measurement history (parameter recall) ------------------------
// Scans every existing test result + every template to build a
// parameter → most-recent-defaults lookup. Used by:
//   1. <datalist> on the Parameter input to autocomplete typed names
//   2. on-blur auto-fill of unit/method/spec when the typed parameter
//      matches a previously-seen one and those fields are still empty
//
// Built once per editor render (cheap: a few thousand rows max), so
// stale-ness is bounded by "you re-open the editor."
let _trParamHistory = { params: [], byName: {} }; // { params:[name,…], byName:{lower <span class="fl-ar fl-ar-e"></span> {unit, method, spec, count, latestAt}} }

function _trBuildParamHistory() {
  const acc = new Map(); // lower <span class="fl-ar fl-ar-e"></span> { name, unit, method, specRaw, count, latestAt }
  const upsert = (name, source, latestAt) => {
    const key = String(name || '').trim().toLowerCase();
    if (!key) return;
    let entry = acc.get(key);
    if (!entry) {
      entry = { name: name.trim(), unit: '', method: '', specRaw: '', count: 0, latestAt: 0 };
      acc.set(key, entry);
    }
    entry.count++;
    // Prefer the most-recent non-empty value for each field.
    if (latestAt > entry.latestAt) {
      entry.latestAt = latestAt;
      // Use latest preferred-casing for the display name
      entry.name = name.trim() || entry.name;
    }
    if (source.unit && (latestAt >= entry.latestAt || !entry.unit)) entry.unit = source.unit;
    if (source.method && (latestAt >= entry.latestAt || !entry.method)) entry.method = source.method;
    const specStr = source.specRaw || _formatSpec(source.acceptanceCriteria, source.type || 'scalar');
    if (specStr && (latestAt >= entry.latestAt || !entry.specRaw)) entry.specRaw = specStr;
  };
  // Pull from logged test reports
  (db.testResults || []).forEach(t => {
    const ts = t.testDate ? new Date(t.testDate).getTime() : (t.createdAt || 0);
    (t.measurements || []).forEach(m => upsert(m.parameter, m, Number.isFinite(ts) ? ts : 0));
  });
  // Pull from panel templates too — these define the canonical
  // unit/method/spec for a parameter even before it's been measured.
  (db.templates || []).forEach(tmpl => {
    (tmpl.parameters || []).forEach(pp => {
      // Template field shapes can vary; coerce defensively.
      upsert(pp.name || pp.parameter, {
        unit:   pp.unit || '',
        method: pp.method || '',
        specRaw: pp.specRaw || _formatSpec(pp.acceptanceCriteria, pp.type || 'scalar'),
      }, 0);
    });
  });
  // The Test Method library too (56v, Jun 11 Nov: a new method wasn't offered until it was measured):
  // a method no report or panel names yet joins with its own defaults, and is never cut by the cap.
  (db.parameters || []).forEach(pm => {
    if (!pm || pm.retired) return;
    const name = String(pm.name || '').trim(), key = name.toLowerCase();
    if (!name) return;
    const entry = acc.get(key);
    if (entry) { entry.lib = true; return; }
    acc.set(key, { name, unit: pm.defaultUnit || '', method: pm.defaultMethod || '',
      specRaw: pm.specRaw || _formatSpec(pm.acceptanceCriteria, pm.type || 'scalar') || '', count: 0, latestAt: 0, lib: true });
  });
  // Sort by recency desc, then by count desc, then alpha — datalist
  // suggestions appear in this order in browsers that honour it.
  const params = [...acc.values()].sort((a, b) =>
    (b.latestAt - a.latestAt) || (b.count - a.count) || a.name.localeCompare(b.name));
  const byName = {};
  params.forEach(p => { byName[p.name.toLowerCase()] = p; });
  _trParamHistory = { params, byName };
}

// Datalist HTML — mounted once per editor render. The <input> binds
// via `list="tr-param-list"`. Up to 200 suggestions is plenty for
// any real lab notebook and keeps the DOM small: the 200 most recent / most
// used, then shown A–Z like every other list (Jun, 2 Nov: in recency order the
// full list, with no panel loaded, read as random). Typing still filters.
function _trParamDatalistHtml() {
  const all = _trParamHistory.params;
  const opts = all.filter((p, i) => i < 200 || p.lib).map(p => {
    const hint = [p.unit, p.method].filter(Boolean).join(' · ');
    return `<option value="${esc(p.name)}"${hint ? ` label="${esc(hint)}"` : ''}></option>`;
  }).join('');
  return `<datalist id="tr-param-list">${opts}</datalist>`;
}

// Called from the parameter input's onblur/onchange. Fills empty
// sibling fields (unit / method / spec) from the matching history
// entry. Never overwrites a value the user already typed.
// Stamp each spec-less measurement with its panel template's specRaw string, so
// the editor's spec cell shows an INHERITED spec. Inherited specs aren't stored
// on the measurement (the save path drops a spec that matches its template so a
// template edit propagates), and the spec cell reads only the row's own spec —
// so a report saved from a panel would show BLANK specs on re-open / duplicate
// without this. Uses the template's exact string so the save path still detects
// "matches template" and keeps the spec inherited. Only fills blank rows.
// Rows copied from an earlier test (prefill, Retest, Duplicate) take today's unit, not the old test's: the panel
// row's unit, else the linked method's (Jun, 26 Oct: pH kept "g" from tests saved before its unit was removed).
// A row with neither keeps the copied unit.
function _trRefreshCopiedUnits(measurements, templateId) {
  if (!Array.isArray(measurements)) return;
  const tmpl = templateId ? _trTemplateById(templateId) : null;
  const rows = (tmpl && Array.isArray(tmpl.parameters)) ? tmpl.parameters : [];
  measurements.forEach(m => {
    const pid = m.parameterId || '';
    const nm  = (m.parameter || '').trim();
    const was = String(m.unit || '').trim();
    const tp = rows.find(p => (pid && p.parameterId === pid) || (!pid && ((p.parameter || p.name) || '').trim() === nm));
    const lib = !tp && pid ? (db.parameters || []).find(p => p.id === pid) : null;
    // A row that brings its own spec keeps the unit that spec was written in: 20..40 Pa.s next to a method in cP became
    // 20..40 cP, 1000 times off (dogfood 19 Dec). The row says its unit differs from the method's.
    const now = tp ? (tp.unit || '') : lib ? (lib.defaultUnit || '') : null;
    const ownSpec = !!(String(m.specRaw || '').trim() || (m.acceptanceCriteria && Object.keys(m.acceptanceCriteria).length));
    if (now != null && !(ownSpec && was && now && was.toLowerCase() !== now.toLowerCase())) m.unit = now;
    // The grey "last" reading was taken in the old unit: it says so once the row's unit has moved on (17 Nov:
    // "last: 13.9" under kp was 13.9 N).
    if (m._last && was && was.toLowerCase() !== String(m.unit || '').trim().toLowerCase() && !String(m._last).endsWith(' ' + was)) m._last = `${m._last} ${was}`;
  });
}

function _trStampTemplateSpecs(measurements, templateId) {
  if (!templateId || !Array.isArray(measurements)) return;
  const tmpl = _trTemplateById(templateId);
  if (!tmpl || !Array.isArray(tmpl.parameters)) return;
  measurements.forEach(m => {
    if (m.specRaw || m.acceptanceCriteria) return;   // row already carries its own spec
    const pid = m.parameterId || '';
    const nm  = (m.parameter || '').trim();
    const tp = tmpl.parameters.find(p =>
      (pid && p.parameterId === pid) ||
      (!pid && ((p.parameter || p.name) || '').trim() === nm));
    if (!tp) return;
    const s = tp.specRaw || (tp.acceptanceCriteria && typeof _formatSpec === 'function'
      ? _formatSpec(tp.acceptanceCriteria, tp.type || 'scalar') : '');
    if (s) m.specRaw = s;
  });
}

// The spec this parameter had on this report's subject: the latest earlier report on a sample of the same formula, or,
// for a lot's incoming-QC sample, of the same ingredient. '' when there is none (the Test Method's then stands).
function _trSubjectSpec(name, withUnit) {
  const key = String(name || '').trim().toLowerCase();
  const sm = _trSampleId ? (db.samples || []).find(x => x && x.id === _trSampleId) : null;
  if (!key || !sm) return '';
  const lotIng = (x) => { const l = x && x.lotId ? (db.lots || []).find(y => y && y.id === x.lotId) : null; return l ? l.ingredientId : (x && x.lotId ? x.ingredientId || '' : ''); };
  const subj = sm.formulationId ? { f: sm.formulationId } : (sm.lotId ? { i: lotIng(sm) } : null);
  if (!subj || (!subj.f && !subj.i)) return '';
  const same = (x) => !!x && (subj.f ? x.formulationId === subj.f : (!x.formulationId && !!x.lotId && lotIng(x) === subj.i));
  const samples = new Set((db.samples || []).filter(same).map(x => x.id));
  let best = null, bestAt = -1, unit = '';
  (db.testResults || []).forEach(t => {
    if (!t || !samples.has(t.sampleId) || (_trEditingTestId && t.id === _trEditingTestId)) return;
    const at = t.testDate ? new Date(t.testDate).getTime() : 0;
    (t.measurements || []).forEach(m => {
      if (String(m.parameter || '').trim().toLowerCase() !== key) return;
      const sp = m.specRaw || (typeof _formatSpec === 'function' ? _formatSpec(m.acceptanceCriteria, m.type || 'scalar') : '');
      if (sp && at >= bestAt) { best = sp; bestAt = at; unit = m.unit || ''; }
    });
  });
  return withUnit ? { spec: best || '', unit } : best || '';
}
function _trParamAutofill(inp) {
  const name = String(inp.value || '').trim();
  let tr = inp.closest('tr');
  if (!tr) return;
  // Link the row to a Test Method when the typed name matches the library
  // (case-insensitive, non-retired). Stores the stable id on the <tr> so
  // the save loop persists it — keeping analysis + spec inheritance
  // rename-proof. A non-match clears the link (free-text still works).
  let libEntry = null;
  if (name) {
    libEntry = (db.parameters || []).find(p => !p.retired && (p.name || '').trim().toLowerCase() === name.toLowerCase()) || null;
    // Keep a link to a method in Trash while the name still matches it (35x).
    if (!libEntry && tr.dataset.paramId) {
      const kept = _trMethodById(tr.dataset.paramId);
      if (kept && (kept.name || '').trim().toLowerCase() === name.toLowerCase()) libEntry = kept;
    }
  }
  tr.dataset.paramId = libEntry ? libEntry.id : '';
  if (!name) return;
  // Defaults. Prefer the library entry (the standardized source); fall back to
  // last-used history otherwise. Empty string = "this parameter has no default"
  // (so switching TO it clears a stale value from the previous parameter).
  const hist = _trParamHistory.byName[name.toLowerCase()];
  const libSpec = libEntry ? (libEntry.specRaw || (typeof _formatSpec === 'function' ? _formatSpec(libEntry.acceptanceCriteria, libEntry.type || 'scalar') : '')) : '';
  // A linked method's unit is the standard even when empty (Jun, 2026-10-18: pH, unit removed): the
  // last-used unit stands in only for a name with no method.
  const methUnit  = libEntry ? (libEntry.defaultUnit || '') : (hist?.unit || '');
  const defMethod = ((libEntry && libEntry.defaultMethod) || hist?.method) || '';
  // Spec: this product's own earlier reading first, then the Test Method's (Jun, 30 Nov: "Yes, do both"; a lot's pH took
  // a shampoo's 8.0 - 9.5 from the latest test of any product). Another product's spec is never borrowed: unit and method
  // still are, they don't vary by product.
  const subj      = _trSubjectSpec(name, true) || {};
  const defSpec   = (subj.spec || libSpec) || '';
  // That earlier spec's numbers are in that report's unit, so the unit comes with it.
  const defUnit   = subj.spec && subj.unit && methUnit ? subj.unit : methUnit;

  // TYPE: when the parameter maps to a library method of a DIFFERENT measurement
  // type (e.g. an ordinal pencil-hardness vs the row's scalar), switch the row to
  // it — but only when no value has been entered yet, since changing type clears
  // the reading. trChangeMeasType re-renders the row, so we then FORCE the new
  // parameter's defaults onto the fresh (empty) row.
  const libType = libEntry && libEntry.type;
  const curType = tr.querySelector('.tr-type')?.value || 'scalar';
  const valEl = tr.querySelector('.tr-val');
  const rowHasValue = valEl ? String(valEl.value || '').trim() !== '' : false;
  let force = false;
  if (libType && libType !== curType && !rowHasValue && typeof trChangeMeasType === 'function') {
    const typeSel = tr.querySelector('.tr-type');
    if (typeSel) { typeSel.value = libType; trChangeMeasType(tr); }
    const idx = tr.dataset.rowIdx;
    tr = document.querySelector(`#tr-meas-body tr[data-row-idx="${idx}"]`) || tr;
    tr.dataset.paramId = libEntry ? libEntry.id : '';   // re-render dropped it
    force = true;
  } else if (libType === 'ordinal' && curType === 'ordinal' && !rowHasValue && typeof trChangeMeasType === 'function') {
    // Already ranked, on another scale: move to the method's own (2 Dec).
    const want = _trRowScaleKey({ parameter: name, parameterId: libEntry.id });
    const scSel = tr.querySelector('.tr-scale');
    if (want && scSel && scSel.value !== want) {
      scSel.value = want; tr.dataset.paramId = libEntry.id; trChangeMeasType(tr);
      const idx = tr.dataset.rowIdx;
      tr = document.querySelector(`#tr-meas-body tr[data-row-idx="${idx}"]`) || tr;
      tr.dataset.paramId = libEntry.id;
      force = true;
    }
  }

  // Fill unit / method / spec. Overwrite when the cell is blank, still holds the
  // value WE last auto-filled (so a parameter change refreshes stale defaults
  // without clobbering a MANUAL entry), or we just switched type (fresh row).
  const setField = (sel, dsKey, value) => {
    const el = tr.querySelector(sel);
    if (!el || el.disabled) return;
    const cur = (el.value || '').trim();
    const prevAuto = tr.dataset[dsKey] || '';
    if (force || cur === '' || cur === prevAuto) {
      el.value = value;
      tr.dataset[dsKey] = value;
    }
  };
  setField('.tr-unit',   'faUnit',   defUnit);
  setField('.tr-method', 'faMethod', defMethod);
  setField('.tr-spec',   'faSpec',   defSpec);

  // The matched method may declare run conditions — refresh this row's block so
  // they appear (the row itself isn't re-rendered here for the common path).
  if (typeof _trSyncRowConditions === 'function') _trSyncRowConditions(tr);
  _trSyncRowInstrumentHint(tr);   // and what a blank Instrument cell would use
  // Spec may have changed → re-run the live pass/fail coloring on the value.
  const vEl = tr.querySelector('.tr-val');
  if (vEl && typeof trValidateRowValue === 'function') trValidateRowValue(vEl);
  _trUnitNote(tr);
}

// A row whose unit differs from its Test Method's says so as it is typed (Jun, 17 Nov: "Hardness" matched a tablet
// method in kp, one report was typed in N, and nothing spoke until Compare Results). Two ways out: the method's unit,
// or a name of its own ("Hardness (N)"), which saves as a new method. The note stays while they differ.
function _trUnitNote(tr) {
  if (!tr || !tr.dataset || !tr.parentElement) return;
  const idx = tr.dataset.rowIdx, body = tr.parentElement;
  const old = body.querySelector(`tr[data-unit-note-for="${idx}"]`);
  const m = tr.dataset.paramId ? _trMethodById(tr.dataset.paramId) : null;
  const uEl = tr.querySelector('.tr-unit');
  const u = uEl && !uEl.disabled ? String(uEl.value || '').trim() : '', std = m ? String(m.defaultUnit || '').trim() : '';
  if (!m || !u || !std || u.toLowerCase() === std.toLowerCase()) { if (old) old.remove(); return; }
  const name = String(m.name || '').trim(), own = `${name} (${u})`;
  // The unit box redraws this note on blur, and pressing a button here blurs it: a fresh note under the pointer ate
  // the click, so "Use g" took two (Jun, 28 Nov). The same note stays as it is.
  const key = `${m.id}|${std}|${u}`;
  if (old && old.dataset.unitNoteKey === key) return;
  if (old) old.remove();
  const note = document.createElement('tr');
  note.className = 'tr-unit-note'; note.dataset.unitNoteFor = idx; note.dataset.unitNoteKey = key;
  note.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.813447e95a", { defaultValue: "<td colspan=\"{{p0}}\"><span class=\"tr-unit-note-t\" translate=\"no\">{{p1}} is in {{p2}} in Test Methods.</span> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onmousedown=\"event.preventDefault()\" onclick=\"_trUnitNoteUse({{p3}}, 'std')\">Use {{p4}}</button> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onmousedown=\"event.preventDefault()\" onclick=\"_trUnitNoteUse({{p5}}, 'own')\" data-tip=\"Saves as its own method, in {{p6}}\">New method: {{p7}}</button></td>", p0: tr.children.length, p1: esc(name), p2: esc(std), p3: Number(idx), p4: esc(std), p5: Number(idx), p6: esc(u), p7: esc(own) }) : (`<td colspan="${tr.children.length}"><span class="tr-unit-note-t" translate="no">${esc(name)} is in ${esc(std)} in Test Methods.</span>
    <button type="button" class="btn btn-secondary btn-sm" onmousedown="event.preventDefault()" onclick="_trUnitNoteUse(${Number(idx)}, 'std')">Use ${esc(std)}</button>
    <button type="button" class="btn btn-secondary btn-sm" onmousedown="event.preventDefault()" onclick="_trUnitNoteUse(${Number(idx)}, 'own')" data-tip="Saves as its own method, in ${esc(u)}">New method: ${esc(own)}</button></td>`));
  // After the row and anything hanging under it (its run conditions, its curve editor).
  let last = tr;
  body.querySelectorAll(`tr[data-sub-for="${idx}"]`).forEach(x => { last = x; });
  last.after(note);
}
function _trUnitNoteUse(idx, which) {
  const tr = document.querySelector(`#tr-meas-body tr[data-row-idx="${idx}"]`);
  if (!tr) return;
  const m = tr.dataset.paramId ? _trMethodById(tr.dataset.paramId) : null, uEl = tr.querySelector('.tr-unit'), pEl = tr.querySelector('.tr-param');
  if (!m || !uEl || !pEl) return;
  if (which === 'std') { uEl.value = String(m.defaultUnit || ''); tr.dataset.faUnit = uEl.value; _trUnitNote(tr); return; }
  const u = String(uEl.value || '').trim();
  pEl.value = `${String(m.name || '').trim()} (${u})`;
  tr.dataset.faUnit = '';            // the unit typed is this row's own: the new name's defaults don't replace it
  _trParamAutofill(pEl);
  if (!uEl.value.trim()) uEl.value = u;
  _trUnitNote(tr);
  if (typeof _trUpdateAutoReportName === 'function') { try { _trUpdateAutoReportName(); } catch (_) {} }
}

// Tier-1 row editor: type-aware with ordinal-scale picker and a single
// "Spec" input that's parsed via _parseSpec into structured criteria on
// save. Scale + spec stash on the <tr> via data-* so trChangeMeasType
// can reconstruct after type changes.
// Expanded sub-row tracking for time_series / distribution. Keyed by row
// index `i` (passed to trMeasRowHtml). Persists across re-renders within
// a single modal session.
const _trMeasExpanded = new Set();

// Clone an existing test report as a brand-new draft.
// Copies the panel structure — parameter, type, scale, unit, spec,
// method, notes — but BLANKS all measured values, and gives the copy
// a name with " (copy)" or a unique " (N)" suffix. Lands the user
// straight in the edit modal so they can adjust sample/date and
// start logging new values.
//
// Use case: stability time points (T0 → T+1mo → T+3mo all use the
// same panel; values change each time) and repeat testing.
// Complete an incomplete report: open the editor at the rows still to fill. A required panel parameter whose row is
// there but empty gets that row; one never recorded, or a missing replicate, gets a new row. Then focus the first.
// The amber note becomes one click.
function completeTestReportUI(id) {
  const t = (db.testResults || []).find(x => x.id === id);
  if (!t) return;
  const tmpl = t.templateId ? _trTemplateById(t.templateId) : null;
  const c = (typeof _resolveCompleteness === 'function' && t.templateId) ? _resolveCompleteness(t, t.templateId) : { missingRequired: [], underReplicated: [] };
  openTestModal(t.id, t.sampleId);
  if (!tmpl) return;
  const norm = v => String(v || '').trim().toLowerCase();
  const rowFor = name => (tmpl.parameters || []).find(p => norm(p.parameter || p.name) === norm(name));
  const add = [];
  (c.missingRequired || []).forEach(n => { const r = rowFor(n); if (r) add.push(r); });
  (c.underReplicated || []).forEach(u => { const r = rowFor(u.param); if (r) for (let k = u.actual; k < u.expected; k++) add.push(r); });
  if (!add.length) return;
  const place = (tries) => {
    const tbody = document.getElementById('tr-meas-body');
    if (!tbody) { if (tries < 20) setTimeout(() => place(tries + 1), 50); return; }
    // A required parameter whose row is already there but empty counts as missing too. Fill that row first, and add a
    // row only when there's none left to fill (Jun, 20 Oct: TEST-0015 got a second set of rows at the bottom while
    // its own empty rows stayed at the top).
    const blank = new Map();   // parameterId -> its empty rows, in form order
    tbody.querySelectorAll('tr[data-row-idx]').forEach(el => {
      const v = el.querySelector('.tr-val'), pid = el.dataset.paramId;
      if (!pid || !v || String(v.value || '').trim() !== '') return;
      if (!blank.has(pid)) blank.set(pid, []);
      blank.get(pid).push(el);
    });
    const targets = [], toAdd = [];
    add.forEach(r => {
      const free = r.parameterId && blank.get(r.parameterId);
      if (free && free.length) targets.push(free.shift()); else toAdd.push(r);
    });
    let next = 0;
    tbody.querySelectorAll('tr[data-row-idx]').forEach(el => { const n = parseInt(el.dataset.rowIdx, 10); if (n >= next) next = n + 1; });
    if (toAdd.length) {
      tbody.insertAdjacentHTML('beforeend', toAdd.map((r, i) => trMeasRowHtml(_trPanelRowDefaults(r), next + i)).join(''));
      toAdd.forEach((r, i) => { const el = tbody.querySelector(`tr[data-row-idx="${next + i}"]`); if (el) targets.push(el); });
    }
    targets.forEach(el => { el.classList.add('tr-fill-me'); setTimeout(() => el.classList.remove('tr-fill-me'), 2400); });
    const row = targets[0];
    if (row) {
      row.scrollIntoView({ block: 'center' });
      const val = row.querySelector('.tr-val');
      setTimeout(() => (val || row.querySelector('input'))?.focus(), 0);
    }
    const names = [...new Set(add.map(r => r.parameter || r.name))].join(', ');
    if (typeof toast === 'function') toast(toAdd.length
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.aa3814a828", { defaultValue: "Fill in {{p0}} row{{p1}} ({{p2}} added): {{p3}}.", p0: add.length, p1: add.length === 1 ? '' : 's', p2: toAdd.length, p3: names }) : (`Fill in ${add.length} row${add.length === 1 ? '' : 's'} (${toAdd.length} added): ${names}.`))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.e1ef346ddb", { defaultValue: "Fill in {{p0}} row{{p1}}: {{p2}}.", p0: add.length, p1: add.length === 1 ? '' : 's', p2: names }) : (`Fill in ${add.length} row${add.length === 1 ? '' : 's'}: ${names}.`)));
  };
  place(0);
}

function duplicateTestResultUI(id, opts) {
  const _TR_AUTO_NAME = /^[^_\s]+_\d{4}-\d{2}-\d{2}_\S+$/;   // sample ID, date, and what was measured
  const orig = db.testResults.find(x => x.id === id);
  if (!orig) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.823fd1d6fc", { defaultValue: "Could not find that test report to duplicate." }) : ('Could not find that test report to duplicate.'))); return; }
  const retest = !!(opts && opts.retest);
  const today = _trTodayLocalIso();
  const usedNames = new Set((db.testResults || []).map(r => (r.reportName || '').trim()));
  let candidate;
  if (retest) {
    // Retest = the next time point, not a copy: "Moisturizing QC — 2026-05-20"
    // becomes "Moisturizing QC — <today>" (date appended when the name has none).
    const stem = (orig.reportName || orig.uid || 'Test report')
      .replace(/\s*\((copy|\d+)\)\s*$/i, '')
      .replace(/\s*[—–-]\s*\d{4}-\d{2}-\d{2}\s*$/, '');
    // A name that already carries a date (the suggested "SAMP-0208_2026-12-08_FloorPolishQC_2") gets today's in its
    // place, or "— retest" when that is today: it read "…_2 — 2026-12-08" (8 Dec dogfood).
    const _inDate = stem.match(/\d{4}-\d{2}-\d{2}/);
    candidate = !_inDate ? `${stem} — ${today}` : _inDate[0] === today ? `${stem} — retest` : stem.replace(_inDate[0], today);
    if (usedNames.has(candidate)) { let n = 2; while (usedNames.has(`${candidate} (${n})`)) n++; candidate = `${candidate} (${n})`; }
  } else if (_TR_AUTO_NAME.test((orig.reportName || '').replace(/\s*\((copy|\d+)\)\s*$/i, ''))) {
    // An automatic name ("SAMP-0001_2026-09-20_Viscosity-pH") takes today's date, not "(copy)" beside September's: four
    // stability pulls all read September (dogfood 20 Dec, round 13).
    const stem = orig.reportName.replace(/\s*\((copy|\d+)\)\s*$/i, '').replace(/_\d{1,2}$/, '').replace(/\d{4}-\d{2}-\d{2}/, today);
    candidate = stem;
    for (let n = 2; usedNames.has(candidate); n++) candidate = `${stem}_${n}`;
  } else {
    // Pick a unique name with " (copy)" / " (2)" / " (3)" suffix.
    const baseName = (orig.reportName || orig.uid || 'Test report').replace(/\s*\((copy|\d+)\)\s*$/i, '');
    candidate = `${baseName} (copy)`;
    if (usedNames.has(candidate)) {
      let n = 2;
      while (usedNames.has(`${baseName} (${n})`)) n++;
      candidate = `${baseName} (${n})`;
    }
  }
  // Strip ids + values from each measurement; keep structure (parameter,
  // type, scale, unit, spec, method, notes).
  // An out-of-spec report's Retest repeats what failed (OOS drill, 29 Nov: Leo deleted 7 of 8 rows to retest the KU,
  // then the report read INCOMPLETE). It links to the report it retests; the panel's Load adds the rest if wanted.
  // Readings in doubt too (dogfooding 30 Nov: Leo retested a viscosity taken on a viscometer that failed calibration;
  // Retest copied all four rows, unlinked, and the report read INCOMPLETE). Out of spec and in doubt are repeated together.
  const _doubt = (m) => typeof flReadingDoubt === 'function' && !!flReadingDoubt(m, orig);
  // A value a linked retest already read within spec is not offered again (dogfooding 9 Dec: pH came back after TEST-0289).
  const _cleared = (retest && typeof _trRetestClearedKeys === 'function') ? _trRetestClearedKeys(orig) : new Set();
  let failed = (retest && typeof _evalPassFail === 'function') ? (orig.measurements || []).filter(m => (_evalPassFail(m, orig.templateId) === 'fail' || _doubt(m)) && !_cleared.has(m.parameterId || String(m.parameter || '').trim())) : [];
  let _whatRetest = failed.length && failed.every(_doubt) ? 'in-doubt' : failed.some(_doubt) ? 'out-of-spec and in-doubt' : 'out-of-spec';
  // A report measured before the batch's rework or adjustment: every reading predates the change, so its Retest repeats
  // the whole report, linked (DF-1216 T1: Leo retested only the failed pH, and the CoA then refused solids and gloss as
  // "measured before the rework addition").
  const _rwB = retest && typeof _flTestBatch === 'function' ? _flTestBatch(orig) : null;
  if (_rwB && typeof flTestBeforeRework === 'function' && flTestBeforeRework(orig, _rwB) && (orig.measurements || []).length) {
    _whatRetest = 'all values after the ' + (typeof flBatchReworkWord === 'function' ? flBatchReworkWord(_rwB) : 'rework addition') + ':';
    failed = (orig.measurements || []).slice();
  }
  const failedNames = new Set(failed.map(m => m.parameterId || String(m.parameter || '').trim()));
  const source = failed.length ? (orig.measurements || []).filter(m => failedNames.has(m.parameterId || String(m.parameter || '').trim())) : (orig.measurements || []);
  const _blanked = m => {
    const copy = { ...m };
    // Blank measured values (each type has a different value field)
    delete copy.value;
    delete copy.numericValue;
    delete copy.points;
    delete copy.pointsRaw;
    delete copy.bins;
    delete copy.binsRaw;
    return copy;
  };
  const measurements = source.map(_blanked);
  // The report's other rows, one click away on the form (Jun, 19 Dec: "offer option to retest every parameter").
  const retestRest = failed.length ? (orig.measurements || []).filter(m => !source.includes(m)).map(_blanked) : [];
  // Out of spec and measured a while ago: more likely the next pull than a repeat, and a linked retest would take the old
  // failure off the stability trend (Jun, 19 Dec: "Add it"). In doubt, or on a held batch, stays linked at any age: the
  // doubt and the hold are cleared by the link.
  const _retestAge = failed.length ? _trRetestAgeDays(orig, today) : 0;
  const _rtBatch = retest && typeof _flTestBatch === 'function' ? _flTestBatch(orig) : null;
  const retestMode = failed.length && _whatRetest === 'out-of-spec' && _retestAge > TR_RETEST_LINK_DAYS
    && !(_rtBatch && typeof flBatchOnHold === 'function' && flBatchOnHold(_rtBatch)) ? 'new' : 'need';
  const _retestTitle = /^all values/.test(_whatRetest) ? `Retest ${_whatRetest} ` : `Retest ${_whatRetest} values · `;
  // Opened as an UNSAVED new report (build 39s): it used to be created here and
  // the editor opened on the saved copy, so Cancel left a blank report behind.
  // Nothing is written until Save. Today's date and the signed-in user's name
  // are the editor's own new-report defaults.
  openTestModal(null, orig.sampleId, {
    title: retest ? (failed.length && retestMode !== 'new' ? _retestTitle + (orig.uid || 'report') : 'New time point · ' + (orig.uid || 'report')) : 'Duplicate Test Report',   // dogfooding 10 Dec: a passing report's Retest is the next pull, not a retest
    retestOf: failed.length ? orig.id : null,
    retestNeed: failed.length ? measurements : [],
    retestRest,
    retestWhat: _whatRetest,
    retestMode,
    retestAge: _retestAge,
    retestTitle: _retestTitle + (orig.uid || 'report'),
    retestUid: orig.uid || 'report',
    // Everything that failed has been retested since: the form says so (Jun, 19 Dec: TEST-0462 opened whole, no switch).
    retestedIn: retest && !failed.length && _cleared.size
      ? (db.testResults || []).filter(x => x && !x._trashed && x.retestOf === orig.id).map(x => x.uid || x.reportName || 'a later report') : [],
    reportName: candidate,
    nameFollows: _TR_AUTO_NAME.test(candidate),   // still automatic, so it follows the Test Date
    lab: orig.lab || '',
    instrument: orig.instrument || '',
    equipmentId: orig.equipmentId || '',
    // Carry the panel link so INHERITED specs (not stored on the measurements)
    // still resolve in the copy — without it a duplicate of a panel-based report
    // loses every inherited spec.
    templateId: orig.templateId || null,
    // A new time point opens on the whole report, in its own order.
    measurements: retestMode === 'new' ? (orig.measurements || []).map(_blanked) : measurements,
  });
}

// Retest scope (Jun, 19 Dec): the values that need it, or every value on the report. The draft's retestRest holds the
// rest, blanked. Rows are matched by parameter, so a row added by hand, pasted, or loaded from the panel counts too.
const _trRetestKey = m => String((m && m.parameter) || '').trim().toLowerCase();
const _trRetestParams = ms => new Set((ms || []).map(_trRetestKey).filter(Boolean)).size;
function _trRetestWhatLabel(what) {
  return what === 'in-doubt' ? 'In doubt' : /in-doubt/.test(what || '') ? 'Out of spec or in doubt' : 'Out of spec';
}
// A failed report older than this opens as a new time point instead of a linked retest.
const TR_RETEST_LINK_DAYS = 14;
function _trRetestAgeDays(t, today) {
  const day = t.testDate ? String(t.testDate).slice(0, 10) : (t.createdAt ? flLocalDay(t.createdAt) : '');
  const n = day ? Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(day + 'T00:00:00Z')) / 864e5) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}
// mode: 'need' (what is out of spec or in doubt), 'all' (every value, still linked), or 'new' (every value, not linked,
// so both dates stay on the trend).
function _trRetestScopeHtml(d) {
  if (d && !d.retestOf && (d.retestedIn || []).length) {
    return `<div id="tr-retest-scope" style="margin-bottom:8px;font-size:12.5px;color:var(--text-muted)">Already retested in <span translate="no">${esc(d.retestedIn.join(', '))}</span>, so this is a new time point with every value.</div>`;
  }
  if (!d || !d.retestOf || /^all values/.test(d.retestWhat || '')) return '';
  const need = _trRetestParams(d.retestNeed), rest = _trRetestParams(d.retestRest), mode = d.retestMode || 'need';
  const seg = (go, label) => `<button type="button" class="fl-seg${mode === go ? ' on' : ''}" aria-pressed="${mode === go}" onclick="_trRetestScope('${go}')">${label}</button>`;
  const note = mode === 'new' ? `${d.retestAge > TR_RETEST_LINK_DAYS ? `Last measured ${d.retestAge} days ago. ` : ''}The originals stay; both dates show on the trend.`
    : mode === 'all' ? 'New values replace the originals. Rows left blank are not retested.' : 'New values replace the originals.';
  return `<div id="tr-retest-scope" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;font-size:12.5px;color:var(--text-muted)">
      <span>Retest</span>
      <span class="fl-seg-group sm" role="group" aria-label="Values to retest">${seg('need', `${_trRetestWhatLabel(d.retestWhat)} · ${need}`)}${rest ? seg('all', `All values · ${need + rest}`) : ''}${seg('new', 'New time point')}</span>
      <span>${note}</span>
    </div>`;
}
// A new time point carries no link, so it replaces nothing.
const _trRetestLinked = d => !!(d && d.retestOf && d.retestMode !== 'new');
// One of the report's values that didn't need a retest.
function _trRetestRestRow(tr) {
  const k = _trRetestKey({ parameter: tr.querySelector('.tr-param')?.value });
  return !!(k && _trDraft && _trDraft.retestOf && (_trDraft.retestRest || []).some(m => _trRetestKey(m) === k));
}
function _trRowTyped(tr) {
  const sub = document.querySelector(`#tr-meas-body tr[data-sub-for="${tr.dataset.rowIdx}"]`);
  return [tr, sub].some(x => x && [...x.querySelectorAll('.tr-val')].some(i => String(i.value || '').trim() !== ''));
}
function _trRetestScope(mode, sure) {
  const tbody = document.getElementById('tr-meas-body'), host = document.getElementById('tr-retest-scope');
  if (!tbody || !host || !_trDraft) return;
  const rows = [...tbody.querySelectorAll('tr[data-row-idx]')], rest = rows.filter(_trRetestRestRow);
  if (mode !== 'need') {
    const have = new Set(rest.map(tr => _trRetestKey({ parameter: tr.querySelector('.tr-param')?.value })));
    const add = JSON.parse(JSON.stringify(_trDraft.retestRest)).filter(m => !have.has(_trRetestKey(m)));
    _trRefreshCopiedUnits(add, _trDraft.templateId);
    _trStampTemplateSpecs(add, _trDraft.templateId);
    const next = rows.reduce((n, tr) => Math.max(n, (parseInt(tr.dataset.rowIdx, 10) || 0) + 1), 0);
    tbody.insertAdjacentHTML('beforeend', add.map((m, i) => trMeasRowHtml(m, next + i)).join(''));
    _trValidateAllRows();
    _trSyncAllInstrumentHints();
  } else {
    const typed = rest.filter(_trRowTyped);
    if (typed.length && !sure) {
      confirmDataAction({ title: 'Remove typed values?', message: `${typed.length === 1 ? 'A value you typed goes' : `${typed.length} values you typed go`} with the rows that don't need a retest.`,
        confirmLabel: 'Remove', danger: true, onConfirm: () => _trRetestScope('need', true) });
      return;
    }
    rest.forEach(tr => {
      _trMeasExpanded.delete(parseInt(tr.dataset.rowIdx, 10));
      tbody.querySelector(`tr[data-sub-for="${tr.dataset.rowIdx}"]`)?.remove();
      tr.remove();
    });
  }
  _trDraft.retestMode = mode;
  host.outerHTML = _trRetestScopeHtml(_trDraft);
  const h = document.querySelector('#modal-backdrop .modal-header h3');
  if (h) h.textContent = mode === 'new' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.39a0cd5517", { defaultValue: "New time point · {{p0}}", p0: _trDraft.retestUid }) : ('New time point · ' + _trDraft.retestUid))
    : mode === 'all' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.ed00210a7c", { defaultValue: "Retest all values · {{p0}}", p0: _trDraft.retestUid }) : ('Retest all values · ' + _trDraft.retestUid)) : _trDraft.retestTitle;
}

function trMeasRowHtml(row, i) {
  const type = _measType(row);
  const scaleKey = _trRowScaleKey(row);
  const scaleValues = TEST_ORDINAL_SCALES[scaleKey]?.values || row.scale || TEST_ORDINAL_SCALES['pencil-hardness'].values;
  // Reconstruct the spec string from a stored criteria object.
  let specStr = row.specRaw || '';
  if (!specStr && row.acceptanceCriteria) {
    const ordLbl = (type === 'ordinal')
      ? _ordinalMinLabel(row.acceptanceCriteria, scaleValues) : '';
    if (ordLbl) {
      specStr = `>=${ordLbl}`;
    } else {
      specStr = _formatSpec(row.acceptanceCriteria, type);
    }
  }

  // Complex types (time_series, distribution) use a sub-row expander
  // instead of cramming a textarea into the table cell. The main row's
  // value cell shows a compact "N pts · ⌄ Edit" chip; clicking expands
  // a full-width sub-row beneath with the actual textarea editor.
  const isComplex = type === 'time_series' || type === 'distribution';
  const expanded = isComplex && _trMeasExpanded.has(i);

  // Shared sizing tokens — every interactive control in a measurement
  // row uses these so the column heights align and the rows look uniform
  // regardless of which type is selected.
  const _CTL_BASE  = 'padding:5px 7px;border:1px solid var(--border);border-radius:5px;font-size:13px';
  const _CTL_INPUT = `width:100%;${_CTL_BASE}`;
  const _CTL_BUTTON = `width:100%;${_CTL_BASE};background:var(--dk-subtle, #f8fafc);cursor:pointer;text-align:left;display:flex;justify-content:space-between;align-items:center;line-height:1.4`;

  // The previous report's reading, on a row copied from it (11r): a grey
  // placeholder to compare against, never a value.
  const lastHint = row._last ? `last: ${row._last}` : '';
  const lastTip = lastHint ? ` title="${esc('Previous reading: ' + row._last + ' — enter today\'s value')}"` : '';
  let valueCell;
  if (type === 'ordinal') {
    // The stored grade is matched in any case ("hb" selects HB). One that isn't
    // on the scale at all stays as its own option, so saving the report
    // can't silently blank it (14e).
    const _cur = row.value == null ? '' : String(row.value).trim();
    const _sel = (typeof flGradeOf === 'function' ? flGradeOf(scaleValues, _cur) : null) || (scaleValues.includes(_cur) ? _cur : null);
    const _off = _cur && !_sel ? `<option value="${esc(_cur)}" selected>${esc(_cur)} (not on this scale)</option>` : '';
    valueCell = `<select class="tr-val${_cur ? '' : ' tr-val-blank'}" onchange="trValidateRowValue(this)" style="${_CTL_INPUT}"${lastTip}>
       <option value="">${lastHint ? `— (${esc(lastHint)})` : '—'}</option>
       ${scaleValues.map(v => `<option value="${esc(v)}" ${_sel===v?'selected':''}>${esc(v)}</option>`).join('')}${_off}
     </select>`;
  } else if (type === 'time_series') {
    const pts = Array.isArray(row.points) ? row.points : _parseTimeSeriesText(row.pointsRaw || '');
    const label = pts.length
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.bc53cef052", { defaultValue: "<img class=\"emoji-icon-sm\" src=\"icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f\" alt=\"\"> {{p0}} pts", p0: pts.length }) : (`<img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ${pts.length} pts`))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.4514cad4f2", { defaultValue: "<img class=\"emoji-icon-sm\" src=\"icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f\" alt=\"\"> No points yet{{p0}}", p0: lastHint ? ` <span style="color:var(--dk-faint, #94a3b8)">· ${esc(lastHint)}</span>` : '' }) : (`<img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> No points yet${lastHint ? ` <span style="color:var(--dk-faint, #94a3b8)">· ${esc(lastHint)}</span>` : ''}`));
    valueCell = `<button type="button" onclick="trToggleMeasExpand(${i})" style="${_CTL_BUTTON}">
        <span>${label}</span><span style="color:var(--text-muted)">${expanded?'<span class="fl-tri fl-tri-up"></span>':'<span class="fl-tri fl-tri-down"></span>'} ${expanded?'Hide':'Edit'}</span>
      </button>`;
  } else if (type === 'distribution') {
    const bins = Array.isArray(row.bins) ? row.bins : _parseDistributionText(row.binsRaw || '');
    const label = bins.length
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.874a8cf9ce", { defaultValue: "<img class=\"emoji-icon-sm\" src=\"icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f\" alt=\"\"> {{p0}} bins", p0: bins.length }) : (`<img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ${bins.length} bins`))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.dc4f854ecd", { defaultValue: "<img class=\"emoji-icon-sm\" src=\"icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f\" alt=\"\"> No bins yet{{p0}}", p0: lastHint ? ` <span style="color:var(--dk-faint, #94a3b8)">· ${esc(lastHint)}</span>` : '' }) : (`<img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> No bins yet${lastHint ? ` <span style="color:var(--dk-faint, #94a3b8)">· ${esc(lastHint)}</span>` : ''}`));
    valueCell = `<button type="button" onclick="trToggleMeasExpand(${i})" style="${_CTL_BUTTON}">
        <span>${label}</span><span style="color:var(--text-muted)">${expanded?'<span class="fl-tri fl-tri-up"></span>':'<span class="fl-tri fl-tri-down"></span>'} ${expanded?'Hide':'Edit'}</span>
      </button>`;
  } else {
    valueCell = `<input class="tr-val${String(row.value == null ? '' : row.value).trim() ? '' : ' tr-val-blank'}" value="${esc(row.value||'')}" placeholder="${esc(lastHint || (type==='categorical' ? (_trCatAccepts(specStr, row) || 'Pass / Yellow / Gel…') : '0.00'))}"${lastTip} onblur="${type === 'scalar' ? 'this.value=flNumText(this.value);trSplitReadings(this);if(trTextValue(this,event))return;' : ''}trValidateRowValue(this)" oninput="trValidateRowValue(this)" style="${_CTL_INPUT}" />`;
  }

  // Unit cell: scalar gets a free input. time_series and distribution share
  // ONE unit across all points/bins (e.g. mPa·s for viscosity vs shear rate,
  // µm for particle-size bins). Ordinal and categorical don't use units.
  const unitEnabled = type === 'scalar' || type === 'time_series' || type === 'distribution';
  // A neutral hint, not an example unit: an empty Unit is often CORRECT (pH,
  // counts, ratios), and a grey "MPa" in it read as pH measured in MPa.
  const unitPlaceholder = 'unit';
  const unitCell = unitEnabled
    ? `<input class="tr-unit" list="tr-unit-list" value="${esc(row.unit||'')}" placeholder="${unitPlaceholder}" onchange="_trUnitNote(this.closest('tr'))" onblur="_trUnitNote(this.closest('tr'))" style="${_CTL_INPUT}" />`
    : `<input class="tr-unit" value="" disabled placeholder="—" style="${_CTL_INPUT};opacity:0.4" />`;

  const scaleSelector = (type === 'ordinal')
    ? `<select class="tr-scale" onchange="trChangeMeasType(this.closest('tr'))" style="${_CTL_INPUT};font-size:11.5px;padding:4px 6px;margin-top:3px">
         ${Object.entries(TEST_ORDINAL_SCALES).map(([k, v]) => `<option value="${k}" ${k===scaleKey?'selected':''}>${esc(v.label)}</option>`).join('')}
       </select>`
    : '';

  const specPlaceholder = {
    scalar:       '1400..1600  or  >=1400',
    // The scale's own middle grade, so a custom scale doesn't suggest a pencil grade (2 Dec).
    ordinal:      scaleKey === 'pencil-hardness' || !scaleValues.length ? '>=4B' : '>=' + scaleValues[Math.floor((scaleValues.length - 1) / 2)],
    categorical:  '=pass',
    time_series:  '>=4  (judged on the final value)',
    distribution: 'D90 <=30  or  D50 10..20',
  }[type];

  // Sub-row for time_series / distribution: a full-width row beneath the
  // main row carrying the actual textarea. Hidden by default; toggled via
  // trToggleMeasExpand. The textarea remains in DOM either way so the
  // save handler can read it without un-collapsing first.
  // Notes moved OUT of the main row: with Instrument added, nine columns left
  // Notes ~4% and squeezed every other field. It's the least structured field,
  // so it rides in the sub-row (which already existed for complex values) behind
  // a per-row note toggle. The textarea stays in the DOM either way, so the save
  // handler still reads it without expanding.
  // One line with the run conditions (Jun, 19 Dec: "more compact for each measurement"); the box grows with its text.
  const _noteRows = Math.min(6, String(row.notes || '').split('\n').length);
  const notesHtml = `<label class="tr-d-notes"><span>Notes</span><textarea class="tr-notes" rows="${_noteRows}" placeholder="observation, deviation, who/what/why…">${esc(row.notes||'')}</textarea></label>`;

  // Declared run conditions for this row's Test Method (Slice B). Rendered in
  // the sub-row alongside notes; the note toggle lights up when present.
  const _rowConds = _trCondDefs(row);
  const _hasConds = Array.isArray(_rowConds) && _rowConds.length > 0;
  const _noteTxt = (row.notes || '').trim();
  const _alsoN = (row.alsoUsed || []).length;
  const _toggleFilled = _noteTxt || _hasConds || _alsoN;
  const _toggleTitle = _hasConds
    ? ('Run conditions' + (_noteTxt ? ' + notes' : '') + ' for this measurement')
    : (_noteTxt ? 'Note: ' + _noteTxt.slice(0, 120) : _alsoN ? 'Also used: ' + row.alsoUsed.map(x => x.name).join(', ') : 'Add a note or another instrument');

  let subRow = '';
  {
    let editorHtml = '';
    if (isComplex && type === 'time_series') {
      const tsText = row.pointsRaw || _formatTimeSeriesText(row.points);
      editorHtml = `<div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">Curve points</div>
        <div style="font-size:11px;color:var(--text-muted);line-height:1.45;margin-bottom:6px"><strong>t</strong> is for single-run variables (time, temp, shear). For long-term aging, use <strong>Stability &amp; Trends</strong>. Repeat a timestamp to record <strong>replicates</strong> at that point — they average to one value ± SD.</div>
        <textarea class="tr-val tr-points" rows="8"
        oninput="trValidateRowValue(this);_tsReplicatePreview(this)" onblur="trValidateRowValue(this)"
        placeholder="One point per line: t, value&#10;0, 1450&#10;60, 1430&#10;120, 1410&#10;&#10;Repeat a t for replicates: 60,1430 / 60,1435 / 60,1428&#10;Separators: comma, tab, whitespace, or =&#10;Lines starting with # are skipped"
        style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px;font-family:monospace;resize:vertical;line-height:1.5">${esc(tsText)}</textarea>
        <div class="ts-rep-preview" style="font-size:11px;color:var(--text-muted);margin-top:4px">${_tsReplicatePreviewText(_parseTimeSeriesText(tsText))}</div>`;
    } else if (isComplex) {
      const bText = row.binsRaw || _formatDistributionText(row.bins);
      editorHtml = `<div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">Distribution bins</div>
        <textarea class="tr-val tr-bins" rows="8"
        oninput="trValidateRowValue(this)" onblur="trValidateRowValue(this)"
        placeholder="One bin per line: label = value&#10;D10 = 5.2&#10;D50 = 14.5&#10;D90 = 28.1&#10;&#10;Separators: =, :, comma, or whitespace"
        style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px;font-family:monospace;resize:vertical;line-height:1.5">${esc(bText)}</textarea>`;
    }
    // A row whose method declares run conditions with none picked opens by itself (56w, Jun 11 Nov:
    // the ✎ was easy to forget), so the condition is asked for where the reading is typed.
    const condHtml = _trConditionsInnerHtml(row);
    // …and a new report's row that carries a condition from the report it was copied from opens too, so it is seen.
    const carried = !_trEditingTestId && !!row.conditions && Object.keys(row.conditions).length > 0 && !!condHtml;
    const condOpen = !!condHtml && (_trCondHtmlHasGap(condHtml) || carried);
    if (condOpen) _trMeasExpanded.add(i);
    subRow = `<tr data-sub-for="${i}" style="display:${expanded || condOpen ? 'table-row' : 'none'}">
      <td colspan="9" style="padding:${editorHtml ? '8px 14px 10px 30px' : '1px 14px 9px 30px'}">
        ${editorHtml}
        <div class="tr-detail"${editorHtml ? ' style="margin-top:10px"' : ''}><div class="tr-cond-block">${condHtml}</div>${notesHtml}${_trAlsoUsedHtml(row, i)}</div>
      </td>
    </tr>`;
  }

  return `<tr class="${_trMeasExpanded.has(i) ? 'tr-open' : ''}" style="border-bottom:1px solid var(--border)" data-row-idx="${i}" data-meas-id="${esc(row.id||'')}" data-meas-type="${type}" data-scale-key="${scaleKey}" data-param-id="${esc(row.parameterId||'')}">
    <td style="padding:4px 5px;vertical-align:top"><input class="tr-param" list="tr-param-list" value="${esc(row.parameter||'')}" placeholder="e.g. Viscosity" autocomplete="off"
        onchange="_trParamAutofill(this)" onblur="_trParamAutofill(this)"
        title="Autocompletes from used parameter names; a match fills empty Unit, Spec and Method from its latest test."
        style="${_CTL_INPUT}" /></td>
    <td style="padding:4px 5px;vertical-align:top">
      <select class="tr-type" style="${_CTL_INPUT}" onchange="trChangeMeasType(this.closest('tr'))" data-tip="${esc(typeof flMeasTypeHint === 'function' ? flMeasTypeHint(type) : '')}">
        <option value="scalar" ${type==='scalar'?'selected':''}>Number</option>
        <option value="ordinal" ${type==='ordinal'?'selected':''}>Ranked scale</option>
        <option value="categorical" ${type==='categorical'?'selected':''}>Text</option>
        <option value="time_series" ${type==='time_series'?'selected':''}>Curve</option>
        <option value="distribution" ${type==='distribution'?'selected':''}>Distribution</option>
      </select>
      ${scaleSelector}
    </td>
    <td style="padding:4px 5px;vertical-align:top">${valueCell}</td>
    <td style="padding:4px 5px;vertical-align:top">${unitCell}</td>
    <td style="padding:4px 5px;vertical-align:top"><input class="tr-spec" value="${esc(specStr)}" placeholder="${specPlaceholder}" title="Acceptance criteria. Examples: 1400..1600, >=1400, =pass, >=4B" oninput="trOnSpecInput(this)" onblur="trOnSpecInput(this)" style="${_CTL_INPUT}" /></td>
    <td style="padding:4px 5px;vertical-align:top"><input class="tr-method" list="tr-method-list" value="${esc(row.method||'')}" placeholder="e.g. ASTM D2196" autocomplete="off" style="${_CTL_INPUT}" /></td>
    <td style="padding:4px 5px;vertical-align:top">${(() => {
      // Blank = inherit. The placeholder shows what it WOULD inherit from the
      // parameter's Test Method, so the derived value is visible without being
      // silently written onto the row.
      const d = (typeof _trMeasInstrument === 'function')
        ? _trMeasInstrument({ parameter: row.parameter, parameterId: row.parameterId }, null) : { name: '' };
      const ph = d.name || 'Inherit';
      const iid = `tr-inst-row-${i}`;
      // No native datalist here: it mispositions inside the modal (see the
      // noDatalist note in equipmentPickerInputHtml). The ⚙ trigger opens the
      // rich picker instead — icon-only, because this column repeats per row and
      // a full "Pick from library" button would swamp an already-wide table.
      return `<div style="display:flex;gap:3px;align-items:center">
        <input id="${iid}" class="tr-inst-row" value="${esc(row.instrument || '')}" data-equipment-id="${esc(row.equipmentId || '')}" onchange="_eqPickerLink(this);_trInstRowSync(this)" oninput="_eqPickerLink(this);_trInstRowSync(this)" placeholder="${esc(ph)}" title="Instrument for THIS measurement. Leave blank to inherit${d.name ? ` (“${esc(d.name)}” from the Test Method)` : ''}. An exact Equipment name links the record." style="${_CTL_INPUT};flex:1;min-width:0" />
        ${typeof eqOpenSingleEquipmentPicker === 'function'
          ? `<button type="button" class="eq-pick-trigger" onclick="eqOpenSingleEquipmentPicker(this,'${iid}')" title="Pick this measurement's instrument from your Equipment library" style="background:none;border:1px solid transparent;border-radius:7px;cursor:pointer;color:var(--text-muted);line-height:1;padding:0;height:26px;width:26px;flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center"><span class="fl-gear" aria-hidden="true"></span></button>`
          : ''}
        <button type="button" class="tr-inst-reset" onclick="trResetMeasInstrument('${iid}')" title="Clear the override and go back to inheriting${d.name ? ` (“${esc(d.name)}” from the Test Method)` : ''}" style="display:${(row.instrument||'').trim() ? 'inline-flex' : 'none'};background:none;border:1px solid transparent;border-radius:5px;cursor:pointer;color:var(--text-muted);font-size:13px;line-height:1;padding:0;height:26px;width:22px;flex:0 0 auto;align-items:center;justify-content:center">↺</button>
      </div>`;
    })()}</td>
    <td style="padding:4px 2px;text-align:center;vertical-align:top"><button type="button" class="tr-notes-toggle" onclick="trToggleMeasExpand(${i})" title="${esc(_toggleTitle)}" style="background:${_trMeasExpanded.has(i) ? 'color-mix(in srgb, var(--primary) 12%, transparent)' : 'none'};border:1px solid transparent;border-radius:7px;cursor:pointer;color:${_toggleFilled ? 'var(--primary)' : 'var(--text-muted)'};font-size:14px;line-height:1;padding:0;height:26px;width:26px;display:inline-flex;align-items:center;justify-content:center">${_toggleFilled ? '✎' : '+'}</button></td>
    <td style="padding:4px 3px;vertical-align:top"><div style="display:flex;gap:1px;align-items:center;justify-content:center">
      ${!isComplex ? `<button type="button" onclick="trAddReplicateRow(this)" title="Add a replicate — a new row with the same parameter (empty value) for a repeat reading, e.g. pH ×3. Replicates roll up to mean ± SD in the report." style="background:none;border:1px solid transparent;border-radius:7px;cursor:pointer;color:var(--text-muted);font-size:14px;line-height:1;padding:0;height:26px;width:26px;display:inline-flex;align-items:center;justify-content:center">⧉</button>` : ''}
      <button type="button" onclick="trRemoveMeasRow(this)" title="Remove this measurement row" style="background:none;border:1px solid transparent;border-radius:7px;cursor:pointer;color:var(--danger);font-size:13px;line-height:1;padding:0;height:26px;width:26px;display:inline-flex;align-items:center;justify-content:center"><span class="fl-cross" aria-hidden="true"></span></button>
    </div></td>
  </tr>${subRow}`;
}

// Toggle the inline editor sub-row visibility for a time_series /
// distribution measurement. Refreshes only the affected main row so the
// rest of the modal state (other rows, focus, scroll) is preserved.
// Notes moved into the sub-row, which is a SIBLING of the main <tr> — so
// tr.querySelector('.tr-notes') no longer finds it. Every reader must go through
// here or notes are silently dropped on save.
// Another instrument the same reading took: a balance beside the oven of a solids test (24 Dec). Chips from the
// Equipment library, as on a batch; saved as m.alsoUsed [{ name, equipmentId }].
function _trAlsoUsedHtml(row, i) {
  if (typeof eqOpenPicker !== 'function' || typeof _stepEquipmentChipHtml !== 'function') return '';
  return `<div class="tr-d-also"><span>Also used</span><div id="tr-also-${i}" class="tr-also-chips">${((row && row.alsoUsed) || []).map(x => _stepEquipmentChipHtml(x.name, x.equipmentId)).join('')}</div>
    <button type="button" class="eq-pick-trigger btn btn-secondary btn-sm" onclick="eqOpenPicker(this,'tr-also-${i}',_stepEquipmentChipHtml)">Add</button></div>`;
}
function _trAlsoUsed(tr) {
  return tr && typeof _readEquipmentChips === 'function' ? _readEquipmentChips('tr-also-' + tr.dataset.rowIdx) : [];
}
function _trNotesEl(tr) {
  if (!tr) return null;
  return tr.querySelector('.tr-notes')
      || document.querySelector(`#tr-meas-body tr[data-sub-for="${tr.dataset.rowIdx}"] .tr-notes`);
}

// ── Structured run conditions on a measurement (Slice B) ─────────────────────
// One labelled input per condition the row's Test Method declares. Prefilled
// from the row's stored value, else the method's default (so the common case is
// zero typing). Class `.tr-cond` + data-cond-key drives the save reader.
function _trConditionInputHtml(c, row) {
  const stored = (row && row.conditions && row.conditions[c.key] != null) ? String(row.conditions[c.key]) : '';
  const val = stored !== '' ? stored : (c.default != null ? String(c.default) : '');
  const unit = c.unit ? ` <span style="color:var(--text-muted);font-weight:400">(${esc(c.unit)})</span>` : '';
  const box = 'padding:6px 9px;border:1px solid var(--border);border-radius:6px;font-size:13px;box-sizing:border-box';
  let control;
  if (c.type === 'choice' && Array.isArray(c.options) && c.options.length) {
    control = `<select class="tr-cond" data-cond-key="${esc(c.key)}" style="${box};min-width:150px">
        <option value="">—</option>
        ${c.options.map(o => `<option value="${esc(o)}"${o === val ? ' selected' : ''}>${esc(o)}</option>`).join('')}
      </select>`;
  } else {
    const t = c.type === 'number' ? 'number' : 'text';
    const vl = t === 'text' ? _trCondValuesList(c.key) : { attr: '', html: '' };
    control = `<input class="tr-cond" data-cond-key="${esc(c.key)}" type="${t}"${vl.attr}${t === 'number' ? ' step="any"' : ''} value="${esc(val)}" placeholder="${c.default != null ? esc(String(c.default)) : ''}" style="${box};width:140px" />${vl.html}`;
  }
  return `<label class="tr-cond-lbl">
      <span>${esc(c.label || c.key)}${unit}</span>${control}
    </label>`;
}

// The inner HTML of a row's conditions block — empty string when the row's
// method declares none (so a re-sync can blank it out).
function _trConditionsInnerHtml(row) {
  let conds = _trCondDefs(row);
  // A key the PANEL declares is owned by the report-level field: offering it
  // here too would be the duplication the panel level exists to remove, and the
  // row copy would shadow it (measured — editing the report's Storage moved
  // only the one row that had no method declaration, leaving seven at the old
  // value). Declared in both places, the panel wins for this report.
  const _pk = new Set(_trPanelCondKeys().map(k => String(k).toLowerCase()));
  if (_pk.size) conds = conds.filter(c => c && !_pk.has(String(c.key).toLowerCase()));
  // Conditions the row carries that no method or panel declares (a stability pull copied from T₀ keeps "Storage 40 °C"):
  // shown as plain fields so the person sees what the reading will save with, and can change or clear it (dogfooding
  // 3 Dec: the Storage rode along unseen). Save reads them like any other condition field.
  const _have = new Set(conds.map(c => String(c && c.key).toLowerCase()));
  Object.keys((row && row.conditions) || {}).forEach(k => {
    const lk = String(k).toLowerCase();
    if (_have.has(lk) || _pk.has(lk) || row.conditions[k] == null || row.conditions[k] === '') return;
    _have.add(lk);
    conds = conds.concat([{ key: k, type: 'text', _carried: true }]);
  });
  if (!conds.length) return '';
  return conds.map(c => _trConditionInputHtml(c, row)).join('');
}

// Rebuild a row's conditions block from its CURRENT method (called when the
// parameter/method changes via autofill, since the row isn't re-rendered then).
function _trSyncRowConditions(tr) {
  if (!tr) return;
  const sub = document.querySelector(`#tr-meas-body tr[data-sub-for="${tr.dataset.rowIdx}"]`);
  const block = sub?.querySelector('.tr-cond-block');
  if (!block) return;
  const rowLike = { parameter: tr.querySelector('.tr-param')?.value || '', parameterId: tr.dataset.paramId || '' };
  block.innerHTML = _trConditionsInnerHtml(rowLike);
  // Light up the note toggle so newly-applicable conditions are discoverable.
  if (block.querySelector('.tr-cond')) {
    const nb = tr.querySelector('.tr-notes-toggle');
    if (nb) { nb.style.color = 'var(--primary)'; if (nb.textContent.trim() === '+') nb.textContent = '✎'; }
    // And open them when one is still unpicked (56w).
    const i = parseInt(tr.dataset.rowIdx, 10);
    if (_trCondHtmlHasGap(block) && !_trMeasExpanded.has(i)) trToggleMeasExpand(i, { noFocus: true });
  }
}

// True when a conditions block (markup or element) has a condition with no value.
function _trCondHtmlHasGap(src) {
  let el = src;
  if (typeof src === 'string') { el = document.createElement('div'); el.innerHTML = src; }
  return [...el.querySelectorAll('.tr-cond')].some(c => !String(c.value || '').trim());
}

// Save stops once when a reading has a value but a declared run condition left blank (56w): the rows
// open, the blanks are outlined, and a second Save goes through as is.
let _trCondNudged = false;
function _trCondGapStop() {
  if (_trCondNudged) return false;
  const gaps = [];
  document.querySelectorAll('#tr-meas-body tr[data-row-idx]').forEach(tr => {
    const sub = document.querySelector(`#tr-meas-body tr[data-sub-for="${tr.dataset.rowIdx}"]`);
    const blank = sub ? [...sub.querySelectorAll('.tr-cond-block .tr-cond')].filter(c => !String(c.value || '').trim()) : [];
    if (!blank.length) return;
    const hasValue = [...tr.querySelectorAll('.tr-val'), ...sub.querySelectorAll('.tr-val')].some(v => String(v.value || '').trim());
    if (hasValue) gaps.push({ tr, sub, blank });
  });
  if (!gaps.length) return false;
  _trCondNudged = true;
  gaps.forEach(g => {
    const i = parseInt(g.tr.dataset.rowIdx, 10);
    if (!_trMeasExpanded.has(i)) trToggleMeasExpand(i, { noFocus: true });
    g.blank.forEach(c => { c.style.borderColor = 'var(--warning, #d97706)'; c.style.boxShadow = '0 0 0 2px rgba(217,119,6,.18)'; c.addEventListener('change', () => { c.style.borderColor = ''; c.style.boxShadow = ''; }, { once: true }); });
  });
  const first = gaps[0].blank[0];
  first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(() => first.focus(), 0);
  const label = (first.closest('label')?.querySelector('span')?.textContent || 'a condition').trim();
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.59d9ceeb7a", { defaultValue: "{{p0}} reading{{p1}} without {{p2}}. Pick it, or Save again to skip.", p0: gaps.length, p1: gaps.length === 1 ? '' : 's', p2: label }) : (`${gaps.length} reading${gaps.length === 1 ? '' : 's'} without ${label}. Pick it, or Save again to skip.`)));
  return true;
}

function trToggleMeasExpand(i, opts) {
  if (_trMeasExpanded.has(i)) _trMeasExpanded.delete(i);
  else _trMeasExpanded.add(i);
  const sub = document.querySelector(`#tr-meas-body tr[data-sub-for="${i}"]`);
  if (sub) sub.style.display = _trMeasExpanded.has(i) ? 'table-row' : 'none';
  // On open, run the spec check against the (now-visible) complex-type textarea
  // so a reopened failing series/distribution shows its red/green border
  // immediately, rather than only after the next keystroke.
  if (sub && _trMeasExpanded.has(i)) {
    const cta = sub.querySelector('textarea.tr-points, textarea.tr-bins');
    if (cta && typeof trValidateRowValue === 'function') trValidateRowValue(cta);
  }
  // Update the chip label/icon on the main row
  const main = document.querySelector(`#tr-meas-body tr[data-row-idx="${i}"]`);
  if (main) main.classList.toggle('tr-open', _trMeasExpanded.has(i));   // no line between it and its details
  const btn = main?.querySelector('td:nth-child(3) > button');
  if (btn) {
    const arrow = btn.querySelector('span:last-child');
    if (arrow) arrow.innerHTML = (_trMeasExpanded.has(i) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.b170c53b56", { defaultValue: "<span class=\"fl-tri fl-tri-up\"></span> Hide" }) : ('<span class="fl-tri fl-tri-up"></span> Hide')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.bdb276743b", { defaultValue: "<span class=\"fl-tri fl-tri-down\"></span> Edit" }) : ('<span class="fl-tri fl-tri-down"></span> Edit')));
  }
  // The note toggle opens the same sub-row — show it as pressed while open.
  const nb = main?.querySelector('.tr-notes-toggle');
  if (nb) {
    const open = _trMeasExpanded.has(i);
    nb.style.background = open ? 'color-mix(in srgb, var(--primary) 12%, transparent)' : 'none';
    if (open && !(opts && opts.noFocus)) { const ta = document.querySelector(`#tr-meas-body tr[data-sub-for="${i}"] .tr-notes`); if (ta) setTimeout(() => ta.focus(), 0); }
  }
}

// Lookup helper: given a stored scale array, find the matching preset
// key (so editing a record loads the right preset in the dropdown).
function _findScaleKeyByValues(values) {
  if (!Array.isArray(values)) return '';
  const target = values.join('|');
  for (const [k, v] of Object.entries(TEST_ORDINAL_SCALES)) {
    if (v.values.join('|') === target) return k;
  }
  return '';
}

// ---- Keyboard navigation across measurement rows -------------------
// Excel-ish data entry:
//   Enter           → focus same column in next row; if on last row,
//                     append a new row first then focus it
//   Shift+Enter     → focus same column in previous row
//   Tab on .tr-notes of LAST row → append a new row + focus its
//                     parameter input (skips the ✕ button so you can
//                     keep typing without leaving the keyboard)
//
// Attached once per editor open via event delegation on tbody, so the
// listener auto-cleans when the modal closes (DOM goes away).
// Skips complex types' inline textareas (time_series / distribution)
// — those use multi-line text and need Enter for newlines.
function _trMeasKeydown(e) {
  const input = e.target;
  // Inputs participate fully (Enter = next row, Tab on last = append).
  // Textareas participate ONLY for the last-row Tab handler (Enter must
  // stay as newline-insert for multi-line notes). Skip everything else
  // (selects don't need keyboard nav; complex-type textareas in sub-rows
  // are explicitly excluded by the data-row-idx check below).
  const isInput = input instanceof HTMLInputElement;
  const isTextarea = input instanceof HTMLTextAreaElement;
  if (!isInput && !isTextarea) return;
  // Only the row-level inputs (tr-*) participate
  const cls = [...input.classList].find(c => c.startsWith('tr-'));
  if (!cls) return;
  // For textareas (only tr-notes today), only handle the last-row Tab
  // case below; skip the Enter-navigation handler so newlines work.
  if (isTextarea && e.key !== 'Tab') return;
  const tr = input.closest('tr[data-row-idx]');
  if (!tr) return;
  const tbody = document.getElementById('tr-meas-body');
  if (!tbody) return;
  const allMainRows = [...tbody.querySelectorAll('tr[data-row-idx]')];
  const idx = allMainRows.indexOf(tr);

  if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    let targetTr;
    if (e.shiftKey) {
      targetTr = allMainRows[idx - 1];
    } else {
      targetTr = allMainRows[idx + 1];
      if (!targetTr) {
        trAddMeasRow();
        const refreshed = [...tbody.querySelectorAll('tr[data-row-idx]')];
        targetTr = refreshed[refreshed.length - 1];
      }
    }
    if (targetTr) {
      const t = targetTr.querySelector('.' + cls);
      if (t) { t.focus(); if (t.select) t.select(); }
    }
    return;
  }

  // Notes moved into the (collapsed) sub-row, so it can no longer be the field
  // you Tab out of — Instrument is now the last text input in a main row.
  if (e.key === 'Tab' && !e.shiftKey && (cls === 'tr-inst-row' || cls === 'tr-notes')) {
    // Tab past the ✕ button on the LAST row → append + focus next param
    if (idx === allMainRows.length - 1) {
      e.preventDefault();
      trAddMeasRow();
      const refreshed = [...tbody.querySelectorAll('tr[data-row-idx]')];
      const newTr = refreshed[refreshed.length - 1];
      const p = newTr?.querySelector('.tr-param');
      if (p) p.focus();
    }
  }
}

// Editing the Spec cell itself used to leave the value cell's pass/fail
// border showing the OLD spec's verdict until the value was also touched
// (or the row saved) — the acceptance criteria you just typed had no visual
// effect yet. trValidateRowValue always re-reads .tr-spec fresh regardless of
// which input triggered it, so this only needs to fire it at the right
// value cell: the main row's .tr-val for scalar/ordinal/categorical, or the
// linked sub-row's (time_series/distribution have no .tr-val in the main row).
function trOnSpecInput(specInput) {
  const tr = specInput.closest('tr');
  if (!tr) return;
  const own = tr.querySelector('.tr-val');
  if (own) { trValidateRowValue(own); return; }
  const sub = document.querySelector(`#tr-meas-body tr[data-sub-for="${tr.dataset.rowIdx}"] .tr-val`);
  if (sub) trValidateRowValue(sub);
}

// Judge every row that already holds a value (build 33a). The pass/fail and
// outlier marks only ran on typing, so an existing report opened for edit (or
// a new one pre-filled from an earlier test) showed out-of-spec values
// unmarked: Contrast ratio 0.949 against >=0.95 looked fine.
function _trValidateAllRows(scope) {
  const body = document.getElementById('tr-meas-body');
  if (!body || typeof trValidateRowValue !== 'function') return;
  const rows = scope ? [scope] : [...body.querySelectorAll('tr[data-row-idx]')];
  rows.forEach(tr => {
    const el = tr.querySelector('.tr-val') || body.querySelector(`tr[data-sub-for="${tr.dataset.rowIdx}"] .tr-val`);
    if (el && String(el.value || '').trim() !== '') trValidateRowValue(el);
  });
}

// Phase F — out-of-spec validation at measurement-entry time.
// Fires on input/blur of a value cell in the measurement editor. Parses
// the row's spec text via _parseSpec and runs _evalPassFail synthetically
// so the user sees pass/fail feedback BEFORE saving the form. Visual:
// green border + ✓ title for pass, red border + ✕ title for fail, no
// change when the row has no spec (just normal text entry).
// A reading with nothing entered: no value, no curve points, no bins (the
// same rule as Test Analytics' _taBlankReading).
function _trBlankMeas(m) {
  if (!m) return true;
  const type = (typeof flMeasType === 'function') ? flMeasType(m) : (m.type || 'scalar');
  if (type === 'time_series') return !(Array.isArray(m.points) && m.points.length);
  if (type === 'distribution') return !(Array.isArray(m.bins) && m.bins.length);
  return String(m.value == null ? '' : m.value).trim() === '';
}
// Named readings left blank, each name once, in report order.
function _trBlankNames(measurements) {
  const out = [];
  (measurements || []).forEach(m => {
    const n = String((m && m.parameter) || '').trim();
    if (n && _trBlankMeas(m) && !out.includes(n)) out.push(n);
  });
  return out;
}
// "Saved · 1 left blank: Sensory (vanilla)"; past three names, "+2".
function _trBlankToastText(names, n) {   // n: blank rows, when a name has several
  const shown = names.slice(0, 3).join(', ');
  const more = names.length > 3 ? ` +${names.length - 3}` : '';
  return `Saved · ${n || names.length} left blank: ${shown}${more}`;
}
// Dashed border on a value box still empty (scalar, text, ranked scale).
function _trMarkBlank(input) {
  if (!input || !input.classList || !input.classList.contains('tr-val')) return;
  if (input.tagName === 'TEXTAREA') return;
  input.classList.toggle('tr-val-blank', String(input.value || '').trim() === '');
}
// A text reading judged against a list ("=Conforms | Pass"): the empty field says what passes (stability sim, 20 Nov:
// "Clear" was typed into Appearance three times and counted as three failures). '' when the spec is not such a list.
// The list may sit on the row, the panel, or the test method (the Appearance row above showed no spec of its own and
// was judged by its method's), so the row's resolved spec is read when its own text has none.
function _trCatAccepts(specRaw, row) {
  let list = '';
  const m = /^=\s*(.+)$/.exec(String(specRaw || '').trim());
  if (m) list = m[1];
  else if (row && typeof _resolveSpec === 'function') {
    try {
      const tid = (typeof document !== 'undefined' && document.getElementById('tr-tmpl-sel') || {}).value || '';
      const c = _resolveSpec(row, tid).spec;
      if (c && c.requiredValue) list = Array.isArray(c.requiredValue) ? c.requiredValue.join('|') : String(c.requiredValue);
    } catch (_) {}
  }
  const vals = list.split('|').map(v => v.trim()).filter(Boolean);
  return vals.length ? 'Passes: ' + vals.join(' or ') : '';
}
function trValidateRowValue(input) {
  _trMarkBlank(input);
  let tr = input.closest('tr');
  if (!tr) return;
  // Complex types (time_series / distribution) enter their value in a textarea
  // that lives in the SUB-row; the type / spec / param controls live in the
  // linked MAIN row (data-row-idx === this sub-row's data-sub-for). Resolve to
  // the main row so type + spec read correctly — otherwise they'd come back
  // empty and the check would silently degrade to a spec-less scalar.
  if (tr.hasAttribute('data-sub-for')) {
    const mainIdx = tr.getAttribute('data-sub-for');
    tr = document.querySelector(`#tr-meas-body tr[data-row-idx="${mainIdx}"]`) || tr;
  }
  const type     = tr.querySelector('.tr-type')?.value || 'scalar';
  const specRaw  = tr.querySelector('.tr-spec')?.value?.trim() || '';
  const scaleKey = tr.querySelector('.tr-scale')?.value || (type === 'ordinal' ? 'pencil-hardness' : '');
  const scale    = scaleKey ? TEST_ORDINAL_SCALES[scaleKey]?.values || null : null;
  const paramName = (tr.querySelector('.tr-param')?.value || '').trim();

  // Run the spec check first; outlier check runs in parallel and may
  // overlay an additional warning (box-shadow) without overriding the
  // pass/fail border color. Outliers don't change pf state — they're
  // an independent dimension of "is this value suspicious".
  const reset = () => {
    input.style.borderColor = 'var(--border)';
    input.style.background  = '';
    input.style.boxShadow   = '';
    input.removeAttribute('data-pf');
    input.removeAttribute('data-outlier');
    input.title = '';
  };

  // Compute spec pass/fail (existing behavior). r is 'pass'|'fail'|'no-criteria'.
  let r = 'no-criteria';
  if (specRaw) {
    const parsed = (typeof _parseSpec === 'function') ? _parseSpec(specRaw, type, scale) : null;
    if (parsed) {
      const synth = { parameter: paramName, type, value: type === 'scalar' && typeof flNumText === 'function' ? flNumText(input.value) : input.value, scale, acceptanceCriteria: parsed };
      // Complex types are judged on their parsed points/bins, not the raw text,
      // so hand _evalPassFail the same shape it reads at save time (a curve's
      // final value, a distribution's named statistic). Empty/unparseable → 'untested'.
      if (type === 'time_series' && typeof _parseTimeSeriesText === 'function') synth.points = _parseTimeSeriesText(input.value);
      else if (type === 'distribution' && typeof _parseDistributionText === 'function') synth.bins = _parseDistributionText(input.value);
      r = (typeof _evalPassFail === 'function') ? _evalPassFail(synth) : 'no-criteria';
    }
  } else if (type === 'categorical' && typeof _evalPassFail === 'function') {
    r = _evalPassFail({ parameter: paramName, type, value: input.value });   // a typed Pass / Fail judges itself (24b)
  }

  // Compute outlier (only meaningful for scalar/time_series/distribution
  // numeric values — same types that have a parseable spec). Categorical
  // or ordinal values aren't compared statistically.
  let outlier = null;
  // Outlier detection compares ONE numeric reading against this parameter's
  // history — meaningful only for scalar. A time_series / distribution value is
  // a whole textarea of points/bins; parseFloat-ing that text would compare a
  // meaningless number, so those types skip the statistical check.
  const isNumericType = (type === 'scalar');
  const formulationId = (_trSampleId && db.samples)
    ? db.samples.find(s => s.id === _trSampleId)?.formulationId
    : null;
  if (isNumericType && paramName && formulationId) {
    // This row's run condition — the panel-wide field plus the row's own
    // inputs, as the save reads them — so the reading is compared with its
    // own condition's history (13q).
    const rowConds = Object.assign({}, (typeof _trReadPanelConds === 'function') ? _trReadPanelConds() : {});
    const condSub = tr && tr.dataset ? document.querySelector(`#tr-meas-body tr[data-sub-for="${tr.dataset.rowIdx}"]`) : null;
    if (condSub) condSub.querySelectorAll('.tr-cond').forEach(el => { const k = el.dataset.condKey, v = (el.value || '').trim(); if (k && v !== '') rowConds[k] = v; });
    const condKey = (typeof _resultCondKey === 'function') ? _resultCondKey({ conditions: rowConds }) : null;
    outlier = _checkOutlier(input.value, paramName, formulationId, _trEditingTestId, condKey);
  }

  // Reset before applying new state, so the cell never carries stale
  // styling between checks.
  input.style.boxShadow = '';
  input.removeAttribute('data-outlier');

  // Apply spec result styling
  const titleParts = [];
  if (r === 'pass') {
    input.style.borderColor = '#16a34a';
    input.style.background  = 'var(--dk-green-bg, #f0fdf4)';
    input.setAttribute('data-pf', 'pass');
    titleParts.push(`✓ Within spec (${specRaw})`);
  } else if (r === 'fail') {
    input.style.borderColor = '#dc2626';
    input.style.background  = 'var(--dk-red-bg, #fef2f2)';
    input.setAttribute('data-pf', 'fail');
    titleParts.push(`✕ Out of spec (${specRaw})`);
  } else {
    // no-criteria / untested / no-spec → clear any stale pass-fail styling
    // (e.g. a value edited from in-spec to blank, or a complex textarea that
    // no longer parses) so a green/red border can't linger from a prior check.
    input.style.borderColor = 'var(--border)';
    input.style.background  = '';
    input.removeAttribute('data-pf');
  }

  // Overlay the outlier warning. Amber ring AROUND the existing border
  // (box-shadow with spread) so it's distinct from pass/fail color.
  // Visible whether the spec said pass / fail / no-spec.
  if (outlier && outlier.isOutlier) {
    input.style.boxShadow = '0 0 0 2px #fde68a';
    input.setAttribute('data-outlier', 'true');
    const sign = outlier.value > outlier.high ? 'above' : 'below';
    const distSigma = Math.abs((outlier.value - outlier.mean) / outlier.sigma);
    const fmt = (typeof _fmtPerfValue === 'function') ? _fmtPerfValue : (x => String(Math.round(x * 100) / 100));
    titleParts.push(`⚠ Outlier (${distSigma.toFixed(1)}σ ${sign} mean) — μ=${fmt(outlier.mean)} ± σ=${fmt(outlier.sigma)} across N=${outlier.n} prior reading${outlier.n===1?'':'s'} of this parameter on this formula. Double-check for transcription error / calibration drift.`);
  }

  input.title = titleParts.join('\n');
  if (titleParts.length === 0) {
    input.title = '';
  }
}

function trAddMeasRow() {
  const tbody = document.getElementById('tr-meas-body');
  const existing = tbody.querySelectorAll('tr[data-row-idx]');
  // Pick a fresh, unused index so toggle state from removed rows can't collide.
  let nextIdx = 0;
  existing.forEach(el => { const n = parseInt(el.dataset.rowIdx, 10); if (n >= nextIdx) nextIdx = n + 1; });
  tbody.insertAdjacentHTML('beforeend', trMeasRowHtml({ parameter:'', type:'scalar', value:'', unit:'', method:'', notes:'' }, nextIdx));
  // Move focus to the new row's Parameter field so the user can type straight
  // away (and it scrolls into view — the button sits below a long table).
  const paramEl = tbody.querySelector(`tr[data-row-idx="${nextIdx}"] .tr-param`);
  if (paramEl) setTimeout(() => paramEl.focus(), 0);
}

// Stable replicate grouping — reorder a measurement list so rows sharing the
// same parameter + method + unit sit next to each other, WITHOUT disturbing the
// order in which distinct parameters first appear. E.g. [pH, Visc, pH, Color, pH]
// → [pH, pH, pH, Visc, Color]. A no-op when every parameter is unique. Applied on
// save so the report + a reopened editor show repeat readings side by side.
function _groupReplicatesStable(measurements) {
  const order = [];
  const groups = new Map();
  (measurements || []).forEach(m => {
    const key = `${(m.parameter || '').trim().toLowerCase()}|${(m.method || '').trim().toLowerCase()}|${(m.unit || '').trim().toLowerCase()}`;
    if (!groups.has(key)) { groups.set(key, []); order.push(key); }
    groups.get(key).push(m);
  });
  const out = [];
  order.forEach(k => groups.get(k).forEach(m => out.push(m)));
  return out;
}

// Add a REPLICATE of a measurement row: a new row directly beneath the source
// carrying the SAME parameter / type / scale / unit / spec / method / instrument
// but an EMPTY value — so recording repeat readings (e.g. pH ×3) is one click
// instead of retyping the parameter each time. Replicates group by
// parameter+method+unit into the report's "Replicate statistics" (mean ± SD)
// and satisfy a Test Method's minReps completeness check. Not offered for
// complex types (time_series / distribution), whose value is a multi-point
// textarea, so those rows don't render the button.
function trAddReplicateRow(btn) {
  const newTr = _trInsertReplicate(btn.closest('tr[data-row-idx]'), '');
  const valEl = newTr?.querySelector('.tr-val');
  if (valEl) setTimeout(() => valEl.focus(), 0);
}
// "8.9, 9.4, 9.1" in a number's value box becomes one row per reading (24 Dec: it saved, and only 8.9 was analyzed).
function trSplitReadings(inp) {
  const tr = inp && inp.closest && inp.closest('tr[data-row-idx]');
  if (!tr || (tr.querySelector('.tr-type')?.value || 'scalar') !== 'scalar') return;
  const vals = flSplitReadings(inp.value);
  if (!vals) return;
  inp.value = vals[0];
  _trMarkBlank(inp);
  let at = tr;
  vals.slice(1).forEach(v => { at = _trInsertReplicate(at, v) || at; });
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.d6ca9279b2", { defaultValue: "{{p0}} readings, one row each.", p0: vals.length }) : (`${vals.length} readings, one row each.`)), 'info');
}
// Words in a Number row ("separated", "gelled") are a text result (24 Dec: one saved as a number, and no analysis showed it).
function _trIsText(v) {
  const t = String(v == null ? '' : v).trim();
  return !!t && /\p{L}/u.test(t) && !(typeof _CSV_NULL_RX !== 'undefined' && _CSV_NULL_RX.test(t)) && Number.isNaN(parseFloat(t.replace(/^[<>≤≥~≈=±\s]+/, '').replace(',', '.')));
}
// Turns that row to Text, its value kept. Returns the redrawn row, or null when it stays a number.
function trTextValue(inp, ev) {
  const tr = inp && inp.closest && inp.closest('tr[data-row-idx]'), sel = tr && tr.querySelector('.tr-type');
  if (!sel || sel.value !== 'scalar' || !_trIsText(inp.value)) return null;
  const v = inp.value.trim(), idx = tr.dataset.rowIdx, to = ev && ev.relatedTarget, cls = to && tr.contains(to) ? String(to.className).split(' ')[0] : '';
  sel.value = 'categorical';
  trChangeMeasType(tr);
  const nt = document.querySelector(`#tr-meas-body tr[data-row-idx="${idx}"]`), box = nt && nt.querySelector('.tr-val');
  if (box) { box.value = v; _trMarkBlank(box); }
  if (cls && nt) { const f = nt.querySelector('.' + cls); (f && !f.disabled ? f : nt.querySelector('.tr-spec'))?.focus(); }
  if (typeof toast === 'function' && ev) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.ed52c62ef0", { defaultValue: "\"{{p0}}\" is words, so this row is now a Text result.", p0: v }) : (`"${v}" is words, so this row is now a Text result.`)), 'info');
  return nt;
}
// "Viscosity (cP)" → { name: 'Viscosity', unit: 'cP' }. Only a bracket that is a unit: "Foam (0 min)" keeps its name.
const _TR_UNIT_RE = /^(?:Shore ?[ABD]|Hegman|Gardner|NTU|°?Bx|Brix|wt ?%|vol ?%|%(?: ?\w\/\w)?|[cm]?Pa(?:[·.* ]?s)?|[kMG]Pa|c?P|cSt|mm2\/s|psi|bar|N|kN|mN\/m|dyn(?:es?)?\/cm|N\/mm2?|°? ?[CFK]|g|mg|kg|µg|ug|g\/(?:m?l|cm3|cm³|l|m2|m²)|kg\/(?:l|m3|m³)|mg\/(?:kg|l|g|ml)|ppm|ppb|[µumn]m|cm|m|mm|mils?|ml|l|s|secs?|seconds|min|mins|minutes|h|hrs?|hours|days?|GU|NTU|[mµu]?S\/cm|mV|cfu\/g|KU|rpm|meq\/kg|mg KOH\/g|J\/g|IU\/g)$/i;
function _trNameUnit(name) {
  const m = /^(.*\S)\s*[([]\s*([^()[\]]+?)\s*[)\]]\s*$/.exec(String(name || ''));
  return m && _TR_UNIT_RE.test(m[2]) ? { name: m[1], unit: m[2] } : { name: String(name || '').trim(), unit: '' };
}
// Another reading of a row: same parameter, unit, spec, method, instrument and run conditions, right after it.
function _trInsertReplicate(srcTr, value) {
  const tbody = document.getElementById('tr-meas-body');
  if (!tbody || !srcTr) return null;
  const type = srcTr.querySelector('.tr-type')?.value || 'scalar';
  if (type === 'time_series' || type === 'distribution') return null;
  const instEl = srcTr.querySelector('.tr-inst-row');
  const data = {
    parameter:   srcTr.querySelector('.tr-param')?.value?.trim() || '',
    type,
    value:       value || '',
    unit:        srcTr.querySelector('.tr-unit')?.value?.trim() || '',
    specRaw:     srcTr.querySelector('.tr-spec')?.value?.trim() || '',
    method:      srcTr.querySelector('.tr-method')?.value?.trim() || '',
    instrument:  instEl?.value?.trim() || '',
    equipmentId: instEl?.dataset.equipmentId || '',
    alsoUsed:    _trAlsoUsed(srcTr),
    parameterId: srcTr.dataset.paramId || '',
    scaleKey:    srcTr.querySelector('.tr-scale')?.value || '',
  };
  // Fresh, unused index (mirrors trAddMeasRow).
  let nextIdx = 0;
  tbody.querySelectorAll('tr[data-row-idx]').forEach(el => { const n = parseInt(el.dataset.rowIdx, 10); if (n >= nextIdx) nextIdx = n + 1; });
  // Insert directly AFTER the source row — and its sub-row, if one exists — so
  // replicates stay visually grouped with their sibling.
  const srcSub = tbody.querySelector(`tr[data-sub-for="${srcTr.dataset.rowIdx}"]`);
  (srcSub || srcTr).insertAdjacentHTML('afterend', trMeasRowHtml(data, nextIdx));
  const newTr = tbody.querySelector(`tr[data-row-idx="${nextIdx}"]`);
  const newSub = tbody.querySelector(`tr[data-sub-for="${nextIdx}"]`);
  if (srcSub && newSub) srcSub.querySelectorAll('.tr-cond').forEach(c => {
    const to = [...newSub.querySelectorAll('.tr-cond')].find(x => x.dataset.condKey === c.dataset.condKey);
    if (to && c.value) to.value = c.value;
  });
  if (newTr) _trValidateAllRows(newTr);
  return newTr;
}

// Same as trAddMeasRow but takes pre-filled data (used by the bulk-paste
// drawer to append parsed rows in one shot). After insert, runs the
// parameter-history autofill so that fields the paste didn't supply
// (unit / method / spec) inherit from the most recent prior test where
// that parameter appeared — same recall behavior single-row entry gets.
function _trAppendMeasRowWithData(data) {
  const tbody = document.getElementById('tr-meas-body');
  const existing = tbody.querySelectorAll('tr[data-row-idx]');
  let nextIdx = 0;
  existing.forEach(el => { const n = parseInt(el.dataset.rowIdx, 10); if (n >= nextIdx) nextIdx = n + 1; });
  tbody.insertAdjacentHTML('beforeend', trMeasRowHtml({
    parameter: data.parameter || '',
    type: data.type || 'scalar',
    value: data.value || '',
    unit: data.unit || '',
    specRaw: data.spec || '',
    method: data.method || '',
    notes: data.notes || '',
    instrument: data.instrument || '',
  }, nextIdx));
  // Recall-from-history pass on the just-inserted row.
  const newTr = tbody.querySelector(`tr[data-row-idx="${nextIdx}"]`);
  const paramInput = newTr?.querySelector('.tr-param');
  if (paramInput && paramInput.value && typeof _trParamAutofill === 'function') {
    _trParamAutofill(paramInput);
  }
}

// Show / hide the bulk-paste drawer. Focus the textarea when opening
// so the user can start pasting immediately (Ctrl-V then Import).
function trTogglePaste() {
  const drawer = document.getElementById('tr-paste-drawer');
  if (!drawer) return;
  const showing = drawer.style.display !== 'none';
  drawer.style.display = showing ? 'none' : '';
  if (!showing) {
    requestAnimationFrame(() => {
      const ta = document.getElementById('tr-paste-input');
      // preventScroll: focus alone would yank the modal to the textarea and
      // hide the drawer heading; we do the scroll deliberately just below.
      if (ta) { ta.value = ''; ta.focus({ preventScroll: true }); }
      // Nothing to match on an empty report (dogfood 15 Dec: every row said "No match" until Append was found): this
      // paste appends. The saved choice is kept for the next report that has rows.
      const named = [...document.querySelectorAll('#tr-meas-body tr[data-row-idx] .tr-param')].some(el => (el.value || '').trim());
      const radio = document.querySelector(`input[name="tr-paste-mode"][value="${named ? _trPastePrefs.mode : 'append'}"]`);
      if (radio) radio.checked = true;
      _trPastePreviewCache = null;
      _trPasteResetFormatState(); // clear column override / recognition from a prior open
      _trPasteRefreshPreview(); // paints the "Paste something above…" empty state
      // Frame the whole drawer at the top of the modal viewport so the paste
      // box, the auto-detected Columns row, and the row-by-row preview are all
      // visible together — the user shouldn't have to hunt for where matched
      // data shows up.
      drawer.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
}

// ---- Drag-drop file support for the paste drawer -------------------
// Accepts a single CSV / TSV / TXT (or any text/* MIME) file, reads
// it as UTF-8, drops the contents into the textarea, and runs the
// usual preview pipeline. Files > 2 MB are rejected to avoid
// freezing the editor; instrument exports almost never approach that.

function _trPasteDragEnter(e) { e.preventDefault(); _trPasteShowDropHint(true); }
function _trPasteDragOver(e)  { e.preventDefault(); e.dataTransfer && (e.dataTransfer.dropEffect = 'copy'); }
function _trPasteDragLeave(e) {
  // Only hide when leaving the textarea itself (dragleave fires for
  // every nested element transition; check relatedTarget).
  if (!e.currentTarget.contains(e.relatedTarget)) _trPasteShowDropHint(false);
}
function _trPasteShowDropHint(on) {
  const h = document.getElementById('tr-paste-drop-hint');
  if (h) h.style.display = on ? 'flex' : 'none';
}
function _trPasteDrop(e) {
  e.preventDefault();
  _trPasteShowDropHint(false);
  const files = e.dataTransfer && e.dataTransfer.files;
  if (!files || !files.length) return;
  _trPasteLoadFile(files[0]);
}

// Shared file → textarea loader. Used by both the drop-on-textarea path
// (_trPasteDrop) and the explicit "Choose file" picker (trPasteChooseFile)
// so size limits, extension sanity-checks, and decoding stay in one place.
// Instrument exports often arrive with application/octet-stream so we don't
// gate on MIME — extension or text-y MIME is enough.
function _trPasteLoadFile(file, _confirmed) {
  if (!file) return;
  const MAX = 2 * 1024 * 1024;
  if (file.size > MAX) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.764fdff035", { defaultValue: "File \"{{p0}}\" is {{p1}} MB — too big for inline paste (max 2 MB). Try opening it in Excel and copy-pasting the rows instead.", p0: file.name, p1: (file.size / 1024 / 1024).toFixed(1) }) : (`File "${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)} MB — too big for inline paste (max 2 MB). Try opening it in Excel and copy-pasting the rows instead.`)));
    return;
  }
  const nameLc = file.name.toLowerCase();
  const looksTexty = file.type.startsWith('text/')
    || /\.(csv|tsv|txt|tab|dat|prn|log)$/.test(nameLc);
  if (!looksTexty && !_confirmed) { confirmDataAction({ title: 'Load non-text file?', message: `"${esc(file.name)}" doesn't look like a text file (${esc(file.type || 'unknown')}). Try loading it anyway?`, confirmLabel: 'Load anyway', onConfirm: () => _trPasteLoadFile(file, true) }); return; }
  const reader = new FileReader();
  reader.onload = () => {
    const text = String(reader.result || '');
    const ta = document.getElementById('tr-paste-input');
    if (ta) {
      ta.value = text;
      _trPasteRefreshPreview();
      ta.focus();
    }
  };
  reader.onerror = () => toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.1195979fb7", { defaultValue: "Couldn't read \"{{p0}}\".", p0: file.name }) : (`Couldn't read "${file.name}".`)));
  reader.readAsText(file, 'utf-8');
}

// "Choose file" button on the paste drawer header. Opens the system file
// picker. Use a fresh, document-rooted input each time (no DOM clutter in
// the modal) and feed the chosen file through the same _trPasteLoadFile
// pipeline the drag-and-drop path uses.
function trPasteChooseFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.csv,.tsv,.txt,.tab,.dat,.prn,.log,text/csv,text/plain,text/tab-separated-values';
  input.style.display = 'none';
  input.onchange = () => {
    const f = input.files && input.files[0];
    _trPasteLoadFile(f);
    input.remove();
  };
  document.body.appendChild(input);
  input.click();
}

// Parse pasted text into rows + a format report.
// Auto-detects:
//   - delimiter: tab (Excel clipboard) > comma > single-column
//   - decimal-comma values (European exports like "1,5") — only when
//     SAFE (no thousands-separator confusion: never when commas
//     could be the column delimiter)
//   - header row: by keyword match (parameter/value/unit/method) or
//     by "all cells non-numeric in row 0 but ≥1 numeric in row 1"
//
// Returns { rows: [{cells:[…]}, …], format: { delimiter, colCount,
//           lineCount, headerLikely, decimalComma, columnMap } }
// columnMap: { parameter, value, unit, spec, method, notes, instrument } →
// column indices (or null if column wasn't detected). Falls back to
// positional defaults when no header.
// Split one line on a delimiter CHAR, honoring simple double-quoted values.
// delim === 'single' → the whole (trimmed) line is one cell.
function _trSplitLine(line, delim) {
  if (delim === 'single') return [line.trim()];
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { q = !q; continue; }
    if (c === delim && !q) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}

function _trParsePastedText(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) {
    return { rows: [], format: { delimiter: 'none', colCount: 0, lineCount: 0, headerLikely: false, decimalComma: false, columnMap: _trDefaultColumnMap() } };
  }

  // Delimiter detection — reuse the ingredient/price importer's frequency-scored
  // sniffer (tab / pipe / semicolon / comma) instead of the old naive
  // "any tab? any comma?" so European semicolon exports and pipe-delimited
  // dumps are handled. _csvSniffDelimiter returns ',' as a fallback even when
  // nothing scores, so treat "chosen char never appears" as single-column.
  const sniff = (typeof _csvSniffDelimiter === 'function') ? _csvSniffDelimiter(text) : ',';
  const useDelim = lines.some(l => l.indexOf(sniff) >= 0) ? sniff : 'single';
  const delimiter = useDelim === '\t' ? 'tab' : useDelim === '|' ? 'pipe'
    : useDelim === ';' ? 'semicolon' : useDelim === ',' ? 'comma' : 'single';
  let rows = lines.map(l => ({ cells: _trSplitLine(l, useDelim) }));
  // Instrument-export preamble auto-skip — Mastersizer, Empower,
  // Chromeleon, etc. all dump 5-25 lines of metadata (run name,
  // operator, density, RI, software version, blank lines) BEFORE the
  // actual data block. Detect and slice them off; the format report
  // exposes the skip count so the user can sanity-check.
  const preambleLines = _trDetectPreambleSkip(rows);
  const preambleRows = preambleLines > 0 ? rows.slice(0, preambleLines) : [];
  if (preambleLines > 0) rows = rows.slice(preambleLines);
  const colCount = Math.max(...rows.map(r => r.cells.length));
  // Cell cleanup: (1) blank out null-like placeholders (N/A, —, #N/A, null…)
  // via the shared _CSV_NULL_RX so they read as empty; (2) normalise decimal
  // commas (11,50 → 11.5) — SAFE for any delimiter EXCEPT comma (where a comma
  // is the column separator, not a decimal point). Semicolon (EU) and pipe
  // exports therefore get their decimal commas fixed, which the old parser
  // missed. Values stay strings (measurements store string values).
  const NULL_RX = (typeof _CSV_NULL_RX !== 'undefined') ? _CSV_NULL_RX : /^$/;
  let decimalComma = false;
  const _decSeen = delimiter !== 'comma' && rows.some(r => r.cells.some(c => /^[-+]?(0|\d+),(\d{1,2}|\d{4,})$/.test(String(c || '').trim())));   // "1,5" somewhere: 1,500 is 1.5 here too
  const cleanCell = (c) => {
    if (NULL_RX.test(c)) return '';
    if (delimiter !== 'comma' && c.includes(',')) { const n = flNumText(c, _decSeen || undefined); if (n !== c) { if (/^[-+]?\d+,\d+$/.test(c) && n.includes('.')) decimalComma = true; return n; } }
    return c;
  };
  rows = rows.map(r => ({ cells: r.cells.map(cleanCell) }));
  // Header detection
  const headerLikely = _trHeaderDetect(rows[0]?.cells || [], rows[1]?.cells || []);
  const columnMap = headerLikely
    ? _trColumnMapFromHeader(rows[0].cells)
    : (_trRepMapNoHeader(rows) || _trDefaultColumnMap());
  return { rows, format: { delimiter, colCount, lineCount: rows.length, headerLikely, decimalComma, columnMap, preambleLines, preambleInstrument: _trInstrumentFromPreamble(preambleRows), preambleConditions: _trConditionsFromPreamble(preambleRows) } };
}

// Find the number of leading rows that look like instrument metadata
// rather than tabular data.
//
// Walk BACKWARD from the last row to find the data block — instrument
// exports always put the data at the bottom, after a preamble of
// run metadata ("Date: …", "Operator: …", "Refractive index: …", etc).
// The data block is the longest contiguous trailing run of same-shape
// rows; anything above it (with a different shape) is preamble to skip.
//
// Why backward instead of mode-based?  The previous mode-based approach
// failed when instrument metadata had MORE 2-col "Key\tValue" pairs
// than actual data rows — mode picked 2-col as "data" and skipped only
// 1 line. Walking backward dodges the skew entirely because we don't
// care about overall frequency, just where the data block starts.
function _trDetectPreambleSkip(rows) {
  if (rows.length < 4) return 0; // too short to confidently spot a preamble
  const counts = rows.map(r => r.cells.length);
  // The data-block shape is the column count of the LAST row (data is
  // always at the bottom). Single-column rows can't be tabular data
  // unless the entire input is single-column (no preamble case).
  const lastShape = counts[counts.length - 1];
  if (lastShape < 2) return 0;
  // Find the START of the contiguous trailing run at this shape, by
  // walking backward from the last row.
  let start = counts.length - 1;
  while (start > 0 && counts[start - 1] === lastShape) start--;
  // Need a meaningful trailing run (≥3 rows of same-shape) to call it
  // the data block. Otherwise the input is too small / messy to risk
  // dropping anything.
  const trailingRunLen = counts.length - start;
  if (trailingRunLen < 3) return 0;
  // If the trailing run starts at row 0 there's no preamble.
  if (start === 0) return 0;
  // Allow ONE row of different shape immediately above the data block
  // to count as the header (header rows are SAME shape as data, but
  // the row above THAT might be a blank-shape transition marker). Keep
  // it as part of the data block so the header detector can read it.
  // Skip everything above the trailing run.
  return start;
}

// Instrument exports put run metadata ABOVE the data as "Key<TAB>Value" pairs —
// "Instrument: DSC 250", "Serial Number: …", "Analyst: …".
// _trDetectPreambleSkip already isolates that block (it used to be thrown away
// wholesale); this pulls the INSTRUMENT out of it so a paste can prefill the
// report's run-default instrument instead of losing the traceability data.
const _TR_PREAMBLE_INSTRUMENT_KEY = /^(instrument|equipment|analyser|analyzer|apparatus|device|machine|system)$/i;
function _trInstrumentFromPreamble(preRows) {
  for (const r of (preRows || [])) {
    const cells = (r && r.cells) || [];
    // Key/Value across two columns
    for (let i = 0; i < cells.length - 1; i++) {
      const k = String(cells[i] || '').trim().replace(/[:#=]\s*$/, '').trim();
      if (k && _TR_PREAMBLE_INSTRUMENT_KEY.test(k)) {
        const v = String(cells[i + 1] || '').trim();
        if (v) return v;
      }
    }
    // Single-cell form: "Instrument: DSC 250"
    if (cells.length === 1) {
      const m = String(cells[0] || '').match(/^\s*(instrument|equipment|analyser|analyzer|apparatus|device|machine|system)\s*[:=]\s*(.+)$/i);
      if (m && m[2] && m[2].trim()) return m[2].trim();
    }
  }
  return '';
}

// ── Slice D: run conditions from the export preamble ─────────────────────────
// The preamble that _trDetectPreambleSkip strips off is exactly where
// instruments write the RUN SETTINGS (heating rate, atmosphere, heat number,
// sample mass…). We harvest every "Key: Value" pair here and match it against
// the report's DECLARED conditions later — the Test Method's condition
// vocabulary decides which pairs are real conditions, so we never have to guess
// which preamble lines matter. Returns raw {key,val} pairs (unmatched).
function _trConditionsFromPreamble(preRows) {
  const out = [];
  const push = (k, v) => {
    k = String(k || '').trim().replace(/[:#=]\s*$/, '').trim();
    v = String(v || '').trim();
    if (k && v && !_TR_PREAMBLE_INSTRUMENT_KEY.test(k)) out.push({ key: k, val: v });
  };
  for (const r of (preRows || [])) {
    const cells = (r && r.cells) || [];
    if (cells.length >= 2) {
      push(cells[0], cells[1]);                       // Key<TAB>Value
    } else if (cells.length === 1) {
      const m = String(cells[0]).match(/^\s*([^:=]+?)\s*[:=]\s*(.+)$/);  // "Key: Value"
      if (m) push(m[1], m[2]);
    }
  }
  return out;
}

// Normalize a key/label/option for fuzzy matching: lowercase, strip anything
// that isn't a letter or digit ("Heating Rate" ~ "heating_rate" ~ "heatingrate").
function _condNorm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }

// Coerce a raw preamble value to a declared condition's type. number → the
// numeric part only ("10 °C/min" → "10", EU "1,5" → "1.5"); choice → the
// matching option (case/format-insensitive, else '' since a <select> can't hold
// an off-list value); text → trimmed as-is.
function _trCoerceCondValue(raw, def) {
  const s = String(raw || '').trim();
  if (!s || !def) return '';
  if (def.type === 'number') {
    const m = s.match(/-?\d+(?:[.,]\d+)?/);
    return m ? m[0].replace(',', '.') : '';
  }
  if (def.type === 'choice' && Array.isArray(def.options) && def.options.length) {
    const ns = _condNorm(s);
    return def.options.find(o => _condNorm(o) === ns)
        || def.options.find(o => { const no = _condNorm(o); return no && (no.includes(ns) || ns.includes(no)); })
        || '';
  }
  return s;
}

// Collect the DEDUPED declared conditions across a set of parameters (each
// {parameter,parameterId}-shaped so _trMethodOf resolves it). First def per
// key wins. This is the vocabulary a pasted header is matched against.
function _trCollectCondDefs(paramSpecs) {
  const defs = [], seen = new Set();
  // Panel-wide declarations count as part of this report's vocabulary, so an
  // instrument export's preamble can fill them just like a method's own.
  const _tmplId = (document.getElementById('tr-tmpl-sel') || {}).value || '';
  const _tmpl = _tmplId ? _trTemplateById(_tmplId) : null;
  ((_tmpl && _tmpl.conditions) || []).forEach(c => { if (c && c.key && !seen.has(c.key)) { seen.add(c.key); defs.push(c); } });
  (paramSpecs || []).forEach(spec => {
    _trCondDefs(spec).forEach(c => { if (c && c.key && !seen.has(c.key)) { seen.add(c.key); defs.push(c); } });
  });
  return defs;
}

// Match raw preamble pairs against declared condition defs. Returns
// { applied: {condKey: coercedValue}, detected: [{key,label,unit,value}] }.
// Match is by normalized key OR label; first winning pair per condition key.
function _trMatchPreambleConditions(rawPairs, condDefs) {
  const applied = {}, detected = [];
  if (!rawPairs || !rawPairs.length || !condDefs || !condDefs.length) return { applied, detected };
  const byNorm = {};
  condDefs.forEach(c => {
    if (!c || !c.key) return;
    byNorm[_condNorm(c.key)] = c;
    if (c.label) byNorm[_condNorm(c.label)] = c;
  });
  const seen = new Set();
  rawPairs.forEach(p => {
    const c = byNorm[_condNorm(p.key)];
    if (!c || seen.has(c.key)) return;
    const v = _trCoerceCondValue(p.val, c);
    if (v === '' || v == null) return;
    seen.add(c.key);
    applied[c.key] = v;
    detected.push({ key: c.key, label: c.label || c.key, unit: c.unit || '', value: v });
  });
  return { applied, detected };
}

function _trDefaultColumnMap() {
  return { parameter: 0, value: 1, unit: 2, spec: 3, method: 4, notes: 5, instrument: null };
}

// Heuristic: looks like a header row when cells[0..n] are short
// non-numeric labels AND a known header keyword appears in any cell,
// OR when row 0 is all-non-numeric but row 1 has ≥1 numeric.
function _trHeaderDetect(row0, row1) {
  if (!row0.length) return false;
  const HEADER_KEYWORDS = /\b(parameter|name|analyte|attribute|prop|property|value|val|result|reading|measurement|amount|unit|units|spec|specification|limit|tolerance|criteria|method|technique|sop|notes?|comments?|remark|instrument|equipment|analyser|analyzer|apparatus|device)\b/i;
  const anyKeyword = row0.some(c => HEADER_KEYWORDS.test(c));
  if (anyKeyword) return true;
  if (row0.length < 2 || row1.length < 1) return false;
  const allNonNumeric = row0.every(c => !c || !isFinite(parseFloat(c)));
  const anyNumeric    = row1.some(c => isFinite(parseFloat(c)));
  return allNonNumeric && anyNumeric;
}

// Map header keywords to column indices. Unknown headers stay null.
function _trColumnMapFromHeader(headerCells) {
  const map = { parameter: null, value: null, unit: null, spec: null, method: null, notes: null, instrument: null };
  const RX = {
    parameter: /^(parameter|name|analyte|attribute|prop(?:erty)?|test)$/i,
    value:     /^(value|val|result|reading|measurement|amount|y)$/i,
    unit:      /^(unit|units|uom)$/i,
    spec:      /^(spec(?:ification)?|limit|tolerance|criteria|range|target)$/i,
    method:    /^(method|technique|sop|procedure|standard)$/i,
    notes:     /^(notes?|comments?|remark|description|observation)$/i,
    // Instrument has no positional default (see _trDefaultColumnMap) — it only
    // binds when a header actually names it, so we never claim a stray column.
    instrument:/^(instrument|equipment|analyser|analyzer|apparatus|device|machine|tool)$/i,
  };
  // Normalise via the shared helper so parenthetical/bracketed unit suffixes
  // are stripped before the anchored match: "Reading (cP)" → "Reading",
  // "Unit Price (USD/kg)" → "Unit Price". Falls back to the raw cell.
  const norm = (typeof _csvNormalizeHeader === 'function') ? _csvNormalizeHeader : (h => h);
  headerCells.forEach((cell, i) => {
    const raw = String(cell || '').trim();
    if (!raw) return;
    const cleaned = norm(raw);
    for (const [field, rx] of Object.entries(RX)) {
      if (map[field] == null && (rx.test(raw) || rx.test(cleaned))) { map[field] = i; break; }
    }
  });
  // Rep 1 | Rep 2 | Rep 3: one row holds several readings (24 Dec: Rep 2 landed in Spec and Rep 3 in Method).
  const claimed = new Set(Object.values(map).filter(v => v != null));
  const reps = headerCells.map((c, i) => i).filter(i => !claimed.has(i) && _TR_REP_HEAD.test(String(headerCells[i] || '').trim()));
  if (map.value == null && reps.length >= 2) { map.value = reps[0]; map.reps = reps; reps.forEach(i => claimed.add(i)); }
  // Fallbacks: any field that wasn't detected falls back to its
  // positional default IF that position wasn't already claimed by a
  // detected field. Spec, method and notes never take a column whose own
  // heading says it is something else.
  const defaults = _trDefaultColumnMap();
  Object.keys(map).forEach(k => {
    if (map[k] != null || claimed.has(defaults[k])) return;
    if (/^(spec|method|notes)$/.test(k) && String(headerCells[defaults[k]] || '').trim()) return;
    map[k] = defaults[k];
  });
  return map;
}
// "Rep 1", "Reading 2 (cP)", "#3", or a plain 1, 2, 3. Not Sample, Batch or Lot: those are different things measured.
const _TR_REP_HEAD = /^(?:(?:rep(?:licate|eat)?|reading|read|trial|run|test|specimen|determination|measurement|value|result|obs(?:ervation)?|n|x|r|#)\s*[-_.#]?\s*)?\d{1,2}\s*(?:[([].*)?$/i;
// No heading: a name, then two or more number columns side by side ("Viscosity 4800 5300 5050") are its readings.
// Text beside them is the unit, then spec, method and notes in order. null when the sheet isn't shaped like that.
function _trRepMapNoHeader(rows) {
  const num = c => /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(String(c || '').trim()), blank = c => !String(c || '').trim();
  const cols = Math.max(0, ...rows.map(r => r.cells.length));
  if (cols < 3 || !rows.every(r => !blank(r.cells[0]) && !num(r.cells[0]))) return null;
  const isNum = i => rows.some(r => num(r.cells[i])) && rows.every(r => blank(r.cells[i]) || num(r.cells[i]));
  let a = 1; while (a < cols && !isNum(a)) a++;
  let b = a; while (b < cols && isNum(b)) b++;
  if (b - a < 2 || a > 2) return null;
  const map = { parameter: 0, value: a, unit: a === 2 ? 1 : null, spec: null, method: null, notes: null, instrument: null, reps: [] };
  for (let i = a; i < b; i++) map.reps.push(i);
  const left = ['unit', 'spec', 'method', 'notes'].filter(k => map[k] == null);
  for (let i = b; i < cols && left.length; i++) map[left.shift()] = i;
  return map;
}
// The readings a pasted line holds, as text: its rep columns, or a list in the one value cell. [''] when it has none.
function _trPasteReadings(cells, cm) {
  const at = i => (i != null && cells[i] != null) ? String(cells[i]).trim() : '';
  if (cm.reps) { const v = cm.reps.map(at).filter(Boolean); return v.length ? v : ['']; }
  return flSplitReadings(at(cm.value)) || [at(cm.value)];
}

// Compute the preview state: for each parsed data row, decide what
// the Import will do. Returns { rows: [{ source, parameter, value,
// unit, spec, method, notes, status }], summary: { match, append,
// overwrite, skip }, format }.
//
//   status.kind = 'match'     — fills value into an empty existing row
//                'overwrite' — fills value into a row that ALREADY has one
//                'append'    — will create a new row (in Append mode)
//                'no-match'  — Match mode + no row found with this parameter
//                'skip'      — no parameter / no value / blank line
//                'header'    — the detected header row
let _trPastePreviewCache = null;

// ---- Remembered instrument formats (Instrument integration Phase 1) --------
// Enhances THIS drawer (rather than a separate wizard) with "teach it once":
// the user can save the current paste's format under a name, and a matching
// paste is auto-recognized later — re-applying the saved column map + mode.
//
//   _trColumnMapOverride — user's manual column-map edits for the current paste
//                          (takes precedence over auto-detection). null = none.
//   _trRecognizedTplId   — id of a saved template matching the current paste.
//   _trLastAppliedSig    — signature whose template prefs we already auto-applied
//                          (so we don't fight the user's later manual toggles).
let _trColumnMapOverride = null;
let _trColumnMapOverrideSig = null;  // signature the override was made against
let _trRecognizedTplId = null;
let _trLastAppliedSig = null;

function _trPasteResetFormatState() {
  _trColumnMapOverride = null;
  _trColumnMapOverrideSig = null;
  _trRecognizedTplId = null;
  _trLastAppliedSig = null;
}

// A normalized, order-PRESERVING signature of the detected header row. Order is
// kept (not sorted) because a saved columnMap is index-based — recognizing a
// re-ordered header and applying stale indices would mis-map. null when there's
// no usable header (recognition is header-keyed).
function _trFormatSignature(parsed, useHeader) {
  if (!parsed || !parsed.rows.length || !useHeader) return null;
  const hdr = parsed.rows[0]?.cells || [];
  const norm = hdr.map(c => String(c || '').trim().toLowerCase().replace(/\s+/g, ' '));
  if (!norm.some(Boolean)) return null;
  return norm.join('|');
}

// Effective column map for the current paste, in precedence order:
//   manual override → recognized-template map → auto-detected map.
function _trEffectiveColumnMap(parsed, recognizedTpl) {
  if (_trColumnMapOverride) return _trColumnMapOverride;
  if (recognizedTpl && recognizedTpl.columnMap) return recognizedTpl.columnMap;
  return parsed.format.columnMap;
}

// A pasted value for a row whose value is a grade dropdown (14e): the scale's
// own spelling in any case, or a reason it can't go in. Setting a <select> to
// a value it doesn't offer leaves it blank — the paste used to count that as
// filled.
function _trPasteGradeFit(tr, val) {
  const el = tr && tr.querySelector('.tr-val');
  if (!el || el.tagName !== 'SELECT' || val == null || val === '') return { value: val };
  const opts = [...el.options].map(o => o.value).filter(Boolean);
  const g = typeof flGradeOf === 'function' ? flGradeOf(opts, val) : (opts.includes(val) ? val : null);
  return g ? { value: g } : { bad: `"${val}" is not a grade on this row's scale` };
}
function _trPasteComputePreview() {
  const text = document.getElementById('tr-paste-input')?.value || '';
  const parsed = _trParsePastedText(text);
  const mode = document.querySelector('input[name="tr-paste-mode"]:checked')?.value || _trPastePrefs.mode;
  const headerMode = document.querySelector('input[name="tr-paste-header-mode"]:checked')?.value || _trPastePrefs.headerMode;
  const useHeader = headerMode === 'yes' || (headerMode === 'auto' && parsed.format.headerLikely);

  // Format recognition: does a saved template match this paste's header?
  const signature = _trFormatSignature(parsed, useHeader);
  // Drop a stale manual override if the pasted format changed under it.
  if (_trColumnMapOverride && _trColumnMapOverrideSig !== signature) {
    _trColumnMapOverride = null; _trColumnMapOverrideSig = null;
  }
  const recognizedTpl = signature && typeof findInstrumentImportTemplateBySignature === 'function'
    ? findInstrumentImportTemplateBySignature(signature) : null;
  _trRecognizedTplId = recognizedTpl ? recognizedTpl.id : null;

  // Existing rows lookup by parameter name (lower-case)
  const tbody = document.getElementById('tr-meas-body');
  const existingRows = tbody ? [...tbody.querySelectorAll('tr[data-row-idx]')] : [];
  const byParam = new Map();   // name → its rows, in order: three Viscosity rows take three readings
  existingRows.forEach(tr => {
    const name = (tr.querySelector('.tr-param')?.value || '').trim().toLowerCase();
    if (name) byParam.set(name, [...(byParam.get(name) || []), tr]);
  });

  const cm = _trEffectiveColumnMap(parsed, recognizedTpl);
  const isSingleCol = parsed.format.colCount === 1;
  const previewRows = [];
  const summary = { match: 0, overwrite: 0, append: 0, skip: 0, noMatch: 0 };

  // One entry per reading: a line with rep columns, or a list in its value cell, gives several.
  const lines = [];
  parsed.rows.forEach((r, idx) => {
    if ((useHeader && idx === 0) || (isSingleCol && mode === 'match')) { lines.push({ r, idx }); return; }
    const vals = _trPasteReadings(r.cells, cm);
    vals.forEach((val, k) => lines.push({ r, idx, val, k, of: vals.length }));
  });
  const nameOf = r => { const n = (cm.parameter != null && r.cells[cm.parameter] != null) ? String(r.cells[cm.parameter]).trim() : ''; return byParam.has(n.toLowerCase()) ? n : _trNameUnit(n).name; };
  const count = new Map(), given = new Map();
  lines.forEach(l => { if (l.val != null) { const n = nameOf(l.r).toLowerCase(); count.set(n, (count.get(n) || 0) + 1); } });
  // The next row for a reading: in order when there are at least as many readings as rows, else the blank rows first.
  const nextRow = key => {
    const rows = byParam.get(key);
    if (!rows) return null;
    if (!given.has(key)) {
      const has = tr => !!(tr.querySelector('.tr-val')?.value || '').trim();
      given.set(key, { rows: count.get(key) >= rows.length ? rows.slice() : [...rows.filter(t => !has(t)), ...rows.filter(has)], i: 0 });
    }
    const g = given.get(key), i = g.i++;
    return i < g.rows.length ? { tr: g.rows[i] } : { after: rows[rows.length - 1] };
  };

  lines.forEach(({ r, idx, val: _val, k: _k, of: _of }) => {
    if (useHeader && idx === 0) {
      previewRows.push({ source: r.cells, status: { kind: 'header', note: 'Header row — skipped' } });
      return;
    }
    // Single-column positional mode (Match)
    if (isSingleCol && mode === 'match') {
      const val = (r.cells[0] || '').trim();
      const dataIdx = useHeader ? idx - 1 : idx;
      const tr = existingRows[dataIdx];
      if (!val) {
        previewRows.push({ source: r.cells, status: { kind: 'skip', note: 'Empty value' } });
        summary.skip++;
        return;
      }
      if (!tr) {
        previewRows.push({ source: r.cells, value: val, status: { kind: 'no-match', note: `No existing row #${dataIdx + 1}` } });
        summary.noMatch++;
        return;
      }
      const param = (tr.querySelector('.tr-param')?.value || '').trim();
      const fit = _trPasteGradeFit(tr, val);
      if (fit.bad) {
        previewRows.push({ source: r.cells, parameter: param, value: val, status: { kind: 'skip', note: fit.bad } });
        summary.skip++;
        return;
      }
      const existingVal = (tr.querySelector('.tr-val')?.value || '').trim();
      const isOverwrite = !!existingVal && existingVal !== fit.value;
      previewRows.push({
        source: r.cells, parameter: param, value: fit.value, _existingTr: tr,
        status: { kind: isOverwrite ? 'overwrite' : 'match',
                  note: isOverwrite ? `Overwrites "${existingVal}" on row #${dataIdx + 1}` : `Fills row #${dataIdx + 1} (${param || '?'})` },
      });
      if (isOverwrite) summary.overwrite++; else summary.match++;
      return;
    }
    // Multi-column: pull values per column map
    const get = (k) => (cm[k] != null && r.cells[cm[k]] != null) ? String(r.cells[cm[k]]).trim() : '';
    // "Viscosity (cP)" is Viscosity in cP, unless a row or a Test Method has that whole name (24 Dec).
    const _full = get('parameter'), _nu = byParam.has(_full.toLowerCase()) || (db.parameters || []).some(p => p && String(p.name || '').trim().toLowerCase() === _full.toLowerCase()) ? { name: _full, unit: '' } : _trNameUnit(_full);
    const parameter = _nu.name;
    const value     = _val;
    const which     = _of > 1 ? `Reading ${_k + 1} of ${_of}, ${value}: ` : '';
    const unit      = get('unit') || _nu.unit;
    const spec      = get('spec');
    const method    = get('method');
    const notes     = get('notes');
    const instrument = get('instrument');
    if (!parameter) {
      previewRows.push({ source: r.cells, status: { kind: 'skip', note: 'Missing parameter name' } });
      summary.skip++;
      return;
    }
    if (mode === 'append') {
      previewRows.push({ source: r.cells, parameter, value, unit, spec, method, notes, instrument,
                         status: { kind: 'append', note: which ? which + 'new row' : 'New row' } });
      summary.append++;
      return;
    }
    // mode === 'match'
    const slot = nextRow(parameter.toLowerCase());
    if (slot && slot.after) {
      const fit = _trPasteGradeFit(slot.after, value);
      if (fit.bad) { previewRows.push({ source: r.cells, parameter, value, status: { kind: 'skip', note: fit.bad } }); summary.skip++; return; }
      previewRows.push({ source: r.cells, parameter, value: fit.value, unit, spec, method, notes, instrument, _after: slot.after,
                         status: { kind: 'append', note: `${which || 'Another reading: '}new row under "${parameter}"` } });
      summary.append++;
      return;
    }
    const tr = slot && slot.tr;
    if (!tr) {
      previewRows.push({ source: r.cells, parameter, value, unit, spec, method, notes, instrument,
                         status: { kind: 'no-match', note: 'No row with this parameter — switch to Append to add' } });
      summary.noMatch++;
      return;
    }
    const fit = _trPasteGradeFit(tr, value);
    if (fit.bad) {
      previewRows.push({ source: r.cells, parameter, value, status: { kind: 'skip', note: fit.bad } });
      summary.skip++;
      return;
    }
    const existingVal = (tr.querySelector('.tr-val')?.value || '').trim();
    const isOverwrite = !!existingVal && existingVal !== fit.value;
    previewRows.push({
      source: r.cells, parameter, value: fit.value, unit, spec, method, notes, instrument, _existingTr: tr,
      status: { kind: isOverwrite ? 'overwrite' : 'match',
                note: isOverwrite ? `${which}overwrites "${existingVal}" on "${parameter}"`.replace(/^o/, 'O') : `${which}fills "${parameter}"`.replace(/^f/, 'F') },
    });
    if (isOverwrite) summary.overwrite++; else summary.match++;
  });

  // Slice D — match run conditions parsed from the export header against the
  // conditions this report's rows actually DECLARE (existing rows + rows about
  // to be appended). Only matched conditions are surfaced/applied, so a header
  // full of Operator/Serial/Software lines never leaks in.
  const paramSpecs = existingRows.map(tr => ({ parameter: tr.querySelector('.tr-param')?.value || '', parameterId: tr.dataset.paramId || '' }));
  previewRows.forEach(r => { if (r.parameter) paramSpecs.push({ parameter: r.parameter, parameterId: '' }); });
  const condDefs = _trCollectCondDefs(paramSpecs);
  const { applied: conditionApply, detected: detectedConditions } =
    _trMatchPreambleConditions(parsed.format.preambleConditions, condDefs);

  _trPastePreviewCache = { rows: previewRows, summary, format: parsed.format, mode, useHeader,
                           signature, columnMap: cm, colCount: parsed.format.colCount, headerMode,
                           headerCells: (useHeader && parsed.rows[0]) ? parsed.rows[0].cells : null,
                           conditionApply, detectedConditions };
  return _trPastePreviewCache;
}

// Refresh the format banner + preview table + import button summary.
// Called on every textarea input + mode/header toggle.
function _trPasteRefreshPreview() {
  let p = _trPasteComputePreview();
  // On FIRST recognition of a format (signature just became recognized and the
  // user hasn't hand-edited columns), auto-apply the saved mode/header prefs,
  // then recompute once so the preview reflects them. The saved columnMap is
  // picked up automatically by _trEffectiveColumnMap during recompute.
  if (_trRecognizedTplId && p.signature && p.signature !== _trLastAppliedSig && !_trColumnMapOverride) {
    const tpl = (db.instrumentImportTemplates || []).find(t => t.id === _trRecognizedTplId);
    if (tpl) {
      _trLastAppliedSig = p.signature;
      const mr = document.querySelector(`input[name="tr-paste-mode"][value="${tpl.mode}"]`);
      const hr = document.querySelector(`input[name="tr-paste-header-mode"][value="${tpl.headerMode}"]`);
      if (mr) mr.checked = true;
      if (hr) hr.checked = true;
      _trPastePrefs.mode = tpl.mode; _trPastePrefs.headerMode = tpl.headerMode;
      p = _trPasteComputePreview();
    }
  }
  // Recognized-format chip
  const recEl = document.getElementById('tr-paste-recognized');
  if (recEl) {
    const tpl = _trRecognizedTplId ? (db.instrumentImportTemplates || []).find(t => t.id === _trRecognizedTplId) : null;
    recEl.innerHTML = tpl
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.30e39fc829", { defaultValue: "<span style=\"display:inline-flex;align-items:center;gap:6px;padding:3px 10px;background:var(--dk-green-bg, #ecfdf5);border:1px solid var(--dk-green-line, #a7f3d0);border-radius:9999px;font-size:11.5px;color:var(--dk-green-fg, #047857);font-weight:600\">✓ Recognized format: {{p0}}</span> <button type=\"button\" onclick=\"_trPasteForgetFormat('{{p1}}')\" title=\"Forget this saved format\" style=\"background:none;border:none;color:var(--dk-faint, #94a3b8);font-size:11px;cursor:pointer;text-decoration:underline;margin-left:4px\">Forget</button>", p0: esc(tpl.name), p1: tpl.id }) : (`<span style="display:inline-flex;align-items:center;gap:6px;padding:3px 10px;background:var(--dk-green-bg, #ecfdf5);border:1px solid var(--dk-green-line, #a7f3d0);border-radius:9999px;font-size:11.5px;color:var(--dk-green-fg, #047857);font-weight:600">✓ Recognized format: ${esc(tpl.name)}</span>
         <button type="button" onclick="_trPasteForgetFormat('${tpl.id}')" title="Forget this saved format" style="background:none;border:none;color:var(--dk-faint, #94a3b8);font-size:11px;cursor:pointer;text-decoration:underline;margin-left:4px">Forget</button>`))
      : '';
    // A row per formula is a report each, not one report's rows (24 Dec).
    const many = typeof _trsRead === 'function' ? _trsRead(document.getElementById('tr-paste-input')?.value) : null;
    if (many && many.rows.length > 1) recEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.0325fdc7a0", { defaultValue: "<div class=\"trs-many\">This sheet has results for {{p0}} formulas or samples. To file them all, pick <strong>Paste results from Excel</strong> in the ••• menu on the Test Reports page.</div>", p0: many.rows.length }) : (`<div class="trs-many">This sheet has results for ${many.rows.length} formulas or samples. To file them all, pick <strong>Paste results from Excel</strong> in the ••• menu on the Test Reports page.</div>`));
  }
  // Detected run conditions (Slice D) — show what the header volunteered and
  // that it'll be applied to matching rows on import. Honest by design: the
  // user sees the exact key=value set before committing.
  const condEl = document.getElementById('tr-paste-conditions');
  if (condEl) {
    const dc = p.detectedConditions || [];
    condEl.innerHTML = dc.length
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.92e405618b", { defaultValue: "<div style=\"display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 10px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:8px;font-size:11.5px;color:var(--dk-blue-fg, #1e3a8a)\"> <span style=\"font-weight:600\">✦ Run conditions from header</span> {{p0}} <span style=\"color:#3b82f6\">— filled on matching rows at import</span> </div>", p0: dc.map(c => `<span style="padding:1px 8px;background:var(--dk-blue-bg2, #dbeafe);border-radius:9999px">${esc(c.label)} <strong>${esc(String(c.value))}</strong>${c.unit ? ' ' + esc(c.unit) : ''}</span>`).join('') }) : (`<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 10px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:8px;font-size:11.5px;color:var(--dk-blue-fg, #1e3a8a)">
           <span style="font-weight:600">✦ Run conditions from header</span>
           ${dc.map(c => `<span style="padding:1px 8px;background:var(--dk-blue-bg2, #dbeafe);border-radius:9999px">${esc(c.label)} <strong>${esc(String(c.value))}</strong>${c.unit ? ' ' + esc(c.unit) : ''}</span>`).join('')}
           <span style="color:#3b82f6">— filled on matching rows at import</span>
         </div>`))
      : '';
  }
  // Column-map override (multi-col) + Save-format button visibility
  const colmapEl = document.getElementById('tr-paste-colmap');
  if (colmapEl) colmapEl.innerHTML = _trPasteColMapHtml(p);
  const saveBtn = document.getElementById('tr-paste-save-btn');
  if (saveBtn) saveBtn.style.display = (p.signature && p.colCount > 1) ? '' : 'none';
  // Format banner
  const fmt = p.format;
  const formatEl = document.getElementById('tr-paste-format');
  if (formatEl) {
    if (!fmt.lineCount) {
      formatEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.b71dcc7342", { defaultValue: "<span style=\"color:var(--dk-faint, #94a3b8)\">Paste something above to see a preview…</span>" }) : (`<span style="color:var(--dk-faint, #94a3b8)">Paste something above to see a preview…</span>`));
    } else {
      const delimLabel = { tab: 'tab-separated', comma: 'comma-separated', semicolon: 'semicolon-separated (EU)', pipe: 'pipe-separated', single: 'single column' }[fmt.delimiter] || fmt.delimiter;
      const bits = [
        `<strong>${fmt.lineCount}</strong> row${fmt.lineCount===1?'':'s'}`,
        `<strong>${fmt.colCount}</strong> col${fmt.colCount===1?'':'s'}`,
        delimLabel,
        fmt.preambleLines ? `<strong style="color:var(--dk-blue-fg, #2563eb)" title="Instrument-export preamble (e.g. Mastersizer / Empower header block) detected and skipped">skipped ${fmt.preambleLines} preamble line${fmt.preambleLines===1?'':'s'}</strong>` : null,
        fmt.headerLikely ? 'header detected' : 'no header detected',
        fmt.decimalComma ? '<span title="European decimal-comma format detected (e.g. 1,5), normalized to 1.5">decimal-comma normalized</span>' : null,
      ].filter(Boolean);
      formatEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.afb309c373", { defaultValue: "Format: {{p0}}", p0: bits.join(' · ') }) : (`Format: ${bits.join(' · ')}`));
    }
  }
  // Preview table
  const previewEl = document.getElementById('tr-paste-preview');
  if (previewEl) previewEl.innerHTML = _trPastePreviewHtml(p);
  // Footer summary + import button state
  const btn = document.getElementById('tr-paste-import-btn');
  const hint = document.getElementById('tr-paste-import-hint');
  if (btn && hint) {
    const totalCommits = p.summary.match + p.summary.overwrite + p.summary.append;
    btn.disabled = totalCommits === 0;
    btn.style.opacity = totalCommits === 0 ? '0.5' : '1';
    btn.textContent = totalCommits === 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.8ce2765b29", { defaultValue: "Import" }) : ('Import')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.5ffb085997", { defaultValue: "Import ({{p0}} change{{p1}})", p0: totalCommits, p1: totalCommits===1?'':'s' }) : (`Import (${totalCommits} change${totalCommits===1?'':'s'})`));
    const bits = [];
    if (p.summary.match)     bits.push(`<span style="color:var(--dk-green-fg, #16a34a);font-weight:600">${p.summary.match} fill</span>`);
    if (p.summary.overwrite) bits.push(`<span style="color:var(--dk-amber-fg, #d97706);font-weight:600">${p.summary.overwrite} overwrite</span>`);
    if (p.summary.append)    bits.push(`<span style="color:var(--dk-blue-fg, #2563eb);font-weight:600">${p.summary.append} new</span>`);
    if (p.summary.noMatch)   bits.push(`<span style="color:var(--dk-red-fg, #dc2626);font-weight:600">${p.summary.noMatch} no-match</span>`);
    if (p.summary.skip)      bits.push(`<span style="color:var(--dk-faint, #94a3b8)">${p.summary.skip} skip</span>`);
    hint.innerHTML = bits.join(' · ');
  }
}

// The six mappable measurement fields, in display order.
const _TR_COLMAP_FIELDS = [
  { key: 'parameter', label: 'Parameter' },
  { key: 'value',     label: 'Value' },
  { key: 'unit',      label: 'Unit' },
  { key: 'spec',      label: 'Spec' },
  { key: 'method',    label: 'Method' },
  { key: 'notes',     label: 'Notes' },
  { key: 'instrument',label: 'Instrument' },
];

// Compact column-mapping editor for a multi-column paste. Each field gets a
// dropdown of the available columns (1-based labels) so the user can fix a
// mis-detected mapping; the choice feeds _trColumnMapOverride and is captured
// when the format is saved. Single-column pastes have nothing to map.
function _trPasteColMapHtml(p) {
  if (!p.colCount || p.colCount < 2) return '';
  const cm = p.columnMap || {};
  const opts = (sel, key) => {
    let out = `<option value="">—</option>`;
    if (key === 'value' && cm.reps) { out += `<option value="reps" selected>cols ${cm.reps.map(i => i + 1).join(', ')}</option>`; sel = null; }
    for (let i = 0; i < p.colCount; i++) {
      out += `<option value="${i}" ${sel === i ? 'selected' : ''}>col ${i + 1}</option>`;
    }
    return out;
  };
  const selects = _TR_COLMAP_FIELDS.map(f => `
    <label style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--dk-text-3, #475569);text-transform:none;letter-spacing:0;font-weight:500">
      ${f.label}
      <select onchange="_trPasteSetColOverride('${f.key}', this.value)" style="padding:2px 4px;border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:4px;font-size:11px;background:var(--dk-surface, #fff)">${opts(cm[f.key] == null ? '' : cm[f.key], f.key)}</select>
    </label>`).join('');
  const overridden = _trColumnMapOverride
    ? `<button type="button" onclick="_trPasteResetColOverride()" style="background:none;border:none;color:var(--dk-blue-fg, #2563eb);font-size:11px;cursor:pointer;text-decoration:underline">reset to auto</button>`
    : `<span style="font-size:10.5px;color:var(--dk-faint, #94a3b8)">auto-detected — adjust if a column is wrong</span>`;
  return `<div style="padding:8px 10px;background:var(--dk-surface, #fff);border:1px dashed var(--dk-blue-line, #bfdbfe);border-radius:6px">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px">
        <strong style="font-size:11px;color:var(--dk-sky-fg, #0c4a6e);text-transform:uppercase;letter-spacing:.04em">Columns</strong>
        ${overridden}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:10px">${selects}</div>
    </div>`;
}

// Apply a manual column-map change. Seeds the override from the current
// effective map on first edit so untouched fields keep their detected value.
function _trPasteSetColOverride(field, value) {
  const base = _trColumnMapOverride
    || (_trPastePreviewCache && _trPastePreviewCache.columnMap)
    || {};
  _trColumnMapOverride = Object.assign({ parameter: null, value: null, unit: null, spec: null, method: null, notes: null }, base);
  if (value === 'reps') return;
  const col = value === '' ? null : parseInt(value, 10);
  _trColumnMapOverride[field] = col;
  // Picking one Value column, or giving a reading column to another field, changes which columns are readings.
  if (_trColumnMapOverride.reps) {
    const left = field === 'value' ? [] : _trColumnMapOverride.reps.filter(i => i !== col);
    if (left.length > 1) { _trColumnMapOverride.reps = left; _trColumnMapOverride.value = left[0]; }
    else { delete _trColumnMapOverride.reps; if (field !== 'value') _trColumnMapOverride.value = left[0] != null ? left[0] : null; }
  }
  _trColumnMapOverrideSig = (_trPastePreviewCache && _trPastePreviewCache.signature) || null;
  _trPasteRefreshPreview();
}

function _trPasteResetColOverride() {
  _trColumnMapOverride = null;
  _trPasteRefreshPreview();
}

// Save the current paste's format so a matching header is recognized next time.
function _trPasteSaveFormat() {
  const p = _trPastePreviewCache;
  if (!p || !p.signature) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.c89e5953e6", { defaultValue: "This format can't be saved — it needs a header row to recognize it later. Set \"Header row: yes\"." }) : ('This format can\'t be saved — it needs a header row to recognize it later. Set "Header row: yes".')));
    return;
  }
  // Suggest a name from the header cells (e.g. "Parameter · Value · Unit").
  const suggested = (p.headerCells || []).map(c => String(c || '').trim()).filter(Boolean).slice(0, 3).join(' · ') || 'Instrument format';
  const existing = (typeof findInstrumentImportTemplateBySignature === 'function')
    ? findInstrumentImportTemplateBySignature(p.signature) : null;
  // promptModal (not native prompt) — stacks on its own backdrop above the open
  // Test Report editor, and is the repo's banned-native-dialog-free convention.
  promptModal({
    title: 'Save instrument format',
    message: 'Name this format — a matching paste will be recognized and mapped automatically next time.',
    defaultValue: existing ? existing.name : suggested,
    placeholder: 'e.g. Brookfield DV2T export',
    confirmLabel: 'Save',
    onSubmit: (name) => {
      const trimmed = (name || '').trim();
      if (!trimmed) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.e98113bc90", { defaultValue: "Give the format a name to save it." }) : ('Give the format a name to save it.'))); return; }
      const saved = saveInstrumentImportTemplate({
        name: trimmed,
        signature: p.signature,
        columnMap: p.columnMap,
        mode: p.mode,
        headerMode: p.headerMode,
      });
      if (saved) {
        _trRecognizedTplId = saved.id;
        _trLastAppliedSig = p.signature; // already applied — don't re-toggle radios
        toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.3c0816abf0", { defaultValue: "Saved format \"{{p0}}\". Matching pastes will be recognized automatically.", p0: trimmed }) : (`Saved format "${trimmed}". Matching pastes will be recognized automatically.`)));
        _trPasteRefreshPreview();
      }
    },
  });
}

function _trPasteForgetFormat(id) {
  if (typeof deleteInstrumentImportTemplate === 'function') deleteInstrumentImportTemplate(id);
  if (_trRecognizedTplId === id) _trRecognizedTplId = null;
  _trLastAppliedSig = null;
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.c2d556bde0", { defaultValue: "Format forgotten." }) : ('Format forgotten.')));
  _trPasteRefreshPreview();
}

// ── Live instrument capture drawer (Web Serial, Phase 2) ─────────────────────
// Engine (connect / read / parse) lives in js/instrument-serial.js; this is the
// Test Report editor's UI glue: open/close, connect toggle, live readout, and
// "Capture" → write the current reading onto a chosen measurement row.
let _trSerialLatest = null;

// Shown in place of Connect on browsers without Web Serial (Safari / Firefox /
// mobile): explain the two zero-install ways to still get instrument data in,
// so the capability isn't a silent dead end.
function _trSerialHint() {
  toast(
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.5fc7c136e0", { defaultValue: "Live instrument capture (Connect) needs Chrome or Edge. On this browser you can still capture readings without any install: • Keyboard-wedge — set your balance / pH meter to \"keyboard\" output mode (or use an RS-232→USB-HID adapter), click a Value cell, then press the instrument's Print button — the reading types itself and Enter jumps to the next row. • Paste data — export a CSV from the instrument software and paste or drop it into the Paste data drawer." }) : ('Live instrument capture (Connect) needs Chrome or Edge.\n\n' +
    'On this browser you can still capture readings without any install:\n\n' +
    '• Keyboard-wedge — set your balance / pH meter to "keyboard" output mode ' +
    '(or use an RS-232→USB-HID adapter), click a Value cell, then press the ' +
    "instrument's Print button — the reading types itself and Enter jumps to the next row.\n\n" +
    '• Paste data — export a CSV from the instrument software and paste or drop ' +
    'it into the Paste data drawer.'))
  );
}

function trToggleSerial() {
  const drawer = document.getElementById('tr-serial-drawer');
  if (!drawer) return;
  const showing = drawer.style.display !== 'none';
  if (showing) {
    if (typeof serialDisconnect === 'function') serialDisconnect();
    drawer.style.display = 'none';
    return;
  }
  drawer.style.display = '';
  const baudSel = document.getElementById('tr-serial-baud');
  if (baudSel && !baudSel.options.length && typeof SERIAL_BAUD_RATES !== 'undefined') {
    baudSel.innerHTML = SERIAL_BAUD_RATES.map(b =>
      `<option value="${b}" ${b === SERIAL_DEFAULT_BAUD ? 'selected' : ''}>${b}</option>`).join('');
  }
  _trSerialPopulateTargets();
  _trSerialLatest = null;
  drawer.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Fill the "Capture into" select from the current measurement rows.
function _trSerialPopulateTargets() {
  const sel = document.getElementById('tr-serial-target');
  if (!sel) return;
  const prev = sel.value;
  const rows = [...document.querySelectorAll('#tr-meas-body tr[data-row-idx]')];
  const opts = rows.map((tr, i) => {
    const name = (tr.querySelector('.tr-param')?.value || '').trim();
    return `<option value="${i}">${name ? esc(name) : `Row ${i + 1}`}</option>`;
  });
  sel.innerHTML = opts.length ? opts.join('') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.91a28bc634", { defaultValue: "<option value=\"\">(add a measurement row first)</option>" }) : (`<option value="">(add a measurement row first)</option>`));
  if (prev && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
  _trCapMarkNext();   // 14v
}

function _trSerialToggleConnect() {
  const connected = (typeof _instrSerial !== 'undefined' && _instrSerial && _instrSerial.connected);
  if (connected) { if (typeof serialDisconnect === 'function') serialDisconnect(); return; }
  if (typeof serialConnect !== 'function') { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.ef354a9769", { defaultValue: "Live capture engine not loaded." }) : ('Live capture engine not loaded.'))); return; }
  const baud = parseInt(document.getElementById('tr-serial-baud')?.value, 10) || SERIAL_DEFAULT_BAUD;
  // Refresh targets in case rows changed since the drawer opened.
  _trSerialPopulateTargets();
  serialConnect({ baudRate: baud, onReading: _trSerialOnReading, onStatus: _trSerialOnStatus });
}

// Which column of a multi-column (CSV) stream is captured. Persists across
// readings so a rheometer row keeps capturing the same field (e.g. viscosity).
let _trSerialColIndex = 0;

// Only capture readings the instrument reports as STABLE (a balance's "S S").
// Dynamic/settling readings ("S D") are held until it settles. Readings with no
// stability flag (most streams) are unaffected — always capturable. Default on.
let _trSerialStableOnly = true;
function _trSerialSetStableOnly(on) {
  _trSerialStableOnly = !!on;
  if (_trSerialLatest) _trSerialOnReading(_trSerialLatest);   // re-apply capture gating
}
// Auto-advance (build 11c): after a scalar capture, move the target to the next
// row (the original behaviour, still the default). Off keeps the target on the
// row — repeat readings of one parameter, or re-measuring. Remembered on this
// device, since it's a habit of how someone works rather than of one report.
const _TR_SERIAL_ADVANCE_KEY = 'formlab_tr_serial_advance';
function _trSerialAdvanceOn() {
  try { return localStorage.getItem(_TR_SERIAL_ADVANCE_KEY) !== '0'; } catch (_) { return true; }
}
function _trSerialSetAdvance(on) {
  try { localStorage.setItem(_TR_SERIAL_ADVANCE_KEY, on ? '1' : '0'); } catch (_) {}
}
// True when the current reading is being held back for being unstable.
function _trSerialBlockedUnstable() {
  return _trSerialStableOnly && _trSerialLatest && _trSerialLatest.stable === false;
}

// Reveal / hide the command row (kept collapsed by default — most instruments
// stream and never need a command).
function _trSerialToggleCmd() {
  const row = document.getElementById('tr-serial-cmd-row');
  const btn = document.getElementById('tr-serial-cmd-toggle');
  if (!row) return;
  const show = row.style.display === 'none' || !row.style.display;
  row.style.display = show ? 'flex' : 'none';
  if (btn) {
    btn.style.background = show ? '#fde68a' : '#fff';
    btn.style.fontWeight = show ? '700' : '400';
  }
  if (show) { const inp = document.getElementById('tr-serial-cmd'); if (inp) setTimeout(() => inp.focus(), 0); }
}

// Send a command to a polled / request-response instrument. The reply arrives
// through the normal read loop and lands in the live readout.
async function _trSerialSend() {
  const inp = document.getElementById('tr-serial-cmd');
  const cmd = (inp?.value || '').trim();
  if (!cmd) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.619b8d2692", { defaultValue: "Type a command to send (e.g. SI, P, ?)." }) : ('Type a command to send (e.g. SI, P, ?).'))); return; }
  const crlf = document.getElementById('tr-serial-cmd-crlf')?.checked;
  const ok = (typeof serialSend === 'function') ? await serialSend(cmd + (crlf ? '\r\n' : '')) : false;
  const log = document.getElementById('tr-serial-log');
  if (ok) { if (log) log.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.b8d91bf68c", { defaultValue: "→ sent \"{{p0}}\"", p0: cmd }) : (`→ sent "${cmd}"`)); if (inp) inp.select(); }
  else { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.473afec0d9", { defaultValue: "Send failed — connect an instrument first (Chrome / Edge only)." }) : ('Send failed — connect an instrument first (Chrome / Edge only).'))); }
}

// The value/unit actually captured, resolving the selected column for a
// multi-column reading. Returns null when there's nothing usable.
function _trSerialEffective() {
  const r = _trSerialLatest;
  if (!r) return null;
  if (Array.isArray(r.columns)) {
    const i = Math.min(_trSerialColIndex, r.columns.length - 1);
    const v = r.columns[i];
    return Number.isFinite(v) ? { value: v, unit: '', col: i + 1 } : null;
  }
  return { value: r.value, unit: r.unit || '' };
}

function _trSerialOnReading(reading) {
  _trSerialLatest = reading;
  const ro = document.getElementById('tr-serial-readout');
  const raw = document.getElementById('tr-serial-raw');
  const cols = document.getElementById('tr-serial-cols');
  const isMulti = Array.isArray(reading.columns);
  if (isMulti && _trSerialColIndex > reading.columns.length - 1) _trSerialColIndex = 0;
  const eff = _trSerialEffective();
  // Stability chip (only when the instrument reports it): green "stable" or amber
  // "settling…". Drives the capture gate below when "Stable only" is on.
  const stableChip = reading.stable === true
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.6a45a68ccc", { defaultValue: "<span style=\"font-size:12px;color:var(--dk-green-fg, #16a34a);font-weight:600;vertical-align:middle\">✓ stable</span>" }) : (` <span style="font-size:12px;color:var(--dk-green-fg, #16a34a);font-weight:600;vertical-align:middle">✓ stable</span>`))
    : reading.stable === false
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.a562ad0628", { defaultValue: "<span style=\"font-size:12px;color:var(--dk-amber-fg, #d97706);font-weight:600;vertical-align:middle\">● settling…</span>" }) : (` <span style="font-size:12px;color:var(--dk-amber-fg, #d97706);font-weight:600;vertical-align:middle">● settling…</span>`))
      : '';
  if (ro) ro.innerHTML = (eff ? (eff.unit ? `${esc(String(eff.value))} ${esc(eff.unit)}` : esc(String(eff.value))) : '—') + stableChip;
  if (raw) raw.textContent = reading.raw || '';
  // Multi-column: show a clickable chip per column; the selected one is the reading.
  if (cols) {
    if (isMulti) {
      cols.style.display = '';
      cols.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.33355e85fd", { defaultValue: "<div style=\"font-size:10.5px;color:var(--dk-amber-fg, #a16207);text-transform:uppercase;letter-spacing:.05em;font-weight:600;margin-bottom:4px\">Columns — pick the reading</div> <div style=\"display:flex;gap:6px;flex-wrap:wrap\">{{p0}}</div>", p0: reading.columns.map((v, i) => {
          const on = i === Math.min(_trSerialColIndex, reading.columns.length - 1);
          return `<button type="button" onclick="_trSerialPickCol(${i})" style="padding:3px 9px;border-radius:6px;border:1px solid ${on ? '#2563eb' : '#fcd34d'};background:${on ? '#2563eb' : 'var(--dk-surface, #fff)'};color:${on ? '#fff' : 'var(--dk-yellow-fg, #713f12)'};font-size:12px;font-variant-numeric:tabular-nums;cursor:pointer;font-weight:${on ? '700' : '500'}"><span style="font-size:9.5px;opacity:.7">col ${i + 1}</span> ${_serialFmtColNum(v)}</button>`;
        }).join('') }) : (`<div style="font-size:10.5px;color:var(--dk-amber-fg, #a16207);text-transform:uppercase;letter-spacing:.05em;font-weight:600;margin-bottom:4px">Columns — pick the reading</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${reading.columns.map((v, i) => {
          const on = i === Math.min(_trSerialColIndex, reading.columns.length - 1);
          return `<button type="button" onclick="_trSerialPickCol(${i})" style="padding:3px 9px;border-radius:6px;border:1px solid ${on ? '#2563eb' : '#fcd34d'};background:${on ? '#2563eb' : 'var(--dk-surface, #fff)'};color:${on ? '#fff' : 'var(--dk-yellow-fg, #713f12)'};font-size:12px;font-variant-numeric:tabular-nums;cursor:pointer;font-weight:${on ? '700' : '500'}"><span style="font-size:9.5px;opacity:.7">col ${i + 1}</span> ${_serialFmtColNum(v)}</button>`;
        }).join('')}</div>`));
    } else {
      cols.style.display = 'none';
      cols.innerHTML = '';
    }
  }
  // Capture gate: block while the instrument is explicitly unstable and "Stable
  // only" is on. Unknown-stability readings are never blocked.
  const blocked = _trSerialStableOnly && reading.stable === false;
  const capBtn = document.getElementById('tr-serial-capture-btn');
  if (capBtn) {
    capBtn.disabled = blocked;
    capBtn.style.opacity = blocked ? '.5' : '1';
    capBtn.title = blocked ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.attr.title.2d3ff33f52", { defaultValue: "Waiting for a stable reading — the instrument is still settling." }) : ('Waiting for a stable reading — the instrument is still settling.')) : '';
  }
}

// Compact number format for a column chip.
function _serialFmtColNum(v) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  return a >= 100 ? String(+v.toFixed(1)) : a >= 1 ? String(+v.toFixed(2)) : String(+v.toFixed(3));
}

// User clicks a column chip → that column becomes the captured value.
function _trSerialPickCol(i) {
  _trSerialColIndex = i;
  if (_trSerialLatest) _trSerialOnReading(_trSerialLatest);   // re-render with the new selection
}

function _trSerialOnStatus(status, detail) {
  const label = document.getElementById('tr-serial-status');
  const btn = document.getElementById('tr-serial-connect-btn');
  const STATE = {
    connecting:   { c: '#f59e0b', t: 'Connecting…' },
    connected:    { c: '#16a34a', t: detail || 'Connected' },
    disconnected: { c: '#cbd5e1', t: 'Not connected' },
    error:        { c: '#dc2626', t: detail || 'Error' },
  };
  const s = STATE[status] || STATE.disconnected;
  if (label) label.innerHTML = `<span style="width:8px;height:8px;border-radius:50%;background:${s.c};display:inline-block"></span>${esc(s.t)}`;
  if (btn) btn.textContent = (status === 'connected') ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.332d95dd93", { defaultValue: "Disconnect" }) : ('Disconnect')) : (status === 'connecting' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.d6c7e3abf7", { defaultValue: "Connecting…" }) : ('Connecting…')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.413a09dfae", { defaultValue: "Connect…" }) : ('Connect…')));
  if (typeof _trCapMarkNext === 'function') _trCapMarkNext();   // tint on connect, off on disconnect (14v)
  if (status !== 'connected') {
    const capBtn = document.getElementById('tr-serial-capture-btn');
    if (capBtn) { capBtn.disabled = true; capBtn.style.opacity = '.5'; }
    if (status === 'disconnected') {
      _trSerialLatest = null;
      _trSerialColIndex = 0;
      const cols = document.getElementById('tr-serial-cols');
      if (cols) { cols.style.display = 'none'; cols.innerHTML = ''; }
    }
  }
  if (status === 'error' && detail) toast(detail);
}

// Write the latest reading onto the selected measurement row's value cell.
// ---- Capture feedback (14v) -------------------------------------------------
// A capture that can't land (a Ranked scale or Text row) said so only in a toast
// and the log; one that did land flashed the value but scrolled nothing, so on a
// long panel you saw neither the reading arrive nor where the next one would go.
// Now: a refused capture shakes the button and outlines the row (the fix is on
// the row), and a successful one brings the row into view and tints the next
// target. The cursor is never moved — the next key would edit the reading just
// captured, and a tablet would open its keyboard.
function _trCapReduceMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) { return false; }
}
// Scroll a row into view only when it is out of sight — in its own scroller
// (the report editor can sit in a scrolling panel or a modal), and the window.
function _trCapShowRow(el, block) {
  if (!el || !el.getBoundingClientRect) return;
  const r = el.getBoundingClientRect();
  let top = 0, bottom = window.innerHeight || document.documentElement.clientHeight;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) {
      const pr = p.getBoundingClientRect(); top = Math.max(top, pr.top); bottom = Math.min(bottom, pr.bottom);
    }
  }
  if (r.top >= top && r.bottom <= bottom) return;
  el.scrollIntoView({ block: block || 'center', behavior: _trCapReduceMotion() ? 'auto' : 'smooth' });
}
function _trCapShake(btn) {
  if (!btn || _trCapReduceMotion()) return;
  btn.classList.remove('fl-shake'); void btn.offsetWidth;   // restart on a second refusal
  btn.classList.add('fl-shake');
  setTimeout(() => btn.classList.remove('fl-shake'), 500);
}
function _trCapRefuse(tr) {
  _trCapShake(document.getElementById('tr-serial-capture-btn'));
  if (!tr) return;
  _trCapShowRow(tr);
  tr.classList.remove('tr-cap-bad'); void tr.offsetWidth;
  tr.classList.add('tr-cap-bad');
  setTimeout(() => tr.classList.remove('tr-cap-bad'), 1800);
}
// Tint the row the next capture will land in (the target dropdown's row),
// only while an instrument is connected.
function _trCapMarkNext() {
  document.querySelectorAll('#tr-meas-body tr.tr-cap-next').forEach(x => x.classList.remove('tr-cap-next'));
  const live = typeof _instrSerial !== 'undefined' && _instrSerial && _instrSerial.connected;
  if (!live) return null;
  const sel = document.getElementById('tr-serial-target');
  const rows = [...document.querySelectorAll('#tr-meas-body tr[data-row-idx]')];
  const next = rows[parseInt(sel && sel.value, 10)];
  if (next) next.classList.add('tr-cap-next');
  return next || null;
}
function _trSerialCapture() {
  const eff = _trSerialEffective();   // resolves the selected column for CSV streams
  if (!eff) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.60a4c5c47b", { defaultValue: "No reading yet — connect an instrument first." }) : ('No reading yet — connect an instrument first.'))); return; }
  if (_trSerialBlockedUnstable()) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.attr.title.2d3ff33f52", { defaultValue: "Waiting for a stable reading — the instrument is still settling." }) : ('Waiting for a stable reading — the instrument is still settling.'))); return; }
  const sel = document.getElementById('tr-serial-target');
  const idx = parseInt(sel?.value, 10);
  const rows = [...document.querySelectorAll('#tr-meas-body tr[data-row-idx]')];
  const tr = rows[idx];
  if (!tr) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.78e09f6a89", { defaultValue: "Pick a measurement row to capture into." }) : ('Pick a measurement row to capture into.'))); return; }
  const type = tr.querySelector('.tr-type')?.value || 'scalar';
  const name = (tr.querySelector('.tr-param')?.value || '').trim() || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.386a0a22b5", { defaultValue: "Row {{p0}}", p0: idx + 1 }) : (`Row ${idx + 1}`));
  const fmt = (eff.unit ? `${eff.value} ${eff.unit}` : String(eff.value)) + (eff.col ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.f67714abc3", { defaultValue: "(col {{p0}})", p0: eff.col }) : (` (col ${eff.col})`)) : '');
  const log = document.getElementById('tr-serial-log');
  const flash = (el) => { if (!el) return; el.style.transition = 'background .2s'; el.style.background = 'var(--dk-green-bg2, #dcfce7)'; setTimeout(() => { el.style.background = ''; }, 600); };

  // ── time_series: a streaming instrument IS a time series. Each capture APPENDS
  // a "{t}, {value}" point (t = elapsed seconds since the first point on this row)
  // and stays on the row so repeated clicks build the curve. No auto-advance.
  if (type === 'time_series') {
    const i = parseInt(tr.dataset.rowIdx, 10);
    // Reveal the points editor so the curve is visible as it accumulates.
    if (typeof _trMeasExpanded !== 'undefined' && !_trMeasExpanded.has(i) && typeof trToggleMeasExpand === 'function') {
      trToggleMeasExpand(i);
    }
    const sub = document.querySelector(`#tr-meas-body tr[data-sub-for="${tr.dataset.rowIdx}"]`);
    const ta = sub && (sub.querySelector('textarea.tr-points') || sub.querySelector('textarea.tr-val'));
    if (!ta) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.f19ddcd416", { defaultValue: "Could not find the curve editor for this row." }) : ('Could not find the curve editor for this row.'))); return; }
    const now = Date.now();
    // t0 = first capture on this row; reset when the box is empty so re-starting a
    // run re-zeroes the clock. Stored on the textarea so it survives across clicks.
    if (!ta.dataset.captureT0 || ta.value.trim() === '') ta.dataset.captureT0 = String(now);
    const t0 = parseInt(ta.dataset.captureT0, 10) || now;
    const t = +(((now - t0) / 1000).toFixed(1));
    const existing = ta.value.replace(/\s+$/, '');
    ta.value = (existing ? existing + '\n' : '') + `${t}, ${eff.value}`;
    // Keep the newest point in view — the box has a fixed height, so pin the
    // scroll to the bottom (and the caret to the end) after each capture.
    ta.scrollTop = ta.scrollHeight;
    try { ta.selectionStart = ta.selectionEnd = ta.value.length; } catch (_) {}
    flash(ta);
    _trCapShowRow(sub, 'nearest');   // the points box under the row (14v)
    _trCapMarkNext();
    const n = ta.value.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#')).length;
    if (log) log.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.c2bac6af39", { defaultValue: "✓ {{p0}} ← {{p1}} @ t={{p2}}s · ● {{p3}} pt{{p4}}", p0: name, p1: fmt, p2: t, p3: n, p4: n === 1 ? '' : 's' }) : (`✓ ${name} ← ${fmt} @ t=${t}s · ● ${n} pt${n === 1 ? '' : 's'}`));
    return;   // stay put — keep capturing onto this row
  }

  // ── distribution / ordinal / categorical: a single numeric reading doesn't map
  // to labeled bins or ranked labels. Say so instead of silently no-op'ing.
  // Named as the rest of the app names types (14t): it said "scalar or
  // time-series rows" and "is a distribution parameter".
  if (type !== 'scalar') {
    const pretty = (typeof FL_MEAS_TYPE_LABELS !== 'undefined' && FL_MEAS_TYPE_LABELS[type]) || type.replace('_', ' ');
    if (log) log.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.631fd267d4", { defaultValue: "⚠ \"{{p0}}\" is a {{p1}} parameter. Capture fills Number and Curve rows.", p0: name, p1: pretty }) : (`⚠ "${name}" is a ${pretty} parameter. Capture fills Number and Curve rows.`));
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.3e005d7d73", { defaultValue: "Capture fills Number and Curve rows. \"{{p0}}\" is a {{p1}} parameter, so enter it by hand.", p0: name, p1: pretty }) : (`Capture fills Number and Curve rows. "${name}" is a ${pretty} parameter, so enter it by hand.`)));
    _trCapRefuse(tr);   // 14v
    return;
  }

  // ── scalar: fill value (+ unit), then auto-advance down the panel so a whole
  // panel can be captured with repeated Capture clicks (keyboard-wedge feel).
  const valInput = tr.querySelector('.tr-val');
  if (valInput) {
    valInput.value = String(eff.value);
    if (typeof trValidateRowValue === 'function') trValidateRowValue(valInput);
    flash(valInput);
  }
  if (eff.unit) {
    const u = tr.querySelector('.tr-unit');
    if (u && !u.value) u.value = eff.unit;
  }
  // Stop at the last row rather than wrapping, so an extra click doesn't clobber row 1.
  // With Auto-advance off the target stays here, for the next reading of it.
  let nextNote = '';
  if (sel && idx + 1 < rows.length && _trSerialAdvanceOn()) {
    sel.value = String(idx + 1);
    const nextName = (rows[idx + 1].querySelector('.tr-param')?.value || '').trim() || `Row ${idx + 2}`;
    nextNote = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.var.7832fbb7a8", { defaultValue: "· next: {{p0}}", p0: nextName }) : (` · next: ${nextName}`));
  }
  if (log) log.textContent = `✓ ${name} ← ${fmt}${nextNote}`;
  // Bring the reading into view, then keep the next target visible too (14v).
  _trCapShowRow(tr);
  const _next = _trCapMarkNext();
  if (_next && _next !== tr) _trCapShowRow(_next, 'nearest');
}

function _trPastePreviewHtml(p) {
  if (!p.rows.length) return '';
  const STATUS_STYLE = {
    'match':     { bg:'var(--dk-green-bg2, #dcfce7)', bd:'var(--dk-green-line, #bbf7d0)', c:'var(--dk-green-fg, #15803d)', label:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.959cc5dd0f", { defaultValue: "✓ Fill" }) : ('✓ Fill'))      },
    'overwrite': { bg:'var(--dk-amber-bg2, #fef3c7)', bd:'var(--dk-amber-line, #fde68a)', c:'var(--dk-amber-fg, #92400e)', label:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.7d8fb5f0f4", { defaultValue: "⚠ Overwrite" }) : ('⚠ Overwrite')) },
    'append':    { bg:'var(--dk-blue-bg2, #dbeafe)', bd:'var(--dk-blue-line, #bfdbfe)', c:'var(--dk-blue-fg, #1d4ed8)', label:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.9e699f1f89", { defaultValue: "+ New row" }) : ('+ New row'))   },
    'no-match':  { bg:'var(--dk-red-bg2, #fee2e2)', bd:'var(--dk-red-line, #fecaca)', c:'var(--dk-red-fg, #b91c1c)', label:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.0454dee912", { defaultValue: "✗ No match" }) : ('✗ No match'))  },
    'skip':      { bg:'var(--dk-raised, #f1f5f9)', bd:'var(--dk-line, #cbd5e1)', c:'var(--dk-muted, #64748b)', label:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.1144c9e73e", { defaultValue: "– Skip" }) : ('– Skip'))      },
    'header':    { bg:'#e0e7ff', bd:'#c7d2fe', c:'#3730a3', label:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.ui.object.3cb997d0c9", { defaultValue: "⌐ Header" }) : ('⌐ Header'))   },
  };
  const rowHtml = p.rows.map((row, i) => {
    const s = STATUS_STYLE[row.status.kind] || STATUS_STYLE.skip;
    const cellsCsv = row.source.slice(0, 4).map(c => esc(_truncLabel(c || '', 18))).join(' · ');
    const overflow = row.source.length > 4 ? ` …+${row.source.length - 4}` : '';
    return `
      <tr style="border-bottom:1px solid var(--dk-line-soft, #e2e8f0);font-size:11.5px">
        <td style="padding:4px 8px;color:var(--dk-faint, #94a3b8);text-align:right;font-variant-numeric:tabular-nums;width:24px">${i + 1}</td>
        <td style="padding:4px 8px;white-space:nowrap">
          <span style="display:inline-block;padding:1px 7px;border:1px solid ${s.bd};background:${s.bg};color:${s.c};border-radius:9999px;font-size:10.5px;font-weight:600">${s.label}</span>
        </td>
        <td style="padding:4px 8px;color:var(--dk-text-3, #475569);font-family:'SF Mono',Menlo,Consolas,monospace;font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:0">${cellsCsv}${esc(overflow)}</td>
        <td style="padding:4px 8px;color:var(--dk-text-3, #475569);font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:0">${esc(row.status.note || '')}</td>
      </tr>`;
  }).join('');
  // Show first ~20 rows to keep the drawer compact; rest noted as overflow.
  const VISIBLE = 20;
  const visibleRows = p.rows.slice(0, VISIBLE);
  const overflowCount = p.rows.length - visibleRows.length;
  return `
    <div style="border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:6px;background:var(--dk-surface, #fff);overflow:hidden;max-height:280px;overflow-y:auto">
      <table style="width:100%;border-collapse:collapse">
        <thead style="position:sticky;top:0;background:var(--dk-sky-bg, #f0f9ff);z-index:1">
          <tr>
            <th style="padding:5px 8px;text-align:right;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;border-bottom:1px solid var(--dk-blue-line, #bfdbfe)">#</th>
            <th style="padding:5px 8px;text-align:left;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;border-bottom:1px solid var(--dk-blue-line, #bfdbfe)">Action</th>
            <th style="padding:5px 8px;text-align:left;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;border-bottom:1px solid var(--dk-blue-line, #bfdbfe)">Raw cells</th>
            <th style="padding:5px 8px;text-align:left;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;border-bottom:1px solid var(--dk-blue-line, #bfdbfe)">Note</th>
          </tr>
        </thead>
        <tbody>${rowHtml}</tbody>
      </table>
      ${overflowCount > 0 ? `<div style="padding:6px 8px;text-align:center;font-size:11px;color:var(--dk-muted, #64748b);background:var(--dk-subtle, #f8fafc);border-top:1px solid var(--dk-line-soft, #e2e8f0)">+ ${overflowCount} more row${overflowCount===1?'':'s'} below</div>` : ''}
    </div>`;
}

// Apply the cached preview state. No re-parsing — what the user
// previewed is exactly what gets committed.
function trPasteImport() {
  if (!_trPastePreviewCache) _trPasteComputePreview();
  const p = _trPastePreviewCache;
  if (!p || !p.rows.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.e020096e7b", { defaultValue: "Paste some data first." }) : ('Paste some data first.'))); return; }
  const totalCommits = p.summary.match + p.summary.overwrite + p.summary.append;
  if (totalCommits === 0) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.0d9bd2b7cd", { defaultValue: "Nothing to commit — every row was skipped or unmatched. If you wanted to ADD parameters not in the list, switch to \"Append as new rows\"." }) : ('Nothing to commit — every row was skipped or unmatched.\n\nIf you wanted to ADD parameters not in the list, switch to "Append as new rows".')));
    return;
  }
  let filled = 0, appended = 0;
  // Track the row indices this import actually touches — the header-condition
  // fill (Slice D, below) is scoped to these so it never writes conditions into
  // unrelated rows the paste didn't address.
  const affectedIdx = new Set();
  const preIdx = new Set([...document.querySelectorAll('#tr-meas-body tr[data-row-idx]')].map(t => t.dataset.rowIdx));
  const lastOf = new Map();   // row → its latest added reading, so extras stay in order
  p.rows.forEach(r => {
    const k = r.status.kind;
    if (r._after) {
      const nt0 = _trInsertReplicate(lastOf.get(r._after) || r._after, r.value), nt = (nt0 && trTextValue(nt0.querySelector('.tr-val'))) || nt0;
      if (nt) { lastOf.set(r._after, nt); appended++; if (r.notes) { const n = _trNotesEl(nt); if (n) n.value = r.notes; } }
      return;
    }
    if (k === 'match' || k === 'overwrite') {
      let tr = r._existingTr;
      if (!tr) return;
      if (tr.dataset.rowIdx != null) affectedIdx.add(tr.dataset.rowIdx);
      const valInput = tr.querySelector('.tr-val');
      if (valInput && r.value != null) { valInput.value = r.value; _trMarkBlank(valInput); if (valInput.value === String(r.value)) filled++; tr = trTextValue(valInput) || tr; }
      // Fill empty unit / notes / method too if provided (don't overwrite)
      if (r.unit)   { const u = tr.querySelector('.tr-unit');   if (u && !u.value)   u.value = r.unit; }
      if (r.method) { const m = tr.querySelector('.tr-method'); if (m && !m.value)   m.value = r.method; }
      if (r.notes)  { const n = _trNotesEl(tr);                 if (n && !n.value)   n.value = r.notes; }
      // Instrument: fill an empty override and resolve it against the Equipment
      // library, so a pasted instrument column becomes a real link (same rule as
      // typing the name). Never overwrites a value the user already set.
      if (r.instrument) {
        const ii = tr.querySelector('.tr-inst-row');
        if (ii && !ii.value) {
          ii.value = r.instrument;
          if (typeof _eqPickerLink === 'function') _eqPickerLink(ii);
          if (typeof _trInstRowSync === 'function') _trInstRowSync(ii);
        }
      }
      if (r.spec)   { const s = tr.querySelector('.tr-spec');   if (s && !s.value)   s.value = r.spec; }
    } else if (k === 'append') {
      _trAppendMeasRowWithData({
        parameter: r.parameter, value: r.value, unit: r.unit, type: _trIsText(r.value) ? 'categorical' : undefined,
        spec: r.spec, method: r.method, notes: r.notes, instrument: r.instrument,
      });
      appended++;
    }
  });
  // The blank row a new report starts with gives way to the pasted ones.
  if (appended) document.querySelectorAll('#tr-meas-body tr[data-row-idx]').forEach(tr => {
    if (!preIdx.has(tr.dataset.rowIdx) || (tr.querySelector('.tr-param')?.value || '').trim() || (tr.querySelector('.tr-val')?.value || '').trim()) return;
    const x = tr.querySelector('.tr-param'); if (x) trRemoveMeasRow(x);
  });
  // The export preamble usually names the instrument the run came off. If the
  // report has no run-default instrument yet, adopt it (and link it) rather than
  // discarding the one piece of traceability metadata the file volunteered.
  const preInst = (p.format && p.format.preambleInstrument) || p.preambleInstrument || '';
  if (preInst) {
    const top = document.getElementById('tr-inst');
    if (top && !top.value.trim()) {
      top.value = preInst;
      if (typeof _eqPickerLink === 'function') _eqPickerLink(top);
      if (typeof _trInstChipRefresh === 'function') _trInstChipRefresh();
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.885c4751de", { defaultValue: "Instrument \"{{p0}}\" picked up from the pasted file header.", p0: preInst }) : (`Instrument "${preInst}" picked up from the pasted file header.`)));
    }
  }
  // Slice D — apply run conditions parsed from the export header. By now every
  // affected row (existing fills + freshly appended, whose conditions block was
  // built by _trParamAutofill) is in the DOM. Fill each matching .tr-cond input
  // whose declared key appears in the header map — but only when the control is
  // still at its rendered default (value === defaultValue / defaultSelected), so
  // a value the user hand-typed before importing is never clobbered. The header
  // is the authoritative run record, so upgrading a method DEFAULT to the real
  // logged value is correct.
  // Rows appended just now are any main row whose index wasn't present before.
  document.querySelectorAll('#tr-meas-body tr[data-row-idx]').forEach(t => {
    if (!preIdx.has(t.dataset.rowIdx)) affectedIdx.add(t.dataset.rowIdx);
  });
  let condFilled = 0;
  const apply = p.conditionApply || {};
  if (Object.keys(apply).length && affectedIdx.size) {
    const touchedIdx = new Set();
    const condInputs = [];
    affectedIdx.forEach(idx => {
      const sub = document.querySelector(`#tr-meas-body tr[data-sub-for="${idx}"]`);
      if (sub) sub.querySelectorAll('.tr-cond').forEach(el => condInputs.push(el));
    });
    condInputs.forEach(el => {
      const key = el.dataset.condKey;
      if (!key || !(key in apply)) return;
      const isSelect = el.tagName === 'SELECT';
      const untouched = isSelect
        ? (el.value === ([...el.options].find(o => o.defaultSelected)?.value ?? ''))
        : (el.value === el.defaultValue);
      if (!untouched) return;
      const v = String(apply[key]);
      if (isSelect && !([...el.options].some(o => o.value === v))) return; // off-list guard
      if (el.value === v) return;   // already showing it
      el.value = v;
      condFilled++;
      const sub = el.closest('tr[data-sub-for]');
      if (sub) touchedIdx.add(sub.dataset.subFor);
    });
    // Reveal the sub-rows we just wrote into so the fill is visible + editable.
    touchedIdx.forEach(idx => {
      const i = parseInt(idx, 10);
      if (typeof _trMeasExpanded !== 'undefined') _trMeasExpanded.add(i);
      const sub = document.querySelector(`#tr-meas-body tr[data-sub-for="${idx}"]`);
      if (sub) sub.style.display = 'table-row';
      document.querySelector(`#tr-meas-body tr[data-row-idx="${i}"]`)?.classList.add('tr-open');
    });
  }
  trTogglePaste();
  // Tiny confirmation — no alert, just a non-blocking toast-style update
  // (reuses the same hint span for a moment if drawer reopens).
  const hint = document.getElementById('tr-paste-import-hint');
  if (hint) hint.textContent = '';
  // Show a brief confirmation in the meas-warning slot
  const warn = document.getElementById('tr-meas-warning');
  if (warn) {
    warn.style.display = '';
    warn.style.color = 'var(--dk-green-fg, #15803d)';
    warn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.d0df0051ad", { defaultValue: "✓ Imported: {{p0}} row{{p1}} filled{{p2}}{{p3}}.", p0: filled, p1: filled===1?'':'s', p2: appended ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.c36fd73f40", { defaultValue: ", {{p0}} appended", p0: appended }) : (`, ${appended} appended`)) : '', p3: condFilled ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.cc7f38b086", { defaultValue: ", {{p0}} condition{{p1}} from header", p0: condFilled, p1: condFilled===1?'':'s' }) : (`, ${condFilled} condition${condFilled===1?'':'s'} from header`)) : '' }) : (`✓ Imported: ${filled} row${filled===1?'':'s'} filled${appended ? `, ${appended} appended` : ''}${condFilled ? `, ${condFilled} condition${condFilled===1?'':'s'} from header` : ''}.`));
    setTimeout(() => { warn.style.display = 'none'; warn.style.color = ''; warn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.83b4be1921", { defaultValue: "At least one measurement row is required." }) : ('At least one measurement row is required.')); }, 2800);
  }
}

// ============================================================
// PASTE RESULTS: a sheet with a row per formula (or sample) and a column per test becomes one report per row
// (24 Dec: old results meant one report form each, or the DOE Matrix grid, which takes numbers and one date).
// ============================================================
// Dates as Excel shows them → YYYY-MM-DD, '' when unreadable. 3/4 reads by the column's other dates, else the browser's order.
function _trsDates(cells) {
  const mon = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const num = c => /^(\d{1,2})([/.-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(String(c || '').trim().split(/[ T]\d/)[0]);
  const parts = (cells || []).map(num);
  let dmy = parts.some(p => p && (+p[1] > 12 || p[2] === '.'));
  if (!dmy && !parts.some(p => p && +p[3] > 12)) { try { const o = new Intl.DateTimeFormat().formatToParts(new Date(2026, 0, 2)).map(x => x.type); dmy = o.indexOf('day') < o.indexOf('month'); } catch (_) {} }
  const iso = (y, m, d) => { y = +y < 100 ? 2000 + +y : +y; const t = new Date(y, m - 1, d); return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === +d ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : ''; };
  return (cells || []).map((c, i) => {
    const s = String(c || '').trim(), p = parts[i];
    let m;
    if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s))) return iso(m[1], +m[2], +m[3]);
    if (p) return dmy ? iso(p[4], +p[3], +p[1]) : iso(p[4], +p[1], +p[3]);
    if ((m = /^(\d{1,2})[ -]([a-z]{3})[a-z]*\.?[ ,-]+(\d{2,4})$/i.exec(s)) && mon[m[2].toLowerCase()]) return iso(m[3], mon[m[2].toLowerCase()], +m[1]);
    if ((m = /^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/i.exec(s)) && mon[m[1].toLowerCase()]) return iso(m[3], mon[m[1].toLowerCase()], +m[2]);
    return '';
  });
}
// A stability sheet's own columns: where the sample sat ("Storage", "Stored at"), and the pull ("Week", "Time point").
const _TRS_STORE_RE = /^(?:storage|stored|stability|aging|ageing)(?: (?:at|in|conditions?|temp(?:erature)?))?(?: ?\(?(?:°|º|deg)? ?([cf])\)?)?$|^conditions?$|^(?:chamber|oven)$/i;
const _TRS_TIME_RE = /^(?:(?:pull|age|aged|aging|ageing|cure|cured|curing|storage|stability|study|test|time|interval)? ?(?:age|time|at)? ?\(?(days?|weeks?|wks?|months?|mos?)\)?(?: ?(?:#|no\.?|number|of (?:cure|curing|aging|ageing|storage)))?|time ?points?|pulls?)$/i;
// "45C", "45" under a °C heading → "45 °C"; blank, "fresh", "initial" → '' (the ordinary sample).
function _trsStore(v, unit) {
  const s = String(v || '').trim().replace(/\s+/g, ' ');
  if (!s || /^(?:fresh|initial|t ?0|none|normal|n\/?a|[-–—])$/i.test(s)) return '';
  return (/^-?\d+(?:\.\d+)?$/.test(s) && unit ? s + ' ' + unit.toUpperCase() : s).replace(/(\d)\s*(?:°|º|deg\.?)?\s*([CF])\b/gi, (_, n, u) => `${n} °${u.toUpperCase()}`);
}
function _trsStoreKey(v) { return String(v || '').toLowerCase().replace(/[\s°º]/g, ''); }
// "4", "week 4", "4 wk", "T0", "initial" → { n, u: 'day' | 'week' | 'month' }, null when it isn't one.
function _trsTime(v, unit) {
  const s = String(v || '').trim(), U = x => /^d/i.test(x) ? 'day' : /^w/i.test(x) ? 'week' : /^m/i.test(x) ? 'month' : '';
  if (/^(?:t ?=? ?0|initial|fresh|start|zero)$/i.test(s)) return { n: 0, u: U(unit || '') || 'day' };
  const m = /^(days?|d|weeks?|wks?|w|months?|mos?|m)? ?(\d+(?:\.\d+)?) ?(days?|d|weeks?|wks?|w|months?|mos?|m)?$/i.exec(s);
  const u = m && U(m[1] || m[3] || unit || '');
  return u || (m && +m[2] === 0) ? { n: +m[2], u: u || 'day' } : null;
}
// The day of a pull: `sign` 1 from the study's start, -1 back to it.
function _trsShift(iso, t, sign) {
  const d = new Date(iso + 'T12:00:00');
  if (isNaN(d) || !t) return '';
  if (t.u === 'month' && Number.isInteger(t.n)) { const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + sign * t.n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
  else d.setDate(d.getDate() + sign * Math.round(t.n * (t.u === 'week' ? 7 : t.u === 'month' ? 30.4375 : 1)));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Each row's test day: its own, else counted from the study's start (the date field) by its pull, else the date field.
function _trsDay(r, day) { return r.date || (r.time && day ? _trsShift(day, r.time, 1) : day); }
// The formula's sample at that storage, or null: the newest, without a batch.
function _trsSampleOf(r) {
  if (r.smp) return r.smp;
  if (!r.store) return _asmResGridSampleOf(r.f.id);
  return (db.samples || []).filter(s => s && s.formulationId === r.f.id && !s.batchId && !s.deletedAt && _trsStoreKey(flStorageCondOf(s)) === _trsStoreKey(r.store))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0] || null;
}
const _TRS_SKIP_RE = /^(?:(?:made|tested|measured|prepared|run)? ?by|operator|analyst|chemist|lot|batch|project|panel|status|version|formula(?:tion)?s?|recipes?|samples?|names?|ids?|no\.?|#|type|cost|price)(?: (?:no\.?|#|id|name|number))?$/i;
// PURE but for the library it reads. → null when no line names a formula or sample here; else
// { cols: [{ i, name, unit, p, type }], hasStore, hasTime, hasDate, rows: [{ line, f, smp, label, date, store, time, notes, vals: [{ c, raw, text, bad }] }], unknown: [labels], left: [headings], badDates }
function _trsRead(text) {
  const raw = String(text || '').split(/\r?\n/).filter(l => l.trim());
  if (raw.length < 2 || typeof _fmPasteCells !== 'function') return null;
  let grid = raw.map(l => _fmPasteCells(l.replace(/[ \r]+$/, '')).cells);
  const key = v => String(v || '').toLowerCase().replace(/(?<!\d)\.|\.(?!\d)/g, '').replace(/[^\p{L}\p{N}.+%]/gu, '');
  const by = new Map(), put = (k, v) => { if (k) by.set(k, by.has(k) && (by.get(k).f || by.get(k).smp) !== (v.f || v.smp) ? { two: true } : v); };
  (db.samples || []).forEach(s => { if (s && !s.deletedAt && !s._trashed) { put(key(s.uid), { smp: s }); } });
  (db.formulations || []).forEach(f => { if (f && !f.deletedAt && !f._trashed) { put(key(f.uid), { f }); if (key(f.name) !== key(f.uid)) put(key(f.name), { f }); } });
  const hit = c => { const k = key(c); return k.length > 1 || /\p{L}/u.test(k) ? by.get(k) || null : null; };
  const wide = g => Math.max(...g.map(r => r.length));
  const colHits = g => Array.from({ length: wide(g) }, (_, i) => g.filter(r => hit(r[i])).length);
  const flip = g => Array.from({ length: wide(g) }, (_, i) => g.map(r => r[i] || ''));
  if (Math.max(...colHits(grid)) < Math.max(...grid.map(r => r.filter(hit).length))) grid = flip(grid);   // formulas across the top
  const hits = colHits(grid), kc = hits.indexOf(Math.max(...hits));
  if (!hits[kc]) return null;
  const first = grid.findIndex(r => hit(r[kc]));
  let h = first - 1; while (h >= 0 && grid[h].filter(Boolean).length < 2) h--;
  if (h < 0) return null;
  const head = grid[h], body = grid.slice(h + 1).map((r, j) => ({ r, line: h + 2 + j })).filter(x => x.r[kc]);
  const ings = new Set((db.ingredients || []).filter(i => i && !i.deletedAt).map(i => key(i.name)));
  const cols = [], left = []; let dc = -1, nc = -1, sc = -1, sUnit = '', tc = -1, tUnit = '';
  head.forEach((t, i) => {
    t = String(t || '').trim();
    if (i === kc || !t || !body.some(x => x.r[i])) return;
    if (dc < 0 && /\bdate\b|^(?:tested|measured)(?: on)?$/i.test(t)) { dc = i; return; }
    if (nc < 0 && /^(?:notes?|comments?|remarks?)$/i.test(t)) { nc = i; return; }
    if (_TRS_SKIP_RE.test(t) || ings.has(key(t))) { left.push(t); return; }
    const find = n => (db.parameters || []).find(p => p && !p.retired && key(p.name) === key(n));
    const st = sc < 0 && _TRS_STORE_RE.exec(t), tm = tc < 0 && _TRS_TIME_RE.exec(t);
    if (st) { sc = i; sUnit = st[1] ? '°' + st[1] : ''; return; }
    if (tm && body.every(x => !x.r[i] || _trsTime(x.r[i], tm[1]))) { tc = i; tUnit = tm[1] || ''; return; }
    const whole = find(t), nu = whole ? { name: t, unit: '' } : _trNameUnit(t), p = whole || find(nu.name) || null;
    if (p && ['time_series', 'distribution'].includes(p.type)) { left.push(t); return; }
    const vals = body.map(x => x.r[i]).filter(Boolean);
    cols.push({ i, name: p ? p.name : nu.name, unit: nu.unit, p, type: p ? p.type || 'scalar' : vals.every(_trIsText) ? 'categorical' : 'scalar' });
  });
  if (!cols.length) return null;
  const dates = dc >= 0 ? _trsDates(body.map(x => x.r[dc])) : [];
  const dec = body.some(x => cols.some(c => /^[-+]?\d+,(\d{1,2}|\d{4,})$/.test(x.r[c.i] || ''))) || undefined;
  const rows = [], unknown = []; let badDates = 0;
  body.forEach((x, j) => {
    const to = hit(x.r[kc]);
    if (!to || to.two) { unknown.push(x.r[kc]); return; }
    if (dc >= 0 && x.r[dc] && !dates[j]) badDates++;
    const vals = cols.map(c => {
      const v = String(x.r[c.i] || '').trim();
      if (!v || (typeof _CSV_NULL_RX !== 'undefined' && _CSV_NULL_RX.test(v))) return null;
      if (c.type === 'ordinal') { const g = flGradeOf((TEST_ORDINAL_SCALES[c.p.scaleKey] || {}).values || [], v); return g ? { c, raw: g } : { c, raw: v, bad: true }; }
      if (c.type === 'categorical') return { c, raw: v };
      const n = flNumText(v, dec);
      return _trIsText(n) ? { c, raw: v, text: true } : /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(n) ? { c, raw: n } : { c, raw: v, bad: true };
    }).filter(Boolean);
    if (vals.length) rows.push({ line: x.line, f: to.f || (db.formulations || []).find(f => f && f.id === to.smp.formulationId) || null, smp: to.smp || null, label: to.smp ? to.smp.uid : to.f.name || to.f.uid, date: dates[j] || '', store: sc >= 0 ? _trsStore(x.r[sc], sUnit) : '', time: tc >= 0 && x.r[tc] ? _trsTime(x.r[tc], tUnit) : null, notes: nc >= 0 ? x.r[nc] || '' : '', vals });
  });
  return { cols, rows, unknown, left, badDates, hasStore: sc >= 0, hasTime: tc >= 0, hasDate: dc >= 0 };
}
function openPasteResultsModal() {
  const no = typeof _asmResGridCapMissing === 'function' ? _asmResGridCapMissing('result.enter') : '';
  if (no) { toast(no); return; }
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.8c3d8edbaa", { defaultValue: "Paste results from Excel" }) : ('Paste results from Excel')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.c507c1306f", { defaultValue: "<div class=\"fpr\"> <div class=\"fpr-help\">Copy the cells in Excel and paste them here: a row per formula, a column per test. Date, Storage, and Week columns are read too.</div> <textarea id=\"trs-text\" rows=\"7\" aria-label=\"Results\" placeholder=\"Formula&#9;Date&#9;Viscosity (cP)&#9;Appearance&#10;F-01&#9;2026-11-03&#9;4800&#9;clear\" oninput=\"_trsPreview()\"></textarea> <div id=\"trs-preview\" aria-live=\"polite\"></div> <div class=\"form-group fpr-proj\"><label for=\"trs-date\" id=\"trs-date-l\">Test date, where the sheet has none</label><input type=\"date\" id=\"trs-date\" value=\"{{p0}}\" oninput=\"_trsPreview()\"></div> </div>", p0: flTodayIso() }) : (`<div class="fpr">
      <div class="fpr-help">Copy the cells in Excel and paste them here: a row per formula, a column per test. Date, Storage, and Week columns are read too.</div>
      <textarea id="trs-text" rows="7" aria-label="Results" placeholder="Formula&#9;Date&#9;Viscosity (cP)&#9;Appearance&#10;F-01&#9;2026-11-03&#9;4800&#9;clear" oninput="_trsPreview()"></textarea>
      <div id="trs-preview" aria-live="polite"></div>
      <div class="form-group fpr-proj"><label for="trs-date" id="trs-date-l">Test date, where the sheet has none</label><input type="date" id="trs-date" value="${flTodayIso()}" oninput="_trsPreview()"></div>
    </div>`)), () => _trsSave(), true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.ad268dba77", { defaultValue: "Save reports" }) : ('Save reports')));
  _trsPreview();
  setTimeout(() => document.getElementById('trs-text')?.focus(), 0);
}
// What this person may not do in this save, or ''; asked before anything is written.
function _trsBlocker(d) {
  if (typeof _asmResGridCapMissing !== 'function') return '';
  return _asmResGridCapMissing('result.enter') || (d.rows.some(r => !_trsSampleOf(r)) && _asmResGridCapMissing('batch.record')) || (d.cols.some(c => !c.p) && _asmResGridCapMissing('library.edit')) || '';
}
function _trsPreview() {
  const host = document.getElementById('trs-preview'), btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  if (!host) return;
  const text = document.getElementById('trs-text')?.value || '', d = _trsRead(text), day = document.getElementById('trs-date')?.value || '';
  const counted = !!d && d.hasTime && d.rows.some(r => !r.date && r.time), today = flTodayIso();
  const late = counted ? d.rows.filter(r => !r.date && _trsDay(r, day) > today).length : 0;
  const lab = document.getElementById('trs-date-l');
  if (lab) lab.textContent = counted ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.ee6b7bac7d", { defaultValue: "Day 0 of the study" }) : ('Day 0 of the study')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.f9aed4aa5e", { defaultValue: "Test date, where the sheet has none" }) : ('Test date, where the sheet has none'));
  const ok = !!d && d.rows.length > 0, stop = ok ? _trsBlocker(d) || (late ? `${late} pull${late === 1 ? '' : 's'} would be in the future. Set day 0 of the study below.` : '') : '';
  if (btn) { btn.disabled = !ok || !!stop; btn.textContent = ok ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.text.assigned.faf8ca548e", { defaultValue: "Save {{p0}} report{{p1}}", p0: d.rows.length, p1: d.rows.length === 1 ? '' : 's' }) : (`Save ${d.rows.length} report${d.rows.length === 1 ? '' : 's'}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.dialog.modal.ad268dba77", { defaultValue: "Save reports" }) : ('Save reports')); }
  if (!ok) { host.innerHTML = text.trim() ? `<div class="fpr-note">${d && d.unknown.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.ea3ce179c2", { defaultValue: "No results to save." }) : ('No results to save.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.cacb8ddfc0", { defaultValue: "No formula or sample here has a name on this sheet. Keep the heading row, and use the names or IDs TTLab shows." }) : ('No formula or sample here has a name on this sheet. Keep the heading row, and use the names or IDs TTLab shows.'))}</div>` : ''; return; }
  const fresh = new Set(d.rows.filter(r => !_trsSampleOf(r)).map(r => r.f.id + '|' + _trsStoreKey(r.store))).size, news = d.cols.filter(c => !c.p);
  const words = d.rows.some(r => r.vals.some(v => v.text)), bad = d.rows.flatMap(r => r.vals.filter(v => v.bad).map(v => v.raw));
  const uq = l => [...new Set(l)].map(x => esc(x)).join(', ');
  host.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.f88afb3fce", { defaultValue: "<div class=\"fpr-scroll\"><table class=\"fpr-table\"><thead><tr><th>Formula</th>{{p0}}{{p1}}<th>Tested</th>{{p2}}</tr></thead><tbody>{{p3}}</tbody></table></div> <div class=\"fpr-note\">{{p4}}</div>", p0: d.hasStore ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.24ee616cf0", { defaultValue: "<th>Storage</th>" }) : ('<th>Storage</th>')) : '', p1: d.hasTime ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.html.template.f70bd9a7f0", { defaultValue: "<th>Pull</th>" }) : ('<th>Pull</th>')) : '', p2: d.cols.map(c => `<th>${esc(c.name)}${c.unit || (c.p && c.p.defaultUnit) ? ` (${esc(c.unit || c.p.defaultUnit)})` : ''}${c.p ? '' : ' <span class="fex-new">new</span>'}</th>`).join(''), p3: d.rows.map(r =>
    `<tr><td>${r.smp && r.f ? `${esc(r.f.name || r.f.uid)} <span class="fpr-id fl-val">${esc(r.label)}</span>` : esc(r.label)}</td>${d.hasStore ? `<td class="fl-val fpr-nw">${esc(r.store || flStorageCondOf(r.smp) || '')}</td>` : ''}${d.hasTime ? `<td class="fpr-nw">${r.time ? esc(`${r.time.u} ${r.time.n}`) : ''}</td>` : ''}<td class="fl-val fpr-nw">${esc(_trsDay(r, day))}</td>${d.cols.map(c => { const v = r.vals.find(x => x.c === c); return `<td class="fl-val${v && v.bad ? ' fpr-warn' : ''}">${v ? esc(v.raw) : ''}</td>`; }).join('')}</tr>`).join(''), p4: [stop ? `<strong>Can't save:</strong> ${esc(stop)}` : '',
      fresh ? `Makes ${fresh} new sample${fresh === 1 ? '' : 's'}.` : '', news.length ? `New Test Method${news.length === 1 ? '' : 's'}: ${uq(news.map(c => c.name))}.` : '',
      words ? 'Words in a number column save as Text results.' : '', bad.length ? `<span class="fpr-warn">Left out, not readable: ${uq(bad)}.</span>` : '',
      d.unknown.length ? `<span class="fpr-warn">No formula or sample, or more than one, by this name: ${uq(d.unknown)}.</span>` : '',
      d.badDates ? `<span class="fpr-warn">${d.badDates} date${d.badDates === 1 ? '' : 's'} not readable, so the one below is used.</span>` : '',
      d.left.length ? `Columns left out: ${uq(d.left)}.` : ''].filter(Boolean).join(' ') }) : (`<div class="fpr-scroll"><table class="fpr-table"><thead><tr><th>Formula</th>${d.hasStore ? '<th>Storage</th>' : ''}${d.hasTime ? '<th>Pull</th>' : ''}<th>Tested</th>${d.cols.map(c => `<th>${esc(c.name)}${c.unit || (c.p && c.p.defaultUnit) ? ` (${esc(c.unit || c.p.defaultUnit)})` : ''}${c.p ? '' : ' <span class="fex-new">new</span>'}</th>`).join('')}</tr></thead><tbody>${d.rows.map(r =>
    `<tr><td>${r.smp && r.f ? `${esc(r.f.name || r.f.uid)} <span class="fpr-id fl-val">${esc(r.label)}</span>` : esc(r.label)}</td>${d.hasStore ? `<td class="fl-val fpr-nw">${esc(r.store || flStorageCondOf(r.smp) || '')}</td>` : ''}${d.hasTime ? `<td class="fpr-nw">${r.time ? esc(`${r.time.u} ${r.time.n}`) : ''}</td>` : ''}<td class="fl-val fpr-nw">${esc(_trsDay(r, day))}</td>${d.cols.map(c => { const v = r.vals.find(x => x.c === c); return `<td class="fl-val${v && v.bad ? ' fpr-warn' : ''}">${v ? esc(v.raw) : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="fpr-note">${[stop ? `<strong>Can't save:</strong> ${esc(stop)}` : '',
      fresh ? `Makes ${fresh} new sample${fresh === 1 ? '' : 's'}.` : '', news.length ? `New Test Method${news.length === 1 ? '' : 's'}: ${uq(news.map(c => c.name))}.` : '',
      words ? 'Words in a number column save as Text results.' : '', bad.length ? `<span class="fpr-warn">Left out, not readable: ${uq(bad)}.</span>` : '',
      d.unknown.length ? `<span class="fpr-warn">No formula or sample, or more than one, by this name: ${uq(d.unknown)}.</span>` : '',
      d.badDates ? `<span class="fpr-warn">${d.badDates} date${d.badDates === 1 ? '' : 's'} not readable, so the one below is used.</span>` : '',
      d.left.length ? `Columns left out: ${uq(d.left)}.` : ''].filter(Boolean).join(' ')}</div>`));
}
function _trsTestedBefore(sid, day) { return (db.testResults || []).some(t => t && t.sampleId === sid && !t.deletedAt && t.testDate && t.testDate < day); }
function _trsSave() {
  if (typeof flWriteRefused === 'function' && flWriteRefused('_trsSave()')) return false;
  const d = _trsRead(document.getElementById('trs-text')?.value), day = document.getElementById('trs-date')?.value || '';
  const rows = d ? d.rows.map(r => ({ ...r, date: _trsDay(r, day), vals: r.vals.filter(v => !v.bad) })).filter(r => r.vals.length) : [];
  if (!rows.length) { flRefuse('Paste your results first.', 'trs-text'); return false; }
  if (rows.some(r => !r.date)) { flRefuse('Give a test date.', 'trs-date'); return false; }
  if (d.hasTime && rows.some(r => r.time && r.date > flTodayIso())) { flRefuse('Set day 0 of the study: a pull would be in the future.', 'trs-date'); return false; }
  const block = _trsBlocker(d);
  if (block) { flRefuse(block); return false; }
  const who = typeof flMyName === 'function' ? (flMyName() || '') : '', made = new Map();
  let smpN = 0;
  const methodOf = c => { if (c.p) return c.p; if (!made.has(c.i)) made.set(c.i, createParameter({ name: c.name, type: c.type, ...(c.unit && c.type === 'scalar' ? { defaultUnit: c.unit } : {}) })); return made.get(c.i); };
  const sameUnit = (a, b) => !a || !b || a.toLowerCase().replace(/[\s·.]/g, '') === b.toLowerCase().replace(/[\s·.]/g, '');
  rows.slice().sort((a, b) => a.date.localeCompare(b.date)).forEach(r => {
    let smp = _trsSampleOf(r);
    // A stored sample starts with the study, not at its first pull.
    if (!smp) {
      const start = (r.time && _trsShift(r.date, r.time, -1)) || (r.store && rows.filter(x => x.f === r.f).map(x => x.date).concat(((_asmResGridSampleOf(r.f.id) || {}).preparedDate) || []).sort()[0]) || r.date;
      smp = createSample({ formulationId: r.f.id, name: `${r.f.name || r.f.uid} sample${r.store ? ', ' + r.store : ''}`, status: 'Prepared', preparedDate: start, preparedBy: who, quantity: '', unit: 'g', ...(r.time ? { studyStart: start } : {}), ...(r.store ? { storageCondition: r.store } : {}) }); smpN++;
    } else if (r.time && !smp.studyStart && !_trsTestedBefore(smp.id, _trsShift(r.date, r.time, -1))) {
      smp = updateSample(smp.id, { studyStart: _trsShift(r.date, r.time, -1) }) || smp;   // the day 0 just typed
    }
    // A sheet by sample ID with a storage the sample doesn't carry: the reading says it.
    const at = r.smp && r.store && _trsStoreKey(flStorageCondOf(r.smp)) !== _trsStoreKey(r.store) ? { conditions: { [FL_STORAGE_COND_KEY]: r.store } } : null;
    const measurements = r.vals.map(({ c, raw, text }) => {
      const p = methodOf(c), type = text ? 'categorical' : c.type, eq = _asmResGridEq(p), unit = type === 'scalar' ? c.unit || p.defaultUnit || '' : '';
      const spec = !text && sameUnit(c.unit, p.defaultUnit);
      return { id: uid(), type, valueType: type === 'categorical' ? 'Categorical' : 'Numerical', parameter: p.name, parameterId: p.id, value: raw, unit, method: p.defaultMethod || '',
        specRaw: spec ? p.specRaw || '' : '', acceptanceCriteria: spec ? p.acceptanceCriteria || null : null, notes: '',
        ...(type === 'ordinal' ? { scaleKey: p.scaleKey, scale: (TEST_ORDINAL_SCALES[p.scaleKey] || {}).values || [] } : {}), ...(at || {}), ...(eq ? { equipmentId: eq.id, instrument: eq.name || '' } : {}) };
    });
    if (typeof flStampOosReadings === 'function') flStampOosReadings(measurements, { equipmentId: '', instrument: '' }, null);
    createTestResult({ sampleId: smp.id, testDate: r.date, reportName: [(r.f && (r.f.name || r.f.uid)) || smp.uid, r.store || flStorageCondOf(smp), r.time ? `${r.time.u} ${r.time.n}` : '', r.date].filter(Boolean).join(' · '), templateId: null, performedBy: who, notes: r.notes, measurements });
  });
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.141bde4030", { defaultValue: "Saved {{p0}} report{{p1}}{{p2}}{{p3}}.", p0: rows.length, p1: rows.length === 1 ? '' : 's', p2: smpN ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.5f02f2fce6", { defaultValue: ", {{p0}} new sample{{p1}}", p0: smpN, p1: smpN === 1 ? '' : 's' }) : (`, ${smpN} new sample${smpN === 1 ? '' : 's'}`)) : '', p3: made.size ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.529f832fd4", { defaultValue: ", {{p0}} new Test Method{{p1}}", p0: made.size, p1: made.size === 1 ? '' : 's' }) : (`, ${made.size} new Test Method${made.size === 1 ? '' : 's'}`)) : '' }) : (`Saved ${rows.length} report${rows.length === 1 ? '' : 's'}${smpN ? `, ${smpN} new sample${smpN === 1 ? '' : 's'}` : ''}${made.size ? `, ${made.size} new Test Method${made.size === 1 ? '' : 's'}` : ''}.`)), 'success');
  setTimeout(() => navigate('testing'), 0);
  return true;
}

function trRemoveMeasRow(btn) {
  const tbody = document.getElementById('tr-meas-body');
  const mainCount = tbody.querySelectorAll('tr[data-row-idx]').length;
  if (mainCount <= 1) return;
  const mainTr = btn.closest('tr');
  const idx = mainTr?.dataset.rowIdx;
  if (idx != null) {
    _trMeasExpanded.delete(parseInt(idx, 10));
    document.querySelector(`#tr-meas-body tr[data-sub-for="${idx}"]`)?.remove();
  }
  mainTr?.remove();
}

// Rebuilds a row when the measurement type or ordinal scale changes,
// preserving parameter / spec / method / notes inputs the user already
// filled in. Preserves the row's index so sub-row links stay valid.
// Auto-expands the sub-row when switching INTO a complex type so the
// user can start typing immediately.
function trChangeMeasType(tr) {
  const newType = tr.querySelector('.tr-type')?.value || 'scalar';
  // A row turning ranked takes its Test Method's own scale before the pencil-hardness default (2 Dec: picking "Wick
  // mushrooming" with grades heavy..none opened the row on 6B..9H).
  const _libKey = newType === 'ordinal' && !tr.querySelector('.tr-scale')
    ? _trRowScaleKey({ parameter: tr.querySelector('.tr-param')?.value || '', parameterId: tr.dataset.paramId || '' }) : '';
  const newScaleKey = tr.querySelector('.tr-scale')?.value || _libKey || (newType === 'ordinal' ? 'pencil-hardness' : '');
  const idx = parseInt(tr.dataset.rowIdx, 10) || 0;
  const carry = {
    parameter: tr.querySelector('.tr-param')?.value || '',
    type: newType,
    scaleKey: newScaleKey,
    scale: newScaleKey ? TEST_ORDINAL_SCALES[newScaleKey].values : null,
    value: '',   // type changed — value semantics differ, clear it
    pointsRaw: '',
    binsRaw: '',
    unit: tr.querySelector('.tr-unit')?.value || '',
    specRaw: tr.querySelector('.tr-spec')?.value || '',
    method: tr.querySelector('.tr-method')?.value || '',
    notes: _trNotesEl(tr)?.value || '',
    alsoUsed: _trAlsoUsed(tr),
    instrument: tr.querySelector('.tr-inst-row')?.value || '',
    equipmentId: tr.querySelector('.tr-inst-row')?.dataset.equipmentId || '',
  };
  // Auto-expand on transition INTO complex types; collapse otherwise.
  if (newType === 'time_series' || newType === 'distribution') _trMeasExpanded.add(idx);
  else _trMeasExpanded.delete(idx);
  // Remove any existing sub-row before replacing the main row.
  document.querySelector(`#tr-meas-body tr[data-sub-for="${idx}"]`)?.remove();
  tr.outerHTML = trMeasRowHtml(carry, idx);
  const _re = document.querySelector(`#tr-meas-body tr[data-row-idx="${idx}"]`);
  if (_re) _trValidateAllRows(_re);
}

// The report name's kind from its parameters, in the order shown: one names it ("Viscosity"), two both
// ("Viscosity-pH"), more the first two and a count ("Viscosity-pH-and2more"). '' when none is filled in.
function _trParamsSlug(names) {
  const seen = new Set(), ps = [];
  (names || []).forEach(n => { const k = String(n || '').trim(); if (k && !seen.has(k.toLowerCase())) { seen.add(k.toLowerCase()); ps.push(k); } });
  if (!ps.length) return '';
  if (ps.length === 1) return _trSlugifyPanelName(ps[0], 25);
  const two = _trSlugifyPanelName(ps[0], 14) + '-' + _trSlugifyPanelName(ps[1], 14);
  return ps.length === 2 ? two : two + '-and' + (ps.length - 2) + 'more';
}

// Strip non-alphanumeric characters from a panel name and (optionally)
// truncate to keep the auto-generated report name filename-readable.
// "Latex Paint — Physical QC" → "LatexPaintPhysicalQC" (then capped).
function _trSlugifyPanelName(name, maxLen) {
  if (!name) return '';
  // Each word keeps a capital, so the joined name still reads ("Water activity" → WaterActivity, 17 Nov).
  let slug = String(name).split(/[^A-Za-z0-9]+/).filter(Boolean).map((w, i) => i ? w.charAt(0).toUpperCase() + w.slice(1) : w).join('');
  const cap = maxLen || 30;
  if (slug.length > cap) slug = slug.slice(0, cap);
  return slug;
}

// Build the auto-default report name base from sample UID + ISO date +
// optional kind string (already slugified by caller). Order: identity →
// timestamp → kind. Underscore separator means the whole string is safe
// to use verbatim as a filename or an Excel sheet name.
// Today as YYYY-MM-DD in the user's LOCAL time zone. toISOString() is UTC,
// which in the Americas' evening is already tomorrow (build 32i).
function _trTodayLocalIso(d) {
  d = d || new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function _trReportNameBase(sampleUid, isoDate, kindSlug) {
  return `${sampleUid}_${isoDate}_${kindSlug || 'Test'}`;
}

// Recompute the Report Name when the relevant context changes (panel
// loaded, first parameter typed, etc.). Three-tier precedence for the
// kind slug:
//   1. Loaded Test Panel name (when one is selected in the dropdown).
//   2. First non-empty .tr-param row's parameter name (covers the
//      ad-hoc "single measurement" case — far more informative than the
//      generic "Test" marker).
//   3. The literal "Test".
//
// Customization safety: the function bails out the moment
//   rname.value !== rname.dataset.autoDefault
// so anything the user typed is left alone. The dataset value gets
// rewritten in lockstep with the input value so chained context changes
// (load panel A → load panel B → type a row) all keep working.
function _trUpdateAutoReportName() {
  const rname = document.getElementById('tr-rname');
  if (!rname) return;
  if (_trFollowSuggestedName(rname)) return;
  if (rname.value !== (rname.dataset.autoDefault || '')) return;
  const m = rname.value.match(/^([^_]+)_(\d{4}-\d{2}-\d{2})_/);
  if (!m) return;
  // The date segment follows the Test Date field (build 32i), so a report
  // entered for another day doesn't carry today's date in its name.
  const sampleUid = m[1], isoDate = document.getElementById('tr-date')?.value || m[2];
  // Same-sample/same-day counter, recounted for the date actually in the
  // field (it used to keep the "_2" computed for today after the date moved).
  let counter = '';
  if (m[2] !== isoDate && typeof _trSampleId !== 'undefined' && _trSampleId) {
    const n = (db.testResults || []).filter(r => r.sampleId === _trSampleId && r.id !== _trEditingTestId && (r.testDate || '').slice(0, 10) === isoDate).length;
    counter = n > 0 ? `_${n + 1}` : '';
  } else {
    const counterMatch = rname.value.match(/_(\d+)$/);
    counter = counterMatch ? `_${counterMatch[1]}` : '';
  }
  // Decide which slug source wins.
  const tmplSel = document.getElementById('tr-tmpl-sel');
  const tmplId  = tmplSel?.value || '';
  let slug = '';
  if (tmplId) {
    const tmpl = (db.templates || []).find(t => t.id === tmplId);
    if (tmpl?.name) slug = _trSlugifyPanelName(tmpl.name, 30);
  }
  if (!slug) {
    // Fall back to first non-empty parameter input. The order here is
    // DOM order, which matches what the user sees on screen, so "first"
    // is unambiguous.
    // Every parameter, not the first only (dogfooding 26 Nov: a viscosity + pH report was named "…_Viscosity").
    slug = _trParamsSlug([...document.querySelectorAll('#tr-meas-body .tr-param')].map(el => (el.value || '').trim()));
  }
  if (!slug) slug = 'Test';
  const next = _trReportNameBase(sampleUid, isoDate, slug) + counter;
  rname.value = next;
  rname.dataset.autoDefault = next;
}

// ---- Report name suggestions (build 11p) ---------------------------------
// The form fills the automatic name (SAMP-0001_2026-10-01_Panel) and keeps it
// current until you type. Labs mostly name reports in a series instead —
// "Clarifying Shampoo QC — 2026-09-01" each month — so Suggest offers, in order:
//   • the series this sample's reports use, then its formula's (newest first):
//     a dated name gets the Test Date, a numbered one the next number;
//   • the loaded panel and the Test Date: "Viscosity Reference Check — 2026-10-01";
//   • the automatic name, which then follows panel and date changes again.
// Every suggestion is unique in the library (" (2)" otherwise).
const _TR_AUTO_NAME_RX = /^[^_]+_\d{4}-\d{2}-\d{2}_/;
function _trSuggestReportNames(ctx) {
  const date = ctx.date;
  const all = db.testResults || [];
  const taken = new Set(all.filter(r => r && r.id !== ctx.editingId).map(r => String(r.reportName || '').trim().toLowerCase()).filter(Boolean));
  const out = [];
  const add = (name) => {
    name = String(name || '').trim();
    if (!name) return;
    let pick = name;
    for (let k = 2; taken.has(pick.toLowerCase()) && k < 100; k++) pick = `${name} (${k})`;
    if (!out.includes(pick)) out.push(pick);
  };
  const sample = ctx.sampleId ? (db.samples || []).find(x => x.id === ctx.sampleId) : null;
  if (sample) {
    const newest = list => list.slice().sort(flNewestTest);
    const sibIds = new Set(sample.formulationId ? (db.samples || []).filter(x => x.formulationId === sample.formulationId && x.id !== sample.id).map(x => x.id) : []);
    const pool = [...newest(all.filter(r => r.sampleId === sample.id)), ...newest(all.filter(r => sibIds.has(r.sampleId)))];
    const series = new Map();
    pool.forEach(r => {
      const name = String(r.reportName || '').trim().replace(/\s*\(\d+\)$/, '');
      if (!name || _TR_AUTO_NAME_RX.test(name)) return;
      let m = /^(.*?\S)\s*[—–-]\s*\d{4}-\d{2}-\d{2}$/.exec(name);
      if (m) { const k = 'd:' + m[1].toLowerCase(); if (!series.has(k)) series.set(k, { text: `${m[1]} — ${date}` }); return; }
      m = /^(.*?)(\d+)$/.exec(name);
      if (m && m[1].trim()) {
        const k = 'n:' + m[1].toLowerCase(), g = series.get(k) || { stem: m[1], pad: m[2].length, max: 0 };
        g.max = Math.max(g.max, parseInt(m[2], 10)); series.set(k, g);
      }
    });
    [...series.values()].slice(0, 3).forEach(g => add(g.text || `${g.stem}${String(g.max + 1).padStart(g.pad, '0')}`));
  }
  if (ctx.panelName) add(`${ctx.panelName} — ${date}`);
  if (ctx.autoName) add(ctx.autoName);
  return out.slice(0, 6);
}
// The automatic name for the form as it stands (what _trUpdateAutoReportName
// would write into an untouched field).
function _trAutoReportNameNow() {
  const sample = _trSampleId ? (db.samples || []).find(x => x.id === _trSampleId) : null;
  if (!sample) return '';
  const date = document.getElementById('tr-date')?.value || _trTodayLocalIso();
  const tmplId = document.getElementById('tr-tmpl-sel')?.value || '';
  const tmpl = tmplId ? (db.templates || []).find(t => t.id === tmplId) : null;
  let slug = tmpl?.name ? _trSlugifyPanelName(tmpl.name, 30) : '';
  if (!slug) {
    const firstParam = [...document.querySelectorAll('#tr-meas-body .tr-param')].map(el => (el.value || '').trim()).find(Boolean);
    if (firstParam) slug = _trSlugifyPanelName(firstParam, 25);
  }
  const n = (db.testResults || []).filter(r => r.sampleId === sample.id && r.id !== _trEditingTestId && (r.testDate || '').slice(0, 10) === date).length;
  return _trReportNameBase(sample.uid || sample.id, date, slug || 'Test') + (n > 0 ? `_${n + 1}` : '');
}
function _trReportNameChoices() {
  const tmplId = document.getElementById('tr-tmpl-sel')?.value || '';
  const auto = _trAutoReportNameNow();
  const list = _trSuggestReportNames({
    sampleId: _trSampleId, editingId: _trEditingTestId, autoName: auto,
    date: document.getElementById('tr-date')?.value || _trTodayLocalIso(),
    panelName: tmplId ? ((db.templates || []).find(t => t.id === tmplId) || {}).name || '' : '',
  });
  return { list, auto };
}
function trSuggestReportName() {
  const inp = document.getElementById('tr-rname');
  if (!inp) return;
  const { list, auto } = _trReportNameChoices();
  if (!list.length) return;
  // Clicked again on our own suggestion → the next one; otherwise the first.
  const cur = list.indexOf(inp.value.trim());
  const at = cur >= 0 ? (cur + 1) % list.length : 0;
  inp.value = list[at];
  // The automatic name keeps following panel and date through its own path;
  // any other pick follows them here (_trFollowSuggestedName) until edited.
  inp.dataset.autoDefault = inp.value === auto ? auto : '';
  inp.dataset.suggested = inp.value === auto ? '' : inp.value;
  inp.dataset.suggestAt = String(at);
  inp.focus();
  inp.select();
}
// Test Date or panel changed and the field still holds a picked suggestion:
// re-pick the same one for the new date ("… QC — 2026-09-15" → "… — 2026-09-16").
function _trFollowSuggestedName(rname) {
  if (!rname.dataset.suggested || rname.value !== rname.dataset.suggested) return false;
  const v = _trReportNameChoices().list[+rname.dataset.suggestAt || 0];
  if (v) { rname.value = v; rname.dataset.suggested = v; }
  return true;
}

// A panel parameter as a blank editor row (type, unit, method and the
// inherited spec pre-filled). Shared by Load panel and Complete report.
function _trPanelRowDefaults(row) {
  return {
    parameter: row.parameter,
    parameterId: row.parameterId || '',
    type:      row.type || (row.valueType === 'Categorical' ? 'categorical' : 'scalar'),
    valueType: row.valueType || 'Numerical',
    value: '',
    unit:    row.unit    || '',
    method:  row.method  || '',
    specRaw: row.specRaw || (row.acceptanceCriteria && typeof _formatSpec === 'function'
                              ? _formatSpec(row.acceptanceCriteria, row.type || 'scalar')
                              : ''),
    notes:   row.notes   || ''
  };
}

// The panel's parameters a report doesn't have yet (by id, else by name).
function _trPanelMissing(tbody, tmpl) {
  const have = new Set();
  [...tbody.querySelectorAll('tr[data-row-idx]')].forEach(r => {
    if (r.dataset.paramId) have.add(r.dataset.paramId);
    const n = (r.querySelector('.tr-param') || {}).value; if (n) have.add(String(n).trim().toLowerCase());
  });
  return (tmpl.parameters || []).filter(p => !(p.parameterId && have.has(p.parameterId)) && !have.has(String(p.parameter || p.name || '').trim().toLowerCase()));
}
// Picking a panel (Jun, 8 Dec: "after a new panel is selected, should we prompt user to click on Load"). With no readings
// yet it loads at once: nothing to lose, and the starter rows were already replaced without a question. With readings,
// Load asks add-or-replace, so the pick only marks Load as the next step (blue, with a line beside it).
function _trPanelPicked() {
  const sel = document.getElementById('tr-tmpl-sel');
  const tbody = document.getElementById('tr-meas-body');
  if (!sel || !sel.value) { _trPanelLoadDone(); return; }
  const hasData = !!tbody && [...tbody.querySelectorAll('.tr-val')].some(i => String(i.value || '').trim());
  if (!hasData) { _trPanelLoadDone(); trLoadTemplate(); _trRefreshPanelConds(); return; }
  const btn = document.getElementById('tr-tmpl-load'), hint = document.getElementById('tr-tmpl-hint');
  if (btn) { btn.classList.remove('btn-secondary'); btn.classList.add('btn-primary'); }
  if (hint) hint.style.display = '';
}
function _trPanelLoadDone() {
  const btn = document.getElementById('tr-tmpl-load'), hint = document.getElementById('tr-tmpl-hint');
  if (btn) { btn.classList.remove('btn-primary'); btn.classList.add('btn-secondary'); }
  if (hint) hint.style.display = 'none';
}
function trLoadTemplate(_confirmed, mode) {
  const sel = document.getElementById('tr-tmpl-sel');
  const tmplId = sel?.value;
  if (!tmplId) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.ef21302241", { defaultValue: "Please select a panel first." }) : ('Please select a panel first.'))); return; }
  const tmpl = _trTemplateById(tmplId);
  if (!tmpl || !tmpl.parameters?.length) return;
  const tbody = document.getElementById('tr-meas-body');
  // Ask only when readings would be lost: rows a new report starts with (the sample's usual parameters, no values
  // yet) are replaced without a question.
  const hasData = [...tbody.querySelectorAll('.tr-val')].some(i => String(i.value || '').trim());
  // Add what's missing, keeping what was measured (customer drill, 29 Nov: Leo had KU, contrast and scrub on the rework
  // and needed the other five for the CoA; Replace was the only choice, and it would have wiped the three readings).
  if (mode === 'add') {
    const rows = tbody.querySelectorAll('tr[data-row-idx]').length;
    tbody.insertAdjacentHTML('beforeend', _trPanelMissing(tbody, tmpl).map((row, i) => trMeasRowHtml(_trPanelRowDefaults(row), rows + i)).join(''));
    tbody.dataset.loadedPanel = tmplId;   // its required check stays though the picker is cleared (Jun, 9 Dec)
    _trUpdateAutoReportName();
    return;
  }
  if (hasData && !_confirmed) {
    const miss = _trPanelMissing(tbody, tmpl).length;
    confirmDataAction(miss
      ? { title: 'Load panel', message: `This report has readings. Add the ${miss} parameter${miss === 1 ? '' : 's'} of "${esc(tmpl.name)}" it doesn't have, keeping them, or replace every row with the panel?`,
          confirmLabel: `Add the missing ${miss}`, onConfirm: () => trLoadTemplate(true, 'add'), secondaryLabel: 'Replace all', onSecondary: () => trLoadTemplate(true) }
      : { title: 'Replace measurements', message: `Replace current measurements with panel "${esc(tmpl.name)}"?`, confirmLabel: 'Replace', danger: true, onConfirm: () => trLoadTemplate(true) });
    return;
  }
  // Pull the template's `type` and `specRaw` into each row's defaults so
  // the measurement editor shows the inherited type + spec straight away.
  // The save path will detect "spec matches template" and skip persisting
  // it on the measurement (letting the resolver inherit at read time).
  // Rows the panel doesn't have go, and say so (DF-1215b L6: a prefilled viscosity row vanished without a word).
  const _inPanel = new Set(tmpl.parameters.map(r => String(r.parameter || r.name || '').trim().toLowerCase()));
  const _dropped = [...new Set([...tbody.querySelectorAll('tr[data-row-idx]')].map(tr => String((tr.querySelector('.tr-param') || {}).value || '').trim())
    .filter(n => n && !_inPanel.has(n.toLowerCase())))];
  tbody.dataset.loadedPanel = tmplId;
  tbody.innerHTML = tmpl.parameters.map((row, i) => trMeasRowHtml(_trPanelRowDefaults(row), i)).join('');
  // The rows came from this panel now, not from the earlier report the banner names (dogfooding 3 Dec: "Rows from
  // Burn test, W-8" stayed up over the Candle burn QC rows).
  document.getElementById('tr-prefill-banner')?.remove();
  if (_dropped.length && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.63b8d36bad", { defaultValue: "Not on {{p0}}, so removed: {{p1}}{{p2}}. Add a row to keep one.", p0: tmpl.name, p1: _dropped.slice(0, 3).join(', '), p2: _dropped.length > 3 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing.message.toast.c5dac28463", { defaultValue: "+{{p0}} more", p0: _dropped.length - 3 }) : (` +${_dropped.length - 3} more`)) : '' }) : (`Not on ${tmpl.name}, so removed: ${_dropped.slice(0, 3).join(', ')}${_dropped.length > 3 ? ` +${_dropped.length - 3} more` : ''}. Add a row to keep one.`)), 'info', { duration: 7000 });
  // Defer to the shared auto-name updater — it knows the precedence
  // (panel > first parameter > 'Test') and the customization guard.
  _trUpdateAutoReportName();
  // Position the view at the TOP of the freshly-loaded list — reset the
  // measurements scroll region and bring its header into view so a large
  // panel doesn't leave the user staring at the last row (browser scroll-
  // anchoring could otherwise jump here when the row count changes).
  requestAnimationFrame(() => {
    const scroll = document.getElementById('tr-meas-scroll');
    if (scroll) { scroll.scrollTop = 0; scroll.scrollLeft = 0; }
    document.getElementById('tr-meas-header')?.scrollIntoView({ block: 'start' });
  });
}
