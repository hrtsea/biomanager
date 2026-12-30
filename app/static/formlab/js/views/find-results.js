var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// FIND BY RESULTS — inverse selection (Tier 2)
// ============================================================
// A structured query builder: pick a grain (Formula / Sample / Batch),
// add per-parameter range criteria on TEST RESULTS, and get the matching
// entities with their evidence. Reuses the Tier-1 rollup engine
// (_smartExposeTestParams / _smartParamAlias from smart-search.js) so the
// matching semantics are identical to the list search bars.
//
// Per criterion you choose the aggregate: latest reading, mean, min, or
// max — so "every run ≤ X" (max) and "any run ≥ X" (min/max) are both
// expressible. Multiple criteria are AND-combined.
// ============================================================

const _frState = {
  grain: 'formulation',   // 'formulation' | 'sample' | 'batch'
  criteria: [],           // [{ param, agg, min, max }]
  // Scope narrows the population BEFORE criteria are applied — it bounds
  // both the matches and the distribution facets, so the histograms/stats
  // describe a coherent population (e.g. one project, one panel).
  // Multi-select scope: projects/panels/statuses are arrays (OR within a
  // field, AND across fields). Empty array = no constraint ("all").
  scope: { projects: [], formulas: [], panels: [], statuses: [], instruments: [], conditions: [], dateFrom: '', dateTo: '' },
  _scopeMenu: null,   // which scope dropdown is open (kept out of `scope` so
                      //  it doesn't change the entity-cache key)
};

// Close any open scope dropdown on an outside click.
document.addEventListener('click', (e) => {
  if (!_frState._scopeMenu) return;
  if (e.target.closest && e.target.closest('.fr-msel')) return;   // click inside a menu/button
  _frState._scopeMenu = null;
  // Hide EVERY scope dropdown generically (not a hardcoded list) so any facet —
  // including 'conditions' and anything added later — closes on an outside click.
  document.querySelectorAll('[id^="fr-msel-"]').forEach(el => { el.style.display = 'none'; });
  if (typeof _frPlaceScopeMenu === 'function') _frPlaceScopeMenu();
});

// ---- What can be searched (13n) ----------------------------------------
// Every test parameter, by kind:
//   num  — a number: a scalar as recorded, a curve as its FINAL point, a
//          distribution as its D50 (flMeasNum). Range criteria.
//   ord  — a ranked scale (pencil hardness, cross-cut): a grade range on the
//          scale ("at least HB"). It used to be left out.
//   text — a text result (appearance): is / is not a value. Left out too.
// A distribution with no D50 bin has no single value, so it stays out, named
// in `unsearchable` so the page can say why.
// → { list: [{ name, kind, unit, red, scale, values, n, min, max }], unsearchable, order }
// A parameter's unit: the one most of its readings carry, so one typo (pH 6.7 "g" among 769 with none, Jun 11 Nov) can't
// relabel it. A tie goes to a real unit. unitsOther: the rest, with how many readings carry each ('' = no unit).
function _frUnitOf(units) {
  const all = [...(units || new Map()).entries()].sort((a, b) => (b[1] - a[1]) || ((b[0] ? 1 : 0) - (a[0] ? 1 : 0)));
  return { unit: all.length ? all[0][0] : '', unitsOther: all.slice(1).map(([u, n]) => ({ u, n })) };
}
// "Units differ: g on 1 reading." under a criterion whose readings disagree.
function _frUnitMixHtml(meta) {
  const other = (meta && meta.unitsOther) || [];
  if (!other.length) return '';
  const part = o => `${o.u ? esc(o.u) : flMsg('ui.find.no_unit', null, "no unit")}` + ' ' + (o.n === 1 ? flMsg('ui.find.on_reading_one', { n: o.n }, "on {{n}} reading") : flMsg('ui.find.on_reading_many', { n: o.n }, "on {{n}} readings"));
  return `<div class="fr-unit-mix" style="font-size:11.5px;color:var(--dk-amber-fg, #b45309)">${flMsg('ui.find.units_differ', null, "Units differ:")} ${other.slice(0, 3).map(part).join(', ')}${other.length > 3 ? ', …' : ''}.</div>`;
}
function _frTestCatalog() {
  const m = new Map(), noD50 = new Set(), pairs = [];
  (db.testResults || []).forEach(t => (t.measurements || []).forEach(meas => {
    const name = (meas.parameter || '').trim();
    if (!name) return;
    pairs.push({ m: meas, t });
    const type = flMeasType(meas);
    let e = m.get(name);
    if (!e) { e = { name, units: new Map(), n: 0, kinds: new Set(), red: '', scale: null, values: new Map(), min: Infinity, max: -Infinity }; m.set(name, e); }
    // Words have no unit, so they don't count as readings without one (24 Dec: "no unit on 3 readings", all "separated").
    if (type !== 'categorical') { const u = String(meas.unit || '').trim(); e.units.set(u, (e.units.get(u) || 0) + 1); }
    if (type === 'ordinal' && Array.isArray(meas.scale) && meas.scale.length) {
      e.kinds.add('ord'); if (!e.scale) e.scale = meas.scale.map(String); e.n++; return;
    }
    if (type === 'ordinal' || type === 'categorical') {
      const v = String(meas.value == null ? '' : meas.value).trim();
      if (v) { e.kinds.add('text'); if (!e.values.has(v.toLowerCase())) e.values.set(v.toLowerCase(), v); e.n++; }
      return;
    }
    const v = flMeasNum(meas).value;   // never parseFloat(m.value): "12 points", "6B" (12v)
    if (!Number.isFinite(v)) { if (type === 'distribution') noD50.add(name); return; }
    e.kinds.add('num'); e.n++;
    e.min = Math.min(e.min, v); e.max = Math.max(e.max, v);
    if (type === 'time_series' && !e.red) e.red = 'final';
    if (type === 'distribution' && !e.red) e.red = 'D50';
  }));
  // A parameter recorded both ways is searched the most numeric way.
  const list = [...m.values()].filter(e => e.kinds.size).map(e => ({
    ..._frUnitOf(e.units), name: e.name, n: e.n, red: e.kinds.has('num') ? e.red : '',
    kind: e.kinds.has('num') ? 'num' : e.kinds.has('ord') ? 'ord' : 'text',
    scale: e.scale, values: [...e.values.values()].sort((x, y) => x.localeCompare(y)),
    min: e.min, max: e.max,
  }));
  const order = new Map();
  if (typeof flParamGroupsOf === 'function') {
    flParamGroupsOf(pairs, FL_PICKER_ORDER).forEach((g, gi) => g.params.forEach((p, pi) => order.set(p, { gi, pi, label: g.label })));
  }
  return { list, unsearchable: [...noD50].filter(n => !list.some(p => p.name === n)).sort(), order };
}

// Parameter → catalog entry, for the criteria in force (rebuilt per render).
let _frKindMemo = null;
function _frMetaOf(param) {
  if (!_frKindMemo) _frKindMemo = new Map(_frParamCatalog().map(p => [p.name, p]));
  return _frKindMemo.get(param) || null;
}

// A parameter's run-condition arms on one entity, PRIMARY first (_resultArms:
// no condition when there is any, else the longest record). Numbers come from
// _resultArms itself; ranked scales and text get the same arms here, one point
// per test date. Cached on the entity (entities are cached per scope).
function _frArmsOf(e, param) {
  if (!e._arms) e._arms = (typeof _resultArms === 'function') ? _resultArms(e.tests || []) : new Map();
  return e._arms.get(param) || [];
}
function _frGradedArmsOf(e, param) {
  if (!e._garms) {
    const by = new Map();   // name → Map(cond → { cond, m0, t0, days: Map(day → [reading]) })
    (e.tests || []).forEach(t => {
      const day = t.testDate ? String(t.testDate).slice(0, 10) : (t.createdAt ? flLocalDay(t.createdAt) : '');
      (t.measurements || []).forEach(x => {
        const name = (x.parameter || '').trim();
        const type = flMeasType(x);
        if (!name || (type !== 'ordinal' && type !== 'categorical')) return;
        const label = String(x.value == null ? '' : x.value).trim();
        if (!label) return;
        const cond = typeof flReadingCondKey === 'function' ? flReadingCondKey(x, t) : '';
        if (!by.has(name)) by.set(name, new Map());
        const arms = by.get(name);
        if (!arms.has(cond)) arms.set(cond, { cond, m0: x, t0: t, days: new Map() });
        const a = arms.get(cond);
        if (!a.days.has(day)) a.days.set(day, []);
        const r = flMeasNum(x, { ordinal: 'rank' }).value;
        a.days.get(day).push({ label, rank: Number.isFinite(r) ? r : null,
          pf: (typeof _evalPassFail === 'function') ? _evalPassFail(x, t.templateId) : '' });
      });
    });
    e._garms = new Map();
    by.forEach((arms, name) => {
      const list = [...arms.values()].map(a => {
        a.points = [...a.days.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([day, rs]) => ({ day, readings: rs }));
        a.n = a.points.length;
        return a;
      });
      // The same order as _resultArms.
      if (list.length > 1) {
        list.forEach(a => { a.isDefault = (typeof flCondDefaultScore === 'function') ? flCondDefaultScore(a.m0, a.t0) : 0; });
        list.sort((x, y) => ((x.cond ? 1 : 0) - (y.cond ? 1 : 0)) || (y.n - x.n) || (y.isDefault - x.isDefault)
          || y.points[y.points.length - 1].day.localeCompare(x.points[x.points.length - 1].day) || x.cond.localeCompare(y.cond));
      }
      e._garms.set(name, list);
    });
  }
  return e._garms.get(param) || [];
}
// The arm a criterion reads: its chosen condition, or the primary arm.
// crit.cond: undefined → primary; '' → no run condition; a key → that condition.
function _frPickArm(arms, cond) {
  if (!arms.length) return null;
  return cond == null ? arms[0] : (arms.find(a => a.cond === cond) || null);
}
// One test date of a ranked scale → its LOWER-median grade (a real grade,
// Stability's rule); of a text result → its most frequent value, a tie to a
// failing one.
function _frDayGrade(rs) {
  const ranked = rs.filter(r => r.rank != null).sort((a, b) => a.rank - b.rank);
  return ranked.length ? ranked[Math.floor((ranked.length - 1) / 2)] : rs[rs.length - 1];
}
function _frDayText(rs) {
  const k = r => r.label.toLowerCase();
  const cnt = new Map(); rs.forEach(r => cnt.set(k(r), (cnt.get(k(r)) || 0) + 1));
  const top = Math.max(...cnt.values());
  const tied = rs.filter(r => cnt.get(k(r)) === top);
  return tied.find(r => r.pf === 'fail') || tied[0];
}

// A criterion's value on one entity: a number (num), a grade's position on the
// scale (ord), the latest text (text); null when the entity has none.
function _frVal(e, c) {
  const meta = _frMetaOf(c.param);
  if (!meta) return null;
  if (meta.cost) { const v = e.roll[_frKey(c)]; return (v != null && isFinite(v)) ? v : null; }
  if (meta.kind === 'num') {
    const a = _frPickArm(_frArmsOf(e, c.param), c.cond);
    if (a && a.words) return null;   // the latest is words ("separated"): an older number no longer describes it
    const v = a ? a[c.agg === 'mean' || c.agg === 'min' || c.agg === 'max' ? c.agg : 'latest'] : null;
    return (v != null && isFinite(v)) ? v : null;
  }
  const a = _frPickArm(_frGradedArmsOf(e, c.param), c.cond);
  if (!a || !a.points.length) return null;
  if (meta.kind === 'ord') {
    const ranks = a.points.map(p => _frDayGrade(p.readings).rank).filter(r => r != null);
    if (!ranks.length) return null;
    return c.agg === 'min' ? Math.min(...ranks) : c.agg === 'max' ? Math.max(...ranks) : ranks[ranks.length - 1];
  }
  return _frDayText(a.points[a.points.length - 1].readings).label;
}
// A text criterion: is / is not a value, on the latest date, every reading or
// any reading. No value chosen yet → having the test is enough.
function _frTextPass(e, c) {
  const a = _frPickArm(_frGradedArmsOf(e, c.param), c.cond);
  if (!a || !a.points.length) return false;
  if (!c.val) return true;
  const want = String(c.val).toLowerCase();
  const ok = (label) => (label.toLowerCase() === want) !== (c.op === 'isnot');
  if (c.agg === 'every') return a.points.every(p => p.readings.every(r => ok(r.label)));
  if (c.agg === 'any') return a.points.some(p => p.readings.some(r => ok(r.label)));
  return ok(_frDayText(a.points[a.points.length - 1].readings).label);
}
// The value as the page shows it.
function _frValText(e, c) {
  const meta = _frMetaOf(c.param);
  const v = _frVal(e, c);
  if (v == null) return '—';
  if (meta && meta.kind === 'ord') return (meta.scale && meta.scale[v - 1]) || String(v);
  if (meta && meta.kind === 'text') return String(v);
  return String(+(+v).toPrecision(4));
}
// The run conditions a parameter was measured under in scope → [{ value, label }],
// only when there are two or more (one condition needs no choosing).
function _frCondOptions(param, entities) {
  const meta = _frMetaOf(param);
  if (!meta || meta.cost) return [];
  const conds = new Set();
  entities.forEach(e => {
    if (!e.nTests) return;
    (meta.kind === 'num' ? _frArmsOf(e, param) : _frGradedArmsOf(e, param)).forEach(a => conds.add(a.cond));
  });
  if (conds.size < 2) return [];
  const keys = [...conds].sort((x, y) => ((x ? 1 : 0) - (y ? 1 : 0)) || x.localeCompare(y));
  const labels = keys.map(k => k ? flCondKeyLabel(k) : '');
  const tags = (typeof flCondTags === 'function') ? flCondTags(labels) : labels.map(l => l || flMsg('ui.find.cond_none', null, "no condition"));
  return keys.map((k, i) => ({ value: k, label: k ? tags[i] : flMsg('ui.find.no_condition', null, "No condition"), full: k ? labels[i] : flMsg('ui.find.no_run_condition', null, "No run condition recorded") }));
}

// Everything Find by Results can search: test parameters (in the shared order —
// type groups, the test panel's order) and the grain's cost metrics, each with
// how many in-scope records have it. In-scope first; empty-in-scope greyed below.
function _frParamCatalog() {
  const tc = _frTestCatalog();
  // The section follows how the parameter is SEARCHED (a parameter typed as a
  // number elsewhere but holding text here is a text search); the order within
  // a section is A–Z, as every parameter picker (FL_PICKER_ORDER, 14 Nov).
  const sectionOf = (p) => p.kind === 'ord' ? flMsg('ui.find.sec_ranked', null, "Ranked scales") : p.kind === 'text' ? flMsg('ui.find.sec_text', null, "Text results")
    : p.red === 'final' ? flMsg('ui.find.sec_curves', null, "Curves") : p.red === 'D50' ? flMsg('ui.find.sec_dist', null, "Distributions") : flMsg('ui.find.sec_numbers', null, "Numbers");
  const SECTIONS = [flMsg('ui.find.sec_numbers', null, "Numbers"), flMsg('ui.find.sec_curves', null, "Curves"), flMsg('ui.find.sec_dist', null, "Distributions"), flMsg('ui.find.sec_ranked', null, "Ranked scales"), flMsg('ui.find.sec_text', null, "Text results")];
  const list = tc.list.map(p => { const g = sectionOf(p); const o = tc.order.get(p.name); return Object.assign(p, { group: g, rank: { gi: SECTIONS.indexOf(g), pi: o ? o.gi * 1000 + o.pi : 999999 } }); });
  _frCostMetrics().forEach(metric => {
    const a = (typeof _smartParamAlias === 'function') ? _smartParamAlias(metric.name) : metric.name;
    let mn = Infinity, mx = -Infinity, n = 0;
    _frGetEntities().forEach(e => {
      if (!e.nTests) return;
      const v = e.roll[a];
      if (v != null && isFinite(v)) { mn = Math.min(mn, v); mx = Math.max(mx, v); n++; }
    });
    if (n > 0) list.push({ name: metric.name, min: mn, max: mx, unit: metric.unit, n, kind: 'num', cost: true, group: flMsg('ui.col.cost', null, "Cost"), red: '' });
  });
  _frKindMemo = new Map(list.map(p => [p.name, p]));
  // Scope-aware availability: how many IN-SCOPE records have a value — the
  // same reading the matcher and facets use, so "has data" is 1:1 with them.
  const entities = _frGetEntities();
  list.forEach(p => {
    const c = { param: p.name, agg: 'latest' };
    let n = 0;
    entities.forEach(e => { if (e.nTests && _frVal(e, c) != null) n++; });
    p.nScope = n;
    p.inScope = n > 0;
  });
  const gi = (p) => p.cost ? 98 : (p.rank ? p.rank.gi : 97);
  const pi = (p) => p.rank ? p.rank.pi : 0;
  const out = list.sort((a, b) => ((b.inScope ? 1 : 0) - (a.inScope ? 1 : 0)) || (gi(a) - gi(b)) || (pi(a) - pi(b)) || a.name.localeCompare(b.name));
  out.unsearchable = tc.unsearchable;
  return out;
}

