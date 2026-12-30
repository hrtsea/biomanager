var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// FORMULA PREP SHEET — configurable Print / PDF at the formula
// detail level. Produces a bench-ready worksheet: meta header,
// composition (optionally scaled to a target batch size, with
// allowable-range + operator sign-off columns), the manufacturing
// procedure, and — captured live from the detail tabs — theoretical
// params, pricing, and properties.
//
// Launched from renderFormulationDetail's topbar "⎙ Print" button.
// ============================================================

const _FMPRINT_UNITS = ['', 'g', 'kg', 'mg', 'lb', 'oz', 'L', 'mL'];

function openFormulaPrintConfig(formId) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', 'a formula print', { records: (db.formulations || []).filter(x => x && x.id === formId), format: 'print' })) return;   // what members can take out (0114); EX1
  const f = (typeof getFormulation === 'function') ? getFormulation(formId) : null;
  if (!f) return;
  const hasSteps = (f.steps || []).length > 0;
  const hasSub   = (f.composition || []).some(c => c.formulationId);
  // The two fragrance sections (js/fragrance.js): Pro, and only on a formula with fragrance to check.
  const _fmpFragrance = typeof flFrPrintSectionsHtml === 'function' && typeof flFrHasData === 'function' && flFrHasData(f)
    && (typeof hasFeature !== 'function' || hasFeature('formulations.fragranceCompliance'));

  // Inline overrides: the global stylesheet stretches inputs to 100% width
  // and uppercases all <label>s. Constrain the checkbox and normalise the
  // option-row label typography so rows read as plain left-aligned text.
  const _ckLbl = 'display:flex;gap:8px;align-items:center;text-transform:none;letter-spacing:normal;font-weight:400;color:var(--text);font-size:13px;cursor:pointer';
  const _ck    = 'width:16px;height:16px;flex:0 0 auto;margin:0';

  showModal('<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ' + flMsg('ui.fprint.modal_title', null, "Print Formula Sheet"), `
    <div class="form-group span-2">
      <label>${flMsg('ui.fprint.batch_label', null, "Batch size for weigh-out amounts")}
        <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px">${flMsg('ui.fprint.batch_hint', null, "— optional. Adds a column of scaled amounts to make this batch size.")}</span>
      </label>
      <div style="display:flex;gap:8px;align-items:center">
        <input id="fmp-batch-amt" type="number" step="any" min="0" placeholder="${flMsg('ui.stk.qty_placeholder', null, "e.g. 500")}" style="flex:1;min-width:0">
        <select id="fmp-batch-unit" class="fl-unit-select" style="width:96px">
          ${_FMPRINT_UNITS.map(u => `<option value="${u}">${u || '—'}</option>`).join('')}
        </select>
      </div>
    </div>

    <div class="form-group span-2">
      <label>${flMsg('ui.fprint.sections_label', null, "Sections to include")}</label>
      <div style="display:flex;flex-direction:column;gap:7px;margin-top:2px">
        <label style="${_ckLbl};color:var(--text-muted)"><input type="checkbox" style="${_ck}" checked disabled> ${flMsg('ui.fprint.sec_comp_table', null, "Composition table")} <em style="font-style:normal;font-size:11px">${flMsg('ui.fprint.always_included', null, "(always included)")}</em></label>
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="fmp-sec-steps" ${hasSteps ? 'checked' : ''}> ${flMsg('ui.fprint.opt_procedure', null, "Manufacturing procedure")}</label>
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="fmp-sec-safety"> ${flMsg('ui.fprint.sec_safety_opt', null, "Safety summary (aggregated ingredient hazards)")}</label>
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="fmp-sec-params"> ${flMsg('ui.audit.field.theoretical_parameters', null, "Theoretical parameters")}</label>
        ${(typeof flCostHidden === 'function' && flCostHidden()) ? '' : `<label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="fmp-sec-pricing"> ${flMsg('ui.fprint.opt_pricing', null, "Pricing / cost")}</label>`}
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="fmp-sec-props"> ${flMsg('ui.fprint.sec_properties', null, "Properties")}</label>
        ${_fmpFragrance ? `<label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="fmp-sec-ifra" checked> ${flMsg('ui.frg.heading_conforms', null, "IFRA conformity statement")}</label>
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="fmp-sec-fral" checked> ${flMsg('ui.frg.title_allergen_declaration', null, "Fragrance allergen declaration")}</label>` : ''}
      </div>
    </div>

    <div class="form-group span-2">
      <label>${flMsg('ui.fprint.worksheet_options', null, "Worksheet options")}</label>
      <div style="display:flex;flex-direction:column;gap:7px;margin-top:2px">
        ${hasSub ? `<label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="fmp-expand"> ${flMsg('ui.fprint.opt_expand', null, "Expand sub-formulas into a flat ingredient list")}</label>` : ''}
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="fmp-signoff" checked> ${flMsg('ui.fprint.opt_signoff', null, "Operator sign-off (Actual / ✓ columns + prepared-by header)")}</label>
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="fmp-ranges" checked> ${flMsg('ui.fprint.opt_ranges', null, "Show allowable-range column")}</label>
      </div>
    </div>
  `, () => {
    const opts = {
      batchAmount: nv('fmp-batch-amt'),
      batchUnit:   v('fmp-batch-unit'),
      sections: {
        steps:   !!document.getElementById('fmp-sec-steps')?.checked,
        safety:  !!document.getElementById('fmp-sec-safety')?.checked,
        params:  !!document.getElementById('fmp-sec-params')?.checked,
        pricing: !!document.getElementById('fmp-sec-pricing')?.checked,
        props:   !!document.getElementById('fmp-sec-props')?.checked,
        ifra:    !!document.getElementById('fmp-sec-ifra')?.checked,
        fral:    !!document.getElementById('fmp-sec-fral')?.checked,
      },
      expandSub: !!document.getElementById('fmp-expand')?.checked,
      signoff:   !!document.getElementById('fmp-signoff')?.checked,
      ranges:    !!document.getElementById('fmp-ranges')?.checked,
    };
    _openFormulaPrintWindow(formId, opts);
    // returning undefined lets submitModal close the config modal
  });   // a short list of checkboxes: the standard width (Jun, 5 Dec: "Print Batch Record view should be narrower")

  requestAnimationFrame(() => {
    const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (btn) btn.innerHTML = '<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ' + flMsg('ui.fprint.btn_open_view', null, "Open print view");
    document.getElementById('fmp-batch-amt')?.focus();
  });
}

