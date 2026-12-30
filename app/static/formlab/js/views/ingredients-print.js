var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// INGREDIENT SPEC SHEET — Print / PDF at the ingredient detail
// level. A static raw-material data sheet (identity + properties,
// safety summary, cost) with an optional "Where used" report.
//
// Reuses the print-window engine + CSS from formulations-print.js
// (_FMPRINT_CSS, _fmpSection, _fmpCaptureTab, _fmpNum). Those are
// globals by the time these functions are invoked, so file load
// order does not matter for runtime calls.
//
// Launched from renderIngredientDetail's topbar "⎙ Print" button.
// ============================================================

function openIngredientPrintConfig(ingId) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', flMsg('ui.iprint.export_what', null, "an ingredient spec sheet"))) return;   // what members can take out (0114)
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!ing) return;

  // Inline overrides (global stylesheet stretches inputs + uppercases labels).
  const _ckLbl = 'display:flex;gap:8px;align-items:center;text-transform:none;letter-spacing:normal;font-weight:400;color:var(--text);font-size:13px;cursor:pointer';
  const _ck    = 'width:16px;height:16px;flex:0 0 auto;margin:0';

  showModal('<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ' + flMsg('ui.iprint.modal_title', null, "Print Ingredient Spec Sheet"), `
    <div class="form-group span-2">
      <label>${flMsg('ui.iprint.sections_label', null, "Sections to include")}</label>
      <div style="display:flex;flex-direction:column;gap:7px;margin-top:2px">
        <label style="${_ckLbl};color:var(--text-muted)"><input type="checkbox" style="${_ck}" checked disabled> ${flMsg('ui.iprint.identity_always', null, "Identity &amp; properties")} <em style="font-style:normal;font-size:11px">${flMsg('ui.iprint.always_included', null, "(always included)")}</em></label>
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="ingp-safety" checked> ${flMsg('ui.iprint.safety_opt', null, "Safety summary (GHS, hazard &amp; precaution statements)")}</label>
        ${(typeof flCostHidden === 'function' && flCostHidden()) ? '' : `<label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="ingp-cost" checked> ${flMsg('ui.col.cost', null, "Cost")}</label>`}
        <label style="${_ckLbl}"><input type="checkbox" style="${_ck}" id="ingp-usage" checked> ${flMsg('ui.iprint.where_used', null, "Where used")}</label>
      </div>
    </div>
  `, () => {
    _openIngredientPrintWindow(ingId, {
      safety: !!document.getElementById('ingp-safety')?.checked,
      cost:   !!document.getElementById('ingp-cost')?.checked,
      usage:  !!document.getElementById('ingp-usage')?.checked,
    });
  });   // a short list of checkboxes: the standard width (30 Nov: "Ingredient print modal is too wide")

  requestAnimationFrame(() => {
    const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (btn) btn.innerHTML = '<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ' + flMsg('ui.iprint.open_print_view', null, "Open print view");
  });
}

// The sheet is built from the record, not captured from the screen (30 Nov, "check the Ingredient report layout too"):
// the screen's cards printed "Class & details: Small molecule (default)", "SAFETY DATA SHEETS (MAX 5)", "As entered —
// pick a currency or unit to convert", "INCHIKEY Not yet computed" and a dash for every empty field.
function _ingpFacts(rows) {
  const kept = rows.filter(r => r[1] != null && String(r[1]).trim() !== '' && r[1] !== '—');
  return kept.length ? `<dl class="ingp-facts">${kept.map(r => `<div><dt>${esc(r[0])}</dt><dd${r[2] ? ' class="mono" translate="no"' : ''}>${esc(String(r[1]))}</dd></div>`).join('')}</dl>` : '';
}
function _ingpNum(v, unit) { const n = parseFloat(v); return isFinite(n) ? `${_fmpNum(n)}${unit ? ' ' + unit : ''}` : ''; }

