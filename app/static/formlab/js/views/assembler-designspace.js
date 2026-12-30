var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// Design Space Viewer — the descriptive mirror of the DOE designer.
// ------------------------------------------------------------
// The DOE generator is PRESCRIPTIVE ("where to go"). This view is
// DESCRIPTIVE ("where you've already been"): it plots a project's EXISTING
// formulas as points in composition space, shades the occupied envelope
// (convex hull) so the untested white space is obvious, colours points by a
// measured property, and hands the gap back to the DOE generator — turning a
// formula library from a list into a map.
//
// Free feature (no gate here). The "Design experiments here → DOE" handoff
// opens the DOE generator, which keeps its OWN Pro gating downstream — so the
// map is the Free acquisition hook and the funnel lands on the existing Pro
// wall, not a new one.
//
// Reuses assembler.js data helpers (_asmIngredientMap, _asmFormulaValueForCol),
// the DOE candidate ranker + observed-range helpers (assembler-doegen.js), and
// the same barycentric projection the DOE ternary uses. Lives as a tab in the
// Analyze overlay; state is stashed on _asmAnalyze so it persists with the
// workspace.
// ============================================================

let _asmDsArrows = [];   // PCA ingredient arrows of the last draw, canvas coords, for hover
let _asmDsArrowHot = null;   // index of the arrow under the pointer
let _asmDsPassHull = null;   // the pass zone of the last PCA draw (canvas coords), or null
let _asmDsGapPt = null;   // the PCA gap marker of the last draw: {x, y, factors}, for its hover recipe
let _asmDsHit = [];   // [{x,y,f,val}] — populated on draw for hover tooltips
let _asmDsZoomable = false;  // true while a pan/zoomable (ternary) plot is drawn
let _asmDsDrag = null;       // active drag-to-pan session
let _asmDsMoved = false;     // the pointer sequence just now was a drag → suppress the click

// Self-injecting styles (same pattern as the DOE factor-picker) so the view is
// self-contained and doesn't depend on a separate stylesheet edit.
function _asmDsEnsureStyle() {
  if (document.getElementById('asm-ds-style')) return;
  const s = document.createElement('style');
  s.id = 'asm-ds-style';
  s.textContent = `
    .asm-ds-wrap{display:flex;flex-direction:column;height:100%;padding:12px 14px;box-sizing:border-box;gap:10px}
    .asm-ds-topline{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex:0 0 auto}
    .asm-ds-caveat{font-size:11px;opacity:0.72;line-height:1.45;flex:0 0 auto;margin-top:-4px}
    .asm-ds-canvas-box{position:relative;flex:1 1 auto;min-height:280px;border:1px solid var(--border,rgba(148,163,184,0.35));border-radius:8px;overflow:hidden}
    .asm-ds-zoombtn{position:absolute;top:8px;right:8px;z-index:4;font-size:11px;font-weight:600;padding:3px 9px;border:1px solid var(--border,rgba(148,163,184,0.45));border-radius:6px;background:var(--card,rgba(255,255,255,0.92));color:inherit;cursor:pointer}
    .asm-ds-zoombtn:hover{background:var(--bg-hover,rgba(148,163,184,0.18))}
    /* Quiet (Jun, 24 Oct: "too loud"): a light card, thin border, soft shadow; dark only on a dark plot. */
    .asm-ds-tip{position:absolute;pointer-events:none;font-size:10.5px;line-height:1.4;padding:4px 7px;white-space:nowrap;z-index:5}
    .asm-ds-tip strong{font-weight:600}
    .asm-ds-tip .q{opacity:0.65;font-size:10px}
    .asm-ds-coll{cursor:pointer;user-select:none;display:flex;align-items:center;gap:5px}
    .asm-ds-coll:hover{color:var(--primary,#2563eb)}
    .asm-ds-legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:11px;line-height:1.4;flex:0 0 auto}
    .asm-ds-legend:empty{display:none}
    .asm-ds-opts{display:flex;justify-content:center;gap:16px;font-size:12px;flex:0 0 auto}
    /* All properties' key floats in the plot's top-right corner (the colour legend's mirror), so switching it on or off
       never changes the plot's size (25 Oct: the plot jumped when it was a row under the plot). */
    .asm-ds-propkey{position:absolute;top:8px;right:8px;z-index:3;max-width:45%;display:flex;flex-direction:column;gap:2px;padding:6px 8px;font-size:11px;line-height:1.35;background:var(--dk-surface,rgba(255,255,255,0.92));border:1px solid var(--dk-line,rgba(148,163,184,0.35));border-radius:6px}
    .asm-ds-propkey:empty{display:none}
    .asm-ds-propkey span.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;vertical-align:-1px}
    .asm-ds-opts label{display:inline-flex;align-items:center;gap:6px;cursor:pointer;white-space:nowrap}
    .asm-ds-opts input{width:auto;margin:0}
    .asm-ds-pcmap .asm-toggle{display:flex;flex-direction:column;align-items:center;line-height:1.15;padding-top:3px;padding-bottom:3px}
    .asm-ds-pcmap .asm-toggle small{font-size:9.5px;font-weight:500;opacity:0.7}
    .asm-ds-pro-teaser{display:inline-flex;align-items:center;gap:5px;border:0;background:none;padding:0;font:inherit;color:inherit;opacity:0.75;cursor:pointer}
    .asm-ds-pro-teaser:hover{opacity:1}
    .asm-ds-legend span.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;vertical-align:-1px}
    .asm-ds-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;text-align:center;gap:8px;opacity:0.85}
    .asm-ds-empty-title{font-size:15px;font-weight:600}
    .asm-ds-empty-body{font-size:12px;max-width:360px;opacity:0.75;line-height:1.5}
  `;
  document.head.appendChild(s);
}

// --- scope + component selection --------------------------------------------

// Projects worth mapping: a design space only means something within a coherent
// family, and needs a few points to be a space at all → require ≥3 formulas.
function _asmDsProjects() {
  const counts = new Map();
  (db.formulations || []).forEach(f => {
    if (!f.projectId) return;
    counts.set(f.projectId, (counts.get(f.projectId) || 0) + 1);
  });
  const out = [];
  (db.projects || []).forEach(p => {
    const n = counts.get(p.id) || 0;
    if (n >= 3) out.push({ id: p.id, name: p.name || p.id, n });
  });
  out.sort((a, b) => b.n - a.n);
  return out;
}

// Projects that have formulas but not yet the ≥3 a map needs. Surfaced in the
// selector (disabled) so the gap is explained rather than the project silently
// vanishing — the same "say why it's absent" treatment as the ANOVA table.
function _asmDsNearProjects() {
  const counts = new Map();
  (db.formulations || []).forEach(f => {
    if (!f.projectId) return;
    counts.set(f.projectId, (counts.get(f.projectId) || 0) + 1);
  });
  const out = [];
  (db.projects || []).forEach(p => {
    const n = counts.get(p.id) || 0;
    if (n >= 1 && n < 3) out.push({ id: p.id, name: p.name || p.id, n });
  });
  out.sort((a, b) => b.n - a.n);
  return out;
}

// ---- Scope: a project, or whatever the DOE Matrix is showing ----------------
// The map used to be one project at a time. "DOE Matrix selection" maps the
// formulas behind the matrix's current rows instead — its filter, "Keep only
// these", "Send to DOE" — so any mix works, across projects. Every helper below
// takes a SCOPE ID: a project id, or this token for the matrix scope.
const _ASM_DS_MATRIX = '__matrix__';
function _asmDsIsMatrix(sid) { return sid === _ASM_DS_MATRIX; }
function _asmDsMatrixFormulas() {
  const rows = (typeof _asmState !== 'undefined' && _asmState && Array.isArray(_asmState.rows)) ? _asmState.rows : [];
  const seen = new Map();
  rows.forEach(r => (r._formulas || []).forEach(f => { if (f && f.id && !seen.has(f.id)) seen.set(f.id, f); }));
  return [...seen.values()];
}
// ---- Scope: a pasted table (36m, Jun 11 Dec) --------------------------------
// A pasted DOE has no TTLab formulas, but its rows are recipes: each row is a point, each Input column given as an
// AMOUNT (g, kg, mg, lb, oz, or %) is an ingredient, read as wt% of that row's amounts, and each Output column is a
// property to color by. Inputs in other units (°C, min, rpm) are process settings: not on a composition map, named in
// the caption. Headers with no unit at all are read as amounts in one unit. Rows become plain objects that carry
// _pasteRow / _pasteMap; _asmIngredientMap and _asmFormulaValueForCol answer for them from the pasted cells, so the
// map, PCA, gap and insights run unchanged. No project, spec, date, cost, or DOE-generator hand-off for these rows.
const _ASM_DS_PASTE = '__paste__';
function _asmDsIsPaste(sid) { return sid === _ASM_DS_PASTE; }
function _asmDsPasteActive() { return typeof asmInit === 'function' && asmInit().rowGrain === 'paste'; }
const _ASM_DS_MASS = { g: 1, kg: 1000, mg: 0.001, lb: 453.59237, lbs: 453.59237, oz: 28.349523125 };
function _asmDsUnitOf(label) {
  const m = String(label || '').match(/[(\[]\s*([^()\[\]]+?)\s*[)\]]\s*$/);
  return m ? m[1].trim().toLowerCase().replace(/\s+/g, ' ') : '';
}
function _asmDsAmountBasis(u) {
  if (!u) return 'none';
  if (Object.prototype.hasOwnProperty.call(_ASM_DS_MASS, u)) return 'mass';
  if (/^(%|wt ?%|wt\. ?%|% ?w\/w|w\/w ?%|parts|pbw)$/.test(u)) return 'pct';
  return 'other';
}
function _asmDsBareName(label) { return String(label || '').replace(/\s*[(\[][^()\[\]]*[)\]]\s*$/, '').trim() || String(label || ''); }
let _asmDsPasteCache = null;
function _asmDsPasteInfo() {
  const rows = (typeof _asmState !== 'undefined' && _asmState && Array.isArray(_asmState.rows)) ? _asmState.rows : [];
  const cols = (typeof _asmPasteRecordsAndCols === 'function') ? (_asmPasteRecordsAndCols().paramCols || []) : [];
  const sig = cols.map(c => c.key + '=' + c.role).join('|');
  if (_asmDsPasteCache && _asmDsPasteCache.rows === rows && _asmDsPasteCache.sig === sig) return _asmDsPasteCache.info;
  const ins = cols.filter(c => c.role === 'input' && c.numericLike);
  const typed = ins.map(c => ({ c, u: _asmDsUnitOf(c.label), b: _asmDsAmountBasis(_asmDsUnitOf(c.label)) }));
  // Amounts: every input with a mass or % unit; with none labeled, every unitless input (one unit assumed). Mass and %
  // together can't share one total: the larger group is the map, the other is set aside and named.
  const mass = typed.filter(x => x.b === 'mass'), pct = typed.filter(x => x.b === 'pct'), none = typed.filter(x => x.b === 'none');
  let amounts, basis;
  if (mass.length || pct.length) { const useMass = mass.length >= pct.length; amounts = useMass ? mass : pct; basis = useMass ? 'mass' : 'pct'; }
  else { amounts = none; basis = 'unitless'; }
  const used = new Set(amounts.map(x => x.c.key));
  const inputs = amounts.map(x => ({ id: 'pc:' + x.c.label, name: _asmDsBareName(x.c.label), key: x.c.key, label: x.c.label, f: basis === 'mass' ? _ASM_DS_MASS[x.u] : 1 }));
  const setAside = typed.filter(x => !used.has(x.c.key)).map(x => x.c.label);
  const outputs = cols.filter(c => c.role === 'output' && c.numericLike).map(c => ({ key: c.key, label: c.label }));
  const metaCols = cols.filter(c => c.role === 'meta');
  const forms = rows.map((r, i) => {
    const cells = r._cells || {};
    const named = metaCols.map(c => String(cells[c.key] == null ? '' : cells[c.key]).trim()).find(Boolean);
    const label = named || ((r._meta && r._meta['meta:row']) || flMsg('ui.ds.row_label', { p0: i + 1 }, "Row {{p0}}"));
    const vals = inputs.map(x => { const v = parseFloat(cells[x.key]); return Number.isFinite(v) ? v * x.f : null; });
    const map = new Map();
    // A row missing an amount has no known composition: off the map, not placed with that ingredient at 0.
    if (vals.every(v => v != null)) {
      const tot = vals.reduce((a, b) => a + b, 0);
      if (tot > 0) inputs.forEach((x, k) => map.set(x.id, parseFloat((100 * vals[k] / tot).toFixed(6))));
    }
    return { id: r._rowId, uid: label, name: label, projectId: '', composition: [], _pasteRow: r, _pasteMap: map };
  });
  const info = { inputs, setAside, outputs, basis, forms };
  _asmDsPasteCache = { rows, sig, info };
  return info;
}
function _asmDsPasteInput(id) { return _asmDsPasteInfo().inputs.find(x => x.id === id) || null; }
// An axis component's name: a pasted amount column by its header, else the ingredient's name ('' when deleted).
function _asmDsIngName(id, strict) {
  if (String(id || '').startsWith('pc:')) { const x = _asmDsPasteInput(id); return x ? x.name : (strict ? '' : String(id).slice(3)); }
  const ing = (db.ingredients || []).find(i => i.id === id);
  return ing ? (ing.name || '') : (strict ? '' : String(id || ''));
}
// The DOE Matrix column behind a component: param:<header> for a pasted amount, ing:<id> for an ingredient.
function _asmDsCompColKey(id) { const x = String(id || '').startsWith('pc:') ? _asmDsPasteInput(id) : null; return x ? x.key : 'ing:' + id; }

function _asmDsScopeProjectIds(sid) {
  return [...new Set(_asmDsScopeFormulas(sid).map(f => f.projectId || ''))];
}
// Varying ingredients for a scope, most-varying first. A mixed scope ranks
// ingredients that at least half its formulas SHARE ahead of the rest: a map
// whose axes only a few formulas contain leaves everyone else off it.
function _asmDsCands(sid) {
  if (!sid || typeof _asmDoeGenFactorCandidates !== 'function') return [];
  if ((typeof _asmDsIsPaste === 'function' && _asmDsIsPaste(sid))) return _asmDsBySpread(_asmDoeGenFactorCandidates(_asmDsPasteInfo().forms, false));
  if (!_asmDsIsMatrix(sid)) return _asmDsBySpread(_asmDoeGenFactorCandidates(sid, false));
  const forms = _asmDsMatrixFormulas();
  const c = _asmDsBySpread(_asmDoeGenFactorCandidates(forms, false));
  const half = forms.length / 2;
  return c.filter(x => x.obs && x.obs.n >= half).concat(c.filter(x => !(x.obs && x.obs.n >= half)));
}
// A map's axes are the big movers in wt% (dogfood 15 Dec): the DOE ranker's relative spread put HEC (0.2–1.0 wt%) and
// a dispersant (0.3–1.4) on the corners of 61 paint runs, over water (9–50), binder and TiO2. Same rule as By role.
function _asmDsBySpread(c) { return (c || []).slice().sort((a, b) => (b.spread || 0) - (a.spread || 0)); }

// Which scope the viewer is on: the matrix when chosen (and it holds ≥3
// formulas), else the user's project pick if still valid, else the DOE
// generator's project if set, else the most-populated one.
// The scope shown: the one picked, else Project, or the DOE Matrix when no project has the 3 formulas a map needs and the
// matrix does (dogfood 25 Dec: six runs with no project opened on "Nothing to map yet").
function _asmDsScopeNow(A) {
  if (A.dsScope === 'matrix' || A.dsScope === 'project') return A.dsScope;
  return !_asmDsProjects().length && _asmDsMatrixFormulas().length >= 3 ? 'matrix' : 'project';
}
function _asmDsActiveProjectId() {
  const A = _asmAnalyze;
  if ((typeof _asmDsPasteActive === 'function' && _asmDsPasteActive())) return _asmDsPasteInfo().forms.length >= 3 ? _ASM_DS_PASTE : null;
  if (_asmDsScopeNow(A) === 'matrix' && _asmDsMatrixFormulas().length >= 3) return _ASM_DS_MATRIX;
  const projs = _asmDsProjects();
  if (!projs.length) return null;
  if (A.dsProjectId && projs.some(p => p.id === A.dsProjectId)) return A.dsProjectId;
  if (typeof _asmDoeGen !== 'undefined' && _asmDoeGen.projectId &&
      projs.some(p => p.id === _asmDoeGen.projectId)) return _asmDoeGen.projectId;
  return projs[0].id;
}

function _asmDsScopeFormulas(projectId) {
  // A formula whose composition can't be weighed (mL with no density, a piece with no weight per piece) has no point:
  // left out, not plotted at 0% on every axis (3 Dec). _asmDsUnweighed says how many.
  return _asmDsScopeAll(projectId).filter(f => !_asmDsCantWeigh(f));
}
function _asmDsScopeAll(projectId) {
  if (_asmDsIsMatrix(projectId)) return _asmDsMatrixFormulas();
  if ((typeof _asmDsIsPaste === 'function' && _asmDsIsPaste(projectId))) return _asmDsPasteInfo().forms;
  return (db.formulations || []).filter(f => f.projectId === projectId);
}
function _asmDsCantWeigh(f) {
  if (!f || typeof _asmIngredientMap !== 'function') return false;
  const rows = (f.composition || []).filter(c => c && (c.ingredientId || c.formulationId));
  return rows.length > 0 && _asmIngredientMap(f).size === 0;
}
function _asmDsUnweighed(projectId) { return projectId ? _asmDsScopeAll(projectId).filter(_asmDsCantWeigh) : []; }

// Pick the axes: the most-varying ingredients in the project (reusing the DOE
// factor ranker). 3 → ternary of relative proportions; exactly 2 → a scatter of
// absolute %; fewer → nothing to map.
// ---- By role: pseudo-components ---------------------------------------------
// A formulator's way to see many ingredients at once: add each formula's
// ingredients up by their PRIMARY Function (the first of "Pigment|Opacifier"),
// so the ternary becomes e.g. Solvent / Pigment / Binder. Ingredients with no
// Function are left out (the sidebar says how many).
function _asmDsRoleMap() {
  const m = new Map();
  (db.ingredients || []).forEach(i => { const r = i && i.function ? String(i.function).split('|')[0].trim() : ''; if (r) m.set(i.id, r); });
  return m;
}
function _asmDsRoleTotals(f, roleMap) {
  const out = new Map();
  const m = (typeof _asmIngredientMap === 'function') ? _asmIngredientMap(f) : null;
  if (!m) return out;
  m.forEach((v, id) => { if (!Number.isFinite(v)) return; const r = roleMap.get(id); if (r) out.set(r, (out.get(r) || 0) + v); });
  return out;
}
// Roles that vary across the scope, ranked by ABSOLUTE spread (wt% moved).
// Unlike single ingredients (ranked by relative spread, where a 0.6→1.5%
// dispersant is a big mover), roles are about the big building blocks — a
// relative ranking picked Dispersant / Pigment / Defoamer on the paint demo
// instead of Pigment / Solvent / Film Former.
function _asmDsRoleCands(sid) {
  const roleMap = _asmDsRoleMap(), by = new Map();
  _asmDsScopeFormulas(sid).forEach(f => _asmDsRoleTotals(f, roleMap).forEach((v, r) => { if (!by.has(r)) by.set(r, []); by.get(r).push(v); }));
  const out = [];
  by.forEach((a, r) => {
    if (a.length < 2) return;
    const min = Math.min(...a), max = Math.max(...a), spread = max - min;
    if (spread <= 0.01) return;
    const mean = a.reduce((x, y) => x + y, 0) / a.length, rel = mean > 0 ? spread / mean : 0;
    out.push({ id: 'role:' + r, name: r, role: true, obs: { min, max, mean, n: a.length }, spread, rel, score: spread });
  });
  return out.sort((a, b) => b.score - a.score);
}
// An axis value for one formula: an ingredient's wt%, or a role's summed wt%.
function _asmDsCompVal(f, c) {
  if (c && c.role) {
    const m = (typeof _asmIngredientMap === 'function') ? _asmIngredientMap(f) : null;
    if (!m) return 0;
    const roleMap = _asmDsCompVal._rm || (_asmDsCompVal._rm = _asmDsRoleMap());
    let t = 0; m.forEach((v, id) => { if (Number.isFinite(v) && roleMap.get(id) === c.name) t += v; });
    return t;
  }
  const v = _asmFormulaValueForCol(f, 'ing:' + c.id);
  return (v == null || !Number.isFinite(v)) ? 0 : v;
}
function _asmDsByRole() { return _asmAnalyze.dsMode === 'role'; }
function _asmDsAxesKey(sid) { return _asmDsByRole() ? sid + '|role' : sid; }
function _asmDsAxisCands(sid) { return _asmDsByRole() ? _asmDsRoleCands(sid) : _asmDsCands(sid); }

function _asmDsPick(projectId) {
  if (!projectId) return { mode: 'none', comps: [], reason: 'no-project' };
  _asmDsCompVal._rm = null;   // role lookup is rebuilt per pick (Functions can change)
  const roles = _asmDsByRole() && _asmDsRoleCands(projectId).length >= 2;
  const cand = roles ? _asmDsRoleCands(projectId) : _asmDsCands(projectId);
  // A hand-picked triple (Axes section) wins while all three still vary here.
  const chosen = ((_asmAnalyze.dsAxesBy || {})[roles ? projectId + '|role' : projectId]) || null;
  if (Array.isArray(chosen) && chosen.length === 3 && cand.length >= 3) {
    const comps = chosen.map(id => cand.find(c => c.id === id)).filter(Boolean);
    if (comps.length === 3) return { mode: 'ternary', comps, custom: true, roles };
  }
  if (cand.length >= 3) return { mode: 'ternary', comps: cand.slice(0, 3), roles };
  if (cand.length === 2) return { mode: 'scatter', comps: cand.slice(0, 2), roles };
  return { mode: 'none', comps: cand, reason: 'too-few', roles };
}

