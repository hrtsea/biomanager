var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// ONBOARDING — first-run "Start here" hero (Tier 1, Slice 1)
// ------------------------------------------------------------
// Lightweight + durable + no backend: pure decision helpers + a localStorage
// flag + render-only HTML. It SURFACES primitives that already exist (the
// Showcase demo loader, the Help modal) rather than building new flows — so it
// doesn't rot when the rest of the UI ships daily.
//
// Shown on the Dashboard for a brand-new (empty) workspace, and kept (above the
// normal widgets once there's data) until dismissed. Tier-agnostic (Free + Pro).
//
// Deps used at call time only (load order doesn't matter): db, navigate,
// loadShowcaseDemoConfirmed, openHelpModal.
// ============================================================

var OB_DISMISS_KEY = 'formlab_onboard_dismissed';
// Set by Help → "Show it again": the hero renders on the Dashboard even when
// the workspace has data (above the normal widgets) until dismissed again.
var OB_FORCE_KEY = 'formlab_onboard_force';
function _obForced() { try { return localStorage.getItem(OB_FORCE_KEY) === '1'; } catch (_) { return false; } }

// DEV ONLY: pin the welcome on for a local origin so it can be reviewed on every
// reload. Open http://localhost:<port>/?welcome=always once (stored per origin,
// so it survives reloads AND dismissals); ?welcome=off unpins. Never applies on a
// real host. The `formlab-welcome` launch config serves a second port for this,
// so its storage (an empty workspace) never touches the main dev window.
var OB_DEV_ALWAYS_KEY = 'formlab_dev_welcome_always';
function _obIsLocalHost(h) { return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || /^[a-z0-9-]+\.localhost$/.test(h || ''); }
(function _obDevCaptureParam() {
  // Read at load: the router may rewrite the URL before the Dashboard renders.
  try {
    if (typeof location === 'undefined' || !_obIsLocalHost(location.hostname)) return;
    var q = new URLSearchParams(location.search).get('welcome');
    if (q === 'always') localStorage.setItem(OB_DEV_ALWAYS_KEY, '1');
    else if (q === 'off') localStorage.removeItem(OB_DEV_ALWAYS_KEY);
  } catch (_) {}
})();
function _obDevAlways() {
  try {
    return typeof location !== 'undefined' && _obIsLocalHost(location.hostname)
      && localStorage.getItem(OB_DEV_ALWAYS_KEY) === '1';
  } catch (_) { return false; }
}

// PURE. Is this a brand-new (empty) workspace? counts = { formulations,
// ingredients, projects, batches, samples }. True only when the user has
// created nothing yet, so the hero never shows once there's real data.
function _obIsEmptyWorkspace(counts) {
  if (!counts) return false;
  return ['formulations', 'ingredients', 'projects', 'batches', 'samples']
    .every(function (k) { return !(+counts[k] > 0); });
}

// PURE. Show the first-run hero? Empty workspace AND not previously dismissed.
function _obShouldShowFirstRun(counts, dismissed) {
  return _obIsEmptyWorkspace(counts) && !dismissed;
}

// PURE. Has sync settled enough to trust an "empty" reading? On a CLOUD Pro
// session the local db boots empty until the first pull lands — so a fresh
// device would flash the welcome before the user's real data arrives. Wait for
// lastSyncAt in that case. Free + local-only Pro have no pull to wait for.
// ctx = { proLoaded, localMode, lastSyncAt }.
function _obSyncSettled(ctx) {
  if (!ctx || !ctx.proLoaded) return true;   // Free / no Pro shell → nothing to wait for
  if (ctx.localMode) return true;            // local-only Pro → no cloud pull
  return !!ctx.lastSyncAt;                    // cloud Pro → only once the first pull lands
}

// Set the first time this browser shows the hero on an empty workspace. From then
// on the hero stays, above the normal Dashboard once there's data, until × (Jun,
// 30 Oct). A browser that never saw it empty (a returning user on a new device)
// never gets it.
var OB_SEEN_EMPTY_KEY = 'formlab_onboard_seen_empty';
function _obSeenEmpty() { try { return localStorage.getItem(OB_SEEN_EMPTY_KEY) === '1'; } catch (_) { return false; } }
function _obMarkSeenEmpty() { try { localStorage.setItem(OB_SEEN_EMPTY_KEY, '1'); } catch (_) {} }

// PURE. Keep the hero after data arrives? Only when this browser saw it empty and
// nobody dismissed it.
function _obKeepAfterData(seenEmpty, dismissed) { return !!seenEmpty && !dismissed; }

// PURE. Which hero: 'empty' (the demo is the main way in), 'demo' (the Showcase is
// loaded: no load button, a line on removing it) or 'own' (the user's own data).
function _obHeroState(empty, demoLoads) {
  if (empty) return 'empty';
  return (demoLoads || []).some(function (d) { return d && d.key === 'showcase'; }) ? 'demo' : 'own';
}

function _obFirstRunDismissed() {
  try { return localStorage.getItem(OB_DISMISS_KEY) === '1'; } catch (_) { return false; }
}

// Dismiss the hero for good (sets the flag + removes it from the DOM live).
function obDismissFirstRun() {
  try { localStorage.setItem(OB_DISMISS_KEY, '1'); localStorage.removeItem(OB_FORCE_KEY); } catch (_) {}
  var el = document.getElementById('ob-firstrun');
  if (el && el.parentNode) el.parentNode.removeChild(el);
  // The starter layout lasts while the welcome is open: bring the full dashboard.
  if (document.querySelector('#dash-grid.dash-starter') && typeof renderDashboard === 'function') renderDashboard();
}

