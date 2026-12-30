// ============================================================
// 3B: the locked tech-transfer package (Team; docs/team/PACKAGES_3B_DESIGN.md, migration 0174).
// A package is a frozen copy of an approved formula and its evidence, made by the server (fl_issue_package): the
// records as they were (formula, sub-formulas, ingredients, the chosen approved test reports with their samples,
// batches, panels and methods, the approvals' signatures), a SHA-256 of them, the recipient and batch size, and the
// ES1 signature "Released for transfer". Nobody can change or remove one; a correction is a new version, a recall
// a revoke. This file: the Issue dialog, the formula's Packages tab, the package view, its printed document (drawn
// from the snapshot alone, renderer 1) and the #package/<id> link its QR code carries.
// ============================================================

var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
const FL_PKG_RENDERER = '1';
const FL_PKG_UNITS = ['kg', 'g', 'L', 'mL', 'lb', 'gal'];
const _FL_PKG_ERR = {
  get 'not-approved'() { return flMsg('api.packages.not_approved', null, "The formula has to be approved at this version first."); },
  get 'package-restricted-sub'() { return flMsg('api.packages.package_restricted_sub', null, "This formula uses a sub-formula from a restricted project, and a package would show its recipe to everyone who can read this one. Move them into the same project, or replace the sub-formula."); },
  get 'changed'() { return flMsg('api.packages.changed', null, "The formula changed since you opened it. Reload it and issue the approved version."); },
  get 'own-work'() { return flMsg('api.packages.own_work', null, "You made or changed the approved version, so someone else must issue it."); },
  get 'not-allowed'() { return flMsg('api.packages.not_allowed', null, "Your role can’t issue packages. Lab managers, QA reviewers and the owner can."); },
  get 'recipient-needed'() { return flMsg('api.packages.recipient_needed', null, "Say who it is for (e.g. Plant 2, scale-up)."); },
  get 'recipient-too-long'() { return flMsg('api.packages.recipient_too_long', null, "Keep the recipient under 200 characters."); },
  get 'batch-needed'() { return flMsg('api.packages.batch_needed', null, "Give the batch size the amounts are printed for."); },
  get 'reason-needed'() { return flMsg('api.packages.reason_needed', null, "Say why it is replaced."); },
  get 'not-current'() { return flMsg('api.packages.not_current', null, "That version was already replaced or revoked. Open the current one."); },
  get 'bad-supersede'() { return flMsg('api.packages.bad_supersede', null, "That package isn’t this formula’s."); },
  get 'report-not-approved'() { return flMsg('api.packages.report_not_approved', null, "A chosen test report isn’t approved."); },
  get 'report-other-formula'() { return flMsg('api.packages.report_other_formula', null, "A chosen test report is about another formula."); },
  get 'report-not-found'() { return flMsg('api.packages.report_not_found', null, "A chosen test report isn’t available."); },
  get 'export-restricted'() { return flMsg('api.packages.export_restricted', null, "This formula is in a restricted project: only the owner and lab managers can issue its packages (Settings › Security)."); },
  get 'not-found'() { return flMsg('api.packages.not_found', null, "This formula isn’t available."); },
  get 'not-team'() { return flMsg('api.packages.not_team', null, "Tech-transfer packages are part of Team."); },
  get 'offline'() { return flMsg('api.packages.offline', null, "Issuing needs a connection."); },
  get 'missing'() { return flMsg('api.packages.missing', null, "Packages aren’t switched on for this workspace yet."); },
  get 'already-revoked'() { return flMsg('api.packages.already_revoked', null, "It is already revoked."); },
  get 'not-owner'() { return flMsg('api.packages.not_owner', null, "Only the workspace owner can issue it as an override."); },
  get 'override-off'() { return flMsg('api.packages.override_off', null, "The owner override is switched off for this workspace (Settings › Security)."); },
  get 'issuer-exists'() { return flMsg('api.packages.issuer_exists', null, "Not a dead end: someone else can issue it."); },
};

function flPackagesOn() { return typeof flReviewOn === 'function' && flReviewOn() && !!(window.__pro && typeof window.__pro.issuePackage === 'function'); }
function flCanIssuePackage() { return flPackagesOn() && Array.isArray(window.flMyCaps) && window.flMyCaps.includes('coa.issue'); }

// The formula page's ⋯ item (holders of coa.issue on Team).
function flIssuePackageBtnHtml(f) {
  if (!f || !flCanIssuePackage()) return '';
  return `<button class="btn btn-secondary" data-of="always" onclick="flIssuePackageOpen('${escJsAttr(f.id)}')" title="Freeze the approved formula and its approved reports as a signed package. It cannot be changed afterwards."><img class="print-icon" src="icns-svg/actions/lock.svg?v=506eb4f3db" alt=""> Issue tech-transfer package</button>`;
}

// ---- The evidence a formula can carry: its test reports (directly, through a sample, or the sample's batch) ----
function _flPkgReportsOf(formulaId) {
  const samples = new Map((db.samples || []).map(s => [s.id, s]));
  const batches = new Map((db.batches || []).map(b => [b.id, b]));
  return (db.testResults || []).filter(t => {
    if (!t || t.deletedAt) return false;
    if (t.formulationId === formulaId) return true;
    const s = samples.get(t.sampleId);
    if (!s) return false;
    if (s.formulationId === formulaId) return true;
    const b = batches.get(s.batchId);
    return !!(b && b.formulationId === formulaId);
  }).sort(flNewestTest);
}

// How many of a report's results fail their spec, as the app judges them today (the dialog's mark only: the package's
// own verdicts come from its frozen copy).
function _flPkgFailCount(t) {
  if (typeof _evalPassFail !== 'function') return 0;
  return ((t && t.measurements) || []).filter(m => { try { return _evalPassFail(m, t.templateId) === 'fail'; } catch (_) { return false; } }).length;
}

