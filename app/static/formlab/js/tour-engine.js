var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// FORMLAB TOUR — step engine (/tour only)
// ------------------------------------------------------------
// Runs the chapters in js/tour-steps.js over the REAL app UI:
//   • the screen is dimmed except a cut-out around the one thing to use,
//   • a dialog sits beside it and flips to stay on screen,
//   • every other click, key and scroll is blocked; the system scrolls for you,
//   • Next (fills in a preset so later steps still work), Back, Skip section and
//     Exit tour are always there.
// Steps advance from DATA where they can ("a project now exists"), so small UI
// changes don't strand a visitor. Progress lives in the Tour's walled storage,
// so a reload resumes. scripts/check-tour-anchors.js fails CI if a step's
// anchor disappears from the source.
// Plan: docs/WELCOME_POPUP_PLAN.md → "TTLab Tour".
// ============================================================

const TE_STATE_KEY = 'formlab_tour_state';
const TE_COLLECTIONS = ['projects', 'ingredients', 'formulations', 'batches', 'samples', 'testResults'];
const TE_BLOCK_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend'];

// ---- pure ---------------------------------------------------------------------

// Where the dialog goes, given the target's rect, the dialog size and the
// viewport. Below, then above, then right, then left, then the bottom-right
// corner; always clamped inside a margin. No rect = centred.
function _tePlacePop(rect, pop, vw, vh, gap) {
  const g = gap == null ? 14 : gap, m = 12;
  if (!rect) return { left: Math.round((vw - pop.w) / 2), top: Math.round((vh - pop.h) / 2), side: 'center' };
  const clampX = x => Math.round(Math.max(m, Math.min(vw - pop.w - m, x)));
  const clampY = y => Math.round(Math.max(m, Math.min(vh - pop.h - m, y)));
  const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
  if (vh - rect.bottom >= pop.h + g + m) return { left: clampX(cx - pop.w / 2), top: Math.round(rect.bottom + g), side: 'below' };
  if (rect.top >= pop.h + g + m) return { left: clampX(cx - pop.w / 2), top: Math.round(rect.top - g - pop.h), side: 'above' };
  if (vw - rect.right >= pop.w + g + m) return { left: Math.round(rect.right + g), top: clampY(cy - pop.h / 2), side: 'right' };
  if (rect.left >= pop.w + g + m) return { left: Math.round(rect.left - g - pop.w), top: clampY(cy - pop.h / 2), side: 'left' };
  return { left: clampX(vw - pop.w - m), top: clampY(vh - pop.h - m), side: 'corner' };
}

function _teChapters() { return (typeof TOUR_CHAPTERS !== 'undefined' && Array.isArray(TOUR_CHAPTERS)) ? TOUR_CHAPTERS : []; }
function _teChapter(id) { return _teChapters().find(c => c.id === id) || null; }
function _teStepIndex(ch, stepId) { return ch ? ch.steps.findIndex(s => s.id === stepId) : -1; }
// The next chapter still to do, after this one and wrapping round (build 34w):
// it used to be simply the next in the list, so "Next" could restart a finished
// chapter, and the last chapter offered nothing while earlier ones were undone.
function _teNextChapter(id) {
  const cs = _teChapters(); const i = cs.findIndex(c => c.id === id); if (i < 0) return null;
  const done = _teState().done || {};
  for (let k = 1; k < cs.length; k++) { const c = cs[(i + k) % cs.length]; if (!_teGroupDone(c, done) && !(c.group && c.group === cs[i].group)) return c; }
  return null;
}
// A chapter group ("Your chemistry", 16 Dec) is one menu row with a button per path: any one
// path done counts the row as done, for the menu, Next, and the whole-tour finale.
function _teGroupDone(c, done) {
  if (!c) return false;
  if (!c.group) return !!done[c.id];
  return _teChapters().some(x => x.group === c.group && done[x.id]);
}

// ---- state (walled localStorage) ---------------------------------------------
function _teLoad() {
  try { const s = JSON.parse(localStorage.getItem(TE_STATE_KEY) || 'null'); if (s && typeof s === 'object') return s; } catch (_) {}
  return null;
}
// One live object for the session. A step mutates `ctx` while it runs (the save
// steps record the id they just created) and _teAdvance saves the state after,
// so every reader has to get the same object back. Rebuilding it from storage
// on each call dropped every ctx write, and the presets downstream — the ensure
// helpers, Skip section — then rebuilt records that already existed.
let _teCache = null;
function _teState() {
  if (_teCache) return _teCache;
  const s = _teLoad() || {};
  _teCache = { chapter: s.chapter || null, index: +s.index || 0, active: !!s.active, done: s.done || {}, ctx: s.ctx || {}, seen: !!s.seen,
    progress: (s.progress && typeof s.progress === 'object') ? s.progress : {} };
  return _teCache;
}
// progress: chapter id -> the step it was left on, for EVERY chapter (build
// 34v). Only the current chapter's place used to be kept, so starting another
// chapter dropped the first one's "Continue" back to step 1. Recorded on every
// save; a finished (or not yet started) chapter has no entry.
function _teSave(s) {
  if (s) {
    _teCache = s;
    if (!s.progress || typeof s.progress !== 'object') s.progress = {};
    const ch = s.chapter ? _teChapter(s.chapter) : null;
    if (ch) {
      if (s.index > 0 && s.index < ch.steps.length) s.progress[ch.id] = s.index;
      else delete s.progress[ch.id];
    }
  }
  try { localStorage.setItem(TE_STATE_KEY, JSON.stringify(s)); } catch (_) {}
  if (typeof _tourTierSync === 'function') _tourTierSync();   // Pro follows s.active (35a)
}

// ---- runtime ----------------------------------------------------------------------
const _te = { token: 0, el: null, step: null, blocking: false, raf: 0, poll: 0, snap: null, entered: null, lastSpot: '', lastPop: '', clickOff: null };

