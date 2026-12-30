// ============================================================
// WORKFLOWS — saveable, re-runnable sequences of assistant actions.
// ------------------------------------------------------------
// A workflow is a named list of steps, each one an action the ✦ assistant
// can produce, in three classes:
//   • navigation (WF_NAV_ACTIONS): open a filtered list / record / analysis
//     view / report, compare, find-by-results, plus the workflow-only
//     query-as-selector steps. Run freely.
//   • analysis (WF_ANALYSIS_ACTIONS): correlation, model fit, optimum, next
//     experiments, DOE recommendation. Read-only but Pro (ai.analysis); the
//     results are shown together when the run ends.
//   • write (WF_WRITE_ACTIONS): create / update records. Pro (ai.write) and
//     always confirmed before running.
// Record references can be tokenized into ${params} picked at run time.
// Design + roadmap: docs/WORKFLOWS_PLAN.md.
//
// It reuses the EXACT handlers the ✦ action cards use (_aiApplyOpenList /
// _aiApplyOpenView / _aiApplyCompare / _aiApplyFindResults / _aiApplyReport /
// _aiExecuteAnalysis / _aiExecuteAction), so "run a workflow" and "click the
// card's button" do the same thing, gates included.
//
// Storage: localStorage, mirrored per user to the cloud for workflows created
// in a cloud workspace (see the sync bridge below).
// ============================================================
const WF_LS_KEY = 'formlab_workflows';

// Read-only navigation actions — run freely, no confirm.
// compare_matching / open_matching are workflow-only "query as selector" steps:
// they resolve a smart-search filter to a live record set at run time (js/views/
// smart-search.js) and compare it / open the first match — the read-side
// step-output dependency ("filter formulas, then compare them").
const WF_NAV_ACTIONS = new Set([
  'open_list', 'open_record', 'open_view', 'compare', 'find_by_results', 'open_report',
  'compare_matching', 'open_matching',
]);

// Mutating actions — captured from the ✦ assistant (which produced a valid,
// tier-checked payload) and executed through the SAME _aiExecuteAction path the
// chat's Apply button uses, so the Pro gate, Viewer gate, audit log and
// cloud-sync hook all fire unchanged. Two extra guardrails on top: a workflow
// with any of these is Pro-only to RUN, and always prompts a confirm first.
const WF_WRITE_ACTIONS = new Set([
  'create_ingredient', 'update_ingredient', 'create_project', 'update_project',
  'create_formula', 'update_formula', 'create_batch', 'update_batch',
  'create_sample', 'update_sample', 'create_test_report', 'update_test_report',
  'create_step_preset', 'add_formula_steps', 'blend_batches', 'register_blend_as_formula',
  'estimate_missing_costs', 'move_to_location',
]);

// Analysis actions — read-only, but they compute on the workspace's data and
// are Pro (ai.analysis). Run through the assistant's _aiExecuteAnalysis (same
// gate); their result tables are collected and shown when the run ends.
const WF_ANALYSIS_ACTIONS = new Set([
  'run_correlation', 'fit_model', 'find_optimum', 'suggest_experiments', 'recommend_design',
]);

const _wfIsRunnable = (action) => WF_NAV_ACTIONS.has(action) || WF_WRITE_ACTIONS.has(action) || WF_ANALYSIS_ACTIONS.has(action);
const _wfHasWrites = (wf) => (wf && wf.steps || []).some(s => WF_WRITE_ACTIONS.has(s.action));
function _wfCanWrite() {
  if (typeof _aiCanWrite === 'function') return _aiCanWrite();
  return typeof hasFeature === 'function' && hasFeature('ai.write');
}
// "create_test_report" → "Create test report" for the confirm summary.
function _wfWriteLabel(action) {
  const verbs = { create: 'Create', update: 'Update', add: 'Add', blend: 'Blend', register: 'Register', estimate: 'Estimate' };
  const parts = String(action).split('_');
  return (verbs[parts[0]] || parts[0]) + (parts.length > 1 ? ' ' + parts.slice(1).join(' ') : '');
}