// Number formatter for the sheet — plain decimal, trims trailing zeros.
// A printed weigh-out sheet is read at the bench, so scientific notation is
// the wrong format for the small-but-ordinary amounts that fill a 1 kg batch
// (a 0.49 g row scaled to kg is 0.00049, not "4.90e-4"). Sub-1 magnitudes are
// rendered as a plain decimal carrying ~4 significant figures (so 0.00049
// stays 0.00049, not rounded to 0.0005), and exponential is reserved for
// genuinely extreme traces where a plain decimal would be a wall of zeros.
function _fmpNum(n) {
  if (n == null || !isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a === 0) return '0';
  let s;
  if (a >= 10000)     s = n.toFixed(1);
  else if (a >= 100)  s = n.toFixed(2);
  else if (a >= 1)    s = n.toFixed(3);
  else {
    const lead = Math.floor(Math.log10(a));   // e.g. -4 for 4.9e-4
    if (-lead > 6) return n.toExponential(2);  // < 1e-6: keep sci, else zero-soup
    s = n.toFixed(Math.min(10, -lead + 3));    // ~4 sig figs as a plain decimal
  }
  return s.indexOf('.') >= 0 ? s.replace(/\.?0+$/, '') : s;
}

function _fmpRowName(c) {
  if (c.ingredientId) {
    const ing = db.ingredients.find(i => i.id === c.ingredientId);
    return esc(ing ? ing.name : flMsg('ui.pt.deleted_ingredient', null, "(deleted ingredient)"));
  }
  if (c.formulationId) {
    const sub = db.formulations.find(g => g.id === c.formulationId);
    return '<span class="fl-tri fl-tri-down"></span> ' + esc(sub ? (sub.name || sub.uid || '—') : flMsg('ui.fprint.deleted_subformula', null, "(deleted sub-formula)"));
  }
  return '—';
}

