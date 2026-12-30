// ============================================================
// COST — per-ingredient pricing, currency conversion, formulation
// cost rollup. The shape of ing.cost is:
//   { value: number, currency: 'USD', unit: 'kg', source: 'manual'
//     | 'csv' | 'erp', updatedAt: ISO8601 }
// ============================================================

const COST_CURRENCIES = [
  { code: 'USD', symbol: '$',  label: 'US Dollar'         },
  { code: 'EUR', symbol: '€',  label: 'Euro'              },
  { code: 'GBP', symbol: '£',  label: 'British Pound'     },
  { code: 'JPY', symbol: '¥',  label: 'Japanese Yen'      },
  { code: 'CNY', symbol: '¥',  label: 'Chinese Yuan'      },
  { code: 'CAD', symbol: 'C$', label: 'Canadian Dollar'   },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar' },
  { code: 'CHF', symbol: 'Fr', label: 'Swiss Franc'       },
  { code: 'INR', symbol: '₹',  label: 'Indian Rupee'      },
  { code: 'BRL', symbol: 'R$', label: 'Brazilian Real'    },
  // Asia-Pacific + Mexico (2026-09-09): all four are ECB reference currencies,
  // so Frankfurter serves live rates for them like the rest.
  { code: 'SGD', symbol: 'S$', label: 'Singapore Dollar'  },
  { code: 'HKD', symbol: 'HK$', label: 'Hong Kong Dollar' },
  { code: 'KRW', symbol: '₩',  label: 'South Korean Won'  },
  { code: 'MXN', symbol: 'MX$', label: 'Mexican Peso'     },
  // PKR is NOT an ECB reference currency, so Frankfurter (our primary FX
  // source) doesn't price it. It's live-rated via the secondary source in
  // _backfillMissingFxRates; see the note there. Added 2026-10-02 for a
  // Pakistan-based compounder.
  { code: 'PKR', symbol: '₨',  label: 'Pakistani Rupee'   },
];
// Picker order: USD / EUR / GBP pinned on top, the rest alphabetical by code —
// so a new currency slots into place instead of landing at the end of the list.
(function () {
  const pinned = ['USD', 'EUR', 'GBP'];
  COST_CURRENCIES.sort((a, b) => {
    const pa = pinned.indexOf(a.code), pb = pinned.indexOf(b.code);
    if (pa !== -1 || pb !== -1) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
  });
})();

// Built-in mass units → kg
const MASS_TO_KG = {
  µg: 1e-9, ug: 1e-9, mcg: 1e-9,
  mg: 1e-6, cg: 1e-5, dg: 1e-4, g: 0.001,
  hg: 0.1, kg: 1,
  t: 1000, ton: 1000, tonne: 1000,
  lb: 0.45359237, oz: 0.0283495, grain: 6.479891e-5, stone: 6.35029,
};
// The unit a mass TOTAL reads in: the rows' own mass unit while it reads well, else one sized to the total
// (dogfooding 7 Dec: a 500 mg row made a 603.75 g shake read "603750 mg"). Imperial rows stay in lb / oz.
function flReadableMassUnit(kg, unit) {
  const f = unit && MASS_TO_KG[unit];
  const v = f ? kg / f : NaN;
  if (isFinite(v) && v < 10000 && (v >= 0.01 || !kg)) return unit;
  if (unit === 'lb' || unit === 'oz') return kg >= MASS_TO_KG.lb ? 'lb' : 'oz';
  return kg >= 1 ? 'kg' : kg >= 0.001 ? 'g' : 'mg';
}
// Built-in volume units → L
const VOL_TO_L = {
  µL: 1e-6, uL: 1e-6,
  mL: 0.001, cL: 0.01, dL: 0.1, L: 1,
  m3: 1000, 'm³': 1000,
  cm3: 0.001, 'cm³': 0.001,
  dm3: 1, 'dm³': 1,
  gal: 3.78541, 'gal_uk': 4.54609, pt: 0.473176, qt: 0.946353,
  tsp: 0.00492892, tbsp: 0.0147868, cup: 0.24,
  fl_oz: 0.0295735, 'fl oz': 0.0295735,
  drum: 208.198, bbl: 158.987,
};
// Built-in length units → m
const LENGTH_TO_M = {
  µm: 1e-6, um: 1e-6,
  mm: 0.001, cm: 0.01, m: 1, km: 1000,
  in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.34,
};

// === Custom-unit overlay ===
// Reads db.customUnits and merges with built-ins. Format:
//   db.customUnits = {
//     'bag-50kg': { dimension: 'mass',   factorToBase: 50 },
//     'pail-5gal':{ dimension: 'volume', factorToBase: 18.927 },
//     'each':     { dimension: 'count' }                       // no conversion
//   }
function _customMassUnits() {
  const out = {};
  const cu = (typeof db !== 'undefined' && db?.customUnits) || {};
  for (const [k, v] of Object.entries(cu)) {
    if (v?.dimension === 'mass'   && isFinite(v.factorToBase) && v.factorToBase > 0) out[k] = v.factorToBase;
  }
  return out;
}
function _customVolUnits() {
  const out = {};
  const cu = (typeof db !== 'undefined' && db?.customUnits) || {};
  for (const [k, v] of Object.entries(cu)) {
    if (v?.dimension === 'volume' && isFinite(v.factorToBase) && v.factorToBase > 0) out[k] = v.factorToBase;
  }
  return out;
}
function _customLengthUnits() {
  const out = {};
  const cu = (typeof db !== 'undefined' && db?.customUnits) || {};
  for (const [k, v] of Object.entries(cu)) {
    if (v?.dimension === 'length' && isFinite(v.factorToBase) && v.factorToBase > 0) out[k] = v.factorToBase;
  }
  return out;
}
function getMassUnits()   { return { ...MASS_TO_KG,   ..._customMassUnits()   }; }
function getVolUnits()    { return { ...VOL_TO_L,     ..._customVolUnits()    }; }
function getLengthUnits() { return { ...LENGTH_TO_M,  ..._customLengthUnits() }; }
function isMassUnit(u)    { return u != null && (u in MASS_TO_KG   || u in _customMassUnits()); }
function isVolUnit(u)     { return u != null && (u in VOL_TO_L     || u in _customVolUnits()); }
function isLengthUnit(u)  { return u != null && (u in LENGTH_TO_M  || u in _customLengthUnits()); }
function massToKg(u)      { return MASS_TO_KG[u]  ?? _customMassUnits()[u]   ?? null; }
function volToL(u)        { return VOL_TO_L[u]    ?? _customVolUnits()[u]    ?? null; }
function lengthToM(u)     { return LENGTH_TO_M[u] ?? _customLengthUnits()[u] ?? null; }

function getCostUnits() {
  const customCount = Object.entries((typeof db !== 'undefined' && db?.customUnits) || {})
    .filter(([_, v]) => v?.dimension === 'count').map(([k]) => k);
  return [
    ...Object.keys(getMassUnits()),
    ...Object.keys(getVolUnits()),
    ...Object.keys(getLengthUnits()),
    'piece', 'each',
    ...customCount,
  ];
}

// ============================================================
// SHARED UNIT DATALISTS — make every unit field type-to-filter
// ------------------------------------------------------------
// A native <select> of ~30 units means scrolling to find one. Instead,
// unit inputs are <input list="fl-units-…"> referencing one of these
// shared <datalist>s: the user can just type ("ml", "lb") to filter,
// or open it to browse. Common units are listed first. Rebuilt on
// load and whenever a custom unit is added.
function getAllUnits() {
  const builtin = [
    'wt%', 'vol%',
    ...Object.keys(getMassUnits()),
    ...Object.keys(getVolUnits()),
    ...Object.keys(getLengthUnits()),
    'ppm', 'ppb', 'eq', 'mol', 'each',
  ];
  const custom = Object.keys((typeof db !== 'undefined' && db?.customUnits) || {});
  return [...new Set([...builtin, ...custom])];
}
// The units people reach for first, in that order (22x). Every list puts these ahead of the
// rest of their group (the picker groups by Mass / Volume / …), so a list opens on g, kg, mg —
// not on µg, ug, mcg, the size order the conversion tables are written in. Everything else,
// custom units included, keeps its place after them.
const _UNITS_COMMON_FIRST = ['wt%', 'vol%', 'g', 'kg', 'mg', 'µg', 'lb', 'oz', 't', 'tonne', 'ton',
  'mL', 'L', 'µL', 'gal', 'qt', 'pt', 'fl_oz', 'm³', 'mm', 'cm', 'm', 'in', 'ft', 'units', 'each'];
function unitsCommonFirst(units) {
  const rank = new Map(_UNITS_COMMON_FIRST.map((u, i) => [u, i]));
  return units.map((u, i) => [u, rank.has(u) ? rank.get(u) : 1000 + i]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
}
function ensureUnitDatalists() {
  if (typeof document === 'undefined' || !document.body) return;
  const q = (s) => String(s).replace(/"/g, '&quot;');
  const make = (id, units) => {
    let dl = document.getElementById(id);
    if (!dl) { dl = document.createElement('datalist'); dl.id = id; document.body.appendChild(dl); }
    dl.innerHTML = unitsCommonFirst(units).map((u) => `<option value="${q(u)}"></option>`).join('');
  };
  make('fl-units-all', getAllUnits());   // composition / batch quantity
  make('fl-units-cost', getCostUnits());  // ingredient set-price (mass/vol/length/each)
  make('fl-units-qty', getQuantityUnits()); // an amount made: batch target, sample amount (mass/vol/count)
  make('fl-units-vol', Object.keys(getVolUnits())); // a measured volume (22w)
}

// Units for an amount made — a batch's target quantity and a sample's amount (22w: one list
// for both; the batch had borrowed the composition list, wt% / ppm / lengths / mol included,
// while samples lacked tonne, bbl, m³…): every mass and volume unit (your custom ones
// included), plus a count. NOT fractions (wt% / ppm), which only make sense in a recipe ratio,
// and not lengths.
function getQuantityUnits() {
  const customCount = Object.entries((typeof db !== 'undefined' && db?.customUnits) || {})
    .filter(([_, v]) => v?.dimension === 'count').map(([k]) => k);
  return [...new Set([...Object.keys(getMassUnits()), ...Object.keys(getVolUnits()), 'units', 'each', ...customCount, ..._usedCountUnits(), ...FL_COUNT_UNITS_COMMON])];
}
// Everyday count units for finished goods, offered before anyone uses them (Jun, 2 Dec: "and remember pill?").
// Each one gets a Mass per unit on the batch or sample so cost and yield still work.
const FL_COUNT_UNITS_COMMON = ['piece', 'pill', 'tablet', 'capsule', 'softgel', 'gummy', 'lozenge', 'sachet', 'stick',
  'bar', 'candle', 'cookie', 'bottle', 'jar', 'tube', 'can', 'vial', 'ampoule', 'pouch', 'bag', 'box', 'pack', 'kit',
  // Lab and R&D pieces (Jun, 2 Dec: "bottle? cell? etc"): test cells, coated panels, pressed pellets, specimens.
  'cell', 'wafer', 'panel', 'coupon', 'plate', 'slide', 'disc', 'pellet', 'sheet', 'roll', 'swatch', 'specimen', 'cartridge', 'pod'];
// Count units already used on batches and samples beyond the common ones (Jun, 2 Dec), most used first, so the
// list offers them next time. A unit differing only in case from one already listed is left out.
function _usedCountUnits() {
  if (typeof db === 'undefined' || !db) return [];
  const known = new Set([...Object.keys(getMassUnits()), ...Object.keys(getVolUnits()), 'units', 'each', ...FL_COUNT_UNITS_COMMON].map(u => u.toLowerCase()));
  const n = new Map();
  [...(db.batches || []), ...(db.samples || [])].forEach(r => {
    const u = String((r && r.unit) || '').trim();
    if (!u || u.length > 24 || known.has(u.toLowerCase()) || isMassUnit(u) || isVolUnit(u)) return;
    n.set(u, (n.get(u) || 0) + 1);
  });
  const seen = new Set();
  return [...n.entries()].sort((x, y) => y[1] - x[1]).map(([u]) => u)
    .filter(u => { const k = u.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 30);
}

// Unit groups, one place (5 Dec, Jun: "for stock unit, can we put picker choices in groups?"): the unit combobox
// below and every plain unit <select> (stock, lot, cost "per") file a unit under the same heading.
const FL_UNIT_GROUPS = [['frac', 'Fraction'], ['mass', 'Mass'], ['vol', 'Volume'], ['len', 'Length'], ['amt', 'Amount / count'], ['other', 'Other']];
function flUnitGroupOf(u, extraCount) {
  u = String(u || '');
  if (['wt%', 'vol%', '%', 'ppm', 'ppb'].indexOf(u) !== -1) return 'frac';
  if (typeof isMassUnit === 'function' && isMassUnit(u)) return 'mass';
  if (typeof isVolUnit === 'function' && isVolUnit(u)) return 'vol';
  if (typeof isLengthUnit === 'function' && isLengthUnit(u)) return 'len';
  if (['mol', 'eq', 'piece', 'each', 'pcs', 'unit', 'units'].indexOf(u) !== -1 || (extraCount || []).indexOf(u) !== -1) return 'amt';
  if (typeof FL_COUNT_UNITS_COMMON !== 'undefined' && FL_COUNT_UNITS_COMMON.indexOf(u) !== -1) return 'amt';
  const cu = (typeof db !== 'undefined' && db && db.customUnits && db.customUnits[u]) || null;
  if (cu && cu.dimension === 'count') return 'amt';
  return 'other';
}
// <option>s for a unit <select>, in <optgroup>s (Mass, Volume, …). `cur` is selected, and added when the list lacks it
// (a stock unit of "candle" no longer shows as the list's first unit).
function flUnitOptionsHtml(units, cur) {
  const e = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const list = [...new Set((units || []).map(String))];
  if (cur && !list.includes(cur)) list.push(cur);
  const by = {};
  list.forEach(u => { const k = flUnitGroupOf(u); (by[k] = by[k] || []).push(u); });
  return FL_UNIT_GROUPS.filter(g => by[g[0]]).map(g => `<optgroup label="${e(g[1])}">${by[g[0]].map(u =>
    `<option value="${e(u)}"${u === cur ? ' selected' : ''}>${e(u)}</option>`).join('')}</optgroup>`).join('');
}

// ============================================================
// Unit combobox — replaces the native <datalist> popup.
// ------------------------------------------------------------
// The native datalist dropdown mis-anchors to the top-left of the window when
// its <input> lives inside a position:fixed modal (a long-standing Chromium
// bug) — it showed up as a stray "floating fill box". So unit inputs now carry
// `class="fl-unit-combo" data-unit-list="<datalist id>"` (NOT `list=`), and we
// render our own correctly-positioned, type-to-filter suggestion list off the
// same datalist options. Free typing still works (custom units are allowed);
// the list is just suggestions. Delegated listeners cover inputs created later
// (modals, dynamic ingredient rows) with no per-field wiring.
(function initUnitCombo() {
  if (typeof document === 'undefined') return;
  var POP_ID = 'fl-unit-combo-pop';
  var activeInput = null, activeIdx = -1;
  // True only while choose() hands focus back to the field: that focus must not
  // reopen the list the pick just closed (it did — the list stayed open, 19e).
  var refocusing = false;
  // Show the in-popup search box once a list has more than this many units.
  var SEARCH_THRESHOLD = 8;

  function escA(s) { return String(s).replace(/"/g, '&quot;'); }
  function escH(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function isCombo(el) { return !!(el && el.classList && el.classList.contains('fl-unit-combo')); }
  function popEl() {
    var p = document.getElementById(POP_ID);
    if (!p) { p = document.createElement('div'); p.id = POP_ID; p.className = 'fl-unit-combo-pop'; p.style.display = 'none'; document.body.appendChild(p); }
    return p;
  }
  function isOpen() { var p = document.getElementById(POP_ID); return !!(p && p.style.display !== 'none'); }
  function optionsFor(input) {
    var id = input.getAttribute('data-unit-list') || '';
    // The amount-made list is read live: a count unit saved a moment ago (candle) shows the next time it opens.
    if (id === 'fl-units-qty' && typeof getQuantityUnits === 'function') {
      countUnits = FL_COUNT_UNITS_COMMON.concat(_usedCountUnits());   // filed under Amount / count, not Other
      return unitsCommonFirst(getQuantityUnits());
    }
    var dl = document.getElementById(id);
    return dl ? Array.prototype.map.call(dl.children, function (o) { return o.value; }) : [];
  }
  function listEl() { var p = document.getElementById(POP_ID); return p ? p.querySelector('.fl-unit-combo-list') : null; }
  function items() { var l = listEl(); return l ? Array.prototype.slice.call(l.querySelectorAll('.fl-unit-combo-item')) : []; }

  // Classify a unit into a display group. Mirrors the formula picker's grouping
  // (Mass / Volume / Length …) and uses the same isMassUnit/isVolUnit helpers
  // so custom units land in the right bucket too.
  var countUnits = [];   // the amount-made list's count units, refreshed each time that list opens
  function classify(u) { return flUnitGroupOf(u, countUnits); }   // shared with the unit <select>s (5 Dec)
  var GROUP_ORDER = FL_UNIT_GROUPS;
  function groupUnits(units) {
    var by = {};
    units.forEach(function (u) { var k = classify(u); (by[k] = by[k] || []).push(u); });
    return GROUP_ORDER.map(function (p) { return { label: p[1], units: by[p[0]] || [] }; }).filter(function (g) { return g.units.length; });
  }

  function position(input) {
    var p = popEl(), r = input.getBoundingClientRect();
    p.style.position = 'fixed';
    p.style.minWidth = r.width + 'px';
    p.style.top = (r.bottom + 2) + 'px';
    p.style.left = r.left + 'px';
    var h = p.offsetHeight;
    if (r.bottom + 2 + h > window.innerHeight - 8) p.style.top = Math.max(8, r.top - h - 2) + 'px';
    var w = p.offsetWidth, left = r.left;
    if (left + w > window.innerWidth - 8) left = Math.max(8, window.innerWidth - w - 8);
    p.style.left = left + 'px';
  }

  // Re-render ONLY the grouped list for a filter query (keeps the search box —
  // and its focus/caret — intact across keystrokes).
  function renderList(input, query) {
    var l = listEl(); if (!l) return;
    var q = String(query || '').trim();
    var ql = q.toLowerCase();
    var all = optionsFor(input);
    var cur = String(input.value || '').trim().toLowerCase();
    var matches = all.filter(function (u) { return !ql || u.toLowerCase().indexOf(ql) !== -1; });
    var html = groupUnits(matches).map(function (g) {
      return '<div class="fl-unit-combo-group">' + escH(g.label) + '</div>' +
        g.units.map(function (u) {
          return '<div class="fl-unit-combo-item' + (u.toLowerCase() === cur ? ' current' : '') + '" data-val="' + escA(u) + '">' + escH(u) + '</div>';
        }).join('');
    }).join('');
    // Free-typed custom unit: offer to use it verbatim when it isn't an option.
    var exact = all.some(function (u) { return u.toLowerCase() === ql; });
    if (q && !exact) html += (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.cost.ui.var.6a676d37cc", { defaultValue: "<div class=\"fl-unit-combo-item fl-unit-combo-custom\" data-val=\"{{p0}}\">Use “{{p1}}”</div>", p0: escA(q), p1: escH(q) }) : ('<div class="fl-unit-combo-item fl-unit-combo-custom" data-val="' + escA(q) + '">Use “' + escH(q) + '”</div>'));
    if (!html) html = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.cost.ui.var.f3f3ccbf4a", { defaultValue: "<div class=\"fl-unit-combo-empty\">No matching units</div>" }) : ('<div class="fl-unit-combo-empty">No matching units</div>'));
    l.innerHTML = html;
    activeIdx = -1;
    position(input);
  }

  function open(input) {
    activeInput = input;
    var p = popEl();
    var showSearch = optionsFor(input).length > SEARCH_THRESHOLD;
    p.innerHTML =
      (showSearch ? '<div class="fl-unit-combo-searchwrap"><input type="text" class="fl-unit-combo-search" placeholder="Search units…" autocomplete="off" spellcheck="false"></div>' : '') +
      '<div class="fl-unit-combo-list"></div>';
    p.style.display = 'block';
    if (showSearch) {
      var sb = p.querySelector('.fl-unit-combo-search');
      sb.addEventListener('input', function () { renderList(input, sb.value); });
      sb.addEventListener('keydown', navKeydown);
      sb.addEventListener('blur', function () {
        setTimeout(function () {
          var pp = document.getElementById(POP_ID);
          if (pp && !pp.contains(document.activeElement) && document.activeElement !== input) hide();
        }, 120);
      });
    }
    renderList(input, '');
    position(input);
    // Move focus into the search box so the user can type to filter (matches
    // the ingredient picker). The field keeps the chosen value.
    if (showSearch) setTimeout(function () { var sb2 = p.querySelector('.fl-unit-combo-search'); if (sb2) sb2.focus(); }, 0);
  }
  function hide() { var p = document.getElementById(POP_ID); if (p) p.style.display = 'none'; activeIdx = -1; }
  function choose(val) {
    var inp = activeInput; if (!inp) return;
    inp.value = val;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    hide();
    refocusing = true;
    try { inp.focus(); } catch (_) {}
    refocusing = false;
  }
  function highlight(i) {
    var its = items(); if (!its.length) { activeIdx = -1; return; }
    activeIdx = (i + its.length) % its.length;
    its.forEach(function (el, idx) { el.classList.toggle('active', idx === activeIdx); });
    var c = its[activeIdx]; if (c && c.scrollIntoView) c.scrollIntoView({ block: 'nearest' });
  }
  // Shared arrow/Enter/Esc handling for both the field and the search box.
  function navKeydown(e) {
    if (!isOpen()) { if (e.key === 'ArrowDown' && activeInput) { open(activeInput); e.preventDefault(); } return; }
    if (e.key === 'ArrowDown') { highlight(activeIdx + 1); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { highlight(activeIdx - 1); e.preventDefault(); }
    else if (e.key === 'Enter') {
      var its = items();
      var pick = activeIdx >= 0 ? its[activeIdx] : (its.length === 1 ? its[0] : null);
      if (pick) { choose(pick.getAttribute('data-val')); e.preventDefault(); }
    } else if (e.key === 'Escape') {
      // Esc closes the list only (dogfooding 26 Nov: in New Batch it also closed the dialog, and the refocus below
      // reopened the list, left floating over the page). Marked as handled, so the dialog's Esc leaves it be.
      e.preventDefault(); e.stopPropagation();
      hide();
      if (activeInput) { refocusing = true; try { activeInput.focus(); } catch (_) {} refocusing = false; }
    }
  }

  document.addEventListener('focusin', function (e) { if (isCombo(e.target) && !refocusing) open(e.target); });
  // The ▾ drawn at the right end (css input.fl-unit-combo) acts like a ▾ button, as
  // js/combo.js's fields do (22v): a hand over it, and a click there closes an OPEN list.
  // "Open" is judged at mousedown: a click into an unfocused field opens it on focusin, and
  // that same click must not close it again.
  var ARROW_W = 28, openAtDown = false;
  function onArrow(el, e) { var r = el.getBoundingClientRect(); return e.clientX >= r.right - ARROW_W; }
  document.addEventListener('mousemove', function (e) {
    if (!isCombo(e.target)) return;
    var c = onArrow(e.target, e) ? 'pointer' : '';
    if (e.target.style.cursor !== c) e.target.style.cursor = c;
  });
  document.addEventListener('mouseout', function (e) { if (isCombo(e.target)) e.target.style.cursor = ''; });
  // One highlight (.active) that the mouse moves as the arrow keys do (31c; hover lit a second row). Only a real pointer
  // move counts, so rows the arrow keys scroll under a still pointer don't take it.
  var lastXY = '';
  document.addEventListener('mousemove', function (e) {
    var xy = e.clientX + ',' + e.clientY; if (xy === lastXY) return; lastXY = xy;
    var it = e.target && e.target.closest && e.target.closest('.fl-unit-combo-item');
    if (!it) return;
    var idx = items().indexOf(it);
    if (idx >= 0 && idx !== activeIdx) highlight(idx);
  });
  // A click on the field reopens the list after a pick (the field kept focus,
  // so no focusin fires). Capture phase: dialogs stop click propagation.
  document.addEventListener('click', function (e) {
    if (!isCombo(e.target)) return;
    if (openAtDown && onArrow(e.target, e)) { openAtDown = false; hide(); return; }
    if (!isOpen()) open(e.target);
  }, true);
  // Typing directly in the field filters too (only matters when there's no
  // search box — i.e. short lists; otherwise focus is in the search box).
  document.addEventListener('input', function (e) {
    if (isCombo(e.target) && isOpen() && !(document.getElementById(POP_ID) || {}).querySelector('.fl-unit-combo-search')) {
      renderList(e.target, e.target.value);
    }
  });
  document.addEventListener('keydown', function (e) { if (isCombo(e.target)) navKeydown(e); });
  // mousedown (capture) so a click on a suggestion wins over the input's blur.
  document.addEventListener('mousedown', function (e) {
    if (isCombo(e.target)) openAtDown = isOpen() && activeInput === e.target;
    if (!isOpen()) return;
    var item = e.target.closest && e.target.closest('.fl-unit-combo-item');
    if (item) { e.preventDefault(); choose(item.getAttribute('data-val')); return; }
    var p = document.getElementById(POP_ID);
    if (e.target !== activeInput && !(p && p.contains(e.target))) hide();
  }, true);
  document.addEventListener('focusout', function (e) {
    if (!isCombo(e.target)) return;
    setTimeout(function () {
      var p = document.getElementById(POP_ID);
      if (p && p.contains(document.activeElement)) return;   // focus moved into the popup (search box)
      if (isCombo(document.activeElement)) return;
      hide();
    }, 120);
  });
  window.addEventListener('scroll', function () { if (activeInput && isOpen()) position(activeInput); }, true);
  window.addEventListener('resize', hide);
})();

// Backwards-compat alias — older code paths reference COST_UNITS directly.
// We can't make it a live getter without breaking destructuring, so anyone
// hitting it gets the snapshot taken when cost.js loaded. New code should
// call getCostUnits() instead.
const COST_UNITS = [
  ...Object.keys(MASS_TO_KG),
  ...Object.keys(VOL_TO_L),
  'each',
];

// ============================================================
// COST ESTIMATES — rough market prices for common ingredients,
// used by the "⚲ Lookup" button in the Ingredient Edit modal as
// a best-effort default. Values are approximate spot/bulk prices
// in USD and meant as a starting point — the user should verify
// against their actual vendor.
// ============================================================
const COST_ESTIMATES = {
  // Food / commodity
  'water':              { value: 0.002, unit: 'L'  },
  'wheat flour':        { value: 1.20,  unit: 'kg' },
  'flour':              { value: 1.20,  unit: 'kg' },
  'rye flour':          { value: 1.80,  unit: 'kg' },
  'rice flour':         { value: 2.40,  unit: 'kg' },
  'salt':               { value: 0.85,  unit: 'kg' },
  'sodium chloride':    { value: 0.85,  unit: 'kg' },
  'sugar':              { value: 0.90,  unit: 'kg' },
  'sucrose':            { value: 0.90,  unit: 'kg' },
  'yeast':              { value: 18.50, unit: 'kg' },
  'active dry yeast':   { value: 18.50, unit: 'kg' },
  'olive oil':          { value: 7.50,  unit: 'L'  },
  'sunflower oil':      { value: 2.20,  unit: 'L'  },
  'butter':             { value: 8.50,  unit: 'kg' },
  // Solvents / chemicals
  'ethanol':            { value: 0.85,  unit: 'L'  },
  'methanol':           { value: 0.55,  unit: 'L'  },
  'isopropanol':        { value: 1.50,  unit: 'L'  },
  'glycerin':           { value: 1.50,  unit: 'kg' },
  'glycerol':           { value: 1.50,  unit: 'kg' },
  'propylene glycol':   { value: 1.80,  unit: 'kg' },
  'ethylene glycol':    { value: 1.20,  unit: 'kg' },
  'acetone':            { value: 1.10,  unit: 'L'  },
  // Industrial / formulation
  'titanium dioxide':   { value: 3.40,  unit: 'kg' },
  'calcium carbonate':  { value: 0.30,  unit: 'kg' },
  'silica':             { value: 1.20,  unit: 'kg' },
  'sodium hydroxide':   { value: 0.80,  unit: 'kg' },
  'citric acid':        { value: 1.40,  unit: 'kg' },
  'stearic acid':       { value: 2.00,  unit: 'kg' },
  'lauric acid':        { value: 2.50,  unit: 'kg' },
  'methylcellulose':    { value: 7.50,  unit: 'kg' },
  'methyl cellulose':   { value: 7.50,  unit: 'kg' },
  'acrylic latex':      { value: 2.10,  unit: 'kg' },
  'acrylic latex emulsion': { value: 2.10, unit: 'kg' },
  // Personal-care
  'cetyl alcohol':      { value: 3.50,  unit: 'kg' },
  'beeswax':            { value: 25.00, unit: 'kg' },
  'lanolin':            { value: 18.00, unit: 'kg' },
  'shea butter':        { value: 12.00, unit: 'kg' },
  // Surfactants / detergents
  'sodium lauryl sulfate':          { value: 2.00,  unit: 'kg' },
  'sls':                            { value: 2.00,  unit: 'kg' },
  'sodium laureth sulfate':         { value: 1.80,  unit: 'kg' },
  'sles':                           { value: 1.80,  unit: 'kg' },
  'cocamidopropyl betaine':         { value: 2.60,  unit: 'kg' },
  'linear alkylbenzene sulfonate':  { value: 1.60,  unit: 'kg' },
  'alcohol ethoxylate':             { value: 2.20,  unit: 'kg' },
  'nonionic surfactant':            { value: 2.20,  unit: 'kg' },
  'decyl glucoside':                { value: 4.00,  unit: 'kg' },
  // Thickeners / rheology / fillers
  'hydroxyethyl cellulose':         { value: 7.50,  unit: 'kg' },
  'sodium polyacrylate':            { value: 2.50,  unit: 'kg' },
  'carbomer':                       { value: 16.00, unit: 'kg' },
  'xanthan gum':                    { value: 6.00,  unit: 'kg' },
  'guar gum':                       { value: 3.50,  unit: 'kg' },
  'carrageenan':                    { value: 12.00, unit: 'kg' },
  'bentonite':                      { value: 0.60,  unit: 'kg' },
  'kaolin':                         { value: 0.50,  unit: 'kg' },
  'talc':                           { value: 0.55,  unit: 'kg' },
  // Preservatives / chelants
  'phenoxyethanol':                 { value: 4.00,  unit: 'kg' },
  'benzyl alcohol':                 { value: 2.50,  unit: 'kg' },
  'potassium sorbate':              { value: 4.00,  unit: 'kg' },
  'sodium benzoate':                { value: 1.80,  unit: 'kg' },
  'benzisothiazolinone':            { value: 8.00,  unit: 'kg' },
  'in-can preservative':            { value: 5.00,  unit: 'kg' },
  'methylparaben':                  { value: 5.50,  unit: 'kg' },
  'disodium edta':                  { value: 3.00,  unit: 'kg' },
  'edta':                           { value: 3.00,  unit: 'kg' },
  // Humectants / emollients / silicones
  'pentylene glycol':               { value: 8.00,  unit: 'kg' },
  'butylene glycol':                { value: 4.00,  unit: 'kg' },
  'dipropylene glycol':             { value: 2.50,  unit: 'kg' },
  'sorbitol':                       { value: 1.50,  unit: 'kg' },
  'caprylic/capric triglyceride':   { value: 4.00,  unit: 'kg' },
  'dimethicone':                    { value: 6.00,  unit: 'kg' },
  'isopropyl myristate':            { value: 3.50,  unit: 'kg' },
  'mineral oil':                    { value: 1.50,  unit: 'L'  },
  'petrolatum':                     { value: 2.00,  unit: 'kg' },
  // Cosmetic actives
  'niacinamide':                    { value: 15.00, unit: 'kg' },
  'sodium hyaluronate':             { value: 250.00, unit: 'kg' },
  'hyaluronic acid':                { value: 250.00, unit: 'kg' },
  'salicylic acid':                 { value: 6.00,  unit: 'kg' },
  'ascorbic acid':                  { value: 8.00,  unit: 'kg' },
  'panthenol':                      { value: 15.00, unit: 'kg' },
  'allantoin':                      { value: 12.00, unit: 'kg' },
  'caffeine':                       { value: 15.00, unit: 'kg' },
  'zinc oxide':                     { value: 3.00,  unit: 'kg' },
  // Paints / coatings
  'styrene acrylic':                { value: 2.00,  unit: 'kg' },
  'coalescent':                     { value: 3.50,  unit: 'kg' },
  'texanol':                        { value: 3.50,  unit: 'kg' },
  'defoamer':                       { value: 4.00,  unit: 'kg' },
  'iron oxide':                     { value: 2.50,  unit: 'kg' },
  'carbon black':                   { value: 2.00,  unit: 'kg' },
  // Solvents (industrial)
  'toluene':                        { value: 1.20,  unit: 'L'  },
  'xylene':                         { value: 1.30,  unit: 'L'  },
  'mineral spirits':                { value: 1.50,  unit: 'L'  },
  'butyl acetate':                  { value: 2.00,  unit: 'L'  },
  'ethyl acetate':                  { value: 1.50,  unit: 'L'  },
  'methyl ethyl ketone':            { value: 2.00,  unit: 'L'  },
  'butanol':                        { value: 1.60,  unit: 'L'  },
  // Acids / bases / salts
  'potassium hydroxide':            { value: 1.20,  unit: 'kg' },
  'hydrochloric acid':              { value: 0.40,  unit: 'L'  },
  'sulfuric acid':                  { value: 0.30,  unit: 'kg' },
  'acetic acid':                    { value: 0.90,  unit: 'L'  },
  'lactic acid':                    { value: 2.00,  unit: 'kg' },
  'phosphoric acid':                { value: 1.20,  unit: 'kg' },
  'ammonia':                        { value: 0.50,  unit: 'L'  },
  'sodium carbonate':               { value: 0.40,  unit: 'kg' },
  'soda ash':                       { value: 0.40,  unit: 'kg' },
  'sodium bicarbonate':             { value: 0.50,  unit: 'kg' },
  'sodium citrate':                 { value: 2.00,  unit: 'kg' },
  'potassium chloride':             { value: 1.00,  unit: 'kg' },
  'magnesium sulfate':              { value: 0.50,  unit: 'kg' },
  // Food / beverage
  'fructose':                       { value: 1.20,  unit: 'kg' },
  'dextrose':                       { value: 1.00,  unit: 'kg' },
  'glucose':                        { value: 1.00,  unit: 'kg' },
  'corn syrup':                     { value: 0.80,  unit: 'kg' },
  'malic acid':                     { value: 2.50,  unit: 'kg' },
  'monosodium glutamate':           { value: 1.50,  unit: 'kg' },
  'aqua':                           { value: 0.002, unit: 'L'  },
  // Waxes / fats / fatty alcohols
  'carnauba wax':                   { value: 10.00, unit: 'kg' },
  'paraffin wax':                   { value: 1.50,  unit: 'kg' },
  'microcrystalline wax':           { value: 2.50,  unit: 'kg' },
  'coconut oil':                    { value: 2.50,  unit: 'L'  },
  'castor oil':                     { value: 2.50,  unit: 'kg' },
  'palm oil':                       { value: 1.20,  unit: 'kg' },
  'cocoa butter':                   { value: 9.00,  unit: 'kg' },
  'stearyl alcohol':                { value: 3.50,  unit: 'kg' },
  'cetearyl alcohol':               { value: 3.50,  unit: 'kg' },
};

// Returns { value, currency, unit, source, matchedKey } or null.
// Currency is always USD for now. Match is case-insensitive and tries
// the full name first, then any whole-word substring match.
function lookupIngredientCost(name) {
  if (!name || (typeof flCostHidden === 'function' && flCostHidden())) return null;   // 0267: no price, not even an estimate, for a Viewer with cost hidden
  const key = String(name).toLowerCase().trim();
  if (key in COST_ESTIMATES) {
    return { ...COST_ESTIMATES[key], currency: 'USD', source: 'estimate', matchedKey: key };
  }
  // Substring fallback — longest match wins so "wheat flour" beats "flour"
  let best = null;
  for (const [k, v] of Object.entries(COST_ESTIMATES)) {
    if (key.includes(k) && (!best || k.length > best.key.length)) {
      best = { key: k, ...v };
    }
  }
  if (best) return { value: best.value, unit: best.unit, currency: 'USD', source: 'estimate', matchedKey: best.key };
  return null;
}

// Add a user-defined unit, immediately available to the cost engine.
function addCustomUnit(name, dimension, factorToBase) {
  // sync-exempt: custom units aren't a per-record entity — they sync via the
  // workspace_settings blob through window.__pro.onSettingsChanged() below.
  if (typeof db === 'undefined') return false;
  if (!name || !dimension) return false;
  db.customUnits = db.customUnits || {};
  if (dimension === 'count' || dimension === 'other') {
    db.customUnits[name] = { dimension };
  } else if (
    (dimension === 'mass' || dimension === 'volume' || dimension === 'length') &&
    isFinite(parseFloat(factorToBase)) && parseFloat(factorToBase) > 0
  ) {
    db.customUnits[name] = { dimension, factorToBase: parseFloat(factorToBase) };
  } else {
    return false;
  }
  if (typeof saveDB === 'function') saveDB();
  registerCustomUnits();
  ensureUnitDatalists();   // refresh the shared unit pickers with the new unit
  try { if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.onSettingsChanged === 'function') window.__pro.onSettingsChanged(); } catch (_) {}
  return true;
}

// Remove a user-defined unit. Also strips it from the live conversion maps that
// registerCustomUnits() populates (that fn only ADDS), so the unit vanishes from
// pickers/conversions without a reload. Records still carrying the label keep it
// (they just won't convert until it's re-added). Syncs via the workspace_settings
// blob through onSettingsChanged() — so a removal now propagates across devices.
function deleteCustomUnit(name) {
  // sync-exempt: custom units aren't a per-record entity — see addCustomUnit.
  if (typeof db === 'undefined' || !db || !db.customUnits || !(name in db.customUnits)) return false;
  const def = db.customUnits[name];
  delete db.customUnits[name];
  if (def) {
    if (def.dimension === 'mass')   delete MASS_TO_KG[name];
    if (def.dimension === 'volume') delete VOL_TO_L[name];
    if (def.dimension === 'length') delete LENGTH_TO_M[name];
  }
  if (typeof saveDB === 'function') saveDB();
  registerCustomUnits();
  if (typeof ensureUnitDatalists === 'function') ensureUnitDatalists();
  try { if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.onSettingsChanged === 'function') window.__pro.onSettingsChanged(); } catch (_) {}
  return true;
}