// ---- Who may run what (Pro / Team, 15 Nov) ---------------------------------
// A workflow that only opens, compares, reports or analyses changes nothing, so
// anyone in the workspace may run it (a viewer, an auditor). One that changes
// data needs the rights each change needs, checked BEFORE the confirm, so a run
// is never half-applied: the role (window.flMyCaps, Team) for every save the
// step makes, and the view-only states (a viewer, a lapsed workspace, a tab
// another tab is editing). The data layer still refuses each save on its own.
const _WF_WRITE_SAVES = {
  create_ingredient: ['createIngredient'], update_ingredient: ['updateIngredient'], estimate_missing_costs: ['updateIngredient'],
  create_project: ['createProject'], update_project: ['updateProject'],
  create_formula: ['createFormulation'], update_formula: ['updateFormulation'], add_formula_steps: ['updateFormulation'],
  register_blend_as_formula: ['createFormulation', 'updateBatch'],
  create_batch: ['createBatch'], update_batch: ['updateBatch'], blend_batches: ['createBatch'],
  create_sample: ['createSample'], update_sample: ['updateSample'],
  move_to_location: ['updateLot', 'updateBatch', 'updateSample'],
  create_test_report: ['createTestResult'], update_test_report: ['updateTestResult'],
  create_step_preset: ['createProcedureTemplate'],
};
// A batch set In Progress / Completed takes its ingredients out of stock as well.
const _WF_STOCK_STATUS = /^(in progress|completed)$/i;
function _wfSavesFor(step) {
  const saves = (_WF_WRITE_SAVES[step.action] || []).slice();
  const f = step.fields || {};
  if ((step.action === 'create_batch' || step.action === 'update_batch') && _WF_STOCK_STATUS.test(String(f.status || '').trim())) saves.push('recordStockMovement');
  return saves;
}
// Why nothing here can be changed right now, or null.
function _wfReadOnlyReason() {
  const b = (typeof document !== 'undefined') ? document.body : null;
  if (!b || !b.classList) return null;
  if (b.classList.contains('fv-viewer')) return b.classList.contains('fl-lapsed')
    ? 'This workspace’s subscription ended, so it is read-only.'
    : 'You have view-only access here. Ask the workspace owner to make you an Editor.';
  if (b.classList.contains('fl-tab-ro')) return 'Another TTLab tab is editing. Click “Edit in this tab” first.';
  return null;
}
// The role's refusal for one change step, or null (Pro, Free and full roles: always null).
function _wfRoleReason(step) {
  const g = (typeof window !== 'undefined') ? window.FL_ROLE_GATE : null;
  const caps = (typeof window !== 'undefined') ? window.flMyCaps : null;
  if (!g || !Array.isArray(caps)) return null;
  for (const fn of _wfSavesFor(step)) {
    const miss = g.missing(caps, g.forData(fn));
    if (miss) return g.message(caps, miss);
  }
  return null;
}
// The change steps this person can't run: [{ label, reason }]. One shared reason
// (view-only) is reported once, not per step.
function _wfBlockedSteps(steps) {
  const writes = (steps || []).filter(s => WF_WRITE_ACTIONS.has(s.action));
  if (!writes.length) return [];
  const ro = _wfReadOnlyReason();
  if (ro) return [{ label: '', reason: ro }];
  return writes.map(s => ({ label: _wfStepLabel(s), reason: _wfRoleReason(s) })).filter(x => x.reason);
}
// Change steps whose record can't be found now (deleted, renamed, or in a
// project this person can't see): they'd be skipped, so the confirm says so.
function _wfStepWarnings(steps) {
  if (typeof _aiActionPreview !== 'function') return [];
  const out = [];
  (steps || []).forEach(s => {
    if (!WF_WRITE_ACTIONS.has(s.action)) return;
    let pv = null; try { pv = _aiActionPreview(s); } catch (_) {}
    if (pv && pv.blocked) out.push({ label: _wfStepLabel(s), reason: pv.blocked });
  });
  return out;
}
// Approved work (Part 11 controls on): the records these steps would change that
// need a "Reason for change". [{ entity, id, label }]
const _WF_REASON_TARGET = {
  update_formula: ['formulation', 'formula', f => f.target || f.formula || f.uid || f.name],
  add_formula_steps: ['formulation', 'formula', f => f.formula || f.target || f.uid || f.name],
  update_test_report: ['testResult', 'test', f => f.target || f.uid || f.reportName],
};
function _wfReasonTargets(steps) {
  if (typeof flReasonNeeded !== 'function' || typeof _aiResolveRecord !== 'function') return [];
  const out = [], seen = new Set();
  (steps || []).forEach(s => {
    const t = _WF_REASON_TARGET[s.action]; if (!t) return;
    let r = null; try { r = _aiResolveRecord(t[1], t[2](s.fields || {})); } catch (_) {}
    if (!r || !r.rec || seen.has(t[0] + ':' + r.rec.id)) return;
    let need = false; try { need = !!flReasonNeeded(t[0], r.rec); } catch (_) {}
    if (need) { seen.add(t[0] + ':' + r.rec.id); out.push({ entity: t[0], id: r.rec.id, label: r.label }); }
  });
  return out;
}
// "Can't run" dialog: what this person can't do, and why.
function _wfShowBlocked(wf, blocked) {
  const escFn = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  if (blocked.length === 1 && !blocked[0].label) {   // one shared reason: a toast is enough
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.6d3edcbcca", { defaultValue: "Can't run \"{{p0}}\": it changes data. {{p1}}", p0: wf.name, p1: blocked[0].reason }) : (`Can't run "${wf.name}": it changes data. ${blocked[0].reason}`)));
    return;
  }
  const lines = blocked.map(b => `• <strong>${escFn(b.label)}</strong>: ${escFn(b.reason)}`).join('<br>');
  const msg = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.8018f59f5d", { defaultValue: "<strong>{{p0}}</strong> makes changes your role can't make, so nothing was run:<br><br>{{p1}}", p0: escFn(wf.name), p1: lines }) : (`<strong>${escFn(wf.name)}</strong> makes changes your role can't make, so nothing was run:<br><br>${lines}`));
  if (typeof document === 'undefined' || !document.body) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.5af68ed0f0", { defaultValue: "Can't run \"{{p0}}\": {{p1}}", p0: wf.name, p1: blocked[0].reason }) : (`Can't run "${wf.name}": ${blocked[0].reason}`))); return; }
  document.getElementById('wf-blocked-modal')?.remove();
  const el = document.createElement('div'); el.className = 'modal-backdrop'; el.id = 'wf-blocked-modal';
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.html.template.b9ddb064c8", { defaultValue: "<div class=\"modal\" onclick=\"event.stopPropagation()\"> <div class=\"modal-header\"><h3>Can’t run this workflow</h3>{{p0}}</div> <div class=\"modal-body\"><div style=\"font-size:13px;line-height:1.6\">{{p1}}</div></div> <div class=\"modal-footer\"><button class=\"btn btn-secondary\" onclick=\"document.getElementById('wf-blocked-modal').remove()\">Close</button></div> </div>", p0: typeof flModalX === 'function' ? flModalX("document.getElementById('wf-blocked-modal').remove()") : '', p1: msg }) : (`<div class="modal" onclick="event.stopPropagation()">
      <div class="modal-header"><h3>Can’t run this workflow</h3>${typeof flModalX === 'function' ? flModalX("document.getElementById('wf-blocked-modal').remove()") : ''}</div>
      <div class="modal-body"><div style="font-size:13px;line-height:1.6">${msg}</div></div>
      <div class="modal-footer"><button class="btn btn-secondary" onclick="document.getElementById('wf-blocked-modal').remove()">Close</button></div>
    </div>`));
  el.addEventListener('click', () => el.remove());
  document.body.appendChild(el);
}

function _wfLoad() {
  try { const raw = localStorage.getItem(WF_LS_KEY); const a = raw ? JSON.parse(raw) : []; return Array.isArray(a) ? a : []; }
  catch (_) { return []; }
}
function _wfSaveAll(list) {
  try { localStorage.setItem(WF_LS_KEY, JSON.stringify(list)); } catch (_) {}
}
function _wfGenId() { return 'wf_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

// ---- Per-user cloud sync bridge -----------------------------------------
// Workflows live in localStorage. Only a workflow CREATED while signed in to a
// cloud workspace syncs — it's stamped with that workspace id (wf.wsId), and
// window.__pro (js/pro/index.js) mirrors it to the `workflows` table (migration
// 0087) so it follows the user across devices. A workflow built on Free (no
// wsId) stays LOCAL forever: logging in never retro-uploads it, and editing or
// running it while signed in never promotes it. That's the deliberate contract —
// local work is local until you rebuild it in your account. Convergence for
// synced workflows is row-level LWW on updatedAt; deletes push a tombstone.
// The active cloud workspace id, or null when signed out / local-mode / Free.
function _wfCurrentWs() { try { return (window.__pro && window.__pro.syncWs) ? (window.__pro.syncWs() || null) : null; } catch (_) { return null; } }
// A workflow syncs only if it belongs to the workspace currently being synced.
function _wfSyncable(wf) { return !!(wf && wf.wsId && wf.wsId === _wfCurrentWs()); }
function _wfNotifySave(wf) { try { if (_wfSyncable(wf) && window.__pro.onWorkflowSave) window.__pro.onWorkflowSave(wf); } catch (_) {} }
function _wfNotifyDelete(wf, ts) { try { if (_wfSyncable(wf) && window.__pro.onWorkflowDelete) window.__pro.onWorkflowDelete(wf.id, ts); } catch (_) {} }

// The local set, for the pro pull's LWW merge. Global (called from js/pro).
function wfLocalForSync() { return _wfLoad(); }

// First-upgrade migration (Free→Pro): stamp every untagged (Free-built) workflow
// with the workspace so it becomes part of that account's synced set, and return
// the lifted workflows for the pro layer to upload. Called ONCE, from the same
// consent-gated migrateIfNeeded() that lifts the rest of the local data — so Free
// workflows carry into Pro exactly like formulas/ingredients do, and only when
// the user agrees. Already-tagged workflows (another workspace's) are left alone.
function wfMigrateToWorkspace(wsId) {
  if (!wsId) return [];
  const l = _wfLoad(); const lifted = []; let changed = false;
  l.forEach(w => { if (w && !w.wsId) { w.wsId = wsId; lifted.push(w); changed = true; } });
  if (changed) _wfSaveAll(l);
  return lifted;
}

// A cloud row (snake_case, from the `workflows` table) → local store shape.
// wsId is stamped from the workspace this row belongs to so the next merge
// recognises it as a synced (not local-only) workflow.
function _wfRowToLocal(r, wsId) {
  return {
    id: String(r.id), name: r.name || '', description: r.description || '',
    steps: Array.isArray(r.steps) ? r.steps : [],
    params: Array.isArray(r.params) ? r.params : [],
    runCount: Number(r.run_count) || 0,
    lastRunAt: (r.last_run_at != null) ? Number(r.last_run_at) : null,
    createdAt: Number(r.created_at) || 0,
    updatedAt: Number(r.updated_at) || 0,
    wsId: wsId || r.workspace_id || null,
  };
}

// Row-level LWW reconcile of THIS workspace's synced workflows against the cloud
// rows. Canonical (lives with the store, not the transport) so it's unit-testable.
// Returns { list } to persist and { push } to upload. Rules for a workflow that
// belongs to `currentWs` (wf.wsId === currentWs): highest updated_at wins; a
// cloud tombstone removes it unless a strictly-newer local edit resurrects it;
// a local id the cloud is missing/stale on is pushed up. Local workflows that do
// NOT belong to currentWs — Free-built (no wsId) or another workspace's — are
// kept verbatim and NEVER uploaded: local work stays local.
function _wfMergeCloud(local, cloudRows, currentWs) {
  const merged = {};   // id -> { deleted, updatedAt, wf }
  (cloudRows || []).forEach(row => {
    if (!row || row.id == null) return;
    merged[String(row.id)] = { deleted: row.deleted_at != null, updatedAt: Number(row.updated_at) || 0, wf: _wfRowToLocal(row, currentWs) };
  });
  const push = [], extras = [];
  (local || []).forEach(wf => {
    if (!wf || wf.id == null) return;
    if (!(currentWs && wf.wsId === currentWs)) { extras.push(wf); return; }   // not this workspace's synced set → keep, never push
    const id = String(wf.id), lu = Number(wf.updatedAt) || 0, c = merged[id];
    if (!c || lu > c.updatedAt) { merged[id] = { deleted: false, updatedAt: lu, wf }; push.push(wf); }
  });
  const list = Object.keys(merged).filter(id => !merged[id].deleted).map(id => merged[id].wf).concat(extras);
  return { list, push };
}
// Replace the local set with the merged authoritative list from the cloud pull.
function wfApplyCloud(list) {
  if (!Array.isArray(list)) return;
  _wfSaveAll(list.map(w => ({
    id: w.id, name: w.name || '', description: w.description || '',
    params: Array.isArray(w.params) ? w.params : [],
    steps: Array.isArray(w.steps) ? w.steps : [],
    createdAt: w.createdAt || 0, updatedAt: w.updatedAt || 0,
    runCount: w.runCount || 0, lastRunAt: w.lastRunAt != null ? w.lastRunAt : null,
    wsId: w.wsId || null,
  })));
  if (typeof currentView !== 'undefined' && currentView === 'workflows') renderWorkflows();
}

// A workflow is "active" in the current context if it's a local/Free one (no
// wsId) or belongs to the workspace you're signed into. This keeps the device-
// global store from showing another account's synced workflows — the equivalent
// of the main db keeping the cloud cache separate from the Free store — so we can
// safely leave local workflows in place on sign-out instead of wiping them.
function _wfVisible(w) { const cw = _wfCurrentWs(); return !!w && (!w.wsId || w.wsId === cw); }
function wfList()   { return _wfLoad().filter(_wfVisible).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)); }
function wfGet(id)  { return _wfLoad().find(w => w.id === id) || null; }
function wfDelete(id) {
  const l = _wfLoad(), w = l.find(x => x.id === id);
  _wfSaveAll(l.filter(x => x.id !== id));
  if (w) _wfNotifyDelete(w, Date.now());
  if (typeof currentView !== 'undefined' && currentView === 'workflows') renderWorkflows();
}
function wfRename(id, name) {
  const l = _wfLoad(), w = l.find(x => x.id === id);
  if (w && name && name.trim()) { w.name = name.trim(); w.updatedAt = Date.now(); _wfSaveAll(l); _wfNotifySave(w); }
  if (typeof currentView !== 'undefined' && currentView === 'workflows') renderWorkflows();
}
// Edit an existing workflow's name / steps / params in place (used by the
// builder in edit mode). Bumps the LWW clock and mirrors to cloud if synced.
function wfUpdate(id, { name, steps, params }) {
  const l = _wfLoad(), w = l.find(x => x.id === id);
  if (!w) return null;
  if (name != null && String(name).trim()) w.name = String(name).trim();
  if (Array.isArray(steps)) w.steps = steps.map(s => ({ action: s.action, fields: s.fields || {} }));
  if (Array.isArray(params)) w.params = params.map(p => ({ key: p.key, label: p.label, type: p.type }));
  w.updatedAt = Date.now();
  _wfSaveAll(l); _wfNotifySave(w);
  return w;
}
function wfCreate({ name, description, steps, params }) {
  const list = _wfLoad();
  const wf = {
    id: _wfGenId(),
    name: (name || 'Untitled workflow').trim(),
    description: (description || '').trim(),
    params: (Array.isArray(params) ? params : []).map(p => ({ key: p.key, label: p.label, type: p.type })),
    steps: (Array.isArray(steps) ? steps : []).map(s => ({ action: s.action, fields: s.fields || {} })),
    createdAt: Date.now(), updatedAt: Date.now(), runCount: 0,
    wsId: _wfCurrentWs(),   // stamp the workspace if signed in → this workflow syncs; null on Free → stays local
  };
  list.push(wf); _wfSaveAll(list);
  _wfNotifySave(wf);
  return wf;
}

// ---- Parameters (v2) ----------------------------------------------------
// A workflow can declare typed params; step field values that were concrete at
// capture time (e.g. "FRM-001") become "${key}" tokens, bound to a record the
// user picks at run time. Detection + binding reuse the assistant's _aiFindByRef
// resolver, so a param resolves the same way the AI does.

// The full record-type registry: `type` doubles as the AI action's `type` field
// (see _AI_NAV_TYPES / _AI_REPORT_TYPES in gemini.js) AND the param type used by
// the run-form picker, so the manual builder, capture-detection, and parameter
// prompting all speak one vocabulary. `report:true` = has a PDF report spec.
const _WF_PARAM_TYPES = [
  { type: 'project',    coll: () => db.projects || [],      label: 'Project',     report: true },
  { type: 'formula',    coll: () => db.formulations || [],  label: 'Formula',     report: true },
  { type: 'ingredient', coll: () => db.ingredients || [],   label: 'Ingredient',  report: false },
  { type: 'batch',      coll: () => db.batches || [],       label: 'Batch',       report: true },
  { type: 'sample',     coll: () => db.samples || [],       label: 'Sample',      report: false },
  { type: 'panel',      coll: () => db.templates || [],     label: 'Test panel',  report: true },
  { type: 'method',     coll: () => db.parameters || [],    label: 'Test method', report: true },
  { type: 'test',       coll: () => db.testResults || [],   label: 'Test report', report: false },
  { type: 'equipment',  coll: () => db.equipment || [],     label: 'Equipment',   report: false },
  { type: 'supplier',   coll: () => (db.suppliers || []).filter(s => s && !s._trashed), label: 'Supplier', report: false },
  { type: 'client',     coll: () => (db.clients || []).filter(c => c && !c._trashed), label: 'Client', report: false },
  { type: 'steppreset', coll: () => db.procedureTemplates || [], label: 'Step preset', report: false },
  // DOE designs have a report but no detail page: report-only (never offered for
  // "Open a record"). `noun` keeps the acronym in step labels.
  { type: 'doedesign',  coll: () => db.doeDesigns || [],     label: 'DOE design',  report: true, reportOnly: true, noun: 'DOE design' },
];
function _wfTypeMeta(type) { return _WF_PARAM_TYPES.find(t => t.type === type) || null; }

// ---- Query-as-selector (compare / open a filtered set) ------------------
// Each entry maps a workflow entity key to the pieces needed to run its list's
// smart-search DSL headlessly and act on the result. `view`/`vocab` are the
// GLOBAL projection fn names (js/views/*.js) resolved lazily via window[...] so
// script load-order and a missing vocab never throw. `compareMode` is the
// openTestCompareWith bucket (only formulas/samples/tests are comparable);
// `route` is the detail view for "open the match".
const _WF_SEARCH_ENTITIES = {
  formula:    { coll: () => db.formulations || [], view: '_smartFormulationView',      vocab: '_smartFormulationVocab',      route: 'formulation-detail', compareMode: 'formulations', label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.object.03d0a63029", { defaultValue: "Formulas" }) : ('Formulas')),    one: 'formula' },
  sample:     { coll: () => db.samples || [],      view: '_smartSampleView',           vocab: '_smartSampleVocab',           route: 'sample-detail',      compareMode: 'samples',      label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.object.d320b4c6e8", { defaultValue: "Samples" }) : ('Samples')),     one: 'sample' },
  test:       { coll: () => db.testResults || [],  view: '_smartTestResultView',       vocab: '_smartTestResultVocab',       route: 'test-detail',        compareMode: 'tests',        label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.object.5f52668728", { defaultValue: "Test reports" }) : ('Test reports')),one: 'test report' },
  batch:      { coll: () => db.batches || [],      view: '_smartBatchView',            vocab: '_smartBatchVocab',            route: 'batch-detail',                                    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.object.580a13e398", { defaultValue: "Batches" }) : ('Batches')),     one: 'batch' },
  ingredient: { coll: () => db.ingredients || [],  view: '_smartIngredientView',       vocab: '_smartIngredientVocab',       route: 'ingredient-detail',                               label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.object.84d8f77550", { defaultValue: "Ingredients" }) : ('Ingredients')), one: 'ingredient' },
  project:    { coll: () => db.projects || [],     view: '_smartProjectView',          vocab: '_smartProjectVocab',          route: 'project-detail',                                  label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.object.0881c6c898", { defaultValue: "Projects" }) : ('Projects')),    one: 'project' },
  method:     { coll: () => db.parameters || [],   view: '_smartParameterView',        vocab: '_smartParameterVocab',        route: 'parameter-detail',                                label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.object.1a1d9c47e9", { defaultValue: "Test methods" }) : ('Test methods')),one: 'test method' },
  panel:      { coll: () => db.templates || [],    view: '_smartTemplateView',         vocab: '_smartTemplateVocab',         route: 'template-detail',                                 label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.object.14ff669555", { defaultValue: "Test panels" }) : ('Test panels')), one: 'test panel' },
  equipment:  { coll: () => db.equipment || [],    view: '_smartEquipmentView',        vocab: '_smartEquipmentVocab',        route: 'equipment-detail',                                label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.object.1aaf8a6d98", { defaultValue: "Equipment" }) : ('Equipment')),   one: 'equipment' },
};
_WF_SEARCH_ENTITIES.steppreset = { coll: () => db.procedureTemplates || [], view: '_smartProcedureTemplateView', vocab: '_smartProcedureTemplateVocab', route: 'procedure-template-detail', label: 'Step presets', one: 'step preset' };
_WF_SEARCH_ENTITIES.client = { coll: () => (db.clients || []).filter(c => c && !c._trashed), view: '_smartClientView', vocab: '_smartClientVocab', route: 'client-detail', label: 'Clients', one: 'client' };
// Suppliers search over their list rows (the smart view reads rolled-up fields).
_WF_SEARCH_ENTITIES.supplier = { coll: () => (typeof _supRows === 'function' ? _supRows() : (db.suppliers || [])), view: '_smartSupView', vocab: '_smartSupVocab', route: 'supplier-detail', label: 'Suppliers', one: 'supplier' };
const _WF_COMPARE_CAP = 8;   // side-by-side compare gets unusable past a handful

// Resolve a smart-search filter to the matching records for an entity. Uses the
// shared runSmartFilter for a structured query; falls back to a name/uid/report-
// name substring for a plain keyword (mirrors the list views' legacy search).
// Empty filter → the whole collection.
function _wfResolveMatches(entKey, query) {
  const e = _WF_SEARCH_ENTITIES[entKey]; if (!e) return [];
  const coll = e.coll() || [];
  const q = String(query || '').trim();
  if (!q) return coll.slice();
  const view = (typeof window !== 'undefined') ? window[e.view] : null;
  const vocab = (typeof window !== 'undefined') ? window[e.vocab] : null;
  if (typeof runSmartFilter === 'function' && typeof view === 'function') {
    const res = runSmartFilter(q, coll, view, (typeof vocab === 'function' ? vocab : undefined));
    if (res && res.isSmart && !res.error) return Array.isArray(res.filtered) ? res.filtered : [];
  }
  const lc = q.toLowerCase();
  return coll.filter(r => [r.name, r.uid, r.reportName].some(x => String(x == null ? '' : x).toLowerCase().includes(lc)));
}

// Capture-detection only fuzzy-matches these types. The fuller registry above
// powers the builder (where the user picks the type explicitly), but auto-detect
// stays on the high-signal, uniquely-identifiable kinds — test reports, methods,
// and equipment share loose name/UID shapes that would cause false positives.
const _WF_DETECT_SAFE = new Set(['project', 'formula', 'ingredient', 'batch', 'sample', 'panel']);

// If a string value resolves to a known record, return {type,label,rec}; else null.
function _wfResolveRefType(val) {
  if (typeof val !== 'string' || val.trim().length < 2) return null;
  if (typeof _aiFindByRef !== 'function') return null;
  for (const t of _WF_PARAM_TYPES) {
    if (!_WF_DETECT_SAFE.has(t.type)) continue;
    const rec = _aiFindByRef(t.coll(), val);
    if (rec) return { type: t.type, label: t.label, rec };
  }
  return null;
}

// Keys whose values are keywords / queries / enums, NOT record references — so
// e.g. view:'formulas', search:'status == Approved', status:'Approved' are never
// mistaken for a record by the fuzzy resolver.
// Analysis steps name VARIABLES (inputs / output / variables / targets /
// factors), and an ingredient-named input like "Titanium Dioxide" must not turn
// into an ask-each-run ingredient param. Their `formulas` scope stays detectable.
const _WF_NONREF_KEYS = new Set(['view', 'tab', 'mode', 'agg', 'goal', 'model', 'count', 'search', 'query', 'status', 'type', 'sort', 'viewMode', 'tile',
  'inputs', 'output', 'variables', 'targets', 'factors', 'budget', 'value', 'low', 'high']);

// Walk a fields object (bounded depth) collecting distinct string leaf values
// that resolve to a record — the parameterization candidates. Deduped by value.
function _wfDetectRefs(fields, depth, out, seen) {
  out = out || []; seen = seen || new Set(); depth = depth || 0;
  if (fields == null || depth > 3) return out;
  const consider = (v) => {
    if (typeof v === 'string') {
      if (seen.has(v)) return;
      const r = _wfResolveRefType(v);
      if (r) { seen.add(v); out.push({ value: v, type: r.type, label: r.label, recName: r.rec.name || r.rec.reportName || r.rec.uid || v }); }
    } else if (v && typeof v === 'object') {
      _wfDetectRefs(v, depth + 1, out, seen);
    }
  };
  if (Array.isArray(fields)) fields.forEach(consider);
  else if (typeof fields === 'object') { for (const k in fields) { if (_WF_NONREF_KEYS.has(k)) continue; consider(fields[k]); } }
  return out;
}

// Deep-clone helper (structuredClone with a JSON fallback).
function _wfClone(o) { try { return structuredClone(o); } catch (_) { return JSON.parse(JSON.stringify(o)); } }

// Replace every occurrence of the exact string `oldVal` with `newVal` (recursive).
function _wfReplaceValue(node, oldVal, newVal) {
  if (Array.isArray(node)) return node.map(x => _wfReplaceValue(x, oldVal, newVal));
  if (node && typeof node === 'object') { const o = {}; for (const k in node) o[k] = _wfReplaceValue(node[k], oldVal, newVal); return o; }
  return (node === oldVal) ? newVal : node;
}

// Substitute ${key} tokens in a fields tree with the bound values.
function _wfSubstitute(node, map) {
  if (Array.isArray(node)) return node.map(x => _wfSubstitute(x, map));
  if (node && typeof node === 'object') { const o = {}; for (const k in node) o[k] = _wfSubstitute(node[k], map); return o; }
  if (typeof node === 'string') return node.replace(/\$\{([a-zA-Z0-9_]+)\}/g, (m, k) => (map[k] != null ? map[k] : m));
  return node;
}

function _wfUniqueParamKey(params, type) {
  let n = 0, key;
  do { key = type + (n ? String(n + 1) : ''); n++; } while (params.some(p => p.key === key));
  return key;
}

// Collect every ${key} token referenced anywhere in a set of steps' fields —
// used to drop now-orphaned params when a step is removed from a draft.
function _wfReferencedKeys(steps) {
  const keys = new Set();
  const walk = (n) => {
    if (typeof n === 'string') { (n.match(/\$\{([a-zA-Z0-9_]+)\}/g) || []).forEach(t => keys.add(t.slice(2, -1))); }
    else if (n && typeof n === 'object') { for (const k in n) walk(n[k]); }
  };
  (steps || []).forEach(s => walk(s.fields));
  return keys;
}

// A step's fields carry an unbound ${...} token → the workflow needs input.
function _wfHasParams(wf) { return !!(wf && Array.isArray(wf.params) && wf.params.length); }

// A short human label for a step, reusing the action-card preview so the
// workflow list reads the same way the chat card did.
function _wfStepLabel(step) {
  const f = step.fields || {};
  // A parameterized record step ($ {token} query) has no concrete target to
  // preview — describe its shape instead of falling through to the raw action.
  if (typeof f.query === 'string' && /^\$\{[a-zA-Z0-9_]+\}$/.test(f.query)) {
    const meta = _wfTypeMeta(f.type);
    const noun = meta ? (meta.noun || meta.label.toLowerCase()) : 'record';
    if (step.action === 'open_report') return `Report a ${noun}`;
    if (step.action === 'open_record') return `Open a ${noun}`;
  }
  // List / analysis-view steps: name the actual list (and its filter) or view,
  // not the generic "Open list" the action-card preview returns — so the builder's
  // Steps section and the saved-workflow summary say what the step really does.
  if (step.action === 'open_list') {
    const meta = _WF_BUILDER_LISTS.find(l => l.key === (f.view || ''));
    const base = `Open ${meta ? meta.label : (f.view || 'list')}`;
    return f.search ? `${base} · ${f.search}` : base;
  }
  if (step.action === 'open_view') {
    const meta = _WF_BUILDER_VIEWS.find(v => v.key === (f.view || ''));
    return `Open ${meta ? meta.label : (f.view || 'view')}`;
  }
  if (step.action === 'compare_matching') {
    const e = _WF_SEARCH_ENTITIES[f.entity];
    return `Compare ${e ? e.label.toLowerCase() : 'records'}${f.search ? ` · ${f.search}` : ''}`;
  }
  if (step.action === 'open_matching') {
    const e = _WF_SEARCH_ENTITIES[f.type];
    return `Open ${e ? e.one : 'record'}${f.search ? ` · ${f.search}` : ''}`;
  }
  if (typeof _aiActionPreview === 'function') {
    try { const pv = _aiActionPreview(step); if (pv && pv.title) return pv.title; } catch (_) {}
  }
  if (WF_WRITE_ACTIONS.has(step.action)) return _wfWriteLabel(step.action);   // e.g. a parameterized target the preview can't resolve
  if (WF_ANALYSIS_ACTIONS.has(step.action)) return _wfWriteLabel(step.action);
  return step.action;
}

// Run ONE step through the same code path the ✦ card's button uses.
function _wfExecuteStep(step, ctx) {
  const f = step.fields || {};
  // Handlers return false when they can't resolve the target (e.g. a record was
  // deleted since capture); treat undefined (handlers that don't return) as ran.
  switch (step.action) {
    case 'open_list':       if (typeof _aiApplyOpenList === 'function')    return _aiApplyOpenList(f)    !== false; break;
    case 'open_view':       if (typeof _aiApplyOpenView === 'function')    return _aiApplyOpenView(f)    !== false; break;
    case 'find_by_results': if (typeof _aiApplyFindResults === 'function') return _aiApplyFindResults(f) !== false; break;
    case 'open_report':     if (typeof _aiApplyReport === 'function')      return _aiApplyReport(f)      !== false; break;
    case 'compare':         if (typeof _aiApplyCompare === 'function')     return _aiApplyCompare(f)     !== false; break;
    case 'open_record': {
      // The card resolves the record + navigates; reuse its preview to get route+id.
      if (typeof _aiActionPreview === 'function' && typeof navigate === 'function') {
        const pv = _aiActionPreview(step);
        if (pv && pv.openRoute && pv.openId) { navigate(pv.openRoute, pv.openTab ? { id: pv.openId, tab: pv.openTab } : pv.openId); return true; }
      }
      break;
    }
    case 'compare_matching': {
      const e = _WF_SEARCH_ENTITIES[f.entity];
      if (!e || !e.compareMode || typeof openTestCompareWith !== 'function') break;
      let ids = _wfResolveMatches(f.entity, f.search).map(r => r.id).filter(Boolean);
      if (ids.length < 2) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.0225fcb967", { defaultValue: "Filter matched {{p0}} {{p1}} — need 2+ to compare.", p0: ids.length, p1: e.label.toLowerCase() }) : (`Filter matched ${ids.length} ${e.label.toLowerCase()} — need 2+ to compare.`))); return false; }
      if (ids.length > _WF_COMPARE_CAP) { const n = ids.length; ids = ids.slice(0, _WF_COMPARE_CAP); if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.64e6b84743", { defaultValue: "Matched {{p0}} — comparing the first {{p1}}.", p0: n, p1: _WF_COMPARE_CAP }) : (`Matched ${n} — comparing the first ${_WF_COMPARE_CAP}.`))); }
      return openTestCompareWith(e.compareMode, ids) !== false;
    }
    case 'open_matching': {
      const e = _WF_SEARCH_ENTITIES[f.type];
      if (!e || !e.route || typeof navigate !== 'function') break;
      const matches = _wfResolveMatches(f.type, f.search);
      if (!matches.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.3a892965db", { defaultValue: "No {{p0}} matched the filter.", p0: e.label.toLowerCase() }) : (`No ${e.label.toLowerCase()} matched the filter.`))); return false; }
      navigate(e.route, matches[0].id);
      if (matches.length > 1 && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.2fc09934c3", { defaultValue: "{{p0}} matched — opened {{p1}}.", p0: matches.length, p1: matches[0].uid || matches[0].name || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.cf152752ec", { defaultValue: "the first" }) : ('the first')) }) : (`${matches.length} matched — opened ${matches[0].uid || matches[0].name || 'the first'}.`)));
      return true;
    }
  }
  // Analysis step → the assistant's analysis runner (its own Pro gate). The
  // result is kept on ctx and shown with the others when the run ends.
  if (WF_ANALYSIS_ACTIONS.has(step.action) && typeof _aiExecuteAnalysis === 'function') {
    const res = _aiExecuteAnalysis({ action: step.action, fields: f });
    if (!res || res.ok === false) {
      if (typeof toast === 'function') toast(`${_wfStepLabel(step)}: ${(res && res.message) || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.ac1b3e5966", { defaultValue: "analysis failed" }) : ('analysis failed'))}`);
      return false;
    }
    if (ctx) (ctx.analyses || (ctx.analyses = [])).push({ title: res.resultTitle || _wfStepLabel(step), html: res.resultHtml || '', openMatrix: res.openMatrix || null });
    return true;
  }
  // Mutating step → run it through the assistant's executor (Pro gate, Viewer
  // gate, audit, sync all inherited). We don't navigate to the new record per
  // step (a multi-write workflow would thrash the view); instead we remember the
  // record this write touched in ctx.lastRec, and _wfExecSteps opens it at the
  // end IF the workflow has no explicit navigation step of its own. The per-step
  // result is also toasted.
  if (WF_WRITE_ACTIONS.has(step.action) && typeof _aiExecuteAction === 'function') {
    const res = _aiExecuteAction({ action: step.action, fields: f });
    if (res && typeof res.then === 'function') {   // async executor (defensive; writes are sync today)
      res.then(r => { if (r && r.message && typeof toast === 'function') toast(r.message); });
      return true;
    }
    if (res && res.message && typeof toast === 'function') toast(res.message);
    if (ctx && res && res.ok !== false && res.route && res.id) ctx.lastRec = { route: res.route, id: res.id, uid: res.uid || '' };
    return !res || res.ok !== false;
  }
  return false;
}