// Bring it back (e.g. from Help): clear the flag and re-render the Dashboard.
function obResetFirstRun() {
  try { localStorage.removeItem(OB_DISMISS_KEY); localStorage.setItem(OB_FORCE_KEY, '1'); } catch (_) {}
  if (typeof navigate === 'function') navigate('dashboard');
  else if (typeof renderDashboard === 'function') renderDashboard();
}

// The hero's guide card reflects the guide's state so a skipped or running
// guide is one click away from the welcome screen too (an empty workspace has
// no "Needs attention" widget to carry the signal).
function _obGuideHeroCardHtml() {
  var st = (typeof _obGuideState === 'function') ? _obGuideState() : '';
  var prog = null;
  try { if (st === 'active' || st === 'dismissed') prog = _obGuideProgress(typeof db !== 'undefined' ? db : {}, _obGuideSince()); } catch (_) {}
  var click = 'obGuideStart()', h = flMsg('ui.ob.guide.start_h', null, 'Build your first formula'), d = flMsg('ui.ob.guide.start_d', null, 'A four-step guided start with your own materials.');
  if (prog && !prog.all) {
    click = 'obGuideResume()';
    h = st === 'active' ? flMsg('ui.ob.guide.running_h', null, 'Your guided first formula is running') : flMsg('ui.ob.guide.resume_h', null, 'Resume your guided first formula');
    d = st === 'active' ? flMsg('ui.ob.guide.progress_active', { done: prog.doneCount, total: prog.steps.length }, prog.doneCount + ' of ' + prog.steps.length + ' steps done — the checklist is at the bottom right.') : flMsg('ui.ob.guide.progress_dismissed', { done: prog.doneCount, total: prog.steps.length }, prog.doneCount + ' of ' + prog.steps.length + ' steps done — pick up where you left off.');
  } else if (st === 'done' || (prog && prog.all)) {
    click = 'obGuideRestart()';
    h = flMsg('ui.ob.guide.restart_h', null, 'Run the guided first formula again');
    d = flMsg('ui.ob.guide.restart_d', null, 'Four steps, counting only what you create from now on.');
  }
  return '<button class="ob-card ob-card-sec" onclick="' + click + '">' +
      '<span class="ob-card-ico ob-card-ico-sec">+</span>' +
      '<span class="ob-card-h">' + h + '</span>' +
      '<span class="ob-card-d">' + d + '</span>' +
    '</button>';
}

// Render-only. The "Start here" hero markup. Three CTAs, each reusing an
// existing function: load the demo, start the guided first formula, open Help.
function obFirstRunHeroHtml(state) {
  state = state || 'empty';
  var sub = state === 'empty' ? flMsg('ui.ob.hero.sub_empty', null, 'Formulation R&amp;D in your browser — recipes, lab data, and AI-assisted DOE. New here? The quickest way in is the demo:')
    : state === 'demo' ? flMsg('ui.ob.hero.sub_demo', null, 'The Showcase demo is loaded. Where to next:')
    : flMsg('ui.ob.hero.sub_own', null, 'Formulation R&amp;D in your browser — recipes, lab data, and AI-assisted DOE. Where to next:');
  return '' +
    '<div id="ob-firstrun" class="ob-hero ob-hero-' + state + '">' +
      '<button class="ob-hero-x" onclick="obDismissFirstRun()" title="' + flMsg('ui.ob.hero.dismiss_title', null, 'Dismiss, you can reopen this from Help') + '" aria-label="' + flMsg('ui.ob.hero.dismiss_aria', null, 'Dismiss') + '">&times;</button>' +
      '<div class="ob-hero-title">' + flMsg('ui.ob.hero.title_prefix', null, 'Welcome to') + ' TTLab 👋</div>' +
      '<div class="ob-hero-sub">' + sub + '</div>' +
      // Primary CTA — the demo, made the obvious one-click default. Only on an empty workspace.
      (state !== 'empty' ? '' :
      '<button class="ob-hero-cta" onclick="loadShowcaseDemoConfirmed()">' +
        '<span class="ob-hero-cta-ico">★</span>' +
        '<span class="ob-hero-cta-body">' +
          '<span class="ob-hero-cta-h">' + flMsg('ui.ob.hero.demo_h', null, 'Explore the Showcase demo') +
            '<span class="ob-hero-cta-badge">' + flMsg('ui.ob.hero.demo_badge', null, 'Recommended · ~10s') + '</span>' +
          '</span>' +
          '<span class="ob-hero-cta-d">' + flMsg('ui.ob.hero.demo_d', null, 'Loads a ready-made example workspace: 24 formulas with batches, stability data and test results across 9 industries. Clear it anytime from Settings.') + '</span>' +
        '</span>' +
        '<span class="ob-hero-cta-arrow" aria-hidden="true">→</span>' +
      '</button>') +
      // Secondary options — quieter, for people who'd rather start their own.
      '<div class="ob-hero-sec">' +
        _obGuideHeroCardHtml() +
        // The Tour (34y): a guided, no-risk walk through a sample lab in a new tab.
        (typeof flOpenTour === 'function'
          ? '<button class="ob-card ob-card-sec" onclick="flOpenTour(\'welcome\')">' +
              '<span class="ob-card-ico ob-card-ico-sec">▶</span>' +
              '<span class="ob-card-h">' + flMsg('ui.ob.hero.tour_prefix', null, 'Take the') + ' TTLab' + ' ' + flMsg('ui.ob.hero.tour_suffix', null, 'Tour') + '</span>' +
              '<span class="ob-card-d">' + flMsg('ui.ob.hero.tour_d', null, 'About 8 minutes in a sample lab, in a new tab. Your workspace isn’t touched.') + '</span>' +
            '</button>' : '') +
        '<button class="ob-card ob-card-sec" onclick="openHelpModal()">' +
          '<span class="ob-card-ico ob-card-ico-sec">?</span>' +
          '<span class="ob-card-h">' + flMsg('ui.ob.hero.help_prefix', null, 'How') + ' TTLab' + ' ' + flMsg('ui.ob.hero.help_suffix', null, 'works') + '</span>' +
          '<span class="ob-card-d">' + flMsg('ui.ob.hero.help_d', null, 'Help topics, or ask the AI assistant anything.') + '</span>' +
        '</button>' +
      '</div>' +
      '<div class="ob-hero-watch" style="margin-top:14px;font-size:13px;color:var(--text-muted)">' +
        // Jun, 20 Nov: the film first. It shows one product going from a request to the plant, which says what TTLab is
        // for better than a feature clip; "a lab at work" is that section's name on the demos page.
        flMsg('ui.ob.hero.watch_html', null, 'Prefer to watch or read first? See <a href="http://localhost:60000/demos#lab-stories" target="_blank" rel="noopener" style="color:var(--primary);font-weight:600">a lab at work</a>, <a href="http://localhost:60000/demos" target="_blank" rel="noopener" style="color:var(--primary);font-weight:600">short demos</a>, or <a href="http://localhost:60000/resources" target="_blank" rel="noopener" style="color:var(--primary);font-weight:600">guides</a>.') +
        (state === 'demo' ? flMsg('ui.ob.hero.demo_remove_html', null, ' Done with the demo? Remove it in <a onclick="openSettingsModal(\'data\')" style="color:var(--primary);font-weight:600;cursor:pointer">Settings → Data</a>.') : '') +
      '</div>' +
    '</div>';
}

