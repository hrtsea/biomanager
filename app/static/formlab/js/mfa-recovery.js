var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// Getting back in after a lost authenticator app (0262): the sign-in page, the in-app code prompt and the Team portal.
//   flMfaRecovery.recover(sb)   Recovery options: a recovery code, or a code emailed to the trusted email. Resolves true
//                               once the authenticator is removed (the caller then sets up a new one), false if they go back.
//   flMfaRecovery.showCodes(sb) After a new authenticator: 10 recovery codes to copy or download. Skippable.
// Platform admins are sent to the console, which has its own recovery. team/fl-mfa-recovery.js is a copy of this file.
(function () {
  // The short-dialog look (DESIGN §10), with its own colors: three pages load this file, each with its own tokens.
  const CSS = `
.fl-rec { --r-s: var(--surface, var(--panel, #fff)); --r-t: var(--text, #1e293b); --r-m: var(--text-muted, var(--muted, #64748b)); --r-f: color-mix(in srgb, #64748b 11%, var(--r-s)); --r-f2: color-mix(in srgb, #64748b 18%, var(--r-s));
  position: fixed; inset: 0; z-index: 10000; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(15,23,42,.45); }
.fl-rec-card { box-sizing: border-box; width: 100%; max-width: 420px; max-height: 92vh; overflow-y: auto; padding: 16px 20px 18px; display: flex; flex-direction: column; gap: 14px; background: var(--r-s); color: var(--r-t); border-radius: 14px; box-shadow: 0 18px 48px rgba(10,18,40,.22), 0 2px 6px rgba(10,18,40,.06); font: 14px/1.5 system-ui, -apple-system, sans-serif; text-align: left; }
.fl-rec-card h2 { margin: 0 0 -8px; font-size: 16px; font-weight: 600; line-height: 1.35; }
.fl-rec-card p { margin: 0; font-size: 13px; line-height: 1.55; color: var(--r-m); }
.fl-rec-card p strong { color: var(--r-t); font-weight: 600; overflow-wrap: anywhere; }
.fl-rec-card form { display: flex; flex-direction: column; gap: 14px; margin: 0; }
.fl-rec-card button, .fl-rec-go { font: 500 13px/1.4 system-ui, -apple-system, sans-serif; border: 0; border-radius: 10px; cursor: pointer; }
.fl-rec-card :is(button, a):focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
.fl-rec-opts { display: flex; flex-direction: column; gap: 6px; }
.fl-rec-opt { display: block; width: 100%; padding: 10px 12px; text-align: left; background: var(--r-f); color: var(--r-t); }
.fl-rec-opt:hover, .fl-rec-back:hover { background: var(--r-f2); }
.fl-rec-opt small { display: block; font-size: 12px; font-weight: 400; color: var(--r-m); overflow-wrap: anywhere; }
.fl-rec-foot { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
.fl-rec-go, .fl-rec-back { box-sizing: border-box; width: auto; min-height: 34px; margin: 0; padding: 8px 14px; }
.fl-rec-go { background: #2563eb; color: #fff; text-decoration: none; }
.fl-rec-go:hover { background: #1d4ed8; }
.fl-rec-go:disabled { opacity: .6; cursor: default; }
.fl-rec-back { background: var(--r-f); color: var(--r-t); }
.fl-rec-input { width: 100%; min-height: 38px; margin: 0; padding: 8px 10px; box-sizing: border-box; border: 1px solid transparent !important; border-radius: 10px; background: var(--r-f) !important; color: inherit; font: 14px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; }
.fl-rec-input:focus { outline: none; border-color: #2563eb !important; box-shadow: 0 0 0 3px rgba(37,99,235,.1); }
.fl-rec-err { font-size: 13px; color: var(--danger, #dc2626); }
.fl-rec-err:empty { display: none; }
.fl-rec-codes { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 16px; padding: 12px 14px; border-radius: 10px; background: var(--r-f); font: 13px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; user-select: all; }
.fl-rec-row { display: flex; gap: 8px; }
.fl-rec-row .fl-rec-opt { text-align: center; }
.fl-rec .fl-code-boxes { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; max-width: none; width: 100%; margin: 0; }
.fl-rec .fl-code-boxes input { width: 100%; min-width: 0; height: 52px; min-height: 0; aspect-ratio: auto; padding: 0; margin: 0; text-align: center; font-size: 22px; font-weight: 600; font-family: inherit; font-variant-numeric: tabular-nums; color: inherit; background: var(--r-f) !important; border: 1px solid transparent !important; border-radius: 10px; caret-color: transparent; outline: none; }
.fl-rec .fl-code-boxes input:focus { border-color: #2563eb !important; box-shadow: 0 0 0 3px rgba(37,99,235,.1); filter: none; }`;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function overlay() {
    if (!document.getElementById('fl-rec-css')) {
      const st = document.createElement('style'); st.id = 'fl-rec-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    const wrap = document.createElement('div');
    wrap.className = 'fl-rec';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    document.body.appendChild(wrap);
    const show = (html) => { wrap.innerHTML = '<div class="fl-rec-card">' + html + '</div>'; return wrap.firstChild; };
    return { wrap, show, close: () => wrap.remove() };
  }

  async function fnError(r) {
    if (!r.error) return '';
    try { const b = await r.error.context.json(); return b.message || b.error || r.error.message; } catch (_) { return r.error.message || flMsg('ui.common.something_wrong', null, "Something went wrong."); }
  }

  async function recover(sb) {
    const st = await sb.rpc('fl_recovery_state');
    const state = (st && st.data) || {};
    const ui = overlay();
    return new Promise((resolve) => {
      const finish = (ok) => { ui.close(); resolve(ok); };

      if (state.platform_admin) {
        const c = ui.show('<h2>' + flMsg('ui.mfa.title', null, "Recovery options") + '</h2><p>' + flMsg('ui.mfa.platform_admin_note', null, "Your account also signs in to the platform console. Use Recovery options there, then come back.") + '</p>' +
          '<div class="fl-rec-foot"><button type="button" class="fl-rec-back">' + flMsg('ui.common.back', null, "Back") + '</button>' +
          '<a class="fl-rec-go" href="' + window.flSiteOrigin('adminOrigin') + '/signin">' + flMsg('ui.mfa.open_console', null, "Open the console") + '</a></div>');
        c.querySelector('.fl-rec-back').onclick = () => finish(false);
        return;
      }

      function choose() {
        const c = ui.show('<h2>' + flMsg('ui.mfa.title', null, "Recovery options") + '</h2><p>' + (state.trusted_email ? flMsg('ui.mfa.choose_both', null, "Either one removes your authenticator app, then you set up a new one. Your password stays.") : flMsg('ui.mfa.choose_one', null, "This removes your authenticator app, then you set up a new one. Your password stays.")) + '</p>' +
          '<div class="fl-rec-opts"><button type="button" class="fl-rec-opt" data-v="code">' + flMsg('ui.mfa.use_code', null, "Use a recovery code") + '<small>' + flMsg('ui.mfa.use_code_hint', null, "One of the codes you saved at set-up") + '</small></button>' +
          (state.trusted_email ? '<button type="button" class="fl-rec-opt" data-v="email">' + flMsg('ui.mfa.email_code', null, "Email a code") + '<small>' + flMsg('ui.mfa.email_code_hint_pre', null, "To") + ' ' + esc(state.trusted_email) + flMsg('ui.mfa.email_code_hint_suf', null, ", your trusted email") + '</small></button>' : '') + '</div>' +
          '<p>' + (state.trusted_email ? flMsg('ui.mfa.neither_one', null, "Neither one?") : flMsg('ui.mfa.no_codes', null, "No codes?")) + ' ' + flMsg('ui.mfa.contact_reset', null, "Your workspace owner or support@Zotlab.cn can reset it.") + '</p>' +
          '<div class="fl-rec-foot"><button type="button" class="fl-rec-back">' + flMsg('ui.common.back', null, "Back") + '</button></div>');
        c.querySelector('[data-v="code"]').onclick = byCode;
        const em = c.querySelector('[data-v="email"]'); if (em) em.onclick = byEmail;
        c.querySelector('.fl-rec-back').onclick = () => finish(false);
      }

      function byCode() {
        const c = ui.show('<h2>' + flMsg('ui.mfa.code_title', null, "Use a recovery code") + '</h2><p>' + flMsg('ui.mfa.code_intro', null, "Type one of the codes you saved when you set up the app. Each works once.") + '</p>' +
          '<form novalidate><input class="fl-rec-input" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="xxxx-xxxx-xxxx" aria-label="' + flMsg('ui.mfa.code_aria', null, "Recovery code") + '">' +
          '<div class="fl-rec-err" role="alert"></div><div class="fl-rec-foot"><button type="button" class="fl-rec-back">' + flMsg('ui.common.back', null, "Back") + '</button><button class="fl-rec-go" type="submit">' + flMsg('ui.common.continue', null, "Continue") + '</button></div></form>');
        const input = c.querySelector('input'), err = c.querySelector('.fl-rec-err'), go = c.querySelector('.fl-rec-go');
        setTimeout(() => input.focus(), 40);
        c.querySelector('.fl-rec-back').onclick = choose;
        c.querySelector('form').onsubmit = async (e) => {
          e.preventDefault();
          if (input.value.replace(/[^a-z0-9]/gi, '').length < 12) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.mfa-recovery.text.assigned.3850ca02fd", { defaultValue: "Enter the whole code." }) : ('Enter the whole code.')); input.focus(); return; }
          go.disabled = true; err.textContent = '';
          const r = await sb.rpc('fl_recovery_consume', { p_code: input.value });
          go.disabled = false;
          if (r.error) { err.textContent = /too many/.test(r.error.message) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.mfa-recovery.text.assigned.49ff1643c6", { defaultValue: "Too many tries. Wait 15 minutes and try again." }) : ('Too many tries. Wait 15 minutes and try again.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.mfa-recovery.text.assigned.49c9f2744d", { defaultValue: "Couldn’t check the code. Try again." }) : ('Couldn’t check the code. Try again.')); return; }
          if (!r.data) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.mfa-recovery.text.assigned.2f5242d6fe", { defaultValue: "That code didn’t work. Check it, or try another one." }) : ('That code didn’t work. Check it, or try another one.')); input.select(); return; }
          sb.functions.invoke('mfa-recovery', { body: { purpose: 'used' } }).catch(() => {});
          finish(true);
        };
      }

      async function byEmail() {
        const c = ui.show('<h2>' + flMsg('ui.mfa.email_title', null, "Email a code") + '</h2><p>' + flMsg('ui.mfa.sending_to_pre', null, "Sending a code to") + ' ' + esc(state.trusted_email) + '…</p><div class="fl-rec-foot"><button type="button" class="fl-rec-back">' + flMsg('ui.common.back', null, "Back") + '</button></div>');
        c.querySelector('.fl-rec-back').onclick = choose;
        const sent = await sb.functions.invoke('mfa-recovery', { body: { purpose: 'recovery' } });
        const msg = await fnError(sent);
        if (msg) {
          const c2 = ui.show('<h2>' + flMsg('ui.mfa.email_title', null, "Email a code") + '</h2><div class="fl-rec-err" role="alert">' + esc(msg) + '</div><div class="fl-rec-foot"><button type="button" class="fl-rec-back">' + flMsg('ui.common.back', null, "Back") + '</button></div>');
          c2.querySelector('.fl-rec-back').onclick = choose;
          return;
        }
        const c3 = ui.show('<h2>' + flMsg('ui.mfa.emailed_title', null, "Enter the emailed code") + '</h2><p>' + flMsg('ui.mfa.emailed_intro_pre', null, "We sent a 6-digit code to") + ' <strong>' + esc(state.trusted_email) + '</strong>' + flMsg('ui.mfa.emailed_intro_suf', null, ". It lasts 5 minutes.") + '</p>' +
          '<form novalidate>' + window.flCodeBoxes.html() +
          '<div class="fl-rec-err" role="alert"></div><div class="fl-rec-foot"><button type="button" class="fl-rec-back">' + flMsg('ui.common.back', null, "Back") + '</button><button class="fl-rec-go" type="submit">' + flMsg('ui.common.continue', null, "Continue") + '</button></div></form>');
        const form = c3.querySelector('form'), err = c3.querySelector('.fl-rec-err'), go = c3.querySelector('.fl-rec-go');
        const boxes = window.flCodeBoxes.wire(form, () => form.requestSubmit());
        c3.querySelector('.fl-rec-back').onclick = choose;
        form.onsubmit = async (e) => {
          e.preventDefault();
          const code = boxes.value();
          if (!/^\d{6}$/.test(code)) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.mfa-recovery.text.assigned.87ae0fe0d8", { defaultValue: "Enter the 6-digit code." }) : ('Enter the 6-digit code.')); boxes.focus(); return; }
          go.disabled = true; err.textContent = '';
          const r = await sb.rpc('fl_recovery_email_verify', { p_code: code });
          go.disabled = false;
          if (r.error || !r.data) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.mfa-recovery.text.assigned.e756f2242a", { defaultValue: "That code didn’t work, or it expired. Go back to send a new one." }) : ('That code didn’t work, or it expired. Go back to send a new one.')); return; }
          finish(true);
        };
      }

      choose();
    });
  }

  // After a new authenticator. Says nothing for a platform admin (the console keeps their codes).
  async function showCodes(sb) {
    const r = await sb.rpc('fl_recovery_generate');
    if (r.error || !Array.isArray(r.data) || !r.data.length) return;
    const codes = r.data, text = codes.join('\n');
    const ui = overlay();
    await new Promise((resolve) => {
      const c = ui.show('<h2>' + flMsg('ui.mfa.save_codes_title', null, "Save your recovery codes") + '</h2><p>' + flMsg('ui.mfa.save_codes_intro', null, "If you lose your phone, one of these gets you back in. Each works once. Keep them somewhere other than your phone.") + '</p>' +
        '<div class="fl-rec-codes" translate="no">' + codes.map((x) => '<span>' + esc(x) + '</span>').join('') + '</div>' +
        '<div class="fl-rec-row"><button type="button" class="fl-rec-opt" data-v="copy">' + flMsg('ui.common.copy', null, "Copy") + '</button><button type="button" class="fl-rec-opt" data-v="dl">' + flMsg('ui.common.download', null, "Download") + '</button></div>' +
        '<div class="fl-rec-foot"><button type="button" class="fl-rec-back">' + flMsg('ui.common.skip_for_now', null, "Skip for now") + '</button><button type="button" class="fl-rec-go" data-v="done">' + flMsg('ui.common.done', null, "Done") + '</button></div>');
      c.querySelector('[data-v="copy"]').onclick = async (e) => {
        try { await navigator.clipboard.writeText(text); e.target.textContent = flMsg('ui.common.copied', null, "Copied"); } catch (_) { e.target.textContent = flMsg('ui.common.copy_failed', null, "Couldn’t copy"); }
      };
      c.querySelector('[data-v="dl"]').onclick = () => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([flMsg('ui.mfa.codes_file', null, "TTLab recovery codes") + '\n\n' + text + '\n'], { type: 'text/plain' }));
        a.download = 'formlab-recovery-codes.txt'; document.body.appendChild(a); a.click(); a.remove();
      };
      c.querySelector('[data-v="done"]').onclick = () => { ui.close(); resolve(); };
      c.querySelector('.fl-rec-back').onclick = () => { ui.close(); resolve(); };
    });
  }

  window.flMfaRecovery = { recover, showCodes };
})();