function _ingpIdentityHtml(ing) {
  const cf = (ing.customFields || []).filter(c => c && c.name && c.value != null && String(c.value) !== '');
  const facts = _ingpFacts([   // ID, CAS and supplier are in the sheet's header
    [flMsg('ui.audit.field.chemical_name', null, "Chemical name"), ing.chemicalName && ing.chemicalName !== ing.name ? ing.chemicalName : ''],
    [flMsg('ui.col.catalog', null, "Catalog #"), ing.catalog, true],
    [flMsg('ui.col.function', null, "Function"), Array.isArray(ing.function) ? ing.function.join(', ') : ing.function],
    [flMsg('ui.col.grade', null, "Grade"), ing.grade],
    [flMsg('ui.iprint.fld_physical_state', null, "Physical state"), ing.physicalState],
    [flMsg('ui.col.purity', null, "Purity"), _ingpNum(ing.purity, flMsg('ui.iprint.unit_pct_active', null, "% active"))],
    [flMsg('ui.ingf.molecular_weight_short', null, "Molecular weight"), _ingpNum(ing.mw, 'g/mol')],
    [flMsg('ui.col.density', null, "Density"), _ingpNum(ing.density, ing.densityUnit || 'g/mL')],
    [flMsg('ui.iprint.fld_tg', null, "Glass transition (Tg)"), _ingpNum(ing.tg, '°C')],
    [flMsg('ui.col.storage', null, "Storage"), ing.storage],
    ...cf.map(c => [String(c.name).replace(/^\w/, x => x.toUpperCase()), `${c.value}${c.unit ? ' ' + c.unit : ''}`]),
    ['SMILES', ing.smiles, true],
    ['InChIKey', ing.inchiKey, true],
  ]);
  const img = ing.structureImg ? `<img class="ingp-struct" src="${esc(ing.structureImg)}" alt="${flMsg('ui.col.structure', null, "Structure")}">` : '';
  return `<div class="ingp-id">${facts || '<p class="muted">' + flMsg('ui.iprint.no_properties', null, "No properties recorded.") + '</p>'}${img}</div>${ing.notes ? `<p class="ingp-notes">${esc(ing.notes)}</p>` : ''}`;
}

function _ingpSafetyHtml(ing) {
  const sf = ing.safety || {};
  const pics = (sf.pictograms || []).filter(k => typeof GHS_PICTOGRAMS !== 'undefined' && GHS_PICTOGRAMS[k]);
  const hz = sf.hazardStatements || [], pc = sf.precautionaryStatements || [];
  const hText = c => (sf.hazardDescriptions || {})[c] || (typeof GHS_HAZARD_DESCRIPTIONS !== 'undefined' && GHS_HAZARD_DESCRIPTIONS[c]) || '';
  const pText = c => (sf.precautionaryDescriptions || {})[c] || (typeof GHS_PRECAUTIONARY_DESCRIPTIONS !== 'undefined' && GHS_PRECAUTIONARY_DESCRIPTIONS[c]) || '';
  const list = (codes, txt) => `<table class="grid ingp-codes"><tbody>${codes.map(c => `<tr><td class="mono" translate="no">${esc(c)}</td><td>${esc(txt(c))}</td></tr>`).join('')}</tbody></table>`;
  const sds = (ing.documents || []).filter(d => d && d.docType === 'SDS' && !d._trashed);
  const out = [];
  if (pics.length) out.push(`<div class="ingp-pics">${pics.map(k => `<figure>${typeof ghsPictogramSvg === 'function' ? ghsPictogramSvg(k, 44) : ''}<figcaption>${esc(GHS_PICTOGRAMS[k].label)}</figcaption></figure>`).join('')}</div>`);
  if (hz.length) out.push(`<h3>${flMsg('ui.iprint.hazard_statements', null, "Hazard statements")}</h3>${list(hz, hText)}`);
  if (pc.length) out.push(`<h3>${flMsg('ui.iprint.precautionary_statements', null, "Precautionary statements")}</h3>${list(pc, pText)}`);
  if (!out.length) out.push('<p class="muted">' + flMsg('ui.iprint.no_ghs', null, "No GHS hazard classification on file.") + '</p>');
  out.push(`<p class="ingp-sds">${flMsg('ui.iprint.sds_line', { p0: sds.length ? esc(sds.map(d => d.name || d.fileName || 'SDS').join(', ')) : flMsg('ui.iprint.sds_none', null, "none attached") }, "Safety data sheet: {{p0}}.")}</p>`);
  return out.join('');
}

