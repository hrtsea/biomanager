// ============================================================
// CHANGE SPEC — one parameter's acceptance spec on a set of test reports (phase 1, 22 Oct 2026)
// ------------------------------------------------------------
// Jun: "when i look at a number of test reports and realize a spec used for a parameter is set wrong, how do i make
// a batch change without affecting unrelated test reports". Design: docs/SPEC_CHANGE_DESIGN.md (decisions §8, Team §6).
//
// A measurement's spec is resolved live (`_resolveSpec`, js/views/testing.js): its own → the panel's → the method's.
// This tool writes the new spec onto each PICKED report's measurements of the parameter (their own spec), so no
// other report moves. Before applying: where each spec comes from now, and the verdicts that flip.
//   • Free: the dialog from the Test Reports selection bar, a Test Method's ⋯ menu, and a formula's, batch's or
//     project's ⋯ menu. Pro ('tests.specAnalyze'): Open in ▾ on Test Analytics and Compare Results.
//   • Pro ('tests.specDefault'): "Also make this the default for new reports" — the panel or method the picked
//     reports borrow from takes the new spec, after the old one is written onto every OTHER report that borrows it.
//   • Team: lab managers / QA reviewers / the owner (result.approve, role-gate-map). An approved report is changed
//     (the server drops its approval, as for any content change) and sent back to review with the reason
//     (Jun SP-3); the dialog says how many up front. A spec frozen at approval (0177: `specFrozen`) is replaced
//     and its marker removed.
//   • Every report is changed through updateTestResult with the reason (audit row, sync); a toast offers Undo.
//   • Team with the server step (Jun SP-6, 0178 fl_change_spec via __pro.changeSpec): each report changes on the
//     server in one step (spec, approval dropped and sent back by the changer, audit), so a QA reviewer without
//     result.enter can use it. No Undo once a report was sent back; the default switch needs library.edit + result.enter.
// ============================================================

var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
const _scKeyOf = (m) => {
  if (!m) return '';
  if (m.parameterId) return 'id:' + m.parameterId;
  const n = String(m.parameter || '').trim().toLowerCase();
  return n ? 'name:' + n : '';
};
let _sc = null;
// Team's server step (0178), when it's there; else the device path (Free, Pro, Team before 0178).
const _scServer = () => {
  const pro = typeof window !== 'undefined' && window.__pro;
  return pro && typeof pro.changeSpec === 'function' && typeof flReviewOn === 'function' && flReviewOn() ? pro : null;
};
// "Make this the default" writes the panel / method and pins other reports on the device (Team: hidden without both).
const _scCanDefault = () => {
  const c = typeof window !== 'undefined' && Array.isArray(window.flMyCaps) ? window.flMyCaps : null;
  return !c || (c.includes('library.edit') && c.includes('result.enter'));
};

const _scReadable = (t) => t && !t._trashed && !t.deletedAt;
// The test reports of a formula: those of its samples (and the samples of its batches).
function scReportIdsOfFormula(formId) {
  const batchIds = new Set((db.batches || []).filter(b => b && b.formulationId === formId).map(b => b.id));
  const sampleIds = new Set((db.samples || []).filter(s => s && (s.formulationId === formId || batchIds.has(s.batchId))).map(s => s.id));
  return (db.testResults || []).filter(t => _scReadable(t) && sampleIds.has(t.sampleId)).map(t => t.id);
}
// The test reports of a batch (its samples') and of a project (its formulas', batches' and samples').
function scReportIdsOfBatch(batchId) {
  const sampleIds = new Set((db.samples || []).filter(s => s && s.batchId === batchId).map(s => s.id));
  return (db.testResults || []).filter(t => _scReadable(t) && sampleIds.has(t.sampleId)).map(t => t.id);
}
function scReportIdsOfProject(projectId) {
  const fIds = new Set((db.formulations || []).filter(f => f && f.projectId === projectId).map(f => f.id));
  const bIds = new Set((db.batches || []).filter(b => b && fIds.has(b.formulationId)).map(b => b.id));
  const sIds = new Set((db.samples || []).filter(s => s && (fIds.has(s.formulationId) || bIds.has(s.batchId))).map(s => s.id));
  return (db.testResults || []).filter(t => _scReadable(t) && sIds.has(t.sampleId)).map(t => t.id);
}
// The test reports that measured a Test Method.
function scReportIdsOfMethod(methodId) {
  return (db.testResults || []).filter(t => _scReadable(t) && (t.measurements || []).some(m => m && m.parameterId === methodId)).map(t => t.id);
}

// opts: { reportIds, paramKey? | paramName?, origin? ('list' | 'method' | 'formula' | 'batch' | 'project' | 'analyze'),
//         feature? (a Pro key: Free gets the upsell) }
function openSpecChangeModal(opts) {
  opts = opts || {};
  if (opts.feature && typeof hasFeature === 'function' && !hasFeature(opts.feature)) {
    if (typeof proUpsell === 'function') proUpsell(opts.feature);
    return;
  }
  const ids = new Set(opts.reportIds || []);
  const reports = (db.testResults || []).filter(t => _scReadable(t) && ids.has(t.id));
  if (!reports.length) { toast(flMsg('ui.spc.pick_reports', null, "Pick the test reports first.")); return; }
  const params = new Map();
  reports.forEach(t => (t.measurements || []).forEach(m => {
    const k = _scKeyOf(m); if (!k) return;
    let p = params.get(k);
    if (!p) { p = { key: k, label: m.parameter || flMsg('ui.test.unnamed', null, "(unnamed)"), type: _measType(m), scale: m.scale, parameterId: m.parameterId || '', reports: new Set() }; params.set(k, p); }
    p.reports.add(t.id);
  }));
  if (!params.size) { toast(flMsg('ui.spc.no_measurements', null, "These reports have no measurements to change.")); return; }
  const nm = String(opts.paramName || '').trim().toLowerCase();
  const named = nm ? [...params.values()].filter(p => p.label.trim().toLowerCase() === nm).sort((a, b) => b.reports.size - a.reports.size)[0] : null;
  const key = (opts.paramKey && params.has(opts.paramKey)) ? opts.paramKey
    : named ? named.key
    : [...params.values()].sort((a, b) => b.reports.size - a.reports.size || a.label.localeCompare(b.label))[0].key;
  _sc = { reports, params, key, off: new Set(), makeDefault: false, origin: opts.origin || '' };
  showModal(flMsg('ui.spc.title', null, "Change spec"), `<div id="sc-body">${_scBodyHtml()}</div>`, () => _scApply(), true, null, flMsg('ui.spc.title', null, "Change spec"));
  // Draw the reports at once (Jun, 22 Oct: "first time Change spec, report table isn't populated"): the table was only
  // filled by the inputs' oninput, so it stayed empty until something was typed or the parameter changed.
  _scRefresh();
  setTimeout(() => document.getElementById('sc-new')?.focus(), 0);
}

