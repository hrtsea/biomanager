// ============================================================
// THEORETICAL PARAMETERS
// ============================================================
// Computed scalar values that hang off a Formulation (and inherit
// onto its Batches). Each parameter has a formula like
//   SUM(row.amount * ing.solids) / SUM(row.amount)
// that iterates the composition rows and pulls properties from the
// ingredient library. Answers the recurring "calculate NV/OHV/PVC/VOC
// before lab production" ask from coatings/resins/specialty-chem
// shops (Allnex, Morgan, BASF all flagged it).
//
// Architecture:
//   - Parameters live on Formulation (template) and inherit to Batch
//   - Batches can override the formula list (mirrors Procedure pattern)
//   - Formula language: SUM/AVG/MIN/MAX/COUNT with optional WHERE,
//     plus row.* (composition row fields) and ing.* (ingredient lib)
//   - Fresh small parser (~120 lines) — separate from the DOE Matrix
//     computed-column engine, which only does [Col]/[Other] arithmetic

// ---- Formula language ----
//
// Aggregations: SUM, AVG, MEAN, MIN, MAX, COUNT
//   SUM(expr)                           — over all composition rows
//   SUM(expr WHERE cond)                — over filtered rows
//   COUNT()                             — count all rows
//   COUNT(WHERE cond)                   — count filtered rows
//
// Row references (only valid inside aggregation bodies):
//   row.amount, row.weight              — the row's numeric amount
//   row.unit, row.role                  — string fields
//   ing.density, ing.mw, ing.cost,      — standard ingredient fields
//   ing.purity,                          — % active (technical/impure actives)
//     ing.grade, ing.supplier, ing.function, ing.state, ing.name
//     (ing.function is multi-valued: `ing.function == 'Binder'` matches
//      any of its pipe-separated labels, case-insensitively)
//   ing.solids, ing['NV %'], ing.X      — any custom field by name
//
// Outside aggregations: arithmetic only (+ - * / parens, numbers,
// constants PI/E). Bare row./ing. outside an aggregation throws.
//
// Conditions (49v): IF(test, then, else) gives one of two values, a number
// or text in quotes, e.g. IF([VOC] < 50, 'Low VOC', 'Standard'). Nest for
// more cases: IF([pH] < 5, 'acidic', IF([pH] > 9, 'basic', 'neutral')).
// Tests use < <= > >= == != with && || !; inside an aggregation IF works per
// row: SUM(IF(ing.state == 'liquid', row.amount, 0)). A text result shows as
// it is (no spec), and [Text parameter] can be compared: [Flag] == 'Low VOC'.
//
// Cross-parameter references:
//   [Param Name]                        — another parameter's computed value
//     e.g. [Total cost] / [Total weight]
//   Resolved in dependency order before compile (see _tpEvaluateAll);
//   cycles and unknown names yield a readable ERR, not a crash.

// Compile a user-typed formula to a JS function that takes the
// aggregation helpers and returns the scalar result. Throws on parse
// errors. The compiled function is reusable across re-evaluations
// (closure over the same composition data).
function _tpCompile(formula) {
  let src = String(formula || '').trim();
  if (!src) throw new Error('Empty formula');

  // 0. An IF's test compares through _tpCmp, so a comparison on a missing
  //    number gives no value instead of the else side (49w).
  src = _tpRewriteIfTests(src);

  // 1. Rewrite aggregation calls into (condFn, exprFn) form.
  //    Iterate because inner aggregations may appear after outer rewrite.
  src = _tpRewriteAggs(src);

  // 2. Sanitize: whitelist characters to keep eval safe. The compiled
  //    function only has SUM/AVG/MIN/MAX/COUNT in scope (no globals,
  //    no this, no Function/eval/import), and arrow fns inside
  //    aggregations capture `r` as the iteration variable.
  // Text inside quotes is data (49v: IF(…, 'Low VOC ≤ 50 g/L', …)); only the
  // code around it is held to the list.
  if (!/^[a-zA-Z0-9_\[\]\.\s+\-*/(),<>=!&|?:%'"]+$/.test(_tpStripStrings(src))) {
    throw new Error('Formula contains disallowed characters. Allowed: letters, digits, _ [ ] . ( ) , + - * / < > = ! & | ? : % \' "');
  }

  // 3. Only the formula language's own names may survive the rewrite (17m).
  //    The character check alone let `SUM.constructor('…')()` or
  //    `ing['constructor']['constructor']('…')()` through — every character is
  //    allowed — and new Function runs in the page's global scope. A parameter
  //    is shared data: in a Pro workspace one editor's formula runs in every
  //    member's browser, so it could read their session and send it anywhere.
  //    Same defence smart-search has had since 2026-05-31: strip string
  //    literals (they are data), then every identifier left must be one of
  //    ours, and a `[` may only follow `r.ing` (the custom-field lookup, which
  //    answers own fields only — _tpIngredientView).
  _tpCheckNames(src);

  // 4. Compile. flSafeExpr parses and runs the formula itself; nothing reaches the JS engine (js/safe-expr.js: the
  //    checks above give readable messages, this is what makes it safe). Any syntax error surfaces with a message.
  try {
    return flSafeExpr(src, ['SUM', 'AVG', 'MEAN', 'MIN', 'MAX', 'COUNT', 'PI', 'E', '_tpNum', '_tpHas', 'IF', '_tpCmp']);
  } catch (e) {
    throw new Error(`Parse error: ${e.message}`);
  }
}

const _TP_SAFE_NAMES = new Set([
  'SUM', 'AVG', 'MEAN', 'MIN', 'MAX', 'COUNT', 'PI', 'E', '_tpNum', '_tpHas', 'IF', '_tpCmp',
  'r', 'ing', 'amount', 'unit', 'role', 'null', 'true', 'false', 'undefined',
  'NaN', 'Infinity',   // an unknown [Param] is substituted as (NaN)
]);
function _tpStripStrings(src) {
  return String(src).replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
}
function _tpCheckNames(src) {
  const noStr = _tpStripStrings(src);
  // Numbers first (1e3, 2.5E-2) so their exponent isn't read as a name.
  const noNum = noStr.replace(/\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\.\d+(?:[eE][+-]?\d+)?\b/g, '0');
  for (const id of (noNum.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) || [])) {
    if (!_TP_SAFE_NAMES.has(id)) {
      throw new Error(`"${id}" isn't part of the formula language. Use SUM / AVG / MIN / MAX / COUNT, IF, row.amount, ing.<field> or ing['Field name'], numbers and [Other parameter].`);
    }
  }
  // Nothing in the language calls the result of a lookup or a bracket: the
  // only calls are SUM( … ) and the like, by name. `ing['x'](…)` or `(…)(…)`
  // can only be an attempt to call something.
  const called = (noNum.match(/[A-Za-z_$][A-Za-z0-9_$]*(?=\s*\()/g) || []).filter(n => !/^(SUM|AVG|MEAN|MIN|MAX|COUNT|IF|_tpNum|_tpHas|_tpCmp)$/.test(n));
  if (called.length || /[\])]\s*\(/.test(noStr)) {
    throw new Error("A value can't be called like a function — only SUM / AVG / MIN / MAX / COUNT and IF take parentheses.");
  }
  for (let i = noStr.indexOf('['); i >= 0; i = noStr.indexOf('[', i + 1)) {
    if (!/\br\s*\.\s*ing\s*$/.test(noStr.slice(0, i))) {
      throw new Error("Square brackets are only for a field name: ing['Field name'] (and [Other parameter]).");
    }
  }
}

// Walk the source string, find each AGG(...) call (with balanced
// parens), split on WHERE, and replace with AGG(condFn, exprFn).
// Restart from the start after every rewrite so nested aggs get
// handled correctly (they'll be the bodies of outer mappers).
function _tpRewriteAggs(src) {
  const aggs = ['SUM', 'AVG', 'MEAN', 'MIN', 'MAX', 'COUNT'];
  for (let pass = 0; pass < 50; pass++) {
    let earliest = -1, earliestAgg = '', earliestMatchLen = 0;
    for (const agg of aggs) {
      // Scan ALL occurrences of this agg and pick the earliest one
      // that hasn't been rewritten yet (afterOpen not `r =>`/`null`).
      // A naive single re.exec() would stop at the first occurrence
      // even if that one was already rewritten, masking later SUMs.
      const re = new RegExp(`\\b${agg}\\s*\\(`, 'gi');
      let m;
      while ((m = re.exec(src)) !== null) {
        const afterOpen = src.slice(m.index + m[0].length).replace(/^\s*/, '');
        // Rewritten aggs start with `null,` (no cond) or `(r =>` (cond
        // present). Detect both so the pass loop doesn't double-rewrite
        // already-processed aggs into nested garbage.
        if (afterOpen.startsWith('null') || afterOpen.startsWith('(r =>') || afterOpen.startsWith('r =>')) continue;
        if (earliest < 0 || m.index < earliest) {
          earliest = m.index;
          earliestAgg = agg.toUpperCase();
          earliestMatchLen = m[0].length;
        }
        break; // we only need the first un-rewritten match per agg name
      }
    }
    if (earliest < 0) return src;

    const openIdx = earliest + earliestMatchLen - 1;
    let depth = 1, j = openIdx + 1;
    while (j < src.length && depth > 0) {
      if (src[j] === '(') depth++;
      else if (src[j] === ')') depth--;
      if (depth === 0) break;
      j++;
    }
    if (depth !== 0) throw new Error(`Unmatched paren in ${earliestAgg}(...)`);
    const inside = src.slice(openIdx + 1, j);

    // Split on top-level WHERE (not inside nested parens). Simple scan.
    let whereIdx = -1;
    {
      let d = 0;
      const re = /\bWHERE\b/gi;
      let m;
      while ((m = re.exec(inside)) !== null) {
        // Count parens up to this point
        let depthAt = 0;
        for (let k = 0; k < m.index; k++) {
          if (inside[k] === '(') depthAt++;
          else if (inside[k] === ')') depthAt--;
        }
        if (depthAt === 0) { whereIdx = m.index; d = m[0].length; break; }
      }
      if (whereIdx >= 0) {
        var exprPart = inside.slice(0, whereIdx).trim();
        var condPart = inside.slice(whereIdx + d).trim();
      } else {
        var exprPart = inside.trim();
        var condPart = '';
      }
    }

    const exprBody = exprPart || (earliestAgg === 'COUNT' ? '1' : '0');
    const exprFn = `(r => (${_tpTransformRefs(exprBody)}))`;
    const condFn = condPart ? `(r => (${_tpTransformRefs(condPart)}))` : 'null';
    const replacement = `${earliestAgg}(${condFn}, ${exprFn})`;
    src = src.slice(0, earliest) + replacement + src.slice(j + 1);
  }
  throw new Error('Formula too complex (>50 aggregation rewrites)');
}