function _ingpCostHtml(ing) {
  const c = ing.cost || {};
  const v = parseFloat(c.value);
  if (!isFinite(v)) return '';
  const price = (typeof formatMoney === 'function') ? formatMoney(v, c.currency || 'USD') : `${c.currency || ''} ${v}`;
  return _ingpFacts([[flMsg('ui.audit.field.price', null, "Price"), `${price} ${flMsg('ui.ingf.per', null, "per")} ${c.unit || 'kg'}`], [flMsg('ui.iprint.price_date', null, "Price date"), c.date || c.updatedAt ? String(c.date || c.updatedAt).slice(0, 10) : '']]);
}

// "Where used" — the formulas that contain this ingredient.
function _ingpUsageHtml(ing) {
  const usedIn = db.formulations.filter(f => !f._trashed && (f.composition || []).some(c => c.ingredientId === ing.id));
  if (!usedIn.length) return '<p class="muted">' + flMsg('ui.iprint.not_used', null, "Not used in any formula yet.") + '</p>';
  const rows = usedIn.map(f => {
    const comp = (f.composition || []).find(c => c.ingredientId === ing.id);
    const proj = db.projects.find(p => p.id === f.projectId);
    return { f, comp, proj: proj ? proj.name : '', amt: comp ? parseFloat(comp.amount) : NaN, batches: db.batches.filter(b => b.formulationId === f.id).length };
  }).sort((a, b) => (isFinite(b.amt) ? b.amt : -1) - (isFinite(a.amt) ? a.amt : -1));
  // A column the same on every row says it once above the table (30 Nov: "Interior Architectural Paint — DOE" on 60 rows).
  const projs = [...new Set(rows.map(r => r.proj))], oneProj = projs.length === 1;
  const anyRole = rows.some(r => r.comp && r.comp.role);
  const head = oneProj && projs[0] ? `<p class="muted" style="margin-bottom:6px">${flMsg('ui.iprint.all_in', { p0: esc(projs[0]) }, "All in {{p0}}.")}</p>` : '';
  return head + `<table class="grid">
    <thead><tr><th>${flMsg('ui.col.id', null, "ID")}</th><th>${flMsg('ui.col.formula', null, "Formula")}</th><th>${flMsg('ui.col.status', null, "Status")}</th>${oneProj ? '' : '<th>' + flMsg('ui.col.project', null, "Project") + '</th>'}<th class="num">${flMsg('ui.col.amount', null, "Amount")}</th>${anyRole ? '<th>' + flMsg('ui.col.role', null, "Role") + '</th>' : ''}<th class="num">${flMsg('ui.col.batches', null, "Batches")}</th></tr></thead>
    <tbody>${rows.map(r => `<tr>
      <td class="nw">${esc(r.f.uid || '—')}</td>
      <td>${esc(r.f.name || '')}${r.f.version ? ` <span class="muted">v${esc(r.f.version)}</span>` : ''}</td>
      <td>${esc(r.f.status || '')}</td>
      ${oneProj ? '' : `<td>${esc(r.proj || '—')}</td>`}
      <td class="num nw">${isFinite(r.amt) ? `${_fmpNum(r.amt)} ${esc((r.comp && r.comp.unit) || 'wt%')}` : '—'}</td>
      ${anyRole ? `<td>${esc((r.comp && r.comp.role) || '')}</td>` : ''}
      <td class="num">${r.batches || '—'}</td>
    </tr>`).join('')}</tbody>
  </table>`;
}

