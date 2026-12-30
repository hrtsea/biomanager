var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// REPORT ENGINE — generic, per-entity "report spec" → styled HTML → print/PDF.
//
// Adapter pattern (like the viz engine / list-shell): each entity type
// registers a spec with gather(record) + sections(facts, detail). Everything
// else — the detail-level modal, the styled HTML renderer, and print-to-PDF —
// is SHARED, so adding a new report type (formulation, batch, …) is just one
// spec, not a rebuild.
//
// DESIGN RULE: facts are DETERMINISTIC (assembled from db, verifiable). A later
// AI-narrative layer only writes prose around these facts — it never invents a
// number. Section HTML is built here; the (future) narrative slots into an
// "executive summary" block the spec marks as ai:true.
// ============================================================

const REPORT_SPECS = {};   // entityType -> { title, icon, find, name, gather, sections }
function registerReportSpec(entityType, spec) { REPORT_SPECS[entityType] = spec; }

const REPORT_DETAILS = [
  { key: 'low',    label: flMsg('ui.rpt.detail_exec', null, "Executive"),    hint: flMsg('ui.rpt.detail_exec_hint', null, "One page: summary and key numbers") },
  { key: 'medium', label: flMsg('ui.rpt.detail_std', null, "Standard"),     hint: flMsg('ui.rpt.detail_std_hint', null, "Summary, per-item detail, open items") },
  { key: 'high',   label: flMsg('ui.rpt.detail_full', null, "Full dossier"),  hint: flMsg('ui.rpt.detail_full_hint', null, "All tables, results and lineage") },
];

// ---- small formatting helpers (report-local; no app CSS in the print window) ----
function _rEsc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
// Preview UI copy follows the active app locale (ticket 05). The exported/print
// document body below stays untouched; only the preview chrome calls this.
function _rptT(key, fallback, vars) {
  let text = fallback;
  try {
    const rt = (typeof globalThis !== 'undefined' && globalThis.FL_I18N) ? globalThis.FL_I18N : null;
    if (rt && typeof rt.t === 'function') {
      const out = rt.t(key, { defaultValue: fallback });
      if (typeof out === 'string' && out) text = out;
    }
  } catch (_) {}
  if (vars && typeof text === 'string') {
    text = text.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (m, name) => (
      Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m));
  }
  return text;
}
// Paper: app locale first (US/CA/MX -> Letter, other regions -> A4), then an
// explicit site config (reportPaper / paper / paperSize), then browser language.
function _rptUsPaper() {
  let locale = '';
  try {
    const rt = (typeof globalThis !== 'undefined' && globalThis.FL_I18N) ? globalThis.FL_I18N : null;
    if (rt && typeof rt.getLocale === 'function') locale = String(rt.getLocale() || '');
  } catch (_) {}
  if (locale) {
    const region = /[-_]([A-Za-z]{2})(?:$|[-_])/.exec(locale);
    if (region) return /^(US|CA|MX)$/i.test(region[1]);
  }
  try {
    const cfg = (typeof globalThis !== 'undefined' && globalThis.FL_CONFIG) ? globalThis.FL_CONFIG : null;
    const site = (cfg && cfg.site) || {};
    const raw = site.reportPaper || site.paper || site.paperSize || (cfg && cfg.reportPaper);
    const paper = String(raw || '').trim().toLowerCase();
    if (paper === 'letter' || paper === 'us' || paper === 'us-letter') return true;
    if (paper === 'a4' || paper === 'iso' || paper === 'iso-a4') return false;
  } catch (_) {}
  return /^en-US|^en-CA|^es-MX/i.test((typeof navigator !== 'undefined' && navigator.language) || 'en-US');
}
// Money: always two decimals ("$5.10", not "$5.1").
function _rMoney(n) { return (n == null || !isFinite(n)) ? '—' : Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
// A cost in the viewer's display currency, the one computeFormulationCost works in ("€4.41", "$5.10"; it printed "$" for
// every currency). Falls back to _rMoney with "$" where cost.js isn't loaded.
function _rCost(n) {
  if (n == null || !isFinite(n)) return '—';
  if (typeof formatMoney === 'function') { try { return formatMoney(n, (typeof getDisplayCurrency === 'function' && getDisplayCurrency()) || 'USD'); } catch (_) {} }
  return '$' + _rMoney(n);
}
// Costs stay inside the company: a report written for a client or a regulator leaves out every cost, price and stock
// value (30 Nov, Jun: "leave costs out for Client and Regulatory"). Set per generated report (reportGenerate); read by
// the specs' gather and AI context, which run inside it or for its AI text right after.
let _rHideCost = false;
// The recipe stays inside too: a client or regulatory report prints no composition (30 Nov, Jun: "Yes, leave it out",
// after a client Formula report printed every ingredient and its wt%). The CoA never prints one.
let _rHideRecipe = false;
const _R_NO_COST_AUDIENCES = new Set(['client', 'regulatory']);
// A formula's cost per kg, or null when it is not to be printed.
function _rPerKg(fm) { return (_rHideCost || typeof computeFormulationCost !== 'function') ? null : (computeFormulationCost(fm) || {}).perKg; }
function _rNum(n, d) { return (n == null || !isFinite(n)) ? '—' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d == null ? 2 : d }); }
// Composition amounts can be tiny — a 0.00049 kg trace on a 1 kg batch — where
// _rNum's 2-digit cap would print "0". Use the print sheets' sig-fig formatter
// (_fmpNum) so small amounts survive, falling back to a higher-precision _rNum
// if it isn't loaded. Numeric-coerced first: _fmpNum expects a real number.
function _rAmt(n) { const v = (n == null || n === '') ? null : Number(n); return (typeof _fmpNum === 'function') ? _fmpNum(v) : _rNum(v, 4); }
// A moment (ISO, UTC) as this person's local day: an evening draw read "2026-11-22" on the 21st (replacement-lot sim).
function _rDay(v) { if (!v) return '—'; const d = (typeof flLocalDay === 'function') ? flLocalDay(v) : ''; return d || _rDate(v); }
// A stored time is the local day it happened on (28 Nov: a release at 20:30 PST printed as the next day). A plain
// YYYY-MM-DD is already a day and stays as written.
function _rDate(v) {
  if (!v) return '—';
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}T/.test(s) && typeof flLocalDay === 'function') { const d = flLocalDay(s); if (d) return d; }
  return s.length >= 10 ? s.slice(0, 10) : s;
}
function _rKpi(label, value) { return `<div class="kpi"><div class="kv">${_rEsc(value)}</div><div class="kl">${_rEsc(label)}</div></div>`; }
// "1 batch", "2 batches" (reports read "1 batch(es)").
// The customer a shipment went to: its client record's name now, else the name typed with it.
function _rShipClient(e) {
  const cl = e && e.clientId && typeof clientById === 'function' ? clientById(e.clientId) : null;
  return (cl && cl.name) || (e && e.customer) || '';
}
function _rPl(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
// The facts list: an unset value is left out (it printed "Expiry —"); more than five run in two columns.
function _rFacts(fx) {
  const rows = (fx || []).filter(r => r && r[1] != null && r[1] !== '' && r[1] !== '—');
  return rows.length ? `<dl class="facts${rows.length > 5 ? ' facts-2' : ''}">${rows.map(r => `<dt>${_rEsc(r[0])}</dt><dd>${_rEsc(r[1])}</dd>`).join('')}</dl>` : '';
}
function _rSpec(raw) {
  const t = String(raw == null ? '' : raw).trim();
  if (!t) return '';
  return t.replace(/^>=\s*/, '≥ ').replace(/^<=\s*/, '≤ ').replace(/^>\s*(?=\d|-)/, '> ').replace(/^<\s*(?=\d|-)/, '< ')
    .replace(/^(-?\d[\d.,]*)\s*(?:\.\.|\s-\s|–)\s*(-?\d[\d.,]*)$/, '$1–$2');
}
function _rTable(headers, rows) {
  if (!rows.length) return '<p class="muted">' + flMsg('ui.common.none', null, "None") + '.</p>';
  // A column empty on every row is left out (Role, Name, Min reps printed a column of dashes).
  const _blank = v => v == null || v === '' || v === '—';
  const _kept = headers.filter(h => rows.some(r => !_blank(r[h.i])));
  if (_kept.length && _kept.length < headers.length) headers = _kept;
  return `<table><thead><tr>${headers.map(h => `<th${/^\d/.test(String(rows[0][h.i] ?? '')) && h.num ? ' class="num"' : (h.num ? ' class="num"' : '')}>${_rEsc(h.t)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${headers.map(h => `<td${h.num ? ' class="num"' : h.nw ? ' class="rpt-nw"' : ''}>${h.html ? (r[h.i] == null ? '—' : r[h.i]) : _rEsc(r[h.i] == null ? '—' : r[h.i])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

// ---- the "Generate report" modal --------------------------------------------
let _reportOpts = { detail: 'medium', audience: 'internal' };

// The AI executive summary is a Pro capability (ai.analysis — "AI woven into a
// workflow"). The deterministic report stays free (the hook).
function _reportAiAllowed() { return (typeof hasFeature !== 'function') || hasFeature('ai.analysis'); }

const _REPORT_AUDIENCES = [
  ['internal',   flMsg('ui.rpt.aud_internal', null, "Internal / technical")],
  ['management', flMsg('ui.rpt.aud_management', null, "Management")],
  ['client',     flMsg('ui.col.client', null, "Client")],
  ['regulatory', flMsg('ui.rpt.aud_regulatory', null, "Regulatory")],
];
// What each audience changes, said under the picker (30 Nov: "see if any updates are needed to differentiate 'written
// for'"; it changed only the AI's wording, and nothing said so). Mirrors _REPORT_AUDIENCE_TONE / _FOCUS.
const _REPORT_AUDIENCE_HINT = {
  internal:   (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.ui.object.8488c75b44", { defaultValue: "Candid and technical: risks and open questions named plainly." }) : ('Candid and technical: risks and open questions named plainly.')),
  management: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.ui.object.171afa3726", { defaultValue: "Status, cost, timeline and risk first; short, little jargon." }) : ('Status, cost, timeline and risk first; short, little jargon.')),
  client:     (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.ui.object.6cfe76b00d", { defaultValue: "Polished, no internal jargon or speculation." }) : ('Polished, no internal jargon or speculation.')),
  regulatory: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.ui.object.fafc6ff360", { defaultValue: "Formal and conservative: only what the data supports." }) : ('Formal and conservative: only what the data supports.')),
};
// What the audience changes, under the picker: the report itself (a client or regulatory report leaves costs out), and
// the AI's tone when AI writes (30 Nov).
function _reportAudienceHint(aud, ai) {
  const cost = _R_NO_COST_AUDIENCES.has(aud) ? flMsg('ui.rpt.aud_cost_out', null, "Costs, prices, stock values and the recipe are left out.")
    : (typeof flCostHidden === 'function' && flCostHidden()) ? flMsg('ui.rpt.aud_cost_hidden', null, "Costs, prices and stock values are left out.") : flMsg('ui.rpt.aud_cost_in', null, "Costs and the recipe are included.");
  return (ai ? (_REPORT_AUDIENCE_HINT[aud] || '') + ' ' : '') + cost;
}
function _reportAudienceSync() {
  const box = document.getElementById('rpt-ai'), sel = document.getElementById('rpt-audience'), hint = document.getElementById('rpt-aud-hint');
  if (hint && sel) hint.textContent = _reportAudienceHint(sel.value, !!(box && box.checked));
}

function _reportAiControls() {
  if (!_reportAiAllowed()) {
    return `<div style="margin-top:14px;font-size:11.5px;color:var(--text-muted);text-transform:none;letter-spacing:normal">✦ <a onclick="if(typeof proUpsell==='function')proUpsell('ai.analysis')" style="color:var(--primary);cursor:pointer;text-decoration:underline">${flMsg('ui.rpt.ai_pro_link', null, "AI report analysis")}</a> ${flMsg('ui.rpt.ai_pro_suf', null, "is a Pro feature.")}</div>`;
  }
  if (!(typeof getGeminiKey === 'function' && getGeminiKey())) {
    return `<div style="margin-top:14px;font-size:11.5px;color:var(--text-muted);text-transform:none;letter-spacing:normal">✦ ${flMsg('ui.rpt.add_ai_key', null, "Add an AI key in the AI assistant to include an AI summary.")}</div>`;
  }
  return `
    <!-- At the dialog's left edge, with the "Level of detail" boxes and the "Written for" section (30 Nov: once "Written
         for" became its own section, an indent to the radios' column read as misaligned). -->
    <label class="fl-check-label" data-tip="${flMsg('ui.rpt.tip_figures_pre', null, "Every figure is computed by ")}TTLab${flMsg('ui.rpt.tip_figures_suf', null, " and stays exact; the AI only writes the words, for the audience below. Uses your AI key.")}" style="display:grid;grid-template-columns:16px 1fr;column-gap:9px;align-items:center;padding:0;margin-top:14px;cursor:pointer;font-size:12.5px;font-weight:400;color:var(--text);text-transform:none;letter-spacing:normal">
      <input type="checkbox" id="rpt-ai" ${_reportOpts.ai !== false ? 'checked' : ''} onchange="_reportAudienceSync()" style="width:15px;height:15px;margin:0;justify-self:start">
      <span><strong>${flMsg('ui.rpt.use_ai', null, "Use AI")}</strong>: ${flMsg('ui.rpt.use_ai_hint', null, "summary, verdict, risks and next steps")}</span>
    </label>`;
}
// The audience shapes the report itself, so it is offered with or without AI.
function _reportAudienceRow() {
  const aud = _reportOpts.audience || 'internal';
  const ai = _reportAiAllowed() && typeof getGeminiKey === 'function' && !!getGeminiKey() && _reportOpts.ai !== false;
  return `
    <!-- Its own section, set like "Level of detail" (30 Nov: indented under Use AI it sat out of line, and it now
         shapes the report itself, with or without AI). -->
    <div id="rpt-aud-row" style="margin-top:16px;text-transform:none;letter-spacing:normal">
      <label for="rpt-audience" style="display:block;font-size:12.5px;font-weight:600;color:var(--text);text-transform:none;letter-spacing:normal;margin-bottom:6px">${flMsg('ui.rpt.written_for', null, "Written for")}</label>
      <select id="rpt-audience" onchange="_reportAudienceSync()" style="width:auto;min-width:200px;height:32px;padding:0 8px;border:1px solid var(--border);border-radius:6px;font-size:13px;text-transform:none">
        ${_REPORT_AUDIENCES.map(a => `<option value="${a[0]}" ${a[0] === aud ? 'selected' : ''}>${a[1]}</option>`).join('')}
      </select>
      <div id="rpt-aud-hint" style="font-size:11.5px;color:var(--text-muted);margin-top:5px">${_rEsc(_reportAudienceHint(aud, ai))}</div>
    </div>`;
}

// Why this person can't print or save a record report (the workspace's member export level), or null.
// recs (optional): the report's record(s); a restricted project under the owner's switch refuses Print for someone who
// isn't the owner or a lab manager, while the preview opens (29 Nov).
// kind: the export kind the Print is judged as. A report by default; one record's print (a Certificate of Analysis) is
// 'single', which a member on "images and single-record prints" keeps (Jun, 4 Dec: Print greyed on a CoA).
function _reportPrintRefusal(recs, kind) {
  try {
    const lvl = (typeof flExportRefusal === 'function') ? flExportRefusal(kind || flMsg('ui.test.report_fallback', null, "report"), flMsg('ui.rpt.export_record_reports', null, "record reports")) : null;
    if (lvl) return lvl;
    const scope = (recs && recs.length && typeof flExportScope === 'function') ? flExportScope(recs) : [];
    if (scope.length && typeof flRestrictedExportOk === 'function' && !flRestrictedExportOk(scope))
      return flMsg('ui.rpt.print_limit_pre', null, "Printing or saving reports from ") + scope.map(p => p.name || flMsg('ui.rpt.restricted_project', null, "a restricted project")).join(', ') + flMsg('ui.rpt.print_limit_suf', null, " is limited to the owner and lab managers in this workspace.");
    return null;
  } catch (_) { return null; }
}
function _reportKind(t) { return (t && t.kind) || flMsg('ui.test.report_fallback', null, "report"); }
function _reportTakingRecs(t) { return t && t.rec ? [t.rec].concat(t.others || []) : []; }
// The record report open in the preview, for the log its Print / Save as PDF writes (the preview writes none).
let _reportFor = null;
const _REPORT_AUDIT_TYPE = { project: 'project', formulation: 'formulation', batch: 'batch', lot: 'lot', fgrecall: 'batch',
  doedesign: 'doeDesign', suprecall: 'supplier', testpanel: 'template', testmethod: 'parameter', equipment: 'equipment' };
// Print / Save as PDF takes the report out: logged here, filed under the record (its History) and, for a restricted
// project, behind its wall; the records it drew from other restricted projects too (a supplier recall's Nova batch).
function _reportLogTaking(t, name) {
  if (!t || typeof flExportAllowed !== 'function') return true;
  const kind = t.kind || flMsg('ui.test.report_fallback', null, "report");   // a CoA: 'single' (27u)
  if (!flExportAllowed(kind, flMsg('ui.rpt.kind_report', null, "a report"), { records: [t.rec], format: flMsg('ui.rpt.kind_pdf', null, "PDF report"), detail: flMsg('ui.rpt.audit_printed_pre', null, "Printed the ") + String(t.title || flMsg('ui.test.report_fallback', null, "report")).toLowerCase() + ' of ' + name,
    entity: t.type ? { type: t.type, id: t.rec.id } : null, noBand: true })) return false;
  if (t.others && t.others.length) flExportAllowed(kind, flMsg('ui.rpt.export_records_in_report', null, "records in a report"), { records: t.others, format: flMsg('ui.rpt.kind_pdf', null, "PDF report"), noBand: true });
  return true;
}
function openReportModal(entityType, entityId) {
  const spec = REPORT_SPECS[entityType];
  if (!spec) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.message.toast.d475f7cb20", { defaultValue: "No report available for this record." }) : ('No report available for this record.'))); return; }
  const rec = spec.find(entityId);
  _reportFor = rec ? { rec, type: _REPORT_AUDIT_TYPE[entityType] || null, title: spec.title || flMsg('ui.test.col_report', null, "Report") } : null;
  // EX1: the report's record (a project report: the project) decides the mark and the log.
  // RP1 (21 Nov): the preview opens at every member export level (previewOnly); the level is asked at Print / Save as PDF.
  if (typeof flExportAllowed === 'function' && !flExportAllowed(flMsg('ui.test.report_fallback', null, "report"), flMsg('ui.rpt.kind_report', null, "a report"), { records: rec ? [rec] : [], format: flMsg('ui.rpt.kind_pdf', null, "PDF report"), previewOnly: true })) return;   // what members can take out (0114)
  if (!rec) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.message.toast.66ac8a6669", { defaultValue: "Record not found." }) : ('Record not found.'))); return; }
  const name = spec.name ? spec.name(rec) : (rec.name || rec.uid || flMsg('ui.find.one_record', null, "record"));
  const detail = _reportOpts.detail || 'medium';
  const radios = REPORT_DETAILS.map(d => `
    <label class="rpt-opt${d.key === detail ? ' on' : ''}">
      <input type="radio" name="rpt-detail" value="${d.key}" ${d.key === detail ? 'checked' : ''}
             onchange="document.querySelectorAll('.rpt-opt').forEach(function(x){x.classList.remove('on')});this.closest('.rpt-opt').classList.add('on')">
      <span class="rpt-opt-l">${_rEsc(d.label)}</span>
      <span class="rpt-opt-h">${_rEsc(d.hint)}</span>
    </label>`).join('');
  const body = `
    <style>
      .rpt-opts{display:flex;flex-direction:column;gap:8px;margin-top:4px}
      /* The app's global <label> is uppercase + letter-spaced (form labels);
         these report-modal labels are prose, so reset it. */
      .rpt-opt,.rpt-opt *{text-transform:none;letter-spacing:normal}
      .rpt-opt{display:grid;grid-template-columns:18px 1fr;grid-template-rows:auto auto;column-gap:10px;align-items:center;
        border:1px solid var(--border);border-radius:8px;padding:10px 12px;cursor:pointer}
      .rpt-opt.on{border-color:#2563eb;background:var(--dk-blue-bg, #eff6ff)}
      .rpt-opt input{grid-row:1/3}
      .rpt-opt-l{font-weight:600;font-size:13px;color:var(--text)}
      .rpt-opt-h{grid-column:2;font-size:11.5px;color:var(--text-muted)}
    </style>
    <div style="font-size:13px;color:var(--text-muted);line-height:1.5;margin-bottom:10px">
      ${flMsg('ui.rpt.report_for_pre', null, "A report for ")}<strong>${_rEsc(name)}</strong>${flMsg('ui.rpt.report_for_suf', null, ", ")}${_reportPrintRefusal() ? flMsg('ui.rpt.preview_only_hint', null, "previewed on screen. Printing it or saving it as a PDF is turned off for members of this workspace.")
        : _reportPrintRefusal(rec ? [rec] : []) ? flMsg('ui.rpt.preview_only_short', null, "previewed on screen. ") + _rEsc(_reportPrintRefusal([rec])) : flMsg('ui.rpt.preview_first_pre', null, "previewed first, then <strong>") + flMsg('ui.rpt.print_save_pdf', null, "Print / Save as PDF") + '</strong>.'}
    </div>
    <div style="font-size:12.5px;font-weight:600;color:var(--text);text-transform:none;letter-spacing:normal;margin-bottom:6px">${flMsg('ui.rpt.level_of_detail', null, "Level of detail")}</div>   <!-- sentence case, as "Written for" (30 Nov) -->
    <div class="rpt-opts">${radios}</div>
    ${_reportAiControls()}
    ${_reportAudienceRow()}`;
  // A trace report says so in its dialog ("Lot recall / trace report"): the Trace button opened "Generate report"
  // (dogfooding, 7 Dec). Other reports keep the plain title.
  const mTitle = /Recall \/ Trace/.test(spec.title || '') ? spec.title.charAt(0) + spec.title.slice(1).toLowerCase() : flMsg('ui.rpt.btn_generate_report', null, "Generate report");
  showModal(mTitle, body, () => {
    const picked = (document.querySelector('input[name="rpt-detail"]:checked') || {}).value || 'medium';
    const aiBox = document.getElementById('rpt-ai');
    const ai = !!(aiBox && aiBox.checked);
    const audEl = document.getElementById('rpt-audience');
    const audience = audEl ? audEl.value : (_reportOpts.audience || 'internal');
    _reportOpts.detail = picked; _reportOpts.ai = ai; _reportOpts.audience = audience;
    reportGenerate(entityType, entityId, { detail: picked, ai, audience });
  });
  requestAnimationFrame(() => {
    const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (btn) btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.text.assigned.848a73db7e", { defaultValue: "Generate" }) : ('Generate'));
  });
}

// ---- assemble + open the report ---------------------------------------------
// EX1 (Jun, 20 Oct): a report about one record often draws on many: a supplier recall lists the batches that used its
// lots, a lot trace the samples it went into, a method report every test run with it. The gate in openReportModal
// sees only the report's own record, so the records it actually gathered decide the rest: restricted ones are marked
// and logged, or, under the owner's switch for someone who isn't the owner or a lab manager, left out (as the AI
// assistant does) with a line saying how many. A recall is a safety document, so it is never refused for them.
const _REPORT_REC_COLLS = ['projects', 'formulations', 'batches', 'samples', 'testResults', 'doeDesigns'];
function _reportRecords(facts) {
  const byId = new Map();
  _REPORT_REC_COLLS.forEach(k => (db[k] || []).forEach(r => { if (r && r.id != null) byId.set(r.id, r); }));
  const out = new Map(), seen = new Set(), stack = [facts];
  for (let n = 0; stack.length && n < 200000; n++) {
    const o = stack.pop();
    if (!o || typeof o !== 'object' || seen.has(o)) continue;
    seen.add(o);
    if (!Array.isArray(o) && o.id != null && byId.has(o.id)) out.set(o.id, byId.get(o.id));
    const kids = Array.isArray(o) ? o : (o instanceof Map || o instanceof Set) ? [...o.values()] : Object.values(o);
    for (const v of kids) if (v && typeof v === 'object') stack.push(v);
  }
  return [...out.values()];
}
// Run fn with the report reading `view` as the workspace (synchronous: gather, sections, the AI context).
function _reportWithDb(view, fn) {
  if (view === db) return fn();
  const keep = db; db = view;
  try { return fn(); } finally { db = keep; }
}
function reportGenerate(entityType, entityId, opts) {
  const spec = REPORT_SPECS[entityType];
  if (!spec) return;
  const rec = spec.find(entityId);
  if (!rec) return;
  opts = opts || { detail: 'medium' };
  _rHideRecipe = typeof _R_NO_COST_AUDIENCES !== 'undefined' && _R_NO_COST_AUDIENCES.has(opts.audience);
  _rHideCost = _rHideRecipe || (typeof flCostHidden === 'function' && flCostHidden());   // 0267: a Viewer with cost hidden: no cost, but the recipe they can see
  const build = () => { const facts = spec.gather(rec); return { facts, sections: spec.sections(facts, opts.detail || 'medium', opts) || [] }; };
  let built, view = db, leftOut = 0, used = [];
  try {
    built = build();
    if (typeof flExportScope === 'function' && typeof _flRecProject === 'function') {
      used = _reportRecords(built.facts);
      const own = _flRecProject(rec);
      const others = flExportScope(used).filter(p => p !== own);   // its own project: already gated and logged on open
      if (others.length && typeof flRestrictedExportOk === 'function' && !flRestrictedExportOk(others)) {
        const ids = (db.projects || []).filter(p => p && p.restricted === true).map(p => p.id), R = new Set(ids);
        leftOut = used.filter(r => { const p = _flRecProject(r); return !!(p && R.has(p.id)); }).length;
        view = flDbWithoutRestricted(db, ids);
        built = _reportWithDb(view, build);
      } else if (others.length && typeof flExportAllowed === 'function'
        && !flExportAllowed(flMsg('ui.test.report_fallback', null, "report"), flMsg('ui.rpt.export_records_in_report', null, "records in a report"), { records: used.filter(r => others.includes(_flRecProject(r))), format: flMsg('ui.rpt.kind_pdf', null, "PDF report"), noBand: true, previewOnly: true })) return;
    }
  } catch (e) {
    console.warn('[report] assemble failed', e);
    if (typeof toast === 'function') toast(flMsg('ui.rpt.build_failed', null, "Could not build the report: ") + (e.message || e));
    return;
  }
  // What its Print logs: the record, and the records from other restricted projects that stayed in.
  if (!_reportFor || _reportFor.rec !== rec) _reportFor = { rec, type: _REPORT_AUDIT_TYPE[entityType] || null, title: spec.title || flMsg('ui.test.col_report', null, "Report") };
  _reportFor.others = (view === db && typeof _flRecProject === 'function' && typeof flExportScope === 'function')
    ? used.filter(r => { const p = _flRecProject(r); return !!(p && p !== _flRecProject(rec) && flExportScope([r]).length); }) : [];
  opts = Object.assign({}, opts, { markRecords: view === db ? [rec].concat(used) : [rec], leftOut });
  _reportWithDb(view, () => _reportOpen(spec, rec, built.facts, built.sections, opts));
}

// Reports look like documents (Dan, 27 Nov): a large serif title naming the report, no kicker, borders not fills,
// square-ish corners, black and white unless the reader turns Color on (_reportShow), no disclaimers.
const _RPT_SERIF = "'Times New Roman',Times,'Liberation Serif','Nimbus Roman',serif";   // a Times face is on every computer
const _RPT_SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const _REPORT_CSS = `
  *{box-sizing:border-box} body{font:13px/1.6 ${_RPT_SERIF};color:#111;background:var(--dk-surface, #fff);margin:0;padding:40px 48px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  /* One face for the whole document, set by the preview's Font: Serif (Times) or System default. A copied view's own
     font settings give way to it; code keeps its monospace. Chart images keep the font they were drawn with. */
  body *:not(code):not(pre):not(kbd){font-family:inherit!important}
  body.rpt-sys{font-family:${_RPT_SANS}}
  .rpt-head{margin-bottom:18px}
  .rpt-brandrow{display:flex;justify-content:flex-start;align-items:center;gap:12px}
  .rpt-brand{display:flex;align-items:center;gap:7px;font-size:13px;font-weight:600;color:#111}
  .rpt-brand svg{flex:none}
  .rpt-logo{display:block;max-height:40px;max-width:200px;object-fit:contain}
  .rpt-org{font-size:12px;font-weight:600;color:#111;text-align:left;overflow-wrap:anywhere}
  .rpt-org-solo{font-size:15px;font-weight:700;text-align:left}
  .rpt-date{margin-left:auto;text-align:right;font-size:11px;line-height:1.5;color:#444}
  .rpt-title{font-size:30px;font-weight:600;line-height:1.15;letter-spacing:-.01em;margin:30px 0 4px;text-wrap:balance}
  .rpt-subject{font-size:15px;color:#333}
  .rpt-rule{height:0;border-top:1px solid #111;margin:16px 0 14px}
  h2{font-size:17px;font-weight:600;color:#111;margin:26px 0 8px}
  h2:first-of-type{margin-top:8px}
  .muted{color:#666;font-size:12px;font-style:italic}
  .kpis{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
  .kpi{flex:1 1 0;min-width:88px;border:1px solid #999;border-radius:2px;padding:8px 10px}
  /* Seven or more boxes run in rows of four at full size (30 Nov, Pro session for Jun: eight boxes shrunk to 82px and
     "56.871 kg" broke onto two lines). A value never wraps. */
  .kpis:has(> .kpi:nth-child(7)) .kpi{flex:1 1 calc(25% - 6px);min-width:0}
  .kv{font-size:19px;font-weight:600;color:#111;line-height:1.1;white-space:nowrap}
  .kl{font-size:10.5px;color:#555;margin-top:3px}
  .facts{display:grid;grid-template-columns:auto 1fr;gap:3px 16px;font-size:12px;margin:0 0 6px}
  .facts.facts-2{grid-template-columns:auto 1fr auto 1fr;column-gap:16px}   /* a long list in two columns (project Overview) */
  .facts dt{color:#555}.facts dd{margin:0;color:#111}
  table{width:100%;border-collapse:collapse;font-size:11.5px;margin:6px 0 4px}
  th{text-align:left;color:#111;font-size:10.5px;font-weight:600;padding:5px 8px;border-bottom:1px solid #111}
  td{padding:4px 8px;border-bottom:1px solid #ccc}
  th.num,td.num{text-align:right;font-variant-numeric:tabular-nums}
  .rpt-nw{white-space:nowrap!important}
  .pill{display:inline-block;font-size:10.5px;font-weight:600;padding:0 5px;border:1px solid currentColor;border-radius:2px;color:#333}
  .ok{color:var(--dk-green-fg, #166534)}.bad{color:var(--dk-red-fg, #991b1b)}.warn{color:var(--dk-amber-fg, #854d0e)}
  /* Style: TTLab (default): rounded corners and light fills in place of the lab printout's ruled borders. */
  body.rpt-round .kpi{border-color:transparent;background:#f3f4f6;border-radius:10px}
  body.rpt-round .pill{border-color:transparent;background:#eef0f3;border-radius:999px;padding:1px 7px}
  body.rpt-round th{background:#f3f4f6;border-bottom-color:var(--dk-line, #d1d5db)}
  body.rpt-round thead th:first-child{border-radius:8px 0 0 8px}body.rpt-round thead th:last-child{border-radius:0 8px 8px 0}
  body.rpt-round td{border-bottom-color:#eceef1}
  body.rpt-round .rpt-chart img{border-color:#e5e7eb;border-radius:10px}
  body.rpt-round .rpt-logo,body.rpt-round .rpt-head img{border-radius:8px}
  .rpt-foot{margin-top:30px;padding-top:8px;border-top:1px solid #ccc;font-size:10px;color:#555;line-height:1.5}
  /* AI summary generation animation */
  .rpt-ai-body{animation:rfade .45s ease}
  .rpt-para{margin:0}.rpt-para + .rpt-para{margin-top:9px}
  @keyframes rfade{from{opacity:.35}to{opacity:1}}
  .rpt-ai-gen{display:inline-flex;align-items:center;gap:8px;color:#555;font-style:italic}
  .rpt-ai-gen .sp{width:13px;height:13px;border:2px solid #ccc;border-top-color:#111;border-radius:50%;animation:rspin .7s linear infinite;display:inline-block}
  @keyframes rspin{to{transform:rotate(360deg)}}
  .rpt-caret{display:inline-block;width:2px;height:1.05em;background:#111;margin-left:2px;vertical-align:-2px;animation:rblink 1s step-end infinite}
  @keyframes rblink{50%{opacity:0}}
  /* Page number and the TTLab mark on every printed page: flPrintPageCss() (Chrome 131+ @page margin boxes). */
  @page{margin:14mm 14mm 16mm}
  @media print{body{padding:0}h2{break-after:avoid}table,.kpi{break-inside:avoid}.rpt-caret{display:none}}
`;

// The TTLab mark, INLINED (an external <img> can miss the print/PDF window;
// inline SVG is always painted). Small — a letterhead credit, not co-branding.
const _REPORT_LOGO = '<svg viewBox="0 0 64 64" width="20" height="20" style="display:block" aria-hidden="true"><ellipse cx="32" cy="32" rx="32" ry="32" fill="#2563eb"/><path fill="none" stroke="#fff" stroke-width="3.2769" stroke-linecap="round" stroke-linejoin="round" d="M 27.085171,28.914341 16.435214,46.118123 c -1.844844,3.195368 -0.408839,5.734597 3.276915,5.734597 h 24.576824 c 3.684277,0.0102 5.119442,-2.543238 3.276912,-5.734597 L 36.915911,28.914341 Z"/><path fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" d="m 26.5,5 h 11 v 19 h -11 z" transform="matrix(0.81922768,0,0,0.81922777,5.7852601,4.3375097)"/><path fill="#fff" stroke="#fff" stroke-width="3.2769" stroke-linecap="round" stroke-linejoin="round" d="m 43.469725,42.021986 c -7.512184,6.348323 -15.989334,-6.949037 -22.938368,0 l -3.276914,7.373049 h 29.492195 z"/></svg>';

// The workspace's organization name (Settings › Account, Pro) — puts the USER's
// identity on the report so a client/regulatory copy reads as THEIR document.
// Empty on Free / when unset (or the default placeholder).
function _reportOrgName() {
  try {
    if (window.__pro && typeof window.__pro.getCurrentUser === 'function') {
      const u = window.__pro.getCurrentUser();
      const n = u && u.tenantName;
      if (n && n !== flMsg('ui.rpt.my_org', null, "My Org")) return String(n);
    }
  } catch (_) {}
  return '';
}

// The letterhead (0205): on Pro and Team, the workspace's own logo and company name (Lab defaults › Report
// letterhead); a company name with no logo stands alone in the logo's place (Jun, 30 Oct). Otherwise the TTLab
// mark, and the company name falls back to the account's.
function flReportBrand() {
  const rb = (typeof db !== 'undefined' && db && db.reportBrand && typeof db.reportBrand === 'object') ? db.reportBrand : {};
  const paid = (typeof hasFeature !== 'function') || hasFeature('export.brandedReport');
  const logo = paid && typeof rb.logo === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(rb.logo) ? rb.logo : '';
  const name = (paid && rb.name ? String(rb.name) : '') || _reportOrgName();
  return { logo, name, own: !!(paid && rb.name) };
}
// The footer names who made it (a report is handed out, so "your records" means nothing to its reader):
// the signed-in person's display name, else their email. Free and local have no one: just TTLab.
function _rptFootText() {
  const who = typeof flMyName === 'function' ? flMyName() : '';
  return who ? `${flMsg('ui.rpt.prepared_by_pre', null, "Prepared by ")}${_rEsc(who)}${flMsg('ui.rpt.prepared_by_suf', null, " with ")}TTLab` : flMsg('ui.rpt.generated_by_label', null, "Generated by ") + 'TTLab';
}
// The top of every report: letterhead with the date on the right, the report's name large, what it is about
// below it, then one rule. No kicker, no dashes in the title.
function _rptHeadHtml(title, subject, right) {
  const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  return `<div class="rpt-head">${flReportLetterheadHtml().replace(/<\/div>$/, `<div class="rpt-date">${(right || []).map(_rEsc).concat(_rEsc(date)).join('<br>')}</div></div>`)}
    <div class="rpt-title">${_rEsc(title)}</div>${subject ? `<div class="rpt-subject">${_rEsc(subject)}</div>` : ''}<div class="rpt-rule"></div></div>`;
}
function flReportLetterheadHtml() {
  const b = flReportBrand();
  if (!b.logo && b.own) return `<div class="rpt-brandrow"><div class="rpt-org rpt-org-solo">${_rEsc(b.name)}</div></div>`;
  const left = b.logo ? `<img class="rpt-logo" src="${b.logo}" alt="${_rEsc(b.name || flMsg('ui.rpt.logo_alt', null, "Logo"))}">` : `<div class="rpt-brand">${_REPORT_LOGO}<span>TTLab</span></div>`;
  return `<div class="rpt-brandrow">${left}${b.name ? `<div class="rpt-org">${_rEsc(b.name)}</div>` : ''}</div>`;
}
// Show a finished report document in the in-app preview (overlay + iframe, popup-proof) with Print / Save as PDF.
// Returns the iframe's document.
// Color in reports is the reader's choice, off by default (black and white). Kept per person as a view pref.
const RPT_COLOR_KEY = 'formlab_report_color';
const RPT_STYLE_KEY = 'formlab_report_style';   // 'formlab' (default: rounded, light fills) | 'lab' (lab printout: borders, square)
function _rptRoundOn() { try { return localStorage.getItem(RPT_STYLE_KEY) !== 'lab'; } catch (_) { return true; } }
function _rptSetStyle(v) {
  if (typeof saveViewPref === 'function') saveViewPref(RPT_STYLE_KEY, v);
  else { try { localStorage.setItem(RPT_STYLE_KEY, v); } catch (_) {} }
}
const RPT_FONT_KEY = 'formlab_report_font';   // 'serif' (default) | 'system'
// The preview's size on screen: a percentage of the real sheet, or the window's width. This screen's, not the person's
// (a laptop and a big monitor want different sizes), so it stays in this browser. Printing is always full size.
const RPT_SIZE_KEY = 'formlab_report_size';   // '50' | '75' | '100' (default) | '125' | '150' | 'fit'
const RPT_SIZES = [['50', '50%'], ['75', '75%'], ['100', '100%'], ['125', '125%'], ['150', '150%'], ['fit', flMsg('ui.rpt.fit_width', null, "Fit width")]];
function _rptSize() { try { const v = localStorage.getItem(RPT_SIZE_KEY); return RPT_SIZES.some(x => x[0] === v) ? v : '100'; } catch (_) { return '100'; } }
function _rptSetSize(v) { try { localStorage.setItem(RPT_SIZE_KEY, v); } catch (_) {} }
function _rptSerifOn() { try { return localStorage.getItem(RPT_FONT_KEY) !== 'system'; } catch (_) { return true; } }
function _rptSetFont(v) {
  if (typeof saveViewPref === 'function') saveViewPref(RPT_FONT_KEY, v);
  else { try { localStorage.setItem(RPT_FONT_KEY, v); } catch (_) {} }
}
function _rptColorOn() { try { return localStorage.getItem(RPT_COLOR_KEY) === '1'; } catch (_) { return false; } }
function _rptSetColor(on) {
  if (typeof saveViewPref === 'function') saveViewPref(RPT_COLOR_KEY, on ? '1' : '0');
  else { try { localStorage.setItem(RPT_COLOR_KEY, on ? '1' : '0'); } catch (_) {} }
}
// Every color in the document to its grey (same lightness), so fills, bars and marks keep their contrast in
// black and white and stay vector; the originals come back when Color is turned on.
function _rptGreyCss(v) {
  return String(v).replace(/rgba?\(([^)]+)\)/g, (m, inner) => {
    const p = inner.split(/[,\s/]+/).filter(Boolean).map(Number);
    if (p.length < 3 || p.slice(0, 3).some(isNaN)) return m;
    const g = Math.round(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]);
    return p.length > 3 ? `rgba(${g}, ${g}, ${g}, ${p[3]})` : `rgb(${g}, ${g}, ${g})`;
  });
}
const _RPT_COLOR_PROPS = ['color', 'background-color', 'background-image', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'outline-color', flMsg('ui.test.word_fill', null, "fill"), 'stroke', 'text-decoration-color'];
function _rptGrey(idoc, grey) {
  const win = idoc.defaultView;
  idoc.querySelectorAll('body, body *').forEach(n => {
    if (!grey && n.tagName === 'IMG' && n.dataset.color) n.src = n.dataset.color;
    if (n.hasAttribute('data-rpt-style')) {   // back to the colors it had
      const o = n.getAttribute('data-rpt-style');
      if (o) n.setAttribute('style', o); else n.removeAttribute('style');
      n.removeAttribute('data-rpt-style');
    }
    if (!grey) return;
    const cs = win.getComputedStyle(n);
    const set = [];
    _RPT_COLOR_PROPS.forEach(k => { const v = cs.getPropertyValue(k); if (v && /rgb/.test(v)) { const g = _rptGreyCss(v); if (g !== v) set.push([k, g]); } });
    if (n.tagName === 'IMG') { set.push(['filter', 'grayscale(1)']); if (n.dataset.bw) n.src = n.dataset.bw; }
    if (!set.length) return;
    n.setAttribute('data-rpt-style', n.getAttribute('style') || '');
    set.forEach(([k, v]) => n.style.setProperty(k, v, 'important'));
  });
}
// ---- The page sizer: the preview shown as real sheets (Letter in the US, A4 elsewhere), our own, no library ----
// The document flows at the printable width; where a block would cross the bottom margin, a gap pushes it to the next
// sheet (a table row, a list item, a heading kept with what follows, a chart, a whole small block). White sheets with
// a page number are drawn behind the flow. Printing ignores all of it: the browser pages the same document itself.
const _RPT_MM = 96 / 25.4;
function _rptPageGeom(idoc) {
  const us = _rptUsPaper();
  let w = us ? 8.5 * 96 : 210 * _RPT_MM, h = us ? 11 * 96 : 297 * _RPT_MM;
  const css = [...idoc.querySelectorAll('style')].map(x => x.textContent).join('');
  const land = /@page\{size:landscape\}/.test(css) || !!idoc.querySelector('.rpt-wide, .rpt-parts, .rpt-fit');
  if (land) [w, h] = [h, w];
  return { W: Math.round(w), H: Math.round(h), mT: Math.round(14 * _RPT_MM), mX: Math.round(14 * _RPT_MM), mB: Math.round(16 * _RPT_MM), G: 22 };
}
const _RPT_PAGE_CSS = `
  @media screen{
    html{background:transparent}
    body.rpt-paged{margin:24px auto;padding-top:var(--pg-mt)!important;padding-bottom:0!important;position:relative;background:transparent}
    .rpt-sheets{position:absolute;left:0;top:0;width:100%;z-index:-1;pointer-events:none}
    .rpt-sheet{position:absolute;left:0;width:100%;background:var(--dk-surface, #fff);box-shadow:0 1px 3px rgba(0,0,0,.18),0 6px 18px rgba(0,0,0,.10)}
    .rpt-sheet-no{position:absolute;right:var(--pg-mx);bottom:calc(var(--pg-mb) / 2 - 6px);font:10px -apple-system,Helvetica,Arial,sans-serif;color:#595959}   /* 7 : 1 on the white sheet (30 Nov; #888 at 9px was 3.5 : 1) */
  }
  @media print{.rpt-pg-gap,.rpt-sheets{display:none!important}body.rpt-paged{width:auto!important;padding:0!important;margin:0!important;min-height:0!important;zoom:1!important;transform:none!important}}
`;
// A date in a table stays on one line ("2025-10-01", not "2025-" over "10-01"). Once per document.
function _rptKeepDates(idoc) {
  if (idoc.__rptDates || !idoc.body) return;
  idoc.__rptDates = true;
  const re = /\b\d{4}-\d{2}-\d{2}\b/g;
  const walker = idoc.createTreeWalker(idoc.body, 4 /* text */), hits = [];
  let t;
  while ((t = walker.nextNode())) if (t.parentElement && t.parentElement.closest('td, th') && re.test(t.nodeValue)) hits.push(t);
  hits.forEach(node => {
    const frag = idoc.createDocumentFragment(), v = node.nodeValue;
    let last = 0; re.lastIndex = 0; let m;
    while ((m = re.exec(v))) {
      if (m.index > last) frag.appendChild(idoc.createTextNode(v.slice(last, m.index)));
      const sp = idoc.createElement('span'); sp.className = 'rpt-nw'; sp.textContent = m[0]; frag.appendChild(sp);
      last = m.index + m[0].length;
    }
    if (last < v.length) frag.appendChild(idoc.createTextNode(v.slice(last)));
    node.parentNode.replaceChild(frag, node);
  });
}
function _rptPaginate(idoc) {
  const body = idoc.body; if (!body) return;
  if (!idoc.getElementById('rpt-page-css')) { const st = idoc.createElement('style'); st.id = 'rpt-page-css'; st.textContent = _RPT_PAGE_CSS; idoc.head.appendChild(st); }
  idoc.querySelectorAll('.rpt-pg-gap, .rpt-sheets').forEach(n => n.remove());
  body.style.minHeight = '';   // the last layout's sheets: a resize to fewer pages kept them
  const g = _rptPageGeom(idoc), step = g.H + g.G, contentH = g.H - g.mT - g.mB, win = idoc.defaultView;
  body.classList.add('rpt-paged');
  Object.assign(body.style, { width: g.W + 'px', paddingLeft: g.mX + 'px', paddingRight: g.mX + 'px', boxSizing: 'border-box' });
  body.style.setProperty('--pg-mt', g.mT + 'px'); body.style.setProperty('--pg-mx', g.mX + 'px'); body.style.setProperty('--pg-mb', g.mB + 'px');
  // Laid out and measured at 100%, the size it prints; the size picked (100% unless changed; Fit width fills the
  // window, up to twice the sheet) then scales the finished sheets like a picture. A zoom set the text larger and
  // wrapped it differently: rows drifted up to 10px a page (a repeated header in the gap between sheets), and a
  // 16-column matrix counted 4 pages at Fit width, 5 at 100% (29 Nov).
  Object.assign(body.style, { zoom: '', transform: '', transformOrigin: '', marginLeft: '', marginRight: '', marginBottom: '' });
  const R = n => n.getBoundingClientRect();
  const y0 = () => R(body).top;
  // 6px short of the margin: a break further down a table can nudge the rows above it by a pixel or two.
  const pageEnd = top => { const k = Math.floor(top / step); return { k, end: k * step + g.H - g.mB - 6, next: (k + 1) * step + g.mT }; };
  const ATOM = /^(TR|LI|IMG|H1|H2|H3|H4|P|DL|FIGURE|SVG|CANVAS)$/;
  // .rpt-keep: a group that moves to the next sheet whole (a CoA's verdict, override and sign-off, 3 Dec).
  const atomic = n => ATOM.test(n.tagName.toUpperCase()) || n.matches('.rpt-head, .kpis, .kpi, .rpt-chart, .rpt-part, .rpt-foot, .facts, thead, .rpt-keep');
  const rowish = n => { const d = win.getComputedStyle(n).display; return d === 'grid' || d === 'inline-grid' || (/flex/.test(d) && !/column/.test(win.getComputedStyle(n).flexDirection)); };
  const gap = (before, h) => {
    if (before.tagName === 'TR') {
      // Never a table's first row or a header row: a fixed-layout table takes its columns from its first row, and a
      // spacer there squeezed every column to a sliver. Move the whole table instead.
      const tb0 = before.closest('table');
      if (tb0 && (tb0.rows[0] === before || (tb0.tHead && tb0.tHead.contains(before)))) {
        const t = R(tb0).top - y0();
        const d = idoc.createElement('div'); d.className = 'rpt-pg-gap'; d.style.cssText = `height:${Math.max(0, pageEnd(t).next - t)}px;margin:0;padding:0`;
        tb0.parentNode.insertBefore(d, tb0);
        return;
      }
      const cols = [...tb0.rows[0].cells].reduce((a, c) => a + (c.colSpan || 1), 0) || 1;
      const tr = idoc.createElement('tr'); tr.className = 'rpt-pg-gap';
      const td = idoc.createElement('td'); td.colSpan = cols; td.style.cssText = `height:${h}px;padding:0;border:0;background:none`;
      tr.appendChild(td); before.parentNode.insertBefore(tr, before);
      // The header again on the new sheet, when it is short and the row still fits under it (a header of names
      // turned sideways can be 400px: repeating that pushed rows off the page).
      const tb = before.closest('table'), head = tb && tb.tHead && tb.tHead.rows[0];
      const hh = head ? R(head).height : 0, rh = R(before).height;
      if (head && before.parentNode !== tb.tHead && hh <= contentH * 0.15 && hh + rh <= contentH) { const hc = head.cloneNode(true); hc.classList.add('rpt-pg-gap'); before.parentNode.insertBefore(hc, before); }
      return;
    }
    const d = idoc.createElement('div'); d.className = 'rpt-pg-gap'; d.style.cssText = `height:${h}px;margin:0;padding:0`;
    before.parentNode.insertBefore(d, before);
  };
  const place = n => {
    if (n.classList.contains('rpt-pg-gap') || n.classList.contains('rpt-sheets')) return;
    const r = R(n); if (!r.height) return;
    const top = r.top - y0(), bot = r.bottom - y0(), p = pageEnd(top);
    if (top > p.end) { gap(n, p.next - top); return; }   // starts in the bottom margin
    // A heading isn't left alone at the foot of a page: it needs room for the start of what follows (a table's
    // first row, which can be a tall header), up to half a page.
    const nx = /^H[1-4]$/.test(n.tagName) ? n.nextElementSibling : null;
    // A table's header row AND its first data row (8 Dec: a lot trace left "Shipped / distributed" and its column
    // header at the foot of page 1, every row on page 2).
    const nxRows = nx && nx.querySelectorAll ? nx.querySelectorAll('tr') : [];
    const need = nx ? Math.min(nxRows.length ? R(nxRows[0]).height + (nxRows[1] ? R(nxRows[1]).height : 0) : R(nx).height, contentH * 0.5) : 0;
    const keepNext = /^H[1-4]$/.test(n.tagName) && p.end - bot < Math.max(48, need);
    // A block whose content runs past its own box (a fold-out list inside one insight) is placed by its children.
    const spills = n.children.length && n.scrollHeight > n.clientHeight + 2 && n.tagName !== 'TR';
    if (spills) { [...n.children].forEach(place); return; }
    if (bot <= p.end && !keepNext) return;
    const small = atomic(n) || !n.children.length || (r.height <= 90 && !n.querySelector('tr, li'));   // containers split between their children
    if ((small || keepNext) && r.height <= contentH) {
      const host = n.parentElement && n.parentElement !== body && rowish(n.parentElement) ? n.parentElement : n;   // a row of cells moves as one
      const hr = R(host), ht = hr.top - y0();
      gap(host, pageEnd(ht).next - ht);
      return;
    }
    const kids = n.tagName === 'TABLE' ? [...n.rows] : [...n.children];
    kids.forEach(place);
  };
  [...body.children].forEach(place);
  const total = R(body).height;
  const pages = Math.max(1, Math.ceil((total - g.mT + g.mB) / step + 0.0001));
  body.style.minHeight = (pages * step - g.G) + 'px';
  const sh = idoc.createElement('div'); sh.className = 'rpt-sheets';
  for (let k = 0; k < pages; k++) {
    const s = idoc.createElement('div'); s.className = 'rpt-sheet'; s.style.top = (k * step) + 'px'; s.style.height = g.H + 'px';
    const no = idoc.createElement('div'); no.className = 'rpt-sheet-no'; no.textContent = _rptT('api.report_preview.page_of', 'Page {{page}} of {{pages}}', { page: k + 1, pages }); s.appendChild(no);
    sh.appendChild(s);
  }
  body.appendChild(sh);
  const vw = idoc.documentElement.clientWidth || g.W, size = _rptSize();
  const sc = size === 'fit' ? Math.max(0.5, Math.min(2, (vw - 32) / g.W)) : +size / 100;
  if (sc !== 1) {
    // Scaled from the top left, centered by hand; the margins take back the room the unscaled box still holds.
    Object.assign(body.style, { transformOrigin: '0 0', transform: `scale(${sc})`, marginLeft: Math.max(16, (vw - g.W * sc) / 2) + 'px', marginRight: (-(1 - sc) * g.W) + 'px', marginBottom: (24 - (1 - sc) * body.offsetHeight) + 'px' });
  }
  if (!idoc.__rptFit) {
    idoc.__rptFit = true;
    let t = null;
    const again = () => { clearTimeout(t); t = setTimeout(() => { try { _rptPaginate(idoc); } catch (_) {} }, 150); };
    win.addEventListener('resize', again);
    // A chart image that finishes loading after the pages were laid out pushes everything below it: lay out again.
    idoc.addEventListener('load', e => { if (e.target && e.target.tagName === 'IMG') again(); }, true);
  }
}
// A two-way pick in the preview's top bar (1 Dec, Jun: "only 2 choices"): a toggle row in place of a select. The hidden
// input keeps the old select's id and value, and flSegPick fires its 'change', so the handlers below read it as before.
function _rptSeg(id, label, opts, cur) {
  return `<span class="asm-toggle-group stab-seg" role="group" aria-label="${label}">${opts.map(([v, t]) => `<button type="button" class="asm-toggle${v === cur ? ' on' : ''}" aria-pressed="${v === cur}" data-v="${v}" onclick="flSegPick(this, '${id}')">${t}</button>`).join('')}</span><input type="hidden" id="${id}" value="${cur}">`;
}
function _reportShow(name, doc, taking) {
  // In-app overlay + iframe (popup-proof: no window.open, so it works in the
  // preview and past pop-up blockers). "Print / Save as PDF" prints ONLY the
  // iframe (the report), leaving the app untouched.
  const prev = document.getElementById('fl-report-overlay');
  if (prev) prev.remove();
  const ov = document.createElement('div');
  ov.id = 'fl-report-overlay';
  ov.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,0.35);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);display:flex;flex-direction:column';
  ov.innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;padding:8px 12px 8px 16px;background:var(--surface, #fff);color:var(--text, #0f172a);border-bottom:1px solid var(--border, #e2e8f0);flex-shrink:0">
      <span style="font-weight:600;font-size:13px">${_rEsc(name)}</span>
      <span id="fl-report-status" style="font-size:11.5px;color:var(--primary, #2563eb);display:none;align-items:center;gap:6px"></span>
      <span style="flex:1"></span>
      <span style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px">${_rEsc(_rptT('api.report_preview.style', 'Style'))} ${_rptSeg('fl-report-style', _rEsc(_rptT('api.report_preview.style', 'Style')), [['formlab', _rEsc(_rptT('api.report_preview.style_formlab', 'TTLab'))], ['lab', _rEsc(_rptT('api.report_preview.style_lab', 'Lab printout'))]], _rptRoundOn() ? 'formlab' : 'lab')}</span>
      <span style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px">${_rEsc(_rptT('api.report_preview.font', 'Font'))} ${_rptSeg('fl-report-font', _rEsc(_rptT('api.report_preview.font', 'Font')), [['serif', _rEsc(_rptT('api.report_preview.font_serif', 'Serif'))], ['system', _rEsc(_rptT('api.report_preview.font_system', 'System'))]], _rptSerifOn() ? 'serif' : 'system')}</span>
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px">${_rEsc(_rptT('api.report_preview.size', 'Size'))} <select id="fl-report-size" class="fl-select" aria-label="${_rEsc(_rptT('api.report_preview.size', 'Size'))}" style="width:auto;font-size:12.5px;padding:3px 26px 3px 8px">${RPT_SIZES.map(([v, t]) => `<option value="${v}"${_rptSize() === v ? ' selected' : ''}>${_rEsc(v === 'fit' ? _rptT('api.report_preview.fit_width', 'Fit width') : t)}</option>`).join('')}</select></label>
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer"><input type="checkbox" id="fl-report-color"${_rptColorOn() ? ' checked' : ''}> ${_rEsc(_rptT('api.report_preview.color', 'Color'))}</label>
      <button class="btn btn-primary btn-sm" id="fl-report-print"${_reportPrintRefusal(_reportTakingRecs(taking), _reportKind(taking)) ? ` aria-disabled="true" style="opacity:.5" title="${_rEsc(_reportPrintRefusal(_reportTakingRecs(taking), _reportKind(taking)))}"` : ''}><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt="" style="filter:brightness(0) invert(1)"> ${_rEsc(_rptT('api.report_preview.print', 'Print'))}</button>
      <button class="fl-modal-x" id="fl-report-close" aria-label="${_rEsc(_rptT('api.report_preview.close', 'Close'))}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg></button>
    </div>
    <div style="flex:1;min-height:0;padding:0;overflow:auto;display:flex;justify-content:center">
      <iframe id="fl-report-frame" style="width:100%;height:100%;border:none;background:transparent;color-scheme:light"></iframe>
    </div>`;
  // color-scheme:light on the frame (29 Nov): in dark mode it took the app's dark scheme while the report inside is
  // light, and a browser paints a solid white backdrop behind a frame whose scheme differs from its page's.
  document.body.appendChild(ov);
  const fr = ov.querySelector('#fl-report-frame');
  const idoc = fr.contentDocument || (fr.contentWindow && fr.contentWindow.document);
  idoc.open(); idoc.write(doc); idoc.close();
  // Black and white unless Color is on (remembered per person). Text, borders and drawn bars go grey; chart images too.
  // Style and font first, then black and white: greying before TTLab style laid in its fills left them blue.
  const applyColor = () => { try { _rptKeepDates(idoc); idoc.body.classList.toggle('rpt-sys', !_rptSerifOn()); idoc.body.classList.toggle('rpt-round', _rptRoundOn()); _rptGrey(idoc, false); _rptGrey(idoc, !_rptColorOn()); _rptPaginate(idoc); } catch (_) {} };
  if (idoc.readyState === 'complete') applyColor(); else fr.addEventListener('load', applyColor, { once: true });
  setTimeout(applyColor, 400);   // charts and late content
  ov.querySelector('#fl-report-color').onchange = (e) => { _rptSetColor(e.target.checked); applyColor(); };
  ov.querySelector('#fl-report-font').onchange = (e) => { _rptSetFont(e.target.value); applyColor(); };
  ov.querySelector('#fl-report-size').onchange = (e) => { _rptSetSize(e.target.value); try { _rptPaginate(idoc); } catch (_) {} };
  ov.querySelector('#fl-report-style').onchange = (e) => { _rptSetStyle(e.target.value); applyColor(); };
  let _pgT = null;
  try {
    new (fr.contentWindow.MutationObserver)(muts => {
      if (muts.every(m => [...m.addedNodes, ...m.removedNodes].every(n => n.nodeType === 1 && /rpt-pg-gap|rpt-sheet/.test(n.className || '')))) return;
      clearTimeout(_pgT); _pgT = setTimeout(() => { try { _rptPaginate(idoc); } catch (_) {} }, 350);
    }).observe(idoc.body, { childList: true, subtree: true, characterData: true });
  } catch (_) {}
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); if (typeof flRunOwedRedraw === 'function') flRunOwedRedraw(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  ov.querySelector('#fl-report-close').onclick = close;
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  ov.querySelector('#fl-report-print').onclick = (ev) => {
    // RP1: the preview is open to every level; taking it out is not. The refusal is said (and logged as blocked).
    if (_reportPrintRefusal(_reportTakingRecs(taking), _reportKind(taking))) {
      // The refusal is said and logged as blocked: the member level, or the restricted project's own row.
      const _lvl = _reportPrintRefusal(null, _reportKind(taking));
      if (typeof flExportAllowed === 'function') flExportAllowed(_reportKind(taking), _lvl ? flMsg('ui.rpt.export_record_reports', null, "record reports") : flMsg('ui.rpt.kind_report', null, "a report"), { format: flMsg('ui.rpt.kind_pdf', null, "PDF report"), records: _lvl ? undefined : _reportTakingRecs(taking) });
      const b = ev.currentTarget; b.classList.remove('fl-shake'); void b.offsetWidth; b.classList.add('fl-shake'); setTimeout(() => b.classList.remove('fl-shake'), 450);
      return;
    }
    if (!_reportLogTaking(taking, name)) return;
    // "Save as PDF" takes its default filename from the TOP-LEVEL document's
    // title even when an iframe is what prints, so the host page's name would
    // otherwise land on the file. Swap it for the report's name, print, restore
    // — the same pattern the DOE matrix, Test Report and compare-matrix prints
    // use. Both the property and the <title> node, for pipelines reading either.
    const origTitle = document.title;
    const titleEl = document.querySelector('head > title');
    const printName = `${String(name || flMsg('ui.test.report_fallback', null, "report")).replace(/[\\/:*?"<>|]+/g, '-')}-${flTodayIso()}`;
    const restoreTitle = () => {
      document.title = origTitle;
      if (titleEl) titleEl.textContent = origTitle;
    };
    document.title = printName;
    if (titleEl) titleEl.textContent = printName;
    window.addEventListener('afterprint', restoreTitle, { once: true });
    try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (_) { try { window.print(); } catch (__) {} }
    setTimeout(restoreTitle, 200);
  };
  return idoc;
}

function _reportOpen(spec, rec, facts, sections, opts) {
  const name = spec.name ? spec.name(rec) : (rec.name || rec.uid || flMsg('ui.find.one_record', null, "record"));
  const detailLabel = (REPORT_DETAILS.find(d => d.key === (opts.detail || 'medium')) || {}).label || flMsg('ui.rpt.detail_std', null, "Standard");
  const genAt = new Date().toLocaleString();
  // AI executive summary rides at the TOP (a placeholder filled in after paint,
  // streamed from the user's AI provider). Deterministic facts below it are already final.
  const wantAI = !!(opts.ai && _reportAiAllowed() && typeof getGeminiKey === 'function' && getGeminiKey()
    && typeof spec.aiContext === 'function' && typeof callAiAPI === 'function');
  // Extra AI narratives beyond the executive summary (e.g. an audience-aware
  // performance assessment). Each rides at the top, grounded in deterministic
  // findings — the model narrates, never computes. Existing specs with no
  // aiExtras() just get the executive summary, exactly as before.
  const aiExtras = (wantAI && typeof spec.aiExtras === 'function') ? (spec.aiExtras(facts, opts.detail || 'medium', opts) || []) : [];
  const _aiPlaceholder = (id, label) => `<section><h2>${_rEsc(label)}</h2><div id="rpt-ai-${id}" class="rpt-ai-body" style="font-size:12.5px;color:var(--dk-text-2, #334155);line-height:1.6"><span class="rpt-ai-gen"><span class="sp"></span>${flMsg('ui.rpt.writing_pre', null, "Writing ")}${_rEsc(label.toLowerCase())}${flMsg('ui.rpt.writing_suf', null, "…")}</span></div></section>`;
  const audLabel = ((_REPORT_AUDIENCES.find(a => a[0] === opts.audience) || _REPORT_AUDIENCES[0])[1]).replace(/^Internal \/ technical$/, flMsg('ui.rpt.aud_internal_short', null, "Internal"));
  // The reader sees who the words were written for, and that the figures are TTLab's own (30 Nov).
  const aiSection = wantAI
    ? _aiPlaceholder('body', flMsg('ui.rpt.exec_summary', null, "Executive summary")).replace('</h2>', `</h2><p class="muted" style="font-style:normal;margin:-4px 0 6px">${flMsg('ui.rpt.written_ai_pre', null, "Written by AI for ")}${_rEsc(({ internal: flMsg('ui.rpt.aud_team_internal', null, "the internal team"), management: flMsg('ui.rpt.aud_team_management', null, "management"), client: flMsg('ui.rpt.aud_team_client', null, "the client"), regulatory: flMsg('ui.rpt.aud_team_regulatory', null, "a regulatory reviewer") })[opts.audience] || flMsg('ui.rpt.aud_team_internal', null, "the internal team"))}${flMsg('ui.rpt.written_ai_suf', null, " 撰写。")} ${flMsg('ui.rpt.every_figure_pre', null, "Every figure in this report is computed by ")}TTLab.</p>`)
      + aiExtras.map(b => _aiPlaceholder(b.id, b.heading)).join('')
    : '';
  const body = aiSection + sections.map(s => `<section>${s.title ? `<h2>${_rEsc(s.title)}</h2>` : ''}${s.html}</section>`).join('');
  const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${_rEsc(spec.title || flMsg('ui.test.col_report', null, "Report"))}: ${_rEsc(name)}</title><style>${_REPORT_CSS}${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}</style></head>
    <body>
      ${_rptHeadHtml(spec.title || flMsg('ui.test.col_report', null, "Report"), name + (rec.uid && rec.uid !== name ? ' (' + rec.uid + ')' : ''), (wantAI || _rHideCost) ? [detailLabel, flMsg('ui.rpt.for_pre', null, "For ") + audLabel.toLowerCase()] : [detailLabel])}
      ${typeof flRestrictedMarkHtml === 'function' ? flRestrictedMarkHtml(opts.markRecords || [rec]) : ''}
      ${opts.leftOut ? `<div class="rpt-left-out" style="margin:0 0 12px;padding:6px 10px;border:1px dashed var(--dk-line, #cbd5e1);border-radius:6px;font-size:12px;color:var(--dk-muted, #64748b)">${opts.leftOut} ${flMsg('ui.rpt.left_out_suf', null, "records from restricted projects are left out. Only the owner and lab managers can include them in this workspace.")}</div>` : ''}
      ${body}
      ${typeof flSignatureBlockHtml === 'function' ? flSignatureBlockHtml(opts.markRecords || [rec]) : ''}
      <div class="rpt-foot">${_rptFootText()}</div>
    </body></html>`;

  const idoc = _reportShow(name, doc, _reportFor && _reportFor.rec === rec ? _reportFor : null);
  if (wantAI) _reportRunAI(spec, facts, idoc, opts, aiExtras);
}

// ---- View reports: Compare Results, Stability, Test Analytics (Pro, 0205) ----
// The letterhead, the view's title and settings, then what the view shows: its insights (all of them, folded or
// not), the chart as an image, and its tables as they stand on screen.
const _REPORT_VIEW_CSS = `
  .rpt-ins{margin:4px 0;padding-left:22px;font-size:13px;line-height:1.55}
  .rpt-ins li{margin:0 0 6px;padding-left:2px;break-inside:avoid}
  .rpt-ins li *{background:none!important;border:0!important;padding:0!important}
  .rpt-chart{margin:4px 0;break-inside:avoid}
  .rpt-chart-t{font-size:11px;font-weight:700;margin:0 0 4px}.rpt-chart-html{font-size:11px}
  .rpt-chart img{display:block;width:100%;height:auto;border:1px solid #999;border-radius:2px}
  .rpt-view{font-size:12px;overflow:visible}
  .rpt-chosen{font-weight:600;color:#111;margin:0 10px 0 4px}
  .rpt-nw,.rpt-view .rpt-nw{white-space:nowrap!important}
  body:not(.rpt-round) .rpt-view *{border-radius:min(2px, var(--rpt-r, 2px))!important;box-shadow:none!important}
  body.rpt-round .rpt-flat{background:var(--rpt-bg)!important;border-color:transparent!important}
  /* TTLab style on a copied view's tables: no vertical or top rules, soft row lines (the cells' own grid comes inline). */
  body.rpt-round .rpt-view th,body.rpt-round .rpt-view td{border-left-color:transparent!important;border-right-color:transparent!important;border-top-color:transparent!important}
  body.rpt-round .rpt-view td{border-bottom-color:#eceef1!important}
  .rpt-view table{table-layout:auto}
  .rpt-view img:not(.rpt-cimg){display:none}
  .rpt-view [hidden]{display:none}
  /* A long table starts where it falls and breaks between rows: kept whole, it left the page above it empty. */
  .rpt-long table{break-inside:auto}.rpt-long tr,.rpt-long .stab-tp tbody{break-inside:avoid}
  .rpt-view th,.rpt-view td,.rpt-view th *,.rpt-view td *{white-space:normal!important;overflow:visible!important;text-overflow:clip!important;max-width:none!important}
  .rpt-view a,.rpt-view span{white-space:normal!important;text-overflow:clip!important}
  /* A label the screen crops (data-tip-cropped: the full name is in its tip) wraps on paper instead of running into the bar beside it. */
  .rpt-view [data-tip-cropped]{white-space:normal!important;overflow-wrap:anywhere;flex-shrink:0}
  .rpt-wide table{font-size:9.5px}/* Breaks only inside a word that fits nowhere: "anywhere" let columns shrink below their words, so "10.22" printed
     as "10.2" over "2" and "Viscosity" as "Viscos" over "ity" (29 Nov). */
  .rpt-wide th,.rpt-wide td{padding:3px 4px!important;white-space:normal;overflow-wrap:break-word;font-size:9.5px!important}
  .rpt-wide th[data-tip-cropped]{overflow-wrap:break-word}
  /* Compare's table comes with the screen's fixed column widths: 25 items made it 4,000px on a 900px page. Even columns here,
     and from 10 columns on a landscape page, names sideways, values small. */
  /* 20+ columns (Coverage, Time points): no natural width fits a page. Even columns on a landscape page, names sideways,
     numbers whole: Coverage's 55 columns came out one letter per line, Time points ran off the edge. */
  .rpt-part{font-size:10px;font-weight:700;margin:0 0 3px;break-after:avoid}
  .rpt-part-box{margin:0 0 14px}
  .rpt-parts{page:rpt-land}
  @page rpt-fit{size:landscape;margin:10mm}
  .rpt-fit{page:rpt-fit}
  .rpt-fit table{table-layout:fixed!important;width:100%!important;min-width:0!important}
  .rpt-fit th,.rpt-fit td{width:auto!important;min-width:0!important;padding:2px 1px!important;font-size:6.5pt!important;line-height:1.2;overflow-wrap:normal!important;word-break:normal!important}
  .rpt-fit td *{font-size:inherit!important;padding:0!important}
  /* A value wider than its column wraps rather than running over the next one. */
  .rpt-fit td,.rpt-fit td *{overflow-wrap:anywhere!important}
  .rpt-fit{overflow:hidden}
  .rpt-fit tr>:first-child{width:11%!important;overflow-wrap:break-word!important;padding-left:3px!important}
  .rpt-fit thead th:not(:first-child){writing-mode:vertical-rl;transform:rotate(180deg);vertical-align:bottom;text-align:left!important}
  .rpt-fit thead th:not(:first-child) *{display:inline!important}
  .rpt-fit [data-rpt-lead="3"] tr>:nth-child(2),.rpt-fit [data-rpt-lead="3"] tr>:nth-child(3){width:8%!important;overflow-wrap:break-word!important}
  .rpt-fit [data-rpt-lead="3"] thead th:nth-child(-n+3){writing-mode:horizontal-tb;transform:none}
  .stab-ap *{white-space:normal!important;overflow-wrap:anywhere;min-width:0}
  .rpt-matrix>div{margin:0!important}
  .rpt-matrix [data-resize-key]{display:none!important}
  .rpt-matrix table{table-layout:fixed!important;width:100%!important;min-width:0!important}
  .rpt-matrix th,.rpt-matrix td{width:auto!important;min-width:0!important;position:static!important;overflow-wrap:break-word!important;padding:4px 5px!important}
  .rpt-matrix th *,.rpt-matrix td *{overflow-wrap:break-word!important}
  .rpt-matrix th>*{flex-wrap:wrap!important}
  .rpt-matrix tr>:first-child{width:16%!important}
  @page rpt-land{size:landscape}
  .rpt-wide .rpt-matrix{page:rpt-land}
  .rpt-wide .rpt-matrix th,.rpt-wide .rpt-matrix td{padding:3px 2px!important;font-size:7pt!important;line-height:1.25}
  .rpt-wide .rpt-matrix td *{font-size:inherit!important}
  .rpt-wide .rpt-matrix tr>:first-child{width:12%!important}
  .rpt-wide .rpt-matrix thead th:not(:first-child){writing-mode:vertical-rl;transform:rotate(180deg);vertical-align:bottom;text-align:left!important}
  .rpt-wide .rpt-matrix thead th:not(:first-child) *{display:inline!important}
`;
// An insight's words without its on-screen actions ("Show on chart", "Hide from chart").
function _rptNoControls(html) {
  const t = document.createElement('template'); t.innerHTML = String(html || '');
  t.content.querySelectorAll('[onclick], .tc-cov-toggle, button, input, select').forEach(n => n.remove());
  t.content.querySelectorAll('details').forEach(x => x.setAttribute('open', ''));   // a fold-out prints open (in flow)
  return t.innerHTML;
}
function flViewReportInsightsHtml(list) {
  const rows = (list || []).filter(f => f && f.html && !f.note);
  if (!rows.length) return '';
  // Most severe first, numbered so a review can say "finding 2"; words only, no icon or colored box.
  const ord = rows.slice().sort((a, b) => (a.severity == null ? 9 : a.severity) - (b.severity == null ? 9 : b.severity));
  return `<ol class="rpt-ins">${ord.map(f => `<li>${_rptNoControls(f.html)}</li>`).join('')}</ol>`;
}
// A canvas as an image, on its theme's background (a dark chart keeps its dark box; its labels are light).
// For black and white, a chart's series must differ by line and marker, not hue: redraw it once that way.
const _RPT_DASH = [[], [6, 4], [2, 3], [10, 3, 2, 3], [1, 3], [12, 5]];
const _RPT_POINT = ['circle', 'rect', 'triangle', 'rectRot', 'crossRot', 'star'];
function flViewReportCanvasBwSrc(cv) {
  const ch = (typeof Chart !== 'undefined' && Chart.getChart) ? Chart.getChart(cv) : null;
  if (!ch || !ch.data || !Array.isArray(ch.data.datasets) || ch.data.datasets.length < 2) return '';
  const keep = ch.data.datasets.map(d => ({ borderDash: d.borderDash, pointStyle: d.pointStyle, pointRadius: d.pointRadius }));
  try {
    ch.data.datasets.forEach((d, i) => {
      d.borderDash = _RPT_DASH[i % _RPT_DASH.length];
      d.pointStyle = _RPT_POINT[i % _RPT_POINT.length];
      if (!(d.pointRadius >= 3)) d.pointRadius = 3.5;
    });
    ch.update(flMsg('ui.test.none', null, "none"));
    return flViewReportCanvasSrc(cv);
  } catch (_) { return ''; }
  finally {
    try { ch.data.datasets.forEach((d, i) => Object.assign(d, keep[i])); ch.update(flMsg('ui.test.none', null, "none")); } catch (_) {}
  }
}
function flViewReportCanvasSrc(cv) {
  if (!cv || !cv.width || !cv.height) return '';
  try {
    const dark = typeof _testDarkMode !== 'undefined' && _testDarkMode;
    const out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
    const ctx = out.getContext('2d');
    // A report is a white page. A chart drawn for Dark goes onto it with its lightness flipped and its hues kept:
    // light text and grid turn dark, the series keep their colors (17 Nov: a dark slab in a light report). Where
    // the browser has no canvas filter, the chart keeps its dark ground as before.
    const flip = dark && typeof ctx.filter === 'string';
    ctx.fillStyle = dark && !flip ? '#0f172a' : '#ffffff'; ctx.fillRect(0, 0, out.width, out.height);
    if (flip) ctx.filter = 'invert(1) hue-rotate(180deg)';
    ctx.drawImage(cv, 0, 0);
    return out.toDataURL('image/png');
  } catch (_) { return ''; }
}
function flViewReportChartHtml(root) {
  const el = typeof root === 'string' ? document.querySelector(root) : root;
  if (!el) return '';
  const imgs = [...el.querySelectorAll('canvas')].filter(c => c.offsetWidth > 40 && c.offsetHeight > 40).map(c => ({ src: flViewReportCanvasSrc(c), bw: flViewReportCanvasBwSrc(c) })).filter(x => x.src);
  if (imgs.length) return imgs.map(x => `<div class="rpt-chart"><img class="rpt-cimg" src="${x.src}"${x.bw ? ` data-bw="${x.bw}" data-color="${x.src}"` : ''} alt=""></div>`).join('');
  // A chart drawn in markup, not on a canvas (Spec compliance, the tile views): the report takes a copy of it
  // (17 Nov: Compare Results' report promised a chart and had none).
  const host = el.querySelector('.viz-canvas-host');
  if (!host || !host.offsetHeight || !host.textContent.trim()) return '';
  const title = el.querySelector('.viz-print-title');
  return `<div class="rpt-chart rpt-chart-html">${title && title.textContent.trim() ? `<div class="rpt-chart-t">${_rEsc(title.textContent.trim())}</div>` : ''}${_rptChartCopy(host)}</div>`;
}
// The copy keeps what the table clone drops: the drawn markers (hidden from readers) and the clipping that holds an
// open-ended band inside its track.
function _rptChartCopy(host) {
  const c = host.cloneNode(true);
  c.querySelectorAll('script, style, canvas, button, input, select, textarea, [data-no-report]').forEach(n => n.remove());
  [c, ...c.querySelectorAll('*')].forEach(n => {
    [...n.attributes].forEach(a => { if (/^on/i.test(a.name) || ['id', 'href', 'class', 'data-tip'].includes(a.name)) n.removeAttribute(a.name); });
    if (!n.style) return;
    if (/auto|scroll/.test(n.style.overflow)) n.style.overflow = 'hidden';
    if (n.style.position === 'absolute' && /%$/.test(n.style.left) && /%$/.test(n.style.width)) n.style.maxWidth = `calc(100% - ${n.style.left})`;   // a band stays in its track
    ['min-height', 'flex', 'transition'].forEach(k => n.style.removeProperty(k));
  });
  return c.outerHTML;
}
function _rptUnwind(n) {
  if (!n.style) return;
  ['max-height', 'overflow', 'overflow-x', 'overflow-y'].forEach(k => n.style.removeProperty(k));
  if (n.classList) n.classList.remove('fl-freeze', 'fl-freeze-col');   // a frozen table's box: on paper, all of it
  if (n.tagName === 'TH') n.style.removeProperty('transform');   // its header's follow-the-page shift
  if (n.style.position !== 'sticky') return;
  // A frozen column's set width, fill and edge are for scrolling; on paper the table sizes it.
  if (n.style.left) ['width', 'min-width', 'max-width', 'background', 'box-shadow'].forEach(k => n.style.removeProperty(k));
  ['position', 'top', 'left', 'z-index'].forEach(k => n.style.removeProperty(k));
}
// A table with lead columns (data-rpt-lead: Time points' Formula / Condition / Next) and more data columns than a
// landscape page can show legibly is cut into parts by column, each part repeating the lead columns under a line that
// says which columns it holds (62h; held since 46k, "only past ~22 time points"). Up to RPT_SPLIT_OVER it stays one
// table, as before. Parts are even: 40 columns make 3 of 14, 13, 13, not 16, 16, 8.
const RPT_SPLIT_OVER = 22, RPT_SPLIT_SIZE = 16;
function _rptSplitWide(c) {
  let did = false;
  // A table names its label columns with data-rpt-lead; one that doesn't keeps its first column as the label
  // (or its leading row-header cells), so any wide matrix splits into readable parts instead of squeezing (18w).
  c.querySelectorAll('table').forEach(tb => {
    let lead = parseInt(tb.getAttribute('data-rpt-lead'), 10) || 0;
    if (!tb.hasAttribute('data-rpt-lead')) {
      const r = tb.querySelector('tbody tr') || tb.querySelectorAll('tr')[1];
      lead = 1;
      if (r) { let k = 0; while (r.children[k] && r.children[k].tagName === 'TH') k++; lead = Math.max(1, k); }
    }
    const rows = [...tb.querySelectorAll('tr')];
    const n = Math.max(0, ...rows.map(tr => tr.children.length)) - lead;
    if (!(lead > 0) || n <= RPT_SPLIT_OVER) return;
    if (rows.some(tr => tr.children.length !== lead + n || [...tr.children].some(td => td.colSpan > 1 || td.rowSpan > 1))) return;   // a ragged or merged table is left whole
    const parts = Math.ceil(n / RPT_SPLIT_SIZE), size = Math.ceil(n / parts);
    const head = tb.querySelector('thead tr') || rows[0];
    const label = i => (head.children[i] ? head.children[i].textContent : '').replace(/\s+/g, ' ').trim();
    const out = [];
    for (let p = 0; p < parts; p++) {
      const a = lead + p * size, b = Math.min(lead + n, a + size);
      if (a >= b) break;
      const t = tb.cloneNode(true);
      t.querySelectorAll('tr').forEach(tr => [...tr.children].forEach((cell, i) => { if (i >= lead && (i < a || i >= b)) cell.remove(); }));
      const cap = document.createElement('div');
      cap.className = 'rpt-part';
      cap.textContent = `${flMsg('ui.rpt.part_title', { p: p + 1, parts }, "Part {{p}} of {{parts}}: ")}${label(a)}${b - a > 1 ? flMsg('ui.rpt.part_to', null, " to ") + label(b - 1) : ''}`;
      const box = document.createElement('div');
      box.className = 'rpt-part-box';
      box.append(cap, t);
      out.push(box);
    }
    tb.replaceWith(...out);
    did = true;
  });
  return did;
}
// The browser's own Print of a view (not the report) gets the same split: made when the print starts, beside the
// table it replaces on paper, and taken away when the print ends. The screen never shows it (css: .fl-print-parts).
if (typeof window !== 'undefined' && window.addEventListener) {
  const clear = () => {
    document.querySelectorAll('.fl-print-parts').forEach(n => n.remove());
    document.querySelectorAll('.fl-print-split').forEach(n => n.classList.remove('fl-print-split'));
  };
  window.addEventListener('beforeprint', () => { try {
    clear();
    document.querySelectorAll('table[data-rpt-lead]').forEach(tb => {
      if (!tb.offsetParent) return;   // not on screen: not in this print
      const box = document.createElement('div');
      box.className = 'fl-print-parts';
      box.appendChild(tb.cloneNode(true));
      if (!_rptSplitWide(box)) return;
      tb.classList.add('fl-print-split');
      tb.after(box);
    });
  } catch (_) {} });
  window.addEventListener('afterprint', () => { try { clear(); } catch (_) {} });
}
// What an element shows, for the report: controls, menus and icons out; scroll boxes unwound; canvases as images.
const RPT_LONG_ROWS = 15;   // past this a table breaks across pages instead of moving whole
function flViewReportCloneHtml(root) {
  const el = typeof root === 'string' ? document.querySelector(root) : root;
  if (!el) return '';
  const srcCanvases = [...el.querySelectorAll('canvas')];
  const srcSelects = [...el.querySelectorAll('select')];
  const c = el.cloneNode(true);
  // A dropdown prints what is chosen, and a segmented toggle its pressed option: "Parameter Viscosity", not
  // "Parameter" with nothing after it (27 Nov). Removed further down only if nothing is chosen.
  [...c.querySelectorAll('select')].forEach((sel, i) => {
    const src = srcSelects[i], o = src && src.options[src.selectedIndex];
    const t = o ? o.text.trim() : '';
    if (!t) return;
    const sp = document.createElement('span'); sp.className = 'rpt-chosen'; sp.textContent = t; sel.replaceWith(sp);
  });
  c.querySelectorAll('.fl-ppick-trig').forEach(b => {   // the custom pickers (Parameter): their label is the choice
    const nm = b.querySelector('.fl-ppick-nm');   // the name, not its reading count
    const t = (nm || b).textContent.replace(/\s+/g, ' ').trim();
    if (!t) return;
    const sp = document.createElement('span'); sp.className = 'rpt-chosen'; sp.textContent = t; b.replaceWith(sp);
  });
  c.querySelectorAll('.asm-toggle-group, .stab-seg, .fl-seg-group').forEach(g => {
    const on = g.querySelector('.on, [aria-pressed="true"], [aria-selected="true"]');
    const t = on ? on.textContent.replace(/\s+/g, ' ').trim() : '';
    if (!t) return;
    const sp = document.createElement('span'); sp.className = 'rpt-chosen'; sp.textContent = t; g.replaceWith(sp);
  });
  [...c.querySelectorAll('canvas')].forEach((cv, i) => {
    const src = flViewReportCanvasSrc(srcCanvases[i]);
    if (!src) { cv.remove(); return; }
    const bw = flViewReportCanvasBwSrc(srcCanvases[i]);
    const img = document.createElement('img'); img.className = 'rpt-cimg'; img.src = src;
    if (bw) { img.setAttribute('data-bw', bw); img.setAttribute('data-color', src); } img.style.cssText = 'display:block;max-width:100%;height:auto';
    cv.replaceWith(img);
  });
  // A button that IS the content (a Time points cell's ✓ or value) stays as its text, colors kept.
  c.querySelectorAll('button[data-rpt-keep]').forEach(b => {
    const sp = document.createElement('span');
    sp.innerHTML = b.innerHTML; sp.style.cssText = b.style.cssText; sp.style.display = 'inline-block';
    ['cursor', 'font-size', 'min-width'].forEach(k => sp.style.removeProperty(k)); sp.style.padding = '1px 3px';   // the table's print size
    b.replaceWith(sp);
  });
  // Pass and fail marks are drawn icons, hidden from readers: on paper they are the plain signs (17 Nov: a report's
  // results table lost every mark, so a failing value read like any other).
  c.querySelectorAll('.fl-check[aria-hidden], .fl-cross[aria-hidden]').forEach(n => n.replaceWith(document.createTextNode(n.classList.contains('fl-cross') ? '✗' : '✓')));
  // A middle-cut name (fl-mid) drops the space between its halves and shows it as padding; on paper it is the whole
  // name as plain text ("Dry film thickness", not "Dry filmthickness").
  c.querySelectorAll('.fl-mid').forEach(m => {
    const a = m.querySelector('.fl-mid-a'), b = m.querySelector('.fl-mid-b');
    m.replaceWith(document.createTextNode((a ? a.textContent : '') + (b ? (b.classList.contains('fl-mid-tight') ? '' : ' ') + b.textContent : '')));
  });
  c.querySelectorAll('[style*="background"]').forEach(n => {
    const bg = n.style.background || n.style.backgroundColor;
    if (!bg || /gradient|url\(/.test(bg)) return;   // a bar's stripes stay
    const words = [...n.childNodes].some(k => k.nodeType === 3 && k.textContent.trim()) || n.children.length > 0 && n.textContent.trim().length > 0 && !/%/.test(n.style.width || '');
    if (!words) return;   // an empty bar or swatch keeps its fill: it is the drawing
    // A box holding a table drops its fill: its cells carry their own, and a white wrapper painted the gap between
    // sheets where a long table breaks (29 Nov).
    if (!n.matches('table, thead, tbody, tfoot, tr, th, td') && n.querySelector('table')) { n.style.removeProperty('background'); n.style.removeProperty('background-color'); return; }
    n.style.setProperty('--rpt-bg', bg);
    n.classList.add('rpt-flat');
    n.style.removeProperty('background'); n.style.removeProperty('background-color');
    // A box of words gets a thin border; a table part, or a box holding a table, doesn't (its cells are ruled, and
    // a frame around a whole table ran down through the gap between pages).
    if (!n.matches('table, thead, tbody, tfoot, tr, th, td') && !n.querySelector('table')) n.style.setProperty('border', '1px solid #999');
  });
  // A fold-out (<details>) prints open: closed, its list was drawn over what follows instead of pushing it down.
  c.querySelectorAll('details').forEach(x => x.setAttribute('open', ''));
  c.querySelectorAll('[data-rpt-only]').forEach(n => n.style.removeProperty('display'));   // what the screen leaves to hover
  c.querySelectorAll('button, input, select, textarea, .fl-menu, .fl-tri, script, style, [data-no-report], [aria-hidden="true"]').forEach(n => n.remove());
  c.querySelectorAll('*').forEach(n => {
    [...n.attributes].forEach(a => { if (/^on/i.test(a.name) || ['id', 'href', 'draggable', 'contenteditable'].includes(a.name)) n.removeAttribute(a.name); });   // a print has no links to follow
    _rptUnwind(n);
  });
  _rptUnwind(c);
  c.removeAttribute('id');
  const parts = _rptSplitWide(c);
  const cols = Math.max(0, ...[...c.querySelectorAll('tr')].map(tr => tr.children.length));
  const long = [...c.querySelectorAll('table')].some(t => t.querySelectorAll('tr').length > RPT_LONG_ROWS);
  return `<div class="rpt-view${long ? ' rpt-long' : ''}${cols > 9 ? ' rpt-wide' : ''}${parts ? ' rpt-parts' : cols >= 20 && !c.classList.contains('rpt-matrix') ? ' rpt-fit' : ''}">${c.outerHTML}</div>`;
}
// o: { title, kicker, meta: [[label, text]], sections: [{ title, html }], records }
function flViewReportOpen(o) {
  if (typeof hasFeature === 'function' && !hasFeature('export.brandedReport')) { if (typeof proUpsell === 'function') proUpsell('export.brandedReport'); return null; }
  const genAt = new Date().toLocaleString();
  const meta = (o.meta || []).filter(m => m && m[1] != null && String(m[1]).trim());
  const head = t => t === flMsg('ui.rpt.insights', null, "Insights") ? flMsg('ui.rpt.findings', null, "Findings") : t;   // a document states findings
  const body = (o.sections || []).filter(x => x && x.html).map(x => `<section>${x.title ? `<h2>${_rEsc(head(x.title))}</h2>` : ''}${x.html}</section>`).join('');
  const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${_rEsc(o.title)}${o.subject ? ': ' + _rEsc(o.subject) : ''}</title><style>${_REPORT_CSS}${_REPORT_VIEW_CSS}${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}${/rpt-wide/.test(body) ? '@page{size:landscape}' : ''}</style></head>
    <body>
      ${_rptHeadHtml(o.title, o.subject || '')}
      ${_rFacts(meta)}
      ${o.records && typeof flRestrictedMarkHtml === 'function' ? flRestrictedMarkHtml(o.records) : ''}
      ${body}
      <div class="rpt-foot">${_rptFootText()}</div>
    </body></html>`;
  return _reportShow(o.subject ? o.title + ', ' + o.subject : o.title, doc);
}

// The free Print / PDF of a view (29 Nov): the same cleaned copy as the branded report, without the letterhead or
// the preview, printed from a hidden frame. Printing the app page itself hid the sidebar and top bar and turned the
// screen into a full-page copy behind the print dialog, with the filter bar and mode buttons on the paper.
// o: { title, subject, meta: [[label, text]], html or sections: [{ title, html }] (a branded report's own), records }
function flPlainPrint(o) {
  const meta = (o.meta || []).filter(m => m && m[1] != null && String(m[1]).trim());
  const head = t => t === flMsg('ui.rpt.insights', null, "Insights") ? flMsg('ui.rpt.findings', null, "Findings") : t;
  o = Object.assign({}, o, { html: o.html || (o.sections || []).filter(x => x && x.html).map(x => `<section>${x.title ? `<h2>${_rEsc(head(x.title))}</h2>` : ''}${x.html}</section>`).join('') });
  const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${_rEsc(o.title)}</title><style>${_REPORT_CSS}${_REPORT_VIEW_CSS}${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}${/rpt-wide/.test(o.html || '') ? '@page{size:landscape}' : ''}</style></head>
    <body class="${_rptSerifOn() ? '' : 'rpt-sys'}${_rptRoundOn() ? ' rpt-round' : ''}">
      <div class="rpt-head"><div class="rpt-title">${_rEsc(o.title)}</div>${o.subject ? `<div class="rpt-subject">${_rEsc(o.subject)} · ${_rEsc(date)}</div>` : ''}<div class="rpt-rule"></div></div>
      ${meta.length ? `<dl class="facts">${meta.map(([k, v]) => `<dt>${_rEsc(k)}</dt><dd>${_rEsc(v)}</dd>`).join('')}</dl>` : ''}
      ${o.records && typeof flRestrictedMarkHtml === 'function' ? flRestrictedMarkHtml(o.records) : ''}
      ${o.html || ''}
    </body></html>`;
  try { _flPendingMark = null; } catch (_) {}   // the gate's mark is on this paper already, not left for a page print
  const prev = document.getElementById('fl-plain-print'); if (prev) prev.remove();
  const fr = document.createElement('iframe');
  fr.id = 'fl-plain-print'; fr.setAttribute('aria-hidden', 'true'); fr.tabIndex = -1;
  fr.style.cssText = 'position:fixed;left:-10000px;top:0;width:1100px;height:800px;border:0;visibility:hidden';
  document.body.appendChild(fr);
  const idoc = fr.contentDocument; idoc.open(); idoc.write(doc); idoc.close();
  try { _rptKeepDates(idoc); } catch (_) {}
  // "Save as PDF" names the file from the top document's title.
  const origTitle = document.title, titleEl = document.querySelector('head > title');
  const printName = `${String(o.title || 'print').replace(/[\\/:*?"<>|]+/g, '-')}${o.subject ? ' - ' + String(o.subject).replace(/[\\/:*?"<>|]+/g, '-') : ''}-${flTodayIso()}`;
  const restore = () => { document.title = origTitle; if (titleEl) titleEl.textContent = origTitle; };
  const go = () => {
    document.title = printName; if (titleEl) titleEl.textContent = printName;
    try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (_) {}
    restore();
    setTimeout(() => { try { fr.remove(); } catch (_) {} }, 1000);
  };
  const imgs = [...idoc.images].filter(i => !i.complete);   // chart images first
  if (!imgs.length) setTimeout(go, 50);
  else { let left = imgs.length; const one = () => { if (--left === 0) setTimeout(go, 50); }; imgs.forEach(i => { i.addEventListener('load', one, { once: true }); i.addEventListener('error', one, { once: true }); }); setTimeout(() => { if (left > 0) { left = -1; go(); } }, 3000); }
  return idoc;
}

// Stream a grounded executive summary from the AI provider into the report's AI block.
// FACTS ONLY: the model is told to invent nothing — the exact numbers already
// live in the deterministic sections; this is just the narrative around them.
const _REPORT_AUDIENCE_TONE = {
  internal:   flMsg('ui.rpt.w14_tone_internal', null, "The audience is the internal R&D team — candid and technical; name risks and open questions plainly."),
  management: flMsg('ui.rpt.w14_tone_management', null, "The audience is management — lead with status, cost, timeline, and risk; be concise and decision-oriented; minimal jargon."),
  client:     flMsg('ui.rpt.w14_tone_client', null, "The audience is an external client — polished and professional; confident but honest; avoid internal-only jargon and speculation."),
  regulatory: flMsg('ui.rpt.w14_tone_regulatory', null, "The audience is a regulatory reviewer — formal, precise, and conservative; state only what the facts support; no speculation or marketing language."),
};

// Stream one grounded AI block (executive summary, performance assessment, …)
// into its placeholder element. Caret while streaming; graceful error text.
// AI text as paragraphs: each line break the model writes starts a new one, with space between (30 Nov, Jun: "Report
// should add a line between paragraphs right?"; a single newline ran two paragraphs together under pre-wrap).
function _rParas(text) {
  const parts = String(text || '').split(/\n+/).map(x => x.trim()).filter(Boolean);
  return parts.map(x => `<p class="rpt-para">${_rEsc(x)}</p>`).join('');
}
async function _reportStreamBlock(el, key, sys, context, label) {
  if (!el || !context) { if (el) el.parentElement.style.display = flMsg('ui.test.none', null, "none"); return; }
  try {
    let started = false;
    // NOTE: _aiStreamSSE delivers the FULL running text to onToken (not a
    // delta), so SET it — don't accumulate (that duplicated the summary).
    const finalText = await callAiAPI(key, sys, [{ role: 'user', content: context }], null, (full) => {
      if (!started) { started = true; el.classList.remove('rpt-ai-body'); }   // clear the shimmer/fade
      el.innerHTML = (_rParas(full) || '<p class="rpt-para"></p>').replace(/<\/p>$/, '<span class="rpt-caret"></span></p>');   // caret → reads as "typing"
    });
    el.innerHTML = _rParas(finalText) || _rParas(flMsg('ui.rpt.nothing_returned', null, "(Nothing returned.)"));       // drop the caret when done
  } catch (e) {
    el.innerHTML = `<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.rpt.ai_unavail_pre', null, "AI ")}${_rEsc(label)}${flMsg('ui.rpt.ai_unavail_mid', null, " unavailable: ")}${_rEsc(e.message || String(e))}${flMsg('ui.rpt.ai_unavail_suf', null, ". The report below is complete.")}</span>`;
  }
}

async function _reportRunAI(spec, facts, idoc, opts, aiExtras) {
  const status = document.getElementById('fl-report-status');
  const setStatus = (html) => { if (status) { status.innerHTML = html || ''; status.style.display = html ? 'inline-flex' : flMsg('ui.test.none', null, "none"); } };
  const spin = '<span class="sp" style="width:12px;height:12px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;display:inline-block;animation:rspin .7s linear infinite"></span>';
  // Ensure the spinner keyframes exist in the PARENT doc too (the toolbar lives there).
  if (status && !document.getElementById('fl-report-kf')) {
    const kf = document.createElement('style'); kf.id = 'fl-report-kf';
    kf.textContent = '@keyframes rspin{to{transform:rotate(360deg)}}';
    document.head.appendChild(kf);
  }
  const key = getGeminiKey();
  const detail = opts.detail || 'medium';
  const length = detail === 'low' ? flMsg('ui.rpt.len_2_3_sentences', null, "to 2–3 sentences")
    : detail === 'high' ? flMsg('ui.rpt.len_1_2_paragraphs', null, "to 1–2 short paragraphs") : flMsg('ui.rpt.len_1_paragraph', null, "to one short paragraph");
  const tone = _REPORT_AUDIENCE_TONE[opts.audience] || _REPORT_AUDIENCE_TONE.internal;

  // 1. Executive summary (every spec).
  const execEl = idoc.getElementById('rpt-ai-body');
  let execCtx = '';
  try { execCtx = spec.aiContext(facts, detail) || ''; } catch (_) {}
  const execSys = flMsg('ui.rpt.w14_exec_sys', { tone, length }, "You are a formulation R&D analyst writing the EXECUTIVE SUMMARY of a report in TTLab (a formulation ELN/LIMS). {{tone}} Using ONLY the facts the user provides, write a concise executive summary in plain prose — no markdown headings or bullet lists. Cover: what this is and its current state; the most notable results, costs, or risks; and 2–3 concrete suggested next steps. Do NOT invent or estimate any number, name, ingredient, or result that is not in the facts; if something isn't given, don't mention it. Keep it {{length}}." );
  if (execEl && execCtx) {
    setStatus(spin + ' ' + _rptT('api.report_preview.writing_summary', 'Writing summary…'));
    await _reportStreamBlock(execEl, key, execSys, execCtx, 'summary');
  } else if (execEl) { execEl.parentElement.style.display = flMsg('ui.test.none', null, "none"); }

  // 2. Extra audience-aware narratives (e.g. performance assessment).
  for (const b of (aiExtras || [])) {
    const el = idoc.getElementById('rpt-ai-' + b.id);
    if (!el) continue;
    setStatus(spin + ' ' + _rptT('api.report_preview.writing_section', 'Writing {{section}}…', { section: (b.heading || 'section').toLowerCase() }));
    await _reportStreamBlock(el, key, b.sys, b.context, (b.heading || 'section').toLowerCase());
  }
  setStatus(_rptT('api.report_preview.ready', '✓ Report ready'));
  setTimeout(() => setStatus(''), 2500);
}

// ============================================================
// INSIGHTS LAYER — deterministic findings the report NARRATES.
// ------------------------------------------------------------
// The report should interpret, not just enumerate. These helpers compute the
// verdicts/rankings/risks in code (verifiable), then hand them to the AI as a
// findings list — the model phrases them for the audience, it never does the
// analysis, so no number is ever invented. Each finding:
//   { kind, sev: 'good'|'warn'|'bad'|'info', text, subject? }
function _rPct(n, d) { return d ? Math.round(100 * n / d) : 0; }

// Per-parameter pass tally over a set of tests → [{ name, pass, n, rate }].
function _rParamStats(tests) {
  const by = {};
  // Per-timepoint weighting: a parameter measured 2+ times in ONE report under
  // the same run condition (replicates) counts as ONE timepoint, passing iff
  // every reading passes — so replicates don't inflate the pass-rate denominator.
  (tests || []).forEach(t => {
    const tp = new Map();   // 'param|cond' -> { param, anyFail, anyEval }
    (t.measurements || []).forEach(m => {
      const st = (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '';
      if (st !== 'pass' && st !== 'fail') return;
      const param = (m.parameter || '').trim() || '—';
      const cond = (typeof _condSummary === 'function' ? _condSummary(m) : '') || '';
      const key = param + '|' + cond;
      const e = tp.get(key) || { param, anyFail: false };
      if (st === 'fail') e.anyFail = true;
      tp.set(key, e);
    });
    tp.forEach(e => {
      const P = by[e.param] || (by[e.param] = { pass: 0, n: 0 });
      P.n++; if (!e.anyFail) P.pass++;
    });
  });
  return Object.keys(by).map(k => ({ name: k, pass: by[k].pass, n: by[k].n, rate: _rPct(by[k].pass, by[k].n) }));
}

// Overall verdict + weak/standout parameters — shared by every spec.
function _rPerfFindings(evaluated, pass, tests) {
  const out = [];
  if (evaluated) {
    const r = _rPct(pass, evaluated);
    out.push({ kind: 'overall', sev: r >= 90 ? 'good' : r >= 75 ? 'warn' : 'bad',
      text: flMsg('ui.rpt.w14_overall_pass', { r, pass, evaluated }, "Overall pass rate {{r}}% ({{pass}} of {{evaluated}} evaluated results).") });
  } else {
    out.push({ kind: 'overall', sev: 'info', text: flMsg('ui.rpt.no_eval_results', null, "No test results have been evaluated yet.") });
  }
  // ANY parameter with a failure surfaces (a single fail among few tests must
  // not slip through — an 80% rate was previously excluded by a <80% cutoff).
  const params = _rParamStats(tests);
  params.filter(p => p.n - p.pass > 0).sort((a, b) => a.rate - b.rate).slice(0, 3).forEach(p =>
    out.push({ kind: 'weak-param', sev: p.rate < 60 ? 'bad' : 'warn', subject: p.name,
      text: `${flMsg('ui.rpt.w14_param_failed', { name: p.name, fail: p.n - p.pass, n: p.n, rate: p.rate }, "{{name}} 未通过 {{fail}} / {{n}} 项（通过率 {{rate}}%）。")}` }));
  const strong = params.filter(p => p.n >= 3 && p.rate === 100).sort((a, b) => b.n - a.n)[0];
  if (strong) out.push({ kind: 'strong-param', sev: 'good', subject: strong.name,
    text: `${flMsg('ui.rpt.w14_met_spec', { name: strong.name, pass: strong.pass, n: strong.n }, "{{name}} 在所有检测中均符合规格（{{pass}}/{{n}}）。")}` });
  return out;
}

// Batch-to-batch reproducibility of the most-measured parameter (CV of per-sample
// means) → a finding, or null when there aren't ≥2 series to compare.
function _rReproFinding(tests) {
  const tr = (typeof _rTopTrend === 'function') ? _rTopTrend(tests) : null;
  if (!tr || tr.series.length < 2) return null;
  const means = tr.series.map(s => s.points.reduce((a, p) => a + p.value, 0) / (s.points.length || 1));
  const mean = means.reduce((a, b) => a + b, 0) / means.length;
  if (!mean) return null;
  const sd = Math.sqrt(means.reduce((a, b) => a + (b - mean) * (b - mean), 0) / means.length);
  const cv = Math.round(100 * sd / Math.abs(mean));
  return { kind: 'reproducibility', sev: cv > 10 ? 'warn' : 'good', subject: tr.param,
    text: `${flMsg('ui.rpt.w14_repro_varies', { param: tr.param, cv, n: tr.series.length }, "{{param}} 在 {{n}} 个样品间波动 {{cv}}%，批间")}${cv > 10 ? flMsg('ui.rpt.spread_high', null, "spread is high") : flMsg('ui.rpt.is_consistent', null, "is consistent")}。` };
}

// Regulatory concerns on one or more formulas (restricted/banned/pending
// ingredients) → a finding, or null. Gated on the regulatory-status feature.
function _rRegFinding(formulas) {
  if (typeof formulationRegConcerns !== 'function') return null;
  if (typeof hasFeature === 'function' && !hasFeature('regulatory.status')) return null;
  const list = Array.isArray(formulas) ? formulas : [formulas];
  const all = [];
  list.forEach(fm => { if (!fm) return; try { (formulationRegConcerns(fm) || []).forEach(c => all.push(c)); } catch (_) {} });
  if (!all.length) return null;
  const banned = all.filter(c => c.status === 'banned');
  const ings = [...new Set(all.map(c => c.ingredient))];
  const lead = all[0];   // formulationRegConcerns sorts worst-first
  // A client or regulatory report names no ingredient (_rHideRecipe, 30 Nov: the finding and its next step named the
  // preservative after the composition was left out).
  const named = !(typeof _rHideRecipe !== 'undefined' && _rHideRecipe);
  return { kind: 'regulatory', sev: banned.length ? 'bad' : 'warn', subject: named ? ings.slice(0, 3).join(', ') : (ings.length === 1 ? flMsg('ui.rpt.that_ingredient', null, "that ingredient") : flMsg('ui.rpt.those_ingredients', null, "those ingredients")),
    text: `${flMsg('ui.rpt.w14_reg_concerns', { n: all.length, ings: ings.length, banned: banned.length ? flMsg('ui.rpt.w14_reg_banned', { n: banned.length }, "{{n}} 种禁用") : '', eg: named ? flMsg('ui.rpt.w14_reg_eg', { ingredient: lead.ingredient, status: lead.statusLabel, jurisdiction: lead.jurisdiction, region: lead.region ? ' (' + lead.region + ')' : '' }, "——例如 {{ingredient}} 在 {{jurisdiction}} 属于 {{status}}{{region}}") : '' }, "{{n}} 项法规关注点，涉及 {{ings}} 种原料{{banned}}{{eg}}。")}` };
}

// Per-FORMULA rollup for a project — the project's real depth axis. Each formula
// gets tests, pass rate, cost, and its own weakest parameter, so the report can
// RANK and compare them (the project analog of the per-parameter breakdown; each
// formula's own report drills into parameters).
function _rProjectFormulaStats(f) {
  const sampleForm = {};
  (f.samples || []).forEach(s => { sampleForm[s.id] = s.formulationId; });
  const byForm = {};
  (f.tests || []).forEach(t => { const fid = sampleForm[t.sampleId]; if (fid) (byForm[fid] || (byForm[fid] = [])).push(t); });
  return (f.forms || []).map(fm => {
    const tests = byForm[fm.id] || [];
    const roll = _rTestRollup(tests);
    const cost = _rPerKg(fm);
    const weakest = _rParamStats(tests).filter(p => p.n - p.pass > 0).sort((a, b) => a.rate - b.rate)[0] || null;
    return { name: fm.name || fm.uid || 'formula', status: fm.status || '—', evaluated: roll.evaluated, pass: roll.pass,
      rate: roll.evaluated ? _rPct(roll.pass, roll.evaluated) : null, cost, weakest };
  });
}

// The "Formula comparison" section — a ranked leaderboard (front-runner on top).
function _rProjectFormulaTable(f) {
  const stats = _rProjectFormulaStats(f);
  if (!stats.length) return null;
  stats.sort((a, b) => (b.rate == null ? -1 : b.rate) - (a.rate == null ? -1 : a.rate) || ((a.cost == null ? 1e9 : a.cost) - (b.cost == null ? 1e9 : b.cost)));
  const anyCost = stats.some(s => s.cost != null);
  const rows = stats.map(s => {
    const rateCell = s.rate == null ? '<span class="muted">' + flMsg('ui.viz.no_data', null, "no data") + '</span>'
      : `<span class="pill ${s.rate >= 90 ? 'ok' : s.rate >= 75 ? 'warn' : 'bad'}">${s.rate}%</span>`;
    const weak = s.weakest ? `${_rEsc(s.weakest.name)} (${s.weakest.pass}/${s.weakest.n})` : (s.evaluated ? flMsg('ui.rpt.no_failures', null, "No failures") : '—');
    return `<tr><td>${_rEsc(s.name)}</td><td>${_rEsc(s.status)}</td><td class="num">${s.evaluated || 0}</td><td>${rateCell}</td>${anyCost ? `<td class="num">${s.cost != null ? _rCost(s.cost) : '—'}</td>` : ''}<td>${weak}</td></tr>`;
  }).join('');
  return { title: flMsg('ui.rpt.formula_comparison', null, "Formula comparison"), html:
    `<table><thead><tr><th>${flMsg('ui.col.formula', null, "Formula")}</th><th>${flMsg('ui.col.status', null, "Status")}</th><th class="num">${flMsg('ui.col.results', null, "Results")}</th><th>${flMsg('ui.test.pass_rate', null, "Pass rate")}</th>${anyCost ? '<th class="num">' + flMsg('ui.rpt.col_cost_kg', null, "Cost per kg") + '</th>' : ''}<th>${flMsg('ui.rpt.w14_weakest_col', null, "Weakest parameter")}</th></tr></thead><tbody>${rows}</tbody></table>
     <p class="muted">${flMsg('ui.rpt.w14_rank_note', null, "按通过率排序——领先配方排在首位。各配方的单独报告会深入分析其参数。")}</p>` };
}

function _rProjectInsights(f) {
  const out = [];
  const sampleForm = {};                                  // sampleId → formulationId
  (f.samples || []).forEach(s => { sampleForm[s.id] = s.formulationId; });
  const byParam = {}, byForm = {}, failParamForms = {};   // failParamForms: param → Set(formulaIds it failed in)
  (f.tests || []).forEach(t => {
    const fid = sampleForm[t.sampleId];
    (t.measurements || []).forEach(m => {
      const st = (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '';
      if (st !== 'pass' && st !== 'fail') return;
      const pnm = (m.parameter || '').trim() || '—';
      const P = byParam[pnm] || (byParam[pnm] = { pass: 0, n: 0 }); P.n++; if (st === 'pass') P.pass++;
      if (fid) { const F = byForm[fid] || (byForm[fid] = { pass: 0, n: 0 }); F.n++; if (st === 'pass') F.pass++; }
      if (st === 'fail' && fid) (failParamForms[pnm] || (failParamForms[pnm] = new Set())).add(fid);
    });
  });

  // 1. Overall verdict.
  if (f.evaluated) {
    const r = _rPct(f.pass, f.evaluated);
    out.push({ kind: 'overall', sev: r >= 90 ? 'good' : r >= 75 ? 'warn' : 'bad',
      text: `Overall pass rate ${r}% (${f.pass} of ${f.evaluated} evaluated results).` });
  } else {
    out.push({ kind: 'overall', sev: 'info', text: flMsg('ui.rpt.no_eval_results', null, "No test results have been evaluated yet.") });
  }

  // 2. Weakest parameters (any failure surfaces — a single fail must not slip).
  const params = Object.keys(byParam).map(k => ({ name: k, ...byParam[k], rate: _rPct(byParam[k].pass, byParam[k].n) }));
  params.filter(p => p.n - p.pass > 0).sort((a, b) => a.rate - b.rate).slice(0, 3).forEach(p => {
    out.push({ kind: 'weak-param', sev: p.rate < 60 ? 'bad' : 'warn', subject: p.name,
      text: `${flMsg('ui.rpt.w14_param_failed', { n: p.n, fail: p.n - p.pass, name: p.name, rate: p.rate }, "{{name}} 未通过 {{fail}} / {{n}} 项（通过率 {{rate}}%）。")}` });
  });

  // 2b. Cross-formula systematic weakness: a parameter that FAILS in ≥2 formulas
  //     points to a shared root cause (raw material / method), not a one-off.
  Object.keys(failParamForms).filter(p => failParamForms[p].size >= 2)
    .sort((a, b) => failParamForms[b].size - failParamForms[a].size).slice(0, 2).forEach(p => {
      out.push({ kind: 'systematic', sev: 'bad', subject: p,
        text: flMsg('ui.rpt.w14_systematic', { p, n: failParamForms[p].size }, "{{p}} fails across {{n}} formulas — likely a shared root cause (raw material or method).") });
    });

  // 3. A standout parameter (all-pass, ≥3) — for positive framing.
  const strong = params.filter(p => p.n >= 3 && p.rate === 100).sort((a, b) => b.n - a.n)[0];
  if (strong) out.push({ kind: 'strong-param', sev: 'good', subject: strong.name,
    text: `${flMsg('ui.rpt.w14_met_spec', { n: strong.n, name: strong.name, pass: strong.pass }, "{{name}} 在所有检测中均符合规格（{{pass}}/{{n}}）。")}` });

  // 4. Front-runner formula (≥2 formulas with data).
  const formStats = Object.keys(byForm).map(fid => {
    const fm = (f.forms || []).find(x => x.id === fid) || {};
    const cost = _rPerKg(fm);
    return { id: fid, name: fm.name || fm.uid || 'formula', rate: _rPct(byForm[fid].pass, byForm[fid].n), n: byForm[fid].n, cost };
  });
  if (formStats.length >= 2) {
    const lead = formStats.slice().sort((a, b) => b.rate - a.rate || ((a.cost == null ? 1e9 : a.cost) - (b.cost == null ? 1e9 : b.cost)))[0];
    out.push({ kind: 'front-runner', sev: 'info', subject: lead.name,
      text: `${flMsg('ui.rpt.w14_front_runner', { name: lead.name, rate: lead.rate, n: lead.n, cost: lead.cost != null ? flMsg('ui.rpt.w14_front_runner_cost', { cost: _rCost(lead.cost) }, "，成本 {{cost}}/kg") : '' }, "{{name}} 暂居领先——{{n}} 项结果通过率 {{rate}}%{{cost}}。")}` });
  }

  // 5. Cost spread.
  const costs = (f.forms || []).map(_rPerKg).filter(c => c != null);
  if (costs.length >= 2) {
    const lo = Math.min(...costs), hi = Math.max(...costs);
    if (hi - lo > 0.005) out.push({ kind: 'cost', sev: 'info', text: flMsg('ui.rpt.w14_cost_range', { lo: _rCost(lo), hi: _rCost(hi) }, "Formula cost ranges {{lo}}–{{hi}}/kg across the project.") });
  }

  // 6. Coverage gaps — formulas with no test data.
  const tested = new Set(Object.keys(byForm));
  const untested = (f.forms || []).filter(fm => !tested.has(fm.id));
  if (untested.length) out.push({ kind: 'coverage', sev: 'warn', subject: untested.map(x => x.name || x.uid).join(', '),
    text: `${flMsg('ui.rpt.w14_no_test_formulas', { n: untested.length, total: f.forms.length, names: untested.map(x => x.name || x.uid).slice(0, 4).join(', '), more: untested.length > 4 ? '…' : '' }, "{{n}} / {{total}} 个配方尚无检测数据：{{names}}{{more}}。")}` });

  // 7. Batch-to-batch reproducibility on the most-measured parameter.
  const repro = _rReproFinding(f.tests); if (repro) out.push(repro);

  // 8. Regulatory concerns across the project's formulas.
  const reg = _rRegFinding(f.forms); if (reg) out.push(reg);

  return out;
}

// Deterministic next-step actions derived from findings — a non-AI fallback and
// the backbone the AI recommendations are grounded in. Generic across specs.
function _rNextSteps(findings) {
  const acts = [];
  findings.forEach(fi => {
    if (fi.kind === 'systematic') acts.push(flMsg('ui.rpt.w14_step_rootcause', { subject: fi.subject }, "Root-cause {{subject}} across formulas — it fails project-wide, so check the shared raw material or method." ));
    if (fi.kind === 'weak-param') acts.push(flMsg('ui.rpt.w14_step_investigate', { subject: fi.subject }, "Investigate {{subject}} failures and reformulate before scale-up." ));
    if (fi.kind === 'qc-fail') acts.push(flMsg('ui.rpt.w14_step_hold', { subject: fi.subject }, "Hold pending review — {{subject}} is out of spec on this batch." ));
    if (fi.kind === 'drift') acts.push(flMsg('ui.rpt.w14_step_monitor', { subject: fi.subject }, "Monitor {{subject}} — it is drifting over time; confirm it stays within spec." ));
    if (fi.kind === 'coverage') acts.push(flMsg('ui.rpt.w14_step_core_panel', null, "Run the core test panel on the untested item(s) to close the data gap." ));
    if (fi.kind === 'reproducibility' && fi.sev === 'warn') acts.push(flMsg('ui.rpt.w14_step_controls', { subject: fi.subject }, "Tighten process controls on {{subject}} to cut batch-to-batch variation." ));
    if (fi.kind === 'regulatory') acts.push(flMsg('ui.rpt.w14_step_regulatory', { subject: fi.subject }, "Resolve regulatory concerns on {{subject}} — identify compliant alternatives." ));
  });
  const lead = findings.find(fi => fi.kind === 'front-runner');
  if (lead) acts.push(flMsg('ui.rpt.w14_step_advance', { subject: lead.subject }, "Advance {{subject}} toward the next iteration or a pilot batch." ));
  if (!acts.length) {
    const ov = findings.find(fi => fi.kind === 'overall');
    acts.push(ov && ov.sev === 'good' ? flMsg('ui.rpt.w14_step_targets_met', null, "Performance targets are being met — prepare a pilot / scale-up batch.")
                                      : flMsg('ui.rpt.next_more_data', null, "Collect more test data to establish a performance baseline."));
  }
  return acts.slice(0, 5);
}

// Formulation findings: performance + cost + iteration/maturity + reproducibility
// + regulatory. (Per-version pass-rate deltas aren't in the data model — test
// results link to a sample, not a formula version — so "trajectory" summarises
// iteration count and current standing rather than inventing version-over-version deltas.)
// Per-version pass rate for a formula → [{ n, when, note, rate|null, est }] oldest→newest.
// Uses the frozen passRateSnapshot when present (cut at version-creation time);
// for older versions with no snapshot, ESTIMATES from tests dated on/before the
// cut (marked est) so version history still shows a trajectory retroactively.
function _rVersionRates(f) {
  const vers = (f.versions || []).slice().sort((a, b) => (a.versionNumber || 0) - (b.versionNumber || 0));
  const tests = f.tests || [];
  const rateUpTo = cut => {
    let pass = 0, fail = 0;
    tests.forEach(t => {
      if (cut && String(t.testDate || '') > String(cut)) return;
      (t.measurements || []).forEach(m => { const st = (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : ''; if (st === 'pass') pass++; else if (st === 'fail') fail++; });
    });
    const ev = pass + fail; return ev ? { pass, fail, evaluated: ev, rate: _rPct(pass, ev) } : null;
  };
  return vers.map(v => {
    const snap = (v.passRateSnapshot && v.passRateSnapshot.evaluated) ? v.passRateSnapshot : null;
    const r = snap || rateUpTo(flLocalDay(v.snapshotAt));
    return { n: v.versionNumber, when: _rDate(v.snapshotAt), note: v.changeNote || '', rate: r ? r.rate : null, pass: r ? r.pass : null, evaluated: r ? r.evaluated : null, est: !snap && !!r };
  });
}

function _rFormulationInsights(f) {
  const x = f.formula;
  const out = _rPerfFindings(f.evaluated, f.pass, f.tests);
  out.push(..._rShelfLifeFindings(f.tests, 2, f.formula && f.formula.id)); // projected shelf life from measured trends
  out.push(..._rDriftFindings(f.tests, 2));   // passing-but-drifting parameters
  out.push(..._rConditionsFindings(f.tests)); // mixed-run-condition caveat
  if (f.cost && f.cost.perKg != null) out.push({ kind: 'cost', sev: 'info',
    text: `${flMsg('ui.rpt.w14_formulated_cost', { cost: _rCost(f.cost.perKg), n: (x.composition || []).length }, "配方成本为 {{cost}}/kg，共 {{n}} 种组分。")}` });
  const vN = (f.versions || []).length;
  // Trajectory — prefer a real version-over-version pass-rate delta when we have it.
  const vRates = _rVersionRates(f).filter(v => v.rate != null);
  if (vRates.length >= 1 && f.evaluated) {
    const first = vRates[0], nowRate = _rPct(f.pass, f.evaluated), delta = nowRate - first.rate;
    out.push({ kind: 'trajectory', sev: delta < 0 ? 'warn' : 'info',
      text: `${flMsg('ui.rpt.w14_rate_trajectory', { trend: delta > 0 ? flMsg('ui.rpt.w14_trend_improved', null, "improved") : delta < 0 ? flMsg('ui.rpt.w14_trend_declined', null, "declined") : flMsg('ui.rpt.w14_trend_held', null, "held"), first: first.rate, version: first.n, est: first.est ? flMsg('ui.rpt.est_suf', null, ", est.") : '', now: nowRate, delta: delta ? flMsg('ui.rpt.w14_delta_pts', { d: delta > 0 ? '+' + delta : delta }, "（{{d}} 个百分点）") : '', n: vN }, "通过率{{trend}}：由 {{first}}%（v{{version}}{{est}}）变为当前 {{now}}%{{delta}}，共 {{n}} 个版本。")}` });
  } else if (vN >= 1 || f.batches.length) {
    out.push({ kind: 'trajectory', sev: 'info',
      text: `${flMsg('ui.rpt.w14_version_batches', { versions: vN >= 1 ? flMsg('ui.rpt.w14_versions_made', { n: vN }, "{{n}} 个版本已记录；已制备") : flMsg('ui.rpt.made', null, "Made"), batches: f.batches.length, samples: f.samples.length, pass: f.evaluated ? flMsg('ui.rpt.w14_at_pass', { r: _rPct(f.pass, f.evaluated) }, "，通过率 {{r}}%") : '' }, "{{versions}} {{batches}} 个批次、{{samples}} 个样品{{pass}}。")}` });
  }
  const repro = _rReproFinding(f.tests); if (repro) out.push(repro);
  // Coverage: which samples actually have test data (untested children are
  // otherwise invisible — a report shouldn't imply depth that isn't there).
  const tested = new Set((f.tests || []).map(t => t.sampleId));
  const untested = (f.samples || []).filter(s => !tested.has(s.id));
  if (f.samples.length && untested.length) out.push({ kind: 'coverage', sev: untested.length === f.samples.length ? 'warn' : 'info', subject: untested.map(s => s.uid || s.name).join(', '),
    text: `${flMsg('ui.rpt.w14_coverage_samples', { covered: f.samples.length - untested.length, total: f.samples.length, untested: untested.length, names: untested.map(s => s.uid || s.name).slice(0, 4).join(', '), more: untested.length > 4 ? '…' : '' }, "检测已覆盖 {{covered}} / {{total}} 个样品；{{untested}} 个未检测（{{names}}{{more}}）。")}` });
  else if (f.batches.length && !f.tests.length) out.push({ kind: 'coverage', sev: 'warn', subject: x.name || x.uid,
    text: flMsg('ui.rpt.w14_batches_no_tests', { n: f.batches.length }, "{{n}} batches made but no test data recorded yet.") });
  const reg = _rRegFinding(x); if (reg) out.push(reg);
  return out;
}

// Batch findings: a QC conformance verdict, out-of-spec parameters, within-batch
// consistency, regulatory carry-over, and lineage.
function _rBatchInsights(f) {
  const out = [];
  if (f.evaluated) {
    const r = _rPct(f.pass, f.evaluated);
    if (f.fail === 0) out.push({ kind: 'overall', sev: 'good', text: flMsg('ui.rpt.w14_all_qc_within', { n: f.evaluated }, "All {{n}} QC results are within spec — this batch conforms (100% pass).") });
    else out.push({ kind: 'overall', sev: r >= 75 ? 'warn' : 'bad', text: flMsg('ui.rpt.w14_qc_pass_rate', { r, fail: f.fail, evaluated: f.evaluated }, "QC pass rate {{r}}% — {{fail}} of {{evaluated}} results out of spec.") });
  } else {
    out.push({ kind: 'overall', sev: 'info', text: flMsg('ui.rpt.no_qc_results', null, "No QC results have been recorded for this batch yet.") });
  }
  _rParamStats(f.tests).filter(p => p.n - p.pass > 0).sort((a, b) => a.rate - b.rate).slice(0, 3).forEach(p =>
    out.push({ kind: 'qc-fail', sev: p.rate < 60 ? 'bad' : 'warn', subject: p.name,
      text: `${flMsg('ui.rpt.w14_param_failed_tests', { name: p.name, fail: p.n - p.pass, n: p.n, rate: p.rate }, "{{name}} 未通过 {{fail}} / {{n}} 项检测（通过率 {{rate}}%）。")}` }));
  out.push(..._rShelfLifeFindings(f.tests, 2, f.formula && f.formula.id)); // projected shelf life from measured trends
  out.push(..._rDriftFindings(f.tests, 2));   // passing-but-drifting parameters
  out.push(..._rConditionsFindings(f.tests)); // mixed-run-condition caveat
  const repro = _rReproFinding(f.tests); if (repro) out.push(repro);
  const reg = _rRegFinding(f.formula); if (reg) out.push(reg);
  if ((f.ancestors || []).length) out.push({ kind: 'lineage', sev: 'info',
    text: flMsg('ui.rpt.w14_derived_from', { n: f.ancestors.length }, "Derived from {{n}} upstream batches — full lineage on record.") });
  return out;
}

// Findings → a bullet list with severity pills (the verifiable backbone).
function _rFindingList(findings) {
  const P = { good: ['#dcfce7', '#166534', flMsg('ui.rpt.badge_good', null, "Good")], warn: ['#fef9c3', '#854d0e', flMsg('ui.rpt.badge_watch', null, "Watch")], bad: ['#fee2e2', '#991b1b', flMsg('ui.rpt.badge_risk', null, "Risk")], info: ['#eef2ff', '#3730a3', flMsg('ui.rpt.badge_note', null, "Note")] };
  const pill = sev => { const c = P[sev] || P.info; return `<span class="pill" style="background:${c[0]};color:${c[1]};min-width:42px;text-align:center">${c[2]}</span>`; };
  return `<ul style="list-style:none;padding:0;margin:6px 0">${findings.map(fi =>
    `<li style="display:flex;gap:8px;align-items:flex-start;margin:5px 0;font-size:12.5px;color:var(--dk-text-2, #334155)">${pill(fi.sev)}<span>${_rEsc(fi.text)}</span></li>`).join('')}</ul>`;
}

// Next-step actions → an ordered list.
function _rNextStepsHtml(actions) {
  return `<ol style="margin:6px 0;padding-left:20px;font-size:12.5px;color:var(--dk-text-2, #334155)">${(actions || []).map(a => `<li style="margin:4px 0">${_rEsc(a)}</li>`).join('')}</ol>`;
}

// Audience → what an AI narrative should emphasise (facts unchanged).
const _REPORT_AUDIENCE_FOCUS = {
  internal:   flMsg('ui.rpt.ai_focus_internal', null, "Focus on what to test or fix next and any open technical risks."),
  management: flMsg('ui.rpt.ai_focus_management', null, "Focus on go/no-go, cost exposure, and timeline risk; be decision-oriented."),
  client:     flMsg('ui.rpt.ai_focus_client', null, "Emphasize the demonstrated performance strengths; be positive but claim only what the findings support."),
  regulatory: flMsg('ui.rpt.ai_focus_regulatory', null, "State conformance to targets factually; do not recommend actions beyond what the data supports."),
};

// Build an audience-aware AI narrative block grounded in a findings list. Returns
// the aiExtras array (one block) or [] when there's nothing to say. Shared by
// Project/Formula (performance assessment) and Batch (QC conformance statement).
function _rAiPerfBlock(heading, findings, opts, instruction, subjectLabel) {
  if (!findings || !findings.length) return [];
  const tone = _REPORT_AUDIENCE_TONE[(opts && opts.audience)] || _REPORT_AUDIENCE_TONE.internal;
  const focus = _REPORT_AUDIENCE_FOCUS[(opts && opts.audience)] || _REPORT_AUDIENCE_FOCUS.internal;
  const sys = flMsg('ui.rpt.w14_perf_sys', { heading, subject: subjectLabel, tone, focus, instruction }, "You are a formulation R&D analyst writing the {{heading}} of a {{subject}} report in TTLab. {{tone}} {{focus}} {{instruction}} Use ONLY the findings the user lists; invent no number, name, or result not in the findings. No markdown or headings.");
  const context = 'Findings:\n' + findings.map(x => '- ' + x.text).join('\n');
  return [{ id: 'perf', heading, sys, context }];
}

// ============================================================
// PROJECT report spec (the flagship — aggregates the whole project).
// ============================================================
registerReportSpec('project', {
  title: flMsg('ui.rpt.title_project', null, "Project Report"),
  find: id => (db.projects || []).find(p => p.id === id),
  name: p => p.name || p.uid || flMsg('ui.col.project', null, "Project"),
  gather: p => {
    // The page's own rule (projRecords, 26v), so the report and the project's tabs count the same.
    let forms, batches, samples, tests;
    if (typeof projRecords === 'function') ({ formulations: forms, batches, samples, tests } = projRecords(p));
    else {
      forms = (db.formulations || []).filter(f => f.projectId === p.id);
      const fIds = new Set(forms.map(f => f.id));
      batches = (db.batches || []).filter(b => fIds.has(b.formulationId));
      samples = (db.samples || []).filter(s => fIds.has(s.formulationId));
      const sampIds = new Set(samples.map(s => s.id));
      tests = (db.testResults || []).filter(t => sampIds.has(t.sampleId));
    }
    // Files & notes, the page's last tab: the file list lives on the record (the files themselves
    // in IndexedDB), the notes in db.notebookEntries, newest first.
    const files = (Array.isArray(p.fileAttachments) ? p.fileAttachments : []).slice()
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const notes = typeof getNotebookEntries === 'function' ? getNotebookEntries('project', p.id) : [];
    // The Pipeline Timeline's span: the first and latest dated batch, sample or test report.
    const days = [];
    batches.forEach(b => days.push(b.preparedDate || b.createdAt));
    samples.forEach(s => days.push(s.preparedDate || s.createdAt));
    tests.forEach(t => days.push(t.testDate || t.createdAt));
    const span = days.map(d => d ? _rDate(d) : '').filter(d => /^\d{4}-\d\d-\d\d$/.test(d)).sort();
    const avgCostPerKg = (forms.length && !_rHideCost && typeof computeFormulationCost === 'function')
      ? +(forms.reduce((s, f) => s + ((computeFormulationCost(f) || {}).perKg || 0), 0) / forms.length).toFixed(2)
      : null;
    // Test pass/fail rollup across measurements with acceptance criteria.
    let pass = 0, fail = 0, evaluated = 0;
    tests.forEach(t => (t.measurements || []).forEach(m => {
      if (typeof _evalPassFail === 'function') {
        const s = _evalPassFail(m, t.templateId);
        if (s === 'pass') { pass++; evaluated++; } else if (s === 'fail') { fail++; evaluated++; }
      }
    }));
    return { project: p, forms, batches, samples, tests, files, notes, firstDay: span[0] || '', lastDay: span[span.length - 1] || '', avgCostPerKg, pass, fail, evaluated };
  },
  aiContext: (f) => {
    const p = f.project;
    const bStatus = {}; f.batches.forEach(b => { const s = b.status || '—'; bStatus[s] = (bStatus[s] || 0) + 1; });
    return [
      flMsg('ui.rpt.w14_rt_project', null, "报告类型：项目。"),
      `Name: ${p.name || '—'} (${p.uid || flMsg('ui.rpt.no_id', null, "no id")}).`,
      `Status: ${p.status || '—'}. ` + flMsg('ui.rpt.w14_proj_status', { phase: p.phase || '—', priority: p.priority || '—', lead: p.lead || '—', client: p.customer || '—' }, "阶段：{{phase}}。优先级：{{priority}}。负责人：{{lead}}。客户：{{client}}。"),
      p.description ? flMsg('ui.rpt.w14_description', { text: p.description }, "描述：{{text}}") : '',
      `Formulas (${f.forms.length}): ${f.forms.map(x => `${x.name || '?'} [${x.status || '—'}]`).join('; ') || flMsg('ui.test.none', null, "none")}.`,
      (function () { try { const s = _rProjectFormulaStats(f).filter(x => x.evaluated); return s.length ? flMsg('ui.rpt.per_formula_perf_nl', null, "Per-formula performance:\\n") + s.map(x => `- ${x.name}: ${x.rate}% pass (${x.pass}/${x.evaluated})${x.cost != null ? `, ${_rCost(x.cost)}/kg` : ''}${x.weakest ? `, weakest ${x.weakest.name} ${x.weakest.pass}/${x.weakest.n}` : ''}`).join('\n') : ''; } catch (_) { return ''; } })(),
      f.avgCostPerKg != null ? flMsg('ui.rpt.w14_avg_cost', { cost: _rCost(f.avgCostPerKg) }, "平均成本：{{cost}}/kg。") : '',
      flMsg('ui.rpt.w14_proj_batches', { batches: f.batches.length + (Object.keys(bStatus).length ? ' (' + Object.entries(bStatus).map(([k, v]) => `${v} ${k}`).join(', ') + ')' : ''), samples: f.samples.length, tests: f.tests.length }, "批次：{{batches}}。样品：{{samples}}。检测报告：{{tests}}。"),
      f.evaluated ? flMsg('ui.rpt.w14_proj_results', { evaluated: f.evaluated, pass: f.pass, fail: f.fail, rate: Math.round(100 * f.pass / f.evaluated) }, "检测结果：已评估 {{evaluated}} 项——通过 {{pass}} 项，不合格 {{fail}} 项（通过率 {{rate}}%）。") : flMsg('ui.rpt.no_eval_results', null, "尚未评估任何检测结果。"),
      (function () { try { const fnd = _rProjectInsights(f); return fnd.length ? 'Findings:\n' + fnd.map(x => '- ' + x.text).join('\n') : ''; } catch (_) { return ''; } })(),
    ].filter(Boolean).join('\n');
  },
  // An audience-aware performance assessment, grounded in the deterministic
  // findings — the model narrates them, it never recomputes.
  aiExtras: (f, detail, opts) => {
    if (!f.evaluated && !(f.tests || []).length) return [];
    return _rAiPerfBlock(flMsg('ui.rpt.perf_assessment', null, "Performance assessment"), _rProjectInsights(f), opts,
      flMsg('ui.rpt.w14_instr_project', null, 'Write a short assessment (2–4 sentences) of how the project\'s formulas and batches are performing, then up to four prioritized recommendations as plain prose.'), 'project');
  },
  sections: (f, detail, opts) => {
    const p = f.project;
    const out = [];

    // Overview (all levels)
    const fx = [
      [flMsg('ui.col.status', null, "Status"), p.status], [flMsg('ui.rpt.col_phase', null, "Phase"), p.phase], [flMsg('ui.rpt.col_priority', null, "Priority"), p.priority], [flMsg('ui.rpt.col_lead', null, "Lead"), p.lead],
      [flMsg('ui.rpt.col_bu', null, "Business unit"), p.businessUnit], [flMsg('ui.rpt.col_site', null, "Site"), p.site], [flMsg('ui.col.client', null, "Client"), p.customer],
      [flMsg('ui.rpt.col_start', null, "Start"), _rDate(p.startDate)], [flMsg('ui.rpt.col_target_launch', null, "Target launch"), _rDate(p.targetLaunchDate)],
      [flMsg('ui.rpt.col_lab_activity', null, "Lab activity"), f.firstDay ? (f.firstDay === f.lastDay ? f.firstDay : `${f.firstDay} → ${f.lastDay}`) : ''],
    ].filter(r => r[1] != null && r[1] !== '' && r[1] !== '—');   // an unset date read "Start —"
    (p.customFields || []).forEach(cf => { if (cf && cf.label) fx.push([cf.label, cf.value]); });
    out.push({ title: flMsg('ui.rpt.sec_overview', null, "Overview"), html:
      `<div class="kpis">
        ${_rKpi(flMsg('ui.col.formulas', null, "Formulas"), f.forms.length)}${_rKpi(flMsg('ui.col.batches', null, "Batches"), f.batches.length)}
        ${_rKpi(flMsg('ui.rpt.col_samples', null, "Samples"), f.samples.length)}${_rKpi(flMsg('ui.rpt.col_test_reports', null, "Test reports"), f.tests.length)}
        ${f.avgCostPerKg != null ? _rKpi(flMsg('ui.rpt.col_avg_cost_kg', null, "Avg cost per kg"), _rCost(f.avgCostPerKg)) : ''}
        ${f.evaluated ? _rKpi(flMsg('ui.test.pass_rate', null, "Pass rate"), Math.round(100 * f.pass / f.evaluated) + '%') : ''}
      </div>
      ${_rFacts(fx)}
      ${p.description ? `<p style="font-size:12.5px;color:var(--dk-text-2, #334155);margin-top:8px">${_rEsc(p.description)}</p>` : ''}`
    });

    if (detail === 'low') return out;

    // Timeline (medium+): the page's Pipeline Timeline, as a Gantt (29 Nov).
    const _gantt = typeof _projGanttHtml === 'function' ? _projGanttHtml(p, f.forms, f.batches, f.samples, f.tests, { print: true }) : '';
    if (_gantt) out.push({ title: flMsg('ui.rpt.sec_timeline', null, "Timeline"), html: _gantt });

    // Formulations (medium+)
    const formRows = f.forms.map(fm => ({
      uid: fm.uid || '', name: fm.name || flMsg('ui.rpt.unnamed', null, "(unnamed)"), status: fm.status || '—',
      rows: (fm.composition || []).length,
      cost: _rPerKg(fm) != null ? _rCost(_rPerKg(fm)) + '/kg' : '',   // blank on every row: _rTable leaves the column out
    }));
    out.push({ title: flMsg('ui.rpt.sec_formulas_n', { n: f.forms.length }, "Formulas ({{n}})"), html: _rTable(
      [{ t: 'ID', i: 'uid' }, { t: flMsg('ui.col.name', null, "Name"), i: 'name' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }, { t: flMsg('ui.col.ingredients', null, "Ingredients"), i: 'rows', num: true }, { t: flMsg('ui.col.cost', null, "Cost"), i: 'cost', num: true }],
      formRows) });

    // Batches (medium+)
    const batchRows = f.batches.map(b => ({
      uid: b.uid || '', formula: (db.formulations.find(x => x.id === b.formulationId) || {}).name || '—',
      status: b.status || '—', scale: b.targetQuantity != null ? _rNum(b.targetQuantity) + ' ' + (b.unit || b.targetUnit || '') : '—',
    }));
    out.push({ title: flMsg('ui.rpt.sec_batches_n', { n: f.batches.length }, "Batches ({{n}})"), html: _rTable(
      [{ t: 'ID', i: 'uid' }, { t: flMsg('ui.col.formula', null, "Formula"), i: 'formula' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }, { t: flMsg('ui.rpt.col_target', null, "Target"), i: 'scale', num: true }],
      batchRows) });

    // Samples (medium+): the page's Samples tab
    const sampleRows = f.samples.map(sm => ({
      uid: sm.uid || '', batch: (db.batches.find(x => x.id === sm.batchId) || {}).uid || '—',
      formula: (db.formulations.find(x => x.id === sm.formulationId) || {}).name || '—',
      date: _rDate(sm.preparedDate), status: sm.status || '—',
      tests: f.tests.filter(t => t.sampleId === sm.id).length,
    }));
    out.push({ title: flMsg('ui.bat.samples_head', { n: f.samples.length }, "Samples ({{n}})"), html: _rTable(
      [{ t: 'ID', i: 'uid' }, { t: flMsg('ui.col.batch', null, "Batch"), i: 'batch' }, { t: flMsg('ui.col.formula', null, "Formula"), i: 'formula' }, { t: flMsg('ui.col.date', null, "Date"), i: 'date' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }, { t: flMsg('ui.test.tile_tests', null, "Tests"), i: 'tests', num: true }],
      sampleRows) });

    // Testing summary (medium+)
    out.push({ title: flMsg('ui.rpt.sec_testing', null, "Testing"), html:
      `<div class="kpis">
        ${_rKpi(flMsg('ui.rpt.col_test_reports', null, "Test reports"), f.tests.length)}${_rKpi(flMsg('ui.rpt.col_results_eval', null, "Results evaluated"), f.evaluated)}
        ${_rKpi(flMsg('ui.test.tile_pass', null, "Pass"), f.pass)}${_rKpi(flMsg('ui.test.tile_fail', null, "Fail"), f.fail)}
        ${f.evaluated ? _rKpi(flMsg('ui.test.pass_rate', null, "Pass rate"), Math.round(100 * f.pass / f.evaluated) + '%') : ''}
      </div>` });

    // Formula comparison — the project's depth axis: rank the child formulas
    // by performance (not per-parameter, which would mix incommensurable recipes).
    const _fCompare = _rProjectFormulaTable(f); if (_fCompare) out.push(_fCompare);

    // Key findings + next steps (deterministic; shown for FREE too — the AI
    // "Performance assessment" up top narrates these same findings when enabled).
    const _insights = _rProjectInsights(f);
    if (_insights.length) out.push({ title: flMsg('ui.rpt.sec_findings', null, "Key findings"), html: _rFindingList(_insights) });
    const _next = _rNextSteps(_insights);
    if (_next.length) out.push({ title: flMsg('ui.rpt.sec_next_steps', null, "Recommended next steps"), html: _rNextStepsHtml(_next) });

    // Files & notes (medium+): the page's last tab. Notes are append-only, so a retracted one shows
    // struck through with its reason; medium shortens long notes, high prints them whole.
    if (f.files.length) out.push({ title: flMsg('ui.rpt.sec_files_n', { n: f.files.length }, "Files ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.col.name', null, "Name"), i: 'name' }, { t: flMsg('ui.rpt.col_kind', null, "Kind"), i: 'kind' }, { t: flMsg('ui.col.size', null, "Size"), i: 'size', num: true }, { t: flMsg('ui.rpt.col_added', null, "Added"), i: 'added' }],
      f.files.map(a => ({ name: a.name || flMsg('ui.rpt.unnamed', null, "(unnamed)"), kind: a.kind === 'link' ? flMsg('ui.rpt.col_link', null, "Link") : flMsg('ui.rpt.col_file', null, "File"),
        size: a.kind === 'link' ? '—' : (typeof attachFormatBytes === 'function' ? attachFormatBytes(a.size || 0) : String(a.size || 0)),
        added: _rDate(a.createdAt) }))) });
    if (f.notes.length) {
      const text = (h) => String(h || '').replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\n{3,}/g, '\n\n').trim();
      const cut = (t) => detail === 'high' || t.length <= 400 ? t : t.slice(0, 400).replace(/\s+\S*$/, '') + ' …';
      out.push({ title: flMsg('ui.rpt.sec_notebook_n', { n: f.notes.length }, "Notebook ({{n}})"), html: f.notes.map(e => {
        const files = (e.attachments || []).length;
        return `<div style="margin:0 0 10px;padding:0 0 8px;border-bottom:1px solid var(--dk-line-soft, #e2e8f0)">
          <div style="font-size:11px;color:var(--dk-muted, #64748b)"><strong>${_rEsc(e.author || '—')}</strong> · ${_rEsc(_rDate(e.ts))}${files ? ` · ${files} ${files === 1 ? flMsg('ui.nb.attachment_default', null, "attachment") : flMsg('ui.rpt.attachment_many', null, "attachments")}` : ''}</div>
          <div style="font-size:12.5px;white-space:pre-line${e.retracted ? ';text-decoration:line-through;color:var(--dk-faint, #94a3b8)' : ''}">${_rEsc(cut(text(e.body)))}</div>
          ${e.retracted ? `<div style="font-size:11px;color:var(--dk-muted, #64748b)">${flMsg('ui.nb.retracted', null, "Retracted")}${e.retracted.reason ? ': ' + _rEsc(e.retracted.reason) : ''}</div>` : ''}
        </div>`;
      }).join('') });
    }

    if (detail !== 'high') return out;

    // Full detail: composition per formula + all test reports. No composition for a client or regulator (_rHideRecipe).
    const compOf = fm => (fm.composition || []).map(r => {
      const ing = r.ingredientId ? (db.ingredients.find(i => i.id === r.ingredientId) || {}) : null;
      const sub = r.formulationId ? (db.formulations.find(x => x.id === r.formulationId) || {}) : null;
      return { comp: ing ? (ing.name || '?') : sub ? (sub.name || '?') + flMsg('ui.rpt.sub_formula', null, " (sub-formula)") : '?', amt: _rAmt(r.amount), raw: r.amount, unit: r.unit || '', role: r.role || '' };
    });
    // Formulas built from the same few components, in one unit (a DOE series): one table, a row per formula and a
    // column per component (30 Nov: 60 formulas printed 60 Composition sections, 39 pages).
    const comps = f.forms.map(fm => ({ fm, rows: compOf(fm) }));
    const names = [...new Set(comps.flatMap(c => c.rows.map(r => r.comp)))];
    const units = new Set(comps.flatMap(c => c.rows.map(r => r.unit)));
    if (_rHideRecipe) { /* recipe left out */ } else if (comps.length >= 4 && names.length && names.length <= 8 && units.size === 1 && [...units][0]
      && comps.every(c => new Set(c.rows.map(r => r.comp)).size === c.rows.length)) {
      out.push({ title: flMsg('ui.rpt.sec_compositions_unit', { u: [...units][0] }, "Compositions ({{u}})"), html: _rTable(
        [{ t: flMsg('ui.col.formula', null, "Formula"), i: '_f', nw: true }, ...names.map((n, k) => ({ t: n, i: 'c' + k, num: true }))],
        comps.map(c => { const o = { _f: c.fm.name || c.fm.uid || flMsg('ui.col.formula', null, "Formula") }; names.forEach((n, k) => { const r = c.rows.find(x => x.comp === n); o['c' + k] = r ? r.amt : '—'; }); return o; })) });
    } else comps.forEach(c => out.push({ title: `${flMsg('ui.rpt.sec_composition_named_pre', null, "Composition: ")}${_rEsc(c.fm.name || c.fm.uid || 'formula')}`, html: _rTable(..._rCompTable(c.rows)) }));

    const _projTrend = _rProjectParamTrends(f.tests); if (_projTrend) out.push(_projTrend);
    const testRows = _rTestResultRows(f.tests);
    out.push({ title: flMsg('ui.rpt.sec_test_results_n', { n: testRows.length }, "Test results ({{n}})"), html: _rResultsTable(testRows) });

    return out;
  },
});

// ---- shared: pass/fail rollup over a set of test reports -------------------
function _rTestRollup(tests) {
  let pass = 0, fail = 0, evaluated = 0;
  (tests || []).forEach(t => (t.measurements || []).forEach(m => {
    if (typeof _evalPassFail === 'function') {
      const s = _evalPassFail(m, t.templateId);
      if (s === 'pass') { pass++; evaluated++; } else if (s === 'fail') { fail++; evaluated++; }
    }
  }));
  return { pass, fail, evaluated };
}
// Composition columns: one unit for every row goes in the Amount header, "Amount (wt%)", not a column repeating it
// (30 Nov batch report). → [cols, rows] for _rTable.
function _rCompTable(rows) {
  const units = new Set(rows.map(r => r.unit || ''));
  if (units.size === 1 && [...units][0]) return [[{ t: flMsg('ui.rpt.col_component', null, "Component"), i: 'comp' }, { t: flMsg('ui.rpt.col_amount_pre', null, "Amount (") + [...units][0] + ')', i: 'amt', num: true }, { t: flMsg('ui.rpt.col_role', null, "Role"), i: 'role' }], rows];
  return [[{ t: flMsg('ui.rpt.col_component', null, "Component"), i: 'comp' }, { t: flMsg('ui.rpt.col_amount', null, "Amount"), i: 'amt', num: true }, { t: flMsg('ui.col.unit', null, "Unit"), i: flMsg('ui.test.unit_placeholder', null, "unit") }, { t: flMsg('ui.rpt.col_role', null, "Role"), i: 'role' }], rows];
}
function _rCompRows(fm) {
  return (fm.composition || []).map(r => {
    const ing = r.ingredientId ? (db.ingredients.find(i => i.id === r.ingredientId) || {}) : null;
    const sub = r.formulationId ? (db.formulations.find(x => x.id === r.formulationId) || {}) : null;
    return { comp: ing ? (ing.name || '?') : sub ? (sub.name || '?') + flMsg('ui.rpt.sub_formula', null, " (sub-formula)") : '?', amt: _rAmt(r.amount), unit: r.unit || '', role: r.role || '' };
  });
}
function _rTestResultRows(tests) {
  const rows = [];
  (tests || []).forEach(t => {
    const s = t.sampleId ? (db.samples || []).find(x => x.id === t.sampleId) : null;
    const b = s && s.batchId ? (db.batches || []).find(x => x.id === s.batchId) : null;
    (t.measurements || []).forEach(m => {
      const pf = (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '';
      // Value cell: raw scalar as-entered; a time_series/distribution (no raw
      // scalar) shows its representative + a plain-text reduction tag ("(final)"
      // / "(D50)") instead of a blank cell. Table escapes cells, so no HTML here.
      // A curve's m.value is a count ("12 points"), so the type decides (12v).
      const _ty = (typeof flMeasType === 'function') ? flMeasType(m) : 'scalar';
      const rawV = (_ty !== 'time_series' && _ty !== 'distribution' && m.value != null && String(m.value) !== '') ? String(m.value) : '';
      let valStr = rawV;
      if (rawV === '' && typeof _measScalarDisplay === 'function') {
        const d = _measScalarDisplay(m);
        if (d.text !== '') valStr = d.text + (d.reduced ? ' (' + d.redLabel + ')' : '');
      }
      rows.push({ report: t.uid || t.id || '', sample: s ? (s.uid || s.name || '—') : '—', batch: b ? (b.uid || b.name || '—') : '—',
        date: _rDate(t.testDate), param: (m.parameter || '').trim() || '—',
        conds: (typeof _condSummary === 'function') ? _condSummary(m) : '',
        value: valStr !== '' ? valStr + (m.unit ? ' ' + m.unit : '') : '—', result: pf === 'pass' ? flMsg('ui.rpt.flag_pass', null, "PASS") : pf === 'fail' ? flMsg('ui.rpt.flag_fail', null, "FAIL") : '—' });
    });
  });
  return rows;
}

// Traceable results table: Sample + Batch columns, PASS/FAIL as coloured pills,
// FAIL rows tinted red so out-of-spec results jump out. (The generic _rTable
// escapes every cell and can't carry per-cell colour, so results get their own.)
function _rResultsTable(rows) {
  if (!rows.length) return '<p class="muted">' + flMsg('ui.common.none', null, "None") + '.</p>';
  // Only surface the Conditions column when at least one row actually carries
  // run conditions — reports for methods without them stay exactly as before.
  const hasConds = rows.some(r => r.conds);
  const hasBatch = new Set(rows.map(r => r.batch)).size > 1;   // one batch's report names it in the title (30 Nov)
  const td = (v, cls) => `<td${cls ? ` class="${cls}"` : ''}>${_rEsc(v == null || v === '' ? '—' : v)}</td>`;
  return `<table><thead><tr>
    <th>${flMsg('ui.test.col_report', null, "Report")}</th><th>${flMsg('ui.col.sample', null, "Sample")}</th>${hasBatch ? '<th>' + flMsg('ui.col.batch', null, "Batch") + '</th>' : ''}<th>${flMsg('ui.col.date', null, "Date")}</th><th>${flMsg('ui.col.parameter', null, "Parameter")}</th>${hasConds ? '<th>' + flMsg('ui.col.conditions', null, "Conditions") + '</th>' : ''}<th class="num">Value</th><th>${flMsg('ui.test.col_result', null, "Result")}</th>
    </tr></thead><tbody>${rows.map(r => {
      const res = r.result === flMsg('ui.rpt.flag_fail', null, "FAIL") ? '<span class="pill bad">FAIL</span>'
        : r.result === flMsg('ui.rpt.flag_pass', null, "PASS") ? '<span class="pill ok">PASS</span>' : '—';
      return `<tr${r.result === flMsg('ui.rpt.flag_fail', null, "FAIL") ? ' style="background:var(--dk-red-bg, #fef2f2)"' : ''}>${td(r.report)}${td(r.sample)}${hasBatch ? td(r.batch) : ''}${td(r.date)}${td(r.param)}${hasConds ? td(r.conds) : ''}${td(r.value, 'num')}<td>${res}</td></tr>`;
    }).join('')}</tbody></table>`;
}

// ---- Replicate precision section --------------------------------------------
// The same consensus the on-screen Test Report shows for repeat readings, folded
// into a dossier. Replicates are WITHIN a single report (a parameter measured 2+
// times in one test event) — NOT the same parameter across separate reports over
// time, which is drift, handled elsewhere — so each report's measurements are
// rolled up on their own via the shared testing.js helpers. Scalar → mean ± stdev
// (+ CV); ordinal → mode / median / range / agreement; categorical → mode +
// agreement + vote breakdown. Returns a section object, or null when no report in
// the set has any replicated parameter.
function _rReplicateRows(tests) {
  const rows = [];
  (tests || []).forEach(t => {
    const report = t.uid || t.id || '—';
    const scal = (typeof _measReplicateRollup === 'function') ? _measReplicateRollup(t.measurements) : new Map();
    const ord  = (typeof _measOrdinalReplicateRollup === 'function') ? _measOrdinalReplicateRollup(t.measurements) : new Map();
    const cat  = (typeof _measCategoricalReplicateRollup === 'function') ? _measCategoricalReplicateRollup(t.measurements, t.templateId) : new Map();
    const ser  = (typeof _measSeriesReplicateRollup === 'function') ? _measSeriesReplicateRollup(t.measurements) : new Map();
    scal.forEach(g => {
      const cv = (g.stdev > 0 && g.mean !== 0) ? ` (CV ${(100 * g.stdev / Math.abs(g.mean)).toFixed(1)}%)` : '';
      rows.push({ report, param: g.parameter, n: g.n,
        consensus: `${g.mean.toPrecision(4)}${g.unit ? ' ' + g.unit : ''}`,
        precision: `± ${g.stdev.toPrecision(3)}${cv}` });
    });
    ser.forEach(g => {
      const cv = (g.stdev > 0 && g.mean !== 0) ? ` (CV ${(100 * g.stdev / Math.abs(g.mean)).toFixed(1)}%)` : '';
      rows.push({ report, param: g.parameter, n: g.n,
        consensus: `${g.mean.toPrecision(4)}${g.unit ? ' ' + g.unit : ''} (${g.redLabel})`,
        precision: `± ${g.stdev.toPrecision(3)}${cv}` });
    });
    ord.forEach(g => {
      const range = g.spread === 0 ? g.minLabel : `${g.minLabel}–${g.maxLabel}`;
      // The median grade is the consensus (13r): the grade these readings count as everywhere.
      rows.push({ report, param: g.parameter, n: g.n,
        consensus: g.medianLabel,
        precision: flMsg('ui.rpt.w14_most_frequent', { mode: g.modeLabel, range, agree: g.agreement.toFixed(0) }, "最常见 {{mode}}，范围 {{range}}，一致率 {{agree}}%") });
    });
    cat.forEach(g => {
      rows.push({ report, param: g.parameter, n: g.n,
        consensus: g.modeLabel + (g.tie ? flMsg('ui.rpt.tie_suf', null, " (tie)") : ''),
        precision: flMsg('ui.rpt.w14_agree_breakdown', { agree: g.agreement.toFixed(0), breakdown: g.breakdown }, "一致率 {{agree}}% · {{breakdown}}") });
    });
  });
  return rows;
}

function _rReplicateSection(tests) {
  const rows = _rReplicateRows(tests);
  if (!rows.length) return null;
  return { title: flMsg('ui.rpt.sec_replicate_precision_n', { n: rows.length }, "Replicate precision ({{n}})"), html:
    `<p class="muted" style="margin:0 0 8px">${flMsg('ui.rpt.replicate_hint', null, "Parameters measured 2+ times within a single report. Scalar shows mean ± stdev; ordinal and categorical show the consensus grade with agreement.")}</p>` +
    _rTable([
      { t: flMsg('ui.test.col_report', null, "Report"), i: flMsg('ui.test.report_fallback', null, "report") }, { t: flMsg('ui.col.parameter', null, "Parameter"), i: 'param' }, { t: 'N', i: 'n', num: true },
      { t: flMsg('ui.rpt.col_consensus', null, "Consensus"), i: 'consensus' }, { t: flMsg('ui.rpt.col_precision', null, "Precision"), i: 'precision' },
    ], rows) };
}

// ---- PER-PARAMETER analysis (the depth axis) --------------------------------
// A formula/batch report's signal lives in each measured PARAMETER over time —
// which ones fail, which drift toward a limit — not in a single pooled line.
// _rParamRollup rolls every measurement up BY PARAMETER: pass/fail tally + the
// dated numeric series + first→latest drift. Everything below narrates or draws it.
function _rParamRollup(tests) {
  // One series per parameter × RUN CONDITION, one point per test DATE (13q):
  // it pooled 25 °C and 40 °C readings into one line, so drift could run from
  // an ambient T0 to an accelerated latest, and each replicate was a point.
  // A parameter under two or more conditions is named "pH · 40 °C", as the
  // DOE Matrix and Coverage name it.
  const by = {};
  (tests || []).forEach(t => {
    const d = t.testDate ? new Date(t.testDate) : null; const dated = d && !isNaN(d.getTime());
    (t.measurements || []).forEach(m => {
      const name = (m.parameter || '').trim(); if (!name) return;
      const cond = typeof flReadingCondKey === 'function' ? flReadingCondKey(m, t) : '';
      const key = name + '\u0000' + cond;
      const st = (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '';
      const P = by[key] || (by[key] = { name, param: name, cond, unit: m.unit || '', n: 0, pass: 0, fail: 0, days: new Map(), spec: null });
      if (!P.unit && m.unit) P.unit = m.unit;
      if (!P.spec) P.spec = _rSpecOf(m, t.templateId);
      if (st === 'pass') { P.pass++; P.n++; } else if (st === 'fail') { P.fail++; P.n++; }
      // The latest result as recorded, for a parameter with no number to plot (30 Nov, Pro session for Jun: Appearance
      // "Clear" failed 0/2 and the summary's Latest read "—"). Latest by test date, then by when it was saved.
      (P.tids || (P.tids = new Set())).add(t.id);
      const at = String(t.testDate || '') + '|' + String(t.createdAt || '');
      const txt = String((typeof _measResultText === 'function') ? _measResultText(m, t.templateId) : (m.value == null ? '' : m.value)).trim();
      if (txt && (!P.lastText || at >= P.lastText.at)) P.lastText = { at, text: txt, fail: st === 'fail' };
      // Representative scalar so a time_series/distribution contributes to the
      // drift/trend series (final / D90 when its spec names it / D50).
      const spec = (typeof _resolveSpec === 'function') ? _resolveSpec(m, t.templateId).spec : null;
      const v = (typeof _perfTrendScalar === 'function') ? _perfTrendScalar(m, spec).value : parseFloat(m.value);
      if (!dated || !isFinite(v)) return;
      const day = t.testDate.slice(0, 10);
      if (!P.days.has(day)) P.days.set(day, { date: d, vals: [], fail: false });
      const g = P.days.get(day); g.vals.push(v); if (st === 'fail') g.fail = true;
    });
  });
  const list = Object.keys(by).map(k => by[k]);
  // Name the condition arms the way the rest of the app does.
  const armsOf = new Map();
  list.forEach(P => { if (!armsOf.has(P.param)) armsOf.set(P.param, []); armsOf.get(P.param).push(P); });
  armsOf.forEach(arms => {
    if (arms.length < 2) return;
    arms.sort((x, y) => ((x.cond ? 1 : 0) - (y.cond ? 1 : 0)) || x.cond.localeCompare(y.cond));
    const labels = arms.map(P => P.cond ? flCondKeyLabel(P.cond) : '');
    const tags = (typeof flCondTags === 'function') ? flCondTags(labels) : labels;
    arms.forEach((P, i) => { if (P.cond) P.name = `${P.param} · ${tags[i]}`; });
  });
  return list.map(P => {
    P.pts = [...P.days.values()].map(g => ({ date: g.date, value: g.vals.reduce((a, b) => a + b, 0) / g.vals.length, fail: g.fail, n: g.vals.length }))
      .sort((a, b) => a.date - b.date);
    delete P.days;
    P.points = P.pts; P.rate = _rPct(P.pass, P.n);
    P.first = P.pts[0] || null; P.latest = P.pts[P.pts.length - 1] || null;
    P.driftPct = (P.pts.length >= 2 && P.first.value !== 0) ? Math.round(100 * (P.latest.value - P.first.value) / Math.abs(P.first.value)) : 0;
    return P;
  });
}

// Order parameters by decision-relevance: any failure first, then largest drift.
function _rParamOrder(a, b) { return (b.fail > 0) - (a.fail > 0) || Math.abs(b.driftPct) - Math.abs(a.driftPct) || a.name.localeCompare(b.name); }

// Findings for parameters that PASS but have drifted materially over the study —
// the early-warning signal a pass/fail rate alone misses.
function _rDriftFindings(tests, maxN) {
  return _rParamRollup(tests)
    .filter(P => P.points.length >= 3 && P.fail === 0 && Math.abs(P.driftPct) >= 8)
    .sort((a, b) => Math.abs(b.driftPct) - Math.abs(a.driftPct)).slice(0, maxN || 2)
    .map(P => ({ kind: 'drift', sev: 'warn', subject: P.name,
      text: flMsg('ui.rpt.w14_drift_finding', { name: P.name, drift: (P.driftPct > 0 ? '+' : '') + P.driftPct, n: P.points.length, first: _rNum(P.first.value), latest: _rNum(P.latest.value) + (P.unit ? ' ' + P.unit : '') }, "{{name}} 在 {{n}} 次检测中漂移 {{drift}}%（{{first}}→{{latest}}），但目前仍合格。") }));
}

// Distinct run conditions present in a set of test reports, and which
// parameters were measured under more than one — lets the report narrative name
// the storage conditions and flag that pooled aggregates (pass rate, drift) mix
// them, so the exec summary reads the data the way the Stability view does.
function _rConditionsInfo(tests) {
  const condSet = new Set();
  const paramConds = {};
  (tests || []).forEach(t => (t.measurements || []).forEach(m => {
    const c = (typeof _condSummary === 'function') ? (_condSummary(m) || '') : '';
    if (!c) return;
    condSet.add(c);
    const name = (m.parameter || '').trim(); if (!name) return;
    (paramConds[name] = paramConds[name] || new Set()).add(c);
  }));
  return { conditions: [...condSet], mixedParams: Object.keys(paramConds).filter(p => paramConds[p].size >= 2) };
}
// A "measured under multiple conditions" caveat finding (only when it applies).
function _rConditionsFindings(tests) {
  const ci = _rConditionsInfo(tests);
  if (!ci.mixedParams.length) return [];
  const ps = ci.mixedParams.slice(0, 4).join(', ') + (ci.mixedParams.length > 4 ? '…' : '');
  const cs = ci.conditions.slice(0, 3).join(', ') + (ci.conditions.length > 3 ? ', …' : '');
  return [{ kind: 'conditions', sev: 'info', subject: ps,
    text: flMsg('ui.rpt.w14_conditions_finding', { n: ci.mixedParams.length, ps, cs }, "{{n}} 个参数（{{ps}}）在多种运行条件下测定（{{cs}}）；合并计算的通过率与趋势会混合不同条件——重要之处请按条件分别查看。保质期章节已按条件拆分。") }];
}

// Resolve a saved DOE factor to an ingredient id, tolerating every shape the
// codebase persists: the live generator uses {ingredientId|formulationId, name},
// the report's draw-state reshaper uses {id}, and the demo dataset uses
// {ingredient:<NAME>}. A bare name is looked up in db.ingredients.
function _rFactorIngredientId(fac) {
  const direct = fac.ingredientId || fac.formulationId || fac.id;
  if (direct) return direct;
  const nm = (fac.ingredient || fac.name || '').trim();
  if (!nm) return null;
  const ing = (db.ingredients || []).find(i => (i.name || '').trim() === nm);
  return ing ? ing.id
    : (((db.formulations || []).find(x => (x.name || '').trim() === nm) || {}).id || null);
}
function _rFactorName(fac) {
  return fac.name || fac.ingredient
    || (((db.ingredients || []).find(i => i.id === (fac.ingredientId || fac.id)) || {}).name)
    || (typeof _rFactorId === 'function' ? _rFactorId(fac) : '') || '?';
}
// A formulation's leaf ingredients as normalised wt% (ingredientId → %), from
// its actual composition. Lets a design's run matrix / factor values be
// reconstructed from what was really made when d.runs isn't stored.
function _rDoeFormWtPct(form) {
  let fl; try { fl = (typeof _flattenComposition === 'function') ? _flattenComposition(form) : null; } catch (_) { fl = null; }
  const rows = (fl && fl.rows) || [];
  // By each leaf's weight share (_weight), not its amount as typed: 2 eggs beside 100 g of flour, mL, a premix's
  // own rows and a wick set aside all read right (12-04). _weight sums to 1 over the mix.
  const total = rows.reduce((s, r) => s + (r._weight || 0), 0) || 1;
  const out = {}; rows.forEach(r => { out[r.ingredientId] = (out[r.ingredientId] || 0) + (r._weight || 0) / total * 100; });
  return out;
}

// Prefer a cleanly-resolved reconstruction of a constraint; fall back to its
// authored label when the terms/bound don't resolve. Older/demo constraint
// shapes carry {ingredient, bound} instead of {id, rhs}, so the reconstruction
// would otherwise print "? + ? + ? ≤ 0" — the authored label (e.g. "Total
// actives ≤ 35 wt%") is the honest fallback.
function _rDoeConstraintLabel(c, nameOf) {
  let rec = '';
  // A term may name its factor by ingredient (the demo designs: { ingredient, coef }, the bound in `bound`); the
  // generator's own rows carry { id } and `rhs`. Unnormalized, every term read as the last factor and the bound as 0
  // (30 Nov: "Sodium metasilicate + Sodium metasilicate + Sodium metasilicate ≤ 0" for "Total actives ≤ 35 wt%").
  if (c && Array.isArray(c.terms)) c = { ...c, rhs: c.rhs != null ? c.rhs : c.bound,
    terms: c.terms.map(t => ({ ...t, id: t.id || t.ingredientId || t.formulationId || t.ingredient })) };
  try { rec = (typeof _asmDoeConstraintLabel === 'function') ? _asmDoeConstraintLabel(c, nameOf) : ''; } catch (_) { rec = ''; }
  if (rec && !/\?/.test(rec)) return rec;
  return (c && c.label) || rec || '(constraint)';
}

// DOE-design analysis: correlate each factor against each measured response
// across the design's TESTED runs → which factors most drive each outcome.
// Factor values come from each run FORMULATION's composition (the actual made
// wt%, via _flattenComposition) rather than the design's d.runs matrix — so it
// works for every design shape including the demo's (name factors, no d.runs)
// and reflects what was really made. Reuses the DOE Matrix's _statPearson.
function _rDoeAnalysis(f) {
  const d = f.design || {};
  const facs = d.factors || [];
  const forms = f.forms || [];
  const ixf = typeof _rDoeIndex === 'function' ? _rDoeIndex(d) : null;   // superfat, an index: a factor too
  if ((!facs.length && !ixf) || forms.length < 3 || typeof _statPearson !== 'function' || typeof _flattenComposition !== 'function') return null;
  const meta = facs.map(x => ({ id: _rFactorIngredientId(x), name: _rFactorName(x) })).filter(m => m.id);
  if (ixf) meta.push({ id: '~index', name: ixf.name });
  if (!meta.length) return null;
  // Response per formulation per parameter (13q): the parameter's plain-name
  // readings — no run condition when there are any (_resultArms), the mean of
  // their test-date means — with curves and distributions at their final / D50
  // (flMeasNum). It averaged every reading across 25 °C and 40 °C, scalars only.
  const sampForm = {}; (f.samples || []).forEach(s => { sampForm[s.id] = s.formulationId; });
  const testsOf = {};
  (f.tests || []).forEach(t => { const fid = sampForm[t.sampleId]; if (fid) (testsOf[fid] || (testsOf[fid] = [])).push(t); });
  const mean = {}, arms0 = {};
  Object.keys(testsOf).forEach(fid => {
    mean[fid] = {};
    if (typeof _resultArms !== 'function') return;
    _resultArms(testsOf[fid]).forEach((arms, p) => { if (arms[0] && isFinite(arms[0].mean)) { mean[fid][p] = arms[0].mean; (arms0[p] || (arms0[p] = [])).push([fid, arms[0]]); } });
  });
  // One sample followed over weeks (a cure): its latest day, as the DOE Matrix reads it, not the mean of the weeks.
  if (typeof _asmIsSeries === 'function') Object.keys(arms0).forEach(p => {
    const of = fid => testsOf[fid].flatMap(t => (t.measurements || []).filter(m => (m.parameter || '').trim() === p));
    if (arms0[p].filter(([fid]) => _asmIsSeries(of(fid))).length * 2 >= arms0[p].length) arms0[p].forEach(([fid, a]) => { mean[fid][p] = a.latest; });
  });
  // factor wt% per formulation (normalised, so batch scale can't confound)
  const fval = {};
  forms.forEach(form => { const wt = _rDoeFormWtPct(form); fval[form.id] = {}; meta.forEach(m => { fval[form.id][m.id] = m.id === '~index' ? (_doeRunIndex(d, form) || {}).level : wt[m.id]; }); });
  const params = new Set(); Object.keys(mean).forEach(fid => Object.keys(mean[fid]).forEach(p => params.add(p)));
  if (!params.size) return null;
  const corrs = [];
  meta.forEach(m => params.forEach(p => {
    const xs = [], ys = [];
    forms.forEach(form => {
      const xv = fval[form.id] && fval[form.id][m.id], yv = mean[form.id] && mean[form.id][p];
      if (isFinite(xv) && isFinite(yv)) { xs.push(xv); ys.push(yv); }
    });
    if (xs.length >= 3) { const c = _statPearson(xs, ys); if (c && isFinite(c.r)) corrs.push({ factor: m.name, response: p, r: c.r, n: xs.length }); }
  }));
  if (!corrs.length) return null;
  corrs.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  const nTested = new Set((f.tests || []).map(t => sampForm[t.sampleId]).filter(Boolean)).size;
  return { correlations: corrs, nRunsTested: nTested };
}
function _rDoeAnalysisSection(f) {
  const a = _rDoeAnalysis(f); if (!a) return null;
  const rows = a.correlations.slice(0, 8).map(c => ({ factor: c.factor, response: c.response, r: `${c.r >= 0 ? '+' : ''}${c.r.toFixed(2)}`, n: c.n }));
  return { title: flMsg('ui.rpt.analysis_runs', null, "Analysis: what the runs show"), html:
    `<p style="font-size:11.5px;color:var(--dk-muted, #64748b);margin:0 0 6px">Pearson correlation of each factor against each measured response across the ${a.nRunsTested} tested run${a.nRunsTested === 1 ? '' : 's'} — which factors most drive each outcome. A screening read from the runs so far; fit a model in the DOE Matrix for interactions and optima.</p>` +
    _rTable([{ t: flMsg('ui.rpt.col_factor', null, "Factor"), i: 'factor' }, { t: flMsg('ui.rpt.col_response', null, "Response"), i: 'response' }, { t: 'r', i: 'r', num: true }, { t: flMsg('ui.rpt.col_runs', null, "Runs"), i: 'n', num: true }], rows) };
}

// Months → readable ("~3.4 mo" / "~1.6 yr"), for shelf-life estimates.
function _rFmtMonths(m) { return m < 24 ? `${Math.round(m * 10) / 10} mo` : `${(m / 12).toFixed(1)} yr`; }

// Per-parameter shelf-life projections over time, reusing the Stability view's
// ICH-Q1E estimator (_stabShelfLife). Bridges the gap where reports showed only
// "drifting" but never the projected shelf life the Stability workspace computes.
// CONDITION-AWARE: points are grouped by parameter × run condition (Storage
// temp/RH), so a two-condition study (25 °C vs 40 °C) yields a separate estimate
// per condition instead of a muddled pooled trend. Skips groups with no spec,
// <3 dated points, a flat trend, or a projection beyond ~5 years (= stable).
function _rShelfLifeRollup(tests, formulaId) {
  if (typeof _stabShelfLife !== 'function') return [];
  const groups = {};
  (tests || []).forEach(t => {
    const d = t.testDate ? new Date(t.testDate) : null;
    if (!d || isNaN(d.getTime())) return;
    (t.measurements || []).forEach(m => {
      const name = (m.parameter || '').trim(); if (!name) return;
      if (typeof _measType === 'function' && _measType(m) !== 'scalar') return;
      const v = parseFloat(m.value); if (!isFinite(v)) return;
      const cond = (typeof _condSummary === 'function') ? (_condSummary(m) || '') : '';
      const key = name + '\u0000' + cond;
      const g = groups[key] || (groups[key] = { name, cond, unit: m.unit || '', spec: null, points: [] });
      if (!g.unit && m.unit) g.unit = m.unit;
      if (!g.spec) g.spec = _rSpecOf(m, t.templateId);
      g.points.push({ date: d, value: v });
    });
  });
  // Judged by the Stability view's shared rule (stabShelfLifeAssess): months
  // from T₀ against the formula's target shelf life when set.
  const target = (typeof stabTargetShelfLife === 'function') ? stabTargetShelfLife(formulaId) : null;
  const out = [];
  Object.keys(groups).forEach(k => {
    const g = groups[k];
    // One point per test DATE (the mean of that day's readings), like the
    // Stability view: replicates are not separate time points, and counting
    // them narrowed the 95% bound with precision the study does not have.
    const byDay = new Map();
    g.points.forEach(p => { const d = p.date.toISOString().slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(p.value); });
    g.points = [...byDay.entries()].map(([d, vs]) => ({ date: new Date(d), value: vs.reduce((a, b) => a + b, 0) / vs.length }));
    if (!g.spec || g.points.length < 3) return;
    g.points.sort((a, b) => a.date - b.date);
    let sl; try { sl = _stabShelfLife(g.points, g.spec, g.unit); } catch (_) { sl = null; }
    if (!sl || !Number.isFinite(sl.remainingMonths)) return;
    const first = g.points[0].value, last = g.points[g.points.length - 1].value;
    const driftPct = first !== 0 ? Math.round(100 * (last - first) / Math.abs(first)) : 0;
    const exhausted = sl.remainingMonths <= 0.05 && sl.r2 >= 0.3;
    const a = (typeof stabShelfLifeAssess === 'function') ? stabShelfLifeAssess(sl, target) : null;
    if (!a && !exhausted) return;
    const shelf = exhausted ? 0 : (a.ciTotal != null ? a.ciTotal : a.pointTotal);   // conservative, from T₀
    out.push({ name: g.name, cond: g.cond, unit: g.unit, sl, a, shelf, exhausted, n: g.points.length, driftPct });
  });
  return out.sort((x, y) => (x.exhausted ? -1 : x.a.level) - (y.exhausted ? -1 : y.a.level) || x.shelf - y.shelf);
}
function _rShelfLifeFindings(tests, maxN, formulaId) {
  return _rShelfLifeRollup(tests, formulaId).slice(0, maxN || 2).map(r => {
    const at = r.cond ? flMsg('ui.rpt.w14_under_cond', { cond: r.cond }, "（{{cond}}）") : '';
    const lim = `${_rNum(r.sl.limit)}${r.unit ? ' ' + r.unit : ''}`;
    if (r.exhausted) return { kind: 'shelf-life', sev: 'bad', subject: r.name,
      text: flMsg('ui.rpt.w14_shelf_exhausted', { name: r.name, at, edge: r.sl.edge, lim }, "{{name}}{{at}} 按当前趋势已达到或超过 {{edge}} 限值（{{lim}}）——保质期实质上已耗尽；请复检并考虑重新配方。") };
    const a = r.a;
    const ci = a.ciTotal != null ? flMsg('ui.rpt.w14_conservative_est', { months: _rFmtMonths(a.ciTotal) }, "，保守估计约 {{months}}") : '';
    const vs = a.verdict === 'short' ? flMsg('ui.rpt.w14_vs_short', { months: _rFmtMonths(a.target) }, "，未达到 {{months}} 的目标保质期")
      : a.verdict === 'marginal' ? flMsg('ui.rpt.w14_vs_marginal', { months: _rFmtMonths(a.target) }, "，与 {{months}} 的目标接近（趋势线达到，95% 置信下界未达到）")
      : a.verdict === 'meets' ? flMsg('ui.rpt.w14_vs_meets', { months: _rFmtMonths(a.target) }, "，达到 {{months}} 的目标") : '';
    return { kind: 'shelf-life', sev: a.level === 0 ? 'bad' : a.level === 1 ? 'warn' : 'info', subject: r.name,
      text: flMsg('ui.rpt.w14_shelf_trends', { name: r.name, at, edge: r.sl.edge, lim, months: _rFmtMonths(a.pointTotal), ci, r2: r.sl.r2.toFixed(2), vs, overdue: a.overdue ? flMsg('ui.rpt.w14_shelf_overdue', { date: a.crossDate }, "预计达到限值的时间（约 {{date}}）已过，样品目前可能已超出规格：请复检。") : '' }, "{{name}}{{at}} 的趋势正逼近 {{edge}} 限值（{{lim}}）；自 T₀ 起预计保质期约 {{months}}{{ci}}（R²={{r2}}）{{vs}}。{{overdue}}") };
  });
}
// A dedicated report section: the shelf-life table (a Conditions column appears
// only when at least one parameter was measured under a declared run condition).
function _rStabilitySection(tests, formulaId) {
  const rollup = _rShelfLifeRollup(tests, formulaId);
  if (!rollup.length) return null;
  const hasCond = rollup.some(r => r.cond);
  const rows = rollup.map(r => ({
    param: r.name + (r.unit ? ` (${r.unit})` : ''),
    cond: r.cond || '—',
    n: r.n,
    drift: `${r.driftPct > 0 ? '+' : ''}${r.driftPct}%`,
    toward: `${r.sl.edge} (${_rNum(r.sl.limit)})`,
    shelf: r.exhausted ? 'exhausted' : `~${_rFmtMonths(r.a.pointTotal)}${r.a.ciTotal != null ? ` (95%: ~${_rFmtMonths(r.a.ciTotal)})` : ''}${r.a.overdue ? `; crossed ~${r.a.crossDate}, overdue` : ''}`,
    vs: r.exhausted ? '—' : (r.a.verdict === 'short' ? flMsg('ui.rpt.col_short', null, "Short") : r.a.verdict === 'marginal' ? flMsg('ui.rpt.col_marginal', null, "Marginal") : r.a.verdict === 'meets' ? flMsg('ui.rpt.col_meets', null, "Meets") : '—') + (r.a.overdue ? flMsg('ui.rpt.overdue', null, " · overdue") : ''),
  }));
  const hasTarget = rollup.some(r => r.a && r.a.target);
  const cols = [{ t: flMsg('ui.col.parameter', null, "Parameter"), i: 'param' }];
  if (hasCond) cols.push({ t: flMsg('ui.rpt.col_conditions', null, "Conditions"), i: 'cond' });
  cols.push({ t: flMsg('ui.rpt.col_points', null, "Points"), i: 'n', num: true }, { t: flMsg('ui.rpt.col_drift', null, "Drift"), i: 'drift', num: true }, { t: flMsg('ui.rpt.col_toward_limit', null, "Toward limit"), i: 'toward' }, { t: flMsg('ui.rpt.col_shelf_life', null, "Shelf life from T₀ (est.)"), i: 'shelf' });
  const tgt = hasTarget ? (rollup.find(r => r.a && r.a.target) || {}).a : null;
  if (hasTarget) cols.push({ t: flMsg('ui.rpt.col_vs_target', { t: _rFmtMonths(tgt.target) }, "vs {{t}} target"), i: 'vs' });
  return { title: flMsg('ui.rpt.stability_shelf', null, "Stability & shelf-life"), html:
    `<p style="font-size:11.5px;color:var(--dk-muted, #64748b);margin:0 0 6px">Projected from each parameter's measured trend over time, extrapolated to its spec limit (ICH&nbsp;Q1E-style, conservative 95% one-sided bound)${hasCond ? ', computed separately per run condition' : ''}. A planning estimate from the data on hand, not a validated expiry.</p>` +
    _rTable(cols, rows) };
}

// The pass/fail spec bounds for a measurement (scalar only) → { min, max, target }
// or null. Lets the trend charts draw the actual limit a value is measured against.
function _rSpecOf(m, templateId) {
  if (typeof _resolveSpec !== 'function' || typeof _measType !== 'function') return null;
  if (_measType(m) !== 'scalar') return null;
  let s; try { s = _resolveSpec(m, templateId).spec; } catch (_) { return null; }
  if (!s || (s.min == null && s.max == null && s.target == null)) return null;
  return { min: s.min, max: s.max, target: s.target };
}

// Fit a spec into a chart's y-extent: include only bounds near the data (a limit
// 100× away would flatten the trend), and return the bounds to draw. The point
// is proximity — you see a limit exactly when a value is trending toward it.
function _rSpecFit(dataMin, dataMax, spec) {
  let lo = dataMin, hi = dataMax; const draw = [];
  if (spec) {
    const span = (dataMax - dataMin) || Math.abs(dataMax) || 1;
    [spec.min, spec.max, spec.target].forEach(v => {
      if (v == null) return;
      if (v >= dataMin - span && v <= dataMax + span) { draw.push(v); if (v < lo) lo = v; if (v > hi) hi = v; }
    });
  }
  return { lo, hi, draw };
}
// Dashed red limit lines across the plot at each drawn spec bound.
function _rSpecLines(draw, Y, x0, x1) {
  return (draw || []).map(v => `<line x1="${x0}" y1="${Y(v).toFixed(1)}" x2="${x1}" y2="${Y(v).toFixed(1)}" stroke="#dc2626" stroke-width="0.7" stroke-dasharray="3 2" opacity="0.6"/>`).join('');
}

// A compact inline sparkline for one parameter's series (fail points in red, the
// spec limit as a dashed red line when the trend runs near it).
function _rSparkline(P) {
  const pts = P.points; if (pts.length < 2) return '';
  const W = 190, H = 46, ml = 4, mr = 4, mt = 6, mb = 6, iw = W - ml - mr, ih = H - mt - mb;
  const xs = pts.map(p => p.date.getTime()), ys = pts.map(p => p.value);
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  let ymin = Math.min(...ys), ymax = Math.max(...ys); if (ymin === ymax) { ymin -= 1; ymax += 1; }
  const fit = _rSpecFit(ymin, ymax, P.spec); ymin = fit.lo; ymax = fit.hi;
  const pad = (ymax - ymin) * 0.18 || 1; ymin -= pad; ymax += pad;
  const X = t => ml + (xmax === xmin ? 0.5 : (t - xmin) / (xmax - xmin)) * iw;
  const Y = v => mt + (1 - (v - ymin) / (ymax - ymin)) * ih;
  const path = pts.map((p, i) => (i ? 'L' : 'M') + X(p.date.getTime()).toFixed(1) + ' ' + Y(p.value).toFixed(1)).join(' ');
  const dots = pts.map(p => `<circle cx="${X(p.date.getTime()).toFixed(1)}" cy="${Y(p.value).toFixed(1)}" r="${p.fail ? 2.8 : 1.9}" fill="${p.fail ? '#dc2626' : '#2563eb'}"/>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;margin:2px 0">${_rSpecLines(fit.draw, Y, ml, W - mr)}<path d="${path}" fill="none" stroke="#2563eb" stroke-width="1.4"/>${dots}</svg>`;
}

// Small-multiples: a grid of per-parameter sparklines, failing/drifting first.
function _rParamTrendsSection(tests) {
  const roll = _rParamRollup(tests).filter(P => P.points.length >= 2).sort(_rParamOrder);
  if (!roll.length) return null;
  const top = roll.slice(0, 6);
  const cards = top.map(P => {
    const badge = P.fail > 0 ? `<span class="pill bad">${flMsg('ui.rpt.badge_fail_n', { n: P.fail }, "{{n}} fail")}</span>` : P.n ? `<span class="pill ok">${P.pass}/${P.n}</span>` : '';   // no spec: no "0/0" (30 Nov)
    const drift = (P.points.length >= 2 && P.driftPct) ? `<span>${P.driftPct > 0 ? '▲' : '▼'} ${Math.abs(P.driftPct)}%</span>` : '';
    return `<div class="rpt-chart" style="border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:8px;padding:8px 10px;break-inside:avoid">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;font-size:11.5px;margin-bottom:1px"><strong style="color:var(--dk-text, #0f172a)">${_rEsc(P.name)}</strong>${badge}</div>
      ${_rSparkline(P)}
      <div style="display:flex;justify-content:space-between;font-size:10px;color:var(--dk-muted, #64748b)">${`<span>${flMsg('ui.rpt.latest_pre', null, "latest ")}${_rEsc(_rAmt(P.latest.value))}${P.unit ? ' ' + _rEsc(P.unit) : ''}</span>`}${drift}</div>
    </div>`;
  }).join('');
  const hasSpec = top.some(P => P.spec);
  return { title: flMsg('ui.rpt.param_trends', null, "Parameter trends"), html:
    `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-top:4px">${cards}</div>
     <p class="muted">${top.length} parameter${top.length === 1 ? '' : 's'} over time — failing or drifting shown first; red points are out-of-spec${hasSpec ? ', the dashed red line is the spec limit' : ''}, ▲/▼ = change from first to latest test.</p>` };
}

// A per-parameter summary table: pass tally, latest value, and drift direction.
function _rParamSummarySection(tests) {
  const roll = _rParamRollup(tests).sort(_rParamOrder);
  if (!roll.length) return null;
  const rows = roll.map(P => {
    const trend = (P.points.length >= 2) ? (P.driftPct ? `${P.driftPct > 0 ? '▲' : '▼'} ${Math.abs(P.driftPct)}%` : '→ 0%') : '—';
    // A parameter with no spec counts its tests and has no pass column (30 Nov: "Dry-to-touch 0 0/0"); the latest
    // value keeps its figures (0.996 printed "1").
    const pass = !P.n ? '—' : P.fail > 0 ? `<span class="pill bad">${P.pass}/${P.n}</span>` : `<span class="pill ok">${P.pass}/${P.n}</span>`;
    const latest = P.latest ? _rEsc(_rAmt(P.latest.value) + (P.unit ? ' ' + P.unit : ''))
      : P.lastText ? (P.lastText.fail ? `<span class="bad">${_rEsc(P.lastText.text)}</span>` : _rEsc(P.lastText.text)) : '—';
    return `<tr${P.fail > 0 ? ' style="background:var(--dk-red-bg, #fef2f2)"' : ''}><td>${_rEsc(P.name)}</td><td class="num">${Math.max(P.n, (P.points || []).length, P.tids ? P.tids.size : 0)}</td><td>${pass}</td><td class="num">${latest}</td><td class="num">${_rEsc(trend)}</td></tr>`;
  }).join('');
  return { title: flMsg('ui.rpt.per_param_summary', null, "Per-parameter summary"), html:
    `<table><thead><tr><th>${flMsg('ui.col.parameter', null, "Parameter")}</th><th class="num">${flMsg('ui.col.tests', null, "Tests")}</th><th>${flMsg('ui.test.tile_pass', null, "Pass")}</th><th class="num">${flMsg('ui.col.latest', null, "Latest")}</th><th class="num">${flMsg('ui.col.trend', null, "Trend")}</th></tr></thead><tbody>${rows}</tbody></table>` };
}

// Validated categorical palette (dataviz skill, light surface). Each series ALSO
// gets a distinct marker shape (below), so identity survives B/W printing and
// colour-vision deficiency — colour is never the only channel.
const _R_SERIES_COLORS = ['#2a78d6', '#1baf7a', '#eda100', '#008300', '#4a3aa7', '#e34948', '#e87ba4', '#eb6834'];
const _R_TREND_MAX_SERIES = 8;   // beyond this the legend stops being legible

// One SVG marker shape per series slot, at (cx,cy) radius r, filled with `fill`.
function _rMarker(i, cx, cy, r, fill) {
  const n = ((i % 8) + 8) % 8, f = x => x.toFixed(1);
  const poly = ps => `<polygon points="${ps.map(p => f(p[0]) + ',' + f(p[1])).join(' ')}" fill="${fill}"/>`;
  switch (n) {
    case 0: return `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"/>`;                       // circle
    case 1: return `<rect x="${f(cx - r)}" y="${f(cy - r)}" width="${f(2 * r)}" height="${f(2 * r)}" fill="${fill}"/>`; // square
    case 2: return poly([[cx, cy - r], [cx + r, cy + r], [cx - r, cy + r]]);                                 // triangle up
    case 3: return poly([[cx, cy - r], [cx + r, cy], [cx, cy + r], [cx - r, cy]]);                           // diamond
    case 4: return poly([[cx, cy + r], [cx + r, cy - r], [cx - r, cy - r]]);                                 // triangle down
    case 5: { const p = []; for (let k = 0; k < 5; k++) { const a = -Math.PI / 2 + k * 2 * Math.PI / 5; p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return poly(p); } // pentagon
    case 6: { const p = []; for (let k = 0; k < 10; k++) { const rr = k % 2 ? r * 0.45 : r; const a = -Math.PI / 2 + k * Math.PI / 5; p.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]); } return poly(p); } // star
    default: { const t = r * 0.42; return poly([[cx - t, cy - r], [cx + t, cy - r], [cx + t, cy - t], [cx + r, cy - t], [cx + r, cy + t], [cx + t, cy + t], [cx + t, cy + r], [cx - t, cy + r], [cx - t, cy + t], [cx - r, cy + t], [cx - r, cy - t], [cx - t, cy - t]]); } // plus
  }
}

// The numeric parameter with the most DATED measurements, split into one time
// series PER SAMPLE (each sample carrying its batch). Same-day replicates within
// a series collapse to a daily mean, so a sample reads as one clean trajectory
// instead of a vertical zig-zag through every repeat reading.
function _rTopTrend(tests) {
  const byParam = {};
  (tests || []).forEach(t => {
    const d = t.testDate ? new Date(t.testDate) : null;
    if (!d || isNaN(d.getTime())) return;
    const samp = t.sampleId ? (db.samples || []).find(s => s.id === t.sampleId) : null;
    const batch = samp && samp.batchId ? (db.batches || []).find(b => b.id === samp.batchId) : null;
    const key = samp ? samp.id : (t.sampleId || '—');
    const sLabel = samp ? (samp.uid || samp.name || flMsg('ui.rpt.col_sample', null, "Sample")) : '—';
    const bLabel = batch ? (batch.uid || batch.name || '') : '';
    (t.measurements || []).forEach(m => {
      const p = (m.parameter || '').trim(), v = flMeasNum(m).value;   // not "12 points" / "6B" (12v)
      if (!p || !isFinite(v)) return;
      const cond = typeof flReadingCondKey === 'function' ? flReadingCondKey(m, t) : '';
      (byParam[p] || (byParam[p] = [])).push({ date: d, value: v, unit: m.unit || '', key, sLabel, bLabel, cond });
    });
  });
  let best = null, bestN = 2;
  Object.keys(byParam).forEach(p => { if (byParam[p].length > bestN) { best = p; bestN = byParam[p].length; } });
  if (!best) return null;
  const raw = byParam[best];
  const unit = (raw.find(r => r.unit) || {}).unit || '';

  // Bucket by sample AND run condition (13q: a 25 °C and a 40 °C pull taken the
  // same day were averaged into one point), then collapse each day to a mean.
  const conds = [...new Set(raw.map(r => r.cond))].sort((x, y) => ((x ? 1 : 0) - (y ? 1 : 0)) || x.localeCompare(y));
  const ctags = conds.length > 1 ? ((typeof flCondTags === 'function') ? flCondTags(conds.map(c => c ? flCondKeyLabel(c) : '')) : conds) : [];
  const tagOf = (c) => conds.length > 1 ? ' · ' + ctags[conds.indexOf(c)] : '';
  const smap = {};
  raw.forEach(r => {
    const sk = r.key + '\u0000' + r.cond;
    const s = smap[sk] || (smap[sk] = { key: sk, label: r.sLabel + tagOf(r.cond), batch: r.bLabel, days: {} });
    const dk = r.date.getFullYear() + '-' + r.date.getMonth() + '-' + r.date.getDate();
    const day = s.days[dk] || (s.days[dk] = { date: r.date, sum: 0, n: 0 });
    day.sum += r.value; day.n += 1;
  });
  let series = Object.keys(smap).map(k => {
    const s = smap[k];
    const points = Object.keys(s.days)
      .map(dk => ({ date: s.days[dk].date, value: s.days[dk].sum / s.days[dk].n }))
      .sort((a, b) => a.date - b.date);
    return { key: s.key, label: s.label, batch: s.batch, points, n: points.length };
  }).sort((a, b) => b.n - a.n || (a.label < b.label ? -1 : 1));

  // Cap coloured series; note how many were dropped.
  let hidden = 0;
  if (series.length > _R_TREND_MAX_SERIES) { hidden = series.length - _R_TREND_MAX_SERIES; series = series.slice(0, _R_TREND_MAX_SERIES); }

  // Only show the batch sub-label when series span more than one batch.
  const showBatch = new Set(series.map(s => s.batch).filter(Boolean)).size > 1;
  return { param: best, unit, series, showBatch, shown: series.length, total: series.length + hidden, hidden, readings: raw.length };
}

// A dependency-free inline SVG multi-series line chart (prints crisp; no viz-engine).
function _rTrendSVG(tr) {
  const W = 640, H = 188, ml = 50, mr = 14, mt = 12, mb = 26, iw = W - ml - mr, ih = H - mt - mb;
  const all = tr.series.reduce((a, s) => a.concat(s.points), []);
  if (!all.length) return '';
  const xs = all.map(p => p.date.getTime()), ys = all.map(p => p.value);
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  let ymin = Math.min(...ys), ymax = Math.max(...ys);
  if (ymin === ymax) { ymin -= 1; ymax += 1; }
  const pad = (ymax - ymin) * 0.12; ymin -= pad; ymax += pad;
  const X = t => ml + (xmax === xmin ? 0.5 : (t - xmin) / (xmax - xmin)) * iw;
  const Y = v => mt + (1 - (v - ymin) / (ymax - ymin)) * ih;
  const fy = v => _rNum(v, (ymax - ymin) < 10 ? 2 : 0);
  const body = tr.series.map((s, si) => {
    const color = _R_SERIES_COLORS[si % _R_SERIES_COLORS.length];
    const line = s.points.length > 1
      ? `<path d="${s.points.map((p, i) => (i ? 'L' : 'M') + X(p.date.getTime()).toFixed(1) + ' ' + Y(p.value).toFixed(1)).join(' ')}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/>`
      : '';
    const marks = s.points.map(p => _rMarker(si, X(p.date.getTime()), Y(p.value), 3.6, color)).join('');
    return line + marks;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;font:10px sans-serif;margin:4px 0">
    <line x1="${ml}" y1="${mt}" x2="${ml}" y2="${mt + ih}" stroke="#e2e8f0"/>
    <line x1="${ml}" y1="${mt + ih}" x2="${ml + iw}" y2="${mt + ih}" stroke="#e2e8f0"/>
    <text x="${ml - 6}" y="${mt + 4}" text-anchor="end" fill="#94a3b8">${_rEsc(fy(ymax))}</text>
    <text x="${ml - 6}" y="${mt + ih}" text-anchor="end" fill="#94a3b8">${_rEsc(fy(ymin))}</text>
    <text x="${ml}" y="${H - 8}" fill="#94a3b8">${_rEsc(_rDate(new Date(xmin)))}</text>
    <text x="${ml + iw}" y="${H - 8}" text-anchor="end" fill="#94a3b8">${_rEsc(_rDate(new Date(xmax)))}</text>
    ${body}
  </svg>`;
}

// Legend — a colour+shape swatch per series with the label in ink (text never
// wears the series colour). Identity is thus never colour-alone.
function _rTrendLegend(tr) {
  const items = tr.series.map((s, si) => {
    const color = _R_SERIES_COLORS[si % _R_SERIES_COLORS.length];
    const swatch = `<svg width="13" height="13" viewBox="0 0 13 13" style="flex:none">${_rMarker(si, 6.5, 6.5, 4, color)}</svg>`;
    const label = _rEsc(s.label) + (tr.showBatch && s.batch ? ' · ' + _rEsc(s.batch) : '');
    return `<span style="display:inline-flex;align-items:center;gap:5px;margin:0 12px 3px 0;font-size:11px;color:var(--dk-text-2, #334155)">${swatch}${label}</span>`;
  }).join('');
  return `<div style="display:flex;flex-wrap:wrap;align-items:center;margin-top:2px">${items}</div>`;
}

// Section wrapper (null when there's no chartable trend).
function _rTrendSection(tests) {
  const tr = _rTopTrend(tests);
  if (!tr) return null;
  // Don't double-print the unit when the parameter name already carries it,
  // e.g. "Viscosity (KU)" + unit "KU" → "Viscosity (KU)", not "… (KU) (KU)".
  const unitSuffix = (tr.unit && tr.param.indexOf(tr.unit) === -1) ? ' (' + tr.unit + ')' : '';
  const label = tr.param + unitSuffix;
  const sN = tr.total, sWord = sN === 1 ? 'sample' : 'samples';
  const shownNote = tr.hidden ? flMsg('ui.rpt.w14_top_shown', { shown: tr.shown, total: sN }, "（仅显示前 {{shown}} / {{total}} 项）") : '';
  const caption = flMsg('ui.rpt.w14_trend_caption', { label, readings: tr.readings, n: sN, sWord: flMsg('ui.rpt.w14_sample_unit', null, "个样品"), shownNote }, "{{label}} 随时间变化——每个样品一条线，为日均值。{{readings}} 次读数，覆盖 {{n}} {{sWord}}{{shownNote}}。");
  // The chart and its legend are one block on paper: the paginator never splits a .rpt-chart (30 Nov).
  return { title: `${flMsg('ui.rpt.sec_trend_pre', null, "Trend: ")}${label}`,
    html: `<div class="rpt-chart">${_rTrendSVG(tr)}${_rTrendLegend(tr)}</div><p class="muted">${_rEsc(caption)}</p>` };
}

// PROJECT-level parameter trends. A project spans multiple formulas, so we must
// NOT pool a parameter into one line (that would average incommensurable recipes
// — the exact zig-zag/averaging problem). Instead: small-multiples where each
// mini-chart is a parameter and each LINE is a sample (kept distinct), with a
// single shared sample legend (colour+shape per sample, stable across charts).
function _rProjectParamTrends(tests) {
  const samples = [], sIdx = {};        // stable per-sample colour index
  const byParam = {};                    // param → { unit, n, fail, series: {sid:{sid,pts}} }
  (tests || []).forEach(t => {
    const d = t.testDate ? new Date(t.testDate) : null; const dated = d && !isNaN(d.getTime());
    const samp = t.sampleId ? (db.samples || []).find(s => s.id === t.sampleId) : null;
    const sid = samp ? samp.id : (t.sampleId || '—');
    if (!(sid in sIdx)) {
      sIdx[sid] = samples.length;
      const batch = samp && samp.batchId ? (db.batches || []).find(b => b.id === samp.batchId) : null;
      samples.push({ id: sid, label: samp ? (samp.uid || samp.name || flMsg('ui.rpt.col_sample', null, "Sample")) : '—', batch: batch ? (batch.uid || batch.name || '') : '' });
    }
    (t.measurements || []).forEach(m => {
      const name = (m.parameter || '').trim(); if (!name) return;
      const st = (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '';
      // One chart per parameter × run condition (13q): the 25 °C and 40 °C
      // pulls of one sample were joined into one zigzag line.
      const cond = typeof flReadingCondKey === 'function' ? flReadingCondKey(m, t) : '';
      const pk = name + '\u0000' + cond;
      const P = byParam[pk] || (byParam[pk] = { param: name, cond, unit: m.unit || '', n: 0, fail: 0, series: {}, spec: null });
      if (!P.unit && m.unit) P.unit = m.unit;
      if (!P.spec) P.spec = _rSpecOf(m, t.templateId);
      if (st === 'pass' || st === 'fail') { P.n++; if (st === 'fail') P.fail++; }
      const v = flMeasNum(m).value;   // a curve's representative, never its point count (12v)
      if (dated && isFinite(v)) (P.series[sid] || (P.series[sid] = { sid, pts: [] })).pts.push({ date: d, value: v, fail: st === 'fail' });
    });
  });

  // Name the condition charts as the DOE Matrix and Coverage name the columns.
  const condsOf = {};
  Object.values(byParam).forEach(P => { (condsOf[P.param] || (condsOf[P.param] = [])).push(P.cond); });
  const nameOf = (P) => {
    const cs = condsOf[P.param].slice().sort((x, y) => ((x ? 1 : 0) - (y ? 1 : 0)) || x.localeCompare(y));
    if (cs.length < 2 || !P.cond) return P.param;
    const tags = (typeof flCondTags === 'function') ? flCondTags(cs.map(c => c ? flCondKeyLabel(c) : '')) : cs;
    return `${P.param} · ${tags[cs.indexOf(P.cond)]}`;
  };
  const params = Object.keys(byParam).map(pk => {
    const P = byParam[pk];
    const name = nameOf(P);
    const series = Object.keys(P.series).map(k => { const s = P.series[k]; s.pts.sort((a, b) => a.date - b.date); return s; });
    const totalPts = series.reduce((a, s) => a + s.pts.length, 0);
    return { name, unit: P.unit, fail: P.fail, series, spec: P.spec, totalPts, chartable: totalPts >= 2 && series.some(s => s.pts.length >= 1) };
  }).filter(p => p.chartable);
  if (!params.length) return null;
  // Failing parameters first, then the most-measured.
  params.sort((a, b) => (b.fail > 0) - (a.fail > 0) || b.totalPts - a.totalPts || a.name.localeCompare(b.name));
  const top = params.slice(0, 6);

  const shown = samples.slice(0, _R_SERIES_COLORS.length);
  const showBatch = new Set(shown.map(s => s.batch).filter(Boolean)).size > 1;
  const legend = `<div style="display:flex;flex-wrap:wrap;align-items:center;margin:2px 0 6px">${shown.map((s, i) => {
    const color = _R_SERIES_COLORS[i % _R_SERIES_COLORS.length];
    return `<span style="display:inline-flex;align-items:center;gap:5px;margin:0 12px 3px 0;font-size:11px;color:var(--dk-text-2, #334155)"><svg width="13" height="13" viewBox="0 0 13 13" style="flex:none">${_rMarker(i, 6.5, 6.5, 4, color)}</svg>${_rEsc(s.label)}${showBatch && s.batch ? ' · ' + _rEsc(s.batch) : ''}</span>`;
  }).join('')}</div>`;

  const cards = top.map(p => {
    const unitSuffix = (p.unit && p.name.indexOf(p.unit) === -1) ? ' (' + p.unit + ')' : '';
    const badge = p.fail > 0 ? `<span class="pill bad">${flMsg('ui.rpt.badge_fail_n', { n: p.fail }, "{{n}} fail")}</span>` : '';
    return `<div class="rpt-chart" style="border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:8px;padding:8px 10px;break-inside:avoid">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;font-size:11.5px;margin-bottom:1px"><strong style="color:var(--dk-text, #0f172a)">${_rEsc(p.name + unitSuffix)}</strong>${badge}</div>
      ${_rMiniTrendSVG(p, sIdx)}
    </div>`;
  }).join('');
  const hiddenS = samples.length - shown.length;
  return { title: flMsg('ui.rpt.param_trends', null, "Parameter trends"), html:
    legend +
    `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px">${cards}</div>
     <p class="muted">${flMsg('ui.rpt.w14_param_trends_note', { n: top.length, spec: top.some(p => p.spec) ? flMsg('ui.rpt.w14_dashed_spec', null, "，红色虚线为规格限值") : '', hidden: hiddenS > 0 ? flMsg('ui.rpt.w14_more_not_charted', { n: hiddenS }, "；另有 {{n}} 个样品未绘图") : '' }, "{{n}} 个参数随时间变化——每个样品一条线（颜色／形状见上方图例）；红色标记为超出规格{{spec}}。不合格参数排在前面{{hidden}}。")}</p>` };
}

// A compact multi-series (one line per sample) trend for a single parameter.
function _rMiniTrendSVG(p, sIdx) {
  const drawable = p.series.filter(s => (sIdx[s.sid] || 0) < _R_SERIES_COLORS.length);
  const all = drawable.reduce((a, s) => a.concat(s.pts), []);
  if (!all.length) return '';
  const W = 300, H = 116, ml = 40, mr = 10, mt = 8, mb = 22, iw = W - ml - mr, ih = H - mt - mb;
  const xs = all.map(x => x.date.getTime()), ys = all.map(x => x.value);
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  let ymin = Math.min(...ys), ymax = Math.max(...ys); if (ymin === ymax) { ymin -= 1; ymax += 1; }
  const fit = _rSpecFit(ymin, ymax, p.spec); ymin = fit.lo; ymax = fit.hi;
  const pad = (ymax - ymin) * 0.14 || 1; ymin -= pad; ymax += pad;
  const X = t => ml + (xmax === xmin ? 0.5 : (t - xmin) / (xmax - xmin)) * iw;
  const Y = v => mt + (1 - (v - ymin) / (ymax - ymin)) * ih;
  const fy = v => _rNum(v, (ymax - ymin) < 10 ? 2 : 0);
  const body = drawable.map(s => {
    const ci = sIdx[s.sid] || 0, color = _R_SERIES_COLORS[ci % _R_SERIES_COLORS.length];
    const line = s.pts.length > 1 ? `<path d="${s.pts.map((pt, i) => (i ? 'L' : 'M') + X(pt.date.getTime()).toFixed(1) + ' ' + Y(pt.value).toFixed(1)).join(' ')}" fill="none" stroke="${color}" stroke-width="1.4"/>` : '';
    const marks = s.pts.map(pt => _rMarker(ci, X(pt.date.getTime()), Y(pt.value), pt.fail ? 3 : 2.4, pt.fail ? '#dc2626' : color)).join('');
    return line + marks;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;font:9px sans-serif;margin:2px 0">
    <line x1="${ml}" y1="${mt}" x2="${ml}" y2="${mt + ih}" stroke="#e2e8f0"/>
    <line x1="${ml}" y1="${mt + ih}" x2="${ml + iw}" y2="${mt + ih}" stroke="#e2e8f0"/>
    <text x="${ml - 5}" y="${mt + 4}" text-anchor="end" fill="#94a3b8">${_rEsc(fy(ymax))}</text>
    <text x="${ml - 5}" y="${mt + ih}" text-anchor="end" fill="#94a3b8">${_rEsc(fy(ymin))}</text>
    <text x="${ml}" y="${H - 6}" fill="#94a3b8">${_rEsc(_rDate(new Date(xmin)))}</text>
    <text x="${ml + iw}" y="${H - 6}" text-anchor="end" fill="#94a3b8">${_rEsc(_rDate(new Date(xmax)))}</text>
    ${_rSpecLines(fit.draw, Y, ml, ml + iw)}${body}
  </svg>`;
}

// ============================================================
// FORMULATION report spec — a formulation dossier.
// ============================================================
registerReportSpec('formulation', {
  title: flMsg('ui.rpt.title_formula', null, "Formula Dossier"),
  find: id => (db.formulations || []).find(f => f.id === id),
  name: f => f.name || f.uid || flMsg('ui.col.formula', null, "Formula"),
  gather: f => {
    const cost = (!_rHideCost && typeof computeFormulationCost === 'function') ? (computeFormulationCost(f) || {}) : {};
    const batches = (db.batches || []).filter(b => b.formulationId === f.id);
    const samples = (db.samples || []).filter(s => s.formulationId === f.id);
    const sampIds = new Set(samples.map(s => s.id));
    const tests = (db.testResults || []).filter(t => sampIds.has(t.sampleId));
    const versions = (db.formulaVersions || []).filter(v => v.formulationId === f.id);
    const project = f.projectId ? (db.projects || []).find(p => p.id === f.projectId) : null;
    return { formula: f, cost, batches, samples, tests, versions, project, ...(_rTestRollup(tests)) };
  },
  aiContext: (f) => {
    const x = f.formula;
    return [
      flMsg('ui.rpt.w14_rt_formulation', null, "报告类型：配方。"),
      `Name: ${x.name || '—'} (${x.uid || flMsg('ui.rpt.no_id', null, "no id")}). ${flMsg('ui.rpt.w14_ai_x_status', { status: x.status || '—' }, "状态：{{status}}。")}`,
      f.project ? flMsg('ui.rpt.w14_proj_line_f', { name: f.project.name }, "项目：{{name}}。") : '',
      f.cost.perKg != null ? flMsg('ui.rpt.w14_cost_line', { cost: _rCost(f.cost.perKg) }, "成本：{{cost}}/kg。") : '',
      flMsg('ui.rpt.w14_formula_counts', { rows: (x.composition || []).length, versions: f.versions.length, batches: f.batches.length, samples: f.samples.length, tests: f.tests.length }, "组成行数：{{rows}}。版本：{{versions}}。已制备批次：{{batches}}。样品：{{samples}}。检测报告：{{tests}}。"),
      f.evaluated ? flMsg('ui.rpt.w14_formula_results', { evaluated: f.evaluated, pass: f.pass, fail: f.fail, rate: Math.round(100 * f.pass / f.evaluated) }, "检测结果：已评估 {{evaluated}} 项——通过 {{pass}} 项，不合格 {{fail}} 项（通过率 {{rate}}%）。") : flMsg('ui.rpt.w14_no_test_results', null, "尚无检测结果。"),
      (function () { try { const ci = _rConditionsInfo(f.tests); return ci.conditions.length ? flMsg('ui.rpt.w14_run_conds_test', { conds: ci.conditions.join('; ') }, "检测数据中的运行条件：{{conds}}。") : ''; } catch (_) { return ''; } })(),
      x.notes ? flMsg('ui.rpt.w14_notes_line', { notes: x.notes }, "备注：{{notes}}") : '',
      (function () { try { const fnd = _rFormulationInsights(f); return fnd.length ? 'Findings:\n' + fnd.map(y => '- ' + y.text).join('\n') : ''; } catch (_) { return ''; } })(),
    ].filter(Boolean).join('\n');
  },
  aiExtras: (f, detail, opts) => {
    if (!f.evaluated && !(f.tests || []).length) return [];
    return _rAiPerfBlock(flMsg('ui.rpt.perf_assessment', null, "Performance assessment"), _rFormulationInsights(f), opts,
      flMsg('ui.rpt.w14_instr_formula', null, 'Write a short assessment (2–4 sentences) of this formula\'s performance and how it has matured across batches, then up to four prioritized recommendations as plain prose.'), 'formulation');
  },
  sections: (f, detail) => {
    const x = f.formula, out = [];
    const fx = [[flMsg('ui.col.status', null, "Status"), x.status], [flMsg('ui.col.project', null, "Project"), f.project ? f.project.name : ''], [flMsg('ui.rpt.col_version', null, "Version"), x.version]].filter(r => r[1] != null && r[1] !== '');
    out.push({ title: flMsg('ui.rpt.sec_overview', null, "Overview"), html:
      `<div class="kpis">
        ${f.cost.perKg != null ? _rKpi(flMsg('ui.rpt.col_cost_kg', null, "Cost per kg"), _rCost(f.cost.perKg)) : ''}
        ${_rKpi(flMsg('ui.col.ingredients', null, "Ingredients"), (x.composition || []).length)}${_rKpi(flMsg('ui.col.batches', null, "Batches"), f.batches.length)}
        ${_rKpi(flMsg('ui.col.samples', null, "Samples"), f.samples.length)}${_rKpi(flMsg('ui.rpt.col_test_reports', null, "Test reports"), f.tests.length)}${f.versions.length ? _rKpi(flMsg('ui.rpt.col_versions', null, "Versions"), f.versions.length) : ''}
        ${f.evaluated ? _rKpi(flMsg('ui.test.pass_rate', null, "Pass rate"), Math.round(100 * f.pass / f.evaluated) + '%') : ''}
      </div>
      ${_rFacts(fx)}
      ${x.notes ? `<p style="font-size:12.5px;color:var(--dk-text-2, #334155);margin-top:8px">${_rEsc(x.notes)}</p>` : ''}` });
    if (detail === 'low') return out;
    if (!_rHideRecipe) out.push({ title: flMsg('ui.rpt.sec_composition', null, "Composition"), html: _rTable(
      ..._rCompTable(_rCompRows(x))) });
    // IFRA conformity statement and the fragrance allergen declaration (js/fragrance.js; Pro, formulas with fragrance).
    if (typeof flFrReportSections === 'function') { try { flFrReportSections(x).forEach(sec => out.push(sec)); } catch (_) {} }
    out.push({ title: flMsg('ui.rpt.sec_batches_n', { n: f.batches.length }, "Batches ({{n}})"), html: _rTable(
      [{ t: 'ID', i: 'uid' }, { t: flMsg('ui.rpt.col_prepared', null, "Prepared"), i: 'date' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }, { t: 'Target', i: 'target', num: true }, { t: flMsg('ui.rpt.col_made_from', null, "Made from"), i: 'from' }],
      f.batches.slice().sort((a, c) => String(c.preparedDate || '').localeCompare(String(a.preparedDate || ''))).map(b => ({ uid: b.uid || '', date: b.preparedDate ? _rDate(b.preparedDate) : '', status: b.status || '—',
        target: b.targetQuantity != null && b.targetQuantity !== '' ? _rAmt(b.targetQuantity) + ' ' + (b.unit || b.targetUnit || '') : '—',
        from: b.parentBatchId ? (((db.batches || []).find(x => x.id === b.parentBatchId) || {}).uid || '') : '' }))) });
    out.push({ title: flMsg('ui.rpt.sec_testing', null, "Testing"), html:
      `<div class="kpis">${_rKpi(flMsg('ui.rpt.col_evaluated', null, "Evaluated"), f.evaluated)}${_rKpi(flMsg('ui.test.tile_pass', null, "Pass"), f.pass)}${_rKpi(flMsg('ui.test.tile_fail', null, "Fail"), f.fail)}</div>` });   // reports and pass rate are in the Overview (30 Nov)

    // Key findings + next steps (deterministic; free tier too).
    const _fInsights = _rFormulationInsights(f);
    if (_fInsights.length) out.push({ title: flMsg('ui.rpt.sec_findings', null, "Key findings"), html: _rFindingList(_fInsights) });
    const _fNext = _rNextSteps(_fInsights);
    if (_fNext.length) out.push({ title: flMsg('ui.rpt.sec_next_steps', null, "Recommended next steps"), html: _rNextStepsHtml(_fNext) });

    // Per-parameter depth: where the signal actually lives (which parameters
    // fail, which drift) — surfaced even at Standard detail.
    const _fParamSummary = _rParamSummarySection(f.tests); if (_fParamSummary) out.push(_fParamSummary);
    const _fRep = _rReplicateSection(f.tests); if (_fRep) out.push(_fRep);
    const _fStab = _rStabilitySection(f.tests, f.formula && f.formula.id); if (_fStab) out.push(_fStab);

    if (detail !== 'high') return out;
    const _fParamTrends = _rParamTrendsSection(f.tests); if (_fParamTrends) out.push(_fParamTrends);
    const _vr = _rVersionRates(f).slice().reverse();   // newest first for display
    if (f.versions.length) out.push({ title: flMsg('ui.rpt.sec_version_history_n', { n: f.versions.length }, "Version history ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.rpt.col_version', null, "Version"), i: 'v' }, { t: flMsg('ui.col.when', null, "When"), i: 'when' }, { t: flMsg('ui.test.pass_rate', null, "Pass rate"), i: 'rate' }, { t: flMsg('ui.rpt.badge_note', null, "Note"), i: 'note' }],
      _vr.map(v => ({ v: 'v' + (v.n || '—'), when: v.when, rate: v.rate != null ? `${v.rate}%${v.est ? ' (est.)' : ''}` : '—', note: _rHideRecipe ? '' : v.note }))) });   // a version note can name amounts
    out.push({ title: flMsg('ui.rpt.sec_test_results_n', { n: _rTestResultRows(f.tests).length }, "Test results ({{n}})"), html: _rResultsTable(_rTestResultRows(f.tests)) });
    return out;
  },
});

// ============================================================
// BATCH report spec — a batch summary (as-formulated, lineage, QC).
// (Complements the existing detailed batch-record print.)
// ============================================================
registerReportSpec('batch', {
  title: flMsg('ui.rpt.title_batch', null, "Batch Report"),
  find: id => (db.batches || []).find(b => b.id === id),
  name: b => b.uid || b.name || flMsg('ui.col.batch', null, "Batch"),
  gather: b => {
    const formula = b.formulationId ? (db.formulations || []).find(f => f.id === b.formulationId) : null;
    const samples = (db.samples || []).filter(s => s.batchId === b.id);
    const sampIds = new Set(samples.map(s => s.id));
    const tests = (db.testResults || []).filter(t => sampIds.has(t.sampleId));
    // The batches it was made from, nearest first (30 Nov: this called a batchAncestors() that does not exist, so a
    // rework's report never named its parent).
    const ancestors = [];
    for (let p = b.parentBatchId ? (db.batches || []).find(x => x.id === b.parentBatchId) : null, n = 0; p && n < 10; n++) {
      ancestors.push(p);
      p = p.parentBatchId ? (db.batches || []).find(x => x.id === p.parentBatchId) : null;
    }
    const blend = !b.parentBatchId && typeof flBlendParentsOf === 'function' ? flBlendParentsOf(b).filter(p => p.batch) : [];
    blend.forEach(p => { if (!ancestors.includes(p.batch)) ancestors.push(p.batch); });
    return { batch: b, formula, samples, tests, ancestors, blended: blend.length > 0, ...(_rTestRollup(tests)) };
  },
  aiContext: (f) => {
    const b = f.batch;
    return [
      flMsg('ui.rpt.w14_rt_batch', null, "报告类型：批次。"),
      flMsg('ui.rpt.w14_batch_status', { batch: b.uid || b.name || '—', status: b.status || '—' }, "批次：{{batch}}。状态：{{status}}。"),
      f.formula ? `Formula: ${f.formula.name} [${f.formula.status || '—'}].` : flMsg('ui.rpt.no_linked_formula', null, "No linked formula."),
      b.targetQuantity != null ? flMsg('ui.rpt.w14_target_line', { qty: _rNum(b.targetQuantity), unit: b.unit || b.targetUnit || '' }, "目标：{{qty}} {{unit}}。") : '',
      f.ancestors && f.ancestors.length ? flMsg('ui.rpt.w14_lineage_line', { n: f.ancestors.length }, "谱系：上游批次 {{n}} 个。") : '',
      flMsg('ui.rpt.w14_batch_counts', { samples: f.samples.length, tests: f.tests.length }, "样品：{{samples}}。检测报告：{{tests}}。"),
      f.evaluated ? flMsg('ui.rpt.w14_batch_qc_results', { evaluated: f.evaluated, pass: f.pass, fail: f.fail, rate: Math.round(100 * f.pass / f.evaluated) }, "质检结果：已评估 {{evaluated}} 项——通过 {{pass}} 项，不合格 {{fail}} 项（通过率 {{rate}}%）。") : flMsg('ui.rpt.w14_no_qc_results', null, "尚无质检结果。"),
      (function () { try { const ci = _rConditionsInfo(f.tests); return ci.conditions.length ? flMsg('ui.rpt.w14_run_conds_qc', { conds: ci.conditions.join('; ') }, "质检数据中的运行条件：{{conds}}。") : ''; } catch (_) { return ''; } })(),
      b.notes ? flMsg('ui.rpt.w14_notes_line', { notes: b.notes }, "备注：{{notes}}") : '',
      (function () { try { const fnd = _rBatchInsights(f); return fnd.length ? 'Findings:\n' + fnd.map(y => '- ' + y.text).join('\n') : ''; } catch (_) { return ''; } })(),
    ].filter(Boolean).join('\n');
  },
  aiExtras: (f, detail, opts) => {
    if (!f.evaluated) return [];
    return _rAiPerfBlock(flMsg('ui.rpt.sec_qc_statement', null, "QC conformance statement"), _rBatchInsights(f), opts,
      flMsg('ui.rpt.ai_instr_qc', null, "State whether this batch conforms to specification based on the QC findings (2–4 sentences), then any follow-up actions the findings warrant."), 'batch');
  },
  sections: (f, detail) => {
    const b = f.batch, out = [];
    const u = b.unit || b.targetUnit || '';
    const fx = [[flMsg('ui.col.status', null, "Status"), b.status], [flMsg('ui.col.formula', null, "Formula"), f.formula ? f.formula.name + (f.formula.uid ? ' (' + f.formula.uid + ')' : '') : ''],
      [flMsg('ui.rpt.col_made_from', null, "Made from"), (f.ancestors || []).length ? (f.blended ? flMsg('ui.rpt.blend_of', null, "Blend of ") + f.ancestors.map(a => a.uid || flMsg('ui.rpt.a_batch', null, "a batch")).join(' + ') : f.ancestors[0].uid || flMsg('ui.rpt.a_parent_batch', null, "a parent batch")) : ''],
      [flMsg('ui.rpt.col_prepared', null, "Prepared"), b.preparedDate ? _rDate(b.preparedDate) : ''],
      [flMsg('ui.rpt.col_target', null, "Target"), b.targetQuantity != null && b.targetQuantity !== '' ? _rAmt(b.targetQuantity) + ' ' + u : ''],
      [flMsg('ui.cost.col_actual', null, "Actual"), b.actualQuantity != null && b.actualQuantity !== '' ? _rAmt(b.actualQuantity) + ' ' + u : ''],
      [flMsg('ui.col.location', null, "Location"), b.location || ''],
      [flMsg('ui.audit.action.created', null, "Created"), b.preparedDate ? '' : _rDate(b.createdAt)],
      [flMsg('ui.rpt.formula_approval', null, "Formula approval"), b.formulaUnapproved ? flMsg('ui.rpt.trial_batch', null, "Not approved when this batch was made (trial batch)") : '']].filter(r => r[1] != null && r[1] !== '');
    out.push({ title: flMsg('ui.rpt.sec_overview', null, "Overview"), html:
      `<div class="kpis">${_rKpi(flMsg('ui.col.samples', null, "Samples"), f.samples.length)}${_rKpi(flMsg('ui.rpt.col_test_reports', null, "Test reports"), f.tests.length)}${(f.ancestors || []).length ? _rKpi(flMsg('ui.rpt.col_ancestors', null, "Ancestors"), f.ancestors.length) : ''}${f.evaluated ? _rKpi(flMsg('ui.test.pass_rate', null, "Pass rate"), Math.round(100 * f.pass / f.evaluated) + '%') : ''}</div>
      ${_rFacts(fx)}
      ${b.notes ? `<p style="font-size:12.5px;color:var(--dk-text-2, #334155);margin-top:8px">${_rEsc(b.notes)}</p>` : ''}` });
    if (detail === 'low') return out;
    if (f.formula && !_rHideRecipe) out.push({ title: flMsg('ui.rpt.sec_composition_formulated', null, "Composition (as formulated)"), html: _rTable(
      ..._rCompTable(_rCompRows(f.formula))) });
    out.push({ title: flMsg('ui.bat.samples_head', { n: f.samples.length }, "Samples ({{n}})"), html: _rTable(
      [{ t: 'ID', i: 'uid' }, { t: flMsg('ui.col.name', null, "Name"), i: 'name' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }],
      f.samples.map(s => ({ uid: s.uid || '', name: s.name || '—', status: s.status || '—' }))) });
    out.push({ title: 'QC / Testing', html:
      `<div class="kpis">${_rKpi(flMsg('ui.rpt.col_evaluated', null, "Evaluated"), f.evaluated)}${_rKpi(flMsg('ui.test.tile_pass', null, "Pass"), f.pass)}${_rKpi(flMsg('ui.test.tile_fail', null, "Fail"), f.fail)}</div>` });   // reports and pass rate are in the Overview

    // QC conformance findings + next steps (deterministic; free tier too).
    const _bInsights = _rBatchInsights(f);
    if (_bInsights.length) out.push({ title: flMsg('ui.rpt.sec_qc_findings', null, "QC conformance & findings"), html: _rFindingList(_bInsights) });
    const _bNext = _rNextSteps(_bInsights);
    if (_bNext.length) out.push({ title: flMsg('ui.rpt.sec_next_steps', null, "Recommended next steps"), html: _rNextStepsHtml(_bNext) });

    const _bParamSummary = _rParamSummarySection(f.tests); if (_bParamSummary) out.push(_bParamSummary);
    const _bRep = _rReplicateSection(f.tests); if (_bRep) out.push(_bRep);
    const _bStab = _rStabilitySection(f.tests, f.formula && f.formula.id); if (_bStab) out.push(_bStab);

    if (detail !== 'high') return out;
    const _bParamTrends = _rParamTrendsSection(f.tests); if (_bParamTrends) out.push(_bParamTrends);
    if ((f.ancestors || []).length) out.push({ title: flMsg('ui.rpt.sec_lineage', null, "Lineage"), html: _rTable(
      [{ t: flMsg('ui.rpt.col_ancestor', null, "Ancestor"), i: 'uid' }, { t: flMsg('ui.col.formula', null, "Formula"), i: 'formula' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }],
      f.ancestors.map(a => ({ uid: a.uid || a.id || '', formula: (db.formulations.find(x => x.id === a.formulationId) || {}).name || '—', status: a.status || '—' }))) });
    out.push({ title: flMsg('ui.rpt.sec_test_results_n', { n: _rTestResultRows(f.tests).length }, "Test results ({{n}})"), html: _rResultsTable(_rTestResultRows(f.tests)) });
    return out;
  },
});

// ============================================================
// LOT report spec — recall / forward-trace (Inventory Phase 3, Pro).
// "Where did this received lot end up?" Walks the movement ledger from one lot
// to the batches + samples that drew from it, then downstream to the finished-
// goods products and the samples pulled from those batches — the tree a recall
// notice needs. Deterministic; entry point is the per-lot "Trace" action on the
// ingredient's Lots card (Pro-gated there, so no extra gate here).
// ============================================================
// A lot movement's reason in words (30 Nov: the ledger printed "receive", and "—" for a batch draw).
const _R_LOT_REASONS = { receive: flMsg('ui.rpt.col_received', null, "Received"), batch: flMsg('ui.rpt.act_used_in_batch', null, "Used in batch"), 'batch-add': flMsg('ui.rpt.act_added_to_batch', null, "Added to batch"), 'batch-add-reverse': flMsg('ui.rpt.act_batch_add_rev', null, "Batch addition reversed"),
  'batch-add-restore': flMsg('ui.rpt.act_batch_add_res', null, "Batch addition restored"), 'batch-adjust': flMsg('ui.rpt.act_batch_adjusted', null, "Batch adjusted"), 'batch-restore': flMsg('ui.rpt.act_batch_restored', null, "Batch restored"), sample: flMsg('ui.rpt.act_used_in_sample', null, "Used in sample"),
  'sample-reverse': flMsg('ui.rpt.act_sample_rev', null, "Sample reversed"), 'sample-restore': flMsg('ui.rpt.act_sample_res', null, "Sample restored"), dispose: flMsg('ui.rpt.act_disposed', null, "Disposed"), 'dispose-reverse': flMsg('ui.rpt.act_dispose_rev', null, "Disposal reversed"),
  'lot-delete': flMsg('ui.rpt.act_lot_deleted', null, "Lot deleted"), 'lot-delete-reverse': flMsg('ui.rpt.act_lot_restored', null, "Lot restored"), set: flMsg('ui.rpt.act_stock_set', null, "Stock set") };
function _rLotMoveReason(m) {
  if (m.reason && _R_LOT_REASONS[m.reason]) return _R_LOT_REASONS[m.reason];
  if (m.reason) return String(m.reason).replace(/-/g, ' ').replace(/^\w/, c => c.toUpperCase());
  const d = parseFloat(m.delta) || 0;
  return m.batchId ? flMsg('ui.rpt.act_used_in_batch', null, "Used in batch") : m.sampleId ? flMsg('ui.rpt.act_used_in_sample', null, "Used in sample") : d > 0 ? flMsg('ui.rpt.col_added', null, "Added") : flMsg('ui.rpt.col_adjusted', null, "Adjusted");
}
registerReportSpec('lot', {
  title: flMsg('ui.rpt.title_lot_recall', null, "Lot Recall / Trace Report"),
  find: id => (db.lots || []).find(l => l.id === id),
  name: l => (l.lotNumber || l.uid || flMsg('ui.rpt.col_lot', null, "Lot")),
  gather: lot => {
    const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId) || null;
    const moves = (db.stockMovements || []).filter(m => m.lotId === lot.id);
    const consumers = (typeof consumersOfLot === 'function') ? consumersOfLot(db.stockMovements || [], lot.id) : [];
    const batchConsumers = [], directSamples = [];
    consumers.forEach(c => {
      if (c.kind === 'batch') batchConsumers.push({ id: c.id, qty: c.qty, batch: (db.batches || []).find(x => x.id === c.id) || null });
      else if (c.kind === 'sample') directSamples.push({ id: c.id, qty: c.qty, sample: (db.samples || []).find(x => x.id === c.id) || null });
    });
    // Downstream: finished-goods products from consuming batches + the samples
    // pulled from those batches (sample.batchId), plus products of direct samples.
    const productIds = new Set();
    const downstreamSamples = [];
    batchConsumers.forEach(bc => {
      const b = bc.batch; if (!b) return;
      if (b.formulationId) productIds.add(b.formulationId);
      (db.samples || []).filter(s => s.batchId === b.id).forEach(s => downstreamSamples.push({ sample: s, via: (b.uid || b.id) }));
    });
    directSamples.forEach(sc => { if (sc.sample && sc.sample.formulationId) productIds.add(sc.sample.formulationId); });
    // A batch made from a consuming batch (a rework, a let-down) carries this lot's material too, and may have shipped
    // (30 Nov: the lot report stopped at BATCH-0187 while its rework BATCH-0187-A went to two customers).
    const derived = [], seenB = new Set(batchConsumers.map(bc => bc.id));
    for (let q = batchConsumers.map(bc => bc.batch).filter(Boolean), n = 0; q.length && n < 10; n++) {
      const next = [];
      // Derived from it, or took it as an intermediate (an as-prepared row's fromBatchId, 17 Dec: mill base → paint).
      q.forEach(p => (db.batches || []).filter(x => (x.parentBatchId === p.id || (x.actualComposition || []).some(c => c && c.fromBatchId === p.id && c.formulationId) || (typeof flBlendTook === 'function' && flBlendTook(x, p.id))) && !x._trashed && !x.deletedAt && !seenB.has(x.id)).forEach(x => {
        seenB.add(x.id); next.push(x); derived.push({ batch: x, from: p });
        if (x.formulationId) productIds.add(x.formulationId);
        (db.samples || []).filter(s => s.batchId === x.id).forEach(s => downstreamSamples.push({ sample: s, via: (x.uid || x.id) }));
      }));
      q = next;
    }
    const products = [...productIds].map(id => (db.formulations || []).find(f => f.id === id)).filter(Boolean);
    // Shipments from those batches: the customers to notify (8 Dec dogfood: Harbor Home Goods complained about
    // BATCH-0223; the trace of its wax lot named the batch and its retain but not the 3 kg that went to them).
    const shipments = [];
    [...batchConsumers.map(bc => bc.batch).filter(Boolean), ...derived.map(d => d.batch)].forEach(b => {
      const led = (typeof _batchLedger === 'function') ? _batchLedger(b) : (Array.isArray(b.stockLedger) ? b.stockLedger : []);
      led.forEach(e => { if (e && e.kind === 'shipment') shipments.push({ ...e, batch: b }); });
    });
    const times = moves.map(m => m.at).filter(Boolean).sort();
    const totalDrawn = consumers.filter(c => c.kind !== 'disposed').reduce((s, c) => s + (c.qty || 0), 0);   // a disposal isn't a draw
    // Lot costing (Slice 4): value the draw + on-hand at this lot's unit cost.
    const unitCost = (!_rHideCost && lot.unitCost != null && isFinite(parseFloat(lot.unitCost))) ? parseFloat(lot.unitCost) : null;
    const costCcy = lot.unitCostCcy || 'USD';
    const drawnValue = unitCost != null ? totalDrawn * unitCost : null;
    const remainingValue = unitCost != null ? (parseFloat(lot.qtyRemaining) || 0) * unitCost : null;
    // Approved source this lot came from (supplier + manufacturer). Recalls hinge
    // on the manufacturer, so surface it explicitly. Null → fall back to the lot's
    // legacy supplier string.
    const source = (typeof resolveLotSource === 'function') ? resolveLotSource(lot, ing) : null;
    return { lot, ing, source, moves, consumers, batchConsumers, directSamples, downstreamSamples, products, derived, shipments, nShip: shipments.length,
      totalDrawn, unitCost, costCcy, drawnValue, remainingValue,
      firstAt: times[0] || lot.receivedDate || null, lastAt: times[times.length - 1] || null,
      nBatches: batchConsumers.length + derived.length, nSamples: directSamples.length + downstreamSamples.length, nProducts: products.length };
  },
  aiContext: f => {
    const l = f.lot;
    return [
      flMsg('ui.rpt.w14_rt_lot', null, "报告类型：原料批号召回／正向追溯。"),
      flMsg('ui.rpt.w14_lot_supplier', { lot: (l.lotNumber || l.uid || '—') + (f.ing ? '（' + f.ing.name + '）' : ''), supplier: ((f.source && f.source.supplier) || l.supplier || '—') + (f.source && f.source.manufacturer ? '；生产商：' + f.source.manufacturer : '') }, "批号：{{lot}}。供应商：{{supplier}}。"),
      flMsg('ui.rpt.w14_lot_qty', { date: _rDate(l.receivedDate), received: _rAmt(l.qtyReceived) + ' ' + (l.unit || ''), remaining: _rAmt(l.qtyRemaining) + ' ' + (l.unit || ''), drawn: _rAmt(f.totalDrawn) + ' ' + (l.unit || '') }, "于 {{date}} 接收 {{received}}；剩余 {{remaining}}；已领用 {{drawn}}。"),
      l.status === 'disposed' ? flMsg('ui.rpt.w14_disposed', { at: l.disposedAt ? ' ' + _rDate(l.disposedAt) : '', reason: l.disposeReason ? '：' + l.disposeReason : '', note: l.disposeNote ? '（' + l.disposeNote + '）' : '' }, "已处置{{at}}{{reason}}{{note}}。") : '',
      l.expiryDate ? `Expiry: ${_rDate(l.expiryDate)}.` : flMsg('ui.rpt.no_expiry', null, "No expiry recorded."),
      flMsg('ui.rpt.w14_lot_scope', { batches: f.nBatches, samples: f.nSamples, products: f.nProducts, ships: f.nShip }, "召回范围：涉及 {{batches}} 个批次、{{samples}} 个样品、{{products}} 个成品、{{ships}} 笔发货。"),
      f.shipments.length ? flMsg('ui.rpt.w14_shipped_to', { clients: [...new Set(f.shipments.map(e => _rShipClient(e)).filter(Boolean))].join(', ') || '—' }, "发货至：{{clients}}。") : '',
      f.unitCost != null ? `Lot cost: ${_rNum(f.unitCost)} ${f.costCcy}/${l.unit || flMsg('ui.test.unit_placeholder', null, "unit")}; on-hand value ${_rNum(f.remainingValue)} ${f.costCcy}, value drawn ${_rNum(f.drawnValue)} ${f.costCcy}.` : '',
      f.products.length ? flMsg('ui.rpt.w14_products_line', { names: f.products.map(p => p.name).join(', ') }, "成品：{{names}}。") : '',
    ].filter(Boolean).join('\n');
  },
  sections: (f, detail) => {
    const l = f.lot, out = [];
    const unit = l.unit || '';
    const money = a => (a == null || !isFinite(a)) ? '—' : (typeof formatMoney === 'function' ? formatMoney(a, f.costCcy) : (f.costCcy + ' ' + (+a).toFixed(2)));
    const costKpis = f.unitCost != null
      ? `${_rKpi(flMsg('ui.rpt.col_onhand_value', null, "On-hand value"), money(f.remainingValue))}${_rKpi(flMsg('ui.rpt.col_drawn_value', null, "Drawn value"), money(f.drawnValue))}${_rKpi(flMsg('ui.rpt.col_unit_cost', null, "Unit cost"), money(f.unitCost) + '/' + unit)}`
      : '';
    // 21 Nov sim: a disposed lot's report said Disposed and stopped: 10 kg received, 0.02 kg drawn, none left, and
    // no word of the 9.98 kg written off, why, or the QC that failed it.
    const writtenOff = +f.moves.filter(m => m && m.reason === 'dispose').reduce((n, m) => n - (parseFloat(m.delta) || 0), 0).toFixed(6);
    // Received = drawn + written off + left. What the ledger can't explain is said, never left to the reader to work out
    // (24 Dec: 50 received, 3.35 drawn, 27.65 left, and no word of the other 19).
    const _recv = parseFloat(l.qtyReceived), gap = isFinite(_recv) ? +(_recv - (f.totalDrawn || 0) - writtenOff - (parseFloat(l.qtyRemaining) || 0)).toFixed(6) : 0;
    const gapShown = Math.abs(gap) > Math.max(1e-6, _recv * 1e-4) ? gap : 0;
    const qc = (db.samples || []).filter(x => x && x.lotId === l.id).map(x => {
      const ts = (db.testResults || []).filter(t => t && t.sampleId === x.id);
      const st = ts.map(t => (typeof _testRollupStatus === 'function') ? _testRollupStatus(t.measurements, t.templateId, t) : '');
      const rvOn = typeof flReviewOn === 'function' && flReviewOn();
      const appr = rvOn && ts.length && ts.every(t => flReviewState(t) === 'approved');
      const by = appr ? [...new Set(ts.map(t => t.review && (t.review.signer || (typeof _flRvName === 'function' ? _flRvName(t.review.by, t.review.email) : ''))).filter(Boolean))].join(', ') : '';
      return { uid: x.uid || 'sample', review: !rvOn || !ts.length ? '' : appr ? ('approved' + (by ? ' by ' + by : '')) : flMsg('ui.rpt.status_not_approved', null, "not approved"),
        reports: ts.map(t => t.uid).filter(Boolean).join(', '),
        word: !ts.length ? flMsg('ui.rpt.status_no_report', null, "no report yet") : st.includes('fail') ? flMsg('ui.rpt.status_out_of_spec', null, "out of spec") : st.every(v => v === 'pass') ? 'pass' : 'tested' };
    });
    const fx = [
      [flMsg('ui.col.ingredient', null, "Ingredient"), f.ing ? (f.ing.name + (f.ing.uid ? ' (' + f.ing.uid + ')' : '')) : '—'],
      [flMsg('ui.rpt.col_lot_no', null, "Lot #"), l.lotNumber || l.uid || '—'],
      [flMsg('ui.col.supplier', null, "Supplier"), (f.source && f.source.supplier) || l.supplier || '—'],
      [flMsg('ui.col.manufacturer', null, "Manufacturer"), f.source && f.source.manufacturer ? f.source.manufacturer : ''],
      [flMsg('ui.rpt.col_source_status', null, "Source status"), f.source && f.source.status ? f.source.status : ''],
      [flMsg('ui.rpt.col_received', null, "Received"), _rDate(l.receivedDate)],
      [flMsg('ui.col.expiry', null, "Expiry"), l.expiryDate ? _rDate(l.expiryDate) : '—'],
      [flMsg('ui.col.purity', null, "Purity"), l.purity != null && l.purity !== '' && isFinite(parseFloat(l.purity)) ? parseFloat(l.purity) + '%' : ''],
      [flMsg('ui.col.status', null, "Status"), (({ active: flMsg('ui.rpt.col_active', null, "Active"), hold: flMsg('ui.rpt.col_on_hold', null, "On hold"), quarantine: flMsg('ui.rpt.col_quarantined', null, "Quarantined"), rejected: flMsg('ui.rpt.col_rejected', null, "Rejected"), disposed: flMsg('ui.rpt.act_disposed', null, "Disposed") })[l.status || 'active'] || l.status)
        + ((!l.status || l.status === 'active') && typeof _lotExpiredOn === 'function' && _lotExpiredOn(l, _lotToday()) ? ', expired' : '')],   // 11 Dec
      [flMsg('ui.rpt.col_hold_reason', null, "Hold reason"), l.status === 'hold' ? (l.holdReason || flMsg('ui.rpt.none_given', null, "none given")) : ''],
      [flMsg('ui.rpt.col_on_hold_since', null, "On hold since"), l.status === 'hold' && l.holdAt ? _rDay(l.holdAt) : ''],
      [flMsg('ui.rpt.act_disposed', null, "Disposed"), l.status === 'disposed' ? [l.disposedAt ? _rDay(l.disposedAt) : '', l.disposedBy ? 'by ' + l.disposedBy : ''].filter(Boolean).join(' ') || flMsg('ui.rpt.yes', null, "Yes") : ''],
      [flMsg('ui.rpt.col_disposal_reason', null, "Disposal reason"), l.status === 'disposed' ? [l.disposeReason, l.disposeNote].filter(Boolean).join(': ') : ''],
      [flMsg('ui.rpt.col_incoming_qc', null, "Incoming QC"), qc.map(q => q.uid + ': ' + q.word + (q.reports ? ' (' + q.reports + ')' : '') + (q.review ? ', ' + q.review : '')).join('; ')],
      ['CoA', l.coaDocId ? flMsg('ui.rpt.col_linked', null, "Linked") : '—'],
    ].filter(r => r[1] != null && r[1] !== '');
    // A lot on hold is the headline of its own trace, as on the batch trace (30 Nov).
    const blocked = { hold: flMsg('ui.rpt.w14_st_hold', null, "已冻结"), quarantine: flMsg('ui.rpt.w14_st_quarantine', null, "已隔离"), rejected: flMsg('ui.rpt.w14_st_rejected', null, "已拒收") }[l.status];
    const lotBanner = blocked ? `<div style="border:1px solid var(--dk-red-line, #fca5a5);background:var(--dk-red-bg, #fef2f2);border-radius:8px;padding:11px 13px;margin:0 0 12px;font-size:13px;color:var(--dk-red-fg, #991b1b);line-height:1.5"><strong>⚠ ${flMsg('ui.rpt.recall_signal', null, "Recall signal:")}</strong> ${flMsg('ui.rpt.this_lot_is', null, "this lot is ")}${blocked}${l.status === 'hold' && l.holdReason ? ': ' + _rEsc(l.holdReason) : ''}.${f.nBatches ? ` It reached ${_rPl(f.nBatches, 'batch', 'batches')}${f.nProducts ? ' and ' + _rPl(f.nProducts, 'product') : ''}, listed below.` : ''}</div>` : '';
    out.push({ title: flMsg('ui.rpt.sec_lot_overview', null, "Lot overview"), html:
      `${lotBanner}<div class="kpis">${_rKpi(flMsg('ui.rpt.col_remaining', null, "Remaining"), _rAmt(l.qtyRemaining) + ' ' + unit)}${_rKpi(flMsg('ui.rpt.col_drawn', null, "Drawn"), _rAmt(f.totalDrawn) + ' ' + unit)}${writtenOff > 0 ? _rKpi(flMsg('ui.rpt.col_written_off', null, "Written off"), _rAmt(writtenOff) + ' ' + unit) : ''}${gapShown ? _rKpi(gapShown > 0 ? flMsg('ui.rpt.not_accounted', null, "Not accounted for") : flMsg('ui.rpt.over_received', null, "Over received"), _rAmt(Math.abs(gapShown)) + ' ' + unit) : ''}${_rKpi(flMsg('ui.col.batches', null, "Batches"), f.nBatches)}${_rKpi(flMsg('ui.col.samples', null, "Samples"), f.nSamples)}${_rKpi(flMsg('ui.rpt.col_products', null, "Products"), f.nProducts)}${_rKpi(flMsg('ui.rpt.col_shipments', null, "Shipments"), f.nShip)}${costKpis}</div>
      ${_rFacts(fx)}
      <p style="font-size:12.5px;color:var(--dk-text-2, #334155);margin-top:8px">${flMsg('ui.rpt.w14_lot_overview_para', { qty: _rAmt(l.qtyReceived) + ' ' + _rEsc(unit), date: _rDate(l.receivedDate), drawn: _rAmt(f.totalDrawn) + ' ' + _rEsc(unit), batches: flMsg('ui.rpt.w14_n_batches', { n: f.batchConsumers.length }, "{{n}} batches"), direct: f.directSamples.length ? flMsg('ui.rpt.w14_and_direct', { n: f.directSamples.length }, " and {{n}}") + flMsg('ui.rpt.direct_sample_low', null, "direct sample") : '', recent: f.lastAt ? flMsg('ui.rpt.w14_most_recently', { d: _rDay(f.lastAt) }, ", most recently {{d}}") : '', written: writtenOff > 0 ? flMsg('ui.rpt.w14_written_off', { q: _rAmt(writtenOff) + ' ' + _rEsc(unit), reason: l.disposeReason ? '（' + _rEsc(String(l.disposeReason).toLowerCase()) + '）' : '' }, "已报废 {{q}}{{reason}}。") : '', products: f.nProducts, ships: f.nShip }, "于 {{date}} 接收 {{qty}}；在 {{batches}} 中共领用 {{drawn}}{{direct}}{{recent}}。{{written}}该批号的物料已进入 <strong>{{products}}</strong> 个成品和 <strong>{{ships}}</strong> 笔发货。")}</p>` });
    if (detail === 'low') return out;

    // Consumed by — the direct draws (batches + mini-prep samples)
    const consumedRows = [];
    // HL1: a draw made while the lot was on hold says so (an override, or a device that hadn't seen the hold).
    const onHold = (key, id) => f.moves.some(m => m[key] === id && (parseFloat(m.delta) || 0) < 0 && (m.heldUse || m.lotHeld)) ? flMsg('ui.rpt.used_on_hold', null, " · used on hold") : '';
    // Drawn after the lot's expiry (11 Dec).
    const _lexp = l.expiryDate && typeof flLocalDay === 'function' ? flLocalDay(l.expiryDate) : '';
    const afterExp = (key, id) => _lexp && f.moves.some(m => m[key] === id && (parseFloat(m.delta) || 0) < 0 && (flLocalDay(m.at || m.createdAt) || '') > _lexp) ? flMsg('ui.rpt.drawn_after_expiry', null, " · drawn after expiry") : '';
    const _standing = b => {
      if (!b || typeof _batchStockSummary !== 'function') return {};
      const s = _batchStockSummary(b) || {}, held = b.fgHold && b.fgHold.at && !b.fgHold.releasedAt;
      return { hold: held ? flMsg('ui.rpt.col_on_hold', null, "On hold") : flMsg('ui.rpt.not_on_hold', null, "Not on hold"), left: s.remaining != null && isFinite(s.remaining) ? _rAmt(s.remaining) + ' ' + (s.unit || b.unit || '') : '—' };
    };
    f.batchConsumers.forEach(bc => consumedRows.push({ kind: flMsg('ui.col.batch', null, "Batch"), ..._standing(bc.batch),
      id: (bc.batch ? (bc.batch.uid || bc.batch.name || bc.id) : (bc.id + flMsg('ui.rpt.deleted_suf', null, " (deleted)"))) + onHold('batchId', bc.id) + afterExp('batchId', bc.id),
      product: bc.batch && bc.batch.formulationId ? (((db.formulations || []).find(x => x.id === bc.batch.formulationId) || {}).name || '—') : '—',
      qty: _rAmt(bc.qty) + ' ' + unit, cost: f.unitCost != null ? money(bc.qty * f.unitCost) : null }));
    f.directSamples.forEach(sc => consumedRows.push({ kind: flMsg('ui.rpt.col_sample', null, "Sample"),
      id: (sc.sample ? (sc.sample.uid || sc.sample.name || sc.id) : (sc.id + flMsg('ui.rpt.deleted_suf', null, " (deleted)"))) + onHold('sampleId', sc.id) + afterExp('sampleId', sc.id),
      product: sc.sample && sc.sample.formulationId ? (((db.formulations || []).find(x => x.id === sc.sample.formulationId) || {}).name || '—') : '—',
      qty: _rAmt(sc.qty) + ' ' + unit, cost: f.unitCost != null ? money(sc.qty * f.unitCost) : null }));
    const consumedCols = [{ t: flMsg('ui.col.type', null, "Type"), i: 'kind' }, { t: 'ID', i: 'id' }, { t: flMsg('ui.col.product', null, "Product"), i: 'product' }, { t: flMsg('ui.rpt.col_drawn', null, "Drawn"), i: 'qty', num: true }];
    // Can it still ship? The question a recall is run for (24 Dec).
    if (consumedRows.some(r => r.hold || r.left)) consumedCols.push({ t: flMsg('ui.rpt.col_left', null, "Left"), i: 'left', num: true }, { t: flMsg('ui.col.status', null, "Status"), i: 'hold' });
    if (f.unitCost != null) consumedCols.push({ t: flMsg('ui.col.value', null, "Value"), i: 'cost', num: true });
    // Holds and releases, from the trail: the report said nothing of a lot received on hold and released by QA
    // (replacement-lot sim, 21 Nov), and the release note is the decision a trace is read for.
    const holds = (typeof flLotHoldHistory === 'function') ? flLotHoldHistory(l.id) : [];
    if (holds.length) out.push({ title: flMsg('ui.rpt.sec_holds_releases_n', { n: holds.length }, "Holds and releases ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.col.date', null, "Date"), i: 'at' }, { t: flMsg('ui.test.preview_action', null, "Action"), i: 'what' }, { t: flMsg('ui.rpt.col_by', null, "By"), i: 'who' }, { t: flMsg('ui.rpt.col_reason_note', null, "Reason / note"), i: 'note' }],
      holds.map(h => ({ at: _rDay(h.at), what: h.what === 'hold' ? flMsg('ui.rpt.act_put_on_hold', null, "Put on hold") : (h.signed ? flMsg('ui.rpt.act_released_esign', null, "Released (e-signed)") : flMsg('ui.rpt.act_released', null, "Released")), who: h.who || '—', note: h.note || '—' }))) });

    out.push({ title: flMsg('ui.rpt.sec_consumed_by_n', { n: consumedRows.length }, "Consumed by ({{n}})"), html: consumedRows.length
      ? _rTable(consumedCols, consumedRows)
      : flMsg('ui.rpt.empty_lot_consumption', null, "No consumption recorded for this lot yet — the full received quantity is still on hand.") });

    if (f.derived.length) out.push({ title: flMsg('ui.rpt.sec_made_from_those_n', { n: f.derived.length }, "Made from those batches ({{n}})"), html:
      '<p class="muted" style="margin-bottom:6px">' + flMsg('ui.rpt.w14_reworks_note', null, "返工品、子批次、掺混批次以及以上述批次为中间体生产的批次，均携带有该批号的物料。") + '</p>'
      + _rTable([{ t: flMsg('ui.col.batch', null, "Batch"), i: 'uid' }, { t: flMsg('ui.rpt.col_made_from', null, "Made from"), i: 'from' }, { t: flMsg('ui.col.product', null, "Product"), i: 'product' }, { t: flMsg('ui.rpt.act_shipped', null, "Shipped"), i: 'ship', num: true }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }],
        f.derived.map(d => {
          const led = (typeof _batchLedger === 'function') ? _batchLedger(d.batch) : (d.batch.stockLedger || []);
          const sh = led.filter(e => e && e.kind === 'shipment').reduce((n, e) => n + Math.abs(parseFloat(e.delta) || 0), 0);
          return { uid: d.batch.uid || d.batch.id, from: d.from.uid || d.from.id, product: (((db.formulations || []).find(x => x.id === d.batch.formulationId) || {}).name) || '—',
            ship: sh > 0 ? _rAmt(sh) + ' ' + (d.batch.unit || '') : '—', status: d.batch.status || '—' };
        })) });

    // Downstream finished-goods products
    out.push({ title: flMsg('ui.sup.rpt_fg_title', { n: f.products.length }, "Finished goods affected ({{n}})"), html: f.products.length
      ? _rTable([{ t: flMsg('ui.col.product', null, "Product"), i: 'name' }, { t: flMsg('ui.col.type', null, "Type"), i: 'type' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }],
        f.products.map(p => ({ name: p.name || '—', type: p.type || '—', status: p.status || '—' })))
      : flMsg('ui.rpt.empty_lot_no_fg', null, "None — this lot has not reached a finished-goods batch.") });

    const shipRows = f.shipments.slice().sort((a, c) => String(c.ts).localeCompare(String(a.ts))).map(e => ({
      date: _rDate(e.ts), batch: e.batch.uid || e.batch.id, qty: _rAmt(Math.abs(parseFloat(e.delta) || 0)) + ' ' + (e.unit || e.batch.unit || ''),
      client: _rShipClient(e) || '—', note: e.note || '—' }));
    out.push({ title: flMsg('ui.sup.rpt_shipped_title', { n: shipRows.length }, "Shipped / distributed ({{n}}): who to notify"), html: shipRows.length
      ? _rTable([{ t: flMsg('ui.col.date', null, "Date"), i: 'date', nw: true }, { t: flMsg('ui.col.batch', null, "Batch"), i: 'batch' }, { t: flMsg('ui.col.quantity', null, "Quantity"), i: 'qty', num: true }, { t: flMsg('ui.col.client', null, "Client"), i: 'client' }, { t: flMsg('ui.sup.rpt_ref_note', null, "参考号 / 备注"), i: 'note' }], shipRows)
      : flMsg('ui.rpt.empty_no_shipments', null, "No shipments recorded from the batches above.") });

    // Downstream samples (pulled from the consuming batches): named at Standard too, since the overview counts them
    // (recall drill, 19 Nov: "1 samples" with no way to tell which).
    if (f.downstreamSamples.length) out.push({ title: flMsg('ui.rpt.sec_downstream_samples_n', { n: f.downstreamSamples.length }, "Downstream samples ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.rpt.col_sample', null, "Sample"), i: 'uid' }, { t: flMsg('ui.col.name', null, "Name"), i: 'name' }, { t: flMsg('ui.rpt.col_from_batch', null, "From batch"), i: 'via' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }],
      f.downstreamSamples.map(d => ({ uid: d.sample.uid || d.sample.id || '', name: d.sample.name || '—', via: d.via || '—', status: d.sample.status || '—' }))) });

    if (detail !== 'high') return out;

    // Full movement ledger for this lot (auditable trail)
    out.push({ title: flMsg('ui.rpt.sec_movement_ledger_n', { n: f.moves.length }, "Movement ledger ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.col.date', null, "Date"), i: 'date' }, { t: flMsg('ui.col.change', null, "Change"), i: 'delta', num: true }, { t: flMsg('ui.cost.modal_reason', null, "原因"), i: 'reason' }, { t: flMsg('ui.rpt.col_reference', null, "Reference"), i: 'ref' }],
      f.moves.slice().sort((a, b) => String(b.at).localeCompare(String(a.at))).map(m => {
        const ref = m.batchId ? (((db.batches || []).find(x => x.id === m.batchId) || {}).uid || m.batchId)
          : m.sampleId ? (((db.samples || []).find(x => x.id === m.sampleId) || {}).uid || m.sampleId) : '—';
        return { date: _rDate(m.at), delta: (m.delta > 0 ? '+' : '') + _rAmt(m.delta) + ' ' + unit, reason: _rLotMoveReason(m), ref };
      })) });
    return out;
  },
});

// ============================================================
// FINISHED-GOODS RECALL — the output-side companion to the raw-lot recall (above).
// A batch IS a finished-goods lot; this traces one batch BOTH ways: DOWNSTREAM
// (where the product went — shipments / samples / derived sub-batches) so you know
// who to notify, and UPSTREAM (the raw-material lots it consumed) so you can tie a
// recalled ingredient lot to the finished goods it reached, and vice versa.
// Production Inventory Slice 4. See docs/PRODUCTION_INVENTORY_PLAN.md.
// ============================================================
registerReportSpec('fgrecall', {
  title: flMsg('ui.rpt.title_fg_recall', null, "Finished-Goods Recall / Trace Report"),
  find: id => (db.batches || []).find(b => b.id === id),
  name: b => (b.uid || b.name || flMsg('ui.col.batch', null, "Batch")),
  gather: batch => {
    const f = (db.formulations || []).find(x => x.id === batch.formulationId) || null;
    const summary = (typeof _batchStockSummary === 'function') ? _batchStockSummary(batch) : { produced: parseFloat(batch.targetQuantity), remaining: null, unit: batch.unit || '', bestBy: null };
    const val = (!_rHideCost && typeof _batchStockValue === 'function') ? _batchStockValue(batch, summary) : null;
    const ledger = (typeof _batchLedger === 'function') ? _batchLedger(batch) : (Array.isArray(batch.stockLedger) ? batch.stockLedger : []);
    const shipments = ledger.filter(e => e.kind === 'shipment');
    const adjustments = ledger.filter(e => e.kind === 'adjustment');
    const samples = (db.samples || []).filter(s => s.batchId === batch.id && !s._trashed && !s.deletedAt);
    const childBatches = (db.batches || []).filter(b => b.parentBatchId === batch.id && !b._trashed && !b.deletedAt);
    // Upstream: the raw-material lots this batch drew from.
    const used = (typeof lotsUsedInBatch === 'function') ? lotsUsedInBatch(db.stockMovements || [], batch.id) : [];
    const lotRows = used.map(u => {
      const lot = (db.lots || []).find(l => l.id === u.lotId) || null;
      const ing = lot ? (db.ingredients || []).find(i => i.id === lot.ingredientId) : null;
      return { lot, ing, qty: u.qty, lotId: u.lotId };
    });
    // A batch derived from another (a rework, a let-down) was made from the parent's material: its raw-material lots
    // are the parent's, up the chain (customer drill, 29 Nov: BATCH-0187-A read "raw-material lots (0)" and a recall
    // from its customer stopped there). Marked "via" the batch they came through.
    const ancestors = [];
    for (let p = batch.parentBatchId ? (db.batches || []).find(x => x.id === batch.parentBatchId) : null, n = 0; p && n < 10; n++) {
      ancestors.push(p);
      p = p.parentBatchId ? (db.batches || []).find(x => x.id === p.parentBatchId) : null;
    }
    // And the intermediates it took from their own batches (dogfood 17 Dec: the paint's mill base batch), up their
    // chains too: the mill base's TiO2 lot is in the paint.
    const chain = ancestors.slice(), intermediates = [], blended = [];   // blended: the batches a blend was mixed from (round 14)
    { const seen = new Set([batch.id, ...ancestors.map(a => a.id)]);
      for (let q = [batch, ...ancestors], n = 0; q.length && n < 10; n++) {
        const next = [];
        q.forEach(x => ((typeof flIntermediateSourcesOf === 'function') ? flIntermediateSourcesOf(x) : []).forEach(s => {
          const qy = typeof flIntermediateQty === 'function' ? flIntermediateQty(x, s.row) : null;
          intermediates.push({ batch: s.src, into: x, qty: qy, formulationId: s.row.formulationId });
          for (let p = s.src, k = 0; p && k < 10 && !seen.has(p.id); k++) {
            seen.add(p.id); ancestors.push(p); next.push(p);
            p = p.parentBatchId ? (db.batches || []).find(y => y.id === p.parentBatchId) : null;
          }
        }));
        q.forEach(x => ((typeof flBlendParentsOf === 'function') ? flBlendParentsOf(x) : []).forEach(s => {
          blended.push({ ...s, into: x });
          for (let p = s.batch, k = 0; p && k < 10 && !seen.has(p.id); k++) {
            seen.add(p.id); ancestors.push(p); next.push(p);
            p = p.parentBatchId ? (db.batches || []).find(y => y.id === p.parentBatchId) : null;
          }
        }));
        q = next;
      } }
    ancestors.forEach(a => {
      ((typeof lotsUsedInBatch === 'function') ? lotsUsedInBatch(db.stockMovements || [], a.id) : []).forEach(u => {
        const lot = (db.lots || []).find(l => l.id === u.lotId) || null;
        const ing = lot ? (db.ingredients || []).find(i => i.id === lot.ingredientId) : null;
        lotRows.push({ lot, ing, qty: u.qty, lotId: u.lotId, via: a });
      });
    });
    const shippedQty = shipments.reduce((s, e) => s + Math.abs(parseFloat(e.delta) || 0), 0);
    // Downstream blends, any depth, and who they shipped to: this batch's material is in them.
    const blendsInto = [];
    { const seen = new Set([batch.id]);
      for (let q = [batch], n = 0; q.length && n < 10; n++) {
        const next = [];
        q.forEach(p => [['batch', db.batches], ['sample', db.samples]].forEach(([kind, list]) => (list || []).forEach(x => {
          if (!x || x._trashed || x.deletedAt || seen.has(x.id)) return;
          const took = (typeof flBlendParentsOf === 'function' && Array.isArray(x.sourceBlend) && x.sourceBlend.length) ? flBlendParentsOf(x).filter(r => r.batchId === p.id) : [];
          if (!took.length && !(n > 0 && kind === 'batch' && x.parentBatchId === p.id)) return;
          seen.add(x.id); if (kind === 'batch') next.push(x);
          blendsInto.push({ rec: x, kind, from: p, took,
            shipments: kind === 'batch' ? ((typeof _batchLedger === 'function') ? _batchLedger(x) : (x.stockLedger || [])).filter(e => e && e.kind === 'shipment') : [] });
        })));
        q = next;
      } }
    // Complaint sim, 21 Nov: material the batch took from stock in NO lot (the trace stops there), and its QC record.
    const looseMap = new Map();
    (db.stockMovements || []).filter(m => m && m.batchId === batch.id && !m.lotId && (parseFloat(m.delta) || 0) !== 0).forEach(m => {
      const k = m.ingredientId + '|' + (m.unit || ''); const c = looseMap.get(k) || { ingredientId: m.ingredientId, unit: m.unit || '', qty: 0 };
      c.qty -= (parseFloat(m.delta) || 0); looseMap.set(k, c);
    });
    const looseRows = [...looseMap.values()].filter(r => r.qty > 1e-9).map(r => ({ ...r, ing: (db.ingredients || []).find(i => i.id === r.ingredientId) || null }));
    const sIds = new Set(samples.map(s => s.id));
    const tests = (db.testResults || []).filter(t => t && sIds.has(t.sampleId))
      .sort((a, c) => String(c.testDate || c.createdAt || '').localeCompare(String(a.testDate || a.createdAt || '')) || String(c.createdAt || '').localeCompare(String(a.createdAt || '')));
    // Recall signal: any consumed lot that is currently on hold / quarantined /
    // rejected — the whole point of tracing a finished batch.
    const heldLots = lotRows.filter(r => r.lot && ['hold', 'quarantine', 'rejected'].includes(r.lot.status));
    return { chain, intermediates, blended, blendsInto,
      heldSources: (typeof flBatchHeldSources === 'function') ? flBatchHeldSources(batch) : [], expiredDraws: (typeof flBatchExpiredDraws === 'function') ? flBatchExpiredDraws(batch) : [], batch, f, summary, val, shipments, adjustments, samples, childBatches, lotRows, shippedQty, heldLots, looseRows, tests, ancestors,
      nShip: shipments.length, nSamples: samples.length, nChildren: childBatches.length, nLots: lotRows.length, nHeld: heldLots.length };
  },
  aiContext: f => {
    const b = f.batch, u = f.summary.unit || '';
    const money = a => (a == null || !isFinite(a)) ? '—' : (typeof formatMoney === 'function' ? formatMoney(a, f.val ? f.val.ccy : 'USD') : String(a));
    return [
      flMsg('ui.rpt.w14_rt_fgrecall', null, "报告类型：成品召回／追溯（以批次作为成品批号）。"),
      flMsg('ui.rpt.w14_fg_batch_prep', { batch: (b.uid || '—') + (f.f ? '（' + f.f.name + '）' : ''), date: _rDate(b.preparedDate), status: b.status || '—', location: b.location ? '；存放于 ' + b.location : '' }, "批次：{{batch}}。制备于 {{date}}；状态 {{status}}{{location}}。"),
      flMsg('ui.rpt.w14_fg_qty', { produced: _rAmt(f.summary.produced) + ' ' + u, remaining: _rAmt(f.summary.remaining) + ' ' + u, shipped: _rAmt(f.shippedQty) + ' ' + u }, "生产 {{produced}}；剩余 {{remaining}}；已发货 {{shipped}}。"),
      f.summary.bestBy ? flMsg('ui.rpt.w14_best_by_line', { date: _rDate(f.summary.bestBy) }, "最佳食用期：{{date}}。") : '',
      flMsg('ui.rpt.w14_fg_scope', { ships: f.nShip, samples: f.nSamples, children: f.nChildren, lots: f.nLots }, "召回范围：{{ships}} 笔发货、{{samples}} 个样品、{{children}} 个子批次；由 {{lots}} 个原料批号制得。"),
      f.blended.length ? flMsg('ui.rpt.w14_blended_from', { list: f.blended.map(p => `${p.batch ? p.batch.uid : flMsg('ui.rpt.deleted_batch', null, "a deleted batch")}${p.amount > 0 ? ' ' + _rAmt(p.amount) + ' ' + p.unit : ''}`).join(', ') }, "由 {{list}} 调配而成。") : '',
      f.blendsInto.length ? flMsg('ui.rpt.w14_went_blends', { blends: f.blendsInto.map(x => x.rec.uid || x.rec.id).join(', '), to: [...new Set(f.blendsInto.flatMap(x => x.shipments.map(e => _rShipClient(e))).filter(Boolean))].join(', ') || flMsg('ui.rpt.no_one_yet', null, "no one yet") }, "用于调配：{{blends}}；发货至 {{to}}。") : '',
      f.heldSources.length ? flMsg('ui.rpt.w14_recall_held_src', { batches: f.heldSources.map(h => h.batch.uid).join(', ') }, "召回信号：使用了已冻结批次 {{batches}}。") : '',
      f.nHeld ? flMsg('ui.rpt.w14_recall_held_lots', { n: f.nHeld, lots: f.heldLots.map(r => (r.lot.lotNumber || r.lot.uid)).join(', ') }, "召回信号：{{n}} 个已领用批号处于冻结／禁用状态——{{lots}}。本批次受牵连。") : '',
      (f.val && f.val.producedValue != null) ? flMsg('ui.rpt.w14_batch_cogs', { value: money(f.val.producedValue), basis: f.val.basis, rem: money(f.val.remainingValue) }, "批次销售成本 {{value}}（{{basis}}）；剩余价值 {{rem}}。") : '',
      f.shipments.length ? flMsg('ui.rpt.w14_shipments_line', { list: f.shipments.map(s => [s.customer, s.note].filter(Boolean).join(', ')).filter(Boolean).join('; ') || '—' }, "发货记录：{{list}}。") : '',
    ].filter(Boolean).join('\n');
  },
  sections: (f, detail) => {
    const b = f.batch, out = [], u = f.summary.unit || '';
    const money = a => (a == null || !isFinite(a)) ? '—' : (typeof formatMoney === 'function' ? formatMoney(a, f.val ? f.val.ccy : 'USD') : (+a).toFixed(2));
    const costed = !!(f.val && f.val.producedValue > 0);   // a batch with no priced material read "$0.00 Batch COGS" (30 Nov)
    const valKpis = (costed && f.val.remainingValue != null)
      ? `${_rKpi(flMsg('ui.rpt.col_remaining_value', null, "Remaining value"), money(f.val.remainingValue))}${_rKpi(flMsg('ui.rpt.col_cogs', null, "Batch COGS"), money(f.val.producedValue))}` : '';
    const fx = [
      [flMsg('ui.col.formula', null, "Formula"), f.f ? (f.f.name + (f.f.uid ? ' (' + f.f.uid + ')' : '')) : '—'],
      [flMsg('ui.rpt.col_prepared', null, "Prepared"), _rDate(b.preparedDate)],
      [flMsg('ui.col.status', null, "Status"), b.status || '—'],
      [flMsg('ui.col.location', null, "Location"), b.location || '—'],
      [flMsg('ui.rpt.col_best_by', null, "Best by"), f.summary.bestBy ? _rDate(f.summary.bestBy) : '—'],
      [flMsg('ui.rpt.col_cogs_basis', null, "COGS basis"), (costed && f.val.basis) ? (f.val.basis === 'actual' ? flMsg('ui.rpt.cogs_actual', null, "Actual consumed-lot") : f.val.basis === 'parent' ? flMsg('ui.rpt.from_pre', null, "From ") + (f.val.parentUid || flMsg('ui.rpt.parent_batch', null, "the parent batch")) : flMsg('ui.rpt.cogs_estimate', null, "Recipe estimate")) : '—'],
    ].filter(r => r[1] != null && r[1] !== '');
    // Recall banner up top — a consumed lot on hold is the headline for a trace.
    const heldBanner = f.nHeld ? `<div style="border:1px solid var(--dk-red-line, #fca5a5);background:var(--dk-red-bg, #fef2f2);border-radius:8px;padding:11px 13px;margin:0 0 12px;font-size:13px;color:var(--dk-red-fg, #991b1b);line-height:1.5"><strong>⚠ Recall signal:</strong> ${_rPl(f.nHeld, flMsg('ui.rpt.raw_material_lot', null, "raw-material lot"))} used in this batch ${f.nHeld === 1 ? 'is' : 'are'} on hold or blocked: ${_rEsc(f.heldLots.map(r => (r.lot.lotNumber || r.lot.uid) + (r.ing ? ' (' + r.ing.name + ')' : '')).join(', '))}. This finished batch is implicated; see “Made from” below and the shipments it reached.</div>` : '';
    const heldSrcBanner = f.heldSources.length ? `<div style="border:1px solid var(--dk-red-line, #fca5a5);background:var(--dk-red-bg, #fef2f2);border-radius:8px;padding:11px 13px;margin:0 0 12px;font-size:13px;color:var(--dk-red-fg, #991b1b);line-height:1.5"><strong>⚠ ${flMsg('ui.rpt.recall_signal', null, "Recall signal:")}</strong> ${flMsg('ui.rpt.made_with_held_batch', null, "made with a batch on hold:")} ${_rEsc(flBatchHeldSourcesText(b))}.</div>` : '';
    out.push({ title: flMsg('ui.rpt.sec_batch_overview', null, "Batch overview"), html:
      `${heldBanner}${heldSrcBanner}<div class="kpis">${_rKpi(flMsg('ui.rpt.col_produced', null, "Produced"), _rAmt(f.summary.produced) + ' ' + u)}${_rKpi(flMsg('ui.rpt.col_remaining', null, "Remaining"), _rAmt(f.summary.remaining) + ' ' + u)}${_rKpi(flMsg('ui.rpt.act_shipped', null, "Shipped"), _rAmt(f.shippedQty) + ' ' + u)}${_rKpi('Sub-batches', f.nChildren)}${f.blendsInto.length ? _rKpi(flMsg('ui.rpt.col_blends', null, "Blends"), f.blendsInto.length) : ''}${valKpis}</div>
      ${_rFacts(fx)}
      <p style="font-size:12.5px;color:var(--dk-text-2, #334155);margin-top:8px">This batch produced ${_rAmt(f.summary.produced)} ${_rEsc(u)}${b.location ? ', stored at <strong>' + _rEsc(b.location) + '</strong>' : ''}. Its finished goods reached <strong>${f.nShip}</strong> shipment${f.nShip === 1 ? '' : 's'}, <strong>${f.nSamples}</strong> sample${f.nSamples === 1 ? '' : 's'} and <strong>${f.nChildren}</strong> sub-batch${f.nChildren === 1 ? '' : 'es'}; it was made from <strong>${f.nLots}</strong> raw-material lot${f.nLots === 1 ? '' : 's'}.</p>` });
    if (detail === 'low') return out;

    // DOWNSTREAM — where the finished goods went (the recall notification list).
    const shipRows = f.shipments.slice().sort((a, c) => String(c.ts).localeCompare(String(a.ts))).map(e => ({
      date: _rDate(e.ts), qty: _rAmt(Math.abs(parseFloat(e.delta) || 0)) + ' ' + (e.unit || u), client: e.customer || '—',
      // Its CoA, or none (2 Dec): recorded with shipments from that day on.
      note: [e.note || '', ...((typeof _bstkShipFacts === 'function') ? _bstkShipFacts(e) : [])].filter(Boolean).join(' · ') || '—',
    }));
    const anyClient = shipRows.some(r => r.client !== '—');
    out.push({ title: flMsg('ui.rpt.sec_shipped_n', { n: shipRows.length }, "Shipped / distributed ({{n}})"), html: shipRows.length
      ? _rTable([{ t: flMsg('ui.col.date', null, "Date"), i: 'date', nw: true }, { t: flMsg('ui.col.quantity', null, "Quantity"), i: 'qty', num: true }, ...(anyClient ? [{ t: flMsg('ui.col.client', null, "Client"), i: 'client' }] : []), { t: anyClient ? flMsg('ui.sup.rpt_ref_note', null, "参考号 / 备注") : flMsg('ui.rpt.w14_col_cust_dest_ref', null, "客户／目的地／参考号"), i: 'note' }], shipRows)
      : flMsg('ui.rpt.empty_batch_no_shipments', null, "No shipments recorded — none of this batch has left as finished goods.") });

    const sampleRows = f.samples.map(s => ({ uid: s.uid || s.id || '', qty: (s.quantity != null ? _rAmt(s.quantity) + ' ' + (s.unit || '') : '—'), date: _rDate(s.preparedDate), status: s.status || '—' }));
    out.push({ title: flMsg('ui.rpt.sec_samples_pulled_n', { n: sampleRows.length }, "Samples pulled ({{n}})"), html: sampleRows.length
      ? _rTable([{ t: flMsg('ui.rpt.col_sample', null, "Sample"), i: 'uid', nw: true }, { t: flMsg('ui.col.quantity', null, "Quantity"), i: 'qty', num: true }, { t: flMsg('ui.rpt.col_prepared', null, "Prepared"), i: 'date', nw: true }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }], sampleRows)
      : flMsg('ui.rpt.empty_no_samples', null, "No samples pulled from this batch.") });

    if (f.childBatches.length) out.push({ title: flMsg('ui.sup.rpt_sub_batches_title', { n: f.childBatches.length }, "Sub-batches derived ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.col.batch', null, "Batch"), i: 'uid', nw: true }, { t: 'Target', i: 'qty', num: true }, { t: flMsg('ui.rpt.col_prepared', null, "Prepared"), i: 'date', nw: true }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }],
      f.childBatches.map(c => ({ uid: c.uid || c.id || '', qty: (c.targetQuantity != null ? _rAmt(c.targetQuantity) + ' ' + (c.unit || '') : '—'), date: _rDate(c.preparedDate), status: c.status || '—' }))) });

    if (f.blendsInto.length) out.push({ title: flMsg('ui.rpt.sec_went_into_blends_n', { n: f.blendsInto.length }, "Went into blends ({{n}})"), html:
      '<p class="muted" style="margin-bottom:6px">' + flMsg('ui.rpt.w14_blends_note', null, "本批次的物料已进入以下各项，因此召回范围涵盖这些批次及接收方。") + '</p>'
      + _rTable([{ t: flMsg('ui.rpt.col_blend', null, "Blend"), i: 'uid', nw: true }, { t: flMsg('ui.rpt.col_taken', null, "Taken"), i: 'qty', num: true }, { t: 'From', i: 'from', nw: true }, { t: flMsg('ui.rpt.act_shipped', null, "Shipped"), i: 'ship', num: true }, { t: flMsg('ui.col.client', null, "Client"), i: 'client' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }],
        f.blendsInto.map(x => { const sh = x.shipments.reduce((n, e) => n + Math.abs(parseFloat(e.delta) || 0), 0);
          return { uid: x.rec.uid || x.rec.id, qty: x.took.filter(t => t.amount > 0).map(t => _rAmt(t.amount) + ' ' + t.unit).join(' + ') || '—', from: x.from.uid || x.from.id,
            ship: sh > 0 ? _rAmt(sh) + ' ' + (x.rec.unit || '') : '—', client: [...new Set(x.shipments.map(e => _rShipClient(e)).filter(Boolean))].join(', ') || '—', status: x.rec.status || '—' }; })) });

    // QC on this batch's samples, newest first: a recall reader needs the release result and any retest.
    if (f.tests.length) out.push({ title: flMsg('ui.rpt.sec_test_reports_n', { n: f.tests.length }, "Test reports ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.test.col_report', null, "Report"), i: 'uid', nw: true }, { t: flMsg('ui.col.name', null, "Name"), i: 'name' }, { t: flMsg('ui.col.date', null, "Date"), i: 'date', nw: true }, { t: flMsg('ui.rpt.col_sample', null, "Sample"), i: 'sample', nw: true }, { t: flMsg('ui.rpt.col_result', null, "Result"), i: 'res', html: true }],   // IDs and dates whole (30 Nov: "2026-10-" / "01")
      f.tests.map(t => {
        const st = (typeof _testRollupStatus === 'function') ? _testRollupStatus(t.measurements, t.templateId, t) : '';
        const bad = (t.measurements || []).filter(m => typeof _evalPassFail === 'function' && _evalPassFail(m, t.templateId) === 'fail').map(m => m.parameter).filter(Boolean);
        return { uid: t.uid || '', name: t.reportName || t.name || '—', date: _rDate(t.testDate || t.createdAt), sample: ((f.samples.find(s => s.id === t.sampleId) || {}).uid) || '—',
          res: st === 'fail' ? `<span class="pill bad">${flMsg('ui.rpt.flag_out_of_spec', null, "OUT OF SPEC")}</span>${bad.length ? ' <span style="font-size:11px">' + _rEsc(bad.join(', ')) + '</span>' : ''}` : st === 'pass' ? flMsg('ui.test.tile_pass', null, "Pass") : '—' };
      })) });
    // Every hold the batch had, with its release (28 Nov: a release stays on the batch; earlier ones in fgHold.log).
    {
      const h = f.batch.fgHold;
      const all = h && h.at ? [...(Array.isArray(h.log) ? h.log : []), h].filter(x => x && x.at) : [];
      if (all.length) out.push({ title: flMsg('ui.rpt.sec_holds_n', { n: all.length }, "Holds ({{n}})"), html: _rTable(
        [{ t: flMsg('ui.rpt.col_held', null, "Held"), i: 'held' }, { t: flMsg('ui.rpt.col_by', null, "By"), i: 'by' }, { t: flMsg('ui.cost.modal_reason', null, "原因"), i: 'reason' }, { t: flMsg('ui.rpt.act_released', null, "Released"), i: 'rel', html: true }, { t: flMsg('ui.rpt.col_by', null, "By"), i: 'relBy' }, { t: flMsg('ui.rpt.badge_note', null, "Note"), i: 'note' }],
        all.map(x => ({ held: _rDate(x.at), by: x.by || '—', reason: x.reason || '—',
          rel: x.releasedAt ? _rEsc(_rDate(x.releasedAt)) : '<span class="pill bad">' + flMsg('ui.rpt.flag_on_hold', null, "ON HOLD") + '</span>',
          relBy: x.releasedAt ? (x.releasedBy || '—') : '—', note: x.releasedAt ? String(x.releaseNote || '').replace(/^Released from hold: ?/, '') || '—' : '—' }))) });
    }
    if (f.batch.fgHold && f.batch.fgHold.at && !f.batch.fgHold.releasedAt) out.unshift({ title: flMsg('ui.rpt.batch_on_hold', null, "Batch on hold"), html: `<p><span class="pill bad">${flMsg('ui.rpt.flag_on_hold', null, "ON HOLD")}</span> ${flMsg('ui.rpt.w14_hold_since', { d: _rDate(f.batch.fgHold.at), by: f.batch.fgHold.by ? flMsg('ui.rpt.w14_by_who', { who: _rEsc(f.batch.fgHold.by) }, "，操作人：{{who}}") : '' }, "自 {{d}} 起{{by}}：")}${_rEsc(f.batch.fgHold.reason || flMsg('ui.rpt.no_reason', null, "no reason given"))}</p>` });

    // UPSTREAM — the raw-material lots this batch was made from (ties back to lot recall).
    const statusLabel = { hold: flMsg('ui.rpt.flag_on_hold', null, "ON HOLD"), quarantine: flMsg('ui.rpt.flag_quarantined', null, "QUARANTINED"), rejected: flMsg('ui.rpt.flag_rejected', null, "REJECTED") };
    const lotRows = f.lotRows.map(r => {
      const st = r.lot ? r.lot.status : null;
      const flagged = ['hold', 'quarantine', 'rejected'].includes(st);
      return {
        ingredient: r.ing ? (r.ing.name || r.ing.uid || '—') : '—',
        lot: r.lot ? (r.lot.lotNumber || r.lot.uid || '—') : ((typeof flTrashEntryFor === 'function' && flTrashEntryFor('lot', r.lotId)) ? flMissingRefText('lot', r.lotId) : flMsg('ui.rpt.lot_deleted', null, "(lot deleted)")),
        supplier: (() => {
          if (!r.lot) return '—';
          const src = (typeof resolveLotSource === 'function') ? resolveLotSource(r.lot, r.ing) : null;
          if (src) return (typeof sourceLabel === 'function' ? sourceLabel(src) : src.supplier) || src.supplier || '—';
          return r.lot.supplier || '—';
        })(),
        qty: _rAmt(r.qty) + ' ' + (r.lot ? (r.lot.unit || '') : ''),
        via: r.via ? (r.via.uid || flMsg('ui.rpt.a_parent_batch', null, "a parent batch")) : '',
        expiry: (r.lot && r.lot.expiryDate) ? _rDate(r.lot.expiryDate) + (((r.via ? null : f.expiredDraws) || []).some(x => x.lot.id === r.lot.id) ? flMsg('ui.rpt.expired_before_use', null, ", expired before use") : '') : '—',
        status: flagged ? `<span class="pill bad">${statusLabel[st] || st}</span>${(st === 'hold' && r.lot.holdReason) ? ' <span style="color:var(--dk-red-fg, #991b1b);font-size:11px">' + _rEsc(r.lot.holdReason) + '</span>' : ''}` : (st === 'disposed' ? flMsg('ui.rpt.act_disposed', null, "Disposed") : flMsg('ui.rpt.col_available', null, "Available")),
        _flagged: flagged,
      };
    });
    // Recall alert: consumed lots that are on hold / blocked — surfaced above the table.
    const heldAlert = f.nHeld ? `<div style="border:1px solid var(--dk-red-line, #fca5a5);background:var(--dk-red-bg, #fef2f2);border-radius:8px;padding:10px 12px;margin:0 0 10px;font-size:12.5px;color:var(--dk-red-fg, #991b1b);line-height:1.5"><strong>${flMsg('ui.rpt.held_alert', { n: f.nHeld }, "⚠ {{n}} lot(s) below are on hold or blocked.")}</strong> ${flMsg('ui.rpt.held_alert_suf', null, "Review the shipments above, and consider holding the finished goods too.")}</div>` : '';
    out.push({ title: `${flMsg('ui.rpt.sec_made_from_lots_n', { n: lotRows.length }, "Made from: raw-material lots ({{n}}")}${f.nHeld ? flMsg('ui.sup.rpt_on_hold_suffix', { n: f.nHeld }, ", {{n}} on hold") : ''}`, html: lotRows.length
      ? heldAlert + ((f.chain || f.ancestors) && (f.chain || f.ancestors).length ? `<p class="muted" style="margin-bottom:6px">${flMsg('ui.rpt.w14_made_from_pre', null, "由 ")}${_rEsc((f.chain || f.ancestors).map(a => a.uid || flMsg('ui.rpt.a_batch', null, "a batch")).join(', which was made from '))}${flMsg('ui.rpt.w14_made_from_suf', null, " 制成：其原料批号随所属批次一并列于上方；数量为对应批次领用量。")}</p>` : '')
        + _rTable([{ t: flMsg('ui.col.ingredient', null, "Ingredient"), i: 'ingredient' }, { t: flMsg('ui.rpt.col_lot', null, "Lot"), i: 'lot' }, { t: flMsg('ui.col.source', null, "Source"), i: 'supplier' }, { t: 'Consumed', i: 'qty', num: true }, { t: flMsg('ui.rpt.col_via', null, "Via"), i: 'via' }, { t: flMsg('ui.rpt.col_lot_expiry', null, "Lot expiry"), i: 'expiry' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status', html: true }], lotRows)
      : flMsg('ui.rpt.empty_no_lot_consumption', null, "No lot-tracked consumption recorded for this batch.") });
    if (f.blended.length) out.push({ title: flMsg('ui.rpt.sec_made_from_blended_n', { n: f.blended.length }, "Made from: blended batches ({{n}})"), html:
      '<p class="muted" style="margin-bottom:6px">' + flMsg('ui.rpt.w14_blended_note', null, "混合后制得本批次。其原料批号已通过所属批次列于上方；数量为对应批次领用量。") + '</p>'
      + _rTable([{ t: flMsg('ui.col.batch', null, "Batch"), i: 'uid', nw: true }, { t: flMsg('ui.col.formula', null, "Formula"), i: 'formula' }, { t: flMsg('ui.rpt.col_taken', null, "Taken"), i: 'qty', num: true }, { t: flMsg('ui.rpt.col_into', null, "Into"), i: 'into', nw: true }, { t: flMsg('ui.col.status', null, "Status"), i: 'status', html: true }],
        f.blended.map(m => { const held = m.batch && m.batch.fgHold && m.batch.fgHold.at && !m.batch.fgHold.releasedAt;
          return { uid: m.batch ? (m.batch.uid || '—') + (m.sample ? flMsg('ui.rpt.sample_pre_paren', null, " (sample ") + (m.sample.uid || '') + ')' : '') : flMsg('ui.rpt.batch_deleted', null, "(batch deleted)"), formula: m.batch ? ((db.formulations || []).find(x => x.id === m.batch.formulationId) || {}).name || '—' : '—',
            qty: m.amount > 0 ? _rAmt(m.amount) + ' ' + m.unit : '—', into: (m.into && m.into.uid) || '',
            status: held ? `<span class="pill bad">${flMsg('ui.rpt.flag_on_hold', null, "ON HOLD")}</span>${m.batch.fgHold.reason ? ' <span style="font-size:11px">' + _rEsc(m.batch.fgHold.reason) + '</span>' : ''}` : _rEsc((m.batch && m.batch.status) || '—') }; })) });
    // Intermediates taken from their own batches (17 Dec: the paint's mill base): named even when they drew no lots.
    if ((f.intermediates || []).length) out.push({ title: flMsg('ui.rpt.sec_made_from_intermediates_n', { n: f.intermediates.length }, "Made from: intermediate batches ({{n}})"), html:
      '<p class="muted" style="margin-bottom:6px">' + flMsg('ui.rpt.w14_intermediates_note', null, "单独制备后加入本批次。其原料批号已通过所属批次列于上方。") + '</p>'
      + _rTable([{ t: flMsg('ui.col.batch', null, "Batch"), i: 'uid' }, { t: flMsg('ui.col.formula', null, "Formula"), i: 'formula' }, { t: flMsg('ui.rpt.col_taken', null, "Taken"), i: 'qty', num: true }, { t: flMsg('ui.rpt.col_into', null, "Into"), i: 'into' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }],
        f.intermediates.map(m => ({ uid: m.batch ? (m.batch.uid || '—') : flMsg('ui.rpt.batch_deleted', null, "(batch deleted)"), formula: ((db.formulations || []).find(x => x.id === m.formulationId) || {}).name || '—',
          qty: m.qty ? _rAmt(m.qty.amount) + ' ' + (m.qty.unit || '') : '—', into: (m.into && m.into.uid) || '', status: (m.batch && m.batch.status) || '—' }))) });
    if (f.looseRows.length) out.push({ title: flMsg('ui.rpt.sec_made_from_loose_n', { n: f.looseRows.length }, "Made from: stock in no lot ({{n}})"), html:
      '<p class="muted" style="margin-bottom:6px">' + flMsg('ui.rpt.w14_loose_note', null, "该物料来自未归入任何批号的库存，因此无法追溯至供应商批号。") + '</p>'
      + _rTable([{ t: flMsg('ui.col.ingredient', null, "Ingredient"), i: 'ingredient' }, { t: 'Consumed', i: 'qty', num: true }],
        f.looseRows.map(r => ({ ingredient: r.ing ? (r.ing.name || r.ing.uid || '—') : flMsg('ui.rpt.ingredient_deleted', null, "(ingredient deleted)"), qty: _rAmt(r.qty) + ' ' + (r.unit || '') }))) });

    if (detail !== 'high') return out;

    // Full finished-goods movement ledger (auditable trail).
    const allMoves = (typeof _batchStockMovements === 'function') ? _batchStockMovements(b) : [];
    if (allMoves.length) out.push({ title: flMsg('ui.rpt.sec_fg_movement_ledger_n', { n: allMoves.length }, "Finished-goods movement ledger ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.col.date', null, "Date"), i: 'date' }, { t: flMsg('ui.col.type', null, "Type"), i: 'kind' }, { t: flMsg('ui.rpt.col_reference', null, "Reference"), i: 'ref' }, { t: flMsg('ui.col.change', null, "Change"), i: 'delta', num: true }, { t: flMsg('ui.rpt.badge_note', null, "Note"), i: 'note' }],
      allMoves.slice().sort((a, c) => String(c.ts).localeCompare(String(a.ts))).map(m => ({
        date: _rDate(m.ts), kind: ({ child: flMsg('ui.rpt.sub_batch', null, "Sub-batch"), move: flMsg('ui.rpt.col_move', null, "Move") })[m.kind] || (m.kind || '').replace(/^\w/, ch => ch.toUpperCase()),
        // The type is its own column: the reference says only what it adds (30 Nov: "Shipment · Shipment").
        ref: String(m.label || '').replace(/^(Sample|Sub-batch|Shipment|Adjustment)\s*/, '').replace(/^(?:Produced|Planned) \((.+)\)$/, (_, x) => x.charAt(0).toUpperCase() + x.slice(1)) || '—', delta: (m.delta == null ? '—' : ((m.delta > 0 ? '+' : '') + _rAmt(m.delta) + ' ' + u)), note: m.note || '—',
      }))) });
    return out;
  },
});

// ---- shared: a Test Method's type label (mirrors parameters.js) -------------
const _R_PARAM_TYPE_LABELS = { scalar: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.ui.object.7ba91d71a6", { defaultValue: "Scalar" }) : ('Scalar')), ordinal: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.ui.object.5f06da9d62", { defaultValue: "Ordinal" }) : ('Ordinal')), categorical: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.ui.object.0e32773827", { defaultValue: "Categorical" }) : ('Categorical')), time_series: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.ui.object.b1a3121f00", { defaultValue: "Time series" }) : ('Time series')), distribution: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.report-engine.ui.object.9f1d88578a", { defaultValue: "Distribution" }) : ('Distribution')) };
function _rParamTypeLabel(type) {
  if (typeof _PARAM_TYPE_LABELS !== 'undefined' && _PARAM_TYPE_LABELS[type]) return _PARAM_TYPE_LABELS[type];
  return _R_PARAM_TYPE_LABELS[type] || type || flMsg('ui.rpt.mtype_scalar', null, "Scalar");
}

// Every evaluated measurement of ONE method (matched by id, else by name) as
// traceable result rows (newest first) — the method's in-practice track record.
function _rMethodResultRows(p) {
  const id = p.id, name = (p.name || '').trim().toLowerCase();
  const match = m => (m.parameterId && m.parameterId === id) || (!m.parameterId && ((m.parameter || m.name || '').trim().toLowerCase() === name));
  const rows = [];
  (db.testResults || []).forEach(t => {
    const s = t.sampleId ? (db.samples || []).find(x => x.id === t.sampleId) : null;
    const b = s && s.batchId ? (db.batches || []).find(x => x.id === s.batchId) : null;
    (t.measurements || []).forEach(m => {
      if (!match(m)) return;
      const pf = (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '';
      rows.push({ report: t.uid || t.id || '', sample: s ? (s.uid || s.name || '—') : '—', batch: b ? (b.uid || b.name || '—') : '—',
        date: _rDate(t.testDate), param: (m.parameter || p.name || '').trim() || '—',
        // A curve / distribution reads as its judged value, not "12 points" (13p).
        value: (((typeof _measResultText === 'function') ? _measResultText(m, t.templateId) : (m.value != null ? String(m.value) : '')) || '—') + (m.unit ? ' ' + m.unit : ''), result: pf === 'pass' ? flMsg('ui.rpt.flag_pass', null, "PASS") : pf === 'fail' ? flMsg('ui.rpt.flag_fail', null, "FAIL") : '—' });
    });
  });
  rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return rows;
}

// A per-parameter pass-rate table over a set of tests → section (or null).
function _rPanelParamStatsSection(tests) {
  const stats = _rParamStats(tests).sort((a, b) => a.rate - b.rate || b.n - a.n);
  if (!stats.length) return null;
  const rows = stats.map(s => {
    const pill = s.n - s.pass > 0 ? `<span class="pill ${s.rate < 60 ? 'bad' : 'warn'}">${s.rate}%</span>` : `<span class="pill ok">${s.rate}%</span>`;
    return `<tr${s.n - s.pass > 0 ? ' style="background:var(--dk-red-bg, #fef2f2)"' : ''}><td>${_rEsc(s.name)}</td><td class="num">${s.n}</td><td class="num">${s.pass}</td><td>${pill}</td></tr>`;
  }).join('');
  return { title: flMsg('ui.rpt.per_param_pass_rate', null, "Per-parameter pass rate"), html:
    `<table><thead><tr><th>${flMsg('ui.col.parameter', null, "Parameter")}</th><th class="num">${flMsg('ui.rpt.col_evaluated', null, "Evaluated")}</th><th class="num">${flMsg('ui.test.passed', null, "Passed")}</th><th>${flMsg('ui.rpt.col_rate', null, "Rate")}</th></tr></thead><tbody>${rows}</tbody></table>
     <p class="muted">Across every test that ran this panel — weakest parameters first.</p>` };
}

// ============================================================
// TEST METHOD report spec — a method SOP / spec sheet.
// The canonical definition of one measured parameter on a single sheet:
// its analyte, acceptance spec, and the SOP / training detail (procedure,
// sample prep, equipment, calculation), plus where it's used and — at full
// detail — how it has actually measured in practice. A trainable, auditable
// standard, and a GMP-style method document for tech transfer.
// ============================================================
registerReportSpec('testmethod', {
  title: flMsg('ui.rpt.title_method', null, "Method SOP Sheet"),
  find: id => (typeof getParameter === 'function') ? getParameter(id) : (db.parameters || []).find(p => p.id === id),
  name: p => p.name || p.uid || flMsg('ui.rpt.spec_method', null, "Test Method"),
  gather: p => {
    const usage = (typeof _paramUsage === 'function') ? _paramUsage(p) : { panels: 0, measurements: 0 };
    const nm = (p.name || '').trim().toLowerCase();
    const usingPanels = (db.templates || []).filter(t => (t.parameters || []).some(row =>
      (row.parameterId && row.parameterId === p.id) ||
      (!row.parameterId && ((row.parameter || row.name) || '').trim().toLowerCase() === nm)));
    const rows = _rMethodResultRows(p);
    let pass = 0, fail = 0;
    rows.forEach(r => { if (r.result === flMsg('ui.rpt.flag_pass', null, "PASS")) pass++; else if (r.result === flMsg('ui.rpt.flag_fail', null, "FAIL")) fail++; });
    return { method: p, usage, usingPanels, rows, pass, fail, evaluated: pass + fail };
  },
  aiContext: (f) => {
    const p = f.method;
    const spec = _rSpec((typeof _paramSpecText === 'function') ? _paramSpecText(p) : (p.specRaw || ''));
    return [
      flMsg('ui.rpt.w14_rt_sop', null, "报告类型：检测方法（SOP 表）。"),
      `Name: ${p.name || '—'} (${p.uid || flMsg('ui.rpt.no_id', null, "no id")}).`,
      `Analyte: ` + flMsg('ui.rpt.w14_sop_analyte', { analyte: p.analyte || '—', category: p.category || '—', type: _rParamTypeLabel(p.type) }, "{{analyte}}。类别：{{category}}。测量类型：{{type}}。"),
      flMsg('ui.rpt.w14_sop_defaults', { unit: p.defaultUnit || '—', method: p.defaultMethod || '—' }, "默认单位：{{unit}}。默认方法／仪器标准：{{method}}。"),
      spec ? flMsg('ui.rpt.w14_sop_spec', { spec }, "验收标准：{{spec}}。") : flMsg('ui.rpt.no_spec', null, "No acceptance spec defined."),
      p.approvedBy ? flMsg('ui.rpt.w14_sop_approved', { by: p.approvedBy }, "批准人：{{by}}。") : '',
      p.retired ? flMsg('ui.rpt.method_retired', null, "This method is marked RETIRED.") : '',
      flMsg('ui.rpt.w14_sop_usage', { panels: f.usage.panels, measurements: f.usage.measurements }, "被 {{panels}} 个检测面板与 {{measurements}} 项测量使用。"),
      f.evaluated ? `Measured results: ${f.evaluated} evaluated — ${f.pass} pass, ${f.fail} fail (${Math.round(100 * f.pass / f.evaluated)}% pass).` : flMsg('ui.rpt.no_eval_results_yet', null, "No evaluated results yet."),
      p.sopText ? flMsg('ui.rpt.w14_sop_proc', { text: p.sopText }, "操作规程／SOP：{{text}}") : '',
      p.samplePrep ? flMsg('ui.rpt.w14_sop_prep', { text: p.samplePrep }, "样品前处理：{{text}}") : '',
      p.notes ? flMsg('ui.rpt.w14_notes_line', { notes: p.notes }, "备注：{{notes}}") : '',
    ].filter(Boolean).join('\n');
  },
  sections: (f, detail) => {
    const p = f.method, out = [];
    const spec = _rSpec((typeof _paramSpecText === 'function') ? _paramSpecText(p) : (p.specRaw || ''));
    const typeLabel = _rParamTypeLabel(p.type);
    out.push({ title: flMsg('ui.rpt.sec_overview', null, "Overview"), html:
      `<div class="kpis">
        ${p.analyte ? _rKpi(flMsg('ui.rpt.col_analyte', null, "Analyte"), p.analyte) : ''}
        ${_rKpi(flMsg('ui.col.type', null, "Type"), typeLabel)}
        ${p.defaultUnit ? _rKpi(flMsg('ui.rpt.col_default_unit', null, "Default unit"), p.defaultUnit) : ''}
        ${_rKpi(flMsg('ui.rpt.col_panels', null, "Panels"), f.usage.panels)}${_rKpi(flMsg('ui.rpt.col_measurements', null, "Measurements"), f.usage.measurements)}
        ${f.evaluated ? _rKpi(flMsg('ui.test.pass_rate', null, "Pass rate"), Math.round(100 * f.pass / f.evaluated) + '%') : ''}
      </div>` });
    const fx = [
      [flMsg('ui.rpt.col_analyte', null, "Analyte"), p.analyte], [flMsg('ui.rpt.col_category', null, "Category"), p.category], [flMsg('ui.rpt.col_meas_type', null, "Measurement type"), typeLabel],
      [flMsg('ui.rpt.col_default_unit', null, "Default unit"), p.defaultUnit], [flMsg('ui.rpt.col_default_method', null, "Default method"), p.defaultMethod],
      [flMsg('ui.rpt.col_accept_spec', null, "Acceptance spec"), spec], [flMsg('ui.rpt.col_decimals', null, "Decimals"), p.decimals != null ? String(p.decimals) : flMsg('ui.test.header_auto', null, "auto")],
      [flMsg('ui.rpt.col_version', null, "Version"), 'v' + (p.version || 1)], [flMsg('ui.rpt.col_approved_by', null, "Approved by"), p.approvedBy], [flMsg('ui.col.status', null, "Status"), p.retired ? flMsg('ui.rpt.col_retired', null, "Retired") : flMsg('ui.rpt.col_active', null, "Active")],
    ].filter(r => r[1] != null && r[1] !== '');
    out.push({ title: flMsg('ui.rpt.sec_definition', null, "Definition"), html: `${_rFacts(fx)}` });
    if (detail === 'low') return out;

    const sop = [
      [flMsg('ui.rpt.sec_procedure', null, "Procedure / SOP"), p.sopText], [flMsg('ui.rpt.sec_sample_prep', null, "Sample preparation"), p.samplePrep],
      [flMsg('ui.rpt.sec_equipment', null, "Equipment / instruments"), p.equipment], [flMsg('ui.rpt.sec_calculation', null, "Calculation / formula"), p.calcFormula], [flMsg('ui.col.notes', null, "Notes"), p.notes],
    ].filter(r => r[1] && String(r[1]).trim());
    if (sop.length) out.push({ title: flMsg('ui.rpt.sec_method_training', null, "Method & training"), html:
      sop.map(r => `<div style="margin:2px 0 12px"><div style="font-size:10.5px;font-weight:700;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px">${_rEsc(r[0])}</div><div style="white-space:pre-wrap;font-size:12.5px;color:var(--dk-text-2, #334155);line-height:1.55">${_rEsc(r[1])}</div></div>`).join('') });
    else out.push({ title: flMsg('ui.rpt.sec_method_training', null, "Method & training"), html: flMsg('ui.rpt.empty_no_sop', null, "No SOP, sample-prep, equipment, or calculation detail authored yet.") });

    out.push({ title: flMsg('ui.rpt.sec_used_in_panels_n', { n: f.usingPanels.length }, "Used in panels ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.col.panel', null, "Panel"), i: 'name' }, { t: 'ID', i: 'uid' }, { t: flMsg('ui.col.parameters', null, "Parameters"), i: 'n', num: true }],
      f.usingPanels.map(t => ({ name: t.name || flMsg('ui.rpt.unnamed', null, "(unnamed)"), uid: t.uid || '', n: (t.parameters || []).length }))) });

    if (detail !== 'high') return out;
    const shown = f.rows.slice(0, 80);
    out.push({ title: flMsg('ui.rpt.sec_results_method_n', { n: f.rows.length }, "Results measured with this method ({{n}})"), html:
      _rResultsTable(shown) + (f.rows.length > shown.length ? `<p class="muted">${flMsg('ui.rpt.w14_showing_recent', { shown: shown.length, total: f.rows.length }, "仅显示最近 {{shown}} 条，共 {{total}} 条。")}</p>` : '') });
    return out;
  },
});

// ============================================================
// TEST PANEL report spec — a panel spec sheet.
// The panel's parameter set with acceptance criteria (the spec sheet a lab
// runs a sample against), where it's used, and — with data — per-parameter
// pass rates across every test that ran it. The QC/release document for a
// test plan.
// ============================================================
registerReportSpec('testpanel', {
  title: flMsg('ui.rpt.title_panel', null, "Panel Spec Sheet"),
  find: id => (typeof getTemplate === 'function') ? getTemplate(id) : (db.templates || []).find(t => t.id === id),
  name: t => t.name || t.uid || flMsg('ui.rpt.spec_panel', null, "Test Panel"),
  gather: t => {
    const params = t.parameters || [];
    const relatedTests = (db.testResults || []).filter(tr => tr.templateId === t.id);
    relatedTests.sort(flNewestTest);
    const samplesById = new Map((db.samples || []).map(s => [s.id, s]));
    const usageByForm = new Map();
    relatedTests.forEach(tr => { const s = samplesById.get(tr.sampleId); const fid = (s && s.formulationId) || flMsg('ui.rpt.unknown', null, "(unknown)"); usageByForm.set(fid, (usageByForm.get(fid) || 0) + 1); });
    return { panel: t, params, relatedTests, usageByForm, ...(_rTestRollup(relatedTests)) };
  },
  aiContext: (f) => {
    const t = f.panel;
    const withSpec = f.params.filter(p => p.specRaw || p.acceptanceCriteria).length;
    return [
      flMsg('ui.rpt.w14_rt_panel', null, "报告类型：检测面板（规格表）。"),
      `Name: ${t.name || '—'} (${t.uid || flMsg('ui.rpt.no_id', null, "no id")}).`,
      t.description ? flMsg('ui.rpt.w14_panel_desc', { text: t.description }, "描述：{{text}}") : '',
      flMsg('ui.rpt.w14_panel_params', { n: f.params.length, withSpec, required: f.params.filter(p => p.required).length }, "参数：{{n}} 项（{{withSpec}} 项有验收标准，{{required}} 项为必检）。"),
      `Parameter list: ${f.params.map(p => (p.parameter || p.name || '?') + (p.specRaw ? ` [${p.specRaw}]` : '')).join('; ') || flMsg('ui.test.none', null, "none")}.`,
      flMsg('ui.rpt.w14_panel_usage', { tests: f.relatedTests.length, forms: f.usageByForm.size }, "用于 {{forms}} 个配方的 {{tests}} 份检测报告。"),
      f.evaluated ? `Results: ${f.evaluated} evaluated — ${f.pass} pass, ${f.fail} fail (${Math.round(100 * f.pass / f.evaluated)}% pass).` : flMsg('ui.rpt.no_eval_results_yet', null, "No evaluated results yet."),
      (function () { try { const fnd = _rPerfFindings(f.evaluated, f.pass, f.relatedTests); return fnd.length ? 'Findings:\n' + fnd.map(x => '- ' + x.text).join('\n') : ''; } catch (_) { return ''; } })(),
    ].filter(Boolean).join('\n');
  },
  aiExtras: (f, detail, opts) => {
    if (!f.evaluated) return [];
    return _rAiPerfBlock(flMsg('ui.rpt.sec_panel_perf', null, "Panel performance"), _rPerfFindings(f.evaluated, f.pass, f.relatedTests), opts,
      flMsg('ui.rpt.ai_instr_panel', null, "State how this panel is performing across the tests that used it (2–4 sentences), then flag any parameters that need attention."), 'test panel');
  },
  sections: (f, detail) => {
    const t = f.panel, out = [];
    const withSpec = f.params.filter(p => p.specRaw || p.acceptanceCriteria).length;
    const required = f.params.filter(p => p.required).length;
    out.push({ title: flMsg('ui.rpt.sec_overview', null, "Overview"), html:
      `<div class="kpis">
        ${_rKpi(flMsg('ui.col.parameters', null, "Parameters"), f.params.length)}${_rKpi(flMsg('ui.rpt.col_with_spec', null, "With spec"), withSpec + ' / ' + f.params.length)}
        ${_rKpi(flMsg('ui.rpt.col_required', null, "Required"), required)}${_rKpi(flMsg('ui.rpt.col_tests_using', null, "Tests using"), f.relatedTests.length)}
        ${f.usageByForm.size ? _rKpi(flMsg('ui.col.formulas', null, "Formulas"), f.usageByForm.size) : ''}
        ${f.evaluated ? _rKpi(flMsg('ui.test.pass_rate', null, "Pass rate"), Math.round(100 * f.pass / f.evaluated) + '%') : ''}
      </div>
      ${t.description ? `<p style="font-size:12.5px;color:var(--dk-text-2, #334155);margin-top:8px">${_rEsc(t.description)}</p>` : ''}` });

    // The spec sheet itself — every level (it's the point of the document).
    const _anyReps = f.params.some(p => p.minReps && p.minReps > 1);   // Min reps only when one is set
    const prows = f.params.map((p, i) => {
      const type = p.type || (p.valueType === flMsg('ui.rpt.mtype_categorical', null, "Categorical") ? 'categorical' : 'scalar');
      return `<tr><td class="num">${i + 1}</td><td>${_rEsc(p.parameter || p.name || '—')}</td><td>${_rEsc(_rParamTypeLabel(type))}</td><td>${_rEsc(p.unit || '—')}</td><td>${_rEsc(p.method || '—')}</td><td>${_rEsc(_rSpec(p.specRaw) || '—')}</td><td>${p.required ? '●' : '—'}</td>${_anyReps ? `<td class="num">${(p.minReps && p.minReps > 1) ? p.minReps : '—'}</td>` : ''}</tr>`;
    }).join('');
    out.push({ title: flMsg('ui.tpl.parameters_count', { n: f.params.length }, "Parameters ({{n}})"), html: f.params.length
      ? `<table><thead><tr><th class="num">#</th><th>Parameter</th><th>Type</th><th>Unit</th><th>Method</th><th>${flMsg('ui.col.spec', null, "Spec")}</th><th>${flMsg('ui.rpt.col_req', null, "Req.")}</th>${_anyReps ? '<th class="num">' + flMsg('ui.tpl.min_reps', null, "Min reps") + '</th>' : ''}</tr></thead><tbody>${prows}</tbody></table>`
      : flMsg('ui.rpt.empty_no_params', null, "No parameters defined yet.") });

    if (detail === 'low') return out;

    // Usage by formulation.
    const urows = [...f.usageByForm.entries()].sort((a, b) => b[1] - a[1]).map(([fid, n]) => {
      const fm = (db.formulations || []).find(x => x.id === fid);
      return { name: fm ? (fm.name || fm.uid || '—') : flMsg('ui.rpt.unknown_formula', null, "(unknown formula)"), n };
    });
    out.push({ title: flMsg('ui.rpt.sec_usage_by_formula', null, "Usage by formula"), html: _rTable(
      [{ t: flMsg('ui.col.formula', null, "Formula"), i: 'name' }, { t: flMsg('ui.rpt.col_test_reports', null, "Test reports"), i: 'n', num: true }], urows) });

    // Per-parameter pass rates + key findings (deterministic; free tier too).
    const _stats = _rPanelParamStatsSection(f.relatedTests); if (_stats) out.push(_stats);
    const _findings = _rPerfFindings(f.evaluated, f.pass, f.relatedTests);
    if (f.evaluated) out.push({ title: flMsg('ui.rpt.sec_findings', null, "Key findings"), html: _rFindingList(_findings) });

    if (detail !== 'high') return out;
    const testRows = _rTestResultRows(f.relatedTests);
    out.push({ title: flMsg('ui.rpt.sec_test_results_n', { n: testRows.length }, "Test results ({{n}})"), html: _rResultsTable(testRows) });
    return out;
  },
});

// ============================================================
// DOE DESIGN — the recipe behind a generated batch of runs
// ------------------------------------------------------------
// This is the report that made persisting designs worth doing: before
// db.doeDesigns existed there was nothing to report ON, because the factor
// ranges, constraints, model and D-efficiency were discarded at Generate time.
// Everything here is read straight off the saved record, so a design reports
// identically a year later even if the ingredients have since been renamed.
// ============================================================
function _rDoeLabel(t) {
  return (typeof _asmDoeLabel === 'function') ? _asmDoeLabel(t) : String(t || '').toUpperCase();
}
function _rDoeModelLabel(m) {
  return ({
    linear: flMsg('ui.rpt.model_linear', null, "Linear (main effects)"),
    quadratic: flMsg('ui.rpt.model_quadratic', null, "Quadratic"),
    'quadratic-int': flMsg('ui.rpt.model_quadratic_int', null, "Quadratic + interactions (full response surface)"),
    'scheffe-linear': flMsg('ui.rpt.model_scheffe_linear', null, "Scheffé linear (mixture)"),
    'scheffe-quadratic': flMsg('ui.rpt.model_scheffe_quad', null, "Scheffé quadratic (mixture)"),
    'scheffe-cubic': flMsg('ui.rpt.model_scheffe_cubic', null, "Scheffé special cubic (mixture)"),
  })[m] || m || '—';
}
// Resolve factor names from the RECORD first, so a deleted or renamed
// ingredient doesn't turn a historical design into a list of ids.
// Which D-efficiency a record holds. Records written before the field existed
// are inferred from the model form, since that is what determined the measure.
function _rDoeEffIsRelative(d) {
  if (d.dEfficiencyKind) return d.dEfficiencyKind === 'relative';
  return /^scheffe-/.test(String((d.settings || {}).doptModel || ''));
}
function _rDoeEffLabel(d) { return _rDoeEffIsRelative(d) ? flMsg('ui.rpt.rel_deff_title', null, "Relative D-efficiency") : 'D-efficiency'; }
function _rDoeIsMixture(d) { return !!d.mixtureMode || /^scheffe-/.test(String((d.settings || {}).doptModel || '')); }
// Wording for the SECOND figure — what the rules cost, measured against the
// uncarved design space. Same meaning either way; only the space differs.
function _rDoeUncarvedLabel(d) { return _rDoeIsMixture(d) ? flMsg('ui.rpt.deff_unrestricted', null, "Of an unrestricted blend space") : flMsg('ui.rpt.deff_uncut', null, "Of an uncut box"); }

// A DOE factor is keyed by ingredientId, or by formulationId when it's a
// sub-formula dosed as a base. Both the record's factors[] and its runs[] use
// that id, so every read must accept either.
function _rFactorId(f) { return f.ingredientId || f.formulationId; }
// The index the runs were made at (superfat 3, 6, 9%): a factor with no ingredient of its own.
function _rDoeIndex(d) { return typeof flDoeIndexFactor === 'function' ? flDoeIndexFactor(d) : null; }
function _rDoeNamer(d) {
  const byId = new Map((d.factors || []).map(f => [_rFactorId(f), f.name || f.ingredient]).filter(e => e[0] != null && e[0] !== ''));
  return (id) => (id != null && byId.get(id))
    || (((db.ingredients || []).find(i => i.id === id) || {}).name)
    || (((db.formulations || []).find(x => x.id === id) || {}).name)
    || id || '?';
}

registerReportSpec('doedesign', {
  title: flMsg('ui.rpt.title_doe', null, "DOE Design Record"),
  find: id => (typeof getDoeDesign === 'function') ? getDoeDesign(id) : (db.doeDesigns || []).find(d => d.id === id),
  name: d => d.name || d.uid || flMsg('ui.rpt.spec_doe', null, "DOE Design"),
  gather: d => {
    const forms = (typeof getDoeDesignFormulations === 'function') ? getDoeDesignFormulations(d.id) : [];
    const project = d.projectId ? (db.projects || []).find(p => p.id === d.projectId) : null;
    // How far the design has actually got: runs made ≠ runs tested.
    const formIds = new Set(forms.map(f => f.id));
    const samples = (db.samples || []).filter(s => formIds.has(s.formulationId));
    const sampIds = new Set(samples.map(s => s.id));
    const tests = (db.testResults || []).filter(t => sampIds.has(t.sampleId));
    const batches = (db.batches || []).filter(b => formIds.has(b.formulationId));
    return { design: d, forms, project, samples, tests, batches, nameOf: _rDoeNamer(d) };
  },
  aiContext: (f) => {
    const d = f.design;
    const cons = (d.constraints || []).map(c =>
      _rDoeConstraintLabel(c, f.nameOf));
    return [
      flMsg('ui.rpt.w14_rt_doe', null, "报告类型：DOE 设计记录。"),
      `Name: ${d.name || '—'} (${d.uid || flMsg('ui.rpt.no_id', null, "no id")}). ${flMsg('ui.rpt.w14_doe_design_type', { type: _rDoeLabel(d.designType) }, "设计类型：{{type}}。")}`,
      f.project ? flMsg('ui.rpt.w14_proj_line_d', { name: f.project.name }, "项目：{{name}}。") : '',
      flMsg('ui.rpt.w14_doe_runs', { runs: d.runCount || 0, forms: f.forms.length }, "已生成试验：{{runs}} 次。现存的配方：{{forms}} 个。"),
      `Factors (${(d.factors || []).length + (_rDoeIndex(d) ? 1 : 0)}): ${[...(d.factors || []), _rDoeIndex(d)].filter(Boolean).map(x => `${x.name || _rFactorId(x)} ${x.levels ? x.levels.join(', ') : `${x.low}–${x.high}`} ${x.unit || (x.levels ? '' : '%')}`.trim()).join('; ') || flMsg('ui.test.none', null, "none")}.`,
      d.mixtureMode ? flMsg('ui.rpt.w14_doe_mixture', null, "混料模式已开启——每次试验各组分之和恰为 100%。") : '',
      cons.length ? flMsg('ui.rpt.w14_doe_cons', { list: cons.map(c => '- ' + c).join('\n') }, "约束条件：\n{{list}}") : flMsg('ui.rpt.no_constraints', null, "No constraints — the design fills the full factor box."),
      d.designType === 'dopt' ? flMsg('ui.rpt.w14_doe_model', { model: _rDoeModelLabel((d.settings || {}).doptModel) }, "针对模型优化：{{model}}。") : '',
      Number.isFinite(d.dEfficiency)
        ? (_rDoeEffIsRelative(d)
            ? flMsg('ui.rpt.w14_rel_deff', { rel: d.dEfficiency.toFixed(1), abs: Number.isFinite(d.dEfficiencyAbsolute) ? flMsg('ui.rpt.w14_rel_deff_abs', { v: d.dEfficiencyAbsolute.toFixed(1) }, "相对于未裁剪空间为 {{v}}%——该差距是约束规则的代价，并非设计缺陷。") : '', mix: _rDoeIsMixture(d) ? flMsg('ui.rpt.w14_rel_deff_mix', null, "——混合物组分按构造共线，因此即便是完美混合设计在该尺度上也仅约 33%") : '' }, "相对 D 效率：{{rel}}%（在本设计自身区域（范围与规则）内，该模型与运行预算所能达到的水平，因此对任意 D 最优设计均接近 100%，并非评分。）{{abs}}并非教科书意义上的绝对度量{{mix}}。")
            : flMsg('ui.rpt.w14_doe_deff', { v: d.dEfficiency.toFixed(1) }, "D 效率：{{v}}%（100% = 编码因子下的正交）。仅用于同一模型与试验次数下的设计间比较——不是合格判定，且不能跨模型形式比较。"))
        : '',
      d.droppedRuns ? flMsg('ui.rpt.w14_doe_dropped', { n: d.droppedRuns }, "有 {{n}} 个候选试验因不可行被剔除。") : '',
      d.responseText ? flMsg('ui.rpt.w14_doe_response', { text: d.responseText }, "正在优化的响应：{{text}}。") : '',
      flMsg('ui.rpt.w14_doe_progress', { batches: f.batches.length, samples: f.samples.length, tests: f.tests.length }, "当前进度：已制备 {{batches}} 个批次、{{samples}} 个样品、{{tests}} 份检测报告。"),
      (function () { try { const a = _rDoeAnalysis(f); if (!a) return ''; const top = a.correlations.slice(0, 5).map(c => `${c.factor}→${c.response} r=${c.r >= 0 ? '+' : ''}${c.r.toFixed(2)}`).join('; '); return flMsg('ui.rpt.w14_doe_results_so_far', { n: a.nRunsTested, top }, "迄今结果（已检测 {{n}} 次试验）——最强的因子→响应相关性：{{top}}。（仅为筛选参考；交互作用／最优条件需在 DOE 矩阵中拟合模型。）"); } catch (_) { return ''; } })(),
      d.notes ? flMsg('ui.rpt.w14_notes_line', { notes: d.notes }, "备注：{{notes}}") : '',
    ].filter(Boolean).join('\n');
  },
  sections: (f, detail) => {
    const d = f.design, out = [];
    const st = d.settings || {};
    const ixf = _rDoeIndex(d), nf = (d.factors || []).length + (ixf ? 1 : 0);

    out.push({ title: flMsg('ui.rpt.sec_overview', null, "Overview"), html:
      `<div class="kpis">
        ${_rKpi(flMsg('ui.rpt.sec_design', null, "Design"), _rDoeLabel(d.designType))}
        ${_rKpi(flMsg('ui.rpt.col_runs', null, "Runs"), d.runCount || 0)}
        ${_rKpi(flMsg('ui.rpt.col_factors', null, "Factors"), nf)}
        ${(d.constraints || []).length ? _rKpi(d.constraints.length === 1 ? flMsg('ui.rpt.col_constraint', null, "Constraint") : flMsg('ui.rpt.col_constraints', null, "Constraints"), d.constraints.length) : ''}
        ${d.droppedRuns ? _rKpi(flMsg('ui.rpt.col_dropped', null, "Dropped"), d.droppedRuns) : ''}
      </div>` });

    const fx = [
      [flMsg('ui.rpt.col_design_type', null, "Design type"), _rDoeLabel(d.designType)],
      [flMsg('ui.col.project', null, "Project"), f.project ? f.project.name : ''],
      [flMsg('ui.rpt.col_mixture_mode', null, "Mixture mode"), d.mixtureMode ? flMsg('ui.rpt.mixture_on_short', null, "On — every run sums to 100%") : flMsg('ui.rpt.mixture_off', null, "Off")],
      [flMsg('ui.rpt.col_balance_factor', null, "Balance factor"), d.mixtureMode && d.balanceFactorId ? f.nameOf(d.balanceFactorId) : ''],
      [flMsg('ui.rpt.col_response_opt', null, "Response optimized"), d.responseText],
      [flMsg('ui.rpt.col_model', null, "Model designed for"), d.designType === 'dopt' ? _rDoeModelLabel(st.doptModel || d.model) : ''],
      [flMsg('ui.rpt.col_run_budget', null, "Run budget"), d.designType === 'dopt' ? st.doptRuns : (d.designType === 'lhs' ? st.nRuns : '')],
      [flMsg('ui.rpt.col_replicates', null, "Replicates per point"), st.replicates],
      [flMsg('ui.rpt.col_center_points', null, "Center points"), (d.designType === 'ccd' || d.designType === 'bbd') ? st.centerPoints : ''],
      [flMsg('ui.rpt.col_axial', null, "Axial distance (α)"), d.designType === 'ccd' ? st.alpha : ''],
      [flMsg('ui.rpt.col_lattice', null, "Lattice degree"), d.designType === 'simplex' ? st.simplexDegree : ''],
      // The seed is what makes a random design reproducible — without it an LHS
      // design can be described but never regenerated.
      [flMsg('ui.rpt.col_seed', null, "Random seed"), d.designType === 'lhs' ? st.seed : ''],
      [flMsg('ui.rpt.col_generated', null, "Generated"), _rDate(d.createdAt)],
      [flMsg('ui.rpt.col_record_id', null, "Record id"), d.uid],
    ].filter(r => r[1] != null && r[1] !== '');
    out.push({ title: flMsg('ui.rpt.design_definition', null, "Design definition"), html: `${_rFacts(fx)}` });

    if (detail === 'low') return out;

    out.push({ title: flMsg('ui.rpt.sec_factors_n', { n: nf }, "Factors ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.col.ingredient', null, "Ingredient"), i: 0 }, { t: flMsg('ui.rpt.col_low', null, "Low"), i: 1, num: true }, { t: flMsg('ui.rpt.col_high', null, "High"), i: 2, num: true }, { t: flMsg('ui.col.unit', null, "Unit"), i: 3 }, { t: flMsg('ui.rpt.col_role', null, "Role"), i: 4 }],
      [...(ixf ? [[ixf.name, _rNum(ixf.low, 4), _rNum(ixf.high, 4), ixf.unit || '—', 'Varied']] : []), ...(d.factors || []).map(x => [
        x.name || x.ingredient || _rFactorId(x),
        _rNum(x.low, 4), _rNum(x.high, 4), x.unit || '%',
        (d.mixtureMode && d.balanceFactorId && _rFactorId(x) === d.balanceFactorId) ? flMsg('ui.rpt.balance_auto', null, "Balance (auto)") : flMsg('ui.rpt.varied', null, "Varied"),
      ])]) });

    const cons = d.constraints || [];
    out.push({ title: flMsg('ui.rpt.sec_constraints_n', { n: cons.length }, "Constraints ({{n}})"), html: cons.length
      ? `<ul style="margin:4px 0 0 18px;padding:0;font-size:12.5px;color:var(--dk-text-2, #334155);line-height:1.7">${cons.map(c =>
          `<li>${_rEsc(_rDoeConstraintLabel(c, f.nameOf))}</li>`).join('')}</ul>`
      : flMsg('ui.rpt.empty_no_constraints', null, "None — the design fills the full factor box.") });

    if (Number.isFinite(d.dEfficiency)) {
      // Both figures when we have both. The headline sits near 100% for any
      // D-optimal design by construction, so on its own it cannot tell the
      // reader what their rules cost or whether the run budget was enough —
      // that is exactly what the second one carries.
      const _unc = Number.isFinite(d.dEfficiencyAbsolute) && d.dEfficiencyAbsolute > 0
        ? _rKpi(_rDoeUncarvedLabel(d), (d.dEfficiencyAbsolute >= 10 ? d.dEfficiencyAbsolute.toFixed(1) : String(+d.dEfficiencyAbsolute.toPrecision(2))) + '%') : '';   // 0.031 printed "0.0%" (30 Nov)
      out.push({ title: flMsg('ui.rpt.design_quality', null, "Design quality"), html:
        `<div class="kpis">${_rKpi(_rDoeEffLabel(d), d.dEfficiency.toFixed(1) + '%')}${_unc}</div>
         <p style="font-size:12px;color:var(--dk-text-3, #475569);line-height:1.6;margin-top:6px">${_rDoeEffIsRelative(d)
           ? (flMsg('ui.rpt.w14_deff_relative', null, "这是一个<strong>相对</strong>指标：衡量本设计相对于相同模型与试验次数在<em>本设计自身区域内</em>（其范围与约束）可达到的最佳水平。100% 表示“已达该区域所允许的水平”，因此 D 最优设计几乎总是接近 100%：它说明搜索已完成，<strong>并非</strong>评分、预算校核或严重程度信号。")
             + (Number.isFinite(d.dEfficiencyAbsolute)
                 ? flMsg('ui.rpt.w14_deff_second', null, " 第二个数值回答的是另一个问题——同一设计相对于<em>未缩减</em>空间（") + (_rDoeIsMixture(d) ? flMsg('ui.rpt.every_blend', null, "every blend the components allow") : flMsg('ui.rpt.full_factor_box', null, "the full factor box")) + flMsg('ui.rpt.deff_compare', null, "), which is what the rules cost. That is the number to compare across run budgets.")
                 : '')
             + (_rDoeIsMixture(d)
                 ? flMsg('ui.rpt.deff_note_mixture', null, " Neither is the textbook absolute D-efficiency: a mixture model can never be orthogonal, because its components are collinear by construction, so even a perfect mixture design scores about 33% on that scale.")
                 : flMsg('ui.rpt.deff_note_abs', null, " The textbook absolute measure, where 100% means orthogonal, is unreachable here by construction — the rules carve the box and an orthogonal design generally does not survive the cut."))
             + flMsg('ui.rpt.w14_deff_no_compare', null, " 请勿将这两个数值与其他工具的结果比较。"))
           : flMsg('ui.rpt.w14_deff_absolute', null, "D 效率将本设计与采用<em>相同模型</em>、<em>相同试验次数</em>的其他设计进行比较，以 100% 为正交理想值。它是一个相对分数，而非合格判据，且不能跨模型形式比较。")}</p>` });
    }

    // The design-space picture. The run matrix below is exact but hard to read
    // as coverage — where the runs actually sit, and which corners of the region
    // are empty, is a question a table answers slowly and a plot answers at a
    // glance. Drawn through the same code as the on-screen preview.
    const _plotFacs = (d.mixtureMode && d.balanceFactorId)
      ? (d.factors || []).filter(x => _rFactorId(x) !== d.balanceFactorId)
      : (d.factors || []);
    if (typeof _asmDoeDesignChartPng === 'function' && _plotFacs.length >= 2) {
      const pairs = [];
      for (let a = 0; a < _plotFacs.length && pairs.length < 3; a++) {
        for (let b = a + 1; b < _plotFacs.length && pairs.length < 3; b++) pairs.push([a, b]);
      }
      const imgs = pairs.map(([a, b]) => {
        const png = _asmDoeDesignChartPng(d, a, b, 340, 240);
        if (!png) return '';
        const fa = _plotFacs[a], fb = _plotFacs[b];
        return `<figure style="margin:0;flex:0 0 auto">
            <img src="${png}" alt="Design space: ${_rEsc(fa.name || '')} vs ${_rEsc(fb.name || '')}" style="width:340px;height:240px;border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:4px">
            <figcaption style="font-size:10.5px;color:var(--dk-muted, #64748b);margin-top:3px">${_rEsc(fa.name || fa.ingredientId)} × ${_rEsc(fb.name || fb.ingredientId)}</figcaption>
          </figure>`;
      }).filter(Boolean);
      if (imgs.length) {
        const nPairs = (_plotFacs.length * (_plotFacs.length - 1)) / 2;
        out.push({ title: flMsg('ui.rpt.design_space', null, "Design space"), html:
          `<div style="display:flex;flex-wrap:wrap;gap:14px">${imgs.join('')}</div>
           <p style="font-size:11.5px;color:var(--dk-text-3, #475569);line-height:1.6;margin-top:7px">
             Green = allowed whatever the other factors do · yellow = allowed only for some setting of them · red = never allowed. Each plot is a <strong>projection</strong>: runs differing only in the factors not on these axes land on the same marker, so markers are sized by how many runs are stacked and labeled with the count.
             ${nPairs > imgs.length ? `${flMsg('ui.rpt.showing_factor_pairs', { shown: imgs.length, total: nPairs }, " Showing {{shown}} of {{total}} factor pairs.")}` : ''}
           </p>` });
      }
    }

    // The run matrix IS the design; a design report without it is a summary of
    // something the reader cannot check.
    const facs = d.factors || [];
    const _formById = new Map((f.forms || []).map(x => [x.id, x]));
    const _ids = d.formulationIds || [];
    const _facIng = facs.map(x => _rFactorIngredientId(x));   // resolved ingredient id per factor
    let runRows;
    if ((d.runs || []).length) {
      runRows = d.runs.map((r, i) => {
        const linked = _formById.get(_ids[i]);
        return [String(i + 1), ...facs.map((x, k) => _rNum(r[_facIng[k]] != null ? r[_facIng[k]] : r[_rFactorId(x)], 4)),
                linked ? (linked.name || linked.uid || '') : (_ids[i] ? flMsg('ui.tc.deleted', null, "deleted") : '—')];
      });
    } else {
      // No stored run matrix — reconstruct each run from its formulation's actual
      // composition (normalised wt%), so the matrix still shows the real recipe.
      const orderedForms = _ids.length ? _ids.map(id => _formById.get(id)).filter(Boolean) : (f.forms || []);
      runRows = orderedForms.map((form, i) => {
        const wt = _rDoeFormWtPct(form);
        return [String(i + 1), ...facs.map((x, k) => _rNum(_facIng[k] != null ? wt[_facIng[k]] : undefined, 4)),
                form.name || form.uid || ''];
      });
    }
    out.push({ title: flMsg('ui.rpt.sec_run_matrix_n', { n: runRows.length }, "Run matrix ({{n}})"), html: _rTable(
      [{ t: flMsg('ui.rpt.sec_run', null, "Run"), i: 0, num: true }, ...(ixf ? [{ t: `${ixf.name}${ixf.unit ? ` (${ixf.unit})` : ''}`, i: facs.length + 2, num: true }] : []), ...facs.map((x, k) => ({ t: `${_rFactorName(x)} (${x.unit || '%'})`, i: k + 1, num: true })), { t: flMsg('ui.col.formula', null, "Formula"), i: facs.length + 1, nw: true }],
      ixf ? runRows.map((r, i) => { const ix = _doeRunIndex(d, _ids.length ? _formById.get(_ids[i]) : (f.forms || [])[i]); return [...r, ix ? _rNum(ix.level, 4) : '—']; }) : runRows) });

    const _doeAnalysis = _rDoeAnalysisSection(f); if (_doeAnalysis) out.push(_doeAnalysis);

    if (detail !== 'high') return out;

    out.push({ title: flMsg('ui.rpt.progress', null, "Progress"), html:
      `<div class="kpis">${_rKpi(flMsg('ui.col.formulas', null, "Formulas"), f.forms.length)}${_rKpi(flMsg('ui.col.batches', null, "Batches"), f.batches.length)}${_rKpi(flMsg('ui.col.samples', null, "Samples"), f.samples.length)}${_rKpi(flMsg('ui.rpt.col_test_reports', null, "Test reports"), f.tests.length)}</div>
       ${f.forms.length < (d.runCount || 0) ? `<p style="font-size:12px;color:var(--dk-amber-fg, #b45309);margin-top:6px">${flMsg('ui.rpt.runs_missing_warn', { missing: (d.runCount || 0) - f.forms.length, total: d.runCount }, "{{missing}} of the original {{total}} run(s) no longer exist — the formulas were deleted after generation.")}</p>` : ''}` });

    if (d.notes) out.push({ title: flMsg('ui.col.notes', null, "Notes"), html: `<div style="white-space:pre-wrap;font-size:12.5px;color:var(--dk-text-2, #334155);line-height:1.55">${_rEsc(d.notes)}</div>` });
    return out;
  },
});