// How many records still reference a unit string (for the delete warning).
// Scans the common unit-bearing fields across the library.
function customUnitUsageCount(name) {
  if (typeof db === 'undefined' || !db || !name) return 0;
  let n = 0;
  const eq = (u) => u === name;
  (db.ingredients || []).forEach(i => { if (i && eq(i.cost && i.cost.unit)) n++; if (i && eq(i.densityUnit)) n++; });
  (db.formulations || []).forEach(f => (f && f.composition || []).forEach(c => { if (eq(c && c.unit)) n++; }));
  (db.batches || []).forEach(b => { if (b && eq(b.unit)) n++; (b && b.actualComposition || []).forEach(c => { if (eq(c && c.unit)) n++; }); });
  (db.samples || []).forEach(s => { if (s && eq(s.unit)) n++; });
  (db.lots || []).forEach(l => { if (l && eq(l.unit)) n++; });
  return n;
}

// Mutate MASS_TO_KG / VOL_TO_L to include user-defined units, so existing
// `unit in MASS_TO_KG` checks throughout the cost engine pick them up with
// no extra refactor. Idempotent — safe to call multiple times.
function registerCustomUnits() {
  if (typeof db === 'undefined' || !db?.customUnits) return;
  for (const [name, def] of Object.entries(db.customUnits)) {
    if (!def) continue;
    const factor = parseFloat(def.factorToBase);
    if (def.dimension === 'mass'   && isFinite(factor) && factor > 0) MASS_TO_KG[name]   = factor;
    if (def.dimension === 'volume' && isFinite(factor) && factor > 0) VOL_TO_L[name]     = factor;
    if (def.dimension === 'length' && isFinite(factor) && factor > 0) LENGTH_TO_M[name]  = factor;
  }
}

// Returns the unit category by looking at both built-ins and custom units.
//   'mass-frac' | 'vol-frac' | 'mass-abs' | 'vol-abs' | 'count' | 'unknown'
function detectUnitDimension(unit) {
  if (unit == null) return 'unknown';
  const s = String(unit).trim();
  const lower = s.toLowerCase();
  if (lower.startsWith('wt') || s === '%') return 'mass-frac';
  if (lower.startsWith('vol'))             return 'vol-frac';
  if (s in MASS_TO_KG  || s in _customMassUnits())   return 'mass-abs';
  if (s in VOL_TO_L    || s in _customVolUnits())    return 'vol-abs';
  if (s in LENGTH_TO_M || s in _customLengthUnits()) return 'length-abs';
  // Case-insensitive fallback for typo-tolerance
  for (const k of Object.keys(MASS_TO_KG))   if (k.toLowerCase() === lower) return 'mass-abs';
  for (const k of Object.keys(VOL_TO_L))     if (k.toLowerCase() === lower) return 'vol-abs';
  for (const k of Object.keys(LENGTH_TO_M))  if (k.toLowerCase() === lower) return 'length-abs';
  const custom = (typeof db !== 'undefined' && db?.customUnits) || {};
  if (custom[s]?.dimension === 'count' || custom[s]?.dimension === 'other') return 'count';
  return 'unknown';
}

function costUnitDimension(u) {
  if (u in MASS_TO_KG) return 'mass';
  if (u in VOL_TO_L)   return 'volume';
  return 'other';
}

// ---- Amount "view in other units" conversion (composition table) ----
// Curated common units shown in the click-to-convert popover. We don't
// list every mass/volume unit the engine knows — just the ones a
// formulator typically reaches for, so the popover stays scannable.
const _AMT_VIEW_MASS = ['mg', 'g', 'kg', 'oz', 'lb', 'ton'];
const _AMT_VIEW_VOL  = ['mL', 'L', 'tsp', 'tbsp', 'fl_oz', 'cup', 'gal'];

function _massFactorCI(unit) {
  if (unit in MASS_TO_KG) return MASS_TO_KG[unit];
  const l = String(unit).toLowerCase();
  for (const k in MASS_TO_KG) if (k.toLowerCase() === l) return MASS_TO_KG[k];
  return null;
}
function _volFactorCI(unit) {
  if (unit in VOL_TO_L) return VOL_TO_L[unit];
  const l = String(unit).toLowerCase();
  for (const k in VOL_TO_L) if (k.toLowerCase() === l) return VOL_TO_L[k];
  return null;
}

// Convert `amount` (in `unit`) into the other common units of the same
// dimension, plus a cross-dimension block (mass↔volume) when the
// ingredient's density is known. For relative-fraction units (wt% /
// vol%) or count/unknown units, returns a `note` instead of rows —
// those have no absolute conversion without a batch basis.
//
// Returns: { dim, source:{value,unit}, same:[{unit,value}],
//            cross:{label, rows:[{unit,value}]}|null, note:'' }  | null
function amountConversions(amount, unit, ingredient, opts) {
  const amt = parseFloat(amount);
  if (!isFinite(amt)) return null;
  const dim = (typeof detectUnitDimension === 'function') ? detectUnitDimension(unit) : 'unknown';
  const res = { dim, source: { value: amt, unit: unit || '' }, same: [], cross: null, note: '' };

  if (dim === 'mass-abs') {
    const f = _massFactorCI(unit);
    if (f == null) { res.note = 'Unrecognized mass unit.'; return res; }
    const kg = amt * f;
    res.same = _AMT_VIEW_MASS.filter(u => u !== unit).map(u => ({ unit: u, value: kg / MASS_TO_KG[u] }));
    const d = ingredient ? _densityToKgPerL(ingredient.density, ingredient.densityUnit) : null; // kg/L
    if (d) {
      const L = kg / d;
      res.cross = { label: `via density (${(+d.toFixed(3))} g/mL)`, rows: [
        { unit: 'mL', value: L / VOL_TO_L.mL },
        { unit: 'L',  value: L },
      ] };
    }
  } else if (dim === 'vol-abs') {
    const f = _volFactorCI(unit);
    if (f == null) { res.note = 'Unrecognized volume unit.'; return res; }
    const L = amt * f;
    res.same = _AMT_VIEW_VOL.filter(u => u !== unit).map(u => ({ unit: u, value: L / VOL_TO_L[u] }));
    const d = ingredient ? _densityToKgPerL(ingredient.density, ingredient.densityUnit) : null;
    if (d) {
      const kg = L * d;
      res.cross = { label: `via density (${(+d.toFixed(3))} g/mL)`, rows: [
        { unit: 'g',  value: kg / MASS_TO_KG.g },
        { unit: 'kg', value: kg },
      ] };
    }
  } else if (dim === 'mass-frac' || dim === 'vol-frac') {
    // When a batch size is provided (opts.batchAmount + opts.batchUnit),
    // materialize the fraction into an absolute amount so the click
    // popover stops being a dead end on wt%/vol% rows. The caller passes
    // the live Scale-to-batch state; without it we fall back to the
    // legacy "depends on batch size" note.
    const batchAmt  = opts && parseFloat(opts.batchAmount);
    const batchUnit = opts && opts.batchUnit;
    const batchKg = (isFinite(batchAmt) && batchUnit in MASS_TO_KG) ? batchAmt * MASS_TO_KG[batchUnit] : null;
    const batchL  = (isFinite(batchAmt) && batchUnit in VOL_TO_L  ) ? batchAmt * VOL_TO_L[batchUnit]   : null;
    const dens    = ingredient ? _densityToKgPerL(ingredient.density, ingredient.densityUnit) : null;
    // Match the fraction dimension to the batch dimension when possible.
    // Cross-dimension (mass-frac × volume-batch, or vol-frac × mass-batch)
    // requires the row's density — handled below when available.
    let absKg = null, absL = null;
    if (dim === 'mass-frac') {
      if (batchKg != null) absKg = (amt / 100) * batchKg;
      else if (batchL != null && dens != null) absKg = (amt / 100) * (batchL * dens);
    } else { // vol-frac
      if (batchL != null) absL = (amt / 100) * batchL;
      else if (batchKg != null && dens != null) absL = (amt / 100) * (batchKg / dens);
    }
    if (absKg != null) {
      res.same = [{ unit: 'kg', value: absKg }].concat(
        _AMT_VIEW_MASS.filter(u => u !== 'kg').map(u => ({ unit: u, value: absKg / MASS_TO_KG[u] }))
      );
      if (dens != null) {
        const L = absKg / dens;
        res.cross = { label: `via density (${(+dens.toFixed(3))} g/mL)`, rows: [
          { unit: 'mL', value: L / VOL_TO_L.mL },
          { unit: 'L',  value: L },
        ] };
      }
      res.note = `Computed at ${batchAmt} ${batchUnit} batch.`;
    } else if (absL != null) {
      res.same = [{ unit: 'L', value: absL }].concat(
        _AMT_VIEW_VOL.filter(u => u !== 'L').map(u => ({ unit: u, value: absL / VOL_TO_L[u] }))
      );
      if (dens != null) {
        const kg = absL * dens;
        res.cross = { label: `via density (${(+dens.toFixed(3))} g/mL)`, rows: [
          { unit: 'g',  value: kg / MASS_TO_KG.g },
          { unit: 'kg', value: kg },
        ] };
      }
      res.note = `Computed at ${batchAmt} ${batchUnit} batch.`;
    } else {
      res.note = 'A percent has no weight of its own. Enter a "Scale to batch" amount to see it in other units.';
    }
  } else if (ingredient && flIsPieceUnit(unit) && flPieceMassKg(ingredient.unitMass) != null) {
    // 1 wick → its weight, through the weight per piece (2 Dec).
    const kg = amt * flPieceMassKg(ingredient.unitMass);
    res.cross = { label: `by weight per piece (${ingredient.unitMass.value} ${ingredient.unitMass.unit})`,
      rows: _AMT_VIEW_MASS.map(u => ({ unit: u, value: kg / MASS_TO_KG[u] })) };
  } else if (ingredient && flIsPieceUnit(unit)) {
    res.note = 'Set a Weight per piece on the ingredient to see this in grams.';
  } else {
    res.note = 'No unit conversions available for this unit.';
  }
  return res;
}

// Normalize whatever density unit the user picked into kg/L (= g/mL).
function _densityToKgPerL(value, unit) {
  const v = parseFloat(value);
  if (!isFinite(v) || v <= 0) return null;
  switch (unit) {
    case 'g/mL': case 'kg/L': case 'g/cm³': case 'kg/dm³': return v;
    case 'g/L': case 'mg/mL':                              return v / 1000;
    case 'kg/m³': case 't/m³':                             return v / 1000;
    case 'mg/L': case 'µg/mL':                             return v / 1e6;
    default: return v;  // assume g/mL
  }
}

