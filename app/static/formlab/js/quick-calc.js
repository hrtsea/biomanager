var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// Quick calc (build 37k): press "=" in any number box.
// ------------------------------------------------------------
// A small line opens under the box. Type math (250*0.35, (12.4+11.9)/3,
// 5% of 400) and/or a quantity with a unit (12 lb, 2 lb + 300 g, 75 °F);
// Enter writes the result into the box in the box's own unit, Esc cancels.
// No per-box wiring: one focus listener covers every <input type="number">
// in the app, so new views get it for free.
//
// Why a line and not math typed into the box itself: a number box throws
// away anything that isn't a number ("250*0.35" reads back as ""), and
// changing ~100 boxes to text boxes would touch every form's validation.
//
// The unit a box is in comes from the unit control next to it (the
// composition row's unit, the lot's quantity unit, a blend row's unit …):
// see _qcTargetUnit. Mass↔volume needs a density, taken from the row's
// ingredient when the row knows it (formula editor rows, lots), else the
// line says so instead of guessing. Math is parsed here; nothing is eval'd.
// ============================================================

// ---- Units ------------------------------------------------------------
// Mass / volume / length (and the workspace's custom units) come from cost.js.
// A few more dimensions that show up in lab boxes, local to the calculator.
const _QC_EXTRA = {
  time:     { s: 1, min: 60, h: 3600, d: 86400 },
  pressure: { mPa: 1e-3, Pa: 1, kPa: 1e3, MPa: 1e6, GPa: 1e9, bar: 1e5, mbar: 100, psi: 6894.757, atm: 101325, mmHg: 133.322 },
};
const _QC_TEMP = ['°C', '°F', 'K'];
// What people type → the unit key the app uses.
const _QC_ALIAS = {
  lbs: 'lb', pound: 'lb', pounds: 'lb', ounce: 'oz', ounces: 'oz', gram: 'g', grams: 'g',
  kilogram: 'kg', kilograms: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', milligram: 'mg', milligrams: 'mg',
  ml: 'mL', millilitre: 'mL', milliliter: 'mL', millilitres: 'mL', milliliters: 'mL', cc: 'mL',
  l: 'L', litre: 'L', liter: 'L', litres: 'L', liters: 'L', ul: 'µL', μl: 'µL', μL: 'µL',
  kpa: 'kPa', gallon: 'gal', gallons: 'gal', floz: 'fl_oz', 'fl.oz': 'fl_oz', quart: 'qt', quarts: 'qt', pint: 'pt', pints: 'pt',
  f: '°F', degf: '°F', fahrenheit: '°F', c: '°C', degc: '°C', celsius: '°C', kelvin: 'K', k: 'K',
  sec: 's', secs: 's', second: 's', seconds: 's', mins: 'min', minute: 'min', minutes: 'min',
  hr: 'h', hrs: 'h', hour: 'h', hours: 'h', day: 'd', days: 'd',
  inch: 'in', inches: 'in', foot: 'ft', feet: 'ft', meter: 'm', metre: 'm', meters: 'm', metres: 'm',
};
// Normalize a typed unit to a known key, or null. Exact match first (so "m"
// is metres and "mL" stays mL), then the aliases, then case-insensitive, but
// never across a letter whose case is an SI prefix: "Mg" is not mg, "mM" is
// not mm, "mPa" is not MPa.
const _QC_PREFIX_LETTERS = 'mupgkndcta';
function _qcUnitKey(raw) {
  if (raw == null) return null;
  let u = String(raw).trim().replace(/μ/g, 'µ').replace(/^deg\s*/i, 'deg').replace(/\s+/g, ' ');
  if (!u) return null;
  if (u === 'fl oz') u = 'fl_oz';
  if (/^°\s*[cCfF]$/.test(u)) u = '°' + u.slice(-1).toUpperCase();
  if (_qcDim(u)) return u;
  const low = u.toLowerCase();
  // Own keys only: "constructor" / "__proto__" must not resolve to Object's.
  if (Object.prototype.hasOwnProperty.call(_QC_ALIAS, u)) return _QC_ALIAS[u];
  if (Object.prototype.hasOwnProperty.call(_QC_ALIAS, low)) return _QC_ALIAS[low];
  for (const k of _qcAllUnits()) {
    if (k.toLowerCase() !== low) continue;
    let safe = true;
    for (let i = 0; i < k.length; i++) if (k[i] !== u[i] && _QC_PREFIX_LETTERS.includes(k[i].toLowerCase())) { safe = false; break; }
    if (safe) return k;
  }
  return null;
}
function _qcAllUnits() {
  const out = [];
  try { out.push(...Object.keys(getMassUnits()), ...Object.keys(getVolUnits()), ...Object.keys(getLengthUnits())); } catch (_) {}
  Object.values(_QC_EXTRA).forEach(t => out.push(...Object.keys(t)));
  return out.concat(_QC_TEMP);
}
// { dim, f } where f converts one unit to the dimension's base; temperature
// is affine, so it gets dim 'temp' and no factor.
function _qcDim(u) {
  if (!u || typeof u !== 'string') return null;
  if (_QC_TEMP.includes(u)) return { dim: 'temp' };
  // The unit tables are plain objects, so `in` also finds "constructor" and
  // friends; only a real positive factor counts as a unit.
  const ok = (dim, f) => (typeof f === 'number' && isFinite(f) && f > 0) ? { dim, f } : null;
  try {
    if (isMassUnit(u)) return ok('mass', massToKg(u));
    if (isVolUnit(u)) return ok('vol', volToL(u));
    if (isLengthUnit(u)) return ok('length', lengthToM(u));
  } catch (_) {}
  for (const [dim, t] of Object.entries(_QC_EXTRA)) if (Object.prototype.hasOwnProperty.call(t, u)) return ok(dim, t[u]);
  return null;
}
function _qcTempToK(v, u) { return u === 'K' ? v : u === '°C' ? v + 273.15 : (v - 32) * 5 / 9 + 273.15; }
function _qcKToTemp(k, u) { return u === 'K' ? k : u === '°C' ? k - 273.15 : (k - 273.15) * 9 / 5 + 32; }