// Measured properties available to colour by, within the scoped formulas.
// Type groups, A–Z within each, as every parameter picker (FL_PICKER_ORDER, 14 Nov).
function _asmDsColorColumns(forms) {
  if (forms.length && forms[0]._pasteRow) return _asmDsPasteInfo().outputs.map(o => ({ key: o.key, label: o.label }));
  const seen = new Map(), pairs = [];
  forms.forEach(f => {
    const samples = db.samples.filter(s => s.formulationId === f.id);
    const tests = db.testResults.filter(t => samples.some(s => s.id === t.sampleId));
    tests.forEach(t => (t.measurements || []).forEach(m => {
      if (!m.parameter) return;
      // A number by the shared rules (12v): a curve's representative, an
      // ordinal's rank; text never (raw parseFloat took "12 points" as 12).
      if (typeof flMeasNum === 'function' && !Number.isFinite(flMeasNum(m, { ordinal: 'rank' }).value)) return;
      pairs.push({ m, t });
      if (!seen.has(m.parameter)) seen.set(m.parameter, m.unit || '');
    }));
  });
  const order = (typeof flParamGroupsOf === 'function') ? flParamGroupsOf(pairs, FL_PICKER_ORDER).flatMap(g => g.params) : [];
  const oi = (p) => { const i = order.indexOf(String(p).trim()); return i < 0 ? 1e6 : i; };
  return [...seen.entries()].map(([param, unit]) => ({
    key: 'param:' + param,
    label: withUnit(param, unit),
    _o: oi(param),
  })).sort((a, b) => (a._o - b._o) || a.label.localeCompare(b.label));
}

// --- setters (re-render the workspace) --------------------------------------

// Home view = the FULL 0–100% triangle (the whole compositional space, occupied
// region shown in context). "Fit to data" (dsFitCluster) is the opt-in that
// zooms into the occupied cluster; reset returns to full.
function _asmDsResetView() { const A = _asmAnalyze; A.dsFitCluster = false; A.dsUz = 1; A.dsPanX = 0; A.dsPanY = 0; }
function _asmDsSetProject(v) { _asmDsResetView(); _asmAnalyze.dsProjectId = v || null; _asmRenderAnalyze(); }
function _asmDsSetColor(v)   { _asmAnalyze.dsColorKey = v || '';   _asmRenderAnalyze(); }
function _asmDsSetScope(v)   { _asmDsResetView(); _asmAnalyze.dsScope = v === 'matrix' ? 'matrix' : 'project'; _asmRenderAnalyze(); }
// Axis picker: put ingredient `id` in corner `slot`; if it already sits in
// another corner the two swap, so the three always stay distinct.
function _asmDsSetAxis(slot, id) {
  const A = _asmAnalyze, sid = _asmDsActiveProjectId();
  const pick = _asmDsPick(sid);
  if (pick.mode !== 'ternary' || !id) return;
  const cur = pick.comps.map(c => c.id);
  const other = cur.indexOf(id);
  if (other >= 0 && other !== slot) cur[other] = cur[slot];
  cur[slot] = id;
  A.dsAxesBy = Object.assign({}, A.dsAxesBy || {}, { [_asmDsAxesKey(sid)]: cur });
  _asmDsResetView(); _asmRenderAnalyze();
}
function _asmDsAxesAuto() {
  const A = _asmAnalyze, sid = _asmDsActiveProjectId();
  if (A.dsAxesBy) { const n = Object.assign({}, A.dsAxesBy); delete n[_asmDsAxesKey(sid)]; A.dsAxesBy = n; }
  _asmDsResetView(); _asmRenderAnalyze();
}

// Colour by project (a mixed scope): one categorical colour per project.
const _ASM_DS_PROJ_KEY = '__project__';
const _ASM_DS_SPEC_KEY = '__spec__';   // latest reading per parameter vs its spec
const _ASM_DS_DATE_KEY = '__date__';   // when the formula was created
function _asmDsColorLabel(key) {
  return key === _ASM_DS_PROJ_KEY ? flMsg('ui.col.project', null, "Project") : key === _ASM_DS_SPEC_KEY ? flMsg('ui.ds.spec_pass_fail', null, "Spec pass/fail")
    : key === _ASM_DS_DATE_KEY ? flMsg('ui.ds.date_created', null, "Date created")
    : String(key || '').startsWith('ing:') ? (((typeof _asmDsIngName === 'function' ? _asmDsIngName(String(key).slice(4), true) : (((db.ingredients || []).find(i => i.id === String(key).slice(4)) || {}).name)) || flMsg('ui.col.ingredient', null, "Ingredient")) + ' (wt%)')
    : String(key || '').slice(6);
}
// A formula's spec verdict from its LATEST reading of each parameter (a fixed
// failure doesn't haunt it): any fail → fail; else any pass → pass; else none.
function _asmDsSpecStatus(f) {
  const sids = new Set((db.samples || []).filter(x => x.formulationId === f.id).map(x => x.id));
  const _all = (db.testResults || []).filter(t => sids.has(t.sampleId));
  const tests = ((typeof flRecipeGroups === 'function') ? ((flRecipeGroups(f, _all).find(g => g.current) || {}).tests || []).slice() : _all)
    .sort(flNewestTest);
  const seen = new Set(); let pass = 0, fail = 0;
  if (typeof _resolveSpec !== 'function' || typeof _evalPassFail !== 'function') return 'none';
  tests.forEach(t => (t.measurements || []).forEach(m => {
    const k = m.parameterId || m.parameter; if (!k || seen.has(k)) return;
    if (!_resolveSpec(m, t.templateId).spec) return;
    seen.add(k);
    const pf = _evalPassFail(m, t.templateId);
    if (pf === 'fail') fail++; else if (pf === 'pass') pass++;
  }));
  return fail ? 'fail' : pass ? 'pass' : 'none';
}
// Categorical colourings (project, spec) share one shape: `of(f)` → category,
// `color` Map category → colour, `label(cat)` → legend text.
function _asmDsCatColoring(key, forms, cb) {
  if (key === _ASM_DS_PROJ_KEY) { const m = _asmDsProjColorMap(forms, cb); return { of: f => f.projectId || '', color: m, label: _asmDsProjName }; }
  if (key === _ASM_DS_SPEC_KEY) {
    const cache = new Map();
    const color = new Map([['pass', cb ? '#009e73' : '#16a34a'], ['fail', cb ? '#d55e00' : '#dc2626'], ['none', '#94a3b8']]);
    return { of: f => { if (!cache.has(f.id)) cache.set(f.id, _asmDsSpecStatus(f)); return cache.get(f.id); }, color,
             label: c => c === 'pass' ? flMsg('ui.ds.all_in_spec', null, "All in spec") : c === 'fail' ? flMsg('ui.ds.out_of_spec', null, "Something out of spec") : flMsg('ui.ds.no_spec', null, "No spec / untested") };
  }
  return null;
}
// A continuous colour value: a measured property, or the creation date.
function _asmDsNumVal(f, key) {
  if (key === _ASM_DS_DATE_KEY) { const t = Date.parse(f.createdAt || ''); return Number.isFinite(t) ? t : null; }
  const v = _asmFormulaValueForCol(f, key);
  return (v != null && Number.isFinite(v)) ? v : null;
}
function _asmDsFmtVal(key, v) {
  if (key === _ASM_DS_DATE_KEY) return flLocalDay(new Date(v));
  // A ranked scale's value is a place on its scale: show the grade (13r).
  if (String(key).startsWith('param:') && !(typeof _asmDsPasteActive === 'function' && _asmDsPasteActive())) {
    const param = String(key).slice(6);
    let scale = null;
    for (const t of (db.testResults || [])) { const m = (t.measurements || []).find(x => x && x.parameter === param && x.type === 'ordinal' && Array.isArray(x.scale) && x.scale.length); if (m) { scale = m.scale; break; } }
    if (scale) { const g = scale[Math.round(v) - 1]; if (g != null) return String(g); }
  }
  return Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2).replace(/\.?0+$/, '');
}
function _asmDsProjColorMap(forms, cb) {
  const pal = cb ? ['#0072b2', '#e69f00', '#009e73', '#d55e00', '#cc79a7', '#56b4e9', '#f0e442', '#555555']
                 : ['#2563eb', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#14b8a6', '#ec4899', '#64748b'];
  const m = new Map();
  [...new Set(forms.map(f => f.projectId || ''))].forEach((id, i) => m.set(id, pal[i % pal.length]));
  return m;
}
function _asmDsProjName(id) { return id ? (((db.projects || []).find(p => p.id === id) || {}).name || id) : flMsg('ui.fg.group_no_project', null, "(no project)"); }
// Project legend: an HTML strip UNDER the map (it wraps, so full project names
// never crop, and it can't cover dots the way a canvas panel did). Colours are
// assigned over the whole scope, stable as axes change; the strip lists only
// projects that actually have a dot on this map. Cleared by every other draw.
function _asmDsCatLegend(cat, present) {
  const el = document.getElementById('asm-ds-legend');
  if (!el) return;
  const entries = [...cat.color.entries()].filter(([id]) => !present || present.has(id));
  el.innerHTML = entries.map(([id, col]) => `<span><span class="dot" style="background:${col}"></span>${esc(cat.label(id))}</span>`).join('');
  _asmDsLegendSet = true;
}

// The plot button is context-aware: if the view has been changed at all (full
// mode, or a wheel-zoom / pan), it RESETS to a clean auto-fit; otherwise it snaps
// to the full 0–100% triangle for context.
function _asmDsViewDirty() { const A = _asmAnalyze; return !!(A.dsFitCluster || (A.dsUz && A.dsUz !== 1) || A.dsPanX || A.dsPanY); }
function _asmDsZoomBtn() {
  if (_asmDsViewDirty()) _asmDsResetView(); else _asmAnalyze.dsFitCluster = true;
  _asmRenderAnalyze();
}

// Mouse-wheel zoom, anchored on the cursor so the point under it stays put.
function _asmDsWheel(ev) {
  if (!_asmDsZoomable) return;
  ev.preventDefault();
  const A = _asmAnalyze, cv = document.getElementById('asm-ds-canvas'); if (!cv) return;
  const rect = cv.getBoundingClientRect();
  const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
  const cx0 = cv.clientWidth / 2, cy0 = cv.clientHeight / 2;
  const uz = A.dsUz || 1, px = A.dsPanX || 0, py = A.dsPanY || 0;
  const nuz = Math.max(0.4, Math.min(24, uz * (ev.deltaY < 0 ? 1.12 : 1 / 1.12)));
  A.dsPanX = mx - cx0 - (mx - cx0 - px) * (nuz / uz);
  A.dsPanY = my - cy0 - (my - cy0 - py) * (nuz / uz);
  A.dsUz = nuz;
  _asmDrawDesignSpace();
  const btn = document.querySelector('.asm-ds-zoombtn'); if (btn) btn.textContent = flMsg('ui.ds.reset_view', null, "⤢ Reset view");
}

function _asmDsDown(ev) {
  if (!_asmDsZoomable) return;
  _asmDsDrag = { sx: ev.clientX, sy: ev.clientY, px: _asmAnalyze.dsPanX || 0, py: _asmAnalyze.dsPanY || 0 };
  _asmDsMoved = false;
}
function _asmDsUp() { _asmDsDrag = null; }

// --- HTML: sidebar + main ----------------------------------------------------

// Collapsible sidebar section (What the axes mean · Insights · About). State is
// per session on _asmAnalyze, like the rest of the Design Space settings.
function _asmDsSection(id, title, body) {
  const open = !((_asmAnalyze.dsCollapsed || {})[id]);
  return `<div class="asm-side-section">
      <div class="asm-side-title asm-ds-coll" role="button" tabindex="0" aria-expanded="${open}"
           onclick="_asmDsToggleSection('${id}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();_asmDsToggleSection('${id}')}"><span class="fl-tri ${open ? 'fl-tri-down' : 'fl-tri-right'}" aria-hidden="true"></span> ${title}</div>
      ${open ? body : ''}
    </div>`;
}
function _asmDsToggleSection(id) {
  const A = _asmAnalyze;
  A.dsCollapsed = Object.assign({}, A.dsCollapsed || {}, { [id]: !((A.dsCollapsed || {})[id]) });
  _asmRenderAnalyze();
}

// ---- Insights card -----------------------------------------------------------
// What the map says, in words: how spread the formulas are on each axis, where
// the untested gap sits in real ingredient levels, and — when coloured by a
// measured property — the best and worst formula plus the ingredient whose
// level tracks it most strongly (Spearman over the scope; a lead, not a cause).
// The Insights numbers, as plain data — shared by the sidebar card and the AI
// summary (assembler-plots.js _asmAnalysisAiSummary), so both say the same thing.
function _asmDsInsightsData(pid) {
  const A = _asmAnalyze;
  const pick = pid ? _asmDsResolve(pid) : null;
  if (!pick || pick.mode === 'none' || pick.mode === 'pca') return null;
  const forms = _asmDsScopeFormulas(pid);
  const on = forms.filter(f => pick.comps.some(c => _asmDsCompVal(f, c) > 0));
  if (!on.length) return null;
  // Spread on each axis, as the map shows it (share of the three for a ternary).
  const shares = on.map(f => { const v = pick.comps.map(c => _asmDsCompVal(f, c)); const t = v.reduce((a, b) => a + b, 0) || 1; return pick.mode === 'ternary' ? v.map(x => 100 * x / t) : v; });
  const out = {
    pick, forms, on, shareOfThree: pick.mode === 'ternary',
    // With the recipe's own wt% beside a share (dogfood 15 Dec: "Calcium Carbonate 72–96%" read as the recipe amount;
    // it was 4–24 wt%).
    spread: pick.comps.map((c, i) => { const vs = shares.map(r => r[i]), ws = on.map(f => _asmDsCompVal(f, c));
      return { name: c.name, min: Math.min(...vs), max: Math.max(...vs), wtMin: Math.min(...ws), wtMax: Math.max(...ws) }; }),
    gap: null, property: null,
  };
  if (!pick.roles) {
    const gap = _asmDsComputeGap(pick, forms);
    if (gap && gap.factors && gap.factors.length) {
      const nm = (id) => typeof _asmDsIngName === 'function' ? _asmDsIngName(id) : (((db.ingredients || []).find(i => i.id === id) || {}).name || id);
      out.gap = { interior: !!gap.interior, factors: gap.factors.map(g => ({ id: g.id, name: nm(g.id), low: g.low, high: g.high })) };
    }
  }
  const key = A.dsColorKey;
  if (key && key.startsWith('param:')) {
    const vals = on.map(f => ({ f, v: _asmDsNumVal(f, key) })).filter(x => x.v != null);
    if (vals.length >= 2) {
      const hi = vals.reduce((a, b) => b.v > a.v ? b : a), lo = vals.reduce((a, b) => b.v < a.v ? b : a);
      const prop = { key, label: _asmDsColorLabel(key), n: vals.length, hi, lo, tracks: null };
      if (vals.length >= 4 && typeof _statSpearman === 'function') {
        let best = null;
        _asmDsCands(pid).forEach(c => {
          const xs = vals.map(x => _asmDsCompVal(x.f, c));
          if (new Set(xs).size < 2) return;
          const r = _statSpearman(xs, vals.map(x => x.v));
          if (r && Number.isFinite(r.r) && (!best || Math.abs(r.r) > Math.abs(best.r.r))) best = { c, r };
        });
        if (best && Math.abs(best.r.r) >= 0.3) prop.tracks = { name: best.c.name, rho: best.r.r };
      }
      out.property = prop;
    }
  }
  return out;
}
function _asmDsInsightsHtml(pid) {
  const A = _asmAnalyze;
  const d = _asmDsInsightsData(pid);
  if (!d) return '';
  const fmtP = (v) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1)).replace(/\.0$/, '');
  const ax = _asmDsAxisColors(!!A.darkPlot, !!A.colorBlindMode);
  const lines = [];
  if (d.on.length < d.forms.length) lines.push(`<div>${flMsg('ui.ds.on_map_count', { p0: `<strong>${d.on.length}</strong>`, p1: d.forms.length, p2: (typeof _asmDsIsPaste === 'function' && _asmDsIsPaste(pid)) ? flMsg('ui.pt.calc_row_many', null, "rows") : flMsg('ui.find.noun_formulas', null, "formulas") }, "{{p0}} of {{p1}} {{p2}} on the map")}</div>`);   // all on it: nothing to say
  lines.push(`<div style="margin-top:4px">${d.shareOfThree ? `<div style="opacity:0.7;margin-bottom:2px">${flMsg('ui.ds.share_of_three', null, "Share of these three (wt% of the recipe)")}</div>` : ''}${d.spread.map((sp, i) => `<div style="display:flex;gap:5px"><span style="color:${ax[i] || 'inherit'};font-weight:700">●</span><span style="overflow-wrap:anywhere">${esc(sp.name)} ${fmtP(sp.min)}–${fmtP(sp.max)}%${d.shareOfThree && Number.isFinite(sp.wtMin) ? ` <span style="opacity:0.7">(${fmtP(sp.wtMin)}–${fmtP(sp.wtMax)} wt%)</span>` : ''}</span></div>`).join('')}</div>`);
  if (d.gap) lines.push(`<div style="margin-top:6px" data-tip="${d.gap.interior ? flMsg('ui.ds.gap_tip_interior', null, "The emptiest untested spot inside what has been tried, in wt%.") : flMsg('ui.ds.gap_tip_frontier', null, "The emptiest untested spot, at the edge of what has been tried, in wt%.")}"><strong style="color:#a21caf">${d.gap.interior ? flMsg('ui.ds.gap_interior', null, "Interior gap") : flMsg('ui.ds.gap_frontier', null, "Frontier gap")}</strong> (wt%)${d.gap.factors.map(g => `<div style="overflow-wrap:anywhere">· ${esc(g.name)} ${fmtP(g.low)}–${fmtP(g.high)}%</div>`).join('')}</div>`);
  const p = d.property;
  if (p) {
    const link = (x) => x.f._pasteRow ? `<strong>${esc(x.f.name || flMsg('ui.ds.row', null, "Row"))}</strong>`
      : `<a style="color:var(--primary);cursor:pointer" onclick="_asmDsOpenFormula('${escJsAttr(x.f.id)}')">${esc(x.f.name || flMsg('ui.col.formula', null, "Formula"))}</a>`;
    lines.push(`<div style="margin-top:6px"><strong>${esc(p.label)}</strong><div style="overflow-wrap:anywhere">${flMsg('ui.ds.highest_pre', null, "Highest: ")}${link(p.hi)} (${esc(_asmDsFmtVal(p.key, p.hi.v))})</div><div style="overflow-wrap:anywhere">${flMsg('ui.ds.lowest_pre', null, "Lowest: ")}${link(p.lo)} (${esc(_asmDsFmtVal(p.key, p.lo.v))})</div></div>`);
    if (p.tracks) lines.push(`<div style="margin-top:4px;overflow-wrap:anywhere" data-tip="${flMsg('ui.ds.tracks_tip', { p0: esc(p.label), p1: p.tracks.rho >= 0 ? flMsg('ui.ds.rises', null, "rises") : flMsg('ui.ds.falls', null, "falls"), p2: p.n, p3: p.n < 8 ? flMsg('ui.ds.few_formulas', null, ", from few formulas") : '' }, "{{p0}} {{p1}} as it goes up (Spearman ρ over {{p2}} formulas; a correlation{{p3}}.")}">${flMsg('ui.ds.tracks_pre', null, "Tracks it most: ")}<strong>${esc(p.tracks.name)}</strong> (ρ ${p.tracks.rho >= 0 ? '+' : '−'}${Math.abs(p.tracks.rho).toFixed(2)})</div>`);
  } else if (!A.dsColorKey) {
    lines.push(`<div style="margin-top:6px;opacity:0.7">${flMsg('ui.ds.color_for_best', null, "Color by a property to see its best formula.")}</div>`);
  }
  return _asmDsSection('insights', flMsg('ui.rpt.insights', null, "Insights"), `<div style="font-size:11px;line-height:1.45">${lines.join('')}</div>`);
}
// Plain-text description of the map ON SCREEN for the AI assistant: scope, how
// the axes were chosen, what's coloured, and the Insights numbers.
function _asmDsAiSummary() {
  const A = _asmAnalyze, pid = _asmDsActiveProjectId();
  if (!pid) return flMsg('ui.ds.ai_nothing_mapped', null, "Design Space tab is open but nothing can be mapped yet (no scope with ≥3 formulas).");
  const pick = _asmDsResolve(pid), forms = _asmDsScopeFormulas(pid);
  const scope = (typeof _asmDsIsPaste === 'function' && _asmDsIsPaste(pid))
    ? `${flMsg('ui.ds.ai_scope_paste', { p0: forms.length, p1: _asmDsPasteInfo().setAside.length ? flMsg('ui.ds.ai_set_aside', { p0: _asmDsPasteInfo().setAside.join(', ') }, "; set aside: {{p0}}") : '' }, "a pasted table ({{p0}} rows; ingredients are its amount columns as wt% of each row{{p1}})")}`
    : _asmDsIsMatrix(pid)
    ? `${flMsg('ui.ds.ai_scope_matrix', { p0: forms.length, p1: _asmDsScopeProjectIds(pid).length }, "the DOE Matrix selection ({{p0}} formulas across {{p1}} project(s))")}`
    : `${flMsg('ui.ds.ai_scope_project', { p0: _asmDsProjName(pid), p1: forms.length }, "project \"{{p0}}\" ({{p1}} formulas)")}`;
  const parts = [`${flMsg('ui.ds.ai_map_for', { p0: scope }, "Design Space map on screen for {{p0}}.")}`];
  if (pick.mode === 'pca') parts.push(`${flMsg('ui.ds.ai_axes_pca', { p0: pick.ids.length, p1: pick.pca.ax[0], p2: Math.round(pick.pca.var1 * 100), p3: pick.pca.ax[1], p4: Math.round(pick.pca.var2 * 100) }, "Axes: PCA of all {{p0}} varying ingredients (PC{{p1}} {{p2}}%, PC{{p3}} {{p4}}% of variance).")}`);
  else if (pick.mode !== 'none') {
    const kind = pick.roles ? flMsg('ui.ds.ai_kind_roles_full', null, "roles (each = its ingredients summed by primary Function)") : flMsg('ui.ds.ai_kind_ingredients', null, "ingredients");
    parts.push(`${flMsg('ui.ds.ai_axes_desc', { p0: pick.mode === 'ternary' ? flMsg('ui.ds.ai_ternary_of', null, "ternary of") : flMsg('ui.ds.ai_scatter_of', null, "scatter of"), p1: pick.custom ? flMsg('ui.ds.ai_user_chosen', null, "user-chosen") : flMsg('ui.ds.ai_most_varying', null, "the most-varying"), p2: kind, p3: pick.comps.map(c => c.name).join(', '), p4: pick.mode === 'ternary' ? flMsg('ui.ds.ai_ternary_note', null, " Ternary percentages are each axis's SHARE OF THE THREE shown (sum to 100%), not wt% of the recipe.") : '' }, "Axes: {{p0}} {{p1}} {{p2}}: {{p3}}.{{p4}}")}`);
  }
  if (A.dsColorKey) parts.push(`${flMsg('ui.ds.ai_colored_by', { p0: _asmDsColorLabel(A.dsColorKey) }, "Dots are colored by {{p0}}.")}`);
  const d = _asmDsInsightsData(pid);
  if (d) {
    const f1 = (v) => Number(v.toFixed(1));
    parts.push(`${flMsg('ui.ds.ai_spread', { p0: d.on.length, p1: d.forms.length, p2: d.spread.map(sp => `${sp.name} ${f1(sp.min)}–${f1(sp.max)}%`).join('; ') }, "{{p0}} of {{p1}} formulas are on the map. Spread: {{p2}}.")}`);
    if (d.gap) parts.push(`${flMsg('ui.ds.ai_gap', { p0: d.gap.interior ? flMsg('ui.ds.ai_gap_interior_word', null, "interior") : flMsg('ui.ds.ai_gap_frontier_word', null, "frontier"), p1: d.gap.factors.map(g => `${g.name} ${g.low}–${g.high}%`).join('; ') }, "Biggest untested {{p0}} gap (wt%): {{p1}}.")}`);
    if (d.property) {
      const p = d.property;
      parts.push(`${flMsg('ui.ds.ai_prop_hl', { p0: p.label, p1: p.hi.f.name, p2: _asmDsFmtVal(p.key, p.hi.v), p3: p.lo.f.name, p4: _asmDsFmtVal(p.key, p.lo.v), p5: p.n }, "{{p0}}: highest \"{{p1}}\" ({{p2}}), lowest \"{{p3}}\" ({{p4}}), over {{p5}} formulas.")}`);
      if (p.tracks) parts.push(`${flMsg('ui.ds.ai_tracks', { p0: p.label, p1: p.tracks.name, p2: p.tracks.rho.toFixed(2) }, "Ingredient that tracks {{p0}} most: {{p1}} (Spearman ρ = {{p2}}) — a correlation, not proof of cause.")}`);
    }
  }
  if (pick.roles) parts.push(flMsg('ui.ds.ai_by_role', null, "By-role mode shows no gap and does not hand off to the DOE generator (roles are not DOE factors)."));
  parts.push(flMsg('ui.ds.ai_ground', null, "Ground any \"what should I try next\" answer in the gaps and insights above."));
  return parts.join(' ');
}
// The scope's formulas that actually get a dot on the current map.
function _asmDsOnMapFormulas(pid) {
  if (!pid) return [];
  const pick = _asmDsResolve(pid), forms = _asmDsScopeFormulas(pid);
  if (!pick || pick.mode === 'none') return [];
  if (pick.mode === 'pca') return pick.pca.rows.map(r => r.f);
  return forms.filter(f => pick.comps.some(c => _asmDsCompVal(f, c) > 0));
}
// Open a formula from the Insights card; Back returns to this map.
function _asmDsOpenFormula(fid) {
  if (String(fid || '').startsWith('paste:')) return;   // a pasted row has no record to open
  _asmAnalyze._reopenOnReturn = true;
  _asmAnalyze._dsFlashFid = fid;
  if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze();
  if (typeof navigate === 'function') navigate('formulation-detail', { id: fid, tab: 'composition' });
}

