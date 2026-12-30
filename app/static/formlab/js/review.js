// ============================================================
// 3A: review and approval, maker-checker (Team). Jun, 20 Oct: test reports and formulas (3A-1); an edit drops an
// approval (3A-2); send for review, then approve or return (3A-3); the maker is whoever created it or last changed it
// (3A-4), widened to everyone who changed it since its last approval (3A-6). Design: docs/team/REVIEW_3A_DESIGN.md.
// Server: 0163 (fl_review, fl_review_guard), 0166 (fl_review_makers), 0167 (3A-7: take back a send; the owner override
// at a real dead end, with a reason, marked everywhere).
//
// The review state is the server's, inside the record so every device has it:
//   rec.review = { state: none|sent|approved|returned, by, email, at, note, of, sent: {by, email, at},
//                  dropped: {by, at, approvedBy, approvedAt} }
//   rec._made  = { by, lastBy, since: [ids] }   (account ids, stamped by the server on each change of content;
//                                                 since = who changed it since its last approval, emptied by one)
//   rec.review.override = true   (approved by the owner at a dead end; note = the reason)
//   rec.review.takenBack = {by, email, at}   (pulled back from Sent by the sender or the owner)
// This file shows it and asks the server to change it; it never writes either key itself.
// ============================================================

var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
const FL_REVIEW_KINDS = {
  formulation: { table: 'formulations', coll: 'formulations', write: 'formula.edit', get noun() { return flMsg('ui.rv.noun_formula', null, "formula"); }, route: 'formulation-detail' },
  testResult:  { table: 'test_results', coll: 'testResults', write: 'result.enter', get noun() { return flMsg('ui.rv.noun_test_report', null, "test report"); }, route: 'test-detail' },
};
const FL_REVIEW_LABEL = { get none() { return flMsg('ui.rv.label_none', null, "Not reviewed"); }, get sent() { return flMsg('ui.rv.label_sent', null, "Sent for review"); }, get approved() { return flMsg('ui.rv.label_approved', null, "Approved"); }, get returned() { return flMsg('ui.rv.label_returned', null, "Returned"); } };

