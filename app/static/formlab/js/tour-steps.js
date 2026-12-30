var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// FORMLAB TOUR — chapters and steps
// ------------------------------------------------------------
// Data for js/tour-engine.js. One chapter per entry in TOUR_CHAPTERS; each step:
//   id        unique within the chapter (tour_step events use it)
//   title/body  copy (body may contain engine-authored HTML; never user input)
//   route     view to open first: 'projects' | ['batch-detail', id] | (ctx, h) => …
//   before    (ctx, h) => … runs after route (open a modal, prefill a field)
//   target    CSS selector for the one thing to use; none = centred dialog
//             A stable id where the app has one, data-tour="…" otherwise. Static
//             targets are checked in CI by scripts/check-tour-anchors.js.
//   mode      'next' (Next button) | 'click' (advance on click) | 'wait' (advance when until() is true)
//   until     (ctx, h) => boolean — the DATA says the step is done
//   optional  Next works even when until() is false (field can stay blank)
//   allow     extra selectors that stay clickable (e.g. the whole modal)
//   autofill  (ctx, h) => … what Skip step does: a preset, so later steps still work
//   after     (ctx, h) => … runs when the step completes normally
// ctx persists across reloads: it holds the ids of what the visitor created.
// Plan: docs/WELCOME_POPUP_PLAN.md → "TTLab Tour" → Chapters.
// ============================================================

const TS_SAVE = '#modal-backdrop .modal-footer .btn-primary';

// The ingredient the Tour makes. The ingredient form has a soft duplicate-name
// gate ("Save anyway?"), and it fired on a second run through the chapter, over
// the record the first run had left behind. _tsEnsureNamed below is the real
// fix; this name is just one the seeded library doesn't carry either.
// The Core loop's ingredient comes from the example library (Jun 2026-10-22):
// Shea butter is in it (Mango butter was not), it fits the tour's "Moisturizer
// launch" project, and it is not in the sample lab, so importing it creates a
// record the later steps can use.
const TS_ING = 'Shea butter';
const TS_ING_KEY = 'shea-butter';

// Reuse what an earlier run (or the visitor) already made under this name,
// rather than stacking up copies each time a chapter is taken again.
// The tour's ingredient, made the way the example picker makes it when the
// library is loaded (same fields, exampleKey kept), else by name only.
function _tsEnsureExampleIng() {
  const list = (typeof db !== 'undefined' && db && db.ingredients) || [];
  const hit = list.find(r => r && (r.exampleKey === TS_ING_KEY || String(r.name || '').trim().toLowerCase() === TS_ING.toLowerCase()));
  if (hit) return hit;
  const ex = (typeof _ingExCache !== 'undefined' && _ingExCache && _ingExCache.ingredients || []).find(e => e.key === TS_ING_KEY);
  if (ex && typeof createIngredient === 'function') {
    return createIngredient({ exampleKey: ex.key, name: ex.name, ingredientClass: ex.ingredientClass || '', function: ex.function || '',
      cas: ex.cas || '', chemicalName: ex.chemicalName || ex.name, aliases: ex.inci ? [ex.inci] : [], ...(ex.inci ? { inci: ex.inci } : {}), state: ex.state || '',
      density: ex.density != null ? ex.density : null, densityUnit: 'g/mL', ...(ex.mw != null ? { mw: ex.mw } : {}), notes: ex.notes || '' });
  }
  return createIngredient({ name: TS_ING, exampleKey: TS_ING_KEY });
}

function _tsEnsureNamed(coll, name, make) {
  const list = (typeof db !== 'undefined' && db && db[coll]) || [];
  const hit = list.find(r => r && String(r.name || '').trim().toLowerCase() === String(name).toLowerCase());
  return hit || make();
}

// The app can raise a confirm of its own over a step (the duplicate-name gate).
// A preset has already settled the record, so take the prompt away instead of
// leaving it stranded on screen.
function _tsDismissConfirm() {
  try {
    if (typeof _closeConfirmAction === 'function') _closeConfirmAction();
    else document.getElementById('confirm-action-backdrop')?.remove();
  } catch (_) {}
}

// The ingredient form ships its long tail collapsed (Sourcing, Safety, Cost and
// the rest), so a field like the supplier is in the DOM at 0x0 with nothing to
// spotlight. The deep-dive steps are a tour OF those fields, so open them all.
function _tsExpandIngForm() {
  try { if (typeof expandAllIngFormSections === 'function') expandAllIngFormSections(); } catch (_) {}
}

// ---- DOE Matrix helpers -----------------------------------------------------
// The DOE walkthrough drives the screen it is describing: Analyze vs Generate,
// the analysis workspace, and which plot is on. All of it is view state, which
// is what makes it safe in the read-only chapter.
function _tsDoeMode(tab) {
  try { if (typeof setAsmMatrixTab === 'function') setAsmMatrixTab(tab); } catch (_) {}
}
function _tsDoeOpenAnalyze() {
  try {
    if (!document.getElementById('asm-analyze-overlay') && typeof asmOpenScatter === 'function') asmOpenScatter();
  } catch (_) {}
}
// A DOE view stop's target. When the header runs out of room the view tabs fold
// into one dropdown (.is-narrow, or any window up to 1024 px), and a stop aimed at
// the hidden tab fell through to "didn't load". A selector, so the engine's wait
// loop re-reads the state as the view settles.
function _tsDoeTab(v) {
  return () => (window.innerWidth <= 1024
    ? '.asm-analyze-overlay .fl-dd-viewswitch'
    : `.asm-analyze-overlay:not(.is-narrow) [data-tour="doe.view.${v}"], .asm-analyze-overlay.is-narrow .fl-dd-viewswitch`);
}
// Resuming mid-chapter (Continue, a reload) can reach a view stop with the study
// filter set but the matrix still holding the rows from before it: every Analyze
// view, and the Designer's fit, then ran on the wrong data. Rebuild it first.
function _tsDoeEnsureStudy() {
  try {
    const n = _tsDoeStudyIds().length;
    if (!n || (typeof _asmState !== 'undefined' && (_asmState.rows || []).length === n)) return;
    _tsDoeClose(); _tsDoeScope();
    if (typeof navigate === 'function') navigate('doe-matrix');
  } catch (_) {}
}
function _tsDoeView(v) {
  _tsDoeEnsureStudy();
  _tsDoeOpenAnalyze();
  try { if (typeof asmAnalyzeSetView === 'function') asmAnalyzeSetView(v); } catch (_) {}
}

// UI a step opened for itself must not follow the visitor to the next stop.
// The DOE Analyze workspace is the worst case: it floats above EVERY view, so
// left open it covered each later step's target — Generate, Save view, and the
// next section entirely — while the dialog pointed at something hidden under it.
// setAsmMatrixTab() and navigate() both leave it up, so the Tour closes it.
function _tsDoeClose() {
  try { if (document.getElementById('asm-analyze-overlay') && typeof asmCloseAnalyze === 'function') asmCloseAnalyze(); } catch (_) {}
}
function _tsCloseTransient() {
  _tsDoeClose();
  try { if (document.getElementById('modal-backdrop') && typeof closeModal === 'function') closeModal(); } catch (_) {}
}

function _tsFirst(coll, pred) {
  const list = (typeof db !== 'undefined' && db && db[coll]) || [];
  return list.find(r => r && (!pred || pred(r))) || null;
}

// A "fill the form, then Save" step. Advances when a new record appears in
// `coll`; Skip clicks Save for the visitor, or creates the record if the form
// is gone, so the ids later steps need always exist.
function _tsSaveStep(o) {
  return {
    id: o.id, title: o.title || flMsg('ui.tour.save_it', null, "Save it"),
    body: o.body || flMsg('ui.tour.click_save', null, "Click <strong>Save</strong>."),
    target: TS_SAVE, mode: 'wait', hint: flMsg('ui.tour.hint_saved', null, "The tour moves on once it’s saved."),
    // The form stays usable at Save (build 34l): when the app refuses a save
    // ("Add at least one ingredient…", a test with no values) the visitor has
    // to be able to fix the field it names. With only Save let through, a
    // refused save was a dead end.
    allow: o.allow || ['#modal-backdrop'],
    before: o.before,
    until: (ctx, h) => { const r = h.created(o.coll); if (r) { ctx[o.key] = r.id; return true; } return false; },
    autofill: async (ctx, h) => {
      if (o.prefill) { try { await o.prefill(ctx, h); } catch (_) {} }
      if (h.q(TS_SAVE)) { h.click(TS_SAVE); await h.wait(350); }
      _tsDismissConfirm();
      let r = h.created(o.coll);
      if (!r && o.ensure) r = o.ensure(ctx, h);
      if (r) ctx[o.key] = r.id;
      if (h.modalOpen()) h.closeModal();
    },
  };
}

function _tsNav(id, navId, view, title, body) {
  return { id, title, body, target: '#' + navId, mode: 'click', hint: flMsg('ui.tour.hint_sidebar', null, "Click it in the sidebar."),
    // Moving to a new area: clear what the last stop left open, or it covers this one.
    before: () => _tsCloseTransient(),
    autofill: (ctx, h) => h.go(view) };
}

// ---- Chapter 2: the read-only Showcase snapshot -----------------------------------
// The visitor's own Tour records are set aside for Analyze; saving is off, and
// everything comes back on leaving. A reload mid-chapter re-enters from the
// IndexedDB copy, which the blocked saves never touched.
let _tsStash = null;
async function _tsReadOnlyEnter() {
  if (window.__flTourReadOnly) return;
  _tsStash = (typeof serializeDb === 'function') ? serializeDb() : JSON.stringify(db);
  window.__flTourReadOnly = true;
  applyDataset(buildShowcaseDemo());
  delete db.assembler;
  try { if (typeof _demoBootstrapLibraries === 'function') await _demoBootstrapLibraries(db); } catch (_) {}
  if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
}
// ---- Chapter 2's DOE study (build 34r) -------------------------------------------------
// The Showcase lab has no DOE study (24 formulas across 9 industries), so the
// DOE Matrix walkthrough ran over unrelated products: a heatmap of ±1.00 from
// three rows, an empty contour, a Designer that declined. The chapter adds the
// Large DOE demo's 60-run paint study to its read-only lab and scopes the matrix
// to it. Leaving the chapter restores the stash, which takes it back out.
const TS_DOE_PROJECT = 'Interior Architectural Paint — DOE';
const TS_DOE_OUTPUT = 'Opacity (contrast ratio)';
function _tsDoeStudyIds() {
  const p = (db.projects || []).find(x => x && x.name === TS_DOE_PROJECT);
  return p ? (db.formulations || []).filter(f => f && f.projectId === p.id).map(f => f.id) : [];
}
function _tsAddDoeStudy() {
  if (_tsDoeStudyIds().length || typeof _generateLargeDemo !== 'function') return;
  const raw = _generateLargeDemo();
  const proj = (raw.projects || []).find(p => p.name === TS_DOE_PROJECT); if (!proj) return;
  const forms = raw.formulations.filter(f => f.projectId === proj.id);
  const fIds = new Set(forms.map(f => f.id));
  const bats = raw.batches.filter(b => fIds.has(b.formulationId)); const bIds = new Set(bats.map(b => b.id));
  const sams = raw.samples.filter(x => bIds.has(x.batchId) || fIds.has(x.formulationId)); const sIds = new Set(sams.map(x => x.id));
  const tests = raw.testResults.filter(t => sIds.has(t.sampleId) || bIds.has(t.batchId) || fIds.has(t.formulationId));
  const ingIds = new Set(forms.flatMap(f => (f.composition || []).map(c => c.ingredientId)));
  const pack = {
    projects: [proj], ingredients: raw.ingredients.filter(i => ingIds.has(i.id)),
    templates: raw.templates.filter(t => tests.some(x => x.templateId === t.id)),
    formulations: forms, batches: bats, samples: sams, testResults: tests,
    doeDesigns: (raw.doeDesigns || []).filter(d => d && (d.projectId === proj.id || (d.formulationIds || []).some(id => fIds.has(id)))),
  };
  // Same -LD- uid namespace as the Settings loader, so its FORM-0001 can't read
  // as the Showcase's FORM-0001; ids already present are reused, never doubled.
  const ns = u => (typeof u === 'string' ? u.replace(/^([A-Z]+)-(\d+)$/, '$1-LD-$2') : u);
  Object.keys(pack).forEach(k => {
    if (!Array.isArray(db[k])) db[k] = [];
    const have = new Set(db[k].map(r => r && r.id));
    pack[k].forEach(r => { if (r.uid) r.uid = ns(r.uid); if (!have.has(r.id)) db[k].push(r); });
  });
  if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
}
// Rows = the study's 60 formulas. db.assembler is device-local view state.
function _tsDoeScope() {
  const ids = _tsDoeStudyIds(); if (!ids.length) return;
  try {
    const asm = (typeof asmInit === 'function') ? asmInit() : (db.assembler = db.assembler || {});
    asm.filterFormulationIds = ids.slice();
    asm.rowGrain = 'formulation';
  } catch (_) {}
}
// Latest opacity per study formula, for Find and Compare.
function _tsDoeOutputByFormula() {
  const ids = new Set(_tsDoeStudyIds());
  const sampleF = new Map((db.samples || []).map(x => [x.id, x.formulationId]));
  const out = new Map();
  (db.testResults || []).forEach(t => {
    const f = t.formulationId || sampleF.get(t.sampleId); if (!ids.has(f)) return;
    (t.measurements || []).forEach(m => {
      if (!m || m.parameter !== TS_DOE_OUTPUT) return;
      const v = parseFloat(m.value); if (!isFinite(v)) return;
      const d = String(t.testDate || '');
      const cur = out.get(f); if (!cur || d >= cur.d) out.set(f, { v, d });
    });
  });
  return out;
}
// Find by Results: the study, opacity at or above its 0.95 spec.
function _tsFindSetup() {
  const p = (db.projects || []).find(x => x && x.name === TS_DOE_PROJECT);
  if (typeof _frState === 'undefined') return;
  _frState.grain = 'formulation';
  _frState.scope = { projects: p ? [p.id] : [], panels: [], statuses: [], instruments: [], conditions: [], dateFrom: '', dateTo: '' };
  _frState.criteria = [{ param: TS_DOE_OUTPUT, agg: 'latest', min: '0.95', max: '' }];
}
// Compare: the study's lowest, middle and highest opacity runs.
function _tsCompareIds() {
  const rows = [..._tsDoeOutputByFormula().entries()].sort((a, b) => a[1].v - b[1].v);
  if (rows.length < 3) return rows.map(r => r[0]);
  return [rows[0][0], rows[rows.length >> 1][0], rows[rows.length - 1][0]];
}

