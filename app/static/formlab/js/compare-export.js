var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// COMPARE-MATRIX EXPORT — CSV / Excel / Print for the compare overlays
// ============================================================
// The Ingredient, Test Method and Test Panel comparisons are the same shape:
// rows = fields, columns = records, grouped into sections. That matrix is
// usually the artifact worth keeping — the substitution justification, the
// method-harmonisation evidence — so it needs to leave the app.
//
// One module, three overlays. Each overlay hands over a plain description of
// what it is currently showing (flCompareSetSpec) right before it renders, and
// the export actions read that. Only one compare overlay can be open at a time,
// so a single current-spec is the honest model rather than a registry.
//
// The spec deliberately carries the ALREADY-FILTERED rows, so "Differences
// only" exports what you see. Exporting the full matrix while the screen shows
// a filtered one would be the surprising behaviour.
//
// CSV and Excel reuse the list-view exporters (exportTableCSV /
// exportTableXLSX) by building a hidden, properly-shaped table and pointing
// them at it — so quoting, the Pro gate on .xlsx, and the lazy SheetJS load all
// stay in one place. Unlike the on-screen matrix, the exported table carries a
// leading Section column, because a flat CSV loses the grouping otherwise.

let _flCompareSpec = null;

// A cell may arrive as plain text or as the HTML the overlay renders (the Test
// Panel matrix paints "— not in panel" / "✓ included" as markup, and keeps
// internal sentinels like "ABSENT" in its diff key, which must never reach an
// export). Normalising here means every overlay can hand over whatever it
// already has and the exports stay clean.
function flCompareCellText(v) {
  const s = String(v == null ? '' : v);
  if (!/[<&]/.test(s)) return s.trim();
  const d = document.createElement('div');
  d.innerHTML = s;
  return (d.textContent || '').replace(/\s+/g, ' ').trim();
}

// The matrix itself, shared by the three overlays (build 31h) and drawn in the
// look Compare Results / Formula Compare use: a light header with dark names
// over the UID, hairline rows, zebra rows restarting per section, quiet caps
// section labels, bold sticky field labels that inherit their row's
// background, and a soft amber tint on rows that differ, muted when more than
// 60% of the shown rows do (tinting nearly everything says nothing).
// opts: { cols: [{name, uid}], sections: [{title, rows: [{label, raw[], vals[]?, html[]?}]}],
//         diffOnly, emptyText, minColW }
// A row's `html` (already-safe markup) wins over `vals` (escaped text).
function flCompareMatrixHtml(opts) {
  const { cols, sections, diffOnly, emptyText } = opts;
  const isDiff = r => r.raw.some(v => v !== r.raw[0]);
  const colW = opts.minColW || Math.max(150, Math.min(320, Math.floor(760 / cols.length)));
  const HB = 'box-shadow:inset 0 -2px 0 var(--border)';
  const RB = 'border-bottom:1px solid var(--dk-line-soft, #f1f5f9)';
  // z-index tiers: corner 4 > header row 3 > sticky label column / section label 2 > cells 0.
  const headCells = cols.map(c => `<th style="text-align:left;padding:8px 12px;${HB};vertical-align:top;min-width:${colW}px;position:sticky;top:0;z-index:3;background:var(--dk-subtle, #f8fafc)">
      <div style="font-weight:700;color:var(--dk-text, #0f172a);font-size:12.5px">${esc(c.name || '—')}</div>
      ${c.uid ? `<div style="font-family:ui-monospace,Menlo,monospace;font-size:10.5px;color:var(--dk-muted, #64748b);margin-top:2px">${esc(c.uid)}</div>` : ''}
    </th>`).join('');
  const shown = sections.map(sec => ({ sec, rows: sec.rows.filter(r => !diffOnly || isDiff(r)) })).filter(x => x.rows.length);
  const nShown = shown.reduce((a, x) => a + x.rows.length, 0);
  const nShownDiff = shown.reduce((a, x) => a + x.rows.filter(isDiff).length, 0);
  const tintOn = !diffOnly && !(nShown >= 3 && nShownDiff / nShown > 0.6);
  const cellOf = v => (v === '—' || v === '' || v == null) ? '<span style="color:var(--dk-dim, #cbd5e1)">—</span>' : esc(v);
  const body = shown.map(({ sec, rows }, si) => {
    const secHdr = `<tr><td colspan="${cols.length + 1}" style="padding:0;background:var(--dk-surface, #fff);border-bottom:1px solid var(--border)"><div style="position:sticky;left:0;width:max-content;padding:${si ? 14 : 8}px 12px 5px;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--dk-muted, #64748b)">${esc(sec.title)}</div></td></tr>`;
    return secHdr + rows.map((r, ri) => {
      const bg = tintOn && isDiff(r) ? 'var(--dk-amber-bg, #fffbeb)' : (ri % 2 ? 'var(--dk-subtle, #f8fafc)' : 'var(--dk-surface, #fff)');   // tokens, so dark mode isn't light rows under light text (Jun, 16 Dec)
      const cells = (r.html || r.vals.map(cellOf)).map(h => `<td style="padding:6px 12px;${RB};font-size:12.5px;vertical-align:top;white-space:pre-wrap;color:var(--text)">${h}</td>`).join('');
      return `<tr style="background:${bg}"><td style="padding:6px 12px;${RB};color:var(--dk-text, #0f172a);font-weight:600;font-size:12.5px;white-space:nowrap;position:sticky;left:0;z-index:2;background:inherit;box-shadow:inset -1px 0 0 var(--dk-line-soft, #eef1f5)">${esc(r.label)}</td>${cells}</tr>`;
    }).join('');
  }).join('');
  return `<table style="border-collapse:separate;border-spacing:0;width:auto">
          <thead><tr>
            <th style="text-align:left;padding:8px 12px;${HB}, inset -1px 0 0 var(--dk-line-soft, #eef1f5);vertical-align:top;position:sticky;left:0;top:0;z-index:4;background:var(--dk-subtle, #f8fafc);font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">${flMsg('ui.docext.col_field', null, "Field")}</th>
            ${headCells}
          </tr></thead>
          <tbody>${body || `<tr><td colspan="${cols.length + 1}" style="padding:20px;text-align:center;color:var(--text-muted);font-style:italic">${emptyText || flMsg('ui.cmpexp.no_differences', null, "No differences.")}</td></tr>`}</tbody>
        </table>`;
}