function _openIngredientPrintWindow(ingId, opts) {
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!ing) return;

  // ID, CAS and supplier head the sheet; the rest is in Identity & properties. Unset ones are left out (it printed
  // "STATE —": the field is physicalState).
  const metaRows = [[flMsg('ui.col.id', null, "ID"), ing.uid], ['CAS', ing.cas], [flMsg('ui.col.supplier', null, "Supplier"), ing.supplier]].filter(r => r[1]).map(r => [r[0], esc(r[1])]);

  const sections = [];
  sections.push(_fmpSection(flMsg('ui.iprint.sec_identity', null, "Identity and properties"), _ingpIdentityHtml(ing)));
  if (opts.safety) sections.push(_fmpSection(flMsg('ui.docs.tab_safety', null, "Safety"), _ingpSafetyHtml(ing)));
  const _cost = opts.cost && !(typeof flCostHidden === 'function' && flCostHidden()) ? _ingpCostHtml(ing) : '';   // 0267
  if (_cost) sections.push(_fmpSection(flMsg('ui.col.cost', null, "Cost"), _cost));
  if (opts.usage)  sections.push(_fmpSection(flMsg('ui.iprint.where_used', null, "Where used"), _ingpUsageHtml(ing)));

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
    <title>${esc(ing.name || flMsg('ui.col.ingredient', null, "Ingredient"))}${flMsg('ui.iprint.title_suffix', null, " — Spec Sheet")}</title>
    <style>${_FMPRINT_CSS}${_INGP_CSS}${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}</style></head>
    <body>
      <header class="doc-header">
        <img class="doc-logo" src="${location.origin}/icns-svg/formlab-logos/logo-black.svg?v=51c613453d" alt="TTLab">
        <h1>${esc(ing.name || flMsg('ui.col.ingredient', null, "Ingredient"))}</h1>
        <table class="meta">${metaRows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
      </header>
      ${sections.join('')}
      <footer class="doc-footer">${flMsg('ui.iprint.footer', { p0: esc(new Date().toLocaleString()) }, "Generated {{p0}} · TTLab")}</footer>
      <script>window.onload=function(){setTimeout(function(){window.print();},250)};<\/script>
    </body></html>`;

  const win = flOpenPrintWindow('width=1100,height=850');
  if (!win) { toast(flMsg('ui.bar.print_view_failed', null, "Couldn’t open the print view. Try again.")); return; }
  win.document.write(html);
  win.document.close();
  if (typeof flPreparePrintWindow === "function") flPreparePrintWindow(win);
}

const _INGP_CSS = `
  .ingp-id{display:flex;gap:20px;align-items:flex-start}
  .ingp-facts{flex:1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 24px;margin:0}
  .ingp-facts div{min-width:0;break-inside:avoid}
  .ingp-facts dt{font-size:9.5px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--dk-muted, #64748b);margin:0 0 1px}
  .ingp-facts dd{margin:0;font-size:12px;font-weight:600;color:var(--dk-text, #0f172a);overflow-wrap:anywhere}
  .ingp-facts dd.mono,.ingp-codes .mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:500;font-size:11px}
  .ingp-struct{width:150px;height:150px;object-fit:contain;border:1px solid var(--dk-line, #cbd5e1);border-radius:6px;flex:none;break-inside:avoid}
  .ingp-notes{margin-top:10px;color:var(--dk-text-3, #475569)}
  .ingp-pics{display:flex;flex-wrap:wrap;gap:14px;margin:2px 0 10px}
  .ingp-pics figure{margin:0;text-align:center;font-size:10px;color:var(--dk-text-3, #475569)}
  .ingp-pics figcaption{margin-top:2px}
  .sheet-section h3{font-size:11.5px;font-weight:700;margin:10px 0 4px}
  .ingp-codes td:first-child{width:64px;white-space:nowrap}
  .ingp-sds{margin-top:8px;color:var(--dk-text-3, #475569)}
  table.grid td.nw{white-space:nowrap}`;
