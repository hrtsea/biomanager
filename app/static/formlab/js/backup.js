var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// BACKUP & DATA-SAFETY  (local-first reminders)
// ============================================================
// TTLab Free is localStorage-only: the user's data isn't synced to any
// Zotlab.cn server, but clearing browser data erases it. (NOTE: the AI
// assistant is the one exception that sends data off-device — it ships the
// relevant slice directly to the user's chosen AI provider with their own
// key; see js/gemini.js _aiPrivacyNoteHtml.) This module surfaces two
// gentle, dismissible, non-blocking banners (no network, no gating):
//   1) A one-time first-run notice that data lives in this browser.
//   2) A periodic reminder to export a JSON backup (default every 14d).
// exportData() in db.js stamps `formlab_last_export`, which resets (2).

const BACKUP_NOTICE_KEY    = 'formlab_storage_notice_seen';
const BACKUP_LAST_EXPORT   = 'formlab_last_export';   // ISO, stamped by exportData()
const BACKUP_SNOOZE_KEY     = 'formlab_backup_snooze'; // ISO
const BACKUP_INTERVAL_DAYS  = 14;
const BACKUP_SNOOZE_DAYS    = 3;
// Pro cloud-backup nudge: shown ONCE to a Free user whose lab has grown past a
// threshold. Their (now substantial) work lives only in this browser; Pro's
// automatic cloud backup + multi-device sync is the real fix. Deliberately a
// one-shot — the periodic export reminder below still covers ongoing safety.
const BACKUP_PRO_NUDGE_KEY  = 'formlab_pro_backup_nudge';  // shown-once flag
const BACKUP_PRO_NUDGE_MIN  = 12;                          // records before we nudge
// Free-account capture nudge: an engaged, ANONYMOUS Free user (no account yet) is
// invited to create a free account. That drops their email into the never-paid
// lifecycle nurture (send-free-lifecycle), whose day-0→30 sequence carries the
// Free→Pro push. Honest framing: no card, data stays on-device, Pro is optional.
const BACKUP_ACCT_NUDGE_KEY = 'formlab_acct_nudge';       // shown-once flag
const BACKUP_ACCT_NUDGE_MIN = 8;                          // records before we ask
const ACCT_WELCOME_URL      = window.flSiteOrigin('labOrigin') + '/welcome/';  // magic-link return
// Sent a link, not confirmed yet (2026-11-03: a Yahoo sign-up came back 3 times in 20 minutes with nothing
// telling them the link was waiting, likely in Spam). {email, at, shows}: a reminder with Resend, once per
// visit, up to 3 times within 7 days; cleared once this browser has an account.
const ACCT_PENDING_KEY      = 'formlab_acct_pending';
const ACCT_PENDING_MAX      = 3;
const ACCT_PENDING_DAYS     = 7;
const ACCT_SENT_FROM        = 'support@Zotlab.cn';
// Opened from a link shared at work (2026-11-05: a group in Spain arrived from Teams and PowerPoint, nobody
// reached 8 records, so nobody was ever asked). Those visitors get the account banner ~90 s in, with no minimum,
// worded for a group. Same repeat policy and key as the capture banner: one person, one conversation.
const ACCT_SHARED_DELAY_MS  = 90 * 1000;
const ACCT_SHARED_REF = /(^|\.)(teams\.microsoft\.com|teams\.live\.com|teams\.public\.onecdn\.static\.microsoft|cloud\.microsoft|officeapps\.live\.com|office\.com|office365\.com|sharepoint\.com|outlook\.live\.com|slack\.com)$/i;
const ACCT_TALK_URL   = window.flSiteOrigin('marketingOrigin') + '/team?utm_source=app&utm_medium=nudge&utm_campaign=shared_link';
let _acctSignupSource = 'account_nudge';
// Repeat policy for the two growth banners (33x, js/nudges.js): they used to
// return on EVERY load until clicked. Now at most 3 showings; ignored → again in
// 7 days, "Not now" → 30 days; acting on it (Send / See Pro) ends it for good.
const BACKUP_GROWTH_MAX_SHOWS  = 3;
const BACKUP_GROWTH_IGNORED_D  = 7;
const BACKUP_GROWTH_NOT_NOW_D  = 30;
// The backup reminder, ignored (no click), asks again a day later, not on every load.
const BACKUP_REMIND_SHOWN_KEY  = 'formlab_backup_remind_shown';

