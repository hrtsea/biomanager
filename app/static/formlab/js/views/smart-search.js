var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// SMART SEARCH — generic predicate engine
// ============================================================
// Powers the structured search box on Ingredients, Formulations,
// Batches, and Test Reports. One small language, four view
// builders that project each entity onto a flat case-insensitive
// property map the predicate runs against.
//
// Language:
//   <field> <op> <value>            where op ∈ > < >= <= == !=
//   <field> contains <value>        case-insensitive substring
//   <pred> AND <pred>
//   <pred> OR  <pred>
//   NOT <pred>
//   ( <pred> )
//
// Operators: > < >= <= == != AND OR NOT contains (case-insensitive)
// Field refs: case-insensitive (proxy view), bare-word RHS auto-
//             quotes so `class == Pigment` works like `class == 'Pigment'`.

// Heuristic detector — does this input look like a structured
// predicate or like a plain substring search? Triggers on any
// comparison operator, boolean glue, the `contains` keyword, or a
// membership test (`<field> in [a, b, …]`).
function _smartIsQuery(q) {
  if (!q) return false;
  return /(\s+AND\s+|\s+OR\s+|\bNOT\s+|\bcontains\b|\bin\s*\[|[><]=?|==|!=)/i.test(q);
}

// Compile a smart-query string to a predicate function: (view) → boolean.
// Throws Error with a user-visible message on parse failure. Returns
// null for empty input. Caller wraps a per-entity view object via
// `_smartProxy` so field lookups are case-insensitive.
// Pass 0: tolerate human/AI decorations, so "cost < $2/kg" (what people — and
// the AI assistant echoing them — actually type) parses like "cost < 2".
// Narrow rewrites, applied BEFORE the whitelist so currency symbols never
// trip it:
//   • money-ish FIELD spellings ("$/kg", "price", "cost/kg", bare "$") →
//     the real field `cost` — only when directly followed by a comparison
//     operator, so values/other fields are never touched
//   • currency prefix directly before a number:  $2 / €1.50 → 2 / 1.50
//   • slash-unit suffix after a number, for known unit words only
//     (2/kg → 2) — keeps a hypothetical division-by-field untouched
//   • % suffix after a number at a token boundary (40% → 40)
// Deliberately NOT stripped: bare-word suffixes like "2B" (ordinal scales
// — pencil hardness etc. — are legitimate values).
// Shared by compileSmartQuery (parse) and analyzeSmartQuery (unknown-field
// hints), so the hint banner never flags a token the compiler rewrites away.
function _smartNormalizeQuery(q) {
  return String(q || '')
    .replace(/(?:\$\s*\/\s*kg|\bcost\s*\/\s*kg|\bprice(?:\s*\/\s*kg)?|\$)\s*(?=>=|<=|==|!=|>|<)/gi, 'cost ')
    .replace(/[$€£¥]\s*(?=-?\d)/g, '')
    .replace(/(-?\d+(?:\.\d+)?)\s*\/\s*(?:kg|g|mg|lb|lbs|l|ml|gal|oz|kilo|liter|litre)\b/gi, '$1')
    .replace(/(-?\d+(?:\.\d+)?)\s*%(?=\s|$|\))/g, '$1');
}