function runWorkflow(id) {
  const wf = wfGet(id);
  if (!wf) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.28a5f77a55", { defaultValue: "Workflow not found." }) : ('Workflow not found.'))); return; }
  // Refuse a change workflow this person can't run before asking for its inputs.
  const blocked = _wfBlockedSteps((wf.steps || []).filter(s => _wfIsRunnable(s.action)));
  if (blocked.length && _wfCanWrite()) { _wfShowBlocked(wf, blocked); return; }
  if (_wfHasParams(wf)) { _wfPromptParams(wf); return; }   // collect inputs, then _wfRunResolved
  _wfRunResolved(wf, {});
}
// The Run button of a workflow that changes data. Its own name so the view gate
// (js/viewer-gate.js, js/role-gate-map.js) greys it for a viewer, while a
// read-only workflow's runWorkflow stays live for everyone.
function runWorkflowChanges(id) { runWorkflow(id); }

// Execute a workflow's steps with ${token}s bound to `map`. Read-only workflows
// run immediately; any workflow that mutates data is Pro-gated and confirmed
// first (a recorded macro can create/update records, so "one click" must not
// silently write).
function _wfRunResolved(wf, map) {
  const steps = (wf.steps || [])
    .filter(s => _wfIsRunnable(s.action))
    .map(s => ({ action: s.action, fields: _wfSubstitute(s.fields || {}, map) }));
  if (!steps.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.6e15d69c39", { defaultValue: "This workflow has no runnable steps yet." }) : ('This workflow has no runnable steps yet.'))); return; }
  const writes = steps.filter(s => WF_WRITE_ACTIONS.has(s.action));
  // Analysis steps are Pro: gate once up front rather than failing per step.
  if (steps.some(s => WF_ANALYSIS_ACTIONS.has(s.action)) && typeof _aiCanAnalyze === 'function' && !_aiCanAnalyze()) {
    if (typeof proUpsell === 'function') proUpsell('ai.analysis');
    else if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.15627914a1", { defaultValue: "This workflow runs an analysis — a Pro feature." }) : ('This workflow runs an analysis — a Pro feature.')));
    return;
  }
  if (writes.length && !_wfCanWrite()) {
    if (typeof proUpsell === 'function') proUpsell('ai.write');
    else if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.dd77f8444e", { defaultValue: "This workflow changes data — a Pro feature." }) : ('This workflow changes data — a Pro feature.')));
    return;
  }
  if (writes.length) {
    const blocked = _wfBlockedSteps(steps);
    if (blocked.length) { _wfShowBlocked(wf, blocked); return; }
    _wfConfirmWrites(wf, steps, writes); return;
  }
  _wfExecSteps(wf, steps);
}

// Preview the mutations, then run on confirm. Reuses the app's data-action
// confirm (danger styling, in-app modal — no native confirm()).
function _wfConfirmWrites(wf, steps, writes) {
  const escFn = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  const lines = writes.map(s => `• ${escFn(_wfStepLabel(s))}`).join('<br>');
  const navCount = steps.length - writes.length;   // navigation + analysis (read-only)
  const warns = _wfStepWarnings(steps);
  const reasons = _wfReasonTargets(steps);
  const msg = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.bd8c1417aa", { defaultValue: "{{p0}}{{p1}}{{p2}}{{p3}}<br><br>These are applied to your workspace and can't be undone in one click.{{p4}}", p0: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.e725630f1b", { defaultValue: "Running <strong>{{p0}}</strong> will make {{p1}} change{{p2}} to your data:", p0: escFn(wf.name), p1: writes.length, p2: writes.length > 1 ? 's' : '' }) : (`Running <strong>${escFn(wf.name)}</strong> will make ${writes.length} change${writes.length > 1 ? 's' : ''} to your data:`)), p1: `<br><br>${lines}`, p2: navCount ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.b68dcef557", { defaultValue: "<br><br>…plus {{p0}} read-only step{{p1}}.", p0: navCount, p1: navCount > 1 ? 's' : '' }) : (`<br><br>…plus ${navCount} read-only step${navCount > 1 ? 's' : ''}.`)) : '', p3: warns.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.63e5ace55a", { defaultValue: "<br><br><span style=\"color:var(--dk-amber-fg, #b45309)\"><strong>Won't run as things stand:</strong><br>{{p0}}</span>", p0: warns.map(w => `• ${escFn(w.label)}: ${escFn(w.reason)}`).join('<br>') }) : (`<br><br><span style="color:var(--dk-amber-fg, #b45309)"><strong>Won't run as things stand:</strong><br>${warns.map(w => `• ${escFn(w.label)}: ${escFn(w.reason)}`).join('<br>')}</span>`)) : '', p4: reasons.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.5e9d111abd", { defaultValue: "<div style=\"white-space:normal;margin-top:12px\"><label for=\"wf-reason\" style=\"display:block;font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:4px\">Reason for change (required: {{p0}} {{p1}} approved; recorded in the audit trail)</label><textarea id=\"wf-reason\" rows=\"2\" style=\"width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px\"></textarea></div>", p0: reasons.map(r => escFn(r.label)).join(', '), p1: reasons.length > 1 ? 'are' : 'is' }) : (`<div style="white-space:normal;margin-top:12px"><label for="wf-reason" style="display:block;font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:4px">Reason for change (required: ${reasons.map(r => escFn(r.label)).join(', ')} ${reasons.length > 1 ? 'are' : 'is'} approved; recorded in the audit trail)</label><textarea id="wf-reason" rows="2" style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px"></textarea></div>`)) : '' }) : (`Running <strong>${escFn(wf.name)}</strong> will make ${writes.length} change${writes.length > 1 ? 's' : ''} to your data:`
    + `<br><br>${lines}`
    + (navCount ? `<br><br>…plus ${navCount} read-only step${navCount > 1 ? 's' : ''}.` : '')
    + (warns.length ? `<br><br><span style="color:var(--dk-amber-fg, #b45309)"><strong>Won't run as things stand:</strong><br>${warns.map(w => `• ${escFn(w.label)}: ${escFn(w.reason)}`).join('<br>')}</span>` : '')
    + `<br><br>These are applied to your workspace and can't be undone in one click.`
    + (reasons.length ? `<div style="white-space:normal;margin-top:12px"><label for="wf-reason" style="display:block;font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:4px">Reason for change (required: ${reasons.map(r => escFn(r.label)).join(', ')} ${reasons.length > 1 ? 'are' : 'is'} approved; recorded in the audit trail)</label><textarea id="wf-reason" rows="2" style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px"></textarea></div>` : '')));
  let reason = '';
  if (typeof confirmDataAction === 'function') {
    confirmDataAction({
      title: 'Run workflow with changes?', message: msg, danger: true,
      confirmLabel: `Run & apply ${writes.length} change${writes.length > 1 ? 's' : ''}`,
      onConfirm: () => _wfExecSteps(wf, steps, { reason, reasons }),
    });
    // One reason for the whole run, asked here rather than mid-run per save.
    const box = reasons.length && typeof document !== 'undefined' ? document.getElementById('wf-reason') : null;
    const go = box ? document.getElementById('confirm-action-go') : null;
    if (box && go) {
      const sync = () => { reason = box.value.replace(/\s+/g, ' ').trim(); go.disabled = !reason; go.style.opacity = reason ? '' : '.5'; go.style.cursor = reason ? '' : 'not-allowed'; };
      box.addEventListener('input', sync); sync();
    }
  } else if (typeof toast === 'function') {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.2f61a66a18", { defaultValue: "Cannot confirm changes right now — try again." }) : ('Cannot confirm changes right now — try again.')));   // fail safe: never write without the confirm
  }
}