// Transform `row.X` and `ing.X` accessors into the iteration variable
// (`r`) shape used inside arrow-fn bodies. Order matters: handle the
// bracketed `ing['Name']` form before the dotted form, and the dotted
// form before bare `ing`.
function _tpTransformRefs(expr) {
  let s = String(expr);
  // ing.['Name'] → r.ing['Name']  (defensive — some users may type the dot)
  s = s.replace(/\bing\s*\.\s*\[/g, "r.ing[");
  // ing['Name'] → r.ing['Name']
  s = s.replace(/\bing\s*\[/g, "r.ing[");
  // ing.identifier → r.ing['identifier']  (bracket-quote so custom field
  // names with non-identifier chars work via the dotted shortcut)
  s = s.replace(/\bing\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/g, "r.ing['$1']");
  // bare `ing` (rare; e.g. `ing != null`) → r.ing
  s = s.replace(/\bing\b(?!\s*[\.\[])/g, 'r.ing');

  // row.weight → r.amount (alias)
  s = s.replace(/\brow\s*\.\s*weight\b/g, 'r.amount');
  // row.identifier → r.identifier
  s = s.replace(/\brow\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/g, 'r.$1');
  // bare `row` → r
  s = s.replace(/\brow\b(?!\s*\.)/g, 'r');

  // Numeric-guard relational comparisons against a number literal: wrap the
  // field-ref operand in _tpNum() so a MISSING field (null in the ingredient
  // view) becomes NaN and fails every < <= > >= test, instead of coercing to 0
  // and slipping through — e.g. `WHERE ing.purity < 100` must skip rows that
  // have no purity, not count them. == / != and pure value arithmetic
  // (SUM(row.amount * ing.density)) are deliberately left alone.
  const REF = "(r\\.ing\\[[^\\]]*\\]|r\\.[A-Za-z_][A-Za-z0-9_]*)";
  const NUM = "(-?\\d+(?:\\.\\d+)?)";
  s = s.replace(new RegExp(REF + "\\s*(<=|>=|<|>)\\s*" + NUM, "g"), "_tpNum($1)$2$3");
  s = s.replace(new RegExp(NUM + "\\s*(<=|>=|<|>)\\s*" + REF, "g"), "$1$2_tpNum($3)");

  // Multi-valued label fields: `ing.function` is pipe-joined ('Film Former|
  // Binder') so plain string equality against one label never matches. Rewrite
  // `ing.function == 'Binder'` (either operand order, == / != / === / !==) into
  // _tpHas(field, 'Binder'), which matches ANY of the pipe-separated labels,
  // trimmed and case-insensitively (labels are vocabulary, not case-sensitive
  // data). Single-valued fields keep exact equality (2026-09-13).
  // `class` too (28 Oct): classes are stored lowercase ('pigment'), and the PVC preset asked for 'Pigment'.
  const MV  = "(r\\.ing\\['(?:function|tags|class)'\\])";
  const LIT = "('(?:[^'\\\\]|\\\\.)*'|\"(?:[^\"\\\\]|\\\\.)*\")";
  const OP  = "\\s*(===|!==|==|!=)\\s*";
  const has = (neg, f, l) => (neg ? '!' : '') + '_tpHas(' + f + ',' + l + ')';
  s = s.replace(new RegExp(MV + OP + LIT, "g"), (_, f, op, l) => has(op[0] === '!', f, l));
  s = s.replace(new RegExp(LIT + OP + MV, "g"), (_, l, op, f) => has(op[0] === '!', f, l));
  return s;
}

// Evaluate a compiled formula against a row set. Aggregation helpers
// are passed in fresh on each call so they close over the right rows.
function _tpEvaluate(formula, rows) {
  // mL rows without a density (_tpBuildRows): no number from the rows, never raw mL read as wt% (smart search calls in here).
  if (rows && rows.needsDensity && /\b(row|ing)\./i.test(String(formula || ''))) return NaN;
  const fn = _tpCompile(formula);
  const safe = (rows || []).filter(Boolean);
  const filteredFor = (cf) => {
    if (!cf) return safe;
    return safe.filter(r => { try { return !!cf(r); } catch { return false; } });
  };
  const mapNumeric = (subset, ef) => {
    const out = [];
    for (const r of subset) {
      let v;
      try { v = ef(r); } catch { continue; }
      if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
    }
    return out;
  };
  const SUM   = (cf, ef) => mapNumeric(filteredFor(cf), ef).reduce((a, b) => a + b, 0);
  const AVG   = (cf, ef) => { const a = mapNumeric(filteredFor(cf), ef); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN; };
  const MIN   = (cf, ef) => { const a = mapNumeric(filteredFor(cf), ef); return a.length ? Math.min(...a) : NaN; };
  const MAX   = (cf, ef) => { const a = mapNumeric(filteredFor(cf), ef); return a.length ? Math.max(...a) : NaN; };
  const COUNT = (cf)     => filteredFor(cf).length;
  // Numeric coercion for guarded relational comparisons (see _tpTransformRefs):
  // non-numbers → NaN so a missing field never satisfies < <= > >=.
  const _tpNum = (x) => (typeof x === 'number' ? x : (x == null || x === '' ? NaN : Number(x)));
  // Any-of match for pipe-joined label fields (see _tpTransformRefs).
  const _tpHas = (field, lit) => {
    const want = String(lit == null ? '' : lit).trim().toLowerCase();
    const vals = Array.isArray(field) ? field : String(field == null ? '' : field).split('|');
    return vals.some(v => String(v).trim().toLowerCase() === want);
  };
  return _tpResult(fn(SUM, AVG, AVG, MIN, MAX, COUNT, Math.PI, Math.E, _tpNum, _tpHas, _tpIF, _tpCmp));
}
// IF(test, then, else): else left out = no value. Both sides are worked out
// (nothing in the language has side effects). A test that compared a missing
// number is NaN (_tpCmp), and gives no value: an empty recipe is not "Standard".
function _tpIF(test, a, b) {
  if (typeof test === 'number' && Number.isNaN(test)) return null;
  return test ? a : (b === undefined ? null : b);
}
// < <= > >= inside an IF's test: two texts compare as text; otherwise both
// sides must be numbers, or the answer is NaN (unknown), which && and ||
// carry through (NaN && x is NaN; false || NaN is NaN).
function _tpCmp(a, op, b) {
  if (typeof a === 'string' && typeof b === 'string') return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b;
  const x = (typeof a === 'number') ? a : (a == null || a === '' ? NaN : Number(a));
  const y = (typeof b === 'number') ? b : (b == null || b === '' ? NaN : Number(b));
  if (!Number.isFinite(x) || !Number.isFinite(y)) return NaN;
  return op === '<' ? x < y : op === '<=' ? x <= y : op === '>' ? x > y : x >= y;
}
// Source scanning that steps over quoted text: calls fn(i, ch, depth) for each
// character outside quotes; fn returns true to stop. Returns the stop index or -1.
function _tpScan(src, from, fn) {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'") { for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++; continue; }
    if (fn(i, c, depth)) return i;
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
  }
  return -1;
}
// Split at top-level commas (outside quotes and brackets).
function _tpSplitArgs(inner) {
  const out = []; let last = 0;
  _tpScan(inner, 0, (i, c, d) => { if (c === ',' && d === 0) { out.push(inner.slice(last, i)); last = i + 1; } return false; });
  out.push(inner.slice(last));
  return out;
}
// Each IF( … )'s first argument goes through _tpGuardTest; nested IFs too.
function _tpRewriteIfTests(src) {
  let out = '', i = 0;
  const re = /\bIF\s*\(/g;
  while (i < src.length) {
    re.lastIndex = i;
    let m = re.exec(src);
    // skip a match inside quotes
    while (m && _tpInQuotes(src, m.index)) { re.lastIndex = m.index + 1; m = re.exec(src); }
    if (!m) { out += src.slice(i); break; }
    const open = m.index + m[0].length - 1;
    const close = _tpScan(src, open + 1, (j, c, d) => c === ')' && d === 0);
    if (close < 0) { out += src.slice(i); break; }   // unbalanced: the compiler says so
    const args = _tpSplitArgs(src.slice(open + 1, close)).map(_tpRewriteIfTests);
    if (args.length) args[0] = _tpGuardTest(args[0]);
    out += src.slice(i, m.index) + 'IF(' + args.join(',') + ')';
    i = close + 1;
  }
  return out;
}
function _tpInQuotes(src, at) {
  let q = '';
  for (let i = 0; i < at; i++) { const c = src[i]; if (q) { if (c === '\\') i++; else if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; }
  return !!q;
}
// A test's comparisons become _tpCmp((left), 'op', (right)); && / || and
// brackets are kept, == and != are left as they are.
function _tpGuardTest(test) {
  const t = String(test);
  const parts = []; let last = 0;
  _tpScan(t, 0, (i, c, d) => {
    if (d === 0 && ((c === '&' && t[i + 1] === '&') || (c === '|' && t[i + 1] === '|'))) { parts.push(t.slice(last, i), t.slice(i, i + 2)); last = i + 2; }
    return false;
  });
  if (!parts.length) {
    const s = t.trim(), lead = t.slice(0, t.indexOf(s)), tail = t.slice(t.indexOf(s) + s.length);
    if (s[0] === '(' && _tpScan(s, 1, (j, c, d) => c === ')' && d === 0) === s.length - 1) return lead + '(' + _tpGuardTest(s.slice(1, -1)) + ')' + tail;
    let at = -1, op = '';
    _tpScan(t, 0, (i, c, d) => {
      if (d !== 0 || (c !== '<' && c !== '>')) return false;
      if (t[i + 1] === '=') { at = i; op = c + '='; return true; }
      if (t[i - 1] === '=' || t[i + 1] === '>' || t[i + 1] === '<') return false;
      at = i; op = c; return true;
    });
    return at < 0 ? t : `_tpCmp((${t.slice(0, at)}), '${op}', (${t.slice(at + op.length)}))`;
  }
  parts.push(t.slice(last));
  return parts.map((p, k) => (k % 2 ? p : _tpGuardTest(p))).join('');
}
// A result is a number or text (49v). Text is trimmed; empty text is no value.
function _tpResult(v) {
  if (typeof v === 'string') { const t = v.trim(); return t ? t : null; }
  return v;
}
// Has a value to show: a finite number or non-empty text.
function _tpHasVal(v) { return Number.isFinite(v) || (typeof v === 'string' && v !== ''); }
function _tpIsText(v) { return typeof v === 'string' && v !== ''; }

// Same evaluation as _tpEvaluate but records a per-aggregate breakdown (each
// SUM/AVG/MIN/MAX/COUNT call, the rows it spanned, and each row's value) so the
// "Show calculation" panel can show HOW a computed parameter got its number —
// the same transparency the Fox-Tg / density panels give. Returns
// { value, trace:[{op, terms:[{label,value}], result}] }.
function _tpTrace(formula, rows) {
  let fn;
  try { fn = _tpCompile(formula); } catch (_) { return { value: NaN, trace: [] }; }
  const safe = (rows || []).filter(Boolean);
  const trace = [];
  const rowLabel = r => (r && r.ing && !r.ing._isSubFormula && (r.ing.name || r.ing.uid))
    || (r && r.ing && r.ing._isSubFormula ? (r._subName || '(sub-formula)') : '(row)');
  const filteredFor = cf => { if (!cf) return safe; return safe.filter(r => { try { return !!cf(r); } catch { return false; } }); };
  const collect = (op, cf, ef) => {
    const subset = filteredFor(cf);
    const terms = subset.map(r => { let v; try { v = ef(r); } catch { v = undefined; } return { idx: safe.indexOf(r), label: rowLabel(r), value: (typeof v === 'number' && Number.isFinite(v)) ? v : null }; });
    return { op, terms };
  };
  const nums = c => c.terms.map(t => t.value).filter(v => v != null);
  const SUM = (cf, ef) => { const c = collect('SUM', cf, ef); const res = nums(c).reduce((a, b) => a + b, 0); trace.push({ ...c, result: res }); return res; };
  const AVG = (cf, ef) => { const c = collect('AVG', cf, ef); const a = nums(c); const res = a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN; trace.push({ ...c, result: res }); return res; };
  const MIN = (cf, ef) => { const c = collect('MIN', cf, ef); const a = nums(c); const res = a.length ? Math.min(...a) : NaN; trace.push({ ...c, result: res }); return res; };
  const MAX = (cf, ef) => { const c = collect('MAX', cf, ef); const a = nums(c); const res = a.length ? Math.max(...a) : NaN; trace.push({ ...c, result: res }); return res; };
  const COUNT = (cf) => { const subset = filteredFor(cf); trace.push({ op: 'COUNT', terms: subset.map(r => ({ idx: safe.indexOf(r), label: rowLabel(r), value: 1 })), result: subset.length }); return subset.length; };
  const _tpNum = x => (typeof x === 'number' ? x : (x == null || x === '' ? NaN : Number(x)));
  let value = NaN;
  const _tpHas = (field, lit) => {
    const want = String(lit == null ? '' : lit).trim().toLowerCase();
    const vals = Array.isArray(field) ? field : String(field == null ? '' : field).split('|');
    return vals.some(v => String(v).trim().toLowerCase() === want);
  };
  try { value = _tpResult(fn(SUM, AVG, AVG, MIN, MAX, COUNT, Math.PI, Math.E, _tpNum, _tpHas, _tpIF, _tpCmp)); } catch (_) {}
  return { value, trace };
}

// ---- Cross-parameter references ----
//
// A formula may reference another parameter's computed value by name in
// square brackets, e.g.
//   [Total cost] / [Total weight]
// This is distinct from the `ing['Custom Field']` accessor: an ingredient
// field access is always preceded by the `ing` token (with or without a
// dot), so a bare `[Name]` not preceded by `ing` is a parameter reference.
// References are resolved to numeric literals BEFORE compilation, so the
// downstream parser/evaluator is unchanged.

// Scan a raw formula for parameter references. Returns
// [{ name, start, end }] where start/end index the `[` and `]`.
// Skips `ing[...]` / `ing.[...]` ingredient-field accesses, and brackets inside
// quoted text ('Grade [A]' is text, not a reference, 51k). A quote inside a
// reference ([Supplier's grade]) doesn't open text: the reference is read whole.
function _tpScanParamRefs(formula) {
  const s = String(formula || '');
  const refs = [];
  let q = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c !== '[') continue;
    // An ingredient access has `ing` (optionally `ing.`) immediately before
    // the bracket — skip those; everything else is a parameter reference.
    if (/(^|[^A-Za-z0-9_])ing\s*\.?\s*$/.test(s.slice(0, i))) continue;
    const close = s.indexOf(']', i + 1);
    if (close < 0) break; // unterminated — let the compiler surface it
    const name = s.slice(i + 1, close).trim().replace(/^['"]|['"]$/g, '').trim();
    refs.push({ name, start: i, end: close });
    i = close;
  }
  return refs;
}

// Replace each `[Param Name]` with its numeric value from valueMap (keyed
// by lowercased name). Unknown refs become NaN so the result reads ERR
// rather than silently computing against 0. Wrapped in parens to preserve
// arithmetic precedence (e.g. negative values).
function _tpSubstituteParamRefs(formula, valueMap) {
  const refs = _tpScanParamRefs(formula);
  if (!refs.length) return formula;
  const s = String(formula || '');
  let out = '', cursor = 0;
  for (const r of refs) {
    out += s.slice(cursor, r.start);
    const v = valueMap[r.name.toLowerCase()];
    out += '(' + (Number.isFinite(v) ? v : _tpIsText(v) ? JSON.stringify(v) : 'NaN') + ')';
    cursor = r.end + 1;
  }
  return out + s.slice(cursor);
}

// Evaluate a whole list of parameters together, resolving cross-references
// in dependency order. Returns a map { [paramId]: { value, error, name } }.
// Dependency cycles, unknown references, and non-numeric dependencies each
// yield a readable error on the affected parameter (mirroring the per-cell
// ERR rendering) without throwing.
function _tpEvaluateAll(params, rows) {
  const list = (params || []).filter(p => p && p.id);
  const byName = {};
  list.forEach(p => { if (p.name) byName[String(p.name).trim().toLowerCase()] = p; });

  const results = {};         // paramId -> { value, error, name }
  const visiting = {};        // paramId -> true while on the resolution stack

  function resolve(p) {
    if (results[p.id]) return results[p.id];
    if (visiting[p.id]) {
      return (results[p.id] = { value: null, error: 'Circular reference', name: p.name });
    }
    visiting[p.id] = true;

    const valueMap = {};
    let depError = '', needsDensity = null;
    for (const ref of _tpScanParamRefs(p.formula)) {
      const key = ref.name.toLowerCase();
      const dep = byName[key];
      if (!dep) { depError = depError || `Unknown parameter [${ref.name}]`; continue; }
      if (dep.id === p.id) { depError = depError || 'Circular reference'; continue; }
      const dr = resolve(dep);
      if (dr.needsDensity) { needsDensity = dr.needsDensity; continue; }
      if (dr.error) { depError = depError || `[${ref.name}] → ${dr.error}`; continue; }
      if (!_tpHasVal(dr.value)) { depError = depError || `[${ref.name}] has no value`; continue; }
      valueMap[key] = dr.value;
    }

    // Reads the recipe's rows while some are mL with no density: no value, and the ingredients to fix.
    if (!needsDensity && rows && rows.needsDensity && /\b(row|ing)\./i.test(String(p.formula || ''))) needsDensity = rows.needsDensity;
    let res;
    if (depError) {
      res = { value: null, error: depError, name: p.name };
    } else if (needsDensity) {
      res = { value: null, error: '', name: p.name, needsDensity };
    } else {
      try {
        const substituted = _tpSubstituteParamRefs(p.formula, valueMap);
        res = { value: _tpEvaluate(substituted, rows), error: '', name: p.name };
        // Text is a claim (49w): none while an ingredient it reads, here or
        // through a [Parameter], has no value ("Sugar free" from no data).
        if (_tpIsText(res.value) && incomplete(p)) res = { value: null, error: '', name: p.name, held: true };
        // A dry-film ratio (PVC) with a binder left out reads high and believable: 100 % with no binder counted
        // (DF-1215b M2). No number until every row's dry volume is there.
        else if (_tpHasVal(res.value) && _tpDryGap(p.formula, rows)) res = { value: null, error: '', name: p.name, held: true };
      } catch (e) {
        res = { value: null, error: e.message || 'eval error', name: p.name };
      }
    }
    delete visiting[p.id];
    return (results[p.id] = res);
  }
  const _inc = {};
  function incomplete(p, seen) {
    if (p.id in _inc) return _inc[p.id];
    seen = seen || new Set();
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    let out = false;
    try { out = !!_tpMissingNote(_tpMissingInputs(p.formula, rows)); } catch (_) {}
    if (!out) for (const ref of _tpScanParamRefs(p.formula)) {
      const dep = byName[ref.name.toLowerCase()];
      if (dep && dep.id !== p.id && incomplete(dep, seen)) { out = true; break; }
    }
    return (_inc[p.id] = out);
  }

  list.forEach(resolve);
  return results;
}

// Build the row set the evaluator iterates. Sub-formula rows are
// included (so `SUM(row.amount)` is correct); their `ing` carries what rolls
// up from their own composition by mass: the reactive groups and the
// per-mass fields (_tpSubRollup). Density, Tg, HLB and class-based sums
// (PVC, VOC) don't add by mass, so those still skip a premix and say so. Custom
// ingredient fields are flattened into `ing.{name}` alongside the
// standard fields, with numeric coercion when the string parses.
function _tpBuildRows(composition) {
  const rows = [];
  // A part marked Not mixed in (a wick, a jar) is no share of the mix in any unit (27f), so no expression, label
  // or reactive sum reads it (12-04). A kit where every row is marked keeps them all.
  if (typeof flMixRows === 'function') composition = flMixRows(composition || []);
  (composition || []).forEach(c => {
    if (!c) return;
    const amount = parseFloat(c.amount);
    const base = {
      amount: Number.isFinite(amount) ? amount : 0,
      unit: c.unit || '',
      role: c.role || '',
      // As typed on the composition row — the "Show calc" table shows it next
      // to the wt% the expressions actually see. Never read by the math.
      _entered: { amount: c.amount, unit: c.unit || '' },
    };
    if (c.ingredientId) {
      const ing = db.ingredients.find(i => i.id === c.ingredientId);
      // _cfUnits: each custom field's unit label (lower-case name → unit). The
      // math never reads it; _tpMissingInputs uses it to flag mixed units.
      const _cfUnits = {};
      ((ing && ing.customFields) || []).forEach(f => { if (f && f.name && f.unit) _cfUnits[String(f.name).trim().toLowerCase()] = String(f.unit).trim(); });
      // Counted in pieces (2 eggs): weighed through the ingredient's weight per piece, like grams (12-04).
      const pc = typeof flIsPieceUnit === 'function' && flIsPieceUnit(c.unit);
      const pieceKg = pc && typeof flPieceRowKg === 'function' ? flPieceRowKg(c) : null;
      rows.push({ ...base, ing: _tpIngredientView(ing), _srcIng: ing || null, _cfUnits, ...(pc ? { _piece: true, _pieceKg: pieceKg } : {}) });
    } else if (c.formulationId) {
      // Sub-formula row: amount/role still meaningful, but no ing.* props.
      // For chemistry-aware aggregations (NV, OHV, PVC), treat as opaque
      // — the user can either flatten the recipe or attach the relevant
      // properties to the sub-formula's parent representation later.
      const sub = db.formulations.find(g => g.id === c.formulationId);
      // Reactive groups pass through (js/reactive.js, step 4): a premix or a kit's Part A / B carries its own
      // composition's ing.epoxy … ing.vinyl, mass-weighted. Every other field stays absent on it.
      const rx = (sub && typeof flRxSubViewFields === 'function') ? flRxSubViewFields(sub) : {};
      // Per-field rules (Jun, 28 Oct): the fields that add up by mass roll up too (_tpSubRollup).
      const roll = sub ? _tpSubRollup(sub) : { fields: {}, units: {} };
      // Counted in pieces (2 candles): weighed through the sub-formula's one piece, like an ingredient's (12-04).
      const pc = typeof flIsPieceUnit === 'function' && flIsPieceUnit(c.unit);
      const pieceKg = pc && typeof flPieceRowKg === 'function' ? flPieceRowKg(c) : null;
      rows.push({ ...base, ing: _tpCiView({ _isSubFormula: true, ...roll.fields, ...rx }), _cfUnits: roll.units, _srcSub: c.formulationId, _subName: (sub && sub.name) || 'sub-formula', ...(pc ? { _piece: true, _pieceKg: pieceKg } : {}) });
    }
  });
  // ABSOLUTE rows (a batch's as-prepared composition: 215.9 g water, 6.6 mL
  // sucrose…) are put on the SAME basis the formula's expressions were written
  // for — wt% of the total logged mass, summing to 100 — before any expression
  // sees them. Theoretical parameters are intensive (g/100 g, kcal/100 g,
  // USD/kg), and every stock expression assumes Σ row.amount = 100, so raw
  // grams (or worse, raw mL) reported the shake's protein as 16.8 "g/100 g" on
  // a 250 mL batch (2026-09-13). Volume rows convert via the ROW's own density
  // (sub-formula: its planning density) — never the formula's. Percent rows,
  // and any set where one absolute row can't resolve, are left untouched.
  const isM = u => (typeof isMassUnit === 'function') && isMassUnit(u);
  const isV = u => (typeof isVolUnit === 'function') && isVolUnit(u);
  // Pieces: weighed ones join the absolute rows. One that can't be weighed (no weight per piece), or any piece in a
  // % recipe (mixed basis), gives the expressions no value and is named, never read as 2 wt% (12-04). A set of
  // nothing but unweighed pieces stays as typed.
  const pieces = rows.filter(r => r._piece);
  const unweighed = [];
  if (pieces.length && pieces.length < rows.length) {
    const pct = rows.some(r => !r._piece && /^(wt\s*%|%|w\/w|vol\s*%)/i.test(String(r.unit || 'wt%').trim()));
    const nm = r => (r.ing && r.ing._isSubFormula ? r._subName : r.ing && r.ing.name) || '(unnamed)';
    pieces.forEach(r => {
      if (pct) unweighed.push(nm(r) + _TP_PIECE_PCT);
      else if (r._pieceKg == null) unweighed.push(nm(r) + _TP_PIECE_NOWT);
    });
  }
  const abs = rows.filter(r => isM(r.unit) || isV(r.unit) || (r._piece && r._pieceKg != null && !unweighed.length));
  if (unweighed.length) {
    Object.defineProperty(rows, 'needsDensity', { value: unweighed, enumerable: false });
  } else if (abs.length && typeof massToKg === 'function' && typeof volToL === 'function') {
    const noDensity = [];
    const grams = abs.map(r => {
      if (r._piece) return r._pieceKg * 1000;
      if (isM(r.unit)) { const f = massToKg(r.unit); return (f != null) ? r.amount * f * 1000 : null; }
      const L = volToL(r.unit);
      let d = null;
      if (r._srcIng && typeof _densityToKgPerL === 'function') d = _densityToKgPerL(r._srcIng.density, r._srcIng.densityUnit);
      else if (r._srcSub && typeof _rolledUpDensity === 'function') { const sub = db.formulations.find(g => g.id === r._srcSub); d = sub ? _rolledUpDensity(sub) : null; }
      const ok = L != null && d != null && isFinite(d) && d > 0;
      if (!ok && r.amount > 0) noDensity.push(r._srcIng ? (r._srcIng.name || '(unnamed)') : (r._subName || 'sub-formula'));
      return ok ? r.amount * L * d * 1000 : null;
    });
    const total = grams.reduce((a, g) => a + (g || 0), 0);
    if (grams.every(g => g != null && isFinite(g)) && total > 0) {
      abs.forEach((r, i) => { r.amount = (grams[i] / total) * 100; r.unit = 'wt%'; });
    } else if (noDensity.length) {
      // A volume row with no density leaves every row as typed, and an expression would read raw mL as if it were
      // wt% (Jun, 1 Nov). Said here, so _tpEvaluateAll gives those parameters no value instead.
      Object.defineProperty(rows, 'needsDensity', { value: [...new Set(noDensity)], enumerable: false });
    }
  }
  _tpHarmonizeUnits(rows);
  rows.forEach(r => { delete r._srcIng; delete r._srcSub; delete r._piece; delete r._pieceKg; });
  return rows;
}

// One unit per field before any formula reads it (49z). Custom fields are
// typed per ingredient, so sodium in mg/100g on one and g/100g on another was
// off by 1000× (17g only flagged it). Within a family the value is converted:
// mass per mass (%, g/100g, mg/100g, g/kg, mg/kg, ppm, ppb …) and energy per
// mass (kcal/100g, kJ/100g …). The target is the field's usual unit when the
// presets read it in one (sodium mg/100g, protein g/100g, solids %), else the
// unit most of these rows already use. Rows with no unit are left as they are;
// units from different families stay mixed and are still flagged.
// Same starters as js/views/ingredients.js CUSTOM_FIELD_STARTERS.
const _TP_USUAL_UNIT = { protein: 'g/100g', carb: 'g/100g', fat: 'g/100g', sugar: 'g/100g', fiber: 'g/100g', sodium: 'mg/100g', solids: '%' };
const _TP_UNIT_FAMILY = {
  // grams of the thing per gram of ingredient
  '%': ['m', 0.01], 'wt%': ['m', 0.01], '%w/w': ['m', 0.01], 'w/w%': ['m', 0.01], 'w/w': ['m', 0.01], 'g/100g': ['m', 0.01],
  'mg/100g': ['m', 1e-5], 'µg/100g': ['m', 1e-8], 'g/kg': ['m', 1e-3], 'mg/g': ['m', 1e-3], 'g/g': ['m', 1],
  'mg/kg': ['m', 1e-6], 'µg/g': ['m', 1e-6], 'ppm': ['m', 1e-6], 'µg/kg': ['m', 1e-9], 'ppb': ['m', 1e-9],
  // kJ per gram
  'kj/g': ['e', 1], 'kj/100g': ['e', 0.01], 'kj/kg': ['e', 0.001], 'kcal/g': ['e', 4.184], 'kcal/100g': ['e', 0.04184], 'kcal/kg': ['e', 0.004184], 'cal/g': ['e', 0.004184],
};
function _tpUnitKey(u) {
  return String(u || '').trim().toLowerCase().replace(/\s+/g, '').replace(/^(mc|u)g/, 'µg').replace(/\/(mc|u)g/, '/µg');
}
function _tpUnitFactor(u) { return _TP_UNIT_FAMILY[_tpUnitKey(u)] || null; }
function _tpHarmonizeUnits(rows) {
  const fields = new Set();
  rows.forEach(r => Object.keys(r._cfUnits || {}).forEach(k => fields.add(k)));
  const done = [];
  fields.forEach(lk => {
    const withUnit = rows.filter(r => r._cfUnits && r._cfUnits[lk] && r.ing && typeof r.ing[lk] === 'number' && Number.isFinite(r.ing[lk]));
    const units = [...new Set(withUnit.map(r => r._cfUnits[lk]))];
    if (units.length < 2) return;
    // One unit, two spellings (ug/100g, µg/100g): one label, nothing to convert.
    if (new Set(units.map(_tpUnitKey)).size < 2) { withUnit.forEach(r => { r._cfUnits[lk] = units[0]; }); return; }
    const fams = new Set(units.map(u => (_tpUnitFactor(u) || ['?' + u])[0]));
    if (fams.size !== 1 || [...fams][0][0] === '?') return;   // not one convertible family: stays flagged
    const usual = _TP_USUAL_UNIT[lk];
    let target = usual && _tpUnitFactor(usual) && _tpUnitFactor(usual)[0] === [...fams][0] ? usual : null;
    if (!target) {
      // Counted by unit, not spelling (ug/100g = µg/100g); the unit's own spelling wins a tie.
      const n = {}, order = [];
      withUnit.forEach(r => { const k = _tpUnitKey(r._cfUnits[lk]); if (!(k in n)) { n[k] = 0; order.push(k); } n[k]++; });
      const key = order.slice().sort((a, b) => (n[b] - n[a]) || order.indexOf(a) - order.indexOf(b))[0];
      const spell = units.filter(u => _tpUnitKey(u) === key);
      target = spell.find(u => u.replace(/\s+/g, '') === key) || spell[0];
    }
    const tf = _tpUnitFactor(target)[1];
    const moved = [];
    withUnit.forEach(r => {
      const u = r._cfUnits[lk];
      if (_tpUnitKey(u) === _tpUnitKey(target)) { r._cfUnits[lk] = target; return; }
      const key = Object.keys(r.ing).find(k => k.toLowerCase() === lk);
      if (!key) return;
      r.ing[key] = +(r.ing[key] * _tpUnitFactor(u)[1] / tf).toPrecision(12);
      r._cfUnits[lk] = target;
      moved.push({ name: r.ing._isSubFormula ? (r._subName || 'sub-formula') : (r.ing.name || '(unnamed)'), from: u });
    });
    if (moved.length) done.push({ field: lk, to: target, rows: moved });
  });
  if (done.length) Object.defineProperty(rows, 'unitConversions', { value: done, enumerable: false, configurable: true });
}

// A premix's fields for its row in the parent (Jun, 28 Oct: "yes to per-field rules"). A field rolls up as the
// mass-weighted mean over the premix's rows when it adds by mass: a custom field in a per-mass unit (%, g/100 g,
// mg/kg, ppm, mg KOH/g …), or a known per-mass name with no unit (solids, NV %, protein, fat …). Only when every row
// with an amount has a number for it, in one unit: a premix with a solvent missing its solids is still "not
// counted", as before. Not rolled: density (by volume), Tg, HLB, purity, cost, text fields. Nested premixes roll up
// through _tpBuildRows; a cycle rolls up nothing.
const _TP_MASS_UNIT = /^(%|wt\s*%|%\s*w\/w|w\/w\s*%?|g\s*\/\s*100\s*g|mg\s*\/\s*100\s*g|[µu]g\s*\/\s*100\s*g|g\s*\/\s*kg|mg\s*\/\s*kg|ppm|ppb|mg\s*koh\s*\/\s*g|meq\s*\/\s*g|mmol\s*\/\s*g|k?(?:cal|j)\s*\/\s*(?:100\s*)?(?:g|kg))$/i;
// Energy per mass (kcal/100 g, kJ/100 g …) adds by mass too: a premix's calories reach the parent's label (12-04).
// Before, a cookie made 80 % from a dough premix lost the dough's calories, and the label rebuilt them from protein.
const _TP_MASS_NAMES = new Set(['solids', 'nv', 'nv %', 'nv%', 'non-volatiles', 'nonvolatiles', 'protein', 'fat', 'carb', 'carbs', 'carbohydrate', 'sugar', 'sugars', 'sodium', 'salt', 'fiber', 'fibre', 'ash', 'moisture',
  'sat_fat', 'trans_fat', 'added_sugar', 'cholesterol', 'calcium', 'iron', 'potassium', 'vit_d', 'atwater',
  'volume', 'pigmentvolume', 'dryvolume', 'volatileorganic', 'nonvolatile', 'voc %', 'energy', 'calories', 'kcal']);   // per gram, so they add by mass (PVC, VOC through a premix)
const _TP_NOT_ROLLED = new Set(['density', 'mw', 'cost', 'purity', 'stock', 'reorder', 'tg', 'hlb', 'taxonid']);
const _tpSubStack = new Set();
// Inside _tpWithSubMemo each premix rolls up once: a Solve rebuilds the same rows ~80 times with only the top-level
// amounts moving, and recomputing every premix took 60–85 ms a keystroke at 3–5 premixes (sweep, 29 Oct).
let _tpSubMemo = null;
function _tpWithSubMemo(fn) {
  if (_tpSubMemo) return fn();
  _tpSubMemo = new Map();
  try { return fn(); } finally { _tpSubMemo = null; }
}
function _tpSubRollup(sub) {
  if (!_tpSubMemo || !sub || !sub.id || _tpSubStack.has(sub.id)) return _tpSubRollupCalc(sub);
  if (!_tpSubMemo.has(sub.id)) _tpSubMemo.set(sub.id, _tpSubRollupCalc(sub));
  const m = _tpSubMemo.get(sub.id);
  return { fields: { ...m.fields }, units: { ...m.units } };
}
function _tpSubRollupCalc(sub) {
  const none = { fields: {}, units: {} };
  if (!sub || !sub.id || _tpSubStack.has(sub.id)) return none;
  _tpSubStack.add(sub.id);
  try {
    const rows = _tpBuildRows(sub.composition || []).filter(r => r && r.amount > 0 && r.ing && !r.ing._missing);
    const total = rows.reduce((t, r) => t + r.amount, 0);
    if (!rows.length || !(total > 0)) return none;
    const keys = new Set();
    rows.forEach(r => Object.keys(r.ing).forEach(k => { if (k[0] !== '_') keys.add(k); }));
    const out = { fields: {}, units: {} };
    keys.forEach(k => {
      const lk = k.toLowerCase();
      if (_TP_NOT_ROLLED.has(lk) || _TP_TEXT_FIELDS.has(lk) || (typeof FL_RX_GROUPS !== 'undefined' && FL_RX_GROUPS[k])) return;
      const units = new Set(rows.map(r => (r._cfUnits && r._cfUnits[lk]) || ''));
      if (units.size > 1) return;   // mixed units: not one quantity
      const unit = [...units][0];
      if (!(unit ? _TP_MASS_UNIT.test(unit.trim()) : _TP_MASS_NAMES.has(lk))) return;
      let t = 0;
      for (const r of rows) { const v = r.ing[k]; if (typeof v !== 'number' || !Number.isFinite(v)) return; t += r.amount * v; }
      out.fields[k] = t / total;
      if (unit) out.units[lk] = unit;
    });
    return out;
  } finally { _tpSubStack.delete(sub.id); }
}

// Project an ingredient onto the flat `ing.X` namespace the formula
// language uses. Standard fields are exposed under their canonical
// names; custom fields are merged in by name with numeric coercion
// when the value parses as a number.
//
// Lookups are case-insensitive: a formula written `ing.Solids` resolves
// to the same field as `ing.solids` and `ing['SOLIDS']`. This matches
// the expectation set by Excel cell references, ChemDraw / RDKit
// property names, and pretty much every spreadsheet-like tool a lab
// user has touched. Case-sensitivity here was producing silent zeros
// on harmless typos and was the wrong default.
function _tpIngredientView(ing) {
  if (!ing) return { _missing: true };
  const out = {
    uid: ing.uid || '',
    name: ing.name || '',
    chemicalName: ing.chemicalName || '',
    chemical: ing.chemicalName || '',   // alias: the column reads "Chemical Name"
    cas: ing.cas || '',
    grade: ing.grade || '',
    supplier: ing.supplier || '',
    catalog: ing.catalog || '',
    state: ing.state || '',
    function: ing.function || '',
    storage: ing.storage || '',
    // Tier 1 expansion fields — flatten nested sub-objects so the
    // predicate language can reach them without dotted access:
    //   class == 'sequence' AND sequence contains 'KTTKS'
    //   taxon contains 'Centella' OR taxonId == 13954
    class: ing.ingredientClass || '',
    inchiKey: ing.inchiKey || '',
    sequence: ing.sequence?.raw || '',
    sequenceType: ing.sequence?.type || '',
    taxon: ing.taxon?.scientificName || '',
    taxonId: ing.taxon?.ncbiId != null ? Number(ing.taxon.ncbiId) : null,
  };
  // Numeric standard fields — coerce defensively
  const num = (v) => {
    const n = typeof v === 'number' ? v : (v != null && !isNaN(parseFloat(v)) ? parseFloat(v) : null);
    return n;
  };
  out.density = num(ing.density);
  // DF-1215b M3: the form's Solids field. Only when set, so an empty one never hides a custom field "Solids" (any case).
  if (num(ing.solids) != null) out.solids = num(ing.solids);
  out.mw      = num(ing.mw);
  out.cost    = (typeof flCostHidden === 'function' && flCostHidden()) ? null   // 0267: a Viewer with cost hidden
    : num(ing.cost && typeof ing.cost === 'object' ? ing.cost.value : ing.cost);
  out.purity  = num(ing.purity);   // % active — filterable (purity < 90) + usable in theo formulas (ing.purity)
  out.stock   = num(ing.stockOnHand);        // on-hand — filterable (stock < 100) [also on the Inventory view]
  out.reorder = num(ing.reorderThreshold);   // reorder point — filterable (stock <= reorder)
  out.tg      = (typeof _ingTg === 'function') ? _ingTg(ing) : num(ing.tg);   // glass transition °C (any class) — filterable (tg < 50) + usable in theo formulas (ing.tg)
  out.hlb     = (typeof _ingHlb === 'function') ? _ingHlb(ing) : num(ing.surfactantDetails ? ing.surfactantDetails.hlb : ing.hlb);   // HLB (surfactants) — filterable (hlb < 10) + usable in theo formulas (ing.hlb), e.g. Blend HLB preset
  // Reactive groups (js/reactive.js): ing.epoxy … ing.vinyl in meq/g, 0 when absent so a solvent adds nothing to
  // the Reactive presets' sums; the datasheet terms (ing.eew, ing.ohv, ing.ncoPct …) null when absent, so
  // `eew < 200` skips ingredients without one. Custom fields below still win on a name clash.
  if (typeof flRxViewFields === 'function') Object.assign(out, flRxViewFields(ing));
  // Fragrance (js/fragrance.js): ing.fragranceAllergens (the allergens it contains, by label name) and ing.ifra5A …
  // (its max % in that IFRA category), so `fragranceAllergens contains linalool` and `ifra5A < 0.5` filter the list.
  if (typeof flFrViewFields === 'function') Object.assign(out, flFrViewFields(ing));
  (ing.customFields || []).forEach(cf => {
    if (!cf || !cf.name) return;
    const raw = cf.value;
    const n = num(raw);
    if (cf.name === '__proto__') return;   // would set the prototype, not a field
    out[cf.name] = (n !== null && raw !== null && raw !== '') ? n : raw;
  });
  // Per gram, for PVC and VOC (28 Oct): volume (mL/g), pigment volume, dry volume, volatile organic mass (g/g). They
  // add by mass, so they roll up through a premix (_tpSubRollup) where the old class-filtered sums could not.
  //   pigment / filler / extender (class pigment, or that function): all of it is pigment and dry
  //   a solvent (function Solvent; water is not a VOC): all of it volatile, none dry
  //   anything else: dry by its solids (ing.solids or 'NV %'), volatile organic only by a 'VOC %' field
  Object.assign(out, _tpPerGramFields(ing, out), Object.fromEntries(Object.entries(out).filter(([k]) => _TP_PER_GRAM.has(k))));
  // Food factors (61i, food labels phase 2): ing.atwater is this ingredient's energy in kcal/100 g by ITS OWN calorie
  // factors (kept from Look up in USDA as ing.fdc.factors), the general 4 / 9 / 4 where it has none; empty unless
  // protein, fat and carb are all filled. ing.nFactor is its nitrogen-to-protein factor, 6.25 where it has none.
  // Per mass, so ing.atwater rolls up through a premix. A custom field of the same name wins.
  const _ff = _tpFoodFactorFields(ing);
  Object.keys(_ff).forEach(k => { if (!Object.keys(out).some(o => o.toLowerCase() === k.toLowerCase())) out[k] = _ff[k]; });
  // Wrap in a Proxy that does case-insensitive property reads. Bracket
  // form `ing['Solids']` and dotted form `ing.Solids` both flow through
  // here, so a single hook covers every access path the formula language
  // emits. Iteration (Object.keys, JSON.stringify) still sees the
  // original-cased keys — only get/has are normalized.
  return _tpCiView(out);
}

// Case-insensitive, own-fields-only view of a flat field object (ing.Solids = ing.solids; nothing inherited).
function _tpCiView(out) {
  const lowerIndex = {};
  Object.keys(out).forEach(k => { lowerIndex[k.toLowerCase()] = k; });
  // OWN fields only (17m): `prop in target` also answered for what every object
  // inherits, so ing['constructor'] handed a formula the Object constructor —
  // and from there Function, i.e. any code. A field is data; nothing else is
  // reachable through ing.
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  return new Proxy(out, {
    get(target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (own(target, prop)) return target[prop];
      const canon = own(lowerIndex, prop.toLowerCase()) ? lowerIndex[prop.toLowerCase()] : null;
      return canon != null ? target[canon] : undefined;
    },
    has(target, prop) {
      if (typeof prop !== 'string') return false;
      return own(target, prop) || own(lowerIndex, prop.toLowerCase());
    },
  });
}

const _TP_FIELD_NEEDS = { volume: 'density', pigmentvolume: 'density', dryvolume: 'density', solids: 'solids' };
const _TP_GENERAL_FACTORS = { protein: 4, fat: 9, carb: 4, nitrogen: 6.25 };
// The ingredient's factors: its own where Look up in USDA kept them, the general ones otherwise. `own` says which.
function _tpFoodFactors(ing) {
  const f = (ing && ing.fdc && ing.fdc.factors) || {};
  const ok = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const kcalOwn = ok(f.protein) && ok(f.fat) && ok(f.carb);   // all three or none: never a mix of the two systems
  return {
    protein: kcalOwn ? f.protein : _TP_GENERAL_FACTORS.protein,
    fat: kcalOwn ? f.fat : _TP_GENERAL_FACTORS.fat,
    carb: kcalOwn ? f.carb : _TP_GENERAL_FACTORS.carb,
    nitrogen: ok(f.nitrogen) ? f.nitrogen : _TP_GENERAL_FACTORS.nitrogen,
    own: kcalOwn, ownNitrogen: ok(f.nitrogen),
  };
}
function _tpFoodFactorFields(ing) {
  const fx = _tpFoodFactors(ing);
  // The three macros in g/100 g, whatever unit the field carries (mg/100g, %, g/kg …).
  const per100 = (name) => {
    const cf = (ing.customFields || []).find(c => c && String(c.name || '').trim().toLowerCase() === name);
    if (!cf || cf.value == null || cf.value === '') return null;
    const v = typeof cf.value === 'number' ? cf.value : parseFloat(cf.value);
    if (!Number.isFinite(v)) return null;
    const u = String(cf.unit || '').trim();
    if (!u) return v;
    const fam = _tpUnitFactor(u);
    return fam && fam[0] === 'm' ? v * fam[1] * 100 : null;
  };
  const p = per100('protein'), f = per100('fat'), c = per100('carb');
  return {
    atwater: (p != null && f != null && c != null) ? +(fx.protein * p + fx.fat * f + fx.carb * c).toPrecision(12) : null,
    nFactor: fx.nitrogen,
    // For Show calc's note (never read by the math; "_" fields don't roll up): the ingredient's own factors, if any.
    _fxKcal: fx.own ? [fx.protein, fx.fat, fx.carb] : null,
    _fxN: fx.ownNitrogen ? fx.nitrogen : null,
  };
}
const _TP_PER_GRAM = new Set(['volume', 'pigmentVolume', 'dryVolume', 'volatileOrganic', 'nonVolatile']);   // a custom field of the same name wins
function _tpPerGramFields(ing, view) {
  const d = (typeof _densityToKgPerL === 'function') ? _densityToKgPerL(ing.density, ing.densityUnit) : (parseFloat(ing.density) || null);
  const vol = d > 0 ? 1 / d : null;   // kg/L = g/mL, so 1/d is mL per g
  const labels = String(ing.function || '').toLowerCase().split('|').map(x => x.trim());
  const pigment = String(ing.ingredientClass || '').toLowerCase() === 'pigment' || labels.some(x => /^(pigment|filler|extender)\b/.test(x));
  const water = String(ing.cas || '').trim() === '7732-18-5' || /^(water|aqua)\b/i.test(String(ing.name || '').trim());
  // A coalescent (and any co-solvent) leaves the film and counts as VOC, like a solvent: a paint's TMPMIB
  // was reading as non-volatile and out of the VOC (dogfood 25 Dec).
  const solvent = !pigment && labels.some(x => /\b(solvent|co-?solvent|coalescent)\b/.test(x));
  // Any case: a custom field "Solids" sits on view.Solids (DF-1215b QA: PVC was held as "missing solids" beside it).
  const _keys = Object.keys(view);
  const _pick = re => { const k = _keys.find(x => re.test(x.trim())); const v = k ? view[k] : null; return typeof v === 'number' && Number.isFinite(v) ? v : null; };
  const solids = [_pick(/^solids$/i), _pick(/^nv\s*%?$/i), _pick(/^non-?volatiles?$/i)].find(v => v != null);
  const vocPct = typeof view['VOC %'] === 'number' ? view['VOC %'] : null;
  return {
    volume: vol,
    pigmentVolume: pigment ? vol : 0,
    dryVolume: pigment ? vol : (solvent || water) ? 0 : (solids != null && vol != null ? vol * solids / 100 : null),
    volatileOrganic: vocPct != null ? vocPct / 100 : (solvent && !water) ? 1 : 0,
    // Non-volatile share of a gram, read the way PVC reads dry volume: pigments, fillers and extenders stay
    // whole, water and solvents leave, everything else needs its Solids. A weighted mean of Solids alone read a
    // 53.8 % paint as 5.5 %, because pigments and additives without the field counted as zero (dogfood 25 Dec).
    nonVolatile: pigment ? 1 : (solvent || water) ? 0 : (solids != null ? solids / 100 : null),
  };
}

// Resolve the effective parameter list for a batch. Batches inherit
// from formula unless overridden. Mirrors the Procedure pattern
// (batch.stepsOverride wins when present).
function _tpEffectiveParams(entityType, entity) {
  if (!entity) return [];
  if (entityType === 'batch') {
    if (Array.isArray(entity.theoreticalParamsOverride)) return entity.theoreticalParamsOverride;
    const f = db.formulations.find(x => x.id === entity.formulationId);
    return (f && Array.isArray(f.theoreticalParameters)) ? f.theoreticalParameters : [];
  }
  // formulation
  return Array.isArray(entity.theoreticalParameters) ? entity.theoreticalParameters : [];
}

// Resolve the composition rows for evaluation. For a batch with a
// non-empty actualComposition, that's the source of truth (the actual
// mix the lab made); otherwise fall back to the parent formula's
// proposal. For a formulation, always its own composition.
function _tpEffectiveComposition(entityType, entity) {
  if (entityType === 'batch') {
    if (Array.isArray(entity.actualComposition) && entity.actualComposition.length) {
      return { source: 'actual', rows: entity.actualComposition };
    }
    const f = db.formulations.find(x => x.id === entity.formulationId);
    return { source: 'proposal', rows: f ? (f.composition || []) : [] };
  }
  return { source: 'proposal', rows: entity.composition || [] };
}

// ---- CRUD ----
function addTheoreticalParam(entityType, entityId, paramData) {
  if (entityType === 'formulation') {
    const f = db.formulations.find(x => x.id === entityId);
    if (!f) return null;
    const list = Array.isArray(f.theoreticalParameters) ? [...f.theoreticalParameters] : [];
    list.push({ id: uid(), ...paramData });
    updateFormulation(f.id, { theoreticalParameters: list });
    return list[list.length - 1];
  }
  if (entityType === 'batch') {
    const b = getBatch(entityId);
    if (!b) return null;
    const list = Array.isArray(b.theoreticalParamsOverride)
      ? [...b.theoreticalParamsOverride]
      : [..._tpEffectiveParams('batch', b)]; // start the override from inherited list
    list.push({ id: uid(), ...paramData });
    updateBatch(b.id, { theoreticalParamsOverride: list });
    return list[list.length - 1];
  }
  return null;
}

function updateTheoreticalParam(entityType, entityId, paramId, paramData) {
  if (entityType === 'formulation') {
    const f = db.formulations.find(x => x.id === entityId);
    if (!f) return null;
    const list = (f.theoreticalParameters || []).map(p =>
      p.id === paramId ? { ...p, ...paramData } : p);
    updateFormulation(f.id, { theoreticalParameters: list });
    return list.find(p => p.id === paramId);
  }
  if (entityType === 'batch') {
    const b = getBatch(entityId);
    if (!b) return null;
    const base = Array.isArray(b.theoreticalParamsOverride)
      ? b.theoreticalParamsOverride
      : _tpEffectiveParams('batch', b);
    const list = base.map(p => p.id === paramId ? { ...p, ...paramData } : p);
    updateBatch(b.id, { theoreticalParamsOverride: list });
    return list.find(p => p.id === paramId);
  }
  return null;
}

function deleteTheoreticalParam(entityType, entityId, paramId) {
  if (entityType === 'formulation') {
    const f = db.formulations.find(x => x.id === entityId);
    if (!f) return;
    const list = (f.theoreticalParameters || []).filter(p => p.id !== paramId);
    updateFormulation(f.id, { theoreticalParameters: list });
    return;
  }
  if (entityType === 'batch') {
    const b = getBatch(entityId);
    if (!b) return;
    const base = Array.isArray(b.theoreticalParamsOverride)
      ? b.theoreticalParamsOverride
      : _tpEffectiveParams('batch', b);
    const list = base.filter(p => p.id !== paramId);
    updateBatch(b.id, { theoreticalParamsOverride: list });
  }
}

// Modal-based confirm wrapper for the per-row delete button (replaces an
// inline confirm() in the onclick, which the embedded webview suppresses).
function confirmDeleteTheoreticalParam(entityType, entityId, pId, pName) {
  confirmDataAction({
    title: `Delete "${esc(pName || 'this parameter')}"?`,
    message: '',
    confirmLabel: 'Delete',
    danger: true,
    onConfirm: () => {
      deleteTheoreticalParam(entityType, entityId, pId);
      if (entityType === 'batch') renderBatchDetail(entityId);
      else renderFormulationDetail(entityId);
    }
  });
}

function resetBatchTheoreticalParams(batchId, _confirmed) {
  if (!_confirmed) { confirmDataAction({ title: 'Reset parameters', message: "Discard this batch's parameter overrides and inherit the formula's parameters again?", confirmLabel: 'Reset', danger: true, onConfirm: () => resetBatchTheoreticalParams(batchId, true) }); return; }
  const b = getBatch(batchId);
  if (!b) return;
  // Use direct write to clear the field (updateBatch merges, doesn't delete)
  const i = db.batches.findIndex(x => x.id === batchId);
  if (i >= 0) {
    const next = { ...db.batches[i] };
    delete next.theoreticalParamsOverride;
    if (typeof now === 'function') next.updatedAt = now();
    db.batches[i] = next;
    saveDB();
    if (typeof _proHook === 'function') _proHook('batch', 'update', db.batches[i]);
    if (typeof _audit === 'function') _audit('update', 'batch', batchId, 'Reset theoretical parameters to formula default');
  }
  if (typeof renderBatchDetail === 'function') renderBatchDetail(batchId);
}

// ---- Card render ----
//
// Used in two contexts:
//   entityType='formulation' → standalone tab content in formulation detail
//   entityType='batch'       → card on batch detail (with inherit/override
//                              chrome and "compute against actual" indicator)
// Toggle a param's "Show calculation" expand row.
function _tpToggleCalc(id) {
  const el = document.getElementById('tp-calc-' + id);
  if (el) el.style.display = (el.style.display === 'none' || !el.style.display) ? 'table-row' : 'none';
}

// The expandable "how this number was computed" panel for one parameter
// (rebuilt 17k — Jun, 2026-10-06: "the calculation table is a bit hard to
// understand and read"). One table, a row per composition row:
//   Ingredient · As entered · wt% (what row.amount is, after grams / mL are
//   put on a per-100 basis) · each ing.X the formula reads, with its unit ·
//   one column per aggregate (A, B, …) with that row's term
// then a totals row, and the result spelled out: A / B = 883.45 / 100 = 8.83.
// A row with no value for a field says "not counted" in that column; a row a
// WHERE filters out shows a dot. [Param] references are listed with their value.
const _TP_AGG_RE = /\b(SUM|AVG|MEAN|MIN|MAX|COUNT)\s*\(/gi;
// Top-level aggregate calls in a formula, left to right: [{ start, end, text }].
function _tpAggSpans(formula) {
  const s = String(formula || '');
  const out = [];
  let i = 0;
  while (i < s.length) {
    _TP_AGG_RE.lastIndex = i;
    const m = _TP_AGG_RE.exec(s);
    if (!m) break;
    let depth = 0, j = m.index + m[0].length - 1;
    for (; j < s.length; j++) {
      if (s[j] === '(') depth++;
      else if (s[j] === ')' && --depth === 0) break;
    }
    if (j >= s.length) break;
    out.push({ start: m.index, end: j + 1, text: s.slice(m.index, j + 1) });
    i = j + 1;
  }
  return out;
}
function _tpReplaceSpans(formula, spans, repl) {
  let out = '', cur = 0;
  spans.forEach((sp, k) => { out += formula.slice(cur, sp.start) + repl(k); cur = sp.end; });
  return out + formula.slice(cur);
}
// "Own factors: Whey protein 4.27 / 8.79 / 3.87 kcal/g · others 4 / 9 / 4" under Show calc, when the formula reads
// ing.atwater or ing.nFactor (61i): which rows used their own USDA factors, and what the rest used.
function _tpFactorNoteHtml(formula, rows) {
  const used = new Set(_tpFieldRefs(formula));
  const live = (rows || []).filter(r => r && r.ing && !r.ing._missing && !r.ing._isSubFormula && r.amount > 0);
  const f = (v) => String(+(+v).toFixed(2));
  const line = (label, own, general, fmt) => {
    const total = live.length;
    return `<div class="tp-factor-note" style="margin-top:6px;font-size:11.5px;color:var(--text-muted)">${label}: ${own.length
      ? `${own.map(r => `${esc(r.ing.name || '(unnamed)')} ${fmt(r)}`).join(' · ')}${own.length < total ? ` · others ${general}` : ''}`
      : `${general} for every ingredient (none has USDA factors)`}</div>`;
  };
  let out = '';
  if (used.has('atwater')) out += line('Calorie factors (protein / fat / carb, kcal/g)', live.filter(r => Array.isArray(r.ing._fxKcal)), '4 / 9 / 4', r => r.ing._fxKcal.map(f).join(' / '));
  if (used.has('nfactor')) out += line('Nitrogen factors', live.filter(r => typeof r.ing._fxN === 'number'), '6.25', r => `× ${f(r.ing._fxN)}`);
  return out;
}
// "sodium: 2 rows in g/100g read as mg/100g" under Show calc, for the fields this formula reads (49z).
function _tpConvNoteHtml(formula, rows) {
  const conv = rows && rows.unitConversions;
  if (!conv || !conv.length) return '';
  const used = new Set(_tpFieldRefs(formula));
  const lines = conv.filter(c => used.has(c.field)).map(c => {
    const from = [...new Set(c.rows.map(r => r.from))].join(', ');
    return `<span title="${esc(c.rows.map(r => `${r.name}: ${r.from} → ${c.to}`).join('\n'))}">${esc(c.field)}: ${c.rows.length} row${c.rows.length === 1 ? '' : 's'} in ${esc(from)} read as ${esc(c.to)}</span>`;
  });
  return lines.length ? `<div class="tp-conv-note" style="margin-top:6px;font-size:11.5px;color:var(--text-muted)">Units converted: ${lines.join(' · ')}</div>` : '';
}
function _tpCalcHtml(p, evalRows, valueMap) {
  const formula = String(p.formula || '');
  const refs = (typeof _tpScanParamRefs === 'function') ? _tpScanParamRefs(formula) : [];
  const seenRef = new Set();
  const refBits = [];
  refs.forEach(rf => {
    const k = rf.name.toLowerCase();
    if (seenRef.has(k)) return; seenRef.add(k);
    const v = valueMap[k];
    refBits.push(`<code>[${esc(rf.name)}]</code> = <strong>${Number.isFinite(v) ? _tpFmtValue(v) : _tpIsText(v) ? esc(JSON.stringify(v)) : '<span style="color:var(--danger)">ERR</span>'}</strong>`);
  });
  const substituted = (typeof _tpSubstituteParamRefs === 'function') ? _tpSubstituteParamRefs(formula, valueMap) : formula;
  let t = { value: NaN, trace: [] };
  try { t = _tpTrace(substituted, evalRows); } catch (_) {}
  const aggs = (t.trace || []);
  const L = k => String.fromCharCode(65 + k);   // A, B, C…
  const mono = 'font-family:ui-monospace,monospace';
  const num = v => (v == null || !Number.isFinite(v)) ? '' : _tpFmtValue(v);

  // The result line: the formula with each aggregate named, then its numbers.
  const spansOrig = _tpAggSpans(formula), spansSub = _tpAggSpans(substituted);
  let resultHtml = '';
  if (Number.isFinite(t.value)) {
    const unit = p.unit ? ` <span style="color:var(--text-muted)">${esc(p.unit)}</span>` : '';
    if (aggs.length && spansOrig.length === aggs.length && spansSub.length === aggs.length) {
      const sym = _tpReplaceSpans(formula, spansOrig, L).replace(/\s+/g, ' ').trim();
      const nums = _tpReplaceSpans(substituted, spansSub, k => num(aggs[k].result)).replace(/\s+/g, ' ').trim();
      resultHtml = `<div style="${mono};font-size:12.5px;margin-top:8px;color:var(--dk-text, #0f172a)">Value = ${esc(sym)}${sym === nums ? '' : ` = ${esc(nums)}`} = <strong>${esc(_tpFmtValue(t.value))}</strong>${unit}</div>`;
    } else if (!aggs.length && refs.length) {
      const nums = substituted.replace(/\((-?[\d.e+-]+)\)/gi, (m, v) => _tpFmtValue(+v)).replace(/\s+/g, ' ').trim();
      resultHtml = `<div style="${mono};font-size:12.5px;margin-top:8px;color:var(--dk-text, #0f172a)">Value = ${esc(formula.replace(/\s+/g, ' ').trim())} = ${esc(nums)} = <strong>${esc(_tpFmtValue(t.value))}</strong>${unit}</div>`;
    } else {
      resultHtml = `<div style="font-size:12.5px;margin-top:8px">Value = <strong>${esc(_tpFmtValue(t.value))}</strong>${unit}</div>`;
    }
  } else if (_tpIsText(t.value)) {
    // A condition's text result (49v): the formula, then what it gave.
    resultHtml = `<div style="${mono};font-size:12.5px;margin-top:8px;color:var(--dk-text, #0f172a)">Value = ${esc(formula.replace(/\s+/g, ' ').trim())} = <strong>${esc(JSON.stringify(t.value))}</strong></div>`;
  }

  // The table: only when the formula aggregates over rows.
  let tableHtml = '';
  if (aggs.length && aggs.length <= 6 && aggs.every(a => (a.terms || []).every(tm => Number.isInteger(tm.idx)))) {
    const usesAmount = /\brow\.amount\b/.test(formula);
    // "As entered" only says something when a row was typed in g / mL / …;
    // rows already in % are the wt% column itself.
    const showEntered = (evalRows || []).some(r => r && r._entered && !/^(wt%|%|w\/w%?)$/i.test(String(r._entered.unit || '').trim()));
    const fields = [...new Set(_tpFieldRefs(formula))].filter(f => !_TP_TEXT_FIELDS.has(f)).slice(0, 4);
    const units = {};
    fields.forEach(f => { const r = (evalRows || []).find(x => x && x._cfUnits && x._cfUnits[f]); units[f] = r ? r._cfUnits[f] : ''; });
    const byAgg = aggs.map(a => { const m = new Map(); (a.terms || []).forEach(tm => m.set(tm.idx, tm.value)); return m; });
    const th = (txt, title, right) => `<th${title ? ` title="${esc(title)}"` : ''} style="text-align:${right ? 'right' : 'left'};padding:4px 10px;font-size:10.5px;font-weight:600;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.04em;border-bottom:1px solid var(--dk-line, #cbd5e1);white-space:nowrap">${txt}</th>`;
    const td = (html, extra) => `<td style="padding:4px 10px;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;${extra || ''}">${html}</td>`;
    const muted = 'color:var(--dk-faint, #94a3b8)';
    const head = th('Ingredient') + (showEntered ? th('As entered', 'Amount and unit as typed on the composition row', true) : '')
      + (usesAmount ? th('wt%', 'row.amount — grams, kg and mL are put on a per-100 basis (volume through each ingredient\'s density) before the formula runs', true) : '')
      + fields.map(f => th(esc(f) + (units[f] ? ` <span style="text-transform:none;font-weight:400">(${esc(units[f])})</span>` : ''), 'ing.' + f + ' — the bare number; the unit is a label only', true)).join('')
      + aggs.map((a, k) => th(`<span style="${mono};text-transform:none;color:var(--dk-blue-fg, #1e40af)">${L(k)}</span>`, (spansOrig[k] && spansOrig[k].text) || a.op, true)).join('');
    // Banded rows (Jun, 2026-10-06): white / slate-100 on the panel's slate-50,
    // so a row reads across a wide table without a ruler.
    let band = 0;
    const body = (evalRows || []).map((r, i) => {
      if (!r) return '';
      const bg = (band++ % 2) ? 'var(--dk-raised, #f1f5f9)' : 'var(--dk-surface, #ffffff)';
      const isSub = r.ing && r.ing._isSubFormula;
      const name = isSub ? `${esc(r._subName || 'sub-formula')} <span style="${muted}">(sub-formula)</span>` : esc((r.ing && (r.ing.name || r.ing.uid)) || '(row)');
      const e = r._entered || {};
      const entered = (e.amount != null && e.amount !== '') ? `${esc(String(e.amount))} ${esc(e.unit || '')}` : '';
      const cells = [];
      cells.push(`<td style="padding:4px 10px;white-space:nowrap;max-width:220px;overflow:hidden;text-overflow:ellipsis" title="${esc((r.ing && r.ing.name) || r._subName || '')}">${name}</td>`);
      if (showEntered) cells.push(td(entered, muted));
      if (usesAmount) cells.push(td(num(r.amount)));
      fields.forEach(f => {
        // A sub-formula row shows what it rolls up (reactive groups, per-mass fields: _tpSubRollup); the rest stays "missing".
        const v = r.ing && r.ing[f];
        cells.push(typeof v === 'number' && Number.isFinite(v) ? td(num(v)) : td('missing', 'color:var(--dk-amber-fg, #b45309);font-style:italic'));
      });
      byAgg.forEach((m, k) => {
        if (!m.has(i)) { cells.push(td('·', muted + `" title="Left out by the WHERE in ${L(k)}`)); return; }
        const v = m.get(i);
        cells.push(v == null ? td('not counted', 'color:var(--dk-amber-fg, #b45309);font-style:italic') : td(num(v)));
      });
      return `<tr class="tp-calc-row" style="background:${bg}">${cells.join('')}</tr>`;
    }).join('');
    const nLead = 1 + (showEntered ? 1 : 0) + (usesAmount ? 1 : 0) + fields.length;
    const opWord = { SUM: 'Sum', AVG: 'Average', MIN: 'Min', MAX: 'Max', COUNT: 'Count' };
    const foot = `<tr style="border-top:1px solid var(--dk-line, #cbd5e1)">
      <td colspan="${nLead}" style="padding:5px 10px;font-weight:600">Total</td>
      ${aggs.map((a, k) => td(`<span style="${muted};font-weight:400">${opWord[a.op] || a.op}</span> <strong>${num(a.result)}</strong>`)).join('')}
    </tr>`;
    const legend = aggs.map((a, k) => `<span style="white-space:nowrap"><span style="${mono};color:var(--dk-blue-fg, #1e40af);font-weight:600">${L(k)}</span> = <code style="${mono}">${esc((spansOrig[k] && spansOrig[k].text) || a.op)}</code></span>`).join(' &nbsp;·&nbsp; ');
    tableHtml = `<div style="font-size:11.5px;color:var(--dk-text-3, #475569);margin:2px 0 6px;line-height:1.7">${legend}</div>
      <table style="border-collapse:collapse;font-size:12px;min-width:60%"><thead><tr>${head}</tr></thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table>`;
  } else if (aggs.length) {
    // Many aggregates, or rows we can't line up: the plain per-aggregate lists.
    tableHtml = aggs.filter(a => a.terms && a.terms.length).map((a, k) => `<div style="margin-top:8px">
        <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px">${L(k)} · ${a.op} over ${a.terms.length} row${a.terms.length === 1 ? '' : 's'} = <strong>${num(a.result)}</strong></div>
        <table style="font-size:11.5px;border-collapse:collapse">${a.terms.map(term => `<tr><td style="padding:1px 12px 1px 0;white-space:nowrap">${esc(term.label)}</td><td style="text-align:right;font-variant-numeric:tabular-nums">${term.value == null ? 'not counted' : num(term.value)}</td></tr>`).join('')}</table>
      </div>`).join('');
  }
  return `<div style="padding:12px 14px;background:var(--dk-subtle, #f8fafc);border-top:1px solid var(--dk-line-soft, #e2e8f0);font-size:12px;color:var(--text);overflow-x:auto">
    ${refBits.length ? `<div style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px">References: ${refBits.join(' &nbsp;·&nbsp; ')}</div>` : ''}
    ${tableHtml || (refBits.length ? '' : '<div style="color:var(--text-muted);font-size:11px">Value comes straight from the expression (no row aggregation).</div>')}
    ${_tpConvNoteHtml(formula, evalRows)}
    ${_tpFactorNoteHtml(formula, evalRows)}
    ${resultHtml}
  </div>`;
}

// Ingredient values a parameter needs that some rows don't have (17d). A row
// whose ing.X is missing or not a number drops out of SUM / AVG / MIN / MAX
// without a word, so an energy figure read low with nothing to say why (one
// missing ing.fat drops that row's protein and carbs too). Fields read inside
// a WHERE are skipped: there a missing value is the filter's job (Blend HLB
// counts only the rows that carry an HLB). Sub-formula rows carry no ing.*
// values at all and are reported on their own. Rows with amount 0 add nothing
// either way and are left out.
const _TP_TEXT_FIELDS = new Set(['uid', 'name', 'chemicalname', 'chemical', 'cas', 'grade', 'supplier', 'catalog', 'state', 'function', 'storage', 'class', 'inchikey', 'sequence', 'sequencetype', 'taxon']);
function _tpFieldRefs(str) {
  const out = [];
  const s = String(str || '');
  s.replace(/\bing\.([A-Za-z_$][\w$]*)/g, (m, n) => { out.push(n.toLowerCase()); return m; });
  s.replace(/\bing\[\s*(['"])(.*?)\1\s*\]/g, (m, q, n) => { out.push(String(n).toLowerCase()); return m; });
  return out;
}
function _tpMissingInputs(formula, rows) {
  const guarded = new Set();
  const outside = String(formula || '').replace(/\bWHERE\b[^)]*/gi, m => { _tpFieldRefs(m).forEach(f => guarded.add(f)); return ' '; });
  const fields = [...new Set(_tpFieldRefs(outside))].filter(f => !guarded.has(f) && !_TP_TEXT_FIELDS.has(f));
  const res = { fields: [], subs: [], ingredients: [], mixed: [] };
  if (!fields.length) return res;
  const byField = {};
  const names = new Set();
  const unitsBy = {};   // field → { unit: [ingredient names] }, rows that have a value
  (rows || []).forEach(r => {
    if (!r || !r.ing || !(r.amount > 0 || r.amount < 0)) return;
    if (r.ing._isSubFormula) {
      // Counted when it carries every field the formula reads (reactive groups roll up into it).
      if (!fields.every(f => typeof r.ing[f] === 'number' && Number.isFinite(r.ing[f]))) res.subs.push(r._subName || 'sub-formula');
      return;
    }
    const nm = r.ing._missing ? '(deleted ingredient)' : (r.ing.name || '(unnamed)');
    fields.forEach(f => {
      const v = r.ing._missing ? undefined : r.ing[f];
      if (typeof v === 'number' && Number.isFinite(v)) {
        const u = r._cfUnits && r._cfUnits[f];
        if (u) ((unitsBy[f] = unitsBy[f] || {})[u] = unitsBy[f][u] || []).push(nm);
        return;
      }
      // dryvolume is made from density and solids: name the one this row lacks (DF-1215b M2).
      const ff = f === 'dryvolume' && !r.ing._missing && typeof r.ing.volume === 'number' && Number.isFinite(r.ing.volume) ? 'solids' : f;
      (byField[ff] = byField[ff] || []).push(nm);
      names.add(nm);
    });
  });
  res.fields = [...new Set([...fields, ...(fields.includes('dryvolume') ? ['solids'] : [])])].filter(f => byField[f]).map(f => ({ field: f, names: byField[f] }));
  // Mixed units: the sum reads bare numbers, so 500 mg/100g of sodium next to
  // 0.4 g/100g is off by 1000× without a word. Flag a field whose ingredients
  // carry two or more different unit labels; rows with no unit are not counted
  // (most workspaces never set one, and that is not a conflict).
  res.mixed = fields.filter(f => unitsBy[f] && Object.keys(unitsBy[f]).length > 1)
    .map(f => ({ field: f, units: Object.entries(unitsBy[f]).sort((a, b) => b[1].length - a[1].length).map(([unit, names]) => ({ unit, names })) }));
  res.ingredients = [...names];
  return res;
}
// The line for a parameter left without a value: mL rows need a density to count by mass.
function _tpNeedsDensityNote(names) {
  const n = names.length;
  if (flNeedsPieceText(names)) return { text: `${flNeedsLead(names)}: ${names.slice(0, 2).join(', ')}${n > 2 ? ` +${n - 2} more` : ''}`,
    tip: `Pieces count by their weight per piece, in a recipe by weight. A part outside the mix: tick Not mixed in on the ingredient. ${names.join(', ')}.` };
  return { text: `Needs a density: ${names.slice(0, 2).join(', ')}${n > 2 ? ` +${n - 2} more` : ''}`,
    tip: `Rows in mL count by mass. Give ${n === 1 ? 'it' : 'these'} a density, or enter the recipe in g or %: ${names.join(', ')}.` };
}
// Rows _tpBuildRows can't weigh: mL with no density (a bare name), or pieces (tagged with the reason, 12-04).
const _TP_PIECE_NOWT = ' (no weight per piece)';
const _TP_PIECE_PCT = ' (pieces in a % recipe)';
function flNeedsPieceText(names) { return (names || []).some(n => String(n).endsWith(_TP_PIECE_NOWT) || String(n).endsWith(_TP_PIECE_PCT)); }
function flNeedsLead(names) { return flNeedsPieceText(names) ? "Can't weigh" : 'Needs a density'; }
// One short line for the table (and its tooltip), '' when nothing is missing.
function _tpMissingNote(miss) {
  if (!miss) return null;
  const parts = [], tips = [];
  if (miss.ingredients.length) {
    const n = miss.ingredients.length;
    // The per-gram fields name what they're made from (PVC, VOC): "missing density", not "missing dryvolume".
    const need = f => _TP_FIELD_NEEDS[f] || f;
    parts.push(`${n} ingredient${n === 1 ? '' : 's'} missing ${[...new Set(miss.fields.map(x => need(x.field)))].join(', ')}`);
    miss.fields.forEach(x => tips.push(`No ${need(x.field)}: ${x.names.join(', ')}`));
    tips.push('Those rows are not counted. Enter 0 where an ingredient truly has none.');
  }
  (miss.mixed || []).forEach(m => {
    parts.push(`${m.field} in mixed units (${m.units.map(u => `${u.unit} ×${u.names.length}`).join(', ')})`);
    tips.push(`${m.field} — ` + m.units.map(u => `${u.unit}: ${u.names.join(', ')}`).join('; ') + '. The sum reads the bare numbers, so convert them to one unit.');
  });
  if (miss.subs.length) {
    const n = miss.subs.length;
    parts.push(`${n} sub-formula row${n === 1 ? '' : 's'} not counted`);
    tips.push(`Sub-formulas carry no ingredient values here: ${miss.subs.join(', ')}. Flatten the recipe, or account for them in the formula.`);
  }
  return parts.length ? { text: parts.join(' · '), tip: tips.join('\n') } : null;
}

// A text result held back for missing values (49w): the gaps of the formula
// itself, else of the first [Parameter] it reads that has them.
// True when rows over 5 % of the recipe have no value for a film field the formula reads (dry volume, volume,
// non-volatile): a PVC, a VOC or an NV worked out from the rest is a different paint. VOC printed 25.55 g/L with
// three densities missing while PVC beside it withheld (dogfood 25 Dec).
const _TP_FILM_FIELDS = [['dryvolume', 'dryVolume'], ['volume', 'volume'], ['nonvolatile', 'nonVolatile']];
function _tpDryGap(formula, rows) {
  try {
    const f = String(formula || '');
    const fields = _TP_FILM_FIELDS.filter(([lc]) => new RegExp('\\b' + lc + '\\b', 'i').test(f));
    if (!fields.length) return false;
    let tot = 0, miss = 0;
    (rows || []).forEach(r => {
      if (!r || !r.ing || !(r.amount > 0) || r.ing._isSubFormula) return;
      tot += r.amount;
      const gap = fields.some(([, key]) => {
        const v = r.ing._missing ? undefined : r.ing[key];
        return !(typeof v === 'number' && Number.isFinite(v));
      });
      if (gap) miss += r.amount;
    });
    return tot > 0 && miss / tot > 0.05;
  } catch (_) { return false; }
}
function _tpHeldNote(p, params, rows) {
  const byName = {};
  (params || []).forEach(x => { if (x && x.name) byName[String(x.name).trim().toLowerCase()] = x; });
  const seen = new Set();
  const find = q => {
    if (!q || seen.has(q.id)) return null;
    seen.add(q.id);
    const own = _tpMissingNote(_tpMissingInputs(q.formula, rows));
    if (own) return q === p ? own : { text: `[${q.name}]: ${own.text}`, tip: own.tip };
    for (const ref of _tpScanParamRefs(q.formula)) { const n = find(byName[ref.name.toLowerCase()]); if (n) return n; }
    return null;
  };
  const n = find(p);
  const dry = _tpDryGap(p.formula, rows);
  return n ? { text: 'No result: ' + n.text, tip: (dry ? n.tip.replace('Those rows are not counted. ', '') : n.tip) + (dry ? '\nA binder left out would read the dry film as all pigment.' : '\nA text result waits until every value it reads is there.') } : null;
}

function renderTheoreticalParamsHtml(entityType, entity) {
  const params = _tpEffectiveParams(entityType, entity);
  const { source, rows } = _tpEffectiveComposition(entityType, entity);
  const evalRows = _tpBuildRows(rows);
  const isBatch = entityType === 'batch';
  const isOverride = isBatch && Array.isArray(entity.theoreticalParamsOverride);

  const headerNote = isBatch
    ? (isOverride
        ? `<span class="badge badge-blue" style="margin-left:8px;font-size:11px" title="This batch has its own parameter list; won't change when the formula's params are edited">Override</span>`
        : `<span style="margin-left:8px;font-size:11px;color:var(--text-muted)" title="Inheriting the formula's parameter list">inheriting from formula</span>`)
    : '';
  const compSourceChip = isBatch
    ? `<span style="font-size:11px;color:var(--text-muted)" title="${source === 'actual' ? 'Evaluated against the batch as-prepared composition' : 'Evaluated against the formula proposal; no batch actual logged yet'}">computed on <strong>${source === 'actual' ? 'actual' : 'proposal'}</strong></span>`
    : '';

  const actions = [];
  actions.push(`<button class="btn btn-primary btn-sm" onclick="openTheoreticalParamModal('${entityType}','${entity.id}')">+ Add parameter</button>`);
  if (typeof _tpPresetCatalog === 'function' && _tpPresetCatalog().length) {
    actions.push(`<button class="btn btn-secondary btn-sm" onclick="openTheoreticalParamPresets('${entityType}','${entity.id}')" title="Pick from a catalog of common industry parameters (NV, OHV, PVC, VOC, energy, protein, …)">▤ Preset…</button>`);
  }
  if (isBatch && isOverride) {
    actions.push(`<button class="btn btn-secondary btn-sm" onclick="resetBatchTheoreticalParams('${entity.id}')" title="Discard the override and inherit the formula's parameter list again"><span class="fl-ar fl-undo"></span> Reset to formula</button>`);
  }

  const emptyState = !params.length
    ? `<div style="text-align:center;color:var(--text-muted);padding:24px;font-size:13px;line-height:1.55">
        No theoretical parameters yet. Create a custom parameter or pick one from the
        preset catalog to start tracking values.
      </div>`
    : '';

  // Evaluate the whole list together so `[Param Name]` cross-references
  // resolve in dependency order (with cycle detection).
  const evalAll = _tpEvaluateAll(params, evalRows);
  // Name → resolved value, for the "Show calculation" panel's [Param] references.
  const _tpValueMap = {};
  params.forEach(p => { const r = evalAll[p.id]; if (p.name && r && !r.error && _tpHasVal(r.value)) _tpValueMap[String(p.name).trim().toLowerCase()] = r.value; });

  const rowsHtml = params.map(p => {
    const r = evalAll[p.id] || { value: null, error: '' };
    const value = r.error ? null : r.value;
    const errorText = r.error || '';
    const valueStr = errorText
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.ui.var.e576f3f791", { defaultValue: "<span style=\"color:var(--danger)\" title=\"{{p0}}\">ERR</span>", p0: esc(errorText) }) : (`<span style="color:var(--danger)" title="${esc(errorText)}">ERR</span>`))
      : (Number.isFinite(value) ? _tpFmtValue(value, p.unit) : _tpIsText(value) ? `<span class="tp-text-val" style="font-variant-numeric:normal">${esc(value)}</span>` : '—');

    // Pass/fail vs. spec, if defined (numbers only: a text result has no spec)
    const pfBadge = (!errorText && Number.isFinite(value)) ? _tpSpecBadgeHtml(value, p.spec) : '';

    const miss = (!errorText && _tpHasVal(value)) ? _tpMissingNote(_tpMissingInputs(p.formula, evalRows)) : r.held ? _tpHeldNote(p, params, evalRows) : (r.needsDensity ? _tpNeedsDensityNote(r.needsDensity) : null);
    const missHtml = miss ? `<div class="tp-miss" title="${esc(miss.tip)}" style="margin-top:3px;font-size:11px;font-weight:400;color:var(--dk-amber-fg, #b45309);cursor:help">⚠ ${esc(miss.text)}</div>` : '';

    const formulaPreview = (p.formula || '').length > 80
      ? esc(p.formula.slice(0, 80)) + '…'
      : esc(p.formula || '');

    return `<tr style="border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
      <td style="padding:8px 12px;font-weight:500;color:var(--dk-text, #0f172a)">${esc(p.name || '—')}${p.pinned ? ` <span class="fl-pin" title="Pinned to the summary" role="img" aria-label="pinned" style="width:.8em;height:.8em;color:var(--primary);margin-left:3px"></span>` : ''}${missHtml}</td>
      <td style="padding:8px 12px;text-align:right;font-variant-numeric:tabular-nums">
        <strong>${valueStr}</strong>${p.unit ? ` <span translate="no" style="font-size:11px;color:var(--dk-faint, #94a3b8)">${esc(p.unit)}</span>` : ''}
      </td>
      <td style="padding:8px 12px;text-align:center">${pfBadge}</td>
      <td style="padding:8px 12px;font-family:ui-monospace,monospace;font-size:11px;color:var(--dk-text-3, #475569)" title="${esc(p.formula || '')}">
        <span>${formulaPreview}</span>
        ${(!errorText && _tpHasVal(value)) ? `<button onclick="_tpToggleCalc('${p.id}')" title="Show how this value was calculated" style="margin-left:8px;font-family:inherit;font-size:10px;padding:1px 7px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);border-radius:9999px;cursor:pointer;white-space:nowrap">Show calc</button>` : ''}
      </td>
      <td style="padding:8px 12px;text-align:right;white-space:nowrap">
        <button class="btn btn-secondary btn-sm btn-icon" onclick="openTheoreticalParamModal('${entityType}','${entity.id}','${p.id}')" title="Edit">${typeof ICON !== 'undefined' && ICON.edit ? ICON.edit : '✎'}</button>
        <button class="btn btn-danger btn-sm btn-icon" onclick="confirmDeleteTheoreticalParam('${entityType}','${entity.id}','${p.id}','${escJsAttr(p.name||'')}')"><span class="fl-cross" aria-hidden="true"></span></button>
      </td>
    </tr>
    ${(!errorText && _tpHasVal(value)) ? `<tr id="tp-calc-${p.id}" style="display:none"><td colspan="5" style="padding:0">${_tpCalcHtml(p, evalRows, _tpValueMap)}</td></tr>` : ''}`;
  }).join('');

  const tableHtml = params.length ? `
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead>
          <tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">
            <th style="text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">Parameter</th>
            <th style="text-align:right;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">Value</th>
            <th style="text-align:center;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em" title="Pass/fail vs. spec, when a spec is defined">Result</th>
            <th style="text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">Formula</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>` : '';

  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header">
      <h2>ƒx Theoretical Parameters ${headerNote}<button class="ai-help-btn" onclick="_aiAskInline('What are theoretical parameters in TTLab and how do I add or edit one?')" title="Ask AI to explain theoretical parameters">✦ Explain</button></h2>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end">
        ${compSourceChip}
        ${actions.join('')}
      </div>
    </div>
    <div class="card-body" style="padding:${params.length ? '0' : '14px'}">
      ${emptyState}
      ${tableHtml}
    </div>
  </div>`;
}

// Compact read-only chips for parameters the user pinned (param.pinned),
// for the formulation / batch summary bars. Each chip shows name: value unit
// with a green/red tint when a spec is defined and the value is out of range.
// Returns '' when nothing is pinned, so callers can append unconditionally.
function _tpPinnedChipsHtml(entityType, entity) {
  if (!entity) return '';
  const allParams = _tpEffectiveParams(entityType, entity);
  const params = allParams.filter(p => p && p.pinned);
  if (!params.length) return '';
  const { rows } = _tpEffectiveComposition(entityType, entity);
  // Evaluate ALL params — not just the pinned subset — so a pinned parameter
  // that cross-references a NON-pinned sibling (e.g. "P:B ratio = [Pigment
  // loading] / [Binder]") still resolves. Evaluating only the pinned set left
  // those refs undefined → a spurious ERR chip even though the Params table
  // (which evaluates everything) showed a valid value.
  const chipRows = _tpBuildRows(rows);
  const evalAll = _tpEvaluateAll(allParams, chipRows);
  const chips = params.map(p => {
    const r = evalAll[p.id] || { value: null, error: '' };
    const valueStr = r.error
      ? 'ERR'
      : (Number.isFinite(r.value) ? _tpFmtValue(r.value, p.unit) : _tpIsText(r.value) ? r.value : '—');
    // Spec tint (matches the table's pass/fail badge colours)
    let bg = 'var(--dk-raised, #f1f5f9)', fg = 'var(--dk-text-2, #334155)', bd = 'var(--dk-line-soft, #e2e8f0)';
    if (!r.error && Number.isFinite(r.value) && p.spec) {
      const okMin = p.spec.min == null || r.value >= p.spec.min;
      const okMax = p.spec.max == null || r.value <= p.spec.max;
      if (okMin && okMax) { bg = 'var(--dk-green-bg2, #dcfce7)'; fg = 'var(--dk-green-fg, #15803d)'; bd = 'var(--dk-green-line, #bbf7d0)'; }
      else                { bg = 'var(--dk-red-bg2, #fee2e2)'; fg = 'var(--dk-red-fg, #b91c1c)'; bd = 'var(--dk-red-line, #fecaca)'; }
    } else if (r.error) { fg = 'var(--dk-red-fg, #b91c1c)'; }
    const miss = (!r.error && _tpHasVal(r.value)) ? _tpMissingNote(_tpMissingInputs(p.formula, chipRows)) : r.held ? _tpHeldNote(p, allParams, chipRows) : (r.needsDensity ? _tpNeedsDensityNote(r.needsDensity) : null);
    const title = r.error ? r.error : ((p.description || `${p.name}${p.unit ? ' (' + p.unit + ')' : ''}`) + (miss ? '\n⚠ ' + miss.text + '\n' + miss.tip : ''));
    return `<span title="${esc(title)}" style="display:inline-flex;align-items:baseline;gap:5px;padding:3px 9px;border-radius:9999px;background:${bg};border:1px solid ${bd};font-size:11.5px;line-height:1.4;white-space:nowrap">
      <span style="color:var(--dk-muted, #64748b)">${esc(p.name)}</span>
      <strong style="color:${fg};font-variant-numeric:tabular-nums">${esc(valueStr)}</strong>${miss ? '<span style="color:var(--dk-amber-fg, #b45309)" aria-label="some ingredient values missing">⚠</span>' : ''}${p.unit ? `<span translate="no" style="color:var(--dk-faint, #94a3b8);font-size:10.5px">${esc(p.unit)}</span>` : ''}
    </span>`;
  }).join('');
  return `<div class="tp-pinned-chips" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center" title="Pinned theoretical parameters">
    <span style="font-size:11px;color:var(--dk-faint, #94a3b8)" aria-hidden="true">ƒx</span>${chips}
  </div>`;
}

// Number formatting that mirrors the rest of the testing/stability UI
// unit: a money unit ("USD/kg", "EUR") shows cents, as the cost strip does (DF-1215b M8: "$0.98" there, "0.984" here).
function _tpFmtValue(v, unit) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a === 0)    return '0';
  if (unit && /^\s*([A-Z]{3}|[$€£¥])(\s*\/|\s*$)/.test(String(unit)) && a >= 0.01 && a < 10000) return v.toFixed(2);
  // Large values: readable thousands-separated, or compact k/M/B for very big —
  // never scientific notation (a cost figure read as "6.28e+4", which looks broken).
  if (a >= 1e9)   return (v / 1e9).toFixed(2).replace(/\.?0+$/, '') + 'B';
  if (a >= 1e6)   return (v / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M';
  if (a >= 10000) return Math.round(v).toLocaleString('en-US');
  if (a >= 100)   return v.toFixed(1);
  if (a >= 1)     return v.toFixed(2);
  if (a >= 0.01)  return v.toFixed(3);
  return v.toPrecision(2);
}

// Pass/fail pill for a computed value against a { min, max } spec (either
// bound optional). '' when there's no spec to judge against. Shared by the
// saved params table and the modal's live preview — the preview passes the
// spec fields' CURRENT (possibly unsaved) values instead of p.spec, so
// editing Spec min/max updates the color immediately, same as editing the
// formula already did (Jun, 2026-09-22).
function _tpSpecBadgeHtml(value, spec) {
  if (!Number.isFinite(value) || !spec || (spec.min == null && spec.max == null)) return '';
  const okMin = spec.min == null || value >= spec.min;
  const okMax = spec.max == null || value <= spec.max;
  const pass = okMin && okMax;
  const min = spec.min != null ? _tpFmtValue(spec.min) : '–∞';
  const max = spec.max != null ? _tpFmtValue(spec.max) : '+∞';
  return pass
    ? `<span style="display:inline-block;padding:1px 7px;border-radius:9999px;background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #15803d);font-size:11px;font-weight:500" title="Within spec ${min}..${max}"><span class="fl-check" aria-hidden="true"></span></span>`
    : `<span style="display:inline-block;padding:1px 7px;border-radius:9999px;background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #b91c1c);font-size:11px;font-weight:500" title="Outside spec ${min}..${max}"><span class="fl-cross" aria-hidden="true"></span></span>`;
}

// ---- Modal ----
//
// Add/edit a single parameter. Live preview at the bottom shows the
// computed value against the current composition AND lists the rows
// used + any ingredients that are missing a referenced field. Helps
// the user debug their formula before saving.
// ---- Formula builder palette (click-to-insert) -------------------------
// Non-programmer aid for the theoretical-parameter editor: instead of
// memorizing the row.* / ing.* vocabulary, users click a chip and the token
// drops into the formula at the cursor. The ingredient chips are built from
// the ACTUAL composition, so only fields that exist on these ingredients
// (standard + custom, and only when populated) are offered.
function _tpInsert(token) {
  const ta = document.getElementById('tp-formula');
  if (!ta || !token) return;
  const start = ta.selectionStart ?? ta.value.length;
  const end   = ta.selectionEnd ?? ta.value.length;
  const before = ta.value.slice(0, start);
  const after  = ta.value.slice(end);
  // Auto-space so a clicked token doesn't fuse onto the previous one.
  const needsSpace = before.length > 0 && !/[\s(*/+\-,]$/.test(before);
  const ins = (needsSpace ? ' ' : '') + token;
  ta.value = before + ins + after;
  // Caret lands INSIDE a trailing "()" (an aggregation) so the next click
  // fills its argument; otherwise just after the inserted token.
  const caret = token.endsWith('()') ? start + ins.length - 1 : start + ins.length;
  ta.focus();
  ta.setSelectionRange(caret, caret);
  ta.dispatchEvent(new Event('input', { bubbles: true }));   // fires oninput → live preview
}
function _tpInsertFromEl(el) { if (el) _tpInsert(el.getAttribute('data-tok') || ''); }

// Build the click-to-insert palette for THIS entity's fields.
function _tpFieldPaletteHtml(evalRows, params, currentParamId) {
  const chip = (tok, label, title) =>
    `<button type="button" class="tp-chip" data-tok="${esc(tok)}" onclick="_tpInsertFromEl(this)" title="${esc(title || tok)}">${esc(label || tok)}</button>`;
  const group = (label, chips) => chips
    ? `<div class="tp-palette-group"><span class="tp-palette-label">${esc(label)}</span>${chips}</div>` : '';

  // Aggregations — the wrapper a row/ing field must sit inside.
  const aggs = ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT']
    .map(a => chip(`${a}()`, `${a}()`, `${a} across all ingredient rows`)).join('')
    + chip('WHERE', 'WHERE', 'Keep only some rows, e.g. SUM(row.amount) WHERE ing.purity > 0')
    + chip('IF()', 'IF()', "IF(test, then, else): a number or text by a condition, e.g. IF([VOC] < 50, 'Low VOC', 'Standard')");

  // Row fields — always available.
  const rowChips = [
    ['row.amount', 'the amount / weight of the row'],
    ['row.role', 'the row’s role (text — use in WHERE)'],
    ['row.unit', 'the row’s unit (text — use in WHERE)'],
  ].map(([t, d]) => chip(t, t, d)).join('');

  // Ingredient fields — ONLY those populated on ≥1 ingredient in this recipe.
  const seen = new Map();  // fieldName -> { count, sample, numeric }
  (evalRows || []).forEach(r => {
    const ing = r.ing; if (!ing || ing._isSubFormula) return;
    Object.keys(ing).forEach(k => {
      const val = ing[k];
      if (val == null || val === '' || k === 'uid') return;
      const e = seen.get(k) || { count: 0, sample: val, numeric: typeof val === 'number' };
      e.count++; seen.set(k, e);
    });
  });
  // Token form: bare identifiers use ing.x; names with spaces/symbols use ing['x'].
  const tokenFor = (name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? `ing.${name}` : `ing['${String(name).replace(/'/g, "\\'")}']`;
  const entries = [...seen.entries()];
  const fieldChip = ([name, e]) => chip(tokenFor(name), tokenFor(name),
    `${e.numeric ? 'number' : 'text'} · e.g. ${String(e.sample).slice(0, 18)} · on ${e.count} ingredient${e.count === 1 ? '' : 's'}`);
  const numChips = entries.filter(([, e]) => e.numeric).sort((a, b) => b[1].count - a[1].count).map(fieldChip).join('');
  const txtChips = entries.filter(([, e]) => !e.numeric).sort((a, b) => b[1].count - a[1].count).slice(0, 10).map(fieldChip).join('');

  // Other parameters — referenceable by [Name].
  const paramChips = (params || [])
    .filter(pp => pp.id !== currentParamId && pp.name)
    .map(pp => chip(`[${pp.name}]`, `[${pp.name}]`, 'Use this parameter’s computed value')).join('');

  const numNote = `<span style="font-size:11px;color:var(--dk-amber-fg, #b45309)">No numeric fields on these ingredients yet — add values like density, or a custom field such as “solids”, on the Ingredients page to use them here.</span>`;

  return `
    <details class="tp-palette-fold" style="margin-top:6px">
    <summary style="cursor:pointer;font-size:12px;color:var(--primary);list-style:none;width:fit-content">Show fields</summary>
    <div style="margin-top:6px;padding:9px 11px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
      <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:7px;line-height:1.55">
        Wrap fields in an aggregation: click <code>AVG()</code>, then <code>ing.density</code>.
      </div>
      ${group('Aggregations', aggs)}
      ${group('Row fields', rowChips)}
      ${group('Ingredient numbers', numChips || numNote)}
      ${group('Ingredient text', txtChips)}
      ${group('Other parameters', paramChips)}
    </div>
    </details>`;
}

function openTheoreticalParamModal(entityType, entityId, paramId) {
  const entity = entityType === 'batch'
    ? getBatch(entityId)
    : db.formulations.find(x => x.id === entityId);
  if (!entity) return;
  const params = _tpEffectiveParams(entityType, entity);
  const p = paramId ? params.find(x => x.id === paramId) : null;
  const { rows: compRows } = _tpEffectiveComposition(entityType, entity);
  const evalRows = _tpBuildRows(compRows);

  const initialName    = p?.name || '';
  const initialFormula = p?.formula || '';
  const initialUnit    = p?.unit || '';
  const initialSpecMin = p?.spec?.min != null ? String(p.spec.min) : '';
  const initialSpecMax = p?.spec?.max != null ? String(p.spec.max) : '';
  const initialDesc    = p?.description || '';
  const initialPinned  = !!p?.pinned;

  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.dialog.modal.a157ae319f", { defaultValue: "{{p0}} Theoretical Parameter", p0: p ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.dialog.modal.b10df86e4b", { defaultValue: "Edit" }) : ('Edit')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.dialog.modal.a9eb797758", { defaultValue: "Add" }) : ('Add')) }) : (`${p ? 'Edit' : 'Add'} Theoretical Parameter`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.dialog.modal.bb44f4cce6", { defaultValue: "<div class=\"form-grid\"> <div class=\"form-group span-2\"> <label>Name *</label> <input id=\"tp-name\" value=\"{{p0}}\" placeholder=\"e.g. Non-Volatiles\" /> </div> <div class=\"form-group span-2\"> <label>Formula *</label> <textarea id=\"tp-formula\" style=\"min-height:60px;font-family:ui-monospace,monospace;font-size:13px\" placeholder=\"e.g. AVG(ing.density)\" oninput=\"_tpRefreshPreview('{{p1}}','{{p2}}')\">{{p3}}</textarea> {{p4}} </div> <div class=\"form-group\"> <label>Live preview</label> <div id=\"tp-preview\" class=\"tp-preview-card\"></div> </div> <div class=\"form-group\"> <label>Unit</label> <input id=\"tp-unit\" value=\"{{p5}}\" placeholder=\"%, mg KOH/g, g/L, kcal/100g, …\" /> </div> <div class=\"form-group\"> <label>Spec min</label> <input id=\"tp-spec-min\" type=\"number\" step=\"any\" value=\"{{p6}}\" oninput=\"_tpRefreshPreview('{{p7}}','{{p8}}')\" /> </div> <div class=\"form-group\"> <label>Spec max</label> <input id=\"tp-spec-max\" type=\"number\" step=\"any\" value=\"{{p9}}\" oninput=\"_tpRefreshPreview('{{p10}}','{{p11}}')\" /> </div> <div class=\"form-group span-2\"> <label>Description <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(optional; shown on hover)</span></label> <input id=\"tp-desc\" value=\"{{p12}}\" placeholder=\"What this parameter represents and why it matters\" /> </div> <div class=\"form-group span-2\"> <label style=\"display:flex;align-items:flex-start;gap:8px;cursor:pointer;text-transform:none;letter-spacing:0;font-weight:500\"> <input id=\"tp-pinned\" type=\"checkbox\" {{p13}} style=\"width:auto;margin:0\" /> <span>Pin to summary<span style=\"display:block;font-weight:400;font-size:12px;color:var(--text-muted)\">Shows this value as a chip on the formula and batch summary</span></span> </label> </div> </div>", p0: esc(initialName), p1: entityType, p2: entityId, p3: esc(initialFormula), p4: _tpFieldPaletteHtml(evalRows, params, p?.id), p5: esc(initialUnit), p6: esc(initialSpecMin), p7: entityType, p8: entityId, p9: esc(initialSpecMax), p10: entityType, p11: entityId, p12: esc(initialDesc), p13: initialPinned ? 'checked' : '' }) : (`
    <div class="form-grid">
      <div class="form-group span-2">
        <label>Name *</label>
        <input id="tp-name" value="${esc(initialName)}" placeholder="e.g. Non-Volatiles" />
      </div>
      <div class="form-group span-2">
        <label>Formula *</label>
        <textarea id="tp-formula" style="min-height:60px;font-family:ui-monospace,monospace;font-size:13px"
                  placeholder="e.g. AVG(ing.density)"
                  oninput="_tpRefreshPreview('${entityType}','${entityId}')">${esc(initialFormula)}</textarea>
        ${_tpFieldPaletteHtml(evalRows, params, p?.id)}
      </div>
      <div class="form-group">
        <label>Live preview</label>
        <div id="tp-preview" class="tp-preview-card"></div>
      </div>
      <div class="form-group">
        <label>Unit</label>
        <input id="tp-unit" value="${esc(initialUnit)}" placeholder="%, mg KOH/g, g/L, kcal/100g, …" />
      </div>
      <div class="form-group">
        <label>Spec min</label>
        <input id="tp-spec-min" type="number" step="any" value="${esc(initialSpecMin)}" oninput="_tpRefreshPreview('${entityType}','${entityId}')" />
      </div>
      <div class="form-group">
        <label>Spec max</label>
        <input id="tp-spec-max" type="number" step="any" value="${esc(initialSpecMax)}" oninput="_tpRefreshPreview('${entityType}','${entityId}')" />
      </div>
      <div class="form-group span-2">
        <label>Description <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional; shown on hover)</span></label>
        <input id="tp-desc" value="${esc(initialDesc)}" placeholder="What this parameter represents and why it matters" />
      </div>
      <div class="form-group span-2">
        <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;text-transform:none;letter-spacing:0;font-weight:500">
          <input id="tp-pinned" type="checkbox" ${initialPinned ? 'checked' : ''} style="width:auto;margin:0" />
          <span>Pin to summary<span style="display:block;font-weight:400;font-size:12px;color:var(--text-muted)">Shows this value as a chip on the formula and batch summary</span></span>
        </label>
      </div>
    </div>
  `)), () => {
    const name = (v('tp-name') || '').trim();
    if (!name) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.message.toast.916654d5d1", { defaultValue: "Name is required." }) : ('Name is required.'))); return false; }
    const formula = (v('tp-formula') || '').trim();
    if (!formula) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.message.toast.38276063e7", { defaultValue: "Formula is required." }) : ('Formula is required.'))); return false; }
    // Compile-check before save — surface parse errors at the modal. Resolve
    // `[Param Name]` cross-references to a placeholder number FIRST (the live
    // preview does the same with real values), otherwise a valid cross-ref like
    // `[Total weight] / COUNT()` is parsed as raw JS — `[Total weight]` reads as
    // an array literal → "Unexpected identifier 'weight'". This is a syntax
    // check only; real ref resolution (unknown name / cycle → ERR) happens at
    // eval time in _tpEvaluateAll, so we don't block saving a forward-reference.
    const checkSrc = (typeof _tpSubstituteParamRefs === 'function')
      ? _tpSubstituteParamRefs(formula, {})   // unknown refs → (NaN); fine for a parse check
      : formula;
    try { _tpCompile(checkSrc); } catch (e) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.message.toast.e6d625127f", { defaultValue: "Formula error: {{p0}}", p0: e.message }) : (`Formula error: ${e.message}`))); return false; }
    const data = {
      name,
      formula,
      unit: (v('tp-unit') || '').trim(),
      description: (v('tp-desc') || '').trim(),
      pinned: !!document.getElementById('tp-pinned')?.checked,
      spec: null,
    };
    const sMin = v('tp-spec-min'); const sMax = v('tp-spec-max');
    const minNum = sMin === '' ? null : parseFloat(sMin);
    const maxNum = sMax === '' ? null : parseFloat(sMax);
    if (minNum != null || maxNum != null) {
      data.spec = { min: Number.isFinite(minNum) ? minNum : null, max: Number.isFinite(maxNum) ? maxNum : null };
    }
    if (p) updateTheoreticalParam(entityType, entityId, p.id, data);
    else   addTheoreticalParam(entityType, entityId, data);
    if (entityType === 'batch') renderBatchDetail(entityId);
    else renderFormulationDetail(entityId);
  });

  // Standard 640 (Jun, 30 Nov: Add dialogs review): the chip palette folds
  // behind "Show fields", so the 780 "tp-modal-wide" is gone.
  // Fire an initial preview render
  setTimeout(() => _tpRefreshPreview(entityType, entityId), 0);
}

// Render the live preview underneath the formula textarea.
function _tpRefreshPreview(entityType, entityId) {
  const wrap = document.getElementById('tp-preview');
  if (!wrap) return;
  const formula = (document.getElementById('tp-formula')?.value || '').trim();
  wrap.classList.remove('tp-preview-error');
  if (!formula) {
    wrap.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.html.template.889f449e44", { defaultValue: "<span style=\"color:var(--text-muted)\">Build or type a formula above — its computed value appears here as you go.</span>" }) : ('<span style="color:var(--text-muted)">Build or type a formula above — its computed value appears here as you go.</span>'));
    return;
  }
  const entity = entityType === 'batch' ? getBatch(entityId) : db.formulations.find(x => x.id === entityId);
  if (!entity) { wrap.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.html.template.747ee12315", { defaultValue: "<span style=\"color:var(--danger)\">Entity not found.</span>" }) : ('<span style="color:var(--danger)">Entity not found.</span>')); return; }
  const { source, rows } = _tpEffectiveComposition(entityType, entity);
  const evalRows = _tpBuildRows(rows);
  const ingMissingFields = new Set();
  // Detect refs to ing.X / ing['X'] so we can warn when the row's ingredient lacks them
  const referencedIngFields = new Set();
  const re = /\bing\s*(?:\.\s*([A-Za-z_][A-Za-z0-9_]*)|\[\s*['"]([^'"]+)['"]\s*\])/g;
  let m;
  while ((m = re.exec(formula)) !== null) referencedIngFields.add(m[1] || m[2]);
  evalRows.forEach(r => {
    referencedIngFields.forEach(field => {
      if (r.ing && r.ing[field] == null && !r.ing._isSubFormula) {
        ingMissingFields.add(`${r.ing.name || '?'}: ${field}`);
      }
    });
  });
  // Resolve `[Param Name]` cross-references against the entity's other
  // parameters so the live preview matches what the saved table will show.
  const otherParams = _tpEffectiveParams(entityType, entity);
  const otherResults = _tpEvaluateAll(otherParams, evalRows);
  const paramValueMap = {};
  const knownParamNames = new Set();
  otherParams.forEach(p => {
    const nm = String(p.name || '').trim().toLowerCase();
    if (!nm) return;
    knownParamNames.add(nm);
    const r = otherResults[p.id];
    if (r && _tpHasVal(r.value)) paramValueMap[nm] = r.value;
  });
  const unknownRefs = _tpScanParamRefs(formula)
    .map(r => r.name)
    .filter(n => !knownParamNames.has(n.toLowerCase()));

  let result;
  try {
    result = _tpEvaluate(_tpSubstituteParamRefs(formula, paramValueMap), evalRows);
  } catch (e) {
    wrap.classList.add('tp-preview-error');
    wrap.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.html.template.17050b440f", { defaultValue: "<div style=\"color:var(--danger);font-size:12.5px\"><strong>Can’t compute yet:</strong> {{p0}}</div>", p0: esc(e.message) }) : (`<div style="color:var(--danger);font-size:12.5px"><strong>Can’t compute yet:</strong> ${esc(e.message)}</div>`));
    return;
  }
  // A text result waits for every value it reads (49w), as in the saved table.
  const held = _tpIsText(result) && (ingMissingFields.size > 0
    || _tpScanParamRefs(formula).some(ref => { const q = otherParams.find(x => String(x.name || '').trim().toLowerCase() === ref.name.toLowerCase()); const rr = q && otherResults[q.id]; return !!(rr && (rr.held || (_tpHasVal(rr.value) && _tpMissingNote(_tpMissingInputs(q.formula, evalRows))))); }));
  if (held) result = null;
  const valueStr = Number.isFinite(result) ? _tpFmtValue(result) : _tpIsText(result) ? result : (result == null || typeof result === 'number' ? '—' : String(result));
  const unit = (document.getElementById('tp-unit')?.value || '').trim();
  const sourceChip = entityType === 'batch'
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.ui.var.e72504241f", { defaultValue: "<span style=\"color:var(--text-muted);font-size:11px;margin-left:6px\">on {{p0}}</span>", p0: source === 'actual' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.ui.var.2d490c8315", { defaultValue: "actual composition" }) : ('actual composition')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.ui.var.8be2814d6e", { defaultValue: "formula proposal" }) : ('formula proposal')) }) : (`<span style="color:var(--text-muted);font-size:11px;margin-left:6px">on ${source === 'actual' ? 'actual composition' : 'formula proposal'}</span>`))
    : '';
  // Judged against the Spec min/max fields' CURRENT values, not a saved
  // p.spec — so editing them updates this color before the row is saved,
  // the same live behavior the formula field already had.
  const specMinRaw = document.getElementById('tp-spec-min')?.value;
  const specMaxRaw = document.getElementById('tp-spec-max')?.value;
  const liveSpec = {
    min: specMinRaw !== '' && specMinRaw != null ? parseFloat(specMinRaw) : null,
    max: specMaxRaw !== '' && specMaxRaw != null ? parseFloat(specMaxRaw) : null,
  };
  const pfBadge = _tpSpecBadgeHtml(result, liveSpec);
  const missingHtml = ingMissingFields.size
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.ui.var.a8ef60fe7c", { defaultValue: "<div style=\"margin-top:6px;color:var(--dk-amber-fg, #d97706);font-size:11.5px\"><strong><span class=\"fl-warn\" aria-hidden=\"true\"></span> {{p0}} missing field{{p1}}:</strong> {{p2}}{{p3}}</div>", p0: ingMissingFields.size, p1: ingMissingFields.size===1?'':'s', p2: [...ingMissingFields].slice(0, 4).map(esc).join(', '), p3: ingMissingFields.size > 4 ? '…' : '' }) : (`<div style="margin-top:6px;color:var(--dk-amber-fg, #d97706);font-size:11.5px"><strong><span class="fl-warn" aria-hidden="true"></span> ${ingMissingFields.size} missing field${ingMissingFields.size===1?'':'s'}:</strong> ${[...ingMissingFields].slice(0, 4).map(esc).join(', ')}${ingMissingFields.size > 4 ? '…' : ''}</div>`))
    : '';
  const unknownRefHtml = unknownRefs.length
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.ui.var.75aa42e643", { defaultValue: "<div style=\"margin-top:6px;color:var(--dk-amber-fg, #d97706);font-size:11.5px\"><strong><span class=\"fl-warn\" aria-hidden=\"true\"></span> Unknown parameter{{p0}}:</strong> {{p1}}{{p2}} — check the name matches another parameter exactly.</div>", p0: unknownRefs.length===1?'':'s', p1: unknownRefs.slice(0, 4).map(n => esc('[' + n + ']')).join(', '), p2: unknownRefs.length > 4 ? '…' : '' }) : (`<div style="margin-top:6px;color:var(--dk-amber-fg, #d97706);font-size:11.5px"><strong><span class="fl-warn" aria-hidden="true"></span> Unknown parameter${unknownRefs.length===1?'':'s'}:</strong> ${unknownRefs.slice(0, 4).map(n => esc('[' + n + ']')).join(', ')}${unknownRefs.length > 4 ? '…' : ''} — check the name matches another parameter exactly.</div>`))
    : '';
  wrap.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.html.template.583950351e", { defaultValue: "<div style=\"display:flex;align-items:baseline;gap:8px;flex-wrap:wrap\"> <span style=\"font-size:15px;color:var(--dk-faint, #94a3b8);font-weight:600\" aria-hidden=\"true\">=</span> <span style=\"font-size:28px;line-height:1.1;font-weight:700;color:var(--primary);font-variant-numeric:tabular-nums\">{{p0}}</span> {{p1}} {{p2}} {{p3}} </div> <div style=\"margin-top:5px;color:var(--text-muted);font-size:11.5px\">Evaluated over {{p4}} composition row{{p5}}.</div> {{p6}} {{p7}} {{p8}}", p0: esc(valueStr), p1: unit ? `<span translate="no" style="font-size:14px;color:var(--text-muted);font-weight:500">${esc(unit)}</span>` : '', p2: pfBadge, p3: sourceChip, p4: evalRows.length, p5: evalRows.length===1?'':'s', p6: held ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.html.template.ebb4e6b745", { defaultValue: "<div style=\"margin-top:6px;color:var(--dk-amber-fg, #d97706);font-size:11.5px\"><span class=\"fl-warn\" aria-hidden=\"true\"></span> No text result until every value it reads is there. Enter 0 where an ingredient truly has none.</div>" }) : (`<div style="margin-top:6px;color:var(--dk-amber-fg, #d97706);font-size:11.5px"><span class="fl-warn" aria-hidden="true"></span> No text result until every value it reads is there. Enter 0 where an ingredient truly has none.</div>`)) : '', p7: missingHtml, p8: unknownRefHtml }) : (`
    <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
      <span style="font-size:15px;color:var(--dk-faint, #94a3b8);font-weight:600" aria-hidden="true">=</span>
      <span style="font-size:28px;line-height:1.1;font-weight:700;color:var(--primary);font-variant-numeric:tabular-nums">${esc(valueStr)}</span>
      ${unit ? `<span translate="no" style="font-size:14px;color:var(--text-muted);font-weight:500">${esc(unit)}</span>` : ''}
      ${pfBadge}
      ${sourceChip}
    </div>
    <div style="margin-top:5px;color:var(--text-muted);font-size:11.5px">Evaluated over ${evalRows.length} composition row${evalRows.length===1?'':'s'}.</div>
    ${held ? `<div style="margin-top:6px;color:var(--dk-amber-fg, #d97706);font-size:11.5px"><span class="fl-warn" aria-hidden="true"></span> No text result until every value it reads is there. Enter 0 where an ingredient truly has none.</div>` : ''}
    ${missingHtml}
    ${unknownRefHtml}
  `));
}