// Where a measurement's spec comes from now, in words.
function _scSourceText(m, t, res) {
  if (res.source === 'override') {
    const f = m.specFrozen;
    return f ? flMsg('ui.spc.frozen_from', { src: f.from === 'method' ? flMsg('ui.col.method', null, "method") : flMsg('ui.test.tmpl_fallback_panel', null, "panel"), name: (f.name || f.uid || '').trim() }, `frozen at approval from ${f.from === 'method' ? 'method' : 'panel'} ${f.name || f.uid || ''}`.trim()) : flMsg('ui.spc.own_spec', null, "own spec");
  }
  if (res.source === 'template') { const p = _trTemplateById(t.templateId); return flMsg('ui.spc.from_panel', { name: ((p && (p.name || p.uid)) || '').trim() }, `panel ${(p && (p.name || p.uid)) || ''}`.trim()); }
  if (res.source === 'parameter') { const p = _trMethodById(m.parameterId); return flMsg('ui.spc.from_method', { name: ((p && (p.name || p.uid)) || '').trim() }, `method ${(p && (p.name || p.uid)) || ''}`.trim()); }
  if (res.source === 'result') return flMsg('ui.spc.from_result', null, "the result itself");
  return flMsg('ui.viz.no_spec', null, "no spec");
}
function _scSpecText(m, res, type) {
  if (!res.spec) return '—';
  if (res.source === 'override' && m.specRaw) return m.specRaw;
  return (typeof _formatSpec === 'function' ? _formatSpec(res.spec, type) : '') || '—';
}
const _SC_RANK = { fail: 3, untested: 2, 'no-criteria': 1, pass: 0 };
const _scWorst = (vs) => vs.reduce((a, v) => ((_SC_RANK[v] ?? 0) > (_SC_RANK[a] ?? 0) ? v : a), vs[0] || 'no-criteria');
const _SC_V = { pass: flMsg('ui.test.tile_pass', null, "Pass"), fail: flMsg('ui.test.tile_fail', null, "Fail"), untested: flMsg('ui.test.tile_untested', null, "Untested"), 'no-criteria': flMsg('ui.tpl.no_spec', null, "No spec") };

// The current form: the parameter, the parsed new spec, one row per report, the counts.
function _scState() {
  const p = _sc.params.get(_sc.key);
  const raw = (document.getElementById('sc-new')?.value || '').trim();
  const reason = (document.getElementById('sc-reason')?.value || '').trim();
  const scale = Array.isArray(p.scale) ? p.scale : null;
  const crit = raw ? _parseSpec(raw, p.type, scale) : null;
  const rows = _sc.reports.filter(t => p.reports.has(t.id)).map(t => {
    const ms = (t.measurements || []).filter(m => _scKeyOf(m) === _sc.key);
    const res = ms.map(m => _resolveSpec(m, t.templateId));
    const before = ms.map(m => _evalPassFail(m, t.templateId));
    const after = crit ? ms.map(m => _evalPassFail({ ...m, acceptanceCriteria: crit }, t.templateId)) : before;
    const approved = typeof flReviewState === 'function' && flReviewState(t) === 'approved';
    return {
      t, ms, res, approved, on: !_sc.off.has(t.id),
      value: ms.map(m => (typeof _measResultText === 'function' ? _measResultText(m, t.templateId) : String(m.value ?? ''))).filter(Boolean).join(', '),
      spec: [...new Set(ms.map((m, i) => _scSpecText(m, res[i], p.type)))].join(' / '),
      source: [...new Set(ms.map((m, i) => _scSourceText(m, t, res[i])))].join(' / '),
      before: _scWorst(before), after: _scWorst(after),
    };
  });
  const on = rows.filter(r => r.on);
  const flips = {};
  on.forEach(r => { if (r.before !== r.after) { const k = `${_SC_V[r.before]} → ${_SC_V[r.after]}`; flips[k] = (flips[k] || 0) + 1; } });
  // "Make this the default": the panel all picked reports borrow from, else the method they borrow from.
  let target = null;
  if (on.length) {
    const src = on.flatMap(r => r.ms.map((m, i) => ({ m, s: r.res[i].source, tid: r.t.templateId })));
    const tids = new Set(src.filter(x => x.s === 'template').map(x => x.tid));
    if (src.every(x => x.s === 'template') && tids.size === 1) target = { kind: 'panel', id: [...tids][0] };
    else if (p.parameterId && src.every(x => x.s === 'parameter' || x.s === 'template')) target = { kind: 'method', id: p.parameterId };
  }
  let pinned = [];
  if (target && _sc.makeDefault && _scCanDefault()) pinned = _scBorrowers(target, new Set(on.map(r => r.t.id)));
  let error = '';
  if (!raw) error = flMsg('ui.spc.type_spec', null, "Type the new spec.");
  else if (!crit) error = flMsg('ui.spc.bad_spec', { type: p.type === 'scalar' ? flMsg('ui.pt.palette_number', null, "number") : p.type === 'ordinal' ? flMsg('ui.spc.type_ordinal', null, "ordinal") : flMsg('ui.spc.type_categorical', null, "categorical"), example: _scExample(p.type) }, `That isn't a spec a ${p.type === 'scalar' ? 'number' : p.type} result reads. ${_scExample(p.type)}`);
  else if (!on.length) error = flMsg('ui.spc.tick_report', null, "Tick at least one report.");
  else if (!reason) error = flMsg('ui.spc.why_needed', null, "Say why the spec changes (it goes in each report’s history).");
  return { p, raw, crit, reason, rows, on, flips, target, pinned, error };
}
function _scExample(type) {
  return type === 'ordinal' ? flMsg('ui.spc.ex_ordinal', null, "e.g. >=4B") : type === 'categorical' ? flMsg('ui.spc.ex_categorical', null, "e.g. =Pass or =Clear | Slightly hazy") : flMsg('ui.spc.ex_numeric', null, "e.g. 5.5..7.0, >=1400 or <=9.5");
}
// Reports outside the picked set that borrow the target's spec for this parameter (they keep the old one).
function _scBorrowers(target, pickedIds) {
  return (db.testResults || []).filter(t => _scReadable(t) && !pickedIds.has(t.id) && (t.measurements || []).some(m => {
    if (_scKeyOf(m) !== _sc.key) return false;
    const r = _resolveSpec(m, t.templateId);
    return target.kind === 'panel' ? (r.source === 'template' && t.templateId === target.id) : (r.source === 'parameter' && m.parameterId === target.id);
  }));
}