// Convert an ing.cost to $/kg in the cost's own currency.
// Returns null if conversion isn't possible (no density for vol→mass).
// An ingredient's weight per piece (a wick, a jar, a label) in kg, from ing.unitMass {value, unit}; null when unset
// (Jun, 2 Dec: "Build it properly"). Pieces are any unit that isn't a mass, volume, length or a percent.
function flPieceMassKg(unitMass) {
  const v = unitMass ? parseFloat(unitMass.value) : NaN;
  return (isFinite(v) && v > 0 && unitMass.unit in MASS_TO_KG) ? v * MASS_TO_KG[unitMass.unit] : null;
}
const FL_PACK_UNITS = new Set(['box', 'boxes', 'pack', 'packs', 'package', 'case', 'cases', 'carton', 'cartons', 'bag', 'bags', 'pallet', 'pallets', 'dozen', 'doz', 'pair', 'pairs', 'set', 'sets', 'kit', 'kits', 'sleeve', 'tray', 'bundle', 'gross', 'ream']);
// A count of pieces as people take them off the shelf: within 2% of a whole number it is that number (12 candles at
// 226.8 g against a 227.3 g recipe ask for 11.97 wicks, which means 12). Anything further off stays as computed.
function flPieceCount(n) {
  if (n == null || !isFinite(n)) return n;
  const r = Math.round(n);
  return (r > 0 && Math.abs(n - r) <= 0.02 * r) ? r : +n.toFixed(3);
}
function flIsPieceUnit(u) {
  const raw = String(u || '').trim(), lower = raw.toLowerCase();
  if (!raw || raw === '%' || lower.startsWith('wt') || lower.startsWith('vol') || ['ppm', 'ppb', 'mol', 'mmol', 'eq', 'phr'].includes(lower)) return false;
  // Packs hold many pieces (a box of wicks): never one piece, so never priced or weighed as one.
  if (FL_PACK_UNITS.has(lower)) return false;
  const _cu = (typeof db !== 'undefined' && db && db.customUnits && Object.prototype.hasOwnProperty.call(db.customUnits, raw)) ? db.customUnits[raw] : null;
  if (_cu) return _cu.dimension === 'count';   // a custom count unit ("wick") is a piece; other custom units convert by their own rule
  const hit = t => Object.keys(t).some(k => k === raw || k.toLowerCase() === lower);
  return !hit(MASS_TO_KG) && !hit(VOL_TO_L) && !(typeof LENGTH_TO_M !== 'undefined' && hit(LENGTH_TO_M));
}
// A count unit read with its number (dogfood 6 Dec: "24 jar of 24 jar", "2 candle returned"): 24 jars, 1 jar, 2 boxes.
// Only words people count (a piece unit or a pack); mass, volume, %, "each", codes and words already plural stay as written.
const FL_UNIT_NO_PLURAL = new Set(['each', 'ea', 'pc', 'pcs', 'unit', 'units', 'eq', 'mol', 'dozen', 'doz', 'gross', 'ream']);
function flUnitN(n, unit) {
  const u = String(unit == null ? '' : unit), x = Math.abs(parseFloat(n));
  if (!u || !isFinite(x) || x === 1 || u.length > 20 || !/^[a-z]+$/.test(u) || /s$/.test(u) || FL_UNIT_NO_PLURAL.has(u)) return u;
  if (!(flIsPieceUnit(u) || FL_PACK_UNITS.has(u))) return u;
  if (/(x|z|ch|sh)$/.test(u)) return u + 'es';
  if (/[^aeiou]y$/.test(u)) return u.slice(0, -1) + 'ies';
  return u + 's';
}
// The word for one piece in "Weight per …" (5 Dec, Jun: "is per piece better or per unit better because piece itself is
// a unit"): the stock unit when it is one item (jar, wick, candle), else "piece". A pack (box, bag) holds many pieces and
// "each" / "unit" say nothing, so those read "piece"; so do mass and volume units.
function flPieceNoun(stockUnit) {
  const u = String(stockUnit || '').trim();
  if (!u || u.length > 24 || ['each', 'piece', 'pieces', 'pc', 'pcs', 'unit', 'units', 'ea'].includes(u.toLowerCase())) return 'piece';
  return flIsPieceUnit(u) ? u : 'piece';
}
// A row counted in pieces whose ingredient is marked "Not mixed in" (a wick, a jar: a part per unit, not a share of the
// mix) sits outside the mix (Jun, 3 Dec): not a share of the whole, not part of the total, the mixed-basis check or the
// per-kg cost; it goes into the batch as counted, and its price per piece of product. In a wt% or vol% recipe and, since
// 27c ("Yes, everywhere"), in a recipe by weight too. Half an apple is mixed in: it stays in. Returns the set of such
// rows; empty when nothing else is mixed (a kit of a jar, a lid and a label stays as written).
function flCountedAside(comp) {
  comp = (comp || []).filter(c => c && (c.ingredientId || c.formulationId));
  const frac = c => { const u = String(c.unit || 'wt%').trim().toLowerCase(); return u === '%' || u.startsWith('wt') || u.startsWith('vol'); };
  const notMixed = c => { const ing = (typeof db !== 'undefined' && db && db.ingredients || []).find(i => i.id === c.ingredientId); return !!(ing && ing.notMixedIn); };
  const aside = comp.filter(c => !c.formulationId && c.ingredientId && !frac(c) && flIsPieceUnit(c.unit) && notMixed(c));
  return aside.length && aside.length < comp.length ? new Set(aside) : new Set();
}
// How many pieces of product a batch makes, for parts counted per piece beside a % recipe (1 wick per candle): the
// batch's own count (12 candles), else its mass over the formula's fill (Pricing per piece: 226.8 g), else 1 (3 Dec).
function flProductUnits(f, batchKg, count) {
  const n = parseFloat(count);
  if (isFinite(n) && n > 0) return n;
  const fl = f && f.pricing && f.pricing.fill, v = fl ? parseFloat(fl.value) : NaN;
  if (batchKg > 0 && isFinite(v) && v > 0) {
    let fillKg = null;
    if (fl.unit in MASS_TO_KG) fillKg = v * MASS_TO_KG[fl.unit];
    else if (fl.unit in VOL_TO_L) { const d = typeof _rolledUpDensity === 'function' ? _rolledUpDensity(f) : null; if (d) fillKg = v * VOL_TO_L[fl.unit] * d; }
    if (fillKg > 0) return batchKg / fillKg;
  }
  // A recipe by weight is one piece of product (226.8 g of candle, 1 wick): 2,721.6 g makes 12 (27c).
  if (batchKg > 0 && f && typeof computeCompositionFractions === 'function') {
    const fr = computeCompositionFractions(f);
    if (fr && !fr.allWt && !fr.allVol && !fr.mixedBasis && fr.totalMassKg > 0) return batchKg / fr.totalMassKg;
  }
  return 1;
}
// Parts Not mixed in that sit inside sub-formulas (a gift set of two candles: two wicks), for fKg of formula f: each
// sub-formula's share of f by mass, over the weight of one of its pieces, × its counted rows; and on down (12-04). f's
// own counted rows are the caller's (flCountedAside). → { draws: [{ ingredientId, pieces, row, sub }], unresolved:
// [{ formulationId, name }] } — unresolved: a sub-formula with counted parts but no weight for one piece (no fill).
function flNestedCounted(f, fKg, _depth, _out, _path) {
  const out = _out || { draws: [], unresolved: [] };
  const depth = _depth || 0, path = _path || [f && f.id];
  if (!f || !(fKg > 0) || depth > 6 || typeof _rowWtFractionsWithin !== 'function') return out;
  const comp = (Array.isArray(f.composition) ? f.composition : []).filter(c => c && (c.ingredientId || c.formulationId));
  const fr = _rowWtFractionsWithin(f, []);
  comp.forEach((c, i) => {
    if (!c.formulationId || c.ingredientId || !(fr[i] > 0) || path.includes(c.formulationId)) return;
    const sub = (typeof flFindById === 'function') ? flFindById('formulations', c.formulationId) : (db.formulations || []).find(x => x.id === c.formulationId);
    if (!sub || sub.deleted) return;
    const subKg = fKg * fr[i];
    const aside = flCountedAside(sub.composition || []);
    if (aside.size) {
      const g = flOnePieceGrams(sub);
      if (!(g > 0)) out.unresolved.push({ formulationId: sub.id, name: sub.name || sub.uid || 'sub-formula' });
      else aside.forEach(r => out.draws.push({ ingredientId: r.ingredientId, pieces: parseFloat(r.amount) * subKg / (g / 1000), row: r, sub }));
    }
    flNestedCounted(sub, subKg, depth + 1, out, path.concat(sub.id));
  });
  return out;
}
// A recipe's rows without its Not mixed in parts, in any unit: an as-prepared "0.5 g" of wick is still not part of the
// mix (27f). All rows marked (a kit) keeps them all.
function flMixRows(comp) {
  comp = Array.isArray(comp) ? comp : [];
  const marked = c => { const ing = c && !c.formulationId && c.ingredientId ? (typeof db !== 'undefined' && db && db.ingredients || []).find(i => i.id === c.ingredientId) : null; return !!(ing && ing.notMixedIn); };
  const keep = comp.filter(c => !marked(c));
  return keep.length && keep.length < comp.length ? keep : comp;
}
// The mass of one piece of product, in g: the formula's fill by mass (or volume × density), else a recipe written by
// weight (226.8 g of candle, 1 wick). Null when neither says. A piece batch prefills its mass per unit with it (27e).
function flOnePieceGrams(f) {
  if (!f) return null;
  const fl = f.pricing && f.pricing.fill, v = fl ? parseFloat(fl.value) : NaN;
  if (isFinite(v) && v > 0) {
    if (fl.unit in MASS_TO_KG) return v * MASS_TO_KG[fl.unit] * 1000;
    if (fl.unit in VOL_TO_L) { const d = typeof _rolledUpDensity === 'function' ? _rolledUpDensity(f) : null; if (d) return v * VOL_TO_L[fl.unit] * d * 1000; }
  }
  if (typeof computeCompositionFractions === 'function') {
    const fr = computeCompositionFractions(f);
    if (fr && !fr.allWt && !fr.allVol && !fr.mixedBasis && fr.totalMassKg > 0) return fr.totalMassKg * 1000;
  }
  return null;
}
// A recipe row counted in pieces ("1 wick"), as kg through its ingredient's weight per piece. Null for any other row,
// or a piece row whose ingredient has no weight per piece (it stays unpriced and unscaled, as before).
// A sub-formula row counted in pieces (2 candles in a gift set, 12 dough balls) weighs its sub-formula's one piece
// (flOnePieceGrams: the fill, or a recipe written by weight); null when that isn't known, or in a loop (12-04).
const _flPieceSubStack = new Set();
function flPieceRowKg(c) {
  if (!c || !flIsPieceUnit(c.unit)) return null;
  if (c.formulationId && !c.ingredientId) {
    const amt = parseFloat(c.amount);
    if (!isFinite(amt) || amt < 0 || _flPieceSubStack.has(c.formulationId)) return null;
    const sub = (typeof flFindById === 'function') ? flFindById('formulations', c.formulationId) : (db.formulations || []).find(f => f.id === c.formulationId);
    if (!sub || sub.deleted || typeof flOnePieceGrams !== 'function') return null;
    _flPieceSubStack.add(c.formulationId);
    try { const g = flOnePieceGrams(sub); return (g != null && isFinite(g) && g > 0) ? amt * g / 1000 : null; }
    finally { _flPieceSubStack.delete(c.formulationId); }
  }
  if (!c.ingredientId) return null;
  const amt = parseFloat(c.amount);
  if (!isFinite(amt) || amt < 0) return null;
  const ing = (typeof flFindById === 'function') ? flFindById('ingredients', c.ingredientId) : (db.ingredients || []).find(i => i.id === c.ingredientId);
  const per = ing ? flPieceMassKg(ing.unitMass) : null;
  return per == null ? null : amt * per;
}
function costPerKgInOwnCurrency(cost, density, densityUnit, unitMass) {
  if (!cost || cost.value == null || cost.value === '' || (typeof flCostHidden === 'function' && flCostHidden())) return null;
  const v = parseFloat(cost.value);
  if (!isFinite(v)) return null;
  const u = cost.unit || 'kg';

  if (u in MASS_TO_KG) return v / MASS_TO_KG[u];
  // A price per piece ($0.12 per wick) through the weight per piece.
  if (flIsPieceUnit(u)) { const per = flPieceMassKg(unitMass); return per ? v / per : null; }

  if (u in VOL_TO_L) {
    const d = _densityToKgPerL(density, densityUnit);
    if (!d) return null;
    // $/u → $/L → $/kg
    return (v / VOL_TO_L[u]) / d;
  }
  return null;
}

// ============================================================
// CURRENCY RATES — live via Frankfurter (free, no key), cached
// daily in localStorage. Falls back to static rates if offline.
// ============================================================
const FX_LS_KEY = 'formlab_fx_v1';
const FX_FALLBACK = {
  // Approximate rates per 1 USD as of mid-2026. Used only when the
  // live fetch fails (offline). Don't rely on these for finance.
  base: 'USD',
  rates: {
    USD: 1, EUR: 0.92, GBP: 0.79, JPY: 156, CNY: 7.23,
    CAD: 1.37, AUD: 1.52, CHF: 0.89, INR: 83.5, BRL: 5.1,
    SGD: 1.26, HKD: 7.84, KRW: 1336, MXN: 16.9,   // Frankfurter 2026-09-09
    PKR: 278,                                      // not on Frankfurter; see _backfillMissingFxRates
  },
};
let _fxCache = null;

async function ensureFxRates() {
  if (_fxCache) return _fxCache;
  try {
    const raw = localStorage.getItem(FX_LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const today = flTodayIso();
      if (parsed && parsed.date === today && parsed.base === 'USD') {
        _fxCache = parsed;
        return _fxCache;
      }
    }
  } catch {}

  try {
    // Frankfurter migrated api.frankfurter.app → api.frankfurter.dev (the old
    // host now 301-redirects, and a browser fetch can't follow that cross-origin
    // redirect under CORS — the request failed with "No Access-Control-Allow-
    // Origin"). Hit the new /v1 endpoint directly; it sends `access-control-
    // allow-origin: *` and returns the same { base, date, rates } shape.
    const res = await fetch('https://api.frankfurter.dev/v1/latest?base=USD');
    if (!res.ok) throw new Error('Frankfurter returned ' + res.status);
    const data = await res.json();
    const rates = { USD: 1, ...data.rates };
    // Frankfurter is ECB-only (~30 currencies). Any currency we list that it
    // doesn't price (PKR today) gets a live rate from a broader secondary
    // source, so the picker never offers a currency whose conversions are null.
    await _backfillMissingFxRates(rates);
    const date = flTodayIso();
    _fxCache = { date, base: 'USD', rates };
    try { localStorage.setItem(FX_LS_KEY, JSON.stringify(_fxCache)); } catch {}
    return _fxCache;
  } catch {
    _fxCache = FX_FALLBACK;
    return _fxCache;
  }
}

// Backfill live rates for listed currencies the primary (ECB/Frankfurter)
// source doesn't cover — e.g. PKR, which isn't an ECB reference currency.
// Mutates `rates` in place. Best-effort: on any failure the currency simply
// stays missing from the live cache and convertCurrencySync falls back to the
// FX_FALLBACK approximate for it. Source: exchangerate-api's free open endpoint
// (no key, CORS '*', ~160 currencies, daily refresh).
async function _backfillMissingFxRates(rates) {
  const missing = COST_CURRENCIES.map(c => c.code).filter(code => rates[code] == null);
  if (!missing.length) return;
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD');
    if (!res.ok) return;
    const data = await res.json();
    const supp = data && data.rates;
    if (!supp) return;
    for (const code of missing) {
      if (typeof supp[code] === 'number' && isFinite(supp[code])) rates[code] = supp[code];
    }
  } catch { /* leave missing; the per-code FX_FALLBACK in convertCurrencySync covers it */ }
}

function convertCurrencySync(amount, from, to) {
  if (amount == null || !isFinite(amount)) return null;
  if (from === to) return amount;
  const cache = _fxCache || FX_FALLBACK;
  const r = cache.rates;
  // Per-code fallback: if the live cache is missing a rate (e.g. the PKR
  // backfill fetch failed this session), use the approximate FX_FALLBACK for
  // that code rather than returning null and blanking the whole cost panel.
  const rateOf = code => (r[code] != null ? r[code] : FX_FALLBACK.rates[code]);
  const rFrom = rateOf(from), rTo = rateOf(to);
  if (rFrom == null || rTo == null) return null;
  // Cache is USD-based; convert from→USD→to
  const usd = amount / rFrom;
  return usd * rTo;
}

// ============================================================
// DISPLAY CURRENCY — user's preferred currency for totals/UI
// ============================================================
const DISPLAY_CCY_LS_KEY = 'formlab_display_currency';

function getDisplayCurrency() {
  return localStorage.getItem(DISPLAY_CCY_LS_KEY) || 'USD';
}
function setDisplayCurrency(code) {
  if (!COST_CURRENCIES.some(c => c.code === code)) return;
  localStorage.setItem(DISPLAY_CCY_LS_KEY, code);
  // Per-user preference: write-through to the cloud (Pro). localStorage stays the
  // offline/Free store; the hook persists it on the user's profile. Best-effort.
  try { (typeof window !== 'undefined' ? window.__pro : null)?.onDisplayCurrency?.(code); } catch (_) {}
}
// Apply a cloud-loaded currency without echoing back to the cloud (used by the
// Pro layer after it reads the signed-in user's profile on boot).
function applyDisplayCurrencyFromCloud(code) {
  if (!code || !COST_CURRENCIES.some(c => c.code === code)) return;
  if (localStorage.getItem(DISPLAY_CCY_LS_KEY) === code) return;
  localStorage.setItem(DISPLAY_CCY_LS_KEY, code);
  if (typeof reRender === 'function') { try { reRender(); } catch (_) {} }
}

// Live-FX provenance for cost panels: the date the cached rates were fetched,
// or a clear "offline / approximate" note when the live fetch hasn't landed.
function fxAsOfHint() {
  if (_fxCache && _fxCache !== FX_FALLBACK && _fxCache.date) return 'FX ' + _fxCache.date;
  return 'approx FX';
}

// Reusable global display-currency switcher for any cost panel. All cost figures
// share the one global pref (getDisplayCurrency), so changing it here re-renders
// the whole app in that currency. `reRenderJs` is a JS expression run right after
// the change to repaint the current view (e.g. "renderBatchDetail('b1')").
// `betweenHtml` (optional) is slotted between the select and the FX hint — the
// ingredient Cost tab puts its display-unit switcher there so currency, unit
// and FX date read as one row.
function displayCurrencyControlHtml(reRenderJs, betweenHtml) {
  const cur = getDisplayCurrency();
  const opts = COST_CURRENCIES
    .map(c => `<option value="${c.code}"${c.code === cur ? ' selected' : ''}>${c.code} ${c.symbol}</option>`)
    .join('');
  const after = String(reRenderJs || '');
  return `<select class="cost-ccy-select" onclick="event.stopPropagation()" `
    + `title="Display currency for all cost figures, live FX" `
    + `onchange="setDisplayCurrency(this.value);${after}" `
    + `style="padding:3px 6px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:inherit;background:var(--dk-surface, #fff)">${opts}</select>`
    + (betweenHtml || '')
    + `<span class="cost-ccy-fxhint" style="font-size:10.5px;color:var(--text-muted);margin-left:6px;white-space:nowrap">${fxAsOfHint()}</span>`;
}

// ============================================================
// DISPLAY COST UNIT — per-user "show prices per …" for the ingredient Cost
// tab. Mirrors the display currency: the ENTERED price stays the source of
// truth, this only picks the unit of the read-only "≈ …" conversion line.
// '' = show in the unit the price was entered in. Synced per user via
// VIEW_PREF_KEYS (list-shell.js) like the other view prefs.
// ============================================================
const DISPLAY_COST_UNIT_LS_KEY = 'formlab_cost_display_unit';
function getDisplayCostUnit() {
  try { return localStorage.getItem(DISPLAY_COST_UNIT_LS_KEY) || ''; } catch (_) { return ''; }
}
function setDisplayCostUnit(u) {
  u = u || '';
  if (u && !(u in MASS_TO_KG) && !(u in VOL_TO_L)) return;
  if (typeof saveViewPref === 'function') saveViewPref(DISPLAY_COST_UNIT_LS_KEY, u);
  else { try { localStorage.setItem(DISPLAY_COST_UNIT_LS_KEY, u); } catch (_) {} }
}

// Convert an ing.cost to price-per-`unit` in the cost's OWN currency.
// mass↔mass and vol↔vol are exact; mass↔vol needs the ingredient's density.
// Returns null when the conversion isn't possible (no density, unknown unit).
function costPerUnitInOwnCurrency(cost, unit, density, densityUnit, unitMass) {
  if (!cost || cost.value == null || cost.value === '' || !unit || (typeof flCostHidden === 'function' && flCostHidden())) return null;
  const v = parseFloat(cost.value);
  if (!isFinite(v)) return null;
  const from = cost.unit || 'kg';
  if (from === unit) return v;
  const kgPerL = _densityToKgPerL(density, densityUnit);
  // A counted ingredient (wicks): $5/kg ↔ $/piece through the weight per piece (2 Dec).
  if (typeof flIsPieceUnit === 'function' && (flIsPieceUnit(from) || flIsPieceUnit(unit))) {
    const perKg = costPerKgInOwnCurrency(cost, density, densityUnit, unitMass);
    if (perKg == null) return null;
    if (flIsPieceUnit(unit)) { const pk = flPieceMassKg(unitMass); return pk != null ? perKg * pk : null; }
    return convertPricePerBasis(perKg, 'kg', unit, kgPerL || null);
  }
  return convertPricePerBasis(v, from, unit, kgPerL || null);
}

// Unit switcher paired with displayCurrencyControlHtml on the Cost tab. Options
// are the common basis units plus the entered unit; the cross-family choices
// (volume for a mass price, or vice versa) are disabled until the ingredient
// has a density, with the reason in the option's tooltip.
function displayCostUnitControlHtml(cost, density, densityUnit, reRenderJs) {
  const entered = (cost && cost.unit) || 'kg';
  const cur = getDisplayCostUnit() || entered;
  const hasDensity = !!_densityToKgPerL(density, densityUnit);
  const fromMass = entered in MASS_TO_KG;
  const list = COST_BASIS_UNITS.slice();
  if (list.indexOf(entered) === -1) list.unshift(entered);
  if (cur !== entered && list.indexOf(cur) === -1) list.push(cur);
  const opts = list.map(u => {
    const sameFamily = (u in MASS_TO_KG) === fromMass;
    const off = !sameFamily && !hasDensity;
    const t = off ? ' title="Set a density on the Identification tab to convert between mass and volume"' : '';
    return `<option value="${u}"${u === cur ? ' selected' : ''}${off ? ' disabled' : ''}${t}>/ ${u}</option>`;
  }).join('');
  const after = String(reRenderJs || '');
  return `<select class="cost-ccy-select cost-unit-select" onclick="event.stopPropagation()" `
    + `title="Show the price per this unit (the entered price is unchanged)" `
    + `onchange="setDisplayCostUnit(this.value);${after}" `
    + `style="padding:3px 6px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:inherit;background:var(--dk-surface, #fff)">${opts}</select>`;
}

// ============================================================
// FORMATTING
// ============================================================
function formatMoney(amount, currency) {
  if (amount == null || !isFinite(amount)) return '—';
  // Under one cent (a per-kg price of water, say), 2 decimals read "$0.00";
  // show 3 significant digits instead ("$0.002"). Everything else unchanged
  // (build 33g).
  const tiny = amount !== 0 && Math.abs(amount) < 0.01;
  // Under one unit, a third decimal when there is one: a cleaner's rows at $0.036 and $0.044 per kg both read "$0.04",
  // and the rows did not add up to the total (24 Dec). $0.50 stays $0.50.
  const small = !tiny && Math.abs(amount) < 1 && Math.abs(amount * 100 - Math.round(amount * 100)) > 0.05;
  try {
    return new Intl.NumberFormat(undefined, tiny
      ? { style: 'currency', currency, maximumSignificantDigits: 3 }
      : { style: 'currency', currency, maximumFractionDigits: small ? 3 : 2 }).format(amount);
  } catch {
    const sym = COST_CURRENCIES.find(c => c.code === currency)?.symbol || '';
    return sym + (tiny ? String(+amount.toPrecision(3)) : amount.toFixed(small ? 3 : 2));
  }
}

function formatCostPerUnit(cost) {
  if (!cost || cost.value == null || cost.value === '' || (typeof flCostHidden === 'function' && flCostHidden())) return '—';
  const v = parseFloat(cost.value);
  if (!isFinite(v)) return '—';
  return `${formatMoney(v, cost.currency || 'USD')} / ${cost.unit || 'kg'}`;
}