// ============================================================
// Once-only feature tips (Tier 1, Slice 3)
// ------------------------------------------------------------
// A slim, dismissible one-liner shown ONCE per feature — NOT a coach-mark
// overlay. Each feature has a stable key; dismissing (or seeing it) sets
// formlab_seen_tip_<key>. Capped to a few high-value, genuinely non-obvious
// spots (the AI-assisted DOE tools) to avoid tip fatigue.
// ============================================================

var OB_TIP_PREFIX = 'formlab_seen_tip_';

function _obTipSeen(key) {
  try { return localStorage.getItem(OB_TIP_PREFIX + key) === '1'; } catch (_) { return false; }
}

// Dismiss a tip for good (sets the flag + removes it from the DOM live).
function obDismissTip(key) {
  try { localStorage.setItem(OB_TIP_PREFIX + key, '1'); } catch (_) {}
  var el = document.getElementById('ob-tip-' + key);
  if (el && el.parentNode) el.parentNode.removeChild(el);
}

// Returns the tip banner HTML, or '' when already seen. `text` may contain safe
// inline HTML (engine-authored — never user input). Embed via a view's render:
//   ${typeof obTipHtml === 'function' ? obTipHtml('doe-designer', '…') : ''}
function obTipHtml(key, text) {
  if (_obTipSeen(key)) return '';
  return '<div id="ob-tip-' + key + '" class="ob-tip">' +
      '<span class="ob-tip-spark" aria-hidden="true">✦</span>' +
      '<span class="ob-tip-text">' + text + '</span>' +
      '<button class="ob-tip-x" onclick="obDismissTip(\'' + key + '\')" title="' + flMsg('ui.ob.tip.got_it', null, 'Got it') + '" aria-label="' + flMsg('ui.ob.hero.dismiss_aria', null, 'Dismiss') + '">&times;</button>' +
    '</div>';
}

// Used by renderDashboard(): returns the hero HTML when it should show, else ''.
// Reads live db counts + the dismissed flag.
// Boolean gate: would the first-run hero show right now? (empty workspace, not
// dismissed, and — on cloud Pro — sync has settled). Shared by the HTML getter
// and obFirstRunActive so the Dashboard can hide its empty stat grid + widgets
// whenever the hero is the whole story.
function _obDashboardHeroShows() {
  if (typeof window !== 'undefined' && window.__flTour) return false;   // the Tour has its own guidance
  if (typeof db === 'undefined' || !db) return false;
  // Gate on sync for a cloud Pro session (see _obSyncSettled): the dashboard
  // re-renders after the first pull (pro/index.js reRender), so the hero appears
  // then if the workspace is genuinely empty — instead of flashing during boot.
  var ctx = { proLoaded: false, localMode: false, lastSyncAt: null };
  try {
    if (typeof window !== 'undefined' && window.__pro) {
      ctx.proLoaded = true;
      try { ctx.localMode = (typeof flIsLocalMode === 'function' ? flIsLocalMode() : localStorage.getItem('formlab_pro_local_mode') === '1'); } catch (_) {}
      try { var st = window.__pro.syncStatus && window.__pro.syncStatus(); ctx.lastSyncAt = st && st.lastSyncAt; } catch (_) {}
    }
  } catch (_) {}
  if (!_obSyncSettled(ctx)) return false;
  var counts = _obCounts();
  // Dev pin ignores a past dismissal, so an empty workspace looks exactly like a
  // brand-new user's first visit every time.
  return _obShouldShowFirstRun(counts, _obFirstRunDismissed() && !_obDevAlways());
}