function _tsReadOnlyLeave() {
  _tsSoapOrig = null;
  if (!window.__flTourReadOnly) return;
  if (_tsStash) { try { applyDataset(JSON.parse(_tsStash)); } catch (_) {} _tsStash = null; }
  window.__flTourReadOnly = false;
  if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
  try { if (typeof navigate === 'function') navigate('dashboard'); } catch (_) {}
}

// ---- Your chemistry: the soap path (16 Dec) -------------------------------------------
// The Showcase has no soap, so the chapter adds data/industry-soap.json to its read-only lab.
// Its ids are not in the Showcase; uids take an -SO- namespace so its FORM-0001 can't read as
// the Showcase's. Leaving restores the stash, which takes it back out.
async function _tsAddSoap() {
  if ((db.formulations || []).some(f => f && f.id === 'form-flag')) return;
  let ds;
  try { const r = await fetch('data/industry-soap.json', { cache: 'reload' }); if (!r.ok) return; ds = await r.json(); } catch (_) { return; }
  const d = (ds && ds.data) || ds || {};
  const ns = u => (typeof u === 'string' ? u.replace(/^([A-Z]+)-(\d+)$/, '$1-SO-$2') : u);
  ['projects', 'ingredients', 'formulations', 'batches', 'samples', 'testResults', 'templates'].forEach(k => {
    if (!Array.isArray(d[k]) || !d[k].length) return;
    if (!Array.isArray(db[k])) db[k] = [];
    const have = new Set(db[k].map(r => r && r.id));
    d[k].forEach(r => { if (!r || have.has(r.id)) return; const c = JSON.parse(JSON.stringify(r)); if (c.uid) c.uid = ns(c.uid); db[k].push(c); });
  });
  if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
}
// The palm-free what-if: palm's share moves onto coconut (in memory; saving is off in the chapter).
let _tsSoapOrig = null;
function _tsSoapSwap(on) {
  const f = (db.formulations || []).find(x => x && x.id === 'form-flag'); if (!f) return;
  if (!_tsSoapOrig) _tsSoapOrig = { name: f.name, comp: JSON.parse(JSON.stringify(f.composition || [])) };
  if (!on) { f.name = _tsSoapOrig.name; f.composition = JSON.parse(JSON.stringify(_tsSoapOrig.comp)); return; }
  const comp = JSON.parse(JSON.stringify(_tsSoapOrig.comp));
  const palm = comp.findIndex(c => c.ingredientId === 'ing-palm'), coco = comp.find(c => c.ingredientId === 'ing-coco');
  if (palm < 0 || !coco) return;
  coco.amount = +(parseFloat(coco.amount) + parseFloat(comp[palm].amount)).toFixed(2);
  comp.splice(palm, 1);
  f.composition = comp; f.name = _tsSoapOrig.name.replace(/ — Lavender$/, ' — Lavender, Palm-Free');
}
// Swap (or put back), then redraw the page the step just routed to.
function _tsSoapShow(on) {
  const f = (db.formulations || []).find(x => x && x.id === 'form-flag');
  const was = f && f.name;
  _tsSoapSwap(on);
  if (f && f.name !== was && typeof renderFormulationDetail === 'function') renderFormulationDetail(f.id);
}

// ---- Your industry: food and fragrance (16 Dec) ---------------------------------------
// Open the tab a step talks about; a region or category set here is a what-if in the read-only lab.
function _tsFoodTab(region) {
  const f = (db.formulations || []).find(x => x && x.id === 'form-protein-shake'); if (!f) return;
  if (typeof switchFormTab === 'function') switchFormTab('label');
  if (region && ((f.label || {}).region || 'us') !== region && typeof flNlSet === 'function') flNlSet(f.id, 'region', region);
}
function _tsFragTab(fid, category) {
  const f = (db.formulations || []).find(x => x && x.id === fid); if (!f) return;
  if (category && f.ifraCategory !== category && typeof flFrSet === 'function') flFrSet(fid, 'category', category);
  const cur = document.getElementById('tab-fragrance');
  if (cur && cur.dataset.fid === fid && typeof switchFormTab === 'function') switchFormTab('fragrance');
}

// ---- Chapter 4: the scripted assistant -------------------------------------------------
function _tsViscosityParam() {
  const names = new Set();
  ((typeof db !== 'undefined' && db && db.testResults) || []).forEach(t => (t.measurements || []).forEach(m => m && m.parameter && names.add(m.parameter)));
  return [...names].find(n => /viscosity/i.test(n)) || [...names][0] || '';
}
const TS_AI = [
  {
    q: flMsg('ui.tour.ai.q_viscosity', null, "Which formulas meet our viscosity spec?"),
    run: () => { const p = _tsViscosityParam(); if (p && typeof openFindByResultsFor === 'function') openFindByResultsFor(p); },
    a: () => `${flMsg('ui.tour.ai.a1_pre', null, "I opened **Find by Results** on “")}${_tsViscosityParam() || flMsg('ui.tour.ai.a1_fallback', null, "your measurements")}${flMsg('ui.tour.ai.a1_suf', null, "”. Set the range to your spec and every formula that meets it is listed, with the batches and tests behind it.")}`,
  },
  {
    q: flMsg('ui.tour.ai.q_doe', null, "What drives the results in our DOE study?"),
    run: () => { try { navigate('doe-matrix'); } catch (_) {} },
    a: () => flMsg('ui.tour.ai.a2', null, "I opened the **DOE Matrix**. Pick a response and choose **Analyze**: the assistant explains the fitted model in plain words, which factors matter, by how much, and how much to trust it."),
  },
  {
    q: flMsg('ui.tour.ai.q_next', null, "What should we test next?"),
    run: () => { try { navigate('doe-matrix'); } catch (_) {} },
    a: () => flMsg('ui.tour.ai.a3', null, "In the DOE Designer, **Suggest experiments** ranks the runs that would teach the model the most, so the next week of lab work goes where the uncertainty is."),
  },
];
// The chapter plays out in the REAL assistant drawer (build 34n): the question
// and its pre-written answer land in the drawer's own thread, rendered by its
// own markdown, and the answer's tool opens behind it. No model is called.
function flTourAiAsk(i) {
  const item = TS_AI[i]; if (!item) return;
  if (typeof openAiDrawer === 'function' && !document.querySelector('#ai-drawer.open')) openAiDrawer();
  try { item.run(); } catch (_) {}
  if (typeof _aiConversation !== 'undefined') {
    _aiConversation.push({ role: 'user', content: item.q });
    _aiConversation.push({ role: 'assistant', content: item.a(), actions: [] });
    if (typeof _aiRenderThread === 'function') _aiRenderThread(true);
  }
  window.__tsAiAsked = true;
}
function _tsAiChipsHtml() {
  return `<div class="ai-suggest-list ts-ai-chips">${TS_AI.map((x, i) => `<button type="button" class="btn btn-secondary btn-sm" style="font-size:12px;text-align:left;justify-content:flex-start" onclick="flTourAiAsk(${i})">${esc(x.q)}</button>`).join('')}</div>`;
}
// Drawer empty state on /tour: no key warning, just what this is + questions.
function _tsAiEmptyHtml() {
  return `<div class="ai-empty"><div class="ai-empty-intro"><strong>${flMsg('ui.tour.ai.preview', null, "Tour preview.")}</strong> ${flMsg('ui.tour.ai.empty_pre', null, "Pick a question: the answers are pre-written and the tool it names opens behind this panel. In your")} TTLab${flMsg('ui.tour.ai.empty_suf', null, ", the assistant answers from your own data with your own API key.")}</div>
    <div class="ai-suggest-label">${flMsg('ui.ai.try_asking', null, "Try asking")}</div>${_tsAiChipsHtml()}</div>`;
}
// Under an answer: the other questions stay one click away.
function _tsAiThreadTailHtml() {
  return `<div class="ai-empty" style="padding-top:6px"><div class="ai-suggest-label">${flMsg('ui.tour.ai.ask_another', null, "Ask another")}</div>${_tsAiChipsHtml()}</div>`;
}
function _tsAiReset() {
  window.__tsAiAsked = false;
  try { if (typeof _aiConversation !== 'undefined') _aiConversation.length = 0; } catch (_) {}
  try { if (typeof closeAiDrawer === 'function') closeAiDrawer(); } catch (_) {}
}