// ---- Issue (or issue a new version) ----
function flIssuePackageOpen(formulaId, supersedes, err, override, coded) {
  const f = (db.formulations || []).find(x => x.id === formulaId);
  if (!f) return;
  const approved = f.review && f.review.state === 'approved';
  if (!approved) {
    showModal('Issue tech-transfer package', `<p style="margin:0;font-size:13px;line-height:1.5">A package freezes the <strong>approved</strong> formula. <strong>${esc(f.uid || '')} · ${esc(f.name || '')}</strong> isn’t approved at this version: send it for review first.</p>`, null, false, null, 'Got it');
    return;
  }
  // Said before anything is typed (the server checks the same again): the issuer didn't write the approved version
  // (3B-3, 3B-6), and a restricted project's package is the owner's and lab managers' under the EX1 switch.
  const why = flPackageIssueBlock(f);
  if (why && !override) { _flPkgBlocked(f, why); return; }
  const reports = _flPkgReportsOf(f.id);
  const repRows = reports.map(t => {
    const ok = t.review && t.review.state === 'approved';
    const label = `${esc(t.uid || '')}${t.reportName ? ' · ' + esc(t.reportName) : ''}${t.testDate ? ' · ' + esc(t.testDate) : ''}`;
    // Said, not decided (dogfooding, 23 Nov; Jun: "Yes, build four"): an approved report that holds a failing result
    // was ticked like the rest, and a package went to a plant with a Fail nobody was shown. It stays ticked.
    const fails = ok ? _flPkgFailCount(t) : 0;
    const failMark = fails ? ` <span class="fl-pkg-fail">${fails === 1 ? 'has a failing result' : `has ${fails} failing results`}</span>` : '';
    return `<label class="fl-pkg-rep${ok ? '' : ' off'}"><input type="checkbox" value="${esc(t.id)}" ${ok ? 'checked' : 'disabled'}> ${label}${ok ? failMark : ' <span class="fl-pkg-muted">(not approved)</span>'}</label>`;
  }).join('');
  const old = supersedes ? ((_flPkgCache.get(f.id) || {}).list || []).find(x => x.id === supersedes) : null;
  const sameLabel = old && old.label != null && String(old.label) === String(f.version || '');
  const sup = supersedes ? `${sameLabel ? `<p class="fl-pkg-note">The version label is still ${esc(old.label)}, as in v${old.version}. Changing it on the formula first keeps the two packages from reading the same (the formula then needs approving again).</p>` : ''}<div class="fl-pkg-field"><label class="fl-sign-label" for="fl-pkg-reason">Why it is replaced</label><input id="fl-pkg-reason" type="text" maxlength="200" placeholder="e.g. pH range tightened after the stability study"></div>` : '';
  const signOn = typeof _flRvSignOn === 'function' && _flRvSignOn();
  // PW1-d (0197): a workspace that requires the authenticator app signs with a fresh code too. Asked before this
  // dialog opens (one dialog at a time, so asking later would lose what was typed here).
  if (signOn && !coded && window.flMfaSignReady) {
    window.flMfaSignReady().then(ok => { if (ok) flIssuePackageOpen(formulaId, supersedes, err, override, true); });
    return;
  }
  // 3B-7: the owner at a dead end says why they issue it themselves; the package and the morning email carry it.
  const ovr = override ? `<p class="fl-pkg-note">Nobody else can issue it, so you issue it as the owner. The package says “Issued by owner override” with your reason, and the people who issue packages hear of it the next morning.</p>
    <div class="fl-pkg-field"><label class="fl-sign-label" for="fl-pkg-override">Why you’re issuing it yourself</label><input id="fl-pkg-override" type="text" maxlength="200" placeholder="e.g. two-person lab, both of us wrote it"></div>` : '';
  showModal(override ? 'Issue by owner override' : supersedes ? 'Issue a new version' : 'Issue tech-transfer package', `${ovr}
    <p style="margin:0 0 10px;font-size:13px;line-height:1.5">Formula <strong>${esc(f.uid || '')} · ${esc(f.name || '')}</strong>${f.version ? ` (version ${esc(f.version)})` : ''}, as approved. Once issued, the package can’t be changed: a correction is a new version.</p>
    <div class="fl-pkg-field"><label class="fl-sign-label" for="fl-pkg-recipient">For</label><input id="fl-pkg-recipient" type="text" maxlength="200" placeholder="e.g. Plant 2, scale-up"></div>
    <div class="fl-pkg-field"><label class="fl-sign-label" for="fl-pkg-amount">Batch size the amounts are printed for</label>
      <div class="fl-pkg-batch"><input id="fl-pkg-amount" type="number" min="0" step="any" placeholder="100"><select id="fl-pkg-unit">${FL_PKG_UNITS.map(u => `<option>${u}</option>`).join('')}</select></div></div>
    ${sup}
    <div class="fl-pkg-field"><div class="fl-sign-label">Approved test reports to include</div>
      <div class="fl-pkg-reps">${repRows || '<span class="fl-pkg-muted">No test reports of this formula yet. The package will hold the formula, process and specifications.</span>'}</div></div>
    ${signOn ? _flRvSignFields(err) : `<div class="fl-sign-err" id="fl-sign-err" role="alert"${err ? '' : ' hidden'}>${esc(err || '')}</div>`}`,
    () => { _flPkgSubmit(f.id, supersedes || null); return false; }, false, null, signOn ? 'Sign and issue' : 'Issue');
  if (override) setTimeout(() => { try { document.getElementById('fl-pkg-override').focus(); } catch (_) {} }, 60);
  setTimeout(() => {
    try {
      const rec = document.getElementById('fl-pkg-recipient');
      // A new version is nearly always for the same recipient (dogfooding, 23 Nov: it had to be typed again).
      if (old && old.recipient && !rec.value) rec.value = old.recipient;
      rec.focus();
      // A refusal goes away once the form is touched again: it stayed under fields already filled in.
      ['fl-pkg-recipient', 'fl-pkg-amount', 'fl-pkg-reason', 'fl-pkg-override'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', () => { const e = document.getElementById('fl-sign-err'); if (e && !document.getElementById('fl-sign-pw')) e.hidden = true; });
      });
    } catch (_) {}
  }, 50);
  if (signOn && typeof _flRvEnterSubmits === 'function') _flRvEnterSubmits();
}

// Who wrote the approved version (3B-6): its creator and the changers since the last approval, as kept at approval
// (signedOff, 0174); an approval from before keeps only the last editor. Sending it for review doesn't count.
function flPackageWriters(f) {
  const m = (f && f._made) || {}, out = new Set();
  [m.by, f && f.createdBy].concat(Array.isArray(m.since) ? m.since : [m.lastBy], Array.isArray(m.signedOff) ? m.signedOff : [m.lastBy])
    .forEach(u => { if (u) out.add(u); });
  return out;
}
function flPackageIssueBlock(f) {
  let me = null; try { me = window.__pro && typeof window.__pro.me === 'function' ? window.__pro.me() : null; } catch (_) {}
  if (me && flPackageWriters(f).has(me)) return _FL_PKG_ERR['own-work'];
  const restricted = typeof flExportScope === 'function' ? flExportScope([f]) : [];
  if (typeof flRestrictedExportOk === 'function' && !flRestrictedExportOk(restricted)) return _FL_PKG_ERR['export-restricted'];
  return '';
}

// 3B-7: can't issue: say why, then who can (the server knows everyone's rights); nobody, and you're the owner: offer the
// owner override (when the 3A-7 switch is on).
const _flPkgNames = (list) => { const n = (list || []).map(x => x.name || x.email).filter(Boolean); return n.length <= 3 ? n.join(n.length === 2 ? ' or ' : ', ') : `${n.slice(0, 2).join(', ')} or ${n.length - 2} more`; };
async function _flPkgBlocked(f, why) {
  let who = null;
  try { who = window.__pro && typeof window.__pro.packageIssuers === 'function' ? await window.__pro.packageIssuers(f.id) : null; } catch (_) {}
  const list = who && who.ok ? who.issuers || [] : null;
  const canOverride = !!(who && who.ok && !list.length && who.owner && who.overrideOn);
  const next = list === null ? '' : list.length ? ` ${_flPkgNames(list)} can issue it.`
    : canOverride ? ' Nobody else can issue it either.' : ' Nobody else can issue it right now: the owner can, as an override.';
  showModal('Issue tech-transfer package', `<p style="margin:0;font-size:13px;line-height:1.5">${esc(why + next)}</p>`,
    canOverride ? () => { closeModal(); flIssuePackageOpen(f.id, null, null, true); return false; } : null, false, null, canOverride ? 'Issue by owner override' : 'Got it');
}

// A problem said in the dialog (the signing dialog's way: under the fields, the box shakes).
function _flPkgProblem(msg) {
  if (document.getElementById('fl-sign-pw') && typeof _flRvSignProblem === 'function') return _flRvSignProblem(msg);
  const e = document.getElementById('fl-sign-err');
  if (!e) return false;
  e.textContent = msg; e.hidden = false;
  return true;
}