// spec: { kind, title, filename, columns: [{name, uid}], sections: [{title, rows: [{label, vals[]}]}] }
function flCompareSetSpec(spec) { _flCompareSpec = spec || null; }

// The shared kebab portals its menu into <body> and pins it at z-index 4000.
// That is fine over a normal list, but a compare overlay sits at 100000 with a
// translucent dark scrim — so the menu painted UNDERNEATH it and read as three
// greyed-out, disabled-looking items. Lift the menu (and the outside-click
// backdrop) above the host overlay while it is open. The backdrop only carries
// an inline z-index while shown, and _hideMenuBackdrop just removes .show, so
// clear it on the way out rather than leaving a stale value for the next
// ordinary kebab.
function flCompareToggleExportMenu(btn) {
  if (typeof _toggleCardKebab !== 'function') return;
  _toggleCardKebab(btn);
  const menu = (typeof _menuForKebabBtn === 'function')
    ? _menuForKebabBtn(btn)
    : document.querySelector('body > .card-kebab-menu.open');
  const bd = document.getElementById('fl-menu-backdrop');
  if (!menu || !menu.classList.contains('open')) {          // toggled OFF
    if (bd) bd.style.zIndex = '';
    return;
  }
  const ov = btn.closest('[id$="-compare-overlay"]');
  const base = ov ? (parseInt(getComputedStyle(ov).zIndex, 10) || 100000) : 4000;
  menu.style.zIndex = String(base + 10);
  if (bd) bd.style.zIndex = String(base + 5);
}

// Close any open export menu — the overlays call this as they tear down, so a
// portaled menu is never orphaned in <body> after its overlay disappears.
function flCompareCloseMenus() {
  if (typeof _closeAllCardKebabs === 'function') _closeAllCardKebabs();
  const bd = document.getElementById('fl-menu-backdrop');
  if (bd) bd.style.zIndex = '';
  _flCompareSpec = null;
}

// Picking an item closes the menu, which must also undo the z-index lift above
// — otherwise the shared backdrop keeps an inline 100005 and the next ordinary
// kebab anywhere in the app shows a backdrop stacked over everything. Note this
// must NOT clear _flCompareSpec the way flCompareCloseMenus does: the export
// that runs immediately after still needs it.
function _flCompareMenuPick(kind) {
  if (typeof _closeAllCardKebabs === 'function') _closeAllCardKebabs();
  const bd = document.getElementById('fl-menu-backdrop');
  if (bd) bd.style.zIndex = '';
  if (kind === 'csv') return flCompareExportCSV();
  if (kind === 'xlsx') return flCompareExportXLSX();
  return flCompareExportPrint();
}