function _asmDesignSpaceSidebarHtml() {
  const A = _asmAnalyze;
  const projs = _asmDsProjects();
  const pid = _asmDsActiveProjectId();
  const forms = pid ? _asmDsScopeFormulas(pid) : [];
  const colorCols = _asmDsColorColumns(forms);
  const near = _asmDsNearProjects();
  const projOpts = projs.map(p =>
    `<option value="${esc(p.id)}"${p.id === pid ? ' selected' : ''}>${esc(p.name)} (${p.n})</option>`).join('');
  // Sub-threshold projects: shown but unselectable, with how many more they need.
  const nearOpts = near.length
    ? `<optgroup label="${flMsg('ui.ds.needs_3_optgroup', null, "Needs ≥3 formulas to map")}">` + near.map(p =>
        `<option disabled>${esc(p.name)} ${flMsg('ui.ds.of_3', { p0: p.n }, "{{p0}} of 3")}</option>`).join('') + `</optgroup>`
    : '';
  const multiProj = pid && _asmDsScopeProjectIds(pid).length > 1;
  const optSel = (k) => A.dsColorKey === k ? ' selected' : '';
  const colorOpts = `<option value="">${flMsg('ui.ds.none_neutral', null, "(none — neutral dots)")}</option>`
    + (multiProj ? `<option value="${_ASM_DS_PROJ_KEY}"${optSel(_ASM_DS_PROJ_KEY)}>${flMsg('ui.col.project', null, "Project")}</option>` : '')
    + `<option value="${_ASM_DS_SPEC_KEY}"${optSel(_ASM_DS_SPEC_KEY)}>${flMsg('ui.ds.spec_pass_fail', null, "Spec pass/fail")}</option>`
    + `<option value="${_ASM_DS_DATE_KEY}"${optSel(_ASM_DS_DATE_KEY)}>${flMsg('ui.ds.date_created', null, "Date created")}</option>`
    + (() => {
      // Only properties measured on formulas that are ON THE MAP read as
      // choices; the rest sit greyed at the bottom (a property no dot has
      // just paints every dot neutral). Count shown so "measured on 3 of 60"
      // is visible before picking it.
      if (!colorCols.length) return '';
      const onMap = _asmDsOnMapFormulas(pid);
      const withN = colorCols.map(c => ({ c, n: onMap.filter(f => _asmDsNumVal(f, c.key) != null).length }));
      const rel = withN.filter(x => x.n > 0 || x.c.key === A.dsColorKey), none = withN.filter(x => !(x.n > 0 || x.c.key === A.dsColorKey));
      const o = (x, dis) => `<option value="${esc(x.c.key)}"${x.c.key === (A.dsColorKey || '') ? ' selected' : ''}${dis ? ' disabled' : ''}>${esc(x.c.label)}${dis ? '' : ` · ${x.n}`}</option>`;
      return `<optgroup label="${flMsg('ui.ds.opts_measured_on_map', null, "Measured properties (formulas on the map)")}">${rel.map(x => o(x, false)).join('')}</optgroup>`
        + (none.length ? `<optgroup label="${flMsg('ui.ds.opts_not_measured', null, "Not measured on the formulas shown")}">${none.map(x => o(x, true)).join('')}</optgroup>` : '');
    })()
    // The varying ingredients' own wt% (24 Oct): what a PCA arrow click colours by, and pickable here too.
    + (() => { const ings = pid ? _asmDsCands(pid) : []; return ings.length ? `<optgroup label="${flMsg('ui.ds.opts_ingredients_wt', null, "Ingredients (wt%)")}">${ings.map(c => `<option value="ing:${esc(c.id)}"${optSel('ing:' + c.id)}>${esc(c.name)}</option>`).join('')}</optgroup>` : ''; })();
  const inMatrix = _asmDsScopeNow(A) === 'matrix';
  const mForms = inMatrix ? _asmDsMatrixFormulas() : [];
  const matrixNote = !inMatrix ? '' : (mForms.length >= 3
    ? ''   // the count is in the caption above the map (24 Oct: said twice)
    : `<div style="font-size:11px;color:var(--warning,#b45309);margin-top:6px;line-height:1.45">${flMsg('ui.ds.matrix_too_few', { p0: mForms.length, p1: mForms.length === 1 ? flMsg('ui.ds.noun_formula_one', null, "formula") : flMsg('ui.ds.noun_formula_many', null, "formulas") }, "The DOE Matrix shows {{p0}} {{p1}}; a map needs 3. Showing a project:")}</div>`);
  const showProjPicker = !inMatrix || mForms.length < 3;
  if ((typeof _asmDsIsPaste === 'function' && _asmDsIsPaste(pid))) {   // a pasted table: one scope, its rows; outputs and amount columns to color by (36m)
    const P = _asmDsPasteInfo();
    const pOpts = `<option value="">${flMsg('ui.ds.none_neutral', null, "(none — neutral dots)")}</option>`
      + (P.outputs.length ? `<optgroup label="${flMsg('ui.ds.opts_outputs', null, "Outputs")}">${P.outputs.map(o => `<option value="${esc(o.key)}"${optSel(o.key)}>${esc(o.label)}</option>`).join('')}</optgroup>` : '')
      + (() => { const ings = _asmDsCands(pid); return ings.length ? `<optgroup label="${flMsg('ui.ds.opts_inputs_wt', null, "Inputs (wt%)")}">${ings.map(c => `<option value="ing:${esc(c.id)}"${optSel('ing:' + c.id)}>${esc(c.name)}</option>`).join('')}</optgroup>` : ''; })();
    const html = _asmDesignSpaceSidebarParts(A, pid);
    return `
    <div class="asm-side-section">
      <div class="asm-side-title">${flMsg('ui.ds.scope', null, "Scope")}</div>
      <div style="font-size:12px;line-height:1.45">${flMsg('ui.ds.pasted_rows', { p0: forms.length }, "Pasted table · {{p0}} rows")}</div>
    </div>
    <div class="asm-side-section">
      <div class="asm-side-title">${flMsg('ui.ds.color_by', null, "Color by")}</div>
      <select class="asm-toolbar-select" style="width:100%" onchange="_asmDsSetColor(this.value)" data-tip-cropped data-tip="${esc(A.dsColorKey ? _asmDsColorLabel(A.dsColorKey) : '')}">${pOpts}</select>
      ${P.outputs.length ? '' : `<div style="font-size:11px;opacity:0.7;margin-top:4px">${flMsg('ui.ds.mark_output', null, "Mark a column as Output to color by it.")}</div>`}
    </div>
    ${html}`;
  }
  return `
    <div class="asm-side-section">
      <div class="asm-side-title">${flMsg('ui.ds.scope', null, "Scope")}</div>
      <div class="asm-toggle-group">
        <button class="asm-toggle${inMatrix ? '' : ' on'}" onclick="_asmDsSetScope('project')">${flMsg('ui.col.project', null, "Project")}</button>
        <button class="asm-toggle${inMatrix ? ' on' : ''}" onclick="_asmDsSetScope('matrix')" data-tip="${flMsg('ui.ds.matrix_tip', null, "What the DOE Matrix is showing, across projects. Narrow it there with Filter by Formula or Keep only these.")}">${flMsg('ui.page.doe_matrix', null, "DOE Matrix")}</button>
      </div>
      ${matrixNote}
    </div>
    ${showProjPicker ? `<div class="asm-side-section">
      <div class="asm-side-title">${flMsg('ui.col.project', null, "Project")}</div>
      ${projs.length
        ? `<select class="asm-toolbar-select" style="width:100%" onchange="_asmDsSetProject(this.value)" data-tip-cropped data-tip="${esc((projs.find(p => p.id === pid) || {}).name || '')}">${projOpts}${nearOpts}</select>${near.length ? `<div style="font-size:11px;opacity:0.7;margin-top:4px">${near.length === 1 ? flMsg('ui.ds.more_proj_one', null, "1 more project has") : flMsg('ui.ds.more_proj_many', { p0: near.length }, "{{p0}} more projects have")} ${flMsg('ui.ds.more_proj_suf', { p0: 3 - near[0].n, p1: esc(near[0].name) }, "1–2 formulas — add {{p0}} more to <em>{{p1}}</em> to map it too.")}</div>` : ''}`
        : (near.length
            ? `<div style="font-size:12px;opacity:0.75;line-height:1.5">${flMsg('ui.ds.no_project_pre', null, "No project can be mapped yet. ")}<em>${esc(near[0].name)}</em> ${flMsg('ui.ds.no_project_suf', { p0: near[0].n, p1: near[0].n === 1 ? flMsg('ui.ds.noun_formula_one', null, "formula") : flMsg('ui.ds.noun_formula_many', null, "formulas"), p2: 3 - near[0].n }, "is closest with {{p0}} {{p1}} — a design space needs <strong>≥3</strong>, so add {{p2}} more to see it here.")}</div>`
            : `<div style="font-size:12px;opacity:0.7">${flMsg('ui.ds.no_project_3', null, "No project has ≥3 formulas yet — a design space needs at least three points to map.")}</div>`)}
    </div>` : ''}
    <div class="asm-side-section">
      <div class="asm-side-title">${flMsg('ui.ds.color_by', null, "Color by")}</div>
      <select class="asm-toolbar-select" style="width:100%" onchange="_asmDsSetColor(this.value)" data-tip-cropped data-tip="${esc(A.dsColorKey ? ((colorCols.find(c => c.key === A.dsColorKey) || {}).label || _asmDsColorLabel(A.dsColorKey)) : '')}">${colorOpts}</select>
      ${colorCols.length ? '' : `<div style="font-size:11px;opacity:0.7;margin-top:4px">${flMsg('ui.ds.no_numeric_results', null, "No numeric test results in this project yet.")}</div>`}
    </div>
    ${_asmDesignSpaceSidebarParts(A, pid)}
  `;
}