// Under a weigh-out amount grossed up for the ingredient's purity: why it is more than the recipe's share.
function _fmpPurityNote(purity) {
  return purity != null ? `<div class="muted" style="font-size:9px">${flMsg('ui.fprint.purity_note', { p0: +purity }, "at {{p0}} % purity")}</div>` : '';
}

// Build the composition table for the sheet.
function _fmpCompositionHtml(f, opts) {
  const hasBatch = opts.batchAmount != null && opts.batchUnit &&
                   (typeof scaleToWeighout === 'function');
  const scaled = hasBatch ? scaleToWeighout(f, opts.batchAmount, opts.batchUnit) : null;

  // ---- Expanded (flattened) view ----
  if (opts.expandSub && typeof _flattenComposition === 'function') {
    const flat = _flattenComposition(f);
    if (!flat.rows.length) return '<p class="muted">' + flMsg('ui.fprint.no_expand', null, "No ingredients to expand.") + '</p>';
    // Aggregate duplicate leaf ingredients (same ingredient reached via
    // different sub-formulas) by summing weight fractions.
    const agg = new Map();
    flat.rows.forEach(r => {
      const cur = agg.get(r.ingredientId) || 0;
      agg.set(r.ingredientId, cur + (r._weight || 0));
    });
    const massUnit = (scaled && scaled.dim === 'mass') ? opts.batchUnit : null;
    const colSpanNote = massUnit
      ? `<th>${flMsg('ui.fprint.weigh_out_unit', { p0: esc(opts.batchUnit) }, "Weigh out ({{p0}})")}</th>`
      : (hasBatch ? `<th>${flMsg('ui.fprint.weigh_out_col', null, "Weigh out")}</th>` : '');
    // What the top level's q.s. row gives up to the others' purity (24 Dec): that ingredient's line, less the difference.
    const qsRow = massUnit && scaled.weigh ? [...scaled.weigh.values()].find(r => r.qs && r.comp.ingredientId) : null;
    const nominal = qsRow ? scaleCompositionToBatch(f, opts.batchAmount, opts.batchUnit) : null;
    const qsGive = qsRow ? qsRow.amount - nominal.byRow.get(qsRow.comp) : 0;
    const rows = [...agg.entries()].sort((a, b) => b[1] - a[1]).map(([ingId, w]) => {
      const ing = db.ingredients.find(i => i.id === ingId);
      const name = esc(ing ? ing.name : flMsg('ui.pt.deleted_ingredient', null, "(deleted ingredient)"));
      const pct = _fmpNum(w * 100);
      let weigh = '';
      if (hasBatch) {
        const isQs = qsRow && qsRow.comp.ingredientId === ingId;
        const pc = isQs ? { amount: w * opts.batchAmount + qsGive, purity: null } : correctAmountForPurity({ ingredientId: ingId }, w * opts.batchAmount, null);
        const val = massUnit ? _fmpNum(pc.amount) + _fmpPurityNote(pc.purity) : '—';
        weigh = `<td class="num">${val}</td>`;
      }
      const sign = opts.signoff ? `<td class="signoff"></td><td class="tick"></td>` : '';
      return `<tr><td>${name}</td><td class="num">${pct}</td>${weigh}${sign}</tr>`;
    }).join('');
    const signHead = opts.signoff ? '<th>' + flMsg('ui.cost.col_actual', null, "Actual") + '</th><th>✓</th>' : '';
    const note = (hasBatch && !massUnit)
      ? `<p class="muted">${flMsg('ui.fprint.expand_needs_mass', null, "Scaled weigh-out for the expanded list requires a mass batch unit (g, kg, …).")}</p>` : '';
    const unresolvedNote = flat.unresolved?.length
      ? `<p class="muted">${flMsg('ui.fprint.unresolved_refs', { p0: flat.unresolved.length }, "⚠ {{p0}} nested reference(s) could not be resolved (deleted sub-formula, cycle, or depth limit).")}</p>` : '';
    return `<table class="grid"><thead><tr><th>${flMsg('ui.col.ingredient', null, "Ingredient")}</th><th>wt %</th>${colSpanNote}${signHead}</tr></thead><tbody>${rows}</tbody></table>${note}${unresolvedNote}`;
  }

  // ---- Standard (as-defined) view ----
  const comp = f.composition || [];
  if (!comp.length) return '<p class="muted">' + flMsg('ui.fprint.no_comp_rows', null, "No composition rows.") + '</p>';
  const showRange = !!opts.ranges;
  const heads = ['#', flMsg('ui.fprint.comp_head', null, "Ingredient / Sub-formula"), flMsg('ui.col.role', null, "Role"), flMsg('ui.col.amount', null, "Amount")];
  if (showRange) heads.push(flMsg('ui.fprint.allowable_range', null, "Allowable range"));
  if (hasBatch)  heads.push(flMsg('ui.fprint.weigh_out_unit', { p0: esc(opts.batchUnit) }, "Weigh out ({{p0}})"));
  if (opts.signoff) heads.push(flMsg('ui.cost.col_actual', null, "Actual"), '✓');
  heads.push(flMsg('ui.col.notes', null, "Notes"));

  let total = 0;
  const body = comp.map((c, i) => {
    const amt = parseFloat(c.amount);
    if (isFinite(amt)) total += amt;
    const rangeStr = (c.minAmount != null || c.maxAmount != null)
      ? `${c.minAmount ?? '…'} – ${c.maxAmount ?? '…'}` : '';
    let weighCell = '';
    if (hasBatch) {
      const sv = scaled?.byRow?.get(c);
      weighCell = `<td class="num">${sv != null ? _fmpNum(sv) + _fmpPurityNote(scaled.weigh && scaled.weigh.get(c)?.purity) : '—'}</td>`;
    }
    const cells = [
      `<td class="num">${i + 1}</td>`,
      `<td>${_fmpRowName(c)}</td>`,
      `<td>${esc(c.role || '')}</td>`,
      `<td class="num">${_fmpNum(amt)} ${esc(c.unit || '')}</td>`,
    ];
    if (showRange) cells.push(`<td class="num">${rangeStr}</td>`);
    if (hasBatch)  cells.push(weighCell);
    if (opts.signoff) cells.push('<td class="signoff"></td>', '<td class="tick"></td>');
    cells.push(`<td>${esc(c.notes || '')}</td>`);
    return `<tr>${cells.join('')}</tr>`;
  }).join('');

  // Total row
  const totalCells = ['<td></td>', '<td><strong>' + flMsg('ui.cost.col_total', null, "Total") + '</strong></td>', '<td></td>',
                      `<td class="num"><strong>${_fmpNum(total)}</strong></td>`];
  if (showRange) totalCells.push('<td></td>');
  if (hasBatch) {
    const sumScaled = (scaled && scaled.byRow)
      ? [...scaled.byRow.values()].reduce((s, v) => s + (v || 0), 0) : null;
    totalCells.push(`<td class="num"><strong>${sumScaled != null ? _fmpNum(sumScaled) : ''}</strong></td>`);
  }
  if (opts.signoff) totalCells.push('<td></td>', '<td></td>');
  totalCells.push('<td></td>');

  const note = (hasBatch && scaled?.anyNull)
    ? `<p class="muted">${flMsg('ui.fprint.scale_failed', null, "⚠ Some rows could not be scaled (missing density for a mixed wt%/vol% basis).")}</p>` : '';

  return `<table class="grid">
    <thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr>${totalCells.join('')}</tr></tfoot>
  </table>${note}`;
}

