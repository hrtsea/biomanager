var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// WORKFLOW STRIP — "you are here" in the formulation loop (2026-09-15)
// ------------------------------------------------------------
// A quiet row in the empty middle of the topbar: Ingredients › Formulas ›
// Batches › Samples › Test Reports › Analyze, the current step as a soft blue
// pill, each step clickable to its list. It answers "where am I in the loop"
// (orientation) — the guided first formula answers "what next" (action). No
// counts, no icons; only while the guide is running do finished steps carry a
// tick. Shown on EVERY page (2026-09-23): outside the loop (Dashboard,
// Projects, Inventory, System…) no step is highlighted, which reads as "you're
// outside the workflow" and keeps the topbar from changing shape between pages.
// Hidden only on narrow windows (CSS), when the topbar has no room (wf-nofit),
// and by the Preferences toggle (html.fl-hide-wf).
// ============================================================
const _WF_STEPS = [
  ['ingredients',  () => flMsg('ui.workflow.ingredients', null, 'Ingredients'),  'Raw materials — identity, safety, cost, stock'],
  ['formulations', () => flMsg('ui.workflow.formulas', null, 'Formulas'),        'Recipes built from ingredients (wt%, procedure, cost)'],
  ['batches',      () => flMsg('ui.workflow.batches', null, 'Batches'),          'Physical mixes made from a formula — the weigh-out'],
  ['samples',      () => flMsg('ui.workflow.samples', null, 'Samples'),          'Material taken from a batch for testing'],
  ['testing',      () => flMsg('ui.workflow.tests', null, 'Tests'),              'Test reports — measurements recorded on a sample'],
  ['analyze',      () => flMsg('ui.workflow.analyze', null, 'Analyze'),          'Compare results, trends, DOE, find by results'],
];
// Which step a view belongs to. Views not listed show the strip with no step lit.
const _WF_VIEW_STEP = {
  ingredients: 'ingredients', 'ingredient-detail': 'ingredients',
  formulations: 'formulations', 'formulation-detail': 'formulations',
  batches: 'batches', 'batch-detail': 'batches',
  samples: 'samples', 'sample-detail': 'samples',
  testing: 'testing', 'test-detail': 'testing',
  'doe-matrix': 'analyze', 'find-results': 'analyze', 'test-compare': 'analyze', stability: 'analyze', 'test-analytics': 'analyze',
};
// Analyze is five pages, so its pill reopens the one used last on this browser; DOE Matrix the first time (Jun,
// 2026-12-24). Compare with no test reports is an empty page, so that falls back too. Read at the click, not the draw.
const _WF_ANALYZE_KEY = 'formlab_wf_analyze';
function _wfAnalyzeView() {
  let v = null;
  try { v = localStorage.getItem(_WF_ANALYZE_KEY); } catch (_) {}
  if (!Object.hasOwn(_WF_VIEW_STEP, v || '') || _WF_VIEW_STEP[v] !== 'analyze') return 'doe-matrix';
  if (v === 'test-compare' && !(typeof db !== 'undefined' && db && (db.testResults || []).length)) return 'doe-matrix';
  return v;
}
function _wfAnalyzeSeen(view) {
  if (_wfStepFor(view) !== 'analyze') return;
  try { if (localStorage.getItem(_WF_ANALYZE_KEY) !== view) localStorage.setItem(_WF_ANALYZE_KEY, view); } catch (_) {}
}
// Guide progress index per step (the guide's 4th step covers sample + test).
const _WF_GUIDE_IDX = { ingredients: 0, formulations: 1, batches: 2, samples: 3, testing: 3 };

function _wfHidden() { try { return localStorage.getItem('formlab_hide_wf') === '1'; } catch (_) { return false; } }
function _wfStepFor(view) { return _WF_VIEW_STEP[view] || null; }

