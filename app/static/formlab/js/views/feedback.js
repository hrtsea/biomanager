// ============================================================
// FEEDBACK — Bug reports / suggestions to developer
// ============================================================
//
// Email delivery is via the `send-feedback` Supabase Edge Function (Resend),
// which emails support@Zotlab.cn with the screenshot attached. No transport
// key lives in client code. See supabase/functions/send-feedback/README.md.
//
let _feedbackOpenedAt   = 0;
let _feedbackScreenshot = null;  // { blob, dataUrl }
let _feedbackCaptchaSum = 0;
let _feedbackSource     = 'sidebar';  // which ask opened the modal; see FEEDBACK_ASKS

// What we ask depends on WHERE we ask it. A blank "Send feedback" box gets
// silence; a question tied to the moment gets replies. The source also rides
// into the email's meta block, so a reply can be read in context.
//   sidebar      — the standing nav item; broad, still takes bug reports
//   gate:<key>   — a Pro gate's ask (its line in proUpsell was removed 27 Oct, Jun; the copy stays for a caller)
//   win:<jobs>   — the one-time "how's it going?" after real use (bottom of file)
//   team:<where> — "Talk to us about Team" (js/talk.js; Dan, 29 Oct: in the app, not a mailto browsers may block)
const FEEDBACK_ASKS = {
  sidebar: {
    heading: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.4cec9e4074", { defaultValue: "Send feedback" }) : ('Send feedback')),
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.f326d40d54", { defaultValue: "What’s missing, confusing, or broken?" }) : ('What’s missing, confusing, or broken?')),
    placeholder: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.f8f21e0a72", { defaultValue: "For a bug, the steps to reproduce it help." }) : ('For a bug, the steps to reproduce it help.')),
    subject: '',
  },
  gate: {
    heading: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.7717431bef", { defaultValue: "What were you trying to do?" }) : ('What were you trying to do?')),
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.26f7d170b0", { defaultValue: "What did you need this for?" }) : ('What did you need this for?')),
    placeholder: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.e3b557d27d", { defaultValue: "e.g. “I wanted to export these matches for a client report.” Knowing the job tells me what belongs in Free." }) : ('e.g. “I wanted to export these matches for a client report.” Knowing the job tells me what belongs in Free.')),
    subject: 'Hit a Pro feature',
  },
  team: {
    heading: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.98c5928bc1", { defaultValue: "Talk to us about Team" }) : ('Talk to us about Team')),
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.7c994f2cba", { defaultValue: "Tell us about your lab" }) : ('Tell us about your lab')),
    placeholder: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.4f92c185db", { defaultValue: "How many people, and what you’d hand each other: batches, tests, reviews. Leave your email below so we can write back." }) : ('How many people, and what you’d hand each other: batches, tests, reviews. Leave your email below so we can write back.')),
    subject: 'TTLab Team',
  },
  win: {
    heading: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.681f0b831c", { defaultValue: "How’s it going?" }) : ('How’s it going?')),
    label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.720187d5b2", { defaultValue: "What would make you drop the spreadsheet for good?" }) : ('What would make you drop the spreadsheet for good?')),
    placeholder: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.96433fea68", { defaultValue: "What’s working, what isn’t, and what you still open Excel for." }) : ('What’s working, what isn’t, and what you still open Excel for.')),
    subject: 'Early impressions',
  },
};

// Pure. Keep only what is safe inside an onclick string and an email body.
function _fbCleanSource(source) {
  const s = String(source == null ? '' : source).replace(/[^A-Za-z0-9:._+-]/g, '').slice(0, 60);
  return s || 'sidebar';
}

// Pure. The ask for a source: copy from its family, the tag kept verbatim so an
// unrecognised caller still shows up by name in the email.
function _fbAskFor(source) {
  const s = _fbCleanSource(source);
  const family = s.indexOf('gate:') === 0 ? 'gate' : s.indexOf('win:') === 0 ? 'win' : s.indexOf('team:') === 0 ? 'team' : 'sidebar';
  const ask = Object.assign({ source: s, family: family }, FEEDBACK_ASKS[family]);
  if (family === 'gate' && s.length > 5) ask.subject = FEEDBACK_ASKS.gate.subject + ' (' + s.slice(5) + ')';
  return ask;
}