function _teTrack(name, props) { try { if (typeof flTrack === 'function') flTrack(name, props); } catch (_) {} }
// Every arrival at /tour is counted once per visit, with where it came from:
// the app's own ?from= (flOpenTour), else UTM tags (a localhost:60000 link), else
// the referring site, else direct. tour_opened is allow-listed (0099). It used
// to fire only from inside the app, so marketing traffic was invisible (34y).
function _teTrackLanding() {
  try { if (sessionStorage.getItem('fl_tour_landed')) return; sessionStorage.setItem('fl_tour_landed', '1'); } catch (_) {}
  let p; try { p = new URLSearchParams(location.search); } catch (_) { p = new URLSearchParams(''); }
  let from = p.get('from') || '';
  if (!from && p.get('utm_source')) from = p.get('utm_source') + (p.get('utm_medium') ? ':' + p.get('utm_medium') : '');
  if (!from) {
    try { const h = document.referrer ? new URL(document.referrer).hostname : ''; from = (h && h !== location.hostname) ? 'ref:' + h : 'direct'; }
    catch (_) { from = 'direct'; }
  }
  _teTrack('tour_opened', { from: from.slice(0, 80), chapter: (p.get('chapter') || '').slice(0, 20) });
}
// ONE tour_step per visit (2026-09-29 events audit): the first FORWARD move
// (Next, Done or Skip; Back never counts). That is all the admin's Tour -> App
// card reads for "Took a step": distinct sessions with a non-Back step. The
// per-step stream it replaced fired on every click and answered nothing the
// funnel card doesn't. Same per-visit flag style as _teTrackLanding.
function _teTrackStep(props) {
  if (!props || props.how === 'back') return;
  try { if (sessionStorage.getItem('fl_tour_stepped')) return; sessionStorage.setItem('fl_tour_stepped', '1'); } catch (_) {}
  _teTrack('tour_step', props);
}
function _teDeepLinkChapter() {
  try { const id = new URLSearchParams(location.search).get('chapter'); return id ? _teChapter(id) : null; } catch (_) { return null; }
}
function _teStripParams(keys) {
  try {
    const u = new URL(location.href); keys.forEach(k => u.searchParams.delete(k));
    history.replaceState(history.state, '', u.pathname + (u.search || '') + u.hash);
  } catch (_) {}
}
// "Open my TTLab" carries the visitor on: utm_source=tour, plus the session
// id the app stitches journeys with (?ms=). The Tour's storage is walled off,
// so without this the app saw a brand-new, unattributed visitor (34y). A
// localhost:60000 visitor keeps THEIR marketing id; anyone else hands over the
// Tour session's own id.
function _teOpenAppHref(from) {
  let ms = '';
  try { ms = localStorage.getItem('fv_mkt_sid') || localStorage.getItem('fv_sid') || ''; } catch (_) {}
  const q = new URLSearchParams({ utm_source: 'tour', utm_medium: String(from || 'tour') });
  if (ms) q.set('ms', ms.slice(0, 64));
  return '/?' + q.toString();
}
// Leaving the Tour for the real app is the step the Tour exists for, and it went
// uncounted. Rides the allow-listed tour_exit event (step 'open_app'), so no
// events-policy migration is needed (build 34x).
function _teTrackOpenApp(from) {
  const s = _teState();
  _teTrack('tour_exit', { chapter: s.chapter || '', step: 'open_app', from: String(from || ''), done: Object.keys(s.done || {}).length });
}

// Helpers the step scripts use. Everything that touches the page goes through here.
const teH = {
  q: (sel) => { try { return document.querySelector(sel); } catch (_) { return null; } },
  wait: (ms) => new Promise(r => setTimeout(r, ms)),
  view: () => (typeof currentView !== 'undefined' ? currentView : ''),
  today: () => flTodayIso(),
  modalOpen: () => !!document.getElementById('modal-backdrop'),
  closeModal: () => { try { if (typeof closeModal === 'function') closeModal(); } catch (_) {} },
  val: (sel) => { const el = teH.q(sel); return el ? String(el.value || '').trim() : ''; },
  setVal(sel, v) {
    const el = teH.q(sel); if (!el) return false;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  },
  click(sel) { const el = teH.q(sel); if (el) el.click(); return !!el; },
  // The first record in `coll` that did not exist when this step started.
  created(coll) {
    const before = _te.snap && _te.snap[coll];
    if (!before) return null;
    const list = coll === 'workflows' ? (typeof wfList === 'function' ? wfList() : []) : ((typeof db !== 'undefined' && db && db[coll]) || []);
    return list.find(r => r && r.id && !before.has(r.id)) || null;
  },
  go(view, param) { try { if (typeof navigate === 'function') navigate(view, param); } catch (e) { console.warn('[tour] navigate', e); } },
};

function _teSnapshot() {
  const out = {};
  TE_COLLECTIONS.forEach(c => { out[c] = new Set(((typeof db !== 'undefined' && db && db[c]) || []).map(r => r && r.id)); });
  out.workflows = new Set((typeof wfList === 'function' ? wfList() : []).map(w => w.id));
  return out;
}

function _teResolve(v, ctx) { return typeof v === 'function' ? v(ctx, teH) : v; }

// Does this step live inside the frame that is open right now? Used by Back, so
// it only closes a modal the step it is returning to does not belong to.
function _teStepInFrame(step, ctx) {
  if (!step) return false;
  if (typeof step.before === 'function') return true;   // it sets its own frame up
  const sel = _teResolve(step.target, ctx);
  const el = sel ? teH.q(sel) : null;
  const modal = document.getElementById('modal-backdrop');
  return !!(el && modal && modal.contains(el));
}

// Start (or jump within) a chapter.
function flTourStart(chapterId, index) {
  if (!flIsTour()) return;
  const ch = _teChapter(chapterId); if (!ch) return;
  const s = _teState();
  s.chapter = ch.id; s.index = Math.max(0, +index || 0); s.active = true; s.seen = true;
  _teSave(s);
  _teMenuClose();
  _teRun();
}

async function _teLeaveChapter() {
  const prev = _te.entered ? _teChapter(_te.entered) : null;
  _te.entered = null;
  if (prev && prev.leave) { try { await prev.leave(_teState().ctx, teH); } catch (e) { console.warn('[tour] leave', e); } }
}