// Convert v from one unit to another; density in kg/L bridges mass↔volume.
// Throws a message a person can act on.
function flQcConvert(v, from, to, dens) {
  if (from === to) return v;
  const a = _qcDim(from), b = _qcDim(to);
  if (!a) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.e76c17099a", { defaultValue: "\"{{p0}}\" isn't a unit TTLab knows", p0: from }) : (`"${from}" isn't a unit TTLab knows`)));
  if (!b) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.8892d3cd14", { defaultValue: "this box is in {{p0}}, which {{p1}} can't convert to", p0: to, p1: from }) : (`this box is in ${to}, which ${from} can't convert to`)));
  if (a.dim === 'temp' && b.dim === 'temp') {
    const k = _qcTempToK(v, from);
    if (!isFinite(k)) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.44acfe14e5", { defaultValue: "The result is too large" }) : ('The result is too large')));
    if (k < 0) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.da1503bd83", { defaultValue: "{{p0}} {{p1}} is below absolute zero", p0: v, p1: from }) : (`${v} ${from} is below absolute zero`)));
    return _qcKToTemp(k, to);
  }
  if (a.dim === b.dim) return v * a.f / b.f;
  if ((a.dim === 'mass' && b.dim === 'vol') || (a.dim === 'vol' && b.dim === 'mass')) {
    if (!(dens > 0)) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.5237cae6c9", { defaultValue: "{{p0}} → {{p1}} needs a density, and this row doesn't have one", p0: from, p1: to }) : (`${from} → ${to} needs a density, and this row doesn't have one`)));
    return a.dim === 'mass' ? (v * a.f / dens) / b.f : (v * a.f * dens) / b.f;
  }
  throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.53660c1559", { defaultValue: "{{p0}} can't convert to {{p1}}", p0: from, p1: to }) : (`${from} can't convert to ${to}`)));
}

// ---- Math -------------------------------------------------------------
// + − × ÷ ^ ( ), unary minus, "of" (= ×), thousands commas (1,250). A number
// may carry a unit ("2 lb"); it is converted to the box's unit where it
// stands, so "2 lb + 300 g" adds up in grams. A temperature only converts on
// its own (75 °F), never inside a sum.
// Percent, the way a calculator reads it:
//   5% of 400 = 20 · 400*5% = 20 · 200 + 10% = 220 (x ± y% = x·(1 ± y/100)).
//   In a box that is itself a percentage (wt%, purity, margin), "12.5%" is
//   12.5, not 0.125: opts.pctBox. "5% of 30" there is still 1.5.
// opts.decimalComma: the person's locale writes 1,25 for 1.25; then a comma
// is the decimal point and there are no thousands commas.
function flQcEvaluate(text, target, dens, opts) {
  opts = opts || {};
  const src = String(text == null ? '' : text).trim().replace(/^=/, '').trim();
  if (!src) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.8abe036d38", { defaultValue: "Type a number or a sum" }) : ('Type a number or a sum')));
  if (src.length > 200) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.5b067afee4", { defaultValue: "That is too long for a quick calculation" }) : ('That is too long for a quick calculation')));
  const toks = [];
  const num = opts.decimalComma ? '\\d*[.,]\\d+|\\d+[.,]?\\d*' : '\\d{1,3}(?:,\\d{3})+(?:\\.\\d*)?|\\d*\\.\\d+|\\d+\\.?\\d*';
  const re = new RegExp('\\s*(?:(' + num + ')(?:[eE]([+-]?\\d+))?|(\\*\\*|[-+*\\/^()%×÷x·−–])|(of)\\b|(°\\s*[CFcf]|fl\\s+oz|[A-Za-zµμ°][A-Za-z0-9µμ°_.]*(?:-[A-Za-z0-9µμ°_.]+)*))', 'y');
  let i = 0;
  while (i < src.length) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m || m[0].trim() === '' && re.lastIndex === i) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.1831f64567", { defaultValue: "Can't read \"{{p0}}\"", p0: src.slice(i).trim().slice(0, 12) }) : (`Can't read "${src.slice(i).trim().slice(0, 12)}"`)));
    const at = i;
    i = re.lastIndex;
    // A hyphen belongs to the unit when the whole thing is a unit (a custom
    // "pail-5gal"). "kg-500" is kg minus 500, but only when what follows the
    // hyphen is a plain number: "drum-200L" (say, a deleted custom unit) is
    // an error, never a silent "drum minus 200 L".
    if (m[5] != null && m[5].includes('-') && !_qcUnitKey(m[5])) {
      const parts = m[5].split('-');
      if (parts.length !== 2 || !/^\d+(\.\d+)?$/.test(parts[1])) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.e76c17099a", { defaultValue: "\"{{p0}}\" isn't a unit TTLab knows", p0: m[5] }) : (`"${m[5]}" isn't a unit TTLab knows`)));
      i = src.indexOf(parts[0], at) + parts[0].length;
      m[5] = parts[0];
    }
    if (m[1] != null) toks.push({ t: 'n', v: parseFloat((opts.decimalComma ? m[1].replace(',', '.') : m[1].replace(/,/g, '')) + (m[2] ? 'e' + m[2] : '')) });
    else if (m[3] != null) toks.push({ t: 'op', v: ({ '**': '^', '×': '*', 'x': '*', '·': '*', '÷': '/', '−': '-', '–': '-' })[m[3]] || m[3] });
    else if (m[4] != null) toks.push({ t: 'op', v: '*', of: true });
    else if (m[5] != null) {
      const prev = toks[toks.length - 1];
      if (!prev || (prev.t !== 'n' && !(prev.t === 'op' && prev.v === ')'))) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.2748bafc7c", { defaultValue: "\"{{p0}}\" needs a number before it", p0: m[5] }) : (`"${m[5]}" needs a number before it`)));
      const key = _qcUnitKey(m[5]);
      if (!key) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.e76c17099a", { defaultValue: "\"{{p0}}\" isn't a unit TTLab knows", p0: m[5] }) : (`"${m[5]}" isn't a unit TTLab knows`)));
      toks.push({ t: 'u', v: key });
    }
  }
  const units = toks.filter(t => t.t === 'u');
  if (units.length && !target) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.25cdf51e76", { defaultValue: "This box has no unit next to it, so there is nothing to convert to" }) : ('This box has no unit next to it, so there is nothing to convert to')));
  if (units.some(u => _QC_TEMP.includes(u.v))) {
    if (!(toks.length === 2 && toks[0].t === 'n') && !(toks.length === 3 && (toks[0].v === '-' || toks[0].v === '+') && toks[1].t === 'n'))
      throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.86c2913f39", { defaultValue: "Convert a temperature on its own, like 75 °F" }) : ('Convert a temperature on its own, like 75 °F')));
    const v = toks.length === 3 && toks[0].v === '-' ? -toks[1].v : toks[toks.length - 2].v;
    const out = flQcConvert(v, toks[toks.length - 1].v, target, dens);
    if (!isFinite(out)) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.44acfe14e5", { defaultValue: "The result is too large" }) : ('The result is too large')));
    return out;
  }
  let p = 0;
  const peek = () => toks[p], take = () => toks[p++];
  const want = (v) => { const t = take(); if (!t || t.v !== v) throw new Error(v === ')' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.e6661a8a21", { defaultValue: "A bracket is not closed" }) : ('A bracket is not closed')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.23b9e3114d", { defaultValue: "Unexpected end" }) : ('Unexpected end'))); };
  function primary() {
    const t = take();
    if (!t) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.d820b9bbfe", { defaultValue: "Unfinished sum" }) : ('Unfinished sum')));
    let v;
    if (t.t === 'n') v = t.v;
    else if (t.v === '(') { v = sum(); want(')'); }
    else if (t.v === '-') return -power();
    else if (t.v === '+') return power();
    else throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.323491e694", { defaultValue: "\"{{p0}}\" is in the wrong place", p0: t.v }) : (`"${t.v}" is in the wrong place`)));
    for (;;) {   // postfix: unit, %
      const n = peek();
      if (n && n.t === 'u') { take(); v = flQcConvert(v, n.v, target, dens); continue; }
      if (n && n.v === '%') {
        take();
        const after = peek();
        if (opts.pctBox && !(after && after.of)) continue;   // "12.5%" in a wt% box is 12.5
        v = v / 100; continue;
      }
      return v;
    }
  }
  function power() { const b = primary(); if (peek() && peek().v === '^') { take(); return Math.pow(b, power()); } return b; }
  function product() {
    let v = power();
    while (peek() && (peek().v === '*' || peek().v === '/')) {
      const op = take().v, r = power();
      if (op === '/' && r === 0) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.d502383657", { defaultValue: "Can't divide by zero" }) : ("Can't divide by zero")));
      v = op === '*' ? v * r : v / r;
    }
    return v;
  }
  // "x + y%" / "x - y%": a percentage OF x, as calculators read it.
  const pctTerm = () => !opts.pctBox && toks[p] && toks[p].t === 'n' && toks[p + 1] && toks[p + 1].v === '%' &&
    (!toks[p + 2] || toks[p + 2].v === '+' || toks[p + 2].v === '-' || toks[p + 2].v === ')');
  function sum() {
    let v = product();
    while (peek() && (peek().v === '+' || peek().v === '-')) {
      const op = take().v;
      if (pctTerm()) { const y = take().v; take(); v = v * (1 + (op === '+' ? y : -y) / 100); continue; }
      const r = product();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  const out = sum();
  if (p < toks.length) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.323491e694", { defaultValue: "\"{{p0}}\" is in the wrong place", p0: toks[p].v }) : (`"${toks[p].v}" is in the wrong place`)));
  if (!isFinite(out)) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.44acfe14e5", { defaultValue: "The result is too large" }) : ('The result is too large')));
  return out;
}