function _fbEsc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// opts.source — see FEEDBACK_ASKS. The sidebar calls this bare, which is 'sidebar'.
// Anything that isn't an options object (e.g. a click event) is treated the same.
function openFeedbackModal(opts) {
  const ask = _fbAskFor(opts && typeof opts === 'object' ? opts.source : null);
  _feedbackSource     = ask.source;
  _feedbackOpenedAt   = Date.now();
  _feedbackScreenshot = null;
  const a = Math.floor(Math.random() * 9) + 1;
  const b = Math.floor(Math.random() * 9) + 1;
  _feedbackCaptchaSum = a + b;
  try { if (window.flTrack) window.flTrack('feedback_opened', { source: ask.source }); } catch (_) {}

  showModal(ask.heading, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.dialog.modal.a2649712c0", { defaultValue: "<div class=\"form-group\"> <label for=\"fb-message\">{{p0}}</label> <textarea id=\"fb-message\" placeholder=\"{{p1}}\" required></textarea> </div> <div class=\"form-group\"> <label for=\"fb-email\">Your email (optional, for follow-up)</label> <input id=\"fb-email\" type=\"email\" placeholder=\"name@example.com\" maxlength=\"200\"> </div> <div class=\"form-group\"> <label for=\"fb-subject\">Subject (optional)</label> <input id=\"fb-subject\" value=\"{{p2}}\" placeholder=\"Cannot save batch\" maxlength=\"120\"> </div> <div> <div class=\"fb-shot\"> <button type=\"button\" class=\"btn btn-secondary\" onclick=\"captureFeedbackScreenshot()\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M1.5 4.5h2.6l1-1.7h3.8l1 1.7h2.6v7h-11z\"/><circle cx=\"7\" cy=\"7.7\" r=\"2\"/></svg>Add a screenshot</button> <span id=\"fb-screenshot-status\">Captures the current page</span> </div> <div id=\"fb-screenshot-preview\" style=\"display:none;margin-top:10px\"> <img id=\"fb-screenshot-img\" alt=\"Your screenshot\"> <button type=\"button\" class=\"btn btn-secondary\" onclick=\"clearFeedbackScreenshot()\" style=\"margin-top:8px\">Remove screenshot</button> </div> </div> {{p3}} <p>Prefer email? Write to <a href=\"mailto:support@Zotlab.cn\">support@Zotlab.cn</a>.</p> <!-- honeypot — bots fill this, humans don't see it --> <input id=\"fb-website\" name=\"website\" autocomplete=\"off\" tabindex=\"-1\" aria-hidden=\"true\" style=\"position:absolute;left:-9999px;width:1px;height:1px;opacity:0\">", p0: _fbEsc(ask.label), p1: _fbEsc(ask.placeholder), p2: _fbEsc(ask.subject), p3: _fbTurnstile() ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.dialog.modal.8c1b7a9c7f", { defaultValue: "<div class=\"form-group\"> <label for=\"fb-captcha\">Anti-spam: what is {{p0}} + {{p1}}?</label> <input id=\"fb-captcha\" inputmode=\"numeric\" pattern=\"[0-9]*\" maxlength=\"3\" style=\"max-width:120px\" required> </div>", p0: a, p1: b }) : (`<div class="form-group">
      <label for="fb-captcha">Anti-spam: what is ${a} + ${b}?</label>
      <input id="fb-captcha" inputmode="numeric" pattern="[0-9]*" maxlength="3" style="max-width:120px" required>
    </div>`)) }) : (`
    <div class="form-group">
      <label for="fb-message">${_fbEsc(ask.label)}</label>
      <textarea id="fb-message" placeholder="${_fbEsc(ask.placeholder)}" required></textarea>
    </div>
    <div class="form-group">
      <label for="fb-email">Your email (optional, for follow-up)</label>
      <input id="fb-email" type="email" placeholder="name@example.com" maxlength="200">
    </div>
    <div class="form-group">
      <label for="fb-subject">Subject (optional)</label>
      <input id="fb-subject" value="${_fbEsc(ask.subject)}" placeholder="Cannot save batch" maxlength="120">
    </div>
    <div>
      <div class="fb-shot">
        <button type="button" class="btn btn-secondary" onclick="captureFeedbackScreenshot()"><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 4.5h2.6l1-1.7h3.8l1 1.7h2.6v7h-11z"/><circle cx="7" cy="7.7" r="2"/></svg>Add a screenshot</button>
        <span id="fb-screenshot-status">Captures the current page</span>
      </div>
      <div id="fb-screenshot-preview" style="display:none;margin-top:10px">
        <img id="fb-screenshot-img" alt="Your screenshot">
        <button type="button" class="btn btn-secondary" onclick="clearFeedbackScreenshot()" style="margin-top:8px">Remove screenshot</button>
      </div>
    </div>
    ${_fbTurnstile() ? '' : `<div class="form-group">
      <label for="fb-captcha">Anti-spam: what is ${a} + ${b}?</label>
      <input id="fb-captcha" inputmode="numeric" pattern="[0-9]*" maxlength="3" style="max-width:120px" required>
    </div>`}
    <p>Prefer email? Write to <a href="mailto:support@Zotlab.cn">support@Zotlab.cn</a>.</p>
    <!-- honeypot — bots fill this, humans don't see it -->
    <input id="fb-website" name="website" autocomplete="off" tabindex="-1" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
  `)), () => {
    submitFeedback();
    return false;  // keep modal open; submitFeedback closes it on success
  }, 'dlg-w', null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.object.4cec9e4074", { defaultValue: "Send feedback" }) : ('Send feedback')));

  requestAnimationFrame(() => {
    document.getElementById('fb-message')?.focus();
  });
}