// PURE. `done` = set of step ids to tick (guide running).
function _wfStripHtml(step, done) {
  const esc_ = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  done = done || new Set();
  // No tooltip: the label names the step (the descriptions stay above for the guide and the AI map).
  return _WF_STEPS.map(([id, label], i) => {
    if (typeof label === 'function') label = label();
    const on = id === step, tick = done.has(id);
    const go = id === 'analyze' ? 'navigate(_wfAnalyzeView())' : `navigate('${id}')`;
    return `${i ? '<span class="wf-sep" aria-hidden="true">›</span>' : ''}<a class="wf-step${on ? ' on' : ''}${tick ? ' done' : ''}" onclick="${go}"${on ? ' aria-current="page"' : ''}>${tick ? '<span class="wf-tick">✓</span>' : ''}${esc_(label)}</a>`;
  }).join('');
}

function wfStripRefresh(view) {
  if (typeof document === 'undefined') return;
  _wfAnalyzeSeen(view);
  const bar = document.getElementById('topbar'); if (!bar) return;
  let el = document.getElementById('topbar-wf');
  const step = _wfStepFor(view);
  _wfCurStep = step;
  if (_wfHidden()) { if (el) { el.remove(); _wfReflowActions(); } return; }
  if (!el) {
    el = document.createElement('nav'); el.id = 'topbar-wf'; el.className = 'topbar-wf';
    el.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.workflow-strip.js.text.ce1e0063fd", { defaultValue: "Formulation workflow" }) : ('Formulation workflow')));
    const actions = document.getElementById('topbar-actions');
    if (actions) bar.insertBefore(el, actions); else bar.appendChild(el);
  }
  const done = new Set();
  try {
    if (typeof _obGuideState === 'function' && _obGuideState() === 'active' && typeof _obGuideProgress === 'function') {
      const prog = _obGuideProgress(typeof db !== 'undefined' ? db : {}, (typeof _obGuideSince === 'function') ? _obGuideSince() : '');
      Object.keys(_WF_GUIDE_IDX).forEach(id => { if (prog.steps[_WF_GUIDE_IDX[id]] && prog.steps[_WF_GUIDE_IDX[id]].done) done.add(id); });
    }
  } catch (_) {}
  const html = _wfStripHtml(step, done);
  const fresh = el.innerHTML !== html;
  if (fresh) el.innerHTML = html;
  const w = _wfMeasure(el); if (w) _wfNaturalW = w;   // remembered for the reserve while hidden
  if (fresh) _wfReflowActions();
  _wfFitSoon();
}
let _wfNaturalW = 0;
// The strip's own width even while wf-nofit hides it (display:none reads 0): a strip that first drew hidden (the AI
// panel already open, 51e) otherwise reserved nothing, so no button folded and it never came back.
function _wfMeasure(el) {
  if (!el) return 0;
  const hid = el.classList.contains('wf-nofit');
  if (hid) el.classList.remove('wf-nofit');
  const w = el.scrollWidth;
  if (hid) el.classList.add('wf-nofit');
  return w;
}
let _wfCurStep = null;   // the current page's step; null = outside the loop
function _wfReflowActions() { try { if (typeof window.flTopbarReflow === 'function') window.flTopbarReflow(); } catch (_) {} }
// Width the action bar's overflow controller should keep clear of the centre.
// Zero on pages outside the loop (Dashboard, Inventory, System…): there the
// strip is a convenience and YIELDS — it shows only when the room is already
// free, and never pushes a page's own buttons into ⋯ (Jun, 2026-09-23). Inside
// the loop it is orientation, so buttons fold to make room for it.
// Zero under the 1100px CSS cut-off, where the strip never shows: reserving
// there folded 2–5 buttons into ⋯ for a strip nobody could see. wf-nofit is
// deliberately NOT a reason to release: the strip usually gives up only
// because the buttons haven't folded yet, and releasing would stop them ever
// folding (hidden-or-shown would then depend on how you reached the width).
const _WF_NARROW_MQ = '(max-width: 1100px)';
const _WF_ING_COMPACT_W = 1140;   // Ingredients: bar width below which Data folds into its ⋯ (_wfFit)   // keep in step with .topbar-wf in styles.css
function _wfNarrow() { try { return window.matchMedia(_WF_NARROW_MQ).matches; } catch (_) { return false; } }
if (typeof window !== 'undefined') window._wfReserve = function () {
  const el = document.getElementById('topbar-wf');
  if (!el || !_wfCurStep || _wfHidden() || _wfNarrow()) return 0;
  const w = _wfMeasure(el); if (w) _wfNaturalW = w;
  return w || _wfNaturalW || 0;
};