function _obCounts() {
  var d = (typeof db !== 'undefined' && db) || {};
  return {
    formulations: (d.formulations || []).length,
    ingredients: (d.ingredients || []).length,
    projects: (d.projects || []).length,
    batches: (d.batches || []).length,
    samples: (d.samples || []).length,
  };
}

function obFirstRunForDashboard() {
  if (typeof window !== 'undefined' && window.__flTour) return '';
  var empty = _obDashboardHeroShows();
  if (empty) _obMarkSeenEmpty();
  if (!(empty || _obForced() || _obDevAlways() || _obKeepAfterData(_obSeenEmpty(), _obFirstRunDismissed()))) return '';
  var isEmpty = empty || _obIsEmptyWorkspace(_obCounts());
  var heroState = _obHeroState(isEmpty, typeof db !== 'undefined' && db ? db.demoLoads : null);
  // A returning user with real work gets their recent records, not the first-day welcome (dogfood 11 Dec: 20 formulas
  // in, the Dashboard still led with "Welcome to TTLab" and the guided first formula).
  if (heroState === 'own' && !_obForced() && !_obDevAlways()) {
    var recent = _obRecentWork(typeof db !== 'undefined' ? db : {});
    if (_obCounts().formulations >= 3 && recent.length) return obWelcomeBackHtml(recent);
  }
  return obFirstRunHeroHtml(heroState);
}

// PURE. The formulas most recently worked on, through any of their records (the formula, a batch, a sample, a test
// report), newest first, one card per formula with what changed last.
function _obRecentWork(d, n) {
  // A formula's edit time is its updatedAt; a batch, sample or report counts from when it was made, since a background
  // pass can touch every report's updatedAt at once (seen 11 Dec), which is not anyone's work.
  var at = function (r) { return String((r && (r.formulaEdited || r.createdAt)) || ''); };
  var sampleF = {};
  (d.samples || []).forEach(function (s) { if (s) sampleF[s.id] = s.formulationId; });
  var batchF = {};
  (d.batches || []).forEach(function (b) { if (b) batchF[b.id] = b.formulationId; });
  var best = {};
  var see = function (fid, r, what) {
    if (!fid || !r || r.deletedAt || !at(r)) return;
    if (!best[fid] || at(r) > best[fid].at) best[fid] = { at: at(r), what: what };
  };
  (d.formulations || []).forEach(function (f) { see(f && f.id, f && { formulaEdited: f.updatedAt || f.createdAt }, flMsg("ui.ob.recent.formula_edited", null, "formula edited")); });
  (d.batches || []).forEach(function (b) { see(b && b.formulationId, b, flMsg('ui.ob.recent.batch', null, 'batch')); });
  (d.samples || []).forEach(function (s) { see(s && (s.formulationId || batchF[s.batchId]), s, flMsg("ui.ob.recent.sample", null, "sample")); });
  (d.testResults || []).forEach(function (t) { see(t && (sampleF[t.sampleId] || batchF[t.batchId]), t, flMsg("ui.ob.recent.test_report", null, "test report")); });
  var out = [];
  (d.formulations || []).forEach(function (f) {
    if (f && !f.deletedAt && best[f.id]) out.push({ route: 'formulation-detail', id: f.id, label: f.name || f.uid || flMsg("ui.ob.recent.formula_fallback", null, "Formula"), what: best[f.id].what, at: best[f.id].at });
  });
  out.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  return out.slice(0, n || 3);
}

function obWelcomeBackHtml(recent) {
  var day = function (iso) { try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch (_) { return ''; } };
  return '' +
    '<div id="ob-firstrun" class="ob-hero ob-hero-back">' +
      '<button class="ob-hero-x" onclick="obDismissFirstRun()" title="' + flMsg('ui.ob.hero.dismiss_title', null, 'Dismiss, you can reopen this from Help') + '" aria-label="' + flMsg('ui.ob.hero.dismiss_aria', null, 'Dismiss') + '">&times;</button>' +
      '<div class="ob-hero-title">' + flMsg('ui.ob.back.title', null, 'Welcome back') + '</div>' +
      '<div class="ob-hero-sub">' + flMsg('ui.ob.back.sub', null, 'Recent work') + '</div>' +
      '<div class="ob-hero-sec">' +
        recent.map(function (r) {
          return '<button class="ob-card ob-card-sec" onclick="navigate(\'' + r.route + '\', \'' + esc(r.id) + '\')">' +
            '<span class="ob-card-ico ob-card-ico-sec">→</span>' +
            '<span class="ob-card-h">' + esc(r.label) + '</span>' +
            '<span class="ob-card-d">' + esc(r.what.charAt(0).toUpperCase() + r.what.slice(1)) + ' · ' + esc(day(r.at)) + '</span>' +
          '</button>';
        }).join('') +
      '</div>' +
    '</div>';
}

// True when the Dashboard should show ONLY the welcome hero (a brand-new,
// empty workspace) — so the caller can skip the sea of zero stat cards and
// empty widgets that otherwise read as "empty and complicated".
function obFirstRunActive() { return _obDashboardHeroShows(); }


