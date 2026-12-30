var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// SAMPLE COA — Print / PDF at the sample detail level. A Certificate
// of Analysis: sample identity, a flattened results table (parameter /
// result / unit / specification / pass-fail across every test run),
// and optional performance summary, with a release sign-off block.
//
// Reuses the print engine from formulations-print.js (_FMPRINT_CSS,
// _fmpSection, _fmpNum, _fmpCleanHtml) and the spec/pass-fail helpers
// from testing.js (_resolveSpec, _evalPassFail). All globals at call time.
//
// Launched from renderSampleDetail's topbar "⎙ Print" button.
// ============================================================

function openSamplePrintConfig(sampleId) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', flMsg('ui.sprint.export_what', null, "a Certificate of Analysis"), { records: (db.samples || []).filter(x => x && x.id === sampleId), format: 'print' })) return;   // what members can take out (0114); EX1
  const s = (typeof getSample === 'function') ? getSample(sampleId) : db.samples.find(x => x.id === sampleId);
  if (!s) return;

  const _ckLbl = 'display:flex;gap:8px;align-items:center;text-transform:none;letter-spacing:normal;font-weight:400;color:var(--text);font-size:13px;cursor:pointer';
  const _ck    = 'width:16px;height:16px;flex:0 0 auto;margin:0';

  showModal('<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ' + flMsg('ui.sprint.modal_title', null, "Print Sample COA"), `
    <div class="form-group span-2">
      <label>${flMsg('ui.fprint.sections_label', null, "Sections to include")}</label>
      <div style="display:flex;flex-direction:column;gap:7px;margin-top:2px">
        <label style="${_ckLbl};color:var(--text-muted)"><input type="checkbox" style="${_ck}" checked disabled> ${flMsg('ui.sprint.sec_test_results', null, "Test results")} <em style="font-style:normal;font-size:11px">${flMsg('ui.fprint.always_included', null, "(always included)")}</em></label>
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="sp-perf"> ${flMsg('ui.sprint.opt_perf', null, "Performance summary")}</label>
      </div>
    </div>
    <div class="form-group span-2">
      <label>${flMsg('ui.sprint.options', null, "Options")}</label>
      <div style="display:flex;flex-direction:column;gap:7px;margin-top:2px">
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="sp-failonly"> ${flMsg('ui.sprint.opt_fail_only', null, "Show out-of-spec (failing) results only")}</label>
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="sp-signoff" checked> ${flMsg('ui.sprint.opt_signoff', null, "Release sign-off (Released by / Checked by / Date)")}</label>
      </div>
    </div>
  `, () => {
    _openSamplePrintWindow(sampleId, {
      perf:     !!document.getElementById('sp-perf')?.checked,
      failOnly: !!document.getElementById('sp-failonly')?.checked,
      signoff:  !!document.getElementById('sp-signoff')?.checked,
    });
  });   // a short list of checkboxes: the standard width (Jun, 5 Dec: "Print Batch Record view should be narrower")

  requestAnimationFrame(() => {
    const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (btn) btn.innerHTML = '<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ' + flMsg('ui.fprint.btn_open_view', null, "Open print view");
  });
}

// Human-readable specification string from a resolved spec object.
// `scale` (optional) is the measurement's ordinal scale — with it, a legacy
// minRank-only spec still prints its label instead of a bare index.
function _coaSpecStr(spec, scale) {
  if (!spec) return '';
  if (spec.target != null) return `= ${spec.target}`;
  if (spec.requiredValue) return `= ${esc(String(spec.requiredValue))}`;
  if (spec.minValue != null || spec.minRank != null) {
    const lbl = (typeof _ordinalMinLabel === 'function') ? _ordinalMinLabel(spec, scale) : '';
    // A CoA must never print a raw array index as if it were a grade.
    return lbl ? `≥ ${esc(lbl)}` : (spec.minValue != null ? `≥ ${esc(String(spec.minValue))}` : '');
  }
  // A range reads "90 to 110", as on the batch certificate (30 Nov; was "≥ 90, ≤ 110").
  const body = (spec.min != null && spec.max != null) ? (spec.min === spec.max ? `${spec.min}` : flMsg('ui.audpack.range_between', { p0: spec.min, p1: spec.max }, "{{p0}} to {{p1}}"))
    : spec.min != null ? `≥ ${spec.min}` : spec.max != null ? `≤ ${spec.max}` : '';
  return (spec.stat ? esc(String(spec.stat)) + ' ' : '') + body;   // "D90 ≤ 30" (12y)
}

function _coaPfBadge(pf) {
  // The batch certificate's words (30 Nov): a result with no specification is reported, not "n/a".
  if (pf === 'pass') return '<span class="pf pf-pass">' + flMsg('ui.frg.word_conforms', null, "Conforms") + '</span>';
  if (pf === 'fail') return '<span class="pf pf-fail">' + flMsg('ui.test.out_of_spec_label', null, "Out of spec") + '</span>';
  if (pf === 'untested') return '<span class="muted">—</span>';
  return '<span class="muted">' + flMsg('ui.bstk.verdict_reported', null, "Reported") + '</span>';
}