function _scBodyHtml() {
  const params = [..._sc.params.values()].sort((a, b) => a.label.localeCompare(b.label));
  const p = _sc.params.get(_sc.key);
  const opts = params.map(x => `<option value="${esc(x.key)}"${x.key === _sc.key ? ' selected' : ''}>${esc(x.label)} (${x.reports.size === 1 ? flMsg('ui.spc.report_one', { n: x.reports.size }, `${x.reports.size} report`) : flMsg('ui.spc.report_many', { n: x.reports.size }, `${x.reports.size} reports`)})</option>`).join('');
  return `
    <div class="sc-grid">
      <label class="sc-lbl" for="sc-param">${flMsg('ui.col.spec', null, "Spec")}</label>
      <div class="sc-pair">
        <select id="sc-param" onchange="_scSetParam(this.value)" aria-label="${flMsg('ui.col.parameter', null, "Parameter")}">${opts}</select>
        <span class="sc-arrow" aria-hidden="true">→</span>
        <input id="sc-new" type="text" placeholder="${flMsg('ui.spc.new_spec_ph', null, "new spec, ")}${esc(_scExample(p.type))}" oninput="_scRefresh()" autocomplete="off" aria-label="${flMsg('ui.spc.aria_new_spec', null, "New spec")}" />
      </div>
      <label class="sc-lbl" for="sc-reason">${flMsg('ui.spc.why', null, "Why")}</label>
      <input id="sc-reason" type="text" maxlength="200" placeholder="${flMsg('ui.spc.reason_ph', null, "e.g. the method's range was entered for the wrong grade")}" oninput="_scRefresh()" />
    </div>
    <div id="sc-default"></div>
    <div id="sc-summary" class="sc-summary"></div>
    <div id="sc-confirm" class="sc-confirm" hidden></div>
    <div class="sc-table-wrap"><table class="sc-table"><colgroup><col class="sc-c-check"><col class="sc-c-report"><col class="sc-c-value"><col class="sc-c-spec"><col class="sc-c-from"><col class="sc-c-verdict"></colgroup><thead><tr><th></th><th>${flMsg('ui.test.col_report', null, "Report")}</th><th>${flMsg('ui.col.value', null, "Value")}</th><th>${flMsg('ui.spc.col_spec_now', null, "Spec now")}</th><th>${flMsg('ui.frg.col_from', null, "From")}</th><th>${flMsg('ui.spc.col_verdict', null, "Verdict")}</th></tr></thead><tbody id="sc-rows"></tbody></table></div>
    ${_SC_FOOT[_sc.origin] ? `<div class="sc-foot">${_SC_FOOT[_sc.origin]} ${flMsg('ui.spc.untick_any', null, "Untick any to leave them as they are.")}</div>` : ''}`;
}
const _SC_FOOT = {
  formula: flMsg('ui.spc.foot_formula', null, "The reports of this formula’s samples and batches."), batch: flMsg('ui.spc.foot_batch', null, "The reports of this batch’s samples."),
  project: flMsg('ui.spc.foot_project', null, "The reports of this project’s formulas, batches and samples."), analyze: flMsg('ui.spc.foot_analyze', null, "The reports in scope where you came from."),
};
function _scSetParam(k) { if (_sc.params.has(k)) { _sc.key = k; _sc.off = new Set(); _sc.makeDefault = false; } const b = document.getElementById('sc-body'); if (b) b.innerHTML = _scBodyHtml(); _scRefresh(); }
function _scToggleRow(id, on) { if (on) _sc.off.delete(id); else _sc.off.add(id); _scRefresh(); }
function _scSetDefault(on) {
  if (on && typeof hasFeature === 'function' && !hasFeature('tests.specDefault')) {
    const cb = document.getElementById('sc-make-default'); if (cb) cb.checked = false;
    if (typeof proUpsell === 'function') proUpsell('tests.specDefault');
    return;
  }
  _sc.makeDefault = !!on && _scCanDefault(); _scRefresh();
}