// Run the (already substituted) steps in order and record usage.
function _wfExecSteps(wf, steps, opts) {
  let ok = 0;
  const ctx = {};   // carries the record a write step touched, for the land-on-result below
  const o = opts || {};
  const setReason = (typeof window !== 'undefined' && window.__pro && window.__pro.setReason) ? window.__pro.setReason : null;
  const runAll = () => steps.forEach(s => {
    // The run's one reason goes with each approved record's save (it is used up per save).
    if (o.reason && setReason && WF_WRITE_ACTIONS.has(s.action)) (o.reasons || []).forEach(r => { try { setReason(r.entity, r.id, o.reason); } catch (_) {} });
    try { if (_wfExecuteStep(s, ctx)) ok++; } catch (e) { console.error('Workflow step failed', s, e); }
  });
  // Every change a run makes says so in the audit trail ("… · via workflow "Name"").
  if (typeof flAuditVia === 'function') flAuditVia(`workflow "${wf.name}"`, runAll); else runAll();
  // Land on the record the workflow just created / updated — but only when the
  // workflow has no navigation step of its own (an explicit open_* already chose
  // the destination). This is the common "create a batch → show me the batch"
  // dependency without a general step-output expression system.
  const hasNav = steps.some(s => WF_NAV_ACTIONS.has(s.action));
  if (!hasNav && ctx.lastRec && typeof navigate === 'function') { try { navigate(ctx.lastRec.route, ctx.lastRec.id); } catch (_) {} }
  const l = _wfLoad(), w = l.find(x => x.id === wf.id);
  if (w) { const t = Date.now(); w.lastRunAt = t; w.runCount = (w.runCount || 0) + 1; w.updatedAt = t; _wfSaveAll(l); _wfNotifySave(w); }
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.e647ee4414", { defaultValue: "Ran \"{{p0}}\"{{p1}}", p0: wf.name, p1: steps.length > 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.b78612285f", { defaultValue: "— {{p0}}/{{p1}} steps", p0: ok, p1: steps.length }) : (` — ${ok}/${steps.length} steps`)) : '' }) : (`Ran "${wf.name}"${steps.length > 1 ? ` — ${ok}/${steps.length} steps` : ''}`)));
  if (ctx.analyses && ctx.analyses.length) _wfShowAnalyses(wf, ctx.analyses);
}