// Normalize any CSS color string (incl. the modern color()/color-mix() outputs)
// to an rgba() string by letting the 2D canvas rasterize it and reading the pixel.
let _fbColorCanvas = null;
function _fbColorToRgb(str) {
  try {
    if (!_fbColorCanvas) { _fbColorCanvas = document.createElement('canvas'); _fbColorCanvas.width = _fbColorCanvas.height = 1; }
    const ctx = _fbColorCanvas.getContext('2d');
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = str;                 // browser parses color()/color-mix; invalid → stays #000
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return 'rgba(' + d[0] + ',' + d[1] + ',' + d[2] + ',' + (d[3] / 255) + ')';
  } catch (_) { return str; }
}
const _FB_SOLID = ['color', 'backgroundColor', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'outlineColor', 'textDecorationColor', 'columnRuleColor', 'caretColor', 'fill', 'stroke'];
const _FB_MULTI = ['boxShadow', 'backgroundImage'];   // may embed color() inside gradients/shadows
function _fbKebab(p) { return p.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()); }
// html2canvas onclone hook: strip every unsupported color() from the clone so the
// capture never throws (color-mix() serializes as "color(srgb …)"). Covers:
//   1. color()-valued CSS custom properties on :root (so var() users resolve to rgb),
//   2. real elements (inline overrides), and
//   3. ::before / ::after pseudo-elements (injected override rules — can't be set inline).
function _fbNeutralizeColorFns(doc) {
  try {
    const view = doc.defaultView || window;
    // 1) :root custom properties.
    try {
      const rcs = view.getComputedStyle(doc.documentElement);
      const acc = [];
      for (let i = 0; i < rcs.length; i++) {
        const name = rcs[i];
        if (name.slice(0, 2) === '--') {
          const v = rcs.getPropertyValue(name);
          if (v && v.indexOf('color(') !== -1) acc.push(name + ':' + _fbColorToRgb(v.trim()) + ' !important');
        }
      }
      if (acc.length) doc.documentElement.style.cssText += ';' + acc.join(';');
    } catch (_) {}
    // 2 + 3) elements and their pseudo-elements.
    let sink = '', n = 0;
    const fixPseudo = (el, ps) => {
      let cs; try { cs = view.getComputedStyle(el, ps); } catch (_) { return; }
      let o = '';
      for (let j = 0; j < _FB_SOLID.length; j++) { const v = cs[_FB_SOLID[j]]; if (v && v.indexOf('color(') !== -1) o += _fbKebab(_FB_SOLID[j]) + ':' + _fbColorToRgb(v) + ' !important;'; }
      for (let j = 0; j < _FB_MULTI.length; j++) { const v = cs[_FB_MULTI[j]]; if (v && v.indexOf('color(') !== -1) o += _fbKebab(_FB_MULTI[j]) + ':' + v.replace(/color\([^)]*\)/g, (m) => _fbColorToRgb(m)) + ' !important;'; }
      if (o) { const a = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.ui.var.a7ddc2e597", { defaultValue: "data-fbx{{p0}}", p0: n++ }) : ('data-fbx' + (n++))); el.setAttribute(a, ''); sink += '[' + a + ']' + ps + '{' + o + '}'; }
    };
    const els = doc.querySelectorAll('*');
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      let cs; try { cs = view.getComputedStyle(el); } catch (_) { continue; }
      for (let j = 0; j < _FB_SOLID.length; j++) { const v = cs[_FB_SOLID[j]]; if (v && v.indexOf('color(') !== -1) { try { el.style[_FB_SOLID[j]] = _fbColorToRgb(v); } catch (_) {} } }
      for (let j = 0; j < _FB_MULTI.length; j++) { const v = cs[_FB_MULTI[j]]; if (v && v.indexOf('color(') !== -1) { try { el.style[_FB_MULTI[j]] = v.replace(/color\([^)]*\)/g, (m) => _fbColorToRgb(m)); } catch (_) {} } }
      fixPseudo(el, '::before'); fixPseudo(el, '::after');
    }
    if (sink) { const s = doc.createElement('style'); s.textContent = sink; (doc.head || doc.documentElement).appendChild(s); }
  } catch (_) {}
}