function _scRefresh() {
  if (!_sc || !document.getElementById('sc-rows')) return;
  _scUnconfirm();   // anything changed since the confirmation: confirm again
  const st = _scState();
  const verdict = (b, a) => b === a ? `<span class="sc-v sc-v-${a}">${_SC_V[a]}</span>` : `<span class="sc-v sc-v-${b}">${_SC_V[b]}</span> → <span class="sc-v sc-v-${a}">${_SC_V[a]}</span>`;
  // While typing only the verdicts move (Jun, 22 Oct: "keep the table steady and only refresh the content"): the
  // same rows are updated in place; a new parameter draws them afresh. Fixed columns (CSS) keep the widths still.
  const tb = document.getElementById('sc-rows');
  const trs = tb.rows ? [...tb.rows] : null;
  const same = !!trs && trs.length === st.rows.length && trs.every((tr, i) => tr.dataset.id === st.rows[i].t.id);
  if (same) {
    st.rows.forEach((r, i) => {
      const tr = trs[i], cls = r.on ? '' : 'sc-off', v = verdict(r.before, r.on ? r.after : r.before);
      if (tr.className !== cls) tr.className = cls;
      const cb = tr.cells[0] && tr.cells[0].querySelector('input'); if (cb && cb.checked !== r.on) cb.checked = r.on;
      const vc = tr.cells[5]; if (vc && vc.dataset.v !== v) { vc.innerHTML = v; vc.dataset.v = v; }
    });
  } else tb.innerHTML = st.rows.map(r => `<tr data-id="${esc(r.t.id)}" class="${r.on ? '' : 'sc-off'}">
      <td><input type="checkbox" ${r.on ? 'checked' : ''} onchange="_scToggleRow('${escJsAttr(r.t.id)}', this.checked)" aria-label="${flMsg('ui.spc.aria_change_report', null, "Change this report")}" /></td>
      <td><span class="fl-val" translate="no">${esc(r.t.uid || '')}</span>${r.approved ? ' <span class="sc-tag" data-tip="' + flMsg('ui.spc.approved_tip', null, "Changing it drops the approval; it is sent back to review with your reason") + '">' + flMsg('ui.bstk.qc_approved', null, "approved") + '</span>' : ''}</td>
      <td class="fl-val">${esc(r.value || '—')}</td>
      <td class="fl-val">${esc(r.spec)}</td>
      <td class="sc-src">${esc(r.source)}</td>
      <td data-v="${esc(verdict(r.before, r.on ? r.after : r.before))}">${verdict(r.before, r.on ? r.after : r.before)}</td></tr>`).join('');
  const nw = document.getElementById('sc-new');
  if (nw && nw.classList && st.crit) nw.classList.remove('sc-bad');   // red only after a refusal, gone once it reads
  const rw = document.getElementById('sc-reason');
  if (rw && rw.classList && st.reason) rw.classList.remove('sc-bad');
  const flipTxt = Object.entries(st.flips).map(([k, n]) => flMsg('ui.spc.flip_item', { n, verdict: k }, `${n} ${k}`)).join(', ');
  const back = st.on.filter(r => r.approved).length;
  document.getElementById('sc-summary').innerHTML = st.error && st.raw && !st.crit
    ? `<span class="sc-err">${esc(st.error)}</span>`
    : `${st.rows.length === 1 ? flMsg('ui.spc.summary_one', { on: st.on.length, total: st.rows.length }, `<strong>${st.on.length}</strong> of ${st.rows.length} report change`) : flMsg('ui.spc.summary_many', { on: st.on.length, total: st.rows.length }, `<strong>${st.on.length}</strong> of ${st.rows.length} reports change`)}${st.crit ? (flipTxt ? flMsg('ui.spc.summary_flips', { flips: esc(flipTxt) }, `: ${flipTxt}.`) : flMsg('ui.spc.no_verdict_changes_colon', null, ": no verdict changes.")) : ''}.`
      + (back ? ` <span class="sc-warn">${flMsg('ui.spc.approved_back', { n: back }, `${back} approved report${back === 1 ? '' : 's'} lose${back === 1 ? 's' : ''} approval and go${back === 1 ? 'es' : ''} back to review.`)}</span>` : '')
      + (st.pinned.length ? ` <span class="sc-note">${flMsg('ui.spc.other_keeps', { n: st.pinned.length }, `${st.pinned.length} other report${st.pinned.length === 1 ? ' keeps' : 's keep'} the old spec.`)}</span>` : '');
  const d = document.getElementById('sc-default');
  if (d) {
    const pro = typeof hasFeature !== 'function' || hasFeature('tests.specDefault');
    if (!st.target || !_scCanDefault()) { d.innerHTML = ''; }
    else {
      const name = st.target.kind === 'panel' ? ((_trTemplateById(st.target.id) || {}).name || flMsg('ui.spc.the_panel', null, "the panel")) : ((_trMethodById(st.target.id) || {}).name || flMsg('ui.spc.the_method', null, "the method"));
      d.innerHTML = `<div class="sc-default"><input type="checkbox" id="sc-make-default" ${_sc.makeDefault ? 'checked' : ''} onchange="_scSetDefault(this.checked)" />
        <label for="sc-make-default">${flMsg('ui.spc.default_cb_pre', null, "Also make this the default for new reports (")}${st.target.kind === 'panel' ? flMsg('ui.col.panel', null, "Panel") : flMsg('ui.col.method', null, "Method")} <strong>${esc(name)}</strong>${flMsg('ui.spc.default_cb_suf', null, ")")}${pro ? '' : ' <span class="asm-designer-pro-badge" style="font-size:10px;font-weight:700;padding:0 5px;border-radius:999px">Pro</span>'}</label></div>`;
    }
  }
}