// The sidebar below Scope and Color by: Axes, what the PCA axes mean, Insights, About. Shared by TTLab scopes and a
// pasted table (36m).
function _asmDesignSpaceSidebarParts(A, pid) {
  return `
    ${(() => {
      const ingCands = pid ? _asmDsCands(pid) : [];
      const vary = ingCands.length;
      const roleCands = pid ? _asmDsRoleCands(pid) : [];
      const mode = A.dsMode === 'pca' ? 'pca' : A.dsMode === 'role' ? 'role' : 'auto';
      const cands = mode === 'role' && roleCands.length >= 2 ? roleCands : ingCands;
      const showRole = roleCands.length >= 2, showPca = vary >= 4;
      const toggle = (showRole || showPca) ? `<div class="asm-toggle-group">
          <button class="asm-toggle${mode === 'auto' ? ' on' : ''}" onclick="_asmDsSetMode('auto')" data-tip="${flMsg('ui.ds.tip_ternary_3', null, "3 ingredients on a ternary.")}">${flMsg('ui.col.ingredients', null, "Ingredients")}</button>
          ${showRole ? `<button class="asm-toggle${mode === 'role' ? ' on' : ''}" onclick="_asmDsSetMode('role')" data-tip="${flMsg('ui.ds.tip_by_role', null, "Ingredients summed by Function (Solvent, Binder…).")}">${flMsg('ui.ds.by_role', null, "By role")}</button>` : ''}
          ${showPca ? `<button class="asm-toggle${mode === 'pca' ? ' on' : ''}" onclick="_asmDsSetMode('pca')" data-tip="${flMsg('ui.ds.tip_pca_vary', { p0: vary }, "All {{p0}} varying ingredients on 2 axes.")}">PCA</button>` : ''}
        </div>` : '';
      // Ingredients in the scope with no Function can't join a role.
      let roleNote = '';
      if (mode === 'role') {
        const rm = _asmDsRoleMap(), used = new Set();
        _asmDsScopeFormulas(pid).forEach(f => { const m = (typeof _asmIngredientMap === 'function') ? _asmIngredientMap(f) : null; if (m) m.forEach((v, id) => { if (v > 0) used.add(id); }); });
        const noRole = [...used].filter(id => !rm.has(id)).length;
        roleNote = noRole ? `<div style="font-size:10.5px;opacity:0.7;margin-top:6px" data-tip="${flMsg('ui.ds.tip_set_function', null, "Set a Function on an ingredient to put it in a role.")}">${flMsg('ui.ds.no_function_left_out', { p0: noRole, p1: noRole === 1 ? flMsg('ui.ds.noun_ingredient_one', null, "ingredient") : flMsg('ui.ds.noun_ingredient_many', null, "ingredients") }, "{{p0}} {{p1}} without a Function, left out")}</div>` : '';
      }
      // Corner pickers: each in its axis colour, listing every ingredient that
      // varies in this scope (shared ones first). Picking one already on
      // another corner swaps them.
      const pick = pid ? _asmDsPick(pid) : null;
      let pickers = '';
      if (pick && pick.mode === 'ternary' && mode !== 'pca' && vary >= 3) {
        const ax = _asmDsAxisColors(!!A.darkPlot, !!A.colorBlindMode);
        const slots = [flMsg('ui.ds.slot_top', null, "Top"), flMsg('ui.ds.slot_bottom_left', null, "Bottom-left"), flMsg('ui.ds.slot_bottom_right', null, "Bottom-right")];
        pickers = slots.map((lbl, i) => `<label class="asm-side-label" style="margin-top:6px"><span style="color:${ax[i]};font-weight:700">● ${lbl}</span>
            <select onchange="_asmDsSetAxis(${i}, this.value)" data-tip-cropped data-tip="${esc(pick.comps[i].name)}">${cands.map(c => `<option value="${esc(c.id)}"${c.id === pick.comps[i].id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>`).join('')
          + (pick.custom
            ? `<a style="display:inline-block;font-size:11px;margin-top:6px;color:var(--primary);cursor:pointer" onclick="_asmDsAxesAuto()">${flMsg('ui.ds.auto_most_varying', null, "↺ Auto (most varying)")}</a>`
            : `<div style="font-size:10.5px;opacity:0.65;margin-top:6px" data-tip="${flMsg('ui.ds.tip_auto_3', { p0: pick.roles ? flMsg('ui.ds.ai_kind_roles', null, "roles") : flMsg('ui.ds.ai_kind_ingredients', null, "ingredients"), p1: !pick.roles && _asmDsIsMatrix(pid) ? flMsg('ui.ds.share_most', null, ", among the ingredients most formulas share") : '' }, "The 3 {{p0}} that vary most{{p1}}. Pick any corner to change it.")}">${flMsg('ui.ds.auto_3', null, "Auto: the 3 that vary most")}</div>`);
      }
      // Which two components the PCA map shows (24 Oct): PC3 can hold structure the first two miss.
      let pcPick = '';
      if (mode === 'pca' && pid) {
        const r = _asmDsResolve(pid), va = r && r.mode === 'pca' ? (r.pca.varAll || []) : [];
        if (va.length >= 3) {
          const cur = r.pca.ax.join(',');
          // Three fixed choices, flipped between to compare: a toggle row, each with its share (24 Oct: save a click).
          pcPick = `<label class="asm-side-label" style="margin-top:14px">${flMsg('ui.ds.map_label', null, "Map")}</label><div class="asm-toggle-group asm-ds-pcmap">${[[0, 1], [0, 2], [1, 2]].map(([a, b]) => `<button class="asm-toggle${`${a + 1},${b + 1}` === cur ? ' on' : ''}" onclick="_asmDsSetPcAxes('${a},${b}')" data-tip="${flMsg('ui.ds.tip_pc_pair', { p0: a + 1, p1: b + 1, p2: Math.round((va[a] + va[b]) * 100) }, "PC{{p0}} and PC{{p1}} on the map: {{p2}}% of the variation.")}">PC${a + 1}·${b + 1}<small>${Math.round((va[a] + va[b]) * 100)}%</small></button>`).join('')}</div>`;
        }
      }
      if (!toggle && !pickers) return '';
      return `<div class="asm-side-section">
        <div class="asm-side-title">${flMsg('ui.ds.axes', null, "Axes")}</div>
        ${toggle}${pcPick}${pickers}${roleNote}${(() => { const u = _asmDsUnweighed(pid); return u.length ? `<div class="asm-ds-unweighed" style="font-size:10.5px;opacity:0.7;margin-top:6px" data-tip="${flMsg('ui.ds.tip_unweighed', { p0: esc(u.slice(0, 8).map(f => f.uid || f.name).join(', ') + (u.length > 8 ? ', …' : '')) }, "{{p0}}: a row in mL with no density, or in pieces with no weight per piece. Set it on the ingredient to map them.")}">${flMsg('ui.ds.unweighed', { p0: u.length, p1: u.length === 1 ? flMsg('ui.ds.noun_formula_one', null, "formula") : flMsg('ui.ds.noun_formula_many', null, "formulas") }, "{{p0}} {{p1}} left out: can't be weighed")}</div>` : ''; })()}
      </div>`;
    })()}
    ${(() => {
      if (A.dsMode !== 'pca' || !pid) return '';
      const resolved = _asmDsResolve(pid);
      if (!resolved || resolved.mode !== 'pca') return '';
      const pca = resolved.pca;
      // Full ingredient names, one per line and free to wrap: they were cut at
      // 16 characters, which is exactly where "Water (DI) — ha…" stops saying which water.
      const line = (which, pct) => {
        const top = _asmDsTopLoadings(pca, which, 3);
        return `<div style="margin-bottom:6px" data-tip="${flMsg('ui.ds.tip_pc_loadings', { p0: pca.ax[which - 1] }, "The ingredients PC{{p0}} is built from most: + rises toward its positive end, − toward its negative end.")}"><strong>PC${pca.ax[which - 1]}</strong> <span style="opacity:0.6">${pct}%</span>${top.map(l => `<div style="display:flex;gap:5px;line-height:1.35;margin-top:2px;overflow-wrap:anywhere"><span style="flex:none;width:9px;font-weight:700;color:${l.w >= 0 ? 'var(--dk-green-fg, #16a34a)' : 'var(--dk-red-fg, #dc2626)'}">${l.w >= 0 ? '+' : '−'}</span><span>${esc(l.name)}</span></div>`).join('')}</div>`;
      };
      const varPct = Math.round((pca.var1 + pca.var2) * 100);
      const warn = varPct < 60 ? `<div style="font-size:10px;color:var(--warning,#b45309);margin-top:5px" data-tip="${flMsg('ui.ds.tip_pca_warn', null, "A rough overview: some structure may sit in the axes not shown.")}">${flMsg('ui.ds.pca_warn', { p0: varPct }, "⚠ The map shows {{p0}}% of the variation")}</div>` : '';
      // Scree: how much variance each axis holds (PC1·PC2 are plotted; the rest
      // show how much you're not seeing).
      const scree = (pca.varAll || []).map((v, i) => `<span style="white-space:nowrap;${pca.ax.includes(i + 1) ? 'font-weight:600' : 'opacity:0.6'};margin-right:6px">PC${i + 1} ${Math.round(v * 100)}%</span>`).join('');
      return _asmDsSection('axesmean', flMsg('ui.ds.axes_mean', null, "What the axes mean"), `
        <div style="font-size:11px;opacity:0.85;line-height:1.4">
          ${A.dsHideArrows ? line(1, Math.round(pca.var1 * 100)) + line(2, Math.round(pca.var2 * 100)) : ''}
          ${(pca.varAll && pca.varAll.length > 2) ? `<div style="font-size:10px;margin-top:5px" data-tip="${flMsg('ui.ds.tip_scree', { p0: pca.ax[0], p1: pca.ax[1] }, "How much of the variation each axis holds. The map shows PC{{p0}} and PC{{p1}}.")}">${scree}</div>` : ''}
          ${warn}
        </div>`);
    })()}
    ${pid ? _asmDsInsightsHtml(pid) : ''}
    ${_asmDsSection('about', flMsg('ui.ds.about', null, "About"), `<div style="font-size:11px;opacity:0.8;line-height:1.5">
        ${(typeof _asmDsIsPaste === 'function' && _asmDsIsPaste(pid)) ? flMsg('ui.ds.about_paste', null, "Each dot is one pasted row; its inputs are read as wt% of the row.") : flMsg('ui.ds.about_formula', null, "Each dot is one existing formula; click it to open.")}${flMsg('ui.ds.about_shaded', null, " Shaded: explored. Empty: untested.")}${A.dsMode === 'pca' ? '' : flMsg('ui.ds.about_corners', null, " Corners show each ingredient's share of the three.")}
      </div>`)}

  `;
}

// Arrived from Contour ("Where these formulas sit")? Offer the way back, with
// the pair it came from. Also shown on the empty states so you're never stuck.
// Formula Compare picks on the map: the rest fade to 30%, each pick gets a
// dark-blue ring and its name in a pill beside it (drawn last, on top).
function _asmDsFocusSet() {
  const ids = _asmAnalyze && _asmAnalyze.dsFocusIds;
  return Array.isArray(ids) && ids.length ? new Set(ids) : null;
}
function _asmDsDrawFocus(ctx, pts, dark) {
  const focus = _asmDsFocusSet();
  if (!focus) return;
  ctx.save();
  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  pts.filter(p => p.f && focus.has(p.f.id)).forEach(p => {
    ctx.beginPath(); ctx.arc(p.x, p.y, 8.5, 0, Math.PI * 2);
    ctx.strokeStyle = dark ? '#93c5fd' : '#1d4ed8'; ctx.lineWidth = 2.4; ctx.stroke();
    const name = String(p.f.name || p.f.uid || '');
    const t = name.length > 28 ? name.slice(0, 27) + '…' : name;
    const w = ctx.measureText(t).width + 10, h = 18;
    const W = ctx.canvas.width / (window.devicePixelRatio || 1);
    let x = p.x + 12; if (x + w > W - 4) x = p.x - 12 - w;
    const y = p.y - h / 2;
    ctx.fillStyle = dark ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.95)';
    ctx.strokeStyle = dark ? '#93c5fd' : '#1d4ed8'; ctx.lineWidth = 1;
    ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, 6); else ctx.rect(x, y, w, h); ctx.fill(); ctx.stroke();
    ctx.fillStyle = dark ? '#dbeafe' : '#1e3a8a'; ctx.fillText(t, x + 5, p.y + 0.5);
  });
  ctx.restore();
}

function _asmDsReturnNavHtml() {
  const ret = _asmAnalyze && _asmAnalyze.dsReturnTo;
  if (ret && ret.view === 'formula-compare') {
    const other = (ret.elsewhere || []).length;
    return `<div class="asm-scatter-nav asm-hm-screen-only" style="margin-bottom:0;flex:0 0 auto">
      <button class="btn btn-secondary btn-sm" onclick="asmCloseAnalyze()"><span class="fl-ar fl-ar-w" aria-hidden="true"></span> ${flMsg('ui.ds.back_compare', null, "Back to Formula Compare")}</button>
      <span class="asm-scatter-nav-crumb">${flMsg('ui.ds.highlighting', { p0: ret.n, p1: ret.n === 1 ? '' : 's' }, "Highlighting your <strong>{{p0}}</strong> pick{{p1}}")}${other ? ` · <span data-tip="${esc(ret.elsewhere.join('\n'))}">${flMsg('ui.ds.other_project_not_on_map', { p0: other }, "{{p0}} in another project, not on this map")}</span>` : ''}</span>
    </div>`;
  }
  if (!ret || ret.view !== 'contour') return '';
  return `<div class="asm-scatter-nav asm-hm-screen-only" style="margin-bottom:0;flex:0 0 auto">
      <button class="btn btn-secondary btn-sm" onclick="_asmDsBackToContour(event)" data-tip="${flMsg('ui.ds.back_contour_tip', null, "Restores your Design Space settings.")}\n\n${_ASM_SLOW_TIP}"><span class="fl-ar fl-ar-w" aria-hidden="true"></span> ${flMsg('ui.ds.back_contour', null, "Back to contour")}</button>
      <span class="asm-scatter-nav-crumb"><strong>X:</strong> ${esc(ret.xLabel || '')} &nbsp;·&nbsp; <strong>Y:</strong> ${esc(ret.yLabel || '')}</span>
    </div>`;
}

function _asmDesignSpaceMainHtml() {
  _asmDsEnsureStyle();
  const pid = _asmDsActiveProjectId();
  if (!pid) {
    return `<div class="asm-ds-wrap">${_asmDsReturnNavHtml()}<div class="asm-ds-empty">
      <div class="asm-ds-empty-title">${flMsg('ui.ds.empty_title', null, "Nothing to map yet")}</div>
      <div class="asm-ds-empty-body">${flMsg('ui.ds.empty_body', null, "A design space needs a project with at least 3 formulas. Assign formulas to a project, then come back.")}</div>
    </div></div>`;
  }
  const forms = _asmDsScopeFormulas(pid);
  const pick = _asmDsResolve(pid);
  if (pick.mode === 'none') {
    const n = pick.comps.length;
    return `<div class="asm-ds-wrap">${_asmDsReturnNavHtml()}<div class="asm-ds-empty">
      <div class="asm-ds-empty-title">${flMsg('ui.ds.low_var_title', null, "Not enough variation to map")}</div>
      <div class="asm-ds-empty-body">${flMsg('ui.ds.low_var_body', { p0: n, p1: n === 1 ? flMsg('ui.ds.noun_ingredient_one', null, "ingredient") : flMsg('ui.ds.noun_ingredient_many', null, "ingredients"), p2: forms.length }, "Only {{p0}} {{p1}} vary across this project's {{p2}} formulas. A space needs at least 2 ingredients that change from formula to formula.")}</div>
    </div></div>`;
  }
  const varyCount = (typeof _asmDoeGenFactorCandidates === 'function') ? _asmDsCands(pid).length : pick.comps.length;
  let title, caveat;
  if (pick.mode === 'pca') {
    const varPct = Math.round((pick.pca.var1 + pick.pca.var2) * 100);
    title = `Design space · ${flMsg('ui.ds.title_pca', { p0: pick.ids.length }, "PCA, all {{p0}} varying ingredients")}`;
    caveat = `<span data-tip="${flMsg('ui.ds.tip_pca_title', null, "Every varying ingredient, standardized and projected onto 2 principal components; each axis mixes ingredients.")}">${flMsg('ui.ds.pca_title_note', { p0: pick.pca.ax[0], p1: pick.pca.ax[1], p2: varPct }, "PC{{p0}} and PC{{p1}} hold {{p2}}% of the variation. Plotted by closeness & clusters.")}</span>`;
  } else {
    const names = pick.comps.map(c => c.name), shown = pick.comps.length;
    // Short in sight, the why in the tips (Jun, 24 Oct: less text).
    const projNote = varyCount > shown
      ? ` <span data-tip="${flMsg('ui.ds.tip_gap_lead', { p0: varyCount - shown }, "The other {{p0}} varying ingredients sit off these axes; PCA maps all of them.")}">${flMsg('ui.ds.gap_shown_lead', null, "Gap shown as a lead.")}</span>`
      : '';
    title = `Design space · ${names.join(' · ')}${pick.roles ? flMsg('ui.ds.by_role_paren', null, "(by role)") : ''}`;
    const which = pick.custom ? flMsg('ui.ds.n_chosen', { p0: shown }, "{{p0}} chosen") : flMsg('ui.ds.n_most_varying', { p0: shown }, "{{p0}} most-varying");
    const noun = pick.roles ? '<span data-tip="' + flMsg('ui.ds.tip_role_noun', null, "Each role is its ingredients summed by primary Function.") + '">' + flMsg('ui.ds.roles_lower', null, "roles") + '</span>' : flMsg('ui.ds.ingredients_lower', null, "ingredients");
    caveat = (pick.mode === 'ternary'
      ? `<span data-tip="${flMsg('ui.ds.tip_shares', null, "Each formula is scaled so these three add up to 100%; the other ingredients are set aside.")}">${flMsg('ui.ds.shares_of', { p0: which, p1: noun, p2: varyCount > shown && !pick.roles ? flMsg('ui.ds.of_count', { p0: varyCount }, "(of {{p0}})") : '' }, "Shares of the {{p0}} {{p1}}{{p2}}.")}</span>`
      : `${flMsg('ui.ds.levels_of', { p0: which, p1: noun, p2: varyCount > shown && !pick.roles ? flMsg('ui.ds.of_count', { p0: varyCount }, "(of {{p0}})") : '' }, "Levels (wt%) of the {{p0}} {{p1}}{{p2}}.")}`) + (pick.roles ? ` <span data-tip="${flMsg('ui.ds.tip_no_gap_role', null, "Roles aren’t DOE factors. Switch Axes to Ingredients to design the gap.")}">${flMsg('ui.ds.no_gap_role', null, "No gap marker by role.")}</span>` : projNote);
    // A formula containing none of the axes has no position here; say how many.
    const off = forms.filter(f => pick.comps.every(c => !(_asmDsCompVal(f, c) > 0))).length;
    if (off) caveat += ` ${flMsg('ui.ds.off_axes', { p0: off, p1: forms.length, p2: off === 1 ? flMsg('ui.ds.off_axes_one', null, " formula has") : flMsg('ui.ds.off_axes_many', null, " formulas have") }, "<strong>{{p0}} of {{p1}}</strong>{{p2}} none of these, not shown.")}`;
  }
  if ((typeof _asmDsIsPaste === 'function' && _asmDsIsPaste(pid))) {
    const P = _asmDsPasteInfo();
    caveat = `<span data-tip="${flMsg('ui.ds.tip_paste_scale', { p0: P.basis === 'pct' ? '%' : flMsg('ui.ds.amounts', null, "amounts") }, "Each row's {{p0}} scaled to wt% of the row.")}">${flMsg('ui.ds.pasted_table_rows', { p0: forms.length }, "Pasted table: {{p0}} rows.")}</span> ` + caveat
      + (P.setAside.length ? ` <span data-tip="${flMsg('ui.ds.tip_set_aside_inputs', null, "Inputs not given as amounts (g, kg, or %) are settings, not recipe parts.")}">${flMsg('ui.ds.not_on_map', { p0: esc(P.setAside.join(', ')) }, "Not on the map: {{p0}}.")}</span>` : '');
  } else if (_asmDsIsMatrix(pid)) {
    const k = _asmDsScopeProjectIds(pid).length;
    caveat = `${flMsg('ui.ds.matrix_caveat', { p0: forms.length, p1: flMsg('ui.ds.noun_formula_many', null, "formulas"), p2: k, p3: k === 1 ? flMsg('ui.ds.noun_project_one', null, "project") : flMsg('ui.ds.noun_project_many', null, "projects") }, "DOE Matrix: {{p0}} {{p1}}, {{p2}} {{p3}}. ")}` + caveat;
  }
  return `
    <div class="asm-ds-wrap">${_asmDsReturnNavHtml()}
      ${_asmViewTitleBarHtml('designspace', { subtitle: title.replace(/^Design space · /, '') })}
      <div class="asm-ds-caveat">${caveat}</div>
      <div class="asm-ds-canvas-box">
        ${pick.mode === 'ternary' ? `<button class="asm-ds-zoombtn" onclick="_asmDsZoomBtn()" data-tip="${flMsg('ui.ds.tip_zoom', null, "Scroll to zoom · drag to pan.")}">${_asmDsViewDirty() ? flMsg('ui.ds.reset_view', null, "⤢ Reset view") : flMsg('ui.ds.fit_to_data', null, "⤢ Fit to data")}</button>` : ''}
        <canvas id="asm-ds-canvas" style="width:100%;height:100%;display:block"
                onmousemove="_asmDsHover(event)" onmouseleave="_asmDsHoverEnd()" onclick="_asmDsClick(event)"
                onmousedown="_asmDsDown(event)" onmouseup="_asmDsUp()" onwheel="_asmDsWheel(event)"></canvas>
        <div id="asm-ds-tip" class="asm-ds-tip" style="display:none"></div>
        ${pick.mode === 'pca' ? '<div id="asm-ds-propkey" class="asm-ds-propkey"></div>' : ''}
      </div>
      <div id="asm-ds-legend" class="asm-ds-legend"></div>
      ${pick.mode === 'pca' ? `<div class="asm-ds-opts"><label><input type="checkbox"${_asmAnalyze.dsHideArrows ? '' : ' checked'} onchange="_asmDsSetArrows(this.checked)"> ${flMsg('ui.ds.ingredient_arrows', null, "Ingredient arrows")}</label>${_asmDsHasDrivers()
          ? `<label><input type="checkbox"${_asmAnalyze.dsAllProps ? ' checked' : ''} onchange="_asmDsSetAllProps(this.checked)"> ${flMsg('ui.ds.all_properties', null, "All properties")}</label>${_asmAnalyze.dsAllProps && !_asmAnalyze.dsHideArrows ? `<label><input type="checkbox"${_asmAnalyze.dsAllPropsIngNames ? ' checked' : ''} onchange="_asmDsSetAllPropsIngNames(this.checked)"> ${flMsg('ui.ds.ingredient_names', null, "Ingredient names")}</label>` : ''}`
          : `<button type="button" class="asm-ds-pro-teaser" onclick="proUpsell('doe.spaceDrivers')">${flMsg('ui.ds.all_properties', null, "All properties")} <span class="fl-pro" aria-hidden="true"></span></button>`}${_asmDsPropArrowOk(_asmAnalyze.dsColorKey) && !(_asmAnalyze.dsAllProps && _asmDsHasDrivers()) ? (_asmDsHasDrivers()
          ? `<label><input type="checkbox"${_asmAnalyze.dsHidePropArrow ? '' : ' checked'} onchange="_asmDsSetPropArrow(this.checked)"> ${flMsg('ui.ds.prop_arrow_suf', { p0: esc(_asmDsColorLabel(_asmAnalyze.dsColorKey)) }, "{{p0}} arrow")}</label>`
          : `<button type="button" class="asm-ds-pro-teaser" onclick="proUpsell('doe.spaceDrivers')">${flMsg('ui.ds.prop_arrow_suf', { p0: esc(_asmDsColorLabel(_asmAnalyze.dsColorKey)) }, "{{p0}} arrow")} <span class="fl-pro" aria-hidden="true"></span></button>`) : ''}${_asmAnalyze.dsColorKey === _ASM_DS_SPEC_KEY ? (_asmDsHasDrivers()
          ? `<label><input type="checkbox"${_asmAnalyze.dsHidePassZone ? '' : ' checked'} onchange="_asmDsSetPassZone(this.checked)"> ${flMsg('ui.ds.pass_zone', null, "Pass zone")}</label>`
          : `<button type="button" class="asm-ds-pro-teaser" onclick="proUpsell('doe.spaceDrivers')">${flMsg('ui.ds.pass_zone', null, "Pass zone")} <span class="fl-pro" aria-hidden="true"></span></button>`) : ''}</div>` : ''}
    </div>
  `;
}

// --- geometry helpers --------------------------------------------------------