// ============================================================
// GUIDED FIRST FORMULA (Tier 2, 2026-09-15)
// ------------------------------------------------------------
// A checklist the user completes in the REAL app: ingredients → formula →
// batch → sample + test. Each step is marked done from the DATA (a record
// exists), never from clicks or DOM anchors, so daily UI changes can't break
// it. Deep links open the right page + modal. State in localStorage:
// '' (never started) | 'active' | 'done' | 'dismissed' | 'off' (opted out). Panel = fixed
// bottom-right card that follows the user across pages until finished.
// ============================================================
var OB_GUIDE_KEY = 'formlab_ob_guide';
// Start time: only records created AFTER it count, so the guide can be run
// again on a populated workspace (training a colleague) and each step still
// needs a genuinely new record.
var OB_GUIDE_SINCE_KEY = 'formlab_ob_guide_since';
function _obGuideState() { try { return localStorage.getItem(OB_GUIDE_KEY) || ''; } catch (_) { return ''; } }
function _obGuideSet(v) { try { if (v) localStorage.setItem(OB_GUIDE_KEY, v); else localStorage.removeItem(OB_GUIDE_KEY); } catch (_) {} }
function _obGuideSince() { try { return localStorage.getItem(OB_GUIDE_SINCE_KEY) || ''; } catch (_) { return ''; } }
function _obGuideSetSince(iso) { try { if (iso) localStorage.setItem(OB_GUIDE_SINCE_KEY, iso); else localStorage.removeItem(OB_GUIDE_SINCE_KEY); } catch (_) {} }

// PURE. Progress from a db snapshot. A formula counts once it has two or more
// material rows (one row is not a formulation). Returns the ids the deep links
// need so step N can open the modal pre-filled with what step N-1 made.
// `since` (ISO): only records created at/after it count (undated records are
// ignored when a since is set) — a restarted guide starts from zero.
function _obGuideProgress(d, since) {
  const live = (arr) => (Array.isArray(arr) ? arr : []).filter(r => r && !r._trashed && !r.deletedAt && (!since || (r.createdAt && String(r.createdAt) >= since)));
  const ings = live(d && d.ingredients), forms = live(d && d.formulations), batches = live(d && d.batches), samples = live(d && d.samples), tests = live(d && d.testResults);
  const rowsOf = (f) => (f.composition || []).filter(c => c && (c.ingredientId || c.formulationId)).length;
  const formWithRows = forms.find(f => rowsOf(f) >= 2) || null;
  const steps = [
    { key: 'ingredients', done: ings.length >= 1 },
    { key: 'formula', done: !!formWithRows },
    { key: 'batch', done: batches.length >= 1 },
    { key: 'test', done: tests.length >= 1 },
  ];
  const current = steps.findIndex(st => !st.done);
  return {
    steps, current: current < 0 ? null : current, doneCount: steps.filter(st => st.done).length, all: current < 0,
    ingredientCount: ings.length,
    formId: formWithRows ? formWithRows.id : (forms[0] ? forms[0].id : null),
    batchId: batches[0] ? batches[0].id : null,
    sampleId: samples[0] ? samples[0].id : null,
  };
}

// PURE. Copy + actions per step for a given progress snapshot. `actions` are
// [label, jsCall, primary?]; the caller inlines jsCall into onclick.
function _obGuideStepSpec(i, prog) {
  const goOpen = (view, call) => `obGuideGo('${view}', ${JSON.stringify(call)})`;
  switch (i) {
    case 0: return {
      title: flMsg('ui.ob.step.0.title', null, 'Add your first ingredients'),
      // The example library (curated raw materials, CAS / density / MW, a
      // duplicate check on import) replaced the three hard-coded starters, whose
      // "Water" sat beside the library's "Water (deionized)" as a near-duplicate.
      hint: flMsg('ui.ob.step.0.hint', null, 'Your library is empty. Pick common raw materials from the example library, with their data filled in (CAS and density, or nutrition and allergens for foods), or add your own.'),
      actions: [[flMsg('ui.ob.act.pick_examples', null, 'Pick from examples'), goOpen('ingredients', 'openIngredientExamplesPicker()'), true], [flMsg('ui.ob.act.add_own', null, '+ Add your own'), goOpen('ingredients', 'openIngredientModal()'), false]],
    };
    case 1: return {
      title: flMsg('ui.ob.step.1.title', null, 'Create a formula'),
      hint: flMsg('ui.ob.step.1.hint', null, 'Name it and add two or more ingredient rows with their amounts, or paste them from a spreadsheet.'),
      actions: [[flMsg('ui.ob.act.new_formula', null, '+ New formula'), goOpen('formulations', 'openFormulationModal()'), true], [flMsg('ui.ob.act.start_example', null, 'Start from an example'), goOpen('formulations', 'openFormulaExamplesPicker()'), false]],
    };
    case 2: return {
      title: flMsg('ui.ob.step.2.title', null, 'Make a batch'),
      hint: flMsg('ui.ob.step.2.hint_prefix', null, 'Pick a target size.') + ' TTLab' + ' ' + flMsg('ui.ob.step.2.hint_suffix', null, 'scales the recipe into a weigh-out per ingredient.'),
      actions: [[flMsg('ui.ob.act.new_batch', null, '+ New batch'), goOpen('batches', `openBatchModal(null, ${JSON.stringify(prog.formId || null)})`), true]],
    };
    case 3: return prog.sampleId ? {
      title: flMsg('ui.ob.step.3.title_test', null, 'Record a test result'),
      hint: flMsg('ui.ob.step.3.hint_test', null, 'Sample pulled. Record a measurement on it — pH, viscosity, anything you test.'),
      actions: [[flMsg('ui.ob.act.add_test_report', null, '+ Add test report'), goOpen('testing', `openTestModal(null, ${JSON.stringify(prog.sampleId)})`), true]],
    } : {
      title: flMsg('ui.ob.step.3.title_pull', null, 'Pull a sample and record a test'),
      hint: flMsg('ui.ob.step.3.hint_pull', null, 'A test result belongs to a sample taken from the batch. Pull one first, then add the report.'),
      actions: [[flMsg('ui.ob.act.pull_sample', null, '+ Pull sample'), goOpen('samples', `openSampleModal(null, ${JSON.stringify(prog.formId || null)}, ${JSON.stringify(prog.batchId || null)})`), true]],
    };
  }
  return null;
}
var _OB_GUIDE_TITLES = ['Add ingredients', 'Create a formula', 'Make a batch', 'Sample + test'];