// Re-draw the page in place (same view, same params: no back-stack entry).
const _scRefreshView = () => { try { if (typeof navigate === 'function' && typeof currentView !== 'undefined') navigate(currentView, _currentParams, true); } catch (_) {} };
// Confirmation (Jun, 22 Oct: "make sure confirmation check is in place"): the first click on Change spec says what
// will happen and turns the button into "Yes, change N reports"; the second applies. The confirmation is for that
// exact change: editing the spec, the reason, a tick or the default option asks again.
const _scSig = (st) => JSON.stringify([_sc.key, st.raw, st.reason, st.on.map(r => r.t.id), !!(_sc.makeDefault && st.target && _scCanDefault())]);
const _scBtn = () => (typeof document !== 'undefined' ? document.querySelector('#modal-backdrop .modal-footer .btn-primary') : null);
function _scUnconfirm() {
  if (!_sc || !_sc.confirmed) return;
  _sc.confirmed = null;
  const box = document.getElementById('sc-confirm'); if (box) { box.hidden = true; box.innerHTML = ''; }
  const b = _scBtn(); if (b) b.textContent = flMsg('ui.spc.title', null, "Change spec");
}
function _scConfirmHtml(st) {
  const n = st.on.length, label = esc(st.p.label);
  const flips = Object.entries(st.flips).map(([k, c]) => flMsg('ui.spc.flip_item', { n: c, verdict: esc(k) }, `${c} ${esc(k)}`)).join(', ');
  const back = st.on.filter(r => r.approved).length;
  const tName = st.target ? esc(st.target.kind === 'panel' ? ((_trTemplateById(st.target.id) || {}).name || 'the panel') : ((_trMethodById(st.target.id) || {}).name || 'the method')) : '';
  return `<strong>${flMsg('ui.spc.confirm_title', { label, raw: esc(st.raw), n }, `Change the ${label} spec to ${esc(st.raw)} on ${n} report${n === 1 ? '' : 's'}?`)}</strong>
    <ul>
      <li>${flips ? flMsg('ui.spc.verdicts', { flips }, `Verdicts: ${flips}.`) : flMsg('ui.spc.no_verdict_changes', null, "No verdict changes.")}</li>
      ${_sc.makeDefault && st.target && _scCanDefault() ? `<li>${flMsg('ui.spc.confirm_default', { kind: st.target.kind === 'panel' ? flMsg('ui.col.panel', null, "Panel") : flMsg('ui.col.method', null, "Method"), name: esc(tName), n: st.pinned.length }, `${st.target.kind === 'panel' ? 'Panel' : 'Method'} <strong>${tName}</strong> takes it as the default; ${st.pinned.length} other report${st.pinned.length === 1 ? ' keeps' : 's keep'} the old spec.`)}</li>` : ''}
      ${back ? `<li>${flMsg('ui.spc.approved_back', { n: back }, `${back} approved report${back === 1 ? '' : 's'} lose${back === 1 ? 's' : ''} approval and go${back === 1 ? 'es' : ''} back to review.`)}</li>` : ''}
      <li>${flMsg('ui.spc.confirm_history', null, "Each report’s history records it with your reason; Undo is offered right after.")}</li>
    </ul>`;
}
const _scWithSpec = (m, crit, raw) => { const c = { ...m, acceptanceCriteria: crit, specRaw: raw }; delete c.specFrozen; return c; };