function flCompareExportMenuHtml() {
  return `<span class="card-kebab-wrap" style="position:static;display:inline-flex">
      <button class="btn btn-secondary btn-sm" onclick="flCompareToggleExportMenu(this)" title="${flMsg('ui.cmpexp.menu_title', null, "Export or print this comparison; respects the Differences-only toggle")}"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ${flMsg('ui.find.export', null, "Export")} <span class="fl-dd-chev fl-menu-chev" aria-hidden="true"></span></button>
      <div class="card-kebab-menu">
        <button onclick="_flCompareMenuPick('csv')" title="${flMsg('ui.cmpexp.tip_csv', null, "Export this comparison to CSV")}"><img class="svg-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> CSV (.csv)</button>
        <button onclick="_flCompareMenuPick('xlsx')" title="${flMsg('ui.cmpexp.tip_xlsx', null, "Export this comparison to Excel (.xlsx), Pro")}"><img class="svg-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> Excel (.xlsx)${typeof flXlsxLockHtml === 'function' ? flXlsxLockHtml() : ''}</button>
        <button onclick="_flCompareMenuPick('print')" title="${flMsg('ui.cmpexp.tip_print', null, "Print / Save this comparison as PDF")}"><img class="svg-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ${flMsg('ui.toolbar.print_item', null, "Print / PDF…")}</button>
      </div>
    </span>`;
}

// Build the hidden table the list exporters understand: a <th data-col> per
// column, no colspan rows (section names become a real first column instead).
function _flCompareBuildTable() {
  const spec = _flCompareSpec;
  if (!spec || !spec.columns || !spec.columns.length) return null;
  const esc2 = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  const head = [flMsg('ui.cmpexp.col_section', null, "Section"), flMsg('ui.docext.col_field', null, "Field")].concat(spec.columns.map(c => c.uid ? `${c.name} (${c.uid})` : c.name))
    .map((h, i) => `<th data-col="c${i}">${esc2(h)}</th>`).join('');
  const body = (spec.sections || []).map(sec =>
    (sec.rows || []).map(r =>
      `<tr><td>${esc2(sec.title)}</td><td>${esc2(r.label)}</td>` +
      (r.vals || []).map(v => `<td>${esc2(flCompareCellText(v))}</td>`).join('') + `</tr>`
    ).join('')
  ).join('');
  const el = document.createElement('table');
  el.id = 'fl-compare-export-table';
  // Off-screen rather than display:none — the exporters read cell text, and a
  // detached/undisplayed subtree is fine for textContent, but keeping it laid
  // out avoids surprises if an exporter ever consults geometry.
  el.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden';
  el.innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
  document.body.appendChild(el);
  return el;
}

function _flCompareFilename(ext) {
  return `${_flCompareFilenameBase()}.${ext}`;
}

// Date-stamped so successive exports of the same comparison don't collide in
// the downloads folder, matching _asmReportFilename's convention.
function _flCompareFilenameBase() {
  const spec = _flCompareSpec || {};
  const base = spec.filename || flMsg('ui.cmpexp.default_filename', null, "comparison");
  return `${base}-${flTodayIso()}`;
}

function flCompareExportCSV() {
  const el = _flCompareBuildTable();
  if (!el) return;
  try { exportTableCSV('fl-compare-export-table', _flCompareFilename('csv')); }
  finally { el.remove(); }
}

async function flCompareExportXLSX() {
  const el = _flCompareBuildTable();
  if (!el) return;
  // exportTableXLSX is async (lazy SheetJS + the Pro gate) — the table has to
  // outlive the await or the sheet comes out empty.
  try { await exportTableXLSX('fl-compare-export-table', _flCompareFilename('xlsx')); }
  finally { el.remove(); }
}