// Team only: the capability list exists, and the Pro module offers the call.
function flReviewOn() { return Array.isArray(window.flMyCaps) && !!(window.__pro && typeof window.__pro.review === 'function'); }
function _flRvCan(cap) { return Array.isArray(window.flMyCaps) && window.flMyCaps.includes(cap); }
// 3C-6 (0184): does saving a change to this record need a reason? Team, the workspace's Part 11 controls on, and the
// record approved, or a formula with an issued tech-transfer package (known once its page has loaded its packages).
function flReasonNeeded(kind, rec) {
  if (!rec || !flReviewOn()) return false;
  const p = window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null;
  if (p && p.part11 === false) return false;
  if (flReviewState(rec) === 'approved') return true;
  return kind === 'formulation' && typeof flFormulaReleasedSync === 'function' && flFormulaReleasedSync(rec.id);
}
function flReviewState(rec) { const s = rec && rec.review && rec.review.state; return FL_REVIEW_LABEL[s] ? s : 'none'; }
function _flRvMe() { try { return window.__pro && typeof window.__pro.me === 'function' ? window.__pro.me() : null; } catch (_) { return null; } }
// Who made it (3A-6): who created it and everyone who changed it since its last approval (before 0166: its last
// editor). The server's fl_review_makers; this only explains a refusal ahead of time.
function flReviewMakers(rec) {
  const m = (rec && rec._made) || {};
  const since = Array.isArray(m.since) ? m.since : [m.lastBy];
  return [...new Set([m.by, ...since].filter(Boolean))];
}
function _flRvOwner() { try { const p = window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null; return !!(p && p.owner); } catch (_) { return false; } }
// ES1 (0173): approve, approve as owner and withdraw approval are electronic signatures where the workspace requires
// them (on by default): the person's password every time, a printed name, a signature row on the server.
function _flRvSignOn() { try { const p = window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null; return !p || p.requireSignatures !== false; } catch (_) { return true; } }
const FL_SIGN_MEANING = { get approve() { return flMsg('ui.rv.sign_approved', null, "Approved"); }, get override() { return flMsg('ui.rv.sign_override', null, "Approved (owner override)"); }, get withdraw() { return flMsg('ui.rv.sign_withdrawn', null, "Approval withdrawn"); } };
function _flRvMeName() { try { const u = window.__pro.getCurrentUser(); return { name: (u && u.displayName) || '', email: (u && u.email) || '' }; } catch (_) { return { name: '', email: '' }; } }
// The signing part of a dialog: who signs (a name field when there's none on the profile), the password.
// ES1-3: until when this person's signing is locked (from the server's last answer), so a dialog opened during the lock
// says so at once instead of after a password is typed.
let _flRvLockUntil = 0;
function _flRvLockText() {
  if (_flRvLockUntil <= Date.now()) return '';
  const t = new Date(_flRvLockUntil);
  return flMsg('ui.rv.lock_until', { time: t.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) }, "Signing is locked until {{time}} after 5 wrong passwords. The workspace owner has been told.");
}
function _flRvSignFields(err) {
  const me = _flRvMeName();
  err = _flRvLockText() || err;
  // A real form with the signer's own address as its username (Jun, 29 Oct): otherwise a browser with a saved TTLab
  // password fills the email into the nearest text box before the password, e.g. the list's search box behind.
  return `<form class="fl-sign" onsubmit="return false">
    <input type="email" class="fl-pw-user" autocomplete="username" readonly tabindex="-1" aria-hidden="true" value="${esc(me.email || '')}">
    ${me.name ? `<div class="fl-sign-who">${flMsg('ui.rv.signed_as', null, "Signed as")} <strong>${esc(me.name)}</strong>${me.email ? ` <span>(${esc(me.email)})</span>` : ''}</div>`
      : `<label class="fl-sign-label" for="fl-sign-name">${flMsg('ui.rv.full_name_label', null, "Your full name, printed with your signature")}</label><input id="fl-sign-name" type="text" maxlength="80" autocomplete="name" placeholder="e.g. Olu Ade">`}
    <label class="fl-sign-label" for="fl-sign-pw">${flMsg('ui.rv.pw_label', null, "Password")}</label>
    <div class="fl-sign-pw-wrap"><input id="fl-sign-pw" type="password" autocomplete="current-password" placeholder="Your TTLab password">
      <button type="button" class="fl-sign-eye" aria-label="${flMsg('ui.rv.show_password', null, "Show password")}" aria-pressed="false" onclick="_flRvPwToggle(this)">${_FL_EYE_OFF}</button></div>
    <div class="fl-sign-err" id="fl-sign-err" role="alert"${err ? '' : ' hidden'}>${esc(err || '')}</div>
    <div class="fl-sign-note">${flMsg('ui.rv.pw_note', null, "Your password confirms it's you; it isn't stored. The signature is kept with the record and printed on it.")}</div>
  </form>`;
}
// Read the fields; a name typed here is saved to the profile first. null (with a toast) when something is missing.
async function _flRvSignRead() {
  const nameEl = document.getElementById('fl-sign-name'), pw = (document.getElementById('fl-sign-pw') || {}).value || '';
  if (nameEl) {
    const name = nameEl.value.trim();
    if (!name) { _flRvSignProblem((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.ui.call.b66b678c09", { defaultValue: "Type your full name: it is printed with your signature." }) : ('Type your full name: it is printed with your signature.'))); return null; }
    if (window.__pro && typeof window.__pro.setDisplayName === 'function') {
      const r = await window.__pro.setDisplayName(name);
      if (!r || !r.ok) { _flRvSignProblem((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.ui.call.09463d5cf2", { defaultValue: "Couldn’t save your name. Try again." }) : ('Couldn\u2019t save your name. Try again.'))); return null; }
    }
  }
  if (_flRvLockText()) { _flRvSignProblem(_flRvLockText(), true); return null; }
  if (!pw) { _flRvSignProblem((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.ui.call.09b8464489", { defaultValue: "Type your password to sign." }) : ('Type your password to sign.'))); return null; }
  _flRvSignBusy(true);
  return { pw };
}
// Jun, 21 Oct: a signing problem is said in the dialog, not in a toast at the bottom: the reason under the password,
// the box shakes, the password is cleared to try again. Locked: Sign is off until the lock ends. false when no
// signing dialog is open (the caller then opens one).
function _flRvSignProblem(msg, locked) {
  const pw = document.getElementById('fl-sign-pw'), errEl = document.getElementById('fl-sign-err');
  if (!pw || !errEl) return false;
  _flRvSignBusy(false);
  errEl.textContent = msg; errEl.hidden = false;
  const box = pw.closest('.modal');
  if (box) { box.classList.remove('fl-sign-shake'); void box.offsetWidth; box.classList.add('fl-sign-shake'); }
  pw.value = '';
  // Each try starts hidden: the eye goes back off with the cleared field.
  if (pw.type !== 'password') { const eye = pw.parentNode && pw.parentNode.querySelector && pw.parentNode.querySelector('.fl-sign-eye'); pw.type = 'password'; if (eye) { eye.innerHTML = _FL_EYE_OFF; eye.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.js.text.d00c613a32", { defaultValue: "Show password" }) : ('Show password'))); eye.setAttribute('aria-pressed', 'false'); } }
  if (locked) _flRvSignLockButton();
  else try { pw.focus(); } catch (_) {}
  return true;
}
// Sign off while the server checks (no double submit), and while signing is locked.
function _flRvSignBusy(on) {
  const b = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  if (b && !_flRvLockText()) b.disabled = !!on;
}
function _flRvSignLockButton() {
  const b = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  if (!b || !_flRvLockText()) return;
  b.disabled = true;
  setTimeout(() => { if (b.isConnected && !_flRvLockText()) { b.disabled = false; const e = document.getElementById('fl-sign-err'); if (e) { e.textContent = ''; e.hidden = true; } } }, _flRvLockUntil - Date.now() + 500);
}
const _FL_EYE = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M1.5 10S4.5 4 10 4s8.5 6 8.5 6-3 6-8.5 6S1.5 10 1.5 10z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="10" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
const _FL_EYE_OFF = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M1.5 10S4.5 4 10 4s8.5 6 8.5 6-3 6-8.5 6S1.5 10 1.5 10z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="10" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 17L17 3" stroke="currentColor" stroke-width="1.5"/></svg>';
// The eye: show what was typed, to check it; hidden again on the next sign attempt's clear. The icon is the state
// (Jun, 21 Oct): crossed out while hidden, open while shown.
function _flRvPwToggle(btn) {
  const pw = document.getElementById('fl-sign-pw');
  if (!pw) return;
  const show = pw.type === 'password';
  pw.type = show ? 'text' : 'password';
  btn.innerHTML = show ? _FL_EYE : _FL_EYE_OFF;
  btn.setAttribute('aria-label', show ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.js.text.775e01c4d0", { defaultValue: "Hide password" }) : ('Hide password')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.js.text.d00c613a32", { defaultValue: "Show password" }) : ('Show password')));
  btn.setAttribute('aria-pressed', show ? 'true' : 'false');
  try { pw.focus(); } catch (_) {}
}
function _flRvAskSign(kind, id, action, err) {
  const k = FL_REVIEW_KINDS[kind], rec = _flRvRecord(kind, id);
  if (!k || !rec) return;
  showModal(flMsg('ui.rv.sign_prefix', null, "Sign:") + ' ' + FL_SIGN_MEANING[action], `
    <p style="margin:0 0 10px;font-size:13px;line-height:1.5">${esc(k.noun[0].toUpperCase() + k.noun.slice(1))} <strong>${esc(rec.uid || '')}${(rec.name || rec.reportName) ? ' · ' + esc(rec.name || rec.reportName) : ''}</strong>, ${flMsg('ui.rv.sign_version_meaning', null, "the version you are looking at. Meaning:")} <strong>${esc(FL_SIGN_MEANING[action])}</strong>.</p>
    ${_flRvSignFields(err)}`,
    () => { _flRvSignRead().then(v => { if (v) flReviewAct(kind, id, action, null, v.pw); }); return false; }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.9ba29c2724", { defaultValue: "Sign" }) : ('Sign')));
  setTimeout(() => { try { (document.getElementById('fl-sign-name') || document.getElementById('fl-sign-pw')).focus(); } catch (_) {} }, 50);
  _flRvEnterSubmits();
}
// Enter in the password box signs.
function _flRvEnterSubmits() {
  setTimeout(_flRvSignLockButton, 0);
  setTimeout(() => { const pw = document.getElementById('fl-sign-pw'); if (pw) pw.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (typeof submitModal === 'function') submitModal(); } }); }, 60);
}
function _flRvOverrideOn() { try { const p = window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null; return !p || p.reviewOverride !== false; } catch (_) { return true; } }
// A maker, or the one who sent it: the server refuses their approval.
function flReviewIsMaker(rec) {
  const me = _flRvMe(), s = rec && rec.review && rec.review.sent;
  return !!(me && (flReviewMakers(rec).includes(me) || (s && s.by === me)));
}
// "Made by Leo, Dan and you", for the bar.
function _flRvMadeBy(rec) {
  const names = flReviewMakers(rec).map(u => _flRvName(u));
  if (!names.length) return '';
  return flMsg('ui.rv.made_by', { names: esc(names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' ' + flMsg('ui.rv.and', null, "and") + ' ' + names[names.length - 1]) }, "Made by {{names}}.");
}

// Names: the review keeps account ids; the member list turns them into names (once loaded, the bars redraw).
const _flRvNames = {};
let _flRvNamesAsked = 0;
function _flRvName(uid, email) {
  if (uid && _flRvNames[uid]) return _flRvNames[uid];
  if (uid && uid === _flRvMe()) return flMsg('ui.rv.you', null, "you");
  _flRvLoadNames();
  return email ? String(email).split('@')[0] : flMsg('ui.rv.someone', null, "someone");
}
function _flRvLoadNames() {
  if (Date.now() - _flRvNamesAsked < 60000 || !window.__pro || typeof window.__pro.listMembers !== 'function') return;
  _flRvNamesAsked = Date.now();
  Promise.resolve(window.__pro.listMembers()).then(list => {
    let changed = false;
    (list || []).forEach(m => { if (m && m.userId && m.name && _flRvNames[m.userId] !== m.name) { _flRvNames[m.userId] = m.name; changed = true; } });
    if (changed) _flRvRedrawBars();
  }, () => {});
}
function _flRvWhen(at) {
  const d = at ? new Date(at) : null;
  if (!d || isNaN(d)) return '';
  return typeof flFmtDateTime === 'function' ? flFmtDateTime(d) : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function _flRvRecord(kind, id) {
  const k = FL_REVIEW_KINDS[kind];
  return k && Array.isArray(db[k.coll]) ? db[k.coll].find(x => x && x.id === id) : null;
}

// The bar under a record's title: its state, who and when, and the one action that fits the person looking.
// "Here's your button" (Jun, 22 Oct): arriving at a record from a "do this" place (the review list, its toast, the
// dashboard's For you row, an email or QR link) while it waits for you, the bar scrolls into view and the one button that
// fits pulses twice: Approve for a reviewer, Send for review again for the maker it came back to. Nothing otherwise.
let _flRvPoint = null;
function flReviewPoint(kind, id) {
  if (!flReviewOn() || !FL_REVIEW_KINDS[kind]) return;
  const q = flReviewQueue();
  if (![...q.waiting, ...q.returned].some(it => it.kind === kind && it.rec.id === id)) return;
  _flRvPoint = { kind, id, until: Date.now() + 8000 };
}
function _flRvPointNow() {
  const p = _flRvPoint;
  if (!p || Date.now() > p.until || typeof document === 'undefined') return;
  let bar = document.querySelector(`[data-review-bar="${p.kind}:${p.id}"]`);
  if (bar && bar.hidden) bar = document.querySelector(`[data-review-quiet="${p.kind}:${p.id}"]`) || bar;
  if (!bar) return;
  _flRvPoint = null;
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  try { bar.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' }); } catch (_) {}
  const b = bar.querySelector('.fl-rv-approve') || bar.querySelector('.fl-rv-send');
  if (!b) return;
  b.classList.remove('fl-rv-point'); void b.offsetWidth; b.classList.add('fl-rv-point');
  setTimeout(() => { if (b.isConnected) b.classList.remove('fl-rv-point'); }, 2000);
}
function flReviewBarHtml(kind, rec) {
  if (!flReviewOn() || !rec || !FL_REVIEW_KINDS[kind]) return '';
  if (_flRvPoint && _flRvPoint.kind === kind && _flRvPoint.id === rec.id) setTimeout(_flRvPointNow, 80);
  return `<div class="fl-review-bar" data-review-bar="${esc(kind)}:${esc(rec.id)}"${flReviewQuiet(kind, rec) ? ' hidden' : ''}>${_flRvBarInner(kind, rec)}</div>`;
}
// Never sent for review, and nothing to tell (not changed after an approval, not taken back): the default state of
// most records. It used to hold a whole row under the breadcrumb ("Not reviewed · Not reviewed yet."); now the bar
// is hidden and the breadcrumb row carries a small pill with Send for review (Jun, 20 Nov). Every other state, and
// the two with news, keep the bar.
// Formulas only (Jun, 20 Nov, 14h): a test report keeps the full row, never reviewed or not.
function flReviewQuiet(kind, rec) {
  if (kind !== 'formulation' || !rec || flReviewState(rec) !== 'none') return false;
  const rv = rec.review || {};
  return !rv.dropped && !rv.takenBack;
}
// The breadcrumb row's end. Always drawn (hidden when the bar shows), so a redraw in place can swap the two.
function flReviewQuietHtml(kind, rec) {
  if (!flReviewOn() || !rec || !FL_REVIEW_KINDS[kind]) return '';
  return `<span class="fl-review-quiet" data-review-quiet="${esc(kind)}:${esc(rec.id)}"${flReviewQuiet(kind, rec) ? '' : ' hidden'}>${_flRvQuietInner(kind, rec)}</span>`;
}
function _flRvQuietInner(kind, rec) {
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const send = _flRvCan(FL_REVIEW_KINDS[kind].write)
    ? `<button type="button" class="fl-rv-quiet-send fl-rv-send" ${online ? '' : 'disabled title="' + flMsg('ui.rv.needs_connection', null, "Needs a connection") + '"'} onclick="flReviewAct('${kind}','${escJsAttr(rec.id)}','send')">${flMsg('ui.rv.send_for_review', null, "Send for review")}</button>` : '';
  // A reviewer who didn't make it approves it here too (0284).
  const appr = _flRvCan('result.approve') && !flReviewIsMaker(rec)
    ? `<button type="button" class="fl-rv-quiet-send fl-rv-approve" ${online ? '' : 'disabled title="' + flMsg('ui.rv.needs_connection', null, "Needs a connection") + '"'} onclick="flReviewAct('${kind}','${escJsAttr(rec.id)}','approve')">${flMsg('ui.rv.approve', null, "Approve")}</button>` : '';
  return `<span class="fl-review-pill is-none sm">${esc(FL_REVIEW_LABEL.none)}</span>${appr}${send}`;
}
// What changed in the newest version of a formula, against the version before it: the reviewer reads it in the bar
// instead of opening Versions, then Diff (dogfooding 28 Nov). Composition rows only, at most four, then "+N more".
function _flRvChangeLine(kind, rec) {
  if (kind !== 'formulation' || !rec || typeof db === 'undefined') return '';
  const vs = (db.formulaVersions || []).filter(v => v && v.formulationId === rec.id && v.snapshot).sort((a, b) => (a.versionNumber || 0) - (b.versionNumber || 0));
  if (vs.length < 2) return '';
  const prev = vs[vs.length - 2];
  const key = c => c && (c.ingredientId ? 'i:' + c.ingredientId : 's:' + (c.formulationId || ''));
  const nameOf = c => c.ingredientId ? ((db.ingredients || []).find(x => x && x.id === c.ingredientId) || {}).name || flMsg('ui.rv.an_ingredient', null, "an ingredient") : ((db.formulations || []).find(x => x && x.id === c.formulationId) || {}).name || flMsg('ui.rv.a_sub_formula', null, "a sub-formula");
  const amt = c => `${c.amount}${c.unit ? ' ' + c.unit : ''}`;
  const was = new Map((prev.snapshot.composition || []).filter(Boolean).map(c => [key(c), c]));
  const now = new Map((rec.composition || []).filter(Boolean).map(c => [key(c), c]));
  const out = [];
  now.forEach((n, k) => { const o = was.get(k); if (!o) out.push(flMsg('ui.rv.change_added', { name: nameOf(n), amount: amt(n) }, "{{name}} added ({{amount}})")); else if (String(o.amount) !== String(n.amount) || (o.unit || '') !== (n.unit || '')) out.push(flMsg('ui.rv.change_amount', { name: nameOf(n), from: amt(o), to: amt(n) }, "{{name}} {{from}} → {{to}}")); });
  was.forEach((o, k) => { if (!now.has(k)) out.push(flMsg('ui.rv.change_removed', { name: nameOf(o) }, "{{name}} removed")); });
  // The note the editor typed with the change. It sat only in the Versions table, so the reviewer saw the amounts
  // move with no word on why (dogfood 25 Dec).
  const _note = String((vs[vs.length - 1] || {}).changeNote || '').trim();
  const noteHtml = _note ? ` <span class="fl-rv-note">“${esc(_note)}”</span>` : '';
  const link = typeof diffFormulaVersion === 'function' ? ` <a class="fl-rv-diff" style="cursor:pointer;text-decoration:underline" onclick="diffFormulaVersion('${escJsAttr(prev.id)}')">${flMsg('ui.rv.see_diff', null, "See the diff")}</a>` : '';
  const alg = typeof flAllergenDelta === 'function' ? flAllergenDeltaText(flAllergenDelta(rec, prev.snapshot.composition, rec.composition)) : '';
  const algHtml = alg ? ` <strong class="fl-rv-allergen">${esc(alg)}</strong>` : '';
  if (!out.length) return ` <span class="fl-rv-changes">${flMsg('ui.rv.no_comp_change', { n: prev.versionNumber }, "No composition change from version {{n}}.")}${link}</span>${noteHtml}${algHtml}`;
  return ` <span class="fl-rv-changes">${flMsg('ui.rv.changes_from', { n: prev.versionNumber, list: out.slice(0, 4).map(esc).join(', ') }, "Changes from version {{n}}: {{list}}")}${out.length > 4 ? ', +' + flMsg('ui.rv.more_count', { n: out.length - 4 }, "{{n}} more") : ''}.${link}</span>${noteHtml}${algHtml}`;
}
// A version saved after the send: the content moved while it sat with the reviewer, so what they are looking at is
// no longer what they would approve (the server refuses that approve with 'changed'; the banner said nothing until
// then, dogfood 25 Dec). Formulas only, where versions are kept.
function _flRvEditedAfterSend(kind, rec, sentAt) {
  if (kind !== 'formulation' || !rec || !sentAt || typeof db === 'undefined') return null;
  const t = Date.parse(sentAt);
  if (!Number.isFinite(t)) return null;
  const later = (db.formulaVersions || []).filter(v => v && v.formulationId === rec.id && v.snapshot && Date.parse(v.snapshotAt) > t + 1000)
    .sort((a, b) => (a.versionNumber || 0) - (b.versionNumber || 0));
  return later.length ? later[later.length - 1] : null;
}
function _flRvBarInner(kind, rec) {
  const k = FL_REVIEW_KINDS[kind], rv = rec.review || {}, st = flReviewState(rec);
  const canWrite = _flRvCan(k.write), canApprove = _flRvCan('result.approve'), maker = flReviewIsMaker(rec);
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const btn = (action, label, cls, tip) => `<button class="btn ${cls} btn-sm" ${online ? '' : 'disabled title="' + flMsg('ui.rv.needs_connection', null, "Needs a connection") + '"'}
      onclick="flReviewAct('${kind}','${escJsAttr(rec.id)}','${action}')"${online && tip ? ` title="${esc(tip)}"` : ''}>${label}</button>`;
  let text = '', actions = '';
  if (st === 'none') {
    const dr = rv.dropped, tb = rv.takenBack;
    text = dr ? flMsg('ui.rv.changed_after_pre', { who: esc(_flRvName(dr.by)) }, "Changed after approval by {{who}}") + (dr.at ? ' ' + flMsg('ui.rv.changed_after_on', { when: esc(_flRvWhen(dr.at)) }, "on {{when}}") : '') + flMsg('ui.rv.changed_after_suf', null, ": send it for review again.") + _flRvChangeLine(kind, rec)
      : tb ? flMsg('ui.rv.taken_back_pre', { who: esc(_flRvName(tb.by, tb.email)) }, "Taken back from review by {{who}}") + (tb.at ? ' · ' + esc(_flRvWhen(tb.at)) : '') + '.' : flMsg('ui.rv.not_reviewed_yet', null, "Not reviewed yet.");
    // A reviewer who didn't make it approves it here, with no send first (DF-1216 T2, 0284): sending it herself
    // would make her its sender, and a sender can't approve.
    const directOk = canApprove && !maker;
    if (directOk) actions = btn('approve', flMsg('ui.rv.approve_btn', null, "✓ Approve"), 'fl-rv-approve', flMsg('ui.rv.approve_tip_pre', null, "Approve this version of the") + ' ' + k.noun);
    if (canWrite) actions += btn('send', flMsg('ui.rv.send_for_review', null, "Send for review"), 'btn-secondary fl-rv-send', flMsg('ui.rv.send_tip_pre', null, "A reviewer who didn't make or change this") + ' ' + k.noun + ' ' + flMsg('ui.rv.send_tip_suf', null, "approves it or returns it with a note"));
  } else if (st === 'sent') {
    const s = rv.sent || rv;
    text = flMsg('ui.rv.sent_by', { who: esc(_flRvName(s.by, s.email)) }, "Sent by {{who}}") + (s.at ? ' · ' + esc(_flRvWhen(s.at)) : '') + '. ' + _flRvMadeBy(rec);
    text += _flRvChangeLine(kind, rec);
    const _after = _flRvEditedAfterSend(kind, rec, s.at);
    if (_after) {
      text += ` <strong class="fl-rv-stale">Changed since it was sent (version ${_after.versionNumber}${_after.changeNote ? `: “${esc(String(_after.changeNote).trim())}”` : ''}), so it has to be sent again before anyone approves it.</strong>`;
      if (canWrite) actions += btn('send', 'Send again', 'btn-secondary fl-rv-send', `The reviewer gets the version as it stands now`);
    }
    if (_after) {
      if ((s.by && s.by === _flRvMe()) || _flRvOwner()) actions += btn('takeback', flMsg('ui.rv.take_back', null, "Take back"), 'btn-secondary', flMsg('ui.rv.take_back_tip', null, "Pull it back from review; nothing is approved"));
    }
    else if (canApprove && !maker) actions = btn('approve', flMsg('ui.rv.approve_btn', null, "✓ Approve"), 'fl-rv-approve', flMsg('ui.rv.approve_tip_pre', null, "Approve this version of the") + ' ' + k.noun) + btn('return', flMsg('ui.rv.return_btn', null, "Return"), 'btn-secondary fl-rv-return', flMsg('ui.rv.return_tip', null, "Send it back with a note saying what to fix"));
    else if (canApprove && maker) text += ' <span class="fl-review-why">' + flMsg('ui.rv.why_own_work', null, "You made, changed or sent this since its last approval, so another reviewer must approve it.") + '</span>';
    else if (!_after) text += ' ' + flMsg('ui.rv.waiting_reviewer', null, "Waiting for a reviewer.");
    // 3A-7: the sender or the owner can pull it back (approves nothing; unsticks a send nobody can act on).
    if (!_after && ((s.by && s.by === _flRvMe()) || _flRvOwner())) actions += btn('takeback', 'Take back', 'btn-secondary', 'Pull it back from review; nothing is approved');
  } else if (st === 'approved') {
    const s = rv.sent;
    text = rv.override
      ? `<span class="fl-review-pill is-override">${flMsg('ui.rv.owner_override', null, "Owner override")}</span> ${flMsg('ui.rv.approved_by_pre', { who: esc(rv.signer || _flRvName(rv.by, rv.email)) }, "Approved by {{who}}")}${rv.sig ? ' <span class="fl-esig">' + flMsg('ui.rv.esig', null, "e-signed") + '</span>' : ''} ${flMsg('ui.rv.as_owner_no_review', null, "as owner, without an independent review")}${rv.at ? ' · ' + esc(_flRvWhen(rv.at)) : ''}${rv.note ? `: <q>${esc(rv.note)}</q>` : '.'}`
      : `${flMsg('ui.rv.approved_by_pre', { who: esc(rv.signer || _flRvName(rv.by, rv.email)) }, "Approved by {{who}}")}${rv.at ? ' · ' + esc(_flRvWhen(rv.at)) : ''}${s && s.by ? ` · ${flMsg('ui.rv.sent_by_lower', null, "sent by")} ${esc(_flRvName(s.by, s.email))}` : ''}${rv.note ? `: <q>${esc(rv.note)}</q>` : '.'}${rv.sig ? ' <span class="fl-esig" title="' + flMsg('ui.rv.esig_title', null, "Electronic signature: password confirmed, kept with the record") + '">' + flMsg('ui.rv.esig', null, "e-signed") + '</span>' : ''}`;
    if (canApprove) actions = btn('return', flMsg('ui.rv.withdraw_approval_ellipsis', null, "Withdraw approval…"), 'btn-secondary fl-rv-withdraw', flMsg('ui.rv.withdraw_tip', null, "Take the approval back, with a note; it goes back to its maker"));
  } else if (st === 'returned') {
    text = flMsg('ui.rv.returned_by', { who: esc(_flRvName(rv.by, rv.email)) }, "Returned by {{who}}") + (rv.at ? ' · ' + esc(_flRvWhen(rv.at)) : '') + (rv.note ? `: <q>${esc(rv.note)}</q>` : '.');
    // Not for the reviewer who returned it: it waits on its maker's fix (dogfood 17 Dec, round 9: Maria saw "Send for
    // review again" right after returning Dan's soap).
    const returner = rv.by && rv.by === _flRvMe();
    if (canWrite && !returner) actions = btn('send', flMsg('ui.rv.send_again', null, "Send for review again"), 'btn-secondary fl-rv-send', flMsg('ui.rv.send_again_tip', null, "After fixing what the note asks"));
    else if (returner) text += ' <span class="fl-review-why">' + flMsg('ui.rv.waiting_maker', null, "Waiting for its maker to fix it.") + '</span>';
  }
  return `<span class="fl-review-pill is-${st}">${esc(FL_REVIEW_LABEL[st])}</span>
    <span class="fl-review-text">${text}</span>${actions ? `<span class="fl-review-actions">${actions}</span>` : ''}`;
}
function _flRvRedrawBars() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('[data-review-bar]').forEach(el => {
    const [kind, id] = String(el.getAttribute('data-review-bar')).split(':');
    const rec = _flRvRecord(kind, id);
    if (rec) { el.innerHTML = _flRvBarInner(kind, rec); el.hidden = flReviewQuiet(kind, rec); }
  });
  document.querySelectorAll('[data-review-quiet]').forEach(el => {
    const [kind, id] = String(el.getAttribute('data-review-quiet')).split(':');
    const rec = _flRvRecord(kind, id);
    if (rec) { el.innerHTML = _flRvQuietInner(kind, rec); el.hidden = !flReviewQuiet(kind, rec); }
  });
}

// BW1 (Jun, 20 Oct: a quiet notice, not a warning). A trial batch of an unapproved formula is how it gets tested, so
// Make Batch only says so, and the batch keeps a small tag for later. Team only (Pro's status is a free label).
// Samples: nothing (sampling an unapproved formula is normal).
function flBatchFormulaUnapproved(formId) {
  if (!flReviewOn() || !formId) return false;
  const f = (db.formulations || []).find(x => x && x.id === formId);
  return !!f && flReviewState(f) !== 'approved';
}
function flBatchApprovalNoteHtml(formId) {
  if (!flBatchFormulaUnapproved(formId)) return '';
  const st = flReviewState((db.formulations || []).find(x => x && x.id === formId));
  const why = st === 'sent' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.ui.var.cd9c3a4cbc", { defaultValue: "it’s waiting for review" }) : ('it’s waiting for review')) : st === 'returned' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.ui.var.7cb28526ca", { defaultValue: "it was returned for changes" }) : ('it was returned for changes')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.ui.var.9e6db5f04a", { defaultValue: "it hasn’t been reviewed" }) : ('it hasn’t been reviewed'));
  return `<div class="fl-bw-note">${flMsg('ui.rv.not_approved_note', { why }, "Not approved yet ({{why}}): fine for a trial batch.")}</div>`;
}
// The tag is history: the formula wasn't approved when the batch was made. When that same formula (no change since
// the batch) was approved afterwards, it says so instead: "Unapproved formula" beside a formula that reads Approved
// looked wrong (Jun, 19 Nov: batch 74, made 36 s before its formula was approved).
function flBatchUnapprovedTagHtml(b) {
  if (!b || !b.formulaUnapproved) return '';
  const f = b.formulationId ? (db.formulations || []).find(x => x && x.id === b.formulationId) : null;
  const rv = f && f.review;
  // "No change" = the recipe: the batch's version snapshot still matches the formula's composition and steps (3 Dec:
  // BATCH-0214 stayed "Unapproved formula" because a price edit 5 min later moved updatedAt). No snapshot: no edit since.
  const snap = (b.formulaVersionId && typeof getFormulaVersion === 'function') ? (getFormulaVersion(b.formulaVersionId) || {}).snapshot : null;
  const recipe = x => JSON.stringify([(x.composition || []).map(c => [c.ingredientId || '', c.formulationId || '', String(c.amount), c.unit || '']), (x.steps || []).map(st => st && st.description || '')]);
  const same = f && (snap ? recipe(snap) === recipe(f) : String(f.updatedAt || '') <= String(b.createdAt));
  const later = f && flReviewState(f) === 'approved' && rv && rv.at && b.createdAt
    && String(rv.at) > String(b.createdAt) && same;
  return later
    ? ` <span class="fl-bw-tag" data-tip="${esc(flMsg('ui.rv.approved_after_batch_tip', { when: _flRvWhen(rv.at) }, "The formula was approved {{when}}, after this batch was made, with no change to the recipe in between."))}">${flMsg('ui.rv.approved_after_batch', null, "Approved after this batch")}</span>`
    : ' <span class="fl-bw-tag" title="' + flMsg('ui.rv.unapproved_formula_title', null, "Made from a formula that wasn’t approved at the time") + '">' + flMsg('ui.rv.unapproved_formula', null, "Unapproved formula") + '</span>';
}

// A small chip in lists. Formulas already say Under Review / Approved in their status, so they only show Returned.
function flReviewBadgeHtml(kind, rec) {
  if (!flReviewOn() || !rec) return '';
  const st = flReviewState(rec);
  if (st === 'approved' && rec.review && rec.review.override) return ` <span class="fl-review-pill is-override sm" title="${esc(flMsg('ui.rv.approved_by_owner_override', null, "Approved by owner override") + (rec.review.note ? ': ' + rec.review.note : ''))}">${flMsg('ui.rv.owner_override', null, "Owner override")}</span>`;
  if (st === 'none' || (kind === 'formulation' && st !== 'returned')) return '';
  const tip = st === 'returned' && rec.review && rec.review.note ? ` title="${esc(flMsg('ui.rv.returned_label', null, "Returned:") + ' ' + rec.review.note)}"` : '';
  return ` <span class="fl-review-pill is-${st} sm"${tip}>${esc(FL_REVIEW_LABEL[st])}</span>`;
}

const _FL_RV_ERR = {
  get 'changed'() { return flMsg('api.review.changed', null, "This changed since you opened it. The latest version is loading: review that one."); },
  get 'own-work'() { return flMsg('api.review.own_work', null, "You made, changed or sent this since its last approval, so another reviewer must approve it."); },
  get 'already-sent'() { return flMsg('api.review.already_sent', null, "It has already been sent for review."); },
  get 'no-answer'() { return flMsg('api.review.no_answer', null, "The server didn’t answer in time. The record is being refreshed: check it before trying again."); },
  get 'not-sent'() { return flMsg('api.review.not_sent', null, "It has to be sent for review first."); },   // also what a server without 0284 says to an unsent approve
  get 'not-allowed'() { return flMsg('api.review.not_allowed', null, "Your role can’t do that."); },
  get 'note-needed'() { return flMsg('api.review.note_needed', null, "Say what needs fixing."); },
  get 'not-found'() { return flMsg('api.review.not_found', null, "This record isn’t available any more."); },
  get 'not-team'() { return flMsg('api.review.not_team', null, "Reviews are part of Team."); },
  get 'offline'() { return flMsg('api.review.offline', null, "Reviews need a connection."); },
  get 'missing'() { return flMsg('api.review.missing', null, "Reviews aren’t switched on for this workspace yet."); },
  get 'no-reviewer'() { return flMsg('api.review.no_reviewer', null, "Nobody else who can approve it can see it. A lab manager can, or add a QA reviewer to the project’s staff."); },
  get 'not-owner'() { return flMsg('api.review.not_owner', null, "Only the workspace owner can do that."); },
  get 'override-off'() { return flMsg('api.review.override_off', null, "The owner override is switched off for this workspace (Settings › Security)."); },
  get 'code-needed'() { return flMsg('api.review.code_needed', null, "Signing here needs a code from your authenticator app."); },
  get 'password-expired'() { return flMsg('api.review.password_expired', null, "Your password has expired in this workspace. Choose a new one (Settings › Security), then sign."); },
  get 'sign-locked'() { return flMsg('api.review.sign_locked', null, "Signing is locked after 5 wrong passwords. The workspace owner has been told."); },
};
let _flRvBusy = false;
// Ask the server; it answers for the version the person is looking at (rec.updatedAt).
// The lot a report's sample was taken from (incoming QC), else null: the out-of-spec confirm names the lot, not a batch.
function _flRvLotOf(rec) {
  const smp = rec && rec.sampleId && (db.samples || []).find(x => x && x.id === rec.sampleId);
  return (smp && smp.lotId && (db.lots || []).find(l => l && l.id === smp.lotId)) || null;
}
// A retest of this report that now passes (DF-1215b L8: the approve dialog said nothing about TEST-0328 at pH 8.4).
function _flRvRetestLine(rec) {
  const rt = (db.testResults || []).filter(t => t && !t._trashed && t.retestOf === rec.id);
  if (!rt.length) return '';
  const pass = rt.filter(t => typeof _testRollupStatus === 'function' && _testRollupStatus(t.measurements, t.templateId, t) === 'pass');
  const ids = (pass.length ? pass : rt).map(t => esc(t.uid || 'a retest')).join(', ');
  return ' ' + (pass.length ? flMsg('ui.rv.retest_pass', { ids }, "Retested within spec: <strong>{{ids}}</strong>, which replaces it on the CoA.") : flMsg('ui.rv.retest_plain', { ids }, "Retested: {{ids}}."));
}
async function flReviewAct(kind, id, action, note, password, _oosOk) {
  const k = FL_REVIEW_KINDS[kind], rec = _flRvRecord(kind, id);
  if (!k || !rec || _flRvBusy) return;
  // Approving a report with a failing reading says what the approval means first (out-of-spec sim, 19 Nov: one click
  // approved an Out-of-spec report). It confirms the readings, not the product.
  if (kind === 'testResult' && action === 'approve' && !_oosOk && password == null && typeof _testRollupStatus === 'function'
      && typeof confirmDataAction === 'function' && _testRollupStatus(rec.measurements, rec.templateId, rec) === 'fail') {
    const bad = (rec.measurements || []).filter(m => typeof _evalPassFail === 'function' && _evalPassFail(m, rec.templateId) === 'fail')
      .map(m => `${m.parameter} ${m.value}${m.unit ? ' ' + m.unit : ''}`).slice(0, 4);
    confirmDataAction({ title: flMsg('ui.rv.oos_title', null, "Approve an out-of-spec report?"),
      message: flMsg('ui.rv.oos_pre', { readings: bad.length === 1 ? flMsg('ui.rv.a_reading', null, "a reading") : flMsg('ui.rv.readings', null, "readings") }, "This report has {{readings}} outside spec") + (bad.length ? ': <strong>' + bad.map(esc).join(', ') + '</strong>' : '') +
        '. ' + flMsg('ui.rv.oos_confirm', null, "Approving confirms the readings are valid.") + ' ' + (_flRvLotOf(rec) ? flMsg('ui.rv.oos_no_release_lot', null, "It does not release the lot.") : flMsg('ui.rv.oos_no_pass_batch', null, "It does not pass the batch.")) + _flRvRetestLine(rec),
      // The approval says so (dogfooding 26 Nov: the trail read "Approved: TEST-0193", nothing about the failing pH): the
      // note rides on the review and the trail row, and the approved bar and the print show it.
      confirmLabel: flMsg('ui.rv.approve_oos_btn', null, "Approve as out of spec"), onConfirm: () => flReviewAct(kind, id, action, note || flMsg('ui.rv.approved_oos_note', { readings: bad.length ? bad.join(', ') : flMsg('ui.rv.a_reading_outside_spec', null, "a reading outside spec") }, "Approved as out of spec: {{readings}}"), password, true) });
    return;
  }
  // PW1-d (0197): signing in a workspace that requires the authenticator app asks for a fresh code first, before the
  // password dialog opens (one dialog at a time).
  const signs = _flRvSignOn() && (action === 'approve' || action === 'override' || (action === 'return' && flReviewState(rec) === 'approved'));
  if (signs && note == null && password == null && window.flMfaSignReady && !(await window.flMfaSignReady())) return;
  // Sending a record you could approve makes you its sender, and a sender can't approve (DF-1216 T2): say so first.
  if (action === 'send' && note !== 'confirmed-send' && flReviewState(rec) === 'none' && _flRvCan('result.approve') && !flReviewIsMaker(rec)
      && typeof confirmDataAction === 'function') {
    confirmDataAction({ title: flMsg('ui.rv.send_self_title', null, "Send it for review yourself?"),
      message: flMsg('ui.rv.send_self_msg', null, "Whoever sends it can’t approve it, so another reviewer will have to. You can approve it now instead."),
      confirmLabel: 'Send for review', onConfirm: () => flReviewAct(kind, id, 'send', 'confirmed-send') });
    return;
  }
  if (action === 'send' && note === 'confirmed-send') note = null;
  if (action === 'return' && note == null) { _flRvAskNote(kind, id, flReviewState(rec) === 'approved'); return; }
  if (action === 'override' && note == null) { _flRvAskOverride(kind, id); return; }
  if (action === 'approve' && password == null && _flRvSignOn()) { _flRvAskSign(kind, id, 'approve'); return; }   // ES1
  _flRvBusy = true;
  const wasApproved = flReviewState(rec) === 'approved';
  let r;
  // A reply that never comes must not leave the buttons dead (dogfooding 8 Dec: the server took Leo's send, the answer
  // hung, and later clicks did nothing). After 20 s the buttons work again and the record is fetched fresh.
  try {
    r = await Promise.race([window.__pro.review(kind, id, action, rec.updatedAt || null, note || null, password || null),
      new Promise(res => setTimeout(() => res({ ok: false, error: 'no-answer' }), 20000))]);
  }
  catch (_) { r = { ok: false, error: 'offline' }; }
  finally { _flRvBusy = false; }
  // A signing dialog stays open while the server checks the password (its submit returns false). A signing problem
  // is shown in it (below); any other answer closes it.
  const signOpen = !!(password && document.getElementById('fl-sign-pw'));
  const signIssue = r && !r.ok && ['bad-password', 'sign-locked', 'sign-needed', 'name-needed'].includes(r.error);
  if (signOpen && !signIssue && typeof closeModal === 'function') closeModal();
  if (r && r.ok) {
    if (action === 'send') {
      // Who can approve it (the server checked: holds approval, can see it, didn't make it).
      const names = (r.reviewers || []).map(x => _flRvName(x.id, x.email));
      const list = names.length <= 3 ? names.join(names.length === 2 ? ' ' + flMsg('ui.rv.and', null, "and") + ' ' : ', ') : `${names.slice(0, 2).join(', ')} ` + flMsg('ui.rv.and', null, "and") + ' ' + flMsg('ui.rv.and_more', { n: names.length - 2 }, "{{n}} more");
      toast(names.length ? flMsg('ui.rv.sent_with_reviewers', { list }, "Sent for review. {{list}} can review it.") : flMsg('ui.rv.sent', null, "Sent for review."));
    } else if (action === 'approve' && _flRvHeldLot(kind, id)) {
      // The report was the lot's incoming QC and the lot is still on hold: say so, and open it on a click.
      const hl = _flRvHeldLot(kind, id);
      _flRvClickable(toast(flMsg('ui.rv.approved_lot_on_hold', { lot: hl.lotNumber || hl.uid || '' }, "Approved. Lot {{lot}} is still on hold: click to open it."), 'success', { duration: 12000 }),
        () => { if (typeof _dashOpenLot === 'function') _dashOpenLot(hl.ingredientId, hl.id); else navigate('ingredient-detail', hl.ingredientId); });
    } else toast(action === 'approve' ? flMsg('ui.rv.approved', null, "Approved.") : action === 'override' ? flMsg('ui.rv.approved_override_toast', null, "Approved by owner override. The reviewers who can see it are told tomorrow morning.")
      : action === 'takeback' ? flMsg('ui.rv.taken_back_toast', null, "Taken back from review.") : wasApproved ? flMsg('ui.rv.withdrawn_toast', null, "Approval withdrawn. It went back to its maker with your note.") : flMsg('ui.rv.returned_toast', null, "Returned with your note."));   // withdrawn: dogfooding 26 Nov
    // The reviewer's open Review request on this record is done with it (handoff sim, 20 Nov). Only an approval: a
    // return leaves it open, since the record comes back (Maria saw "done" and "returned to you" together).
    if (action === 'approve' && typeof flTalkReviewDone === 'function') flTalkReviewDone(kind, id);
  } else {
    const e = r && r.error;
    let msg = _FL_RV_ERR[e] || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.ui.var.c0805c02d9", { defaultValue: "That didn’t go through. Try again." }) : ('That didn’t go through. Try again.'));
    if (e === 'already-approved' && r.review) msg = flMsg('ui.rv.already_approved_by', { who: _flRvName(r.review.by, r.review.email) }, "Already approved by {{who}}.");
    if (e === 'no-reviewer' && !r.restricted) msg = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.ui.var.e6d3818fa1", { defaultValue: "Nobody else in this workspace can approve it. Give someone the QA reviewer or lab manager role." }) : ('Nobody else in this workspace can approve it. Give someone the QA reviewer or lab manager role.'));
    // ES1: signing answers. Reopen the right dialog; never say anything about the password itself beyond right / wrong.
    const signAct = action === 'return' ? 'withdraw' : action;
    const reask = (why) => signAct === 'approve' ? _flRvAskSign(kind, id, 'approve', why)
      : signAct === 'withdraw' ? _flRvAskNote(kind, id, true, why) : _flRvAskOverride(kind, id, null, why);
    // The code went stale while the dialog was open (over 5 minutes): a new one, then the same signature again.
    if (e === 'code-needed') {
      if (window.flMfaFreshCode && await window.flMfaFreshCode()) return flReviewAct(kind, id, action, note, password);
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.message.toast.fad1133739", { defaultValue: "Signing here needs a code from your authenticator app." }) : ('Signing here needs a code from your authenticator app.')));
      return;
    }
    if (e === 'sign-needed' || e === 'name-needed') {
      if (!_flRvSignProblem(e === 'name-needed' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.ui.call.b66b678c09", { defaultValue: "Type your full name: it is printed with your signature." }) : ('Type your full name: it is printed with your signature.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.ui.call.09b8464489", { defaultValue: "Type your password to sign." }) : ('Type your password to sign.')))) reask('');
      return;
    }
    if (e === 'bad-password') {
      const why = r.left === 1 ? flMsg('ui.rv.wrong_pw_one', { n: r.left }, "Wrong password. {{n}} try left before signing locks for 30 minutes.") : flMsg('ui.rv.wrong_pw_many', { n: r.left }, "Wrong password. {{n}} tries left before signing locks for 30 minutes.");
      if (!_flRvSignProblem(why)) reask(why);
      return;
    }
    if (e === 'sign-locked') {
      const t = r.until ? Date.parse(r.until) : NaN;
      _flRvLockUntil = isNaN(t) ? Date.now() + 30 * 60000 : t;
      msg = _flRvLockText();
      if (_flRvSignProblem(msg, true)) return;
    }
    if (e === 'reviewer-exists') msg = flMsg('ui.rv.not_dead_end', { who: (r.reviewers || []).map(x => _flRvName(x.id, x.email)).join(', ') || flMsg('ui.rv.someone', null, "someone") }, "Not a dead end: {{who}} can review it. Send it for review instead.");
    // 3A-7: at a real dead end the owner may approve, with a reason (unless switched off).
    if (e === 'no-reviewer' && _flRvOwner() && _flRvOverrideOn()) { _flRvAskOverride(kind, id, msg); return; }
    toast(msg);
    // Stale views: 'changed', a send that already went through, or no answer. Fetch what the server has.
    if (['changed', 'already-sent', 'no-answer'].includes(e) && window.__pro && typeof window.__pro.pullNow === 'function') { try { await window.__pro.pullNow(); } catch (_) {} }
  }
  _flRvRefresh();
  if (r && r.ok) _flRvAnimate(kind, id, action === 'return' && wasApproved ? 'withdraw' : action);
}
// The bar shows what just happened, in the new state's colour (Jun, 20 Oct): send slides up (blue), approve pops and
// draws a check (green; red ring for an owner override), return slides back (amber; red for a withdraw), take back
// fades. Under a second; nothing for people whose system asks for reduced motion (CSS).
const FL_RV_ANIM = { send: 'sent', approve: 'approved', override: 'override', return: 'returned', withdraw: 'withdrawn', takeback: 'takeback' };
function _flRvAnimate(kind, id, action) {
  const cls = FL_RV_ANIM[action];
  if (!cls || typeof document === 'undefined') return;
  const go = (tries) => {
    const bar = document.querySelector(`[data-review-bar="${kind}:${id}"]`);
    if (!bar) { if (tries < 10) setTimeout(() => go(tries + 1), 50); return; }
    bar.classList.remove(...Object.values(FL_RV_ANIM).map(c => 'fl-rv-anim-' + c));
    void bar.offsetWidth;   // restart the animation if the same action repeats
    bar.classList.add('fl-rv-anim-' + cls);
    const pill = bar.querySelector('.fl-review-pill');
    if (pill && (cls === 'approved' || cls === 'override') && !pill.querySelector('.fl-rv-check')) {
      pill.insertAdjacentHTML('afterbegin', '<svg class="fl-rv-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>');
    }
    setTimeout(() => bar.classList.remove('fl-rv-anim-' + cls), 1400);
  };
  // At once: the refresh has already drawn the bar. Waiting for an animation frame could leave it un-animated in a
  // busy or background tab (found 20 Oct: the send step showed no slide).
  go(0);
}
function _flRvAskNote(kind, id, withdraw, signErr) {
  const k = FL_REVIEW_KINDS[kind];
  showModal(withdraw ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.790b7ee08f", { defaultValue: "Withdraw approval" }) : ('Withdraw approval')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.c2178f4c2c", { defaultValue: "Return for changes" }) : ('Return for changes')), `
    <p style="margin:0 0 10px;font-size:13px;color:var(--text-muted)">${withdraw
      ? flMsg('ui.rv.withdraw_msg_pre', null, "The approval is taken back and the") + ' ' + esc(k.noun) + ' ' + flMsg('ui.rv.withdraw_msg_suf', null, "goes back to its maker. Say why; it’s kept in the audit trail.")
      : flMsg('ui.rv.return_msg_pre', null, "The") + ' ' + esc(k.noun) + ' ' + flMsg('ui.rv.return_msg_suf', null, "goes back to its maker. Say what needs fixing; it’s shown to them and kept in the audit trail.")}</p>
    <textarea id="fl-review-note" rows="3" maxlength="500" style="width:100%" placeholder="${kind === 'formulation' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.f465ffb811", { defaultValue: "e.g. Add the mixing procedure before approval" }) : ('e.g. Add the mixing procedure before approval')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.7b078a7136", { defaultValue: "e.g. The pH reading looks swapped with viscosity" }) : ('e.g. The pH reading looks swapped with viscosity'))}"></textarea>
    ${withdraw && _flRvSignOn() ? _flRvSignFields(signErr) : ''}`,
    () => {
      const v = (document.getElementById('fl-review-note') || {}).value || '';
      if (!v.trim()) { flRefuse(_FL_RV_ERR['note-needed'], 'fl-review-note'); return false; }
      if (withdraw && _flRvSignOn()) { _flRvSignRead().then(x => { if (x) flReviewAct(kind, id, 'return', v.trim(), x.pw); }); return false; }   // ES1: a withdrawal signs
      flReviewAct(kind, id, 'return', v.trim());
    }, false, null, withdraw ? (_flRvSignOn() ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.9cd1b99260", { defaultValue: "Sign and withdraw" }) : ('Sign and withdraw')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.227ef0bbae", { defaultValue: "Withdraw" }) : ('Withdraw'))) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.c1b35f9ab6", { defaultValue: "Return" }) : ('Return')));
  if (withdraw && _flRvSignOn()) _flRvEnterSubmits();
  setTimeout(() => { try { document.getElementById('fl-review-note').focus(); } catch (_) {} }, 50);
}
// 3A-7: the owner's way out of a dead end. Says what it is, asks why, and marks the record for good.
function _flRvAskOverride(kind, id, why, signErr) {
  const k = FL_REVIEW_KINDS[kind];
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.08f65311a7", { defaultValue: "Approve as owner" }) : ('Approve as owner')), `
    <p style="margin:0 0 8px;font-size:13px;line-height:1.55">${esc(why || flMsg('ui.rv.override_default_why', null, "Nobody independent can approve it."))}</p>
    <p style="margin:0 0 10px;font-size:13px;line-height:1.55;color:var(--text-muted)">${flMsg('ui.rv.override_pre', null, "As the owner you can approve this")} ${esc(k.noun)} ${flMsg('ui.rv.override_marked', null, "yourself. It is marked")}
      <strong>${flMsg('ui.rv.approved_by_owner_override', null, "Approved by owner override")}</strong> ${flMsg('ui.rv.override_tail', null, "with your reason, on the record, in the audit trail, and in tomorrow's email to the reviewers who can see it. Adding an independent reviewer is better when you can.")}</p>
    <textarea id="fl-review-override" rows="3" maxlength="500" style="width:100%" placeholder="${flMsg('ui.rv.override_placeholder', null, "Why it can't wait for an independent review")}"></textarea>
    ${_flRvSignOn() ? _flRvSignFields(signErr) : ''}`,
    () => {
      const v = (document.getElementById('fl-review-override') || {}).value || '';
      if (!v.trim()) { flRefuse(flMsg('ui.rv.override_reason_needed', null, "Give a reason; it is kept with the approval."), 'fl-review-override'); return false; }
      if (_flRvSignOn()) { _flRvSignRead().then(x => { if (x) flReviewAct(kind, id, 'override', v.trim(), x.pw); }); return false; }   // ES1: an override signs
      flReviewAct(kind, id, 'override', v.trim());
    }, false, null, _flRvSignOn() ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.b04a51b694", { defaultValue: "Sign and approve as owner" }) : ('Sign and approve as owner')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.dialog.modal.08f65311a7", { defaultValue: "Approve as owner" }) : ('Approve as owner')));
  if (_flRvSignOn()) _flRvEnterSubmits();
  // Solid red, unlike a normal Approve: an override should never look routine.
  try { const b = document.querySelector('#modal-backdrop .modal-footer .btn-primary'); if (b) b.classList.add('fl-rv-override-btn'); } catch (_) {}
  setTimeout(() => { try { document.getElementById('fl-review-override').focus(); } catch (_) {} }, 50);
}
function _flRvRefresh() {
  try {
    if (typeof currentView !== 'undefined' && (currentView === 'formulation-detail' || currentView === 'test-detail') && typeof navigate === 'function') {
      const run = () => navigate(currentView, _currentParams, true);
      if (typeof flKeepScroll === 'function') flKeepScroll(run); else run();
    } else _flRvRedrawBars();
  } catch (_) { _flRvRedrawBars(); }
}

// What a reviewer can act on (sent, not theirs), and what came back to a maker (returned, theirs).
function flReviewQueue() {
  if (!flReviewOn()) return { waiting: [], returned: [] };
  const canApprove = _flRvCan('result.approve'), waiting = [], returned = [];
  Object.entries(FL_REVIEW_KINDS).forEach(([kind, k]) => {
    (db[k.coll] || []).forEach(rec => {
      if (!rec || rec._trashed || rec.deletedAt) return;
      const st = flReviewState(rec);
      if (st === 'sent' && canApprove && !flReviewIsMaker(rec)) waiting.push({ kind, rec, at: (rec.review.sent || rec.review).at || '' });
      else if (st === 'returned' && flReviewIsMaker(rec)) returned.push({ kind, rec, at: rec.review.at || '' });
    });
  });
  waiting.sort((a, b) => String(a.at).localeCompare(String(b.at)));   // oldest first
  returned.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { waiting, returned };
}
function flReviewItemLabel(it) {
  const r = it.rec, k = FL_REVIEW_KINDS[it.kind];
  // A report says what it tested: the lot of incoming QC, else the batch (dogfood 17 Dec, round 10: Olu's "For you" row
  // read "TEST-0339 · Test report" for a held glycerin lot).
  let of = '';
  if (it.kind !== 'formulation' && r.sampleId) {
    const sm = (db.samples || []).find(x => x && x.id === r.sampleId);
    if (sm && sm.lotId && typeof flSampleLot === 'function') of = flSampleLot(sm).label || '';
    else if (sm && sm.batchId) { const b = (db.batches || []).find(x => x && x.id === sm.batchId); of = b ? b.uid || '' : ''; }
  }
  const main = it.kind === 'formulation' ? (r.name || k.noun) : (r.reportName || k.noun);
  return `${r.uid || ''}${r.uid ? ' · ' : ''}${main}${of && !String(main).includes(of) ? ' · ' + of : ''}`;
}

// Team formula statuses: Under Review and Approved follow the review, so they aren't offered by hand
// (the record's own current one stays in the list so a form shows it).
function flFormulaStatusChoices(list, current) {
  if (!Array.isArray(window.flMyCaps)) return list;
  return list.filter(s => (s !== 'Under Review' && s !== 'Approved') || s === current);
}

// What the print header says (a test report's PDF carries its review).
function flReviewPrintText(rec) {
  if (!flReviewOn() || !rec) return '';
  const st = flReviewState(rec), rv = rec.review || {};
  if (st === 'approved') return flMsg('ui.rv.approved_by', { who: _flRvName(rv.by, rv.email) }, "Approved by {{who}}") + (rv.at ? ', ' + _flRvWhen(rv.at) : '') + (rv.note && !rv.override ? ' (' + rv.note + ')' : '');
  if (st === 'sent') return flMsg('ui.rv.sent_not_approved', null, "Sent for review, not yet approved");
  if (st === 'returned') return flMsg('ui.rv.return_for_changes', null, "Return for changes");
  return flMsg('ui.rv.label_none', null, "Not reviewed");
}

// ---- Reaching the person (Jun, 20 Oct: "who is notified about the review? … make the notice more prominent") ----
// 1. Needs attention: the review rows are "for you", pinned above the lab-wide signals (dashboard.js).
// 2. The top-bar pill: "2 to review" on every page while something waits for you or came back to you.
// 3. A toast once when something new arrives after the app opened (a sync brought it); a click opens the record.
// Email, the backup channel, is decision 3A-5.
const _flRvSince = new Date().toISOString();
const _flRvToasted = new Set();
function flReviewPillUpdate() {
  if (typeof document === 'undefined') return;
  const el = document.getElementById('fl-review-pill');
  // 2b (0201): the pill is the bell: reviews, plus requests on you, your requests that moved and new mentions (also in Pro).
  const talk = typeof flTalkOn === 'function' && flTalkOn();
  if (talk && typeof flTalkInboxStale === 'function' && flTalkInboxStale()) flTalkInboxRefresh();
  if (!flReviewOn() && !talk) { if (el) el.hidden = true; return; }
  if (flReviewOn()) _flRvLoadNames();   // so a toast says "Dan Liu", not an address
  const q = flReviewQueue(), w = q.waiting.length, r = q.returned.length;
  const t = talk && typeof flTalkInboxCounts === 'function' ? flTalkInboxCounts() : { mentions: 0, assigned: 0, asked: 0 };
  if (el) {
    el.hidden = !(w || r || t.mentions || t.assigned || t.asked);
    el.textContent = [w ? flMsg('ui.rv.pill_to_review', { n: w }, "{{n}} to review") : '', r ? flMsg('ui.rv.pill_returned', { n: r }, "{{n}} returned to you") : '', t.assigned ? (t.assigned > 1 ? flMsg('ui.rv.pill_req_many', { n: t.assigned }, "{{n}} requests on you") : flMsg('ui.rv.pill_req_one', { n: t.assigned }, "{{n}} request on you")) : '',
      t.asked ? (t.asked > 1 ? flMsg('ui.rv.pill_moved_many', { n: t.asked }, "{{n}} requests moved") : flMsg('ui.rv.pill_moved_one', { n: t.asked }, "{{n}} request moved")) : '', t.mentions ? (t.mentions > 1 ? flMsg('ui.rv.pill_comment_many', { n: t.mentions }, "{{n}} new comments") : flMsg('ui.rv.pill_comment_one', { n: t.mentions }, "{{n}} new comment")) : ''].filter(Boolean).join(' · ');
    el.classList.toggle('has-returned', !w && !!(r || t.assigned || t.asked || t.mentions));
    // Something new for you arrived (a review, a request, a mention): the pill pulses once.
    const total = w + r + t.assigned + t.asked + t.mentions, ds = el.dataset;
    if (ds && ds.total != null && total > +ds.total) { el.classList.remove('fl-bell-ring'); void el.offsetWidth; el.classList.add('fl-bell-ring'); setTimeout(() => el.classList.remove('fl-bell-ring'), 1300); }
    if (ds) ds.total = String(total);
    el.title = total === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.attr.title.ce8bdac3fd", { defaultValue: "Open it" }) : ('Open it')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.attr.title.44ee05fb24", { defaultValue: "Open the list" }) : ('Open the list'));
  }
  const fresh = [...q.waiting.map(it => ({ ...it, how: 'sent' })), ...q.returned.map(it => ({ ...it, how: 'returned' }))]
    .filter(it => it.at && String(it.at) > _flRvSince && !_flRvToasted.has(`${it.kind}:${it.rec.id}:${it.at}`));
  fresh.forEach(it => _flRvToasted.add(`${it.kind}:${it.rec.id}:${it.at}`));
  // Approved (17 Nov: Dan heard when his formula was sent back, but nothing when Olu approved it): the person who sent
  // it is told once, while they are here. Not their own approval.
  const me = _flRvMe();
  if (me) Object.entries(FL_REVIEW_KINDS).forEach(([kind, k]) => (db[k.coll] || []).forEach(rec => {
    const rv = rec && !rec._trashed && !rec.deletedAt && rec.review;
    if (!rv || rv.state !== 'approved' || !rv.at || String(rv.at) <= _flRvSince || rv.by === me || !(rv.sent && rv.sent.by === me)) return;
    const key = `${kind}:${rec.id}:${rv.at}`; if (_flRvToasted.has(key)) return;
    _flRvToasted.add(key);
    _flRvClickable(toast(flMsg('ui.rv.toast_approved', { who: _flRvName(rv.by, rv.email), item: flReviewItemLabel({ kind, rec }) }, "{{who}} approved {{item}}. Click to open."), 'success', { duration: 12000 }),
      () => navigate(k.route, rec.id));
  }));
  if (fresh.length > 2) { const t = toast(flMsg('ui.rv.toast_new_count', { n: fresh.length }, "{{n}} new for review. Open the list from the top bar.")); _flRvClickable(t, () => flReviewOpenList()); return; }
  fresh.forEach(it => {
    const rv = it.rec.review || {}, who = it.how === 'sent' ? (rv.sent || rv) : rv;
    const msg = it.how === 'sent'
      ? flMsg('ui.rv.toast_sent', { who: _flRvName(who.by, who.email), item: flReviewItemLabel(it) }, "{{who}} sent {{item}} for review. Click to open.")
      : flMsg('ui.rv.toast_returned_pre', { who: _flRvName(who.by, who.email), item: flReviewItemLabel(it) }, "{{who}} returned {{item}}") + (rv.note ? ': ' + String(rv.note).replace(/[.\s]+$/, '') : '') + flMsg('ui.rv.toast_click_open', null, ". Click to open.");
    _flRvClickable(toast(msg, 'info', { duration: 12000 }), () => { flReviewPoint(it.kind, it.rec.id); navigate(FL_REVIEW_KINDS[it.kind].route, it.rec.id); });
  });
}
// The lot a test report is the incoming QC of, while that lot is on hold.
function _flRvHeldLot(kind, id) {
  if (kind !== 'testResult') return null;
  const t = (db.testResults || []).find(x => x && x.id === id), sm = t && (db.samples || []).find(x => x && x.id === t.sampleId);
  const lot = sm && sm.lotId ? (db.lots || []).find(l => l && l.id === sm.lotId) : null;
  return lot && lot.status === 'hold' ? lot : null;
}
function _flRvClickable(el, fn) {
  if (!el) return;
  el.style.cursor = 'pointer';
  if (el.dataset) el.dataset.flToastClick = '1';   // a click acts, rather than opening the toast as a big box
  el.addEventListener('click', e => { if (e.target && e.target.closest && e.target.closest('.toast-close')) return; fn(); const x = el.querySelector && el.querySelector('.toast-close'); if (x) x.click(); else el.remove(); });
}
// The pill (Jun, 27 Oct): one thing waiting opens that thing (the record at its review bar, the comment's thread, the
// request); several open the list.
function flReviewPillClick() {
  const q = flReviewQueue(), talk = typeof flTalkOn === 'function' && flTalkOn();
  const t = talk && typeof flTalkInboxCounts === 'function' ? flTalkInboxCounts() : { mentions: 0, assigned: 0, asked: 0 };
  const rv = [...q.waiting, ...q.returned], talkN = t.mentions + t.assigned + t.asked;
  if (rv.length === 1 && !talkN) { const it = rv[0]; flReviewPoint(it.kind, it.rec.id); navigate(FL_REVIEW_KINDS[it.kind].route, it.rec.id); return; }
  const one = !rv.length && talkN && typeof flTalkInboxSingle === 'function' ? flTalkInboxSingle() : null;   // one record or request, however many messages
  if (one) { one(); return; }
  flReviewOpenList();
}
// The list behind the pill (and the dashboard's arrow): what waits for you, then what came back to you.
function flReviewOpenList() {
  const q = flReviewQueue();
  const row = (it, sub) => `<a class="fl-review-li" onclick="closeModal();flReviewPoint('${it.kind}','${escJsAttr(it.rec.id)}');navigate('${FL_REVIEW_KINDS[it.kind].route}','${escJsAttr(it.rec.id)}')">
      <span class="fl-review-li-name">${esc(flReviewItemLabel(it))}</span><span class="fl-review-li-sub">${sub}</span></a>`;
  const waiting = q.waiting.map(it => { const s = it.rec.review.sent || it.rec.review;
    return row(it, `${esc(FL_REVIEW_KINDS[it.kind].noun)} · ${flMsg('ui.rv.sent_by_lower', null, "sent by")} ${esc(_flRvName(s.by, s.email))}${s.at ? ' · ' + esc(_flRvWhen(s.at)) : ''}`); }).join('');
  const back = q.returned.map(it => { const rv = it.rec.review;
    return row(it, `${flMsg('ui.rv.returned_by_lower', null, "returned by")} ${esc(_flRvName(rv.by, rv.email))}${rv.note ? ': <q>' + esc(rv.note) + '</q>' : ''}`); }).join('');
  const talk = typeof flTalkInboxHtml === 'function' ? flTalkInboxHtml() : '';   // 2b: requests, moved requests, discussions
  const body = `
    ${q.waiting.length ? `<div class="fl-review-lh">${flMsg('ui.rv.list_waiting', { n: q.waiting.length }, "Waiting for your review ({{n}}), oldest first")}</div>${waiting}` : ''}
    ${q.returned.length ? `<div class="fl-review-lh">${flMsg('ui.rv.list_returned', { n: q.returned.length }, "Returned to you ({{n}})")}</div>${back}` : ''}
    ${!q.waiting.length && !q.returned.length && !/fl-review-li/.test(talk) ? '<p style="margin:0 0 8px;color:var(--text-muted)">' + flMsg('ui.rv.list_empty', null, "Nothing waits for you.") + '</p>' : ''}
    ${talk}`;
  // Jun, 28 Oct: a dropdown under the pill, between it and the side panel, so the page stays in view. No pill showing
  // (the Dashboard's arrow with nothing new): the dialog, as before.
  const pill = document.getElementById('fl-review-pill');
  if (!pill || pill.hidden || !pill.offsetParent) { showModal(flMsg('ui.dash.att.for_you', null, "For you"), body, null, false, null, flMsg('ui.common.close', null, "Close")); return; }
  if (document.getElementById('fl-foryou-pop')) { flForYouClose(); return; }   // the pill toggles it
  const pop = document.createElement('div');
  pop.id = 'fl-foryou-pop'; pop.className = 'fl-foryou-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.js.text.eade3f7a9d", { defaultValue: "For you" }) : ('For you')));
  pop.innerHTML = `<div class="fl-foryou-head"><b>${flMsg('ui.dash.att.for_you', null, "For you")}</b><button type="button" class="fl-foryou-x" aria-label="${flMsg('ui.common.close', null, "Close")}" onclick="flForYouClose()">×</button></div><div class="fl-foryou-body">${body}</div>`;
  document.body.appendChild(pop);
  const r = pill.getBoundingClientRect(), w = Math.min(420, window.innerWidth - 16);
  pop.style.width = w + 'px'; pop.style.top = (r.bottom + 6) + 'px';
  pop.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8)) + 'px';
  // A row opens its thing (and closes this); ▸ only expands.
  pop.addEventListener('click', e => { if (e.target.closest('.fl-fy-exp')) return; if (e.target.closest('.fl-review-li, .fl-talk-all')) flForYouClose(); });
  setTimeout(() => { document.addEventListener('mousedown', _flForYouOutside, true); document.addEventListener('keydown', _flForYouEsc, true); }, 0);
}
function flForYouClose() {
  const p = document.getElementById('fl-foryou-pop'); if (p) p.remove();
  document.removeEventListener('mousedown', _flForYouOutside, true); document.removeEventListener('keydown', _flForYouEsc, true);
}
function _flForYouOutside(e) { if (!e.target.closest('#fl-foryou-pop, #fl-review-pill')) flForYouClose(); }
function _flForYouEsc(e) { if (e.key === 'Escape') { e.stopPropagation(); flForYouClose(); } }

// ---- The daily review email switch (3A-5; Preferences › Reviews) ----
// The last answer, per account: Preferences re-renders on every click there (Color, Theme…), and the box was drawn
// off and empty each time, then ticked a moment later (Jun, 15 Nov). It now draws the last answer at once.
let _flReviewPrefsLast = null;
function _flReviewPrefsShow(p) {
  const box = document.getElementById('pref-review-digest'); if (!box) return;
  if (!p) { const card = document.getElementById('pref-review-email'); if (card) card.hidden = true; return; }   // not on this server yet
  box.checked = !!p.on; box.disabled = false;
  const sub = document.getElementById('pref-review-digest-sub');
  if (sub && p.tz) sub.textContent = flMsg('ui.rv.digest_sub', { tz: p.tz }, "At 7:00 your time ({{tz}}), only on days when something waits for your review or came back to you.");
}
function flReviewPrefsLoad() {
  const box = typeof document !== 'undefined' && document.getElementById('pref-review-digest');
  if (!box || !window.__pro || typeof window.__pro.reviewPrefs !== 'function') return;
  const u = window.__pro.getCurrentUser ? window.__pro.getCurrentUser() : null, who = (u && u.id) || '';
  if (_flReviewPrefsLast && _flReviewPrefsLast.who === who) _flReviewPrefsShow(_flReviewPrefsLast.p);
  window.__pro.reviewPrefs().then(p => {
    _flReviewPrefsLast = { who, p };
    if (!box.isConnected) return;
    _flReviewPrefsShow(p);
  });
}
function flSetReviewDigest(box) {
  const on = !!box.checked;
  box.disabled = true;
  window.__pro.setReviewDigest(on).then(r => {
    box.disabled = false;
    if (r && r.ok && _flReviewPrefsLast && _flReviewPrefsLast.p) _flReviewPrefsLast.p.on = on;
    if (r && r.ok) toast(on ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.message.toast.eaf1a9785f", { defaultValue: "You’ll get a daily review summary on days with something." }) : ('You’ll get a daily review summary on days with something.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.message.toast.67ecc6b765", { defaultValue: "Daily review emails are off." }) : ('Daily review emails are off.')));
    else { box.checked = !on; toast(r && r.error === 'offline' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.message.toast.5252ff39ff", { defaultValue: "That needs a connection." }) : ('That needs a connection.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.review.message.toast.066dfbc4a5", { defaultValue: "That didn’t save. Try again." }) : ('That didn’t save. Try again.'))); }
  });
}

// ---- #settings/notifications: "Unsubscribe from daily notifications" in that email. Opens Settings › Preferences at the
// switch above. Sign-in drops the hash, so the boot (index.html) keeps it; good for a day. Nothing is switched off by
// the link itself. ----
function flSettingsLink(tries) {
  const n = tries || 0, here = location.hash === '#settings/notifications';
  let at = 0; try { at = Number(localStorage.getItem('fl_settings_target')) || 0; } catch (_) {}
  if (!here && !(Date.now() - at < 86400000)) return;
  const pro = window.__pro, user = pro && typeof pro.getCurrentUser === 'function' && pro.getCurrentUser();
  // Signed in, then the workspace's permissions (they decide whether the switch is drawn). No switch after 30 s: just open.
  if (!user || (!flReviewOn() && n < 60)) { if (n < 60) setTimeout(() => flSettingsLink(n + 1), 500); return; }
  try { localStorage.removeItem('fl_settings_target'); } catch (_) {}
  if (here) try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}
  openSettingsModal('prefs');
  setTimeout(() => {
    const el = document.getElementById('pref-review-email'); if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.style.transition = 'box-shadow .35s ease'; el.style.boxShadow = '0 0 0 3px rgba(37,99,235,0.35)';
    setTimeout(() => { el.style.boxShadow = ''; }, 2400);
  }, 80);
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('hashchange', () => { if (location.hash === '#settings/notifications') flSettingsLink(0); });
  window.addEventListener('load', () => { try { flSettingsLink(0); } catch (_) {} });
}

// ---- The record's status strip (Jun, 27 Oct: "approval/release/discussion cards can take a lot of space, users should
// be able to expand/collapse"). The cards stay as they are, inside a fold; above them one row of pills says the state at
// a glance (Approved by … · e-signed, Released PKG-… v…, Discussion · n). Collapsed by default, remembered per device;
// never folded over work waiting on you (approve, send again, a request on you): that opens it. One card alone: no strip.
const FL_STATUS_KEY = 'fl-status-open';
function _flStatusPref() { try { return localStorage.getItem(FL_STATUS_KEY) === '1'; } catch (_) { return false; } }
// Drawn hidden: _flStatusDraw shows it once it holds a card. Drawn open it stood 45 px as an empty strip, then hid
// while the Discussion bar was still loading and came back with it, so the page dropped, rose and dropped (Jun, 28 Oct).
function flStatusOpen(kind, id) {
  setTimeout(_flStatusWire, 0);
  return `<div class="fl-status" hidden data-status="${esc(kind)}:${esc(id)}">
    <button class="fl-status-strip" type="button" aria-expanded="false" onclick="flStatusToggle(this)"><span class="fl-status-pills"></span>
      <span class="fl-status-more"><span class="fl-status-word">${flMsg('ui.rv.details', null, "Details")}</span><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span></button>
    <div class="fl-status-body"><div class="fl-status-inner">`;
}
function flStatusClose() { return `</div></div></div>`; }
function flStatusToggle(btn) {
  const box = btn.closest('.fl-status'); if (!box) return;
  const open = !box.classList.contains('is-open');
  box.classList.toggle('is-open', open); box.dataset.user = '1';
  btn.setAttribute('aria-expanded', String(open));
  try { localStorage.setItem(FL_STATUS_KEY, open ? '1' : '0'); } catch (_) {}
  const w = box.querySelector('.fl-status-word'); if (w) w.textContent = open ? flMsg('ui.rv.hide', null, "Hide") : (box.classList.contains('has-foryou') ? flMsg('ui.dash.att.for_you', null, "For you") : flMsg('ui.rv.details', null, "Details"));
}
function _flStatusWire() {
  document.querySelectorAll('.fl-status:not([data-wired])').forEach(box => {
    box.dataset.wired = '1';
    let t = 0;
    const redo = () => { cancelAnimationFrame(t); t = requestAnimationFrame(() => _flStatusDraw(box)); };
    new MutationObserver(redo).observe(box.querySelector('.fl-status-inner'), { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class', 'data-loaded'] });
    setTimeout(() => { box.dataset.settled = '1'; redo(); }, 1500);   // a card that never reports back doesn't keep the box hidden
    _flStatusDraw(box);
  });
}
const _flStatusSvg = {
  check: '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  lock: '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  talk: '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
};
function _flStatusDraw(box) {
  if (!box.isConnected) return;
  const inner = box.querySelector('.fl-status-inner'), pills = [];
  const rv = inner.querySelector('.fl-review-bar:not([hidden])');   // a never-reviewed record's bar is hidden (flReviewQuiet)
  let mine = false, cards = 0;
  if (rv) {
    cards++;
    const p = rv.querySelector('.fl-review-pill'), st = ((p && p.className.match(/is-(\w+)/)) || [])[1] || 'none';
    const txt = (rv.querySelector('.fl-review-text') || {}).textContent || '';
    const who = (txt.match(/Approved by ([^·.]+?)(?:\s+e-signed)?\s*(?:·|\.|as owner|$)/) || [])[1];
    pills.push(`<span class="fl-review-pill is-${esc(st)}">${st === 'approved' ? _flStatusSvg.check : ''}${esc(p ? p.textContent.trim() : flMsg('ui.rv.label_none', null, "Not reviewed"))}${who ? ` <span class="fl-status-sub">${flMsg('ui.rv.status_by', null, "by")} ${esc(who.trim())}</span>` : ''}${rv.querySelector('.fl-esig') ? ' <span class="fl-status-sub">· ' + flMsg('ui.rv.esig', null, "e-signed") + '</span>' : ''}</span>`);
    if (rv.querySelector('.fl-rv-approve') || (st === 'returned' && rv.querySelector('.fl-rv-send'))) mine = true;
  }
  const rl = inner.querySelector('.fl-pkg-release');
  if (rl && !rl.hidden) {
    cards++;
    const link = rl.querySelector('.fl-pkg-link'), released = rl.querySelector('.fl-pkg-st-issued');
    pills.push(released ? `<span class="fl-status-pill is-released${rl.classList.contains('changed') ? ' is-changed' : ''}">${_flStatusSvg.lock}${flMsg('ui.rv.released', null, "Released")} <span class="fl-status-sub">${esc(link ? link.textContent : '')}</span></span>`
                        : `<span class="fl-status-pill">${flMsg('ui.rv.no_current_package', null, "No current package")}</span>`);
  }
  const tb = inner.querySelector('.fl-talk-bar');
  if (tb && !tb.hidden) {
    cards++;
    const n = +(tb.dataset.n || 0), reqs = tb.querySelectorAll('.fl-talk-chip').length;
    const st = tb.classList.contains('is-late') ? 'is-late' : tb.classList.contains('is-resolved') ? 'is-resolved' : 'is-active';
    const un = +(tb.dataset.unread || 0);   // 0202: unread for you (js/talk.js _flTalkBadges)
    pills.push(`<span class="fl-status-pill fl-status-talk ${st}">${_flStatusSvg.talk}${flMsg('ui.rv.discussion', null, "Discussion")}${n ? ` · ${n}` : ''}${reqs ? ` <span class="fl-status-sub">` + (reqs > 1 ? flMsg('ui.rv.request_open_many', { n: reqs }, "· {{n}} requests open") : flMsg('ui.rv.request_open_one', { n: reqs }, "· {{n}} request open")) + `</span>` : ''}${un ? ` <span class="fl-talk-newb"><i class="fl-talk-dot" aria-hidden="true"></i>${un} ` + flMsg('ui.rv.new_count', { n: un }, "{{n}} new") + `</span>` : ''}</span>`);
    if (tb.querySelector('.fl-talk-chip.is-mine')) mine = true;
  }
  // First reveal waits for the cards that load later (Discussion, release): drawn with only the review card it showed
  // that card open as the single card, then folded into the strip when the next arrived, so everything showed and then
  // collapsed (Jun, 28 Oct). Once shown, changes draw as they come.
  if (!box.dataset.shown && !box.dataset.settled && inner.querySelector('.fl-talk-bar:not([data-loaded]), .fl-pkg-release:not([data-loaded])')) { box.hidden = true; return; }
  box.hidden = cards === 0;
  if (!box.hidden) box.dataset.shown = '1';
  box.classList.toggle('is-single', cards <= 1);
  box.classList.toggle('has-foryou', mine);
  flSetHtml(box.querySelector('.fl-status-pills'), pills.join(''));
  // Open: work waiting on you, or the person's own choice; the choice made here wins until the page is drawn again.
  if (!box.dataset.user) {
    const open = mine || _flStatusPref();
    box.classList.toggle('is-open', open);
    box.querySelector('.fl-status-strip').setAttribute('aria-expanded', String(open));
  }
  const w = box.querySelector('.fl-status-word'); if (w) w.textContent = box.classList.contains('is-open') ? flMsg('ui.rv.hide', null, "Hide") : (mine ? flMsg('ui.dash.att.for_you', null, "For you") : flMsg('ui.rv.details', null, "Details"));
}