// Manufacturing procedure as a numbered table.
function _fmpProcedureHtml(f, opts) {
  const steps = f.steps || [];
  if (!steps.length) return '<p class="muted">' + flMsg('ui.fprint.no_steps', null, "No procedure steps recorded.") + '</p>';
  const body = steps.map((s, idx) => {
    const ingNames = (s.ingredientIds || [])
      .map(id => db.ingredients.find(x => x.id === id))
      .filter(Boolean).map(ing => esc(ing.name));
    const subNames = (s.subFormulaIds || [])
      .map(id => db.formulations.find(g => g.id === id))
      .filter(Boolean).map(sub => '<span class="fl-tri fl-tri-down"></span> ' + esc(sub.name || sub.uid || '—'));
    const refs = [...ingNames, ...subNames];
    const meta = [
      s.duration ? `⏱︎ ${flMsg('ui.fprint.step_duration', { p0: esc(String(s.duration)) }, "{{p0}} min")}` : '',
      (s.temperature || s.temperature === 0) ? `${esc(String(s.temperature))}°C` : '',
      s.equipment ? (typeof equipmentRefHtml === 'function' ? equipmentRefHtml(s.equipment, s.equipmentId) : `⚙︎ ${esc(s.equipment)}`) : '',
    ].filter(Boolean).join(' · ');
    const detail = [
      `<div class="step-desc">${esc(s.description || '')}</div>`,
      refs.length ? `<div class="muted">${flMsg('ui.fprint.step_ingredients', { p0: refs.join(', ') }, "Ingredients: {{p0}}")}</div>` : '',
      meta ? `<div class="muted">${meta}</div>` : '',
      s.notes ? `<div class="muted">${esc(s.notes)}</div>` : '',
    ].filter(Boolean).join('');
    const tick = opts.signoff ? '<td class="tick"></td>' : '';
    return `<tr><td class="num step-no">${idx + 1}</td><td>${detail}</td>${tick}</tr>`;
  }).join('');
  const head = '<th>#</th><th>' + flMsg('ui.fprint.step_col', null, "Step") + '</th>' + (opts.signoff ? '<th>✓</th>' : '');
  return `<table class="grid steps"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

// Capture a detail tab's already-rendered HTML for inclusion in the
// sheet. Strips interactive bits (onclick, action buttons, form inputs)
// that don't make sense on paper.
function _fmpCaptureTab(tabId) {
  const el = document.getElementById(tabId);
  if (!el) return '';
  return _fmpCleanNode(el.cloneNode(true));
}

// Clean an HTML string produced by a card-builder helper (for the
// card-based Batch / Sample detail pages, which have no capturable tab
// containers). Strips interactive controls and canvases.
function _fmpCleanHtml(htmlString) {
  if (!htmlString) return '';
  const tmp = document.createElement('div');
  tmp.innerHTML = htmlString;
  return _fmpCleanNode(tmp);
}

function _fmpCleanNode(root) {
  // Remove buttons, controls, and canvases (charts don't survive cloning).
  root.querySelectorAll('button, select, canvas, .btn, .card-kebab-wrap, .mobile-warn').forEach(n => n.remove());
  // Anything explicitly marked non-print — nav pivots ("Stability view",
  // "Latest test report") that are dead links on paper and drag in unsized
  // nav icons (the giant Test-Reports glyph in the sample COA).
  root.querySelectorAll('[data-noprint]').forEach(n => n.remove());
  // The TTLab icon FONT isn't loaded in the print window, so glyph spans
  // (fl-check / fl-cross / fl-ar-*) render blank — which is why pass/fail cells
  // came out empty. Swap the meaningful ones for text so they survive to paper.
  const glyph = (sel, txt) => root.querySelectorAll(sel).forEach(n => n.replaceWith(document.createTextNode(txt)));
  glyph('.fl-check', '✓');
  glyph('.fl-cross', '✗');
  glyph('.fl-ar-ne, .fl-ar-nw', '↑');
  glyph('.fl-ar-se, .fl-ar-sw', '↓');
  glyph('.fl-ar-e', '→');
  // Replace inputs/textareas with their current value as text.
  root.querySelectorAll('input, textarea').forEach(n => {
    const span = document.createElement('span');
    span.textContent = n.value || '';
    n.replaceWith(span);
  });
  // A link is dead on paper: its text stays, in the text color (30 Nov: parameter names printed as blue links).
  root.querySelectorAll('a').forEach(n => { const sp = document.createElement('span'); sp.innerHTML = n.innerHTML; n.replaceWith(sp); });
  // A column empty on every row is left out (the sample CoA's performance table printed an empty "N" column).
  root.querySelectorAll('table').forEach(tb => {
    const rows = [...tb.querySelectorAll('tbody tr')]; if (!rows.length) return;
    const head = tb.querySelector('thead tr'); const n = head ? head.children.length : 0;
    for (let c = n - 1; c >= 0; c--) {
      if (rows.every(r => { const td = r.children[c]; return td && !td.textContent.trim() && !td.querySelector('svg, img'); })) {
        head.children[c].remove(); rows.forEach(r => r.children[c].remove());
      }
    }
  });
  const html = root.innerHTML.replace(/\s+onclick="[^"]*"/g, '');
  return html.trim() || '<p class="muted">' + flMsg('ui.fprint.nothing_to_show', null, "Nothing to show.") + '</p>';
}

function _fmpSection(title, inner) {
  return `<section class="sheet-section"><h2>${esc(title)}</h2>${inner}</section>`;
}

function _openFormulaPrintWindow(formId, opts) {
  const f = getFormulation(formId);
  if (!f) return;

  const batchLabel = (opts.batchAmount != null && opts.batchUnit)
    ? `${_fmpNum(opts.batchAmount)} ${esc(opts.batchUnit)}` : null;

  const metaRows = [
    [flMsg('ui.col.id', null, "ID"), esc(f.uid || '—')],
    [flMsg('ui.col.version', null, "Version"), esc(f.version || '—')],
    [flMsg('ui.col.status', null, "Status"), esc(f.status || '—')],
    [flMsg('ui.col.type', null, "Type"), esc(f.type || '—')],
  ];
  if (batchLabel) metaRows.push([flMsg('ui.nl.cost.batch_size', null, "Batch size"), batchLabel]);

  const signoffHeader = opts.signoff ? `
    <table class="signoff-header">
      <tr>
        <td>${flMsg('ui.fprint.signoff_batch', null, "Batch / Lot #: ")}<span class="blank"></span></td>
        <td>${flMsg('ui.col.date', null, "Date")}: <span class="blank"></span></td>
      </tr>
      <tr>
        <td>${flMsg('ui.fprint.signoff_prepared', null, "Prepared by: ")}<span class="blank"></span></td>
        <td>${flMsg('ui.fprint.signoff_checked', null, "Checked by: ")}<span class="blank"></span></td>
      </tr>
    </table>` : '';

  const sections = [];
  sections.push(_fmpSection(
    flMsg('ui.rpt.sec_composition', null, "Composition") + (batchLabel ? flMsg('ui.fprint.scaled_to', { p0: batchLabel }, " — scaled to {{p0}}") : ''),
    _fmpCompositionHtml(f, opts)
  ));
  if (opts.sections.steps)   sections.push(_fmpSection(flMsg('ui.fprint.sec_procedure', null, "Manufacturing Procedure"), _fmpProcedureHtml(f, opts)));
  if (opts.sections.safety && typeof renderFormulaSafetyHtml === 'function')
    sections.push(_fmpSection(flMsg('ui.fprint.sec_safety', null, "Safety — constituent hazard summary"), _fmpCleanHtml(renderFormulaSafetyHtml(f))));
  if (opts.sections.params)  sections.push(_fmpSection(flMsg('ui.pt.title', null, "Theoretical Parameters"), _fmpCaptureTab('tab-params')));
  if (opts.sections.pricing && !(typeof flCostHidden === 'function' && flCostHidden())) sections.push(_fmpSection(flMsg('ui.fprint.sec_pricing', null, "Pricing / Cost"), _fmpCaptureTab('form-margin-panel')));
  if (opts.sections.props)   sections.push(_fmpSection(flMsg('ui.fprint.sec_properties', null, "Properties"), _fmpCaptureTab('tab-properties')));
  if ((opts.sections.ifra || opts.sections.fral) && typeof flFrPrintSectionsHtml === 'function')
    flFrPrintSectionsHtml(f, { ifra: opts.sections.ifra, allergens: opts.sections.fral }).forEach(sec => sections.push(_fmpSection(sec.title, sec.html)));

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
    <title>${esc(f.name || flMsg('ui.col.formula', null, "Formula"))} ${flMsg('ui.fprint.prep_sheet', null, "— Prep Sheet")}</title>
    <style>${_FMPRINT_CSS}${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}</style></head>
    <body>
      <header class="doc-header">
        <img class="doc-logo" src="${location.origin}/icns-svg/formlab-logos/logo-black.svg?v=51c613453d" alt="TTLab">
        <h1>${esc(f.name || flMsg('ui.col.formula', null, "Formula"))}</h1>
        <table class="meta">${metaRows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
        ${f.description ? `<p class="desc">${esc(f.description)}</p>` : ''}
      </header>
      ${signoffHeader}
      ${sections.join('')}
      <footer class="doc-footer">${flMsg('ui.fprint.footer_generated', { p0: esc(new Date().toLocaleString()) }, "Generated {{p0}} · TTLab")}</footer>
      <script>window.onload=function(){setTimeout(function(){window.print();},250)};<\/script>
    </body></html>`;

  const win = flOpenPrintWindow('width=1100,height=850');
  if (!win) { toast(flMsg('ui.bar.print_view_failed', null, "Couldn’t open the print view. Try again.")); return; }
  win.document.write(html);
  win.document.close();
  if (typeof flPreparePrintWindow === "function") flPreparePrintWindow(win);
}