async function _teRun() {
  const s = _teState();
  if (!s.active) { _teTeardown(); return; }
  const ch = _teChapter(s.chapter);
  if (!ch) { _teTeardown(); return; }
  const token = ++_te.token;
  _teDisarm();
  _teMountShell();
  _te.blocking = true;

  if (_te.entered !== ch.id) {
    await _teLeaveChapter();
    // A form the last chapter opened (Core loop's New Project, say) must not
    // follow the visitor into the next one, where it sat behind every step (34w).
    if (teH.modalOpen()) teH.closeModal();
    try { if (typeof _closeConfirmAction === 'function') _closeConfirmAction(); } catch (_) {}
    if (ch.enter) { try { await ch.enter(s.ctx, teH); } catch (e) { console.warn('[tour] enter', e); } }
    _te.entered = ch.id;
  }
  if (token !== _te.token) return;
  if (s.index >= ch.steps.length) { _teChapterDone(ch); return; }

  const step = ch.steps[s.index];
  _te.step = step; _te.el = null; _te.refused = null; _te.bodyAtStart = null; _te.away = false; _te.goneSince = 0;
  _teSpot(null);
  _teRenderPop(ch, step, s, 'loading');
  try {
    const r = _teResolve(step.route, s.ctx);
    if (r) { const [view, param] = Array.isArray(r) ? r : [r]; if (teH.view() !== view || param) teH.go(view, param); }
    if (step.before) await step.before(s.ctx, teH);
  } catch (e) { console.warn('[tour] before', e); }
  if (token !== _te.token) return;

  _te.snap = _teSnapshot();
  const sel = _teResolve(step.target, s.ctx);
  _tePhoneSidebar(sel);
  let el = null;
  if (sel) {
    const t0 = Date.now();
    // On screen, not merely in the DOM. A field inside a collapsed section is
    // present but measures 0x0, and spotlighting it drew a ring around nothing
    // — the step looked like the field was missing. Keep waiting instead, and
    // fall through to "didn't load" if it never appears.
    while (!el && Date.now() - t0 < 5000) {
      const found = teH.q(sel);
      const r = found && found.getBoundingClientRect();
      if (r && (r.width || r.height)) el = found;
      else await teH.wait(100);
      if (token !== _te.token) return;
    }
    if (!el) { _teRenderPop(ch, step, s, 'missing'); return; }
    try { el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }); } catch (_) {}
    // No auto-focus. Spotlighting a field shouldn't steal the caret out from
    // under the visitor (on a phone it also throws the keyboard up). A step
    // that really wants it can ask with focus: true.
    if (step.focus === true) setTimeout(() => { try { el.focus({ preventScroll: true }); } catch (_) {} }, 380);
  }
  _te.bodyAtStart = new Map([...document.body.children].map(n => [n, _teShown(n)]));   // what was up already is the step's own (35g)
  _te.viewAtStart = (typeof currentView !== 'undefined') ? currentView : null;   // where this stop is, for "Back to this stop" (35h)
  _te.paramsAtStart = (typeof _currentParams !== 'undefined') ? _currentParams : null;
  _te.el = el;
  _teRenderPop(ch, step, s, 'ready');
  _teLoop();
  // A 'wait' step whose target was clicked but whose data never arrived: the app
  // refused (a required field, "at least one measurement row…"). Point the
  // visitor at the form instead of leaving them clicking a dead Save (34l).
  if (step.mode === 'wait' && el) {
    const onTry = (e) => {
      if (!_te.el || !(_te.el === e.target || _te.el.contains(e.target))) return;
      // Same form, same title, still there: refused. A save that moved on to a
      // follow-up dialog (batch → "Confirm stock consumption") is not.
      const f0 = document.querySelector('#modal-backdrop .modal');
      const t0 = (f0 && f0.querySelector('h2,h3')) ? f0.querySelector('h2,h3').textContent : '';
      setTimeout(() => {
        if (token !== _te.token) return;
        const frame = document.querySelector('#modal-backdrop .modal');
        const t1 = (frame && frame.querySelector('h2,h3')) ? frame.querySelector('h2,h3').textContent : '';
        if (!frame || frame !== f0 || t1 !== t0 || _teConfirmEl()) return;   // saved, moved on, or the app is asking
        _te.refused = frame;
        const hint = document.querySelector('#ft-pop .ftp-hint');
        if (hint) hint.textContent = flMsg('ui.tour.needs_fix', null, "TTLab needs something first: fix what the form points out, then click Save again.");
      }, 700);
    };
    window.addEventListener('click', onTry, true);
    const prevOff = _te.clickOff;
    _te.clickOff = () => { window.removeEventListener('click', onTry, true); if (prevOff) prevOff(); };
  }
  if (step.mode === 'click' && el) {
    const onClick = (e) => {
      if (!_te.el || !(_te.el === e.target || _te.el.contains(e.target))) return;
      if (step.until) return;   // the data decides
      setTimeout(() => { if (token === _te.token) _teAdvance('done'); }, 60);
    };
    // On window, not document: the nav loader (js/router.js) listens for sidebar
    // clicks at document capture and calls stopImmediatePropagation() so it can
    // defer the render. It is wired at load, so a later document listener here
    // would never see a nav click. Window capture runs one node earlier.
    window.addEventListener('click', onClick, true);
    _te.clickOff = () => window.removeEventListener('click', onClick, true);
  }
  // A 'next' step has nothing to poll for — Next is always live and checks the
  // step itself when pressed. Only click/wait steps advance on the data.
  if (step.until && step.mode !== 'next') {
    _te.poll = setInterval(() => {
      if (token !== _te.token) return;
      let ok = false;
      try { ok = !!step.until(s.ctx, teH); } catch (_) {}
      if (ok) _teAdvance('done');
    }, 300);
  }
}

function _teDisarm() {
  if (_te.poll) { clearInterval(_te.poll); _te.poll = 0; }
  if (_te.clickOff) { _te.clickOff(); _te.clickOff = null; }
}

function _teAdvance(how, jumpTo) {
  const s = _teState();
  const ch = _teChapter(s.chapter);
  const step = ch && ch.steps[s.index];
  _teCloseLayers();   // before _teDisarm/_teRun change the step they belong to
  _teDisarm();
  if (step) {
    if (how === 'done' && step.after) { try { step.after(s.ctx, teH); } catch (e) { console.warn('[tour] after', e); } }
    _teTrackStep({ chapter: ch.id, step: step.id, how });
  }
  if (jumpTo != null && ch) { const i = _teStepIndex(ch, jumpTo); s.index = i >= 0 ? i : s.index + 1; }
  else s.index += 1;
  _teSave(s);
  _teRun();
}

// Next: move on if the step is done, otherwise run its preset first so the
// visitor can watch instead of doing it. A choice step waits for a choice.
function flTourNext() {
  const s = _teState(); const ch = _teChapter(s.chapter); const step = ch && ch.steps[s.index];
  if (!step || step.choices) return;
  let done = true;
  if (step.until && !step.optional) { try { done = !!step.until(s.ctx, teH); } catch (_) { done = false; } }
  else if (step.mode === 'click' || step.mode === 'wait') done = false;
  if (!done) { flTourSkipStep(); return; }
  _teAdvance('done');
}

// Back: one step, within the chapter. Records the visitor made stay made.
function flTourBack() {
  const s = _teState(); const ch = _teChapter(s.chapter);
  if (!ch || s.index <= 0) return;
  _teCloseLayers();
  _teDisarm();
  // Close a frame the step being left had open, so Back doesn't spotlight a
  // button sitting behind a modal — but keep it when the step we are going back
  // TO lives inside that same frame. Closing it there (the deep-dive fields)
  // took the step's own form away with it.
  try { if (teH.modalOpen() && !_teStepInFrame(ch.steps[s.index - 1], s.ctx)) teH.closeModal(); } catch (_) {}
  s.index -= 1; _teSave(s);
  _teTrackStep({ chapter: ch.id, step: (ch.steps[s.index] || {}).id || '', how: 'back' });
  _teRun();
}

function flTourChoose(i) {
  const s = _teState(); const ch = _teChapter(s.chapter); const step = ch && ch.steps[s.index];
  const c = step && step.choices && step.choices[i]; if (!c) return;
  if (c.chapter) { _teTrackStep({ chapter: ch.id, step: step.id, how: 'done' }); _teDisarm(); flTourStart(c.chapter, 0); return; }
  _teAdvance('done', c.step || null);
}

// Skip step: run the step's preset, then move on. Blocking is off while the
// preset clicks and types, so its own synthetic events get through.
async function flTourSkipStep() {
  const s = _teState(); const ch = _teChapter(s.chapter); const step = ch && ch.steps[s.index];
  if (!step) return;
  const token = ++_te.token;
  _teDisarm();
  _te.blocking = false;
  try { if (step.autofill) await step.autofill(s.ctx, teH); } catch (e) { console.warn('[tour] autofill', e); }
  _teSave(s);   // keep what the preset made, even if the visitor has moved on
  if (token !== _te.token) return;
  await teH.wait(150);
  _teTrackStep({ chapter: ch.id, step: step.id, how: 'skipped' });
  s.index += 1; _teSave(s);
  _teRun();
}