// How many significant digits the person typed in their longest number:
// "1.2345678*2" → 8. Rounding never drops precision someone typed on purpose.
function _qcTypedSig(text) {
  let most = 0;
  (String(text || '').replace(/,(?=\d{3})/g, '').replace(/(\d),(\d)/g, '$1.$2').match(/\d*\.?\d+/g) || []).forEach(n => {
    const d = n.replace('.', '').replace(/^0+/, '');
    most = Math.max(most, d.length);
  });
  return most;
}
// Round a result the way a person would write it (37k): 6 significant
// digits, or more if the person typed more, and always every integer digit.
// So 12 lb → 5.44311 kg and 1 gal → 15.5202 kg (not 5.44310844, 15.520181),
// 1.2345678*2 keeps its 8 digits, 123456*789 stays 97406784, and float
// noise goes (0.1+0.2 → 0.3). The box's step is NOT used: a composition row
// has step 0.001, which would turn "150 mg" into 0 kg, and a value set from
// script is kept whatever the step says.
function flQcRound(v, step, text) {
  if (!isFinite(v)) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.44acfe14e5", { defaultValue: "The result is too large" }) : ('The result is too large')));
  if (v === 0) return 0;
  const intDigits = Math.max(1, Math.floor(Math.log10(Math.abs(v))) + 1);
  const sig = Math.min(17, Math.max(6, _qcTypedSig(text), intDigits));
  let r = Number(v.toPrecision(sig));
  if (r !== 0 && Math.abs(r) < 1e21) r = Number(r.toFixed(Math.min(15, Math.max(0, sig - 1 - Math.floor(Math.log10(Math.abs(r)))))));
  return Object.is(r, -0) ? 0 : r;
}