// Safari (and every iPhone and iPad browser, all WebKit) erases a site's stored data after 7 days of use without a
// visit to it (Apple's Intelligent Tracking Prevention). A web app added to the Home Screen is exempt. Free keeps
// everything in the browser, so there the first-run notice says so, and shows once more to those who answered the old one.
function _backupSafariErases() {
  try {
    if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) return false;
    const ua = navigator.userAgent || '';
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return true;
    return /Safari\//.test(ua) && !/Chrome|Chromium|Edg\/|OPR\/|Firefox/.test(ua);
  } catch (_) { return false; }
}
const BACKUP_SAFARI_KEY = 'formlab_backup_notice_safari';

function _backupTotalRecords() {
  try {
    return (db.projects||[]).length + (db.ingredients||[]).length
      + (db.formulations||[]).length + (db.batches||[]).length
      + (db.samples||[]).length + (db.testResults||[]).length
      + (db.templates||[]).length;
  } catch (_) { return 0; }
}

function _backupDaysSince(iso) {
  if (!iso) return Infinity;
  const t = Date.parse(iso);
  return isNaN(t) ? Infinity : (Date.now() - t) / 86400000;
}

// Dismiss the banner by tweening the frame DOWN off the bottom of the
// screen (slide + fade), then removing it once the transition ends. The
// banner is horizontally centred via translateX(-50%), so the slide keeps
// that and adds a translateY. `instant` skips the animation (used when one
// banner replaces another so there's no overlap flash).
function _backupDismiss(instant) {
  const el = document.getElementById('formlab-backup-banner');
  if (!el) return;
  if (instant) { el.remove(); return; }
  if (typeof flNudgeClosed === 'function') flNudgeClosed();   // nudges.js: no back-to-back
  el.style.transform = 'translateX(-50%) translateY(160%)';
  el.style.opacity = '0';
  el.addEventListener('transitionend', () => el.remove(), { once: true });
  // Fallback in case transitionend doesn't fire (element already detached).
  setTimeout(() => el.remove(), 450);
}

const _BKP_BTN     = 'padding:6px 13px;border-radius:7px;font-size:12.5px;font-weight:600;cursor:pointer;border:none;font-family:inherit';
const _BKP_PRIMARY = `style="${_BKP_BTN};background:#2563eb;color:#fff"`;
const _BKP_GHOST   = `style="${_BKP_BTN};background:transparent;color:var(--dk-dim, #cbd5e1);border:1px solid #334155"`;

function _backupBanner(message, actionsHtml) {
  _backupDismiss(true);   // instant-remove any existing banner (no overlap)
  const bar = document.createElement('div');
  bar.id = 'formlab-backup-banner';
  bar.setAttribute('role', 'status');
  // Start translated down + transparent so it can tween UP into view; the
  // same transition powers the slide-DOWN on dismiss.
  bar.style.cssText = 'position:fixed;left:50%;bottom:18px;'
    + 'transform:translateX(-50%) translateY(160%);opacity:0;'
    + 'transition:transform .34s cubic-bezier(.22,1,.36,1),opacity .34s ease;'
    + 'z-index:9000;max-width:580px;width:calc(100% - 32px);background:#0f172a;color:#fff;'
    + 'border-radius:10px;box-shadow:0 8px 30px rgba(15,23,42,.30);padding:13px 16px;'
    + 'display:flex;align-items:center;gap:14px;font-size:13px;line-height:1.45';
  bar.innerHTML = `<div style="flex:1">${message}</div>`
    + `<div style="display:flex;gap:8px;flex-shrink:0">${actionsHtml}</div>`;
  document.body.appendChild(bar);
  // Next frame: clear the offset so it slides up into place.
  requestAnimationFrame(() => {
    bar.style.transform = 'translateX(-50%) translateY(0)';
    bar.style.opacity = '1';
  });
}