function _scShake(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (el.focus) el.focus();
  if (!el.classList) return;
  el.classList.add('sc-bad');
  el.classList.remove('fl-shake'); void el.offsetWidth;   // restart the animation on a second refusal
  el.classList.add('fl-shake');
  setTimeout(() => el.classList.remove('fl-shake'), 450);
}
function _scApply() {
  if (!_sc) return true;
  const st = _scState();
  if (st.error) {
    toast(st.error);
    // Point at the field that was refused (Jun, 22 Oct): the spec, else the reason.
    if (!st.raw || !st.crit) _scShake('sc-new'); else if (!st.reason) _scShake('sc-reason');
    return false;
  }
  // Team: changing a report's spec writes the report, which needs result.enter on the server; a QA reviewer holds
  // result.approve only (Team check, 22 Oct). Say so here instead of a success that the save then refuses.
  const caps = typeof window !== 'undefined' && Array.isArray(window.flMyCaps) ? window.flMyCaps : null;
  if (caps && !caps.includes('result.enter') && !_scServer()) {
    const g = typeof window !== 'undefined' && window.FL_ROLE_GATE;
    (typeof flRefuse === 'function' ? flRefuse : toast)(g && typeof g.message === 'function' ? g.message(caps, 'result.enter') : flMsg('ui.test.role_cant_change', null, "Your role can’t change test reports."));
    return false;
  }
  const sig = _scSig(st);
  if (_sc.confirmed !== sig) {
    _sc.confirmed = sig;
    const box = document.getElementById('sc-confirm'); if (box) { box.innerHTML = _scConfirmHtml(st); box.hidden = false; }
    const b = _scBtn(); if (b) b.textContent = flMsg('ui.spc.yes_change', { n: st.on.length }, `Yes, change ${st.on.length} report${st.on.length === 1 ? '' : 's'}`);
    return false;   // the dialog stays open on the confirmation
  }
  const srv = _scServer();
  if (srv) {
    const busy = toast(flMsg('ui.spc.changing', { label: st.p.label, n: st.on.length }, `Changing the ${st.p.label} spec on ${st.on.length} report${st.on.length === 1 ? '' : 's'}…`));
    _scApplyServer(srv, st, _sc.key, !!(_sc.makeDefault && _scCanDefault()), busy);
    _sc = null;
    return true;
  }
  const label = st.p.label;
  const undo = { reports: [], panel: null, method: null };
  const resend = [], refused = [];
  let saved = 0;
  st.on.forEach(r => {
    const t = (db.testResults || []).find(x => x.id === r.t.id); if (!t) return;
    undo.reports.push([t.id, JSON.parse(JSON.stringify(t.measurements || []))]);
    const ms = (t.measurements || []).map(m => (_scKeyOf(m) === _sc.key ? _scWithSpec(m, st.crit, st.raw) : m));
    updateTestResult(t.id, { measurements: ms }, { reason: flMsg('ui.spc.audit_reason', { label, old: r.spec, raw: st.raw, reason: st.reason }, `Spec for ${label}: ${r.spec} → ${st.raw}. ${st.reason}`) });
    // Count only what really changed (a gate can refuse the save without throwing): the record now holds the spec.
    const now = (db.testResults || []).find(x => x.id === r.t.id);
    const landed = !!now && (now.measurements || []).some(m => _scKeyOf(m) === _sc.key && m.specRaw === st.raw);
    if (!landed) { undo.reports.pop(); refused.push(r.t.uid || r.t.id); return; }
    saved++;
    if (r.approved) resend.push(t.id);
  });
  if (!saved) {
    toast(`${refused.length === 1 ? flMsg('ui.spc.nothing_changed_one', null, "Nothing changed: the report wasn’t saved") : flMsg('ui.spc.nothing_changed_many', null, "Nothing changed: the reports weren’t saved")} (${refused.slice(0, 3).join(', ')}${refused.length > 3 ? flMsg('ui.test.and_more', null, " and more") : ''}). ${flMsg('ui.spc.check_edit', null, "Check you can edit test reports here.")}`);
    _sc.confirmed = null;
    return false;
  }
  const defaulted = !!(st.target && _sc.makeDefault && _scCanDefault() && !refused.length && (typeof hasFeature !== 'function' || hasFeature('tests.specDefault')));
  if (defaulted) _scApplyDefault(st, _sc.key, undo);
  const n = saved;
  if (refused.length) toast(`${flMsg('ui.spc.refused_saved', { n: refused.length }, `${refused.length} report${refused.length === 1 ? ' wasn’t' : 's weren’t'} saved`)} (${refused.slice(0, 3).join(', ')}${refused.length > 3 ? flMsg('ui.test.and_more', null, " and more") : ''}), ${flMsg('ui.spc.keeps_old_pre', null, "so it keeps the old spec")}${st.target && _sc.makeDefault ? flMsg('ui.spc.default_unchanged', null, "; the default wasn’t changed") : ''}.`);
  const el = toast(`${flMsg('ui.spc.changed_ok', { label, n }, `✓ Changed the ${label} spec on ${n} report${n === 1 ? '' : 's'}`)}${defaulted ? flMsg('ui.spc.made_default', { n: st.pinned.length }, ` and made it the default (${st.pinned.length} other report${st.pinned.length === 1 ? ' keeps' : 's keep'} the old one)`) : ''}.`, 'success', { duration: 15000 });
  // No Undo once a report goes back to review: its dropped approval can't come back (Team, 22 Oct).
  if (el && typeof document !== 'undefined' && !resend.length) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'toast-action'; btn.textContent = flMsg('ui.test.undo', null, "Undo");
    btn.addEventListener('click', (ev) => { ev.stopPropagation(); const x = el.querySelector('.toast-close'); if (x) x.click(); _scUndo(undo, resend.length); });
    el.appendChild(btn);
  }
  if (resend.length) _scSendBack(resend, flMsg('ui.spc.sendback_note', { label, raw: st.raw, reason: st.reason }, `Spec for ${label} changed to ${st.raw}: ${st.reason}`));
  _sc = null;
  _scRefreshView();
  return true;
}
// The panel or method takes the new spec, after every other borrower is pinned to the old one (Pro).
function _scApplyDefault(st, key, undo) {
  const label = st.p.label;
  // Every other borrower keeps the old spec first, so only the picked reports (and new ones) move.
  st.pinned.forEach(t => {
    const tt = (db.testResults || []).find(x => x.id === t.id); if (!tt) return;
    undo.reports.push([tt.id, JSON.parse(JSON.stringify(tt.measurements || []))]);
    const ms = (tt.measurements || []).map(m => {
      if (_scKeyOf(m) !== key) return m;
      const res = _resolveSpec(m, tt.templateId);
      if (!res.spec || (st.target.kind === 'panel' ? res.source !== 'template' : res.source !== 'parameter')) return m;
      return { ...m, acceptanceCriteria: res.spec, specRaw: _scSpecText(m, res, st.p.type) };
    });
    updateTestResult(tt.id, { measurements: ms }, { reason: flMsg('ui.spc.audit_kept', { label, kind: st.target.kind === 'panel' ? flMsg('ui.col.panel', null, "Panel") : flMsg('ui.col.method', null, "Method"), reason: st.reason }, `Kept the ${label} spec before the ${st.target.kind} default changed. ${st.reason}`) });
  });
  if (st.target.kind === 'panel') {
    const tp = (db.templates || []).find(x => x.id === st.target.id);
    if (tp) {
      undo.panel = [tp.id, JSON.parse(JSON.stringify(tp.parameters || []))];
      const pid = st.p.parameterId, nm = st.p.label.trim();
      updateTemplate(tp.id, { parameters: (tp.parameters || []).map(row => ((pid && row.parameterId === pid) || (!pid && ((row.parameter || row.name) || '').trim() === nm)) ? { ...row, acceptanceCriteria: st.crit, specRaw: st.raw } : row) });
    }
  } else {
    const mt = (db.parameters || []).find(x => x.id === st.target.id);
    if (mt) { undo.method = [mt.id, { acceptanceCriteria: mt.acceptanceCriteria || null, specRaw: mt.specRaw || '' }]; updateParameter(mt.id, { acceptanceCriteria: st.crit, specRaw: st.raw }); }
  }
}
function _scUndo(undo, nResent) {
  undo.reports.forEach(([id, ms]) => { try { updateTestResult(id, { measurements: ms }, { reason: flMsg('ui.spc.audit_undone', null, "Spec change undone") }); } catch (_) {} });
  if (undo.panel) try { updateTemplate(undo.panel[0], { parameters: undo.panel[1] }); } catch (_) {}
  if (undo.method) try { updateParameter(undo.method[0], undo.method[1]); } catch (_) {}
  toast(`${flMsg('ui.spc.undone', { n: undo.reports.length }, `Spec change undone on ${undo.reports.length} report${undo.reports.length === 1 ? '' : 's'}.`)}${nResent ? flMsg('ui.spc.approvals_not_restored', null, " Approvals that were dropped aren’t restored: those reports stay in review.") : ''}`);
  _scRefreshView();
}