// Build [{ entity, type, uid, label, sub, roll, nTests }] for the grain,
// applying the active scope. Project/status narrow the ENTITY list; panel
// and date narrow the TESTS that feed each entity's rollup (so a panel
// scope changes which parameters even exist for an entity).
function _frEntities(grain) {
  const sc = _frState.scope;
  // A kept "Last…" preset rolls: both dates follow today (flDateRangeQuickHtml).
  const rr = (typeof flDateRangeFromPreset === 'function') ? flDateRangeFromPreset(sc.datePreset) : null;
  if (rr) { sc.dateFrom = rr.from; sc.dateTo = rr.to; }
  const testOk = (t) => {
    if (sc.panels.length && !sc.panels.includes(t.templateId)) return false;
    if (sc.dateFrom && (!t.testDate || t.testDate < sc.dateFrom)) return false;
    if (sc.dateTo && (!t.testDate || t.testDate > sc.dateTo)) return false;
    return true;
  };
  const instSel = sc.instruments || [];
  const measInst = (m, t) => {
    if (typeof _trMeasInstrument !== 'function') return '';
    try { const r = _trMeasInstrument(m, t); return (r && r.name) ? String(r.name).trim() : ''; }
    catch (_) { return ''; }
  };
  // Instrument scope narrows to the MEASUREMENTS that instrument produced, not
  // merely the reports that touched it — a report usually mixes instruments, so
  // keeping it whole would let a viscometer scope drag pH readings in with it.
  // Reports left with no matching measurement drop out (and stop counting).
  //
  // Note this deliberately KEEPS run-sourced attributions (a row that inherits
  // the report's default Instrument), unlike the drift analysis, which excludes
  // them. Drift makes a statistical claim about one instrument's bias, so a
  // borrowed attribution poisons it; a filter has the opposite failure mode —
  // dropping run-sourced rows would return nothing at all for a lab that only
  // fills in the report-level Instrument field.
  // Condition scope: restrict to measurements captured under a selected run
  // condition (e.g. heat = second), so "find where the SECOND-HEAT Tg is 60–80"
  // is a filter, not a convention. Selected values group by key — OR within a
  // key, AND across keys. Same "narrow to matching measurements, drop reports
  // left empty" model as the instrument scope above.
  const condByKey = {};
  (sc.conditions || []).forEach(cv => {
    const i = cv.indexOf('='); if (i < 0) return;
    (condByKey[cv.slice(0, i)] = condByKey[cv.slice(0, i)] || new Set()).add(cv.slice(i + 1));
  });
  const condKeys = Object.keys(condByKey);
  const measCondOk = (m) => {
    if (!condKeys.length) return true;
    const c = m.conditions || {};
    return condKeys.every(k => condByKey[k].has(String(c[k] == null ? '' : c[k])));
  };
  const scopeTests = (tests) => {
    const kept = tests.filter(testOk);
    if (!instSel.length && !condKeys.length) return kept;
    const out = [];
    kept.forEach(t => {
      const ms = (t.measurements || []).filter(m =>
        (!instSel.length || instSel.includes(measInst(m, t)) || (m.alsoUsed || []).some(x => x && instSel.includes(String(x.name || '').trim()))) && measCondOk(m));
      if (ms.length) out.push(Object.assign({}, t, { measurements: ms }));
    });
    return out;
  };
  const roll = (tests) => { const o = {}; _smartExposeTestParams(o, tests); return o; };
  const projOfForm = (fid) => { const f = db.formulations.find(x => x.id === fid); return f ? f.projectId : null; };
  // Formula scope (dogfood 11 Dec: "is 1850 cP an outlier vs our other Shampoo B pulls?" meant reading 95 samples of
  // every product). Narrows the records to those of the picked formulas, at every grain.
  const fmSel = sc.formulas || [];

  if (grain === 'sample') {
    let arr = (db.samples || []);
    if (sc.projects.length) arr = arr.filter(s => sc.projects.includes(projOfForm(s.formulationId)));
    if (fmSel.length) arr = arr.filter(s => fmSel.includes(s.formulationId));
    if (sc.statuses.length) arr = arr.filter(s => sc.statuses.includes(s.status || ''));
    return arr.map(s => {
      const tests = scopeTests(db.testResults.filter(t => t.sampleId === s.id));
      const f = db.formulations.find(x => x.id === s.formulationId);
      const r = roll(tests); Object.assign(r, _frCostRoll(f, s, 'sample'));
      return { entity: s, type: 'sample', uid: s.uid, label: s.name || s.uid, sub: f ? f.name : '', roll: r, nTests: tests.length, tests };
    });
  }
  if (grain === 'batch') {
    let arr = (db.batches || []);
    if (sc.projects.length) arr = arr.filter(b => sc.projects.includes(projOfForm(b.formulationId)));
    if (fmSel.length) arr = arr.filter(b => fmSel.includes(b.formulationId));
    if (sc.statuses.length) arr = arr.filter(b => sc.statuses.includes(b.status || ''));
    return arr.map(b => {
      const sids = new Set(db.samples.filter(s => s.batchId === b.id).map(s => s.id));
      const tests = scopeTests(db.testResults.filter(t => sids.has(t.sampleId)));
      const f = db.formulations.find(x => x.id === b.formulationId);
      const r = roll(tests); Object.assign(r, _frCostRoll(f, b, 'batch'));
      return { entity: b, type: 'batch', uid: b.uid, label: b.description || b.uid, sub: f ? f.name : '', roll: r, nTests: tests.length, tests };
    });
  }
  let arr = (db.formulations || []);
  if (sc.projects.length) arr = arr.filter(f => sc.projects.includes(f.projectId));
  if (fmSel.length) arr = arr.filter(f => fmSel.includes(f.id));
  if (sc.statuses.length) arr = arr.filter(f => sc.statuses.includes(f.status || ''));
  return arr.map(f => {
    const sids = new Set(db.samples.filter(s => s.formulationId === f.id).map(s => s.id));
    // The newest tested recipe's results: a match on a recipe since replaced is not this formula's (DF-1222).
    const _all = db.testResults.filter(t => sids.has(t.sampleId));
    const rec = typeof flNewestRecipe === 'function' ? flNewestRecipe(f, _all) : { tests: _all };
    const tests = scopeTests(rec.tests);
    const proj = db.projects.find(p => p.id === f.projectId);
    const r = roll(tests); Object.assign(r, _frCostRoll(f, f, 'formulation'));
    return { entity: f, type: 'formulation', uid: f.uid, label: f.name, sub: [proj ? proj.name : '', rec.version && (rec.older || !rec.current) ? 'v' + rec.version : ''].filter(Boolean).join(' · '), roll: r, nTests: tests.length, tests };
  });
}

// Distinct instruments across every test report, resolved through the same
// row -> method -> run cascade the Test Report UI uses (raw per-measurement
// fields are usually blank because "blank = inherit").
function _frInstrumentItems() {
  const set = new Set();
  (db.testResults || []).forEach(t => {
    (t.measurements || []).forEach(m => {
      if (typeof _trMeasInstrument !== 'function') return;
      try { const r = _trMeasInstrument(m, t); if (r && r.name) set.add(String(r.name).trim()); }
      catch (_) {}
      ((m && m.alsoUsed) || []).forEach(x => { if (x && x.name) set.add(String(x.name).trim()); });
    });
  });
  return [...set].sort((a, b) => a.localeCompare(b)).map(n => ({ value: n, label: n }));
}