// The results of a run's analysis steps, in one dialog (the chat shows them as
// cards; a workflow has no chat). Each keeps its "Open in DOE Matrix" hand-off.
let _wfLastAnalyses = [];
function _wfShowAnalyses(wf, analyses) {
  if (typeof document === 'undefined' || !document.body) return;
  _wfLastAnalyses = analyses;
  const escFn = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  const blocks = analyses.map((r, i) => `<div class="ai-action-card ai-analysis-card" style="margin:0 0 12px">
      <div class="ai-act-title">${escFn(r.title)}</div>
      <div class="ai-act-body">${r.html}</div>
      ${r.openMatrix ? `<div class="ai-act-btns"><button class="btn btn-secondary btn-sm" onclick="_wfOpenAnalysis(${i})">${r.openMatrix.generate ? 'Open in DOE Generate' : 'Open in DOE Matrix'}</button></div>` : ''}
    </div>`).join('');
  document.getElementById('wf-analysis-modal')?.remove();
  const el = document.createElement('div'); el.className = 'modal-backdrop'; el.id = 'wf-analysis-modal';
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.html.template.cf8a0f02fc", { defaultValue: "<div class=\"modal\" style=\"max-width:720px\" onclick=\"event.stopPropagation()\"> <div class=\"modal-header\"><h3>{{p0}} · results</h3>{{p1}}</div> <div class=\"modal-body\">{{p2}}</div> </div>", p0: escFn(wf.name), p1: flModalX("document.getElementById(\'wf-analysis-modal\').remove()"), p2: blocks }) : (`<div class="modal" style="max-width:720px" onclick="event.stopPropagation()">
      <div class="modal-header"><h3>${escFn(wf.name)} · results</h3>${flModalX("document.getElementById(\'wf-analysis-modal\').remove()")}</div>
      <div class="modal-body">${blocks}</div>
    </div>`));
  el.addEventListener('click', () => el.remove());
  document.body.appendChild(el);
}
function _wfOpenAnalysis(i) {
  const r = _wfLastAnalyses[i]; if (!r || !r.openMatrix) return;
  document.getElementById('wf-analysis-modal')?.remove();
  if (typeof _aiOpenAnalysisSpec === 'function') _aiOpenAnalysisSpec(r.openMatrix);
}

// Modal: one picker per param (records of its type), then run with the picks.
function _wfPromptParams(wf) {
  const params = wf.params || [];
  const escFn = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  const selects = params.map(p => {
    const meta = _wfTypeMeta(p.type);
    // Same order as the builder's own record picker (_wfRecordOptionsHtml): by
    // the text the option shows, not the order the records happen to sit in.
    const label = r => `${r.uid || ''}${(r.name || r.reportName) ? ' — ' + (r.name || r.reportName) : ''}`;
    const recs = (typeof flSortByLabel === 'function') ? flSortByLabel(meta ? meta.coll() : [], label) : (meta ? meta.coll() : []);
    const opts = recs.map(r => `<option value="${escFn(r.uid || r.id)}">${escFn(r.uid || '')}${(r.name || r.reportName) ? ' — ' + escFn(r.name || r.reportName) : ''}</option>`).join('');
    return `<div style="margin-bottom:12px">
      <label style="display:block;font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:4px">${escFn(p.label || p.key)}</label>
      <select data-wf-param="${escFn(p.key)}" style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px">${opts || '<option value="">(no records of this type)</option>'}</select>
    </div>`;
  }).join('');
  document.getElementById('wf-param-modal')?.remove();
  const el = document.createElement('div'); el.className = 'modal-backdrop'; el.id = 'wf-param-modal';
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.html.template.f0e7b89390", { defaultValue: "<div class=\"modal\" onclick=\"event.stopPropagation()\"> <div class=\"modal-header\"><h3>Run \"{{p0}}\"</h3>{{p1}}</div> <div class=\"modal-body\"><div style=\"font-size:12.5px;color:var(--text-muted);margin-bottom:10px\">Pick the record{{p2}} to run this workflow against:</div>{{p3}}</div> <div style=\"display:flex;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--border)\"> <button class=\"btn btn-secondary\" onclick=\"document.getElementById('wf-param-modal').remove()\">Cancel</button> <button class=\"btn btn-primary\" onclick=\"_wfRunFromForm('{{p4}}')\">▸ Run</button> </div> </div>", p0: escFn(wf.name), p1: flModalX("document.getElementById(\'wf-param-modal\').remove()"), p2: params.length > 1 ? 's' : '', p3: selects, p4: wf.id }) : (`<div class="modal" onclick="event.stopPropagation()">
      <div class="modal-header"><h3>Run "${escFn(wf.name)}"</h3>${flModalX("document.getElementById(\'wf-param-modal\').remove()")}</div>
      <div class="modal-body"><div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px">Pick the record${params.length > 1 ? 's' : ''} to run this workflow against:</div>${selects}</div>
      <div style="display:flex;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--border)">
        <button class="btn btn-secondary" onclick="document.getElementById('wf-param-modal').remove()">Cancel</button>
        <button class="btn btn-primary" onclick="_wfRunFromForm('${wf.id}')">▸ Run</button>
      </div>
    </div>`));
  el.addEventListener('click', () => el.remove());
  document.body.appendChild(el);
}
function _wfRunFromForm(id) {
  const wf = wfGet(id); if (!wf) return;
  const map = {};
  document.querySelectorAll('#wf-param-modal [data-wf-param]').forEach(sel => { map[sel.getAttribute('data-wf-param')] = sel.value; });
  document.getElementById('wf-param-modal')?.remove();
  _wfRunResolved(wf, map);
}

// ---- Capture from a ✦ assistant action card -----------------------------
// Called by the "☆ Save as workflow" button on a navigation OR write card.
// Grabs the action at _aiConversation[ti].actions[ai] and saves it as a
// 1-step workflow (a mutating step is Pro-gated + confirmed at run time).
function wfCaptureFromChat(ti, ai) {
  const turn = (typeof _aiConversation !== 'undefined') ? _aiConversation[ti] : null;
  const a = turn && turn.actions && turn.actions[ai];
  if (!a) return;
  if (!_wfIsRunnable(a.action)) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.01aa2e538a", { defaultValue: "\"{{p0}}\" can't be saved as a workflow.", p0: a.action }) : (`"${a.action}" can't be saved as a workflow.`)));
    return;
  }
  const step = { action: a.action, fields: a.fields || {} };
  const defName = _wfStepLabel(step);
  const afterName = (name) => {
    if (!name || !name.trim()) return;
    // Detect record references worth turning into parameters ("run this for a
    // DIFFERENT formula each time"). If any, offer to parameterize; else save
    // the concrete action as-is (v1 behaviour).
    const refs = _wfDetectRefs(step.fields);
    if (refs.length) _wfPromptParameterize(name.trim(), step, refs);
    else _wfFinalizeSave(name.trim(), [step], []);
  };
  if (typeof promptModal === 'function') {
    promptModal({ title: '☆ Save as workflow', message: 'Name this workflow so you can re-run it in one click:', defaultValue: defName, confirmLabel: 'Next', onSubmit: afterName });
  } else if (typeof toast === 'function') { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.39deb4ac93", { defaultValue: "Save unavailable." }) : ('Save unavailable.'))); }
}