function compileSmartQuery(query) {
  let q = String(query || '').trim();
  if (!q) return null;

  q = _smartNormalizeQuery(q);

  // Whitelist: keeps Function-body abuse out (no `;`, no assignment,
  // no template literals). Permissive enough for the language.
  if (!/^[a-zA-Z0-9_\[\]\.\s+\-*/(),<>=!&|?:%'"]+$/.test(q)) {
    throw new Error(flMsg('ui.ss.disallowed_chars', null, "Query contains disallowed characters"));
  }
  let src = q;

  // Pass 1: `<field> contains <value>` → __ihasSub helper call.
  // Has to run BEFORE the comparison rewriter so the `contains`
  // keyword isn't mistaken for a field name followed by an op.
  //
  // An UNQUOTED value may be several words (`instrument contains pH Meter`).
  // Most real values people search for are multi-word — instrument names above
  // all — and matching only the first word used to leave the rest dangling in
  // the rewritten source, which threw a SyntaxError and silently degraded to
  // "no filter", i.e. every row matched. A bare phrase therefore runs to the
  // next boolean keyword or the end of the clause. Anything containing
  // parentheses or other punctuation still needs quoting.
  src = src.replace(
    /(\b[A-Za-z_][A-Za-z0-9_]*\b|\['[^']+'\]|\["[^"]+"\])\s+contains\s+('[^']*'|"[^"]*"|[A-Za-z_][A-Za-z0-9_]*(?:\s+(?!(?:AND|OR|NOT)\b)[A-Za-z0-9_][A-Za-z0-9_.\-\/]*)*)/gi,
    (_m, lhs, rhs) => {
      const field = lhs.startsWith('[') ? lhs.slice(2, -2) : lhs;
      const value = /^['"]/.test(rhs) ? rhs.slice(1, -1) : rhs.trim();
      return `__ihasSub(ing,${JSON.stringify(field)},${JSON.stringify(value)})`;
    }
  );

  // Pass 1b: `<field> in [a, b, 'c']` → __inList membership test. Runs
  // BEFORE the boolean + comparison rewriters so the list's commas and
  // bare words aren't mistaken for operators. Items may be quoted strings
  // or bare words/UIDs; matched case-insensitively (exact, trimmed). This
  // is what makes `uid in [ING-010, ING-013]` select a specific set.
  src = src.replace(
    /(\b[A-Za-z_][A-Za-z0-9_]*\b|\['[^']+'\]|\["[^"]+"\])\s+in\s*\[([^\]]*)\]/gi,
    (_m, lhs, listRaw) => {
      const field = lhs.startsWith('[') ? lhs.slice(2, -2) : lhs;
      const items = [];
      const itemRe = /'([^']*)'|"([^"]*)"|([^,\s][^,]*?)(?=\s*,|\s*$)/g;
      let im;
      while ((im = itemRe.exec(listRaw)) !== null) {
        const val = im[1] != null ? im[1] : (im[2] != null ? im[2] : (im[3] || '').trim());
        if (val !== '') items.push(val);
      }
      return `__inList(ing,${JSON.stringify(field)},${JSON.stringify(items)})`;
    }
  );

  // Pass 2: boolean keywords. NOT-before-comparison gets parenthesised
  // explicitly so `NOT class == 'Solvent'` doesn't decay into
  // `(!class) == 'Solvent'` via JS operator precedence.
  src = src.replace(
    /\bNOT\s+(\b[A-Za-z_][A-Za-z0-9_]*\b\s*(?:>=|<=|==|!=|>|<)\s*(?:'[^']*'|"[^"]*"|\d{4}-\d{2}-\d{2}\b|-?\d+(?:\.\d+)?|\b[A-Za-z_][A-Za-z0-9_]*\b))/gi,
    '!($1)'
  );
  src = src.replace(/\bNOT\s+\(/gi, '!(');
  src = src.replace(/\bAND\b/gi, '&&');
  src = src.replace(/\bOR\b/gi,  '||');
  src = src.replace(/\bNOT\b/gi, '!');

  // Pass 3: comparison operators. Rewrite `<field> <op> <value>`
  // so the LHS becomes `ing['<field>']` (proxy handles
  // case-insensitivity) and bare-word RHS auto-quotes.
  src = src.replace(
    // An unquoted ISO date (2026-12-16) is ONE value, a string: it was read as the number 2026 with "-12-16" left
    // over as arithmetic, so `added == 2026-12-16` was always truthy and matched every row (Jun, 17 Dec, the AI's
    // "what did I add today"). As text, ISO dates compare in date order through __rel and __eq.
    /\b([A-Za-z_][A-Za-z0-9_]*)\s*(>=|<=|==|!=|>|<)\s*('[^']*'|"[^"]*"|\d{4}-\d{2}-\d{2}\b|-?\d+(?:\.\d+)?|\b[A-Za-z_][A-Za-z0-9_]*\b)/g,
    (m, lhs, op, rhs) => {
      if (/^(true|false|null|undefined|ing|__ihasSub)$/.test(lhs)) return m;
      const rhsIsNumber = /^-?\d+(?:\.\d+)?$/.test(rhs);
      const rhsIsBoolNull = !/^['"]/.test(rhs) && /^(true|false|null)$/i.test(rhs);
      let rhsFinal = rhs;
      if (!/^['"]/.test(rhs) && !rhsIsNumber) {
        rhsFinal = rhsIsBoolNull ? rhs.toLowerCase() : JSON.stringify(rhs);
      }
      const lhsExpr = `ing[${JSON.stringify(lhs)}]`;
      // Relational comparison against a number: coerce the field numerically so a
      // missing / blank / non-numeric value becomes NaN (never matches) instead of
      // null coercing to 0 — which made `purity < 90` (or `mw < 10`) wrongly match
      // every ingredient that has no value for that field.
      if (rhsIsNumber && (op === '>' || op === '<' || op === '>=' || op === '<=')) {
        return `__num(${lhsExpr})${op}${rhsFinal}`;
      }
      // Relational against a word on a ranked field (13p): `Pencil_hardness >= HB`
      // compares positions on the field's scale, not the letters ("2H" >= "HB"
      // was false as text). Other fields keep the plain string comparison.
      if (!rhsIsBoolNull && (op === '>' || op === '<' || op === '>=' || op === '<=')) {
        return `__rel(ing,${JSON.stringify(lhs)},${JSON.stringify(op)},${rhsFinal})`;
      }
      // Equality / inequality on a value: forgiving match via __eq —
      // case-insensitive + whitespace-trimmed, with a numeric fast-path — so
      // `status == approved` matches a stored "Approved" (or "Approved ") and
      // `version == 2` matches 2 / "2" / "2.0". This makes == / != consistent with
      // `in [...]` and `contains`, which already case-fold + trim; a too-strict ==
      // silently returned zero rows (the classic "why does my filter show nothing"
      // footgun). Boolean / null literals keep a RAW == so `retired == true` and
      // `x == null` stay identity checks, not "true"/"null" string compares.
      if ((op === '==' || op === '!=') && !rhsIsBoolNull) {
        return `${op === '!=' ? '!' : ''}__eq(${lhsExpr},${rhsFinal})`;
      }
      return `${lhsExpr}${op}${rhsFinal}`;
    }
  );

  // Final defense — sandbox escape blocker.
  //
  // The character whitelist (line 39) keeps backticks, curlies, semicolons
  // out, but the rewritten source still gets handed to `new Function`. JS
  // syntax allows reaching the Function constructor via any value's prototype
  // chain, e.g.:
  //   Function('alert(1)')()
  //   (1).constructor.constructor('alert(1)')()
  //   ing.constructor.constructor('alert(1)')()
  // All three pass the character whitelist because every char is in the
  // allowed set — and all three execute arbitrary code in the TTLab
  // origin. P1 caught 2026-05-31 by the smart-search stress test (S7).
  //
  // Defense: after all rewrite passes, every surviving identifier in the
  // source should be one of the small whitelist below. Any other identifier
  // (Function, constructor, eval, window, document, ...) is rejected.
  // Strings/numbers are NOT identifiers — they're literals — so user values
  // like `name == "Function"` still work fine.
  const SAFE_IDENTS = new Set([
    'ing', '__ihasSub', '__inList', '__num', '__eq', '__rel',
    'true', 'false', 'null', 'undefined',
  ]);
  // Strip string literals BEFORE scanning for identifiers. After all
  // rewrites the field name lives inside an `ing["..."]` string
  // literal — those characters are data, not code, and aren't reachable
  // by the runtime. Without stripping, every query like `name == 'X'`
  // would falsely trip on the identifier `name` (which is actually
  // just text inside a string).
  const srcNoStrings = src.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
  const idents = (srcNoStrings.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) || []);
  for (const id of idents) {
    if (!SAFE_IDENTS.has(id)) {
      throw new Error(flMsg('ui.ss.disallowed_ident', { p0: id }, "Query references a disallowed identifier: \"{{p0}}\""));
    }
  }

  let fn;
  try {
    // js/safe-expr.js: parsed and run here, never handed to the JS engine.
    fn = flSafeExpr(src, ['ing', '__ihasSub', '__inList', '__num', '__eq', '__rel']);
  } catch (e) {
    throw new Error(flMsg('ui.pt.err_parse_pre', null, "Parse error:") + ' ' + e.message);
  }
  return (view) => {
    const ihasSub = (ingObj, field, value) => {
      const v = ingObj[field];
      return String(v == null ? '' : v).toLowerCase().includes(String(value).toLowerCase());
    };
    const inList = (ingObj, field, items) => {
      const s = String(ingObj[field] == null ? '' : ingObj[field]).toLowerCase().trim();
      return (items || []).some(it => String(it).toLowerCase().trim() === s);
    };
    // Numeric coercion for relational comparisons: non-numbers → NaN, so a
    // missing field never satisfies `< / <= / > / >=` (instead of null→0).
    const num = (x) => (typeof x === 'number' ? x : (x == null || x === '' ? NaN : Number(x)));
    // Forgiving equality for == / != (see the Pass-3 rewriter). A missing field
    // never equals a concrete value. If either side is a number, compare
    // numerically when BOTH coerce cleanly (so "2" / "2.0" / 2 all match), else
    // fall through to a case-insensitive, trimmed string compare. Deterministic
    // and pure — no locale, no Date, no randomness.
    const eq = (a, b) => {
      if (a == null) return false;
      if (typeof a === 'number' || typeof b === 'number') {
        const na = Number(a), nb = Number(b);
        if (!Number.isNaN(na) && !Number.isNaN(nb)) return na === nb;
      }
      return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
    };
    // Relational on a word: by position when the field carries a scale
    // (`<field>__scale`, set for ranked results), else as text (the old rule).
    const rel = (ingObj, field, op, b) => {
      const a = ingObj[field];
      if (a == null || a === '') return false;
      const sc = ingObj[field + '__scale'];
      let x = String(a), y = String(b);
      if (Array.isArray(sc)) {
        const up = sc.map(g => String(g).trim().toUpperCase());
        x = up.indexOf(x.trim().toUpperCase()); y = up.indexOf(y.trim().toUpperCase());
        if (x < 0 || y < 0) return false;
      }
      return op === '>' ? x > y : op === '<' ? x < y : op === '>=' ? x >= y : x <= y;
    };
    try { return !!fn(view, ihasSub, inList, num, eq, rel); } catch { return false; }
  };
}

// Wrap a plain object in a Proxy that does case-insensitive property
// reads. Exact-case wins first (zero overhead on canonical names),
// then falls back to a lowercase-keyed index built once per call.
// Object.keys / JSON.stringify still see the original-cased keys —
// only get/has are normalized.
function _smartProxy(obj) {
  const lowerIndex = {};
  Object.keys(obj).forEach(k => { lowerIndex[k.toLowerCase()] = k; });
  return new Proxy(obj, {
    get(target, prop) {
      if (typeof prop !== 'string') return target[prop];
      if (prop in target) return target[prop];
      const canon = lowerIndex[prop.toLowerCase()];
      return canon != null ? target[canon] : undefined;
    },
    has(target, prop) {
      if (typeof prop !== 'string') return prop in target;
      return (prop in target) || (prop.toLowerCase() in lowerIndex);
    },
  });
}

// Identifier aliases for human-readable parameter names. Lab labels
// like "Opacity (contrast ratio)" can't be referenced as bare
// identifiers in a query (spaces / parens kill the syntax). When
// either the prefix-before-parens OR the inside-the-parens is a
// valid JS identifier, we expose it as an alias so users can type
// `Opacity > 0.5` or `nv > 60` and have it resolve.
//   "Opacity (contrast ratio)" → ['Opacity']           (prefix)
//   "Non-Volatiles (NV)"       → ['NV']                (parens — dash kills prefix)
//   "Solids by Weight"         → []                    (multi-word, no parens)
//   "ViscosityMC1"             → ['ViscosityMC1']      (already an identifier)
function _smartIdentifierAliases(name) {
  const out = [];
  if (!name) return out;
  const s = String(name).trim();
  const m = s.match(/^([^(]+?)\s*\(([^)]+)\)\s*$/);
  if (m) {
    const prefix = m[1].trim();
    const inside = m[2].trim();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(prefix) && prefix !== s) out.push(prefix);
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(inside) && inside !== s) out.push(inside);
  } else if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) {
    // No-parens case — already a valid identifier so the full name
    // is itself queryable; nothing to alias.
  }
  return out;
}

// Sanitize a measurement/parameter name into a bare query identifier so
// it's referenceable in a predicate (spaces / symbols → underscores).
//   "Scrub resistance"        → "Scrub_resistance"
//   "Gloss @60°"              → "Gloss_60"
//   "Opacity (contrast ratio)"→ "Opacity_contrast_ratio"
function _smartParamAlias(name) {
  let s = String(name || '').trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!s) return '';
  if (/^[0-9]/.test(s)) s = '_' + s;
  return s;
}

// "Inverse selection": roll up an entity's TEST RESULT measurements into
// queryable numeric fields on its smart-query view, so a list search can
// filter formulas / samples / batches BY their results — e.g.
// `Opacity_max >= 0.97 AND Viscosity >= 95 AND Viscosity <= 110`.
// For each parameter we expose:
//   <param>        → latest reading (primary)
//   <param>_mean   → average across runs
//   <param>_min/_max → range (lets you express "ANY/ALL runs cross X")
//   <param>_n      → number of numeric readings
// Each is exposed under the raw name (if a bare identifier), any
// paren/prefix alias, and a sanitized identifier. Time-series and
// distribution measurements reduce to a scalar via _perfTrendScalar.
// _resultArms / _resultCondKey — the rule this uses for a parameter's value —
// live in js/utils.js, shared with Find by Results and the AI context.
// The fields for a parameter's OTHER run conditions (13n): with two or more
// arms, each conditioned arm is also its own field — `pH_40_C`, from the arm's
// tag ("40 °C", flCondTags) — so `pH_40_C > 5` reaches the accelerated arm
// while a bare `pH` stays the primary one. → [{ arm, tag }]
function _smartArmTags(arms) {
  if (!Array.isArray(arms) || arms.length < 2) return [];
  const labels = arms.map(a => a.cond ? flCondKeyLabel(a.cond) : '');
  const tags = (typeof flCondTags === 'function') ? flCondTags(labels) : labels;
  // "40 °C" → "40_C" (the alias helper's leading _ for a digit is not needed mid-name).
  return arms.map((arm, i) => ({ arm, tag: _smartParamAlias(tags[i]).replace(/^_+/, '') })).filter((x, i) => arms[i].cond && x.tag);
}

// name → { label, rank, scale } for each ranked scale / text result: the
// primary arm (no run condition first, else the most test dates, else the most
// recent) at its latest date.
function _smartGradedLatest(tests) {
  const by = new Map();
  (tests || []).forEach(t => {
    const day = t.testDate ? String(t.testDate).slice(0, 10) : (t.createdAt ? flLocalDay(t.createdAt) : '');
    (t.measurements || []).forEach(m => {
      const name = String((m && m.parameter) || '').trim();
      const type = (typeof flMeasType === 'function') ? flMeasType(m) : '';
      const label = String(m && m.value != null ? m.value : '').trim();
      if (!name || !label || (type !== 'ordinal' && type !== 'categorical')) return;
      const cond = typeof flReadingCondKey === 'function' ? flReadingCondKey(m, t) : '';
      if (!by.has(name)) by.set(name, new Map());
      const arms = by.get(name);
      if (!arms.has(cond)) arms.set(cond, { cond, days: new Map() });
      const a = arms.get(cond);
      if (!a.days.has(day)) a.days.set(day, []);
      const r = (type === 'ordinal' && typeof flMeasNum === 'function') ? flMeasNum(m, { ordinal: 'rank' }).value : NaN;
      a.days.get(day).push({ label, rank: Number.isFinite(r) ? r : null, scale: type === 'ordinal' && Array.isArray(m.scale) ? m.scale : null,
        pf: (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '' });
    });
  });
  const out = new Map();
  by.forEach((arms, name) => {
    const list = [...arms.values()].map(a => Object.assign(a, { n: a.days.size, last: [...a.days.keys()].sort().pop() }));
    list.sort((x, y) => ((x.cond ? 1 : 0) - (y.cond ? 1 : 0)) || (y.n - x.n) || String(y.last).localeCompare(String(x.last)) || x.cond.localeCompare(y.cond));
    const rs = list[0].days.get(list[0].last);
    let pick;
    const ranked = rs.filter(r => r.rank != null).sort((a, b) => a.rank - b.rank);
    if (ranked.length) pick = ranked[Math.floor((ranked.length - 1) / 2)];
    else {
      const k = r => r.label.toLowerCase(); const cnt = new Map(); rs.forEach(r => cnt.set(k(r), (cnt.get(k(r)) || 0) + 1));
      const top = Math.max(...cnt.values()); const tied = rs.filter(r => cnt.get(k(r)) === top);
      pick = tied.find(r => r.pf === 'fail') || tied[0];
    }
    out.set(name, { label: pick.label, rank: pick.rank, scale: (rs.find(r => r.scale) || {}).scale || null });
  });
  return out;
}

function _smartExposeTestParams(out, tests) {
  if (!Array.isArray(tests) || !tests.length) return;
  const condLatest = new Map();   // condKey -> { value, date } — latest wins
  tests.forEach(t => {
    const date = t.testDate
      ? new Date(t.testDate + (t.testTime ? 'T' + t.testTime : '')).getTime()
      : (Date.parse(t.createdAt) || 0);
    (t.measurements || []).forEach(m => {
      // Captured run conditions (categorical or numeric) — collected for EVERY
      // measurement, so `heat == second` and `heating_rate > 5` are queryable.
      if (m.conditions && typeof m.conditions === 'object') {
        Object.entries(m.conditions).forEach(([k, val]) => {
          if (val == null || val === '') return;
          const prev = condLatest.get(k);
          if (!prev || date >= prev.date) {
            const value = /^-?\d+(\.\d+)?$/.test(String(val)) ? parseFloat(val) : String(val);
            condLatest.set(k, { value, date });
          }
        });
      }
    });
  });
  // Parameters: the PRIMARY arm, by the date rule (see _resultArms). `pH` is
  // its latest date's mean; _mean/_min/_max run over its date means and _n
  // counts its DATES. A condition scope in Find by Results narrows the readings
  // before this runs, so the arm it leaves is the one these describe.
  _resultArms(tests).forEach((arms, name) => {
    const a = arms[0];
    const aliases = new Set();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) aliases.add(name);
    _smartIdentifierAliases(name).forEach(x => aliases.add(x));
    const sani = _smartParamAlias(name); if (sani) aliases.add(sani);
    const put = (x, arm) => {
      if (out[x]          === undefined) out[x] = arm.latest;
      if (out[x + '_mean'] === undefined) out[x + '_mean'] = arm.mean;
      if (out[x + '_min']  === undefined) out[x + '_min'] = arm.min;
      if (out[x + '_max']  === undefined) out[x + '_max'] = arm.max;
      if (out[x + '_n']    === undefined) out[x + '_n'] = arm.n;
    };
    aliases.forEach(x => put(x, a));
    _smartArmTags(arms).forEach(({ arm, tag }) => aliases.forEach(x => put(x + '_' + tag, arm)));
  });
  // Ranked scales and text results (13p): the field holds the primary arm's
  // latest grade / text — several readings on that date → the lower-median
  // grade / the most frequent text (a tie to a failing one) — a ranked field
  // also its scale (so `>= HB` compares positions) and `<name>_rank`. They had
  // no value at all, so `Appearance == clear` matched nothing and
  // `Appearance != cloudy` matched the cloudy ones too.
  _smartGradedLatest(tests).forEach((g, name) => {
    const aliases = new Set();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) aliases.add(name);
    _smartIdentifierAliases(name).forEach(x => aliases.add(x));
    const sani = _smartParamAlias(name); if (sani) aliases.add(sani);
    aliases.forEach(x => {
      if (out[x] !== undefined) return;
      out[x] = g.label;
      if (g.scale) { out[x + '__scale'] = g.scale; if (g.rank != null) out[x + '_rank'] = g.rank; }
    });
  });
  // Expose run conditions: one field per condition key (heat == second,
  // heating_rate > 5) + a catch-all `conditions` string (conditions contains
  // second). Never overwrite an existing field, so a real parameter of the same
  // name keeps precedence.
  const condBits = [];
  condLatest.forEach((info, k) => {
    condBits.push(k + '=' + info.value);
    const alias = (typeof _smartParamAlias === 'function' && _smartParamAlias(k)) || (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : null);
    if (alias && out[alias] === undefined) out[alias] = info.value;
  });
  if (condBits.length && out.conditions === undefined) out.conditions = condBits.join(' ');
}

