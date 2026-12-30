var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// flSafeExpr: evaluates the small expression languages (theoretical-parameter formulas, smart search, computed columns)
// WITHOUT handing text to the JavaScript engine. Those expressions are shared workspace data that run in every member's
// browser, and each earlier guard was a filter in front of `new Function`: a filter reads text one way and the engine
// another, so a gap between them was code execution on the lab origin (B21, then the security review of 5 Nov: a
// comment hid code from the filter). Here there is no second reading. This file tokenizes, parses and runs the
// expression itself, so nothing outside the grammar below can happen:
//   literals (decimal numbers, quoted strings, true false null undefined NaN Infinity), [a, b] lists, names the caller
//   passed in, x.y x?.y x[y], name(…) calls of a passed-in function, x => … , ! - +, * / % **, + -, < <= > >=,
//   == != === !==, && || ??, ? :
// No comments, no regex, no templates, no assignment, no `new`, no statements. A call's target must be a name the
// caller passed in (or Math.fn when asked for), so a value can never be called. Reading a member never returns a
// function, and never reaches the prototype machinery.
// Kept dependency-free: mcp/vendor and kiosk/vendor hold exact copies.
const _FL_SX_BLOCKED = new Set(['constructor', '__proto__', 'prototype', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);
const _FL_SX_LITERALS = { true: true, false: false, null: null, undefined: undefined, NaN: NaN, Infinity: Infinity };
const _FL_SX_MATH = (() => {
  const m = Object.create(null);
  for (const k of Object.getOwnPropertyNames(Math)) m[k] = Math[k];
  return Object.freeze(m);
})();

function _flSxTokens(src) {
  const out = [], s = String(src), n = s.length;
  const OPS = ['===', '!==', '**', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '+', '-', '*', '/', '%', '<', '>', '!', '?', ':', '(', ')', '[', ']', ',', '.'];
  let i = 0;
  while (i < n) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, v = '';
      for (;;) {
        if (j >= n) throw new Error(flMsg('ui.safexpr.err_quote_unclosed', null, "A quote is never closed"));
        const d = s[j];
        if (d === c) break;
        if (d === '\n') throw new Error(flMsg('ui.safexpr.err_quote_unclosed', null, "A quote is never closed"));
        if (d === '\\') {
          const e = s[j + 1];
          if (e === undefined) throw new Error(flMsg('ui.safexpr.err_quote_unclosed', null, "A quote is never closed"));
          if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(s.slice(j + 2, j + 6))) { v += String.fromCharCode(parseInt(s.slice(j + 2, j + 6), 16)); j += 6; continue; }
          v += ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' })[e] ?? e;
          j += 2; continue;
        }
        v += d; j++;
      }
      out.push({ t: 'str', v }); i = j + 1; continue;
    }
    const num = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i, i + 64));
    if (num) { out.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue; }
    const id = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(s.slice(i, i + 256));
    if (id) { out.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    const op = OPS.find(o => s.startsWith(o, i));
    if (!op) throw new Error(flMsg('ui.safexpr.err_cant_use_here', { p0: c }, "\"{{p0}}\" can't be used here"));
    // `/*` and `//` are not in this language: a comment is how code once hid from a filter.
    if (op === '/' && (s[i + 1] === '*' || s[i + 1] === '/')) throw new Error(flMsg('ui.safexpr.err_comments_not_allowed', null, "Comments aren't part of this language"));
    out.push({ t: 'op', v: op }); i += op.length;
  }
  return out;
}