let _flPkgBusy = false;
async function _flPkgSubmit(formulaId, supersedes) {
  if (_flPkgBusy) return;
  const f = (db.formulations || []).find(x => x.id === formulaId);
  if (!f) return;
  const recipient = (document.getElementById('fl-pkg-recipient') || {}).value || '';
  const amount = parseFloat((document.getElementById('fl-pkg-amount') || {}).value);
  const unit = (document.getElementById('fl-pkg-unit') || {}).value || 'kg';
  const reasonEl = document.getElementById('fl-pkg-reason');
  const reason = reasonEl ? reasonEl.value.trim() : null;
  const ovrEl = document.getElementById('fl-pkg-override');
  const override = ovrEl ? ovrEl.value.trim() : null;
  if (ovrEl && !override) return void _flPkgProblem('Say why you’re issuing it yourself.');
  if (!recipient.trim()) return void _flPkgProblem(_FL_PKG_ERR['recipient-needed']);
  if (!(amount > 0)) return void _flPkgProblem(_FL_PKG_ERR['batch-needed']);
  if (reasonEl && !reason) return void _flPkgProblem(_FL_PKG_ERR['reason-needed']);
  const reports = [...document.querySelectorAll('.fl-pkg-reps input[type=checkbox]:checked')].map(x => x.value);
  let password = null;
  if (document.getElementById('fl-sign-pw')) {
    const v = await _flRvSignRead();
    if (!v) return;
    password = v.pw;
  }
  _flPkgBusy = true;
  let r;
  try {
    r = await window.__pro.issuePackage({ formulaId: f.id, seen: f.updatedAt || null, reports, recipient: recipient.trim(),
                                          batch: { amount, unit }, password, supersedes, reason, override });
  } catch (_) { r = { ok: false, error: 'offline' }; }
  finally { _flPkgBusy = false; if (typeof _flRvSignBusy === 'function') _flRvSignBusy(false); }
  if (r && r.ok) {
    if (typeof closeModal === 'function') closeModal();
    toast(`Issued ${r.number} v${r.version}.`);
    _flPkgCache.delete(f.id); flPackageReleaseFill(f.id);
    _flPkgRefreshTab(f.id);
    flPackageOpen(r.id);
    return;
  }
  const e = r && r.error;
  if (e === 'bad-password') return void _flPkgProblem(`Wrong password. ${r.left} ${r.left === 1 ? 'try' : 'tries'} left before signing locks for 30 minutes.`);
  if (e === 'sign-locked') {
    const t = r.until ? Date.parse(r.until) : NaN;
    _flRvLockUntil = isNaN(t) ? Date.now() + 30 * 60000 : t;
    if (typeof _flRvSignProblem === 'function' && _flRvSignProblem(_flRvLockText(), true)) return;
    return void toast(_flRvLockText());
  }
  if (e === 'sign-needed') return void _flPkgProblem('Type your password to sign.');
  if (e === 'password-expired') return void _flPkgProblem('Your password has expired in this workspace. Choose a new one (Settings › Security), then issue it.');
  if (e === 'code-needed') return void _flPkgProblem('The code from your authenticator app is more than 5 minutes old. Close this and issue it again: it asks for a new code.');
  if (e === 'name-needed') return void _flPkgProblem('Type your full name: it is printed with your signature.');
  let msg = _FL_PKG_ERR[e] || 'That didn’t go through. Try again.';
  if ((e === 'report-not-approved' || e === 'report-other-formula') && r.uid) msg = msg.replace('A chosen test report', 'Test report ' + r.uid).replace('所选测试报告', '测试报告 ' + r.uid);
  if (Array.isArray(r && r.issuers) && r.issuers.length) msg += ' ' + (flMsg('api.packages.issuers_can_issue', { names: _flPkgNames(r.issuers) }, `${_flPkgNames(r.issuers)} can issue it.`) || `${_flPkgNames(r.issuers)} can issue it.`);
  if (!_flPkgProblem(msg)) toast(msg);
}

// ---- The formula's Packages tab ----
function flPackagesTabHtml(f) {
  if (!f || !flPackagesOn()) return '';
  return `<div id="tab-packages" style="display:none"><div class="card"><div class="card-body" id="fl-pkg-list" data-formula="${esc(f.id)}"><span class="fl-pkg-muted">Loading…</span></div></div></div>`;
}
function flPackagesTabButtonHtml(f) {
  if (!f || !flPackagesOn()) return '';
  return `<div class="tab" data-tab="packages" onclick="switchFormTab('packages')">Packages</div>`;
}
const _FL_PKG_STATUS = { issued: 'Current', superseded: 'Superseded', revoked: 'Revoked' };
// A formula's packages, kept for a minute so a re-render of the formula page doesn't ask again; dropped on issue and revoke.
const _flPkgCache = new Map();
// 3C-6 (0184): does this formula have a current issued package? From what its page already loaded (no request).
function flFormulaReleasedSync(formulaId) {
  const c = _flPkgCache.get(formulaId);
  return !!(c && (c.list || []).some(p => p && p.status === 'issued'));
}
async function _flPkgList(formulaId, fresh) {
  const c = _flPkgCache.get(formulaId);
  if (!fresh && c && Date.now() - c.at < 60000) return c.list;
  const list = await window.__pro.packages(formulaId);
  if (list) _flPkgCache.set(formulaId, { at: Date.now(), list });
  return list;
}

// ---- The formula page's release line, under the review bar (Jun, 22 Oct: "is there a status indicator?") ----
// "Released · PKG-0002 v1 for Plant 2 · 21 Oct by Dan Liu", amber when the formula changed after it was issued.
function flPackageReleaseHtml(f) {
  if (!f || !flPackagesOn()) return '';
  setTimeout(() => { flPackageReleaseFill(f.id); }, 0);
  return `<div class="fl-pkg-release" id="fl-pkg-release" data-formula="${esc(f.id)}" hidden></div>`;
}
async function flPackageReleaseFill(formulaId) {
  const el = document.getElementById('fl-pkg-release');
  if (!el || el.dataset.formula !== formulaId) return;
  const rows0 = String((db.auditLog || []).filter(e => e && e.entityId === formulaId && /^package-/.test(e.action || '')).length);
  const list = await _flPkgList(formulaId);
  if (el.isConnected) el.dataset.pkgRows = rows0;   // what the trail held when this was asked (flPackageReleaseRefresh)
  // Settled either way, so the status box around it can draw its final shape (js/review.js _flStatusDraw).
  if (!el.isConnected || !list || !list.length) { if (el.isConnected) { el.hidden = true; el.dataset.loaded = '1'; } return; }
  const f = (db.formulations || []).find(x => x.id === formulaId);
  const cur = list.filter(p => p.status === 'issued');
  const tab = `<a class="fl-pkg-link" onclick="switchFormTab('packages')">`;
  if (!cur.length) {
    el.className = 'fl-pkg-release';
    el.innerHTML = `<span class="fl-pkg-st fl-pkg-st-revoked">No current package</span> <span class="fl-pkg-muted">${list.length} earlier ${list.length === 1 ? 'one' : 'ones'}, superseded or revoked</span> · ${tab}Packages</a>`;
  } else {
    const p = cur[0], changed = f && p.source_version !== f.updatedAt;
    el.className = 'fl-pkg-release' + (changed ? ' changed' : '');
    el.innerHTML = `<span class="fl-pkg-st fl-pkg-st-issued">Released</span> <a class="fl-pkg-link" onclick="flPackageOpen('${escJsAttr(p.id)}')">${esc(p.number)} v${p.version}</a>`
      + ` for ${esc(p.recipient)} <span class="fl-pkg-muted">· <span title="${esc(_flPkgWhen(p.issued_at))}">${esc(_flPkgDay(p.issued_at))}</span> by ${esc(p.issued_by_name || '')}</span>`
      + (cur.length > 1 ? ` · ${tab}+${cur.length - 1} more</a>` : '')
      // One row (Jun, 22 Oct: shorten it): the label shows, the sentence is its tooltip.
      + (changed ? ` <span class="fl-pkg-changed" title="The formula changed after this package was issued; the package stays as issued."><span class="fl-warn" aria-hidden="true"></span> Changed since release</span>` : '');
  }
  el.hidden = false;
  el.dataset.loaded = '1';
}