// Steady placement. The strip stays IN the flex flow (so the action bar's
// overflow controller folds buttons around it) and is then nudged to the true
// centre of the topbar whenever that spot is free — the same place on every
// page. When the title or the action bar would run into the centred position
// it slides only as far as needed (centred in the free gap), and it hides
// only when the gap is narrower than the strip itself.
let _wfFitT = null;
function _wfFitSoon() { if (_wfFitT) return; _wfFitT = requestAnimationFrame(() => { _wfFitT = null; _wfFit(); }); }
function _wfFit() {
  const el = document.getElementById('topbar-wf'); if (!el) return;
  el.classList.remove('wf-nofit'); el.style.transform = '';
  const bar = document.getElementById('topbar'); if (!bar) return;
  // Ingredients keeps its own ⋯ (the overflow controller skips it): under ~1140 px of bar, the width the strip, the
  // title and its four buttons need at the centre, its Data menu folds into that ⋯ (51e).
  try {
    const ing = !!(document.body && document.body.dataset && document.body.dataset.view === 'ingredients');
    document.documentElement.classList.toggle('fl-ing-compact', ing && !_wfHidden() && !_wfNarrow() && bar.clientWidth < _WF_ING_COMPACT_W);
  } catch (_) {}
  const r = el.getBoundingClientRect(), barR = bar.getBoundingClientRect();
  const lead = document.querySelector('#topbar .tb-lead'), actions = document.getElementById('topbar-actions');
  const GAP = 12;
  const lo = (lead ? lead.getBoundingClientRect().right : barR.left) + GAP;            // leftmost allowed edge
  const actR = actions ? actions.getBoundingClientRect() : null;
  const hi = ((actR && actR.width > 0) ? actR.left : barR.right) - GAP;                // rightmost allowed edge
  if (hi - lo < r.width) { el.classList.add('wf-nofit'); return; }
  const want = barR.left + barR.width / 2;                                             // true centre of the bar
  const centre = Math.min(Math.max(want, lo + r.width / 2), hi - r.width / 2);         // clamp into the free gap
  const dx = Math.round(centre - (r.left + r.width / 2));
  if (dx) el.style.transform = `translateX(${dx}px)`;
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('resize', _wfFitSoon);
  // The action bar changes width as its overflow controller folds buttons.
  document.addEventListener('DOMContentLoaded', () => {
    try {
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(_wfFitSoon);
      const a = document.getElementById('topbar-actions'), l = document.querySelector('#topbar .tb-lead');
      if (a) ro.observe(a); if (l) ro.observe(l);
      // The bar itself (51e): the AI panel narrows it with no window resize and no change to the title or the
      // buttons, and the strip kept its old offset, under the buttons.
      const b = document.getElementById('topbar'); if (b) ro.observe(b);
    } catch (_) {}
  });
}

// Preferences toggle (Settings → Preferences → Appearance).
// Synced per user on Pro (VIEW_PREF_KEYS in list-shell.js → saveViewPref).
function setShowWorkflowStrip(show) {
  const val = show ? '0' : '1';
  if (typeof saveViewPref === 'function') saveViewPref('formlab_hide_wf', val);
  else { try { localStorage.setItem('formlab_hide_wf', val); } catch (_) {} }
  _wfApplyPref();
}
// Re-apply the class from localStorage (boot, and after a cloud pull mirrors
// the user's value in) and repaint the strip.
function _wfApplyPref() {
  try { document.documentElement.classList.toggle('fl-hide-wf', _wfHidden()); } catch (_) {}
  try { if (typeof currentView !== 'undefined') wfStripRefresh(currentView); } catch (_) {}
}
if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(_wfApplyPref);