async function flTourSkipSection() {
  const s = _teState(); const ch = _teChapter(s.chapter); if (!ch) return;
  const step = ch.steps[s.index];
  ++_te.token;
  _teDisarm();
  _te.blocking = false;
  try { if (ch.skipSection) await ch.skipSection(s.ctx, teH); } catch (e) { console.warn('[tour] skip section', e); }
  teH.closeModal();
  _teTrackStep({ chapter: ch.id, step: step ? step.id : 'end', how: 'skipped' });
  s.index = ch.steps.length; _teSave(s);
  _teRun();
}

function flTourExit() {
  const s = _teState();
  const ch = _teChapter(s.chapter);
  const step = ch && ch.steps[s.index];
  // No generic tour_exit (events audit): only the "Open my TTLab" exit is
  // recorded, which is the one the Tour -> App funnel uses.
  s.active = false; _teSave(s);
  ++_te.token;
  _teLeaveChapter();
  _teTeardown();
  // Paused is a place, not a dead end: the chapter menu takes the screen over a
  // blurred app. No "Explore on my own" button (Dan, 21 Oct); Esc still closes it.
  flTourMenu();
}

function _teChapterDone(ch) {
  const s = _teState();
  if (!s.done[ch.id]) { s.done[ch.id] = true; _teSave(s); _teTrack('tour_chapter_done', { chapter: ch.id }); }
  const next = _teNextChapter(ch.id);
  _teSpot(null);
  _te.el = null;
  _te.step = { id: '__done' };
  const pop = document.getElementById('ft-pop'); if (!pop) return;
  const allDone = _teChapters().every(c => _teGroupDone(c, s.done));
  pop.className = 'ftp-center';
  pop.innerHTML =
    // The finale is the whole tour's, not the chapter that happened to be last (34x).
    `<div class="ftp-meta">${allDone ? flMsg('ui.tour.complete_meta', null, "TTLab Tour · complete") : esc(ch.title) + flMsg('ui.tour.chapter_done_meta', null, " · done")}</div>` +
    `<div class="ftp-title" id="ft-pop-t">${allDone ? flMsg('ui.tour.whole_tour_title', null, "That’s the whole tour") : flMsg('ui.tour.chapter_done_title', null, "Chapter done")}</div>` +
    `<div class="ftp-body">${allDone
      ? flMsg('ui.tour.finale_body', null, "You’ve seen the loop, the analysis tools, workflows, the assistant and workspaces. Your own TTLab opens empty and free, with no account needed. Want sample data there too? Load a demo from <strong>Settings → Data</strong>.")
      : esc(ch.doneText || flMsg('ui.tour.nice_work', null, "Nice work."))}</div>` +
    `<div class="ftp-acts">` +
      (next && !allDone ? (() => { const at = +(s.progress || {})[next.id] || 0;
        return `<button type="button" class="ftp-btn ftp-primary" onclick="flTourStart('${next.id}',${at})">${at ? flMsg('ui.common.continue', null, "Continue") : flMsg('ui.tour.next', null, "Next")}: ${esc(next.title)}</button>`; })() : '') +
      (allDone ? `<a class="ftp-btn ftp-primary" href="${esc(_teOpenAppHref('finale'))}" onclick="_teTrackOpenApp('finale')">${flMsg('ui.tour.open_app', null, "Open my TTLab")}</a>` : '') +
      `<button type="button" class="ftp-btn ftp-ghost" onclick="flTourMenu()">${flMsg('ui.tour.all_chapters', null, "All chapters")}</button>` +
    `</div>` +
    (allDone ? _teHelpLine() : '');
  _tePositionPop(null, true);
  const go = pop.querySelector('.ftp-primary');
  if (go) setTimeout(() => { try { go.focus({ preventScroll: true }); } catch (_) {} }, 60);
}

// ---- screen: spotlight + dialog ----------------------------------------------------
function _teMountShell() {
  if (!document.getElementById('ft-spot')) {
    const spot = document.createElement('div'); spot.id = 'ft-spot'; spot.setAttribute('aria-hidden', 'true');
    document.body.appendChild(spot);
  }
  if (!document.getElementById('ft-shield')) {
    const sh = document.createElement('div'); sh.id = 'ft-shield';
    document.body.appendChild(sh);
  }
  if (!document.getElementById('ft-pop')) {
    const pop = document.createElement('div'); pop.id = 'ft-pop';
    pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-labelledby', 'ft-pop-t'); pop.setAttribute('aria-live', 'polite');
    document.body.appendChild(pop);
  }
  if (!_teMountShell._wired) {
    _teMountShell._wired = true;
    TE_BLOCK_EVENTS.forEach(t => window.addEventListener(t, _teGuard, true));
    window.addEventListener('wheel', _teWheelGuard, { capture: true, passive: false });
    window.addEventListener('touchmove', _teWheelGuard, { capture: true, passive: false });
    window.addEventListener('keydown', _teKeyGuard, true);
    window.addEventListener('focusin', _teFocusGuard, true);
  }
}

function _teAllowedNode(node) {
  if (!node) return false;
  if (node.nodeType !== 1) node = node.parentElement;
  if (!node || !node.closest) return false;
  if (node.closest('#ft-pop, #ft-menu')) return true;
  // A toast's × and its action button (Restore…) must work mid-tour: the guard
  // used to eat the click, and hovering to close it paused its countdown, so a
  // toast over the card stayed for up to 15 s (33s).
  if (node.closest('#toast-stack')) return true;
  // The app asked a question mid-step (a "Save anyway?" confirm): the visitor
  // must be able to answer it, or the step can never finish (build 34l).
  if (node.closest('#confirm-action-backdrop')) return true;
  if (_teLayers().some(l => l.contains(node))) return true;   // what the visitor opened is theirs to use (35g)
  if (_te.el && (_te.el === node || _te.el.contains(node))) return true;
  const allow = (_te.step && _te.step.allow) || [];
  return allow.some(sel => { try { return !!node.closest(sel); } catch (_) { return false; } });
}
function _teGuard(e) {
  if (!_te.blocking || _teAllowedNode(e.target)) return;
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  // The app closes its menus on an outside click, which the guard just ate:
  // stand in for it, so a click beside a menu the visitor opened closes it (35g).
  if (e.type === 'click') _teCloseLayers();
}
function _teWheelGuard(e) {
  if (!_te.blocking || _teAllowedNode(e.target)) return;
  e.preventDefault();
}
function _teKeyGuard(e) {
  if (!_te.blocking) return;
  // Escape would close the app's modal out from under a step, except one the
  // visitor opened themselves, where Esc is how they close it (35e).
  if (e.key === 'Escape' && _teLayers().length) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); return; }
  // ← back, → forward. Not while the visitor is in a field: there the arrows
  // belong to the text they are typing.
  const ae = document.activeElement;
  const typing = !!ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable);
  if (!typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (e.key === 'ArrowLeft') flTourBack(); else flTourNext();
    return;
  }
  if (_teAllowedNode(ae)) return;
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
}
function _teFocusGuard(e) {
  if (!_te.blocking || _teAllowedNode(e.target)) return;
  // Always back to the dialog, never into the spotlit field: the caret is the
  // visitor's, and dropping it into a textbox they didn't click is what makes
  // a tour feel like it is driving them.
  const back = document.querySelector('#ft-pop button');
  if (back && back !== e.target) { try { back.focus({ preventScroll: true }); } catch (_) {} }
}