function _flSxParse(src, names, nsNames) {
  const toks = _flSxTokens(src);
  let p = 0, depth = 0;
  const peek = (v) => { const t = toks[p]; return !!t && t.t === 'op' && t.v === v; };
  const eat = (v) => { if (peek(v)) { p++; return true; } return false; };
  const need = (v) => { if (!eat(v)) throw new Error(flMsg('ui.safexpr.err_expected', { p0: v }, "Expected \"{{p0}}\"")); };
  const enter = () => { if (++depth > 200) throw new Error(flMsg('ui.safexpr.err_too_deep', null, "Too deeply nested")); };

  // The compiled form: closures over an environment (no prototype, so a name can't resolve to anything inherited).
  const member = (obj, key) => {
    if (obj == null) throw new TypeError(flMsg('ui.safexpr.err_member_of_nothing', null, "Cannot read a member of nothing"));
    const k = typeof key === 'symbol' ? '' : String(key);
    if (_FL_SX_BLOCKED.has(k)) return undefined;
    const v = obj[k];
    return typeof v === 'function' ? undefined : v;
  };

  function primary(scope) {
    const t = toks[p];
    if (!t) throw new Error(flMsg('ui.safexpr.err_ends_soon', null, "The expression ends too soon"));
    if (t.t === 'num' || t.t === 'str') { p++; const v = t.v; return () => v; }
    if (t.t === 'id') {
      p++;
      const name = t.v;
      if (peek('=>')) { p++; return arrow([name], scope); }
      if (peek('(')) {
        if (!scope.has(name)) throw new Error(flMsg('ui.safexpr.err_not_in_language', { p0: name }, "\"{{p0}}\" isn't part of this language"));
        return call(name, null, scope);
      }
      if (nsNames.has(name) && peek('.') && toks[p + 1] && toks[p + 1].t === 'id' && toks[p + 2] && toks[p + 2].t === 'op' && toks[p + 2].v === '(') {
        p++;
        const fn = toks[p++].v;
        return call(name, fn, scope);
      }
      if (scope.has(name)) return (env) => env[name];
      if (Object.prototype.hasOwnProperty.call(_FL_SX_LITERALS, name)) { const v = _FL_SX_LITERALS[name]; return () => v; }
      throw new Error(flMsg('ui.safexpr.err_not_in_language', { p0: name }, "\"{{p0}}\" isn't part of this language"));
    }
    if (eat('(')) {
      // (r) => … is the one parenthesised form that isn't a group.
      if (toks[p] && toks[p].t === 'id' && toks[p + 1] && toks[p + 1].t === 'op' && toks[p + 1].v === ')' && toks[p + 2] && toks[p + 2].t === 'op' && toks[p + 2].v === '=>') {
        const nm = toks[p].v; p += 3;
        return arrow([nm], scope);
      }
      const e = expr(scope);
      need(')');
      return e;
    }
    if (eat('[')) {
      const items = [];
      if (!peek(']')) do { items.push(expr(scope)); } while (eat(','));
      need(']');
      return (env) => items.map(f => f(env));
    }
    throw new Error(flMsg('ui.safexpr.err_cant_use_here', { p0: t.v }, "\"{{p0}}\" can't be used here"));
  }
  function arrow(params, scope) {
    const inner = new Set(scope); params.forEach(a => inner.add(a));
    const body = expr(inner), name = params[0];
    return (env) => (a) => { const e = Object.create(env); e[name] = a; return body(e); };
  }
  function call(name, method, scope) {
    need('(');
    const args = [];
    if (!peek(')')) do { args.push(expr(scope)); } while (eat(','));
    need(')');
    if (method != null) {
      return (env) => {
        const ns = env[name], f = ns && !_FL_SX_BLOCKED.has(method) ? ns[method] : null;
        if (typeof f !== 'function') throw new TypeError(flMsg('ui.safexpr.err_method_unavailable', { p0: name, p1: method }, "{{p0}}.{{p1}} isn't available"));
        return f(...args.map(a => a(env)));
      };
    }
    return (env) => {
      const f = env[name];
      if (typeof f !== 'function') throw new TypeError(flMsg('ui.safexpr.err_cant_call', { p0: name }, "{{p0}} can't be called"));
      return f(...args.map(a => a(env)));
    };
  }
  function postfix(scope) {
    let e = primary(scope);
    for (;;) {
      if (peek('.') || peek('?.')) {
        const opt = toks[p].v === '?.'; p++;
        if (opt && eat('[')) {
          const k = expr(scope); need(']');
          const o = e; e = (env) => { const v = o(env); return v == null ? undefined : member(v, k(env)); };
          continue;
        }
        const t = toks[p++];
        if (!t || t.t !== 'id') throw new Error(flMsg('ui.safexpr.err_expected_name_after_dot', null, 'Expected a name after "."'));
        const o = e, k = t.v;
        e = opt ? (env) => { const v = o(env); return v == null ? undefined : member(v, k); } : (env) => member(o(env), k);
      } else if (eat('[')) {
        const k = expr(scope); need(']');
        const o = e; e = (env) => member(o(env), k(env));
      } else if (peek('(')) {
        throw new Error(flMsg('ui.safexpr.err_value_not_callable', null, "A value can't be called like a function"));
      } else return e;
    }
  }
  function unary(scope) {
    enter();
    let r;
    if (eat('!')) { const a = unary(scope); r = (env) => !a(env); }
    else if (eat('-')) { const a = unary(scope); r = (env) => -a(env); }
    else if (eat('+')) { const a = unary(scope); r = (env) => +a(env); }
    else {
      const a = postfix(scope);
      if (eat('**')) { const b = unary(scope); r = (env) => a(env) ** b(env); } else r = a;
    }
    depth--;
    return r;
  }
  const BINARY = [
    ['??'], ['||'], ['&&'], ['==', '!=', '===', '!=='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%'],
  ];
  const APPLY = {
    '==': (a, b) => a == b, '!=': (a, b) => a != b, '===': (a, b) => a === b, '!==': (a, b) => a !== b,   // eslint-disable-line eqeqeq
    '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b,
    '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b,
  };
  function binary(level, scope) {
    if (level >= BINARY.length) return unary(scope);
    let left = binary(level + 1, scope);
    for (;;) {
      const t = toks[p];
      if (!t || t.t !== 'op' || !BINARY[level].includes(t.v)) return left;
      p++;
      const a = left, b = binary(level + 1, scope), op = t.v;
      if (op === '&&') left = (env) => a(env) && b(env);
      else if (op === '||') left = (env) => a(env) || b(env);
      else if (op === '??') left = (env) => a(env) ?? b(env);
      else { const f = APPLY[op]; left = (env) => f(a(env), b(env)); }
    }
  }
  function expr(scope) {
    enter();
    const test = binary(0, scope);
    let r = test;
    if (eat('?')) {
      const a = expr(scope); need(':'); const b = expr(scope);
      r = (env) => (test(env) ? a(env) : b(env));
    }
    depth--;
    return r;
  }
  const root = expr(new Set(names));
  if (p < toks.length) throw new Error(flMsg('ui.safexpr.err_cant_use_here', { p0: toks[p].v }, "\"{{p0}}\" can't be used here"));
  return root;
}

// Compiles `src` once; the result takes one argument per name in `params`. Throws on anything outside the language.
// opts.math: `Math.fn(…)` and `Math.PI` become available.
function flSafeExpr(src, params, opts) {
  const names = (params || []).slice(), ns = new Set();
  if (opts && opts.math) { names.push('Math'); ns.add('Math'); }
  const body = _flSxParse(src, names, ns);
  return (...args) => {
    const env = Object.create(null);
    (params || []).forEach((n, i) => { env[n] = args[i]; });
    if (opts && opts.math) env.Math = _FL_SX_MATH;
    return body(env);
  };
}