// ============================================================
// FORMULATION COST ROLLUP
// Returns { perKg, currency, breakdown, missing, basis }.
// Handles three cases:
//   - all rows in wt%:  cost-per-kg directly from $/kg × wt fraction
//   - all rows in vol%: derive formulation density from per-row
//                       (vol fraction × ing density), then $/kg
//   - mixed:            best-effort wt% with vol rows in `missing`
// Volume rows need each ingredient's density to be priced.
// ============================================================
function computeFormulationCost(formulation, displayCcy, basisUnit, _seen) {
  const comp = formulation.composition || [];
  // Currency precedence: explicit arg → viewer's display preference → formulation's saved currency → USD.
  // formulation.costCurrency is the currency the owner used when entering costs, but in a shared
  // workspace each viewer should always see costs in their own preferred currency.
  displayCcy = displayCcy || getDisplayCurrency() || formulation.costCurrency || 'USD';
  basisUnit  = basisUnit  || formulation.costBasisUnit || 'kg';
  // 0267: cost hidden from this Viewer: an unpriced result (every caller already shows "—" for one), flagged hidden.
  if (typeof flCostHidden === 'function' && flCostHidden()) return { perKg: null, perBasis: null, basisUnit, basisOk: false, coveragePct: 0, currency: displayCcy, breakdown: [], missing: [], basis: 'wt', formulationKgPerL: null, hidden: true };
  const overrides = formulation.costOverrides || {};
  const breakdown = [];
  const missing   = [];

  // Recursion guard for nested formulations. _seen is the chain of
  // formulation ids currently being priced; if the same id shows up
  // again, that's a cycle (should have been caught at add time, but be
  // defensive) and we skip the offending sub-row.
  _seen = _seen || new Set();
  if (formulation && formulation.id) _seen = new Set([..._seen, formulation.id]);

  // Resolve each sub-formula row to a "synthetic ingredient" with a
  // recursively-computed $/kg and a rolled-up density. The main loop
  // below then treats sub-formula rows just like ingredient rows.
  const subResolve = new Map();
  for (const c of comp) {
    if (!c.formulationId) continue;
    // By id through the draw's index (12a): a scan per row, per formula, was
    // most of the Inventory roll-up's cost at 20k records.
    const subF = (typeof flFindById === 'function') ? flFindById('formulations', c.formulationId) : db.formulations.find(g => g.id === c.formulationId);
    if (!subF) { missing.push({ reason: 'sub-formula deleted', row: c }); continue; }
    if (_seen.has(subF.id)) { missing.push({ reason: 'cycle detected', row: c }); continue; }
    const subRes = computeFormulationCost(subF, displayCcy, 'kg', _seen);
    const subDensity = (typeof _rolledUpDensity === 'function') ? _rolledUpDensity(subF) : null;
    // Its parts Not mixed in (a candle's wick) are priced per piece of it, outside its per-kg cost. Inside a parent
    // they go by mass: per piece ÷ the weight of one piece, so a gift set of two candles pays for two wicks (12-04).
    const subMissing = (subRes.missing || []).slice();
    let countedPerKg = 0;
    if (flCountedAside(subF.composition || []).size) {
      const g = typeof flOnePieceGrams === 'function' ? flOnePieceGrams(subF) : null;
      (subRes.countedUnpriced || []).forEach(ing => subMissing.push({ reason: 'no price per piece (counted per piece)', ingredient: ing }));
      if (!(g > 0)) subMissing.push({ reason: 'set a fill to count its parts per piece', subFormula: subF });
      else if (subRes.countedPerPiece != null) countedPerKg = subRes.countedPerPiece / (g / 1000);
    }
    const perKgAll = (subRes.perKg != null && isFinite(subRes.perKg)) ? subRes.perKg + countedPerKg : subRes.perKg;
    subResolve.set(c, {
      subFormula: subF,
      perKgDisplay: perKgAll,               // $/kg in displayCcy, its counted parts included
      perKgOwn:     perKgAll,               // already converted
      countedPerKg,                         // of which its parts per piece
      density:      subDensity,             // kg/L, may be null
      missing:      subMissing,
      basisOk:      subRes.basisOk,
    });
  }

  // Classify each row's unit into one of five buckets:
  //   wt-frac   "wt%" / "%"
  //   vol-frac  "vol%"
  //   mass-abs  g / kg / mg / lb / oz / ton / ...
  //   vol-abs   mL / L / gal / drum / ...
  //   unknown   anything else (each, count, etc.)
  // NOTE: MASS_TO_KG / VOL_TO_L keys are case-sensitive ('L' for litre,
  // 'mL' for millilitre — distinct from 'l' / 'ml' which aren't keys).
  // We check the raw unit first; if that misses, fall back to a
  // case-normalized form so users typing "ML" or "kG" still resolve.
  const classifyUnit = u => {
    const raw = String(u || 'wt%').trim();
    const lower = raw.toLowerCase();
    if (lower.startsWith('wt') || raw === '%') return 'wt-frac';
    if (lower.startsWith('vol')) return 'vol-frac';
    if (raw in MASS_TO_KG)   return 'mass-abs';
    if (raw in VOL_TO_L)     return 'vol-abs';
    if (raw in LENGTH_TO_M)  return 'length-abs';
    // Case-insensitive fallback
    for (const k of Object.keys(MASS_TO_KG))  if (k.toLowerCase() === lower) return 'mass-abs';
    for (const k of Object.keys(VOL_TO_L))    if (k.toLowerCase() === lower) return 'vol-abs';
    for (const k of Object.keys(LENGTH_TO_M)) if (k.toLowerCase() === lower) return 'length-abs';
    return 'unknown';
  };
  // Map any user-typed unit back to the canonical key.
  const canonUnit = u => {
    const raw = String(u || '').trim();
    if (raw in MASS_TO_KG || raw in VOL_TO_L || raw in LENGTH_TO_M) return raw;
    const lower = raw.toLowerCase();
    for (const k of Object.keys(MASS_TO_KG))  if (k.toLowerCase() === lower) return k;
    for (const k of Object.keys(VOL_TO_L))    if (k.toLowerCase() === lower) return k;
    for (const k of Object.keys(LENGTH_TO_M)) if (k.toLowerCase() === lower) return k;
    return raw;
  };

  // A piece row with a weight per piece counts as mass (2 Dec).
  const _aside = flCountedAside(comp);
  const kinds = comp.map(c => _aside.has(c) ? 'counted' : (flPieceRowKg(c) != null ? 'mass-abs' : classifyUnit(c.unit)));
  const allWt   = comp.length && kinds.every(k => k === 'wt-frac' || k === 'counted') && kinds.includes('wt-frac');
  const allVol  = comp.length && kinds.every(k => k === 'vol-frac' || k === 'counted') && kinds.includes('vol-frac');
  // A counted row still missing its weight per piece is reported on its own; it must not knock the gram rows off the absolute basis.
  const allAbs  = comp.length && kinds.every((k, i) => k === 'mass-abs' || k === 'vol-abs' || (k !== 'wt-frac' && k !== 'vol-frac' && flIsPieceUnit(comp[i].unit)))
    && kinds.some(k => k === 'mass-abs' || k === 'vol-abs');
  const basis   = allVol ? 'vol' : (allAbs ? 'abs' : 'wt');

  // === Vol-% recipe: derive formulation density from per-row densities ===
  // Sub-formula rows use their rolled-up density (computed above).
  let formulationKgPerL = null;
  if (allVol) {
    let sumKg = 0, ok = true;
    for (const c of comp) {
      if (_aside.has(c)) continue;
      let d = null;
      if (c.formulationId) {
        d = subResolve.get(c)?.density || null;
      } else {
        const ing = db.ingredients.find(i => i.id === c.ingredientId);
        d = ing ? _densityToKgPerL(ing.density, ing.densityUnit) : null;
      }
      const amt = parseFloat(c.amount);
      if (!d || !isFinite(amt) || flBadAmount(c.amount, c.unit)) { ok = false; break; }
      sumKg += (amt / 100) * d;
    }
    formulationKgPerL = ok ? sumKg : null;
  }

  // === Absolute recipe: convert every row to kg (using density for volume
  // rows), sum to total mass, then use per-row mass fractions. Also track
  // total volume so we can derive the formulation density for basis-unit
  // conversion if all rows have densities. ===
  const massKgPerRow = new Map();   // c <span class="fl-ar fl-ar-e"></span> row mass in kg
  const volLPerRow   = new Map();   // c <span class="fl-ar fl-ar-e"></span> row volume in L (when known)
  let totalMassKg = 0;
  let totalVolL   = 0;
  let allAbsHaveDensity = true;
  if (allAbs) {
    for (const c of comp) {
      const u = canonUnit(c.unit || '');
      const amt = parseFloat(c.amount);
      let d = null;
      if (c.formulationId) {
        if (!subResolve.has(c)) continue;
        d = subResolve.get(c).density;
      } else {
        const ing = db.ingredients.find(i => i.id === c.ingredientId);
        if (!ing) continue;
        d = _densityToKgPerL(ing.density, ing.densityUnit);
      }
      if (!isFinite(amt) || flBadAmount(c.amount, c.unit)) continue;
      if (_aside.has(c)) continue;   // not mixed in: outside the recipe's mass (27c)
      const _pk = flPieceRowKg(c);
      if (_pk != null || u in MASS_TO_KG) {
        const m = _pk != null ? _pk : amt * MASS_TO_KG[u];
        massKgPerRow.set(c, m);
        totalMassKg += m;
        if (d) { const v = m / d; volLPerRow.set(c, v); totalVolL += v; }
        else allAbsHaveDensity = false;
      } else if (u in VOL_TO_L) {
        const v = amt * VOL_TO_L[u];
        if (d) {
          const m = v * d;
          massKgPerRow.set(c, m);
          volLPerRow.set(c, v);
          totalMassKg += m;
          totalVolL   += v;
        } else {
          allAbsHaveDensity = false;
        }
      }
    }
    if (allAbsHaveDensity && totalMassKg > 0 && totalVolL > 0) {
      formulationKgPerL = totalMassKg / totalVolL;
    }
  }

  let totalPerKg  = 0;
  let totalPct    = 0;

  // A counted part's cost for one piece of product (1 wick at $0.12), in the display currency: a price per piece times
  // the count, or a price per kg (or L) through the weight per piece. Null when it can't be priced (3 Dec).
  let countedPerPiece = 0;
  const countedUnpriced = [], countedRows = [];   // countedRows: each counted row's cost per piece of product (the split, 12-04)
  const _countedRowCost = (ing, c) => {
    if (!ing.cost || ing.cost.value == null || ing.cost.value === '') return null;
    const v = parseFloat(ing.cost.value), n = parseFloat(c.amount);
    if (!isFinite(v) || !isFinite(n)) return null;
    let own = null;
    if (flIsPieceUnit(ing.cost.unit || '')) own = v * n;
    else { const pk = costPerKgInOwnCurrency(ing.cost, ing.density, ing.densityUnit, ing.unitMass), kg = flPieceRowKg(c); if (pk != null && kg != null) own = pk * kg; }
    return own == null ? null : convertCurrencySync(own, ing.cost.currency || 'USD', displayCcy);
  };
  const tryAutoPrice = (ing, c, unit, amount, kind) => {
    if (!ing.cost || ing.cost.value == null || ing.cost.value === '') return { ok: false, reason: 'no cost on file' };
    const perKgOwn = costPerKgInOwnCurrency(ing.cost, ing.density, ing.densityUnit, ing.unitMass);
    if (perKgOwn == null) return { ok: false, reason: FL_PACK_UNITS.has(String(ing.cost.unit || '').trim().toLowerCase())
      ? `price is per ${String(ing.cost.unit).trim()}: enter it per piece (with a weight per piece) or per kg`
      : 'could not convert price unit (needs density?)' };
    const perKgDisplay = convertCurrencySync(perKgOwn, ing.cost.currency || 'USD', displayCcy);
    if (perKgDisplay == null) return { ok: false, reason: 'unknown currency rate' };

    if (kind === 'wt-frac') {
      return { ok: true, perKgOwn, perKgDisplay, contribution: (amount / 100) * perKgDisplay };
    }
    if (kind === 'vol-frac') {
      const d = _densityToKgPerL(ing.density, ing.densityUnit);
      if (!allVol || !formulationKgPerL || !d) return { ok: false, reason: 'vol-% needs density for every row and a vol-only recipe' };
      const massFraction = ((amount / 100) * d) / formulationKgPerL;
      return { ok: true, perKgOwn, perKgDisplay, contribution: massFraction * perKgDisplay };
    }
    if (kind === 'mass-abs' || kind === 'vol-abs') {
      if (!allAbs) return { ok: false, reason: 'absolute amounts cannot be mixed with wt%/vol% in the same recipe' };
      const m = massKgPerRow.get(c);
      if (m == null || totalMassKg <= 0) {
        return { ok: false, reason: kind === 'vol-abs' ? 'volume amount needs ingredient density' : 'cannot determine row mass' };
      }
      const massFraction = m / totalMassKg;
      return { ok: true, perKgOwn, perKgDisplay, contribution: massFraction * perKgDisplay };
    }
    if (kind === 'length-abs') {
      return { ok: false, reason: 'length-based recipes are not auto-priced yet — set a per-row override' };
    }
    return { ok: false, reason: `unsupported composition unit "${c.unit}"` };
  };

  for (const c of comp) {
    // ---- Sub-formula row: treat as a synthetic ingredient priced
    //      via the recursive computeFormulationCost above. ----
    if (c.formulationId) {
      const sub = subResolve.get(c);
      if (!sub) continue;   // 'sub-formula deleted' / 'cycle detected' already in missing[]
      const amount = parseFloat(c.amount);
      if (flBadAmount(c.amount, c.unit)) { missing.push({ reason: `bad amount (${flBadAmount(c.amount, c.unit)})`, subFormula: sub.subFormula }); continue; }
      if (!isFinite(amount)) { missing.push({ reason: 'no amount', subFormula: sub.subFormula }); continue; }
      const kind = flPieceRowKg(c) != null ? 'mass-abs' : classifyUnit((c.unit || 'wt%').toLowerCase());
      if (kind === 'unknown') { missing.push({ reason: flIsPieceUnit(c.unit) ? `set a fill (or a recipe by weight) on ${sub.subFormula.name || 'the sub-formula'} to cost "${c.unit}"` : `unsupported composition unit "${c.unit}"`, subFormula: sub.subFormula }); continue; }
      const perKgDisplay = sub.perKgDisplay;
      let contribution = null;
      if (kind === 'wt-frac') {
        contribution = (amount / 100) * perKgDisplay;
      } else if (kind === 'vol-frac') {
        if (!allVol || !formulationKgPerL || !sub.density) {
          missing.push({ reason: 'vol-% needs density for every row and a vol-only recipe', subFormula: sub.subFormula });
          continue;
        }
        const massFraction = ((amount / 100) * sub.density) / formulationKgPerL;
        contribution = massFraction * perKgDisplay;
      } else if (kind === 'mass-abs' || kind === 'vol-abs') {
        if (!allAbs) { missing.push({ reason: 'absolute amounts cannot be mixed with wt%/vol%', subFormula: sub.subFormula }); continue; }
        const m = massKgPerRow.get(c);
        if (m == null || totalMassKg <= 0) {
          missing.push({ reason: kind === 'vol-abs' ? 'volume amount needs sub-formula density' : 'cannot determine row mass', subFormula: sub.subFormula });
          continue;
        }
        const massFraction = m / totalMassKg;
        contribution = massFraction * perKgDisplay;
      } else {
        missing.push({ reason: `unsupported composition unit "${c.unit}"`, subFormula: sub.subFormula });
        continue;
      }
      totalPerKg += contribution;
      totalPct   += amount;
      breakdown.push({ row: c,
        subFormula: sub.subFormula, ingredient: null,
        amount, unit: c.unit || 'wt%',
        perKgOwn: sub.perKgOwn, perKgDisplay,
        contribution, overridden: false,
        density: sub.density,
      });
      // Surface any deep-pricing gaps inside the sub-formula so the parent's
      // "X rows unpriced" warning still reflects reality. Preserve the
      // original ingredient (or subFormula) reference so the unpriced
      // tooltip can render the actual name — the earlier shape dropped
      // m.ingredient and the display fell back to "?" for anything at
      // depth >= 2 (Parent → SubB → ingredient inside SubB → all surfaced
      // as "?: (in SubB) no cost on file" instead of "PigmentX: …").
      for (const m of (sub.missing || [])) {
        missing.push({
          reason: `(in ${sub.subFormula.name || 'sub-formula'}) ${m.reason}`,
          ingredient: m.ingredient || null,
          subFormula: m.subFormula || sub.subFormula,
        });
      }
      continue;
    }

    const ing = (typeof flFindById === 'function') ? flFindById('ingredients', c.ingredientId) : db.ingredients.find(i => i.id === c.ingredientId);
    if (!ing) { missing.push({ reason: 'ingredient deleted', row: c }); continue; }
    const unit = (c.unit || 'wt%').toLowerCase();
    const amount = parseFloat(c.amount);
    if (flBadAmount(c.amount, c.unit)) { missing.push({ reason: `bad amount (${flBadAmount(c.amount, c.unit)})`, ingredient: ing }); continue; }
    if (!isFinite(amount)) { missing.push({ reason: 'no amount', ingredient: ing }); continue; }

    if (_aside.has(c)) {   // counted beside a % recipe: outside the per-kg cost (flCountedAside); priced per piece of product
      const cc = _countedRowCost(ing, c);
      if (cc == null) countedUnpriced.push(ing); else { countedPerPiece += cc; countedRows.push({ row: c, ingredient: ing, perPiece: cc }); }
      continue;
    }
    const kind = flPieceRowKg(c) != null ? 'mass-abs' : classifyUnit(unit);
    if (kind === 'unknown') {
      missing.push({ reason: flIsPieceUnit(c.unit) ? `set a weight per piece on ${ing.name || 'the ingredient'} to cost "${c.unit}"` : `unsupported composition unit "${c.unit}"`, ingredient: ing });
      continue;
    }

    const auto = tryAutoPrice(ing, c, unit, amount, kind);
    if (auto.ok) {
      totalPerKg += auto.contribution;
      totalPct   += amount;
      breakdown.push({ row: c,
        ingredient: ing, amount, unit: c.unit || 'wt%',
        perKgOwn: auto.perKgOwn, perKgDisplay: auto.perKgDisplay,
        contribution: auto.contribution,
        overridden: false,
      });
      continue;
    }

    // Auto-pricing failed. Check for a manual override.
    const ov = overrides[ing.id];
    if (ov && ov.value != null && isFinite(parseFloat(ov.value))) {
      const ovValueOwn = parseFloat(ov.value);
      const ovUnit     = ov.basisUnit || 'kg';
      const ovCcy      = ov.currency  || 'USD';
      // Currency conversion: override was stored in ovCcy; rollup is in displayCcy.
      const ovValue = ovCcy === displayCcy ? ovValueOwn : convertCurrencySync(ovValueOwn, ovCcy, displayCcy);
      // Unit conversion (override is in "$ per basisUnit of formulation").
      let perBasisContribution = null;
      if (ovValue != null) {
        if (ovUnit === basisUnit) {
          perBasisContribution = ovValue;
        } else if (ovUnit in MASS_TO_KG && basisUnit in MASS_TO_KG) {
          const inKg = ovValue / MASS_TO_KG[ovUnit];
          perBasisContribution = inKg * MASS_TO_KG[basisUnit];
        }
      }
      const stale = perBasisContribution == null;
      breakdown.push({ row: c,
        ingredient: ing, amount, unit: c.unit || 'wt%',
        perKgOwn: null, perKgDisplay: null,
        contribution: stale ? 0 : perBasisContribution,
        overridden: true,
        overrideValue: ovValueOwn,
        overrideUnit:  ovUnit,
        overrideCurrency: ovCcy,
        overrideStale: stale,
        contributionIsAlreadyInBasis: true,
      });
      continue;
    }

    missing.push({ reason: auto.reason, ingredient: ing });
  }

  // === Convert $/kg of formulation → $/basisUnit of formulation ===
  // For per-row priced contributions, totalPerKg is the running sum in $/kg.
  // Compute scaling so we can also expose perBasisUnit and perBasisRow.
  let basisOk = true;
  let basisScale = 1;            // multiplier from $/kg of formulation to $/basisUnit of formulation
  if (basisUnit in MASS_TO_KG) {
    basisScale = MASS_TO_KG[basisUnit];
  } else if (basisUnit in VOL_TO_L) {
    // Need a formulation density (kg/L) to do mass→volume conversion
    let formKgPerL = formulationKgPerL;
    if (!formKgPerL) {
      // The formula's own density — a declared finished density first, else the ideal-mix estimate
      // (nesting.js), the same number the Properties tab and every batch use. It was a weight-average
      // of the rows here, which is not how densities mix and which quietly skipped rows that had none:
      // a paint of 1.411 kg/L priced at 1.97, so $1.87 / L read $2.61 / L (dogfood 25 Dec).
      formKgPerL = (typeof _rolledUpDensity === 'function') ? _rolledUpDensity(formulation) : null;
    }
    if (formKgPerL) {
      basisScale = formKgPerL * VOL_TO_L[basisUnit];
    } else {
      basisOk = false;
    }
  } else if (basisUnit !== 'kg') {
    basisOk = false;
  }

  // Apply scale to per-row priced contributions (overridden rows already
  // carry their contribution in basis terms).
  let totalPerBasis = 0;
  for (const b of breakdown) {
    if (b.contributionIsAlreadyInBasis) {
      totalPerBasis += b.contribution;
      b.perBasis = b.contribution;
    } else if (basisOk) {
      b.perBasis = b.contribution * basisScale;
      totalPerBasis += b.perBasis;
    } else {
      b.perBasis = null;
    }
    // Per-kg of the ingredient → also expose per-basisUnit of the ingredient
    if (b.perKgDisplay != null && basisOk && !(basisUnit in VOL_TO_L)) {
      // Ingredient per-basisUnit: only meaningful for mass conversions
      b.perBasisRate = b.perKgDisplay * MASS_TO_KG[basisUnit];
    } else if (b.perKgDisplay != null && basisOk) {
      // Volume basis: use ingredient density (or sub-formula rolled-up density)
      let d = null;
      if (b.ingredient) {
        d = _densityToKgPerL(b.ingredient.density, b.ingredient.densityUnit);
      } else if (b.subFormula) {
        d = b.density || (typeof _rolledUpDensity === 'function' ? _rolledUpDensity(b.subFormula) : null);
      }
      b.perBasisRate = d ? b.perKgDisplay * d * VOL_TO_L[basisUnit] : null;
    }
  }

  return {
    perKg: totalPerKg,
    perBasis: basisOk ? totalPerBasis : null,
    basisUnit,
    basisOk,
    coveragePct: totalPct,
    currency: displayCcy,
    breakdown,
    missing,
    // No row has a price yet: the $0.00 the sums come to is "not priced", not
    // free (dogfood 11 Dec: a new Free user's lotion read "$0.00 / kg").
    nonePriced: missing.length > 0 && !(totalPerKg > 0),
    basis,                       // 'wt' or 'vol' (recipe basis, not display basis)
    formulationKgPerL,           // only meaningful when basis === 'vol'
    // Parts counted per piece of product beside a % recipe (1 wick): their cost for one piece, outside perKg; null
    // when there are none, or one of them has no usable price (countedUnpriced names it).
    countedPerPiece: _aside.size && !countedUnpriced.length ? countedPerPiece : null,
    countedUnpriced,
    countedRows,
  };
}

// Common basis units the user can pick in the composition cost column.
const COST_BASIS_UNITS = ['kg', 'g', 'lb', 'oz', 'ton', 'L', 'mL', 'gal'];

// Convert a money-per-basis value from one basis to another. Mass↔mass and
// volume↔volume are direct; mass↔volume needs formulationKgPerL (derived
// by computeFormulationCost when possible). Returns null if a needed
// density is missing.
// 'each' is a price per piece of product; fill {value, unit} is how much goes in one (250 g, 50 mL), on f.pricing.fill.
function convertPricePerBasis(price, fromBasis, toBasis, formulationKgPerL, fill) {
  if (price == null || !isFinite(price)) return null;
  if (fromBasis === toBasis) return price;
  const scaleFromKg = u => {
    if (u === 'each') {
      const v = fill ? parseFloat(fill.value) : NaN;
      if (!(isFinite(v) && v > 0)) return null;
      if (fill.unit in MASS_TO_KG) return v * MASS_TO_KG[fill.unit];
      if (fill.unit in VOL_TO_L && formulationKgPerL) return v * VOL_TO_L[fill.unit] * formulationKgPerL;
      return null;
    }
    if (u === 'kg') return 1;
    if (u in MASS_TO_KG) return MASS_TO_KG[u];
    if (u in VOL_TO_L) {
      if (!formulationKgPerL) return null;
      return formulationKgPerL * VOL_TO_L[u];
    }
    return null;
  };
  const sFrom = scaleFromKg(fromBasis);
  const sTo   = scaleFromKg(toBasis);
  if (sFrom == null || sTo == null) return null;
  // price_per_kg = price_per_fromBasis / sFrom
  // price_per_toBasis = price_per_kg × sTo
  return price * (sTo / sFrom);
}

// ============================================================
// COMPOSITION FRACTIONS — per-row mass/volume fractions of the
// formulation, computed regardless of whether rows use wt%, vol%,
// or absolute mass/volume amounts. Used by the "% of Total"
// column when the user wants "by weight" / "by volume" instead of
// raw-amount percentages.
// ============================================================
function computeCompositionFractions(formulation) {
  const comp = formulation.composition || [];
  const _aside = flCountedAside(comp);

  const canonUnit = u => {
    const raw = String(u || '').trim();
    if (raw in MASS_TO_KG || raw in VOL_TO_L || raw in LENGTH_TO_M) return raw;
    const lower = raw.toLowerCase();
    for (const k of Object.keys(MASS_TO_KG))  if (k.toLowerCase() === lower) return k;
    for (const k of Object.keys(VOL_TO_L))    if (k.toLowerCase() === lower) return k;
    for (const k of Object.keys(LENGTH_TO_M)) if (k.toLowerCase() === lower) return k;
    return raw;
  };

  // Pass 1: classify each row, compute absolute mass, volume, length when possible.
  // Sub-formula rows resolve to a "synthetic ingredient" with the sub-formula's
  // rolled-up density so the same mass/volume math applies.
  const rows = comp.map(c => {
    const rawU = (c.unit || 'wt%').trim();
    const u    = rawU.toLowerCase();
    const amount = parseFloat(c.amount);
    let ing = null, subFormula = null, d = null;
    if (c.formulationId) {
      subFormula = db.formulations.find(g => g.id === c.formulationId) || null;
      d = subFormula && typeof _rolledUpDensity === 'function' ? _rolledUpDensity(subFormula) : null;
    } else {
      ing = db.ingredients.find(i => i.id === c.ingredientId);
      d = ing ? _densityToKgPerL(ing.density, ing.densityUnit) : null;
    }
    const out = { composition: c, ingredient: ing, subFormula, amount, unit: rawU, density: d };
    const resolved = !!(ing || subFormula);
    if (!isFinite(amount) || !resolved || flBadAmount(c.amount, c.unit)) { out.kind = 'invalid'; return out; }
    if (_aside.has(c)) { out.kind = 'counted'; out.pieces = true; return out; }   // outside the 100% (flCountedAside)
    if (u.startsWith('wt') || u === '%') { out.kind = 'wt-frac'; return out; }
    if (u.startsWith('vol'))             { out.kind = 'vol-frac'; return out; }
    const cu = canonUnit(rawU);
    const _pk = flPieceRowKg(c);
    if (_pk != null || cu in MASS_TO_KG) {
      out.kind = 'mass-abs';
      out.massKg = _pk != null ? _pk : amount * MASS_TO_KG[cu];
      if (_pk != null) out.pieces = true;
      out.volL   = d ? out.massKg / d : null;
      return out;
    }
    if (cu in VOL_TO_L) {
      out.kind = 'vol-abs';
      out.volL   = amount * VOL_TO_L[cu];
      out.massKg = d ? out.volL * d : null;
      return out;
    }
    if (cu in LENGTH_TO_M) {
      out.kind = 'length-abs';
      out.lengthM = amount * LENGTH_TO_M[cu];
      return out;
    }
    out.kind = 'unknown';
    return out;
  });

  // Sums + same-kind detection
  let totalMassKg = 0, totalVolL = 0, totalLengthM = 0;
  rows.forEach(r => {
    if (r.massKg  != null) totalMassKg  += r.massKg;
    if (r.volL    != null) totalVolL    += r.volL;
    if (r.lengthM != null) totalLengthM += r.lengthM;
  });
  const allWt  = rows.length && rows.every(r => r.kind === 'wt-frac' || r.kind === 'counted') && rows.some(r => r.kind === 'wt-frac');
  const allVol = rows.length && rows.every(r => r.kind === 'vol-frac' || r.kind === 'counted') && rows.some(r => r.kind === 'vol-frac');
  const allLen = rows.length && rows.every(r => r.kind === 'length-abs');

  // For pure wt% / vol% recipes, derive formulation density from densities
  // so we can also compute the *other* fraction (vol for wt%, mass for vol%).
  let wtFormKgPerL = null;
  let volFormKgPerL = null;
  if (allWt && rows.every(r => r.density || r.kind === 'counted')) {
    let invSum = 0;  // sum over rows of (wt_frac / density)
    rows.forEach(r => { if (r.kind === 'counted') return; invSum += (r.amount / 100) / r.density; });
    if (invSum > 0) wtFormKgPerL = 1 / invSum;
  }
  if (allVol && rows.every(r => r.density || r.kind === 'counted')) {
    let sum = 0;
    rows.forEach(r => { if (r.kind === 'counted') return; sum += (r.amount / 100) * r.density; });
    if (sum > 0) volFormKgPerL = sum;
  }

  // Mixed-basis guard. A composition that combines PERCENTAGE rows (wt%/vol%)
  // with ABSOLUTE mass/volume rows (g, lb, mL, …) is under-determined: the
  // percentage rows carry no absolute mass, and the absolute rows carry no
  // percentage basis, so there is no shared 100% to normalize against. Without
  // this guard each group self-normalizes to ~100% and the two stack — e.g.
  // 25/25/50 wt% + one 5 lb row reports 200%. When we detect the mix we refuse
  // to fabricate a fraction (null it out) and flag `mixedBasis` so the UI can
  // explain and prompt for a single basis. (Length is a separate dimension and
  // is left alone.)
  const hasFracRow    = rows.some(r => r.kind === 'wt-frac'  || r.kind === 'vol-frac');
  const hasAbsMassVol = rows.some(r => r.kind === 'mass-abs' || r.kind === 'vol-abs');
  const mixedBasis    = hasFracRow && hasAbsMassVol;

  // Pass 2: fill in massFraction / volFraction per row
  rows.forEach(r => {
    if (mixedBasis && (r.kind === 'wt-frac' || r.kind === 'vol-frac' ||
                       r.kind === 'mass-abs' || r.kind === 'vol-abs')) {
      // Ill-posed mix — no coherent fraction. Surface "—", not a fake number.
      r.massFraction = null;
      r.volFraction  = null;
      return;
    }
    if (r.kind === 'wt-frac') {
      r.massFraction = r.amount / 100;
      r.volFraction  = (wtFormKgPerL && r.density)
        ? ((r.amount / 100) / r.density) * wtFormKgPerL
        : null;
    } else if (r.kind === 'vol-frac') {
      r.volFraction  = r.amount / 100;
      r.massFraction = (volFormKgPerL && r.density)
        ? ((r.amount / 100) * r.density) / volFormKgPerL
        : null;
    } else if (r.kind === 'mass-abs' || r.kind === 'vol-abs') {
      r.massFraction = (r.massKg != null && totalMassKg > 0) ? r.massKg / totalMassKg : null;
      r.volFraction  = (r.volL   != null && totalVolL   > 0) ? r.volL   / totalVolL   : null;
    } else if (r.kind === 'length-abs') {
      r.lengthFraction = (r.lengthM != null && totalLengthM > 0) ? r.lengthM / totalLengthM : null;
      r.massFraction = null;
      r.volFraction  = null;
    } else {
      r.massFraction = null;
      r.volFraction  = null;
    }
  });

  return { rows, totalMassKg, totalVolL, totalLengthM, allWt, allVol, allLen, mixedBasis };
}