// Team with 0178: one server step per report (spec, approval dropped and sent back by the changer, audit);
// __pro.changeSpec applies the answer to the device's record. A 'changed' answer is retried once, after the queue.
const _SC_ERR = {
  get 'not-allowed'() { return flMsg('api.spec_change.not_allowed', null, "your role can’t"); }, get changed() { return flMsg('api.spec_change.changed', null, "changed elsewhere"); }, get 'not-found'() { return flMsg('api.spec_change.not_found', null, "not found"); }, get 'not-team'() { return flMsg('api.spec_change.not_team', null, "not a Team workspace"); },
  get 'not-signed-in'() { return flMsg('api.spec_change.not_signed_in', null, "signed out"); }, get 'note-needed'() { return flMsg('api.spec_change.note_needed', null, "reason needed"); }, get 'bad-spec'() { return flMsg('api.spec_change.bad_spec', null, "spec not readable"); }, get 'no-measurement'() { return flMsg('api.spec_change.no_measurement', null, "no such parameter"); }, get offline() { return flMsg('api.spec_change.offline', null, "offline"); },
  get missing() { return flMsg('api.spec_change.missing', null, "server step not installed"); },
  get ambiguous() { return flMsg('api.spec_change.ambiguous', null, "same id in another workspace"); },
};
async function _scQueueIdle(pro) {
  for (let i = 0; i < 60; i++) {   // up to ~30 s for this device's own edits to reach the server
    let q = 0; try { q = (pro.syncStatus() || {}).queueDepth || 0; } catch (_) { q = 0; }
    if (!q) return;
    await new Promise(r => setTimeout(r, 500));
  }
}
async function _scChangeOne(pro, id, key, spec, specRaw, reason) {
  let res = null;
  for (let k = 0; k < 2; k++) {
    const rec = (db.testResults || []).find(x => x.id === id);
    if (!rec) return { ok: false, error: 'not-found' };
    try { res = await pro.changeSpec({ id, seen: rec.updatedAt || null, key, spec, specRaw, reason }); } catch (_) { res = { ok: false, error: 'offline' }; }
    if (res && (res.ok || res.error !== 'changed')) break;
    await new Promise(r => setTimeout(r, 1500));
  }
  return res || { ok: false, error: 'offline' };
}
const _scList = (a) => `${a.slice(0, 3).join(', ')}${a.length > 3 ? flMsg('ui.test.and_more', null, " and more") : ''}`;
// A toast element closes through its own × (Team check, 22 Oct: the progress toast stayed beside the result).
function _scDismiss(el) {
  if (!el) return;
  try { const x = el.querySelector && el.querySelector('.toast-close'); if (x) x.click(); else if (el.remove) el.remove(); } catch (_) {}
}
async function _scApplyServer(pro, st, key, makeDefault, busy) {
  const label = st.p.label;
  await _scQueueIdle(pro);
  const done = [], refused = [];
  let back = 0;
  for (const r of st.on) {
    const res = await _scChangeOne(pro, r.t.id, key, st.crit, st.raw, st.reason);
    if (res.ok) {
      done.push(r); if (res.sentBack) back++;
    } else refused.push(`${r.t.uid || r.t.id} (${_SC_ERR[res.error] || res.error || flMsg('ui.spc.refused_word', null, "refused")})`);
  }
  _scDismiss(busy);
  if (!done.length) {
    toast(flMsg('ui.spc.nothing_changed_srv', { list: _scList(refused) }, `Nothing changed: ${_scList(refused)}.`), 'error', { duration: 15000 });
    _scRefreshView();
    return;
  }
  const undo = { reports: [], panel: null, method: null };
  const defaulted = !!(st.target && makeDefault && !refused.length && (typeof hasFeature !== 'function' || hasFeature('tests.specDefault')));
  if (defaulted) _scApplyDefault(st, key, undo);
  if (refused.length) toast(`${flMsg('ui.spc.refused_changed', { n: refused.length }, `${refused.length} report${refused.length === 1 ? ' wasn’t' : 's weren’t'} changed`)}: ${_scList(refused)}${defaulted || !makeDefault ? '' : flMsg('ui.spc.default_unchanged', null, "; the default wasn’t changed")}.`, 'error', { duration: 15000 });
  const n = done.length;
  const el = toast(`${flMsg('ui.spc.changed_ok', { label, n }, `✓ Changed the ${label} spec on ${n} report${n === 1 ? '' : 's'}`)}${defaulted ? flMsg('ui.spc.made_default', { n: st.pinned.length }, ` and made it the default (${st.pinned.length} other report${st.pinned.length === 1 ? ' keeps' : 's keep'} the old one)`) : ''}.${back ? flMsg('ui.spc.sent_back', { n: back }, ` ${back} sent back for review, with your reason.`) : ''}`, 'success', { duration: 15000 });
  // Team: no Undo once a report went back to review (a dropped approval can't come back). Undo pins each report's
  // old spec as its own, so a report that had none (or several) can't be undone this way.
  const olds = done.map(r => {
    const keys = new Set(r.res.map(x => JSON.stringify(x.spec || null)));
    return keys.size === 1 && r.res[0] && r.res[0].spec && r.spec ? { id: r.t.id, spec: r.res[0].spec, raw: r.spec } : null;
  });
  if (el && typeof document !== 'undefined' && !back && olds.every(Boolean)) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'toast-action'; btn.textContent = flMsg('ui.test.undo', null, "Undo");
    btn.addEventListener('click', (ev) => { ev.stopPropagation(); const x = el.querySelector('.toast-close'); if (x) x.click(); _scUndoServer(pro, key, olds, undo); });
    el.appendChild(btn);
  }
  _scRefreshView();
}
async function _scUndoServer(pro, key, olds, undo) {
  if (undo.panel) try { updateTemplate(undo.panel[0], { parameters: undo.panel[1] }); } catch (_) {}
  if (undo.method) try { updateParameter(undo.method[0], undo.method[1]); } catch (_) {}
  undo.reports.forEach(([id, ms]) => { try { updateTestResult(id, { measurements: ms }, { reason: flMsg('ui.spc.audit_undone', null, "Spec change undone") }); } catch (_) {} });
  let ok = 0; const bad = [];
  for (const o of olds) {
    const res = await _scChangeOne(pro, o.id, key, o.spec, o.raw, flMsg('ui.spc.audit_undone', null, "Spec change undone"));
    if (res.ok) ok++; else bad.push(((db.testResults || []).find(x => x.id === o.id) || {}).uid || o.id);
  }
  toast(`${flMsg('ui.spc.undone', { n: ok }, `Spec change undone on ${ok} report${ok === 1 ? '' : 's'}.`)}${bad.length ? flMsg('ui.spc.not_undone', { list: _scList(bad) }, ` Not undone: ${_scList(bad)}.`) : ''}`, bad.length ? 'error' : 'success');
  _scRefreshView();
}