// ---- Context: which unit is this box in, and what density applies ----
const _QC_UNIT_RE = /unit/i, _QC_NOT_UNIT_RE = /cost|ccy|curr|price/i;
// The box's unit. In order:
//   data-unit="kg" on the box (or on a static unit label's box);
//   data-unit-from="#sm-unit": another control that holds it;
//   the nearest unit control AFTER the box and before the next number box,
//   searched up to the row / form group (a "value [unit]" pair). Stopping at
//   the next number box keeps a neighbouring field's unit out of it: a
//   density box must not read the measured-volume unit two boxes along.
// A known unit comes back normalized; any other (wt%, ppm, each) comes back
// as written, so a conversion into it can say "this box is in wt%".
function _qcTargetUnit(input) {
  if (!input) return null;
  const norm = (v) => { const t = String(v == null ? '' : v).trim(); return t ? (_qcUnitKey(t) || t) : null; };
  if (input.dataset && input.dataset.unit) return norm(input.dataset.unit);
  if (input.dataset && input.dataset.unitFrom) {
    let src = null; try { src = document.querySelector(input.dataset.unitFrom); } catch (_) {}
    return src ? norm(src.value) : null;
  }
  // A money box ("Unit cost (per kg)") has no quantity unit.
  if (_QC_NOT_UNIT_RE.test(input.id + ' ' + input.className + ' ' + (input.name || ''))) return null;
  const FOLLOWING = 4;   // Node.DOCUMENT_POSITION_FOLLOWING
  let el = input.parentElement;
  for (let depth = 0; el && depth < 4; depth++, el = el.parentElement) {
    const nextNum = [...el.querySelectorAll('input[type=number]')].find(n => n !== input && (input.compareDocumentPosition(n) & FOLLOWING));
    const cand = [...el.querySelectorAll('select, input:not([type=number])')].find(c =>
      (input.compareDocumentPosition(c) & FOLLOWING) &&
      !(nextNum && (nextNum.compareDocumentPosition(c) & FOLLOWING)) &&
      _QC_UNIT_RE.test((c.id || '') + ' ' + (c.className || '') + ' ' + (c.name || '')) &&
      !_QC_NOT_UNIT_RE.test((c.id || '') + ' ' + (c.className || '')));
    if (cand) return norm(cand.value);
    if (el.matches && el.matches('tr, .form-group, label, .modal-body, form')) break;
  }
  return null;
}
// A box that is itself a percentage: its unit ends in % (wt%, vol%, %), it
// tops out at 100 (purity), or its label says so ("Target margin (%)").
function _qcIsPercentBox(input, target) {
  if (target && /%$/.test(target)) return true;
  if (input && input.max === '100') return true;
  const g = input && input.closest && input.closest('.form-group');
  const lab = g && g.querySelector('label');
  return !!(lab && /%/.test(lab.textContent || ''));
}
function _qcDecimalComma() {
  try { return (new Intl.NumberFormat().formatToParts(1.5).find(x => x.type === 'decimal') || {}).value === ','; } catch (_) { return false; }
}
function _qcDensity(input) {
  try {
    const host = input.closest('[data-ing]');
    const ingId = (input.dataset && input.dataset.ing) || (host && host.dataset.ing);
    if (ingId && typeof rowDensityKgPerL === 'function') return rowDensityKgPerL('i:' + ingId);
    const tr = input.closest('tr');
    const pick = tr && tr.querySelector('select.ff-ing');
    if (pick && pick.value && typeof rowDensityKgPerL === 'function') {
      const [kind, id] = pick.value.split(':');
      return rowDensityKgPerL((kind === 'sub' ? 'f:' : 'i:') + id);
    }
  } catch (_) {}
  return null;
}