// The query FIELD NAMES that _smartExposeTestParams would expose for a set of
// tests — base name + identifier/sanitized aliases, each also with the
// _mean/_min/_max/_n aggregate suffixes. The formula/sample/batch vocabs call
// this so the "unknown field" analyzer never flags a test-parameter query that
// actually resolves. MUST stay in lock-step with the alias logic above.
function _smartTestParamNames(tests) {
  const names = new Set();
  if (!Array.isArray(tests)) return names;
  const params = new Set();
  tests.forEach(t => (t.measurements || []).forEach(m => {
    const nm = ((m && m.parameter) || '').trim();
    if (nm) params.add(nm);
  }));
  const SFX = ['', '_mean', '_min', '_max', '_n'];
  const armsByName = (typeof _resultArms === 'function') ? _resultArms(tests) : null;
  const rankedNames = new Set();
  tests.forEach(t => (t.measurements || []).forEach(m => { if (m && Array.isArray(m.scale) && m.scale.length && (typeof flMeasType !== 'function' || flMeasType(m) === 'ordinal')) rankedNames.add(String(m.parameter || '').trim()); }));
  params.forEach(nm => {
    const aliases = new Set();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(nm)) aliases.add(nm);
    _smartIdentifierAliases(nm).forEach(a => aliases.add(a));
    const sani = _smartParamAlias(nm); if (sani) aliases.add(sani);
    aliases.forEach(a => SFX.forEach(sfx => names.add(a + sfx)));
    // A ranked result's position field (Pencil_hardness_rank).
    if (rankedNames.has(nm)) aliases.forEach(a => names.add(a + '_rank'));
    // Run-condition arm fields (pH_40_C), as _smartExposeTestParams adds them.
    if (armsByName) _smartArmTags(armsByName.get(nm)).forEach(({ tag }) => aliases.forEach(a => SFX.forEach(sfx => names.add(a + '_' + tag + sfx))));
  });
  // Run-condition fields are queryable too (heat == second; conditions contains …).
  tests.forEach(t => (t.measurements || []).forEach(m => {
    if (m && m.conditions && typeof m.conditions === 'object') {
      Object.keys(m.conditions).forEach(k => {
        const alias = (typeof _smartParamAlias === 'function' && _smartParamAlias(k)) || (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : null);
        if (alias) names.add(alias);
      });
    }
  }));
  names.add('conditions');
  return names;
}

// ---- View builders -----------------------------------------------
// Each view exposes the entity's standard fields plus any computed
// extras (custom fields, theoretical parameters, etc.) so the
// predicate language can reach into them with `<field> > value` shape.