// Andrew's monotone-chain convex hull. Input/return: [{x,y}] in canvas space.
function _asmDsHull(pts) {
  const P = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (P.length < 3) return P;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of P) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = P.length - 1; i >= 0; i--) {
    const p = P[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

// Ray-casting point-in-polygon (poly = ordered [{x,y}] hull vertices).
function _asmDsPointInPoly(x, y, poly) {
  if (!poly || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
  }
  return inside;
}

function _asmDsHexToRgb(h) {
  h = String(h).replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

// Sequential colour ramp for the property. CB-safe swaps to a blue→amber pair.
function _asmDsRamp(t, cbSafe) {
  t = Math.max(0, Math.min(1, isFinite(t) ? t : 0));
  const stops = (cbSafe ? ['#2563eb', '#f59e0b'] : ['#2563eb', '#10b981', '#f59e0b']).map(_asmDsHexToRgb);
  const seg = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(seg));
  const f = seg - i;
  const c = [0, 1, 2].map(k => Math.round(stops[i][k] + (stops[i + 1][k] - stops[i][k]) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

// --- gap finder --------------------------------------------------------------

// The emptiest reachable spot in the space, in ABSOLUTE per-ingredient space, +
// the DOE ranges that bracket it. Working per-axis on each ingredient's own
// observed range (NOT a normalised simplex) is essential: components can differ
// 10× in scale (a filler at 14% vs a dispersant at 0.9%), and a normalised gap
// would seed physically silly levels (5% dispersant). Each axis is scaled to its
// observed [min,max], we grid the unit cube expanded by a modest margin (a small
// step beyond the frontier), pick the point farthest from every formula, then map
// back and clamp to realistic bounds. Deterministic, so the drawn marker and the
// handoff ranges always agree.
function _asmDsComputeGap(pick, forms) {
  const comps = pick.comps;
  const K = comps.length;
  const pts = [];
  forms.forEach(f => {
    const comp = comps.map(c => _asmDsCompVal(f, c));
    if (comp.every(v => v === 0)) return;
    pts.push(comp);
  });
  if (pts.length < 4) return null;                 // too few points to trust a "gap"
  const mn = comps.map((_, k) => Math.min(...pts.map(p => p[k])));
  const mx = comps.map((_, k) => Math.max(...pts.map(p => p[k])));
  const span = comps.map((_, k) => Math.max(1e-6, mx[k] - mn[k]));
  const norm = pts.map(p => p.map((v, k) => (v - mn[k]) / span[k]));   // unit-cube coords
  const M = 0.05;                                   // only softens the box edge for the fallback pass
  const steps = 12, lo = -M, hiU = 1 + M;
  const g = (i) => lo + (hiU - lo) * i / steps;
  const grid = [];
  if (K === 3) { for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps; j++) for (let l = 0; l <= steps; l++) grid.push([g(i), g(j), g(l)]); }
  else { for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps; j++) grid.push([g(i), g(j)]); }
  const dist = (u) => { let dmin = Infinity; for (const n of norm) { let d = 0; for (let k = 0; k < K; k++) { const dd = n[k] - u[k]; d += dd * dd; } if (d < dmin) dmin = d; } return dmin; };
  // "Bracketed" = real formulas sit on BOTH sides of the candidate on every axis
  // — a genuine INTERIOR void the team skipped, not a frontier extrapolation.
  // Interior gaps are far more trustworthy in a low-dimensional projection (a
  // frontier gap in a 3-of-N-ingredient shadow is easily an artefact of the
  // projection). Prefer them; fall back to the plain farthest point only if the
  // cluster is so thin that nothing is bracketed.
  const bracketed = (u) => {
    for (let k = 0; k < K; k++) {
      let below = false, above = false;
      for (const n of norm) { if (n[k] < u[k] - 1e-9) below = true; else if (n[k] > u[k] + 1e-9) above = true; if (below && above) break; }
      if (!(below && above)) return false;
    }
    return true;
  };
  // ALSO require the gap inside the (shrunk) hull of the points as they're
  // DRAWN, so it can't sit outside the occupied cloud — same guarantee the PCA
  // gap gives. This matters most on the ternary when the recipe has MORE than 3
  // varying ingredients: it's then a 3-of-N projection, and a point that's
  // bracketed on each of the 3 shown axes can still normalise to a spot well
  // outside the visible cloud. Test in the same coordinates the plot uses —
  // barycentric (fractions summing to 1) for the ternary, raw unit-cube for the
  // 2-D scatter — both affine to screen space, so inside-ness carries over.
  const _shrunkHull = (poly2d) => {
    const hull = _asmDsHull(poly2d.map(p => ({ x: p[0], y: p[1] })));
    if (hull.length < 3) return null;
    let hcx = 0, hcy = 0; hull.forEach(p => { hcx += p.x; hcy += p.y; }); hcx /= hull.length; hcy /= hull.length;
    return hull.map(p => ({ x: hcx + (p.x - hcx) * 0.85, y: hcy + (p.y - hcy) * 0.85 }));
  };
  let insideHull = () => true;
  if (K === 2) {
    const sh = _shrunkHull(norm);
    if (sh) insideHull = (u) => _asmDsPointInPoly(u[0], u[1], sh);
  } else if (K === 3) {
    // Barycentric position (fractions of the 3 shown ingredients), matching the
    // ternary's nz() normalisation. Use the first two coords; the third is 1-a-b.
    const bary = (v) => { const s = v[0] + v[1] + v[2]; return s > 0 ? [v[0] / s, v[1] / s] : null; };
    const sh = _shrunkHull(pts.map(bary).filter(Boolean));
    if (sh) insideHull = (u) => {
      const b = bary(comps.map((_, k) => mn[k] + u[k] * span[k]));
      return b ? _asmDsPointInPoly(b[0], b[1], sh) : false;
    };
  }
  let best = null, bestD = -1, interior = false;
  for (const u of grid) { if (!bracketed(u) || !insideHull(u)) continue; const d = dist(u); if (d > bestD) { bestD = d; best = u; interior = true; } }
  if (!best) { for (const u of grid) { const d = dist(u); if (d > bestD) { bestD = d; best = u; } } }
  if (!best) return null;
  // Back to absolute, clamped to a realistic band around what's been used.
  const abs = comps.map((_, k) => {
    const t = mn[k] + best[k] * span[k];
    return Math.min(mx[k] + M * span[k], Math.max(Math.max(0, mn[k] - M * span[k]), t));
  });
  const factors = comps.map((c, k) => {
    const hw = Math.max(0.25, span[k] * 0.3);       // a real design width, not a point
    return { id: c.id, low: Math.max(0, +(abs[k] - hw).toFixed(3)), high: +(abs[k] + hw).toFixed(3), unit: '%' };
  });
  return { mode: pick.mode, abs, factors, interior };
}

// --- PCA "map everything" (all varying ingredients) --------------------------

// Standardised PCA to 2 components via power iteration (no libraries). Each
// ingredient is z-scored first so a 14% filler and a 0.9% dispersant get equal
// say — otherwise the largest-magnitude ingredient would dominate the axes.
// Deterministic (fixed seed), so the marker and the handoff always agree.
function _asmDsPCA(forms, ids, axes) {
  const n = ids.length; if (n < 2) return null;
  const rows = [];
  forms.forEach(f => { const v = ids.map(id => { const x = _asmFormulaValueForCol(f, 'ing:' + id); return (x == null || !Number.isFinite(x)) ? 0 : x; }); rows.push({ f, v }); });
  const m = rows.length; if (m < 3) return null;
  const mean = ids.map((_, j) => rows.reduce((s, r) => s + r.v[j], 0) / m);
  const std = ids.map((_, j) => { const mu = mean[j]; const varj = rows.reduce((s, r) => s + (r.v[j] - mu) ** 2, 0) / Math.max(1, m - 1); return Math.sqrt(varj) || 1; });
  const Z = rows.map(r => r.v.map((x, j) => (x - mean[j]) / std[j]));
  const C = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let a = 0; a < n; a++) for (let b = a; b < n; b++) { let s = 0; for (let i = 0; i < m; i++) s += Z[i][a] * Z[i][b]; s /= Math.max(1, m - 1); C[a][b] = s; C[b][a] = s; }
  const matVec = (M, x) => M.map(row => row.reduce((s, e, k) => s + e * x[k], 0));
  const norm = (x) => { const l = Math.sqrt(x.reduce((s, e) => s + e * e, 0)) || 1; return x.map(e => e / l); };
  const power = (M) => { let v = norm(ids.map((_, i) => Math.sin(i + 1.3))); let lam = 0; for (let it = 0; it < 90; it++) { const wv = matVec(M, v); const l = Math.sqrt(wv.reduce((s, e) => s + e * e, 0)) || 1; const vn = wv.map(e => e / l); let diff = 0; for (let k = 0; k < n; k++) diff += Math.abs(vn[k] - v[k]); v = vn; lam = l; if (diff < 1e-9) break; } return { vec: v, val: lam }; };
  // Top-K components by repeated power iteration + deflation. We only project on
  // PC1/PC2, but the rest give the scree (how much variance each axis holds).
  const K = Math.min(n, 6);
  const comps = []; let M = C;
  for (let c = 0; c < K; c++) { const pc = power(M); comps.push(pc); M = M.map((row, a) => row.map((e, b) => e - pc.val * pc.vec[a] * pc.vec[b])); }
  // Which two components to map (24 Oct, the axis picker): PC1·PC2 unless another valid pair is asked for.
  const ax = (Array.isArray(axes) && axes.length === 2 && axes[0] !== axes[1] && axes.every(i => Number.isInteger(i) && i >= 0 && i < comps.length)) ? axes : [0, 1];
  const pc1 = comps[ax[0]], pc2 = comps[ax[1]] || comps[0];
  const trace = C.reduce((s, row, a) => s + row[a], 0) || 1;
  const varAll = comps.map(pc => Math.max(0, pc.val) / trace);
  const project = (vabs) => { const z = vabs.map((x, j) => (x - mean[j]) / std[j]); return [z.reduce((s, e, k) => s + e * pc1.vec[k], 0), z.reduce((s, e, k) => s + e * pc2.vec[k], 0)]; };
  const invProject = (x, y) => ids.map((_, k) => mean[k] + (x * pc1.vec[k] + y * pc2.vec[k]) * std[k]);
  const scores = rows.map(r => project(r.v));
  return { ids, rows, scores, project, invProject, load1: pc1.vec, load2: pc2.vec, varAll, var1: varAll[ax[0]] || 0, var2: varAll[ax[1]] || 0, ax: [ax[0] + 1, ax[1] + 1] };
}

// The ingredients each principal component is "made of", biggest |weight| first,
// with sign (+ increases toward the axis's positive end). Lets the user read what
// PC1/PC2 actually mean instead of guessing.
function _asmDsTopLoadings(pca, which, n) {
  const vec = which === 1 ? pca.load1 : pca.load2;
  const nm = new Map((db.ingredients || []).map(i => [i.id, i.name])); if (typeof _asmDsIngName === 'function') nm.get = (id) => _asmDsIngName(id, true) || undefined;   // pasted amount columns too (36m)
  return pca.ids.map((id, k) => ({ name: nm.get(id) || id, w: vec[k] }))
    .sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).slice(0, n || 3);
}

// Which effective view to draw: the user's PCA choice (all ingredients) or the
// auto ternary/scatter (top few). Falls back to auto if PCA can't be built.
function _asmDsResolve(pid) {
  const auto = _asmDsPick(pid);
  if (_asmAnalyze.dsMode === 'pca' && auto.mode !== 'none') {
    const ids = ((typeof _asmDoeGenFactorCandidates === 'function') ? _asmDsCands(pid) : []).map(c => c.id);
    if (ids.length >= 3) { const pca = _asmDsPCA(_asmDsScopeFormulas(pid), ids, _asmAnalyze.dsPcAxes); if (pca) return { mode: 'pca', pca, ids, comps: auto.comps }; }
  }
  return auto;
}
function _asmDsSetPcAxes(v) { const a = String(v || '').split(',').map(Number); _asmAnalyze.dsPcAxes = a.length === 2 && a.every(Number.isInteger) ? a : [0, 1]; _asmDsResetView(); _asmRenderAnalyze(); }
function _asmDsSetMode(v) { _asmAnalyze.dsMode = v; _asmDsResetView(); _asmRenderAnalyze(); }

// Full-dimensional gap: the emptiest INTERIOR spot in the standardised PCA plane
// (which carries most of the variance), mapped back to real ingredient levels and
// clamped to each ingredient's observed range so the seeded DOE stays realistic.
function _asmDsComputeGapPCA(pid, resolved) {
  const pca = resolved.pca, scores = pca.scores; if (scores.length < 4) return null;
  const xs = scores.map(s => s[0]), ys = scores.map(s => s[1]);
  const xMin = Math.min(...xs), xMax = Math.max(...xs), yMin = Math.min(...ys), yMax = Math.max(...ys);
  const sx = (xMax - xMin) || 1, sy = (yMax - yMin) || 1, G = 22;
  const dist = (x, y) => { let mn = Infinity; for (const s of scores) { const dx = (s[0] - x) / sx, dy = (s[1] - y) / sy; const dd = dx * dx + dy * dy; if (dd < mn) mn = dd; } return mn; };
  // Keep the gap comfortably WITHIN the occupied region: require it inside the
  // convex hull of the points, shrunk 18% toward the centroid so it never hugs
  // the boundary. Fall back to the full hull, then the plain farthest point.
  const hull = _asmDsHull(scores.map(s => ({ x: s[0], y: s[1] })));
  let hcx = 0, hcy = 0; hull.forEach(p => { hcx += p.x; hcy += p.y; }); hcx /= (hull.length || 1); hcy /= (hull.length || 1);
  const shrunk = hull.map(p => ({ x: hcx + (p.x - hcx) * 0.82, y: hcy + (p.y - hcy) * 0.82 }));
  const scan = (poly) => { let b = null, bd = -1; for (let i = 0; i <= G; i++) for (let j = 0; j <= G; j++) { const x = xMin + sx * i / G, y = yMin + sy * j / G; if (poly && !_asmDsPointInPoly(x, y, poly)) continue; const dd = dist(x, y); if (dd > bd) { bd = dd; b = [x, y]; } } return b; };
  let best = scan(shrunk), interior = !!best;
  if (!best) best = scan(hull);
  if (!best) best = scan(null);
  if (!best) return null;
  const abs = pca.invProject(best[0], best[1]);
  const factors = pca.ids.map((id, k) => { const obs = (typeof _asmDoeGenObservedRange === 'function' ? _asmDoeGenObservedRange(id) : null) || { min: 0, max: 100 }; const hw = Math.max(0.25, (obs.max - obs.min) * 0.3); const t = Math.min(obs.max + hw, Math.max(0, abs[k])); return { id, at: +t.toFixed(3), low: Math.max(0, +(t - hw).toFixed(3)), high: +(t + hw).toFixed(3), unit: '%' }; });
  return { mode: 'pca', score: best, factors, interior };
}

// Shared marker + colour legend (used by the PCA renderer; the ternary path has
// its own inline copies).
function _asmDsGapMarker(ctx, gp, dark) {
  ctx.save();
  ctx.strokeStyle = dark ? '#f0abfc' : '#c026d3';
  ctx.fillStyle = dark ? 'rgba(217,70,239,0.20)' : 'rgba(192,38,211,0.12)';
  ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(gp.x, gp.y, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(gp.x - 14, gp.y); ctx.lineTo(gp.x - 4, gp.y); ctx.moveTo(gp.x + 4, gp.y); ctx.lineTo(gp.x + 14, gp.y);
  ctx.moveTo(gp.x, gp.y - 14); ctx.lineTo(gp.x, gp.y - 4); ctx.moveTo(gp.x, gp.y + 4); ctx.lineTo(gp.x, gp.y + 14);
  ctx.stroke();
  ctx.fillStyle = dark ? '#f5d0fe' : '#a21caf';
  ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center'; ctx.fillText(flMsg('ui.ds.gap_marker', null, "gap"), gp.x, gp.y - 16); ctx.textAlign = 'start';
  ctx.restore();
}
function _asmDsLegend(ctx, w, h, dark, cb, labelText, pMin, pMax, fmtFn) {
  const lh = 8, lx = 16, ly = 26;
  ctx.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const fmt = fmtFn || ((v) => Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2).replace(/\.?0+$/, ''));
  const loTxt = fmt(pMin), hiTxt = fmt(pMax);
  // Bar is at least 120px, and wide enough that the two end labels (dates run
  // ~60px each) keep a clear gap between them instead of running together.
  const _LEGEND_END_GAP = 18;
  const same = loTxt === hiTxt;   // every point shares one value: label it once
  const lw = Math.max(120, Math.min(w - 54, ctx.measureText(loTxt).width + (same ? 0 : ctx.measureText(hiTxt).width + _LEGEND_END_GAP)));
  const pw = Math.max(lw, Math.min(w - 40, ctx.measureText(labelText).width)) + 14;   // fit the property name
  ctx.fillStyle = dark ? 'rgba(15,23,42,0.72)' : 'rgba(255,255,255,0.80)';
  ctx.fillRect(lx - 7, ly - 17, pw, lh + 32);
  const g = ctx.createLinearGradient(lx, 0, lx + lw, 0);
  const stops = cb ? ['#2563eb', '#f59e0b'] : ['#2563eb', '#10b981', '#f59e0b'];
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  ctx.fillStyle = g; ctx.fillRect(lx, ly, lw, lh);
  ctx.strokeStyle = dark ? 'rgba(148,163,184,0.35)' : 'rgba(148,163,184,0.55)'; ctx.lineWidth = 0.5; ctx.strokeRect(lx, ly, lw, lh);
  ctx.fillStyle = dark ? flDk('#e2e8f0') : '#334155'; ctx.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'left'; ctx.fillText(loTxt, lx, ly - 4);
  if (!same) { ctx.textAlign = 'right'; ctx.fillText(hiTxt, lx + lw, ly - 4); }
  ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(labelText, lx, ly + lh + 3); ctx.textBaseline = 'alphabetic';
}

// The n ingredients with the longest loading vectors (PC1, PC2), longest first.
function _asmDsArrowSet(pca, n) {
  const nm = new Map((db.ingredients || []).map(i => [i.id, i.name])); if (typeof _asmDsIngName === 'function') nm.get = (id) => _asmDsIngName(id, true) || undefined;   // pasted amount columns too (36m)
  return pca.ids.map((id, k) => ({ id, name: nm.get(id) || id, l1: pca.load1[k], l2: pca.load2[k], len: Math.hypot(pca.load1[k], pca.load2[k]) }))
    .sort((a, b) => b.len - a.len).slice(0, n || 6);
}
// Arrows (shaft + a sharp head with swept-back barbs, as Compare's) or, with names, their labels: at the tip, haloed,
// nudged up or down off one another. The one under the pointer is blue; the rest fade.
function _asmDsDrawArrows(ctx, w, dark, names, avoid) {
  const hot = _asmDsArrowHot, ink = dark ? flDk('#cbd5e1') : '#475569', hi = dark ? '#93c5fd' : '#2563eb';
  ctx.save();
  if (!names) {
    _asmDsArrows.forEach((a, i) => {
      const on = i === hot || a.on, c = a.prop ? (a.color || (dark ? '#fbbf24' : '#d97706')) : on ? hi : ink;
      const dx = a.x1 - a.x0, dy = a.y1 - a.y0, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, px = -uy, py = ux;
      const HL = Math.min(13, len * 0.45), HW = HL * 0.42, NOTCH = HL * 0.3;
      const bx = a.x1 - ux * HL, by = a.y1 - uy * HL, nx = a.x1 - ux * (HL - NOTCH), ny = a.y1 - uy * (HL - NOTCH);
      ctx.globalAlpha = a.faint && i !== hot ? 0.22 : hot != null && i !== hot ? 0.35 : 0.9;
      ctx.strokeStyle = c; ctx.lineWidth = a.prop ? 2.8 : on ? 2.6 : 2; ctx.lineCap = 'round';
      ctx.setLineDash(a.prop ? [7, 4] : []);   // the property's arrow: dashed, in the ramp's high-end amber
      ctx.beginPath(); ctx.moveTo(a.x0, a.y0); ctx.lineTo(nx, ny); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(a.x1, a.y1); ctx.lineTo(bx + px * HW, by + py * HW); ctx.lineTo(nx, ny); ctx.lineTo(bx - px * HW, by - py * HW); ctx.closePath(); ctx.fill();
    });
  } else {
    ctx.font = 'italic 600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const placed = (avoid || []).slice();
    const heads = _asmDsArrows.map(a => ({ l: a.x1 - 7, r: a.x1 + 7, t: a.y1 - 7, b: a.y1 + 7 }));   // and off the other arrowheads
    _asmDsArrows.forEach((a, i) => {
      if (a.faint && i !== hot && !_asmAnalyze.dsAllPropsIngNames) return;   // faded ingredient arrows go unnamed (All properties), unless Ingredient names
      const on = i === hot || a.on, nm = a.prop ? a.name.replace(/ \([^)]*\)$/, '') + ' ↑' : a.name;
      ctx.font = a.prop ? '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' : 'italic 600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const dx = a.x1 - a.x0, dy = a.y1 - a.y0, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, right = ux >= 0;
      const ov = (b, q) => b.l < q.r && b.r > q.l && b.t < q.b && b.b > q.t;
      const hit = (b) => placed.some(q => ov(b, q)) || heads.some((q, j) => j !== i && ov(b, q));
      // The full name first, at every spot; shortened only where nothing longer fits (25 Oct: long names were cut
      // at 26 characters with room to spare).
      const texts = [nm]; if (nm.length > 34) texts.push(nm.slice(0, 33) + '…'); if (nm.length > 26) texts.push(nm.slice(0, 25) + '…');
      let t = texts[texts.length - 1], x = 0, y = a.y1 + uy * 7, bx = null;
      for (const cand of texts) {
        const tw = ctx.measureText(cand).width;
        let cx = a.x1 + ux * 7; cx = right ? Math.min(cx, w - 4 - tw) : Math.max(cx, 4 + tw);
        const box = (yy) => ({ l: right ? cx : cx - tw, r: right ? cx + tw : cx, t: yy - 7, b: yy + 7 });
        const yy = [0, -13, 13, -26, 26, -39, 39].map(d => a.y1 + uy * 7 + d).find(v => !hit(box(v)));
        if (yy != null) { t = cand; x = cx; y = yy; bx = box(yy); break; }
        if (cand === texts[texts.length - 1]) { t = cand; x = cx; bx = box(y); }   // nowhere clear: the shortest, where it falls
      }
      placed.push(bx); a.lb = bx;   // the name's box: a click there opens the record
      ctx.globalAlpha = a.faint && i !== hot ? 0.6 : hot != null && i !== hot ? 0.4 : 1;   // a faded arrow's name stays muted
      ctx.textAlign = right ? 'left' : 'right';
      ctx.strokeStyle = dark ? 'rgba(15,23,42,0.9)' : 'rgba(255,255,255,0.92)'; ctx.lineWidth = 3; ctx.strokeText(t, x, y);
      ctx.fillStyle = a.prop ? (a.color || (dark ? '#fbbf24' : '#b45309')) : on ? hi : ink; ctx.fillText(t, x, y);
    });
  }
  ctx.restore();
}
// A property gets an arrow: a measured value (not the date, project, spec or an ingredient's own wt%).
function _asmDsPropArrowOk(key) { return !!key && String(key).startsWith('param:'); }
function _asmDsHasDrivers() { return typeof hasFeature !== 'function' || hasFeature('doe.spaceDrivers'); }
// The property against the two axes, least squares: its direction (unit) on the map and R². Null under 5 values.
function _asmDsPropFit(data) {
  const pts = data.filter(d => d.val != null && Number.isFinite(d.x) && Number.isFinite(d.y));
  const n = pts.length; if (n < 5) return null;
  const mx = pts.reduce((a, d) => a + d.x, 0) / n, my = pts.reduce((a, d) => a + d.y, 0) / n, mv = pts.reduce((a, d) => a + d.val, 0) / n;
  let sxx = 0, syy = 0, sxy = 0, sxv = 0, syv = 0, svv = 0;
  pts.forEach(d => { const x = d.x - mx, y = d.y - my, v = d.val - mv; sxx += x * x; syy += y * y; sxy += x * y; sxv += x * v; syv += y * v; svv += v * v; });
  const det = sxx * syy - sxy * sxy; if (!(Math.abs(det) > 1e-12) || !(svv > 0)) return null;
  const b1 = (sxv * syy - syv * sxy) / det, b2 = (syv * sxx - sxv * sxy) / det, len = Math.hypot(b1, b2);
  if (!(len > 0)) return null;
  const r2 = Math.max(0, Math.min(1, (b1 * sxv + b2 * syv) / svv));
  return { u1: b1 / len, u2: b2 / len, r2, n };
}
function _asmDsSetPassZone(on) { _asmAnalyze.dsHidePassZone = !on; _asmRenderAnalyze(); }
// Every measured property against the map (All properties): fits with R² ≥ 0.15 shown, strongest first, up to 8.
function _asmDsAllPropFits(pca, data) {
  const cols = _asmDsColorColumns(pca.rows.map(r => r.f)).filter(c => _asmDsPropArrowOk(c.key));
  const fits = [];
  cols.forEach(c => {
    const pts = pca.rows.map((r, i) => ({ x: pca.scores[i][0], y: pca.scores[i][1], val: _asmDsNumVal(r.f, c.key) }));
    const f = _asmDsPropFit(pts);
    if (f) fits.push(Object.assign(f, { key: c.key, label: c.label || _asmDsColorLabel(c.key) }));
  });
  fits.sort((a, b) => b.r2 - a.r2);
  const strong = fits.filter(f => f.r2 >= 0.15);
  return { shown: strong.slice(0, 8), weak: fits.filter(f => f.r2 < 0.15).map(f => ({ label: f.label, r2: f.r2 })).concat(strong.slice(8).map(f => ({ label: f.label, r2: f.r2 }))) };
}
// One colour per property arrow, clear of the amber single-property arrow's meaning and the hull blue.
function _asmDsPropPalette(dark, cb) {
  if (cb) return ['#e69f00', '#56b4e9', '#009e73', '#d55e00', '#cc79a7', '#0072b2', '#f0e442', '#999999'];
  return dark ? ['#fbbf24', '#f472b6', '#34d399', '#60a5fa', '#f87171', '#a78bfa', '#22d3ee', '#a3e635']
              : ['#d97706', '#db2777', '#059669', '#2563eb', '#dc2626', '#7c3aed', '#0891b2', '#65a30d'];
}
let _asmDsPropKey = null;
// The key under the plot for All properties: each shown property in its colour with how much of it the map explains;
// the weak fits named after.
function _asmDsFillPropKey() {
  const el = document.getElementById('asm-ds-propkey');
  if (!el) return;
  const k = _asmDsPropKey;
  const html = !k ? '' : k.shown.map(p => `<div><span class="dot" style="background:${p.color}"></span>${esc(p.label)} <span style="opacity:0.6">${Math.round(p.r2 * 100)}%</span></div>`).join('')
    + (k.weak.length ? `<div style="opacity:0.6;white-space:normal" data-tip="${esc(k.weak.map(p => p.label + ': ' + Math.round(p.r2 * 100) + '%').join(' · '))}">${flMsg('ui.ds.weak_fit', { p0: k.weak.map(p => esc(p.label)).join(', ') }, "Weak fit: {{p0}}")}</div>` : '')
    + (k.shown.length || k.weak.length ? '' : `<div style="opacity:0.6">${flMsg('ui.ds.no_measured_prop', null, "No measured property on these formulas yet.")}</div>`);
  if (el.innerHTML !== html) el.innerHTML = html;
}
function _asmDsSetAllPropsIngNames(on) { _asmAnalyze.dsAllPropsIngNames = !!on; if (typeof _asmPersistAnalyzeState === 'function') _asmPersistAnalyzeState(); _asmDrawDesignSpace(); }
function _asmDsSetAllProps(on) { _asmAnalyze.dsAllProps = !!on; _asmDsArrowHot = null; _asmRenderAnalyze(); }
function _asmDsSetPropArrow(on) { _asmAnalyze.dsHidePropArrow = !on; _asmDsArrowHot = null; _asmRenderAnalyze(); }
// An ingredient arrow click colours the dots by its wt%; a second click goes back to the colour before.
function _asmDsArrowClick(a) {
  const A = _asmAnalyze, key = 'ing:' + a.id;
  if (A.dsColorKey === key) { A.dsColorKey = A._dsColorBeforeArrow || ''; A._dsColorBeforeArrow = null; }
  else { if (!String(A.dsColorKey || '').startsWith('ing:')) A._dsColorBeforeArrow = A.dsColorKey || ''; A.dsColorKey = key; }
  _asmDsArrowHot = null;
  _asmRenderAnalyze();
}
// The gap's recipe: each ingredient's level there, biggest first.
function _asmDsGapTipHtml(g) {
  const nm = new Map((db.ingredients || []).map(i => [i.id, i.name])); if (typeof _asmDsIngName === 'function') nm.get = (id) => _asmDsIngName(id, true) || undefined;   // pasted amount columns too (36m)
  const f = (v) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1)).replace(/\.0$/, '');
  const rows = g.factors.slice().sort((a, b) => (b.at || 0) - (a.at || 0))
    .map(x => `<div style="display:flex;justify-content:space-between;gap:12px"><span>${esc(nm.get(x.id) || x.id)}</span><span class="fl-val" translate="no" style="opacity:0.8">${f(x.at || 0)}%</span></div>`).join('');
  const zone = g.inPass == null ? '' : g.inPass
    ? ` · <span style="color:var(--dk-green-fg, #16a34a)">${flMsg('ui.ds.inside_pass_zone', null, "inside the pass zone")}</span>`
    : ` · <span style="color:var(--warning, #b45309)">${flMsg('ui.ds.outside_pass_zone', null, "outside the pass zone")}</span>`;
  return `<strong>${flMsg('ui.ds.gap_label', null, "Gap")}</strong> <span class="q">${flMsg('ui.ds.untested_wt', null, "untested, wt%")}</span>${zone}<div style="margin-top:2px">${rows}</div>`;
}
function _asmDsSetArrows(on) { _asmAnalyze.dsHideArrows = !on; _asmDsArrowHot = null; _asmRenderAnalyze(); }
// The arrow within 7px of the pointer (its shaft, head included), or null.
function _asmDsArrowAt(mx, my) {
  let best = null, bd = 49;
  _asmDsArrows.forEach((a, i) => {
    const dx = a.x1 - a.x0, dy = a.y1 - a.y0, L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((mx - a.x0) * dx + (my - a.y0) * dy) / L));
    const d = (a.x0 + t * dx - mx) ** 2 + (a.y0 + t * dy - my) ** 2;
    if (t > 0.08 && d < bd) { bd = d; best = i; }   // not the shared centre, where they all meet
  });
  return best;
}
// The arrow whose name is under the pointer, or null (names are drawn over the shafts, so they win).
function _asmDsArrowNameAt(mx, my) {
  for (let i = _asmDsArrows.length - 1; i >= 0; i--) {
    const b = _asmDsArrows[i].lb;
    if (b && mx >= b.l - 2 && mx <= b.r + 2 && my >= b.t - 1 && my <= b.b + 1) return i;
  }
  return null;
}
// An arrow opens its record (Jun, 25 Oct, as a dot opens its formula): an ingredient's name opens the ingredient; a
// property arrow opens Test Analytics → Rankings for it across the map's formulas. Back returns and blinks the arrow.
function _asmDsArrowOpen(a) {
  const A = _asmAnalyze;
  if (!a.prop) {
    if (!(db.ingredients || []).some(i => i.id === a.id)) return;
    A._reopenOnReturn = true; A._dsFlashArrow = 'ing:' + a.id;
    if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze();
    navigate('ingredient-detail', { id: a.id });
    return;
  }
  if (typeof _taState === 'undefined' || !_asmDsPropArrowOk(a.key) || (typeof _asmDsPasteActive === 'function' && _asmDsPasteActive())) return;
  const param = String(a.key).slice(6), fids = [...new Set(_asmDsHit.filter(p => p.f).map(p => p.f.id))];
  Object.assign(_taState, { mode: 'rankings', rankingsParam: param, formulationIds: fids, projectIds: [], panelIds: [], labs: [], performers: [], rankingsGrain: 'formulation' });
  if (typeof _taPersist === 'function') _taPersist();
  A._reopenOnReturn = true; A._dsFlashArrow = a.key;
  if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze();
  navigate('test-analytics');
  if (typeof toast === 'function') toast(`${flMsg('ui.ds.ranked_toast', { p0: param, p1: fids.length, p2: fids.length === 1 ? flMsg('ui.ds.noun_formula_one', null, "formula") : flMsg('ui.ds.noun_formula_many', null, "formulas") }, "{{p0}} ranked across the map's {{p1}} {{p2}}.")}`);
}