// ---- Chapter 5: mock screens (no sign-in exists in the Tour) ---------------------------
function flTourMock(action, arg) {
  if (action === 'mcp-create') {
    const list = document.getElementById('ftm-mcp'); if (!list) return;
    const id = Math.random().toString(16).slice(2, 6);
    list.insertAdjacentHTML('beforeend', `<div class="ftk-row" id="ftk-${id}"><code>fl_mcp_••••${id}</code><span class="ftk-meta">${flMsg('ui.tour.mock.readonly_just_now', null, "Read-only · just now")}</span><button type="button" class="ftk-btn" onclick="flTourMock('mcp-revoke','${id}')">${flMsg('ui.tour.mock.revoke', null, "Revoke")}</button></div>`);
  } else if (action === 'mcp-revoke') {
    const row = document.getElementById('ftk-' + arg); if (row) row.classList.add('ftk-revoked');
  } else if (action === 'member-remove') {
    const row = document.getElementById('ftw-' + arg); if (row) { row.classList.add('ftk-revoked'); const b = row.querySelector('button'); if (b) b.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.tour-steps.text.assigned.d4e2ceee73", { defaultValue: "Removed" }) : ('Removed')); }
  }
}

const TOUR_CHAPTERS = [
  // ============================ 1. Core loop ============================
  {
    id: 'core', title: flMsg('ui.tour.ch.core.title', null, "Core loop"), minutes: 8,
    blurb: flMsg('ui.tour.ch.core.blurb', null, "Build it yourself: a project, ingredients, a formula, a batch, a sample and a test."),
    doneText: flMsg('ui.tour.core.done_pre', null, "That’s the lab loop: ingredients → formula → batch → sample → test. Next, see what") + ' TTLab ' + flMsg('ui.tour.core.done_suf', null, "does with the results."),
    skipSection: (ctx) => {
      if (!ctx.projectId && typeof createProject === 'function') ctx.projectId = _tsEnsureNamed('projects', 'Moisturizer launch', () => createProject({ name: 'Moisturizer launch' })).id;
      if (!ctx.ingredientId && typeof createIngredient === 'function') ctx.ingredientId = _tsEnsureExampleIng().id;
      if (!ctx.formulaId && typeof createFormulation === 'function') ctx.formulaId = _tsEnsureFormula(ctx).id;
      if (!ctx.batchId && typeof createBatch === 'function') ctx.batchId = _tsEnsureBatch(ctx).id;
      if (!ctx.sampleId && typeof createSample === 'function') ctx.sampleId = _tsEnsureSample(ctx).id;
    },
    steps: [
      { id: 'intro', title: flMsg('ui.tour.core.intro.title', null, "Build it yourself"), mode: 'next', nextLabel: flMsg('ui.tour.core.intro.next', null, "Let’s go"),
        body: flMsg('ui.tour.core.intro.body', null, "You’ll make each record in the order a real lab does. Everything here is sample data in the Tour, so try anything. Press <strong>Next</strong> whenever you’d rather watch — it fills the step in for you.") },

      _tsNav('projects-nav', 'nav-projects', 'projects', flMsg('ui.tour.core.projects_nav.title', null, "Start with a project"), flMsg('ui.tour.core.projects_nav.body', null, "Projects group the formulas, batches and tests for one goal, like a product launch. Open <strong>Projects</strong>.")),
      { id: 'project-new', route: 'projects', target: '[data-tour="projects.new"]', mode: 'click',
        title: flMsg('ui.tour.core.project_new.title', null, "Create a project"), body: flMsg('ui.tour.core.project_new.body', null, "Click <strong>+ Project</strong>."),
        autofill: () => { if (typeof openProjectModal === 'function') openProjectModal(); } },
      { id: 'project-name', target: '#pm-name', mode: 'next',
        before: async (ctx, h) => { if (!h.q('#pm-name') && typeof openProjectModal === 'function') { openProjectModal(); await h.wait(150); } },
        title: flMsg('ui.tour.common.name_it', null, "Name it"), body: flMsg('ui.tour.core.project_name.body', null, "Give the project a name, like <em>Moisturizer launch</em>."),
        until: (ctx, h) => !!h.val('#pm-name'),
        autofill: (ctx, h) => h.setVal('#pm-name', 'Moisturizer launch') },
      { id: 'project-more', target: '#modal-backdrop .modal-body', mode: 'next', optional: true, pad: 0,
        title: flMsg('ui.tour.core.project_more.title', null, "Everything else is optional"), body: flMsg('ui.tour.core.project_more.body', null, "Client, lead, dates and custom fields help you sort projects later. Fill any you like, or leave them blank.") },
      _tsSaveStep({ id: 'project-save', coll: 'projects', key: 'projectId',
        ensure: (ctx) => _tsEnsureNamed('projects', 'Moisturizer launch', () => createProject({ name: 'Moisturizer launch' })) }),

      // Start loading the example library now (one ~67 KB file), so the
      // picker's search box is there when the next stop looks for it, even on
      // a slow connection.
      Object.assign(_tsNav('ing-nav', 'nav-ingredients', 'ingredients', flMsg('ui.tour.core.ing_nav.title', null, "Add an ingredient"), flMsg('ui.tour.core.ing_nav.body', null, "Your library holds every raw material once, so every formula uses the same data. Open <strong>Ingredients</strong>.")), {
        before: () => { _tsCloseTransient(); if (typeof _ingExLoad === 'function') _ingExLoad(); } }),
      // From the example library (33r): open it, search, tick, import. Typing a
      // name still works; the next stop says so and its deep dive uses the form.
      { id: 'ing-ex-open', route: 'ingredients', target: '[data-tour="ingredients.examples"]', mode: 'click',
        title: flMsg('ui.tour.core.ing_ex_open.title', null, "Start from the example library"),
        body: flMsg('ui.tour.core.ing_ex_open.body', null, "Most labs start here. <strong>Examples</strong> holds about 300 common raw materials and foods with their data filled in. Click it."),
        autofill: async () => { if (typeof openIngredientExamplesPicker === 'function') await openIngredientExamplesPicker(); } },
      { id: 'ing-ex-search', target: '#ing-ex-search', mode: 'next', allow: ['#modal-backdrop'],
        before: async (ctx, h) => {
          // The visitor's own click may still be loading the list: wait for it
          // (cached after the first fetch) before looking for the search box.
          if (typeof _ingExLoad === 'function') await _ingExLoad();
          if (!h.q('#ing-ex-search') && typeof openIngredientExamplesPicker === 'function') { await openIngredientExamplesPicker(); await h.wait(250); }
        },
        title: flMsg('ui.tour.core.ing_ex_search.title', null, "Find what you need"), body: flMsg('ui.tour.core.ing_ex_search.body', null, "Search by name, INCI, CAS or function. Type <em>shea</em>: a moisturizer needs a butter."),
        until: (ctx, h) => /shea/i.test(h.val('#ing-ex-search')),
        autofill: (ctx, h) => h.setVal('#ing-ex-search', 'shea') },
      { id: 'ing-ex-tick', target: `.ing-ex-row[data-key="${TS_ING_KEY}"]`, mode: 'wait', allow: ['#modal-backdrop'],
        before: (ctx, h) => { if (h.q('#ing-ex-search') && !/shea/i.test(h.val('#ing-ex-search'))) h.setVal('#ing-ex-search', 'shea'); },
        title: flMsg('ui.tour.core.ing_ex_tick.title', null, "Tick it"), body: `${flMsg('ui.tour.core.ing_ex_tick.pre', null, "Tick <strong>")}${TS_ING}${flMsg('ui.tour.core.ing_ex_tick.suf', null, "</strong>; the panel beside it shows what comes with it. On Pro, <strong>Starter set</strong> ticks a whole product type at once, like Body lotion.")}`,
        until: () => typeof _ingExSel !== 'undefined' && _ingExSel.has(TS_ING_KEY),
        autofill: () => { if (typeof _ingExToggle === 'function' && typeof _ingExSel !== 'undefined' && !_ingExSel.has(TS_ING_KEY)) _ingExToggle(TS_ING_KEY); } },
      _tsSaveStep({ id: 'ing-ex-import', coll: 'ingredients', key: 'ingredientId',
        title: flMsg('ui.tour.core.ing_ex_import.title', null, "Import it"), body: flMsg('ui.tour.core.ing_ex_import.body', null, "Click <strong>Import selected</strong>. Anything already in your library is skipped, so the list never doubles up."),
        prefill: (ctx, h) => { if (typeof _ingExSel !== 'undefined' && typeof _ingExToggle === 'function' && h.q('#ing-ex-search') && !_ingExSel.has(TS_ING_KEY)) _ingExToggle(TS_ING_KEY); },
        ensure: () => _tsEnsureExampleIng() }),
      { id: 'ing-choice', title: flMsg('ui.tour.core.ing_choice.title', null, "Go deeper on ingredients?"),
        body: flMsg('ui.tour.core.ing_choice.pre', null, "A material that isn\\u2019t in the library? <strong>+ Ingredient</strong> takes just a name, and you fill in the rest when you need it. Ingredients can carry class, supplier, structure and properties that") + ' TTLab ' + flMsg('ui.tour.core.ing_choice.suf', null, "uses in costs, calculations and DOE; the deeper look takes about a minute."),
        choices: [
          { label: flMsg('ui.tour.core.ing_choice.deeper', null, "Go deeper (recommended)"), primary: true },
          { label: flMsg('ui.tour.core.ing_choice.skip', null, "Skip to formulas"), step: 'form-nav' },
        ] },

      { id: 'deep-open', target: '#f-name', mode: 'next', optional: true,
        before: async (ctx, h) => {
          if (!h.q('#f-name') && typeof openIngredientModal === 'function') { openIngredientModal(); await h.wait(200); }
          _tsExpandIngForm();
          await h.wait(200);
          if (!h.val('#f-name')) h.setVal('#f-name', 'Glycerin (deep dive)');
          if (h.q('#f-cas') && !h.val('#f-cas')) h.setVal('#f-cas', '56-81-5');
        },
        title: flMsg('ui.tour.core.deep_open.title', null, "A second ingredient, with the details"),
        body: flMsg('ui.tour.core.deep_open.body', null, "The Tour has started <em>Glycerin</em> for you, so each field has something real to show.") },
      { id: 'deep-class', target: '#f-ingclass', mode: 'next', optional: true,
        title: flMsg('ui.tour.core.deep_class.title', null, "Ingredient class"), body: flMsg('ui.tour.core.deep_class.body', null, "The class decides which fields appear. Small molecules get structure and molecular weight; polymers, biologics and botanicals get their own.") },
      { id: 'deep-supplier', target: '#f-supplier', mode: 'next', optional: true,
        before: (ctx, h) => _tsExpandIngForm(),
        title: flMsg('ui.col.supplier', null, "Supplier"), body: flMsg('ui.tour.core.deep_supplier.body', null, "Suppliers feed pricing, lots and recall traces later."),
        autofill: (ctx, h) => h.setVal('#f-supplier', 'Acme Chemicals') },
      { id: 'deep-structure', target: '#f-smiles-row', mode: 'next', optional: true,
        before: (ctx, h) => {
          // A saved lookup result. The live structure fetch calls an outside
          // service that can be slow or fail, and the Tour must always work.
          if (h.q('#f-smiles') && !h.val('#f-smiles')) h.setVal('#f-smiles', 'C(C(CO)O)O');
          if (h.q('#f-mw') && !h.val('#f-mw')) h.setVal('#f-mw', '92.09');
        },
        title: flMsg('ui.tour.core.deep_structure.title', null, "Molecular structure"), body: flMsg('ui.tour.core.deep_structure.body', null, "Paste a SMILES, draw it, or fetch it by name or CAS. In the Tour the lookup is filled in from a saved result.") },
      { id: 'deep-props', target: '#f-density', mode: 'next', optional: true,
        title: flMsg('ui.tour.core.deep_props.title', null, "Single-value properties"), body: flMsg('ui.tour.core.deep_props.body', null, "Density, molecular weight, purity and Tg feed volume math, costs and the theoretical parameters on every formula. The other tabs are self-explanatory."),
        autofill: (ctx, h) => { if (!h.val('#f-density')) h.setVal('#f-density', '1.26'); } },
      _tsSaveStep({ id: 'deep-save', coll: 'ingredients', key: 'deepIngredientId',
        ensure: () => createIngredient({ name: 'Glycerin (deep dive)', cas: '56-81-5', smiles: 'C(C(CO)O)O', mw: 92.09, density: 1.26 }) }),

      _tsNav('form-nav', 'nav-formulations', 'formulations', flMsg('ui.tour.core.form_nav.title', null, "Now a formula"), flMsg('ui.tour.core.form_nav.body', null, "A formula is a recipe: ingredients and amounts. Open <strong>Formulas</strong>.")),
      { id: 'form-new', route: 'formulations', target: '[data-tour="formulas.new"]', mode: 'click',
        title: flMsg('ui.tour.core.form_new.title', null, "New formula"), body: flMsg('ui.tour.core.form_new.body', null, "Click <strong>+ Formula</strong>."),
        autofill: () => { if (typeof openFormulationModal === 'function') openFormulationModal(); } },
      { id: 'form-name', target: '#ff-name', mode: 'next',
        before: async (ctx, h) => { if (!h.q('#ff-name') && typeof openFormulationModal === 'function') { openFormulationModal(); await h.wait(200); } },
        title: flMsg('ui.tour.core.form_name.title', null, "Name the formula"), body: flMsg('ui.tour.core.form_name.body', null, "For example, <em>Daily moisturizer v1</em>."),
        until: (ctx, h) => !!h.val('#ff-name'),
        autofill: (ctx, h) => h.setVal('#ff-name', 'Daily moisturizer v1') },
      { id: 'form-project', target: '#ff-project', mode: 'next', optional: true,
        title: flMsg('ui.tour.core.form_project.title', null, "Add it to your project"), body: flMsg('ui.tour.core.form_project.body', null, "Pick the project you made a minute ago."),
        autofill: (ctx, h) => { if (ctx.projectId) h.setVal('#ff-project', ctx.projectId); } },
      { id: 'form-comp', target: '#ff-comp-section', mode: 'next', optional: true, allow: ['#modal-backdrop', '.fl-unit-combo-pop'],   // the section, not the tbody: '+ Add row' sits in the header above it, and the hole then grows as rows are added
        title: flMsg('ui.tour.core.form_comp.title', null, "Composition"), body: flMsg('ui.tour.core.form_comp.body', null, "Add ingredients with their wt%. The library is already stocked with sample ingredients, including the ones you just made. Add water last and click its <strong>⚖</strong> to make it the balance to 100%.") },
      _tsSaveStep({ id: 'form-save', coll: 'formulations', key: 'formulaId',
        prefill: (ctx, h) => { if (!h.val('#ff-name')) h.setVal('#ff-name', 'Daily moisturizer v1'); },
        ensure: (ctx) => _tsEnsureFormula(ctx) }),

      { id: 'batch-open', route: (ctx) => ['formulation-detail', ctx.formulaId], target: '[data-tour="formula.new-batch"]', mode: 'click',
        title: flMsg('ui.tour.core.batch_open.title', null, "Make a batch of it"), body: flMsg('ui.tour.core.batch_open.body', null, "A <strong>batch</strong> is one time you actually mixed the formula: how much, how, and what came out. Click <strong>+ Batch</strong>."),
        autofill: (ctx) => { if (typeof openBatchModal === 'function') openBatchModal(null, ctx.formulaId); } },
      { id: 'batch-desc', target: '#bm-desc', mode: 'next', optional: true,
        before: async (ctx, h) => { if (!h.q('#bm-desc') && typeof openBatchModal === 'function') { openBatchModal(null, ctx.formulaId); await h.wait(250); } },
        title: flMsg('ui.tour.core.batch_desc.title', null, "Describe the batch"), body: flMsg('ui.tour.core.batch_desc.body', null, "Anything that tells this batch apart, like <em>first scale-up, new mixer</em>.") },
      { id: 'batch-status', target: '#bm-status', mode: 'next', optional: true,
        title: flMsg('ui.col.status', null, "Status"), body: flMsg('ui.tour.core.batch_status.body', null, "Planned, in progress, completed, failed. Dashboards and filters use it.") },
      { id: 'batch-qty', target: '#bm-qty', mode: 'next', allow: ['#bm-unit', '.fl-unit-combo-pop'],
        title: flMsg('ui.tour.core.batch_qty.title', null, "Target quantity"), body: flMsg('ui.tour.core.batch_qty.pre', null, "How much you set out to make, in any unit.") + ' TTLab ' + flMsg('ui.tour.core.batch_qty.suf', null, "scales the recipe into a weigh-out for this amount."),
        until: (ctx, h) => +h.val('#bm-qty') > 0,
        autofill: (ctx, h) => { if (!(+h.val('#bm-qty') > 0)) h.setVal('#bm-qty', '1'); } },
      { id: 'batch-yield', target: '#bm-actual-yield', mode: 'next', optional: true,
        title: flMsg('ui.tour.core.batch_yield.title', null, "Actual yield"), body: flMsg('ui.tour.core.batch_yield.body', null, "What you really got out. The gap from the target is your process loss, tracked batch by batch.") },
      { id: 'batch-process', target: '#bm-process', mode: 'next', optional: true,
        before: async (ctx, h) => { if (!h.q('#bm-desc') && typeof openBatchModal === 'function') { openBatchModal(null, ctx.formulaId); await h.wait(250); }
          if (typeof flOpenFold === 'function') flOpenFold('bm-lineage'); },
        title: flMsg('ui.col.process', null, "Process"), body: flMsg('ui.tour.core.batch_process.body', null, "The steps you followed. <strong>Step Presets</strong> live here: save a step once (e.g. <em>heat to 75 °C, mix 10 min</em>) and drop it into any batch.") },
      { id: 'batch-measured', target: '#bm-measured-density', mode: 'next', optional: true,
        before: async (ctx, h) => { if (!h.q('#bm-desc') && typeof openBatchModal === 'function') { openBatchModal(null, ctx.formulaId); await h.wait(250); }
          if (typeof flOpenFold === 'function') flOpenFold('bm-measure'); },
        title: flMsg('ui.tour.core.batch_measured.title', null, "Finished-product measurements"), body: flMsg('ui.tour.core.batch_measured.body', null, "Measured density and volume of what came out, so later math uses real numbers, not theory.") },
      { id: 'batch-equip', target: '#bm-eq-group', mode: 'next', optional: true,   // the group, not #bm-eq-chips: that box is EMPTY until something is picked, so the highlight missed the 'Add equipment…' button the copy is about
        title: flMsg('ui.tour.core.batch_equip.title', null, "Equipment used"), body: flMsg('ui.tour.core.batch_equip.body', null, "Picked from your <strong>Equipment</strong> library, so a result can always be traced to the mixer or oven behind it.") },
      _tsSaveStep({ id: 'batch-save', coll: 'batches', key: 'batchId',
        prefill: (ctx, h) => { if (!(+h.val('#bm-qty') > 0)) h.setVal('#bm-qty', '1'); },
        ensure: (ctx) => _tsEnsureBatch(ctx) }),

      { id: 'sample-open', route: (ctx) => ['batch-detail', ctx.batchId], target: '[data-tour="batch.add-sample"]', mode: 'click',
        title: flMsg('ui.tour.core.sample_open.title', null, "Pull a sample"), body: flMsg('ui.tour.core.sample_open.body', null, "Tests run on <strong>samples</strong> taken from a batch. Click <strong>+ Add Sample</strong>."),
        autofill: (ctx) => { if (typeof openSampleModal === 'function') openSampleModal(null, ctx.formulaId, ctx.batchId); } },
      { id: 'sample-name', target: '#sm-name', mode: 'next', optional: true,
        before: async (ctx, h) => { if (!h.q('#sm-name') && typeof openSampleModal === 'function') { openSampleModal(null, ctx.formulaId, ctx.batchId); await h.wait(250); } },
        title: flMsg('ui.tour.core.sample_name.title', null, "Name the sample"), body: flMsg('ui.tour.core.sample_name.body', null, "Optional. Something like <em>Stability jar A</em>.") },
      { id: 'sample-prep', target: '#sm-date', mode: 'next', optional: true, allow: ['#sm-by', '#sm-storage', '#sm-time'],
        title: flMsg('ui.tour.core.sample_prep.title', null, "Preparation"), body: flMsg('ui.tour.core.sample_prep.body', null, "When it was prepared, by whom, and where it’s stored. Stability studies count time from here.") },
      { id: 'sample-qty', target: '#sm-qty', mode: 'next', optional: true, allow: ['#sm-unit', '.fl-unit-combo-pop'],
        title: flMsg('ui.tour.core.sample_qty.title', null, "Quantity and unit"), body: flMsg('ui.tour.core.sample_qty.body', null, "How much you pulled. It comes out of the batch."),
        autofill: (ctx, h) => { if (!h.val('#sm-qty')) h.setVal('#sm-qty', '50'); } },
      _tsSaveStep({ id: 'sample-save', coll: 'samples', key: 'sampleId',
        ensure: (ctx) => _tsEnsureSample(ctx) }),

      { id: 'test-open', route: (ctx) => ['sample-detail', ctx.sampleId], target: '[data-tour="sample.add-test"]', mode: 'click',
        title: flMsg('ui.tour.core.test_open.title', null, "Record a test"), body: flMsg('ui.tour.core.test_open.body', null, "Click <strong>+ Test Report</strong>."),
        autofill: (ctx) => { if (typeof openTestModal === 'function') openTestModal(null, ctx.sampleId); } },
      { id: 'test-panel', target: '#tr-tmpl-sel', mode: 'next', optional: true,
        before: async (ctx, h) => { if (!h.q('#tr-tmpl-sel') && typeof openTestModal === 'function') { openTestModal(null, ctx.sampleId); await h.wait(300); } },
        title: flMsg('ui.tour.core.test_panel.title', null, "Pick a Test Panel"), body: flMsg('ui.tour.core.test_panel.body', null, "A <strong>Test Panel</strong> is the list of measurements you always run together. Each row in it is a <strong>Test Method</strong>, with its unit and spec.") },
      { id: 'test-measurements', target: '#tr-meas-section', mode: 'next', optional: true, allow: ['#modal-backdrop'],   // header + rows, not the header strip alone
        title: flMsg('ui.col.measurements', null, "Measurements"), body: flMsg('ui.tour.core.test_meas.body', null, "Enter the values. Anything out of spec is flagged right away, and every value becomes searchable across the lab.") },
      _tsSaveStep({ id: 'test-save', coll: 'testResults', key: 'testId',
        ensure: (ctx) => _tsEnsureTest(ctx) }),

      _tsNav('docs-nav', 'nav-documents', 'documents', flMsg('ui.tour.core.docs_nav.title', null, "One more stop: Documents"), flMsg('ui.tour.core.docs_nav.body', null, "Open <strong>Documents</strong>.")),
      { id: 'docs-view', route: 'documents', target: '#content', mode: 'next', pad: 0,
        title: flMsg('ui.tour.core.docs_view.title', null, "Every file, in one place"), body: flMsg('ui.tour.core.docs_view.body', null, "SDS sheets, instrument exports, photos: whatever you attach to an ingredient, a test or a notebook entry shows up here too.") },
    ],
  },

  // ============================ 2. Analyze ============================
  {
    id: 'analyze', title: flMsg('ui.formula.analyze', null, "Analyze"), minutes: 8,
    blurb: flMsg('ui.tour.ch.analyze.blurb', null, "A finished sample study: a full DOE walkthrough, then Find by Results, Compare, Stability and Test Analytics. Read-only."),
    doneText: flMsg('ui.tour.ch.analyze.done', null, "Those are the analysis tools. Your own Tour records are back."),
    enter: async () => { await _tsReadOnlyEnter(); _tsAddDoeStudy(); _tsDoeScope(); },
    leave: () => { _tsCloseTransient(); return _tsReadOnlyLeave(); },
    steps: [
      { id: 'intro', title: flMsg('ui.tour.analyze.intro.title', null, "A finished study"), mode: 'next',
        body: flMsg('ui.tour.analyze.intro.body', null, "For this chapter the Tour swaps in a complete sample lab: 24 formulas across 9 industries with their batches and stability data, plus a finished 60-run DOE study on an interior paint. It’s read-only, and your own Tour records come back afterwards.") },
      _tsNav('doe-nav', 'nav-doe-matrix', 'doe-matrix', flMsg('ui.page.doe_matrix', null, "DOE Matrix"), flMsg('ui.tour.analyze.doe_nav.body', null, "Open <strong>DOE Matrix</strong>.")),
      { id: 'doe-intro', route: 'doe-matrix', target: '[data-tab="generate"]', mode: 'next', optional: true,
        before: () => { _tsDoeClose(); _tsDoeScope(); _tsDoeMode('analyze'); },
        title: flMsg('ui.tour.analyze.doe_intro.title', null, "Two halves of an experiment"), body: flMsg('ui.tour.analyze.doe_intro.body', null, "The DOE Matrix does both. <strong>Analyze</strong> reads the runs you already have; <strong>Generate</strong> designs the next batch of runs for you. We’ll start on the Analyze side, with the paint study: 60 runs varying TiO₂, binder, extender, thickener and dispersant, each tested for opacity, gloss, viscosity, scrub resistance and drying time.") },
      { id: 'doe-grain', route: 'doe-matrix', target: '[data-tour="doe.grain"]', mode: 'next', optional: true,
        before: () => { _tsDoeClose(); _tsDoeMode('analyze'); },
        title: flMsg('ui.tour.analyze.doe_grain.title', null, "First, what is a row?"), body: flMsg('ui.tour.analyze.doe_grain.body', null, "Rows by decides what one row <em>is</em>: a formula, a batch, a sample, or a test report. Every column, plot and model below inherits that choice, so it is the first thing to get right.") },
      { id: 'doe-columns', route: 'doe-matrix', target: '[data-tour="doe.columns"]', mode: 'next', optional: true,
        before: () => _tsDoeClose(),
        title: flMsg('ui.tour.analyze.doe_columns.title', null, "Then, what are the columns?"), body: flMsg('ui.tour.analyze.doe_columns.pre', null, "The presets add columns in bulk — composition (what went in), tests (what came out), and ƒx (values") + ' TTLab ' + flMsg('ui.tour.analyze.doe_columns.suf', null, "computes for you). Inputs and outputs side by side is what turns a list into an experiment table.") },
      { id: 'doe-factor', route: 'doe-matrix', target: '[data-tour="doe.factor"]', mode: 'next', optional: true,
        before: () => _tsDoeClose(),
        title: flMsg('ui.tour.analyze.doe_factor.title', null, "Inputs that aren’t ingredients"), body: flMsg('ui.tour.analyze.doe_factor.body', null, "Cure temperature, mix time, RPM, pH. <strong>+ Factor</strong> adds a process column you fill in per row, and from then on it counts as a DOE input everywhere else — heatmap, regression, contour and the model.") },
      { id: 'doe-measured', route: 'doe-matrix', target: '[data-tour="doe.measured"]', mode: 'next', optional: true,
        before: () => _tsDoeClose(),
        title: flMsg('ui.tour.analyze.doe_measured.title', null, "What you planned, or what you made"), body: flMsg('ui.tour.analyze.doe_measured.body', null, "<strong>Use measured</strong> swaps each row’s target recipe for the composition the lab actually prepared. Off is design intent; on is real chemistry. A surprising result often lives in the gap between them.") },
      { id: 'doe-offtarget', route: 'doe-matrix', target: '[data-tour="doe.offtarget"]', mode: 'next', optional: true,
        before: () => _tsDoeClose(),
        title: flMsg('ui.tour.analyze.doe_offtarget.title', null, "Was it the recipe, or the run?"), body: flMsg('ui.tour.analyze.doe_offtarget.body', null, "<strong>Off-target only</strong> keeps the rows whose as-prepared composition drifted from the plan. It is the quickest way to tell a real effect from a mixing error before you model anything.") },
      { id: 'doe-analyze-open', route: 'doe-matrix', target: '[data-tour="doe.analyze"]', mode: 'click',
        before: () => _tsDoeClose(),
        title: flMsg('ui.tour.analyze.doe_analyze_open.title', null, "Now the analysis"), body: flMsg('ui.tour.analyze.doe_analyze_open.body', null, "Everything so far was the table. <strong>Analyze</strong> turns it into the analysis workspace: correlation, regression, design space, surfaces and a predictive model."),
        hint: flMsg('ui.tour.analyze.doe_analyze_open.hint', null, "Click Analyze."), autofill: () => _tsDoeOpenAnalyze() },
      { id: 'doe-heatmap', route: 'doe-matrix', target: _tsDoeTab('heatmap'), mode: 'next', optional: true,
        before: () => _tsDoeView('heatmap'),
        title: flMsg('ui.tour.analyze.doe_heatmap.title', null, "Start wide: what moves what"), body: flMsg('ui.tour.analyze.doe_heatmap.body', null, "The correlation heatmap puts every input against every result at once. Read it before fitting anything — it tells you which ingredients and factors are worth a model and which are noise.") },
      { id: 'doe-scatter', route: 'doe-matrix', target: _tsDoeTab('scatter'), mode: 'next', optional: true,
        before: () => _tsDoeView('scatter'),
        title: flMsg('ui.tour.analyze.doe_scatter.title', null, "Then narrow: one pair at a time"), body: flMsg('ui.tour.analyze.doe_scatter.body', null, "Scatter + Regression takes a promising pair and fits it, with the fit quality shown. This is where a hunch from the heatmap becomes a number you can defend.") },
      { id: 'doe-contour', route: 'doe-matrix', target: _tsDoeTab('contour'), mode: 'next', optional: true,
        before: () => _tsDoeView('contour'),
        title: flMsg('ui.tour.analyze.doe_contour.title', null, "The response surface"), body: flMsg('ui.tour.analyze.doe_contour.body', null, "Contour maps one result across two inputs at once: the ridge to climb, the valley to avoid, and the flat ground where changing something buys you nothing. <strong>3D Surface</strong> next door is the same map, tilted.") },
      { id: 'doe-designspace', route: 'doe-matrix', target: _tsDoeTab('designspace'), mode: 'next', optional: true,
        before: () => _tsDoeView('designspace'),
        title: flMsg('ui.tour.analyze.doe_designspace.title', null, "Where you have and haven’t been"), body: flMsg('ui.tour.analyze.doe_designspace.body', null, "Design Space maps your formulas in composition space. Clusters are ground you have covered; the gaps are the experiments nobody has run yet — which is exactly what Generate is for.") },
      { id: 'doe-designer', route: 'doe-matrix', target: _tsDoeTab('designer'), mode: 'next', optional: true,
        // Inputs picked earlier on this browser (Analyze on the whole sample lab) are
        // columns this study barely has, and the card promises a fitted model. Let
        // the Designer pick afresh for the study.
        before: () => {
          _tsDoeEnsureStudy(); _tsDoeOpenAnalyze();
          try { _asmAnalyze.designerInputs = []; _asmAnalyze.designerOutputs = []; _asmAnalyze._designerAutoInit = false; } catch (_) {}
          _tsDoeView('designer');
        },
        title: flMsg('ui.tour.analyze.doe_designer.title', null, "Ask for the result, not the recipe"), body: flMsg('ui.tour.analyze.doe_designer.body', null, "The Designer fits a model over your runs and works it backwards: name the properties you want and it proposes a composition to hit them. Here it has fitted the six ingredients against every result, and <strong>Model health</strong> says how far to trust it before you ask. Set a target on a result (say opacity 0.98) and <strong>Find optimal</strong> proposes the recipe. Free includes three Find optimal recipes on your own model.") },
      { id: 'doe-generate', route: 'doe-matrix', target: '#asm-doegen-designtype', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsDoeClose(); _tsDoeMode('generate'); await h.wait(400); },
        title: flMsg('ui.tour.analyze.doe_generate.title', null, "Designing the next runs"), body: flMsg('ui.tour.analyze.doe_generate.body', null, "The Generate side picks the runs for you — screening, factorial, response surface or mixture — from the factors and limits you set. It builds real formulas when you run it, so the Tour stops at the design.") },
      { id: 'doe-saveview', route: 'doe-matrix', target: '[data-tour="doe.saveview"]', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsDoeClose(); _tsDoeMode('analyze'); await h.wait(400); },
        title: flMsg('ui.tour.analyze.doe_saveview.title', null, "Keep the setup"), body: flMsg('ui.tour.analyze.doe_saveview.body', null, "A grain, a column set, aggregations and sort are a lot of decisions. <strong>Views</strong> → <strong>Save current view…</strong> stores the whole configuration under a name, so the next study starts where this one left off.") },
      // Find opens already asking a question of the study (build 34r): it used to
      // open blank, a list of every formula under "Choose a parameter".
      Object.assign(_tsNav('find-nav', 'nav-find-results', 'find-results', flMsg('ui.tour.analyze.find_nav.title', null, "Find by Results"), flMsg('ui.tour.analyze.find_nav.body', null, "Open <strong>Find by Results</strong>.")),
        { before: () => { _tsCloseTransient(); _tsFindSetup(); } }),
      { id: 'find-view', route: 'find-results', target: '#content', mode: 'next', pad: 0,
        before: () => { if (typeof _frState !== 'undefined' && !(_frState.criteria || []).some(c => c && c.param)) { _tsFindSetup(); navigate('find-results'); } },
        title: flMsg('ui.tour.analyze.find_view.title', null, "Start from the result you need"), body: flMsg('ui.tour.analyze.find_view.pre', null, "Set a range on any measurement and") + ' TTLab ' + flMsg('ui.tour.analyze.find_view.suf', null, "lists every formula that got there, with the batches and tests behind it. Here: the paint runs whose <strong>opacity</strong> meets its 0.95 spec. Drag the range and the list follows.") },
      _tsNav('compare-nav', 'nav-test-compare', 'test-compare', flMsg('ui.compare.title', null, "Compare Results"), flMsg('ui.tour.analyze.compare_nav.body', null, "Open <strong>Compare Results</strong>.")),
      { id: 'compare-view', route: 'test-compare', target: '#content', mode: 'next', pad: 0,
        before: async (ctx, h) => { const ids = _tsCompareIds(); if (ids.length >= 2 && typeof openTestCompareWith === 'function') { openTestCompareWith('formulations', ids); await h.wait(500); } },
        title: flMsg('ui.tour.analyze.compare_view.title', null, "Side by side"), body: flMsg('ui.tour.analyze.compare_view.body', null, "Pick formulas, batches or reports and see every measurement and composition difference together. Here: the paint study’s lowest, middle and highest-opacity runs. <strong>Insights</strong> above the table flags what stands out, like a result all three fail.") },
      _tsNav('stab-nav', 'nav-stability', 'stability', flMsg('ui.stab.title', null, "Stability & Trends"), flMsg('ui.tour.analyze.stab_nav.body', null, "Open <strong>Stability & Trends</strong>.")),
      { id: 'stab-view', route: 'stability', target: '#content', mode: 'next', pad: 0,
        title: flMsg('ui.tour.analyze.stab_view.title', null, "Change over time"), body: flMsg('ui.tour.analyze.stab_view.body', null, "Every measurement plotted against age, with spec lines, so drift shows up before it fails.") },
      _tsNav('ta-nav', 'nav-test-analytics', 'test-analytics', flMsg('ui.dash.map.test_analytics.name', null, "Test Analytics"), flMsg('ui.tour.analyze.ta_nav.body', null, "Open <strong>Test Analytics</strong>.")),
      { id: 'ta-view', route: 'test-analytics', target: '#content', mode: 'next', pad: 0,
        title: flMsg('ui.tour.analyze.ta_view.title', null, "The whole lab at once"), body: flMsg('ui.tour.analyze.ta_view.body', null, "Pass rates, coverage and failure patterns across every test you’ve run.") },
    ],
  },

  // ============================ Reactive chemistry (28 Oct) ============================
  // The Showcase lab's 2K epoxy floor coat (js/views/dataShowcase.js _scEpoxy), read-only like Analyze.
  {
    id: 'reactive', title: flMsg('ui.tour.ch.reactive.title', null, "2K epoxy: index and Solve"), minutes: 3,
    // "Your chemistry" (build 16 Dec): one menu row, the visitor picks a path. Chapters that share a
    // group show as one row with a button per pick; any one done marks the row done (js/tour-engine.js).
    group: 'chem', groupTitle: flMsg('ui.tour.ch.group_industry', null, "Your industry"), pick: flMsg('ui.tour.ch.pick_epoxy', null, "2K epoxy"),
    groupBlurb: flMsg('ui.tour.ch.group_blurb', null, "Pick one: a 2K epoxy and its index, a bar soap and its superfat, a shake’s nutrition label, or a fragrance under IFRA. Read-only."),
    blurb: flMsg('ui.tour.ch.reactive.blurb', null, "A 2K epoxy: datasheet groups on ingredients, the balance index, Solve, and a batch weighed off-ratio. Read-only."),
    doneText: flMsg('ui.tour.ch.reactive.done', null, "That’s the 2K epoxy. Your own Tour records are back."),
    enter: async () => { await _tsReadOnlyEnter(); },
    leave: () => { _tsCloseTransient(); return _tsReadOnlyLeave(); },
    steps: [
      { id: 'intro', title: flMsg('ui.tour.reactive.intro.title', null, "A 2K epoxy floor coat"), mode: 'next',
        body: flMsg('ui.tour.reactive.intro.body', null, "For this chapter the Tour opens the sample lab’s epoxy project: a resin Part A, an amine Part B, and kits mixed at five ratios. It’s read-only, and your own Tour records come back afterwards.") },
      { id: 'rx-ing', route: ['ingredient-detail', 'ing-epoxy-ipda'], target: '.fl-rx-detail', mode: 'next', optional: true,
        title: flMsg('ui.tour.reactive.rx_ing.title', null, "Groups as the datasheet quotes them"), body: flMsg('ui.tour.reactive.rx_ing.pre', null, "IPDA has 4 active H per molecule and an MW of 170.3, so") + ' TTLab ' + flMsg('ui.tour.reactive.rx_ing.suf', null, "works out <strong>AHEW 42.6 g/eq</strong>. A resin carries its EEW, a polyol its OH number, an isocyanate its NCO %. They go under <strong>Reactive groups</strong> when you edit an ingredient.") },
      { id: 'rx-strip', route: ['formulation-detail', 'form-epoxy-kit-100'], target: '.fl-rx-strip', mode: 'next', optional: true,
        before: async (ctx, h) => { if (typeof switchFormTab === 'function') switchFormTab('composition'); await h.wait(300); },
        title: flMsg('ui.tour.reactive.rx_strip.title', null, "The balance, on the formula"), body: flMsg('ui.tour.reactive.rx_strip.body', null, "Part A and Part B bring their groups into the kit. Amine H : epoxy <strong>index 100</strong> is exactly stoichiometric; the target 100 ± 5 turns it green. The mix ratio sits beside it.") },
      { id: 'rx-eq', route: ['formulation-detail', 'form-epoxy-kit-100'], target: '#comp-table th[data-col="eq"]', mode: 'next', optional: true,
        before: async (ctx, h) => { if (typeof switchFormTab === 'function') switchFormTab('composition'); await h.wait(300); },
        title: flMsg('ui.tour.reactive.rx_eq.title', null, "Equivalents per row"), body: flMsg('ui.tour.reactive.rx_eq.body', null, "Each row’s equivalents per 100 g of formula, by group. Hover a value for its arithmetic.") },
      { id: 'rx-solve', route: ['formulation-detail', 'form-epoxy-kit-100'], target: '.fl-rx-solve-btn', mode: 'next', optional: true,
        before: async (ctx, h) => { if (typeof switchFormTab === 'function') switchFormTab('composition'); await h.wait(300); },
        title: flMsg('ui.tour.reactive.solve.title', null, "Solve"), body: flMsg('ui.tour.reactive.rx_solve.pre', null, "Type the index you want and pick the row to change:") + ' TTLab ' + flMsg('ui.tour.reactive.rx_solve.suf', null, "finds the amount, and takes it from the q.s. row when there is one. Apply is an ordinary edit, with Undo. <strong>Pro</strong>.") },
      { id: 'rx-batch', route: ['batch-detail', 'batch-epoxy-kit-100-1'], target: '#tab-batch-composition > .card', mode: 'next', optional: true,
        before: async (ctx, h) => { if (typeof batchTabClick === 'function') batchTabClick('composition'); await h.wait(300); },
        title: flMsg('ui.tour.reactive.rx_batch.title', null, "What the batch really reached"), body: flMsg('ui.tour.reactive.rx_batch.body', null, "This batch went short on Part B: <strong>92</strong> as weighed against 100 planned, amber. The weigh-out below shows the row behind it.") },
      { id: 'rx-params', route: ['formulation-detail', 'form-epoxy-kit-100'], target: '#tab-params', mode: 'next', optional: true,
        before: async (ctx, h) => { if (typeof switchFormTab === 'function') switchFormTab('params'); await h.wait(300); },
        title: flMsg('ui.tour.reactive.rx_params.title', null, "Next to your results"), body: flMsg('ui.tour.reactive.rx_params.body', null, "The index is also a theoretical parameter here, inherited by every batch. In the DOE Matrix it becomes an ƒx column, so the ladder’s hardness, Tg and pot life plot against it.") },
    ],
  },

  // ============================ Your chemistry: soap (16 Dec) ============================
  // data/industry-soap.json added to the chapter's read-only Showcase lab (_tsAddSoap). The palm-free
  // swap is made in memory only; leaving restores the stash.
  {
    id: 'soap', title: flMsg('ui.tour.ch.soap.title', null, "Soap: superfat and lye"), minutes: 3,
    group: 'chem', groupTitle: flMsg('ui.tour.ch.group_industry', null, "Your industry"), pick: flMsg('ui.tour.ch.pick_soap', null, "Bar soap"),
    blurb: flMsg('ui.tour.ch.soap.blurb', null, "A cold-process bar: SAP values on the oils, the superfat on the formula, an oil swap, and Solve. Read-only."),
    doneText: flMsg('ui.tour.ch.soap.done', null, "That’s soap chemistry. Your own Tour records are back."),
    enter: async () => { await _tsReadOnlyEnter(); await _tsAddSoap(); },
    leave: () => { _tsCloseTransient(); return _tsReadOnlyLeave(); },
    steps: [
      { id: 'intro', title: flMsg('ui.tour.soap.intro.title', null, "A cold-process bar soap"), mode: 'next',
        body: flMsg('ui.tour.soap.intro.body', null, "For this chapter the Tour opens a sample soap lab: a lavender bar, a castile, and a liquid soap. It’s read-only, and your own Tour records come back afterwards.") },
      { id: 'so-ing', route: ['ingredient-detail', 'ing-coco'], target: '.fl-rx-detail', mode: 'next', optional: true,
        title: flMsg('ui.tour.soap.so_ing.title', null, "SAP values on the oils"), body: flMsg('ui.tour.soap.so_ing.body', null, "Each oil carries its saponification value as the supplier quotes it: coconut takes <strong>0.183 g NaOH</strong> per gram, olive 0.135. They go under <strong>Reactive groups</strong> when you edit an ingredient.") },
      { id: 'so-strip', route: ['formulation-detail', 'form-flag'], target: '.fl-rx-strip', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsSoapShow(false); if (typeof switchFormTab === 'function') switchFormTab('composition'); await h.wait(300); },
        title: flMsg('ui.tour.soap.so_strip.title', null, "The superfat, on the formula"), body: flMsg('ui.tour.soap.so_strip.body', null, "The lye meets the oils’ SAP values here: this bar is set for <strong>5% superfat</strong>, so 5% of the oils stay free to keep the bar mild. The lye concentration sits beside it.") },
      { id: 'so-swap', route: ['formulation-detail', 'form-flag'], target: '#tab-composition > .card', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsSoapShow(true); if (typeof switchFormTab === 'function') switchFormTab('composition'); await h.wait(300); },
        title: flMsg('ui.tour.soap.so_swap.title', null, "Swap an oil, see the lye move"), body: flMsg('ui.tour.soap.so_swap.body', null, "Here the palm oil row is moved onto coconut, now 34%. Coconut needs more lye, so with the lye unchanged the superfat climbs to <strong>9.9%</strong>, outside its 5 ± 1 target, before a bar is made.") },
      { id: 'so-solve', route: ['formulation-detail', 'form-flag'], target: '.fl-rx-solve-btn', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsSoapShow(true); if (typeof switchFormTab === 'function') switchFormTab('composition'); await h.wait(300); },
        title: flMsg('ui.tour.reactive.solve.title', null, "Solve"), body: flMsg('ui.tour.soap.so_solve.pre', null, "Type the superfat you want and pick the row to change, usually the lye:") + ' TTLab ' + flMsg('ui.tour.soap.so_solve.suf', null, "finds the amount, and takes it from the water when that is the q.s. row. Apply is an ordinary edit, with Undo. <strong>Pro</strong>.") },
      { id: 'so-koh', route: ['formulation-detail', 'form-liquid'], target: '#tab-composition > .card', mode: 'next', optional: true,
        before: async (ctx, h) => { if (typeof switchFormTab === 'function') switchFormTab('composition'); await h.wait(300); },
        title: flMsg('ui.tour.soap.so_koh.title', null, "Liquid soap, on potash"), body: flMsg('ui.tour.soap.so_koh.pre', null, "A liquid soap runs on potassium hydroxide. The flake is <strong>90% pure</strong>, so") + ' TTLab ' + flMsg('ui.tour.soap.so_koh.suf', null, "counts only the KOH that is really there.") },
    ],
  },

  // ============================ Your industry: food (16 Dec) ============================
  // The Showcase's Vanilla Protein Shake (js/views/dataShowcase.js _scFood) and its Label tab (js/views/nutrition-label.js).
  {
    id: 'food', title: flMsg('ui.tour.ch.food.title', null, "Food: the nutrition label"), minutes: 3,
    group: 'chem', groupTitle: flMsg('ui.tour.ch.group_industry', null, "Your industry"), pick: flMsg('ui.tour.ch.pick_food', null, "Food"),
    blurb: flMsg('ui.tour.ch.food.blurb', null, "A protein shake: the Nutrition Facts panel, the numbers behind it, the ingredient statement, and other regions. Read-only."),
    doneText: flMsg('ui.tour.ch.food.done', null, "That’s the nutrition label. Your own Tour records are back."),
    enter: async () => { await _tsReadOnlyEnter(); },
    leave: () => { _tsCloseTransient(); return _tsReadOnlyLeave(); },
    steps: [
      { id: 'intro', title: flMsg('ui.tour.food.intro.title', null, "A ready-to-drink protein shake"), mode: 'next',
        body: flMsg('ui.tour.food.intro.body', null, "For this chapter the Tour opens the sample lab’s vanilla protein shake: whey, sugar, sunflower oil, and nine minor ingredients. It’s read-only, and your own Tour records come back afterwards.") },
      { id: 'fd-panel', route: ['formulation-detail', 'form-protein-shake'], target: '#tab-label #nl-panel', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsFoodTab('us'); await h.wait(300); },
        title: flMsg('ui.tour.food.fd_panel.title', null, "Nutrition Facts, from the formula"), body: flMsg('ui.tour.food.fd_panel.pre', null, "Each ingredient carries its nutrients per 100 g.") + ' TTLab ' + flMsg('ui.tour.food.fd_panel.suf', null, "adds them up at the recipe’s amounts and draws the FDA panel for a 240 mL serving: <strong>220 calories, 16 g protein</strong>. <strong>Pro</strong>.") },
      { id: 'fd-numbers', route: ['formulation-detail', 'form-protein-shake'], target: '#tab-label .nl-table', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsFoodTab('us'); await h.wait(300); },
        title: flMsg('ui.tour.food.fd_numbers.title', null, "The numbers behind it"), body: flMsg('ui.tour.food.fd_numbers.body', null, "Per 100 g, per serving, and as printed. The label rounds the way the FDA rules say: 217 kcal becomes 220, 9.54 g of fat becomes 10 g.") },
      { id: 'fd-stmt', route: ['formulation-detail', 'form-protein-shake'], target: '#tab-label .nl-stmt', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsFoodTab('us'); await h.wait(300); },
        title: flMsg('ui.tour.food.fd_stmt.title', null, "The ingredient statement"), body: flMsg('ui.tour.food.fd_stmt.body', null, "Written from the composition, heaviest first, with the minor ingredients grouped under “2% or less”. The <strong>Contains</strong> line comes from each ingredient’s allergens: milk and soy.") },
      { id: 'fd-region', route: ['formulation-detail', 'form-protein-shake'], target: '#tab-label #nl-panel', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsFoodTab('eu'); await h.wait(300); },
        title: flMsg('ui.tour.food.fd_region.title', null, "Other regions"), body: flMsg('ui.tour.food.fd_region.body', null, "The same shake as an EU nutrition declaration: per 100 mL and per portion, energy in kJ and kcal, salt in place of sodium. UK, Australia and New Zealand, and Canada are one click away.") },
    ],
  },

  // ============================ Your industry: fragrance (16 Dec) ============================
  // The Showcase's Citrus Bloom oil and lotion (dataShowcase.js _scFragrance) and the Fragrance tab (js/fragrance.js).
  {
    id: 'fragrance', title: flMsg('ui.tour.ch.fragrance.title', null, "Fragrance: IFRA and allergens"), minutes: 3,
    group: 'chem', groupTitle: flMsg('ui.tour.ch.group_industry', null, "Your industry"), pick: flMsg('ui.tour.ch.pick_fragrance', null, "Fragrance"),
    blurb: flMsg('ui.tour.ch.fragrance.blurb', null, "A fragrance oil and the lotion it scents: IFRA limits per category, the highest dosage that passes, and allergens to label. Read-only."),
    doneText: flMsg('ui.tour.ch.fragrance.done', null, "That’s fragrance compliance. Your own Tour records are back."),
    enter: async () => { await _tsReadOnlyEnter(); },
    leave: () => { _tsCloseTransient(); return _tsReadOnlyLeave(); },
    steps: [
      { id: 'intro', title: flMsg('ui.tour.fragrance.intro.title', null, "A fragrance oil and its lotion"), mode: 'next',
        body: flMsg('ui.tour.fragrance.intro.body', null, "For this chapter the Tour opens the sample lab’s Citrus Bloom project: a fragrance oil, and the body lotion scented with it at 2%. It’s read-only, and your own Tour records come back afterwards.") },
      { id: 'fr-ing', route: ['ingredient-detail', 'ing-fr-accord'], target: '.fr-detail', mode: 'next', optional: true,
        title: flMsg('ui.tour.fragrance.fr_ing.title', null, "Limits from the certificate"), body: flMsg('ui.tour.fragrance.fr_ing.body', null, "Each material keeps its IFRA limit per product category and its allergen content, with the supplier’s certificate and declaration attached. This accord is <strong>prohibited in lip products</strong> and allowed up to 2.8% in a body lotion.") },
      { id: 'fr-oil', route: ['formulation-detail', 'form-citrus-bloom-oil'], target: '#tab-fragrance .fr-main .card', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsFragTab('form-citrus-bloom-oil', '4'); await h.wait(300); },
        title: flMsg('ui.tour.fragrance.fr_oil.title', null, "The check, per category"), body: flMsg('ui.tour.fragrance.fr_oil.pre', null, "Dosed at 15% in an eau de parfum (category 4), each material is within its limit.") + ' TTLab ' + flMsg('ui.tour.fragrance.fr_oil.suf', null, "also works out the highest dosage that passes: <strong>34.3%</strong>, set by the accord. <strong>Pro</strong>.") },
      { id: 'fr-lip', route: ['formulation-detail', 'form-citrus-bloom-oil'], target: '#tab-fragrance .fr-main .card', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsFragTab('form-citrus-bloom-oil', '1'); await h.wait(300); },
        title: flMsg('ui.tour.fragrance.fr_lip.title', null, "Change the category"), body: flMsg('ui.tour.fragrance.fr_lip.body', null, "Switch the product to a lip balm (category 1) and the verdict turns: the accord is prohibited there, so <strong>no dosage passes</strong>.") },
      { id: 'fr-lotion', route: ['formulation-detail', 'form-citrus-bloom-lotion'], target: '#tab-fragrance .fr-main .card', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsFragTab('form-citrus-bloom-oil', '4'); _tsFragTab('form-citrus-bloom-lotion'); await h.wait(300); },
        title: flMsg('ui.tour.fragrance.fr_lotion.title', null, "Into the lotion"), body: flMsg('ui.tour.fragrance.fr_lotion.body', null, "The oil is a sub-formula here, so each of its materials is checked at its share of the lotion, under body lotion limits (5A). It passes at 2% and would up to <strong>8%</strong>.") },
      { id: 'fr-allergens', route: ['formulation-detail', 'form-citrus-bloom-lotion'], target: '#tab-fragrance .fr-main .card + .card', mode: 'next', optional: true,
        before: async (ctx, h) => { _tsFragTab('form-citrus-bloom-lotion'); await h.wait(300); },
        title: flMsg('ui.tour.fragrance.fr_allergens.title', null, "Allergens to label"), body: flMsg('ui.tour.fragrance.fr_allergens.body', null, "The EU allergens from all the declarations, added up across materials. Above 0.001% in a leave-on product they go on the label: <strong>8</strong> here, limonene and linalool first.") },
    ],
  },

  // ============================ 3. Workflows, barcodes, housekeeping ============================
  {
    id: 'more', title: flMsg('ui.tour.ch.more.title', null, "Workflows and barcodes"), minutes: 3,
    blurb: flMsg('ui.tour.ch.more.blurb', null, "Build and run a workflow, scan a label, and a quick look at Activity, Trash and Feedback."),
    doneText: flMsg('ui.tour.ch.more.done', null, "Workflows turn repeat clicks into one; labels put every record one scan away."),
    skipSection: (ctx) => { if (!ctx.workflowId && typeof wfCreate === 'function') ctx.workflowId = _tsEnsureWorkflow().id; },
    steps: [
      _tsNav('wf-nav', 'nav-workflows', 'workflows', flMsg('ui.page.workflows', null, "Workflows"), flMsg('ui.tour.more.wf_nav.body', null, "A workflow saves a few steps you repeat, and runs them in one click. Open <strong>Workflows</strong>.")),
      { id: 'wf-new', route: 'workflows', target: '[data-tour="workflows.new"]', mode: 'click',
        title: flMsg('ui.tour.more.wf_new.title', null, "Build one by hand"), body: flMsg('ui.tour.more.wf_new.body', null, "Click <strong>+ New workflow</strong>. No assistant or API key needed."),
        autofill: () => { if (typeof _wfOpenBuilder === 'function') _wfOpenBuilder(); } },
      { id: 'wf-name', target: '#wf-b-name', mode: 'next',
        before: async (ctx, h) => { if (!h.q('#wf-b-name') && typeof _wfOpenBuilder === 'function') { _wfOpenBuilder(); await h.wait(200); } },
        title: flMsg('ui.tour.common.name_it', null, "Name it"), body: flMsg('ui.tour.more.wf_name.body', null, "For example, <em>Approved formulas</em>."),
        until: (ctx, h) => !!h.val('#wf-b-name'),
        autofill: (ctx, h) => h.setVal('#wf-b-name', 'Approved formulas') },
      { id: 'wf-step', target: '#wf-b-fields', mode: 'next', optional: true, allow: ['#wf-builder-modal'],
        before: (ctx, h) => { if (h.q('#wf-b-list')) h.setVal('#wf-b-list', 'formulas'); },
        title: flMsg('ui.tour.more.wf_step.title', null, "One step: open a list"), body: flMsg('ui.tour.more.wf_step.body', null, "This step opens <strong>Formulas</strong>. Add a search to filter it, like <em>Approved</em>. Workflows can also open records, compare, or generate reports.") },
      { id: 'wf-save', target: '#wf-builder-modal .btn-primary', mode: 'wait', hint: flMsg('ui.tour.hint_saved', null, "The tour moves on once it’s saved."),
        title: flMsg('ui.tour.save_it', null, "Save it"), body: flMsg('ui.tour.more.wf_save.body', null, "Click <strong>Save workflow</strong>."),
        until: (ctx, h) => { const w = h.created('workflows'); if (w) { ctx.workflowId = w.id; return true; } return false; },
        autofill: async (ctx, h) => {
          if (h.q('#wf-builder-modal')) { if (!h.val('#wf-b-name')) h.setVal('#wf-b-name', 'Approved formulas'); h.click('#wf-builder-modal .btn-primary'); await h.wait(250); }
          const w = h.created('workflows') || _tsEnsureWorkflow();
          ctx.workflowId = w.id;
          document.getElementById('wf-builder-modal')?.remove();
        } },
      { id: 'wf-run', route: 'workflows', target: (ctx) => `button[onclick="runWorkflow('${ctx.workflowId}')"]`, mode: 'click',
        title: flMsg('ui.tour.more.wf_run.title', null, "Run it"), body: flMsg('ui.tour.more.wf_run.body', null, "Click <strong>▸ Run</strong>. One click replays every step."),
        autofill: (ctx) => { if (typeof runWorkflow === 'function' && ctx.workflowId) runWorkflow(ctx.workflowId); } },
      // What the run did, before the tour moves on to barcodes (build 34o): it
      // jumped straight to "Everything can be barcoded" over the list it opened.
      { id: 'wf-ran', target: '#page-title', mode: 'next', pad: 8,
        title: flMsg('ui.tour.more.wf_ran.title', null, "That was the run"), body: flMsg('ui.tour.more.wf_ran.body', null, "It opened <strong>Formulas</strong>, with the filter if you gave it one. Edit or delete a workflow from <strong>Workflows</strong>; <strong>✦ Create from assistant</strong> builds longer ones from a sentence.") },

      { id: 'scan-intro', title: flMsg('ui.tour.more.scan_intro.title', null, "Everything can be barcoded"), mode: 'next',
        body: flMsg('ui.tour.more.scan_intro.body', null, "Every project, ingredient, formula, batch, sample and test has a UID. Print a label from its page, and a scan (a USB scanner or a phone camera) opens the record.") },
      { id: 'scan-input', target: '#bc-scan-input', mode: 'next', optional: true,
        before: async (ctx, h) => {
          if (!h.q('#bc-scan-input') && typeof openScanModal === 'function') { openScanModal(); await h.wait(250); }
          const f = _tsFirst('formulations', r => r.uid);
          if (f && !h.val('#bc-scan-input')) h.setVal('#bc-scan-input', f.uid);
        },
        title: flMsg('ui.tour.more.scan_input.title', null, "A scan, simulated"), body: flMsg('ui.tour.more.scan_input.body', null, "A scanner types the UID and presses Enter. We’ve typed one for you.") },
      { id: 'scan-find', target: '#bc-scan-input + button', mode: 'wait', hint: flMsg('ui.tour.more.scan_find.hint', null, "Click Find."),
        title: flMsg('ui.tour.more.scan_find.title', null, "Find it"), body: flMsg('ui.tour.more.scan_find.body', null, "Click <strong>Find</strong>."),
        until: (ctx, h) => /-detail$/.test(h.view()),
        autofill: () => { if (typeof _bcScanSubmit === 'function') _bcScanSubmit(); } },
      { id: 'scan-found', target: '#page-title', mode: 'next', pad: 8,
        title: flMsg('ui.tour.more.scan_found.title', null, "Found it"), body: () => `${flMsg('ui.tour.more.scan_found.pre', null, "The UID opened <strong>")}${esc((document.getElementById('page-title')?.textContent || flMsg('ui.tour.more.scan_found.fallback', null, "the record")).replace(/^\s*☆?\s*/, ''))}${flMsg('ui.tour.more.scan_found.suf', null, "</strong>. On a phone, a QR label opens the same record.")}` },

      { id: 'activity', target: '#nav-audit', mode: 'next', title: flMsg('ui.tour.more.activity.title', null, "Activity"),
        body: flMsg('ui.tour.more.activity.body', null, "Who changed what, and when, for every record.") },
      { id: 'trash', target: '#nav-trash', mode: 'next', title: flMsg('ui.page.trash', null, "Trash"),
        body: flMsg('ui.tour.more.trash.body', null, "Deleted records wait here, so a mistake is one click to undo.") },
      { id: 'feedback', target: '#nav-support', mode: 'next', title: flMsg('ui.tour.more.feedback.title', null, "Feedback"),
        body: flMsg('ui.tour.more.feedback.pre', null, "Found a bug or missing something? This goes straight to the people building") + ' TTLab' + flMsg('ui.tour.more.feedback.suf', null, ".") },
    ],
  },

  // ============================ 4. AI assistant (scripted) ============================
  {
    id: 'ai', title: flMsg('ui.tour.ch.ai.title', null, "AI assistant"), minutes: 2,
    blurb: flMsg('ui.tour.ch.ai.blurb', null, "A preview of the assistant: ask a question and watch it open the right tool."),
    doneText: flMsg('ui.tour.ch.ai.done_pre', null, "In your own") + ' TTLab' + flMsg('ui.tour.ch.ai.done_suf', null, ", the assistant works on your data with your own API key."),
    enter: () => { _tsAiReset(); return _tsReadOnlyEnter(); },
    leave: () => { _tsAiReset(); _tsCloseTransient(); return _tsReadOnlyLeave(); },
    steps: [
      { id: 'intro', title: flMsg('ui.tour.ai.intro.title', null, "Ask in plain words"), mode: 'next',
        body: flMsg('ui.tour.ai.intro.pre', null, "The assistant reads your lab data, answers, and opens the tool that shows the answer. This is a <strong>Tour preview</strong> with pre-written answers; in your") + ' TTLab ' + flMsg('ui.tour.ai.intro.suf', null, "it uses your own API key.") },
      { id: 'ai-open', target: '.sidebar-ai', mode: 'click', hint: flMsg('ui.tour.ai.ai_open.hint', null, "Click it at the bottom of the sidebar."),
        before: () => { if (typeof closeAiDrawer === 'function') closeAiDrawer(); },
        title: flMsg('ui.tour.ai.ai_open.title', null, "Open the assistant"), body: flMsg('ui.tour.ai.ai_open.body', null, "The <strong>✦</strong> button at the bottom of the sidebar opens the assistant from any page. Click it."),
        autofill: () => { if (typeof openAiDrawer === 'function') openAiDrawer(); } },
      // roams: the answer opens the tool it talks about, on another page (35h).
      { id: 'ask', target: '#ai-drawer', mode: 'next', pad: 0, allow: ['#ai-drawer'], roams: true, until: () => !!window.__tsAiAsked,
        before: async (ctx, h) => { if (typeof openAiDrawer === 'function' && !document.querySelector('#ai-drawer.open')) { openAiDrawer(); await h.wait(350); } },
        title: flMsg('ui.tour.ai.ask.title', null, "Pick a question"), body: flMsg('ui.tour.ai.ask.body', null, "Pick one of the questions in the assistant. It answers, and opens the tool that shows the answer."),
        autofill: () => flTourAiAsk(0) },
      { id: 'done', title: flMsg('ui.tour.ai.done.title', null, "Your data, your key"), mode: 'next',
        after: () => _tsAiReset(),   // close the drawer on the way to "Chapter done"
        body: flMsg('ui.tour.ai.done.body', null, "The assistant can also draft formulas, suggest experiments, write report summaries and save what it did as a workflow. Nothing leaves your browser except the question you send to your model.") },
    ],
  },

  // ============================ 5. Workspace and settings (mocks) ============================
  {
    id: 'workspace', title: flMsg('ui.tour.ch.workspace.title', null, "Workspace and settings"), minutes: 2,
    blurb: flMsg('ui.tour.ch.workspace.blurb', null, "Your profile, MCP tools, sharing a workspace, and where your data lives."),
    doneText: flMsg('ui.tour.ch.workspace.done', null, "That’s the workspace side: your profile, MCP tools, sharing and where your data lives."),
    steps: [
      // A neutral page behind the sample screens: the chapter used to open over
      // whatever record the visitor last had open (build 34t).
      { id: 'profile', title: flMsg('ui.tour.ws.profile.title', null, "Your profile"), mode: 'next', wide: true, route: 'dashboard',
        body: flMsg('ui.tour.ws.profile.body', null, "Your name and company, kept under your account. In a shared workspace your name is what teammates see in the member list.") +
          '<div class="ftk-card"><div class="ftk-label">' + flMsg('ui.col.name', null, "Name") + '</div><input class="ftk-input" value="Alex Rivera" aria-label="' + flMsg('ui.col.name', null, "Name") + '"><div class="ftk-label">' + flMsg('ui.tour.ws.company', null, "Company") + '</div><input class="ftk-input" value="Northwind Labs" aria-label="' + flMsg('ui.tour.ws.company', null, "Company") + '"></div><div class="ftp-mock">' + flMsg('ui.tour.ws.mock_pre', null, "Sample screen. In your") + ' TTLab ' + flMsg('ui.tour.ws.mock_profile_suf', null, "this is under your account.") + '</div>' },
      { id: 'mcp', title: flMsg('ui.tour.ws.mcp.title', null, "MCP tools"), mode: 'next', wide: true,
        body: flMsg('ui.tour.ws.mcp.pre', null, "<strong>MCP</strong> is how AI tools such as Claude Desktop talk to other apps. A <strong>read-only token</strong> lets yours look up and analyze your") + ' TTLab ' + flMsg('ui.tour.ws.mcp.suf', null, "records, never change them. Revoke it any time. <strong>Pro</strong>, under your account.") +
          '<div class="ftk-card"><div id="ftm-mcp"><div class="ftk-row" id="ftk-a1b2"><code>fl_mcp_••••a1b2</code><span class="ftk-meta">' + flMsg('ui.tour.ws.mcp.age', null, "Read-only · 3 days ago") + '</span><button type="button" class="ftk-btn" onclick="flTourMock(\'mcp-revoke\',\'a1b2\')">' + flMsg('ui.tour.mock.revoke', null, "Revoke") + '</button></div></div>' +
          '<button type="button" class="ftp-btn ftp-ghost" onclick="flTourMock(\'mcp-create\')">' + flMsg('ui.tour.ws.mcp.create', null, "+ Create token") + '</button></div><div class="ftp-mock">' + flMsg('ui.tour.ws.mock_none', null, "Sample screen. Nothing is created.") + '</div>' },
      { id: 'workspaces', title: flMsg('ui.tour.ws.workspaces.title', null, "Workspaces"), mode: 'next', wide: true,
        body: '<div class="ftk-ws"><div class="ftk-card ftk-on"><strong>' + flMsg('ui.tour.ws.ws_yours', null, "Your workspace") + '</strong><span class="ftk-meta">Northwind Labs · ' + flMsg('ui.col.owner', null, "Owner") + '</span></div><div class="ftk-card"><strong>' + flMsg('ui.tour.ws.ws_other', null, "John Doe’s workspace") + '</strong><span class="ftk-meta">Doe Coatings · ' + flMsg('ui.tour.ws.editor', null, "Editor") + '</span></div></div>' +
          flMsg('ui.tour.ws.workspaces.body', null, "Switch between workspaces you own and ones you’ve been invited to. Each has its own data. <strong>Pro</strong>: share a workspace with your team.") + '<div class="ftp-mock">' + flMsg('ui.tour.ws.mock_sample', null, "Sample screen.") + '</div>' },
      { id: 'members', title: flMsg('ui.tour.ws.members.title', null, "Who can do what"), mode: 'next', wide: true,
        body: '<div class="ftk-card">' +
          '<div class="ftk-row" id="ftw-1"><strong>Alex Rivera</strong><span class="ftk-meta">' + flMsg('ui.col.owner', null, "Owner") + '</span></div>' +
          '<div class="ftk-row" id="ftw-2"><strong>Priya Shah</strong><span class="ftk-meta">' + flMsg('ui.tour.ws.role_editor', null, "Editor · can create and change records") + '</span><button type="button" class="ftk-btn" onclick="flTourMock(\'member-remove\',\'2\')">' + flMsg('ui.inst.remove', null, "Remove") + '</button></div>' +
          '<div class="ftk-row" id="ftw-3"><strong>Sam Lee</strong><span class="ftk-meta">' + flMsg('ui.tour.ws.role_viewer', null, "Viewer · can read, can’t change") + '</span><button type="button" class="ftk-btn" onclick="flTourMock(\'member-remove\',\'3\')">' + flMsg('ui.inst.remove', null, "Remove") + '</button></div>' +
          '</div>' + flMsg('ui.tour.ws.roles_pre', null, "<strong>Owners</strong> invite and manage members and billing, <strong>Editors</strong> change data, <strong>Viewers</strong> read. Removing someone takes effect right away. <strong>Pro</strong>.") + '<div class="ftp-mock">' + flMsg('ui.tour.ws.mock_members', null, "Sample screen. Nobody is removed.") + '</div>' },
      { id: 'data-intro', title: flMsg('ui.tour.ws.data_intro.title', null, "Your data"), mode: 'next',
        body: flMsg('ui.tour.ws.data_intro.body', null, "Last stop. Storage and backups live in <strong>Settings → Data</strong>; the Tour opens it for you next.") },
      // Point at My Data (export / import), not the whole page: the top of the
      // page is the demo loaders, so the step described what was off screen.
      { id: 'data-view', route: 'data', target: '.data-fold[data-fold-key="mydata"]', mode: 'next', pad: 6,
        before: () => { const h = document.querySelector('.data-fold[data-fold-key="mydata"] .data-fold-head'); if (h && !h.classList.contains('open')) h.click(); },
        title: flMsg('ui.tour.ws.data_view.title', null, "Where your data lives"), body: flMsg('ui.tour.ws.data_view.body', null, "Free keeps everything in this browser: export a backup file any time, or import one. <strong>Storage &amp; backups</strong> below keeps automatic snapshots. Pro syncs to the cloud and across devices. Demo datasets load from the top of this page.") },
    ],
  },
];