// ---- UI ---------------------------------------------------------------
let _qcChip = null, _qcPop = null, _qcFor = null;
function _qcEligible(el) {
  return !!(el && el.tagName === 'INPUT' && el.type === 'number' && !el.disabled && !el.readOnly && el.offsetParent !== null);
}
function _qcPlaceChip(input) {
  if (!_qcChip) {
    _qcChip = document.createElement('button');
    _qcChip.type = 'button';
    _qcChip.className = 'fl-qc-chip';
    _qcChip.textContent = '=';
    _qcChip.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.attr.title.187c3755e8", { defaultValue: "Calculate or convert units (or press = in the box)" }) : ('Calculate or convert units (or press = in the box)'));
    _qcChip.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.js.text.b8c60e36d0", { defaultValue: "Calculate" }) : ('Calculate')));
    _qcChip.tabIndex = -1;   // "=" on the keyboard is the keyboard way in
    _qcChip.addEventListener('mousedown', e => e.preventDefault());   // keep the box focused
    _qcChip.addEventListener('click', () => { if (_qcFor) flQcOpen(_qcFor); });
    document.body.appendChild(_qcChip);
  }
  const r = input.getBoundingClientRect();
  // Too narrow to share with a chip (it would sit on the digits).
  if (r.width < 80) { _qcHideChip(); return; }
  // Inside the box against its edge (build 11z). It used to sit 22 px in from
  // the right, room for spinner arrows the app has long hidden, so in a narrow
  // box it read as centred. Sized to the box, so a short table cell still
  // holds all of it. Sits on the side the number isn't: most boxes are
  // left-aligned (chip at the right); quantity boxes are right-aligned.
  const cs = getComputedStyle(input);
  const size = Math.max(14, Math.min(18, Math.round(r.height) - 8));
  const atLeft = cs.textAlign === 'right' || cs.textAlign === 'end';
  const left = atLeft ? r.left + (parseFloat(cs.borderLeftWidth) || 0) + 3 : r.right - (parseFloat(cs.borderRightWidth) || 0) - 3 - size;
  const top = r.top + (r.height - size) / 2;
  // Only where ALL of that spot is visible: a box half scrolled under a
  // modal's header or footer, or a sticky bar, gets no chip, not half of one.
  const inBox = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === input || h === _qcChip || input.contains(h)); };
  if (![[left + 2, top + 2], [left + size - 2, top + 2], [left + 2, top + size - 2], [left + size - 2, top + size - 2]].every(([x, y]) => inBox(x, y))) { _qcHideChip(); return; }
  _qcChip.hidden = false;
  Object.assign(_qcChip.style, { top: top + 'px', left: left + 'px', width: size + 'px', height: size + 'px', lineHeight: (size - 2) + 'px', fontSize: (size - 6) + 'px' });
  // Keep the digits out from under it while it shows.
  if (_qcRoomFor && _qcRoomFor !== input) _qcFreeRoom();
  _qcRoomFor = input;
  input.classList.add(atLeft ? 'fl-qc-room-l' : 'fl-qc-room-r');
  input.style.setProperty('--fl-qc-room', (size + 6) + 'px');
}
let _qcRoomFor = null;
function _qcFreeRoom() {
  if (!_qcRoomFor) return;
  _qcRoomFor.classList.remove('fl-qc-room-l', 'fl-qc-room-r');
  _qcRoomFor.style.removeProperty('--fl-qc-room');
  _qcRoomFor = null;
}
function _qcHideChip() { if (_qcChip) _qcChip.hidden = true; _qcFreeRoom(); }