// PCA scatter render: every varying ingredient projected onto PC1/PC2.
function _asmDsDrawPCA(ctx, w, h, dark, cb, pid, resolved) {
  const A = _asmAnalyze, pca = resolved.pca;
  const ink = dark ? flDk('#e2e8f0') : '#334155', grid = dark ? 'rgba(148,163,184,0.35)' : 'rgba(148,163,184,0.55)';
  const colorKey = A.dsColorKey || '';
  const cat = _asmDsCatColoring(colorKey, pca.rows.map(r => r.f), cb);
  const data = pca.rows.map((r, i) => ({ f: r.f, x: pca.scores[i][0], y: pca.scores[i][1], val: (colorKey && !cat) ? _asmDsNumVal(r.f, colorKey) : null }));
  if (!data.length) return;
  const propVals = data.map(d => d.val).filter(v => v != null);
  const pMin = propVals.length ? Math.min(...propVals) : 0, pMax = propVals.length ? Math.max(...propVals) : 1, pSpan = (pMax - pMin) || 1;
  const colorFor = (d) => { if (cat) return cat.color.get(cat.of(d.f)) || '#94a3b8'; if (!colorKey || d.val == null) return dark ? 'rgba(148,163,184,0.75)' : 'rgba(100,116,139,0.7)'; return _asmDsRamp((d.val - pMin) / pSpan, cb); };
  const xs = data.map(d => d.x), ys = data.map(d => d.y);
  let xMin = Math.min(...xs), xMax = Math.max(...xs), yMin = Math.min(...ys), yMax = Math.max(...ys);
  const ex = (xMax - xMin) * 0.1 || 1, ey = (yMax - yMin) * 0.1 || 1; xMin -= ex; xMax += ex; yMin -= ey; yMax += ey;
  const padL = 24, padR = 18, padTop = 16, padBot = 32;
  const x0 = padL, x1 = w - padR, y0 = h - padBot, y1 = padTop;
  const proj = (x, y) => ({ x: x0 + (x - xMin) / (xMax - xMin) * (x1 - x0), y: y0 - (y - yMin) / (yMax - yMin) * (y0 - y1) });
  ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, y1); ctx.lineTo(x0, y0); ctx.lineTo(x1, y0); ctx.stroke();
  ctx.fillStyle = ink; ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(`${flMsg('ui.ds.axis_variance', { p0: pca.ax[0], p1: Math.round(pca.var1 * 100) }, "PC{{p0}} · {{p1}}% of variance")}`, (x0 + x1) / 2, h - 9);
  ctx.save(); ctx.translate(13, (y0 + y1) / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(`PC${pca.ax[1]} · ${Math.round(pca.var2 * 100)}%`, 0, 0); ctx.restore();
  ctx.textAlign = 'start';
  const pts = data.map(d => { const p = proj(d.x, d.y); return { x: p.x, y: p.y, f: d.f, d }; });
  if (pts.length >= 3) { const hull = _asmDsHull(pts.map(p => ({ x: p.x, y: p.y }))); if (hull.length >= 3) { ctx.beginPath(); hull.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.fillStyle = dark ? 'rgba(59,130,246,0.14)' : 'rgba(37,99,235,0.10)'; ctx.fill(); ctx.strokeStyle = dark ? 'rgba(96,165,250,0.55)' : 'rgba(37,99,235,0.45)'; ctx.lineWidth = 1.4; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]); } }
  // Pass zone (Pro, doe.spaceDrivers; 24 Oct): coloured by Spec pass/fail, the area the passing formulas cover.
  _asmDsPassHull = null;
  if (cat && colorKey === _ASM_DS_SPEC_KEY && !A.dsHidePassZone && _asmDsHasDrivers()) {
    const ph = _asmDsHull(pts.filter(p => cat.of(p.f) === 'pass').map(p => ({ x: p.x, y: p.y })));
    if (ph.length >= 3) {
      _asmDsPassHull = ph;
      const g = cb ? (dark ? '#4fd1a5' : '#009e73') : (dark ? '#4ade80' : '#16a34a');
      ctx.save();
      ctx.beginPath(); ph.forEach((p, k) => k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath();
      ctx.fillStyle = _asmDsRgba(g, dark ? 0.16 : 0.13); ctx.fill();
      ctx.setLineDash([5, 4]); ctx.strokeStyle = _asmDsRgba(g, 0.85); ctx.lineWidth = 1.4; ctx.stroke(); ctx.setLineDash([]);
      const top = ph.reduce((m, p) => (p.y < m.y ? p : m), ph[0]);
      ctx.font = '700 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'; ctx.textAlign = 'center'; ctx.lineJoin = 'round';
      ctx.strokeStyle = dark ? 'rgba(15,23,42,0.9)' : 'rgba(255,255,255,0.92)'; ctx.lineWidth = 3; ctx.strokeText(flMsg('ui.ds.pass_zone', null, "Pass zone"), top.x, top.y - 8);
      ctx.fillStyle = g; ctx.fillText(flMsg('ui.ds.pass_zone', null, "Pass zone"), top.x, top.y - 8);
      ctx.restore();
    }
  }
  // Ingredient arrows (Jun, 24 Oct, as on Compare's PCA map): from the centre, the 6 strongest, one shared scale so
  // their lengths compare; more of an ingredient moves a formula the way its arrow points. Under the dots, names on top.
  _asmDsArrows = [];
  _asmDsPropKey = null;
  const o = proj(0, 0), reach = 0.8 * Math.max(0, Math.min(xMax, -xMin, yMax, -yMin));
  const allProps = !!A.dsAllProps && _asmDsHasDrivers();
  if (!A.dsHideArrows) {
    const set = _asmDsArrowSet(pca, 6), kk = reach / ((set[0] && set[0].len) || 1);
    // With All properties on, the ingredient arrows fade back so the property arrows read as the trade-off view.
    set.forEach(a => { const t = proj(a.l1 * kk, a.l2 * kk); _asmDsArrows.push(Object.assign({}, a, { x0: o.x, y0: o.y, x1: t.x, y1: t.y, on: colorKey === 'ing:' + a.id, ax: pca.ax, faint: allProps })); });
  }
  // Pro (doe.spaceDrivers): the coloured property's arrow, the way it rises; shorter as the map explains less of it.
  // All properties (25 Oct): every measured property the map explains at least 15%, strongest first, up to 8, each in
  // its own colour; the rest are named under the plot as a weak fit.
  if (allProps) {
    const fits = _asmDsAllPropFits(pca, data);
    const pal = _asmDsPropPalette(dark, cb);
    fits.shown.forEach((f, k) => {
      const L = reach * Math.max(0.3, Math.sqrt(f.r2)), t = proj(f.u1 * L, f.u2 * L);
      _asmDsArrows.push({ prop: true, key: f.key, name: f.label, r2: f.r2, n: f.n, color: pal[k % pal.length], x0: o.x, y0: o.y, x1: t.x, y1: t.y });
    });
    _asmDsPropKey = { shown: fits.shown.map((f, k) => ({ label: f.label, r2: f.r2, color: pal[k % pal.length] })), weak: fits.weak };
  } else if (!A.dsHideArrows) {
    const fit = (!cat && _asmDsPropArrowOk(colorKey) && !A.dsHidePropArrow && _asmDsHasDrivers()) ? _asmDsPropFit(data) : null;
    if (fit) {
      const L = reach * Math.max(0.3, Math.sqrt(fit.r2)), t = proj(fit.u1 * L, fit.u2 * L);
      _asmDsArrows.push({ prop: true, key: colorKey, name: _asmDsColorLabel(colorKey), r2: fit.r2, n: fit.n, x0: o.x, y0: o.y, x1: t.x, y1: t.y });
    }
  }
  if (_asmDsArrowHot != null && _asmDsArrowHot >= _asmDsArrows.length) _asmDsArrowHot = null;
  if (_asmDsArrows.length) _asmDsDrawArrows(ctx, w, dark, false);
  _asmDsFillPropKey();
  const favOf = (id) => { try { return typeof isFavorite === 'function' && isFavorite('formulation', id); } catch (_) { return false; } };
  _asmDsHit = [];
  const focus = _asmDsFocusSet();
  pts.forEach(p => { ctx.globalAlpha = focus && !focus.has(p.f.id) ? 0.3 : 1; const fav = favOf(p.f.id); ctx.beginPath(); ctx.arc(p.x, p.y, 4.6, 0, Math.PI * 2); ctx.fillStyle = colorFor(p.d); ctx.fill(); ctx.strokeStyle = fav ? '#f59e0b' : (dark ? 'rgba(15,23,42,0.9)' : '#fff'); ctx.lineWidth = fav ? 2.2 : 1.2; ctx.stroke(); if (fav) { ctx.beginPath(); ctx.arc(p.x, p.y, 7.8, 0, Math.PI * 2); ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.3; ctx.stroke(); } _asmDsHit.push({ x: p.x, y: p.y, f: p.f, val: p.d.val, fav }); });
  ctx.globalAlpha = 1;
  const gap = _asmDsComputeGapPCA(pid, resolved), gp = gap ? proj(gap.score[0], gap.score[1]) : null;
  _asmDsGapPt = gp ? { x: gp.x, y: gp.y, factors: gap.factors, inPass: _asmDsPassHull ? _asmDsPointInPoly(gp.x, gp.y, _asmDsPassHull) : null } : null;
  if (_asmDsArrows.length) _asmDsDrawArrows(ctx, w, dark, true, gp ? [{ l: gp.x - 16, r: gp.x + 16, t: gp.y - 28, b: gp.y + 16 }] : []);   // names keep off the gap marker
  _asmDsDrawFocus(ctx, pts, dark);
  if (gp) _asmDsGapMarker(ctx, gp, dark);
  if (cat) _asmDsCatLegend(cat, new Set(pca.rows.map(r => cat.of(r.f))));
  else if (colorKey && propVals.length) _asmDsLegend(ctx, w, h, dark, cb, _asmDsColorLabel(colorKey), pMin, pMax, v => _asmDsFmtVal(colorKey, v));
}

// --- draw --------------------------------------------------------------------

// One colour per ternary component (top, bottom-left, bottom-right). Its grid
// lines, the edge its ticks sit on, the ticks and the vertex label all share it,
// so which axis a line belongs to is readable at a glance — the "T 80%" letter
// prefixes this replaced were the only cue before. Chosen clear of the property
// ramp (blue→green→amber), the hull blue and the magenta gap marker.
function _asmDsAxisColors(dark, cb) {
  if (cb) return dark ? ['#f2a064', '#56b4e9', '#e39cc4'] : ['#d55e00', '#0072b2', '#cc79a7'];   // Okabe–Ito
  return dark ? ['#fb7185', '#2dd4bf', '#a78bfa'] : ['#e11d48', '#0d9488', '#7c3aed'];
}
function _asmDsRgba(hex, a) { const [r, g, b] = _asmDsHexToRgb(hex); return `rgba(${r},${g},${b},${a})`; }
// Ternary geometry of the last draw, for the hover read-off (null otherwise).
let _asmDsTern = null;
let _asmDsLastComps = null;   // axis components of the last map draw, for the hover card

// Draw, then settle (24 Oct: the return flash and the hover sat off the dots). The legend under the plot is filled
// during the draw and its height comes out of the canvas box; the draw used to empty it first and measure, so every
// map was drawn for a taller box and then squeezed (~4% with a one-line legend). Now the legend stays while the canvas
// is measured, a stale one is cleared after, and if the box still changed size the map is drawn once more. The return
// flash goes on last, from the settled positions.
let _asmDsLegendSet = false;
function _asmDrawDesignSpace() {
  _asmDrawDesignSpaceOnce();
  if (!_asmDsLegendSet) { const lg = document.getElementById('asm-ds-legend'); if (lg && lg.innerHTML) lg.innerHTML = ''; }
  const cv = document.getElementById('asm-ds-canvas');
  if (!cv) return;
  const dpr = window.devicePixelRatio || 1;
  if (Math.abs(cv.width / dpr - cv.clientWidth) > 1 || Math.abs(cv.height / dpr - cv.clientHeight) > 1) _asmDrawDesignSpaceOnce();
  _asmDsMaybeFlash();
}
function _asmDrawDesignSpaceOnce() {
  const cv = document.getElementById('asm-ds-canvas');
  if (!cv) return;
  const A = _asmAnalyze;
  // Keep the stashed hit-positions (_asmDsHit) in sync when the container resizes.
  if (typeof _asmAttachPlotResize === 'function') _asmAttachPlotResize(cv.closest('.asm-ds-canvas-box') || cv.parentElement, 'designspace', _asmDrawDesignSpace);
  const pid = _asmDsActiveProjectId();
  const pick = pid ? _asmDsResolve(pid) : { mode: 'none', comps: [] };
  _asmDsHit = [];
  _asmDsTern = null;
  _asmDsLastComps = (pick.mode === 'ternary' || pick.mode === 'scatter') ? pick.comps : null;
  _asmDsLegendSet = false;   // the legend stays while the canvas is measured; a stale one is cleared after the draw
  _asmDsReadoffId = null;   // any redraw clears the hover read-off
  _asmDsZoomable = pick.mode === 'ternary';   // wheel-zoom + drag-pan apply to the ternary
  if (pick.mode === 'none') return;

  const dark = !!A.darkPlot, cb = !!A.colorBlindMode;
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 480, h = cv.clientHeight || 420;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const ink = dark ? flDk('#e2e8f0') : '#334155';
  const grid = dark ? 'rgba(148,163,184,0.35)' : 'rgba(148,163,184,0.55)';

  if (pick.mode === 'pca') { _asmDsDrawPCA(ctx, w, h, dark, cb, pid, pick); return; }

  const forms = _asmDsScopeFormulas(pid);
  const colorKey = A.dsColorKey || '';

  // Build data points: composition coords + optional property value.
  const cat = _asmDsCatColoring(colorKey, forms, cb);
  const rows = [];
  forms.forEach(f => {
    const comp = pick.comps.map(c => _asmDsCompVal(f, c));   // absent ingredient / role = 0%
    if (comp.every(v => v === 0)) return;                   // none of the axes → not in this space
    const val = (colorKey && !cat) ? _asmDsNumVal(f, colorKey) : null;
    rows.push({ f, comp, val });
  });
  if (!rows.length) return;

  // Colour scale over available property values.
  const propVals = rows.map(r => r.val).filter(v => v != null);
  const pMin = propVals.length ? Math.min(...propVals) : 0;
  const pMax = propVals.length ? Math.max(...propVals) : 1;
  const pSpan = (pMax - pMin) || 1;
  const colorFor = (r) => {
    if (cat) return cat.color.get(cat.of(r.f)) || '#94a3b8';
    if (!colorKey || r.val == null) return dark ? 'rgba(148,163,184,0.75)' : 'rgba(100,116,139,0.7)';
    return _asmDsRamp((r.val - pMin) / pSpan, cb);
  };

  // Projector: composition → canvas (x,y).
  let project;
  if (pick.mode === 'ternary') {
    const padX = 40, padTop = 24, padBot = 42;
    const availW = Math.max(20, w - padX * 2), availH = Math.max(20, h - padTop - padBot);
    const side = Math.min(availW, availH / (Math.sqrt(3) / 2));
    const triH = side * (Math.sqrt(3) / 2);
    const cx = w / 2, top = padTop + (availH - triH) / 2;
    const Ax = cx, Ay = top, Bx = cx - side / 2, By = top + triH, Cx = cx + side / 2, Cy = top + triH;
    const proj = (a, b, c) => ({ x: a * Ax + b * Bx + c * Cx, y: a * Ay + b * By + c * Cy });
    const nz = (comp) => { const s = comp.reduce((x, y) => x + y, 0) || 1; return [comp[0] / s, comp[1] / s, comp[2] / s]; };
    // AUTO-FIT: zoom so the occupied cluster fills the frame instead of hiding in
    // a corner (a dominant component pushes everything toward one vertex). A pure
    // scale+translate on the projected coords — the triangle stays equilateral;
    // its corners simply run off-canvas when we zoom in.
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    rows.forEach(r => { const n = nz(r.comp); const p = proj(n[0], n[1], n[2]); if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; });
    const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY), m = 0.26;
    const full = !A.dsFitCluster;      // DEFAULT = full 0–100%; "Fit to data" opts into the auto-fit
    let k = full ? 1 : Math.min(availW / (bw * (1 + 2 * m)), availH / (bh * (1 + 2 * m)));
    k = Math.max(1, Math.min(k, 9));   // never shrink below the full triangle; cap the zoom-in
    const plotCx = w / 2, plotCy = top + triH / 2;
    const bcx = full ? cx : (minX + maxX) / 2, bcy = full ? plotCy : (minY + maxY) / 2;
    // User zoom/pan (mouse wheel + drag) layered on top of the auto-fit.
    const uz = A.dsUz || 1, upx = A.dsPanX || 0, upy = A.dsPanY || 0, ucx = w / 2, ucy = h / 2;
    const T = (p) => { const ax = (p.x - bcx) * k + plotCx, ay = (p.y - bcy) * k + plotCy; return { x: (ax - ucx) * uz + ucx + upx, y: (ay - ucy) * uz + ucy + upy }; };
    const P = (a, b, c) => T(proj(a, b, c));
    const onCanvas = (p) => p.x >= 2 && p.x <= w - 2 && p.y >= 2 && p.y <= h - 20;
    project = (comp) => { const n = nz(comp); return T(proj(n[0], n[1], n[2])); };

    // gridlines — finer step when zoomed in so a couple always show for scale
    const step = k >= 4 ? 0.05 : k >= 2 ? 0.1 : 0.2;
    const ax = _asmDsAxisColors(dark, cb);
    _asmDsTern = { P, ax, w, h };
    // Each family of grid lines is one component held constant, in its colour:
    // [0] constant A (parallel to the bottom edge), [1] constant B, [2] constant C.
    ctx.lineWidth = 0.7;
    for (let f = step; f < 1 - 1e-9; f += step) {
      [[P(f, 1 - f, 0), P(f, 0, 1 - f)], [P(1 - f, f, 0), P(0, f, 1 - f)], [P(1 - f, 0, f), P(0, 1 - f, f)]]
        .forEach(([p1, p2], i) => { ctx.strokeStyle = _asmDsRgba(ax[i], dark ? 0.32 : 0.26); ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke(); });
    }
    const pA = P(1, 0, 0), pB = P(0, 1, 0), pC = P(0, 0, 1);
    // Each edge is where its component's ticks are read: A on the left (A→B),
    // B along the bottom (B→C), C on the right (C→A).
    ctx.lineWidth = 1.6;
    [[pA, pB, 0], [pB, pC, 1], [pC, pA, 2]].forEach(([p1, p2, i]) => {
      ctx.strokeStyle = _asmDsRgba(ax[i], 0.85); ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
    });
    // vertex labels — only in the full view. Once any corner is zoomed off-screen
    // the compass key (bottom-left, below) names all three, and an on-screen
    // bottom-left label drew UNDER that key and poked out of it.
    const vertsOn = onCanvas(pA) && onCanvas(pB) && onCanvas(pC);
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const fit = (t, maxW) => { if (ctx.measureText(t).width <= maxW) return t; let s = t; while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1); return s + '…'; };
    if (vertsOn) { ctx.fillStyle = ax[0]; ctx.textAlign = 'center'; ctx.fillText(fit(pick.comps[0].name, side * 0.92), Math.max(60, Math.min(w - 60, pA.x)), pA.y - 8); }
    // Bottom corner labels sit BELOW the edge % ticks (which hug the edge) so the
    // long ingredient names never collide with the end ticks.
    if (vertsOn) { ctx.fillStyle = ax[1]; ctx.textAlign = 'left'; ctx.fillText(fit(pick.comps[1].name, Math.max(side * 0.5, w / 2 - 16)), Math.max(4, pB.x - 6), pB.y + 30); }
    if (vertsOn) { ctx.fillStyle = ax[2]; ctx.textAlign = 'right'; ctx.fillText(fit(pick.comps[2].name, Math.max(side * 0.5, w / 2 - 16)), Math.min(w - 4, pC.x + 6), pC.y + 30); }
    ctx.textAlign = 'start';

    // % MARKINGS — tick labels just OUTSIDE the three edges (standard ternary
    // style, easier to read than labels sitting on the lines): component 0 along
    // the left edge, 1 along the bottom, 2 along the right. Each is drawn only
    // where it lands inside the canvas, so a zoomed-in view (edges off-screen)
    // simply drops them and leans on the compass instead.
    const inBox = (p) => p.x >= 12 && p.x <= w - 12 && p.y >= 12 && p.y <= h - 12;
    // Skip ticks that land near a corner — otherwise the end ticks crowd the
    // vertex ingredient labels (e.g. the bottom "H 20%" over "Dispersant").
    const nearVert = (p) => [pA, pB, pC].some(v => Math.hypot(p.x - v.x, p.y - v.y) < 46);
    // Colour says which component a tick reads, so no letter prefix is needed.
    ctx.font = '600 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    for (let t = 1; t <= 4; t++) {
      const f = t / 5, pct = Math.round(f * 100);
      const la = P(f, 1 - f, 0), lb = P(0, f, 1 - f), lc = P(1 - f, 0, f);
      if (inBox(la) && !nearVert(la)) { ctx.fillStyle = ax[0]; ctx.textAlign = 'right';  ctx.fillText(`${pct}%`, la.x - 7, la.y + 3); }
      if (inBox(lb) && !nearVert(lb)) { ctx.fillStyle = ax[1]; ctx.textAlign = 'center'; ctx.fillText(`${pct}%`, lb.x, lb.y + 14); }
      if (inBox(lc) && !nearVert(lc)) { ctx.fillStyle = ax[2]; ctx.textAlign = 'left';   ctx.fillText(`${pct}%`, lc.x + 7, lc.y + 3); }
    }
    ctx.textAlign = 'start';
    // COMPASS — only when a real corner is zoomed off-screen (so it never overlaps
    // the vertex labels shown in the full view). Keys which corner is which.
    if (!vertsOn) {
      // Sized to the longest name (it cut them at 21 characters); only a name
      // wider than ~half the canvas still gets an ellipsis.
      const cpX = 12, cpY = h - 52;
      ctx.font = '9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'; ctx.textAlign = 'left';
      const cmpTxt = ['▲ ', '◺ ', '◿ '].map((g, i) => fit(g + pick.comps[i].name, w * 0.5));
      const cpW = Math.max(...cmpTxt.map(t => ctx.measureText(t).width)) + 14;
      ctx.fillStyle = dark ? 'rgba(15,23,42,0.86)' : 'rgba(255,255,255,0.92)';
      ctx.fillRect(cpX - 6, cpY - 4, cpW, 50);
      ctx.strokeStyle = dark ? 'rgba(100,116,139,0.4)' : 'rgba(148,163,184,0.45)'; ctx.lineWidth = 1; ctx.strokeRect(cpX - 6, cpY - 4, cpW, 50);
      ctx.fillStyle = ax[0]; ctx.fillText(cmpTxt[0], cpX, cpY + 6);
      ctx.fillStyle = ax[1]; ctx.fillText(cmpTxt[1], cpX, cpY + 20);
      ctx.fillStyle = ax[2]; ctx.fillText(cmpTxt[2], cpX, cpY + 34);
      ctx.textAlign = 'start';
    }
  } else {
    // 2-component scatter, absolute %.
    const padL = 52, padR = 20, padTop = 18, padBot = 42;
    const xs = rows.map(r => r.comp[0]), ys = rows.map(r => r.comp[1]);
    const xMax = Math.max(1, Math.ceil(Math.max(...xs) * 1.1)), yMax = Math.max(1, Math.ceil(Math.max(...ys) * 1.1));
    const x0 = padL, x1 = w - padR, y0 = h - padBot, y1 = padTop;
    ctx.strokeStyle = grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x0, y1); ctx.lineTo(x0, y0); ctx.lineTo(x1, y0); ctx.stroke();
    ctx.fillStyle = ink; ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(pick.comps[0].name + ' (%)', (x0 + x1) / 2, h - 10);
    ctx.fillText('0', x0, y0 + 16); ctx.fillText(String(xMax), x1, y0 + 16);
    ctx.save(); ctx.translate(14, (y0 + y1) / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillText(pick.comps[1].name + ' (%)', 0, 0); ctx.restore();
    ctx.textAlign = 'right'; ctx.fillText(String(yMax), x0 - 6, y1 + 4); ctx.fillText('0', x0 - 6, y0 + 3);
    ctx.textAlign = 'start';
    project = (comp) => ({ x: x0 + (comp[0] / xMax) * (x1 - x0), y: y0 - (comp[1] / yMax) * (y0 - y1) });
  }

  // Projected points.
  const proj = rows.map(r => { const p = project(r.comp); return { x: p.x, y: p.y, f: r.f, r }; });

  // Occupied envelope (convex hull).
  if (proj.length >= 3) {
    const hull = _asmDsHull(proj.map(p => ({ x: p.x, y: p.y })));
    if (hull.length >= 3) {
      ctx.beginPath();
      hull.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.closePath();
      ctx.fillStyle = dark ? 'rgba(59,130,246,0.14)' : 'rgba(37,99,235,0.10)';
      ctx.fill();
      ctx.strokeStyle = dark ? 'rgba(96,165,250,0.55)' : 'rgba(37,99,235,0.45)';
      ctx.lineWidth = 1.4; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
    }
  }

  // Points. Favorited formulas ("champions") get a gold ring so your reference
  // recipes stand out on the map.
  const favOf = (id) => { try { return typeof isFavorite === 'function' && isFavorite('formulation', id); } catch (_) { return false; } };
  const focus = _asmDsFocusSet();
  proj.forEach(p => {
    ctx.globalAlpha = focus && !focus.has(p.f.id) ? 0.3 : 1;
    const fav = favOf(p.f.id);
    ctx.beginPath(); ctx.arc(p.x, p.y, 4.6, 0, Math.PI * 2);
    ctx.fillStyle = colorFor(p.r); ctx.fill();
    ctx.strokeStyle = fav ? '#f59e0b' : (dark ? 'rgba(15,23,42,0.9)' : '#fff');
    ctx.lineWidth = fav ? 2.2 : 1.2; ctx.stroke();
    if (fav) { ctx.beginPath(); ctx.arc(p.x, p.y, 7.8, 0, Math.PI * 2); ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.3; ctx.stroke(); }
    let tern = null;
    if (pick.mode === 'ternary') { const s0 = p.r.comp.reduce((a, b) => a + b, 0) || 1; tern = p.r.comp.map(v => v / s0); }
    _asmDsHit.push({ x: p.x, y: p.y, f: p.f, val: p.r.val, fav, tern, wt: p.r.comp.slice() });
  });
  ctx.globalAlpha = 1;
  _asmDsDrawFocus(ctx, proj, dark);

  // The "design the gap" target — the emptiest reachable spot. Drawn distinctly
  // (magenta crosshair) so the user sees exactly what the handoff button will aim
  // at. Same computation the handoff uses, so the marker and the DOE agree.
  const gap = pick.roles ? null : _asmDsComputeGap(pick, forms);   // roles aren't DOE factors
  if (gap) {
    const gp = project(gap.abs);
    ctx.save();
    ctx.strokeStyle = dark ? '#f0abfc' : '#c026d3';
    ctx.fillStyle = dark ? 'rgba(217,70,239,0.20)' : 'rgba(192,38,211,0.12)';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(gp.x, gp.y, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(gp.x - 14, gp.y); ctx.lineTo(gp.x - 4, gp.y); ctx.moveTo(gp.x + 4, gp.y); ctx.lineTo(gp.x + 14, gp.y);
    ctx.moveTo(gp.x, gp.y - 14); ctx.lineTo(gp.x, gp.y - 4); ctx.moveTo(gp.x, gp.y + 4); ctx.lineTo(gp.x, gp.y + 14);
    ctx.stroke();
    ctx.fillStyle = dark ? '#f5d0fe' : '#a21caf';
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center'; ctx.fillText(flMsg('ui.ds.gap_marker', null, "gap"), gp.x, gp.y - 16);
    ctx.textAlign = 'start';
    ctx.restore();
  }

  // Colour legend (gradient bar) when a property is active. Top-left corner, on a
  // translucent panel so it stays legible over points/labels in either mode.
  if (cat) _asmDsCatLegend(cat, new Set(rows.map(r => cat.of(r.f))));
  if (colorKey && !cat && propVals.length) _asmDsLegend(ctx, w, h, dark, cb, _asmDsColorLabel(colorKey), pMin, pMax, v => _asmDsFmtVal(colorKey, v));
}

