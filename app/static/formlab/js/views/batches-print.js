var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// BATCH RECORD — Print / PDF at the batch detail level. A bench
// batch record: identity, the as-prepared (actual) composition, the
// manufacturing procedure, and optional theoretical params / cost /
// lineage, with operator sign-off.
//
// Reuses the print engine from formulations-print.js (_FMPRINT_CSS,
// _fmpSection, _fmpProcedureHtml, _fmpNum, _fmpCleanHtml) and the
// batch card-builders from batches.js. Those are globals at call time.
//
// Launched from renderBatchDetail's topbar "⎙ Print" button.
// ============================================================

function openBatchPrintConfig(batchId) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', 'a batch record', { records: (db.batches || []).filter(x => x && x.id === batchId), format: 'print' })) return;   // what members can take out (0114); EX1
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : db.batches.find(x => x.id === batchId);
  if (!b) return;
  const f = (typeof flBatchFormula === 'function' ? flBatchFormula(b) : db.formulations.find(x => x.id === b.formulationId));
  const hasSteps = (f?.steps || []).length > 0;

  const _ckLbl = 'display:flex;gap:8px;align-items:center;text-transform:none;letter-spacing:normal;font-weight:400;color:var(--text);font-size:13px;cursor:pointer';
  const _ck    = 'width:16px;height:16px;flex:0 0 auto;margin:0';

  showModal('<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ' + flMsg('ui.bprint.modal_title', null, "Print Batch Record"), `
    <div class="form-group span-2">
      <label>${flMsg('ui.fprint.sections_label', null, "Sections to include")}</label>
      <div style="display:flex;flex-direction:column;gap:7px;margin-top:2px">
        <label style="${_ckLbl};color:var(--text-muted)"><input type="checkbox" style="${_ck}" checked disabled> ${flMsg('ui.bprint.sec_composition', null, "Composition (as-prepared)")} <em style="font-style:normal;font-size:11px">${flMsg('ui.fprint.always_included', null, "(always included)")}</em></label>
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="bp-steps" ${hasSteps ? 'checked' : ''}> ${flMsg('ui.fprint.opt_procedure', null, "Manufacturing procedure")}</label>
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="bp-params"> ${flMsg('ui.audit.field.theoretical_parameters', null, "Theoretical parameters")}</label>
        ${(typeof flCostHidden === 'function' && flCostHidden()) ? '' : `<label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="bp-cost"> ${flMsg('ui.col.cost', null, "Cost")}</label>`}
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="bp-lineage"> ${flMsg('ui.col.lineage', null, "Lineage")}</label>
      </div>
    </div>
    <div class="form-group span-2">
      <label>${flMsg('ui.fprint.worksheet_options', null, "Worksheet options")}</label>
      <div style="display:flex;flex-direction:column;gap:7px;margin-top:2px">
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="bp-signoff" checked> ${flMsg('ui.fprint.opt_signoff', null, "Operator sign-off (Actual / ✓ columns + prepared-by header)")}</label>
      </div>
    </div>
  `, () => {
    _openBatchPrintWindow(batchId, {
      sections: {
        steps:   !!document.getElementById('bp-steps')?.checked,
        params:  !!document.getElementById('bp-params')?.checked,
        cost:    !!document.getElementById('bp-cost')?.checked,
        lineage: !!document.getElementById('bp-lineage')?.checked,
      },
      signoff: !!document.getElementById('bp-signoff')?.checked,
    });
  });   // a short list of checkboxes: the standard width (Jun, 5 Dec: "Print Batch Record view should be narrower")

  requestAnimationFrame(() => {
    const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (btn) btn.innerHTML = '<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ' + flMsg('ui.fprint.btn_open_view', null, "Open print view");
  });
}

function _bpRowName(c) {
  if (c.ingredientId) {
    const ing = db.ingredients.find(i => i.id === c.ingredientId);
    return esc(ing ? ing.name : flMsg('ui.sup.deleted_ingredient', null, "(deleted ingredient)"));
  }
  if (c.formulationId) {
    const sub = db.formulations.find(g => g.id === c.formulationId);
    return '<span class="fl-tri fl-tri-down"></span> ' + esc(sub ? (sub.name || sub.uid || '—') : flMsg('ui.fprint.deleted_subformula', null, "(deleted sub-formula)"));
  }
  return '—';
}