// Someone else issued, replaced or revoked a package while this formula page stayed open (dogfooding, 23 Nov: Dan's
// page read "Released PKG-0019 v1" after Maria had replaced and then revoked it). Their trail rows arrive with the
// next pull; when the count of package rows for this formula moves, the line and the Packages tab are asked again.
function flPackageReleaseRefresh() {
  const el = document.getElementById('fl-pkg-release');
  if (!el || !el.dataset.formula || el.dataset.loaded !== '1') return;
  const id = el.dataset.formula;
  const n = String((db.auditLog || []).filter(e => e && e.entityId === id && /^package-/.test(e.action || '')).length);
  if (el.dataset.pkgRows == null) { el.dataset.pkgRows = n; return; }
  if (el.dataset.pkgRows === n) return;
  el.dataset.pkgRows = n;
  _flPkgCache.delete(id);
  flPackageReleaseFill(id);
  if (document.getElementById('fl-pkg-list')) _flPkgRefreshTab(id);
}
// A version label one step on: 1.0 → 1.1, 2 → 3; otherwise none.
function _flPkgNextLabel(v) {
  const m = String(v || '').trim().match(/^(.*?)(\d+)$/);
  return m ? m[1] + (Number(m[2]) + 1) : '';
}
// ---- Changing a released formula (Jun, 22 Oct: "what happens if somebody wants to change a released formula?") ----
// The edit form says it's released and that the package won't change; when the label is still the released one, it
// suggests the next.
function flPackageEditNoteHtml(f) {
  if (!f || !flPackagesOn()) return '';
  setTimeout(() => { flPackageEditNoteFill(f.id); }, 0);
  return `<div class="fl-pkg-editnote" id="fl-pkg-editnote" data-formula="${esc(f.id)}" hidden></div>`;
}
async function flPackageEditNoteFill(formulaId) {
  const el = document.getElementById('fl-pkg-editnote');
  if (!el || el.dataset.formula !== formulaId) return;
  const list = await _flPkgList(formulaId);
  const p = (list || []).find(x => x.status === 'issued');
  if (!el.isConnected || !p) return;
  const f = (db.formulations || []).find(x => x.id === formulaId) || {};
  const same = p.label != null && String(p.label) === String(f.version || '');
  const next = same ? _flPkgNextLabel(f.version) : '';
  el.innerHTML = `Released as <strong>${esc(p.number)} v${p.version}</strong>${p.label ? ` (version label ${esc(p.label)})` : ''}. Your changes won’t touch the package: to release them, get the formula approved again and issue a new version.`
    + (same ? ` Give this change its own version label${next ? `, e.g. <strong>${esc(next)}</strong>` : ''}, so the two don’t read the same.` : '');
  el.hidden = false;
}
// Make Batch: is this the released version? (BW1, owed since 3B.)
function flBatchPackageNoteHtml(formId) {
  if (!flPackagesOn()) return '<div id="bm-package-note"></div>';
  setTimeout(() => { flBatchPackageNoteFill(formId); }, 0);
  return '<div id="bm-package-note"></div>';
}
async function flBatchPackageNoteFill(formId) {
  const el = document.getElementById('bm-package-note');
  if (!el) return;
  el.innerHTML = '';
  if (!formId || !flPackagesOn()) return;
  const list = await _flPkgList(formId);
  const p = (list || []).find(x => x.status === 'issued');
  const sel = document.getElementById('bm-form');
  if (!p || !el.isConnected || (sel && sel.value && sel.value !== formId)) return;
  const f = (db.formulations || []).find(x => x.id === formId);
  if (!f) return;
  const name = `${esc(p.number)} v${p.version}`;
  // The size the package's amounts are printed for, offered, not filled in (dogfooding, 23 Nov: a first batch is often
  // smaller). Only for the released version itself, and asked once the note is up.
  if (p.source_version === f.updatedAt) setTimeout(() => { _flBatchPackageSize(p.id, formId); }, 0);
  el.innerHTML = p.source_version === f.updatedAt
    ? `<div class="fl-bw-note ok">Matches the released ${name}.<span id="bm-package-size"></span></div>`
    : f.review && f.review.state === 'approved'
      ? `<div class="fl-bw-note">Approved, but not the released version: ${name} holds an earlier one. Fine for a trial; issue a new version before production.</div>`
      : `<div class="fl-bw-note">Changed since ${name} was released: this batch follows the formula as it is now, not the released version.</div>`;
}

async function _flBatchPackageSize(pkgId, formId) {
  let p = null;
  try { p = await window.__pro.package(pkgId); } catch (_) {}
  const b = p && p.snapshot && p.snapshot.issue && p.snapshot.issue.batch;
  const el = document.getElementById('bm-package-size');
  const sel = document.getElementById('bm-form');
  if (!el || !b || !(Number(b.amount) > 0) || !b.unit || (sel && sel.value && sel.value !== formId)) return;
  const amt = _flPkgNum(b.amount);
  el.innerHTML = ` Released for ${esc(amt)} ${esc(b.unit)}. <a class="fl-pkg-link" onclick="flBatchUsePackageSize('${escJsAttr(amt)}','${escJsAttr(b.unit)}')">Use ${esc(amt)} ${esc(b.unit)}</a>`;
}
function flBatchUsePackageSize(amount, unit) {
  const q = document.getElementById('bm-qty'), u = document.getElementById('bm-unit');
  if (!q || !u) return;
  u.value = unit; u.dispatchEvent(new Event('input', { bubbles: true })); u.dispatchEvent(new Event('change', { bubbles: true }));
  q.value = amount; q.dispatchEvent(new Event('input', { bubbles: true }));
}

// ---- For the AI assistant (Jun, 22 Oct: "AI now, MCP with the next release"; js/gemini.js and js/ai-context.js are
// the Pro session's). What a package is, never its frozen content: number, version, status (with why and when it was
// superseded or revoked), the formula, the recipient, who issued it and when, and the fingerprint's first 12 characters.
// Under the owner's restricted-export switch (EX1-2), a restricted project's packages are left out for people who
// can't take its records out, as flAiDb leaves out its records. null: not Team, or no connection.
async function flPackagesForAi() {
  if (!flPackagesOn() || !window.__pro || typeof window.__pro.allPackages !== 'function') return null;
  const all = await window.__pro.allPackages();
  if (!all) return null;
  const projects = new Map((db.projects || []).map(p => [p.id, p]));
  const forms = new Map((db.formulations || []).map(f => [f.id, f]));
  return all.filter(p => {
    const pr = p.project_id ? projects.get(p.project_id) : null;
    return !(pr && pr.restricted === true && typeof flRestrictedExportOk === 'function' && !flRestrictedExportOk([pr]));
  }).map(p => {
    const f = forms.get(p.source_id);
    return {
      id: p.id, package: `${p.number} v${p.version}`, number: p.number, version: p.version,
      status: _FL_PKG_STATUS[p.status] || p.status,
      formula: { id: p.source_id, uid: p.source_uid || (f && f.uid) || '', name: (f && f.name) || '' },
      recipient: p.recipient, issuedAt: p.issued_at, issuedBy: p.issued_by_name || '',
      fingerprint: String(p.content_hash || '').slice(0, 12),
      ...(p.status === 'superseded' ? { supersededAt: p.superseded_at, supersedeReason: p.supersede_reason || '' } : {}),
      ...(p.status === 'revoked' ? { revokedAt: p.revoked_at, revokeReason: p.revoke_reason || '' } : {}),
      formulaChangedSince: !!(f && p.status === 'issued' && p.source_version !== f.updatedAt),
      override: !!p.override_reason, ...(p.override_reason ? { overrideReason: p.override_reason } : {}),
    };
  });
}