// Distinct captured run conditions across every measurement, as key=value
// options with a human label resolved through the measurement's Test Method
// (e.g. value "heat=second" → label "Heat: second"). Powers the condition scope.
function _frConditionItems() {
  const seen = new Map();   // 'key=value' -> label
  (db.testResults || []).forEach(t => (t.measurements || []).forEach(m => {
    if (!m.conditions || typeof m.conditions !== 'object') return;
    const byKey = {};
    ((typeof _trCondDefs === 'function') ? _trCondDefs(m) : []).forEach(c => { if (c && c.key) byKey[c.key] = c; });
    Object.entries(m.conditions).forEach(([k, v]) => {
      if (v == null || v === '') return;
      const id = k + '=' + v;
      if (seen.has(id)) return;
      const decl = byKey[k];
      const label = (decl ? (decl.label || k) : k) + ': ' + v + (decl && decl.unit ? ' ' + decl.unit : '');
      seen.set(id, label);
    });
  }));
  return [...seen.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

// Distinct status values present for the current grain's entities.
function _frGrainStatuses() {
  const arr = _frState.grain === 'sample' ? db.samples
            : _frState.grain === 'batch'  ? db.batches
            : db.formulations;
  const set = new Set();
  (arr || []).forEach(e => { if (e.status) set.add(e.status); });
  return [...set].sort();
}

// ---- Cost as synthetic, searchable parameters --------------------------
// Cost is a derived economic property (not a test reading), but we expose
// it through the SAME rollup keys the criteria/facets consume, so it gets
// the histogram / slider / percentile treatment for free. "In spec"
// auto-skips (no Test Panel defines a "Cost" spec).
const _frCostCcy = () => ((typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD') || 'USD');

// Which cost metrics exist for the current grain.
function _frCostMetrics() {
  const ccy = _frCostCcy();
  const metrics = [{ name: 'Cost / kg', unit: ccy + '/kg' }];
  if (_frState.grain === 'sample') metrics.push({ name: 'Sample cost', unit: ccy });
  // Batch yield as % of target — searchable like any result (find batches
  // that came in low/high vs their planned quantity). Needs a logged actual.
  if (_frState.grain === 'batch') metrics.push({ name: 'Yield %', unit: '%' });
  return metrics;
}

// Memoised $/kg per formulation (computeFormulationCost is recursive).
let _frCostMemo = new Map();
function _frPerKg(formula) {
  if (!formula) return null;
  if (_frCostMemo.has(formula.id)) return _frCostMemo.get(formula.id);
  let v = null;
  try {
    const c = (typeof computeFormulationCost === 'function') ? computeFormulationCost(formula) : null;
    if (c && isFinite(c.perKg)) v = c.perKg;
  } catch (_) { v = null; }
  _frCostMemo.set(formula.id, v);
  return v;
}

// Convert a sample's recorded quantity+unit to kilograms (mass directly,
// volume via the formula's rolled-up density). Returns null if not resolvable.
function _frSampleMassKg(s, formula) {
  if (!s) return null;
  const qty = parseFloat(s.quantity);
  if (!isFinite(qty) || qty <= 0) return null;
  const u = s.unit || '';
  if (typeof isMassUnit === 'function' && isMassUnit(u)) {
    const f = massToKg(u); return (f != null) ? qty * f : null;
  }
  if (typeof isVolUnit === 'function' && isVolUnit(u)) {
    const litres = volToL(u); if (litres == null) return null;
    const dens = (typeof _rolledUpDensity === 'function') ? _rolledUpDensity(formula) : null; // kg/L
    if (dens == null || !isFinite(dens)) return null;
    return qty * litres * dens;
  }
  return null;
}

// Build the cost rollup keys for one entity, mirroring _smartExposeTestParams'
// key scheme (bare + _mean/_min/_max all equal the single value, so any
// aggregate the user picks returns the cost).
function _frCostRoll(formula, entity, grain) {
  const out = {};
  const put = (name, v) => {
    if (v == null || !isFinite(v)) return;
    const a = (typeof _smartParamAlias === 'function') ? _smartParamAlias(name) : name;
    out[a] = v; out[a + '_mean'] = v; out[a + '_min'] = v; out[a + '_max'] = v;
  };
  const perKg = _frPerKg(formula);
  put('Cost / kg', perKg);
  if (grain === 'sample' && perKg != null && isFinite(perKg)) {
    const kg = _frSampleMassKg(entity, formula);
    if (kg != null) put('Sample cost', perKg * kg);
  }
  if (grain === 'batch') {
    const ay = parseFloat(entity.actualYield), tq = parseFloat(entity.targetQuantity);
    if (isFinite(ay) && isFinite(tq) && tq > 0) put('Yield %', ay / tq * 100);
  }
  return out;
}

// Entity rollups are reused by both the match pass and every per-criterion
// facet, so cache them per grain. Invalidated on grain change / view entry.
let _frEntCache = null, _frEntCacheKey = null;
function _frGetEntities() {
  const key = _frState.grain + '|' + JSON.stringify(_frState.scope);
  if (_frEntCache && _frEntCacheKey === key) return _frEntCache;
  _frEntCache = _frEntities(_frState.grain);
  _frEntCacheKey = key;
  return _frEntCache;
}
function _frInvalidate() { _frEntCache = null; _frEntCacheKey = null; _frCostMemo = new Map(); _frKindMemo = null; }

// Readings behind one entity × parameter, within the scoped tests (the same
// tests the rolled-up value came from).
let _frLastShown = [];
// Every reading behind a result cell. When the entity carries the parameter
// under two or more run conditions they come grouped by arm, PRIMARY first —
// the arm the cell's number describes (see _resultArms) — so the menu cannot
// be read as one pooled series.
function _frReadings(m, param, cond) {
  const out = [];
  const want = String(param || '').trim();
  const meta = _frMetaOf(want);
  const arms = (meta && meta.kind !== 'num') ? _frGradedArmsOf(m, want) : _frArmsOf(m, want);
  const order = new Map(arms.map((a, i) => [a.cond, i]));
  const used = _frPickArm(arms, cond);
  const label = (x, t) => flReadingCondLabel(x, t) || flMsg('ui.find.no_run_cond_short', null, "No run condition");
  (m.tests || []).forEach(t => (t.measurements || []).forEach(x => {
    if ((x.parameter || '').trim() !== want) return;
    const sc = (typeof _perfTrendScalar === 'function') ? _perfTrendScalar(x) : { value: parseFloat(x.value) };
    const s = (db.samples || []).find(y => y.id === t.sampleId);
    const ck = flReadingCondKey(x, t);
    out.push({ value: Number.isFinite(sc.value) ? sc.value : x.value, unit: x.unit, testId: t.id, reportName: t.reportName || t.uid,
      sampleUid: s && s.uid, date: t.testDate, pf: (typeof _evalPassFail === 'function') ? _evalPassFail(x, t.templateId) : '',
      _arm: order.has(ck) ? order.get(ck) : 99,
      group: arms.length > 1 ? label(x, t) + (used && used.cond === ck ? ' ' + flMsg('ui.find.this_criterion', null, "· this criterion") : '') : undefined });
  }));
  return out.sort((a, b) => (a._arm - b._arm) || String(a.date || '').localeCompare(String(b.date || '')));
}
function _frCellReadings(idEnc, ci, evt) {
  const id = decodeURIComponent(idEnc);
  const c = _frState.criteria.filter(x => x.param)[ci];
  const m = (_frLastShown || []).find(x => x.entity && x.entity.id === id);
  if (!c || !m || typeof flReadingsMenu !== 'function') return;
  flReadingsMenu(evt && evt.currentTarget ? evt.currentTarget : evt, _frReadings(m, c.param, c.cond), { title: esc(`${m.label} · ${_frCritLabel(c)}`) });
}
// "Viscosity (40 °C · latest)" — the parameter, its condition when chosen, the aggregate.
// "Viscosity (KU)" with unit KU: the name already says it.
function _frUnitShown(name, unit) {
  const u = String(unit || '').trim();
  return u && String(name || '').trim().toLowerCase().endsWith(`(${u.toLowerCase()})`) ? '' : u;
}
// A range that can't match anything: min above max.
function _frBackward(c) {
  const lo = parseFloat(c.min), hi = parseFloat(c.max);
  return Number.isFinite(lo) && Number.isFinite(hi) && lo > hi;
}
// Records that hold every chosen parameter, whatever their values.
function _frHasAllParams(rows, active) {
  return rows.filter(r => r.nTests && active.every(c => _frVal(r, c) != null));
}
// Why nothing matches, in one line.
function _frNoMatchText(active, rows, total, grainLabel) {
  const noun = grainLabel.toLowerCase(), one = { formulas: flMsg('ui.find.one_formula', null, "formula"), batches: flMsg('ui.find.one_batch', null, "batch"), samples: flMsg('ui.find.one_sample', null, "sample") }[noun] || flMsg('ui.find.one_record', null, "record");
  const sc = _frState.scope;
  if (!total) return sc.dateFrom && sc.dateTo && sc.dateFrom > sc.dateTo ? flMsg('ui.find.dates_backward', null, "Tested dates run backward.") : flMsg('ui.find.no_tested_in_scope', { noun }, `No ${noun} tested in this scope.`);
  const back = active.filter(_frBackward);
  if (back.length) return flMsg('ui.find.min_above_max', { params: back.map(c => c.param).join(', ') }, `${back.map(c => c.param).join(', ')}: min is above max.`);
  if (active.length > 1 && !_frHasAllParams(rows, active).length) {
    const names = active.map(c => c.param);
    return flMsg('ui.find.never_same', { a: names.slice(0, -1).join(', '), b: names[names.length - 1], one }, `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are never on the same ${one}.`);
  }
  return active.length > 1 ? flMsg('ui.find.none_in_range_all', { one, n: active.length }, `No ${one} is in range on all ${active.length}.`) : flMsg('ui.find.none_in_range', { noun }, `No ${noun} in this range.`);
}
function _frCritLabel(c) {
  const meta = _frMetaOf(c.param) || {};
  const agg = meta.kind === 'ord' ? ({ min: flMsg('ui.find.agg_worst', null, "worst"), max: flMsg('ui.find.agg_best', null, "best") }[c.agg] || flMsg('ui.find.agg_latest', null, "latest"))
    : meta.kind === 'text' ? ({ every: flMsg('ui.find.agg_every_reading', null, "every reading"), any: flMsg('ui.find.agg_any_reading', null, "any reading") }[c.agg] || flMsg('ui.find.agg_latest', null, "latest"))
    : ({ latest: flMsg('ui.find.agg_latest', null, "latest"), mean: flMsg('ui.find.agg_mean', null, "mean"), min: flMsg('ui.find.agg_min', null, "min"), max: flMsg('ui.find.agg_max', null, "max") }[c.agg] || c.agg);
  const cond = c.cond == null ? '' : c.cond === '' ? flMsg('ui.find.cond_none', null, "no condition") : ((_frCondOptions(c.param, _frGetEntities()).find(o => o.value === c.cond) || {}).label || flCondKeyLabel(c.cond));
  return `${c.param} (${[cond, agg].filter(Boolean).join(' · ')})`;
}

function _frKey(crit) {
  return (typeof _smartParamAlias === 'function' ? _smartParamAlias(crit.param) : crit.param)
    + (crit.agg === 'latest' ? '' : '_' + crit.agg);
}


function _frStats(values) {
  if (!values || !values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const q = (p) => {
    const idx = (n - 1) * p, lo = Math.floor(idx), hi = Math.ceil(idx);
    return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (idx - lo);
  };
  return {
    n, min: s[0], max: s[n - 1],
    mean: values.reduce((a, b) => a + b, 0) / n,
    median: q(0.5), p10: q(0.10), p25: q(0.25), p75: q(0.75), p90: q(0.90),
  };
}

function _frHist(values, nbins, lo, hi) {
  const bins = new Array(nbins).fill(0);
  const range = hi - lo;
  if (range <= 0) { bins[Math.floor(nbins / 2)] = values.length; return bins; }
  values.forEach(v => {
    let b = Math.floor(((v - lo) / range) * nbins);
    if (b < 0) b = 0; if (b >= nbins) b = nbins - 1;
    bins[b]++;
  });
  return bins;
}

// First numeric scalar spec (min/max) defined for a parameter name on any
// Test Panel. Powers the "In spec" suggest chip. target → both bounds.
function _frSpecForParam(name) {
  const target = (name || '').trim().toLowerCase();
  if (!target) return null;
  for (const t of (db.templates || [])) {
    for (const p of (t.parameters || [])) {
      const pn = ((p.parameter || p.name) || '').trim().toLowerCase();
      if (pn !== target) continue;
      const ac = p.acceptanceCriteria;
      if (!ac) continue;
      const lo = (typeof ac.min === 'number') ? ac.min : (typeof ac.target === 'number' ? ac.target : null);
      const hi = (typeof ac.max === 'number') ? ac.max : (typeof ac.target === 'number' ? ac.target : null);
      if (lo != null || hi != null) return { min: lo, max: hi };
    }
  }
  return null;
}

// Round to a sensible precision for display / state given the data range.
function _frRound(v) { return +(+v).toPrecision(4); }

// Does one entity satisfy every criterion in `crits`? (Empty crits → true.)
// A number or a ranked scale passes on its range (a grade's range is in scale
// positions); a text result on is / is not (13n).
function _frPasses(entity, crits) {
  return crits.every(c => {
    const meta = _frMetaOf(c.param);
    if (meta && meta.kind === 'text') return _frTextPass(entity, c);
    const v = _frVal(entity, c);
    if (v == null || !isFinite(v)) return false;
    if (c.min !== '' && c.min != null && v < parseFloat(c.min)) return false;
    if (c.max !== '' && c.max != null && v > parseFloat(c.max)) return false;
    return true;
  });
}

// How many of `entities` (with test data) both pass `crits` AND carry a finite
// value for `paramName` (latest rollup). Powers the CASCADING count in each
// criterion's parameter dropdown: with other criteria active, "· N" becomes N
// of the set surviving those criteria — so a parameter that shares nothing with
// the active criteria reads "· 0". With crits empty it degrades to the plain
// in-scope count (the same number as _frParamCatalog's nScope).
function _frAvailCount(entities, crits, paramName) {
  const c = { param: paramName, agg: 'latest' };
  let n = 0;
  entities.forEach(e => {
    if (!e.nTests) return;
    if (crits.length && !_frPasses(e, crits)) return;
    if (_frVal(e, c) != null) n++;
  });
  return n;
}

// Evaluate the criteria against the grain's entities. Returns
// { matches, active } where active = criteria with a parameter chosen.
// A chosen parameter is itself a filter: _frPasses drops any record that
// lacks a (finite) value for it, so selecting "Aerobic plate count" scopes
// Matches to the records that actually have that test — agreeing with the
// picker's per-param count. Min/max then narrow within that set.
function _frMatch() {
  const rows = _frGetEntities();
  const active = _frState.criteria.filter(c => c.param);
  const matches = rows.filter(r => r.nTests && _frPasses(r, active));
  return { matches, active, total: rows.filter(r => r.nTests).length };
}

const _FR_GRAINS = [
  { key: 'formulation', label: flMsg('ui.col.formulas', null, "Formulas") },
  { key: 'batch',       label: flMsg('ui.col.batches', null, "Batches") },
  { key: 'sample',      label: flMsg('ui.col.samples', null, "Samples") },
];
const _FR_AGGS = [
  { key: 'latest', label: flMsg('ui.find.agg_latest', null, "latest") },
  { key: 'mean',   label: flMsg('ui.find.agg_mean', null, "mean") },
  { key: 'min',    label: flMsg('ui.find.agg_min', null, "min") },
  { key: 'max',    label: flMsg('ui.find.agg_max', null, "max") },
];

// Deep-link entry: open Find by Results seeded with one parameter, matched by
// NAME (the string Find by Results keys on — see _frParamCatalog). Called from
// the Test Method detail so a chemist can jump from a method's SOP straight to
// "who have I measured with this?". Mirrors openTestCompareWith: set state, then
// navigate. Only searchable parameters (numbers, ranked scales, text) qualify, so if the method has no
// numeric results yet we open cleanly on "all records" and say why.
function openFindByResultsFor(paramName) {
  const nm = (paramName || '').trim();
  _frState.grain = 'formulation';
  _frState.scope = { projects: [], formulas: [], panels: [], statuses: [], instruments: [], conditions: [], dateFrom: '', dateTo: '' };
  const hasData = !!nm && (_frParamCatalog() || []).some(p => p.name === nm);
  _frState.criteria = [{ param: hasData ? nm : '', agg: 'latest', min: '', max: '' }];
  navigate('find-results');
  if (nm && !hasData && typeof toast === 'function') {
    requestAnimationFrame(() => toast(flMsg('ui.find.no_searchable_results', { param: nm }, `No searchable test results recorded for “${nm}” yet — showing all records.`)));
  }
}

// Deep-link entry: open Find by Results SCOPED to one panel — the population is
// the formulas/samples whose reports used this panel ("who ran this panel, and
// how did they do?"). scope.panels matches the test report's templateId. Called
// from the Test Panel detail. If no report has used the panel yet, we skip the
// scope (it would empty the view) and say so.
// Deep-link entry: open Find by Results SCOPED to one instrument — the population
// is whatever that instrument measured ("what has the Brookfield been telling
// me?"). Matches on the resolved instrument NAME (free text is the common
// denominator: legacy rows carry a name with no equipment id). Tolerates a
// partial name so "Brookfield" finds "Brookfield Viscometer". If nothing has
// been measured on it we skip the scope (it would empty the view) and say so.
function openFindByResultsForInstrument(instName) {
  const nm = (instName || '').trim();
  const items = _frInstrumentItems().map(i => i.value);
  const lc = nm.toLowerCase();
  const hit = items.find(v => v.toLowerCase() === lc)
           || (nm ? items.find(v => v.toLowerCase().includes(lc)) : null);
  _frState.grain = 'formulation';
  _frState.scope = { projects: [], formulas: [], panels: [], statuses: [], instruments: hit ? [hit] : [], dateFrom: '', dateTo: '' };
  _frState.criteria = [{ param: '', agg: 'latest', min: '', max: '' }];
  navigate('find-results');
  if (nm && !hit && typeof toast === 'function') {
    requestAnimationFrame(() => toast(flMsg('ui.find.no_measurements', { name: nm }, `No measurements recorded on “${nm}” yet — showing all records.`)));
  }
}

function openFindByResultsForPanel(panelId) {
  const id = panelId || '';
  const used = !!id && (db.testResults || []).some(t => t.templateId === id);
  _frState.grain = 'formulation';
  _frState.scope = { projects: [], formulas: [], panels: used ? [id] : [], statuses: [], instruments: [], dateFrom: '', dateTo: '' };
  _frState.criteria = [{ param: '', agg: 'latest', min: '', max: '' }];
  navigate('find-results');
  if (id && !used && typeof toast === 'function') {
    const tp = (typeof getTemplate === 'function') ? getTemplate(id) : null;
    const nm = tp ? (tp.name || flMsg('ui.find.this_panel', null, "this panel")) : flMsg('ui.find.this_panel', null, "this panel");
    requestAnimationFrame(() => toast(flMsg('ui.find.no_reports_for_panel', { name: nm }, `No test reports have used “${nm}” yet — showing all records.`)));
  }
}

// ---- Saved views (js/saved-views.js; SV2) ----
// A view is the question: grain, criteria and scope. Re-applied through the same path as the hand-offs
// (openFindByResultsFor…): set _frState, then render.
const _frSvStr = (x) => (x == null ? '' : String(x));
function _frSvState(src) {
  const sc = (src && src.scope) || {};
  const strs = (a) => (Array.isArray(a) ? a.filter(x => typeof x === 'string') : []);
  return {
    grain: _FR_GRAINS.some(g => g.key === (src && src.grain)) ? src.grain : 'formulation',
    criteria: (Array.isArray(src && src.criteria) ? src.criteria : []).filter(c => c && typeof c === 'object' && c.param).map(c => {
      const o = { param: _frSvStr(c.param), agg: _frSvStr(c.agg) || 'latest', min: _frSvStr(c.min), max: _frSvStr(c.max) };
      if (c.cond !== undefined) o.cond = c.cond == null ? undefined : _frSvStr(c.cond);
      if (c.op !== undefined) o.op = c.op === 'isnot' ? 'isnot' : 'is';
      if (c.val !== undefined) o.val = _frSvStr(c.val);
      return o;
    }),
    scope: { projects: strs(sc.projects), formulas: strs(sc.formulas), panels: strs(sc.panels), statuses: strs(sc.statuses), instruments: strs(sc.instruments), conditions: strs(sc.conditions),
      dateFrom: _frSvStr(sc.dateFrom), dateTo: _frSvStr(sc.dateTo), ...(['30', '90', '365'].includes(sc.datePreset) ? { datePreset: sc.datePreset } : {}) },
  };
}
// "pH 5–6", "Viscosity ≥ 3000", "Appearance is Clear".
function _frSvCritPhrase(c) {
  if (c.val != null && c.val !== '') return `${c.param} ${c.op === 'isnot' ? flMsg('ui.find.is_not', null, "is not") : flMsg('ui.find.is', null, "is")} ${c.val}`;
  if (c.min !== '' && c.max !== '') return `${c.param} ${c.min}–${c.max}`;
  if (c.min !== '') return `${c.param} ≥ ${c.min}`;
  if (c.max !== '') return `${c.param} ≤ ${c.max}`;
  return c.param;
}
if (typeof flSvRegister === 'function') flSvRegister('find', {
  label: flMsg('ui.find.sv_label', null, "Find by Results"), field: 'state',
  saveSub: flMsg('ui.find.saved_view_sub', null, "Grain, criteria and scope"),
  mine: () => { db.analyzeViews ||= {}; return (db.analyzeViews.find ||= []); },
  setMine: (list) => { db.analyzeViews ||= {}; db.analyzeViews.find = list; },
  capture: () => {
    const st = _frSvState(_frState);
    if (!st.criteria.length) { toast(flMsg('ui.find.add_criterion_first', null, "Add a criterion first: a view keeps the question you asked.")); return null; }
    return JSON.parse(JSON.stringify(st));
  },
  // Someone else's: projects and panels I can't see are dropped without a word.
  apply: (st, o) => {
    const v = _frSvState(st);
    if (o.shared) {
      const pj = new Set((db.projects || []).map(p => p.id)), tp = new Set((db.templates || []).map(t => t.id));
      v.scope.projects = v.scope.projects.filter(id => pj.has(id));
      v.scope.panels = v.scope.panels.filter(id => tp.has(id));
      const fm = new Set((db.formulations || []).map(f => f.id));
      v.scope.formulas = (v.scope.formulas || []).filter(id => fm.has(id));
    }
    _frState.grain = v.grain; _frState.criteria = v.criteria; _frState.scope = v.scope; _frState._scopeMenu = null;
    if (typeof currentView !== 'undefined' && currentView === 'find-results') renderFindResults(); else navigate('find-results');
  },
  ids: (st) => [...((st.scope || {}).projects || []), ...((st.scope || {}).formulas || []), ...((st.scope || {}).panels || [])],
  sub: (st) => { const g = _FR_GRAINS.find(x => x.key === st.grain); const n = (st.criteria || []).length; return flMsg('ui.find.saved_view_count', { g: g ? g.label : flMsg('ui.col.formulas', null, "Formulas"), n }, `${g ? g.label : 'Formulas'} · ${n} criteri${n === 1 ? 'on' : 'a'}`); },
  suggest: (st) => {
    const g = (_FR_GRAINS.find(x => x.key === st.grain) || _FR_GRAINS[0]).label, cs = st.criteria || [];
    const proj = (st.scope.projects || []).length === 1 ? flSvOpenProjectName(st.scope.projects[0]) : '';   // never a restricted one's (SV3)
    const out = [];
    if (cs.length) out.push(cs.slice(0, 2).map(_frSvCritPhrase).join(' & ') + (cs.length > 2 ? flMsg('ui.find.suggest_more', { n: cs.length - 2 }, ` + ${cs.length - 2}`) : ''));
    if (cs.length) out.push(flMsg('ui.find.suggest_by', { g, params: cs.slice(0, 2).map(c => c.param).join(' & ') }, `${g} by ${cs.slice(0, 2).map(c => c.param).join(' & ')}`));
    if (proj && cs.length) out.push(`${proj}: ${cs.map(c => c.param).slice(0, 2).join(' & ')}`);
    if (st.scope.datePreset) out.push(flMsg('ui.find.suggest_last', { params: cs.map(c => c.param).slice(0, 2).join(' & '), n: st.scope.datePreset }, `${cs.map(c => c.param).slice(0, 2).join(' & ')}, last ${st.scope.datePreset} days`));
    return out;
  },
  summary: (st) => {
    const g = (_FR_GRAINS.find(x => x.key === st.grain) || _FR_GRAINS[0]).label, sc = st.scope || {};
    const scope = [sc.projects.length && flMsg('ui.find.n_project', { n: sc.projects.length }, `${sc.projects.length} project${sc.projects.length === 1 ? '' : 's'}`), sc.panels.length && flMsg('ui.find.n_panel', { n: sc.panels.length }, `${sc.panels.length} panel${sc.panels.length === 1 ? '' : 's'}`),
      sc.statuses.length && flMsg('ui.find.summary_status', { statuses: sc.statuses.join(', ') }, `status ${sc.statuses.join(', ')}`), sc.datePreset ? flMsg('ui.find.summary_last_days', { n: sc.datePreset }, `last ${sc.datePreset} days`) : (sc.dateFrom || sc.dateTo) && flMsg('ui.find.summary_date_range', { from: sc.dateFrom || '…', to: sc.dateTo || '…' }, `${sc.dateFrom || '…'} to ${sc.dateTo || '…'}`)].filter(Boolean);
    return [[flMsg('ui.find.summary_grain', null, "Grain"), g], [flMsg('ui.find.summary_criteria', null, "Criteria"), (st.criteria || []).map(_frSvCritPhrase).join(' · ')], [flMsg('ui.find.summary_scope', null, "Scope"), scope.length ? scope.join(' · ') : flMsg('ui.find.summary_everything', null, "Everything")]];
  },
});

function renderFindResults() {
  document.getElementById('page-title').textContent = flMsg('ui.page.find', null, 'Find by Results');
  // Export dropdown — matches Compare / Stability / Test Analytics so
  // chemists never have to wonder "wait, does this view have export?"
  // The CSV dumps the current grain's matched rows with all per-criterion
  // scored columns so the data lands in Excel cleanly.
  document.getElementById('topbar-actions').innerHTML = `
    ${flInfoKeyBtnHtml(flMsg('ui.find.about_title', null, "About Find by Results"), [
      [flMsg('ui.find.key_criterion', null, "Criterion"), flMsg('ui.find.key_criterion_desc', null, "A parameter and the range a result must hit.")],
      [flMsg('ui.find.key_match', null, "Match"), flMsg('ui.find.key_match_desc', null, "Meets every criterion.")],
      [flMsg('ui.find.summary_scope', null, "Scope"), flMsg('ui.find.key_scope_desc', null, "Which records are searched.")],
    ])}
    ${typeof flSvTriggerHtml === 'function' ? flSvTriggerHtml('find', { tip: flMsg('ui.find.sv_tip', null, "Save these criteria and scope under a name, load one, or share it with the workspace") }) : ''}
    ${flMenuTriggerHtml('fr-export-dd', flMsg('ui.find.export', null, "Export"), '', '<img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt="">')}
    <div id="fr-export-dd" class="fl-menu tc-dropdown" style="min-width:260px">
      ${flMenuItemHtml({ onclick: '_frExportCSV()', icon: '<img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ', label: 'CSV', pro: ((typeof hasFeature === 'function') && !hasFeature('analyze.findResults')) ? flMsg('ui.find.pro_full_set', null, "The full matched set is a Pro feature") : false })}
    </div>
    ${(typeof hasFeature !== 'function' || hasFeature('ai.analysis'))
      ? '<button class="btn btn-ai btn-sm" onclick="frAskAI()" aria-label="' + flMsg('ui.ai.ask', null, "Ask AI") + '" data-tip="Ask AI">✦<span class="tb-cta-label">&nbsp;' + flMsg('ui.ai.ask', null, "Ask AI") + '</span></button>'
      : '<button class="btn btn-ai btn-sm" onclick="proUpsell(\'ai.analysis\')" data-tip="Asking AI about these matches is a Pro feature">' + flMsg('ui.ai.ask', null, "Ask AI") + ' <span class="fl-pro" aria-hidden="true"></span></button>'}`;
  // Restore-grain hook for goBack() from _frSetGrain-pushed history.
  if (typeof _currentParams === 'object' && _currentParams && _currentParams._restoreFrGrain) {
    _frState.grain = _currentParams._restoreFrGrain;
    delete _currentParams._restoreFrGrain;
  }
  _frInvalidate(); // data may have changed since last visit
  const cat = _frParamCatalog();
  if (!_frState.criteria.length) {
    // Start with an empty criterion (no param chosen) so the view opens
    // showing ALL records with test data — a chosen param is a filter now
    // (see _frMatch), so pre-seeding one would silently narrow the landing.
    _frState.criteria = [{ param: '', agg: 'latest', min: '', max: '' }];
  }
  document.getElementById('content').innerHTML = _frPageHtml(cat);
  _frPlaceScopeMenu();
  // Enable column resize on the matches table (data-col comes from thSort).
  if (typeof applyColConfig === 'function') {
    requestAnimationFrame(() => applyColConfig('fr-results-table', 'frResults'));
  }
}

function _frPageHtml(cat) {
  cat = cat || _frParamCatalog();
  if (!cat.length) {
    return `<div class="card an-card"><div class="card-body" style="padding:24px;text-align:center;color:var(--text-muted)">
      ${flMsg('ui.find.no_reports', null, "No test reports yet. Log some test data (or load a demo) to search by results.")}</div></div>`;
  }
  const grainBtns = _FR_GRAINS.map(g =>
    `<button class="fl-seg${_frState.grain === g.key ? ' on' : ''}" onclick="_frSetGrain('${g.key}')">${g.label}</button>`).join('');
  // Two columns on a wide screen (build 28r): criteria left, pinned while the
  // matches scroll, so a slide shows its effect on the list without scrolling.
  // Below 1280px they stack as before (CSS). Width is per device (a pixel size).
  const leftW = _frLeftWidth();
  // Collapsible like Stability and Compare's picker: DOE's close button inside, its folder tab when closed (Dan, 12 Dec).
  if (_frLeftCollapsed()) {
    const n = (_frState.criteria || []).length;
    return `<div id="fr-row" class="fr-row fr-row-collapsed">
    <button class="asm-sidebar-toggle fr-left-tab" onclick="_frToggleLeft()" aria-label="${flMsg('ui.find.expand_criteria', null, "Expand criteria")}" aria-expanded="false"><span class="asm-sidebar-tablbl">${flMsg('ui.find.criteria_label', { n }, 'Criteria · ' + n)}</span></button>
    <div id="fr-results" class="fr-right">${_frResultsHtml()}</div>
  </div>`;
  }
  return `<div id="fr-row" class="fr-row">
    <div id="fr-left" class="fr-left card an-card"${leftW ? ` style="flex-basis:${leftW}px"` : ''}>
      <div class="card-body" style="padding:12px 14px">
        <div style="display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap;margin-bottom:10px">
          <span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--dk-muted, #64748b)">${flMsg('ui.find.find_label', null, "Find")}</span>
          <div class="fl-seg-group sm" style="margin:0">${grainBtns}</div>
          <span style="font-size:12px;color:var(--text-muted)">${flMsg('ui.find.whose_tests', null, "whose tests meet every criterion")}</span>
          <button class="asm-sidebar-close" style="margin-left:auto" onclick="_frToggleLeft()" aria-label="${flMsg('ui.find.collapse_criteria', null, "Collapse criteria")}">\u2039</button>
        </div>
        ${_frScopeBarHtml()}
        <div id="fr-criteria">${_frCriteriaHtml(cat)}</div>
      </div>
    </div>
    <div class="test-compare-resizer fr-resizer" onmousedown="_frResizeStart(event)" data-tip="${flMsg('ui.dash.chrome.drag_resize', null, "Drag to resize")}"></div>
    <div id="fr-results" class="fr-right">${_frResultsHtml()}</div>
  </div>`;
}

const _FR_LEFT_KEY = 'formlab_fr_left_w', _FR_LEFT_MIN = 420, _FR_RIGHT_MIN = 420;
const _FR_LEFT_COLLAPSED_KEY = 'formlab_fr_left_collapsed';
function _frLeftCollapsed() { try { return localStorage.getItem(_FR_LEFT_COLLAPSED_KEY) === '1'; } catch (_) { return false; } }
function _frToggleLeft() {
  try { if (_frLeftCollapsed()) localStorage.removeItem(_FR_LEFT_COLLAPSED_KEY); else localStorage.setItem(_FR_LEFT_COLLAPSED_KEY, '1'); } catch (_) {}
  renderFindResults();
}
function _frLeftWidth() {
  try { const w = parseInt(localStorage.getItem(_FR_LEFT_KEY), 10); return w >= _FR_LEFT_MIN ? w : 0; } catch (_) { return 0; }
}
// Drag the divider: same handle and feel as Compare / Stability's picker.
function _frResizeStart(e) {
  e.preventDefault();
  const left = document.getElementById('fr-left'), row = document.getElementById('fr-row');
  if (!left || !row) return;
  const max = Math.max(_FR_LEFT_MIN, row.getBoundingClientRect().width - 20 - _FR_RIGHT_MIN);
  const startX = e.clientX, startW = left.getBoundingClientRect().width;
  const prevSel = document.body.style.userSelect, prevCur = document.body.style.cursor;
  document.body.style.userSelect = 'none';
  document.body.style.cursor = 'col-resize';
  let w = startW;
  const onMove = (ev) => { w = Math.round(Math.max(_FR_LEFT_MIN, Math.min(max, startW + ev.clientX - startX))); left.style.flexBasis = w + 'px'; };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    document.body.style.userSelect = prevSel;
    document.body.style.cursor = prevCur;
    try { localStorage.setItem(_FR_LEFT_KEY, String(w)); } catch (_) {}
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

// Encode a value for a single-quoted JS string inside an HTML attribute.
// esc() alone is not enough here: it leaves `'` untouched, and instrument
// values are free-text names (unlike the uuid/enum values the other scope
// fields carry), so an apostrophe would break out of the handler.
function _frAttrJs(v) {
  return escJsAttr(v);
}

// A multi-select checkbox dropdown for one scope field. OR within the field;
// empty = "all". Stays open across re-renders (the re-render reflects the
// tracked-open menu) so you can tick several without it snapping shut.
function _frMselHtml(field, allLabel, noun, items) {
  const sel = _frState.scope[field] || [];
  // Tip = what is picked (the button says "3 projects"); none on All, and a
  // single pick shows its own name, so its tip appears only when cropped.
  const names = sel.map(v => (items.find(i => i.value === v) || {}).label).filter(Boolean);
  const tipAttr = names.length > 1
    ? ` data-tip="${esc(names.slice(0, 6).join('\n') + (names.length > 6 ? '\n' + flMsg('ui.find.more_count', { n: names.length - 6 }, `+${names.length - 6} more`) : ''))}"` : '';
  const open = _frState._scopeMenu === field;
  const btnTxt = sel.length === 0 ? allLabel
    : sel.length === 1 ? (items.find(i => i.value === sel[0])?.label || flMsg('ui.find.msel_one', { noun }, `1 ${noun}`))
    : flMsg('ui.find.msel_many', { n: sel.length, noun }, `${sel.length} ${noun}`);
  const btnCss = `height:28px;padding:0 9px;border:1px solid ${sel.length ? 'transparent' : 'var(--border)'};border-radius:var(--radius, 10px);font-size:12.5px;background:${sel.length ? 'var(--dk-blue-bg, #eff6ff)' : 'var(--dk-surface, #fff)'};color:var(--text);cursor:pointer;display:inline-flex;align-items:center;gap:6px;max-width:220px;text-align:left;box-sizing:border-box`;
  // The filter text outlives the re-render a tick causes (it rebuilds the open menu).
  const fq = (_frState._mselQ && _frState._mselQ.field === field) ? _frState._mselQ.q : '';
  const rows = items.length
    ? items.map(it => `<label style="display:${fq && !String(it.label).toLowerCase().includes(fq) ? 'none' : 'flex'};align-items:center;gap:7px;padding:4px 10px;cursor:pointer;font-size:12.5px;white-space:nowrap">
        <input type="checkbox" data-v="${esc(it.value)}" ${sel.includes(it.value) ? 'checked' : ''} onchange="_frToggleScopeVal('${field}','${_frAttrJs(it.value)}', this)" style="accent-color:var(--primary);width:auto;flex:none;margin:0" />
        ${field === 'statuses' ? esc(it.label) : `<span translate="no">${esc(it.label)}</span>`}
      </label>`).join('')
    : `<div style="padding:6px 10px;font-size:12px;color:var(--dk-faint, #94a3b8)">${flMsg('ui.find.none_available', null, "None available")}</div>`;
  return `<div class="fr-msel" style="position:relative;display:inline-block">
    <button type="button" onclick="_frToggleScopeMenu('${field}')"${tipAttr} style="${btnCss}">
      <span${names.length === 1 ? ` data-tip="${esc(names[0])}" data-tip-cropped` : ''} style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(btnTxt)}</span><span style="color:var(--dk-faint, #94a3b8);font-size:10px"><span class="fl-tri fl-tri-down"></span></span>
    </button>
    <div id="fr-msel-${field}" class="fr-msel-menu" style="position:absolute;top:100%;left:0;margin-top:4px;z-index:30;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:var(--radius, 10px);box-shadow:0 8px 24px rgba(15,23,42,.16);overflow:auto;min-width:190px;display:${open ? 'block' : 'none'}">
      ${items.length > 12 ? `<div style="padding:6px 8px 4px"><input type="search" placeholder="${flMsg('ui.common.filter', null, "Filter")}" aria-label="${flMsg('ui.find.filter_noun', { noun: esc(noun) }, 'Filter ' + esc(noun))}" value="${esc(fq)}" oninput="_frMselFilter(this, '${field}')" onclick="event.stopPropagation()" style="width:100%;height:26px;font-size:12.5px;padding:0 8px"></div>` : ''}
      ${sel.length ? `<div class="fr-msel-clear"><button type="button" class="btn btn-secondary btn-sm btn-mini" style="font-size:11px;padding:2px 8px" onclick="_frClearScopeField('${field}')"><span class="fl-cross" aria-hidden="true" style="width:9px;height:9px;margin-right:4px"></span>${flMsg('ui.find.clear_noun', { noun: esc(noun) }, 'Clear ' + esc(noun))}</button></div>` : ''}
      ${rows}
    </div>
  </div>`;
}

function _frScopeBarHtml() {
  const sc = _frState.scope;
  { const rr = flDateRangeFromPreset(sc.datePreset); if (rr) { sc.dateFrom = rr.from; sc.dateTo = rr.to; } }   // rolling "Last…"
  const dtCss = 'padding:4px 6px;border:1px solid var(--border);border-radius:10px;font-size:12.5px;width:auto;color:var(--text)';
  // The instrument, condition and status lists beside these already sort; these
  // two were in record order, so one Scope row disagreed with itself.
  const projItems = flSortByLabel((db.projects || []).map(p => ({ value: p.id, label: p.name || p.uid || flMsg('ui.find.untitled', null, "Untitled") })), 'label');
  const panelItems = flSortByLabel((db.templates || []).map(t => ({ value: t.id, label: t.name || flMsg('ui.find.untitled_panel', null, "Untitled panel") })), 'label');
  const statusItems = _frGrainStatuses().map(s => ({ value: s, label: s }));
  const condItems = _frConditionItems();
  const fmItems = flSortByLabel((db.formulations || []).filter(f => !f.deletedAt).map(f => ({ value: f.id, label: (f.name || f.uid || flMsg('ui.find.untitled', null, "Untitled")) + (f.uid ? ' · ' + f.uid : '') })), 'label');
  if (!Array.isArray(sc.formulas)) sc.formulas = [];
  const active = sc.projects.length || sc.formulas.length || sc.panels.length || sc.statuses.length || sc.instruments.length || (sc.conditions && sc.conditions.length) || sc.dateFrom || sc.dateTo;
  return `<div style="display:flex;align-items:center;gap:6px 8px;flex-wrap:wrap;margin-bottom:10px;padding-bottom:10px;border-bottom:1px dashed var(--border)">
      <span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--dk-muted, #64748b)">${flMsg('ui.find.scope_label', null, "Scope")}</span>
      ${_frMselHtml('projects', flMsg('ui.find.all_projects', null, "All projects"), flMsg('ui.find.noun_projects', null, "projects"), projItems)}
      ${_frMselHtml('formulas', flMsg('ui.find.all_formulas', null, "All formulas"), flMsg('ui.find.noun_formulas', null, "formulas"), fmItems)}
      ${_frMselHtml('panels', flMsg('ui.find.all_panels', null, "All panels"), flMsg('ui.find.noun_panels', null, "panels"), panelItems)}
      ${_frMselHtml('statuses', flMsg('ui.find.any_status', null, "Any status"), flMsg('ui.find.noun_statuses', null, "statuses"), statusItems)}
      ${_frMselHtml('instruments', flMsg('ui.find.any_instrument', null, "Any instrument"), flMsg('ui.find.noun_instruments', null, "instruments"), _frInstrumentItems())}
      ${condItems.length ? _frMselHtml('conditions', flMsg('ui.find.any_conditions', null, "Any conditions"), flMsg('ui.find.noun_conditions', null, "conditions"), condItems) : ''}
      <span style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:100%">
      <span class="fr-dates" style="display:inline-flex;align-items:center;gap:8px;flex-wrap:nowrap">
      <span style="font-size:12px;color:var(--text-muted)">${flMsg('ui.find.tested_label', null, "tested")}</span>
      <input type="date" value="${esc(sc.dateFrom)}" onchange="_frSetScope('dateFrom',this.value)" style="${dtCss}" />
      <span style="color:var(--text-muted)">–</span>
      <input type="date" value="${esc(sc.dateTo)}" onchange="_frSetScope('dateTo',this.value)" style="${dtCss}" />
      </span>
      ${flDateRangeQuickHtml('_frQuickRange', flMsg('ui.ta.quick_date', null, "Quick tested-date range"), sc.datePreset)}
      </span>
      ${sc.dateFrom && sc.dateTo && sc.dateFrom > sc.dateTo ? '<span style="flex-basis:100%;font-size:11.5px;color:var(--dk-amber-fg, #b45309)">' + flMsg('ui.find.dates_backward', null, "Tested dates run backward.") + '</span>' : ''}
      ${active ? `<button class="btn btn-secondary btn-sm" onclick="_frClearScope()" style="margin-left:auto">${flMsg('ui.find.clear_scope', null, "Clear scope")}</button>` : ''}
    </div>`;
}

function _frCriteriaHtml(cat) {
  cat = cat || _frParamCatalog();
  const entities = _frGetEntities();
  const rows = _frState.criteria.map((c, i) => _frCritRowHtml(c, i, cat, entities)).join('');
  // Say why a distribution with no D50 bin (gloss at 20° / 60° / 85°) is missing (13n).
  const un = cat.unsearchable || [];
  const note = un.length ? `<div style="font-size:11.5px;color:var(--dk-faint, #94a3b8);margin-top:8px">${flMsg('ui.find.not_searchable', null, "Not searchable:")} ${un.map(esc).join(', ')}. ${un.length === 1 ? flMsg('ui.find.dist_is', null, "It is a distribution") : flMsg('ui.find.dist_are', null, "They are distributions")} ${flMsg('ui.find.dist_no_d50', null, "with no D50 bin, so there is no single value to search.")}</div>` : '';
  return `${rows}
    <button class="btn btn-secondary btn-sm" onclick="_frAddCriterion()" style="margin-top:2px">${flMsg('ui.find.add_criterion', null, "+ Add criterion")}</button>${note}`;
}

function _frCritRowHtml(c, i, cat, entities) {
  cat = cat || _frParamCatalog();
  entities = entities || _frGetEntities();
  const meta = cat.find(p => p.name === c.param);
  const kind = meta ? meta.kind : 'num';
  const unit = meta && meta.unit && kind === 'num' ? meta.unit : '';
  // Dynamic options: annotate each param with a count (_frAvailCount, which
  // CASCADES on the other active criteria — see there) and grey out (disable)
  // any param that nothing survives to — see the per-option note below for why
  // disable, not colour, is the mechanism. The currently-selected param is never
  // disabled, so the <select> keeps a valid value even after a change empties it.
  const otherActive = _frState.criteria.filter((cc, idx) => idx !== i && cc.param);
  const placeholder = `<option value=""${c.param === '' ? ' selected' : ''}>${flMsg('ui.find.choose_parameter', null, "Choose a parameter…")}</option>`;
  const optOf = (p) => {
    const isSel = p.name === c.param;
    // A param is "empty" when nothing survives to it: either no data at all in
    // the current Scope, or — with other criteria active — a 0 intersection with
    // them. Both get the SAME treatment: greyed + disabled. This is deliberate:
    // an inline `color` on an <option> is ignored by the native <select> popup on
    // macOS (the OS paints the list), so the only cross-browser way to actually
    // grey an option is `disabled` (which the OS honours, via the existing
    // `.fl-select option:disabled` rule). The currently-selected param is never
    // disabled, so the <select> always keeps a valid value.
    let tail = ' ' + flMsg('ui.find.no_data_in_scope_tail', null, "· no data in scope"), empty = true;
    if (p.inScope !== false) {
      const n = _frAvailCount(entities, otherActive, p.name);
      tail = ' · ' + n;
      empty = otherActive.length > 0 && n === 0;
    }
    const dis = (empty && !isSel) ? ' disabled' : '';
    // Say what a curve or a distribution is searched by (13n).
    const what = p.kind === 'ord' ? ' (' + flMsg('ui.find.kind_ranked', null, "ranked") + ')' : p.kind === 'text' ? ' (' + flMsg('ui.find.kind_text', null, "text") + ')'
      : [_frUnitShown(p.name, p.unit), p.red].filter(Boolean).length ? ` (${[_frUnitShown(p.name, p.unit), p.red].filter(Boolean).map(esc).join(' · ')})` : '';
    return `<option value="${esc(p.name)}"${isSel ? ' selected' : ''}${dis}>${esc(p.name)}${what}${tail}</option>`;
  };
  // Sections in the shared order (type groups, the test panel's order), the
  // grain's cost metrics, then everything with no data in the current scope.
  const sections = [];
  cat.forEach(p => {
    const label = p.inScope === false ? flMsg('ui.find.no_data_in_scope', null, "No data in scope") : p.group;
    let sec = sections.find(x => x.label === label);
    if (!sec) { sec = { label, items: [] }; sections.push(sec); }
    sec.items.push(p);
  });
  const opts = placeholder + sections.map(sec => `<optgroup label="${esc(sec.label)}">${sec.items.map(optOf).join('')}</optgroup>`).join('');

  const ctrlStyle = 'padding:5px 7px;border:1px solid var(--border);border-radius:10px;font-size:13px';
  const sel = (field, options, cur, tip, width) => `<select class="fl-select" onchange="_frSetCrit(${i},'${field}',this.value)"${tip ? ` data-tip="${esc(tip)}"` : ''} style="width:${width};flex:0 0 auto">${options.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  // Which run condition (13n): only when the parameter has two or more in scope.
  const conds = c.param ? _frCondOptions(c.param, entities) : [];
  const condSel = conds.length
    ? sel('cond', [['__default', flMsg('ui.find.default_cond', null, "Default")], ...conds.map(o => [o.value === '' ? '__none' : o.value, o.label])],
        c.cond == null ? '__default' : c.cond === '' ? '__none' : c.cond,
        flMsg('ui.find.cond_tip', null, 'Which run condition.\nDefault: the readings with no condition, else the condition tested most, the same readings the DOE Matrix and Coverage show under the plain name.'), '96px')
    : '';
  const remove = `<button onclick="_frRemoveCriterion(${i})" data-tip="${flMsg('ui.find.remove_criterion', null, "Remove criterion")}" aria-label="${flMsg('ui.find.remove_criterion', null, "Remove criterion")}" style="background:none;border:none;cursor:pointer;color:var(--danger);font-size:15px;padding:2px 4px;flex:0 0 auto"><span class="fl-cross" aria-hidden="true"></span></button>`;
  const paramSel = flParamPickHtml('fr-crit-pick-' + i, opts, { onpick: '_frSetCrit', args: [i, 'param'], style: 'flex:1 1 auto;min-width:120px;font-size:13px', tip: '', placeholder: flMsg('ui.col.parameter', null, "Parameter") });
  let tail;
  if (kind === 'ord' && meta && meta.scale) {
    // A grade range on the scale; bounds are scale positions (1-based).
    const grades = meta.scale.map((g, k) => [String(k + 1), g]);
    tail = sel('agg', [['latest', flMsg('ui.find.agg_latest', null, "latest")], ['min', flMsg('ui.find.agg_worst', null, "worst")], ['max', flMsg('ui.find.agg_best', null, "best")]], c.agg, flMsg('ui.find.grade_tip', null, 'Which grade of the test dates.\nEvery date at least X: worst. Ever reached X: best.'), '78px')
      + sel('min', [['', flMsg('ui.find.any', null, "any")], ...grades], c.min, flMsg('ui.find.from_grade', null, "From this grade (inclusive)"), '72px')
      + `<span style="color:var(--text-muted)">–</span>`
      + sel('max', [['', flMsg('ui.find.any', null, "any")], ...grades], c.max, flMsg('ui.find.to_grade', null, "To this grade (inclusive)"), '72px');
  } else if (kind === 'text' && meta) {
    tail = sel('agg', [['latest', flMsg('ui.find.agg_latest', null, "latest")], ['every', flMsg('ui.find.every', null, "every")], ['any', flMsg('ui.find.any', null, "any")]], c.agg, flMsg('ui.find.text_agg_tip', null, "Latest: the latest test date. Every / any: every or any reading."), '78px')
      + sel('op', [['is', flMsg('ui.find.is', null, "is")], ['isnot', flMsg('ui.find.is_not', null, "is not")]], c.op || 'is', '', '70px')
      + sel('val', [['', flMsg('ui.find.any_value', null, "any value")], ...meta.values.map(v => [v, v])], c.val || '', flMsg('ui.find.value_tip', null, "The value to look for"), '120px');
  } else {
    const aggOpts = _FR_AGGS.map(a => `<option value="${a.key}" ${a.key === c.agg ? 'selected' : ''}>${a.label}</option>`).join('');
    tail = `<select class="fl-select" onchange="_frSetCrit(${i},'agg',this.value)" data-tip="${flMsg('ui.find.agg_tip', null, 'How the test dates combine.\nEvery run ≤ X: max. Every run ≥ X: min.')}" style="width:80px;flex:0 0 auto">${aggOpts}</select>
      <input id="fr-min-${i}" type="number" step="any" value="${esc(String(c.min))}" oninput="_frNum(${i},'min',this.value)" onchange="_frCommit()" placeholder="${flMsg('ui.find.agg_min', null, "min")}" style="width:70px;flex:0 0 auto;${ctrlStyle}" />
      <span style="color:var(--text-muted)">–</span>
      <input id="fr-max-${i}" type="number" step="any" value="${esc(String(c.max))}" oninput="_frNum(${i},'max',this.value)" onchange="_frCommit()" placeholder="${flMsg('ui.find.agg_max', null, "max")}" style="width:70px;flex:0 0 auto;${ctrlStyle}" />`;
  }
  // What kind of result was picked, at a glance (13n): the dropdown's sections
  // say it while choosing; the pill keeps saying it after.
  const pill = meta ? (() => {
    const [txt, tip] = meta.cost ? [flMsg('ui.col.cost', null, "Cost"), flMsg('ui.find.pill_cost_tip', null, "Computed from the formula's cost")]
      : meta.kind === 'ord' ? [flMsg('ui.find.pill_ranked', null, "Ranked"), flMsg('ui.find.pill_ranked_tip', null, "A ranked scale: search a grade range")]
      : meta.kind === 'text' ? [flMsg('ui.find.pill_text', null, "Text"), flMsg('ui.find.pill_text_tip', null, "A text result: search for a value")]
      : meta.red === 'final' ? [flMsg('ui.find.pill_curve', null, "Curve · final"), flMsg('ui.find.pill_curve_tip', null, "A curve, searched by its final point")]
      : meta.red === 'D50' ? [flMsg('ui.find.pill_dist', null, "Dist. · D50"), flMsg('ui.find.pill_dist_tip', null, "A distribution, searched by its D50")]
      : [flMsg('ui.find.pill_number', null, "Number"), flMsg('ui.find.pill_number_tip', null, "A plain number")];
    const mt = meta.cost ? 'fr-kind-cost' : 'mt-' + (meta.kind === 'ord' ? 'ordinal' : meta.kind === 'text' ? 'categorical' : meta.red === 'final' ? 'time_series' : meta.red === 'D50' ? 'distribution' : 'scalar');
    return `<span class="fr-kind ${mt}" data-tip="${esc(tip)}">${esc(txt)}</span>`;
  })() : '';
  const controls = `<div class="fr-crit-controls">${paramSel}${remove}${pill}${condSel}${tail}</div>`;
  return `<div class="fr-crit" id="fr-crit-${i}">${controls}${_frFacetHtml(c, i, entities, unit)}</div>`;
}

// The other criteria that condition facet i: every one with a parameter chosen
// (a chosen parameter already filters in _frMatch — records lacking it drop).
function _frOtherActive(i) {
  return _frState.criteria.filter((cc, idx) => idx !== i && cc.param);
}
const _FR_NB = 24, _FR_H = 40;
// Bar geometry + hover text for one facet, shared by the first draw and the
// in-place refresh so they can never disagree. A non-empty bin keeps a minimum
// height: one tall bin used to make 1–2 record bins look empty. Zero stays zero.
function _frBins(values, subset, conditioned, dataLo, dataHi, selLo, selHi, unit) {
  const NB = _FR_NB, H = _FR_H, MIN_H = 2.5;
  const range = (dataHi - dataLo) || 0;
  const popBins = _frHist(values, NB, dataLo, dataHi);
  const subBins = conditioned ? _frHist(subset, NB, dataLo, dataHi) : popBins;
  const maxB = Math.max(1, ...popBins);
  const hOf = n => n > 0 ? Math.max(MIN_H, (n / maxB) * (H - 2)) : 0;
  const f = (v) => String(+(+v).toPrecision(4));
  const noun = (_FR_GRAINS.find(g => g.key === _frState.grain) || _FR_GRAINS[0]).label.toLowerCase();
  const one = { formulas: flMsg('ui.find.one_formula', null, "formula"), batches: flMsg('ui.find.one_batch', null, "batch"), samples: flMsg('ui.find.one_sample', null, "sample") }[noun] || noun;
  const u = unit ? ' ' + unit : '';
  return { maxB, bins: popBins.map((cnt, b) => {
    const mid = range > 0 ? dataLo + (b + 0.5) * (range / NB) : dataLo;
    const sub = subBins[b];
    const tip = `${f(dataLo + b * (range / NB))}–${f(dataLo + (b + 1) * (range / NB))}${u}\n${cnt} ${cnt === 1 ? one : noun}`
      + (conditioned ? ' ' + flMsg('ui.find.also_pass_others', { n: sub }, `· ${sub} also pass the others`) : '');
    return { cnt, sub, mid, inSel: mid >= selLo && mid <= selHi, hPop: hOf(cnt), hSub: hOf(sub), tip };
  }) };
}

// A ranked scale's or text result's facet (13n): one bar per grade / value —
// how many records have it (latest, or the chosen worst / best), the share that
// also pass the other criteria shaded — with the ones this criterion keeps
// marked. A text facet's bars pick the value.
function _frGradedFacetHtml(c, i, entities, meta) {
  const otherActive = _frOtherActive(i);
  const vc = meta.kind === 'text' ? Object.assign({}, c, { agg: 'latest' }) : c;
  const counts = new Map(), sub = new Map(); let n = 0, kept = 0;
  entities.forEach(e => {
    if (!e.nTests) return;
    const v = _frVal(e, vc);
    if (v == null) return;
    const k = meta.kind === 'text' ? String(v) : v;
    n++;
    counts.set(k, (counts.get(k) || 0) + 1);
    if (_frPasses(e, otherActive)) sub.set(k, (sub.get(k) || 0) + 1);
    if (_frPasses(e, [c])) kept++;
  });
  if (!n) return `<div class="fr-facet" id="fr-facet-${i}"><div class="fr-stat">${flMsg('ui.find.no_results_in_scope', { param: esc(c.param) }, `No <strong>${esc(c.param)}</strong> results in the current scope.`)}</div></div>`;
  let keys;
  if (meta.kind === 'ord') {
    const ranks = [...counts.keys()];
    const lo = Math.min(...ranks), hi = Math.max(...ranks);
    keys = []; for (let r = lo; r <= hi; r++) keys.push(r);
  } else {
    keys = [...counts.keys()].sort((a, b) => (counts.get(b) - counts.get(a)) || a.localeCompare(b));
  }
  const labelOf = (k) => meta.kind === 'ord' ? ((meta.scale && meta.scale[k - 1]) || String(k)) : k;
  const inSel = (k) => {
    if (meta.kind === 'ord') return (c.min === '' || c.min == null || k >= +c.min) && (c.max === '' || c.max == null || k <= +c.max);
    if (!c.val) return true;
    return (k.toLowerCase() === String(c.val).toLowerCase()) !== (c.op === 'isnot');
  };
  const maxN = Math.max(1, ...counts.values());
  const bars = keys.map(k => {
    const cnt = counts.get(k) || 0, s2 = sub.get(k) || 0, on = inSel(k);
    const tip = `${labelOf(k)}: ${cnt === 1 ? flMsg('ui.find.record_one', { n: cnt }, `${cnt} record`) : flMsg('ui.find.record_many', { n: cnt }, `${cnt} records`)}${otherActive.length ? ' ' + flMsg('ui.find.also_pass_others', { n: s2 }, `· ${s2} also pass the others`) : ''}`;
    const click = meta.kind === 'text' ? ` onclick="_frSetCrit(${i},'val',this.dataset.v)" data-v="${esc(k)}" style="cursor:pointer"` : '';
    return `<div class="fr-gbar${on ? ' in' : ''}" data-tip="${esc(tip)}"${click}>
        <div class="fr-gbar-track"><div class="fr-gbar-pop" style="height:${(cnt / maxN * 100).toFixed(1)}%"></div><div class="fr-gbar-sub" style="height:${((otherActive.length ? s2 : cnt) / maxN * 100).toFixed(1)}%"></div></div>
        <div class="fr-gbar-lbl">${esc(labelOf(k))}</div>
      </div>`;
  }).join('');
  const what = meta.kind === 'ord'
    ? flMsg('ui.find.ranked_scale_pre', { first: esc(meta.scale[0]), last: esc(meta.scale[meta.scale.length - 1]) }, `Ranked scale (${esc(meta.scale[0])} … ${esc(meta.scale[meta.scale.length - 1])}), `)
      + (c.agg === 'min' ? flMsg('ui.find.worst_grade', null, "each record's worst grade") : c.agg === 'max' ? flMsg('ui.find.best_grade', null, "each record's best grade") : flMsg('ui.find.latest_grade', null, "each record's latest grade"))
      + ' ' + flMsg('ui.find.middle_grade_suf', null, "(several readings on a date → their middle grade).")
    : flMsg('ui.find.text_result_desc', null, "Text result, each record's latest value")
      + (c.val ? '' : ' ' + flMsg('ui.find.click_bar', null, "— click a bar to pick one")) + '.';
  return `<div class="fr-facet" id="fr-facet-${i}">
      <div class="fr-gbars">${bars}</div>
      <div class="fr-stat">n <strong>${n}</strong> · <strong id="fr-match-${i}">${kept}</strong> ${flMsg('ui.find.kept', null, "kept")}${otherActive.length ? ` · <span style="color:var(--primary)">▮</span> ${flMsg('ui.find.pass_others', null, "pass the others")}` : ''}</div>
      <div class="fr-stat" style="color:var(--dk-faint, #94a3b8)">${what}</div>
    </div>`;
}

// Histogram + dual-handle slider + stat strip + suggest chips for one
// criterion. Built from the per-entity aggregated values so it mirrors
// the filter exactly. Returns '' when there's nothing numeric to show.
function _frFacetHtml(c, i, entities, unit) {
  if (!c.param) return '';
  const metaK = _frMetaOf(c.param);
  if (metaK && metaK.kind !== 'num') return _frGradedFacetHtml(c, i, entities, metaK);
  // Criteria OTHER than this one that are active — the conditioning set for
  // the hybrid overlay. The backdrop histogram is the full population; the
  // shaded overlay is the subset that also passes these. A criterion counts
  // as active the moment its PARAM is chosen (a bound is not required): a
  // chosen parameter is already a filter in _frMatch/_frPasses (it drops any
  // record lacking that test), so the facets must condition on it immediately
  // — the instant you add criterion A, every other facet narrows to the
  // A-sharing population, before you touch A's range.
  const otherActive = _frOtherActive(i);
  const values = [];  // full scoped population for param i
  const subset = [];  // ⊆ values: entities that also pass every other criterion
  entities.forEach(e => {
    if (!e.nTests) return;
    const v = _frVal(e, c);
    if (v == null || !isFinite(v)) return;
    values.push(v);
    if (_frPasses(e, otherActive)) subset.push(v);
  });
  const stats = _frStats(values);  // percentiles stay population-based by design
  if (!stats) {
    return `<div class="fr-facet" id="fr-facet-${i}"><div class="fr-stat">${flMsg('ui.find.no_numeric_data', { param: esc(c.param), agg: esc(c.agg) }, `No numeric data for <strong>${esc(c.param)}</strong> (${esc(c.agg)}) in the current scope.`)}</div></div>`;
  }
  const dataLo = stats.min, dataHi = stats.max, range = (dataHi - dataLo) || 0;
  const f = (v) => (v == null || !isFinite(v)) ? '—' : String(+(+v).toPrecision(4));
  const u = unit ? ' ' + esc(unit) : '';

  const selLo = (c.min === '' || !isFinite(parseFloat(c.min))) ? dataLo : parseFloat(c.min);
  const selHi = (c.max === '' || !isFinite(parseFloat(c.max))) ? dataHi : parseFloat(c.max);
  const inCount = values.filter(v => v >= selLo && v <= selHi).length;

  // --- Histogram (two layers: full-population backdrop + conditional overlay) ---
  const H = _FR_H, bw = 100 / _FR_NB;
  // Both layers scale to the population max; the corner label gives that scale.
  const g = _frBins(values, subset, otherActive.length > 0, dataLo, dataHi, selLo, selHi, unit);
  const bars = g.bins.map((bn, b) => {
    const x = (b * bw).toFixed(3), w = (bw * 0.82).toFixed(3);
    const bg = `<rect class="fr-bar fr-bar-bg${bn.inSel ? ' in' : ''}" data-mid="${bn.mid}" x="${x}%" y="${(H - bn.hPop).toFixed(2)}" width="${w}%" height="${bn.hPop.toFixed(2)}"></rect>`;
    const fg = `<rect class="fr-bar fr-bar-fg${bn.inSel ? ' in' : ''}" data-mid="${bn.mid}" x="${x}%" y="${(H - bn.hSub).toFixed(2)}" width="${w}%" height="${bn.hSub.toFixed(2)}"></rect>`;
    return bg + fg;
  }).join('');
  // Full-height hover columns on top, so a 1-record bar is as easy to hover as a
  // tall one; they carry the styled tip (instant, and refreshed while sliding).
  const hits = g.bins.map((bn, b) =>
    `<rect class="fr-bar-hit" x="${(b * bw).toFixed(3)}%" y="0" width="${bw.toFixed(3)}%" height="${H}" data-tip="${esc(bn.tip)}"></rect>`).join('');
  const hist = `<div class="fr-hist-wrap"><svg class="fr-hist" id="fr-hist-${i}" viewBox="0 0 100 ${H}" preserveAspectRatio="none">${bars}${hits}</svg>`
    + `<span class="fr-hist-max" id="fr-hmax-${i}">${g.maxB}</span></div>`;

  // --- X-axis markers (min · midpoint · max of the data range) ---
  const axis = range > 0
    ? `<div class="fr-axis"><span>${f(dataLo)}${u}</span><span>${f(dataLo + range / 2)}</span><span>${f(dataHi)}${u}</span></div>`
    : '';

  // --- Dual-handle slider (skip if the data is degenerate) ---
  let slider = '';
  if (range > 0) {
    const L = Math.max(0, Math.min(100, (selLo - dataLo) / range * 100));
    const R = Math.max(0, Math.min(100, (selHi - dataLo) / range * 100));
    slider = `<div class="fr-slider" id="fr-sld-${i}">
        <div class="fr-slider-track"></div>
        <div class="fr-slider-fill" id="fr-fill-${i}" style="left:${L.toFixed(2)}%;width:${Math.max(0, R - L).toFixed(2)}%"></div>
        <input id="fr-smin-${i}" type="range" min="${dataLo}" max="${dataHi}" step="any" value="${selLo}" oninput="_frSlide(${i})" onchange="_frSlideCommit(${i})" aria-label="${flMsg('ui.find.aria_min', { param: esc(c.param) }, `Minimum ${esc(c.param)}`)}" />
        <input id="fr-smax-${i}" type="range" min="${dataLo}" max="${dataHi}" step="any" value="${selHi}" oninput="_frSlide(${i})" onchange="_frSlideCommit(${i})" aria-label="${flMsg('ui.find.aria_max', { param: esc(c.param) }, `Maximum ${esc(c.param)}`)}" />
      </div>`;
  }

  // --- Stat strip ---
  // One line: min/max are already the axis labels, and the overlay note says
  // "pass the others" with the count of others in its tip.
  const overlayNote = otherActive.length
    ? ` · <span data-tip="${flMsg('ui.find.also_pass_other_criteria', { n: otherActive.length }, `Also pass the other ${otherActive.length} criteri${otherActive.length === 1 ? 'on' : 'a'}`)}"><span style="color:var(--primary)">▮</span> <strong id="fr-sub-${i}">${subset.length}</strong> ${flMsg('ui.find.pass_others', null, "pass the others")}</span>`
    : '';
  const stat = `<div class="fr-stat">
      n <strong>${stats.n}</strong> · ${flMsg('ui.find.median', null, "median")} <strong>${f(stats.median)}</strong> · ${flMsg('ui.find.mean', null, "mean")} <strong>${f(stats.mean)}</strong>${u} · <strong id="fr-match-${i}">${inCount}</strong> ${flMsg('ui.find.in_range', null, "in range")}${overlayNote}
    </div>
    ${_frUnitMixHtml(metaK)}
    <div id="fr-back-${i}" style="font-size:11.5px;color:var(--dk-amber-fg, #b45309);${_frBackward(c) ? '' : 'display:none'}">${flMsg('ui.find.min_above_max_short', null, "Min is above max.")}</div>`;

  // --- Suggest chips ---
  const spec = _frSpecForParam(c.param);
  const chip = (label, lo, hi, title, cls) =>
    `<button class="fr-chip${cls ? ' ' + cls : ''}" data-tip="${esc(title)}" onclick="_frApplyPreset(${i}, ${lo == null ? 'null' : f(lo)}, ${hi == null ? 'null' : f(hi)})">${label}</button>`;
  const chips = [
    chip('P25–75', stats.p25, stats.p75, flMsg('ui.find.tip_middle50', { lo: f(stats.p25), hi: f(stats.p75) }, `Middle 50%: ${f(stats.p25)} – ${f(stats.p75)}`)),
    chip(flMsg('ui.find.chip_ge_median', null, "≥ median"), stats.median, null, `≥ ${f(stats.median)}`),
    chip(flMsg('ui.find.chip_top10', null, "Top 10%"), stats.p90, null, `≥ ${f(stats.p90)}`),
    chip(flMsg('ui.find.chip_bottom10', null, "Bottom 10%"), null, stats.p10, `≤ ${f(stats.p10)}`),
  ];
  if (spec && (spec.min != null || spec.max != null)) {
    const lim = `${spec.min != null ? '≥ ' + f(spec.min) : ''}${spec.min != null && spec.max != null ? ', ' : ''}${spec.max != null ? '≤ ' + f(spec.max) : ''}`;
    chips.push(chip(flMsg('ui.find.chip_in_spec', null, "In spec"), spec.min, spec.max, flMsg('ui.find.tip_spec', { lim }, `Test Panel spec: ${lim}`), 'spec'));
  }
  const clearChip = `<button class="fr-chip" data-tip="${flMsg('ui.find.any_value', null, "any value")}" onclick="_frApplyPreset(${i}, null, null)">${flMsg('ui.common.clear', null, "Clear")}</button>`;

  return `<div class="fr-facet" id="fr-facet-${i}">${hist}${axis}${slider}${stat}<div class="fr-chips">${chips.join('')}${clearChip}</div></div>`;
}

// Sort accessor for the matches table — maps a column key to a comparable
// value. Evidence columns use key "crit:<rollupKey>"; missing numbers sort
// to the bottom.
function _frSortAccessor(m, col) {
  if (col === 'uid') return m.uid || '';
  if (col === 'name') return String(m.label || '');
  if (col === 'nTests') return m.nTests || 0;
  if (col && col.indexOf('crit:') === 0) {
    // crit:<n> — the n-th active criterion (a ranked scale sorts by its position).
    const c = _frState.criteria.filter(x => x.param)[+col.slice(5)];
    const v = c ? _frVal(m, c) : null;
    if (v == null) return -Infinity;
    return typeof v === 'number' ? v : String(v).toLowerCase();
  }
  return '';
}

// Best fit first: each numeric criterion ranks the matches (≥ higher, ≤ lower, a range nearest its middle), and the
// ranks add up. Free sees three, and by ID those could be the three worst (24 Dec).
function _frBestFirst(matches, active) {
  const crits = (active || []).filter(c => [c.min, c.max].some(v => v !== '' && v != null && isFinite(parseFloat(v))));
  if (!crits.length) return { list: matches, ranked: false };
  const sum = new Map(matches.map(m => [m, 0]));
  crits.forEach(c => {
    const lo = parseFloat(c.min), hi = parseFloat(c.max), both = isFinite(lo) && isFinite(hi);
    const off = m => { const v = _frVal(m, c); return typeof v !== 'number' || !isFinite(v) ? Infinity : both ? Math.abs(v - (lo + hi) / 2) : isFinite(lo) ? -v : v; };
    const vals = [...new Set(matches.map(off))].sort((a, b) => a - b);
    matches.forEach(m => sum.set(m, sum.get(m) + vals.indexOf(off(m))));
  });
  return { list: matches.slice().sort((a, b) => sum.get(a) - sum.get(b)), ranked: true };
}
// The n best of a sorted list, still in that sort's order.
function _frFreeCut(sorted, active, n) {
  const b = _frBestFirst(sorted, active), top = new Set(b.list.slice(0, n));
  return { list: sorted.filter(m => top.has(m)), ranked: b.ranked };
}
function _frResultsHtml() {
  const { matches, active, total } = _frMatch();
  const grainLabel = _FR_GRAINS.find(g => g.key === _frState.grain).label;
  const fmt = (v) => (v == null || !isFinite(v)) ? '—' : String(+(+v).toPrecision(4));
  const detailView = { formulation: 'formulation-detail', sample: 'sample-detail', batch: 'batch-detail' }[_frState.grain];
  // Formula hits land on Composition (an analysis drill-down); other grains open plainly.
  const detailArg = (id) => _frState.grain === 'formulation' && typeof fdParams === 'function' ? fdParams(id, 'composition') : `'${id}'`;
  const sorted = (typeof sortData === 'function') ? sortData(matches, 'frResults', _frSortAccessor) : matches;
  // Preview-gate (2026-08-23): Free previews the best matches (_frFreeCut), in the current sort;
  // the full set, export/compare and the inverse-design handoff are Pro. Pro (and
  // any future grandfathered installs) get everything. See docs/PRO_NAV_VISIBILITY_PLAN.md.
  const frFull = (typeof hasFeature !== 'function') || hasFeature('analyze.findResults');
  const FR_PREVIEW = 3;
  const frGated = !frFull && sorted.length > FR_PREVIEW;
  const best = frGated ? _frFreeCut(sorted, active, FR_PREVIEW) : null, shown = best ? best.list : sorted;
  const th = (typeof thSort === 'function') ? thSort : (v, c, l) => `<th>${l}</th>`;
  // Unit per parameter — same source the criterion picker uses, so the header
  // shows "Dry-to-touch (min · latest)" instead of a bare "(latest)". Once in
  // the header keeps the value cells pure tabular numbers (alignment + sorting).
  const unitByName = new Map(_frParamCatalog().map(p => [p.name, p.unit]));
  // Evidence columns: one per active criterion (sortable — e.g. cheapest first).
  const critCols = active.map((c, ci) => {
    const pm = _frMetaOf(c.param) || {};
    const lbl = _frCritLabel(c);
    const bits = lbl.slice(c.param.length + 2, -1);   // "40 °C · latest"
    const u = pm.kind === 'num' ? _frUnitShown(c.param, unitByName.get(c.param)) : '';
    const meta = [u, pm.red, bits].filter(Boolean).map(esc).join(' · ');
    return th('frResults', 'crit:' + ci, `${esc(c.param)} <span style="font-size:10px;color:var(--dk-faint, #94a3b8)">(${meta})</span>`, 'text-align:right');
  }).join('');
  const header = `<tr>${th('frResults', 'uid', flMsg('ui.col.id', null, "ID"))}${th('frResults', 'name', flMsg('ui.col.name', null, "Name"))}${th('frResults', 'nTests', flMsg('ui.col.tests', null, "Tests"), 'text-align:right')}${critCols}</tr>`;
  _frLastShown = shown;
  const bodyRows = shown.map(m => {
    // A criterion value that pools several readings gets a clickable n=N that
    // opens them (shared readings menu); cost metrics have no readings.
    const evid = active.map((c, ci) => {
      // n = the TEST DATES behind the value (Compare Results' n, and the
      // `_n` field), not the raw reading count; the tooltip gives both.
      const pm = _frMetaOf(c.param) || {};
      const arms = pm.cost ? [] : pm.kind === 'num' ? _frArmsOf(m, c.param) : _frGradedArmsOf(m, c.param);
      const a = _frPickArm(arms, c.cond);
      const nReadings = pm.cost ? 0 : _frReadings(m, c.param, c.cond).length;
      const readingsIn = a ? (a.readings != null ? a.readings : a.points.reduce((t, p) => t + p.readings.length, 0)) : 0;
      const n = a ? a.n : nReadings;
      const title = a ? (a.n === 1 ? flMsg('ui.find.test_date_one', { n: a.n }, `${a.n} test date`) : flMsg('ui.find.test_date_many', { n: a.n }, `${a.n} test dates`)) + ' · ' + (readingsIn === 1 ? flMsg('ui.find.reading_one', { n: readingsIn }, `${readingsIn} reading`) : flMsg('ui.find.reading_many', { n: readingsIn }, `${readingsIn} readings`)) + (arms.length > 1 ? ' ' + flMsg('ui.find.under_cond', { n: arms.length, m: nReadings }, `under this criterion's run condition (${arms.length} conditions — ${nReadings} readings in all)`) : '') + '. ' + flMsg('ui.find.click_readings', null, "Click to see every reading.") : undefined;
      const badge = ((n > 1 || nReadings > 1) && typeof flReadingsBadgeHtml === 'function')
        ? flReadingsBadgeHtml(n, `_frCellReadings('${encodeURIComponent(m.entity.id)}',${ci},event)`, '', `f:${m.entity.id}|${c.param}|${c.cond == null ? '*' : c.cond}`, { label: `n=${n}`, title }) : '';
      return `<td style="text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap">${esc(_frValText(m, c))}${badge}</td>`;
    }).join('');
    // data-row-id lets the router flash this row on Back from a drill-down.
    return `<tr data-row-id="${esc(m.entity.id)}">
      <td>${uidBadge(m.uid)}</td>
      <td><a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="navigate('${detailView}',${detailArg(m.entity.id)})">${esc(m.label)}</a>${m.sub ? `<div style="font-size:11px;color:var(--text-muted)">${esc(m.sub)}</div>` : ''}</td>
      <td style="text-align:right;font-variant-numeric:tabular-nums">${m.nTests}</td>
      ${evid}
    </tr>`;
  }).join('');
  // Every grain has a Compare-workspace mode (formulations / samples / batches —
  // the batch grain groups each run's tests), so the button is grain-agnostic.
  // Compare reads at up to 20 items (Jun, 1 Nov: the table scrolls, and the plots that crowd past 8 say so); 218
  // formulas side by side is not a comparison. One match opens as its own summary. Above the cap the button stops being the
  // primary action and says what to do instead; clicking it takes you there.
  const canCompare = matches.length >= 1;
  const compareBtn = !canCompare ? ''
    : matches.length <= _FR_COMPARE_MAX
      ? `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="_frSendToCompare()" data-tip="${matches.length === 1 ? flMsg('ui.find.tip_compare_one', null, "Its results in Compare Results; pick more there to compare") : flMsg('ui.find.tip_compare_many', null, "Side by side in Compare Results")}"><span class="fl-compare" aria-hidden="true"></span> ${matches.length === 1 ? flMsg('ui.find.compare_one', { n: matches.length }, `Compare ${matches.length} match`) : flMsg('ui.find.compare_many', { n: matches.length }, `Compare ${matches.length} matches`)}</button>`
      : `<button class="btn btn-secondary btn-sm" onclick="_frNarrowToCompare()" data-fr-narrow data-tip="${flMsg('ui.find.narrow_tip', { n: matches.length }, `${matches.length} matches. Add or tighten a criterion`)}"><span class="fl-compare" aria-hidden="true"></span> ${flMsg('ui.find.compare_max', { n: _FR_COMPARE_MAX }, `Compare (${_FR_COMPARE_MAX} max)`)}</button>`;
  // Pivot the matched set into its native list view (sort / configure columns /
  // bulk-edit; Back returns here). Grain keys are singular — map to list views.
  const _frListView = { formulation: 'formulas', sample: 'samples', batch: 'batches' }[_frState.grain];
  const openBtn = (typeof openInListBtnHtml === 'function' && _frListView)
    ? openInListBtnHtml(_frListView, matches)
    : '';
  // Pro: "Design backward" hands the active criteria to the Designer's inverse
  // design (go from these target results to the ingredient recipe). Shown only
  // when there's something to seed (at least one chosen parameter).
  // No matches: only where some study holds every parameter, or the Designer has nothing to model.
  const designBackBtn = (frFull && active.length && !active.some(_frBackward) && (matches.length || _frHasAllParams(_frGetEntities(), active).length))
    ? `<button class="btn btn-secondary btn-sm" onclick="_frDesignBackward()" data-tip="${flMsg('ui.find.design_backward_tip', null, "Find a recipe that hits these targets")}">${flMsg('ui.find.design_backward', null, "Design backward")}</button>`
    : '';
  // Free: the act-on-results buttons (compare / open-in-list) are Pro, so swap them
  // for a single unlock pill — the header still reads as "there's more here".
  // Batches have a SECOND comparison: the reproducibility view on the Batches
  // list (composition drift between runs). Offer it beside the test-results
  // Compare; it needs 2+ runs to say anything.
  const runsBtn = (_frState.grain === 'batch' && matches.length >= 2)
    ? `<button class="btn btn-secondary btn-sm" onclick="_frCompareRuns()" title="${flMsg('ui.find.runs_title', { n: matches.length }, `Reproducibility: these ${matches.length} batches side-by-side on the Batches list — run facts and which ingredients drift between runs. Back returns here.`)}"><span class="fl-compare" aria-hidden="true"></span> ${flMsg('ui.find.compare_runs', null, "Compare runs")}</button>`
    : '';
  const actionsHtml = frFull
    ? `${openBtn}${runsBtn}${designBackBtn}${compareBtn}`
    : matches.length ? `<button class="btn btn-ai btn-sm" onclick="_frUpsell('header')" title="${flMsg('ui.find.unlock_title', null, "See every match, rank them, and design backward — a Pro feature")}">${flMsg('ui.find.unlock_full', null, "Unlock full results")} <span class="fl-pro" aria-hidden="true"></span></button>` : '';
  const summary = frGated
    ? (best.ranked
        ? flMsg('ui.find.showing_best', { shown: shown.length, total: matches.length, noun: grainLabel.toLowerCase() }, `Showing the best <strong>${shown.length}</strong> of <strong>${matches.length}</strong> ${grainLabel.toLowerCase()}`)
        : flMsg('ui.find.showing_first', { shown: shown.length, total: matches.length, noun: grainLabel.toLowerCase() }, `Showing the first <strong>${shown.length}</strong> of <strong>${matches.length}</strong> ${grainLabel.toLowerCase()}`))
      + (active.length ? '' : ' ' + flMsg('ui.find.with_test_data', null, "with test data")) + ` · <a onclick="_frUpsell('summary')" style="color:var(--primary);cursor:pointer;font-weight:500">${flMsg('ui.find.unlock_all', null, "Unlock all →")}</a>`
    : (active.length
      ? `<span data-tip="${flMsg('ui.find.have_test_data_tip', { n: total, noun: grainLabel.toLowerCase() }, `${total} ${grainLabel.toLowerCase()} have test data`)}">${flMsg('ui.find.match_of', { n: matches.length, total, noun: grainLabel.toLowerCase() }, `<strong>${matches.length}</strong> of ${total} ${grainLabel.toLowerCase()} match`)}</span>`
      : flMsg('ui.find.choose_to_filter', { total, noun: grainLabel.toLowerCase() }, `Choose a parameter to filter. Showing all ${total} ${grainLabel.toLowerCase()} with test data.`));
  // Hatched "N more hidden" strip so the truncation is honest, not a silent cut.
  const hiddenRow = frGated
    ? `<tr><td colspan="${active.length + 3}" style="padding:0">
        <div onclick="_frUpsell('hidden-row')" title="${flMsg('ui.find.unlock_list_title', null, "Unlock the full match list")}" style="cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;padding:11px 12px;font-size:12px;color:var(--dk-blue-fg, #2563eb);background:repeating-linear-gradient(45deg,var(--dk-subtle, #faf9ff),var(--dk-subtle, #faf9ff) 10px,var(--dk-violet-bg, #f2eefe) 10px,var(--dk-violet-bg, #f2eefe) 20px)">
          <span class="fl-pro" aria-hidden="true"></span> ${matches.length - shown.length === 1 ? flMsg('ui.find.more_hidden_one', { n: matches.length - shown.length }, `${matches.length - shown.length} more match hidden`) : flMsg('ui.find.more_hidden_many', { n: matches.length - shown.length }, `${matches.length - shown.length} more matches hidden`)} — <span style="font-weight:600">${flMsg('ui.find.unlock_all_plain', null, "Unlock all")}</span>
        </div></td></tr>`
    : '';
  const teaser = (!frFull && matches.length) ? _frTeaserHtml(matches.length, grainLabel) : '';
  // Title, hand-offs and the "N of M match" line stay pinned while the rows
  // scroll (build 29c): they act on this list, so they live with it rather
  // than in the top bar, and a long list no longer scrolls them out of reach.
  return `<div class="card an-card">
    <div class="fr-matches-head">
      <div class="card-header">
        <h2 style="font-size:14px">${flMsg('ui.find.matches_title', null, "Matches")}</h2>
        <div style="display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;align-items:center">${actionsHtml}</div>
      </div>
      <div style="padding:10px 16px;font-size:12.5px;color:var(--text-muted);border-bottom:1px solid var(--border)">${summary}</div>
    </div>
    <div class="table-wrap">
      <table id="fr-results-table">
        <thead>${header}</thead>
        <tbody>${matches.length ? bodyRows + hiddenRow : `<tr class="empty-row"><td colspan="${active.length + 3}">${esc(_frNoMatchText(active, _frGetEntities(), total, grainLabel))}</td></tr>`}</tbody>
      </table>
    </div>
  </div>${teaser}`;
}

// ---- Preview-gate upsell (2026-08-23) ----
// The "results → ingredients" teaser under the matches table (Free only). Folds
// both value props — see every match + go the other way to a recipe — into one
// panel so Free isn't stacked with two locks. See docs/PRO_NAV_VISIBILITY_PLAN.md.
function _frTeaserHtml(totalMatches, grainLabel) {
  const gl = grainLabel.toLowerCase();
  return `<div class="card an-card" style="margin-top:14px;border-color:transparent;box-shadow:none;background:var(--dk-raised, #f1f5f9)">
    <div class="card-body" style="padding:16px 18px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
        <span class="fl-pro" aria-hidden="true"></span>
        <span style="font-size:13.5px;font-weight:600;color:var(--dk-blue-fg, #2563eb)">${flMsg('ui.find.teaser_title', null, "Go the other way — from results to a recipe")}</span>
      </div>
      <p style="margin:0 0 12px;font-size:12.5px;color:var(--text-muted);line-height:1.6">${flMsg('ui.find.teaser_body', { noun: gl }, `You found the ${gl} that <em>hit</em> these targets. Pro shows every match ranked by your goal, then runs it backward: name the properties you want and inverse design returns the ingredient recipe that reaches them.`)}</p>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button class="btn btn-ai btn-sm" onclick="_frUpsell('teaser')">${flMsg('ui.find.unlock_inverse', null, "Unlock full results + inverse design")} <span class="fl-pro" aria-hidden="true"></span></button>
        <span style="margin-left:auto;font-size:11px;color:var(--text-muted)">${flMsg('ui.find.free_features', null, "Free: query builder, scope, histograms, top matches")}</span>
      </div>
    </div>
  </div>`;
}

// Open the Find-by-Results upsell modal. (The pilot's own gate events were
// retired 2026-09-29; the upsell's Upgrade button records upgrade_cta_clicked
// with source 'gate:<feature>'.)
function _frUpsell(where) {
  if (typeof proUpsell === 'function') proUpsell('analyze.findResults');
}

// Pro: hand the active criteria to the Designer's inverse design — "go the other
// way", from the target results back to the ingredient recipe. Free is caught by
// the gate (the button doesn't render for Free, but guard the handler too).
function _frDesignBackward() {
  if (typeof hasFeature === 'function' && !hasFeature('analyze.findResults')) { _frUpsell('design-backward'); return; }
  // The Designer models numbers under the plain parameter name, so ranked,
  // text and condition-specific criteria can't be design targets (13n).
  const chosen = _frState.criteria.filter(c => c.param);
  const usable = chosen.filter(c => { const pm = _frMetaOf(c.param) || {}; return pm.kind === 'num' && c.cond == null; });
  const targets = usable.map(c => ({ param: c.param, min: c.min, max: c.max, agg: c.agg }));
  if (!targets.length) { if (typeof toast === 'function') toast(chosen.length ? flMsg('ui.find.design_need_number', null, "Design backward needs a number criterion under the default run condition. Ranked, text and condition-specific criteria can't be design targets.") : flMsg('ui.find.design_add_param', null, "Add a parameter criterion first — that becomes the target to design toward.")); return; }
  if (usable.length < chosen.length && typeof toast === 'function') toast(flMsg('ui.find.design_partial', { usable: usable.length, chosen: chosen.length }, `Designing toward ${usable.length} of ${chosen.length} criteria: ranked, text and condition-specific ones can't be design targets.`));
  // Scope the Designer's matrix to the PROJECT(S) behind the matches so the model
  // fits over the full study (the whole DOE), not the whole library or just the
  // winners. Falls back to no scope (whole library) if the matches carry no project.
  const { matches, active } = _frMatch();
  // Nothing hits these targets yet: design from the studies that measured them.
  const scopeFormulaIds = _frScopeFormulaIdsForMatches(matches.length ? matches : _frHasAllParams(_frGetEntities(), active));
  if (typeof asmOpenDesignerWithTargets === 'function') asmOpenDesignerWithTargets(targets, { scopeFormulaIds });
  else if (typeof navigate === 'function') navigate('doe-matrix');
}

// Resolve the matched records → their formulas → the distinct PROJECTS they
// belong to, then return ALL formula ids in those projects (the full DOE study),
// so the inverse-design model fits over the whole design and not just the winners.
// Matched formulas with no project fall back to themselves. Empty → no scope.
function _frScopeFormulaIdsForMatches(matches) {
  const formIds = new Set(), projIds = new Set();
  (matches || []).forEach(m => {
    const fid = (_frState.grain === 'formulation') ? m.entity.id : m.entity.formulationId;
    if (!fid) return;
    const f = db.formulations.find(x => x.id === fid);
    if (!f) return;
    if (f.projectId) projIds.add(f.projectId); else formIds.add(f.id);
  });
  if (projIds.size) {
    (db.formulations || []).forEach(f => { if (f.projectId && projIds.has(f.projectId)) formIds.add(f.id); });
  }
  return [...formIds];
}

// ---- CSV export ----
// Dumps the same matched rows the on-screen table is showing, with
// one column per criterion (parameter | aggregation) — so the user can
// drop the CSV into Excel and continue filtering. Reuses _frMatch()
// so the export is always in lockstep with what the user is seeing.
function _frExportCSV() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV of Find by Results', { records: _frMatch().matches.map(r => r.entity).filter(Boolean), format: 'CSV' })) return;   // what members can take out (0114); EX1
  // Exporting the full matched set would bypass the Free preview — gate it.
  if (typeof hasFeature === 'function' && !hasFeature('analyze.findResults')) { _frUpsell('export'); return; }
  const { matches, active, total } = _frMatch();
  if (!matches.length) { toast(flMsg('ui.find.no_matches_export', null, "No matches to export.")); return; }
  // One row per entity, so singular headers; the second line of each row is the
  // project (formulas) or the parent formula (samples / batches).
  const grainLabel = { formulation: flMsg('ui.col.formula', null, "Formula"), sample: flMsg('ui.col.sample', null, "Sample"), batch: flMsg('ui.col.batch', null, "Batch") }[_frState.grain] || flMsg('ui.find.item', null, "Item");
  const subLabel = _frState.grain === 'formulation' ? flMsg('ui.col.project', null, "Project") : flMsg('ui.col.formula', null, "Formula");
  const cat = _frParamCatalog();
  const unitOf = name => _frUnitShown(name, (cat.find(p => p.name === name) || {}).unit);
  const sorted = (typeof sortData === 'function') ? sortData(matches, 'frResults', _frSortAccessor) : matches;
  const header = ['UID', grainLabel, subLabel, flMsg('ui.col.tests', null, "Tests"), ...active.map(c => { const lbl = _frCritLabel(c); const pm = _frMetaOf(c.param) || {}; return `${pm.kind === 'num' ? withUnit(c.param, unitOf(c.param)) : c.param} [${lbl.slice(c.param.length + 2, -1)}${pm.red ? ' · ' + pm.red : ''}]`; })];
  // Use shared csvCell helper — adds formula-injection guard on top of
  // RFC 4180 escaping. See utils.js for rationale.
  const _esc = (typeof csvCell === 'function') ? csvCell : v => v == null ? '' : String(v);
  const lines = [header.map(_esc).join(',')];
  sorted.forEach(m => {
    const row = [m.uid, m.label, m.sub || '', m.nTests];
    active.forEach(c => {
      const pm = _frMetaOf(c.param) || {};
      const v = _frVal(m, c);
      row.push(v == null ? '' : pm.kind === 'num' ? +(+v).toPrecision(6) : _frValText(m, c));
    });
    lines.push(row.map(_esc).join(','));
  });
  const ts = flLocalStamp();
  const blob = new Blob(['\ufeff' + flTakeCsvMark() + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `find-by-results-${_frState.grain}-${ts}.csv`;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// ---- Ask AI (30 Nov) ----
// What the page shows, for the assistant's "Current screen": the grain, scope, criteria, the count and the matches
// with each criterion's value. Free sees the first 3 matches on the page, so the assistant gets those 3 too.
function _frCritRangeText(c) {
  const meta = _frMetaOf(c.param) || {};
  if (meta.kind === 'text') return c.val ? `${c.op === 'isnot' ? 'is not' : 'is'} "${c.val}"` : 'any value';
  const lbl = v => meta.kind === 'ord' ? ((meta.scale && meta.scale[+v - 1]) || v) : v;
  const lo = c.min !== '' && c.min != null ? lbl(c.min) : null, hi = c.max !== '' && c.max != null ? lbl(c.max) : null;
  return lo != null && hi != null ? `${lo} to ${hi}` : lo != null ? `at least ${lo}` : hi != null ? `at most ${hi}` : 'any value (must be measured)';
}
function _frAiSummary() {
  const { matches, active, total } = _frMatch();
  const g = _FR_GRAINS.find(x => x.key === _frState.grain) || _FR_GRAINS[0];
  const noun = g.label.toLowerCase();
  const sc = _frState.scope;
  const names = (ids, coll) => ids.map(id => ((db[coll] || []).find(x => x.id === id) || {}).name).filter(Boolean);
  const scope = [
    sc.projects.length && `projects ${names(sc.projects, 'projects').join(', ')}`,
    (sc.formulas || []).length && `formulas ${names(sc.formulas, 'formulations').join(', ')}`,
    sc.panels.length && `panels ${names(sc.panels, 'templates').join(', ')}`,
    sc.statuses.length && `status ${sc.statuses.join(' or ')}`,
    (sc.instruments || []).length && `instruments ${sc.instruments.join(', ')}`,
    (sc.conditions || []).length && `conditions ${sc.conditions.map(k => (typeof flCondKeyLabel === 'function' ? flCondKeyLabel(k) : k)).join(', ')}`,
    (sc.dateFrom || sc.dateTo) && `tested ${sc.dateFrom || 'any time'} to ${sc.dateTo || 'today'}`,
  ].filter(Boolean);
  const lines = [`The user is on Find by Results right now, finding ${noun} whose tests meet every criterion${scope.length ? `, scoped to ${scope.join('; ')}` : ''}.`];
  lines.push(active.length
    ? 'Criteria: ' + active.map(c => `${_frCritLabel(c)} ${_frCritRangeText(c)}`).join('; ') + '.'
    : 'No criterion chosen yet, so every ' + noun.replace(/es$|s$/, '') + ' with test data is listed.');
  lines.push(`${matches.length} of ${total} ${noun} with test data match.${matches.length ? '' : ' ' + _frNoMatchText(active, _frGetEntities(), total, g.label)}`);
  const sorted = (typeof sortData === 'function') ? sortData(matches, 'frResults', _frSortAccessor) : matches;
  const full = (typeof hasFeature !== 'function') || hasFeature('analyze.findResults');
  const shown = (full ? sorted : _frFreeCut(sorted, active, 3).list).slice(0, 40);
  if (shown.length) lines.push('Matches (as sorted on screen): ' + shown.map(m => `${m.uid} · ${m.label}${m.sub ? ` (${m.sub})` : ''}${active.length ? ': ' + active.map(c => `${c.param} ${_frValText(m, c)}`).join(', ') : ''}`).join('; ')
    + (matches.length > shown.length ? `; +${matches.length - shown.length} more${full ? '' : ' (only the first 3 show on Free)'}` : '') + '.');
  lines.push('A value is the reading the criterion names (latest, mean, min or max over test dates; a run condition only when named). When the user asks about "these matches / what they share / why the others miss", answer from these and look the records up for detail.');
  return lines;
}
function frAskAI() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) { if (typeof proUpsell === 'function') proUpsell('ai.analysis'); return; }
  const { matches, active, total } = _frMatch();
  if (!total) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.find-results.message.toast.231fc19d77", { defaultValue: "No test data in this scope to ask AI about." }) : ('No test data in this scope to ask AI about.'))); return; }
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast(flMsg('ui.find.set_ai_key', null, "Set an AI key first. Open the AI assistant and click the settings icon."));
    return;
  }
  const noun = ((_FR_GRAINS.find(x => x.key === _frState.grain) || {}).label || 'records').toLowerCase();
  const crit = active.length ? active.map(c => `${_frCritLabel(c)} ${_frCritRangeText(c)}`).join('; ') : 'no criteria yet';
  const prompt = matches.length
    ? `In TTLab's Find by Results, ${matches.length} of ${total} ${noun} match my criteria (${crit}). What do the matching ${noun} have in common (composition, project, process, how they were tested), how do they differ from the ones that miss, and what does that suggest I try next? Start from the Current screen section, look up the records you need, and keep it concise.`
    : `In TTLab's Find by Results, none of ${total} ${noun} match my criteria (${crit}). Why not, which criterion is the bottleneck, and what are the closest ${noun}? Start from the Current screen section, look up the records you need, and keep it concise.`;
  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast(flMsg('ui.find.ai_unavailable', null, "AI assistant unavailable.")); return; }
    inp.value = prompt;
    if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
  }));
}