// As-prepared composition table. If the batch has a logged
// actualComposition, print those amounts. Otherwise fall back to the
// target formula scaled to the batch's target quantity.
function _bpCompositionHtml(b, f, opts) {
  const actual = Array.isArray(b.actualComposition) && b.actualComposition.length ? b.actualComposition : null;
  // Planned weigh-out amounts (scaled formula), keyed for pairing with actuals.
  // The batch page's own plan: purity, the lot's assay, and the q.s. row (24 Dec; the sheet printed the pure amounts).
  const plan = f ? _batchPlannedWeighout(b) : null;
  const scaled = plan && plan.available ? { unit: plan.unit, byRow: new Map(plan.rows.map(r => [r.comp, r])) } : null;
  const plannedMap = new Map();
  if (scaled) plan.rows.forEach(r => { if (r.key) plannedMap.set(r.key, r); });
  const pNote = r => _fmpPurityNote(r && r.purity);
  const sgn = n => (n == null || !isFinite(n)) ? '' : (n > 0 ? '+' : '') + _fmpNum(n);

  // RECORD MODE — as-prepared logged: Planned | Actual | Δ.
  if (actual) {
    const heads = ['#', flMsg('ui.fprint.comp_head', null, "Ingredient / Sub-formula"), flMsg('ui.cost.col_planned', null, "Planned"), flMsg('ui.cost.col_actual', null, "Actual"), 'Δ', flMsg('ui.col.unit', null, "Unit")];
    if (opts.signoff) heads.push('✓');
    heads.push(flMsg('ui.col.notes', null, "Notes"));
    let pTot = 0, aTot = 0;
    const body = actual.map((c, i) => {
      const key = c.formulationId ? ('f:' + c.formulationId) : (c.ingredientId ? ('i:' + c.ingredientId) : '');
      const planRow = plannedMap.get(key) || null, planAmt = planRow ? planRow.amount : null;
      const actAmt = parseFloat(c.amount);
      const unit = c.unit || (scaled ? scaled.unit : '');
      const delta = (planAmt != null && isFinite(planAmt) && isFinite(actAmt) && scaled && unit === scaled.unit) ? (Math.abs(actAmt - planAmt) <= 2e-4 * planAmt ? 0 : actAmt - planAmt) : null;   // a copied amount's rounding is no difference
      if (planAmt != null && isFinite(planAmt)) pTot += planAmt;
      if (isFinite(actAmt)) aTot += actAmt;
      const cells = [
        `<td class="num">${i + 1}</td>`,
        `<td>${_bpRowName(c)}</td>`,
        `<td class="num">${planAmt != null && isFinite(planAmt) ? _fmpNum(planAmt) + pNote(planRow) : '—'}</td>`,
        `<td class="num">${isFinite(actAmt) ? _fmpNum(actAmt) : '—'}</td>`,
        `<td class="num">${delta != null ? sgn(delta) : '—'}</td>`,
        `<td>${esc(unit)}</td>`,
      ];
      if (opts.signoff) cells.push('<td class="tick"></td>');
      cells.push(`<td>${esc(c.notes || '')}</td>`);
      return `<tr>${cells.join('')}</tr>`;
    }).join('');
    const totalCells = ['<td></td>', '<td><strong>' + flMsg('ui.cost.col_total', null, "Total") + '</strong></td>',
      `<td class="num"><strong>${scaled ? _fmpNum(pTot) : '—'}</strong></td>`,
      `<td class="num"><strong>${_fmpNum(aTot)}</strong></td>`,
      `<td class="num">${scaled ? sgn(Math.abs(aTot - pTot) <= 2e-4 * pTot ? 0 : aTot - pTot) : ''}</td>`, '<td></td>'];
    if (opts.signoff) totalCells.push('<td></td>');
    totalCells.push('<td></td>');
    return `<table class="grid">
      <thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr>${totalCells.join('')}</tr></tfoot>
    </table>`;
  }

  // WORKSHEET MODE — no actuals logged: planned amounts + blank Actual / ✓
  // columns for the technician to fill at the bench.
  const heads = ['#', flMsg('ui.fprint.comp_head', null, "Ingredient / Sub-formula"), flMsg('ui.cost.col_planned', null, "Planned"), flMsg('ui.col.unit', null, "Unit")];
  if (opts.signoff) heads.push(flMsg('ui.cost.col_actual', null, "Actual"), '✓');
  heads.push(flMsg('ui.col.notes', null, "Notes"));
  let rowsSrc, fallbackNote = '';
  if (scaled) {
    rowsSrc = plan.formula.composition;
    fallbackNote = `<p class="muted">${flMsg('ui.bprint.fallback_scaled', { p0: _fmpNum(b.targetQuantity), p1: esc(b.unit) }, "No as-prepared composition logged — showing the target formula scaled to {{p0}} {{p1}}. Fill the Actual column at the bench.")}</p>`;
  } else if (f && f.composition?.length) {
    rowsSrc = f.composition;
    fallbackNote = `<p class="muted">${flMsg('ui.bprint.fallback_target', null, "No as-prepared composition logged — showing the target formula (set a batch quantity in a mass/volume unit to scale to weigh-out amounts).")}</p>`;
  } else {
    return '<p class="muted">' + flMsg('ui.bprint.no_composition', null, "No composition available.") + '</p>';
  }
  let total = 0;
  const body = rowsSrc.map((c, i) => {
    const pRow = scaled ? scaled.byRow.get(c) : null, amt = scaled ? (pRow ? pRow.amount : null) : parseFloat(c.amount);
    const unit = scaled ? scaled.unit : (c.unit || '');
    if (isFinite(amt)) total += amt;
    const cells = [
      `<td class="num">${i + 1}</td>`,
      `<td>${_bpRowName(c)}</td>`,
      `<td class="num">${amt != null && isFinite(amt) ? _fmpNum(amt) + pNote(pRow) : '—'}</td>`,
      `<td>${esc(unit)}</td>`,
    ];
    if (opts.signoff) cells.push('<td class="signoff"></td>', '<td class="tick"></td>');
    cells.push(`<td>${esc(c.notes || '')}</td>`);
    return `<tr>${cells.join('')}</tr>`;
  }).join('');
  const totalCells = ['<td></td>', '<td><strong>' + flMsg('ui.cost.col_total', null, "Total") + '</strong></td>', `<td class="num"><strong>${_fmpNum(total)}</strong></td>`, '<td></td>'];
  if (opts.signoff) totalCells.push('<td></td>', '<td></td>');
  totalCells.push('<td></td>');
  return `<table class="grid">
    <thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr>${totalCells.join('')}</tr></tfoot>
  </table>${fallbackNote}`;
}