// The result a CoA prints. A curve or a distribution prints the value it was
// judged on — the curve's final point, the distribution at the statistic its
// spec names (D90), else D50 — with that label (13p). Its m.value is a count
// ("12 points", "8 bins"), which the CoA used to print beside the verdict.
function _coaMeasValue(m, spec) {
  const type = (typeof flMeasType === 'function') ? flMeasType(m) : (m.type || 'scalar');
  if (type === 'time_series' || type === 'distribution') {
    const v = (typeof _measJudgedValue === 'function') ? _measJudgedValue(m, spec) : NaN;
    const lbl = type === 'time_series' ? flMsg('ui.sprint.judged_final', null, "final") : ((spec && spec.stat) || 'D50');
    if (Number.isFinite(v)) return `${esc(String(+v.toPrecision(6)))} <span class="muted" style="font-size:9.5px">(${esc(String(lbl))})</span>`;
    if (type === 'distribution' && Array.isArray(m.bins) && m.bins.length)
      return m.bins.map(b => `${esc(String(b.label == null ? '' : b.label))} ${esc(String(b.value == null ? '' : b.value))}`).join(' · ');
    return '—';
  }
  if (m.value !== undefined && String(m.value).trim() !== '') return esc(String(m.value));
  return '—';
}

function _coaResultsHtml(s, opts) {
  const tests = (db.testResults || []).filter(t => t.sampleId === s.id)
    .slice().sort((a, b) => flNewestTest(b, a));
  if (!tests.length) return '<p class="muted">' + flMsg('ui.sprint.no_test_reports', null, "No test reports recorded for this sample.") + '</p>';

  const rows = [];
  let pass = 0, fail = 0;
  tests.forEach(t => {
    const resolveSpec = (typeof _resolveSpec === 'function') ? _resolveSpec : null;
    const evalPF      = (typeof _evalPassFail === 'function') ? _evalPassFail : null;
    (t.measurements || []).forEach(m => {
      const name = (m.parameter || '').trim();
      if (!name) return;
      const spec = resolveSpec ? resolveSpec(m, t.templateId).spec : (m.acceptanceCriteria || null);
      const pf   = evalPF ? evalPF(m, t.templateId) : 'no-criteria';
      if (pf === 'pass') pass++; else if (pf === 'fail') fail++;
      if (opts.failOnly && pf !== 'fail') return;
      // The report and its date once per report, on its first row (30 Nov: repeated on every row).
      const first = rows.length === 0 || rows._last !== t.id;
      rows._last = t.id;
      const reportName = first ? esc(t.reportName || t.name || t.uid || '—') + (t.uid && (t.reportName || t.name) ? `<div class="muted" style="font-size:9.5px">${esc(t.uid)}</div>` : '') : '';
      const date = first ? esc(t.testDate || (t.createdAt ? flLocalDay(t.createdAt) : '—')) : '';
      rows.push(`<tr class="${pf === 'fail' ? 'row-fail' : ''}${first && rows.length ? ' grp' : ''}">
        <td>${reportName}</td>
        <td class="nw">${date}</td>
        <td>${esc(name)}</td>
        <td class="num nw"><strong>${_coaMeasValue(m, spec)}</strong>${m.unit ? ` <span class="u">${esc(m.unit)}</span>` : ''}</td>
        <td class="nw">${_coaSpecStr(spec, m.scale) || '—'}</td>
        <td class="pf-cell">${_coaPfBadge(pf)}</td>
      </tr>`);
    });
  });

  if (!rows.length) {
    return opts.failOnly
      ? '<p class="muted">' + flMsg('ui.sprint.no_out_of_spec', null, "No out-of-spec results — all measured parameters are within specification.") + '</p>'
      : '<p class="muted">' + flMsg('ui.test.no_measurements', null, "No measurements recorded.") + '</p>';
  }

  const overall = fail > 0
    ? '<span class="pf pf-fail">' + flMsg('ui.test.out_of_spec_label', null, "Out of spec") + '</span>'
    : (pass > 0 ? '<span class="pf pf-pass">' + flMsg('ui.frg.word_conforms', null, "Conforms") + '</span>' : '<span class="muted">' + flMsg('ui.sprint.no_spec', null, "No specification") + '</span>');
  const summary = `<p style="margin:0 0 10px;font-size:12px">${flMsg('ui.sprint.overall', null, "Overall: ")}${overall}
    <span class="muted">${flMsg('ui.sprint.summary_counts', { p0: pass, p1: fail, p2: tests.length }, "{{p0}} pass, {{p1}} fail across {{p2}} test report(s).")}</span></p>`;

  return summary + `<table class="grid coa-grid">
    <thead><tr><th>${flMsg('ui.test.test_report_lc', null, "Test report")}</th><th>${flMsg('ui.col.date', null, "Date")}</th><th>${flMsg('ui.col.parameter', null, "Parameter")}</th><th class="num">${flMsg('ui.col.result', null, "Result")}</th><th>${flMsg('ui.bstk.coa_col_spec', null, "Specification")}</th><th>${flMsg('ui.bstk.coa_col_conformity', null, "Conformity")}</th></tr></thead>
    <tbody>${rows.join('')}</tbody>
  </table>`;
}