// ---- presets for Skip ------------------------------------------------------------------
function _tsEnsureFormula(ctx) {
  const water = _tsFirst('ingredients', i => /water/i.test(i.name)) || _tsFirst('ingredients');
  const other = (ctx.ingredientId && _tsFirst('ingredients', i => i.id === ctx.ingredientId)) || _tsFirst('ingredients', i => !water || i.id !== water.id);
  const composition = [];
  if (other) composition.push({ ingredientId: other.id, amount: 5, unit: 'wt%' });
  if (water) composition.push({ ingredientId: water.id, amount: 95, unit: 'wt%', role: 'Solvent / q.s.' });
  return createFormulation({ name: 'Daily moisturizer v1', projectId: ctx.projectId || null, status: 'Draft', composition });
}
function _tsEnsureBatch(ctx) {
  return createBatch({ formulationId: ctx.formulaId, targetQuantity: 1, unit: 'kg', status: 'Planned', description: 'Tour batch', preparedDate: flTodayIso() });
}
function _tsEnsureSample(ctx) {
  return createSample({ formulationId: ctx.formulaId, batchId: ctx.batchId, quantity: 50, unit: 'g', status: 'Prepared', preparedDate: flTodayIso() });
}
function _tsEnsureTest(ctx) {
  return createTestResult({ sampleId: ctx.sampleId, reportName: 'Tour test', testDate: flTodayIso(), measurements: [{ parameter: 'pH', value: '5.5', unit: '' }] });
}
function _tsEnsureWorkflow() {
  return wfCreate({ name: 'Approved formulas', steps: [{ action: 'open_list', fields: { view: 'formulas', search: 'Approved' } }], params: [] });
}