// Render-only.
function obGuidePanelHtml(prog) {
  const esc_ = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const _m = (k, f, v) => (typeof flMsg === 'function' ? flMsg(k, v, f) : f);
  const steps = prog.steps.map((st, i) => {
    const cls = st.done ? 'done' : (i === prog.current ? 'cur' : 'todo');
    return `<li class="ob-guide-step ${cls}"><span class="ob-guide-dot">${st.done ? '✓' : i + 1}</span><span>${esc_(_m('ui.ob.guide_title.' + i, _OB_GUIDE_TITLES[i]))}</span></li>`;
  }).join('');
  let body;
  if (prog.all) {
    body = `<div class="ob-guide-cur"><div class="ob-guide-title">${_m('ui.ob.guide.done_title', 'That is the core loop 🎉')}</div><div class="ob-guide-hint">${_m('ui.ob.guide.done_hint', 'Ingredients → formula → batch → sample → test. From here: compare results, watch stability, or run a DOE. Run the guide again any time from Help &amp; tips (sidebar, System).')}</div>${prog.anon ? `<div class="ob-guide-keep">${_m('ui.ob.guide.anon_note', 'This work lives only in this browser. A free account saves your spot, with no card, and your work stays on this device.')}</div>` : ''}<div class="ob-guide-acts">${prog.anon ? `<button class="btn btn-primary btn-sm" onclick="obGuideKeepWork()">Create a free account</button><button class="btn btn-secondary btn-sm" onclick="obGuideGo('test-analytics', '')">Open Test Analytics</button>` : `<button class="btn btn-primary btn-sm" onclick="obGuideGo('test-analytics', '')">Open Test Analytics</button>`}<button class="btn btn-secondary btn-sm" onclick="obGuideFinish()">Done</button></div></div>`;
  } else {
    const spec = _obGuideStepSpec(prog.current, prog);
    body = `<div class="ob-guide-cur"><div class="ob-guide-title">${esc_(spec.title)}</div><div class="ob-guide-hint">${esc_(spec.hint)}</div><div class="ob-guide-acts">${spec.actions.map(([lbl, js, primary]) => `<button class="btn ${primary ? 'btn-primary' : 'btn-secondary'} btn-sm" onclick="${esc_(js)}">${esc_(lbl)}</button>`).join('')}</div></div>`;
  }
  return `<div class="ob-guide-h"><span class="ob-guide-name">${_m('ui.ob.guide.header', 'Build your first formula')}</span><span class="ob-guide-next">${prog.all ? _m('ui.ob.guide.all_done', 'All done') : _m('ui.ob.guide.next', 'Next: ' + esc_(_obGuideStepSpec(prog.current, prog).title), { title: esc_(_obGuideStepSpec(prog.current, prog).title) })}</span><span class="ob-guide-n">${_m('ui.ob.guide.count', `${prog.doneCount} of ${prog.steps.length}`, { done: prog.doneCount, total: prog.steps.length })}</span><button type="button" class="ob-guide-fold" aria-label="${_m('ui.ob.guide.fold_aria', 'Show or hide the steps')}" aria-expanded="true"><span class="fl-tri fl-tri-down" aria-hidden="true"></span></button><button class="ob-guide-x" onclick="obGuideDismiss()" title="${_m('ui.ob.guide.skip_title', 'Skip for now')}" aria-label="${_m('ui.ob.guide.skip_aria', 'Skip the guide')}">&times;</button></div><ol class="ob-guide-steps">${steps}</ol>${body}`;
}

// Finale: "Create a free account" opens the same email capture the account
// nudge uses, tagged so the admin funnel can tell where sign-ups came from.
function obGuideKeepWork() {
  try { if (window.flTrack) window.flTrack('nudge_shown', { nudge: 'guide_finale' }); } catch (_) {}
  try { if (typeof _acctSignupSource !== 'undefined') _acctSignupSource = 'guide_finale'; } catch (_) {}
  if (typeof _acctCaptureBanner === 'function') {
    _acctCaptureBanner(flMsg('ui.ob.guide.keep_title', null, 'Keep your first formula'), flMsg('ui.ob.guide.keep_desc', null, 'Get a sign-in link by email: no card, and your work stays on this device.'));
    requestAnimationFrame(() => { try { document.getElementById('acct-nudge-email')?.focus(); } catch (_) {} });
  }
}