// ---- Handlers ----
function _frSetGrain(g) {
  const prevGrain = _frState.grain;
  // Grain switching (Formulation / Sample / Batch) is a real navigation
  // event — different entity universe, different result-table shape.
  // Push history so back returns to the prior grain instead of leaving
  // Find Results entirely.
  if (g !== prevGrain && typeof pushNavHistory === 'function') {
    pushNavHistory('find-results', { _restoreFrGrain: prevGrain });
  }
  _frState.grain = g;
  // Status values are grain-specific; drop any the new grain lacks.
  const valid = new Set(_frGrainStatuses());
  _frState.scope.statuses = (_frState.scope.statuses || []).filter(s => valid.has(s));
  renderFindResults();
}
// Date fields only — project/panel/status use the multi-select toggles below.
// The "Last…" menu: a rolling window kept as its preset ('' = All dates).
function _frQuickRange(preset) {
  const sc = _frState.scope;
  sc.datePreset = preset || '';
  const r = flDateRangeFromPreset(sc.datePreset);
  sc.dateFrom = r ? r.from : ''; sc.dateTo = r ? r.to : '';
  renderFindResults();
}
function _frSetScope(field, value) {
  if (!(field in _frState.scope)) return;
  _frState.scope[field] = value;
  if (field === 'dateFrom' || field === 'dateTo') _frState.scope.datePreset = '';   // typed by hand: a fixed range
  renderFindResults();
}
// Open/close a scope dropdown (DOM-only — no data change, no re-render).
function _frToggleScopeMenu(field) {
  const willOpen = _frState._scopeMenu !== field;
  _frState._scopeMenu = willOpen ? field : null;
  // Show the target menu, hide every other — generically, so any facet
  // (including 'conditions' and anything added later) opens/closes correctly.
  document.querySelectorAll('[id^="fr-msel-"]').forEach(el => {
    el.style.display = (willOpen && el.id === 'fr-msel-' + field) ? 'block' : 'none';
  });
  _frPlaceScopeMenu();
}
// An open scope list is placed against the window, not the criteria card: the card scrolls (overflow auto), so a
// list hung inside it was cut off at the card's right edge. Kept on screen; opens upward when there's more room.
function _frPlaceScopeMenu() {
  const f = _frState._scopeMenu;
  const menu = f && document.getElementById('fr-msel-' + f), btn = menu && menu.parentElement && menu.parentElement.querySelector('button');
  const isOpen = !!(menu && btn && menu.style.display !== 'none');
  // The card lifts while a list is open: the Matches table's sticky header (z-index 3) drew over the list's overhang.
  const card = document.getElementById('fr-left'); if (card) card.classList.toggle('fr-menu-up', isOpen);
  if (!isOpen) return;
  const r = btn.getBoundingClientRect(), EDGE = 8, GAP = 4;
  if (!r.width && !r.height) { menu.style.display = 'none'; _frState._scopeMenu = null; if (card) card.classList.remove('fr-menu-up'); return; }
  menu.style.position = 'fixed'; menu.style.marginTop = '0'; menu.style.right = 'auto'; menu.style.bottom = 'auto';
  // Scrolled out of the page area (under the sticky header, or below the window): hide it until the button is back.
  const pane = document.getElementById('content'), pr = pane ? pane.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  menu.style.visibility = (r.bottom < pr.top || r.top > pr.bottom) ? 'hidden' : '';
  const below = window.innerHeight - r.bottom - GAP - EDGE, above = r.top - GAP - EDGE;
  menu.style.maxHeight = '';
  const capCss = parseFloat(getComputedStyle(menu).maxHeight) || 260;
  const natural = Math.min(menu.scrollHeight + 2, capCss);
  const up = natural > below && above > below;
  const room = Math.max(80, up ? above : below);
  menu.style.maxHeight = Math.min(capCss, room) + 'px';
  const h = menu.offsetHeight, w = menu.offsetWidth;
  menu.style.top = Math.round(up ? r.top - GAP - h : r.bottom + GAP) + 'px';
  menu.style.left = Math.round(Math.max(EDGE, Math.min(r.left, window.innerWidth - w - EDGE))) + 'px';
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', () => _frPlaceScopeMenu());
if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('scroll', (e) => {
  if (!_frState._scopeMenu) return;
  if (e.target && e.target.classList && e.target.classList.contains('fr-msel-menu')) return;   // the list's own scroll
  _frPlaceScopeMenu();
}, true);
// Toggle one value in a multi-select scope field; re-render but keep the menu
// open so the user can tick several in a row.
function _frMselFilter(inp, field) {
  const q = String(inp.value || '').toLowerCase().trim(), menu = inp.closest('.fr-msel-menu');
  _frState._mselQ = { field, q };
  if (!menu) return;
  menu.querySelectorAll('label').forEach(l => { l.style.display = !q || l.textContent.toLowerCase().includes(q) ? '' : 'none'; });
}

function _frToggleScopeVal(field, value, el) {
  const arr = _frState.scope[field];
  if (!Array.isArray(arr)) return;
  const i = arr.indexOf(value);
  if (i >= 0) arr.splice(i, 1); else arr.push(value);
  _frState._scopeMenu = field;   // re-render reflects this <span class="fl-ar fl-ar-e"></span> menu stays open
  // The re-render rebuilds the open menu at scroll 0: keep the ticked row where
  // it was (36e).
  const refind = () => [...document.querySelectorAll(`#fr-msel-${field} input[data-v]`)].find(x => x.getAttribute('data-v') === String(value));
  if (typeof flKeepClickedInPlace === 'function') flKeepClickedInPlace(el, refind, renderFindResults);
  else renderFindResults();
}
function _frClearScopeField(field) {
  if (Array.isArray(_frState.scope[field])) _frState.scope[field] = [];
  _frState._scopeMenu = field;
  renderFindResults();
}
function _frClearScope() {
  _frState.scope = { projects: [], formulas: [], panels: [], statuses: [], instruments: [], conditions: [], dateFrom: '', dateTo: '' };
  _frState._scopeMenu = null;
  renderFindResults();
}
function _frAddCriterion() {
  // Empty param: the user picks it, and only then does it filter (a chosen
  // param is a presence filter — see _frMatch). Seeding one would drop the
  // Matches count the instant they add a row.
  _frState.criteria.push({ param: '', agg: 'latest', min: '', max: '' });
  renderFindResults();
}
function _frRemoveCriterion(i) { _frState.criteria.splice(i, 1); renderFindResults(); }

// Param / aggregate change: rebuild the whole criteria pane so each row's
// facet (histogram, slider, chips) regenerates for the new param/agg.
function _frSetCrit(i, field, value) {
  const c = _frState.criteria[i];
  if (!c) return;
  if (field === 'cond') {
    // '__default' → the primary arm; '__none' → readings with no run condition.
    c.cond = value === '__default' ? undefined : value === '__none' ? '' : value;
  } else {
    c[field] = value;
  }
  // A new parameter starts clean: its own kind's aggregate, no bounds, no value,
  // the default run condition.
  if (field === 'param') { c.agg = 'latest'; c.min = ''; c.max = ''; c.op = 'is'; c.val = ''; c.cond = undefined; }
  const cEl = document.getElementById('fr-criteria');
  if (cEl) cEl.innerHTML = _frCriteriaHtml();
  const rEl = document.getElementById('fr-results');
  if (rEl) rEl.innerHTML = _frResultsHtml();
}

// Number-input edit: update state + live visuals, but DON'T rewrite the
// number field (keeps the caret) — that's what src='number' suppresses.
function _frNum(i, field, value) {
  const c = _frState.criteria[i];
  if (!c) return;
  c[field] = value;
  _frFacetUpdate(i, 'number');
}

// Slider drag: read both thumbs, normalise lo≤hi, and treat a thumb parked
// at the data extreme as "open" (clears that bound). src='slider' keeps the
// thumbs from being rewritten mid-drag.
function _frSlide(i) {
  const c = _frState.criteria[i];
  if (!c) return;
  const sLo = document.getElementById('fr-smin-' + i);
  const sHi = document.getElementById('fr-smax-' + i);
  if (!sLo || !sHi) return;
  let lo = parseFloat(sLo.value), hi = parseFloat(sHi.value);
  if (lo > hi) { const t = lo; lo = hi; hi = t; }
  const dataLo = parseFloat(sLo.min), dataHi = parseFloat(sLo.max);
  c.min = (lo <= dataLo) ? '' : String(_frRound(lo));
  c.max = (hi >= dataHi) ? '' : String(_frRound(hi));
  _frFacetUpdate(i, 'slider');
}
// Slider released (`change`): commit. A criterion's range change shifts the
// conditional OVERLAY on every other criterion, so rebuild the whole pane.
function _frSlideCommit(i) { _frSlide(i); _frCommit(); }

// Commit a bound change (slider release, input blur/Enter, suggest chip):
// refresh every facet IN PLACE + rebuild the matches table. Previously this did
// `cEl.innerHTML = _frCriteriaHtml()`, which destroyed and recreated the inputs
// and histograms — stealing focus from the box you just typed in and redrawing
// the charts from scratch. In-place keeps focus, the slider thumb, and the
// charts steady; the cross-criterion overlays still update (each facet recomputes
// its subset against the others).
function _frCommit() {
  _frState.criteria.forEach((_, i) => _frRefreshFacet(i, null));
  _frResultsNow();
}

// Suggest-chip click: set the range from a preset, then rebuild just this
// criterion row so slider + inputs + fill + bars all reset cleanly.
function _frApplyPreset(i, lo, hi) {
  const c = _frState.criteria[i];
  if (!c) return;
  c.min = (lo == null) ? '' : String(_frRound(lo));
  c.max = (hi == null) ? '' : String(_frRound(hi));
  // Rebuild the whole pane: this criterion's range also shifts every other
  // criterion's conditional overlay.
  _frCommit();
}

// Rebuild the (potentially large) matches table. Two flavours:
//   _frResultsNow   — immediate (used on commit: drag release, chip, etc.)
//   _frResultsSoon  — debounced (used during continuous slider drag / typing)
// The heavy table rebuild was previously fired on EVERY slider `input`
// event, so each pointer-move triggered a full reflow — that made the
// native range thumb visibly lag behind the cursor. Debouncing it keeps
// the drag smooth; the cheap per-criterion visuals still update live.
let _frResultsTimer = null;
function _frResultsNow() {
  if (_frResultsTimer) { clearTimeout(_frResultsTimer); _frResultsTimer = null; }
  const rEl = document.getElementById('fr-results');
  if (rEl) {
    rEl.innerHTML = _frResultsHtml();
    if (typeof applyColConfig === 'function') applyColConfig('fr-results-table', 'frResults');
  }
}
function _frResultsSoon() {
  if (_frResultsTimer) clearTimeout(_frResultsTimer);
  _frResultsTimer = setTimeout(() => { _frResultsTimer = null; _frResultsNow(); }, 90);
}

// Live visual refresh during a drag / typing. Updates the touched criterion in
// place (skipping the control being manipulated) + re-shades every OTHER
// criterion's overlay (its subset shifts when this bound changes), then rebuilds
// the matches table (debounced during continuous input). No DOM rebuild, so
// focus, caret, and the slider thumb stay put.
function _frFacetUpdate(i, src) {
  const c = _frState.criteria[i];
  if (!c) return;
  _frRefreshFacet(i, src);
  _frState.criteria.forEach((_, j) => { if (j !== i) _frRefreshFacet(j, null); });
  ((src === 'slider' || src === 'number') ? _frResultsSoon : _frResultsNow)();
}

// Update ONE criterion's facet in place: number inputs, slider thumbs + fill,
// histogram bar heights (population backdrop + conditional overlay) and in-range
// shading, and the "N in range" count. `skipType` ('number' | 'slider' | null)
// names the control the user is actively editing so we don't overwrite it.
function _frRefreshFacet(i, skipType) {
  const c = _frState.criteria[i];
  if (!c) return;
  // A ranked scale or text result has no slider to keep steady: redraw its facet.
  const metaK = _frMetaOf(c.param);
  if (metaK && metaK.kind !== 'num') {
    const el = document.getElementById('fr-facet-' + i);
    if (el) el.outerHTML = _frGradedFacetHtml(c, i, _frGetEntities(), metaK);
    return;
  }
  { const backEl = document.getElementById('fr-back-' + i); if (backEl) backEl.style.display = _frBackward(c) ? '' : 'none'; }
  // Same conditioning set as the first draw (_frFacetHtml). This used to also
  // require a bound, so touching any slider re-based every other overlay onto a
  // different, larger set: the histograms jumped the moment a drag began.
  const otherActive = _frOtherActive(i);
  const values = [], subset = [];
  _frGetEntities().forEach(e => {
    if (!e.nTests) return;
    const v = _frVal(e, c);
    if (v == null || !isFinite(v)) return;
    values.push(v);
    if (_frPasses(e, otherActive)) subset.push(v);
  });
  const stats = _frStats(values);
  if (!stats) return;
  const dataLo = stats.min, dataHi = stats.max, range = (dataHi - dataLo) || 1;
  const selLo = (c.min === '' || !isFinite(parseFloat(c.min))) ? dataLo : parseFloat(c.min);
  const selHi = (c.max === '' || !isFinite(parseFloat(c.max))) ? dataHi : parseFloat(c.max);
  if (skipType !== 'number') {
    const e1 = document.getElementById('fr-min-' + i), e2 = document.getElementById('fr-max-' + i);
    if (e1) e1.value = c.min; if (e2) e2.value = c.max;
  }
  if (skipType !== 'slider') {
    const s1 = document.getElementById('fr-smin-' + i), s2 = document.getElementById('fr-smax-' + i);
    if (s1) s1.value = selLo; if (s2) s2.value = selHi;
  }
  const fill = document.getElementById('fr-fill-' + i);
  if (fill) {
    const L = Math.max(0, Math.min(100, (selLo - dataLo) / range * 100));
    const R = Math.max(0, Math.min(100, (selHi - dataLo) / range * 100));
    fill.style.left = L + '%';
    fill.style.width = Math.max(0, R - L) + '%';
  }
  const svg = document.getElementById('fr-hist-' + i);
  if (svg) {
    const H = _FR_H;
    const meta = _frParamCatalog().find(p => p.name === c.param);
    const g = _frBins(values, subset, otherActive.length > 0, dataLo, dataHi, selLo, selHi, meta && meta.unit ? meta.unit : '');
    const bgs = svg.querySelectorAll('.fr-bar-bg'), fgs = svg.querySelectorAll('.fr-bar-fg'), hits = svg.querySelectorAll('.fr-bar-hit');
    g.bins.forEach((bn, b) => {
      const bg = bgs[b], fg = fgs[b], hit = hits[b];
      if (bg) { bg.setAttribute('y', (H - bn.hPop).toFixed(2)); bg.setAttribute('height', bn.hPop.toFixed(2)); bg.classList.toggle('in', bn.inSel); }
      if (fg) { fg.setAttribute('y', (H - bn.hSub).toFixed(2)); fg.setAttribute('height', bn.hSub.toFixed(2)); fg.classList.toggle('in', bn.inSel); }
      if (hit) hit.setAttribute('data-tip', bn.tip);
    });
    const mx = document.getElementById('fr-hmax-' + i);
    if (mx) mx.textContent = g.maxB;
  }
  const sub = document.getElementById('fr-sub-' + i);
  if (sub) sub.textContent = subset.length;
  const m = document.getElementById('fr-match-' + i);
  if (m) m.textContent = values.filter(v => v >= selLo && v <= selHi).length;
}
// Batches grain → the Batches list scoped to the matches (smart-search uid
// membership, like Open in Batches) with the reproducibility comparison open
// over them. renderBatches reopens the panel from params.compareIds.
function _frCompareRuns() {
  if (typeof hasFeature === 'function' && !hasFeature('analyze.findResults')) { _frUpsell('compare'); return; }
  const { matches } = _frMatch();
  if (_frState.grain !== 'batch' || matches.length < 2) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.find-results.message.toast.fe2c9f14cf", { defaultValue: "Need 2 or more batches to compare runs." }) : ('Need 2 or more batches to compare runs.'))); return; }
  const ids = matches.map(m => m.entity.id);
  const uids = matches.map(m => m.uid).filter(Boolean);
  navigate('batches', { compareIds: ids });
  requestAnimationFrame(() => {
    const inp = document.getElementById('batch-search');
    if (inp && uids.length) { inp.value = `uid in [${uids.join(', ')}]`; inp.dispatchEvent(new Event('input', { bubbles: true })); }
  });
}

const _FR_COMPARE_MAX = 20;
// The "Narrow to 20 or fewer" button: take the user to the criteria — the first
// row still without a parameter, else a new row — and open its picker.
function _frNarrowToCompare() {
  let i = _frState.criteria.findIndex(c => !c.param);
  if (i < 0) { _frAddCriterion(); i = _frState.criteria.length - 1; }
  const row = document.getElementById('fr-crit-' + i);
  if (!row) return;
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const sel = row.querySelector('select');
  if (!sel) return;
  sel.focus({ preventScroll: true });
  // Same pulse the Designer uses to point at the field to fill.
  sel.classList.remove('asm-pulse'); void sel.offsetWidth;
  sel.classList.add('asm-pulse');
  setTimeout(() => sel.classList.remove('asm-pulse'), 2200);
}
function _frSendToCompare() {
  // Compare of the full matched set is Pro (the Free header shows an unlock pill
  // instead of this button, but guard the handler too so nothing bypasses it).
  if (typeof hasFeature === 'function' && !hasFeature('analyze.findResults')) { _frUpsell('compare'); return; }
  const { matches } = _frMatch();
  if (!matches.length) return;
  if (typeof _testCompareMode === 'undefined') { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.find-results.message.toast.724c07760d", { defaultValue: "Compare not available." }) : ('Compare not available.'))); return; }
  const mode = { formulation: 'formulations', sample: 'samples', batch: 'batches' }[_frState.grain] || 'samples';
  const ids = matches.map(m => m.entity.id);
  // One match: Compare needs two, so land with the picker open and focused
  // (build 34k) instead of on a bare "pick at least 2".
  if (ids.length === 1 && typeof _tcArmPickerFocus === 'function') _tcArmPickerFocus();
  // openTestCompareWith is the seeded entry: it clears stale pool filters that
  // would otherwise drop some matches, and flashes the first pick.
  if (typeof openTestCompareWith === 'function') { openTestCompareWith(mode, ids); return; }
  _testCompareMode = mode;
  _testCompareIds = ids;
  if (typeof _testCompareKeepValidIds === 'function') _testCompareKeepValidIds();
  navigate('test-compare');
}