function _wfFinalizeSave(name, steps, params) {
  wfCreate({ name, steps, params });
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.0e677bcc79", { defaultValue: "Saved workflow \"{{p0}}\"{{p1}}", p0: name, p1: params.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.e4b1b78a07", { defaultValue: "({{p0}} param{{p1}})", p0: params.length, p1: params.length > 1 ? 's' : '' }) : (` (${params.length} param${params.length > 1 ? 's' : ''})`)) : '' }) : (`Saved workflow "${name}"${params.length ? ` (${params.length} param${params.length > 1 ? 's' : ''})` : ''}`)));
  if (typeof _renderGemini === 'function') _renderGemini();
}

// Stash for the parameterize modal's Save handler.
let _wfPendingCapture = null;

// Modal: which detected references should become run-time parameters?
function _wfPromptParameterize(name, step, refs) {
  _wfPendingCapture = { name, step, refs };
  const escFn = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  const rows = refs.map((r, i) => `<label style="display:flex;align-items:flex-start;gap:9px;padding:7px 0;font-size:13px;cursor:pointer">
      <input type="checkbox" data-wf-ref="${i}" checked style="margin-top:2px">
      <span><strong>${escFn(r.label)}</strong>: ${escFn(r.recName)}
        <span style="color:var(--dk-faint, #94a3b8);display:block;font-size:12px">→ ask for a ${escFn(r.label.toLowerCase())} each run</span></span>
    </label>`).join('');
  document.getElementById('wf-parameterize-modal')?.remove();
  const el = document.createElement('div'); el.className = 'modal-backdrop'; el.id = 'wf-parameterize-modal';
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.html.template.c725f7d761", { defaultValue: "<div class=\"modal\" onclick=\"event.stopPropagation()\"> <div class=\"modal-header\"><h3>Make it reusable?</h3>{{p0}}</div> <div class=\"modal-body\"> <div style=\"font-size:12.5px;color:var(--text-muted);margin-bottom:8px\">This action refers to specific records. Turn any into a <strong>parameter</strong> so you pick a fresh one on each run — or leave them fixed.</div> {{p1}} </div> <div style=\"display:flex;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--border)\"> <button class=\"btn btn-secondary\" onclick=\"_wfApplyParameterize(false)\">Keep fixed</button> <button class=\"btn btn-primary\" onclick=\"_wfApplyParameterize(true)\">Save workflow</button> </div> </div>", p0: flModalX("document.getElementById(\'wf-parameterize-modal\').remove();_wfPendingCapture=null"), p1: rows }) : (`<div class="modal" onclick="event.stopPropagation()">
      <div class="modal-header"><h3>Make it reusable?</h3>${flModalX("document.getElementById(\'wf-parameterize-modal\').remove();_wfPendingCapture=null")}</div>
      <div class="modal-body">
        <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:8px">This action refers to specific records. Turn any into a <strong>parameter</strong> so you pick a fresh one on each run — or leave them fixed.</div>
        ${rows}
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--border)">
        <button class="btn btn-secondary" onclick="_wfApplyParameterize(false)">Keep fixed</button>
        <button class="btn btn-primary" onclick="_wfApplyParameterize(true)">Save workflow</button>
      </div>
    </div>`));
  document.body.appendChild(el);
}

// Build params from the checked refs (unless keepFixed), tokenize the fields, save.
function _wfApplyParameterize(useChecked) {
  const pend = _wfPendingCapture; if (!pend) return;
  let fields = _wfClone(pend.step.fields);
  const params = [];
  if (useChecked) {
    const checked = [...document.querySelectorAll('#wf-parameterize-modal [data-wf-ref]:checked')]
      .map(cb => pend.refs[+cb.getAttribute('data-wf-ref')]).filter(Boolean);
    checked.forEach(ref => {
      const key = _wfUniqueParamKey(params, ref.type);
      const sameType = checked.filter(r => r.type === ref.type);
      const label = ref.label + (sameType.length > 1 ? ' ' + (sameType.indexOf(ref) + 1) : '');
      params.push({ key, label, type: ref.type });
      fields = _wfReplaceValue(fields, ref.value, '${' + key + '}');
    });
  }
  document.getElementById('wf-parameterize-modal')?.remove();
  const name = pend.name; _wfPendingCapture = null;
  _wfFinalizeSave(name, [{ action: pend.step.action, fields }], params);
}

// ---- View ---------------------------------------------------------------
// Open the ✦ assistant on demand (the create-tool for workflows). Deliberately
// user-initiated — we do NOT auto-open the drawer on navigation (intrusive for
// the common "run" visit, and pointless for keyless / Free users).
function _wfOpenAssistant() {
  if (typeof openAiDrawer === 'function') openAiDrawer();
  else if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.22aed7fa54", { defaultValue: "Assistant unavailable." }) : ('Assistant unavailable.')));
}

const _WF_CREATE_BTN = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.88babe478f", { defaultValue: "<button class=\"btn btn-ai\" onclick=\"_wfOpenAssistant()\">✦ Create from assistant</button>" }) : (`<button class="btn btn-ai" onclick="_wfOpenAssistant()">✦ Create from assistant</button>`));
const _WF_NEW_BTN = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.c6cbd453cc", { defaultValue: "<button class=\"btn btn-primary\" data-tour=\"workflows.new\" onclick=\"_wfOpenBuilder()\">+ New workflow</button>" }) : (`<button class="btn btn-primary" data-tour="workflows.new" onclick="_wfOpenBuilder()">+ New workflow</button>`));

// ---- Manual builder (no assistant / no API key needed) -------------------
// The builder covers the zero-record navigation actions (open a list with an
// optional smart-search filter, open an analysis view) AND the record-based
// actions (open a specific record, generate its report). Record actions carry an
// "ask me each run" toggle that turns the chosen record into a workflow parameter
// — the same tokenized shape capture-from-assistant produces.
const _WF_BUILDER_LISTS = [
  { key: 'formulas', label: 'Formulas' }, { key: 'ingredients', label: 'Ingredients' },
  { key: 'batches', label: 'Batches' }, { key: 'samples', label: 'Samples' },
  { key: 'test', label: 'Test Reports' }, { key: 'panels', label: 'Test Panels' },
  { key: 'methods', label: 'Test Methods' }, { key: 'equipment', label: 'Equipment' },
  { key: 'projects', label: 'Projects' }, { key: 'documents', label: 'Documents' },
  { key: 'steppresets', label: 'Step Presets' },
  { key: 'inventory', label: 'Inventory' }, { key: 'materials', label: 'Materials (inventory)' },
  { key: 'finished-goods', label: 'Finished goods' }, { key: 'suppliers', label: 'Suppliers' },
  { key: 'clients', label: 'Clients' },
];
const _WF_BUILDER_VIEWS = [
  { key: 'doe-matrix', label: 'DOE Matrix' }, { key: 'stability', label: 'Stability & Trends' }, { key: 'test-analytics', label: 'Test Analytics' },
  // Team pages, offered only where the workspace has them.
  { key: 'requests', label: 'Requests', on: () => typeof flTalkOn === 'function' && flTalkOn() },
  { key: 'discussions', label: 'Discussions', on: () => typeof flTalkOn === 'function' && flTalkOn() },
  { key: 'packages', label: 'Packages', on: () => typeof flPackagesOn === 'function' && flPackagesOn() },
];
const _wfBuilderViews = () => _WF_BUILDER_VIEWS.filter(v => !v.on || v.on());
const _WF_FIELD_LABEL = 'display:block;font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:4px';
const _WF_FIELD_INPUT = 'width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px';

// Record <option>s for one record type, keyed on the record's display identity
// (name / report name / UID) — the same string a user would type and that
// _aiFindByRef resolves at run time.
function _wfRecordOptionsHtml(rtype) {
  const meta = _wfTypeMeta(rtype); if (!meta) return '';
  const recs = (meta.coll() || []).slice()
    .sort((a, b) => String(a.name || a.reportName || a.uid || '').localeCompare(String(b.name || b.reportName || b.uid || '')));
  if (!recs.length) return `<option value="">(no ${meta.label.toLowerCase()} records yet)</option>`;
  return recs.map(r => { const nm = r.name || r.reportName || r.uid || r.id || ''; return `<option value="${esc(nm)}">${esc(nm)}</option>`; }).join('');
}

function _wfBuilderFieldsHtml(type) {
  if (type === 'open_view') {
    return `<label style="${_WF_FIELD_LABEL}">Analysis view</label>
      <select id="wf-b-view" style="${_WF_FIELD_INPUT}">${_wfBuilderViews().map(v => `<option value="${v.key}">${v.label}</option>`).join('')}</select>`;
  }
  if (type === 'compare_matching' || type === 'open_matching') {
    // Query-as-selector: pick an entity, type a smart-search filter. compare is
    // limited to the comparable buckets; open works on any searchable entity.
    const keys = Object.keys(_WF_SEARCH_ENTITIES).filter(k => type === 'compare_matching' ? _WF_SEARCH_ENTITIES[k].compareMode : true);
    const opts = keys.map(k => `<option value="${k}">${_WF_SEARCH_ENTITIES[k].label}</option>`).join('');
    const verb = type === 'compare_matching' ? 'Compare which' : 'Open which';
    return `<label style="${_WF_FIELD_LABEL}">${verb}</label>
      <select id="wf-b-sent" style="${_WF_FIELD_INPUT};margin-bottom:12px">${opts}</select>
      <label style="${_WF_FIELD_LABEL}">Matching this filter</label>
      <input id="wf-b-sfilter" placeholder="e.g. status == Approved AND cost < 5" style="${_WF_FIELD_INPUT}">
      <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:4px">A smart-search query, evaluated when the workflow runs${type === 'compare_matching' ? ` (up to ${_WF_COMPARE_CAP} compared)` : ` (opens the first match)`}. Same operators as a list's search box.</div>`;
  }
  if (type === 'open_record' || type === 'open_report') {
    const types = _WF_PARAM_TYPES.filter(t => type === 'open_report' ? t.report : !t.reportOnly);
    const first = types[0];
    const typeOpts = types.map(t => `<option value="${t.type}">${t.label}</option>`).join('');
    return `<label style="${_WF_FIELD_LABEL}">${type === 'open_report' ? 'Report for' : 'Record type'}</label>
      <select id="wf-b-rtype" onchange="_wfBuilderRtypeChange()" style="${_WF_FIELD_INPUT};margin-bottom:12px">${typeOpts}</select>
      <label style="${_WF_FIELD_LABEL}">Which one</label>
      <div style="display:flex;gap:18px;margin-bottom:8px;font-size:13px">
        <label style="font-weight:400;display:inline-flex;align-items:center;gap:6px;cursor:pointer;white-space:nowrap"><input type="radio" name="wf-b-rmode" value="fixed" checked onchange="_wfBuilderRmodeChange()"> A specific one</label>
        <label style="font-weight:400;display:inline-flex;align-items:center;gap:6px;cursor:pointer;white-space:nowrap"><input type="radio" name="wf-b-rmode" value="param" onchange="_wfBuilderRmodeChange()"> Ask me each run</label>
      </div>
      <select id="wf-b-record" style="${_WF_FIELD_INPUT}">${_wfRecordOptionsHtml(first.type)}</select>
      <div id="wf-b-param-note" style="display:none;font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:6px">You'll pick the ${first.label.toLowerCase()} when you run this workflow — one workflow, any ${first.label.toLowerCase()}.</div>`;
  }
  return `<label style="${_WF_FIELD_LABEL}">List</label>
    <select id="wf-b-list" style="${_WF_FIELD_INPUT};margin-bottom:12px">${_WF_BUILDER_LISTS.map(l => `<option value="${l.key}">${l.label}</option>`).join('')}</select>
    <label style="${_WF_FIELD_LABEL}">Filter (optional)</label>
    <input id="wf-b-search" placeholder="e.g. status == Approved AND cost < 5" style="${_WF_FIELD_INPUT}">
    <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:4px">A smart-search query — leave blank to open the whole list.</div>`;
}