// ---- Attention states as search fields (Jun, 30 Nov: "check for other misalignment because of missing filters ... make
// sure AI search is consistent") ----
// What the Dashboard's Needs Attention and the record pages mark, findable by the same rule: smart search here, and
// the AI assistant's find_records / stats (js/ai-tools.js) over it. Each reuses the function the app's own mark uses.
//   test:        review (none | sent | approved | returned), incomplete, nearLimit, nearLimitParams
//   formulation: review
//   sample:      overdue (In Testing, no report or activity for 30+ days), daysSinceActivity
//   ingredient:  lowStock, docsExpiring (documents expired or due within 30 days), regStale
//   batch:       owesStock (started without taking its stock)
//   equipment:   inDoubtReports, inDoubtBatches (in a failed / out-of-tolerance calibration's window)
function _smartStateFields(kind, r) {
  const out = {};
  if (!r) return out;
  const tryIt = (fn) => { try { fn(); } catch (_) {} };
  const rv = (rec) => (typeof flReviewState === 'function' ? (flReviewState(rec) || 'none') : 'none');
  if (kind === 'test') {
    tryIt(() => { out.review = rv(r); });
    tryIt(() => { if (typeof _resolveCompleteness === 'function' && r.templateId) { const c = _resolveCompleteness(r, r.templateId); out.incomplete = (c.missingRequired.length + c.underReplicated.length) > 0; } else out.incomplete = false; });
    tryIt(() => {
      const near = typeof measNearEdge === 'function' ? (r.measurements || []).filter(m => m && measNearEdge(m, r.templateId)).map(m => m.parameter) : [];
      out.nearLimit = near.length > 0; out.nearLimitParams = near.join(', ');
    });
  } else if (kind === 'formulation') {
    tryIt(() => { out.review = rv(r); });
    // The panel its batches are released on (the CoA's required results), by name.
    tryIt(() => { const t = r.releasePanelId ? (db.templates || []).find(x => x && x.id === r.releasePanelId) : null; out.releasePanel = t ? (t.name || t.uid || '') : ''; });
    // The Dashboard's "readings out of spec / near a spec limit": each parameter's LATEST reading on this formula
    // (_formulationTestSummary alerts); exploration formulas (DOE / screening) are held back there, so say which.
    tryIt(() => { out.exploration = typeof flIsExplorationFormula === 'function' ? !!flIsExplorationFormula(r.id) : false; });
    tryIt(() => {
      const sm = typeof _formulationTestSummary === 'function' ? _formulationTestSummary(r.id) : null;
      const al = (sm && (sm.alerts || sm.highlights)) || [];
      const pick = (k) => [...new Set(al.filter(h => k === 'fail' ? (h.kind === 'fail' || (h.kind == null && h.severity === 'high')) : h.kind === k).map(h => h.param).filter(Boolean))];
      const f = pick('fail'), n = pick('near');
      out.outOfSpec = f.length > 0; out.outOfSpecParams = f.join(', ');
      out.nearLimit = n.length > 0; out.nearLimitParams = n.join(', ');
    });
    // Stability studies at risk (out of spec, or projected short of the target shelf life): the Dashboard's rule.
    tryIt(() => {
      // One entry per parameter × storage condition, as the Dashboard counts them ("Niacinamide assay @ Storage 40 °C …").
      const w = _smartStabWatch().filter(x => x.fid === r.id).map(x => x.cond ? `${x.param} @ ${x.cond}` : x.param);
      out.stabilityAtRisk = w.length > 0; out.stabilityAtRiskParams = w.join(', ');
    });
  } else if (kind === 'sample') {
    tryIt(() => {
      const ds = (db.testResults || []).filter(t => t && t.sampleId === r.id).map(t => Date.parse(t.testDate || t.createdAt || '')).filter(Number.isFinite);
      const last = ds.length ? Math.max(...ds) : Date.parse(r.createdAt || '');
      const days = Number.isFinite(last) && last <= Date.now() ? Math.round((Date.now() - last) / 86400000) : null;
      out.daysSinceActivity = days;
      out.overdue = r.status === 'In Testing' && days != null && days >= 30;   // the Dashboard's "overdue for testing"
    });
  } else if (kind === 'ingredient') {
    tryIt(() => { out.lowStock = typeof _isLowStock === 'function' ? !!_isLowStock(r) : false; });
    tryIt(() => { out.docsExpiring = typeof docExpiryStatus === 'function' ? (r.documents || []).filter(d => { const st = docExpiryStatus(d).status; return st === 'expired' || st === 'soon'; }).length : 0; });
    tryIt(() => { out.regStale = typeof regIsStale === 'function' ? (r.regulatory || []).some(x => x && x.status && regIsStale(x.checkedDate, Date.now())) : false; });
    tryIt(() => { out.trialSources = typeof ingSources === 'function' ? ingSources(r).filter(x => x && x.status === 'trial').length : 0; });
  } else if (kind === 'batch') {
    tryIt(() => { out.owesStock = typeof batchOwesStock === 'function' ? !!batchOwesStock(r) : false; });
    // Stock left (the Dashboard counts held batches with stock left: `onHold == true AND stockLeft > 0`).
    tryIt(() => { out.stockLeft = typeof _batchStockSummary === 'function' ? (Number(_batchStockSummary(r).remaining) || 0) : null; });
  } else if (kind === 'equipment') {
    tryIt(() => { const su = (typeof eqCalSuspect === 'function' && typeof _eqUsageTests === 'function') ? eqCalSuspect(r, _eqUsageTests(r)) : null; out.inDoubtReports = su ? su.tests.length : 0; out.inDoubtBatches = su ? su.batches.length : 0; });
  }
  return out;
}
const _SMART_STATE_VOCAB = {
  test: ['review', 'incomplete', 'nearLimit', 'nearLimitParams'],
  formulation: ['review', 'releasePanel', 'exploration', 'outOfSpec', 'outOfSpecParams', 'nearLimit', 'nearLimitParams', 'stabilityAtRisk', 'stabilityAtRiskParams'],
  sample: ['overdue', 'daysSinceActivity'], ingredient: ['lowStock', 'docsExpiring', 'regStale', 'trialSources'],
  batch: ['owesStock', 'stockLeft'], equipment: ['inDoubtReports', 'inDoubtBatches'],
};
// The stability watch, scanned once per few seconds (one scan covers every formula).
let _smartStabMemo = null;
function _smartStabWatch() {
  if (_smartStabMemo && Date.now() - _smartStabMemo.at < 3000) return _smartStabMemo.rows;
  let rows = [];
  try { rows = typeof _stabWatchScan === 'function' ? _stabWatchScan().filter(w => w.kind === 'oos' || w.severity <= 1) : []; } catch (_) { rows = []; }
  _smartStabMemo = { at: Date.now(), rows };
  return rows;
}
// A view with more fields on top (case-insensitive like _smartProxy), for views built elsewhere (_tpIngredientView).
function _smartWithExtra(view, extra) {
  const lower = {}; Object.keys(extra).forEach(k => { lower[k.toLowerCase()] = k; });
  return new Proxy(view, {
    get(t, p) { if (typeof p === 'string' && lower[p.toLowerCase()] != null) return extra[lower[p.toLowerCase()]]; return t[p]; },
    has(t, p) { return (typeof p === 'string' && lower[p.toLowerCase()] != null) || (p in t); },
  });
}

function _smartIngredientView(ing) {
  // Delegate to the ƒx Params ingredient view — it already builds a
  // case-insensitive proxy with all standard + customField props.
  if (typeof _tpIngredientView === 'function') return _smartWithExtra(_tpIngredientView(ing), _smartStateFields('ingredient', ing));
  // Defensive fallback if ƒx Params isn't loaded — unlikely, kept
  // so this engine doesn't crash standalone.
  return _smartProxy({ ...ing, ..._smartStateFields('ingredient', ing) });
}