function _openBatchPrintWindow(batchId, opts) {
  const b = db.batches.find(x => x.id === batchId);
  if (!b) return;
  const f = (typeof flBatchFormula === 'function' ? flBatchFormula(b) : db.formulations.find(x => x.id === b.formulationId));

  const metaRows = [
    [flMsg('ui.col.batch', null, "Batch"), esc(b.uid || '—')],
    [flMsg('ui.col.formula', null, "Formula"), esc(f ? (f.name || f.uid || '—') : '—')],
    [flMsg('ui.col.status', null, "Status"), esc(b.status || '—')],
    [flMsg('ui.bprint.target_qty', null, "Target qty"), b.targetQuantity != null ? `${_fmpNum(b.targetQuantity)} ${esc(b.unit || '')}` : '—'],
    [flMsg('ui.tour.core.batch_yield.title', null, "Actual yield"), (b.actualYield != null && b.actualYield !== '') ? `${_fmpNum(b.actualYield)} ${esc(b.unit || '')}${(b.targetQuantity != null && parseFloat(b.targetQuantity) > 0) ? flMsg('ui.bprint.pct_of_target', { p0: (parseFloat(b.actualYield) / parseFloat(b.targetQuantity) * 100).toFixed(0) }, " ({{p0}}% of target)") : ''}` : '—'],
    ...(function () {
      const av = (typeof _batchActualVolume === 'function') ? _batchActualVolume(b) : null;
      if (!av) return [];
      const volStr = (typeof _fmtBatchVol === 'function') ? _fmtBatchVol(av.liters) : `${av.liters.toFixed(3)} L`;
      const temp = (b.densityTemp != null && String(b.densityTemp).trim() !== '') ? ` @ ${esc(String(b.densityTemp))} °C` : '';
      let src;
      if (av.source === 'measured') {
        // Mirror the detail grid's QC: implied density (mass ÷ volume) vs entered.
        const m = (typeof _batchActualMassKg === 'function') ? _batchActualMassKg(b) : null;
        const impliedD = (m && av.liters > 0) ? m.kg / av.liters : null;
        const d = parseFloat(b.measuredDensity);
        if (isFinite(d) && d > 0 && impliedD != null) {
          src = Math.abs(impliedD - d) / d > 0.02 ? flMsg('ui.bprint.density_implied_vs_entered', { p0: +impliedD.toFixed(3), p1: +d }, "measured · implied {{p0}} vs entered {{p1}} g/mL") : flMsg('ui.bprint.density_measured_ok', { p0: +d }, "measured · density {{p0}} g/mL ✓");
        } else if (impliedD != null) {
          src = flMsg('ui.bprint.density_measured', { p0: +impliedD.toFixed(3) }, "measured · density {{p0}} g/mL");
        } else src = flMsg('ui.cost.density_src_measured', null, "measured");
      } else {
        src = `${esc(String(av.mass.amount))} ${esc(av.mass.unit)} ÷ ${+av.density} g/mL`;
      }
      return [[flMsg('ui.bprint.actual_volume', null, "Actual volume"), `${volStr}${temp} (${src})`]];
    })(),
    ...(function () {
      // Standalone finished-product density (mirrors the detail grid's Density
      // field): entered measured density, else the value implied by a measured
      // volume (actual mass ÷ volume).
      const ad = (typeof _batchActualDensity === 'function') ? _batchActualDensity(b) : null;
      if (!ad) return [];
      const temp = (b.densityTemp != null && String(b.densityTemp).trim() !== '') ? ` @ ${esc(String(b.densityTemp))} °C` : '';
      const note = ad.source === 'measured' ? '' : flMsg('ui.bprint.from_measured_volume', null, " (from measured volume)");
      return [[flMsg('ui.col.density', null, "Density"), `${+ad.value.toFixed(4)} g/mL${temp}${note}`]];
    })(),
    [flMsg('ui.col.prepared', null, "Prepared"), esc(_fmtDateTime(b.preparedDate, b.preparedTime)) + (b.tzOffset ? ' (' + esc(b.tzOffset) + ')' : '')],
    [flMsg('ui.bprint.prepared_by', null, "Prepared by"), esc(b.preparedBy || '—')],
    [flMsg('ui.col.equipment', null, "Equipment"), (function(){
      const list = (Array.isArray(b.equipmentUsedList) && b.equipmentUsedList.length)
        ? b.equipmentUsedList.filter(e => e && e.name)
        : (b.equipmentUsed ? [{ name: b.equipmentUsed, equipmentId: b.equipmentUsedId }] : []);
      if (!list.length) return '—';
      return list.map(e => (typeof equipmentRefHtml === 'function') ? equipmentRefHtml(e.name, e.equipmentId, { withGlyph: false }) : esc(e.name)).join(', ');
    })()],
  ];

  const signoffHeader = opts.signoff ? `
    <table class="signoff-header">
      <tr><td>${flMsg('ui.fprint.signoff_batch', null, "Batch / Lot #: ")}<span class="blank"></span></td><td>${flMsg('ui.col.date', null, "Date")}: <span class="blank"></span></td></tr>
      <tr><td>${flMsg('ui.fprint.signoff_prepared', null, "Prepared by: ")}<span class="blank"></span></td><td>${flMsg('ui.fprint.signoff_checked', null, "Checked by: ")}<span class="blank"></span></td></tr>
    </table>` : '';

  const sections = [];
  sections.push(_fmpSection(flMsg('ui.bprint.sec_composition', null, "Composition (as-prepared)"), _bpCompositionHtml(b, f, opts)));
  if (opts.sections.steps && f)   sections.push(_fmpSection(flMsg('ui.fprint.sec_procedure', null, "Manufacturing Procedure"), _fmpProcedureHtml(f, opts)));
  if (opts.sections.params && typeof renderTheoreticalParamsHtml === 'function')
    sections.push(_fmpSection(flMsg('ui.pt.title', null, "Theoretical Parameters"), _fmpCleanHtml(renderTheoreticalParamsHtml('batch', b))));
  if (opts.sections.cost && typeof _batchCostCardHtml === 'function' && !(typeof flCostHidden === 'function' && flCostHidden()))   // 0267
    sections.push(_fmpSection(flMsg('ui.col.cost', null, "Cost"), _fmpCleanHtml(_batchCostCardHtml(b))));
  if (opts.sections.lineage && typeof _batchLineageCardHtml === 'function')
    sections.push(_fmpSection(flMsg('ui.col.lineage', null, "Lineage"), _fmpCleanHtml(_batchLineageCardHtml(b))));

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
    <title>${esc(b.uid || flMsg('ui.col.batch', null, "Batch"))} ${flMsg('ui.bprint.title_suffix', null, "— Batch Record")}</title>
    <style>${_FMPRINT_CSS}${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}</style></head>
    <body>
      <header class="doc-header">
        <img class="doc-logo" src="${location.origin}/icns-svg/formlab-logos/logo-black.svg?v=51c613453d" alt="TTLab">
        <h1>${esc(b.uid || flMsg('ui.col.batch', null, "Batch"))} ${flMsg('ui.bprint.title_suffix', null, "— Batch Record")}</h1>
        <table class="meta">${metaRows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
        ${b.description ? `<p class="desc">${esc(b.description)}</p>` : ''}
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