// ---- Preset catalog ----
//
// Industry-standard parameters users can one-click add. Drawn from the
// Allnex/Morgan/BASF gap analyses + common coatings practice. Each
// preset is the same shape as a stored parameter; click to add to the
// current formulation/batch.
function _tpPresetCatalog() {
  return [
    // ---- Coatings ----
    {
      group: 'Coatings',
      name: 'Non-Volatiles (NV)',
      unit: '%',
      formula: "100 * SUM(row.amount * ing.nonVolatile) / SUM(row.amount)",
      description: 'Share of the paint left after drying. Pigments, fillers and extenders count whole; water, solvents and coalescents count zero; binders and other ingredients need ing.solids (custom field, 0–100). Counts through premixes.',
    },
    {
      group: 'Coatings',
      name: 'Hydroxylic Value (OHV)',
      unit: 'mg KOH/g',
      formula: "56100 * SUM(row.amount * ing['OH mol']) / SUM(row.amount)",
      description: 'OHV = 56100 × Σ(weight × mol OH) / total weight. Needs ing[\"OH mol\"] (mol OH per gram).',
    },
    {
      group: 'Coatings',
      name: 'Acid Value (AV)',
      unit: 'mg KOH/g',
      formula: "56100 * SUM(row.amount * ing['acid mol']) / SUM(row.amount)",
      description: 'AV = 56100 × Σ(weight × mol acid) / total weight. Needs ing[\"acid mol\"] (mol COOH per gram).',
    },
    {
      group: 'Coatings',
      name: 'Pigment Volume Concentration (PVC)',
      unit: '%',
      formula: "100 * SUM(row.amount * ing.pigmentVolume) / SUM(row.amount * ing.dryVolume)",
      description: 'PVC = pigment and filler volume / dry film volume. Needs ing.density on every row, and ing.solids on binders and additives (pigments, fillers and solvents need none). Counts through premixes.',
    },
    {
      group: 'Coatings',
      name: 'VOC (g/L)',
      unit: 'g/L',
      formula: "1000 * SUM(row.amount * ing.volatileOrganic) / SUM(row.amount * ing.volume)",
      description: 'Volatile organic grams per liter of paint (water not counted). Solvents and coalescents count whole; give a resin solution a VOC % field. Needs ing.density on every row. Counts through premixes.',
    },
    // Conditions (49v): IF gives text by a threshold. Each works out its own number, so it
    // needs no other parameter; change the limits to your own.
    {
      group: 'Coatings',
      name: 'VOC class',
      unit: '',
      formula: "IF(1000 * SUM(row.amount * ing.volatileOrganic) / SUM(row.amount * ing.volume) <= 50, 'Low VOC', 'Standard')",
      description: 'Low VOC at 50 g/L or less, else Standard. Set the limit your market uses. Needs ing.density on every row.',
    },
    // ---- Reactive (js/reactive.js; Jun 27 Oct: an index everywhere, acid counts toward the NCO demand) ----
    // ing.epoxy … ing.vinyl are meq/g from each ingredient's Reactive groups (0 when it has none). The formula's
    // Composition tab shows the same numbers in its balance strip.
    {
      group: 'Reactive',
      name: 'Amine H : epoxy index',
      unit: '',
      formula: '100 * SUM(row.amount * ing.amineH) / SUM(row.amount * ing.epoxy)',
      description: 'Amine H equivalents per 100 epoxy equivalents; 100 = stoichiometric. From each ingredient’s Reactive groups (EEW, AHEW).',
    },
    {
      group: 'Reactive',
      name: 'Mix ratio check',
      unit: '',
      formula: "IF(100 * SUM(row.amount * ing.amineH) / SUM(row.amount * ing.epoxy) < 95, 'Amine short', IF(100 * SUM(row.amount * ing.amineH) / SUM(row.amount * ing.epoxy) > 105, 'Amine excess', 'On ratio'))",
      description: 'On ratio for an amine H : epoxy index of 95 to 105, else which side is off. Same groups as the index.',
    },
    {
      group: 'Reactive',
      name: 'Isocyanate index',
      unit: '',
      formula: '100 * SUM(row.amount * ing.nco) / SUM(row.amount * (ing.oh + ing.amineH + ing.cooh))',
      description: 'NCO equivalents per 100 equivalents of OH, amine H and COOH. From NCO %, OH number, AHEW and acid value. Water isn’t counted: see the preset with water.',
    },
    {
      group: 'Reactive',
      name: 'Isocyanate index (with water)',
      unit: '',
      formula: '100 * SUM(row.amount * ing.nco) / SUM(row.amount * (ing.oh + ing.amineH + ing.cooh + ing.h2o))',
      description: 'As the isocyanate index, with water counted (one H₂O takes two NCO): foams and moisture cure. Water itself counts; give other ingredients a Water group for their moisture.',
    },
    {
      group: 'Reactive',
      name: 'Si-H : vinyl index',
      unit: '',
      formula: '100 * SUM(row.amount * ing.sih) / SUM(row.amount * ing.vinyl)',
      description: 'Si-H per 100 vinyl equivalents, for addition-cure silicones. From each ingredient’s Si-H and vinyl content.',
    },
    {
      group: 'Reactive',
      name: 'Degree of neutralization',
      unit: '%',
      formula: '100 * SUM(row.amount * (ing.amine + ing.base)) / SUM(row.amount * ing.cooh)',
      description: 'Base equivalents per 100 acid equivalents, for waterborne resins and carbomer gels. From amine value and acid value; NaOH and KOH by CAS.',
    },
    // Soap (1 Dec): lye against the oils' SAP values, read as superfat (the strip's number); lye concentration is the
    // lye's share of lye + water (water by CAS, or an ingredient's Water group: 1 meq/g of h2o = 9.008 mg of water).
    {
      group: 'Reactive',
      name: 'Superfat',
      unit: '%',
      formula: '100 - 100 * SUM(row.amount * ing.base) / SUM(row.amount * ing.ester)',
      description: 'Oil left unsaponified: 5 % means 5 % less lye than the oils take. Below 0 is lye excess. From SAP values; NaOH and KOH by CAS (recipe amounts are pure lye).',
    },
    {
      group: 'Reactive',
      name: 'Lye concentration',
      unit: '%',
      formula: '100 * SUM(row.amount * ing.lyeMass) / (SUM(row.amount * ing.lyeMass) + 0.009008 * SUM(row.amount * ing.h2o))',
      description: 'Pure lye as a share of lye + water. Water counts by CAS; give other ingredients (a lye solution, sodium lactate) a Water group.',
    },
    {
      group: 'Reactive',
      name: 'Blend EEW',
      unit: 'g/eq',
      formula: '1000 * SUM(row.amount WHERE ing.epoxy > 0) / SUM(row.amount * ing.epoxy)',
      description: 'Epoxy equivalent weight of the epoxy-bearing part (resins and reactive diluents).',
    },
    {
      group: 'Reactive',
      name: 'Blend OHV',
      unit: 'mg KOH/g',
      formula: '56.1 * SUM(row.amount * ing.oh) / SUM(row.amount)',
      description: 'OH number of the whole formula, from each ingredient’s OH number.',
    },
    {
      group: 'Reactive',
      name: 'Blend AV',
      unit: 'mg KOH/g',
      formula: '56.1 * SUM(row.amount * ing.cooh) / SUM(row.amount)',
      description: 'Acid value of the whole formula, from each ingredient’s acid value.',
    },
    {
      group: 'Reactive',
      name: 'Blend NCO',
      unit: '%',
      formula: '4.202 * SUM(row.amount * ing.nco) / SUM(row.amount)',
      description: 'NCO content of the whole formula (a Part B or a prepolymer), from each ingredient’s NCO %.',
    },
    // ---- Surfactants / emulsions ----
    {
      group: 'Surfactants',
      name: 'Blend HLB',
      unit: '',
      formula: "SUM(row.amount * ing.hlb WHERE ing.hlb) / SUM(row.amount WHERE ing.hlb)",
      description: 'Weight-average HLB of the emulsifier blend (only rows that carry an HLB count). Match it to the oil phase\'s required HLB. Needs ing.hlb (Surfactant details, 0–20).',
    },
    {
      group: 'Surfactants',
      name: 'Emulsion type',
      unit: '',
      formula: "IF(SUM(row.amount * ing.hlb WHERE ing.hlb) / SUM(row.amount WHERE ing.hlb) <= 6, 'W/O (water in oil)', IF(SUM(row.amount * ing.hlb WHERE ing.hlb) / SUM(row.amount WHERE ing.hlb) >= 8, 'O/W (oil in water)', 'Between W/O and O/W'))",
      description: 'What the blend HLB favors: 3 to 6 water in oil, 8 to 18 oil in water. Needs ing.hlb.',
    },
    // ---- Food & nutrition ----
    // Per 100 g of product: Σ(row wt% × ingredient value per 100 g) / Σ(row wt%).
    // Dividing by SUM(row.amount), not 100, keeps it right when the rows don't
    // add up to exactly 100 (grams are converted to wt% before this runs).
    {
      group: 'Food & nutrition',
      name: 'Energy',
      unit: 'kcal/100g',
      formula: 'SUM(row.amount * (4 * ing.protein + 4 * ing.carb + 9 * ing.fat)) / SUM(row.amount)',
      description: 'Energy from the general Atwater factors: 4 kcal/g protein, 4 kcal/g carbohydrate, 9 kcal/g fat. Needs ing.protein, ing.carb and ing.fat (g/100g). An ingredient missing any one of the three adds nothing at all, so fill all three.',
    },
    {
      group: 'Food & nutrition',
      name: 'Energy (kJ)',
      unit: 'kJ/100g',
      formula: 'SUM(row.amount * (17 * ing.protein + 17 * ing.carb + 37 * ing.fat)) / SUM(row.amount)',
      description: 'Energy in kilojoules: 17 kJ/g protein, 17 kJ/g carbohydrate, 37 kJ/g fat. Needs ing.protein, ing.carb and ing.fat (g/100g).',
    },
    {
      group: 'Food & nutrition',
      name: 'Energy (food factors)',
      unit: 'kcal/100g',
      formula: 'SUM(row.amount * ing.atwater) / SUM(row.amount)',
      description: 'Energy by each ingredient\u2019s own calorie factors from USDA (milk protein 4.27, not 4), the general 4 / 9 / 4 where it has none. Needs ing.protein, ing.fat and ing.carb; Look up in USDA keeps the factors.',
    },
    {
      group: 'Food & nutrition',
      name: 'Energy (food factors, kJ)',
      unit: 'kJ/100g',
      formula: '4.184 * SUM(row.amount * ing.atwater) / SUM(row.amount)',
      description: 'The same in kilojoules (1 kcal = 4.184 kJ).',
    },
    {
      group: 'Food & nutrition',
      name: 'Protein (from nitrogen)',
      unit: 'g/100g',
      formula: 'SUM(row.amount * ing.nitrogen * ing.nFactor) / SUM(row.amount)',
      description: 'Protein from measured nitrogen: N \u00d7 each ingredient\u2019s own factor from USDA (milk 6.38, wheat 5.83), 6.25 where it has none. Needs ing.nitrogen (g/100g).',
    },
    {
      group: 'Food & nutrition',
      name: 'Protein',
      unit: 'g/100g',
      formula: 'SUM(row.amount * ing.protein) / SUM(row.amount)',
      description: 'Protein per 100 g of product. Needs ing.protein (g/100g).',
    },
    {
      group: 'Food & nutrition',
      name: 'Total fat',
      unit: 'g/100g',
      formula: 'SUM(row.amount * ing.fat) / SUM(row.amount)',
      description: 'Fat per 100 g of product. Needs ing.fat (g/100g).',
    },
    {
      group: 'Food & nutrition',
      name: 'Carbohydrate',
      unit: 'g/100g',
      formula: 'SUM(row.amount * ing.carb) / SUM(row.amount)',
      description: 'Carbohydrate per 100 g of product. Needs ing.carb (g/100g).',
    },
    {
      group: 'Food & nutrition',
      name: 'Total sugars',
      unit: 'g/100g',
      formula: 'SUM(row.amount * ing.sugar) / SUM(row.amount)',
      description: 'Sugars per 100 g of product. Needs ing.sugar (g/100g).',
    },
    {
      group: 'Food & nutrition',
      name: 'Sodium',
      unit: 'mg/100g',
      formula: 'SUM(row.amount * ing.sodium) / SUM(row.amount)',
      description: 'Sodium per 100 g of product. Needs ing.sodium in mg/100g (table salt is about 39,300).',
    },
    {
      group: 'Food & nutrition',
      name: 'Salt',
      unit: 'g/100g',
      formula: '2.5 * SUM(row.amount * ing.sodium) / SUM(row.amount) / 1000',
      description: 'Salt equivalent as on EU labels: sodium × 2.5, in g/100g. Needs ing.sodium in mg/100g.',
    },
    {
      group: 'Food & nutrition',
      name: 'Sugar claim',
      unit: '',
      formula: "IF(SUM(row.amount * ing.sugar) / SUM(row.amount) <= 0.5, 'Sugar free', IF(SUM(row.amount * ing.sugar) / SUM(row.amount) <= 5, 'Low sugar', 'No sugar claim'))",
      description: 'EU limits for solids: sugar free at 0.5 g/100g or less, low sugar at 5. Drinks use 2.5 g/100 mL for low sugar. Needs ing.sugar.',
    },
    {
      group: 'Food & nutrition',
      name: 'Salt claim',
      unit: '',
      formula: "IF(SUM(row.amount * ing.sodium) / SUM(row.amount) <= 5, 'Salt free', IF(SUM(row.amount * ing.sodium) / SUM(row.amount) <= 40, 'Very low salt', IF(SUM(row.amount * ing.sodium) / SUM(row.amount) <= 120, 'Low salt', 'No salt claim')))",
      description: 'EU limits by sodium: 5, 40 and 120 mg/100g for salt free, very low and low. Needs ing.sodium in mg/100g.',
    },
    {
      group: 'Food & nutrition',
      name: 'Protein claim',
      unit: '',
      formula: "IF(4 * SUM(row.amount * ing.protein) >= 0.2 * SUM(row.amount * (4 * ing.protein + 4 * ing.carb + 9 * ing.fat)), 'High protein', IF(4 * SUM(row.amount * ing.protein) >= 0.12 * SUM(row.amount * (4 * ing.protein + 4 * ing.carb + 9 * ing.fat)), 'Source of protein', 'No protein claim'))",
      description: 'EU: high protein when protein gives 20% of the energy, source of protein at 12%. Needs ing.protein, ing.carb and ing.fat.',
    },
    // ---- General ----
    {
      group: 'General',
      name: 'Total Weight',
      unit: 'g',
      formula: 'SUM(row.amount)',
      description: 'Total mass of all composition rows (assumes amounts are in the same unit).',
    },
    {
      group: 'General',
      name: 'Cost / kg',
      unit: '$/kg',
      formula: 'SUM(row.amount * ing.cost) / SUM(row.amount)',
      description: 'Weighted-average cost per kg. Needs ing.cost (priced in the ingredient\'s own cost unit — typically $/kg).',
    },
    {
      group: 'General',
      name: 'Ingredient count',
      unit: '',
      formula: 'COUNT()',
      description: 'How many composition rows this formula has.',
    },
    {
      group: 'General',
      name: 'Resin count',
      unit: '',
      formula: "COUNT(WHERE ing.class == 'Resin')",
      description: 'How many rows are classified as resin (needs ing.class).',
    },
  ];
}