function _smartFormulationView(f) {
  if (!f) return _smartProxy({});
  const proj = db.projects.find(p => p.id === f.projectId);
  const samples = db.samples.filter(s => s.formulationId === f.id);
  const batches = db.batches.filter(b => b.formulationId === f.id);
  const out = {
    name:           f.name || '',
    uid:            f.uid || '',
    type:           f.type || '',
    status:         f.status || '',
    version:        f.version || '',
    description:    f.description || '',
    notes:          f.notes || '',
    projectName:    proj ? (proj.name || '') : '',
    project:        proj ? (proj.name || '') : '',   // alias: the column reads "Project"
    ingredientCount: (f.composition || []).filter(c => c.ingredientId).length,
    subFormulaCount: (f.composition || []).filter(c => c.formulationId).length,
    sampleCount:    samples.length,
    batchCount:     batches.length,
    // Aliases matching the plural column labels (samples > 0, batches > 1, ingredients >= 5).
    ingredients:    (f.composition || []).filter(c => c.ingredientId).length,
    subFormulas:    (f.composition || []).filter(c => c.formulationId).length,
    samples:        samples.length,
    batches:        batches.length,
    family:         f.family || '',
    application:    f.application || '',
    owner:          f.owner || '',
    regulatoryCategory: f.regulatoryCategory || '',
    // Target shelf life in months (`shelfLife >= 24`); the column reads "Shelf Life".
    shelfLife:      (f.shelfLifeMonths != null && f.shelfLifeMonths !== '' && isFinite(+f.shelfLifeMonths)) ? +f.shelfLifeMonths : null,
    shelfLifeMonths: (f.shelfLifeMonths != null && f.shelfLifeMonths !== '' && isFinite(+f.shelfLifeMonths)) ? +f.shelfLifeMonths : null,
  };
  // Stability verdict vs the target shelf life — `stability == short`,
  // `projectedShelfLife < 18`. Lazy getters: the scan only runs when a query
  // names these fields (records are never iterated by value).
  let _stabW;
  const _stabWatch = () => {
    if (_stabW === undefined) {
      // Projections are Pro: on Free both fields stay empty and are out of the vocabulary below.
      try { _stabW = (typeof _stabWatchScan === 'function' && !(typeof _stabSpcLocked === 'function' && _stabSpcLocked())) ? _stabWatchScan({ formulaId: f.id }).filter(w => w.kind === 'projected') : []; } catch (_) { _stabW = []; }
    }
    return _stabW;
  };
  Object.defineProperty(out, 'stability', { enumerable: true, get: () => { const w = _stabWatch().find(x => x.verdict); return w ? w.verdict : ''; } });
  Object.defineProperty(out, 'projectedShelfLife', { enumerable: true, get: () => { const v = _stabWatch().map(x => x.shelfLifeMonths).filter(Number.isFinite); return v.length ? +Math.min(...v).toFixed(1) : null; } });
  if (typeof computeFormulationCost === 'function') {
    const c = computeFormulationCost(f);
    if (c && c.perKg != null) out.cost = c.perKg;
  }
  // Predicted blend glass-transition (Fox) as the formula's `tg` field, so
  // `tg < -20` finds low-Tg (soft/tacky) formulas — mirrors ingredient `tg`.
  // The MEASURED Tg is separately queryable under its test-parameter name.
  if (typeof predictBlendTg === 'function') {
    const bt = predictBlendTg(f);
    if (bt && bt.tgC != null) out.tg = bt.tgC;
  }
  // Theoretical parameters: evaluate each and expose under its full
  // name AND any identifier aliases ("Non-Volatiles (NV)" → 'NV',
  // "Opacity (contrast ratio)" → 'Opacity'). So `nv > 60` works.
  if (Array.isArray(f.theoreticalParameters) && typeof _tpEvaluate === 'function') {
    const rows = _tpBuildRows(f.composition);
    f.theoreticalParameters.forEach(p => {
      let v;
      try { v = _tpEvaluate(p.formula, rows); } catch { v = null; }
      if (p.name) out[p.name] = v;
      _smartIdentifierAliases(p.name).forEach(a => { out[a] = v; });
    });
  }
  // Inverse selection: roll up test reports across this formula's samples.
  const _fSampleIds = new Set(samples.map(s => s.id));
  _smartExposeTestParams(out, db.testResults.filter(t => _fSampleIds.has(t.sampleId)));
  return _smartProxy(Object.assign(out, _smartStateFields('formulation', f)));
}

// Batch id → the raw lot ids it drew (consumption moves), rebuilt only when the movement log changes.
let _smartBatchLotIdx = { src: null, n: -1, map: new Map() };
function _smartBatchLotIndex() {
  const mv = (typeof db !== 'undefined' && Array.isArray(db.stockMovements)) ? db.stockMovements : [];
  if (_smartBatchLotIdx.src === mv && _smartBatchLotIdx.n === mv.length) return _smartBatchLotIdx.map;
  const map = new Map();
  mv.forEach(m => {
    if (!m || !m.lotId || !m.batchId || !(Number(m.delta) < 0)) return;
    const a = map.get(m.batchId) || []; if (!a.includes(m.lotId)) a.push(m.lotId); map.set(m.batchId, a);
  });
  _smartBatchLotIdx = { src: mv, n: mv.length, map };
  return map;
}
function _smartBatchView(b) {
  if (!b) return _smartProxy({});
  const f = db.formulations.find(x => x.id === b.formulationId);
  const proj = f ? db.projects.find(p => p.id === f.projectId) : null;
  const parent = b.parentBatchId ? db.batches.find(x => x.id === b.parentBatchId) : null;
  const samples = db.samples.filter(s => s.batchId === b.id);
  const sampleIds = new Set(samples.map(s => s.id));
  const tests = db.testResults.filter(t => sampleIds.has(t.sampleId));
  const out = {
    uid:             b.uid || '',
    status:          b.status || '',
    description:     b.description || '',
    preparedBy:      b.preparedBy || '',
    preparedDate:    b.preparedDate || '',
    equipmentUsed:   b.equipmentUsed || '',
    notes:           b.notes || '',
    process:         b.process || '',
    formulationName: f ? (f.name || '') : '',
    formula:         f ? (f.name || '') : '',   // alias: the column reads "Formula"
    projectName:     proj ? (proj.name || '') : '',
    project:         proj ? (proj.name || '') : '',   // alias: the column reads "Project"
    parentBatchUid:  parent ? (parent.uid || '') : '',
    parent:          parent ? (parent.uid || '') : '',   // alias for the parent batch
    isOrigin:        !b.parentBatchId,
    sampleCount:     samples.length,
    testCount:       tests.length,
    samples:         samples.length,   // alias: the column reads "Samples"
    tests:           tests.length,     // alias: the column reads "Tests"
    // The formula version it was made on, and whether that is still the latest (dogfood 11 Dec: after an ingredient
    // swap the AI advised stability runs on two in-progress batches made on the OLD composition).
    formulaVersion:  b.formulaVersionNumber ? 'v' + b.formulaVersionNumber : '',
    onLatestVersion: (() => { if (!b.formulaVersionNumber || !f) return ''; const n = (db.formulaVersions || []).reduce((m, v) => v && v.formulationId === f.id && v.versionNumber > m ? v.versionNumber : m, 0); return n ? b.formulaVersionNumber >= n : ''; })(),
    location:        b.location || '',   // finished-goods storage location
    targetQuantity:  b.targetQuantity != null ? b.targetQuantity : '',
    unit:            b.unit || '',
    // Holds (27 Nov): the batch's own hold, and the raw lots it drew, so "onHold == true" and
    // "heldLot == true" (drew from a lot now on hold, held itself or not) work in search and for the AI.
    onHold:          !!(b.fgHold && b.fgHold.at && !b.fgHold.releasedAt),
    holdReason:      (b.fgHold && b.fgHold.at && !b.fgHold.releasedAt && b.fgHold.reason) || '',
  };
  {
    const lots = (_smartBatchLotIndex().get(b.id) || []).map(id => (db.lots || []).find(l => l && l.id === id)).filter(Boolean);
    const held = lots.filter(l => l.status === 'hold');
    out.lots = lots.map(l => l.lotNumber || l.uid || '').filter(Boolean).join(', ');
    out.heldLot = held.length > 0;
    out.heldLots = held.map(l => l.lotNumber || l.uid || '').filter(Boolean).join(', ');
  }
  // Theoretical params evaluated against the batch (uses actualComposition
  // when present, else falls back to formula proposal — same lookup the
  // ƒx Params card on batch detail does).
  if (typeof _tpEffectiveParams === 'function' && typeof _tpEffectiveComposition === 'function') {
    const params = _tpEffectiveParams('batch', b);
    const { rows } = _tpEffectiveComposition('batch', b);
    const evalRows = _tpBuildRows(rows);
    params.forEach(p => {
      let v;
      try { v = _tpEvaluate(p.formula, evalRows); } catch { v = null; }
      if (p.name) out[p.name] = v;
      _smartIdentifierAliases(p.name).forEach(a => { out[a] = v; });
    });
  }
  // Predicted blend Tg (Fox) from the parent formula, so `tg < -20` works on
  // batches too (consistent with the formula + ingredient `tg` field).
  if (typeof predictBlendTg === 'function' && f) { const bt = predictBlendTg(f); if (bt && bt.tgC != null) out.tg = bt.tgC; }
  // Inverse selection: roll up test reports across this batch's samples.
  _smartExposeTestParams(out, tests);
  return _smartProxy(Object.assign(out, _smartStateFields('batch', b)));
}