function _teLoop() {
  if (_te.raf) cancelAnimationFrame(_te.raf);
  const tick = () => {
    if (!_te.blocking) { _te.raf = 0; return; }
    const step = _te.step;
    // Re-find a target that vanished, and keep looking while it's missing: a
    // Save step whose form closes into a follow-up dialog (batch → "Confirm
    // stock consumption", whose primary button is the new Save) used to lose
    // the target for good, leaving no hole in the shield (build 34l).
    if ((!_te.el || !_te.el.isConnected) && step && step.target) {
      const sel = _teResolve(step.target, _teState().ctx);
      _te.el = sel ? teH.q(sel) : null;
    }
    // A confirm the app raised over the step (e.g. Save → "Save anyway?" when
    // the actual yield beats the target) takes the spotlight until answered;
    // the shield's hole follows it, so its buttons can be clicked. Stuck at
    // step 32 without this: the shield only let the Save button through.
    const ask = _teConfirmEl();
    const frame = (_te.refused && _te.refused.isConnected) ? _te.refused : null;
    // Something the visitor opened floats above the Tour's dim; the dialog steps
    // aside for its main box rather than covering it (35g).
    const layers = _teLayers(); layers.forEach(_teLift);
    const away = !ask && !layers.length && _teAwayNow();
    if (away !== _te.away) { _te.away = away; _teShowAway(away); }
    _teSpot(ask || frame || (away === 'gone' ? null : _te.el));   // no ring around a closed drawer (35h)
    const top = layers.length ? layers[layers.length - 1] : null;
    // A dialog always moves it (its buttons sit under the spotlit control); a
    // small menu or picker only when it's big enough to be covered.
    const dlg = top && top.querySelector('.modal');
    const box = dlg || top;
    const big = !!dlg || (box && (() => { const r = box.getBoundingClientRect(); return r.width * r.height > 0.15 * innerWidth * innerHeight; })());
    _tePositionPop(ask || (big ? box : null) || (away === 'gone' ? null : _te.el));   // placed by Save, not the whole form, or it covers Save
    _te.raf = requestAnimationFrame(tick);
  };
  _te.raf = requestAnimationFrame(tick);
}