// ---- runtime (browser only) ----
function obGuideMount() {
  if (typeof document === 'undefined') return;
  if (typeof window !== 'undefined' && window.__flTour) return;   // no tracker in the Tour
  const active = _obGuideState() === 'active';
  let el = document.getElementById('ob-guide');
  if (!active) { if (el) el.remove(); return; }
  // Away while a section is open for editing, back on Save or Cancel: card or bar, it sat on the ingredient page's
  // Save (dogfood 20 Dec, round 12).
  if ([...document.querySelectorAll('#content button')].some(b => b.offsetParent && /^Save\b/.test(b.textContent.trim()))) { if (el) el.remove(); _obGuideHooks(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'ob-guide'; el.className = 'ob-guide'; el.setAttribute('role', 'complementary'); el.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.onboarding.js.text.52fc4ff52f", { defaultValue: "Guided first formula" }) : ('Guided first formula'))); document.body.appendChild(el); }
  const prog = _obGuideProgress(typeof db !== 'undefined' ? db : {}, _obGuideSince());
  // No account on this browser yet: the finale asks to keep the work (dogfood
  // 11 Dec: the guide ended at the peak moment with nothing to save it).
  prog.anon = typeof _acctHasAccount === 'function' && !_acctHasAccount();
  const html = obGuidePanelHtml(prog);
  if (el.innerHTML !== html) el.innerHTML = html;
  // On the analysis pages the card folds to its header bar (click it to open): the steps aren't done there, and it sat
  // on the Designer's "Pro found a recipe" card (dogfood 17 Dec, round 8). Opened by hand, it stays open on that page.
  const _view = typeof currentView !== 'undefined' ? currentView : '';
  // Over the formula Compare table too, which shares the Formulas page.
  // On a phone it folds on any page but the Dashboard: open, it hid a third of the weigh-out (dogfood 20 Dec, round 13).
  // The bar names the next step, and either way the header folds or opens it by hand on that page.
  const _phone = typeof matchMedia === 'function' && matchMedia('(max-width: 768px)').matches && _view !== 'dashboard' && !prog.all;
  const _auto = _OB_GUIDE_FOLD_VIEWS.test(String(_view || '')) || !!document.getElementById('compare-tbl') || _phone;
  const _fold = (_auto && _obGuideOpenOn !== _view) || _obGuideShutOn === _view;
  el.classList.toggle('ob-guide-folded', _fold);
  const h = el.querySelector('.ob-guide-h');
  if (h) {
    h.onclick = (e) => {
      if (e.target && e.target.closest && e.target.closest('.ob-guide-x')) return;
      const folded = el.classList.contains('ob-guide-folded');
      _obGuideOpenOn = folded ? _view : ''; _obGuideShutOn = folded ? '' : _view;
      obGuideMount();
    };
    const fb = h.querySelector('.ob-guide-fold');
    if (fb) { fb.setAttribute('aria-expanded', String(!_fold)); fb.title = _fold ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.onboarding.attr.title.53fb24d76f", { defaultValue: "Show the steps" }) : ('Show the steps')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.onboarding.attr.title.8baa7e9179", { defaultValue: "Hide the steps" }) : ('Hide the steps')); const tri = fb.querySelector('.fl-tri'); if (tri) tri.className = 'fl-tri ' + (_fold ? 'fl-tri-up' : 'fl-tri-down'); }
  }
  // Toasts stack above the card (styles.css) by its height.
  try { document.documentElement.style.setProperty('--ob-guide-h', el.offsetHeight + 'px'); } catch (_) {}
  _obGuideHooks();
}
var _OB_GUIDE_FOLD_VIEWS = /^(doe-matrix|stability|test-compare|find-results|test-analytics)$/;
var _obGuideOpenOn = '';
var _obGuideShutOn = '';   // the page it was folded on by hand
var _obGuideRefreshT = null;
function _obGuideRefreshSoon() { if (_obGuideRefreshT) return; _obGuideRefreshT = setTimeout(() => { _obGuideRefreshT = null; obGuideMount(); }, 250); }
var _obGuideHooked = false;
function _obGuideHooks() {
  if (_obGuideHooked || typeof document === 'undefined') return;
  _obGuideHooked = true;
  // A click may open or close an edit, which repaints inside the page.
  try { document.addEventListener('click', _obGuideRefreshSoon); } catch (_) {}
  // Any save may complete a step; any page render may need the panel back.
  try { if (typeof saveDB === 'function' && !saveDB._obGuideWrapped) { const orig = saveDB; const wrapped = function () { const r = orig.apply(this, arguments); _obGuideRefreshSoon(); return r; }; wrapped._obGuideWrapped = true; saveDB = wrapped; } } catch (_) {}
  try { const content = document.getElementById('content'); if (content && typeof MutationObserver !== 'undefined') new MutationObserver(_obGuideRefreshSoon).observe(content, { childList: true }); } catch (_) {}
}
function obGuideStart() {
  // In the Tour the checklist never mounts (obGuideMount returns early), so a
  // "guided first formula" click there (Help & tips, the welcome card) used to
  // record onboarding_guide_start with tour:true and then show nothing. The
  // Tour's own Core loop chapter is the same idea, so open that instead, and
  // record nothing here: the chapter has its own events (12c).
  if (typeof window !== 'undefined' && window.__flTour) {
    if (typeof flTourStart === 'function') { try { if (typeof closeModal === 'function') closeModal(); } catch (_) {} flTourStart('core', 0); }
    return;
  }
  _obGuideSet('active');
  if (!_obGuideSince()) _obGuideSetSince(new Date().toISOString());
  // The guide owns the user's attention while it runs: drop the bottom
  // data-safety banner (backupCheck skips it while the guide is active and
  // shows it once the guide finishes or is skipped — deferred, not lost).
  try { const b = document.getElementById('formlab-backup-banner'); if (b) b.remove(); } catch (_) {}
  obGuideMount();
  const el = document.getElementById('ob-guide'); if (el) { el.classList.add('ob-guide-pop'); setTimeout(() => el.classList.remove('ob-guide-pop'), 900); }
  if (typeof flTrack === 'function') { try { flTrack('onboarding_guide_start'); } catch (_) {} }
}
function obGuideDismiss() { _obGuideSet('dismissed'); obGuideMount(); if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.onboarding.message.toast.9ee9f66f05", { defaultValue: "Guide hidden. Resume it from the Dashboard (Needs attention) or Help & tips." }) : ('Guide hidden. Resume it from the Dashboard (Needs attention) or Help & tips.'))); if (typeof navigate === 'function' && typeof currentView !== 'undefined' && currentView === 'dashboard') { try { navigate('dashboard'); } catch (_) {} } }
// Resume a skipped guide (same start time, progress kept).
function obGuideResume() { obGuideStart(); }
// Run it again from zero: new start time, so existing records don't count.
function obGuideRestart() {
  if (typeof window !== 'undefined' && window.__flTour) return obGuideStart();   // Tour: Core loop, no 'restarted' toast
  _obGuideSetSince(new Date().toISOString());
  obGuideStart();
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.onboarding.message.toast.65550e58d1", { defaultValue: "Guide restarted. It counts only what you create from now on." }) : ('Guide restarted. It counts only what you create from now on.')));
}
// Dashboard "Needs attention" row while the guide is active or skipped and not
// finished — the one place a new user always looks, so the guide stays one
// click away without knowing Help & tips exists.
function obGuideAttentionSignal() {
  if (typeof window !== 'undefined' && window.__flTour) return null;
  const st = _obGuideState();
  if (st !== 'active' && st !== 'dismissed') return null;
  const prog = _obGuideProgress(typeof db !== 'undefined' ? db : {}, _obGuideSince());
  if (prog.all) return null;
  const left = prog.steps.length - prog.doneCount;
  // suggest: shown at the default "Important" level (33x). As plain info it sat
  // behind "N more kinds of alert", and it is how a closed guide is resumed.
  return { key: 'guide', severity: 'info', suggest: true, noMore: true, count: left, label: left === 1 ? flMsg('ui.ob.guide.left', { count: left }, `${left} step left in your guided first formula`) : flMsg('ui.ob.guide.left_plural', { count: left }, `${left} steps left in your guided first formula`), route: 'dashboard', js: 'obGuideResume()',
    items: [{ label: st === 'active' ? flMsg('ui.ob.guide.show_guide', null, 'Show the guide') : flMsg('ui.ob.guide.resume_guide', null, 'Resume the guide'), js: 'obGuideResume()' }, { label: flMsg('ui.ob.guide.start_over', null, 'Start over'), js: 'obGuideRestart()' },
            { label: flMsg('ui.ob.guide.dont_show', null, "Don't show again"), js: 'obGuideTurnOff()', tip: flMsg('ui.ob.guide.dont_show_tip', null, 'Remove this reminder. Run the guide again any time from Help & tips.') }] };
}
// Opt out for good: state 'off' drops the Needs Attention row and the panel.
// Help & tips → "Run the guided first formula" still restarts it.
function obGuideTurnOff() {
  _obGuideSet('off'); obGuideMount();
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.onboarding.message.toast.6557b88c24", { defaultValue: "Guided first formula turned off. Run it again any time from Help & tips." }) : ('Guided first formula turned off. Run it again any time from Help & tips.')));
  if (typeof navigate === 'function' && typeof currentView !== 'undefined' && currentView === 'dashboard') { try { navigate('dashboard'); } catch (_) {} }
}
function obGuideFinish() { _obGuideSet('done'); _obGuideSetSince(''); obGuideMount(); if (typeof flTrack === 'function') { try { flTrack('onboarding_guide_done'); } catch (_) {} } if (typeof _fbMaybeAskAfterWin === 'function') _fbMaybeAskAfterWin(3000); }   // the loop just closed: the moment the "how's it going?" question is about (33x); other notices follow on the heartbeat
function obGuideReset() { _obGuideSet(''); obGuideMount(); }
// Deep link: go to the page, then open the modal once it has rendered.
function obGuideGo(view, call) {
  if (typeof navigate === 'function') navigate(view);
  if (!call) return;
  // The guide's own calls, built in obGuide above (never from data): a name and JSON arguments. No engine compile, so the CSP needs no eval.
  const m = /^([A-Za-z_$][\w$]*)\((.*)\)$/.exec(call);
  if (!m || typeof window[m[1]] !== 'function') return;
  setTimeout(() => { try { window[m[1]](...JSON.parse('[' + m[2] + ']')); } catch (e) { console.warn('[guide]', e); } }, 80);
}
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('DOMContentLoaded', () => { if (_obGuideState() === 'active') setTimeout(obGuideMount, 400); });
}