// Scale-to-batch: given a target batch (amount + unit), return the
// absolute amount of each composition row in that unit. The math is
// simply fraction × batchAmount, using mass fractions when the batch
// unit is a mass and volume fractions when it's a volume — so it
// works for %-recipes, absolute recipes, and mixed alike (the
// fraction computation already normalizes them).
//
// Rows whose fraction can't be resolved in the chosen dimension
// (e.g. a volume batch but the row lacks density) come back null so
// the UI can show "—". Returns:
//   { unit, dim:'mass'|'volume', byRow: Map<compRowObj, number|null> } | null
// Metric "ladders" for auto-scaling a value to the most readable unit
// in its dimension. factor = base units (kg or L) per 1 of this unit.
const _MASS_LADDER = [
  { unit: 'µg', factor: 1e-9 }, { unit: 'mg', factor: 1e-6 },
  { unit: 'g',  factor: 1e-3 }, { unit: 'kg', factor: 1 }, { unit: 'ton', factor: 1000 },
];
const _VOL_LADDER = [
  { unit: 'µL', factor: 1e-6 }, { unit: 'mL', factor: 1e-3 }, { unit: 'L', factor: 1 },
];

// Re-express `value` (in `unit`) using the most readable unit of the
// same dimension — the largest unit that keeps the magnitude >= 1.
// Turns "0.00912 kg" into "9.12 g", "1500 kg" into "1.5 ton", etc.
// Leaves the value untouched for non mass/volume units. Returns
// { value, unit }.
function smartScaleAmount(value, unit) {
  if (!isFinite(value)) return { value, unit };
  let ladder, base;
  if (unit in MASS_TO_KG)      { ladder = _MASS_LADDER; base = value * MASS_TO_KG[unit]; }
  else if (unit in VOL_TO_L)   { ladder = _VOL_LADDER;  base = value * VOL_TO_L[unit]; }
  else return { value, unit };
  if (base === 0) return { value: 0, unit };
  const a = Math.abs(base);
  let chosen = ladder[0];
  for (const l of ladder) { if (a / l.factor >= 1) chosen = l; else break; }
  return { value: base / chosen.factor, unit: chosen.unit };
}

// → { unit, dim, byRow: Map<compRow, amount-in-batchUnit|null>, anyNull,
//     density?: { kgPerL, source: 'finished'|'ideal', how, batchId, temp },
//     totalMassKg?, partsSum? }
//
// A VOLUME target on a recipe is under-determined until you know the density
// of the FINISHED mix: 250 mL of syrup weighs 250 × ρ_mix, and ρ_mix is not
// the sum of parts (solutions contract or expand on mixing). So:
//   • finished density declared on the formula (measured on a batch / spec)
//     → total mass = V × ρ_mix; each row = its mass fraction of that; shown
//       in the batch unit via the ROW's own density (the volume you would
//       measure out of the pure ingredient). Row volumes therefore do NOT sum
//       to the target — `partsSum` says what they do sum to.
//   • no finished density → ideal-mix estimate, exactly as before: row volume
//     fractions × target (parts add up, which is the assumption).
// Mass targets are unaffected either way.
function scaleCompositionToBatch(formulation, batchAmount, batchUnit, opts) {
  const amt = parseFloat(batchAmount);
  if (!isFinite(amt) || amt <= 0) return null;
  const dim = (batchUnit in MASS_TO_KG) ? 'mass'
            : (batchUnit in VOL_TO_L)   ? 'volume'
            : null;
  if (!dim) return null;
  const fr = computeCompositionFractions(formulation);
  const comp = formulation.composition || [];
  const byRow = new Map();
  let anyNull = false;
  const pd = (typeof formulaPlanningDensity === 'function') ? formulaPlanningDensity(formulation) : null;
  const useFinished = dim === 'volume' && pd && pd.source === 'finished';
  // A counted row beside the % rows (1 wick, flCountedAside) goes in as counted, not scaled: its count, and in a mass
  // batch its weight when the ingredient has a weight per piece.
  // Counted per piece of product: × the pieces the batch makes (opts.count: a count batch's own count; flProductUnits).
  const _bKg = dim === 'mass' ? amt * MASS_TO_KG[batchUnit] : (pd ? amt * VOL_TO_L[batchUnit] * pd.kgPerL : null);
  const units = fr.rows.some(r => r.kind === 'counted') ? flProductUnits(formulation, _bKg, opts && opts.count) : 1;
  const counted = new Set(comp.filter((c, i) => fr.rows[i] && fr.rows[i].kind === 'counted'));
  const _cntAmt = c => { if (dim !== 'mass') return null; const kg = flPieceRowKg(c); return kg != null ? kg * units / MASS_TO_KG[batchUnit] : null; };
  const _cntPieces = (out) => fr.rows.forEach((r, i) => { if (r.kind === 'counted') out.set(comp[i], flPieceCount(parseFloat(comp[i].amount) * units)); });
  if (useFinished) {
    const totalMassKg = amt * VOL_TO_L[batchUnit] * pd.kgPerL;
    let partsSum = 0;
    fr.rows.forEach((r, i) => {
      if (r.kind === 'counted') { byRow.set(comp[i], null); return; }
      const mf = r.massFraction;
      const rowD = (r.density != null && isFinite(r.density) && r.density > 0) ? r.density : null;   // kg/L
      const ok = (mf != null && isFinite(mf) && rowD != null);
      if (!ok) anyNull = true;
      const vol = ok ? ((mf * totalMassKg) / rowD) / VOL_TO_L[batchUnit] : null;
      if (ok) partsSum += vol;
      byRow.set(comp[i], vol);
    });
    const pieces = new Map();
    fr.rows.forEach((r, i) => {
      const c = comp[i], one = r.pieces ? flPieceRowKg(Object.assign({}, c, { amount: 1 })) : null;
      if (one && r.massFraction != null && isFinite(r.massFraction)) pieces.set(c, flPieceCount((r.massFraction * totalMassKg) / one));
    });
    _cntPieces(pieces);
    return { unit: batchUnit, dim, byRow, anyNull, density: pd, totalMassKg, partsSum, pieces, units, counted };
  }
  fr.rows.forEach((r, i) => {
    if (r.kind === 'counted') { byRow.set(comp[i], _cntAmt(comp[i])); return; }
    const frac = dim === 'mass' ? r.massFraction : r.volFraction;
    const ok = (frac != null && isFinite(frac));
    if (!ok) anyNull = true;
    byRow.set(comp[i], ok ? frac * amt : null);
  });
  const out = { unit: batchUnit, dim, byRow, anyNull, units, counted };
  // Piece rows (wicks) also as a count: their scaled mass over the weight per piece (2 Dec).
  if (dim === 'mass') {
    out.pieces = new Map();
    fr.rows.forEach((r, i) => {
      const c = comp[i], g = byRow.get(c), one = r.pieces ? flPieceRowKg(Object.assign({}, c, { amount: 1 })) : null;
      if (one && g != null && isFinite(g)) out.pieces.set(c, flPieceCount((g * MASS_TO_KG[batchUnit]) / one));
    });
    _cntPieces(out.pieces);
  }
  if (dim === 'volume' && pd) {
    out.density = pd; out.totalMassKg = amt * VOL_TO_L[batchUnit] * pd.kgPerL; out.partsSum = amt;
    // A wick in a volume batch: no volume to scale, but still a count, from its mass share (2 Dec).
    out.pieces = new Map();
    fr.rows.forEach((r, i) => {
      const c = comp[i], one = r.pieces ? flPieceRowKg(Object.assign({}, c, { amount: 1 })) : null;
      if (one && r.massFraction != null && isFinite(r.massFraction)) out.pieces.set(c, flPieceCount((r.massFraction * out.totalMassKg) / one));
    });
    _cntPieces(out.pieces);
  }
  return out;
}

// scaleCompositionToBatch as weighed (24 Dec): each row grossed up for its purity and the q.s. row taking up the
// difference, as the batch page's weigh-out does (_batchPlannedWeighout). The printed sheets and the formula page's
// batch column showed the pure amount: 0.075 kg of a 28% ammonia where the batch page said 0.268.
// Same shape, with byRow = the amount to weigh, and weigh: Map<compRow, { purity, activeAmount, qs }>.
function scaleToWeighout(formulation, batchAmount, batchUnit, opts) {
  const s = scaleCompositionToBatch(formulation, batchAmount, batchUnit, opts);
  if (!s) return null;
  const rows = (formulation.composition || []).map(c => {
    const raw = s.byRow.get(c), pc = correctAmountForPurity(c, raw, null);
    return { comp: c, amount: pc.amount, purity: pc.purity, activeAmount: pc.activeAmount, counted: !!(s.counted && s.counted.has(c)) };
  });
  const corrected = rows.some(r => r.purity != null);
  if (corrected) applyQsBalance(rows, (s.density && s.density.source === 'finished' && s.partsSum != null) ? s.partsSum : parseFloat(batchAmount));
  return { ...s, byRow: new Map(rows.map(r => [r.comp, r.amount])), weigh: new Map(rows.map(r => [r.comp, r])), corrected };
}

// Effective on-hand amount of a batch for budget math (Tier 3). Once a batch
// is Completed and has a logged actual yield, the budget reconciles against
// that actual; otherwise it reserves against the planned target quantity.
// Returns { amount, isActual } in the batch's own unit (actualYield shares
// the target-quantity unit).
function effectiveBatchAmount(batch) {
  if (!batch) return { amount: null, isActual: false };
  const ay = parseFloat(batch.actualYield);
  if (batch.status === 'Completed' && batch.actualYield != null && batch.actualYield !== '' && isFinite(ay) && ay >= 0) {
    return { amount: ay, isActual: true };
  }
  const tq = parseFloat(batch.targetQuantity);
  return { amount: isFinite(tq) ? tq : null, isActual: false };
}

// What a sub-batch takes from its parent: its actual yield once Completed, but never more than its target (dogfooding
// 11 Dec: rework BATCH-0230-A took 5.8 kg, added 58 g of salt and yielded 5.85 kg; the parent read over-drawn by
// 0.05 kg). The target is what the derive form takes ("Use 5.8 kg"); what is added on top is not the parent's.
// 0280 counts a restricted sub-batch's draw the same way. { amount, isActual } in the sub-batch's unit.
function flSubBatchDraw(batch) {
  const e = effectiveBatchAmount(batch);
  const tq = parseFloat(batch && batch.targetQuantity);
  if (e.isActual && isFinite(tq) && tq >= 0 && e.amount > tq) return { amount: tq, isActual: true };
  return e;
}