// What the VISITOR opened on a "read this, then Next" stop (35e, widened 35g).
// The spotlight lets clicks through to its target (fields there are meant to be
// typed in), so clicking a real control opened the app's layer UNDER the
// Tour's shield: a dialog (+ Factor, Save view, Feedback), a portal menu, or
// the whole DOE workspace (Find by Results' "Design backward"). Nothing in it
// could be clicked, Esc was swallowed, and it stayed until some later step or
// chapter happened to close it. A layer is any <body> child that is new since
// the stop's target resolved (or was already there, closed, and has opened since:
// the assistant drawer), is on screen, and doesn't hold the stop's own target. The app's reused singletons (hover tooltips, the hover card, the
// toast stack) are skipped: they come and go on their own, and removing one
// would break every later tooltip. A click-opened info bubble (ⓘ, pointer-
// events: none) IS a layer: it is lifted to be readable and closed on leave.
// Layers are lifted above the dim and are the visitor's to use; Esc, a click
// beside them, Next and Back close them. Click/wait stops are exempt: there the
// dialog is the point.
const TE_LAYER_SKIP_ID = /^(ft-.*|toast-stack|fl-readings-anchor|fl-busy-overlay|formlab-splash|fl-compare-print-frame|fl-dtip|fl-rail-tip|viz-ext-tip|asm-3d-tip|fm-pick-tooltip)$/;
function _teLayers() {
  const step = _te.step;
  if (!_te.blocking || !step || step.mode !== 'next' || !_te.bodyAtStart) return [];
  return [...document.body.children].filter(n => {
    if (_te.bodyAtStart.get(n) === true || TE_LAYER_SKIP_ID.test(n.id || '')) return false;
    if (/(^|\s)(fl-dtip|toast-stack|fl-cell-pop-hover|nav-loader)(\s|$)/.test(String(n.className || ''))) return false;
    if (_te.el && !_te.el.isConnected && step.target) {   // a re-rendered form: find the stop's field again first
      const sel = _teResolve(step.target, _teState().ctx); _te.el = sel ? teH.q(sel) : null;
    }
    if (_te.el && n.contains(_te.el)) return false;
    return _teShown(n);
  });
}
// On screen: displayed, visible, opaque, with a box inside the viewport. A
// closed drawer is not: docked it slides off-canvas, floating it fades to
// opacity 0 and keeps its box (35h).
function _teShown(n) {
  try {
    const cs = getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false;
    const r = n.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  } catch (_) { return false; }
}
// Every frame, not once: a picker that repositions itself rewrites its whole
// style (cssText), z-index included.
function _teLift(n) {
  if (n.style.zIndex === '10045') return;
  n.dataset.teLift = '1';
  n.style.zIndex = '10045';   // above the dim (#ft-spot 10040), below the Tour dialog (10050)
}
// Each layer is closed the app's own way where it has one, so its module's state
// (the sort panel's handle, the drawer's body class) is reset too. Anything else
// the visitor made is removed; a pre-existing element with no closer is left.
const TE_LAYER_CLOSE = {
  'modal-backdrop': () => teH.closeModal(),
  'asm-analyze-overlay': () => { if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze(); },
  'ai-drawer': () => { if (typeof closeAiDrawer === 'function') closeAiDrawer(); },
  'sort-panel': () => { if (typeof closeSortPanel === 'function') closeSortPanel(); },
  'col-picker': () => { if (typeof closeColPicker === 'function') closeColPicker(); },
  // The formula grid's ingredient picker and the cell picker behind every unit
  // select: reused, hidden with display:none, and at z 10000, UNDER the shield.
  'fm-row-picker': () => { if (typeof _fmClosePicker === 'function') _fmClosePicker(); },
  'fm-cell-picker': () => { if (typeof _fmCloseCellPicker === 'function') _fmCloseCellPicker(); },
};
function _teCloseLayers() {
  const layers = _teLayers(); if (!layers.length) return;
  layers.reverse().forEach(n => {
    try {
      // A list's filter sheet (full-screen on a phone): its view's own closer also
      // clears the Filter badge and remembers "closed" (35i).
      const close = TE_LAYER_CLOSE[n.id] || (n.classList.contains('ing-filter-backdrop') && typeof flCloseAnyFilterOverlay === 'function' ? flCloseAnyFilterOverlay : null);
      if (close) close();
      else if (n.classList.contains('open') && typeof flMenuClose === 'function') flMenuClose();   // a portal menu goes home
      else {   // a self-built dialog (the structure sketcher) closes through its own ✕ / Cancel, which runs its cleanup
        const x = n.querySelector('[data-act="close"], [data-act="cancel"], .modal-close, button[aria-label="Close"]');
        if (x) x.click();
      }
      if (n.dataset.teLift) { n.style.zIndex = ''; delete n.dataset.teLift; }   // a kept element (the drawer) goes back to its own z
      if (n.isConnected && n.parentNode === document.body && !_te.bodyAtStart.has(n) && !close) n.remove();
    } catch (_) {}
  });
}
// The visitor stepped away from a "read this, then Next" stop (35h): followed a
// link to another page (a formula in Find's results, a coverage cell), or
// closed what the stop points at (the assistant drawer's ✕ on "Pick a
// question"). Nothing was stuck, but the card went on describing a screen that
// was no longer there. Now it says so and offers the way back; Next still
// moves on. 'view' = another page, 'gone' = the target is off screen or gone.
// A stop whose own script moves the page (the assistant answering by opening
// Find by Results) sets roams: true, which lets the page change but still
// notices its target closing.
function _teAwayNow() {
  const step = _te.step;
  if (!_te.blocking || !step || step.mode !== 'next' || !_te.bodyAtStart) return false;
  if (!step.roams && _te.viewAtStart && typeof currentView !== 'undefined' && currentView !== _te.viewAtStart) return 'view';
  if (step.target) {
    const el = _te.el;
    let gone = !el || !el.isConnected || !el.getClientRects().length;
    if (!gone) {
      const r = el.getBoundingClientRect();
      gone = (!r.width && !r.height) || r.right <= 0 || r.left >= innerWidth   // no box (an empty chip row is 0 tall, not gone), or slid off-canvas
        || parseFloat(getComputedStyle(el).opacity) < 0.05;                            // or faded out, floating
    }
    // Half a second's grace: a target still sliding in (the phone sidebar, 35i)
    // or fading in is not "closed".
    if (!gone) { _te.goneSince = 0; return false; }
    if (!_te.goneSince) _te.goneSince = Date.now();
    return Date.now() - _te.goneSince >= 500 ? 'gone' : false;
  }
  return false;
}
function _teShowAway(away) {
  const pop = document.getElementById('ft-pop'); if (!pop) return;
  pop.querySelector('.ftp-away')?.remove();
  if (!away) return;
  const d = document.createElement('div');
  d.className = 'ftp-away';
  d.innerHTML = `<span>${away === 'view' ? flMsg('ui.tour.away_view', null, "You’ve left this stop’s page.") : flMsg('ui.tour.away_gone', null, "What this stop points at is closed.")}</span>` +
    `<button type="button" class="ftp-btn ftp-primary" onclick="flTourReturn()">${flMsg('ui.tour.back_to_stop', null, "Back to this stop")}</button>`;
  pop.querySelector('.ftp-foot')?.before(d);
}
// Back to this stop: its page, then the stop re-run (its route and before()
// put the screen back: the drawer reopens, Find re-opens on its search).
function flTourReturn() {
  _te.away = false;
  const v = _te.viewAtStart;
  try { if (v && typeof currentView !== 'undefined' && currentView !== v) teH.go(v, _te.paramsAtStart || undefined); } catch (_) {}
  _teRun();
}
// Phone (≤768px, 35i): the sidebar is an off-canvas drawer (#sidebar.mobile-open,
// toggled by the ☰ the shield blocks), so every "Open DOE Matrix / Find by
// Results / …" stop, "✦ Open the assistant", and the Activity / Trash /
// Feedback stops pointed at an item nobody could see or tap: the phone
// visitor's only way on was Next. A stop whose target is in the sidebar now
// slides the drawer in itself, and the next stop that isn't closes it again.
function _teIsPhone() {
  try { return window.matchMedia('(max-width: 768px)').matches; } catch (_) { return false; }
}
function _tePhoneSidebar(sel) {
  const sb = document.getElementById('sidebar');
  let need = false;
  if (sel && sb && _teIsPhone()) { try { need = !!sb.querySelector(sel); } catch (_) {} }
  if (need) {
    if (!sb.classList.contains('mobile-open')) { sb.classList.add('mobile-open'); document.body.classList.add('sidebar-open'); _te.openedSidebar = true; }
  } else if (_te.openedSidebar) {
    _te.openedSidebar = false;
    if (typeof closeMobileSidebar === 'function') closeMobileSidebar();
  }
}
function _teConfirmEl() {
  const bd = document.getElementById('confirm-action-backdrop');
  return bd ? (bd.querySelector('.modal') || bd) : null;
}
function _teSpot(el) {
  const spot = document.getElementById('ft-spot'); if (!spot) return;
  let key = 'none';
  if (el) {
    const r = el.getBoundingClientRect(); const pad = (_te.step && _te.step.pad != null) ? _te.step.pad : 6;
    key = [r.left - pad, r.top - pad, r.width + pad * 2, r.height + pad * 2].map(n => Math.round(n)).join(',');
  }
  if (key === _te.lastSpot) return;
  _te.lastSpot = key;
  _teShield(key);
  if (key === 'none') { spot.classList.add('ft-none'); spot.style.cssText = ''; return; }
  const [l, t, w, h] = key.split(',').map(Number);
  spot.classList.remove('ft-none');
  spot.style.left = l + 'px'; spot.style.top = t + 'px'; spot.style.width = w + 'px'; spot.style.height = h + 'px';
}