// Team (Jun SP-3): an approved report the tool changed lost its approval on the server (any content change drops
// it); send it back to review with the reason, once the change has synced (fl_review compares the version seen).
async function _scSendBack(ids, note) {
  const pro = typeof window !== 'undefined' && window.__pro;
  if (!pro || typeof pro.review !== 'function') return;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 60; i++) {   // up to ~30 s for the edits to reach the server
    let q = 0; try { q = (pro.syncStatus() || {}).queueDepth || 0; } catch (_) { q = 0; }
    if (!q) break;
    await sleep(500);
  }
  let sent = 0; const failed = [];
  for (const id of ids) {
    let r = null;
    for (let k = 0; k < 3; k++) {
      const rec = (db.testResults || []).find(x => x.id === id);
      if (!rec) break;
      try { r = await pro.review('testResult', id, 'send', rec.updatedAt || null, note); } catch (_) { r = { ok: false, error: 'offline' }; }
      if (r && (r.ok || r.error !== 'changed')) break;
      await sleep(1500);
    }
    if (r && r.ok) sent++; else failed.push(((db.testResults || []).find(x => x.id === id) || {}).uid || id);
  }
  if (sent) toast(flMsg('ui.spc.sent_back_approved', { n: sent }, `${sent} previously approved report${sent === 1 ? '' : 's'} sent back for review, with your reason.`));
  if (failed.length) toast(flMsg('ui.spc.couldnt_send', { n: failed.length, list: `${failed.slice(0, 3).join(', ')}${failed.length > 3 ? '…' : ''}`, them: failed.length === 1 ? flMsg('ui.spc.it', null, "it") : flMsg('ui.spc.them', null, "them"), cta: flMsg('ui.rv.send_for_review', null, "Send for review") }, `Couldn’t send ${failed.length} back for review (${failed.slice(0, 3).join(', ')}${failed.length > 3 ? '…' : ''}). Open ${failed.length === 1 ? 'it' : 'them'} and use Send for review.`));
}

// Entry-point options (the onclick calls openSpecChangeModal(...) itself, so the role gate sees the write).
function scForMethod(methodId) {
  const p = (db.parameters || []).find(x => x.id === methodId);
  return { reportIds: scReportIdsOfMethod(methodId), paramKey: 'id:' + methodId, origin: 'method', name: p ? p.name : '' };
}
function scForFormula(formId) { return { reportIds: scReportIdsOfFormula(formId), origin: 'formula' }; }
function scForBatch(batchId) { return { reportIds: scReportIdsOfBatch(batchId), origin: 'batch' }; }
function scForProject(projectId) { return { reportIds: scReportIdsOfProject(projectId), origin: 'project' }; }
// Analyze (Pro): the reports in scope there, the parameter on screen picked.
function scForAnalyze(reportIds, paramName) { return { reportIds, paramName: paramName || '', origin: 'analyze', feature: 'tests.specAnalyze' }; }

// The editors' heads-up (design §3; Jun, 22 Oct "do 1"): a spec on a panel or a test method is read LIVE by every
// report that borrows it, so editing it there moves all of them. One line, only when there are such reports.
function scBorrowerCount(kind, id) {
  if (!id || typeof _resolveSpec !== 'function') return 0;
  return (db.testResults || []).filter(t => _scReadable(t) && (t.measurements || []).some(m => {
    const r = _resolveSpec(m, t.templateId);
    return kind === 'panel' ? (r.source === 'template' && t.templateId === id) : (r.source === 'parameter' && m.parameterId === id);
  })).length;
}
function scBorrowerNoteHtml(kind, id) {
  const n = scBorrowerCount(kind, id);
  if (!n) return '';
  return `<div class="sc-borrow-note">${flMsg('ui.spc.borrow_pre', { n }, `Spec changes here move <strong>${n}</strong> report${n === 1 ? '' : 's'}`)} ${kind === 'panel' ? flMsg('ui.spc.borrow_panel', null, "made from this panel") : flMsg('ui.spc.borrow_method', null, "that use this method’s spec")}${flMsg('ui.spc.borrow_tail', { cta: flMsg('ui.test.change_spec', null, "Change spec…"), page: flMsg('ui.page.test_reports', null, "Test Reports") }, ". To change only some, use <strong>Change spec…</strong> on Test Reports.")}</div>`;
}