// After a draw, if we just returned from drilling into a point, pulse a ring on
// that point so the user sees where they came back to. Points live on the canvas
// (no DOM node to animate), so we drop a short-lived absolutely-positioned ring
// over the canvas box at the point's screen coords and let CSS animate it. The
// flag is consumed once, so only the first draw after return flashes — later
// hovers / pans / zooms don't re-trigger it.
function _asmDsMaybeFlash() {
  const A = _asmAnalyze;
  const ak = A && A._dsFlashArrow;
  if (ak) {   // back from an arrow's record: blink its head
    A._dsFlashArrow = null;
    const a = _asmDsArrows.find(x => (x.prop ? x.key : 'ing:' + x.id) === ak), box = document.querySelector('.asm-ds-canvas-box');
    if (a && box) {
      const ring = document.createElement('div');
      ring.className = 'asm-plot-flash'; ring.style.left = a.x1 + 'px'; ring.style.top = a.y1 + 'px';
      box.appendChild(ring);
      setTimeout(() => { try { ring.remove(); } catch (_) {} }, 1700);
    }
  }
  const fid = A && A._dsFlashFid;
  if (!fid) return;
  A._dsFlashFid = null;                       // once
  const pt = _asmDsHit.find(p => p.f && p.f.id === fid);
  const box = document.querySelector('.asm-ds-canvas-box');
  if (!pt || !box) return;
  const ring = document.createElement('div');
  ring.className = 'asm-plot-flash';
  ring.style.left = pt.x + 'px';
  ring.style.top  = pt.y + 'px';
  box.appendChild(ring);
  setTimeout(() => { try { ring.remove(); } catch (_) {} }, 1700);
}

// --- hover tooltip -----------------------------------------------------------

// Compact recipe preview for the hover tooltip: the top ingredients by weight %,
// so the plot reads as a map of WHAT'S IN each formula, not just where it sits.
// Uses the canonical normalized-fraction helper (handles wt%/vol%/absolute and
// the mixed-basis guard). Caps at the top few rows + "+N more" so the tooltip
// stays small on every mousemove; the full table is one click away. Result is
// cached on the hit point (rebuilt each draw, so it can't go stale).
function _asmDsCompPreview(f) {
  if (f && f._pasteMap) {   // a pasted row: its amount columns, largest first
    const rows = [...f._pasteMap].map(([id, pct]) => ({ name: _asmDsIngName(id), pct })).filter(r => r.pct > 0).sort((a, b) => b.pct - a.pct);
    if (!rows.length) return '';
    const fmtPct = p => (p >= 10 ? p.toFixed(0) : p.toFixed(1)) + '%';
    return '<div style="margin-top:4px;border-top:1px solid rgba(148,163,184,0.3);padding-top:3px">'
      + rows.slice(0, 3).map(r => `<div style="display:flex;justify-content:space-between;gap:12px"><span style="opacity:0.85;overflow:hidden;text-overflow:ellipsis;max-width:140px">${esc(r.name)}</span><span style="opacity:0.7;font-variant-numeric:tabular-nums">${fmtPct(r.pct)}</span></div>`).join('')
      + (rows.length > 3 ? `<div style="opacity:0.5;font-size:10px;margin-top:1px">${flMsg('ui.ingf.dup_more', { p0: rows.length - 3 }, "+ {{p0}} more")}</div>` : '') + '</div>';
  }
  if (!f || typeof computeCompositionFractions !== 'function') return '';
  try {
    const res = computeCompositionFractions(f);
    const rows = (res.rows || [])
      .map(r => ({
        name: (r.ingredient && r.ingredient.name) || (r.subFormula && r.subFormula.name) || (r.composition && r.composition.name) || '—',
        pct: r.massFraction != null ? r.massFraction * 100 : null,
      }))
      .filter(r => r.pct != null && r.pct > 0)
      .sort((a, b) => b.pct - a.pct);
    // Mixed-basis recipes can't be normalized into a single % basis — don't fake it.
    if (!rows.length) return res.mixedBasis
      ? `<div style="opacity:0.55;margin-top:3px">${flMsg('ui.ds.mixed_basis', null, "mixed basis — open to view")}</div>` : '';
    const TOP = 3;
    const shown = rows.slice(0, TOP);
    const fmtPct = p => (p >= 10 ? p.toFixed(0) : p.toFixed(1)) + '%';
    let html = '<div style="margin-top:4px;border-top:1px solid rgba(148,163,184,0.3);padding-top:3px">';
    shown.forEach(r => {
      html += `<div style="display:flex;justify-content:space-between;gap:12px">`
        + `<span style="opacity:0.85;overflow:hidden;text-overflow:ellipsis;max-width:140px">${esc(r.name)}</span>`
        + `<span style="opacity:0.7;font-variant-numeric:tabular-nums">${fmtPct(r.pct)}</span></div>`;
    });
    const more = rows.length - shown.length;
    if (more > 0) html += `<div style="opacity:0.5;font-size:10px;margin-top:1px">${flMsg('ui.ingf.dup_more', { p0: more }, "+ {{p0}} more")}</div>`;
    return html + '</div>';
  } catch (_) { return ''; }
}

// Cost/kg for the hover footer, in the viewer's display currency. "≈" when some
// rows are unpriced (the figure is then a floor). '' when nothing is priced.
function _asmDsCostText(f) {
  if (typeof computeFormulationCost !== 'function' || (f && f._pasteRow)) return '';
  try {
    const cs = computeFormulationCost(f);
    if (!cs || !Number.isFinite(cs.perKg) || cs.perKg <= 0) return '';
    const ccy = cs.currency || 'USD';
    const money = (typeof formatMoney === 'function') ? formatMoney(cs.perKg, ccy) : cs.perKg.toFixed(2);
    return ((cs.missing && cs.missing.length) ? '≈ ' : '') + money + '/kg';
  } catch (_) { return ''; }
}

// Hover read-off on the ternary: from the hovered dot, a dashed line in each
// component's colour runs along that component's constant line to the edge its
// ticks sit on, ending in a value pill — the reading people find hardest on a
// ternary, done for them. Endpoints: A at (a, b+c, 0) on the left edge, B at
// (0, b, a+c) on the bottom, C at (a+b, 0, c) on the right.
let _asmDsReadoffId = null;
function _asmDsDrawReadoff(pt) {
  const T = _asmDsTern, cv = document.getElementById('asm-ds-canvas');
  if (!T || !cv || !pt || !pt.tern) return;
  const ctx = cv.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const [a, b, c] = pt.tern;
  // Where each read-off line meets its edge. Zoomed in (Fit to data, wheel),
  // the edges are often off-canvas — the pills used to vanish exactly where a
  // read-off is most needed — so a line leaving the canvas stops at the visible
  // border and its pill sits there instead.
  const M = 6;
  const clip = (e) => {
    const dx = e.x - pt.x, dy = e.y - pt.y; let t = 1;
    if (dx < 0) t = Math.min(t, (M - pt.x) / dx); if (dx > 0) t = Math.min(t, (T.w - M - pt.x) / dx);
    if (dy < 0) t = Math.min(t, (M - pt.y) / dy); if (dy > 0) t = Math.min(t, (T.h - M - pt.y) / dy);
    t = Math.max(0, t);
    return { x: pt.x + dx * t, y: pt.y + dy * t, clipped: t < 1 };
  };
  const ends = [T.P(a, b + c, 0), T.P(0, b, a + c), T.P(a + b, 0, c)].map(clip);
  const vals = [a, b, c];
  ctx.save();
  ctx.setLineDash([4, 3]); ctx.lineWidth = 1.4;
  ends.forEach((e, i) => { ctx.strokeStyle = T.ax[i]; ctx.beginPath(); ctx.moveTo(pt.x, pt.y); ctx.lineTo(e.x, e.y); ctx.stroke(); });
  ctx.setLineDash([]);
  ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  const dark = !!(_asmAnalyze && _asmAnalyze.darkPlot);
  ends.forEach((e, i) => {
    const txt = (vals[i] * 100).toFixed(1).replace(/\.0$/, '') + '%';
    const tw = ctx.measureText(txt).width, bw = tw + 10, bh = 16;
    // At a real edge the pill sits just outside it (like the ticks); at the
    // canvas border it sits just inside, centred on where the line stops.
    let bx = e.clipped ? e.x - bw / 2 : (i === 0 ? e.x - bw - 6 : i === 1 ? e.x - bw / 2 : e.x + 6);
    let by = e.clipped ? e.y - bh / 2 : (i === 1 ? e.y + 6 : e.y - bh / 2);
    bx = Math.max(2, Math.min(T.w - bw - 2, bx)); by = Math.max(2, Math.min(T.h - bh - 2, by));
    ctx.fillStyle = dark ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.95)';
    ctx.strokeStyle = T.ax[i]; ctx.lineWidth = 1.2;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, 8); else ctx.rect(bx, by, bw, bh);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = T.ax[i]; ctx.textAlign = 'center';
    ctx.fillText(txt, bx + bw / 2, by + bh / 2 + 0.5);
  });
  ctx.restore();
}
function _asmDsClearReadoff() {
  if (_asmDsReadoffId == null) return;
  _asmDsReadoffId = null;
  _asmDrawDesignSpace();
}

// Hover card: name, then what the dot's position means, then one muted footer.
// On the ternary / 2-axis map the body is the axis ingredients' REAL wt% (the
// read-off pills already give their share of the three), in the axis colours.
// PCA axes are abstract, so there the body is the top of the recipe instead.
// No "click to open" line: the pointer cursor already says it.
function _asmDsTipHtml(best) {
  const A = _asmAnalyze, f = best.f;
  const star = best.fav ? `<span style="color:#f59e0b" title="${flMsg('ui.ds.favorite', null, "Favorite")}">★ </span>` : '';
  let body = '';
  const comps = (best.wt && _asmDsLastComps) || null;
  if (comps && comps.length === best.wt.length) {
    const col = _asmDsAxisColors(!!A.darkPlot, !!A.colorBlindMode);   // the dots name the plot's axes, in the plot's colors
    const fmt = v => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2).replace(/0$/, '')) + ' wt%';
    body = '<div style="margin-top:4px;border-top:1px solid rgba(148,163,184,0.3);padding-top:3px">'
      + comps.map((c, i) => `<div style="display:flex;justify-content:space-between;gap:14px">`
        + `<span><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${col[i]};margin-right:5px;vertical-align:0"></span>${esc(c.name)}</span>`
        + `<span style="opacity:0.8;font-variant-numeric:tabular-nums">${fmt(best.wt[i])}</span></div>`).join('')
      + '</div>';
  } else {
    if (best._compHtml === undefined) best._compHtml = _asmDsCompPreview(f);
    body = best._compHtml;
  }
  const key = A.dsColorKey || '';
  const colorNote = key === _ASM_DS_PROJ_KEY ? _asmDsProjName(f.projectId)
    : key === _ASM_DS_SPEC_KEY ? ({ pass: flMsg('ui.ds.all_in_spec', null, "All in spec"), fail: flMsg('ui.ds.out_of_spec', null, "Something out of spec"), none: flMsg('ui.ds.no_spec', null, "No spec / untested") })[_asmDsSpecStatus(f)]
    : (key && best.val != null) ? `${_asmDsColorLabel(key)} ${_asmDsFmtVal(key, best.val)}` : '';
  if (best._cost === undefined) best._cost = _asmDsCostText(f);
  const foot = [colorNote, best._cost].filter(Boolean).map(esc).join(' · ');
  return `<strong>${star}${esc(f.name || flMsg('ui.col.formula', null, "Formula"))}</strong>${body}`
    + (foot ? `<div class="q" style="margin-top:3px">${foot}</div>` : '');
}