// Print via a hidden iframe, matching the report engine's popup-proof approach
// (no window.open, so pop-up blockers and the in-app preview can't break it).
// Landscape by default: a comparison is wider than it is tall.
function flCompareExportPrint() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.cmpexp.print_reason', null, "a print of a comparison"))) return;   // what members can take out (0114)
  const spec = _flCompareSpec;
  if (!spec || !spec.columns || !spec.columns.length) return;
  const esc2 = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  const headCells = spec.columns.map(c =>
    `<th><div class="nm">${esc2(c.name)}</div>${c.uid ? `<div class="uid">${esc2(c.uid)}</div>` : ''}</th>`).join('');
  const body = (spec.sections || []).map(sec => {
    const rows = (sec.rows || []);
    if (!rows.length) return '';
    return `<tr class="sec"><td colspan="${spec.columns.length + 1}">${esc2(sec.title)}</td></tr>` +
      rows.map(r => `<tr><td class="lbl">${esc2(r.label)}</td>` +
        (r.vals || []).map(v => `<td>${esc2(flCompareCellText(v))}</td>`).join('') + `</tr>`).join('');
  }).join('');
  const when = new Date().toLocaleDateString();
  const doc = `<!doctype html><html><head><meta charset="utf-8"><title>${esc2(_flCompareFilenameBase())}</title>
    <style>
      @page { size: landscape; margin: 12mm; }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: var(--dk-text, #0f172a); margin: 0; }
      h1 { font-size: 15px; margin: 0 0 2px; }
      .meta { font-size: 10.5px; color: var(--dk-muted, #64748b); margin-bottom: 12px; }
      table { border-collapse: collapse; width: 100%; }
      th, td { border: 1px solid var(--dk-line, #cbd5e1); padding: 5px 7px; font-size: 10px; text-align: left; vertical-align: top; word-break: break-word; }
      thead th { background: var(--dk-raised, #f1f5f9); }
      thead th:first-child { width: 130px; }
      .nm { font-weight: 600; }
      .uid { font-family: ui-monospace, Menlo, monospace; font-size: 8.5px; color: var(--dk-muted, #64748b); }
      tr.sec td { background: var(--dk-subtle, #f8fafc); font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--dk-text-3, #475569); border-left: none; border-right: none; }
      td.lbl { color: var(--dk-text-3, #475569); }
      tr { page-break-inside: avoid; }
      thead { display: table-header-group; }
      .foot { margin-top: 10px; font-size: 9px; color: var(--dk-muted, #64748b); }
    </style></head><body>
    <h1>${esc2(spec.title || flMsg('ui.cmpexp.default_title', null, "Comparison"))}</h1>
    <div class="meta">${flMsg('ui.cmpexp.meta_records', { p0: spec.columns.length }, "{{p0}} records")}${spec.diffOnly ? flMsg('ui.cmpexp.meta_diff_only', null, " · differences only") : ''} · ${esc2(when)}</div>
    <table><thead><tr><th>${flMsg('ui.docext.col_field', null, "Field")}</th>${headCells}</tr></thead><tbody>${body}</tbody></table>
    <div class="foot">${flMsg('ui.cmpexp.foot_pre', null, "Generated by ")}TTLab ${flMsg('ui.cmpexp.foot_suf', null, "from your workspace records. Verify against the live records before external use.")}</div>
    </body></html>`;

  // The "Save as PDF" filename comes from the TOP-LEVEL document's title, not
  // the iframe's — printing an iframe still credits the host page, which is why
  // this defaulted to whatever the embedding shell was called. Same fix the DOE
  // matrix and Test Report prints already use: swap the title, print, restore.
  // Both the property and the <title> text node, for print pipelines that read
  // one but not the other.
  const origTitle = document.title;
  const titleEl = document.querySelector('head > title');
  const printName = _flCompareFilenameBase();
  const restoreTitle = () => {
    document.title = origTitle;
    if (titleEl) titleEl.textContent = origTitle;
  };
  document.title = printName;
  if (titleEl) titleEl.textContent = printName;

  const prev = document.getElementById('fl-compare-print-frame');
  if (prev) prev.remove();
  const fr = document.createElement('iframe');
  fr.id = 'fl-compare-print-frame';
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:none;opacity:0';
  document.body.appendChild(fr);
  const idoc = fr.contentDocument || (fr.contentWindow && fr.contentWindow.document);
  idoc.open(); idoc.write(doc); idoc.close();
  const go = () => {
    try { fr.contentWindow.focus(); fr.contentWindow.print(); }
    catch (_) { try { window.print(); } catch (__) {} }
    // print() blocks until the dialog is dismissed in most browsers, but not
    // all — restore on afterprint too, and keep a timeout as the backstop so
    // the tab title can never be left stuck on the export name.
    setTimeout(restoreTitle, 200);
  };
  window.addEventListener('afterprint', restoreTitle, { once: true });
  // Give the iframe a tick to lay out before printing, otherwise Safari can
  // print a blank page.
  if (fr.contentWindow && fr.contentWindow.document.readyState === 'complete') setTimeout(go, 60);
  else fr.onload = () => setTimeout(go, 60);
}