// Record-type changed → repopulate the specific-record picker + param hint.
function _wfBuilderRtypeChange() {
  const rt = document.getElementById('wf-b-rtype')?.value;
  const sel = document.getElementById('wf-b-record'); if (sel) sel.innerHTML = _wfRecordOptionsHtml(rt);
  const note = document.getElementById('wf-b-param-note'); const meta = _wfTypeMeta(rt);
  if (note && meta) note.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.text.assigned.6f391eb990", { defaultValue: "You'll pick the {{p0}} when you run this workflow — one workflow, any {{p1}}.", p0: meta.label.toLowerCase(), p1: meta.label.toLowerCase() }) : (`You'll pick the ${meta.label.toLowerCase()} when you run this workflow — one workflow, any ${meta.label.toLowerCase()}.`));
}
// Fixed ⇄ parameter toggle → show the picker or the "ask each run" hint.
function _wfBuilderRmodeChange() {
  const param = document.querySelector('input[name="wf-b-rmode"]:checked')?.value === 'param';
  const sel = document.getElementById('wf-b-record'); if (sel) sel.style.display = param ? 'none' : 'block';
  const note = document.getElementById('wf-b-param-note'); if (note) note.style.display = param ? 'block' : 'none';
}
// Draft state for the in-progress workflow being assembled in the builder.
// A workflow can chain several steps; each parameterized record step also
// contributes a workflow-level param. _wfEditingId is set when the builder is
// open on an EXISTING workflow (edit mode); null when creating a new one.
let _wfDraftSteps = [];
let _wfDraftParams = [];
let _wfEditingId = null;

// Read the "Add a step" sub-form into a {step, param?} pair, or null on error
// (with a toast). The param key is made unique against the current draft so two
// parameterized steps of the same record type don't collide.
function _wfBuilderReadStep() {
  const type = document.getElementById('wf-b-type').value;
  if (type === 'open_view') {
    return { step: { action: 'open_view', fields: { view: document.getElementById('wf-b-view').value } } };
  }
  if (type === 'compare_matching' || type === 'open_matching') {
    const ent = document.getElementById('wf-b-sent').value;
    const search = (document.getElementById('wf-b-sfilter')?.value || '').trim();
    const fields = type === 'compare_matching' ? { entity: ent } : { type: ent };
    if (search) fields.search = search;
    return { step: { action: type, fields } };
  }
  if (type === 'open_record' || type === 'open_report') {
    const rtype = document.getElementById('wf-b-rtype').value;
    const isParam = document.querySelector('input[name="wf-b-rmode"]:checked')?.value === 'param';
    if (isParam) {
      const meta = _wfTypeMeta(rtype);
      const key = _wfUniqueParamKey(_wfDraftParams, rtype);
      return { step: { action: type, fields: { type: rtype, query: '${' + key + '}' } }, param: { key, label: meta ? meta.label : 'Record', type: rtype } };
    }
    const rec = (document.getElementById('wf-b-record')?.value || '').trim();
    if (!rec) { typeof flRefuse === 'function' ? flRefuse('No records of that type to pick from — try "Ask me each run".', 'wf-b-record') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.024228b3a9", { defaultValue: "No records of that type to pick from — try \"Ask me each run\"." }) : ('No records of that type to pick from — try "Ask me each run".'))); return null; }
    return { step: { action: type, fields: { type: rtype, query: rec } } };
  }
  const fields = { view: document.getElementById('wf-b-list').value };
  const search = (document.getElementById('wf-b-search')?.value || '').trim();
  if (search) fields.search = search;
  return { step: { action: 'open_list', fields } };
}

// A step's action category, for the compact chip in the builder's step list.
function _wfStepKind(action) {
  if (WF_WRITE_ACTIONS.has(action)) return { label: 'change', write: true };
  if (WF_ANALYSIS_ACTIONS.has(action)) return { label: 'analysis', write: false };
  const map = { open_list: 'list', open_view: 'view', open_record: 'record', open_report: 'report', compare: 'compare', find_by_results: 'find', compare_matching: 'compare', open_matching: 'open' };
  return { label: map[action] || action, write: false };
}

function _wfBuilderRenderSteps() {
  const box = document.getElementById('wf-b-steps'); if (!box) return;
  if (!_wfDraftSteps.length) {
    // _wfBuilderSave takes the step set up below as the only step, so saving a
    // one-step workflow needs no "+ Add step" first (build 34o).
    box.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.html.template.a8c7bb1079", { defaultValue: "<div style=\"font-size:12px;color:var(--dk-faint, #94a3b8);padding:8px 0\">No steps yet. Set one up below: <strong>Save workflow</strong> uses it as the only step, or <strong>+ Add step</strong> to chain more.</div>" }) : ('<div style="font-size:12px;color:var(--dk-faint, #94a3b8);padding:8px 0">No steps yet. Set one up below: <strong>Save workflow</strong> uses it as the only step, or <strong>+ Add step</strong> to chain more.</div>'));
    return;
  }
  box.innerHTML = _wfDraftSteps.map((s, i) => {
    const kind = _wfStepKind(s.action);
    const label = _wfStepLabel(s);
    const chip = kind.write
      ? `<span style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:4px;padding:1px 5px;flex:none">${esc(kind.label)}</span>`
      : `<span style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-muted, #64748b);background:var(--dk-band, #eef2f7);border:1px solid var(--border);border-radius:4px;padding:1px 5px;flex:none">${esc(kind.label)}</span>`;
    return `<div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--surface-2,#f8fafc);border:1px solid var(--border);border-radius:8px;margin-bottom:6px">
      <span style="font-size:11px;font-weight:700;color:var(--dk-muted, #64748b);min-width:16px;text-align:right;flex:none">${i + 1}</span>
      ${chip}
      <span title="${esc(label)}" style="flex:1;min-width:0;font-size:13px;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(label)}</span>
      <button class="btn btn-secondary btn-sm btn-mini" title="Remove step" onclick="_wfBuilderRemoveStep(${i})" style="width:26px;height:24px;padding:0;display:inline-flex;align-items:center;justify-content:center;flex:none"><span class="fl-cross"></span></button>
    </div>`;
  }).join('');
}

// Reset the sub-form back to the default action so the next step starts clean.
function _wfBuilderResetSubform() {
  const t = document.getElementById('wf-b-type');
  if (t) { t.value = 'open_list'; document.getElementById('wf-b-fields').innerHTML = _wfBuilderFieldsHtml('open_list'); }
}

function _wfBuilderAddStep() {
  const r = _wfBuilderReadStep(); if (!r) return;
  _wfDraftSteps.push(r.step);
  if (r.param) _wfDraftParams.push(r.param);
  _wfBuilderRenderSteps();
  _wfBuilderResetSubform();
}

function _wfBuilderRemoveStep(i) {
  _wfDraftSteps.splice(i, 1);
  const ref = _wfReferencedKeys(_wfDraftSteps);
  _wfDraftParams = _wfDraftParams.filter(p => ref.has(p.key));
  _wfBuilderRenderSteps();
}

// Open the builder. Pass an id to VIEW / EDIT that workflow (its steps + params
// load into the draft, the name prefills, Save updates in place); omit to create.
function _wfOpenBuilder(editId) {
  document.getElementById('wf-builder-modal')?.remove();
  const editing = editId ? wfGet(editId) : null;
  _wfEditingId = editing ? editing.id : null;
  _wfDraftSteps = editing ? (editing.steps || []).map(s => ({ action: s.action, fields: _wfClone(s.fields || {}) })) : [];
  _wfDraftParams = editing ? (editing.params || []).map(p => ({ key: p.key, label: p.label, type: p.type })) : [];
  const heading = editing ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.dd0d818c67", { defaultValue: "Edit workflow" }) : ('Edit workflow')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.f0054f4046", { defaultValue: "New workflow" }) : ('New workflow'));
  const saveLabel = editing ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.13f4965174", { defaultValue: "Save changes" }) : ('Save changes')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.d2ac89f8a7", { defaultValue: "Save workflow" }) : ('Save workflow'));
  const el = document.createElement('div'); el.className = 'modal-backdrop'; el.id = 'wf-builder-modal';
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.html.template.decc3863b0", { defaultValue: "<div class=\"modal\" onclick=\"event.stopPropagation()\"> <div class=\"modal-header\"><h3>{{p0}}</h3>{{p1}}</div> <div class=\"modal-body\"> <label style=\"{{p2}}\">Name</label> <input id=\"wf-b-name\" placeholder=\"e.g. Approved formulas\" value=\"{{p3}}\" style=\"{{p4}};margin-bottom:14px\"> <label style=\"{{p5}}\">Steps{{p6}}</label> <div id=\"wf-b-steps\" style=\"margin-bottom:4px\"></div> <div style=\"border-top:1px dashed var(--border);margin-top:12px;padding-top:12px\"> <label style=\"{{p7}}\">Add a step</label> <select id=\"wf-b-type\" onchange=\"document.getElementById('wf-b-fields').innerHTML=_wfBuilderFieldsHtml(this.value)\" style=\"{{p8}};margin-bottom:12px\"> <option value=\"open_list\">Open a list</option> <option value=\"open_record\">Open a record</option> <option value=\"open_report\">Generate a report</option> <option value=\"open_view\">Open an analysis view</option> <option value=\"compare_matching\">Compare records matching a filter</option> <option value=\"open_matching\">Open the record matching a filter</option> </select> <div id=\"wf-b-fields\">{{p9}}</div> <button class=\"btn btn-secondary btn-sm\" onclick=\"_wfBuilderAddStep()\" style=\"margin-top:12px\">+ Add step</button> </div> </div> <div style=\"display:flex;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--border)\"> <button class=\"btn btn-secondary\" onclick=\"document.getElementById('wf-builder-modal').remove()\">Cancel</button> <button class=\"btn btn-primary\" onclick=\"_wfBuilderSave()\">{{p10}}</button> </div> </div>", p0: heading, p1: flModalX("document.getElementById(\'wf-builder-modal\').remove()"), p2: _WF_FIELD_LABEL, p3: editing ? esc(editing.name || '') : '', p4: _WF_FIELD_INPUT, p5: _WF_FIELD_LABEL, p6: editing && _wfHasParams(editing) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.html.template.5b5401feb4", { defaultValue: "<span style=\"font-weight:400;color:var(--dk-faint, #94a3b8)\">· {{p0}} param{{p1}} asked at run</span>", p0: editing.params.length, p1: editing.params.length > 1 ? 's' : '' }) : (` <span style="font-weight:400;color:var(--dk-faint, #94a3b8)">· ${editing.params.length} param${editing.params.length > 1 ? 's' : ''} asked at run</span>`)) : '', p7: _WF_FIELD_LABEL, p8: _WF_FIELD_INPUT, p9: _wfBuilderFieldsHtml('open_list'), p10: saveLabel }) : (`<div class="modal" onclick="event.stopPropagation()">
      <div class="modal-header"><h3>${heading}</h3>${flModalX("document.getElementById(\'wf-builder-modal\').remove()")}</div>
      <div class="modal-body">
        <label style="${_WF_FIELD_LABEL}">Name</label>
        <input id="wf-b-name" placeholder="e.g. Approved formulas" value="${editing ? esc(editing.name || '') : ''}" style="${_WF_FIELD_INPUT};margin-bottom:14px">
        <label style="${_WF_FIELD_LABEL}">Steps${editing && _wfHasParams(editing) ? ` <span style="font-weight:400;color:var(--dk-faint, #94a3b8)">· ${editing.params.length} param${editing.params.length > 1 ? 's' : ''} asked at run</span>` : ''}</label>
        <div id="wf-b-steps" style="margin-bottom:4px"></div>
        <div style="border-top:1px dashed var(--border);margin-top:12px;padding-top:12px">
          <label style="${_WF_FIELD_LABEL}">Add a step</label>
          <select id="wf-b-type" onchange="document.getElementById('wf-b-fields').innerHTML=_wfBuilderFieldsHtml(this.value)" style="${_WF_FIELD_INPUT};margin-bottom:12px">
            <option value="open_list">Open a list</option>
            <option value="open_record">Open a record</option>
            <option value="open_report">Generate a report</option>
            <option value="open_view">Open an analysis view</option>
            <option value="compare_matching">Compare records matching a filter</option>
            <option value="open_matching">Open the record matching a filter</option>
          </select>
          <div id="wf-b-fields">${_wfBuilderFieldsHtml('open_list')}</div>
          <button class="btn btn-secondary btn-sm" onclick="_wfBuilderAddStep()" style="margin-top:12px">+ Add step</button>
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--border)">
        <button class="btn btn-secondary" onclick="document.getElementById('wf-builder-modal').remove()">Cancel</button>
        <button class="btn btn-primary" onclick="_wfBuilderSave()">${saveLabel}</button>
      </div>
    </div>`));
  el.addEventListener('click', () => el.remove());
  document.body.appendChild(el);
  _wfBuilderRenderSteps();
  setTimeout(() => document.getElementById('wf-b-name')?.focus(), 0);
}

