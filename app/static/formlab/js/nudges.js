// ============================================================
// NUDGES — one coordinator for everything the app shows unasked
// ------------------------------------------------------------
// Before this (33x) each nudge decided on its own: the feedback ask popped up
// mid-guide, the update banner sat on top of the backup banner, and the
// account / Pro-backup banners came back on every load until clicked. The
// rules here are the whole policy; each nudge only asks flNudgeOk(kind) before
// showing and calls flNudgeShown(kind) when it does.
//
// Three kinds:
//   safety  storage notice, backup reminder. Data can be lost, so no cap beyond
//           each one's own schedule (backup.js).
//   growth  account capture, Pro cloud backup, "How's TTLab working?". At most
//           ONE per visit (tab session), and at least 20 h after the last one, so
//           an evaluation never feels like a sales funnel.
//   system  "A new version is available". Only the busy rules; a REQUIRED update
//           shows anyway (pwa.js passes force).
//
// Busy (applies to every kind): never while the guided first formula or the Tour
// is running, a dialog is open, another nudge is on screen, the person is typing
// in a field, or within 90 s of the last nudge closing (no back-to-back chains).
//
// Timing: nothing greets a page load. The first check runs 6 s after boot, then
// every 45 s while the tab is visible, so a nudge that was blocked (a dialog, the
// guide) shows later instead of being lost. A finished guide asks the feedback
// question first: it is the moment that question is about.
// ============================================================
const FL_NUDGE_GROWTH_GAP_H = 20;
const FL_NUDGE_COOLDOWN_MS  = 90 * 1000;
const FL_NUDGE_BOOT_MS      = 6000;
const FL_NUDGE_TICK_MS      = 45 * 1000;
const FL_NUDGE_ON_SCREEN    = '#formlab-backup-banner, #fl-update-banner';
const FL_NUDGE_ANALYZE      = ['doe-matrix', 'test-compare', 'stability', 'test-analytics', 'find-results'];
const FL_NUDGE_DIALOGS      = '#modal-backdrop, #confirm-action-backdrop, #fl-migrategate-backdrop, [aria-modal="true"]';

function _flNudgeSS(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (_) { return null; } }
function _flNudgeLS(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (_) { return null; } }

// Pure: why a nudge can't show right now ('' = it can). `s` is a snapshot of the
// page and the stored stamps, so the policy is testable without a DOM.
function flNudgeBlocker(kind, s) {
  if (s.tour) return 'tour';
  if (s.guide && !s.force) return 'guide';
  if (s.dialog) return 'dialog';
  if (s.onScreen) return 'on-screen';
  if (s.typing && !s.force) return 'typing';
  if (s.closedAt && s.now - s.closedAt < FL_NUDGE_COOLDOWN_MS && !s.force) return 'cooldown';
  if (kind === 'growth') {
    if (s.analyze) return 'analyze';     // reading a chart: it waits for the next page (24 Dec: it opened over the box plot)
    if (s.itAdmin) return 'it-admin';   // 0220: an IT admin runs a Team account; no upgrade banners
    if (s.sessionGrowth) return 'one-per-visit';
    if (s.lastGrowthAt && s.now - s.lastGrowthAt < FL_NUDGE_GROWTH_GAP_H * 3600 * 1000) return 'growth-gap';
  }
  return '';
}

function _flNudgeSnapshot(opts) {
  const ae = (typeof document !== 'undefined') ? document.activeElement : null;
  const visible = (sel) => [...document.querySelectorAll(sel)].some(e => e.getClientRects().length > 0);
  return {
    now: Date.now(),
    force: !!(opts && opts.force),
    tour: typeof flIsTour === 'function' && flIsTour(),
    guide: typeof _obGuideState === 'function' && _obGuideState() === 'active',
    dialog: visible(FL_NUDGE_DIALOGS),
    onScreen: !!document.querySelector(FL_NUDGE_ON_SCREEN),
    typing: !!(ae && ae !== document.body && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)),
    closedAt: +(_flNudgeSS('fl_nudge_closed_at') || 0),
    sessionGrowth: !!_flNudgeSS('fl_nudge_growth_session'),
    analyze: typeof currentView !== 'undefined' && FL_NUDGE_ANALYZE.includes(currentView),
    itAdmin: !!(document.body && document.body.classList.contains('it-admin')),
    lastGrowthAt: Date.parse(_flNudgeLS('fl_nudge_growth_at') || '') || 0,
  };
}

function flNudgeOk(kind, opts) {
  try { return !flNudgeBlocker(kind, _flNudgeSnapshot(opts)); } catch (_) { return false; }
}
function flNudgeShown(kind) {
  if (kind === 'growth') { _flNudgeSS('fl_nudge_growth_session', '1'); _flNudgeLS('fl_nudge_growth_at', new Date().toISOString()); }
}
// Any nudge closing (button, ✕) starts the cooldown.
function flNudgeClosed() { _flNudgeSS('fl_nudge_closed_at', String(Date.now())); }

// "Shown, ignored, asked again later" for the repeatable growth banners: at most
// `max` showings; an ignored one comes back after `ignoredDays`, a "Not now"
// after `notNowDays`; acting on it ends it for good (the old one-flag key).
function flNudgeRepeatOk(key, max) {
  if (_flNudgeLS(key)) return false;                                   // acted on, or retired
  if ((+_flNudgeLS(key + '_shows') || 0) >= max) return false;
  const next = Date.parse(_flNudgeLS(key + '_next') || '');
  return !(next && Date.now() < next);
}
function flNudgeRepeatShown(key, ignoredDays) {
  _flNudgeLS(key + '_shows', String((+_flNudgeLS(key + '_shows') || 0) + 1));
  _flNudgeLS(key + '_next', new Date(Date.now() + ignoredDays * 86400000).toISOString());
}
function flNudgeRepeatNotNow(key, notNowDays) {
  _flNudgeLS(key + '_next', new Date(Date.now() + notNowDays * 86400000).toISOString());
}

// The heartbeat: re-offer anything that was blocked. Each check is cheap and
// does nothing unless its own conditions AND flNudgeOk pass.
function flNudgeTick() {
  if (typeof document !== 'undefined' && document.hidden) return;
  try { if (typeof backupCheck === 'function') backupCheck(); } catch (_) {}
  try { if (typeof _fbMaybeAskAfterWin === 'function') _fbMaybeAskAfterWin(0); } catch (_) {}
}
function flNudgeStart() {
  if (flNudgeStart._on) return; flNudgeStart._on = true;
  setTimeout(flNudgeTick, FL_NUDGE_BOOT_MS);
  setInterval(flNudgeTick, FL_NUDGE_TICK_MS);
}