// Picker modal — group by category, click to add.
function openTheoreticalParamPresets(entityType, entityId) {
  const presets = _tpPresetCatalog();
  const groups = {};
  presets.forEach(p => { (groups[p.group || 'Other'] = groups[p.group || 'Other'] || []).push(p); });
  const presetsJson = JSON.stringify(presets).replace(/'/g, '&#39;');
  const html = Object.entries(groups).map(([g, items]) => `
    <div style="margin-bottom:14px">
      <div style="font-size:11px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px">${esc(g)}</div>
      <div style="display:flex;flex-direction:column;gap:6px">
        ${items.map((p, idx) => {
          const globalIdx = presets.indexOf(p);
          return `<button type="button" class="btn btn-secondary" style="display:flex;flex-direction:column;align-items:flex-start;text-align:left;padding:10px 14px;width:100%;gap:4px;white-space:normal;line-height:1.4"
            onclick="_tpAddPresetByIndex('${entityType}','${entityId}',${globalIdx})">
            <div style="font-weight:600;font-size:13.5px">${esc(p.name)}${p.unit ? ` <span style="font-weight:400;color:var(--text-muted)">(${esc(p.unit)})</span>` : ''}</div>
            <div style="font-family:ui-monospace,monospace;font-size:11px;color:var(--dk-text-3, #475569);word-break:break-all">${esc(p.formula)}</div>
            ${p.description ? `<div style="font-size:11.5px;color:var(--text-muted)">${esc(p.description)}</div>` : ''}
          </button>`;
        }).join('')}
      </div>
    </div>
  `).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.dialog.modal.1eb130ae9c", { defaultValue: "Pick a preset" }) : ('Pick a preset')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.theoretical-params.dialog.modal.29e8550790", { defaultValue: "<div style=\"margin-bottom:10px;font-size:12.5px;color:var(--text-muted)\"> Click a preset to add it to this {{p0}}. You can edit the formula afterwards. </div> {{p1}}", p0: entityType === 'batch' ? 'batch' : 'formula', p1: html }) : (`
    <div style="margin-bottom:10px;font-size:12.5px;color:var(--text-muted)">
      Click a preset to add it to this ${entityType === 'batch' ? 'batch' : 'formula'}. You can edit the formula afterwards.
    </div>
    ${html}
  `)), null); // Nothing to save: each preset adds itself and closes, so the one button reads Close (25 Dec)
}

function _tpAddPresetByIndex(entityType, entityId, idx) {
  const presets = _tpPresetCatalog();
  const p = presets[idx];
  if (!p) return;
  addTheoreticalParam(entityType, entityId, {
    name: p.name,
    formula: p.formula,
    unit: p.unit || '',
    description: p.description || '',
    spec: null,
  });
  // Close the preset modal and re-render the detail page
  if (typeof closeModal === 'function') closeModal();
  else document.querySelector('.modal-backdrop')?.remove();
  if (entityType === 'batch') renderBatchDetail(entityId);
  else renderFormulationDetail(entityId);
}
