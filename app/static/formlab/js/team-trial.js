var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// Self-serve Team trial (0270; docs/team/SELF_SERVE_TRIAL_DESIGN.md; TR-7 to TR-12)
// ------------------------------------------------------------
// Loaded by the app for everyone (Free with no account, a signed-in Free account, Pro). The owner of a Free or Pro
// account asks for a 14-day Team trial; the team-trial-request edge function runs the checks: all pass → the trial
// starts at once and the app reloads into Team; any fail → Jun reviews it within a business day.
// Someone with no account is asked to create one first; the form then opens by itself once they're signed in
// (localStorage fl_team_trial_intent, or a link with ?trial=team).
//
//   flTeamTrialFill(box, user?)   fill a Settings row: Try Team, or the state of their request
//   flOpenTeamTrial()             the form (or, signed out, the create-an-account step)
// ============================================================
(function () {
  'use strict';
  var INTENT = 'fl_team_trial_intent';
  var COUNTRIES = 'AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PR PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS XK YE ZA ZM ZW'.split(' ');
  // What they formulate (optional, not a check): the question localhost:60000's Talk to the founder form also asks.
  var FORMULATES = ['Coatings and paints', 'Adhesives and sealants', 'Personal care and cosmetics', 'Fragrance', 'Food and beverage',
    'Pharma', 'Agrochemicals', 'Lubricants', 'Inks', 'Candles and soap', 'Other'];
  var WHY = {
    get waiting() { return flMsg('ui.tt.why_waiting', null, "Your earlier request is still being reviewed."); }, get 'too-soon'() { return flMsg('ui.tt.why_too_soon', null, "You just sent a request. Try again in a few minutes."); },
    get 'already-team'() { return flMsg('ui.tt.why_already_team', null, "This account is already on Team."); }, get off() { return flMsg('ui.tt.why_off_pre', null, "Team trials can’t be started here right now. Write to") + ' support@Zotlab.cn.' },
    get 'missing-field'() { return flMsg('ui.tt.why_missing_field', null, "Fill in your name, the company, website, and country."); }, get terms() { return flMsg('ui.tt.why_terms', null, "Agree to the Terms to continue."); },
    get 'no-account'() { return flMsg('ui.tt.why_no_account_pre', null, "This account can’t start a Team trial. Write to") + ' support@Zotlab.cn.' },
  };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function day(iso) { try { return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }); } catch (_) { return ''; } }
  function sb() {
    return new Promise(function (res) {
      var n = 0;
      (function wait() { if (window.__supabase) return res(window.__supabase); if (n++ > 80) return res(null); setTimeout(wait, 100); })();
    });
  }
  async function session() {
    var c = await sb(); if (!c) return null;
    try { var r = await c.auth.getSession(); return (r && r.data && r.data.session) || null; } catch (_) { return null; }
  }
  async function offer() {
    var c = await sb(); if (!c) return null;
    try { var r = await c.rpc('fl_team_trial_offer'); return r && !r.error ? r.data : null; } catch (_) { return null; }
  }
  // Their request settles it, unless it was declined over a personal email (0288): then the way on is a work one.
  function settled(o) { return !!(o && o.request && !o.request.needWorkEmail && !o.request.retry); }
  function local() { try { return typeof flIsLocalMode === 'function' && flIsLocalMode(); } catch (_) { return false; } }

  // A Settings row. user: the Pro module's user ({ isShared }) when it has one.
  window.flTeamTrialFill = async function (box, user) {
    if (!box || local() || (user && user.isShared)) return;
    var s = await session();
    if (!s) return;
    var o = await offer();
    if (!o || !box.isConnected) return;
    var q = o.request, inner = '';
    if (q && q.status === 'review') {
      inner = '<div><div class="settings-tab-row-label">' + flMsg('ui.tt.requested_label', null, "Team trial requested") + '</div>' +
        '<div class="settings-tab-row-desc">' + flMsg('ui.tt.requested_desc', { company: esc(q.company) }, "We’ll review your request for {{company}} within one business day and email you.") + '</div></div>';
    } else if (o.show && q && (q.needWorkEmail || q.retry)) {
      inner = '<div><div class="settings-tab-row-label">' + (q.retry ? flMsg('ui.tt.try_team_again', null, "Try TTLab Team again") : flMsg('ui.tt.use_work_email_try_again', null, "Use your work email to try again")) + '</div>' +
        '<div class="settings-tab-row-desc">' + (q.retry ? flMsg('ui.tt.retry_desc', null, "Your sign-in email has changed, so you can ask for a Team trial again.")
          : flMsg('ui.tt.need_work_desc', null, "We couldn’t start your Team trial with a personal email address.")) + '</div></div>' +
        '<button class="btn btn-team btn-sm" type="button" data-fl-team-trial>' + (q.retry ? flMsg('ui.tt.try_free', null, "✦ Try Team free") : flMsg('ui.tt.use_work_email', null, "Use work email")) + '</button>';
    } else if (q && q.status === 'declined') {
      inner = '<div><div class="settings-tab-row-label">' + flMsg('ui.tt.row_trial_label', null, "Team trial") + '</div>' +
        '<div class="settings-tab-row-desc">' + flMsg('ui.tt.declined_desc', { date: esc(day(q.at)) }, "We couldn’t start a trial from your request of {{date}}. To talk about Team, write to") + ' <a href="mailto:support@Zotlab.cn" style="color:var(--primary)">support@Zotlab.cn</a>.</div></div>';
    } else if (o.show && !q) {
      inner = '<div><div class="settings-tab-row-label">' + flMsg('ui.tt.row_team_heading', null, "TTLab Team") + '</div>' +
        '<div class="settings-tab-row-desc">' + flMsg('ui.tt.row_team_desc', null, "Roles, review and release, audit trail, and client walls for your whole lab. Free for 14 days, no card.") + '</div></div>' +
        '<button class="btn btn-team btn-sm" type="button" data-fl-team-trial>' + flMsg('ui.tt.try_free', null, "✦ Try Team free") + '</button>';
    }
    if (!inner) { box.hidden = true; return; }
    box.className = 'settings-tab-row';
    box.style.borderTop = '1px solid var(--border)';
    box.innerHTML = inner;
    box.hidden = false;
    var b = box.querySelector('[data-fl-team-trial]');
    if (b) b.addEventListener('click', function () { window.flOpenTeamTrial(); });
  };

  // The sign-up intent is used up only when the form is sent or closed, never on a page load that leaves at once (4 Dec:
  // after sign-up the app first loads the Pro shell, which sends a never-paid account on to the Free app; the intent
  // was spent there and the form never showed).
  // The intent on the account (pro/index.html, sign-up from Try Team): any device. Cleared with the local one.
  var acctIntent = false;
  function wantsByAccount(user) {
    var m = (user && user.user_metadata) || {};
    return m.fl_trial === 'team' && user.created_at && Date.now() - Date.parse(user.created_at) < 3 * 864e5;
  }
  function spent() {
    try { localStorage.removeItem(INTENT); } catch (_) {}
    if (acctIntent) { acctIntent = false; sb().then(function (c) { if (c) c.auth.updateUser({ data: { fl_trial: null } }).catch(function () {}); }); }
  }
  var leaving = false;
  window.addEventListener('pagehide', function () { leaving = true; });
  window.addEventListener('beforeunload', function () { leaving = true; });
  function backdrop(id, inner, maxW, onClose) {
    var old = document.getElementById(id); if (old) old.remove();
    var el = document.createElement('div');
    el.className = 'modal-backdrop';
    el.id = id;
    el.innerHTML = '<form class="modal" style="max-width:' + (maxW || 460) + 'px" onclick="event.stopPropagation()" novalidate>' + inner + '</form>';
    var down = null;
    el.addEventListener('mousedown', function (e) { down = e.target; });
    var close = function () { el.remove(); document.removeEventListener('keydown', onEsc, true); if (onClose) onClose(); };
    // Esc closes it like the app's other dialogs (8 Dec: it had none; a popup open inside it answers Esc first).
    var onEsc = function (e) {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (!el.isConnected) { document.removeEventListener('keydown', onEsc, true); return; }
      e.preventDefault(); e.stopImmediatePropagation(); close();
    };
    document.addEventListener('keydown', onEsc, true);
    el.addEventListener('click', function (e) { if (e.target === el && down === el) close(); });
    document.body.appendChild(el);
    // Any [data-close], also one put in later (Done after a request): the form stops clicks reaching el, so listen on it.
    el.querySelector('form').addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-close]')) close(); });
    return el;
  }
  var HEAD = function (t) { return '<div class="modal-header"><h3>' + t + '</h3><button class="fl-modal-x" type="button" data-close aria-label="' + flMsg('ui.common.close', null, "Close") + '">✕</button></div>'; };

  function note(html) {
    backdrop('fl-team-trial-backdrop', HEAD(flMsg('ui.tt.note_title', null, "TTLab Team trial")) + '<div class="modal-body" style="font-size:13px;line-height:1.5"><p style="margin:0">' + html + '</p></div>' +
      '<div class="modal-footer" style="justify-content:flex-end"><button class="btn btn-primary" type="button" data-close>' + flMsg('ui.tt.ok', null, "OK") + '</button></div>', 420);
  }

  // No account yet: create one (free), and the form opens by itself afterwards.
  function signUpFirst() {
    var el = backdrop('fl-team-trial-backdrop', HEAD(flMsg('ui.tt.trial_title', null, "Try TTLab Team free for 14 days")) +
      '<div class="modal-body" style="font-size:13px;line-height:1.5">' +
        '<p style="margin:0 0 8px">' + flMsg('ui.tt.your_lab_gets', null, "Your lab gets:") + '</p>' +
        '<ul style="margin:0 0 12px;padding-left:18px;line-height:1.7">' +
          '<li>' + flMsg('ui.tt.signup_seats_line', null, "<strong>3 paid seats</strong>: you and two teammates who formulate, test, or review") + '</li>' +
          '<li>' + flMsg('ui.tt.viewer_seats_line', null, "<strong>Free viewer seats</strong> for people who only need to read") + '</li>' +
          '<li>' + flMsg('ui.tt.lab_features_line', null, "Lab roles, review and release, audit trail, and client walls") + '</li>' +
        '</ul>' +
        '<p style="margin:0 0 10px">' + flMsg('ui.tt.signup_no_card', null, "No card needed. When the trial ends, buy Team to keep going, or the workspace turns read-only.") + '</p>' +
        '<p style="margin:0 0 10px">' + flMsg('ui.tt.first_step', null, "<strong>First step: a free TTLab account.</strong> Use your work email. The trial form opens as soon as you’re signed in.") + '</p>' +
        '<p style="margin:0;color:var(--text-muted)">' + flMsg('ui.tt.signup_local_data', null, "What you’ve made on this device comes with you: you’ll be asked to add it to the cloud.") + '</p>' +
      '</div>' +
      '<div class="modal-footer" style="justify-content:flex-end;gap:8px;flex-wrap:wrap">' +
        '<button class="btn btn-secondary" type="button" id="fl-tt-signin">' + flMsg('ui.tt.i_have_account', null, "I have an account") + '</button>' +
        '<button class="btn btn-primary" type="submit">' + flMsg('ui.tt.create_free_account', null, "Create a free account") + '</button>' +
      '</div>');
    var mark = function () { try { localStorage.setItem(INTENT, String(Date.now())); } catch (_) {} };
    el.querySelector('#fl-tt-signin').addEventListener('click', function () {
      mark(); if (typeof goSigninFromFree === 'function') goSigninFromFree(); else location.assign('/signin/');
    });
    el.querySelector('form').addEventListener('submit', function (e) { e.preventDefault(); mark(); location.assign('/pro/?trial=team'); });
  }

  // Declined over a personal email (0288): move the account to a work address, then the form opens again. The same check
  // as Settings › Change email (js/pro/index.js proChangeEmail, which the Free app doesn't load): the current password,
  // then a link to both addresses.
  var PERSONAL = /^((gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|gmx|yandex|proton|protonmail|zoho|qq|163|126|foxmail|sina|naver)\.|(me|mac|mail)\.com$)/;
  function workEmail(c, user) {
    var now = String(user.email || '').toLowerCase(), pend = user.new_email || '';
    var field = 'display:block;width:100%;box-sizing:border-box;margin-top:4px', lab = 'display:block;font-size:13px;font-weight:600;margin:0 0 12px';
    var el = backdrop('fl-team-trial-backdrop', HEAD(flMsg('ui.tt.work_email_title', null, "Use your work email")) +
      '<div class="modal-body" style="font-size:13px;line-height:1.5">' +
        '<p style="margin:0 0 14px">' + flMsg('ui.tt.work_email_intro', { email: esc(now) }, "Team trials need a work email. You sign in with <strong translate=\"no\">{{email}}</strong>. Change it here, and your account and data stay the same.") + '</p>' +
        (pend ? '<p style="margin:0 0 14px">' + flMsg('ui.tt.links_sent', { email: esc(pend) }, "Links already sent for <strong translate=\"no\">{{email}}</strong>. Click the one in each inbox to finish.") + '</p>' : '') +
        '<label style="' + lab + '">' + flMsg('ui.tt.work_email_label', null, "Work email") + '<input id="fl-tt-work" class="form-input" type="email" autocomplete="email" placeholder="' + flMsg('ui.tt.work_email_placeholder', null, "name@company.com") + '" style="' + field + '" value="' + esc(pend) + '"></label>' +
        '<input type="email" autocomplete="username" value="' + esc(now) + '" readonly tabindex="-1" aria-hidden="true" style="position:absolute;opacity:0;pointer-events:none;width:1px;height:1px">' +
        '<label style="' + lab + '">' + flMsg('ui.tt.current_password', null, "Current password") + '<input id="fl-tt-pw" class="form-input" type="password" autocomplete="current-password" style="' + field + '"></label>' +
        '<div id="fl-tt-msg" role="alert" style="font-size:12px;min-height:16px;color:var(--danger, #dc2626)"></div>' +
      '</div>' +
      '<div class="modal-footer" style="justify-content:flex-end;gap:8px">' +
        '<button class="btn btn-secondary" type="button" data-close>' + flMsg('ui.tt.cancel', null, "Cancel") + '</button>' +
        '<button class="btn btn-primary" type="submit" id="fl-tt-send">' + flMsg('ui.tt.send_links', null, "Send links") + '</button>' +
      '</div>', 420);
    var $ = function (id) { return el.querySelector('#' + id); };
    $('fl-tt-work').focus();
    var busy = false;
    el.querySelector('form').addEventListener('submit', async function (e) {
      e.preventDefault();
      if (busy) return;
      var nw = $('fl-tt-work').value.trim().toLowerCase(), pw = $('fl-tt-pw').value, msg = $('fl-tt-msg'), go = $('fl-tt-send');
      var say = function (t) { msg.textContent = t; };
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nw)) return say(flMsg('ui.tt.err_work_email', null, "Enter your work email."));
      if (PERSONAL.test(nw.split('@')[1]) || nw.split('@')[1] === now.split('@')[1]) return say(flMsg('ui.tt.err_personal_email', null, "That’s a personal email address. Use the one your company gave you."));
      if (!pw) return say(flMsg('ui.tt.err_password', null, "Enter your current password."));
      busy = true; go.disabled = true; go.textContent = flMsg('ui.tt.sending', null, "Sending…"); say('');
      var err = '';
      try {
        var token, stop = false;
        try { token = window.flCaptcha ? await window.flCaptcha() : undefined; } catch (_) { stop = true; }
        if (!stop) {
          var re = await c.auth.signInWithPassword({ email: now, password: pw, options: { captchaToken: token } });
          if (re.error) err = /captcha/i.test(re.error.message || '') ? flMsg('ui.tt.err_captcha', null, "Couldn’t confirm you’re human. Reload and try again.")
            : /invalid login/i.test(re.error.message || '') ? flMsg('ui.tt.err_bad_password', null, "That password isn’t right. Never set one? Use “Forgot password” on the sign-in page.") : flMsg('ui.tt.err_check_password', null, "Couldn’t check your password. Try again.");
          else {
            var up = await c.auth.updateUser({ email: nw }, { emailRedirectTo: location.origin + '/signin/?email_change=1' });
            if (up.error) err = /already been registered|already exists|already in use/i.test(up.error.message || '') ? flMsg('ui.tt.email_has_account', null, "That address already has a TTLab account. Sign in with it to ask for a trial.")
              : /rate limit|too many|for security purposes/i.test(up.error.message || '') ? flMsg('ui.tt.err_too_many_emails', null, "Too many emails sent. Wait a few minutes and try again.") : flMsg('ui.tt.err_send_links', null, "Couldn’t send the links. Try again.");
          }
        }
        if (!stop && !err) {
          try { localStorage.setItem(INTENT, String(Date.now())); } catch (_) {}   // the form opens by itself once the address has changed
          el.querySelector('.modal-body').innerHTML = '<p style="margin:0 0 10px">' + flMsg('ui.tt.links_sent_both', { now: esc(now), nw: esc(nw) }, "We sent a link to <strong translate=\"no\">{{now}}</strong> and one to <strong translate=\"no\">{{nw}}</strong>. Click both to change your email.") + '</p>' +
            '<p style="margin:0">' + flMsg('ui.tt.email_changed_next', null, "Then open TTLab again to ask for your Team trial.") + '</p>';
          el.querySelector('.modal-footer').innerHTML = '<button class="btn btn-primary" type="button" data-close>' + flMsg('ui.common.done', null, "Done") + '</button>';
          return;
        }
      } catch (_) { err = flMsg('ui.tt.err_send_links', null, "Couldn’t send the links. Try again."); }
      say(err); go.textContent = flMsg('ui.tt.send_links', null, "Send links"); go.disabled = false; busy = false;
    });
  }

  window.flOpenTeamTrial = async function () {
    var s = await session();
    if (!s || !s.user) return signUpFirst();
    var c = await sb();
    var o = await offer();
    if (o && o.request && o.request.status === 'review') { spent(); return note(flMsg('ui.tt.request_reviewing', { company: esc(o.request.company) }, "Your request for {{company}} is being reviewed. We’ll email you within one business day.")); }
    if (o && !o.show) { spent(); return note(o.on === false ? WHY.off : flMsg('ui.tt.why_on_team', null, "This account can’t start a Team trial: it’s already on Team, or it works in a Team workspace. Questions? Write to") + ' <a href="mailto:support@Zotlab.cn">support@Zotlab.cn</a>.'); }
    // The address as the server has it now: the session keeps the old one for a while after a change.
    var me = s.user;
    if (o && o.request && (o.request.needWorkEmail || o.request.retry)) {
      try { var gu = await c.auth.getUser(); me = (gu && gu.data && gu.data.user) || me; } catch (_) {}
      if (o.request.needWorkEmail) { spent(); return workEmail(c, me); }
    }
    var email = me.email || '', dom = (email.split('@')[1] || '').toLowerCase();
    var prof = null;
    try { var pr = await c.from('profiles').select('display_name').eq('id', s.user.id).maybeSingle(); prof = pr && pr.data; } catch (_) {}
    var org = '';
    try { var tr = await c.from('tenants').select('name, tier').eq('owner_id', s.user.id); org = ((tr && tr.data) || []).map(function (t) { return t.name; }).filter(function (n) { return n && n !== 'My Org'; })[0] || ''; } catch (_) {}
    // Seats as the server will set them (0236 core): at least 3, one per editor plus the owner, and enough that the
    // viewers fit in twice the paid seats. Counted from their own workspaces; 3 if that can't be read.
    var seats = 3;
    try {
      var wr = await c.from('workspaces').select('id').eq('owner_id', s.user.id);
      var ids = ((wr && wr.data) || []).map(function (w) { return w.id; });
      if (ids.length) {
        var mr = await c.from('workspace_members').select('user_id, role').in('workspace_id', ids).neq('user_id', s.user.id);
        var ed = {}, all = {};
        ((mr && mr.data) || []).forEach(function (m) { all[m.user_id] = 1; if (m.role === 'editor') ed[m.user_id] = 1; });
        var ne = Object.keys(ed).length, nv = Object.keys(all).length - ne;
        seats = Math.max(3, ne + 1, Math.ceil(nv / 2));
      }
    } catch (_) {}
    var seatWho = seats === 3 ? flMsg('ui.tt.seat_who_three', null, "you and two teammates who formulate, test, or review")
      : flMsg('ui.tt.seat_who_more', { n: seats - 1 }, "you and {{n}} teammates who formulate, test, or review (set by the people already in your workspace)");
    var names = null; try { names = new Intl.DisplayNames([navigator.language || 'en'], { type: 'region' }); } catch (_) {}
    var here = ''; try { here = new Intl.Locale(navigator.language || 'en-US').maximize().region || ''; } catch (_) {}
    var opts = COUNTRIES.map(function (k) { return { k: k, n: (names && names.of(k)) || k }; })
      .sort(function (a, b) { return a.n.localeCompare(b.n); })
      .map(function (x) { return '<option value="' + x.k + '"' + (x.k === here ? ' selected' : '') + '>' + esc(x.n) + '</option>'; }).join('');
    var field = 'display:block;width:100%;box-sizing:border-box;margin-top:4px';
    var lab = 'display:block;font-size:13px;font-weight:600;margin:0 0 12px';
    var opt = ' <span style="font-weight:400;color:var(--text-muted)">' + flMsg('ui.tt.optional', null, "(optional)") + '</span>';
    var el = backdrop('fl-team-trial-backdrop', HEAD(flMsg('ui.tt.trial_title_form', null, "Try TTLab Team free for 14 days")) +
      '<div class="modal-body" style="font-size:13px;line-height:1.5">' +
        '<p style="margin:0 0 8px">' + flMsg('ui.tt.workspace_becomes', null, "Your workspace becomes a Team workspace, with:") + '</p>' +
        '<ul style="margin:0 0 12px;padding-left:18px;line-height:1.7">' +
          '<li><strong>' + flMsg('ui.tt.paid_seats_line', { n: seats }, "{{n}} paid seats") + '</strong>: ' + seatWho + '</li>' +
          '<li>' + flMsg('ui.tt.viewer_seats_line', null, "<strong>Free viewer seats</strong> for people who only need to read") + '</li>' +
          '<li>' + flMsg('ui.tt.lab_features_line', null, "Lab roles, review and release, audit trail, and client walls") + '</li>' +
        '</ul>' +
        '<p style="margin:0 0 14px;color:var(--text-muted)">' + flMsg('ui.tt.form_keep_note', null, "Your data and teammates stay. No card needed. When the trial ends, buy Team to keep going, or the workspace turns read-only.") + '</p>' +
        '<label style="' + lab + '">' + flMsg('ui.tt.your_name', null, "Your name") + '<input id="fl-tt-name" class="form-input" type="text" maxlength="120" autocomplete="name" style="' + field + '" value="' + esc((prof && prof.display_name) || '') + '"></label>' +
        '<label style="' + lab + '">' + flMsg('ui.tt.company_name', null, "Company name") + '<input id="fl-tt-company" class="form-input" type="text" maxlength="200" autocomplete="organization" style="' + field + '" value="' + esc(org) + '"></label>' +
        '<label style="' + lab + '">' + flMsg('ui.tt.company_website', null, "Company website") + '<input id="fl-tt-site" class="form-input" type="text" maxlength="300" inputmode="url" autocomplete="url" placeholder="' + esc(dom || 'example.com') + '" style="' + field + '" value="' + esc(dom) + '"></label>' +
        '<label style="' + lab + '">' + flMsg('ui.tt.country', null, "Country") + '<select id="fl-tt-country" class="form-input" style="' + field + '">' + (here ? '' : '<option value="">' + flMsg('ui.tt.choose', null, "Choose…") + '</option>') + opts + '</select></label>' +
        '<label style="' + lab + '">' + flMsg('ui.tt.formulates_label', null, "What do you formulate?") + opt + '<select id="fl-tt-formulates" class="form-input" style="' + field + '"><option value="">' + flMsg('ui.tt.choose', null, "Choose…") + '</option>' +
          FORMULATES.map(function (x) {
            var l = x === 'Coatings and paints' ? flMsg('ui.tt.form_coatings', null, "Coatings and paints")
              : x === 'Adhesives and sealants' ? flMsg('ui.tt.form_adhesives', null, "Adhesives and sealants")
              : x === 'Personal care and cosmetics' ? flMsg('ui.tt.form_personal_care', null, "Personal care and cosmetics")
              : x === 'Fragrance' ? flMsg('ui.tt.form_fragrance', null, "Fragrance")
              : x === 'Food and beverage' ? flMsg('ui.tt.form_food', null, "Food and beverage")
              : x === 'Pharma' ? flMsg('ui.tt.form_pharma', null, "Pharma")
              : x === 'Agrochemicals' ? flMsg('ui.tt.form_agro', null, "Agrochemicals")
              : x === 'Lubricants' ? flMsg('ui.tt.form_lubricants', null, "Lubricants")
              : x === 'Inks' ? flMsg('ui.tt.form_inks', null, "Inks")
              : x === 'Candles and soap' ? flMsg('ui.tt.form_candles', null, "Candles and soap")
              : flMsg('ui.tt.form_other', null, "Other");
            return '<option value="' + esc(x) + '">' + esc(l) + '</option>';
          }).join('') + '</select></label>' +
        '<label style="' + lab + '">' + flMsg('ui.tt.your_role', null, "Your role") + opt + '<input id="fl-tt-role" class="form-input" type="text" maxlength="200" autocomplete="organization-title" placeholder="' + flMsg('ui.tt.role_placeholder', null, "R&amp;D manager") + '" style="' + field + '"></label>' +
        '<label style="display:flex;gap:8px;align-items:flex-start;margin:4px 0 0"><input id="fl-tt-terms" type="checkbox" style="margin-top:2px;width:auto;flex:none">' +
          '<span>' + flMsg('ui.tt.terms_agree', null, "I agree to the <a href=\"http://localhost:60000/terms\" target=\"_blank\" rel=\"noopener\" style=\"color:var(--primary)\">TTLab Terms</a> for my organization.") + '</span></label>' +
        '<div id="fl-tt-msg" role="alert" style="font-size:12px;min-height:16px;margin-top:10px;color:var(--danger, #dc2626)"></div>' +
      '</div>' +
      '<div class="modal-footer" style="justify-content:flex-end;gap:8px">' +
        '<button class="btn btn-secondary" type="button" data-close>' + flMsg('ui.tt.cancel', null, "Cancel") + '</button>' +
        '<button class="btn btn-team" type="submit" id="fl-tt-go">' + flMsg('ui.tt.start_trial', null, "✦ Start Team trial") + '</button>' +
      '</div>', 460, spent);
    var $ = function (id) { return document.getElementById(id); };
    var v = function (id) { return $(id).value.trim(); };
    // The button stays live (a disabled primary button looks the same here); a click says what's missing.
    var missing = function () {
      if (!v('fl-tt-name') || !v('fl-tt-company') || !v('fl-tt-site') || !$('fl-tt-country').value) return WHY['missing-field'];
      if (!$('fl-tt-terms').checked) return WHY.terms;
      return '';
    };
    (v('fl-tt-name') ? (v('fl-tt-company') ? $('fl-tt-site') : $('fl-tt-company')) : $('fl-tt-name')).focus();
    var busy = false;
    el.querySelector('form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var go = $('fl-tt-go'), msg = $('fl-tt-msg');
      if (busy) return;
      var gap = missing();
      if (gap) { msg.textContent = gap; return; }
      busy = true; go.disabled = true; go.textContent = flMsg('ui.tt.checking', null, "Checking…"); msg.textContent = '';
      var body = { action: 'request', name: v('fl-tt-name'), company: v('fl-tt-company'), website: v('fl-tt-site'), country: $('fl-tt-country').value,
                   formulates: $('fl-tt-formulates').value, role: v('fl-tt-role'), termsOk: true };
      var d = null;
      try { var r = await c.functions.invoke('team-trial-request', { body: body }); d = r && r.data; } catch (_) {}
      if (!d || !d.ok) {
        msg.textContent = (d && WHY[d.error]) || flMsg('ui.tt.err_send_request', null, "Couldn’t send that. Try again.");
        go.textContent = flMsg('ui.tt.start_trial', null, "✦ Start Team trial"); go.disabled = false; busy = false;
        return;
      }
      spent();
      if (d.status === 'started') {
        el.querySelector('.modal-body').innerHTML =
          '<p style="margin:0 0 10px">' + flMsg('ui.tt.trial_started', { date: esc(day(d.paidThrough)) }, "Your Team trial has started and runs until <strong>{{date}}</strong>.") + '</p>' +
          '<p style="margin:0 0 6px"><strong>' + flMsg('ui.tt.next_steps_heading', null, "Next:") + '</strong></p><ol style="margin:0 0 10px;padding-left:20px">' +
            '<li>' + flMsg('ui.tt.step_open_settings', null, "Open <strong>Settings → People → Manage Team</strong>. It opens the Team admin, where you invite people and give them roles.") + '</li>' +
            '<li>' + flMsg('ui.tt.step_admin_2fa', null, "The Team admin asks for an authenticator app code. The first time, it walks you through adding one.") + '</li></ol>' +
          '<p style="margin:0;color:var(--text-muted)">' + flMsg('ui.tt.steps_emailed', null, "We’ve emailed you these steps too.") + '</p>';
        el.querySelector('.modal-footer').innerHTML = '<button class="btn btn-team" type="button" id="fl-tt-open">' + flMsg('ui.tt.open_team_workspace', null, "Open my Team workspace") + '</button>';
        // The Free app runs signed-in Free accounts; Team runs in the full app (fv_tier=pro), as 4D's seat toast does.
        $('fl-tt-open').addEventListener('click', function () {
          document.cookie = 'fv_tier=pro; Path=/; Max-Age=31536000; SameSite=Lax';
          location.assign('/');
        });
      } else {
        el.querySelector('.modal-body').innerHTML = '<p style="margin:0">' + flMsg('ui.tt.request_received', { email: esc(email) }, "Thanks. We’ll review your request within one business day and email you at {{email}}.") + '</p>';
        el.querySelector('.modal-footer').innerHTML = '<button class="btn btn-primary" type="button" data-close>' + flMsg('ui.common.done', null, "Done") + '</button>';
        document.querySelectorAll('[data-fl-team-trial-row]').forEach(function (b) { window.flTeamTrialFill(b); });
        var pb = document.getElementById('pro-team-trial'); if (pb) window.flTeamTrialFill(pb);
      }
    });
  };

  // Back from sign-up or sign-in with the intent (or a ?trial=team link): open the form once, if this account may ask.
  async function resume() {
    var want = /[?&]trial=team\b/.test(location.search), at = 0;
    try { at = Number(localStorage.getItem(INTENT) || 0); } catch (_) {}
    if (want) { try { history.replaceState(null, '', location.pathname + location.hash); } catch (_) {} }
    var s = await session();
    acctIntent = !!(s && wantsByAccount(s.user));
    if (!want && !acctIntent && !(at && Date.now() - at < 864e5)) return;
    if (!s) { if (want) setTimeout(signUpFirst, 1200); return; }
    var o = await offer();
    if (o && o.show && o.request && o.request.needWorkEmail && !want) return;   // links not clicked yet: keep the intent, don't ask again
    if (!o || !o.show || settled(o)) { if (o) spent(); return; }
    setTimeout(function () { if (!leaving && !document.getElementById('fl-team-trial-backdrop')) window.flOpenTeamTrial(); }, 1500);
  }
  // The account menu's "Try Team free" line (Jun, 4 Dec): hidden until we know it applies. Signed out: always (the
  // create-an-account step comes first). Signed in: only when the server would offer it and nothing was asked yet.
  async function menuItem() {
    var b = document.getElementById('account-team-trial-btn');
    if (!b || local()) return;
    var s = await session(), show = !s;
    if (s) { var o = await offer(); show = !!(o && o.show && !settled(o)); }
    b.style.display = show ? '' : 'none';
  }
  window.flTeamTrialMenu = menuItem;

  // The Team line in Pro dialogs and the Discussion panel (Jun, 8 Dec: "change talk to founder to team trial
  // messaging"). Same rule as the account menu: signed out, the trial (an account comes first); signed in, the trial
  // when the server would offer it and nothing was asked yet; otherwise (trials off, already asked, on Team, local
  // mode) the "Talk to us about Team" form, as before. One answer per minute, so opening dialogs doesn't call again.
  var okAt = 0, okVal = null, okP = null;
  function trialOk() {
    if (local()) return Promise.resolve(false);
    if (okVal !== null && Date.now() - okAt < 6e4) return Promise.resolve(okVal);
    if (okP) return okP;
    okP = (async function () {
      var s = await session(), v = !s;
      if (s) { var o = await offer(); v = !!(o && o.show && !settled(o)); }
      okVal = v; okAt = Date.now(); okP = null;
      return v;
    })();
    return okP;
  }
  window.flTeamTrialOk = trialOk;
  // The words a link or button says, now: the last answer if there is one, else the trial (signed out is the usual case).
  window.flTeamCtaLabel = function (short) { return okVal === false ? flMsg('ui.tt.talk_team', null, "Talk to us about Team") : (short ? flMsg('ui.tt.try_free_short', null, "Try Team free") : flMsg('ui.tt.cta_try_free_14', null, "Try Team free for 14 days")); };
  // Relabel every [data-fl-team-cta] once the answer is in (a dialog drawn before it was known).
  window.flTeamCtaSync = function () {
    trialOk().then(function (ok) {
      document.querySelectorAll('[data-fl-team-cta]').forEach(function (b) {
        b.textContent = ok ? (b.getAttribute('data-fl-team-cta') === 'short' ? flMsg('ui.tt.try_free_short', null, "Try Team free") : flMsg('ui.tt.cta_try_free_14', null, "Try Team free for 14 days")) : flMsg('ui.tt.talk_team', null, "Talk to us about Team");
      });
    });
  };
  // What the line does: the trial form, or the message form (source says where the ask came from).
  window.flTeamCta = async function (source) {
    var ok = await trialOk();
    if (ok) return window.flOpenTeamTrial();
    if (typeof openFeedbackModal === 'function') openFeedbackModal({ source: source || 'team:cta' });
  };
  // Approved by Zotlab.cn (or started on another device) while this browser runs the Free app (fv_tier=free): the owner's
  // account is now Team, which runs in the full app. Switch once per tab (no loop if the full app sends them back).
  async function toTeam() {
    try { if (sessionStorage.getItem('fl_tt_to_team')) return; } catch (_) {}
    var s = await session(), c = await sb(); if (!s || !c) return;
    // index.html marks the shell (free-account / signed-in) once its own session check is done.
    for (var i = 0; i < 50 && !/\b(free-account|signed-in)\b/.test(document.body.className); i++) await new Promise(function (r) { setTimeout(r, 100); });
    if (!document.body.classList.contains('free-account')) return;
    try {
      var r = await c.from('tenants').select('tier').eq('owner_id', s.user.id).in('tier', ['team', 'enterprise']).limit(1);
      if (!r || r.error || !r.data || !r.data.length) return;
    } catch (_) { return; }
    try { sessionStorage.setItem('fl_tt_to_team', '1'); } catch (_) {}
    document.cookie = 'fv_tier=pro; Path=/; Max-Age=31536000; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
    location.replace('/');
  }
  function boot() { toTeam(); resume(); menuItem(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