function _smartSampleView(s) {
  if (!s) return _smartProxy({});
  const batch = s.batchId ? db.batches.find(b => b.id === s.batchId) : null;
  const f = db.formulations.find(x => x.id === s.formulationId);
  const proj = f ? db.projects.find(p => p.id === f.projectId) : null;
  const tests = db.testResults.filter(t => t.sampleId === s.id);
  // Walk the batch lineage so `batchUid contains 'BATCH-0004'` matches
  // every sample anywhere under that batch's tree (the obvious mental
  // model when filtering "show me everything from this production run").
  const lineageUids = [];
  if (batch) {
    lineageUids.push(batch.uid || '');
    if (typeof getBatchAncestors === 'function') {
      getBatchAncestors(batch.id).forEach(a => lineageUids.push(a.uid || ''));
    }
  }
  const out = {
    uid:             s.uid || '',
    status:          s.status || '',
    preparedBy:      s.preparedBy || '',
    preparedDate:    s.preparedDate || '',
    quantity:        parseFloat(s.quantity) || 0,
    unit:            s.unit || '',
    storageLocation: s.storageLocation || '',
    notes:           s.notes || '',
    batchUid:        batch ? (batch.uid || '') : '',
    batch:           batch ? (batch.uid || '') : '',   // alias: the column reads "Batch"
    batchOnHold:     !!(batch && batch.fgHold && batch.fgHold.at && !batch.fgHold.releasedAt),   // drawn from a batch now on hold (28 Nov)
    // Concatenated lineage so `contains` matches anywhere in the chain
    lineagePath:     lineageUids.filter(Boolean).join(' › '),
    formulationName: f ? (f.name || '') : '',
    formula:         f ? (f.name || '') : '',   // alias: the column reads "Formula"
    projectName:     proj ? (proj.name || '') : '',
    project:         proj ? (proj.name || '') : '',   // alias: the column reads "Project"
    testCount:       tests.length,
    tests:           tests.length,   // alias: the column reads "Tests"
    hasOverride:     Array.isArray(s.actualVariants) && s.actualVariants.some(v => v && !v._autoSeeded),
  };
  // Predicted blend Tg (Fox) from the parent formula, so `tg < -20` works on
  // samples too (consistent with the formula + ingredient `tg` field).
  if (typeof predictBlendTg === 'function' && f) { const bt = predictBlendTg(f); if (bt && bt.tgC != null) out.tg = bt.tgC; }
  // Inverse selection: roll up this sample's test reports.
  _smartExposeTestParams(out, tests);
  return _smartProxy(Object.assign(out, _smartStateFields('sample', s)));
}

function _smartTestResultView(t) {
  if (!t) return _smartProxy({});
  const samp = db.samples.find(s => s.id === t.sampleId);
  const batch = samp ? db.batches.find(b => b.id === samp.batchId) : null;
  const f = samp ? db.formulations.find(x => x.id === samp.formulationId) : null;
  const out = {
    uid:             t.uid || '',
    reportName:      t.reportName || '',
    testDate:        t.testDate || '',
    performedBy:     t.performedBy || '',
    lab:             t.lab || '',
    notes:           t.notes || '',
    sampleUid:       samp ? (samp.uid || '') : '',
    sample:          samp ? (samp.uid || '') : '',   // alias: the column reads "Sample"
    batchUid:        batch ? (batch.uid || '') : '',
    batch:           batch ? (batch.uid || '') : '',   // alias: the column reads "Batch"
    batchOnHold:     !!(batch && batch.fgHold && batch.fgHold.at && !batch.fgHold.releasedAt),   // tested from a batch now on hold (28 Nov)
    formulationName: f ? (f.name || '') : '',
    // Formula identifier aliases so `formula in [FRM-011, FRM-012]` and
    // `formulaUid == FRM-011` filter test reports by their sample's formula.
    formulationUid:  f ? (f.uid || '') : '',
    formulaUid:      f ? (f.uid || '') : '',
    formula:         f ? (f.uid || '') : '',
    measurementCount: (t.measurements || []).length,
    measurements:     (t.measurements || []).length,   // alias: the column reads "Measurements"
    controlSample:   !!t.controlSample,
    // Readings in doubt (30 Nov): `inDoubt == true` finds the reports with the amber "In doubt" mark (their instrument
    // failed calibration in the reading's window, or was Out of service when it was saved); doubtReason says which.
    ...(function () {
      const ds = [];
      if (typeof flReadingDoubt === 'function') (t.measurements || []).forEach(m => { try { const d = flReadingDoubt(m, t); if (d) ds.push(`${m.parameter}: ${d.short || d.why}`); } catch (_) {} });
      return { inDoubt: ds.length > 0, doubtReason: ds.join('; ') };
    })(),
    // Every instrument this report touched, joined — so `instrument contains
    // Brookfield` finds a report whether the unit was named at the report level
    // or resolved per measurement from its Test Method. Resolved, not raw:
    // a measurement's stored instrument is usually blank (blank = inherit), so
    // matching the raw field would miss almost everything.
    instrument: (function () {
      const seen = new Set();
      if (t.instrument) seen.add(String(t.instrument).trim());
      (t.measurements || []).forEach(m => {
        if (typeof _trMeasInstrument !== 'function') return;
        try { const r = _trMeasInstrument(m, t); if (r && r.name) seen.add(String(r.name).trim()); } catch (_) {}
        ((m && m.alsoUsed) || []).forEach(x => { if (x && x.name) seen.add(String(x.name).trim()); });
      });
      return [...seen].filter(Boolean).join(' · ');
    })(),
  };
  // Each measurement parameter becomes a queryable field on the test.
  // Multiple measurements with the same parameter name — last write wins
  // (typical for replicates: the most recent reading is what you query).
  // Numeric values coerce; non-numeric stay as strings. Identifier
  // aliases expose `Opacity` for `Opacity (contrast ratio)` so the
  // user doesn't have to quote the full label.
  // A curve is its representative number; an ordinal or text result is its
  // label, so `Hardness == 2H` matches and `Hardness > 1` doesn't read "2H"
  // as 2 (12v).
  // A reading with no run condition wins the plain field over a 25 °C / 40 °C
  // one (13p: it was whichever came last); a ranked grade also carries its
  // scale (so `Pencil_hardness >= HB` compares positions) and `<name>_rank`.
  const _ms = (t.measurements || []).filter(m => m && m.parameter);
  const _hasCond = (m) => !!(m.conditions && Object.keys(m.conditions).some(k => m.conditions[k] != null && m.conditions[k] !== ''));
  [..._ms.filter(_hasCond), ..._ms.filter(m => !_hasCond(m))].forEach(m => {
    const r = flMeasNum(m);
    const v = Number.isFinite(r.value) ? r.value
      : (r.type === 'time_series' || r.type === 'distribution') ? '' : (m.value || '');
    const names = [m.parameter, ..._smartIdentifierAliases(m.parameter), _smartParamAlias(m.parameter)].filter(Boolean);
    const isOrd = r.type === 'ordinal' && Array.isArray(m.scale) && m.scale.length;
    const rank = isOrd ? flMeasNum(m, { ordinal: 'rank' }).value : NaN;
    names.forEach(a => {
      out[a] = v;
      if (isOrd) { out[a + '__scale'] = m.scale; if (Number.isFinite(rank)) out[a + '_rank'] = rank; }
    });
  });
  return _smartProxy(Object.assign(out, _smartStateFields('test', t)));
}

// ---- Vocabularies -----------------------------------------------
function _smartProcedureTemplateView(t) {
  if (!t) return _smartProxy({});
  const steps = Array.isArray(t.steps) ? t.steps : [];
  // Join every step's action / type / equipment / notes into one
  // searchable blob so `stepText contains 'heat'` finds presets that
  // include heating steps regardless of which field carries the word.
  const stepText = steps.map(s => {
    if (!s) return '';
    return [s.action, s.type, s.equipment, s.notes, s.description].filter(Boolean).join(' ');
  }).join(' ');
  const out = {
    name:        t.name || '',
    uid:         t.uid || '',
    industry:    t.industry || '',
    description: t.description || '',
    notes:       t.notes || '',
    equipment:   t.equipment || '',
    duration:    parseFloat(t.duration) || 0,
    temperature: parseFloat(t.temperature) || 0,
    rpm:         parseFloat(t.rpm) || 0,
    stepCount:   steps.length,
    steps:       steps.length,   // alias: "steps > 3"
    stepText,
    hasSteps:    steps.length > 0,
    // Convenience booleans for common slicing
    hasHeat:     /heat|warm|reflux|bake|fire/i.test(stepText),
    hasCool:     /cool|chill|fridge|freeze|cryo/i.test(stepText),
    hasMix:      /mix|stir|shake|blend|homogen/i.test(stepText),
  };
  return _smartProxy(out);
}

function _smartTemplateView(t) {
  if (!t) return _smartProxy({});
  const params = t.parameters || [];
  // Rolled-up usage: how many test reports reference this template.
  const usage = (db.testResults || []).filter(tr => tr.templateId === t.id).length;
  // Spec-coverage signal — same one the panel card / table uses.
  const withSpec = params.filter(p => p && (p.specRaw || p.acceptanceCriteria)).length;
  const out = {
    name:           t.name || '',
    uid:            t.uid || '',
    industry:       t.industry || '',
    description:    t.description || '',
    notes:          t.notes || '',
    paramCount:     params.length,
    parameters:     params.length,   // alias: the column reads "Parameters"
    params:         params.length,
    specCount:      withSpec,
    specCoverage:   params.length ? withSpec / params.length : 0,
    fullSpec:       params.length > 0 && withSpec === params.length,
    noSpec:         withSpec === 0,
    usage:          usage,
    unused:         usage === 0,
    // Parameter names as joined string so "contains 'pH'" works
    parameterNames: params.map(p => p.parameter || p.name || '').filter(Boolean).join(' '),
  };
  // Expose each parameter name as a boolean field — "has(pH)" / "pH"
  // becomes a presence check. Also map common identifier aliases.
  params.forEach(p => {
    const name = p.parameter || p.name || '';
    if (!name) return;
    out[name] = true;
    _smartIdentifierAliases(name).forEach(a => { out[a] = true; });
  });
  return _smartProxy(out);
}