async function captureFeedbackScreenshot() {
  const status = document.getElementById('fb-screenshot-status');
  if (typeof html2canvas !== 'function') {
    if (status) { status.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.text.assigned.7ba1e14db3", { defaultValue: "Screenshot library not loaded." }) : ('Screenshot library not loaded.')); status.style.color = 'var(--danger)'; }
    return;
  }
  if (status) { status.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.text.assigned.05641d4d27", { defaultValue: "Capturing…" }) : ('Capturing…')); status.style.color = 'var(--text-muted)'; }
  // Hide modal briefly so it doesn't appear in the screenshot
  const backdrop = document.getElementById('modal-backdrop');
  const prevDisplay = backdrop ? backdrop.style.display : '';
  if (backdrop) backdrop.style.display = 'none';
  // Two RAFs let the browser paint without the modal
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

  try {
    const canvas = await html2canvas(document.body, {
      scale: Math.min(1, window.devicePixelRatio || 1),
      logging: false,
      useCORS: true,
      backgroundColor: '#ffffff',
      // html2canvas can't parse the CSS color() function — browsers serialize
      // color-mix() computed values as "color(srgb …)". Rewrite those to rgb() in
      // the clone (via _fbColorToRgb) so the capture doesn't throw. See below.
      onclone: _fbNeutralizeColorFns,
    });
    await new Promise(resolve => {
      canvas.toBlob(blob => {
        const dataUrl = canvas.toDataURL('image/png');
        _feedbackScreenshot = { blob, dataUrl };
        const img     = document.getElementById('fb-screenshot-img');
        const preview = document.getElementById('fb-screenshot-preview');
        if (img)     img.src = dataUrl;
        if (preview) preview.style.display = '';
        if (status) {
          const kb = (blob.size / 1024).toFixed(0);
          status.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.text.assigned.9acd737a52", { defaultValue: "Attached ({{p0}} KB)", p0: kb }) : (`Attached (${kb} KB)`));
          status.style.color = 'var(--success)';
        }
        resolve();
      }, 'image/png');
    });
  } catch (e) {
    if (status) { status.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.text.assigned.c870924378", { defaultValue: "Capture failed: {{p0}}", p0: e?.message || e }) : ('Capture failed: ' + (e?.message || e))); status.style.color = 'var(--danger)'; }
  } finally {
    if (backdrop) backdrop.style.display = prevDisplay;
  }
}

function clearFeedbackScreenshot() {
  _feedbackScreenshot = null;
  const preview = document.getElementById('fb-screenshot-preview');
  if (preview) preview.style.display = 'none';
  const status = document.getElementById('fb-screenshot-status');
  if (status) { status.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.text.assigned.19bfa75c49", { defaultValue: "Captures the current page" }) : ('Captures the current page')); status.style.color = 'var(--text-muted)'; }
}

// Once Turnstile is on (js/turnstile.js) it replaces the sum: the token goes to
// send-feedback, which checks it with Cloudflare. Until then the sum stays.
function _fbTurnstile() { return !!(window.flCaptchaOn && window.flCaptchaOn()); }

async function submitFeedback() {
  const subject  = (document.getElementById('fb-subject')?.value  || '').trim();
  const email    = (document.getElementById('fb-email')?.value    || '').trim();
  const message  = (document.getElementById('fb-message')?.value  || '').trim();
  const captcha  = (document.getElementById('fb-captcha')?.value  || '').trim();
  const honeypot = (document.getElementById('fb-website')?.value  || '').trim();

  if (!message)           { flRefuse('Please enter a comment.', 'fb-message'); return; }
  if (honeypot)           { flRefuse('Spam detected.'); return; }
  if (!_fbTurnstile() && parseInt(captcha, 10) !== _feedbackCaptchaSum) {
    flRefuse('Anti-spam check failed. Please try again.', 'fb-captcha');
    return;
  }
  if (Date.now() - _feedbackOpenedAt < 4000) {
    flRefuse('Please take a moment to review the form before sending.');
    return;
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    flRefuse('Please enter a valid email or leave the field blank.', 'fb-email');
    return;
  }

  const sb = (typeof window !== 'undefined') ? window.__supabase : null;
  if (!sb || !sb.functions || typeof sb.functions.invoke !== 'function') {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.message.toast.92ce24fc33", { defaultValue: "Feedback isn’t available right now — please email support@Zotlab.cn." }) : ('Feedback isn’t available right now — please email support@Zotlab.cn.')));
    return;
  }

  const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  const _done = btnBusy(btn, 'Sending…');

  try {
    // Screenshot → base64 (strip the data: prefix) for the Resend attachment.
    let screenshot = null;
    const durl = _feedbackScreenshot && _feedbackScreenshot.dataUrl;
    const m = durl && String(durl).match(/^data:(image\/\w+);base64,(.+)$/);
    if (m) screenshot = { filename: 'screenshot.png', content: m[2] };

    // The account id (a UUID, never an email) lets /admin resolve who wrote in, so
    // a signed-in user's feedback can actually be answered.
    let _acct = '';
    try { _acct = localStorage.getItem('fv_session_uid') || ''; } catch (_) {}
    const meta =
      `Source: ${_feedbackSource}\n` +
      `Account: ${_acct || '(guest, not signed in)'}\n` +
      `Page: ${typeof currentView !== 'undefined' ? currentView : 'unknown'}\n` +
      `UA: ${navigator.userAgent}\n` +
      `Viewport: ${window.innerWidth}x${window.innerHeight}`;

    let captchaToken;
    try { captchaToken = window.flCaptcha ? await window.flCaptcha() : undefined; }
    catch (_) { return; }   // Cancel on the quick check — the form stays open as typed
    const { data, error } = await sb.functions.invoke('send-feedback', {
      body: { subject, email, message, meta, honeypot, screenshot, captchaToken },
    });
    if (!error && data && data.ok) {
      try { if (window.flTrack) window.flTrack('feedback_sent', { source: _feedbackSource }); } catch (_) {}
      closeModal();
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.message.toast.50916b4013", { defaultValue: "Thanks! Your feedback has been sent." }) : ('Thanks! Your feedback has been sent.')));
    } else {
      throw new Error((error && error.message) || (data && data.error) || 'Submission failed.');
    }
  } catch (e) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.feedback.message.toast.2005604965", { defaultValue: "Could not send feedback: {{p0}} — or email support@Zotlab.cn.", p0: e?.message || e }) : ('Could not send feedback: ' + (e?.message || e) + ' — or email support@Zotlab.cn.')));
  } finally {
    _done();
  }
}

// ============================================================
// ONE-TIME "HOW'S IT GOING?" — after someone has genuinely used it
// ------------------------------------------------------------
// The most useful feedback comes from people mid-evaluation, and the sidebar
// item only catches the few motivated enough to go looking. So ask once, at a
// moment that means something: this browser has done at least TWO different
// core jobs. One creation is exploring; a formula AND a batch is running the
// actual loop. Ingredients don't count — adding one is often the very first click.
//
// Rides the backup banner surface rather than inventing a second one, and yields
// to it: if that banner or any modal is already up, this waits for a later turn.
// "Asked" is per BROWSER (fv_, like the fv_act_* flags it reads) and deliberately
// not synced — it's about this evaluation, not the account. Shown once, and
// "Not now" is final.
// ============================================================
const FB_WIN_ASKED     = 'fv_fb_win_asked';
const FB_WIN_KINDS     = ['formula', 'batch', 'test', 'doe'];
const FB_WIN_MIN_KINDS = 2;

// Pure. kinds = activation kinds this browser has done; state = what's on screen.
function _fbShouldAskAfterWin(kinds, state) {
  const st = state || {};
  if (st.asked || st.modalOpen || st.bannerOpen) return false;
  const done = new Set((kinds || []).filter(k => FB_WIN_KINDS.indexOf(k) !== -1));
  return done.size >= FB_WIN_MIN_KINDS;
}

// Pure. "made a formula and run a batch".
function _fbWinPhrase(kinds) {
  const noun = { formula: 'made a formula', batch: 'run a batch', test: 'logged a test', doe: 'run a DOE' };
  const parts = (kinds || []).filter(k => noun[k]).map(k => noun[k]);
  if (!parts.length) return 'been busy';
  if (parts.length === 1) return parts[0];
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}

function _fbActivatedKinds() {
  const out = [];
  try { FB_WIN_KINDS.forEach(k => { if (localStorage.getItem('fv_act_' + k)) out.push(k); }); } catch (_) {}
  return out;
}

// State is read when the timer FIRES, not when it's scheduled — a modal opened
// in the meantime still blocks it.
function _fbMaybeAskAfterWin(delayMs) {
  setTimeout(() => {
    // Activity in the Tour isn't real use of TTLab; don't spend the one ask there.
    if (typeof flIsTour === 'function' && flIsTour()) return;
    let asked;
    // No storage means "once" can't be honoured, so don't ask at all.
    try { asked = !!localStorage.getItem(FB_WIN_ASKED); } catch (_) { return; }
    const kinds = _fbActivatedKinds();
    const ok = _fbShouldAskAfterWin(kinds, {
      asked,
      modalOpen: !!document.getElementById('modal-backdrop'),
      bannerOpen: !!document.getElementById('formlab-backup-banner'),
    });
    if (!ok || typeof _backupBanner !== 'function' || typeof _BKP_PRIMARY === 'undefined') return;
    // The nudge rules (js/nudges.js, 33x): not mid-guide (it used to pop up right
    // after the guide's batch step), not over a dialog or while typing, and only
    // as the visit's one growth nudge. Blocked = asked on a later heartbeat.
    if (typeof flNudgeOk === 'function' && !flNudgeOk('growth')) return;
    try { localStorage.setItem(FB_WIN_ASKED, '1'); } catch (_) { return; }
    if (typeof flNudgeShown === 'function') flNudgeShown('growth');
    try { if (window.flTrack) window.flTrack('feedback_prompt_shown', { source: 'win' }); } catch (_) {}
    _backupBanner(
      `<strong>How’s TTLab working for you?</strong> You’ve ${_fbWinPhrase(kinds)}. `
      + `Two minutes of your honest take shapes what gets built next.`,
      `<button ${_BKP_PRIMARY} onclick="_fbWinAccept()">Tell me</button>`
      + `<button ${_BKP_GHOST} onclick="_backupDismiss()">Not now</button>`
    );
  }, delayMs);
}

function _fbWinAccept() {
  if (typeof _backupDismiss === 'function') _backupDismiss();
  openFeedbackModal({ source: 'win:' + _fbActivatedKinds().join('+') });
}

// Boot: catches people who were already engaged before this shipped. Long delay
// so it never greets a page load. (Since 33x the nudge heartbeat in js/nudges.js
// also re-offers it every 45 s; this stays for callers that still use it.)
function _fbBootCheck() { _fbMaybeAskAfterWin(20000); }

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  // A first-ever activation (analytics.js flActivate). Short delay so it lands
  // after the save's own toast and row flash.
  window.addEventListener('fl:activated', () => _fbMaybeAskAfterWin(2500));
}