// Shared "Δ vs plan" severity tiers — one source of truth for the
// planned-vs-actual deviation colors used in the DOE Matrix column and the
// Compare chip, so the color key means the same thing everywhere.
//   <2 wt-% → on-target (green) · 2–10 → drift (amber) · ≥10 → off (red)
function deviationTier(pct) {
  const p = Math.abs(parseFloat(pct));
  if (!isFinite(p))  return { tier: 'none',  color: '#94a3b8', bg: 'transparent', label: '—' };
  if (p < 2)         return { tier: 'on',     color: 'var(--dk-green-fg, #15803d)', bg: 'var(--dk-green-bg, #f0fdf4)', label: 'on-target' };
  if (p < 10)        return { tier: 'drift',  color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg, #fffbeb)', label: 'drift' };
  return             { tier: 'off',    color: 'var(--dk-red-fg, #b91c1c)', bg: 'var(--dk-red-bg, #fef2f2)', label: 'off-target' };
}

// Plain-text tooltip + inline color legend for the deviation tiers.
const DEVIATION_TIP = 'Worst drift from the plan: green under 2%, amber 2–10%, red 10%+';
function deviationLegendHtml() {
  const dot = c => `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${c};vertical-align:middle;margin-right:3px"></span>`;
  return `<span title="${DEVIATION_TIP}" style="font-size:10.5px;color:var(--dk-muted, #64748b);white-space:nowrap">Δ vs plan: ${dot('#15803d')}&lt;2% ${dot('#b45309')}2–10% ${dot('#b91c1c')}≥10%</span>`;
}

// Effective % active for grossing up a weigh-out amount of a technical
// (impure) ingredient. Precedence:
//   1. a lot the batch / sample PINS (lotPins, LP1) whose CoA assay is set:
//      that lot is the one weighed, so its assay is the basis (Jun, 25 Nov:
//      the remade batch weighs at the new lot's 94.1%, nominal stays 97%), else
//   2. the ingredient's nominal `purity` (the stable spec / design basis), else
//   3. a pinned lot with no assay → no correction (it is the lot drawn), else
//   4. the purity of the active lot we'd draw next (soonest expiry, then
//      oldest received) — so lot data entered on the CoA is used even with no
//      nominal set, else
//   5. null → treat as 100% (no correction).
// A value of ≥100 means "pure" → returns null (no correction).
// Used by the batch AND sample weigh-outs so both correct identically. This is
// a bench/weigh-out concept only — composition, cost, and property math keep
// using the as-declared amounts. _purityBasis also names the pinned lot when
// its assay is the one used, so the weigh-out row can say so.
function _purityBasis(ing, pinLotId, ctx) {
  function _purityDrawnLot(ing, pinLotId, ctx) {
    if (!ing || typeof db === 'undefined' || !Array.isArray(db.lots)) return null;
    const hasP = l => { const p = parseFloat(l && l.purity); return isFinite(p) && p > 0; };
    const bid = ctx && ctx.batchId;
    if (bid && typeof lotsUsedInBatch === 'function') {
      const ids = [...new Set(lotsUsedInBatch(db.stockMovements || [], bid).map(u => u.lotId))];
      const used = ids.map(id => db.lots.find(l => l && l.id === id)).filter(l => l && l.ingredientId === ing.id);
      if (used.length > 1) return null;
      if (used.length === 1) return hasP(used[0]) ? used[0] : null;
    }
    const lots = db.lots.filter(l => l && l.ingredientId === ing.id && (parseFloat(l.qtyRemaining) || 0) > 0
      && (typeof _lotIsUsable === 'function' ? _lotIsUsable(l) : (!l.status || l.status === 'active'))
      && !(pinLotId === '~skip-expired' && typeof _lotExpiredOn === 'function' && _lotExpiredOn(l, _lotToday())));
    return (lots.length === 1 && hasP(lots[0])) ? lots[0] : null;
  }
  const none = { purity: null, lot: null };
  if (!ing) return none;
  const ok = v => (isFinite(v) && v > 0 && v < 100) ? v : null;
  const nom = parseFloat(ing.purity);
  const hasNom = isFinite(nom) && nom > 0;
  let pinned = null;
  if (pinLotId && typeof db !== 'undefined' && Array.isArray(db.lots)) {
    const pl = db.lots.find(l => l && l.id === pinLotId && l.ingredientId === ing.id);
    if (pl && (parseFloat(pl.qtyRemaining) || 0) > 0 && (typeof _lotIsUsable !== 'function' || _lotIsUsable(pl))) pinned = pl;
  }
  if (pinned) {
    const pp = parseFloat(pinned.purity);
    if (isFinite(pp) && pp > 0) return { purity: ok(pp), lot: pinned };
  }
  if (hasNom && !pinned) {
    // The drawn lot's assay (32e, 7 Dec): when the whole draw comes from ONE lot with an assay, weigh at that
    // assay, not the nominal. Drawn = the batch's consumed lots for this ingredient, else (nothing consumed yet)
    // the one usable lot in stock. A draw that spans lots, or a lot with no assay, stays on the nominal.
    const dl = _purityDrawnLot(ing, pinLotId, ctx);
    if (dl) return { purity: ok(parseFloat(dl.purity)), lot: dl, drawn: true };
  }
  if (hasNom) return { purity: ok(nom), lot: null };
  if (pinned) return none;
  // No usable nominal → the purity of the lot the next draw takes (the lab's FEFO / FIFO rule over every usable lot),
  // if that lot has one. It used to pick the first lot WITH a purity, so a trial drum's 68.5% grossed up a batch that
  // drew a different supplier's lot with none (supplier-swap sim, 19 Nov: +46% SLES). No lot rule (off) → no fallback.
  const lots = (typeof db !== 'undefined' && Array.isArray(db.lots))
    ? db.lots.filter(l => l.ingredientId === ing.id && (parseFloat(l.qtyRemaining) || 0) > 0
        && (typeof _lotIsUsable === 'function' ? _lotIsUsable(l) : (!l.status || l.status === 'active'))
        && !(pinLotId === '~skip-expired' && typeof _lotExpiredOn === 'function' && _lotExpiredOn(l, _lotToday())))   // "Skip expired lots" (7 Dec)
    : [];
  if (!lots.length) return none;
  const strat = (typeof _lotStrategy === 'function') ? _lotStrategy() : 'fefo';
  if (strat === 'off') return none;
  const ordered = (typeof sortLotsForConsumption === 'function') ? sortLotsForConsumption(lots, strat === 'fifo' ? 'fifo' : 'fefo')
    : lots.slice().sort((a, b) => { const ax = a.expiryDate || '9999-12-31', bx = b.expiryDate || '9999-12-31';
        return ax !== bx ? (ax < bx ? -1 : 1) : (a.receivedDate || '').localeCompare(b.receivedDate || ''); });
  return { purity: ok(parseFloat((ordered[0] || {}).purity)), lot: null };
}
function effectivePurity(ing, pinLotId) { return _purityBasis(ing, pinLotId).purity; }

// Lot-assay deviation warning. An unpinned weigh-out is grossed up on the ingredient's
// NOMINAL purity (the design basis — see effectivePurity); a delivered lot may
// assay differently. When the lot this row will draw from (the batch's consumed
// lots, else the FIFO front lot) deviates from the nominal by ≥ PURITY_DEVIATION_WARN
// absolute points, return the facts + the weigh amount that would deliver the
// spec active at the lot's assay. Null when there's nothing to warn about.
const PURITY_DEVIATION_WARN = 1;   // absolute % points
function lotPurityDeviation(ing, opts) {
  opts = opts || {};
  if (!ing || typeof db === 'undefined' || !Array.isArray(db.lots)) return null;
  const nominal = parseFloat(ing.purity);
  if (!(isFinite(nominal) && nominal > 0 && nominal < 100)) return null;
  let lots = [];
  if (opts.batchId && typeof lotsUsedInBatch === 'function') {
    lots = lotsUsedInBatch(db.stockMovements || [], opts.batchId)
      .map(u => db.lots.find(l => l && l.id === u.lotId)).filter(l => l && l.ingredientId === ing.id);
  }
  const consumed = lots.length > 0;
  if (!lots.length) {
    lots = db.lots.filter(l => l && l.ingredientId === ing.id && (parseFloat(l.qtyRemaining) || 0) > 0 && (!l.status || l.status === 'active'))
      .sort((a, b) => { const ax = a.expiryDate || '9999-12-31', bx = b.expiryDate || '9999-12-31'; return ax !== bx ? (ax < bx ? -1 : 1) : (a.receivedDate || '').localeCompare(b.receivedDate || ''); });
  }
  const lot = lots.find(l => l.purity != null && isFinite(parseFloat(l.purity)) && parseFloat(l.purity) > 0);
  if (!lot) return null;
  const p = parseFloat(lot.purity);
  const dev = p - nominal;
  if (Math.abs(dev) < PURITY_DEVIATION_WARN) return null;
  const amount = (opts.amount != null && isFinite(opts.amount)) ? opts.amount : null;
  return { lot, lotNumber: lot.lotNumber || lot.uid || '', lotPurity: p, nominal, deviation: +dev.toFixed(2), consumed,
    correctedAmount: amount != null ? amount * (nominal / p) : null };
}

// Gross up a single weigh-out amount for the row's ingredient purity (drift
// model — other rows are NOT rebalanced). Returns the amount technicians
// weigh, the purity used, and the active amount it delivers. Sub-formula rows
// and rows with no purity data pass through unchanged.
function correctAmountForPurity(comp, amt, pins, ctx) {
  const passthrough = { amount: amt, purity: null, activeAmount: amt };
  if (!comp || !comp.ingredientId || amt == null || !isFinite(amt)) return passthrough;
  const ing = (typeof db !== 'undefined' && Array.isArray(db.ingredients))
    ? db.ingredients.find(i => i.id === comp.ingredientId) : null;
  const basis = _purityBasis(ing, pins && ing ? pins[ing.id] : null, ctx);
  const p = basis.purity;
  if (p == null || !(p > 0) || p >= 100) return passthrough;
  // lotBasis: the pinned lot whose assay this row weighs at (null = nominal / next-lot basis).
  const nom = parseFloat(ing.purity);
  const lotBasis = basis.lot ? { lotId: basis.lot.id, lotNumber: basis.lot.lotNumber || basis.lot.uid || '', nominal: (isFinite(nom) && nom > 0) ? nom : null, drawn: !!basis.drawn } : null;
  return { amount: amt / (p / 100), purity: p, activeAmount: amt, lotBasis };
}

// A composition row carrying this role is the "balance / q.s." ingredient:
// at weigh-out it's set to whatever amount holds the batch at its target size
// (absorbing the purity gross-up), so concentrations stay on-spec. Kept in
// sync with the role option lists in js/views/formulations.js.
const QS_ROLE = 'Balance (q.s.)';

// Actual MASS of a set of as-prepared rows, in kg, from each row's OWN unit:
// mass units directly; volume units × that ingredient's (or sub-formula's)
// density — never the formula density, and never a sum of volumes. This is the
// make-up-to-volume truth: weigh the solids, fill the solvent to the mark, log
// what went in, and Σ row masses ÷ the mark volume is the finished density.
// Returns { kg, n } or null when no row resolves / any comparable row can't.
function sumActualRowsMassKg(rows, formula) {
  if (!Array.isArray(rows)) return null;
  let kg = 0, n = 0;
  const _aside = typeof flCountedAside === 'function' ? flCountedAside(rows) : new Set();   // 10 wicks: counted, not in the mass (27e)
  for (const c of rows) {
    if (!c || !(c.ingredientId || c.formulationId) || _aside.has(c)) continue;
    const amt = parseFloat(c.amount);
    if (!isFinite(amt)) continue;
    const u = (c.unit || '').trim();
    if (u in MASS_TO_KG) { kg += amt * MASS_TO_KG[u]; n++; continue; }
    const _pk = flPieceRowKg(c);   // 12 wicks, by their weight per piece (2 Dec)
    if (_pk != null) { kg += _pk; n++; continue; }
    if (u in VOL_TO_L) {
      let d = null;
      if (c.ingredientId) {
        const ing = (typeof db !== 'undefined' ? (db.ingredients || []) : []).find(i => i.id === c.ingredientId);
        d = ing ? _densityToKgPerL(ing.density, ing.densityUnit) : null;
      } else if (typeof _rolledUpDensity === 'function') {
        const sub = (typeof db !== 'undefined' ? (db.formulations || []) : []).find(g => g.id === c.formulationId);
        d = sub ? _rolledUpDensity(sub) : null;
      }
      if (d == null || !isFinite(d) || d <= 0) return null;
      kg += amt * VOL_TO_L[u] * d; n++;
    }
    // % rows aren't absolute amounts — skipped, as everywhere else.
  }
  return n ? { kg, n } : null;
}

// Post-process weigh-out rows: if one row is the q.s. balance ingredient, set
// its amount to targetQty − (sum of all other rows) so the total lands exactly
// on target. Mutates rows in place. Returns { qsApplied, qsShort } — qsShort is
// true when the other rows already exceed target (can't balance; balance
// clamped to 0). Runs whenever a balance row exists, purity-corrected or not.
function applyQsBalance(rows, targetQty) {
  const out = { qsApplied: false, qsShort: false };
  if (!Array.isArray(rows) || !isFinite(targetQty) || targetQty <= 0) return out;
  const bi = rows.findIndex(r => r && r.comp && r.comp.role === QS_ROLE);
  if (bi < 0) return out;
  let others = 0;
  rows.forEach((r, i) => { if (i !== bi && !r.counted && r.amount != null && isFinite(r.amount)) others += r.amount; });   // a counted wick is not in the batch mass (3 Dec)
  let bal = targetQty - others;
  out.qsApplied = true;
  out.qsShort = bal < -1e-9;
  if (out.qsShort) bal = 0;
  rows[bi].amount = bal;
  rows[bi].qs = true;          // panel shows a q.s. tag
  rows[bi].purity = null;      // the balance row isn't purity-corrected
  rows[bi].lotBasis = null;
  rows[bi].activeAmount = bal;
  return out;
}

// Shared weigh-out panel (Tier 1/2). Renders planned per-ingredient amounts
// and — once as-prepared actuals exist — Planned / Actual / Δ columns, all in
// absolute amounts (the "more than percentages" bench view). Used by both
// the batch detail and the sample modal.
//   w           – result of _*PlannedWeighout(): { available, unit, qty, rows:[{key,name,amount,comp}], total, anyNull, reason, formula }
//   actuals     – as-prepared composition rows ([{ ingredientId|formulationId, amount, unit }])
//   formula     – linked formula (for density-aware unit conversion)
//   copyOnclick – onclick string for the "Copy into As-prepared" button
//   noun        – 'batch' | 'sample' (hint wording)
// Volume-target explainer under the weigh-out subtitle: which density turned
// the target volume into a mass, where it came from, and (finished density)
// that the per-row volumes are pure-ingredient volumes that do not add up to
// the target because mixing isn't additive. Empty for mass targets.
function _weighoutDensityLineHtml(w) {
  if (!w || !w.density || w.totalMassKg == null || !isFinite(w.totalMassKg)) return '';
  const d = w.density;
  const g = w.totalMassKg * 1000;
  const mass = g >= 1000 ? `${+(g / 1000).toFixed(3)} kg` : `${+g.toFixed(1)} g`;
  const rho = `${+d.kgPerL.toFixed(4)} g/mL`;
  const temp = (d.temp != null && d.temp !== '') ? ` @ ${esc(String(d.temp))} °C` : '';
  const qty = `${w.qty} ${esc(w.unit)}`;
  if (d.source === 'finished') {
    let src = d.how === 'measured' ? 'measured' : (d.how === 'spec' ? 'from spec' : 'entered');
    if (d.batchId && typeof db !== 'undefined') {
      const b = (db.batches || []).find(x => x.id === d.batchId);
      if (b) src += ` on <a href="#" onclick="navigate('batch-detail','${escJsAttr(b.id)}');return false" style="color:var(--dk-blue-fg, #2563eb)">${esc(b.uid)}</a>`;
    }
    const parts = (w.partsSum != null && isFinite(w.partsSum) && Math.abs(w.partsSum - w.qty) > 1e-6)
      ? ` Pure-ingredient volumes sum to ${+w.partsSum.toFixed(2)} ${esc(w.unit)} — volumes aren't additive on mixing; the masses are what to weigh.` : '';
    return `<div style="margin-top:4px;font-size:11.5px;color:var(--dk-text, #0f172a)"><strong>${qty} ≙ ${mass}</strong> at finished density <strong>${rho}</strong>${temp} <span style="color:var(--dk-muted, #64748b)">(${src})</span>.${parts}</div>`;
  }
  return `<div style="margin-top:4px;font-size:11.5px;color:var(--dk-amber-fg, #92400e)"><strong>${qty} ≙ ${mass}</strong> at <strong>${rho}</strong> — an <strong>ideal-mix estimate</strong> from the ingredient densities (assumes volumes add up; real mixes contract or expand). Record a measured density on a batch and adopt it as the formula's finished density to make this exact.</div>`;
}

function renderWeighoutPanel(w, actuals, formula, copyOnclick, noun) {
  // Two decimals from 10 up (53.13 kg, 46.87 g: what a balance at that scale reads); smaller amounts keep four
  // so a 0.0583 g trace active still shows (Jun, 25 Nov, film 10).
  // The last bit of a float is dropped first, so 50.325 planned and 50.325 weighed print the same (they read 50.32 and 50.33).
  const _woDp = n => parseFloat((+n.toPrecision(12) + Math.sign(n) * 1e-9).toFixed(Math.abs(n) >= 10 ? 2 : 4)).toString();
  const fmt = n => (n == null || !isFinite(n)) ? '—' : _woDp(n);
  const sgn = n => { if (n == null || !isFinite(n)) return '—'; const s = _woDp(n); return +s === 0 ? '0' : (n > 0 ? '+' : '') + s; };   // 0, never +0
  // The ≈ reference column comes from a density, not a balance: four significant digits (1.786 mL beside 299.6 mL,
  // it read 1.7857), one decimal from 100 up. By digits, not decimals, so a trace row never rounds to 0
  // (dogfood 28 Dec, round 17).
  const _woAltDp = n => parseFloat(Math.abs(n) >= 100 ? n.toFixed(1) : n.toPrecision(4)).toString();
  const fmtAlt = n => (n == null || !isFinite(n)) ? '—' : _woAltDp(n);
  if (!w || !w.available) {
    // A count unit (candle, tablet) needs its weight, not a different unit (2 Dec: the note told a 1-candle sample to
    // switch to g, when Mass per unit is the fix).
    const _wu = w ? String(w.unit || '').trim() : '';
    if (w && w.reason === 'bad-unit' && _wu && ['%', 'wt%', 'vol%', 'ppm', 'ppb'].indexOf(_wu) === -1 && !(typeof isMassUnit === 'function' && isMassUnit(_wu)) && !(typeof isVolUnit === 'function' && isVolUnit(_wu)))
      return `<div style="padding:8px 11px;margin-bottom:12px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;color:var(--dk-amber-fg, #92400e);font-size:12px"><span class="fl-warn" aria-hidden="true"></span> Set a <strong>Mass per unit</strong> (how much one ${esc(_wu)} weighs) to get a weigh-out sheet.</div>`;
    if (w && w.reason === 'bad-unit')
      return `<div style="padding:8px 11px;margin-bottom:12px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;color:var(--dk-amber-fg, #92400e);font-size:12px"><span class="fl-warn" aria-hidden="true"></span> Set the ${noun} quantity in a <strong>mass or volume unit</strong> (g, kg, mL, L…) to get a weigh-out sheet — currently <strong>${esc(w.unit || '—')}</strong>.</div>`;
    if (w && w.reason === 'no-qty')
      return `<div style="padding:8px 11px;margin-bottom:12px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:6px;color:var(--dk-blue-fg, #1e40af);font-size:12px">Set a <strong>${noun} quantity</strong> to compute the per-ingredient weigh-out amounts technicians need.</div>`;
    return '';
  }
  // Map as-prepared actuals by ingredient / sub-formula key. Only absolute
  // (mass/volume) rows are comparable to the planned weigh-out — a row left in
  // % is a concentration figure, handled by the proposal-vs-actual %-diff, not
  // here, so it's skipped (the panel stays planned-only in that case).
  const actMap = new Map();
  (Array.isArray(actuals) ? actuals : []).forEach(c => {
    const key = c.formulationId ? ('f:' + c.formulationId) : (c.ingredientId ? ('i:' + c.ingredientId) : '');
    const amt = parseFloat(c.amount);
    const u = c.unit || '';
    const comparable = (typeof isMassUnit === 'function' && isMassUnit(u)) || (typeof isVolUnit === 'function' && isVolUnit(u))
      || (key.slice(0, 2) === 'i:' && typeof flIsPieceUnit === 'function' && flIsPieceUnit(u));   // "10 piece" of wick compares through its weight (27e)
    if (key && comparable && isFinite(amt)) actMap.set(key, { amount: amt, unit: u });
  });
  const hasActuals = actMap.size > 0;
  // ---- Display unit: show the whole sheet in any unit of the SAME dimension as
  // the batch's target unit (a per-device preference), converting every amount
  // through convertQuantity. Defaults to the batch unit; keeps one consistent
  // unit per sheet (never mixed per row).
  const _woDim = (typeof isMassUnit === 'function' && isMassUnit(w.unit)) ? 'mass'
    : (typeof isVolUnit === 'function' && isVolUnit(w.unit)) ? 'volume' : null;
  let displayUnit = w.unit;
  if (_woDim) {
    let pref = null; try { pref = localStorage.getItem('formlab_weighout_unit_' + _woDim); } catch (_) {}
    if (pref && pref !== w.unit && typeof convertQuantity === 'function') {
      const t = convertQuantity(1, w.unit, pref, formula);
      if (t != null && isFinite(t)) displayUnit = pref;
    }
  }
  const conv = amt => {
    if (amt == null || !isFinite(amt)) return null;
    if (displayUnit === w.unit) return amt;
    const v = (typeof convertQuantity === 'function') ? convertQuantity(amt, w.unit, displayUnit, formula) : null;
    return (v == null || !isFinite(v)) ? null : v;
  };
  const cv  = amt => fmt(conv(amt));    // convert + format
  const cvs = amt => sgn(conv(amt));    // convert + signed format
  // Offer EVERY supported unit of the batch's dimension, deduped by conversion
  // factor (so µg/ug/mcg or t/ton/tonne collapse to one canonical spelling),
  // plus the batch's own unit and any custom units — sorted smallest-first.
  let _woUnits = [];
  if (_woDim) {
    const src = _woDim === 'mass' ? MASS_TO_KG : VOL_TO_L;
    const customs = _woDim === 'mass' ? (typeof _customMassUnits === 'function' ? _customMassUnits() : {}) : (typeof _customVolUnits === 'function' ? _customVolUnits() : {});
    const byFactor = new Map();
    Object.keys(src).forEach(u => { const f = src[u]; if (!byFactor.has(f)) byFactor.set(f, u); });
    const set = new Set([w.unit, ...byFactor.values()]);
    Object.keys(customs || {}).forEach(u => set.add(u));
    const factorOf = u => { const f = (u in src) ? src[u] : (customs && customs[u]); return (typeof f === 'number') ? f : 1; };
    _woUnits = [...set].sort((a, b) => factorOf(a) - factorOf(b));
  }
  const _woResetBtn = (_woDim && displayUnit !== w.unit)
    ? `<button type="button" onclick="_weighoutResetDisplayUnit('${_woDim}')" title="Reset to the batch's target unit (${esc(w.unit)})" style="font-size:11px;padding:2px 7px;border:1px solid var(--border);border-radius:5px;background:var(--dk-surface, #fff);color:var(--dk-muted, #64748b);cursor:pointer;white-space:nowrap">↺ ${esc(w.unit)}</button>`
    : '';
  const unitDropdown = (_woDim && _woUnits.length > 1)
    ? `<span style="display:inline-flex;align-items:center;gap:6px;white-space:nowrap;margin-left:16px">
        <label style="font-size:11px;color:var(--dk-muted, #64748b);display:inline-flex;align-items:center;gap:4px;white-space:nowrap">show in
          <select onchange="_weighoutSetDisplayUnit('${_woDim}', this.value)" title="Display the weigh-out amounts in this unit; the sheet stays in one consistent unit" style="padding:2px 6px;border:1px solid var(--border);border-radius:5px;font-size:11px;background:var(--dk-surface, #fff)">
            ${_woUnits.map(u => `<option value="${esc(u)}" ${u === displayUnit ? 'selected' : ''}>${esc(u)}</option>`).join('')}
          </select></label>
        ${_woResetBtn}
      </span>`
    : '';
  // A logged actual in another unit converts to the sheet's unit through THAT
  // ROW's density (ingredient / sub-formula) — never the formula's. Cross-
  // dimension with no row density → null (shown raw, not fabricated).
  const toUnit = (amt, from, key) => {
    if (amt == null || !isFinite(amt)) return null;
    if (!from || from === w.unit) return amt;
    // Wicks logged as "12 piece": through the ingredient's weight per piece into the sheet's mass unit (2 Dec).
    if (typeof key === 'string' && key.slice(0, 2) === 'i:' && flIsPieceUnit(from) && w.unit in MASS_TO_KG) {
      const kg = flPieceRowKg({ ingredientId: key.slice(2), amount: amt, unit: from });
      return kg == null ? null : kg / MASS_TO_KG[w.unit];
    }
    if (typeof convertQuantityAtDensity !== 'function') return null;
    const v = convertQuantityAtDensity(amt, from, w.unit, rowDensityKgPerL(key));
    return (v == null || !isFinite(v)) ? null : v;
  };
  let actualTotal = 0;
  const rows = w.rows.map(r => {
    const a = actMap.get(r.key);
    const planned = (r.amount != null && isFinite(r.amount)) ? r.amount : null;
    let actInUnit = null;
    if (a) { actInUnit = toUnit(a.amount, a.unit, r.key); if (actInUnit != null && !r.counted) actualTotal += actInUnit; }   // a wick: not in the total (27e)
    const delta = (hasActuals && planned != null && actInUnit != null) ? (actInUnit - planned) : null;
    const rel = (delta != null && planned > 0) ? Math.abs(delta) / planned : (delta != null && actInUnit > 0 ? 1 : null);
    return { key: r.key, name: r.name, planned, actInUnit, actRaw: a, delta, rel, purity: r.purity, activeAmount: r.activeAmount, qs: r.qs, lotDev: r.lotDev || null, lotBasis: r.lotBasis || null, pieces: r.pieces != null ? r.pieces : null, pieceUnit: r.pieceUnit || '', counted: !!r.counted };
  });
  // Union in ingredients that were ADDED to the As-prepared table but aren't in
  // the recipe (a spike / colorant / q.s. carrier). Without this the weigh-out
  // silently drops them from the comparison AND from the Actual total, so the
  // total under-reports. They show with no Planned, their Actual amount, and a
  // full deviation (they're all "extra").
  if (hasActuals) {
    const plannedKeys = new Set(w.rows.map(r => r.key));
    actMap.forEach((a, key) => {
      if (plannedKeys.has(key)) return;
      const actInUnit = toUnit(a.amount, a.unit, key);
      if (actInUnit != null) actualTotal += actInUnit;
      let name = '(added)';
      if (key.slice(0, 2) === 'i:') { const ing = (typeof db !== 'undefined' && db.ingredients || []).find(i => i.id === key.slice(2)); name = ing ? ing.name : '(added ingredient)'; }
      else if (key.slice(0, 2) === 'f:') { const ff = (typeof db !== 'undefined' && db.formulations || []).find(x => x.id === key.slice(2)); name = ff ? '▸ ' + ff.name : '(added sub-formula)'; }
      rows.push({ key, name, planned: null, actInUnit, actRaw: a, delta: actInUnit, rel: (actInUnit > 0 ? 1 : null), purity: null, activeAmount: null, qs: false, _added: true });
    });
  }
  const _rNumFmt = v => cv(v);   // the badge's corrected amount reads like the row: same unit, same decimals
  const _purityTagBase = r => (r.purity == null) ? '' : r.lotBasis
    ? ` <span style="font-size:9.5px;color:var(--dk-violet-fg, #6d28d9);font-weight:600;background:var(--dk-violet-bg, #f5f3ff);border:1px solid var(--dk-violet-line, #ddd6fe);border-radius:4px;padding:0 3px;vertical-align:middle;white-space:nowrap" title="Weighed at the assay of ${r.lotBasis.drawn ? 'drawn' : 'pinned'} lot ${esc(String(r.lotBasis.lotNumber))}, ${esc(String(+r.purity))}%${r.lotBasis.nominal != null ? ` (nominal ${esc(String(+r.lotBasis.nominal))}%)` : ''}. Delivers ${cv(r.activeAmount)} ${esc(displayUnit)} of active">↑ at lot <span translate="no">${esc(String(r.lotBasis.lotNumber))}</span> ${esc(String(+r.purity))}%</span>`
    : ` <span style="font-size:9.5px;color:var(--dk-violet-fg, #6d28d9);font-weight:600;background:var(--dk-violet-bg, #f5f3ff);border:1px solid var(--dk-violet-line, #ddd6fe);border-radius:4px;padding:0 3px;vertical-align:middle;white-space:nowrap" title="Grossed up for ${esc(String(+r.purity))}% purity, delivers ${cv(r.activeAmount)} ${esc(displayUnit)} of active">↑${esc(String(+r.purity))}%</span>`;
  // Lot-assay deviation: the lot this row draws from assays away from the nominal.
  const purityTag = r => _purityTagBase(r) + (!r.lotDev ? '' :
    ` <span style="font-size:9.5px;color:var(--dk-amber-fg, #b45309);font-weight:600;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:4px;padding:0 3px;vertical-align:middle;white-space:nowrap" title="Lot ${esc(String(r.lotDev.lotNumber))} assays ${esc(String(+r.lotDev.lotPurity))}% but the weigh-out is grossed up on the nominal ${esc(String(+r.lotDev.nominal))}%. ${r.lotDev.consumed ? 'This batch drew from that lot.' : 'FIFO will draw from that lot next.'} To deliver the spec active at the lot's assay, weigh ${r.lotDev.correctedAmount != null ? esc(_rNumFmt(r.lotDev.correctedAmount)) + ' ' + esc(String(displayUnit || w.unit || '')) : 'the corrected amount'} instead.">⚠ lot ${esc(String(+r.lotDev.lotPurity))}% vs ${esc(String(+r.lotDev.nominal))}%${r.lotDev.correctedAmount != null ? ' → ' + esc(_rNumFmt(r.lotDev.correctedAmount)) : ''}</span>`);
  const _woVolTarget = (typeof isVolUnit === 'function') && isVolUnit(w.unit);
  const qsTag = r => (!r.qs) ? '' :
    ` <span style="font-size:9.5px;color:var(--dk-sky-fg, #0369a1);font-weight:600;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:4px;padding:0 3px;vertical-align:middle;white-space:nowrap" title="${_woVolTarget ? `Balance ingredient — add it up to the ${esc(w.qty)} ${esc(w.unit)} mark rather than to this number, then log what actually went in` : 'Balance ingredient, set to hold the batch at its target size'}">${_woVolTarget ? `q.s. to ${esc(w.qty)} ${esc(w.unit)}` : 'q.s.'}</span>`;
  const dColor = rel => rel == null ? 'var(--dk-faint, #94a3b8)' : (rel < 0.02 ? 'var(--dk-green-fg, #15803d)' : rel < 0.10 ? 'var(--dk-amber-fg, #b45309)' : 'var(--dk-red-fg, #b91c1c)');
  // Tint a whole row when it deviates, so off-plan ingredients pop at a glance
  // (matches the composition-% table's row tinting). On-target rows stay white.
  const dRowBg = rel => (rel == null || rel < 0.02) ? '' : (rel < 0.10 ? 'background:var(--dk-amber-bg, #fffbeb)' : 'background:var(--dk-red-bg, #fef2f2)');
  // ---- Secondary reference column: each row shown in the OTHER dimension,
  // derived per-row from that ingredient's OWN density (sub-formulas use their
  // rolled-up density). The prepared unit stays the single basis; this is a
  // read-only convenience for batches that mix weighed and measured rows.
  // A row with no density shows — (never guessed from the formula aggregate),
  // and there's no total (the derived dimension isn't additive across rows).
  const _altDim = _woDim === 'mass' ? 'volume' : (_woDim === 'volume' ? 'mass' : null);
  const _ALT_SIBLING = { kg: 'L', g: 'mL', mg: 'µL', L: 'kg', mL: 'g', 'µL': 'mg' };
  // Units offered for the ≈ column — every supported unit of the ALT dimension,
  // deduped by conversion factor + any customs, smallest-first (mirrors the
  // show-in list). The column unit is a per-device preference; with none set it
  // auto-tracks the display unit's scale (g→mL, kg→L) via _ALT_SIBLING.
  let _altUnits = [];
  if (_altDim) {
    const src = _altDim === 'mass' ? MASS_TO_KG : VOL_TO_L;
    const customs = _altDim === 'mass' ? (typeof _customMassUnits === 'function' ? _customMassUnits() : {}) : (typeof _customVolUnits === 'function' ? _customVolUnits() : {});
    const byFactor = new Map();
    Object.keys(src).forEach(u => { const f = src[u]; if (!byFactor.has(f)) byFactor.set(f, u); });
    const set = new Set([...byFactor.values()]);
    Object.keys(customs || {}).forEach(u => set.add(u));
    const factorOf = u => { const f = (u in src) ? src[u] : (customs && customs[u]); return (typeof f === 'number') ? f : 1; };
    _altUnits = [...set].sort((a, b) => factorOf(a) - factorOf(b));
  }
  let _altPref = null; try { _altPref = _altDim ? localStorage.getItem('formlab_weighout_altunit_' + _altDim) : null; } catch (_) {}
  const altUnit = _altDim
    ? ((_altPref && _altUnits.indexOf(_altPref) !== -1) ? _altPref : (_ALT_SIBLING[displayUnit] || (_altDim === 'volume' ? 'mL' : 'g')))
    : null;
  const rowDensity = r => {
    const key = (r && r.key) || '';
    if (key.slice(0, 2) === 'f:') { const sf = db.formulations.find(g => g.id === key.slice(2)); return (sf && typeof _rolledUpDensity === 'function') ? _rolledUpDensity(sf) : null; }
    if (key.slice(0, 2) === 'i:') { const ing = db.ingredients.find(i => i.id === key.slice(2)); return (ing && typeof _densityToKgPerL === 'function') ? _densityToKgPerL(ing.density, ing.densityUnit) : null; }
    return null;
  };
  const altConv = (amt, d) => {
    if (amt == null || !isFinite(amt) || d == null || !isFinite(d) || d <= 0 || !altUnit) return null;
    if (_woDim === 'mass')   { const kg = amt * massToKg(w.unit); const b = volToL(altUnit);  return (b != null) ? (kg / d) / b : null; }
    if (_woDim === 'volume') { const L  = amt * volToL(w.unit);  const b = massToKg(altUnit); return (b != null) ? (L * d) / b : null; }
    return null;
  };
  // ≈ column: the row's amount in the other dimension. What was weighed once it is logged, else what is planned
  // (dogfood 20 Dec, round 13: 460 g logged still read the planned 495 mL).
  const _altAmt = r => (r.actInUnit != null) ? r.actInUnit : r.planned;
  const altCell = r => {
    const v = altConv(_altAmt(r), rowDensity(r));
    if (v == null) return `<span style="color:var(--dk-dim, #cbd5e1)" title="No density set for this ingredient — add one to show its ${esc(_altDim || '')} equivalent">—</span>`;
    return `≈ ${fmtAlt(v)} <span translate="no" style="color:var(--dk-faint, #94a3b8);font-size:10px">${esc(altUnit)}</span>`;
  };
  const _altAny = !!_altDim && rows.some(r => altConv(_altAmt(r), rowDensity(r)) != null);
  // Unit picker for the ≈ column (mirrors the show-in dropdown). Only when the
  // column is actually showing and there's more than one unit to choose.
  const altDropdown = (_altAny && _altDim && _altUnits.length > 1)
    ? `<span style="display:inline-flex;align-items:center;gap:6px;white-space:nowrap;margin-left:10px">
        <label style="font-size:11px;color:var(--dk-muted, #64748b);display:inline-flex;align-items:center;gap:4px;white-space:nowrap">≈ in
          <select onchange="_weighoutSetAltUnit('${_altDim}', this.value)" title="Unit for the ≈ reference column — the other dimension, derived per-ingredient from its density" style="padding:2px 6px;border:1px solid var(--border);border-radius:5px;font-size:11px;background:var(--dk-surface, #fff)">
            ${_altUnits.map(u => `<option value="${esc(u)}" ${u === altUnit ? 'selected' : ''}>${esc(u)}</option>`).join('')}
          </select></label>
      </span>`
    : '';
  const th = (txt, extra = '') => `<th style="padding:5px 8px;color:var(--dk-text-3, #475569);font-weight:400;${extra}">${txt}</th>`;
  const head = `<tr style="background:var(--dk-blue-bg, #eff6ff)">
    <th class="fl-wo-n" style="padding:5px 8px;color:var(--dk-text-3, #475569);font-weight:400;text-align:left;width:28px">#</th>
    ${th('Ingredient<span class="fl-wo-sf"> / Sub-formula</span>', 'text-align:left')}
    ${th('Planned', 'text-align:right')}
    ${hasActuals ? th('Actual', 'text-align:right') + th('Δ', 'text-align:right') : ''}
    ${th('Unit', 'text-align:left')}
    ${_altAny ? `<th style="padding:5px 8px;color:var(--dk-text-3, #475569);font-weight:400;text-align:right" title="Approx. ${esc(_altDim || '')} equivalent, derived per-ingredient from its own density. Reference only — not additive, so no total.">≈ ${esc(altUnit)}</th>` : ''}
  </tr>`;
  // The gross-up's arithmetic under the ingredient name, so the sheet shows why a row weighs more than the recipe
  // (Jun, 26 Nov, film 10: "the reasoning behind 106.27"). Basis = the pinned lot's assay, else the nominal.
  const purityWhy = r => (r.purity == null || r._added || r.planned == null || r.activeAmount == null || !isFinite(r.activeAmount)) ? ''
    : `<div class="fl-wo-why" style="font-size:11px;color:var(--dk-muted, #64748b);margin-top:1px;font-variant-numeric:tabular-nums">${cv(r.activeAmount)} ${esc(displayUnit)} active ÷ ${esc(String(+r.purity))}% ${r.lotBasis ? `(lot <span translate="no">${esc(String(r.lotBasis.lotNumber))}</span> assay)` : '(nominal)'} = <strong style="color:var(--dk-text-2, #334155)">${cv(r.planned)} ${esc(displayUnit)}</strong></div>`;
  const body = rows.map((r, i) => `<tr data-wo-key="${esc(r.key)}" style="${hasActuals ? dRowBg(r.rel) : ''}">
    <td class="fl-wo-n" style="padding:4px 8px;color:var(--dk-faint, #94a3b8)">${i + 1}</td>
    <td style="padding:4px 8px">${esc(r.name)}${purityWhy(r)}${r.pieces != null ? `<div class="fl-wo-why" style="font-size:11px;color:var(--dk-muted, #64748b);margin-top:1px">${r.counted && r.planned == null ? 'Counted, not in the total' : `${esc(String(r.pieces))} ${esc(r.pieceUnit === 'piece' && r.pieces !== 1 ? 'pieces' : r.pieceUnit)} by count${r.counted ? ' · not in the total' : ''}`}</div>` : ''}${r._added ? ` <span style="font-size:9.5px;color:var(--dk-red-fg, #b91c1c);font-weight:600;background:var(--dk-red-bg, #fef2f2);border:1px solid var(--dk-red-line, #fecaca);border-radius:4px;padding:0 4px;vertical-align:middle;white-space:nowrap" title="Added to the as-prepared batch — not part of the linked recipe">+ not in recipe</span>` : ''}</td>
    <td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;font-weight:600;color:var(--dk-text, #0f172a)">${r.planned != null ? `${cv(r.planned)}${purityTag(r)}${qsTag(r)}` : r.counted && r.pieces != null ? esc(String(r.pieces)) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
    ${hasActuals ? `<td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums">${
      r.actInUnit != null ? cv(r.actInUnit)
        : (r.actRaw ? `${fmt(r.actRaw.amount)} <span translate="no" style="color:var(--dk-faint, #94a3b8);font-size:10px">${esc(r.actRaw.unit)}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>')
    }</td>
    <td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;color:${dColor(r.rel)};font-weight:${r.delta != null && +cv(r.delta) !== 0 ? 600 : 400}">${r.delta != null ? cvs(r.delta) : '—'}</td>` : ''}
    <td style="padding:4px 8px;color:var(--dk-muted, #64748b)">${esc(r.counted && r.planned == null && r.pieces != null ? flUnitN(r.pieces, r.pieceUnit) : displayUnit)}</td>
    ${_altAny ? `<td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dk-muted, #64748b)">${altCell(r)}</td>` : ''}
  </tr>`).join('');
  const totalDelta = hasActuals ? (actualTotal - w.total) : null;
  // Volume target: the Planned column's sum is the sum of PURE-ingredient
  // volumes — not a lab quantity (the finished batch is w.qty, and mixing isn't
  // additive). Say so on the row, and put the number that IS real — the total
  // mass to weigh, V × ρ — in the ≈ mass column instead of a dash.
  const _volTarget = _woVolTarget && w.totalMassKg != null && isFinite(w.totalMassKg);
  const _totalMassCell = (() => {
    if (!_volTarget || !_altAny || _altDim !== 'mass') return null;
    const g = w.totalMassKg * 1000;
    const inAlt = (typeof convertQuantity === 'function') ? convertQuantity(g, 'g', altUnit, formula) : null;
    return (inAlt != null && isFinite(inAlt)) ? `<strong>${fmt(inAlt)}</strong> <span translate="no" style="color:var(--dk-faint, #94a3b8);font-size:10px">${esc(altUnit)}</span>` : null;
  })();
  const tfoot = `<tr style="border-top:1px solid #dbeafe">
    <td class="fl-wo-n"></td><td style="padding:5px 8px;font-weight:600">Total${_volTarget ? ` <span style="font-weight:400;color:var(--dk-faint, #94a3b8);font-size:10.5px" title="Sum of ingredient volumes in the Planned column. The finished batch is ${esc(w.qty)} ${esc(w.unit)}.">(pure-ingredient volumes)</span>` : ''}</td>
    <td style="padding:5px 8px;text-align:right;font-variant-numeric:tabular-nums;font-weight:${_volTarget ? 400 : 700};color:${_volTarget ? 'var(--dk-faint, #94a3b8)' : 'inherit'}" title="${_volTarget ? `Volumes aren't additive on mixing — this sum has no bench meaning. Finished batch: ${esc(w.qty)} ${esc(w.unit)}.` : ''}">${cv(w.total)}</td>
    ${hasActuals ? `<td style="padding:5px 8px;text-align:right;font-variant-numeric:tabular-nums;font-weight:700">${cv(actualTotal)}</td>
      <td style="padding:5px 8px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dk-muted, #64748b)">${cvs(totalDelta)}</td>` : ''}
    <td style="padding:5px 8px;color:var(--dk-muted, #64748b)">${esc(displayUnit)}</td>
    ${_altAny ? (_totalMassCell
      ? `<td style="padding:5px 8px;text-align:right;font-variant-numeric:tabular-nums" title="Total mass of the finished ${esc(w.qty)} ${esc(w.unit)} = volume × finished density. This is what the batch weighs — the number to reconcile the balance against.">${_totalMassCell}</td>`
      : `<td style="padding:5px 8px;text-align:right;color:var(--dk-dim, #cbd5e1)" title="No total — the ${esc(_altDim || '')} equivalent isn't additive across ingredients">—</td>`) : ''}
  </tr>`;
  const densityNote = w.anyNull
    ? `<div style="margin-top:7px;font-size:11.5px;color:var(--dk-amber-fg, #92400e)"><span class="fl-warn" aria-hidden="true"></span> Some rows can't be scaled to ${esc(displayUnit)} — set the formula / ingredient <strong>density</strong> to convert % across mass↔volume.</div>`
    : '';
  // Purity / q.s. footer. Three cases: q.s. balanced (on target), q.s. short
  // (actives exceed target), or drift (corrected, no balance ingredient).
  let purityNote = '';
  if (w.qsApplied && w.qsShort) {
    purityNote = `<div style="margin-top:7px;font-size:11.5px;color:var(--dk-red-fg, #b91c1c)"><span class="fl-warn" aria-hidden="true"></span> Purity-corrected amounts already <strong>exceed the ${cv(w.qty)} ${esc(displayUnit)} target</strong> — the q.s. ingredient can't balance it (clamped to 0). Increase the batch size or reduce the actives.</div>`;
  } else if (w.qsApplied && w.correctedAny) {
    purityNote = `<div style="margin-top:7px;font-size:11.5px;color:var(--dk-sky-fg, #0369a1)">↑ Actives <strong>grossed up for purity</strong>; the <strong>q.s. ingredient</strong> was shrunk to hold the batch at <strong>${cv(w.total)} ${esc(displayUnit)}</strong> — on target, concentrations on-spec.</div>`;
  } else if (w.correctedAny && w.nominalTotal != null && isFinite(w.nominalTotal)) {
    purityNote = `<div style="margin-top:7px;font-size:11.5px;color:var(--dk-violet-fg, #5b21b6)">↑ Amounts <strong>grossed up for purity</strong> so each delivers its target active. Total <strong>${cv(w.total)} ${esc(displayUnit)}</strong> vs ${cv(w.nominalTotal)} nominal (+${cv(w.total - w.nominalTotal)}). Other rows are unchanged, so the batch runs a little over target — mark a diluent's role <strong>“${esc(QS_ROLE)}”</strong> to auto-balance back to ${cv(w.qty)} ${esc(displayUnit)}.</div>`;
  }
  // Make-up-to-volume instruction: a VOLUME target with a balance row is best
  // made the pharmacist's way — weigh everything else, fill the balance
  // ingredient to the mark, log what went in. Nobody has to predict the
  // contraction; the logged masses ÷ the mark give the finished density, which
  // the batch page then offers to adopt on the formula.
  let makeUpNote = '';
  const _qsRow = w.rows.find(r => r.qs);
  if (_woVolTarget && w.qsApplied && _qsRow && !hasActuals) {
    const bal = (_qsRow.amount != null && isFinite(_qsRow.amount)) ? _qsRow.amount : null;
    const balMass = (bal != null && typeof convertQuantity === 'function' && _qsRow.comp && _qsRow.comp.ingredientId)
      ? (() => { const ing = (db.ingredients || []).find(i => i.id === _qsRow.comp.ingredientId); const d = ing ? _densityToKgPerL(ing.density, ing.densityUnit) : null; return (d && VOL_TO_L[w.unit]) ? bal * VOL_TO_L[w.unit] * d * 1000 : null; })() : null;
    makeUpNote = `<div style="margin-top:7px;padding:7px 10px;background:var(--dk-sky-bg, #f0f9ff);border:1px solid var(--dk-sky-line, #bae6fd);border-radius:6px;font-size:11.5px;color:var(--dk-sky-fg, #0c4a6e);line-height:1.45"><strong>Make up to volume.</strong> Weigh the other rows as planned, then add <strong>${esc(_qsRow.name)}</strong> up to the <strong>${esc(w.qty)} ${esc(w.unit)}</strong> mark and log the amount that actually went in${balMass != null ? ` (planned ≈ ${+balMass.toFixed(1)} g)` : ''}. Volumes aren't additive, so the mark — not the planned number — decides the balance. Once logged, the batch page derives the finished density from the total mass ÷ ${esc(w.qty)} ${esc(w.unit)} and offers to save it on the formula for next time.</div>`;
  }
  const title = hasActuals ? '⚖ Weigh-out — planned vs actual amounts' : '⚖ Weigh-out — target amounts';
  // One-line explainer so this table's job (concrete amounts) is unmistakable
  // and distinct from the composition-% table below it on the batch page.
  const subtitle = (hasActuals
    ? `How much of each ingredient to weigh, in <strong>${esc(displayUnit)}</strong>. <strong>Planned</strong> = the recipe scaled to ${cv(w.qty)} ${esc(displayUnit)}; <strong>Actual</strong> = what you logged as prepared.`
    : `How much of each ingredient to weigh for a ${cv(w.qty)} ${esc(displayUnit)} ${esc(noun)}, in <strong>${esc(displayUnit)}</strong>.`)
    + _weighoutDensityLineHtml(w);
  // Yield headline: the as-prepared input total vs the batch target, up front —
  // so a proportional over/under-make reads as a yield note, not as a mystery
  // (this is the "why is it +0.2 kg but composition matches" answer, surfaced).
  let yieldBanner = '';
  if (hasActuals && isFinite(actualTotal) && actualTotal > 0 && isFinite(w.qty) && w.qty > 0) {
    const d = actualTotal - w.qty;
    const pct = (d / w.qty) * 100;
    const near = Math.abs(pct) < 0.5;
    const mag = Math.abs(pct);
    const c  = near ? 'var(--dk-green-fg, #15803d)' : (mag < 5 ? 'var(--dk-amber-fg, #b45309)' : 'var(--dk-red-fg, #b91c1c)');
    const bg = near ? 'var(--dk-green-bg, #f0fdf4)' : (mag < 5 ? 'var(--dk-amber-bg, #fffbeb)' : 'var(--dk-red-bg, #fef2f2)');
    const bd = near ? 'var(--dk-green-line, #bbf7d0)' : (mag < 5 ? 'var(--dk-amber-line, #fde68a)' : 'var(--dk-red-line, #fecaca)');
    yieldBanner = `<div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:0 0 10px;padding:8px 12px;background:${bg};border:1px solid ${bd};border-radius:7px;font-size:13px">
      <span style="font-weight:700;color:${c}">As-prepared total ${cv(actualTotal)} ${esc(displayUnit)}</span>
      ${near
        ? `<span style="color:var(--dk-green-fg, #15803d);font-weight:600">✓ on the ${cv(w.qty)} ${esc(displayUnit)} target</span>`
        : `<span style="color:${c};font-weight:600">${cvs(d)} ${esc(displayUnit)} (${d > 0 ? '+' : ''}${pct.toFixed(1)}%) ${d > 0 ? 'over' : 'under'} the ${cv(w.qty)} ${esc(displayUnit)} target</span>`}
    </div>`;
  }
  const copyLabel = hasActuals ? '<span class="fl-import" aria-hidden="true"></span> Reset to planned' : '<span class="fl-import" aria-hidden="true"></span> Copy into As-prepared';
  return `
  <div style="border:1px solid #dbeafe;border-radius:8px;padding:12px 14px;margin-bottom:12px;background:var(--dk-subtle, #f8fbff)">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:2px;flex-wrap:wrap">
      <span style="font-size:13px;font-weight:600;color:var(--dk-text, #0f172a)">${title}</span>
      <span style="font-size:11.5px;color:var(--dk-muted, #64748b)">scaled to ${cv(w.qty)} ${esc(displayUnit)}</span>
      ${unitDropdown}
      ${altDropdown}
      <button type="button" class="btn btn-secondary btn-sm" style="margin-left:auto" onclick="${copyOnclick}" title="Seed / reset the as-prepared amounts to the planned weigh-out, then edit each to what you actually weighed.">${copyLabel}</button>
    </div>
    <div style="font-size:11px;color:var(--dk-muted, #64748b);line-height:1.5;margin:0 0 9px">${subtitle}</div>
    ${yieldBanner}
    <div class="fl-wo-scroll"><table class="fl-wo-table" style="width:100%;border-collapse:collapse;font-size:12px">
      <thead>${head}</thead>
      <tbody>${body}</tbody>
      <tfoot>${tfoot}</tfoot>
    </table></div>
    ${densityNote}
    ${purityNote}${makeUpNote}
  </div>`;
}

// Re-render every weigh-out panel on screen (batch + sample) AND the
// Proposal-vs-As-prepared diff card (its Δ column shares the same unit), in place.
function _weighoutRerenderPanels() {
  try {
    document.querySelectorAll('[id^="batch-weighout-"]').forEach(el => {
      const b = (typeof getBatch === 'function') ? getBatch(el.id.slice('batch-weighout-'.length)) : null;
      if (b && typeof _batchWeighoutPanelHtml === 'function') el.innerHTML = _batchWeighoutPanelHtml(b);
    });
    document.querySelectorAll('[id^="sm-weighout-"]').forEach(el => {
      const s = (typeof getSample === 'function') ? getSample(el.id.slice('sm-weighout-'.length)) : null;
      if (s && typeof _sampleWeighoutPanelHtml === 'function') el.innerHTML = _sampleWeighoutPanelHtml(s);
    });
    document.querySelectorAll('[id^="batch-actual-diff-"]').forEach(el => {
      const id = el.id.slice('batch-actual-diff-'.length);
      if (typeof renderBatchActualDiff === 'function') el.innerHTML = renderBatchActualDiff(id);
    });
  } catch (_) {}
}
// Persist a per-dimension weigh-out display unit (per-device preference) + re-render.
function _weighoutSetDisplayUnit(dim, unit) {
  try { localStorage.setItem('formlab_weighout_unit_' + dim, unit); } catch (_) {}
  _weighoutRerenderPanels();
}
// Reset the weigh-out display unit back to each sheet's own target unit.
function _weighoutResetDisplayUnit(dim) {
  try { localStorage.removeItem('formlab_weighout_unit_' + dim); } catch (_) {}
  _weighoutRerenderPanels();
}
// Persist the ≈ reference column's unit (per alt-dimension, per-device) + re-render.
function _weighoutSetAltUnit(dim, unit) {
  try { localStorage.setItem('formlab_weighout_altunit_' + dim, unit); } catch (_) {}
  _weighoutRerenderPanels();
}

// Heuristic: pick a default for the "% of Total" basis based on which
// unit dimension the highest-cost-contributing row uses. Falls back to
// mass when nothing is priced yet.
function defaultPercentBasis(formulation, costSummary) {
  const isVolUnit = u => {
    const s = String(u || '').toLowerCase().trim();
    if (s.startsWith('vol')) return true;
    const canon = (() => {
      if (s in VOL_TO_L) return true;
      for (const k of Object.keys(VOL_TO_L)) if (k.toLowerCase() === s) return true;
      return false;
    })();
    return canon;
  };
  if (costSummary?.breakdown?.length) {
    const top = costSummary.breakdown.reduce(
      (best, b) => (b.contribution > (best?.contribution ?? -Infinity) ? b : best),
      null
    );
    if (top) return isVolUnit(top.unit) ? 'volume' : 'mass';
  }
  // Fallback: scan composition units alone
  const comp = formulation?.composition || [];
  const volRows  = comp.filter(c => isVolUnit(c.unit)).length;
  const massRows = comp.length - volRows;
  return volRows > massRows ? 'volume' : 'mass';
}

// ============================================================
// BATCH + PROJECT COST ROLLUP
// ============================================================
// Approximate kg conversion for batch.targetQuantity.unit. If
// volume, falls back to *assume kg* unless density is known.
// A batch derived from another (a rework, a let-down) is made of the parent's material: it costs what the parent
// cost per kg, not the recipe at today's prices (Jun, 29 Nov: BATCH-0187-A read $1.79/kg fresh while BATCH-0187 had
// cost $36.98 for 20 kg from its own lots). The parent's actual COGS when its lots carried prices, else its own cost,
// up the chain. Null for a batch with no parent, or when the parent has no cost.
let _flDerivedDepth = 0;
function flDerivedBatchCost(batch, displayCcy) {
  const _blend = !!batch && !batch.parentBatchId && Array.isArray(batch.sourceBlend) && batch.sourceBlend.length > 0;
  if (!batch || !(batch.parentBatchId || _blend) || _flDerivedDepth > 10 || (typeof flCostHidden === 'function' && flCostHidden())) return null;
  const ccy = displayCcy || (typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD');
  // A blend costs what it took of each parent, at that parent's cost per kg (round 14: 18 kg + 2 kg of a $1.74/kg paint
  // showed no cost at all). One parent without a cost: no figure, not a low one.
  if (_blend) {
    let total = 0, sizeKg = 0, actual = true; const uids = [];
    for (const r of batch.sourceBlend) {
      const s = r && r.sampleId ? (db.samples || []).find(x => x && x.id === r.sampleId) : null;
      const bid = r && (r.batchId || (s && s.batchId));
      const q = bid ? (db.batches || []).find(x => x && x.id === bid) : null;
      if (!q) return null;
      const c = _flBatchPerKg(q, ccy);
      const kg = quantityToKg(r.amount, r.unit, c && c.f, typeof _batchUnitMassKg === 'function' ? _batchUnitMassKg(q) : null);
      if (!c || c.perKg == null || !(kg > 0)) return null;
      total += c.perKg * kg; sizeKg += kg; if (c.basis !== 'actual') actual = false;
      if (q.uid && !uids.includes(q.uid)) uids.push(q.uid);
    }
    return sizeKg > 0 ? { perKg: total / sizeKg, sizeKg, total, parent: { id: null, uid: uids.join(' + ') }, basis: actual ? 'actual' : 'recipe' } : null;
  }
  const p = (db.batches || []).find(x => x && x.id === batch.parentBatchId);
  if (!p) return null;
  const c = _flBatchPerKg(p, ccy);
  if (!c || c.perKg == null) return null;
  const f = typeof flBatchFormula === 'function' ? flBatchFormula(batch) : (db.formulations || []).find(x => x.id === batch.formulationId);
  const sizeKg = quantityToKg(batch.targetQuantity, batch.unit, f || c.f, typeof _batchUnitMassKg === 'function' ? _batchUnitMassKg(batch) : null);
  return { perKg: c.perKg, sizeKg, total: sizeKg != null ? c.perKg * sizeKg : null, parent: p, basis: c.basis };
}
// What a batch cost per kg made: its lots' prices when they carried them, else its own cost → { perKg, basis, f } | null
function _flBatchPerKg(p, ccy) {
  _flDerivedDepth++;
  try {
    const pf = typeof flBatchFormula === 'function' ? flBatchFormula(p) : (db.formulations || []).find(x => x.id === p.formulationId);
    let perKg = null, basis = 'recipe';
    if (typeof _batchStockSummary === 'function' && typeof _batchStockValue === 'function') {
      const ps = _batchStockSummary(p), pv = _batchStockValue(p, ps);
      const pKg = quantityToKg(ps.produced, p.unit, pf, typeof _batchUnitMassKg === 'function' ? _batchUnitMassKg(p) : null);
      if (pv && pv.producedValue != null && pKg > 0) { perKg = pv.producedValue / pKg; basis = pv.basis || 'recipe'; }
    }
    if (perKg == null) { const pc = computeBatchCost(p, ccy); if (pc && pc.perKg != null) perKg = pc.perKg; }
    return perKg == null || !isFinite(perKg) ? null : { perKg, basis, f: pf || null };
  } finally { _flDerivedDepth--; }
}
function computeBatchCost(batch, displayCcy = getDisplayCurrency()) {
  if (typeof flCostHidden === 'function' && flCostHidden()) return null;   // 0267
  const f = (typeof flBatchFormula === 'function' ? flBatchFormula(batch) : db.formulations.find(x => x.id === batch.formulationId));
  const der = f || (batch && Array.isArray(batch.sourceBlend) && batch.sourceBlend.length) ? flDerivedBatchCost(batch, displayCcy) : null;
  if (!f && !der) return null;
  if (der) return { formulation: f || null, perKg: der.perKg, sizeKg: der.sizeKg, total: der.total, currency: displayCcy, missing: [], fromParent: der.parent, parentBasis: der.basis };
  const perKg = computeFormulationCost(f, displayCcy);
  // Batch size in kg via the shared quantityToKg (mass units convert directly;
  // volume units use the formula's rolled-up density). This is the SAME path the
  // sample/detail-field "Cost" cell uses, so the card and that field always agree.
  // (It replaced a private _batchSizeInKg that lowercased the unit before a
  // case-sensitive VOL_TO_L lookup — so "L" became "l", missed the table, and
  // every volume-unit batch silently reported no total.)
  const _umk = (typeof _batchUnitMassKg === 'function') ? _batchUnitMassKg(batch) : null;
  const sizeKg = quantityToKg(batch.targetQuantity, batch.unit, f, _umk);
  // Parts counted per piece (1 wick per candle) × the pieces the batch makes (3 Dec).
  const _isCount = _umk != null && !(batch.unit in MASS_TO_KG) && !(batch.unit in VOL_TO_L);
  const _pieces = perKg.countedPerPiece ? flProductUnits(f, sizeKg, _isCount ? batch.targetQuantity : null) : 0;
  const countedCost = perKg.countedPerPiece ? perKg.countedPerPiece * _pieces : 0;
  const _money = v => (typeof formatMoney === 'function') ? formatMoney(v, displayCcy) : String(v);
  // The purity gross-up is material bought too: 301.51 g of a 99.5% zinc oxide for 300 g active (dogfood 17 Dec,
  // round 10: the batch cost priced the 300 g). Each grossed-up row adds its extra mass at its own price.
  let grossUp = 0;
  try {
    const w = sizeKg != null && typeof _batchPlannedWeighout === 'function' ? _batchPlannedWeighout(batch) : null;
    if (w && w.available && w.correctedAny && !w.qsApplied) {
      const toKg = (typeof MASS_TO_KG !== 'undefined' && MASS_TO_KG[w.unit]) || null;
      if (toKg) w.rows.forEach(r => {
        const ing = r.comp && r.comp.ingredientId ? (db.ingredients || []).find(i => i.id === r.comp.ingredientId) : null;
        if (!ing || r.purity == null || r.counted || !(r.amount > r.activeAmount)) return;
        const pk = costPerKgInOwnCurrency(ing.cost, ing.density, ing.densityUnit, ing.unitMass);
        const pkd = pk == null ? null : convertCurrencySync(pk, (ing.cost && ing.cost.currency) || 'USD', displayCcy);
        if (pkd != null && isFinite(pkd)) grossUp += (r.amount - r.activeAmount) * toKg * pkd;
      });
    }
  } catch (_) { grossUp = 0; }
  return {
    formulation: f,
    perKg: perKg.perKg,
    sizeKg,
    total: sizeKg != null ? perKg.perKg * sizeKg + countedCost + grossUp : null,
    grossUp: grossUp || null,   // the purity gross-up's cost, in the total
    counted: countedCost || null,
    countedText: countedCost ? flCountedPartsText(perKg, _pieces, countedCost, _money) : null,   // "12 × $3,200.00 MacPro Book 2026"
    currency: displayCcy,
    missing: perKg.missing.concat((perKg.countedUnpriced || []).map(ing => ({ reason: 'no cost on file (counted per piece)', ingredient: ing }))),
  };
}

// Finished-goods best-by: a formulation's shelf life (months) applied to a
// prepared date → the expiry Date (or ISO string). Null when there's no shelf
// life on the formula or the prepared date is missing/unparseable. Shared by the
// inventory roll-up, batch detail/list and sample detail/list so they agree.
function shelfLifeExpiry(formulation, preparedDate) {
  const m = formulation && formulation.shelfLifeMonths;
  if (m == null || m === '' || !isFinite(+m) || +m <= 0) return null;
  const pm = Date.parse(preparedDate);
  if (!isFinite(pm)) return null;
  // UTC arithmetic: a date-only prepared date parses as UTC midnight, and adding
  // months in LOCAL time then reading the UTC day back landed a day early for
  // US users whenever the span crossed a DST change (build 33w). A day past the
  // target month's end clamps to its last day (Jan 31 + 1 month = Feb 28/29).
  const d = new Date(pm);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + (+m));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}
function shelfLifeExpiryISO(formulation, preparedDate) {
  const d = shelfLifeExpiry(formulation, preparedDate);
  return d ? d.toISOString().slice(0, 10) : null;
}
// A batch's best-by. The batch's own date (Adjust best-by, build 49p:
// b.bestByAdjust = { date, reason, note, testId, by, at }) wins over the
// formula's shelf life; Reset removes it. Every place that shows or acts on a
// batch's best-by reads batchBestByISO, so they all agree.
const _BESTBY_ISO_RX = /^\d{4}-\d{2}-\d{2}$/;
function batchBestByDefaultISO(b, f) {
  if (!b) return null;
  const ff = f || (((typeof db !== 'undefined' && db && db.formulations) || []).find(x => x.id === b.formulationId));
  return shelfLifeExpiryISO(ff, b.preparedDate);
}
function batchBestByAdjusted(b) {
  const a = b && b.bestByAdjust;
  return !!(a && _BESTBY_ISO_RX.test(String(a.date || '')));
}
function batchBestByISO(b, f) {
  return batchBestByAdjusted(b) ? b.bestByAdjust.date : batchBestByDefaultISO(b, f);
}
// "extended" / "shortened" / "set" next to an adjusted best-by; '' otherwise.
function batchBestByTagHtml(b, f) {
  if (!batchBestByAdjusted(b)) return '';
  const a = b.bestByAdjust, was = batchBestByDefaultISO(b, f);
  const word = !was || a.date === was ? 'set' : (a.date > was ? 'extended' : 'shortened');
  const t = (a.testId && typeof db !== 'undefined' && db && db.testResults) ? db.testResults.find(x => x.id === a.testId) : null;
  const tip = [was ? 'Was ' + was : 'No shelf life on the formula', a.reason || '', t ? (t.uid || 'retest report') : '', a.note || ''].filter(Boolean).join(' · ');
  const e = s => (typeof esc === 'function' ? esc(s) : String(s));
  return ` <span class="fl-bestby-tag" data-tip="${e(tip)}" style="font-size:10.5px;font-weight:500;color:var(--text-muted, #64748b);border-bottom:1px dotted currentColor;cursor:help;white-space:nowrap">${word}</span>`;
}
// A small coloured badge for a best-by date (red if past, amber if ≤30d).
function shelfLifeBadgeHtml(iso) {
  if (!iso) return '—';
  const d = Math.floor((Date.parse(iso) - Date.now()) / 86400000);
  let style = 'color:var(--text)', note = '';
  if (d < 0) { style = 'background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b);padding:1px 7px;border-radius:10px;font-weight:600'; note = ' · expired'; }
  else if (d <= 30) { style = 'background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #b45309);padding:1px 7px;border-radius:10px;font-weight:600'; note = ` · ${d}d`; }
  else if (d <= 90) { style = 'color:var(--dk-amber-fg, #b45309)'; note = ` · ${d}d`; }
  return `<span style="${style}">${(typeof esc === 'function' ? esc(iso) : iso)}${note}</span>`;
}

function computeProjectCost(projectId, displayCcy = getDisplayCurrency()) {
  if (typeof flCostHidden === 'function' && flCostHidden()) return null;   // 0267
  const project = db.projects.find(p => p.id === projectId);
  if (!project) return null;
  const formulations = db.formulations.filter(f => f.projectId === projectId);
  const batches = db.batches.filter(b => formulations.some(f => f.id === b.formulationId));
  const batchSummaries = batches.map(b => ({ batch: b, summary: computeBatchCost(b, displayCcy) }))
    .filter(x => x.summary);
  const total = batchSummaries.reduce((s, x) => s + (x.summary.total || 0), 0);
  const counted = batchSummaries.filter(x => x.summary.total != null).length;
  return {
    project,
    currency: displayCcy,
    batchCount: batches.length,
    pricedBatchCount: counted,
    total,
    batchSummaries,
  };
}

// ============================================================
// PRICE CHANGE / ALERTS — uses ing.cost.history (set on save).
// Compares the current cost to the OLDEST history entry by default;
// returns percent change in the cost's own currency, normalized to
// $/kg so different units don't distort the comparison.
// ============================================================
function ingredientCostChangePct(ing) {
  if (!ing?.cost?.history?.length || (typeof flCostHidden === 'function' && flCostHidden())) return null;
  const cur = costPerKgInOwnCurrency(ing.cost, ing.density, ing.densityUnit, ing.unitMass);
  // Walk back to oldest entry that has a comparable per-kg value
  for (let i = 0; i < ing.cost.history.length; i++) {
    const old = ing.cost.history[i];
    const oldPerKg = costPerKgInOwnCurrency(old, ing.density, ing.densityUnit, ing.unitMass);
    // Convert to same currency for fair comparison
    const oldInCurCcy = convertCurrencySync(oldPerKg, old.currency || 'USD', ing.cost.currency || 'USD');
    if (cur != null && oldInCurCcy && oldInCurCcy > 0) {
      return { pct: (cur - oldInCurCcy) / oldInCurCcy * 100, baseline: oldInCurCcy, current: cur, since: old.updatedAt };
    }
  }
  return null;
}

function getPriceAlerts(thresholdPct = 10) {
  const alerts = [];
  for (const ing of db.ingredients) {
    const change = ingredientCostChangePct(ing);
    if (change && Math.abs(change.pct) >= thresholdPct) {
      alerts.push({ ingredient: ing, ...change });
    }
  }
  alerts.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  return alerts;
}

// ============================================================
// PHYSICAL-QUANTITY COST (samples / batches)
// A sample (quantity) or batch (targetQuantity) is a physical amount of
// a formula, so its cost = formula $/kg × quantity-in-kg. Mass units
// convert directly; volume units need the formula's rolled-up density.
// ============================================================
// Convert a quantity between units for budget bookkeeping. Mass↔mass and
// volume↔volume convert directly; mass↔volume needs the formula's rolled-up
// density (kg/L). Returns the value in `toUnit`, or null when not possible
// (count/"each" units, or cross-dimension with no known density).
function convertQuantity(value, fromUnit, toUnit, formula) {
  const dens = (typeof _rolledUpDensity === 'function') ? _rolledUpDensity(formula) : null; // kg/L
  return convertQuantityAtDensity(value, fromUnit, toUnit, dens);
}

// Same conversion with an EXPLICIT density (kg/L === g/mL). Use this for a
// single ingredient row — 41.86 g of sucrose is 26.3 mL at sucrose's 1.59,
// not 40 mL at the formula's 1.0465. Mass↔volume without a density → null.
// A quantity in a batch's own unit when either side counts (pouch, candle, piece): through the mass per unit,
// the drawn record's own (fromUnitMass) and the batch's (Jun, 2 Dec: 100 g pulled from a pouch batch, or 2
// pouches from a gram batch, came off nothing). Same unit, any case, is itself. null when it can't be resolved.
function flQtyToBatchUnit(val, fromUnit, batch, formula, fromUnitMass) {
  const v = parseFloat(val); if (!isFinite(v)) return null;
  const to = String((batch && batch.unit) || '').trim(), from = String(fromUnit || to).trim();
  if (!to) return null;
  if (from.toLowerCase() === to.toLowerCase()) return v;
  const direct = convertQuantity(v, from, to, formula); if (direct != null) return direct;
  const umKg = um => { if (!um) return null; const x = parseFloat(um.value), f = isMassUnit(um.unit) ? massToKg(um.unit) : null; return (isFinite(x) && x > 0 && f) ? x * f : null; };
  const counts = u => !isMassUnit(u) && !isVolUnit(u);
  let kg;
  if (counts(from)) { const pk = umKg(fromUnitMass); if (pk == null) return null; kg = v * pk; }
  else kg = convertQuantity(v, from, 'kg', formula);
  if (kg == null) return null;
  if (counts(to)) { const pk = umKg(batch.unitMass); return pk != null ? kg / pk : null; }
  return convertQuantity(kg, 'kg', to, formula);
}

function convertQuantityAtDensity(value, fromUnit, toUnit, dens) {
  const v = parseFloat(value);
  if (!isFinite(v)) return null;
  const from = (fromUnit || '').trim(), to = (toUnit || '').trim();
  if (!to) return null;
  if (from === to) return v;
  const fM = (typeof isMassUnit === 'function') && isMassUnit(from);
  const tM = (typeof isMassUnit === 'function') && isMassUnit(to);
  const fV = (typeof isVolUnit === 'function') && isVolUnit(from);
  const tV = (typeof isVolUnit === 'function') && isVolUnit(to);
  if (fM && tM) { const a = massToKg(from), b = massToKg(to); return (a != null && b != null) ? v * a / b : null; }
  if (fV && tV) { const a = volToL(from),  b = volToL(to);  return (a != null && b != null) ? v * a / b : null; }
  if (dens == null || !isFinite(dens) || dens <= 0) return null;
  if (fM && tV) { const kg = v * massToKg(from); const L = kg / dens; const b = volToL(to);  return (b != null) ? L / b : null; }
  if (fV && tM) { const L  = v * volToL(from);  const kg = L * dens;  const b = massToKg(to); return (b != null) ? kg / b : null; }
  return null;
}

// Density (kg/L) of ONE composition row: an ingredient's own density, or a
// sub-formula's planning density. Keyed 'i:<id>' / 'f:<id>' like the
// weigh-out rows, or pass a composition row object. null when unknown.
function rowDensityKgPerL(keyOrRow) {
  let ingId = null, subId = null;
  if (typeof keyOrRow === 'string') {
    if (keyOrRow.slice(0, 2) === 'i:') ingId = keyOrRow.slice(2);
    else if (keyOrRow.slice(0, 2) === 'f:') subId = keyOrRow.slice(2);
  } else if (keyOrRow) { ingId = keyOrRow.ingredientId || null; subId = keyOrRow.formulationId || null; }
  const D = (typeof db !== 'undefined') ? db : { ingredients: [], formulations: [] };
  if (ingId) { const ing = (D.ingredients || []).find(i => i.id === ingId); return ing ? _densityToKgPerL(ing.density, ing.densityUnit) : null; }
  if (subId) { const sf = (D.formulations || []).find(g => g.id === subId); return (sf && typeof _rolledUpDensity === 'function') ? _rolledUpDensity(sf) : null; }
  return null;
}

// Classify whether `fromUnit` can be expressed as `toUnit`:
//   'same'         — identical units
//   'ok'           — same dimension, or cross-dimension with a known density
//   'needs-density'— mass↔volume but the formula has no density (FIXABLE)
//   'incompatible' — count/unknown units that no density can bridge
// Lets callers show a light, actionable warning instead of a silent "—".
function unitConvertibility(fromUnit, toUnit, formula) {
  const from = (fromUnit || '').trim(), to = (toUnit || '').trim();
  if (!from || !to || from === to) return 'same';
  const fM = (typeof isMassUnit === 'function') && isMassUnit(from);
  const tM = (typeof isMassUnit === 'function') && isMassUnit(to);
  const fV = (typeof isVolUnit === 'function') && isVolUnit(from);
  const tV = (typeof isVolUnit === 'function') && isVolUnit(to);
  if ((fM && tM) || (fV && tV)) return 'ok';
  if ((fM && tV) || (fV && tM)) {
    const dens = (typeof _rolledUpDensity === 'function') ? _rolledUpDensity(formula) : null;
    return (dens != null && isFinite(dens) && dens > 0) ? 'ok' : 'needs-density';
  }
  return 'incompatible';
}

function quantityToKg(qty, unit, formula, unitMassKg) {
  const q = parseFloat(qty);
  if (!isFinite(q) || q <= 0) return null;
  const u = unit || '';
  if (typeof isMassUnit === 'function' && isMassUnit(u)) {
    const f = massToKg(u); return (f != null) ? q * f : null;
  }
  if (typeof isVolUnit === 'function' && isVolUnit(u)) {
    const litres = volToL(u); if (litres == null) return null;
    const dens = (typeof _rolledUpDensity === 'function') ? _rolledUpDensity(formula) : null; // kg/L
    if (dens == null || !isFinite(dens)) return null;
    return q * litres * dens;
  }
  // Count unit (tablet / capsule / unit / piece …) with a known per-unit mass:
  // total mass = count × mass-per-unit. Lets dose-form batches have a cost/yield.
  if (unitMassKg != null && isFinite(unitMassKg) && unitMassKg > 0) return q * unitMassKg;
  return null;
}

// Returns { perKg, kg, computed, ccy, convertible } in the display currency.
// The counted parts spelled out (Jun, 5 Dec: "$38,400.00 counted parts" hid 12 × $3,200): "12 × $3,200.00 MacPro
// Book 2026". Null when the rows don't add up to the counted cost (a sub-formula's own parts), so callers keep the sum.
function flCountedPartsText(cost, pieces, counted, money) {
  const rows = cost && cost.countedRows;
  if (!rows || !rows.length || !(pieces > 0) || !(counted > 0)) return null;
  const items = rows.map(r => {
    const n = parseFloat(r.row && r.row.amount) || 1;
    const name = (r.ingredient && r.ingredient.name) || 'part';
    return { cost: r.perPiece * pieces, text: `${+(n * pieces).toFixed(3)} × ${money(r.perPiece / n)} ${name}` };
  });
  const sum = items.reduce((a, x) => a + x.cost, 0);
  if (!isFinite(sum) || Math.abs(sum - counted) > Math.max(0.01, counted * 1e-6)) return null;
  return items.length <= 2 ? items.map(x => x.text).join(' + ')
    : `${items[0].text} + ${items.length - 1} more parts (${money(sum - items[0].cost)})`;
}
function quantityCost(qty, unit, formula, displayCcy) {
  const ccy = displayCcy ||
    (typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : null) ||
    (formula && formula.costCurrency) || 'USD';
  let perKg = null, perPiece = null, c = null;
  try {
    c = formula && typeof computeFormulationCost === 'function' ? computeFormulationCost(formula, ccy) : null;
    if (c && isFinite(c.perKg) && !c.nonePriced) perKg = c.perKg;
    if (c && c.countedPerPiece > 0) perPiece = c.countedPerPiece;
  } catch (_) { perKg = null; }
  const kg = quantityToKg(qty, unit, formula);
  // A wick, priced per piece of product (27f: a candle sample read $1.72 without its $0.12 wick).
  const pieces = (perPiece != null && kg > 0 && typeof flProductUnits === 'function') ? flProductUnits(formula, kg, null) : 0;
  const counted = pieces ? perPiece * pieces : 0;
  const computed = (perKg != null && kg != null) ? perKg * kg + counted : null;
  return { perKg, kg, computed, ccy, convertible: kg != null, counted, pieces, cost: c };
}

// Open the global Display-currency setting — Settings modal → Preferences tab
// (where the selector actually lives) — and scroll it into view with a brief
// highlight. The old link went to navigate('data') (Import / Export), which has
// NO currency selector, so the link went nowhere useful.
function goToDisplayCurrencySetting() {
  if (typeof openSettingsModal === 'function') openSettingsModal('prefs');
  else if (typeof navigate === 'function') navigate('data');   // fallback if the modal helper is unavailable
  const focus = () => {
    const el = document.getElementById('display-currency-card');
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.style.transition = 'box-shadow .35s ease';
    el.style.boxShadow = '0 0 0 3px rgba(37,99,235,0.35)';
    setTimeout(() => { el.style.boxShadow = ''; }, 1400);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus);
  else setTimeout(focus, 50);
}

// Effective cost for a batch/sample: the manual override when set, else the
// live computed cost — plus the drift between them. Mirrors entityCostValueHtml's
// override resolution (same currency conversion) so the list Cost column and the
// detail Cost field always agree. Returns:
//   { total, computed, currency, overridden, note, driftPct }
// total is null only when there's neither an override nor a computable cost.
function entityEffectiveCost(qty, unit, formula, override, overrideCcy, note) {
  const { computed, ccy } = quantityCost(qty, unit, formula);
  if (typeof flCostHidden === 'function' && flCostHidden()) return { total: null, computed: null, currency: ccy, overridden: false, note: '', driftPct: null, hidden: true };   // 0267: not the override either
  const ovRaw = (override != null && override !== '' && isFinite(parseFloat(override))) ? parseFloat(override) : null;
  const ovCcy = overrideCcy || ccy;
  let ov = ovRaw;
  if (ovRaw != null && ovCcy !== ccy && typeof convertCurrencySync === 'function') {
    const conv = convertCurrencySync(ovRaw, ovCcy, ccy);
    if (isFinite(conv)) ov = conv;
  }
  const overridden = ov != null;
  return {
    total: overridden ? ov : computed,
    computed,
    currency: ccy,
    overridden,
    note: (note != null && String(note).trim() !== '') ? String(note).trim() : '',
    driftPct: (overridden && computed != null && computed > 0) ? (ov - computed) / computed * 100 : null,
  };
}

// Amber-flag threshold: a manual override this far (%) from the live computed
// cost is surfaced as "stale" in the compact list cell.
const COST_DRIFT_PCT = 10;

// Compact Cost-cell HTML for LIST views (batch/sample tables + cards). Plain
// formatted total for a computed cost; a superscript "ᴹ" marker when it's a
// manual override — amber when the override has drifted >= COST_DRIFT_PCT from
// computed — with the computed value + drift + note in the tooltip. "—" when
// unpriceable. `label` names the value in the non-override tooltip.
function entityCostCellHtml(summary, label) {
  const lbl = label || 'Cost';
  if (typeof flCostHidden === 'function' && flCostHidden()) return '<span style="color:var(--dk-faint, #94a3b8)">—</span>';   // 0267
  if (!summary || summary.total == null) {
    return `<span title="${esc(lbl)}, not priced (no ingredient prices, or a volume amount with no density)" style="color:var(--dk-faint, #94a3b8)">—</span>`;
  }
  const money = v => (typeof formatMoney === 'function') ? formatMoney(v, summary.currency) : (summary.currency + ' ' + (+v).toFixed(2));
  const amt = money(summary.total);
  if (!summary.overridden) return `<span title="${esc(lbl)} (live ingredient prices)">${amt}</span>`;
  const drift = summary.driftPct;
  const drifted = drift != null && Math.abs(drift) >= COST_DRIFT_PCT;
  const compStr = summary.computed != null ? money(summary.computed) : null;
  const dStr = (drift != null) ? ` (${drift > 0 ? '+' : ''}${drift.toFixed(0)}%)` : '';
  const tip = 'Manual override'
    + (compStr ? ` · computed ${compStr}${dStr}` : '')
    + (drifted ? ' · drifted from live cost' : '')
    + (summary.note ? ` · “${summary.note}”` : '');
  const mark = drifted
    ? ` <span style="color:var(--dk-amber-fg, #b45309);font-size:11px" aria-hidden="true">⚠</span>`
    : `<sup style="color:var(--dk-blue-fg, #2563eb);font-size:9px;font-weight:700;margin-left:1px" aria-hidden="true">M</sup>`;
  return `<span title="${esc(tip)}">${amt}${mark}</span>`;
}

// Value-cell HTML for a sample/batch "Cost" detail field. Shows the
// computed total cost (with breakdown), or — if a manual override is
// set — the override + a divergence warning vs the live computed value.
// o = { kind:'sample'|'batch', id, qty, unit, formula, override }.
// What a kg made cost when the yield differs from the target: 2 kg of dough at $3.52/kg that baked to 1.76 kg is $4.00
// per kg of cookies (round 14). '' when nothing was yielded yet or it came out as planned.
function flCostPerMadeText(batch, total, ccy) {
  const e = effectiveBatchAmount(batch), t = parseFloat(batch && batch.targetQuantity);
  if (!e.isActual || !(e.amount > 0) || !(t > 0) || !(total > 0) || Math.abs(e.amount - t) / t < 0.001) return '';
  const f = typeof flBatchFormula === 'function' ? flBatchFormula(batch) : null;
  const kg = quantityToKg(e.amount, batch.unit, f, typeof _batchUnitMassKg === 'function' ? _batchUnitMassKg(batch) : null);
  return `${formatMoney(total / (kg > 0 ? kg : e.amount), ccy)}/${kg > 0 ? 'kg' : (batch.unit || 'unit')} made (${+(+e.amount).toFixed(3)} ${batch.unit || ''})`;
}
function entityCostValueHtml(o) {
  if (typeof flCostHidden === 'function' && flCostHidden()) return '<span style="color:var(--dk-faint, #94a3b8)">—</span>';   // 0267: cost hidden from Viewers
  const qc = quantityCost(o.qty, o.unit, o.formula);
  const { perKg, convertible, counted, pieces, cost } = qc, ccy = qc.ccy;
  // A derived batch costs what its parent's stock cost (dogfooding 11 Dec: rework BATCH-0230-A read $0.53 at the recipe
  // price on Overview and $0.45 from BATCH-0230's lots on the Stock tab). The Batch Cost card's own figure.
  const _rec = o.kind === 'batch' ? ((typeof db !== 'undefined' && db && db.batches) || []).find(x => x && x.id === o.id) : null;
  let der = null;
  try { der = (_rec && (_rec.parentBatchId || (Array.isArray(_rec.sourceBlend) && _rec.sourceBlend.length)) && typeof computeBatchCost === 'function') ? computeBatchCost(_rec, ccy) : null; } catch (_) { der = null; }
  if (!(der && der.fromParent && der.total != null && isFinite(der.total))) der = null;
  // A batch's purity gross-up is priced in, as on its Cost card (computeBatchCost.grossUp, round 10).
  let _gu = null;
  try { if (!der && _rec && qc.computed != null && typeof computeBatchCost === 'function') { const bc = computeBatchCost(_rec, ccy); _gu = bc && bc.grossUp > 0 ? bc.grossUp : null; } } catch (_) { _gu = null; }
  const computed = der ? der.total : (_gu ? qc.computed + _gu : qc.computed);
  const money = v => (typeof formatMoney === 'function') ? formatMoney(v, ccy) : (ccy + ' ' + (+v).toFixed(2));
  const _mt = _rec && computed != null ? flCostPerMadeText(_rec, computed, ccy) : '';
  const madeLine = _mt ? `<div class="fl-cost-made" style="font-size:11px;color:var(--text-muted);margin-top:2px">${esc(_mt)}</div>` : '';
  const ovRaw = (o.override != null && o.override !== '' && isFinite(parseFloat(o.override))) ? parseFloat(o.override) : null;
  // The override was entered in o.overrideCcy (legacy values w/o a stamp are
  // assumed to be in the current display currency). Convert it INTO the
  // display currency so both the shown value and the divergence vs computed
  // are apples-to-apples regardless of the active display currency.
  const ovCcy = o.overrideCcy || ccy;
  const ov = (ovRaw != null && ovCcy !== ccy && typeof convertCurrencySync === 'function')
    ? convertCurrencySync(ovRaw, ovCcy, ccy) : ovRaw;
  const note = (o.note != null && String(o.note).trim() !== '') ? String(o.note).trim() : '';
  const editBtn = `<a onclick="openCostOverrideModal('${o.kind}','${o.id}')" style="color:var(--primary);cursor:pointer;font-size:11px;margin-left:8px">${ov != null ? 'Edit' : 'Override'}</a>`;
  let chipTitle = note ? 'Reason: ' + note : 'Manually overridden cost';
  if (ovRaw != null && ovCcy !== ccy) chipTitle += ` · entered as ${formatMoney(ovRaw, ovCcy)}`;
  const manualChip = `<span title="${esc(chipTitle)}" style="font-size:10.5px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);padding:1px 6px;border-radius:999px;margin-left:6px">manual</span>`;

  // Currency source hint: viewer's own display preference always wins.
  // Only fall back to "from formula" if the user has no display preference set.
  const fromFormula = !!(o.formula && o.formula.costCurrency && !getDisplayCurrency());
  const ccyLine = `<div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);margin-top:2px">${esc(ccy)} · <a onclick="event.stopPropagation();${fromFormula ? `navigate('formulation-detail','${o.formula.id}')` : `goToDisplayCurrencySetting()`}" title="${fromFormula ? esc('Currency inherited from the formula; click to change it there') : esc('Global display currency; click to change in Settings → Preferences')}" style="color:var(--primary);cursor:pointer">${fromFormula ? 'from formula' : 'display currency'}</a></div>`;

  if (ov != null) {
    let ref = '';
    if (computed != null) {
      if (computed > 0) {
        const pct = (ov - computed) / computed * 100;
        if (Math.abs(pct) >= 1) {
          ref = `<span title="Manual override differs from the live computed cost; recheck if the recipe or ingredient prices changed" style="margin-left:8px;font-size:10.5px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e);padding:1px 6px;border-radius:999px"><span class="fl-warn" aria-hidden="true"></span> computed ${money(computed)} (Δ ${pct > 0 ? '+' : ''}${pct.toFixed(0)}%)</span>`;
        }
      }
      if (!ref) ref = `<span style="font-size:11px;color:var(--text-muted);margin-left:8px">computed ${money(computed)}</span>`;
    }
    const noteLine = note ? `<div style="font-size:11px;color:var(--text-muted);font-style:italic;margin-top:3px">“${esc(note)}”</div>` : '';
    return `<strong>${money(ov)}</strong>${manualChip}${ref}${editBtn}${ccyLine}${noteLine}`;
  }
  if (der) {
    const kgTxt = der.sizeKg != null ? +(+der.sizeKg).toFixed(3) + ' kg' : esc(String(o.qty)) + ' ' + esc(o.unit || '');
    return `<strong>${money(der.total)}</strong>${editBtn}<div class="fl-cost-breakdown" style="font-size:11px;color:var(--text-muted);margin-top:2px">${kgTxt} × ${money(der.perKg)}/kg from <span translate="no">${esc(der.fromParent.uid || 'the parent batch')}</span></div>${madeLine}${ccyLine}`;
  }
  if (perKg == null) {
    // No formula is not "no ingredient prices" (35m): say whether it's in Trash.
    if (!o.formula) {
      const rec = ((typeof db !== 'undefined' && db && db[o.kind === 'batch' ? 'batches' : 'samples']) || []).find(x => x && x.id === o.id);
      const fid = rec && rec.formulationId;
      // A sample taken from a material lot has no formula: it costs what the lot costs (replacement-lot sim, 21 Nov).
      const lot = rec && rec.lotId ? ((db.lots || []).find(l => l && l.id === rec.lotId)) : null;
      if (lot) {
        const uc = parseFloat(lot.unitCost), q = parseFloat(o.qty), lc = lot.unitCostCcy || 'USD';
        const own = (isFinite(uc) && isFinite(q) && (o.unit || '') === (lot.unit || '')) ? q * uc : null;
        const v = own == null ? null : (lc !== ccy && typeof convertCurrencySync === 'function') ? convertCurrencySync(own, lc, ccy) : own;
        if (v != null && isFinite(v)) return `<strong>${money(v)}</strong><span style="font-size:11px;color:var(--text-muted);margin-left:6px">${esc(String(o.qty))} ${esc(o.unit || '')} × ${typeof formatMoney === 'function' ? formatMoney(uc, lc) : uc}/${esc(lot.unit || '')} · lot <span translate="no">${esc(lot.lotNumber || lot.uid || '')}</span></span>${editBtn}`;
        return `<span style="color:var(--text-muted)">—</span> <span style="font-size:11px;color:var(--text-muted)">material sample, lot has no cost</span>${editBtn}`;
      }
      const why = !fid ? 'no formula' : (typeof flTrashEntryFor === 'function' && flTrashEntryFor('formulation', fid)) ? 'formula is in Trash' : 'formula deleted';
      return `<span style="color:var(--text-muted)">—</span> <span style="font-size:11px;color:var(--text-muted)">${why}</span>${editBtn}`;
    }
    return `<span style="color:var(--text-muted)">—</span> <span style="font-size:11px;color:var(--text-muted)">no ingredient prices</span>${editBtn}`;
  }
  if (!convertible) {
    // Light, actionable warning: mass↔volume just needs a density (fixable);
    // count/"each" units genuinely can't be priced by mass.
    const why = (typeof unitConvertibility === 'function') ? unitConvertibility(o.unit, 'kg', o.formula) : 'incompatible';
    const msg = (why === 'needs-density')
      ? `⚠ add a density to the formula to price ${esc(o.unit || 'this unit')} by mass`
      : `can't convert ${esc(o.unit || 'this unit')} to mass`;
    const col = (why === 'needs-density') ? 'var(--dk-amber-fg, #b45309)' : 'var(--text-muted)';
    return `<span style="color:var(--text-muted)">—</span> <span style="font-size:11px;color:${col}">${msg}</span>${editBtn}`;
  }
  // Its own line under the total (Jun, 5 Dec: the breakdown wrapped beside it, splitting a part's name around Override).
  const breakdown = `<div class="fl-cost-breakdown" style="font-size:11px;color:var(--text-muted);margin-top:2px">${esc(String(o.qty))} ${esc(o.unit || '')} × ${money(perKg)}/kg${counted > 0 ? ` + ${esc(flCountedPartsText(cost, pieces, counted, money) || money(counted) + ' counted parts')}` : ''}${_gu ? ` + ${money(_gu)} purity gross-up` : ''}</div>`;
  return `<strong>${money(computed)}</strong>${editBtn}${breakdown}${madeLine}${ccyLine}`;
}

function openCostOverrideModal(kind, id) {
  const ent = (kind === 'sample' ? db.samples : db.batches).find(x => x.id === id);
  if (!ent) return;
  const qty = (kind === 'sample') ? ent.quantity : ent.targetQuantity;
  const formula = db.formulations.find(f => f.id === ent.formulationId);
  const { computed, ccy } = quantityCost(qty, ent.unit, formula);
  // Prefill the input in the CURRENT display currency, converting a value
  // that was stored in a different currency, so editing is always in `ccy`.
  let cur = '';
  if (ent.costOverride != null && ent.costOverride !== '' && isFinite(parseFloat(ent.costOverride))) {
    const stored = parseFloat(ent.costOverride);
    const sCcy = ent.costOverrideCcy || ccy;
    cur = (sCcy !== ccy && typeof convertCurrencySync === 'function')
      ? +convertCurrencySync(stored, sCcy, ccy).toPrecision(6) : stored;
  }
  const curNote = (ent.costOverrideNote != null) ? ent.costOverrideNote : '';
  const compStr = (computed != null) ? formatMoney(computed, ccy) : '—';
  const body = `
    <p style="font-size:13px;color:var(--text-muted);margin-bottom:12px;line-height:1.5">
      Computed cost is <strong>${compStr}</strong>. Enter a manual override to record the actual cost — it'll be flagged on the detail page whenever it diverges from the live computed value.
    </p>
    <label style="font-size:12px;font-weight:600;display:block;margin-bottom:4px">Override (${esc(ccy)})</label>
    <input id="cost-ov-input" type="number" step="any" value="${esc(String(cur))}" placeholder="${computed != null ? (+computed).toPrecision(4) : ''}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" autofocus />
    <label style="font-size:12px;font-weight:600;display:block;margin:12px 0 4px">Reason <span style="font-weight:400;color:var(--text-muted)">(optional)</span></label>
    <input id="cost-ov-note" type="text" value="${esc(String(curNote))}" placeholder="e.g. actual lot price incl. freight &amp; MOQ" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
    <p style="font-size:11.5px;color:var(--text-muted);margin-top:8px">Leave the override blank and save to clear it (and its reason) and fall back to the computed cost.</p>`;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.cost.dialog.modal.4a2e3dbbb7", { defaultValue: "{{p0}} cost override", p0: kind === 'sample' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.cost.dialog.modal.b4fb6ef1bc", { defaultValue: "Sample" }) : ('Sample')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.cost.dialog.modal.329dde0f51", { defaultValue: "Batch" }) : ('Batch')) }) : (`${kind === 'sample' ? 'Sample' : 'Batch'} cost override`)), body, () => _saveCostOverride(kind, id));
}

function _saveCostOverride(kind, id) {
  const ent = (kind === 'sample' ? db.samples : db.batches).find(x => x.id === id);
  if (!ent) return;
  const el = document.getElementById('cost-ov-input');
  const noteEl = document.getElementById('cost-ov-note');
  const raw = el ? String(el.value).trim() : '';
  const note = noteEl ? String(noteEl.value).trim() : '';
  // The modal entered the value in the current display currency — stamp it so
  // the override survives a later display-currency change.
  const qty = (kind === 'sample') ? ent.quantity : ent.targetQuantity;
  const formula = db.formulations.find(f => f.id === ent.formulationId);
  const ccy = quantityCost(qty, ent.unit, formula).ccy;
  if (raw === '' || !isFinite(parseFloat(raw))) {
    delete ent.costOverride;
    delete ent.costOverrideNote;   // clearing the override clears its reason
    delete ent.costOverrideCcy;
  } else {
    ent.costOverride = parseFloat(raw);
    ent.costOverrideCcy = ccy;
    if (note) ent.costOverrideNote = note; else delete ent.costOverrideNote;
  }
  ent.updatedAt = (typeof now === 'function') ? now() : new Date().toISOString();
  saveDB();
  if (typeof _proHook === 'function') _proHook(kind, 'update', ent);   // kind = 'sample' | 'batch'
  if (kind === 'sample' && typeof renderSampleDetail === 'function') renderSampleDetail(id);
  else if (kind === 'batch' && typeof renderBatchDetail === 'function') renderBatchDetail(id);
}