function _smartProjectView(p) {
  if (!p) return _smartProxy({});
  // Roll up the project's children so queries like
  // "status:Active formulaCount > 3" work.
  const formulas = (db.formulations || []).filter(f => f.projectId === p.id);
  const formulationIds = new Set(formulas.map(f => f.id));
  const batches = (db.batches || []).filter(b => formulationIds.has(b.formulationId));
  const samples = (db.samples || []).filter(s => formulationIds.has(s.formulationId));
  const sampleIds = new Set(samples.map(s => s.id));
  const tests = (db.testResults || []).filter(t => sampleIds.has(t.sampleId));
  const out = {
    name:               p.name || '',
    uid:                p.uid || '',
    status:             p.status || '',
    phase:              p.phase || '',
    priority:           p.priority || '',
    lead:               p.lead || '',
    businessUnit:       p.businessUnit || '',
    site:               p.site || '',
    customer:           p.customer || '',
    client:             p.customer || '',   // the field is labelled Client (Team Phase 1); customer still works
    description:        p.description || '',
    notes:              p.notes || '',
    startDate:          p.startDate || '',
    targetLaunchDate:   p.targetLaunchDate || '',
    formulaCount:       formulas.length,
    batchCount:         batches.length,
    sampleCount:        samples.length,
    testCount:          tests.length,
    // Aliases matching the plural column labels (formulas > 3, batches > 0).
    formulas:           formulas.length,
    batches:            batches.length,
    samples:            samples.length,
    tests:              tests.length,
  };
  // Expose custom fields so "tags:Q2-2026" or per-org metadata is queryable.
  (p.customFields || []).forEach(cf => {
    if (!cf || !cf.name) return;
    out[cf.name] = cf.value || '';
    _smartIdentifierAliases(cf.name).forEach(a => { out[a] = cf.value || ''; });
  });
  return _smartProxy(out);
}

// Test Methods (db.parameters). The parameters view's search box already
// advertises smart queries (type == 'scalar', usage > 0, uid in [...]); this
// view builder is what makes that real. `conditions` is the joined run-condition
// labels so "conditions contains Storage" / "hasConditions == true" work.
function _smartParameterView(p) {
  if (!p) return _smartProxy({});
  const usage = (typeof _paramUsage === 'function') ? _paramUsage(p) : { panels: 0, measurements: 0 };
  const conds = Array.isArray(p.conditions) ? p.conditions.filter(c => c && (c.label || c.key)) : [];
  const specText = (typeof _paramSpecText === 'function') ? _paramSpecText(p) : (p.specRaw || '');
  const out = {
    name:            p.name || '',
    uid:             p.uid || '',
    analyte:         p.analyte || '',
    category:        p.category || '',
    type:            p.type || 'scalar',
    defaultUnit:     p.defaultUnit || '',
    unit:            p.defaultUnit || '',
    defaultMethod:   p.defaultMethod || '',
    method:          p.defaultMethod || '',
    spec:            specText || '',
    notes:           p.notes || '',
    version:         p.version || 1,
    decimals:        p.decimals != null ? p.decimals : '',
    retired:         !!p.retired,
    usage:           usage.reports || 0,            // real use: reports that measured it (list + Usage tab agree)
    panelUsage:      usage.panels || 0,
    measurementUsage: usage.measurements || 0,
    conditionCount:  conds.length,
    hasConditions:   conds.length > 0,
    conditions:      conds.map(c => c.label || c.key).join(' '),
  };
  return _smartProxy(out);
}

// Equipment (db.equipment). The equipment view's search box advertises smart
// queries (category == 'Viscometers', status == 'active' AND usage > 0); this
// makes them real. `usage` = real use: reports with a reading on the unit plus
// batches run on it (the same count the table column and Usage tab show).
function _smartEquipmentView(e) {
  if (!e) return _smartProxy({});
  const usage = (typeof _equipUsage === 'function' && typeof _equipUsageSummary === 'function')
    ? (_equipUsageSummary(_equipUsage(e)).total || 0) : 0;
  return _smartWithExtra(_smartProxy({
    name:         e.name || '',
    uid:          e.uid || '',
    category:     e.category || '',
    model:        e.model || '',
    serial:       e.serial || '',
    manufacturer: e.manufacturer || '',
    maker:        e.manufacturer || '',
    location:     e.location || '',
    owner:        e.owner || '',
    status:       e.status || '',
    assetTag:     e.assetTag || '',
    asset:        e.assetTag || '',   // alias for the asset tag
    notes:        e.notes || '',
    usage:        usage,
    unused:       usage === 0,
    // Calibration (22p): calStatus = ok | soon | overdue | failed | never | none; calDue = days
    // until due (negative = overdue); calDueDate / lastCalibrated = YYYY-MM-DD; calInterval = months.
    ...(() => {
      const st = (typeof eqCalStatus === 'function') ? eqCalStatus(e) : null;
      return st ? { calStatus: st.state, calDue: st.daysToDue, calDueDate: st.due, lastCalibrated: st.last, calInterval: st.interval || null } : {};
    })(),
  }), _smartStateFields('equipment', e));
}

// What fields are queryable on each entity. Used by analyzeSmartQuery
// to suggest did-you-mean replacements. We over-include the computed
// extras (theoretical-param names, measurement parameter names) so
// users searching "NV > 60" don't get warned that NV is unknown.

function _smartEquipmentVocab() {
  return [
    'name', 'uid', 'category', 'model', 'serial', 'manufacturer', 'maker',
    'location', 'owner', 'status', 'assetTag', 'asset', 'notes', 'usage', 'unused',
    'calStatus', 'calDue', 'calDueDate', 'lastCalibrated', 'calInterval', ..._SMART_STATE_VOCAB.equipment,
  ];
}

function _smartParameterVocab() {
  return [
    'name', 'uid', 'analyte', 'category', 'type', 'defaultUnit', 'unit',
    'defaultMethod', 'method', 'spec', 'notes', 'version', 'decimals', 'retired',
    'usage', 'panelUsage', 'measurementUsage',
    'conditionCount', 'hasConditions', 'conditions',
  ];
}

function _smartProcedureTemplateVocab() {
  return [
    'name', 'uid', 'industry', 'description', 'notes', 'equipment',
    'duration', 'temperature', 'rpm', 'stepCount', 'steps', 'stepText', 'hasSteps',
    'hasHeat', 'hasCool', 'hasMix',
  ];
}

function _smartTemplateVocab() {
  const out = new Set([
    'name', 'uid', 'industry', 'description', 'notes',
    'paramCount', 'parameters', 'params', 'specCount', 'specCoverage', 'fullSpec', 'noSpec',
    'usage', 'unused', 'parameterNames',
  ]);
  // Add every parameter name across all templates so "pH" / "Viscosity"
  // resolve as field references (presence/true) rather than triggering
  // a did-you-mean warning.
  (db.templates || []).forEach(t => {
    (t.parameters || []).forEach(p => {
      const name = p && (p.parameter || p.name);
      if (name) {
        out.add(name);
        _smartIdentifierAliases(name).forEach(a => out.add(a));
      }
    });
  });
  return [...out];
}

function _smartProjectVocab() {
  const out = new Set([
    'name', 'uid', 'status', 'phase', 'priority', 'lead', 'businessUnit',
    'site', 'client', 'customer', 'description', 'notes', 'startDate', 'targetLaunchDate',
    'formulaCount', 'batchCount', 'sampleCount', 'testCount',
    'formulas', 'batches', 'samples', 'tests',
  ]);
  (db.projects || []).forEach(p => {
    (p.customFields || []).forEach(cf => {
      if (cf && cf.name) {
        out.add(cf.name);
        _smartIdentifierAliases(cf.name).forEach(a => out.add(a));
      }
    });
  });
  return [...out];
}

function _smartIngredientVocab() {
  const out = new Set([
    'uid', 'name', 'chemicalName', 'chemical', 'cas', 'grade', 'supplier', 'catalog', 'state',
    'function', 'storage', 'density', 'mw', 'cost', 'purity', 'tg', 'hlb', 'stock', 'reorder',
    // Reactive groups (js/reactive.js): datasheet terms, then meq/g.
    'eew', 'ahew', 'ohv', 'av', 'ncoPct', 'amineValue', 'epoxy', 'amineH', 'oh', 'nco', 'cooh', 'amine', 'sih', 'vinyl',
    // Tier 1 expansion — surface the new vocabulary in the smart-query
    // autocomplete so users can discover that `class == sequence` and
    // `taxon contains Centella` are valid queries.
    'class', 'inchiKey', 'sequence', 'sequenceType', 'taxon', 'taxonId',
  ]);
  // Fragrance (js/fragrance.js): offered once the library holds any.
  if (typeof flFrLibraryAllergens === 'function' && flFrLibraryAllergens().length) { out.add('fragranceAllergens'); if (typeof FL_FR_CATEGORIES !== 'undefined') FL_FR_CATEGORIES.forEach(c => out.add('ifra' + c)); }
  (db.ingredients || []).forEach(ing => {
    (ing.customFields || []).forEach(cf => { if (cf && cf.name) out.add(cf.name); });
  });
  _SMART_STATE_VOCAB.ingredient.forEach(k => out.add(k));
  return [...out];
}