function flQcOpen(input) {
  if (!_qcEligible(input)) return;
  _qcFor = input;
  _qcHideChip();
  const target = _qcTargetUnit(input);
  const dens = _qcDensity(input);
  const opts = { pctBox: _qcIsPercentBox(input, target), decimalComma: _qcDecimalComma() };
  const min = input.min !== '' ? parseFloat(input.min) : NaN, max = input.max !== '' ? parseFloat(input.max) : NaN;
  if (!_qcPop) {
    _qcPop = document.createElement('div');
    _qcPop.className = 'fl-qc-pop';
    _qcPop.setAttribute('role', 'dialog');
    _qcPop.innerHTML = `<div class="fl-qc-row"><span class="fl-qc-eq" aria-hidden="true">=</span><input type="text" class="fl-qc-in" autocomplete="off" spellcheck="false" aria-label="${flMsg('ui.calc.input_aria', null, "Calculation")}" /><button type="button" class="fl-qc-x" title="${flMsg('ui.calc.close_title', null, "Close (Esc)")}" aria-label="${flMsg('ui.calc.close_aria', null, "Close calculator")}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>
      <div class="fl-qc-out" aria-live="polite"></div>
      <div class="fl-qc-hint"></div>`;
    // Clicks on the line's own text must not blur the calculation away.
    _qcPop.addEventListener('mousedown', (e) => { if (!e.target.classList.contains('fl-qc-in')) e.preventDefault(); });
    // × closes like Esc: nothing written, focus back in the box.
    _qcPop.querySelector('.fl-qc-x').addEventListener('click', () => flQcClose(true));
    document.body.appendChild(_qcPop);
  }
  const box = _qcPop.querySelector('.fl-qc-in'), out = _qcPop.querySelector('.fl-qc-out');
  const tdim = target ? _qcDim(target) : null;
  _qcPop.querySelector('.fl-qc-hint').textContent = tdim
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.text.assigned.b8b276d0d3", { defaultValue: "+ − × ÷ ^ ( ) % · units convert to {{p0}}: 12 lb, 2 lb + 300 g{{p1}} · Enter to use, Esc to cancel", p0: target, p1: tdim.dim === 'temp' ? ', 75 °F' : '' }) : (`+ − × ÷ ^ ( ) %  ·  units convert to ${target}: 12 lb, 2 lb + 300 g${tdim.dim === 'temp' ? ', 75 °F' : ''}  ·  Enter to use, Esc to cancel`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.text.assigned.6ce3749a88", { defaultValue: "+ − × ÷ ^ ( ) %, e.g. 250*0.35 or 5% of 400 · Enter to use, Esc to cancel" }) : ('+ − × ÷ ^ ( ) %, e.g. 250*0.35 or 5% of 400  ·  Enter to use, Esc to cancel'));
  const preview = () => {
    try {
      if (!box.value.trim()) { out.textContent = ''; out.className = 'fl-qc-out'; return null; }
      const raw = flQcEvaluate(box.value, target, dens, opts);
      const v = flQcRound(raw, input.step, box.value);
      // The box's own limits: a negative quantity or a purity over 100 is
      // refused here rather than written in.
      if (isFinite(min) && v < min) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.e092dccef4", { defaultValue: "{{p0}} is below this box's minimum ({{p1}})", p0: v, p1: min }) : (`${v} is below this box's minimum (${min})`)));
      if (isFinite(max) && v > max) throw new Error((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.message.error.fae22eaa67", { defaultValue: "{{p0}} is above this box's maximum ({{p1}})", p0: v, p1: max }) : (`${v} is above this box's maximum (${max})`)));
      // "≈" when rounding changed the value, so a rounded answer never passes
      // for an exact one; the title carries the unrounded figure.
      const exact = Number(raw.toPrecision(12)) === v;
      out.textContent = (exact ? '= ' : '≈ ') + v.toLocaleString(undefined, { maximumFractionDigits: 10 }) + (target ? ' ' + target : '');
      out.title = exact ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.attr.title.503e1952d7", { defaultValue: "Unrounded: {{p0}}", p0: Number(raw.toPrecision(12)) }) : ('Unrounded: ' + Number(raw.toPrecision(12))));
      out.className = 'fl-qc-out ok';
      return v;
    } catch (e) { out.textContent = e.message; out.className = 'fl-qc-out err'; return null; }
  };
  box.value = input.value || '';
  box.oninput = preview;
  box.onkeydown = (e) => {
    if (e.key === '=' && e.repeat) { e.preventDefault(); return; }   // a held "=" from opening it
    if (e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      const v = preview();
      if (v == null) return;
      // The form redrew while the line was open (a sync repaint, a row
      // re-render): writing into the old box would silently lose the value.
      if (!input.isConnected) { out.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.quick-calc.text.assigned.a94510798c", { defaultValue: "The form changed underneath. Close this and try again." }) : ('The form changed underneath. Close this and try again.')); out.className = 'fl-qc-out err'; return; }
      input.value = String(v);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      flQcClose(true);
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();   // never close the modal underneath
      flQcClose(true);
    }
  };
  box.onblur = () => setTimeout(() => { if (_qcPop && !_qcPop.contains(document.activeElement)) flQcClose(false); }, 0);
  preview();
  _qcPop.classList.add('on');
  _qcPlacePop(input);
  box.focus();
  const n = box.value.length; box.setSelectionRange(n, n);   // caret at the end: "=" then "*2"
}
// Under the box; above it when there is no room below. Re-run on scroll, so
// the line follows its box (a phone scrolls the page for the keyboard).
function _qcPlacePop(input) {
  if (!_qcPop || !input) return;
  const r = input.getBoundingClientRect();
  const w = Math.max(240, Math.min(360, r.width + 120));
  _qcPop.style.width = w + 'px';
  const ph = _qcPop.getBoundingClientRect().height;
  let top = r.bottom + 4;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 4);
  _qcPop.style.top = top + 'px';
  _qcPop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
}
function flQcClose(refocus) {
  if (_qcPop) _qcPop.classList.remove('on');
  const input = _qcFor;
  if (refocus && input && input.isConnected) input.focus();
}