function _wfBuilderSave() {
  const name = (document.getElementById('wf-b-name')?.value || '').trim();
  if (!name) { typeof flRefuse === 'function' ? flRefuse('Give the workflow a name.', 'wf-b-name') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.7f122ad76d", { defaultValue: "Give the workflow a name." }) : ('Give the workflow a name.'))); return; }
  let steps = _wfDraftSteps.slice(), params = _wfDraftParams.slice();
  // Convenience: no steps in the draft → treat the sub-form as the sole step,
  // so a one-step workflow doesn't need "+ Add step" then "Save".
  if (!steps.length) {
    const r = _wfBuilderReadStep(); if (!r) return;
    steps = [r.step]; params = r.param ? [r.param] : [];
  }
  const editingId = _wfEditingId;
  document.getElementById('wf-builder-modal')?.remove();
  if (editingId) { wfUpdate(editingId, { name, steps, params }); if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.ab02bab863", { defaultValue: "Updated \"{{p0}}\"", p0: name }) : (`Updated "${name}"`))); }
  else { wfCreate({ name, steps, params }); if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.message.toast.edf0bf094b", { defaultValue: "Saved workflow \"{{p0}}\"", p0: name }) : (`Saved workflow "${name}"`))); }
  _wfEditingId = null;
  if (typeof currentView !== 'undefined' && currentView === 'workflows') renderWorkflows();
}

function renderWorkflows() {
  const title = document.getElementById('page-title'); if (title) title.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.text.assigned.9de1dc2de8", { defaultValue: "Workflows" }) : ('Workflows'));
  const topbar = document.getElementById('topbar-actions'); if (topbar) topbar.innerHTML = _WF_CREATE_BTN + ' ' + _WF_NEW_BTN;   // the primary last, as on every list (11 Dec)
  const list = wfList();

  // In a card, like everything else on the page. As bare text it was the one
  // block sitting straight on the workspace background, which reads as unstyled
  // next to the panel below it — and is hard to read over a background image.
  const intro = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.a504d7c7b7", { defaultValue: "<div class=\"card\" style=\"padding:14px 16px;margin:0 0 14px\"> <p style=\"color:var(--text-muted);font-size:13px;margin:0;line-height:1.55\"> Run tasks in one click. Build one from scratch, or use the ✦ assistant. <span style=\"color:var(--dk-faint, #94a3b8)\">{{p0}}</span></p></div>", p0: _wfCanWrite() ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.e29cdb1906", { defaultValue: "Workflows that change data ask for confirmation first." }) : ('Workflows that change data ask for confirmation first.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.ui.var.23334f80d7", { defaultValue: "Workflows that change data are Pro only and send a confirmation first." }) : ('Workflows that change data are Pro only and send a confirmation first.')) }) : (`<div class="card" style="padding:14px 16px;margin:0 0 14px">
    <p style="color:var(--text-muted);font-size:13px;margin:0;line-height:1.55">
    Run tasks in one click. Build one from scratch, or use the ✦ assistant.
    <span style="color:var(--dk-faint, #94a3b8)">${_wfCanWrite() ? 'Workflows that change data ask for confirmation first.' : 'Workflows that change data are Pro only and send a confirmation first.'}</span></p></div>`));

  if (!list.length) {
    document.getElementById('content').innerHTML = intro + (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.html.template.f92243b46d", { defaultValue: "<div class=\"card\" style=\"text-align:center;color:var(--dk-faint, #94a3b8);padding:34px;font-size:13px;line-height:1.6\"> <div style=\"margin-bottom:10px\"><img src=\"icns-svg/menu-bar/workflows.svg?v=e0c990dc42\" alt=\"\" style=\"width:28px;height:28px;opacity:0.45\"></div> No workflows yet.<br> Build one by hand, or ask the <strong>✦ assistant</strong> to show / compare / report something and click <strong>☆ Save as workflow</strong>. <div style=\"margin-top:16px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap\">{{p0}} {{p1}}</div> </div>", p0: _WF_CREATE_BTN, p1: _WF_NEW_BTN }) : (`
      <div class="card" style="text-align:center;color:var(--dk-faint, #94a3b8);padding:34px;font-size:13px;line-height:1.6">
        <div style="margin-bottom:10px"><img src="icns-svg/menu-bar/workflows.svg?v=e0c990dc42" alt="" style="width:28px;height:28px;opacity:0.45"></div>
        No workflows yet.<br>
        Build one by hand, or ask the <strong>✦ assistant</strong> to show / compare / report something and click <strong>☆ Save as workflow</strong>.
        <div style="margin-top:16px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">${_WF_CREATE_BTN} ${_WF_NEW_BTN}</div>
      </div>`));
    return;
  }

  const rows = list.map(w => {
    const stepSummary = (w.steps || []).map(_wfStepLabel).join(' → ');
    const last = w.lastRunAt ? `Ran ${_wfAgo(w.lastRunAt)}${w.runCount ? ` · ${w.runCount}×` : ''}` : 'Never run';
    const paramChip = _wfHasParams(w)
      ? `<span title="${esc((w.params || []).map(p => p.label).join(', '))}" style="font-size:11px;font-weight:600;color:var(--dk-violet-fg, #6d28d9);background:var(--dk-violet-bg2, #f3e8ff);border:1px solid var(--dk-violet-line, #e9d5ff);border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:middle">${w.params.length} param${w.params.length > 1 ? 's' : ''}</span>`
      : '';
    const writeChip = _wfHasWrites(w)
      ? `<span title="Changes data; Pro-only, confirms before running" style="font-size:11px;font-weight:600;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:middle">changes data</span>`
      : '';
    return `<tr style="border-bottom:1px solid var(--border)">
      <td style="padding:10px 12px">
        <div style="font-weight:600"><span onclick="_wfOpenBuilder('${w.id}')" title="View / edit steps" style="color:var(--text);cursor:pointer;border-bottom:1px dotted var(--border)">${esc(w.name)}</span>${paramChip}${writeChip}</div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:2px">${esc(stepSummary || '—')}</div>
      </td>
      <td style="padding:10px 12px;font-size:12px;color:var(--dk-faint, #94a3b8);white-space:nowrap">${esc(last)}</td>
      <td style="padding:10px 12px">
        <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px">
          <button class="btn btn-primary btn-sm" onclick="${_wfHasWrites(w) ? 'runWorkflowChanges' : 'runWorkflow'}('${w.id}')" title="Run this workflow">▸ Run</button>
          <button class="btn btn-secondary btn-sm" onclick="_wfOpenBuilder('${w.id}')" title="View / edit steps" style="width:30px;height:28px;padding:0;display:inline-flex;align-items:center;justify-content:center"><img class="dl-icon" src="icns-svg/actions/edit.svg?v=a518740d86" alt=""></button>
          <button class="btn btn-secondary btn-sm btn-danger" onclick="_wfConfirmDelete('${w.id}')" title="Delete" style="width:30px;height:28px;padding:0;display:inline-flex;align-items:center;justify-content:center"><span class="fl-cross" aria-hidden="true"></span></button>
        </div>
      </td>
    </tr>`;
  }).join('');

  document.getElementById('content').innerHTML = intro + (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflows.html.template.7a0abf0c51", { defaultValue: "<div class=\"card\" style=\"padding:0;overflow:hidden\"> <table class=\"fl-band\" style=\"width:100%;border-collapse:collapse;font-size:13px\"> <thead><tr style=\"background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)\"> <th style=\"text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em\">Workflow</th> <th style=\"text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em\">Usage</th> <th style=\"width:1%\"></th> </tr></thead> <tbody>{{p0}}</tbody> </table> </div>", p0: rows }) : (`
    <div class="card" style="padding:0;overflow:hidden">
      <table class="fl-band" style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">
          <th style="text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">Workflow</th>
          <th style="text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">Usage</th>
          <th style="width:1%"></th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`));
}

function _wfPromptRename(id) {
  const w = wfGet(id); if (!w) return;
  if (typeof promptModal === 'function') promptModal({ title: 'Rename workflow', message: 'New name:', defaultValue: w.name, confirmLabel: 'Rename', onSubmit: (name) => wfRename(id, name) });
}
function _wfConfirmDelete(id) {
  const w = wfGet(id); if (!w) return;
  if (typeof confirmDataAction === 'function') {
    confirmDataAction({ title: `Delete "${esc(w.name)}"?`, message: "This can't be undone.", confirmLabel: 'Delete permanently', danger: true, onConfirm: () => wfDelete(id) });
  }
}

// Compact relative time for the usage column.
function _wfAgo(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60); if (m < 60) return m + 'm ago';
  const h = Math.round(m / 60); if (h < 24) return h + 'h ago';
  const d = Math.round(h / 24); return d + 'd ago';
}