function _backupExportNow() {
  // Exporting answers the storage notice as well as "Got it" does (33x): it used
  // to come back on the next load after an Export.
  try { localStorage.setItem(BACKUP_NOTICE_KEY, '1'); localStorage.setItem(BACKUP_SAFARI_KEY, '1'); } catch (_) {}
  _backupDismiss();
  if (typeof exportData === 'function') exportData();  // stamps formlab_last_export
}

function _backupSnooze() {
  try { localStorage.setItem(BACKUP_SNOOZE_KEY, new Date().toISOString()); } catch (_) {}
  _backupDismiss();
}

function _backupNoticeAck() {
  try { localStorage.setItem(BACKUP_NOTICE_KEY, '1'); localStorage.setItem(BACKUP_SAFARI_KEY, '1'); } catch (_) {}
  _backupDismiss();
}

// "See Pro" on the cloud-backup nudge → tag the source so /admin can attribute
// which prompt drives Upgrade clicks, then hand off to the Pro page. Mark shown
// so it never nags again on this browser.
function _backupProNudgeCta() {
  try { localStorage.setItem(BACKUP_PRO_NUDGE_KEY, '1'); } catch (_) {}
  if (typeof openProUpgrade === 'function') { openProUpgrade('backup_nudge'); return; }
  try { if (window.flTrack) window.flTrack('upgrade_cta_clicked', { source: 'backup_nudge' }); } catch (_) {}
  try { window.location.assign('/pro/'); } catch (_) { window.location.href = '/pro/'; }
}
function _backupProNudgeDismiss() {
  if (typeof flNudgeRepeatNotNow === 'function') flNudgeRepeatNotNow(BACKUP_PRO_NUDGE_KEY, BACKUP_GROWTH_NOT_NOW_D);
  else { try { localStorage.setItem(BACKUP_PRO_NUDGE_KEY, '1'); } catch (_) {} }
  _backupDismiss();
}