(function _qcInstall() {
  if (typeof document === 'undefined') return;
  document.addEventListener('keydown', (e) => {
    if (e.key !== '=' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!_qcEligible(e.target)) return;
    e.preventDefault();          // "=" can't be typed into a number box anyway
    flQcOpen(e.target);
  }, true);
  document.addEventListener('focusin', (e) => {
    if (_qcEligible(e.target)) {
      const box = e.target;
      _qcFor = box; _qcPlaceChip(box);
      // A dialog still rising (fl-modal-rise) moves the box after focus: the chip was placed where the box started and
      // sat in the footer, 300 px below it (DF-1214c #2). Place it again once whatever is moving the box has settled.
      const moving = typeof document.getAnimations === 'function'
        ? document.getAnimations().filter(a => { const t = a.effect && a.effect.target; return t && t.contains && t.contains(box); }) : [];
      if (moving.length) Promise.all(moving.map(a => a.finished.catch(() => {}))).then(() => { if (document.activeElement === box) _qcPlaceChip(box); });
    } else if (!(_qcChip && e.target === _qcChip)) _qcHideChip();
  });
  document.addEventListener('focusout', (e) => { if (e.target === _qcFor) setTimeout(() => { if (document.activeElement !== _qcFor) _qcHideChip(); }, 0); });
  window.addEventListener('scroll', (e) => {
    if (_qcPop && _qcPop.classList.contains('on')) {   // follow the box; close only if it is gone
      if (!_qcFor || !_qcFor.isConnected) flQcClose(false); else _qcPlacePop(_qcFor);
      return;
    }
    if (_qcFor && document.activeElement === _qcFor) _qcPlaceChip(_qcFor); else _qcHideChip();
  }, true);
  window.addEventListener('resize', _qcHideChip);
  // A box removed while focused (its form closed) fires no focusout, which
  // left the chip floating over the page. Check while the chip is up.
  setInterval(() => { if (_qcChip && !_qcChip.hidden && !(_qcFor && _qcFor.isConnected && document.activeElement === _qcFor)) _qcHideChip(); }, 400);
})();