function _openSamplePrintWindow(sampleId, opts) {
  const s = db.samples.find(x => x.id === sampleId);
  if (!s) return;
  const f = db.formulations.find(x => x.id === s.formulationId);
  const batch = db.batches.find(x => x.id === s.batchId);

  const metaRows = [
    [flMsg('ui.col.sample', null, "Sample"), esc(s.uid || s.id || '—')],
    [flMsg('ui.col.formula', null, "Formula"), esc(f ? (f.name || f.uid || '—') : '—')],
    [flMsg('ui.col.batch', null, "Batch"), esc(batch ? (batch.uid || '—') : '—')],
    [flMsg('ui.col.status', null, "Status"), esc(s.status || '—')],
    [flMsg('ui.col.prepared', null, "Prepared"), esc(_fmtDateTime(s.preparedDate, s.preparedTime)) + (s.tzOffset ? ' (' + esc(s.tzOffset) + ')' : '')],
    [flMsg('ui.sprint.prepared_by_label', null, "Prepared by"), esc(s.preparedBy || '—')],
    [flMsg('ui.col.quantity', null, "Quantity"), s.quantity != null ? `${_fmpNum(s.quantity)} ${esc(s.unit || '')}` : '—'],
  ];

  const signoffHeader = opts.signoff ? `
    <table class="signoff-header">
      <tr><td>${flMsg('ui.sprint.signoff_released', null, "Released by: ")}<span class="blank"></span></td><td>${flMsg('ui.sprint.signoff_date', null, "Date: ")}<span class="blank"></span></td></tr>
      <tr><td>${flMsg('ui.fprint.signoff_checked', null, "Checked by: ")}<span class="blank"></span></td><td>${flMsg('ui.sprint.signoff_disposition', null, "Disposition: ")}<span class="blank"></span></td></tr>
    </table>` : '';

  const sections = [];
  sections.push(_fmpSection(flMsg('ui.col.results', null, "Results"), _coaResultsHtml(s, opts)));   // the page title says Certificate of Analysis
  if (opts.perf && typeof _samplePerformanceCardHtml === 'function')
    sections.push(_fmpSection(flMsg('ui.sprint.perf_summary', null, "Performance Summary"), _fmpCleanHtml(_samplePerformanceCardHtml(s))));

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
    <title>${esc(s.uid || flMsg('ui.col.sample', null, "Sample"))} ${flMsg('ui.sprint.coa_suffix', null, "— Certificate of Analysis")}</title>
    <style>${_FMPRINT_CSS}${_COA_EXTRA_CSS}${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}</style></head>
    <body>
      <header class="doc-header">
        <img class="doc-logo" src="${location.origin}/icns-svg/formlab-logos/logo-black.svg?v=51c613453d" alt="TTLab">
        <h1>${flMsg('ui.docs.type_coa', null, "Certificate of Analysis")}</h1>
        <table class="meta">${metaRows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
        ${s.notes ? `<p class="desc">${esc(s.notes)}</p>` : ''}
      </header>
      ${sections.join('')}
      ${signoffHeader}
      <footer class="doc-footer">${flMsg('ui.fprint.footer_generated', { p0: esc(new Date().toLocaleString()) }, "Generated {{p0}} · TTLab")}</footer>
      <script>window.onload=function(){setTimeout(function(){window.print();},250)};<\/script>
    </body></html>`;

  const win = flOpenPrintWindow('width=1100,height=850');
  if (!win) { toast(flMsg('ui.bar.print_view_failed', null, "Couldn’t open the print view. Try again.")); return; }
  win.document.write(html);
  win.document.close();
  if (typeof flPreparePrintWindow === "function") flPreparePrintWindow(win);
}

const _COA_EXTRA_CSS = `
  .pf{display:inline-block;padding:1px 7px;border-radius:9999px;font-size:9.5px;font-weight:700;letter-spacing:.03em}
  .pf-pass{background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #15803d)}
  .pf-fail{background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #b91c1c)}
  .pf-na{background:var(--dk-raised, #f1f5f9);color:var(--dk-muted, #64748b)}
  table.grid .pf-cell{text-align:left;white-space:nowrap}
  .coa-grid .u{color:var(--dk-muted, #64748b);font-size:10.5px}.coa-grid .nw{white-space:nowrap}
  .coa-grid tr.grp td{border-top:1.5px solid var(--dk-line, #cbd5e1)}
  .signoff-header{margin-top:22px}
  .doc-header + .sheet-section{margin-top:22px}
  table.coa-grid th,table.coa-grid td{border-left:0;border-right:0}
  table.coa-grid{border-left:0;border-right:0}
  table.grid tr.row-fail td{background:var(--dk-red-bg, #fef2f2)}`;