function _asmDsHover(ev) {
  const tip = document.getElementById('asm-ds-tip');
  const cv = document.getElementById('asm-ds-canvas');
  if (!cv) return;
  // Drag-to-pan takes over from hover while the button is held.
  if (_asmDsDrag) {
    const dx = ev.clientX - _asmDsDrag.sx, dy = ev.clientY - _asmDsDrag.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) _asmDsMoved = true;
    _asmAnalyze.dsPanX = _asmDsDrag.px + dx;
    _asmAnalyze.dsPanY = _asmDsDrag.py + dy;
    cv.style.cursor = 'grabbing';
    if (tip) tip.style.display = 'none';
    _asmDrawDesignSpace();
    const btn = document.querySelector('.asm-ds-zoombtn'); if (btn) btn.textContent = flMsg('ui.ds.reset_view', null, "⤢ Reset view");
    return;
  }
  if (!tip || !_asmDsHit.length) return;
  const rect = cv.getBoundingClientRect();
  const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
  let best = null, bestD = 144; // 12px radius²
  for (const p of _asmDsHit) {
    const d = (p.x - mx) ** 2 + (p.y - my) ** 2;
    if (d < bestD) { bestD = d; best = p; }
  }
  if (!best) {
    const g = _asmDsGapPt, onGap = !!(g && (g.x - mx) ** 2 + (g.y - my) ** 2 < 196);
    const ni = !onGap && _asmDsArrows.length ? _asmDsArrowNameAt(mx, my) : null;
    const ai = ni != null ? ni : !onGap && _asmDsArrows.length ? _asmDsArrowAt(mx, my) : null;
    if (ai !== _asmDsArrowHot) { _asmDsArrowHot = ai; _asmDrawDesignSpace(); }
    if (onGap || ai != null) {
      const a = ai != null ? _asmDsArrows[ai] : null, A = _asmAnalyze;
      tip.innerHTML = onGap ? _asmDsGapTipHtml(g)
        : a.prop ? `<strong>${flMsg('ui.ds.rises_this_way', { p0: esc(a.name) }, "{{p0}} rises this way")}</strong><div class="q">${flMsg('ui.ds.r2_tip', { p0: Math.round(a.r2 * 100), p1: a.r2 < 0.15 ? flMsg('ui.ds.weak_lead', null, ", a weak lead") : '' }, "The map explains {{p0}}% of it{{p1}} · click to rank by it")}</div>`
        : `<strong>${esc(a.name)}</strong><div class="q">${flMsg('ui.ds.more_moves', null, "More moves a formula this way")} · ${ni != null ? flMsg('ui.ds.click_open', null, "click to open") : A.dsColorKey === 'ing:' + a.id ? flMsg('ui.ds.click_back', null, "click to go back") : flMsg('ui.ds.click_color', null, "click to colour by it")}</div>`;
      tip.style.display = 'block';
      const tw = tip.offsetWidth || 200, th = tip.offsetHeight || 60, W = cv.clientWidth, H = cv.clientHeight;
      tip.style.left = Math.max(4, Math.min(W - tw - 4, mx + 14)) + 'px';
      tip.style.top = Math.max(4, Math.min(H - th - 4, my - th - 10)) + 'px';
      cv.style.cursor = a ? 'pointer' : 'default';
      return;
    }
    tip.style.display = 'none'; cv.style.cursor = _asmDsZoomable ? 'grab' : 'default'; _asmDsClearReadoff(); return;
  }
  if (_asmDsArrowHot != null) { _asmDsArrowHot = null; _asmDrawDesignSpace(); best = _asmDsHit.find(p => p.f && best.f && p.f.id === best.f.id) || best; }
  cv.style.cursor = 'pointer';
  if (best.tern && best.f && _asmDsReadoffId !== best.f.id) {
    // Redraw clean, then overlay this dot's read-off (the redraw rebuilds the
    // hit list, so re-find the same formula in it).
    const fid = best.f.id;
    _asmDrawDesignSpace();
    best = _asmDsHit.find(p => p.f && p.f.id === fid) || best;
    _asmDsReadoffId = fid;
    _asmDsDrawReadoff(best);
  }
  tip.innerHTML = _asmDsTipHtml(best);
  tip.style.display = 'block';
  const tw = tip.offsetWidth || 200, th = tip.offsetHeight || 80, W = cv.clientWidth, H = cv.clientHeight, G = 14;
  // Ternary read-off lines leave the dot LEFT (horizontal), DOWN-RIGHT and
  // UP-RIGHT, so the only corners they never cross are up-left and down-left.
  // Try those first; elsewhere (scatter/PCA) above-right reads naturally.
  const spots = best.tern
    ? [[best.x - tw - G, best.y - th - G], [best.x - tw - G, best.y + G], [best.x + G, best.y - th - G], [best.x + G, best.y + G]]
    : [[best.x + G, best.y - th - G], [best.x + G, best.y + G], [best.x - tw - G, best.y - th - G], [best.x - tw - G, best.y + G]];
  const fits = ([x, y]) => x >= 4 && y >= 4 && x + tw <= W - 4 && y + th <= H - 4;
  const [tx, ty] = spots.find(fits) || spots[0];
  tip.style.left = Math.max(4, Math.min(W - tw - 4, tx)) + 'px';
  tip.style.top = Math.max(4, Math.min(H - th - 4, ty)) + 'px';
}

function _asmDsHoverEnd() {
  const tip = document.getElementById('asm-ds-tip');
  if (tip) tip.style.display = 'none';
  if (_asmDsArrowHot != null) { _asmDsArrowHot = null; _asmDrawDesignSpace(); }
  _asmDsClearReadoff();
  _asmDsDrag = null;   // end any pan if the pointer leaves the canvas
  const cv = document.getElementById('asm-ds-canvas');
  if (cv) cv.style.cursor = 'default';
}

// Click a dot → open that formula. Closes the Analyze overlay first so the
// formulation detail view is on top.
function _asmDsClick(ev) {
  if (_asmDsMoved) { _asmDsMoved = false; return; }   // that was a pan, not a click
  const cv = document.getElementById('asm-ds-canvas');
  if (!cv || !_asmDsHit.length) return;
  const rect = cv.getBoundingClientRect();
  const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
  let best = null, bestD = 225; // 15px radius²
  for (const p of _asmDsHit) { const d = (p.x - mx) ** 2 + (p.y - my) ** 2; if (d < bestD) { bestD = d; best = p; } }
  if (!best && _asmDsArrows.length) {
    const ni = _asmDsArrowNameAt(mx, my), ai = ni != null ? ni : _asmDsArrowAt(mx, my), a = ai != null ? _asmDsArrows[ai] : null;
    if (a && (ni != null || a.prop)) _asmDsArrowOpen(a); else if (a) _asmDsArrowClick(a);   // a name or a property opens; an ingredient's shaft colours by it
    return;
  }
  if (!best || !best.f || best.f._pasteRow) return;   // a pasted row has no record to open
  // Back from the formula returns to THIS plot: renderDoeMatrix honours
  // _reopenOnReturn and re-opens the Analyze overlay on the current view
  // (designspace). Same handoff the Designer's "Create formula" uses.
  _asmAnalyze._reopenOnReturn = true;
  // Remember which point we drilled from, so the plot flashes it on return —
  // the map can hold dozens of dots, and this shows the user exactly where they
  // came back to. Consumed once by _asmDsMaybeFlash after the next draw.
  _asmAnalyze._dsFlashFid = best.f.id;
  if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze();
  if (typeof navigate === 'function') navigate('formulation-detail', { id: best.f.id, tab: 'composition' });
}

// --- gap → DOE handoff -------------------------------------------------------

// Closed mixture? Across the scoped formulas, do the handed factor ingredients
// account for essentially the whole composition (their wt% sums to ~100%)? If so
// their proportions are constrained to sum to a constant — one can't rise without
// another falling — and a SCHEFFÉ mixture D-optimal is the statistically correct
// design. When the factors are only a slice of a larger fixed recipe (they cover
// well under 100%, other ingredients make up the rest), they behave as independent
// PROCESS variables, so a process D-optimal is right. Uses _asmIngredientMap (true
// flattened wt-%, sub-formulas transparent). Conservative threshold: a false
// "mixture" reshapes the whole design, so only near-total coverage trips it.
function _asmDsHandoffClosedMixture(factors, forms) {
  if (!Array.isArray(factors) || factors.length < 2) return false;
  if (!Array.isArray(forms) || !forms.length) return false;
  if (typeof _asmIngredientMap !== 'function') return false;
  const ids = factors.map(f => f && f.id).filter(Boolean);
  if (ids.length < 2) return false;
  let sum = 0, n = 0;
  for (const f of forms) {
    const m = _asmIngredientMap(f);
    if (!m || !m.size) continue;
    let s = 0;
    for (const id of ids) s += (m.get(id) || 0);
    sum += s; n++;
  }
  if (!n) return false;
  return (sum / n) >= 95;   // mean coverage ≈ 100% (tolerance for trace fixed components / rounding)
}

// The study's most typical formula: closest to the mean on every ingredient, among those in % that list all the factors
// on their own rows, plus something else to fill each run with. A kit (Part A + Part B) holds them inside its parts, so
// varying them would add them on top. null when none does.
function _asmDsTypicalBase(forms, factors) {
  if (typeof _asmIngredientMap !== 'function') return null;
  const ids = (factors || []).map(f => f && f.id).filter(Boolean);
  const own = f => (f.composition || []).filter(r => r && (r.ingredientId || r.formulationId)).map(r => r.ingredientId || r.formulationId);
  // In % or any amount the DOE base reads as wt% (26z); a carried part (a wick) is no filler.
  const okBase = f => { if (typeof _asmDoeBaseInfo !== 'function') return (f.composition || []).every(r => !r || !(r.ingredientId || r.formulationId) || (typeof _asmDoeIsPctUnit === 'function' ? _asmDoeIsPctUnit(r.unit) : true));
    const b = _asmDoeBaseInfo({ baseFormulaId: f.id, factors: [] }); return !!(b && !b.error); };
  const mixOwn = f => { const b = typeof _asmDoeBaseInfo === 'function' ? _asmDoeBaseInfo({ baseFormulaId: f.id, factors: [] }) : null; return b && !b.error ? b.rows.map(b.idOf) : own(f); };
  const maps = (forms || []).map(f => ({ f, m: _asmIngredientMap(f) })).filter(({ f, m }) => m && m.size && mixOwn(f).length > ids.length && ids.every(id => mixOwn(f).includes(id)) && okBase(f));
  if (!maps.length) return null;
  const keys = new Set(); maps.forEach(({ m }) => m.forEach((_, k) => keys.add(k)));
  const mean = new Map([...keys].map(k => [k, maps.reduce((s, { m }) => s + (m.get(k) || 0), 0) / maps.length]));
  const dist = (m) => [...keys].reduce((s, k) => s + Math.pow((m.get(k) || 0) - mean.get(k), 2), 0);
  return maps.slice().sort((a, b) => dist(a.m) - dist(b.m) || String(a.f.id).localeCompare(String(b.f.id)))[0].f;
}

// Seed the DOE generator with these axes at their observed ranges, then open it,
// so the user can design experiments into the white space they just saw. The
// generator keeps its own Pro gating from here on.
function _asmDsHandoff() {
  const pid = _asmDsActiveProjectId();
  if ((typeof _asmDsIsPaste === 'function' && _asmDsIsPaste(pid))) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designspace.message.toast.b9c4343769", { defaultValue: "The DOE generator designs with TTLab ingredients. Use Find the best recipe for a pasted table." }) : ('The DOE generator designs with TTLab ingredients. Use Find the best recipe for a pasted table.'))); return; }
  const pick = pid ? _asmDsResolve(pid) : { mode: 'none', comps: [] };
  if (pick.mode === 'none') { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designspace.message.toast.cb272dde28", { defaultValue: "Nothing to hand off yet." }) : ('Nothing to hand off yet.'))); return; }
  if (pick.roles) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designspace.message.toast.d1323d046b", { defaultValue: "Roles aren’t DOE factors — switch Axes to “Ingredients” to design the gap." }) : ('Roles aren’t DOE factors — switch Axes to “Ingredients” to design the gap.'))); return; }
  const forms = _asmDsScopeFormulas(pid);
  // Prefer gap-targeted ranges (a design centred on the emptiest reachable spot,
  // matching the marker on the map). In PCA mode the gap is full-dimensional (all
  // varying ingredients); otherwise it's over the shown 2–3. Fall back to the
  // observed envelope when there aren't enough points to locate a gap.
  const gap = pick.mode === 'pca' ? _asmDsComputeGapPCA(pid, pick) : _asmDsComputeGap(pick, forms);
  let factors, targeted;
  if (gap && gap.factors && gap.factors.length) {
    factors = gap.factors; targeted = true;
  } else if (pick.comps && pick.comps.length) {
    targeted = false;
    factors = pick.comps.map(c => {
      const obs = c.obs || (typeof _asmDoeGenObservedRange === 'function' ? _asmDoeGenObservedRange(c.id) : null) || { min: 0, max: 100 };
      const pad = Math.max(0.5, (obs.max - obs.min) * 0.15);
      return { id: c.id, low: Math.max(0, +(obs.min - pad).toFixed(3)), high: +(obs.max + pad).toFixed(3), unit: '%' };
    });
  }
  if (!factors || !factors.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designspace.message.toast.cb272dde28", { defaultValue: "Nothing to hand off yet." }) : ('Nothing to hand off yet.'))); return; }
  try { if (window.flTrackOnce) window.flTrackOnce('design_space_gap_to_doe', { targeted: !!targeted, mode: pick.mode }); } catch (_) {}   // once per browser (events audit)
  if (typeof _asmDoeGen !== 'undefined') {
    // scope Suggest to this family; a matrix scope uses its most common project
    let proj = pid;
    if (_asmDsIsMatrix(pid)) {
      const cnt = new Map(); forms.forEach(f => { if (f.projectId) cnt.set(f.projectId, (cnt.get(f.projectId) || 0) + 1); });
      proj = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    }
    _asmDoeGen.projectId = proj;
  }
  // Land on D-optimal: it builds runs INSIDE the gap's box for a chosen budget,
  // which is exactly what "fill this untested region efficiently" wants — and it
  // is the design worth showing off (a Pro feature, so Free lands here and sees
  // the locked option, the natural upsell). The generator's defaults (12 runs)
  // give a coherent, previewable state; users refine from there.
  //
  // Pick the D-optimal MODEL from the chemistry: when the handed factors close
  // the composition (a mixture — their wt% sums to ~100%), a Scheffé mixture
  // D-optimal is the correct design (proportions constrained to sum to a
  // constant), so seed scheffe-quadratic and let _asmDoeGenApplyRecommendation
  // flip on mixtureMode + a balance factor. Otherwise the factors are process
  // variables → the process quadratic+interactions model. Set the model
  // EXPLICITLY in both branches so a prior handoff can't leave a stale mixture
  // model (or a stale mixtureMode) behind.
  const closedMix = _asmDsHandoffClosedMixture(factors, forms);
  // Part of a recipe (3 of 6 ingredients): the study's most typical formula holds the rest, or each run totals 31–52%.
  const base = closedMix ? null : _asmDsTypicalBase(forms, factors);
  if (typeof _asmDoeGenApplyRecommendation === 'function') {
    _asmDoeGenApplyRecommendation({
      factors, designType: 'dopt',
      params: { doptModel: closedMix ? 'scheffe-quadratic' : 'quadratic-int' },
      ...(base ? { baseFormulaId: base.id } : {}),
    });
  }
  if (!closedMix && typeof _asmDoeGen !== 'undefined') {
    // Process design → make sure a previous mixture handoff didn't leave the
    // sum-to-100 balance constraint armed.
    _asmDoeGen.mixtureMode = false;
    _asmDoeGen.balanceFactorId = '';
    if (!base) { _asmDoeGen.baseFormulaId = ''; _asmDoeGen.baseBalanceId = ''; }
  }
  if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze();
  // Round-trip: if the user cancels the generator (Cancel / ✕ / Esc / backdrop —
  // anything short of Save), drop them back on the Design Space they came from.
  // showModal fires onCancel on every non-save dismissal, never on a real Save.
  if (typeof toast === 'function') {
    toast(!targeted ? flMsg('ui.ds.seeded_ranges', null, "DOE seeded from your observed ranges.")
      : gap.interior ? flMsg('ui.ds.seeded_interior', null, "DOE seeded to target the interior gap (the magenta marker).")
      : flMsg('ui.ds.seeded_frontier', null, "DOE seeded to target a frontier gap — just beyond your current range."));
  }
  if (typeof asmOpenDoeGenerator === 'function') asmOpenDoeGenerator({ from: 'designspace', onCancel: () => _asmDsReopen(pid) });
}

// Re-open the Analyze overlay on the Design Space view (the generator's cancel
// round-trip). Project/colour selections live on _asmAnalyze, so they survive.
function _asmDsReopen(projectId) {
  if (projectId && !_asmDsIsMatrix(projectId)) _asmAnalyze.dsProjectId = projectId;
  _asmAnalyze.open = true;
  _asmAnalyze.view = 'designspace';
  if (typeof _asmRenderAnalyze === 'function') _asmRenderAnalyze();
}

// --- Ask AI: hand the assistant the COMPUTED map -----------------------------
// A raw "here are my formulas" prompt makes the AI re-derive the analysis (and
// get it approximately). This instead passes the FINISHED map — the varying
// ingredients with their observed ranges, the emptiest reachable gap it should
// target (the same one the marker/handoff use), and, when ≥3 ingredients vary,
// the PCA axes with their loadings + variance — so the answer is exact. The AI
// drawer (z-index 250) docks beside the Analyze overlay (200), which reflows
// left, so the map stays visible next to the answer — no need to close it.
// Pro-gated on ai.analysis, exactly like the DOE Designer's Ask AI.
function _asmDsAskAI() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) {
    if (typeof proUpsell === 'function') proUpsell('ai.analysis');
    return;
  }
  const pid = _asmDsActiveProjectId();
  if (!pid) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designspace.message.toast.d8eeca107d", { defaultValue: "Nothing to analyze yet." }) : ('Nothing to analyze yet.'))); return; }
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast(flMsg('ui.find.set_ai_key', null, "Set an AI key first. Open the AI assistant and click the settings icon."));
    return;
  }
  const pick = _asmDsResolve(pid);
  if (pick.mode === 'none') { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designspace.message.toast.642caedf1f", { defaultValue: "Not enough variation to analyze yet." }) : ('Not enough variation to analyze yet.'))); return; }
  const project = (db.projects || []).find(p => p.id === pid);
  const forms = _asmDsScopeFormulas(pid);

  // Varying ingredients + observed ranges (the ranked axes of the space).
  const varying = (typeof _asmDoeGenFactorCandidates === 'function') ? _asmDsCands(pid) : [];
  const fmtRange = (o) => (typeof _asmDoeGenFmtPctRange === 'function')
    ? _asmDoeGenFmtPctRange(o.min, o.max) : `${(+o.min).toFixed(2)}–${(+o.max).toFixed(2)}%`;
  const varyLines = varying.slice(0, 10).map((c, i) =>
    `${flMsg('ui.ds.ai_vary_line', { p0: i + 1, p1: c.name, p2: fmtRange(c.obs), p3: (+c.obs.mean).toFixed(2), p4: c.obs.n, p5: c.obs.n === 1 ? flMsg('ui.ds.noun_formula_one', null, "formula") : flMsg('ui.ds.noun_formula_many', null, "formulas") }, "{{p0}}. {{p1}}: {{p2}} (mean {{p3}}%, in {{p4}} {{p5}})")}`);

  // The untested gap — same computation as the marker + the DOE handoff.
  const gap = pick.mode === 'pca' ? _asmDsComputeGapPCA(pid, pick) : _asmDsComputeGap(pick, forms);
  let gapText = '';
  if (gap && gap.factors && gap.factors.length) {
    const nameOf = (id) => (varying.find(c => c.id === id) || {}).name
      || (typeof _asmDsIngName === 'function' ? _asmDsIngName(id) : (((db.ingredients || []).find(i => i.id === id) || {}).name || id));
    const lines = gap.factors.map(f => `  - ${nameOf(f.id)}: ${f.low}–${f.high}%`).join('\n');
    gapText = `${flMsg('ui.ds.ai_gap_head', { p0: gap.interior ? flMsg('ui.ds.ai_gap_interior_upper', null, "INTERIOR") : flMsg('ui.ds.ai_gap_frontier_word', null, "frontier") }, "Biggest untested {{p0}} gap — a combination ")}`
      + `${gap.interior ? flMsg('ui.ds.ai_gap_interior_desc', null, "bracketed by existing formulas on every axis but never made") : flMsg('ui.ds.ai_gap_frontier_desc', null, "just beyond the current cluster")} `
      + `${pick.mode === 'pca' ? flMsg('ui.ds.ai_gap_dims_pca', null, "(full-dimensional, across all varying ingredients)") : flMsg('ui.ds.ai_gap_dims_top', { p0: gap.factors.length }, "(over the top {{p0}} axes)")}:\n${lines}`;
  }

  // PCA axes + loadings (whenever ≥3 ingredients vary), regardless of view mode.
  const pca = (pick.mode === 'pca') ? pick.pca
    : (varying.length >= 3 && typeof _asmDsPCA === 'function' ? _asmDsPCA(forms, varying.map(c => c.id)) : null);
  let pcaText = '';
  if (pca) {
    const load = (which) => (typeof _asmDsTopLoadings === 'function' ? _asmDsTopLoadings(pca, which, 4) : [])
      .map(l => `${l.w >= 0 ? '+' : '−'}${l.name}`).join(', ');
    const scree = (pca.varAll || []).map((v, i) => `PC${i + 1} ${Math.round(v * 100)}%`).join(', ');
    pcaText = `${flMsg('ui.ds.ai_pca_head', { p0: pca.ids.length }, "PCA of all {{p0}} varying ingredients (each standardized so scale doesn't dominate):")}\n`
      + `${flMsg('ui.ds.ai_pca_pc1', { p0: pca.ax[0], p1: Math.round(pca.var1 * 100), p2: load(1) }, "  - PC{{p0}} ({{p1}}% of variance): {{p2}}")}\n`
      + `${flMsg('ui.ds.ai_pca_pc2', { p0: pca.ax[1], p1: Math.round(pca.var2 * 100), p2: load(2) }, "  - PC{{p0}} ({{p1}}%): {{p2}}")}\n`
      + `${flMsg('ui.ds.ai_pca_scree', { p0: scree }, "  - Variance by axis: {{p0}}")}`;
  }

  const colorKey = _asmAnalyze.dsColorKey || '';
  const parts = [];
  let head = `${flMsg('ui.ds.ai_head', null, "I'm looking at TTLab's Design Space map")}`;
  if (project) head += `${flMsg('ui.ds.ai_for_project', { p0: project.name }, " for the \"{{p0}}\" project")}`;
  else if (_asmDsIsMatrix(pid)) { const k = _asmDsScopeProjectIds(pid).length; head += `${flMsg('ui.ds.ai_for_matrix', { p0: k, p1: k === 1 ? flMsg('ui.ds.noun_project_one', null, "project") : flMsg('ui.ds.noun_project_many', null, "projects") }, " for a DOE Matrix selection spanning {{p0}} {{p1}}")}`; }
  head += `${flMsg('ui.ds.ai_head_tail', { p0: forms.length, p1: forms.length === 1 ? flMsg('ui.ds.noun_formula_one', null, "formula") : flMsg('ui.ds.noun_formula_many', null, "formulas") }, " ({{p0}} {{p1}}). Below is the COMPUTED analysis of where I've already formulated — reason from these exact numbers, don't re-derive them.")}`;
  parts.push(head);
  if (varyLines.length) parts.push(`${flMsg('ui.ds.ai_vary_header', null, "Ingredients that vary, most-varying first (observed wt% ranges):")}\n${varyLines.join('\n')}`);
  if (gapText) parts.push(gapText);
  if (pcaText) parts.push(pcaText);
  if (colorKey) parts.push(`${flMsg('ui.ds.ai_colored_by_key', { p0: colorKey.startsWith('param:') ? flMsg('ui.ds.ai_measured_property', { p0: _asmDsColorLabel(colorKey) }, "the measured property \"{{p0}}\"") : _asmDsColorLabel(colorKey).toLowerCase() }, "The map is currently colored by {{p0}}.")}`);
  if (pick.roles) parts.push(`${flMsg('ui.ds.ai_roles_axes', { p0: pick.comps.map(c => c.name).join(', ') }, "The axes are ROLES — each formula's ingredients summed by their primary Function: {{p0}}.")}`);
  parts.push(flMsg('ui.ds.ai_question', null, "Based on this map: what does the structure tell me (clusters, correlated ingredients, what I've under-explored), and what should I formulate next? If the untested gap is worth running, say why and suggest a concrete recipe or a small DOE around it."));
  const prompt = parts.join('\n\n');


  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast(flMsg('ui.find.ai_unavailable', null, "AI assistant unavailable.")); return; }
    inp.value = prompt;
    if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
  }));
}