// The page underneath is dead, so it should stop *looking* alive: the shield
// takes the pointer, which leaves every hover, cursor and tooltip outside the
// spotlight unlit. Clicks were already blocked by _teGuard. A hole is cut for
// the target; a step that allows extra UI (a popover) turns the shield off.
function _teShield(key) {
  const sh = document.getElementById('ft-shield'); if (!sh) return;
  const off = !_te.blocking || !!(_te.step && _te.step.allow && _te.step.allow.length);
  sh.style.pointerEvents = off ? 'none' : 'auto';
  if (key === 'none') { sh.style.clipPath = ''; return; }
  const [l, t, w, h] = key.split(',').map(Number);
  sh.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ` +
    `${l}px ${t}px, ${l}px ${t + h}px, ${l + w}px ${t + h}px, ${l + w}px ${t}px, ${l}px ${t}px)`;
}

function _tePositionPop(el, force) {
  const pop = document.getElementById('ft-pop'); if (!pop) return;
  const r = el ? el.getBoundingClientRect() : null;
  const size = { w: pop.offsetWidth || 340, h: pop.offsetHeight || 180 };
  const p = _tePlacePop(r, size, window.innerWidth, window.innerHeight);
  const key = p.left + ',' + p.top + ',' + p.side;
  if (!force && key === _te.lastPop) return;
  _te.lastPop = key;
  pop.style.left = p.left + 'px'; pop.style.top = p.top + 'px';
  pop.dataset.side = p.side;
  _teAvoidToasts(); setTimeout(_teAvoidToasts, 320);   // again once the card's move has settled
}

// Keep toasts off the Tour card (33s). The stack lives bottom-right; when it
// would overlap the card, try bottom-left, then top-right, then top-left, and
// use the first corner that's clear. Called when the card moves and when a
// toast appears (toast() calls it in the Tour).
const TE_TOAST_SPOTS = ['', 'ft-toast-bl', 'ft-toast-tr', 'ft-toast-tl'];
function _teAvoidToasts() {
  const st = document.getElementById('toast-stack');
  if (!st || !flIsTour()) return;
  const pop = document.getElementById('ft-pop');
  // #ft-pop is position:fixed, so offsetParent is always null: judge by size.
  const pr = pop && pop.innerHTML ? pop.getBoundingClientRect() : null;
  const card = pr && pr.width > 0 && pr.height > 0 && getComputedStyle(pop).visibility !== 'hidden' ? pr : null;
  const clear = () => {
    if (!card || !st.children.length) return true;
    const a = st.getBoundingClientRect();
    return !(a.left < card.right && a.right > card.left && a.top < card.bottom && a.bottom > card.top);
  };
  for (const spot of TE_TOAST_SPOTS) {
    TE_TOAST_SPOTS.forEach(c => c && st.classList.remove(c));
    if (spot) st.classList.add(spot);
    if (clear()) return;
  }
  TE_TOAST_SPOTS.forEach(c => c && st.classList.remove(c));   // nowhere clear: home corner
}

function _teRenderPop(ch, step, s, phase) {
  const pop = document.getElementById('ft-pop'); if (!pop) return;
  const n = ch.steps.length;
  const title = _teResolve(step.title, s.ctx) || '';
  const body = _teResolve(step.body, s.ctx) || '';
  let acts = '';
  if (phase === 'missing') {
    acts = `<div class="ftp-hint">${flMsg('ui.tour.not_loaded', null, "This part of the screen didn’t load. Press Next to move on.")}</div>`;
  } else if (step.choices) {
    acts = step.choices.map((c, i) => `<button type="button" class="ftp-btn ${c.primary ? 'ftp-primary' : 'ftp-ghost'}" onclick="flTourChoose(${i})">${esc(c.label)}</button>`).join('');
  } else if (step.mode === 'click') {
    acts = `<div class="ftp-hint">${esc(step.hint || flMsg('ui.tour.click_highlighted', null, "Click the highlighted button."))}</div>`;
  } else if (step.mode === 'wait') {
    acts = `<div class="ftp-hint">${esc(step.hint || flMsg('ui.tour.moves_on', null, "The tour moves on when this is done."))}</div>`;
  }
  pop.className = (step.wide ? 'ftp-wide ' : '') + (step.target ? '' : 'ftp-center');
  // Exit · Skip section ……… Back · Next. Next is always live: on a step the
  // visitor hasn't done it runs the step's preset and moves on, which is what
  // the old Skip step button did.
  pop.innerHTML =
    `<div class="ftp-meta">${esc(ch.title)} · ${flMsg('ui.tour.step_of', { p0: Math.min(s.index + 1, n), p1: n }, "Step {{p0}} of {{p1}}")}</div>` +
    `<div class="ftp-title" id="ft-pop-t">${esc(title)}</div>` +
    `<div class="ftp-body">${body}</div>` +
    (acts ? `<div class="ftp-acts">${acts}</div>` : '') +
    `<div class="ftp-foot">` +
      `<button type="button" class="ftp-pill ftp-exit" onclick="flTourExit()">${flMsg('ui.tour.exit', null, "Exit tour")}</button>` +
      `<button type="button" class="ftp-pill ftp-skipsec" onclick="flTourSkipSection()">${flMsg('ui.tour.skip_section', null, "Skip section")}</button>` +
      `<span class="ftp-gap"></span>` +
      `<button type="button" class="ftp-pill ftp-nav" onclick="flTourBack()"${s.index <= 0 ? ' disabled' : ''}>${flMsg('ui.common.back', null, "Back")}</button>` +
      `<button type="button" id="ftp-next" class="ftp-pill ftp-nav" onclick="flTourNext()"${step.choices ? ' disabled' : ''}>${esc(step.nextLabel || flMsg('ui.tour.next', null, "Next"))}</button>` +
    `</div>`;
  _te.lastPop = '';
  _tePositionPop(phase === 'ready' ? _te.el : null, true);
}

function _teTeardown() {
  _te.blocking = false;
  _tePhoneSidebar(null);   // don't leave the phone drawer the Tour opened
  _teDisarm();
  if (_te.raf) { cancelAnimationFrame(_te.raf); _te.raf = 0; }
  _te.el = null; _te.step = null; _te.lastSpot = ''; _te.lastPop = '';
  document.getElementById('ft-spot')?.remove();
  document.getElementById('ft-shield')?.remove();
  document.getElementById('ft-pop')?.remove();
}

// A person to ask. Tour visitors have no account yet, and the only address
// otherwise sits inside the sidebar's Feedback dialog. Shown on the chapter menu
// (the front door) and the whole-tour finale: a quiet text line, never a button,
// so it does not compete with the chapters or "Open my TTLab" (37f).
function _teHelpLine() {
  return '<div class="ft-help">' + flMsg('ui.tour.questions', null, "Questions?") + ' <a href="mailto:support@Zotlab.cn">support@Zotlab.cn</a></div>';
}

// In-app language selector on the tour menu: switches TTLab's application
// language (the translate guard keeps identifiers unchanged).
function _teLangHintHtml() {
  if (typeof FL_I18N === 'undefined' || !FL_I18N || typeof FL_I18N.supportedLocales !== 'function') return '';
  const cur = FL_I18N.getLocale();
  const opts = FL_I18N.supportedLocales().map(l => `<option value="${esc(l)}"${l === cur ? ' selected' : ''}>${esc(FL_I18N.localeName(l))}</option>`).join('');
  return `<label class="ftm-lang" translate="no" style="display:inline-flex;align-items:center;gap:8px">${esc(FL_I18N.t('ui.tour.language', { defaultValue: 'Language' }))}
    <select data-fl-tour-lang aria-label="${flMsg('ui.tour.language', null, "Language")}" onchange="FL_I18N.setLocale(this.value)" style="font:inherit;font-size:12px;padding:3px 6px;border-radius:8px;border:1px solid currentColor;background:transparent;color:inherit">${opts}</select></label>`;
}

// ---- chapter menu ----------------------------------------------------------------------
// One row for a chapter group: its title and blurb, then a button per path (Start, Continue, or Again).
function _teMenuGroupRow(group, s) {
  const cs = _teChapters().filter(c => c.group === group); const head = cs[0];
  const at = c => (c.id === s.chapter ? s.index : (+(s.progress || {})[c.id] || 0));
  const going = c => !s.done[c.id] && at(c) > 0 && at(c) < c.steps.length;
  const cur = cs.find(going);
  const status = cs.some(c => s.done[c.id]) ? '<span class="ftm-status ftm-done">' + flMsg('ui.common.done', null, "Done") + '</span>'
    : cur ? `<span class="ftm-status">${esc(cur.pick)}${flMsg('ui.tour.group_step_of', { p0: at(cur) + 1, p1: cur.steps.length }, ": step {{p0}} of {{p1}}")}</span>` : '';
  const btns = cs.map(c => {
    const label = going(c) ? flMsg('ui.tour.continue_pick', { p0: c.pick }, "Continue {{p0}}") : c.pick;
    return `<button type="button" class="ftp-btn ${s.done[c.id] ? 'ftp-ghost' : 'ftp-primary'}" data-ch="${c.id}" onclick="flTourStart('${c.id}',${going(c) ? at(c) : 0})">${esc(label)}</button>`;
  }).join('');
  return `<div class="ftm-row">
      <div class="ftm-text"><div class="ftm-name">${esc(head.groupTitle || head.title)} <span class="ftm-min">${flMsg('ui.tour.minutes', { p0: head.minutes }, "~{{p0}} min")}</span>${status}</div>
      <div class="ftm-blurb">${esc(head.groupBlurb || head.blurb)}</div></div>
      <div class="ftm-picks">${btns}</div>
    </div>`;
}
function flTourMenu() {
  if (!flIsTour()) return;
  const s = _teState();
  if (s.active) { s.active = false; _teSave(s); }
  ++_te.token;
  _teLeaveChapter();
  _teTeardown();
  _teMenuClose();
  // A first visit gets a starting point: Core loop builds the records the other
  // chapters talk about (build 34u).
  const fresh = !Object.keys(s.done || {}).length && !s.chapter;
  const seenGroup = new Set();
  const rows = _teChapters().map((c, i) => {
    if (c.group) {
      if (seenGroup.has(c.group)) return '';
      seenGroup.add(c.group);
      return _teMenuGroupRow(c.group, s);
    }
    const place = c.id === s.chapter ? s.index : (+(s.progress || {})[c.id] || 0);
    const inProgress = !s.done[c.id] && place > 0 && place < c.steps.length;
    const status = s.done[c.id] ? '<span class="ftm-status ftm-done">' + flMsg('ui.common.done', null, "Done") + '</span>'
      : inProgress ? `<span class="ftm-status">${flMsg('ui.tour.step_of', { p0: place + 1, p1: c.steps.length }, "Step {{p0}} of {{p1}}")}</span>`
      : (fresh && i === 0) ? '<span class="ftm-status">' + flMsg('ui.tour.start_here', null, "Start here") + '</span>' : '';
    const label = inProgress ? flMsg('ui.common.continue', null, "Continue") : (s.done[c.id] ? flMsg('ui.tour.again', null, "Again") : flMsg('ui.tour.start', null, "Start"));
    const at = inProgress ? place : 0;
    return `<div class="ftm-row">
      <div class="ftm-text"><div class="ftm-name">${esc(c.title)} <span class="ftm-min">${flMsg('ui.tour.minutes', { p0: c.minutes }, "~{{p0}} min")}</span>${status}</div>
      <div class="ftm-blurb">${esc(c.blurb)}</div></div>
      <button type="button" class="ftp-btn ${s.done[c.id] ? 'ftp-ghost' : 'ftp-primary'}" data-ch="${c.id}" onclick="flTourStart('${c.id}',${at})">${label}</button>
    </div>`;
  }).join('');
  const m = document.createElement('div');
  m.id = 'ft-menu';
  m.innerHTML = `<div class="ftm-card" role="dialog" aria-modal="true" aria-labelledby="ftm-title">
    <div class="ftm-title" id="ftm-title">${flMsg('ui.tour.welcome', null, "Welcome to the TTLab Tour")}</div>
    <div class="ftm-sub">${flMsg('ui.tour.welcome_sub', null, "A sample lab you can click through. Pick a chapter; each one takes a few minutes, and you can leave and come back.")}</div>
    ${_teLangHintHtml()}
    <div class="ftm-list">${rows}</div>
    <div class="ftm-foot">
      <button type="button" class="ftp-link" onclick="flTourReset()">${flMsg('ui.tour.reset', null, "Reset tour")}</button>
      <a class="ftp-link" href="${esc(_teOpenAppHref('menu'))}" onclick="_teTrackOpenApp('menu')">${flMsg('ui.tour.open_app', null, "Open my TTLab")}</a>
    </div>
    ${_teHelpLine()}
  </div>`;
  document.body.appendChild(m);
  if (!s.seen) { s.seen = true; _teSave(s); }
  // Keyboard: focus lands on the chapter to do next (Continue, the one last
  // played first, else the first Start), and Esc closes the menu, like closing
  // any dialog (34u).
  const conts = [...m.querySelectorAll('.ftm-row .ftp-primary')].filter(b => b.textContent.startsWith(flMsg('ui.common.continue', null, "Continue")));
  const first = conts.find(b => b.dataset.ch === s.chapter) || conts[0] || m.querySelector('.ftm-row .ftp-primary');
  if (first) { try { first.focus({ preventScroll: true }); } catch (_) { first.focus(); } }
  document.addEventListener('keydown', _teMenuKey, true);
}
function _teMenuKey(e) {
  if (e.key !== 'Escape' || !document.getElementById('ft-menu')) return;
  if (document.getElementById('confirm-action-backdrop')) return;   // Reset tour's confirm owns Esc
  e.preventDefault(); e.stopPropagation();
  _teMenuClose();
}
function _teMenuClose() {
  document.getElementById('ft-menu')?.remove();
  document.removeEventListener('keydown', _teMenuKey, true);
}

// Called by js/tour.js on load. A NEW VISIT (first load in this tab) opens on
// the chapter menu: a chapter left mid-way offers "Continue", focused. A reload
// in the same tab keeps the visitor where they were: back in the chapter, or
// exploring on their own. Before 35b the menu opened on the first visit ever
// and never again, so a returning visitor typing /tour landed on a bare
// dashboard, or mid-step in a chapter left days ago, with only the small Tour
// pill as the way in. ?chapter= still opens that chapter directly.
function _teFreshVisit() {
  try {
    if (sessionStorage.getItem('fl_tour_visit')) return false;
    sessionStorage.setItem('fl_tour_visit', '1');
  } catch (_) {}
  return true;
}
function flTourBoot() {
  if (!flIsTour()) return;
  const fresh = _teFreshVisit();
  _teTrackLanding();
  const s = _teState();
  // ?chapter=analyze opens that chapter straight away (a feature page or an
  // empty analysis view links to the part that matches it), resuming it where
  // it was left. The param is dropped so a reload doesn't restart it (34y).
  const want = _teDeepLinkChapter();
  if (want) {
    _teStripParams(['chapter']);
    const at = (!s.done[want.id] && +(s.progress || {})[want.id]) || 0;
    setTimeout(() => { _teMenuClose(); flTourStart(want.id, at); }, 400);
    return;
  }
  if (s.active && _teChapter(s.chapter) && !fresh) { setTimeout(_teRun, 300); return; }
  if (fresh || !s.seen) setTimeout(flTourMenu, 500);   // flTourMenu pauses a running chapter
}