// Synchronous "already has an account on this browser": fv_session_uid is set on
// the authed hand-off and cleared on sign-out (js/analytics.js); the body classes
// land once getSession resolves. Any ⇒ don't ask them to create an account.
function _acctHasAccount() {
  try { if (localStorage.getItem('fv_session_uid')) return true; } catch (_) {}
  try {
    return document.body.classList.contains('free-account')
        || document.body.classList.contains('signed-in');
  } catch (_) { return false; }
}
// Pure: is this referrer a workplace tool people share links in?
function _acctIsSharedRef(ref) {
  try { return ACCT_SHARED_REF.test(new URL(ref).hostname); } catch (_) { return false; }
}
// Remembered for the visit: moving around the app (sign-in page and back) changes document.referrer. The /free
// shim stashes the true referrer in fv_orig_ref (js/analytics.js realReferrer).
function _acctFromSharedLink() {
  try {
    if (sessionStorage.getItem('fl_shared_link') === '1') return true;
    if (![document.referrer, sessionStorage.getItem('fv_orig_ref')].some(_acctIsSharedRef)) return false;
    sessionStorage.setItem('fl_shared_link', '1');
    return true;
  } catch (_) { return false; }
}
// The shared-link banner's Team trial link (7 Dec, Jun: point a group at the self-serve Team trial, 0270, not a talk
// with the founder). Acting on it ends the banner for good; the trial flow asks for an account first when there's none.
function _acctTeamTrial() {
  try { localStorage.setItem(BACKUP_ACCT_NUDGE_KEY, '1'); } catch (_) {}
  _backupDismiss();
  if (typeof window.flOpenTeamTrial === 'function') { window.flOpenTeamTrial(); return; }
  try { window.open(ACCT_TALK_URL, '_blank', 'noopener'); } catch (_) {}
}
function _acctNudgeDismiss() {
  if (typeof flNudgeRepeatNotNow === 'function') flNudgeRepeatNotNow(BACKUP_ACCT_NUDGE_KEY, BACKUP_GROWTH_NOT_NOW_D);
  else { try { localStorage.setItem(BACKUP_ACCT_NUDGE_KEY, '1'); } catch (_) {} }
  _backupDismiss();
}
// "Send link" → mirror /pro's magic-link signup inline (shouldCreateUser:true,
// return to /welcome/). On success the account is created never-paid, so the
// lifecycle nurture picks it up. Mark shown + count the intent up front so a
// mid-flight reload can't re-ask; fail open to the tested /pro page on any error.
function _acctPending() {
  try { return JSON.parse(localStorage.getItem(ACCT_PENDING_KEY) || 'null'); } catch (_) { return null; }
}
// The account notices: the banner's place and id (so the nudge rules see them), on the popup surface (css .fl-acct).
function _acctNotice(title, bodyHtml, footHtml) {
  _backupDismiss(true);
  const el = document.createElement('div');
  el.id = 'formlab-backup-banner'; el.className = 'fl-acct';
  el.setAttribute('role', 'region'); el.setAttribute('aria-label', title);
  el.innerHTML = `<h3>${title}</h3>${bodyHtml}<div class="fl-acct-foot">${footHtml}</div>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => { el.style.transform = 'translateX(-50%) translateY(0)'; el.style.opacity = '1'; });
}
function _acctCheckEmailBanner(email, title) {
  const safe = email.replace(/[<&]/g, c => (c === '<' ? '&lt;' : '&amp;'));
  _acctNotice(title,
    `${flMsg('ui.bkp.sent_link', { email: '<strong>' + safe + '</strong>' }, "We sent a link to <strong>{{email}}</strong>. Click it to finish creating your free account.")}`
    + `${flMsg('ui.bkp.not_there', { from: ACCT_SENT_FROM }, "Not there? Look in Spam or Junk for an email from {{from}}.")}`,
    `<button id="acct-nudge-resend" class="btn btn-secondary" onclick="_acctNudgeSend(true)">${flMsg('ui.bkp.resend', null, "Resend")}</button>`
    + `<button class="btn btn-primary" onclick="_backupDismiss()">${flMsg('ui.common.got_it', null, "Got it")}</button>`);
}
async function _acctNudgeSend(resend) {
  const input = document.getElementById('acct-nudge-email');
  const pending = resend === true ? _acctPending() : null;
  const email = pending ? pending.email : (input ? input.value.trim() : '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    if (input) { input.classList.add('err'); input.focus(); }
    return;
  }
  const btn = document.getElementById(pending ? 'acct-nudge-resend' : 'acct-nudge-send');
  const idle = pending ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backup.ui.var.4cb41882cb", { defaultValue: "Resend" }) : ('Resend')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backup.ui.var.e965245bbf", { defaultValue: "Send link" }) : ('Send link'));
  if (btn) { btn.disabled = true; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backup.text.assigned.d46cd87b67", { defaultValue: "Sending…" }) : ('Sending…')); }
  try { localStorage.setItem(BACKUP_ACCT_NUDGE_KEY, '1'); } catch (_) {}
  if (!pending) { try { if (window.flTrack) flTrack('signup_started', { source: _acctSignupSource }); } catch (_) {} }
  try {
    const sb = window.__supabase;
    if (!sb || !sb.auth) throw new Error('auth unavailable');
    // Turnstile (js/turnstile.js); Cancel on the quick check just re-arms the button.
    let captchaToken;
    try { captchaToken = window.flCaptcha ? await window.flCaptcha() : undefined; }
    catch (_) { if (btn) { btn.disabled = false; btn.textContent = idle; } return; }
    const { error } = await sb.auth.signInWithOtp({
      email: email,
      options: { emailRedirectTo: ACCT_WELCOME_URL, shouldCreateUser: true, captchaToken }
    });
    if (error) throw error;
    try { localStorage.setItem(ACCT_PENDING_KEY, JSON.stringify({ email, at: new Date().toISOString(), shows: pending ? pending.shows || 0 : 0 })); } catch (_) {}
    _acctCheckEmailBanner(email, pending ? flMsg('ui.bkp.sent_again', null, "Sent again") : flMsg('ui.bkp.check_email', null, "Check your email"));
  } catch (e) {
    // A resend that fails (e.g. asked again within a minute): say so, keep the reminder.
    if (pending) { if (btn) { btn.disabled = false; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backup.text.assigned.a0389b1a2c", { defaultValue: "Try again in a minute" }) : ('Try again in a minute')); } return; }
    // Auth unavailable / send failed → hand off to the tested signup page.
    try { window.location.assign('/pro/'); } catch (_) { window.location.href = '/pro/'; }
  }
}

// Create a free account: what it's for, the email, then agree-by-action consent, mirroring /pro's 16+/Terms/Privacy
// checkbox (the Privacy Policy itself discloses the lifecycle/product emails + unsubscribe).
function _acctCaptureBanner(title, lead) {
  _acctNotice(title,
    `<p>${lead}</p>`
    + `<label>${flMsg('ui.cli.col_email', null, "Email")}<input id="acct-nudge-email" type="email" inputmode="email" autocomplete="email" placeholder="${flMsg('ui.tt.work_email_placeholder', null, "name@company.com")}" oninput="this.classList.remove('err')" onkeydown="if(event.key==='Enter'){event.preventDefault();_acctNudgeSend();}"></label>`
    + `<p class="fine">${flMsg('ui.bkp.consent_lead', null, "By creating an account you confirm you're 16+ and agree to our")} `
    + `<a href="http://localhost:60000/terms" target="_blank" rel="noopener">${flMsg('ui.bkp.terms', null, "Terms")}</a> ${flMsg('ui.rv.and', null, "and")} `
    + `<a href="http://localhost:60000/privacy" target="_blank" rel="noopener">${flMsg('ui.bkp.privacy_policy', null, "Privacy Policy")}</a> `
    + `${flMsg('ui.bkp.consent_tail', null, "(incl. occasional product emails, unsubscribe anytime).")}</p>`,
    `<button class="btn btn-secondary" onclick="_acctNudgeDismiss()">${flMsg('ui.fb.win_not_now', null, "Not now")}</button>`
    + `<button id="acct-nudge-send" class="btn btn-primary" onclick="_acctNudgeSend()">${flMsg('ui.bkp.send_link', null, "Send link")}</button>`);
}

// Anything of the user's own to lose: a formula, ingredient, batch, sample or test report.
function _backupHasOwnData() {
  const d = (typeof db !== 'undefined' && db) || {};
  return ['formulations', 'ingredients', 'batches', 'samples', 'testResults'].some(k => Array.isArray(d[k]) && d[k].length > 0);
}

// Called by the nudge heartbeat (js/nudges.js: 6 s after boot, then every 45 s).
// Shows at most one banner, and only when flNudgeOk says the moment is right.
function backupCheck() {
  // The Tour is a sample lab on its own storage: none of these notices apply.
  if (typeof flIsTour === 'function' && flIsTour()) return;
  // Pro users with cloud sync enabled have their data backed up to Supabase —
  // the "data lives only in this browser" warning doesn't apply to them.
  // Check the fv_tier cookie too, not just db.entitlement: this runs at startup
  // BEFORE js/pro/index.js finishes booting and sets entitlement.tier='pro', so
  // on a fresh load a cloud user would otherwise still see the banner. The
  // cookie is the synchronous, authoritative tier hint. (Local-only Pro mode is
  // genuinely browser-only, so the warning still applies there.)
  var _isPro = false;
  try {
    var tier = (typeof db !== 'undefined' && db && db.entitlement && db.entitlement.tier);
    var cookiePro = /(?:^|;\s*)fv_tier=pro(?:\s*;|\s*$)/.test(document.cookie || '');
    var localMode = (typeof flIsLocalMode === 'function' ? flIsLocalMode() : localStorage.getItem('formlab_pro_local_mode') === '1');
    _isPro = (tier === 'pro' || cookiePro);
    // Non-local Pro: cloud-synced + backed up, so NO banner at all.
    if (_isPro && !localMode) return;
    // Pro in LOCAL mode falls through: its data genuinely IS browser-only, so the
    // data-safety notices still apply — BUT it must never see the "upgrade to Pro"
    // nudge (#3) or the upgrade clause (#4). It's already Pro. Gated via _isPro below.
  } catch (_) {}
  // Busy (guide or Tour running, a dialog, a nudge already up, typing, just closed
  // one): nothing now; the heartbeat offers it again later (deferred, not lost).
  const _ok = (kind) => typeof flNudgeOk !== 'function' || flNudgeOk(kind);
  if (!_ok('safety')) return;
  // 0) Opened from a link shared at work. Ahead of the storage notice (a banner nobody dismisses would block it
  //    for good), and it says the same thing: work stays in this browser. The notice follows on a later check.
  const _acctDue = typeof flNudgeRepeatOk === 'function' ? flNudgeRepeatOk(BACKUP_ACCT_NUDGE_KEY, BACKUP_GROWTH_MAX_SHOWS) : !localStorage.getItem(BACKUP_ACCT_NUDGE_KEY);
  if (!_isPro && _acctDue && !_acctHasAccount() && _acctFromSharedLink() && _ok('growth')) {
    if (performance.now() < ACCT_SHARED_DELAY_MS) return;
    _acctSignupSource = 'shared_link_nudge';
    if (typeof flNudgeShown === 'function') { flNudgeShown('growth'); flNudgeRepeatShown(BACKUP_ACCT_NUDGE_KEY, BACKUP_GROWTH_IGNORED_D); }
    try {
      if (!localStorage.getItem('fl_shared_nudge_seen')) {
        localStorage.setItem('fl_shared_nudge_seen', '1');
        if (window.flTrack) flTrack('nudge_shown', { nudge: 'shared_link' });
      }
    } catch (_) {}
    _acctCaptureBanner(
      flMsg('ui.bkp.shared_title', null, "Trying TTLab with your team?"),
      `${flMsg('ui.bkp.shared_intro', null, "On Free, each person's work stays in their own browser.")} `
      + `${flMsg('ui.bkp.shared_cta', null, 'Create a free account, or <a href="#" onclick="_acctTeamTrial();return false">try Team free for 14 days</a>:')} `
      + `${flMsg('ui.bkp.shared_tail', null, "one shared workspace for your group, no card.")}`
    );
    return;
  }
  // 1) One-time first-run data-safety notice. Once per visit until answered:
  //    another banner or a reload used to bring it straight back (dogfood
  //    11 Dec: twice in a new user's first minutes).
  const _safari = _backupSafariErases();
  if (_safari && localStorage.getItem(BACKUP_NOTICE_KEY) && !localStorage.getItem(BACKUP_SAFARI_KEY)) {
    try { localStorage.removeItem(BACKUP_NOTICE_KEY); } catch (_) {}
  }
  let _noticeShownThisVisit = false;
  try { _noticeShownThisVisit = sessionStorage.getItem(BACKUP_NOTICE_KEY + '_visit') === '1'; } catch (_) {}
  if (!localStorage.getItem(BACKUP_NOTICE_KEY) && _noticeShownThisVisit) return;   // unanswered: nothing else this visit
  // Nothing to lose yet (dogfood 11 Dec: a brand-new workspace got it on top of the welcome card): wait for a record.
  if (!localStorage.getItem(BACKUP_NOTICE_KEY) && !_backupHasOwnData()) return;
  if (!localStorage.getItem(BACKUP_NOTICE_KEY)) {
    try { sessionStorage.setItem(BACKUP_NOTICE_KEY + '_visit', '1'); } catch (_) {}
    _backupBanner(
      // The app keeps its own storage, so it opens empty: the copy moves by Export here, Import JSON there.
      _safari
        ? `${flMsg('ui.bkp.safari_strong', null, "<strong>Your data is only stored in this browser, and Safari erases it after 7 days without a visit.</strong>")} `
          + `${flMsg('ui.bkp.safari_add', null, "To keep it, add TTLab to your")} ${/iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.maxTouchPoints > 1
              ? flMsg('ui.bkp.home_screen', null, "Home Screen (Share › Add to Home Screen)") : flMsg('ui.bkp.dock', null, "Dock (File › Add to Dock)")}. `
          + `${flMsg('ui.bkp.safari_export', null, "The app starts empty, so Export here and use Import JSON in its Settings › Data.")}`
        : `${flMsg('ui.bkp.local_strong', null, "<strong>Your data is only stored in this browser.</strong> Clearing browser data will")} `
          + `${flMsg('ui.bkp.local_erase', null, "erase all TTLab data — on-device Backups included. Export a JSON file for a copy that survives.")}`,
      `<button ${_BKP_PRIMARY} onclick="_backupExportNow()">${flMsg('ui.find.export', null, "Export")}</button>`
      + `<button ${_BKP_GHOST} onclick="_backupNoticeAck()">${flMsg('ui.common.got_it', null, "Got it")}</button>`
    );
    return;
  }
  // 1b) Sent a link earlier, still no account on this browser: remind (with Resend) once per visit.
  const _pend = _acctPending();
  if (_pend && _acctHasAccount()) { try { localStorage.removeItem(ACCT_PENDING_KEY); } catch (_) {} }
  else if (_pend && _pend.email && (_pend.shows || 0) < ACCT_PENDING_MAX
      && Date.now() - Date.parse(_pend.at) < ACCT_PENDING_DAYS * 86400000) {
    let seen = false;
    try { seen = sessionStorage.getItem(ACCT_PENDING_KEY + '_seen') === '1'; } catch (_) {}
    if (!seen) {
      try {
        sessionStorage.setItem(ACCT_PENDING_KEY + '_seen', '1');
        localStorage.setItem(ACCT_PENDING_KEY, JSON.stringify({ ..._pend, shows: (_pend.shows || 0) + 1 }));
      } catch (_) {}
      _acctCheckEmailBanner(_pend.email, flMsg('ui.bkp.account_waiting', null, "Your account is waiting"));
      return;
    }
  }
  // 2) Free-account capture — an engaged, ANONYMOUS Free user (no account yet).
  //    Getting their email into the never-paid nurture funnel is the TOP of the
  //    Free→Pro path (the day-10 lifecycle email carries the upgrade push), so it
  //    outranks the Pro backup nudge below. Signed-in Free users already have an
  //    account → they skip this and fall through to the backup nudge.
  if (_acctDue && !_acctHasAccount() && _backupTotalRecords() >= BACKUP_ACCT_NUDGE_MIN && _ok('growth')) {
    if (typeof flNudgeShown === 'function') { flNudgeShown('growth'); flNudgeRepeatShown(BACKUP_ACCT_NUDGE_KEY, BACKUP_GROWTH_IGNORED_D); }
    try {
      if (!localStorage.getItem(BACKUP_ACCT_NUDGE_KEY + '_seen')) {
        localStorage.setItem(BACKUP_ACCT_NUDGE_KEY + '_seen', '1');
        if (window.flTrack) flTrack('nudge_shown', { nudge: 'account_capture' });
      }
    } catch (_) {}
    _acctCaptureBanner(
      flMsg('ui.tt.create_free_account', null, "Create a free account"),
      `${flMsg('ui.bkp.capture_lead', null, "Get tips and product updates. No card, and your work stays on this device. We email you a link to finish.")}`
    );
    return;
  }
  // 3) Pro cloud-backup nudge — a Free user whose lab has grown past a threshold.
  //    Shown once (BACKUP_PRO_NUDGE_KEY). Non-local Pro exits above; the !_isPro
  //    guard also excludes Pro users running in LOCAL mode (already paying — don't
  //    nudge them to "upgrade to Pro"). So this only reaches genuinely-Free users.
  const _proDue = typeof flNudgeRepeatOk === 'function' ? flNudgeRepeatOk(BACKUP_PRO_NUDGE_KEY, BACKUP_GROWTH_MAX_SHOWS) : !localStorage.getItem(BACKUP_PRO_NUDGE_KEY);
  if (!_isPro && _proDue) {
    const _rec = _backupTotalRecords();
    if (_rec >= BACKUP_PRO_NUDGE_MIN && _ok('growth')) {
      if (typeof flNudgeShown === 'function') { flNudgeShown('growth'); flNudgeRepeatShown(BACKUP_PRO_NUDGE_KEY, BACKUP_GROWTH_IGNORED_D); }
      try {
        if (!localStorage.getItem(BACKUP_PRO_NUDGE_KEY + '_seen')) {
          localStorage.setItem(BACKUP_PRO_NUDGE_KEY + '_seen', '1');
          if (window.flTrack) flTrack('nudge_shown', { nudge: 'pro_backup' });
        }
      } catch (_) {}
      _backupBanner(
        `${flMsg('ui.bkp.growing_lead', { n: _rec }, "<strong>Your lab is growing.</strong> All {{n}} of your records live only in this browser —")} `
        + `${flMsg('ui.bkp.growing_cloud', null, "clear your cache and they're gone. TTLab Pro backs everything up to the cloud automatically")} `
        + `${flMsg('ui.bkp.growing_sync', null, "and syncs every device.")} <span style="color:#86efac;font-weight:600;white-space:nowrap">${flMsg('ui.bkp.guarantee', null, "&#10003; 14-day money-back guarantee")}</span>`,
        `<button ${_BKP_PRIMARY} onclick="_backupProNudgeCta()">${flMsg('ui.bkp.see_pro', null, "See Pro")}</button>`
        + `<button ${_BKP_GHOST} onclick="_backupProNudgeDismiss()">${flMsg('ui.fb.win_not_now', null, "Not now")}</button>`
      );
      return;
    }
  }
  // 4) Periodic backup reminder — only with real data, and respect snooze.
  if (_backupTotalRecords() === 0) return;
  const sinceExport = _backupDaysSince(localStorage.getItem(BACKUP_LAST_EXPORT));
  const sinceSnooze = _backupDaysSince(localStorage.getItem(BACKUP_SNOOZE_KEY));
  const sinceShown  = _backupDaysSince(localStorage.getItem(BACKUP_REMIND_SHOWN_KEY));
  if (sinceExport >= BACKUP_INTERVAL_DAYS && sinceSnooze >= BACKUP_SNOOZE_DAYS && sinceShown >= 1) {
    try { localStorage.setItem(BACKUP_REMIND_SHOWN_KEY, new Date().toISOString()); } catch (_) {}
    const lead = localStorage.getItem(BACKUP_LAST_EXPORT)
      ? flMsg('ui.bkp.lead_while', null, "It's been a while since your last backup.")
      : flMsg('ui.bkp.lead_never', null, "You haven't exported a backup yet.");
    _backupBanner(
      `<strong>${lead}</strong> ${flMsg('ui.bkp.remind_body', null, "Your TTLab data — on-device Backups included — lives only in this browser.")} `
      + `${flMsg('ui.bkp.remind_export', null, "Export a JSON file for an off-device copy")}${_isPro ? '.' : ', ' + flMsg('ui.bkp.remind_upgrade', null, "or upgrade to Pro for automatic cloud backups.")}`,
      `<button ${_BKP_PRIMARY} onclick="_backupExportNow()">${flMsg('ui.bkp.export_now', null, "Export now")}</button>`
      + `<button ${_BKP_GHOST} onclick="_backupSnooze()">${flMsg('ui.bkp.later', null, "Later")}</button>`
    );
  }
}