const _FMPRINT_CSS = `
  :root{--bg:#fff;--surface:#fff;--primary:#2563eb;--primary-dark:#1d4ed8;--secondary:#64748b;--success:#16a34a;--warning:#d97706;--danger:#dc2626;--border:#cbd5e1;--text:#1e293b;--text-muted:#475569;--radius:8px;
    /* Paper is white in light and dark mode: secondary text, units, arrows and the footer at 4.5 : 1 or better (30 Nov, Pro
       session for Jun: #94a3b8 units and footer read 2.6 : 1; the card meta line on #f1f5f9 4.3 : 1; the drift box's amber
       icon 2.9 : 1). App cards printed here take these through their var(--dk-*, fallback). */
    --dk-faint:#64748b;--dk-dim:#64748b;--dk-muted:#475569;--dk-text-3:#475569;--dk-amber-fg:#92400e}
  *{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:var(--dk-text, #1e293b);padding:28px;font-size:12px;line-height:1.45}
  .doc-logo{float:right;width:34px;height:34px;margin:0 0 8px 14px}
  .doc-header h1{font-size:20px;font-weight:700;margin-bottom:8px}
  .doc-header .meta{border-collapse:collapse;margin-bottom:8px}
  .doc-header .meta th{text-align:left;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;font-size:9.5px;letter-spacing:.04em;padding:1px 14px 1px 0;white-space:nowrap}
  .doc-header .meta td{padding:1px 24px 1px 0;font-weight:600}
  .doc-header .meta tr{display:inline-flex;margin-right:8px}
  .doc-header .desc{color:var(--dk-text-3, #475569);margin-top:4px;max-width:60em}

  .signoff-header{width:100%;border-collapse:collapse;margin:14px 0 18px}
  .signoff-header td{border:1px solid var(--dk-line, #cbd5e1);padding:8px 10px;font-size:11px;color:var(--dk-text-2, #334155);width:50%}
  .signoff-header .blank{display:inline-block;border-bottom:1px solid #94a3b8;min-width:140px;height:14px;vertical-align:bottom;margin-left:6px}

  .sheet-section{margin-bottom:22px;page-break-inside:auto}
  .sheet-section h2{font-size:13px;font-weight:700;color:var(--dk-text, #0f172a);border-bottom:2px solid #334155;padding-bottom:3px;margin-bottom:8px}

  table.grid{width:100%;border-collapse:collapse;font-size:11px}
  table.grid th{background:#334155;color:#fff;text-align:left;padding:5px 7px;font-size:10px;font-weight:600;border:1px solid #334155}
  table.grid td{padding:4px 7px;border:1px solid var(--dk-line, #cbd5e1);vertical-align:top}
  table.grid tbody tr:nth-child(even){background:var(--dk-subtle, #f8fafc)}
  table.grid tfoot td{background:var(--dk-band, #eef2f7);border-top:2px solid #334155}
  table.grid .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
  table.grid .signoff{min-width:70px;background:var(--dk-surface, #fff)}
  table.grid .tick{width:28px;text-align:center;background:var(--dk-surface, #fff)}
  table.grid.steps .step-no{width:28px;text-align:center;font-weight:700}
  table.grid.steps .step-desc{font-weight:600;margin-bottom:2px}
  tr{page-break-inside:avoid}

  .muted{color:var(--dk-muted, #64748b);font-size:10.5px;margin-top:5px}
  .fr-st{margin:4px 0 6px;font-size:12px}.fr-st-over,.fr-st-incomplete{color:var(--dk-red-fg, #b91c1c)}.sheet-section table.grid+.muted{margin-bottom:6px}

  /* Captured detail-tab content (params / pricing / properties) */
  .sheet-section .card{border:1px solid var(--dk-line, #cbd5e1);border-radius:6px;margin-bottom:10px;overflow:hidden}
  .sheet-section .card-header{background:var(--dk-raised, #f1f5f9);padding:6px 10px;font-weight:600;border-bottom:1px solid var(--dk-line-soft, #e2e8f0)}
  .sheet-section .card-header h2{border:0;font-size:12px;margin:0;padding:0}
  .sheet-section .card-body{padding:10px}
  .sheet-section table{width:100%;border-collapse:collapse;font-size:11px}
  .sheet-section table th,.sheet-section table td{border:1px solid var(--dk-line-soft, #e2e8f0);padding:4px 7px;text-align:left}
  .sheet-section .detail-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .sheet-section .detail-field .label{font-size:9.5px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.04em}
  .sheet-section .detail-field .value{font-weight:600}
  .badge{display:inline-block;padding:1px 6px;border-radius:9999px;font-size:9.5px;font-weight:500;background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569)}
  .badge-blue{background:var(--dk-blue-bg2, #dbeafe);color:var(--dk-blue-fg, #1d4ed8)}.badge-green{background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #15803d)}
  .badge-gray{background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569)}.badge-purple{background:var(--dk-violet-bg2, #ede9fe);color:var(--dk-violet-fg, #6d28d9)}
  .badge-red{background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #b91c1c)}.badge-amber{background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #b45309)}

  /* GHS hazard/precaution code pills (safety summary section) */
  .sheet-section .ghs-code-pill{display:inline-block;padding:1px 7px;border-radius:9999px;font-size:9.5px;font-weight:600;border:1px solid;background:var(--dk-surface, #fff);font-family:ui-monospace,Menlo,monospace}

  /* Inline icon glyphs in captured content — without the app's sizing
     classes these PNGs (e.g. the bar-graph glyph) render at native size. */
  .emoji-icon{width:14px;height:14px;vertical-align:-3px;object-fit:contain;display:inline-block}
  .emoji-icon-sm{width:12px;height:12px;vertical-align:-2px;object-fit:contain;display:inline-block}
  .emoji-icon-lg{width:18px;height:18px;vertical-align:-4px;object-fit:contain;display:inline-block}
  /* Nav/action SVG icons have no intrinsic print size — cap them so a stray one
     (e.g. a pivot-link glyph) can't balloon to full page width. */
  .svg-icon,.dl-icon,.print-icon,.th-sort-icon{width:14px;height:14px;vertical-align:-2px;object-fit:contain;display:inline-block}

  /* Ingredient spec-sheet extras */
  .sheet-section .stat-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
  .sheet-section .stat-card{border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:6px;padding:8px 10px}
  .sheet-section .stat-card .label{font-size:9.5px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.04em}
  .sheet-section .stat-card .value{font-size:16px;font-weight:700}
  .sheet-section .ghs-pictogram{display:inline-flex;flex-direction:column;align-items:center;margin:0 6px 6px 0;vertical-align:top}
  .sheet-section .ghs-pictogram svg{display:block}
  .sheet-section section{margin-bottom:10px}
  .sheet-section h3,.sheet-section h4{font-size:11.5px;margin:8px 0 4px}

  .doc-footer{margin-top:24px;padding-top:8px;border-top:1px solid var(--dk-line-soft, #e2e8f0);color:var(--dk-faint, #94a3b8);font-size:9.5px}
  @media print{body{padding:0}@page{margin:14mm}.sheet-section h2{}}`;