function _smartFormulationVocab() {
  const out = new Set([
    'name', 'uid', 'type', 'status', 'version', 'description', 'notes',
    'projectName', 'project', 'ingredientCount', 'subFormulaCount', 'sampleCount',
    'ingredients', 'subFormulas', 'samples', 'batches',
    'batchCount', 'cost', 'tg',
    'family', 'application', 'owner', 'regulatoryCategory', 'shelfLife', 'shelfLifeMonths',
    ...((typeof _stabSpcLocked === 'function' && _stabSpcLocked()) ? [] : ['stability', 'projectedShelfLife']),
  ]);
  (db.formulations || []).forEach(f => {
    (f.theoreticalParameters || []).forEach(p => {
      if (p && p.name) {
        out.add(p.name);
        _smartIdentifierAliases(p.name).forEach(a => out.add(a));
      }
    });
  });
  // Inverse-selection test-result fields (pH, Viscosity_mean, …) so the
  // analyzer doesn't false-flag a working `pH > 8` on the formula list.
  _smartTestParamNames(db.testResults).forEach(n => out.add(n));
  _SMART_STATE_VOCAB.formulation.forEach(k => out.add(k));
  return [...out];
}

function _smartBatchVocab() {
  const out = new Set([
    'uid', 'status', 'description', 'preparedBy', 'preparedDate', 'equipmentUsed',
    'notes', 'process', 'formulationName', 'formula', 'projectName', 'project',
    'parentBatchUid', 'parent', 'isOrigin', 'sampleCount', 'testCount', 'samples', 'tests',
    'location', 'targetQuantity', 'unit', 'onHold', 'holdReason', 'lots', 'heldLot', 'heldLots', 'formulaVersion', 'onLatestVersion',
  ]);
  // Inherit the formulation vocab so per-formula theoretical params resolve
  _smartFormulationVocab().forEach(v => out.add(v));
  _SMART_STATE_VOCAB.batch.forEach(k => out.add(k));
  return [...out];
}

function _smartSampleVocab() {
  const out = new Set([
    'uid', 'status', 'preparedBy', 'preparedDate', 'quantity', 'unit',
    'storageLocation', 'notes', 'batchUid', 'batch', 'batchOnHold', 'lineagePath', 'formulationName', 'formula',
    'projectName', 'project', 'testCount', 'tests', 'hasOverride', 'tg',
  ]);
  // Inverse-selection test-result fields — samples are the primary target of
  // "find by results" queries, so these are the most important to recognize.
  _smartTestParamNames(db.testResults).forEach(n => out.add(n));
  _SMART_STATE_VOCAB.sample.forEach(k => out.add(k));
  return [...out];
}

function _smartTestResultVocab() {
  const out = new Set([
    'uid', 'reportName', 'testDate', 'performedBy', 'lab', 'notes',
    'sampleUid', 'sample', 'batchUid', 'batch', 'batchOnHold', 'formulationName', 'formulationUid', 'formulaUid', 'formula',
    'measurementCount', 'measurements', 'controlSample', 'instrument', 'inDoubt', 'doubtReason',
  ]);
  // Every measurement parameter ever recorded becomes a queryable field
  // (plus any identifier alias derived from it).
  (db.testResults || []).forEach(t => {
    (t.measurements || []).forEach(m => {
      if (m && m.parameter) {
        out.add(m.parameter);
        _smartIdentifierAliases(m.parameter).forEach(a => out.add(a));
      }
    });
  });
  _SMART_STATE_VOCAB.test.forEach(k => out.add(k));
  return [...out];
}

// ---- Analyze (did-you-mean) -------------------------------------

function _smartEditDist(a, b) {
  if (a === b) return 0;
  const al = a.length, bl = b.length;
  if (!al) return bl;
  if (!bl) return al;
  const row = new Array(bl + 1);
  for (let j = 0; j <= bl; j++) row[j] = j;
  for (let i = 1; i <= al; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= bl; j++) {
      const tmp = row[j];
      row[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, row[j - 1], row[j]);
      prev = tmp;
    }
  }
  return row[bl];
}

function _smartDidYouMean(field, vocabulary) {
  const target = String(field || '').toLowerCase();
  if (!target) return null;
  let best = null, bestDist = Infinity;
  vocabulary.forEach(v => {
    const d = _smartEditDist(target, v.toLowerCase());
    if (d < bestDist && d <= Math.max(2, Math.floor(target.length / 3))) {
      best = v; bestDist = d;
    }
  });
  return best;
}

function analyzeSmartQuery(query, vocabulary) {
  const out = { referencedFields: [], unknownFields: [], suggestions: {} };
  if (!_smartIsQuery(query || '')) return out;
  // Analyze the NORMALIZED query (same Pass 0 as the compiler) so tokens the
  // compiler rewrites away ("$/kg < 2" → "cost < 2") aren't flagged unknown.
  query = _smartNormalizeQuery(query);
  const fields = new Set();
  const re = /\b([A-Za-z_][A-Za-z0-9_]*)\b\s*(?:contains\b|in\s*\[|>=|<=|==|!=|>|<)/g;
  let m;
  while ((m = re.exec(query)) !== null) {
    if (/^(AND|OR|NOT|true|false|null)$/i.test(m[1])) continue;
    fields.add(m[1]);
  }
  out.referencedFields = [...fields];
  const vocabLower = new Set((vocabulary || []).map(v => v.toLowerCase()));
  fields.forEach(f => {
    if (!vocabLower.has(f.toLowerCase())) {
      out.unknownFields.push(f);
      const guess = _smartDidYouMean(f, vocabulary || []);
      if (guess) out.suggestions[f] = guess;
    }
  });
  return out;
}

// ---- Filter helper ----------------------------------------------
// One call covers the common case: turn a raw query string + an
// entity list + view/vocab into the filtered set plus the UI status
// payload. Each list page wires this into its filterX() function
// and renders the returned status object via _smartStatusHtml.

function runSmartFilter(query, entities, viewBuilder, vocabFn) {
  const rawQ = String(query || '').trim();
  if (!rawQ) return { filtered: entities, isSmart: false, error: '', analysis: null };
  if (!_smartIsQuery(rawQ)) return { filtered: entities, isSmart: false, error: '', analysis: null };
  try {
    const predicate = compileSmartQuery(rawQ);
    if (!predicate) return { filtered: entities, isSmart: true, error: '', analysis: null };
    const filtered = entities.filter(e => predicate(viewBuilder(e)));
    const analysis = analyzeSmartQuery(rawQ, vocabFn ? vocabFn() : []);
    return { filtered, isSmart: true, error: '', analysis };
  } catch (e) {
    return { filtered: entities, isSmart: true, error: e.message || flMsg('ui.ss.parse_failed', null, "Could not parse query"), analysis: null };
  }
}

// Render the status line under a search box. Returns HTML for the
// caller to drop into a single status slot div. Three states:
//   - red error banner (parse failure)
//   - amber warning (unknown fields, with did-you-mean if available)
//   - blue affordance ("smart query active", with operator legend)
function _smartStatusHtml(state) {
  if (!state) return '';
  if (state.error) {
    return `<div style="padding:6px 14px;background:var(--dk-red-bg2, #fee2e2);border-top:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #991b1b);font-size:12px">
      <strong>${flMsg('ui.ss.query_error', null, "Query error:")}</strong> ${esc(state.error)}
      <span style="color:var(--dk-red-fg, #7f1d1d);margin-left:6px">${flMsg('ui.ss.try_simpler', null, "— try simpler form like")} <code style="background:var(--dk-surface, #fff);padding:1px 4px;border-radius:3px">status == 'Active'</code></span>
    </div>`;
  }
  if (state.analysis && state.analysis.unknownFields && state.analysis.unknownFields.length) {
    const items = state.analysis.unknownFields.map(f => {
      const sug = state.analysis.suggestions[f];
      return sug
        ? `<code style="background:var(--dk-surface, #fff);padding:1px 4px;border-radius:3px">${esc(f)}</code> <span style="color:var(--dk-amber-fg, #92400e)"><span class="fl-ar fl-ar-e"></span> ${flMsg('ui.ingf.did_you_mean', null, "Did you mean")} <code style="background:var(--dk-surface, #fff);padding:1px 4px;border-radius:3px">${esc(sug)}</code>?</span>`
        : `<code style="background:var(--dk-surface, #fff);padding:1px 4px;border-radius:3px">${esc(f)}</code>`;
    }).join(' · ');
    return `<div style="padding:6px 14px;background:var(--dk-amber-bg2, #fef3c7);border-top:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e);font-size:12px">
      <strong><span class="fl-warn" aria-hidden="true"></span> ${state.analysis.unknownFields.length === 1 ? flMsg('ui.ss.unknown_field_one', null, "Unknown field:") : flMsg('ui.ss.unknown_field_many', null, "Unknown fields:")}</strong> ${items}
    </div>`;
  }
  if (state.isSmart) {
    return `<div style="padding:6px 14px;background:var(--dk-blue-bg, #eff6ff);border-top:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1d4ed8);font-size:12px">
      <strong><img class="svg-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> ${flMsg('ui.ss.active', null, "Smart query active")}</strong> ${flMsg('ui.ss.operators', null, "— operators:")} <code style="background:var(--dk-surface, #fff);padding:1px 4px;border-radius:3px">&gt; &lt; &gt;= &lt;= == != AND OR NOT contains in [ ]</code> <span style="color:#3b6fb5">${flMsg('ui.ss.ignore_case', null, "· text matches ignore case &amp; spaces")}</span>
    </div>`;
  }
  return '';
}