// ---- The Packages page: every package in the workspace (sidebar › Lab › Packages) ----
let _flPkgLib = { list: null, q: '', st: '' };
// Where the Packages page is reached from (Jun, 22 Oct: not a sidebar item, "the menu is already long"): the Formulas list's
// ⋯ menu and "All packages →" under a formula's Packages tab.
function flPackagesListBtnHtml() {
  if (!flPackagesOn()) return '';
  return `<button class="btn btn-secondary" data-of="always" onclick="navigate('packages')" title="Every tech-transfer package issued in this workspace"><img class="print-icon" src="icns-svg/actions/lock.svg?v=506eb4f3db" alt=""> Tech-transfer packages</button>`;
}
const _FL_PKG_ALL_LINK = `<a class="fl-pkg-link fl-pkg-all" data-row-id="fl-pkg-all" onclick="navigate('packages')">All packages \u2192</a>`;
async function renderPackagesLibrary() {
  const title = document.getElementById('page-title'), bar = document.getElementById('topbar-actions'), content = document.getElementById('content');
  if (title) title.textContent = flMsg('ui.page.packages', null, 'Packages');
  if (bar) bar.innerHTML = '';
  if (!flPackagesOn()) { content.innerHTML = '<div class="card"><div class="card-body fl-pkg-muted">Tech-transfer packages are part of Team.</div></div>'; return; }
  content.innerHTML = `<div class="card list-card"><div class="card-header"><div class="fl-pkg-tools">
      <input id="fl-pkg-q" type="text" placeholder="Search package, formula, recipient or person" value="${esc(_flPkgLib.q)}" oninput="_flPkgLib.q=this.value;_flPkgLibDraw()">
      <select id="fl-pkg-st" onchange="_flPkgLib.st=this.value;_flPkgLibDraw()">${[['', 'All statuses'], ['issued', 'Current'], ['superseded', 'Superseded'], ['revoked', 'Revoked']].map(([v, l]) => `<option value="${v}"${_flPkgLib.st === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
    </div></div><div class="card-body" id="fl-pkg-lib"><span class="fl-pkg-muted">Loading…</span></div></div>`;
  _flPkgLib.list = await window.__pro.allPackages();
  if (currentView === 'packages') _flPkgLibDraw();
}
function _flPkgLibDraw() {
  const box = document.getElementById('fl-pkg-lib');
  if (!box) return;
  const all = _flPkgLib.list;
  if (!all) { box.innerHTML = '<span class="fl-pkg-muted">' + flMsg('ui.pkg.load_error', null, "Couldn’t load the packages. Check the connection.") + '</span>'; return; }
  if (!all.length) { box.innerHTML = '<p class="fl-pkg-muted" style="margin:0">' + flMsg('ui.pkg.empty', null, "No packages yet. Issue one from an approved formula: ⋯ › Issue tech-transfer package") + '</p>'; return; }
  const forms = new Map((db.formulations || []).map(f => [f.id, f]));
  const q = _flPkgLib.q.trim().toLowerCase();
  const rows = all.filter(p => (!_flPkgLib.st || p.status === _flPkgLib.st) && (!q || [p.number, `${p.number} v${p.version}`, p.source_uid, (forms.get(p.source_id) || {}).name, p.recipient, p.issued_by_name]
    .some(x => String(x || '').toLowerCase().includes(q))));
  box.innerHTML = rows.length ? _flPkgTableHtml(rows, 'packagesLib', true) : '<p class="fl-pkg-muted" style="margin:0">' + flMsg('ui.pkg.no_match', null, "No package matches.") + '</p>';
  if (rows.length) _flPkgResizable('fl-pkg-lib-table', 'packagesLib');
}
// The columns of both package tables, one place (Jun, 22 Oct: banded rows, sortable like the other lists).
const FL_PKG_COLS = [['package', 'Package'], ['formula', 'Formula'], ['status', 'Status'], ['for', 'For'], ['issued', 'Issued'], ['by', 'By'], ['fingerprint', 'Fingerprint']];
const _FL_PKG_ST_ORDER = { issued: 0, superseded: 1, revoked: 2 };
function _flPkgSortVal(p, col) {
  switch (col) {
    case 'package': return `${p.number} ${String(p.version).padStart(4, '0')}`;
    case 'formula': { const f = (db.formulations || []).find(x => x.id === p.source_id); return `${(f && f.uid) || p.source_uid || ''} ${(f && f.name) || ''}`; }
    case 'status': return _FL_PKG_ST_ORDER[p.status] != null ? _FL_PKG_ST_ORDER[p.status] : 9;
    case 'for': return p.recipient || '';
    case 'issued': return p.issued_at || '';
    case 'by': return p.issued_by_name || '';
    case 'fingerprint': return p.content_hash || '';
    default: return '';
  }
}
// The header row through the app's sort helper (thSort: the triangle on the sorted column, Shift+click for a second key).
function _flPkgHead(view, cols) {
  return cols.map(([k, l]) => typeof thSort === 'function' ? thSort(view, k, l) : `<th data-col="${k}">${l}</th>`).join('');
}
function _flPkgRows(list, view, withFormula) {
  const rows = typeof sortData === 'function' ? sortData(list, view, _flPkgSortVal) : list;
  const forms = new Map((db.formulations || []).map(f => [f.id, f]));
  return rows.map(p => { const f = forms.get(p.source_id); return `<tr class="fl-pkg-row" data-row-id="${esc(p.id)}" onclick="flPackageOpen('${escJsAttr(p.id)}')">
      <td data-col="package"><a class="fl-pkg-link" onclick="event.stopPropagation();flPackageOpen('${escJsAttr(p.id)}')">${esc(p.number)} v${p.version}</a></td>
      ${withFormula ? `<td data-col="formula">${f ? `<a class="fl-pkg-link" onclick="event.stopPropagation();navigate('formulation-detail',{id:'${escJsAttr(f.id)}'})">${esc(f.uid || '')}</a> ${esc(f.name || '')}` : `${esc(p.source_uid || '')} <span class="fl-pkg-muted">(not available)</span>`}</td>` : ''}
      <td data-col="status"><span class="fl-pkg-st fl-pkg-st-${esc(p.status)}">${esc(_FL_PKG_STATUS[p.status] || p.status)}</span>${p.override_reason ? ` <span class="fl-review-pill is-override sm" title="${esc('Issued by owner override: ' + p.override_reason)}">Owner override</span>` : ''}</td><td data-col="for">${esc(p.recipient)}</td>
      <td data-col="issued">${esc(_flPkgWhen(p.issued_at))}</td><td data-col="by">${esc(p.issued_by_name || '')}</td><td data-col="fingerprint" class="fl-val" translate="no"><code>${esc(String(p.content_hash).slice(0, 12))}…</code></td></tr>`; }).join('');
}
function _flPkgTableHtml(list, view, withFormula) {
  if (typeof _SORT_RENDER_MAP !== 'undefined' && !_SORT_RENDER_MAP[view]) _SORT_RENDER_MAP[view] = view === 'packagesLib' ? _flPkgLibDraw : _flPkgTabDraw;
  const cols = withFormula ? FL_PKG_COLS : FL_PKG_COLS.filter(c => c[0] !== 'formula');
  return `<div class="table-wrap"><table class="fl-band fl-pkg-table" id="${view === 'packagesLib' ? 'fl-pkg-lib-table' : 'fl-pkg-tab-table'}"><thead><tr>${_flPkgHead(view, cols)}</tr></thead><tbody>${_flPkgRows(list, view, withFormula)}</tbody></table></div>`;
}
function _flPkgResizable(id, view) {
  const t = document.getElementById(id);
  if (t && typeof enableColResize === 'function') try { enableColResize(t, view); } catch (_) {}
}

let _flPkgTab = { formulaId: null, list: null };
async function _flPkgRefreshTab(formulaId) {
  const box = document.getElementById('fl-pkg-list');
  if (!box || box.dataset.formula !== formulaId) return;
  const list = await _flPkgList(formulaId, true);
  if (!box.isConnected) return;
  _flPkgTab = { formulaId, list };
  _flPkgTabDraw();
}
function _flPkgTabDraw() {
  const box = document.getElementById('fl-pkg-list');
  const { formulaId, list } = _flPkgTab;
  if (!box || box.dataset.formula !== formulaId) return;
  if (!list) { box.innerHTML = '<span class="fl-pkg-muted">Couldn’t load the packages. Check the connection.</span>'; return; }
  const f = (db.formulations || []).find(x => x.id === formulaId);
  const changed = f && list.some(p => p.status === 'issued' && p.source_version !== f.updatedAt);
  const issue = flCanIssuePackage() ? `<button class="btn btn-secondary btn-sm" onclick="flIssuePackageOpen('${escJsAttr(formulaId)}')">Issue tech-transfer package</button>` : '';
  if (!list.length) { box.innerHTML = `<p class="fl-pkg-muted" style="margin:0 0 8px">No packages issued from this formula yet.</p><div class="fl-pkg-foot-row">${issue}${_FL_PKG_ALL_LINK}</div>`; return; }
  box.innerHTML = `${changed ? '<p class="fl-pkg-note">The formula changed after its current package was issued. The package stays as it was issued.</p>' : ''}
    ${_flPkgTableHtml(list, 'formPackages', false)}<div class="fl-pkg-foot-row">${issue}${_FL_PKG_ALL_LINK}</div>`;
  _flPkgResizable('fl-pkg-tab-table', 'formPackages');
}
// The day only (Oct 21; with the year when it isn't this one), for one-line places; _flPkgWhen has the time and zone.
function _flPkgDay(at) {
  try { const d = new Date(at); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }); } catch (_) { return String(at || ''); }
}
function _flPkgWhen(at) {
  try { return new Date(at).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }); } catch (_) { return String(at || ''); }
}

// ---- One package: its status, the document, Print, Copy link, a new version, Revoke ----
async function flPackageOpen(id) {
  if (!window.__pro || typeof window.__pro.package !== 'function') return;
  const p = await window.__pro.package(id);
  if (!p) { toast(typeof FL_LINK_MISS === 'string' ? FL_LINK_MISS : 'Not found, or you don’t have access to it.'); return; }
  const sig = p.signature_id ? await window.__pro.packageSignature(p.signature_id) : null;
  const can = flCanIssuePackage();
  const status = p.status === 'issued' ? '<span class="fl-pkg-st fl-pkg-st-issued">Current</span>'
    : p.status === 'superseded' ? `<span class="fl-pkg-st fl-pkg-st-superseded">Superseded</span> ${p.superseded_by ? `by <a class="fl-pkg-link" onclick="flPackageOpen('${escJsAttr(p.superseded_by)}')">a newer version</a>` : ''}${p.supersede_reason ? ': ' + esc(p.supersede_reason) : ''}`
    : `<span class="fl-pkg-st fl-pkg-st-revoked">Revoked</span> ${esc(_flPkgWhen(p.revoked_at))}${p.revoke_reason ? ': ' + esc(p.revoke_reason) : ''}`;
  const actions = [
    `<button class="btn btn-secondary btn-sm" onclick="flPackagePrint('${escJsAttr(p.id)}','${escJsAttr(p.source_id)}')">Print</button>`,
    `<button class="btn btn-secondary btn-sm" onclick="flPackageCopyLink('${escJsAttr(p.id)}')">Copy link</button>`,
    can && p.status === 'issued' ? `<button class="btn btn-secondary btn-sm" onclick="flIssuePackageOpen('${escJsAttr(p.source_id)}','${escJsAttr(p.id)}')">Issue a new version</button>` : '',
    can && p.status !== 'revoked' ? `<button class="btn btn-secondary btn-sm" onclick="flPackageRevokeAsk('${escJsAttr(p.id)}')">Revoke…</button>` : '',
  ].join('');
  showModal(`${esc(p.number)} v${p.version}`, `
    <div class="fl-pkg-head"><div class="fl-pkg-status">${status}</div><div class="fl-pkg-actions">${actions}</div></div>
    <div class="fl-pkg-doc">${flPackageDocHtml(p, sig)}</div>`, null, true, null, 'Close');
}

function flPackageLink(id) { return location.origin + location.pathname + '#package/' + encodeURIComponent(id); }
function flPackageCopyLink(id) {
  const url = flPackageLink(id);
  const done = () => toast('✓ Link copied. It opens for anyone in this workspace who can see the formula.');
  try { navigator.clipboard.writeText(url).then(done, () => toast(url)); } catch (_) { toast(url); }
}

function flPackageRevokeAsk(id) {
  showModal('Revoke package', `<p style="margin:0 0 10px;font-size:13px;line-height:1.5">A revoked package stays readable, marked REVOKED, so anyone who scans it sees it is no longer valid. This can’t be undone.</p>
    <label class="fl-sign-label" for="fl-pkg-revoke">Why</label><input id="fl-pkg-revoke" type="text" maxlength="200" placeholder="e.g. sent to the wrong plant">
    <div class="fl-sign-err" id="fl-sign-err" role="alert" hidden></div>`,
    () => {
      const reason = (document.getElementById('fl-pkg-revoke') || {}).value || '';
      if (!reason.trim()) { _flPkgProblem(flMsg('api.packages.reason_revoked', null, 'Say why it is revoked.')); return false; }
      window.__pro.revokePackage(id, reason.trim()).then(r => {
        if (r && r.ok) { closeModal(); toast('Revoked.'); _flPkgCache.clear(); const rl = document.getElementById('fl-pkg-release'); if (rl) flPackageReleaseFill(rl.dataset.formula); flPackageOpen(id); const box = document.getElementById('fl-pkg-list'); if (box) _flPkgRefreshTab(box.dataset.formula); }
        else _flPkgProblem(_FL_PKG_ERR[r && r.error] || 'That didn’t go through. Try again.');
      });
      return false;
    }, false, null, 'Revoke');
  // It can't be undone, so it is the red button (dogfooding, 23 Nov), as the app's other one-way steps are.
  try { const go = document.querySelector('#modal-backdrop .modal-footer .btn-primary'); if (go) { go.classList.remove('btn-primary'); go.classList.add('btn-danger'); } } catch (_) {}
}

// ---- The document, drawn from the snapshot alone (renderer 1) ----
function _flPkgNum(v) { const n = Number(v); return Number.isFinite(n) ? String(Math.round(n * 10000) / 10000) : ''; }
function _flPkgSpec(ac) {
  if (!ac || typeof ac !== 'object') return '';
  const lo = ac.min != null && ac.min !== '' ? ac.min : null, hi = ac.max != null && ac.max !== '' ? ac.max : null;
  if (lo != null && hi != null) return `${lo} – ${hi}`;
  if (lo != null) return `≥ ${lo}`;
  if (hi != null) return `≤ ${hi}`;
  if (ac.target != null && ac.target !== '') return `target ${ac.target}`;
  if (ac.requiredValue != null) return String(ac.requiredValue);
  return '';
}
function _flPkgVerdict(value, ac) {
  const v = parseFloat(value);
  if (!ac || !Number.isFinite(v)) return '';
  const lo = parseFloat(ac.min), hi = parseFloat(ac.max);
  if (!Number.isFinite(lo) && !Number.isFinite(hi)) return '';
  return (Number.isFinite(lo) && v < lo) || (Number.isFinite(hi) && v > hi) ? 'Fail' : 'Pass';
}
const _FL_PKG_MASS = { kg: 1, g: 1e-3, mg: 1e-6, lb: 0.45359237 };
// A formula's rows with their amount in the stated batch: weight percents, or absolute masses scaled to the batch.
// Anything else (volume percents, mixed units) prints as entered.
function _flPkgBatchAmounts(rows, batch) {
  const amt = Number(batch && batch.amount), unit = batch && batch.unit;
  if (!(amt > 0) || !rows.length) return null;
  if (rows.every(r => (r.unit || 'wt%') === 'wt%')) return rows.map(r => Number(r.amount) / 100 * amt);
  if (_FL_PKG_MASS[unit] && rows.every(r => _FL_PKG_MASS[r.unit])) {
    const kg = rows.map(r => Number(r.amount) * _FL_PKG_MASS[r.unit]);
    const total = kg.reduce((a, b) => a + b, 0);
    return total > 0 ? kg.map(x => x / total * amt) : null;
  }
  return null;
}
function _flPkgCompositionHtml(fr, s, batch) {
  const ing = new Map((s.ingredients || []).map(i => [i.id, i]));
  const subs = new Map((s.subFormulas || []).map(x => [x.id, x]));
  const rows = (fr.data.composition || []).filter(r => r && (r.ingredientId || r.formulationId));
  const inBatch = batch ? _flPkgBatchAmounts(rows, batch) : null;
  return `<table class="fl-pkg-t"><thead><tr><th>Component</th><th>CAS</th><th>Grade</th><th>Role</th><th class="num">Amount</th>${inBatch ? `<th class="num">In ${esc(_flPkgNum(batch.amount))} ${esc(batch.unit)}</th>` : ''}</tr></thead><tbody>
    ${rows.map((r, i) => {
      const it = r.ingredientId ? ing.get(r.ingredientId) : null, sf = r.formulationId ? subs.get(r.formulationId) : null;
      const d = it ? it.data : null;
      const name = it ? `${esc(d.name || '')} <span class="fl-pkg-muted">${esc(it.uid || '')}</span>` : sf ? `${esc(sf.data.name || '')} <span class="fl-pkg-muted">${esc(sf.uid || '')} · sub-formula</span>` : '<span class="fl-pkg-muted">(missing)</span>';
      return `<tr><td>${name}</td><td class="fl-val" translate="no">${esc(d && d.cas || '')}</td><td>${esc(d && d.grade || '')}</td><td>${esc(r.role || (d && d.function) || '')}</td>
        <td class="num fl-val" translate="no">${esc(_flPkgNum(r.amount))} ${esc(r.unit || 'wt%')}</td>${inBatch ? `<td class="num fl-val" translate="no">${esc(_flPkgNum(inBatch[i]))} ${esc(batch.unit)}</td>` : ''}</tr>`;
    }).join('')}</tbody></table>`;
}
// 0215: the pull schedule the package carries (months from T0, or weeks as 'Nw'), with the shelf life it serves. Drawn
// from the snapshot alone, here and not with Stability's helpers, so a package reads the same later. A package issued
// before 0215, or a formula without a schedule, has no line.
function _flPkgPullsLine(fd) {
  const sp = fd && fd.stabilityPulls;
  if (!sp || typeof sp !== 'object') return '';
  const lbl = e => { const w = typeof e === 'string' && /^(\d*\.?\d+)w$/.exec(e); return w ? `${+w[1]} wk` : `${_flPkgNum(e)} mo`; };
  const side = (name, a) => Array.isArray(a) && a.length ? `${name}: ${a.map(lbl).join(', ')}` : '';
  const parts = [side('below 35 °C', sp.long), side('35 °C and up', sp.accel)].filter(Boolean);
  if (!parts.length) return '';
  const shelf = Number(fd.shelfLifeMonths) > 0 ? ` · shelf life ${_flPkgNum(fd.shelfLifeMonths)} months` : '';
  return `<span class="fl-val" translate="no">Pulls ${esc(parts.join(' · '))}${esc(shelf)}</span>`;
}
function _flPkgApprovalLine(rec, s) {
  const a = rec && rec.approval;
  if (!a || a.state !== 'approved') return '<span class="fl-pkg-muted">not approved</span>';
  const sig = a.sig ? (s.signatures || []).find(x => x.id === a.sig) : null;
  if (sig) return `${esc(_FL_SIG_MEANING[sig.meaning] || 'Approved')}${sig.reason && sig.meaning === 'override' ? ': ' + esc(sig.reason) : ''} · ${esc(sig.name)} · ${esc(_flPkgWhen(sig.at))} · e-signed`;
  // 0263: the name as it stood at issue, from the snapshot; a package issued before keeps the email.
  const who = (a.by && s.approvers && s.approvers[a.by]) || a.email || '';
  return `${a.override ? 'Approved (owner override)' : 'Approved'}, not e-signed${who ? ' · ' + esc(who) : ''}${a.at ? ' · ' + esc(_flPkgWhen(a.at)) : ''}`;
}
// head: what the print puts under the band (the QR and the title), so the floated QR never sits over the band.
function flPackageDocHtml(p, releaseSig, head) {
  const s = p.snapshot || {}, f = s.formula || { data: {} }, fd = f.data || {}, iss = s.issue || {};
  const sec = (title, body) => body ? `<section class="fl-pkg-sec"><h3>${esc(title)}</h3>${body}</section>` : '';
  const restricted = s.project && s.project.restricted ? flRestrictedBandHtml(`Restricted · ${s.project.name || ''}`) : '';
  const state = p.status === 'revoked' ? '<div class="fl-pkg-stamp revoked">REVOKED</div>' : p.status === 'superseded' ? '<div class="fl-pkg-stamp superseded">SUPERSEDED</div>' : '';
  const meta = [
    ['Package', `${esc(p.number)} v${p.version}`], ['Formula', `${esc(fd.name || '')} · ${esc(f.uid || '')}${fd.version ? ' · version ' + esc(fd.version) : ''}`],
    ['For', esc(p.recipient || iss.recipient || '')], ['Batch size', iss.batch ? `${esc(_flPkgNum(iss.batch.amount))} ${esc(iss.batch.unit)}` : ''],
    ['Lab', esc((s.workspace && s.workspace.name) || '')], ['Issued', `${esc(_flPkgWhen(p.issued_at))} by ${esc(p.issued_by_name || '')}`],
    ['Formula approval', _flPkgApprovalLine(f, s)],
    ['Fingerprint (SHA-256)', `<code class="fl-val" translate="no" style="word-break:break-all">${esc(p.content_hash)}</code>`],
  ].filter(([, v]) => v);
  const stab = _flPkgPullsLine(fd);
  if (stab) meta.splice(meta.findIndex(([k]) => k === 'Lab'), 0, ['Stability', stab]);
  if (iss.supersedes) meta.push(['Replaces', `v${esc(String(iss.supersedes.version))}: ${esc(iss.supersedes.reason || '')}`]);
  if (iss.override) meta.push(['Issued by owner override', esc(iss.override.reason || '')]);   // 3B-7
  // Process.
  const steps = (fd.steps || []).map((st, i) => {
    const cond = [st.temperature != null && st.temperature !== '' ? `${st.temperature} °C` : '', st.duration ? `${st.duration} min` : '', st.rpm ? `${st.rpm} rpm` : '', st.equipment ? esc(st.equipment) : ''].filter(Boolean).join(' · ');
    return `<li><div>${esc(st.description || '')}</div>${cond ? `<div class="fl-pkg-muted">${cond}</div>` : ''}${st.notes ? `<div class="fl-pkg-muted">${esc(st.notes)}</div>` : ''}</li>`;
  }).join('');
  // Specifications: the panels' and methods' acceptance criteria, then the formula's own computed targets.
  const specRows = [];
  const methods = new Map((s.methods || []).map(m => [m.id, m]));
  (s.panels || []).forEach(pn => (pn.data.parameters || []).forEach(r => {
    const m = r.parameterId ? methods.get(r.parameterId) : null;
    const sp = _flPkgSpec(r.acceptanceCriteria) || (m ? _flPkgSpec(m.data.acceptanceCriteria) : '');
    specRows.push([r.parameter || (m && m.data.name) || '', sp, [r.unit || (m && m.data.defaultUnit) || '', r.method || (m && m.data.defaultMethod) || ''].filter(Boolean).join(' · '), pn.data.name || pn.uid || '']);
  }));
  (fd.theoreticalParameters || []).forEach(tp => { const sp = _flPkgSpec(tp.spec); if (sp) specRows.push([tp.name || '', sp, tp.unit || '', 'Formula (computed)']); });
  const specs = specRows.length ? `<table class="fl-pkg-t"><thead><tr><th>Test</th><th>Specification</th><th>Unit · method</th><th>From</th></tr></thead><tbody>${specRows.map(r => `<tr><td>${esc(r[0])}</td><td class="fl-val" translate="no">${esc(r[1] || '—')}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td></tr>`).join('')}</tbody></table>` : '';
  // Evidence: each approved test report with its results against spec.
  const samples = new Map((s.samples || []).map(x => [x.id, x])), batches = new Map((s.batches || []).map(x => [x.id, x])), panels = new Map((s.panels || []).map(x => [x.id, x]));
  const evidence = (s.reports || []).map(t => {
    const td = t.data || {}, smp = samples.get(td.sampleId), bt = smp ? batches.get(smp.data.batchId) : null, pn = panels.get(td.templateId);
    const ms = (td.measurements || []).map(m => {
      const pr = pn && (pn.data.parameters || []).find(r => (m.parameterId && r.parameterId === m.parameterId) || r.parameter === m.parameter);
      const mt = m.parameterId ? methods.get(m.parameterId) : null;
      const ac = m.acceptanceCriteria || (pr && pr.acceptanceCriteria) || (mt && mt.data.acceptanceCriteria) || null;
      return `<tr><td>${esc(m.parameter || '')}</td><td class="num fl-val" translate="no">${esc(m.value == null ? '' : String(m.value))} ${esc(m.unit || '')}</td><td class="fl-val" translate="no">${esc(_flPkgSpec(ac) || '—')}</td><td>${esc(_flPkgVerdict(m.value, ac))}</td></tr>`;
    }).join('');
    return `<div class="fl-pkg-rep-doc"><div><strong>${esc(t.uid || '')}</strong>${td.reportName ? ' · ' + esc(td.reportName) : ''}${td.testDate ? ' · ' + esc(td.testDate) : ''}${smp ? ' · sample ' + esc(smp.uid || '') : ''}${bt ? ' · batch ' + esc(bt.uid || '') : ''}</div>
      <div class="fl-pkg-muted">${_flPkgApprovalLine(t, s)}</div>
      ${ms ? `<table class="fl-pkg-t"><thead><tr><th>Test</th><th class="num">Result</th><th>Specification</th><th></th></tr></thead><tbody>${ms}</tbody></table>` : ''}</div>`;
  }).join('');
  // Safety: the ingredients' GHS data rolled up.
  const hz = new Map(), pc = new Map(), pict = new Set(); let word = '';
  (s.ingredients || []).forEach(i => {
    const sf = (i.data && i.data.safety) || {};
    (sf.hazardStatements || []).forEach(c => hz.set(c, (sf.hazardDescriptions || {})[c] || hz.get(c) || ''));
    (sf.precautionaryStatements || []).forEach(c => pc.set(c, (sf.precautionaryDescriptions || {})[c] || pc.get(c) || ''));
    (sf.pictograms || []).forEach(x => pict.add(x));
    const sw = typeof ghsSignalWordOf === 'function' ? ghsSignalWordOf(sf) : sf.signalWord;
    if (sw === 'Danger' || (sw === 'Warning' && word !== 'Danger')) word = sw;
  });
  const safety = hz.size || pc.size || word ? `${word ? `<p><strong>Signal word:</strong> ${esc(word)}</p>` : ''}${pict.size ? `<p><strong>Pictograms:</strong> ${esc([...pict].join(', '))}</p>` : ''}
    ${hz.size ? `<p><strong>Hazards:</strong> ${[...hz].map(([c, d]) => `${esc(c)}${d ? ' ' + esc(d) : ''}`).join('; ')}</p>` : ''}${pc.size ? `<p><strong>Precautions:</strong> ${[...pc].map(([c, d]) => `${esc(c)}${d ? ' ' + esc(d) : ''}`).join('; ')}</p>` : ''}
    <p class="fl-pkg-muted">Rolled up from the ingredients' GHS data as recorded; not a substitute for the SDS.</p>` : '<p class="fl-pkg-muted">No GHS data recorded for these ingredients.</p>';
  // Signatures: every approval in the package, then the release.
  const sigRows = [f].concat(s.subFormulas || [], s.reports || []).map(r => `<tr><td>${esc(r.uid || '')}</td><td>${_flPkgApprovalLine(r, s)}</td></tr>`);
  const ovrNote = iss.override ? ` (owner override: ${esc(iss.override.reason || '')})` : '';
  if (releaseSig) sigRows.push(`<tr><td>${esc(p.number)} v${p.version}</td><td>Released for transfer${ovrNote} · ${esc(releaseSig.signer_name)} (${esc(releaseSig.signer_email || '')}) · ${esc(_flPkgWhen(releaseSig.signed_at))} · e-signed</td></tr>`);
  else sigRows.push(`<tr><td>${esc(p.number)} v${p.version}</td><td>Released for transfer${ovrNote} · ${esc(p.issued_by_name || '')} · ${esc(_flPkgWhen(p.issued_at))} · not e-signed</td></tr>`);
  return `${restricted}${head || ''}${state}
    <table class="fl-pkg-meta">${meta.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join('')}</table>
    ${fd.description ? `<p>${esc(fd.description)}</p>` : ''}
    ${sec('Composition', _flPkgCompositionHtml(f, s, iss.batch))}
    ${(s.subFormulas || []).map(sf => sec(`Sub-formula ${sf.uid || ''} · ${sf.data.name || ''}`, _flPkgCompositionHtml(sf, s, null))).join('')}
    ${sec('Process', steps ? `<ol class="fl-pkg-steps">${steps}</ol>` : '<p class="fl-pkg-muted">No procedure recorded.</p>')}
    ${sec('Specifications', specs || '<p class="fl-pkg-muted">No specifications recorded.</p>')}
    ${(s.reports || []).length ? sec('Evidence: approved test reports', evidence) : ''}
    ${sec('Safety summary', safety)}
    ${sec('Signatures', `<table class="fl-pkg-t"><tbody>${sigRows.join('')}</tbody></table>`)}
    <p class="fl-pkg-foot"><img class="fl-pkg-mark" src="${location.origin}/icns-svg/formlab-logos/favicon-blue.svg?v=6944d4976d" alt="" width="12" height="12" style="width:12px;height:12px;vertical-align:-2px;margin-right:4px">Issued from TTLab. This package can’t be changed: the fingerprint identifies its content, and the link or QR code shows whether it is still current.</p>`;
}

const _FL_PKG_PRINT_CSS = `body{font:12px/1.45 system-ui,-apple-system,sans-serif;color:var(--dk-text, #0f172a);margin:24px}h1{font-size:18px;margin:0 0 4px}h3{font-size:13px;margin:14px 0 6px;border-bottom:1px solid var(--dk-line, #cbd5e1);padding-bottom:3px}
  table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:3px 6px;border-bottom:1px solid var(--dk-line-soft, #e2e8f0);vertical-align:top}th{font-weight:600}.num{text-align:right}
  .fl-pkg-meta th{width:170px;color:var(--dk-text-3, #475569);font-weight:500}.fl-pkg-muted{color:var(--dk-muted, #64748b);font-size:11px}.fl-pkg-steps{padding-left:18px}.fl-pkg-steps li{margin-bottom:4px}
  .fl-pkg-rep-doc{margin-bottom:10px}.fl-pkg-stamp{display:inline-block;border:2px solid #b91c1c;color:var(--dk-red-fg, #b91c1c);font-weight:800;letter-spacing:.1em;padding:2px 10px;margin-bottom:8px}
  .fl-pkg-stamp.superseded{border-color:#b45309;color:var(--dk-amber-fg, #b45309)}.fl-pkg-foot{margin-top:14px;font-size:10.5px;color:var(--dk-muted, #64748b)}.fl-pkg-qr{float:right;width:96px;margin:0 0 8px 12px}
  section{break-inside:avoid-page}`;
async function flPackagePrint(id, formulaId) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', 'a tech-transfer package', { records: (db.formulations || []).filter(x => x && x.id === formulaId), format: 'print' })) return;
  const p = await window.__pro.package(id);
  if (!p) return;
  const sig = p.signature_id ? await window.__pro.packageSignature(p.signature_id) : null;
  const qr = typeof qrSvgString === 'function' ? qrSvgString(flPackageLink(p.id), { cellSize: 3 }) : '';
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(p.number)} v${p.version} · Tech-transfer package</title>
    <style>${_FL_PKG_PRINT_CSS}</style></head><body>
    ${flPackageDocHtml(p, sig, `${qr ? `<div class="fl-pkg-qr">${qr}</div>` : ''}<h1>Tech-transfer package</h1>`)}
    <script>window.onload=function(){setTimeout(function(){window.print();},250)};<\/script></body></html>`;
  const win = typeof flOpenPrintWindow === 'function' ? flOpenPrintWindow('width=1100,height=850') : window.open('', '_blank');
  if (!win) { toast('Couldn’t open the print view. Try again.'); return; }
  win.document.write(html);
  win.document.close();
  if (typeof flPreparePrintWindow === 'function') flPreparePrintWindow(win);
}

// ---- #package/<id>: the QR code's link. Opens the package (with its status) once the workspace is loaded. A fresh load
// that goes through sign-in loses the hash, so the boot (index.html) keeps the id; it is opened after sign-in too. ----
function _flPkgHandleLink(tries) {
  const m = (location.hash || '').match(/^#package\/([0-9a-f-]{36})$/i);
  let id = m ? m[1] : null;
  if (!id) { try { id = localStorage.getItem('formlab_package_target'); } catch (_) {} }
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
  if (!(window.__pro && typeof window.__pro.package === 'function' && typeof window.__pro.getCurrentUser === 'function' && window.__pro.getCurrentUser())) {
    if ((tries || 0) < 60) setTimeout(() => _flPkgHandleLink((tries || 0) + 1), 500);
    return;
  }
  try { localStorage.removeItem('formlab_package_target'); } catch (_) {}
  if (m) try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}
  flPackageOpen(id);
}
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => { try { _flPkgHandleLink(0); } catch (_) {} });
  window.addEventListener('load', () => { try { _flPkgHandleLink(0); } catch (_) {} });
}
