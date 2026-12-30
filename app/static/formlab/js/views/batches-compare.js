var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// BATCH COMPARE (reproducibility)  — prototype, see docs/BATCH_ANALYZER_PLAN.md
// ------------------------------------------------------------
// Side-by-side comparison of N selected batches: a Run section (formula,
// status, target, actual produced, yield %, cost/kg, prepared) and an actual
// wt% Composition section that flags which ingredients DRIFT between runs
// (the reproducibility signal). Opened from the Batches bulk bar (2+ selected),
// rendered into #batch-analysis-panel over the list.
//
// Loaded AFTER batches.js in index.html, so it can call its helpers
// (_batchActualMassKg, _batchDeltaGrams, _batchBulkRegion, renderBatches) at
// click time.
// ============================================================

let _batchCompareIds = [];
let _batchAnalysisTab = 'compare';   // 'pivot' | 'compare' — Compare is the default landing

// ---- Entry / panel plumbing ----
// Compare from the bulk bar (needs a 2+ selection).
function batchCompareSelection(regionId) {
  const region = regionId || (typeof _batchBulkRegion === 'function' ? _batchBulkRegion() : 'batch-tbody');
  const ids = (typeof getBulkSelected === 'function') ? getBulkSelected(region) : [];
  if (!ids || ids.length < 2) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.message.toast.cadf877752", { defaultValue: "Select 2 or more batches to compare." }) : ('Select 2 or more batches to compare.')));
    return;
  }
  _batchCompareIds = ids.slice();
  window._batchCompareFromElsewhere = false;   // opened here: Back closes the panel
  _batchAnalysisOpen('compare');
}
// Analyze from the topbar → opens the panel on the Compare tab (reproducibility)
// by default; the Pivot tab is one click away. Compare seeds off the live list
// selection, and shows a friendly "select 2+" prompt when nothing is selected.
function openBatchAnalyze() { window._batchCompareFromElsewhere = false; _batchAnalysisOpen('compare'); }
// Back-compat shim (renderBatches reopen-on-Back path calls this).
function _batchCompareOpen(ids) { _batchCompareIds = ids.slice(); _batchAnalysisOpen('compare'); }

function _batchCompareListCard() { return document.querySelector('#content .list-card'); }

// Panel is open regardless of which tab is showing (so Back closes it from either).
function _batchCompareIsOpen() {
  const panel = document.getElementById('batch-analysis-panel');
  return !!(panel && panel.style.display !== 'none' && panel.innerHTML.trim());
}

// Reopen-on-Back: when navigating away from Batches while the analysis panel is
// open (e.g. an AI-assistant link out to a formula/batch), stamp the reopen state
// onto the pushed history entry so Back restores the panel. renderBatches already
// reopens on compareIds / _bpReturn; closeBatchCompare strips them. router calls this.
if (typeof window !== 'undefined') {
  window._viewReturnCapturers = window._viewReturnCapturers || {};
  window._viewReturnCapturers.batches = function () {
    if (typeof _batchCompareIsOpen !== 'function' || !_batchCompareIsOpen()) return null;
    if (_batchAnalysisTab === 'pivot') {
      const filters = { status: [..._batchFilters.status], formulationId: [..._batchFilters.formulationId], preparedBy: [..._batchFilters.preparedBy] };
      return { _bpReturn: { group: _bpGroupBy, metric: _bpMetric, scope: _bpScope, filters } };
    }
    return (Array.isArray(_batchCompareIds) && _batchCompareIds.length >= 2) ? { compareIds: _batchCompareIds.slice() } : null;
  };
}

// Hide / restore the list's own Export ▾ (CSV + Print/PDF) in the topbar while the
// analysis panel is open — those act on the whole batch LIST, and the panel has
// its own scoped exports, so two export controls on screen is confusing.
function _batchCompareToggleListExport(hide) {
  const wrap = document.querySelector('.batch-list-export');
  if (wrap) wrap.style.display = hide ? 'none' : 'inline-flex';
}

function _batchAnalysisOpen(tab, keepScope) {
  if (tab) _batchAnalysisTab = tab;
  if (!keepScope) _bpScope = 'selected';   // arriving with a selection scopes the Pivot to it (falls back to All when none)
  // Compare and Pivot share one selection: if the bulk bar didn't seed Compare's
  // ids (i.e. opened via the topbar Analyze), fall back to the live list selection
  // so switching to the Compare tab shows the same batches the Pivot is scoped to.
  if (_batchCompareIds.length < 2 && typeof _batchSelectedIds !== 'undefined' && Array.isArray(_batchSelectedIds) && _batchSelectedIds.length >= 2) {
    _batchCompareIds = _batchSelectedIds.slice();
  }
  const panel = document.getElementById('batch-analysis-panel');
  if (!panel) return;
  const listCard = _batchCompareListCard();
  if (listCard) listCard.style.display = 'none';
  _batchCompareToggleListExport(true);
  panel.style.display = '';
  _renderBatchAnalysis();
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function _batchAnalysisSetTab(tab) { _batchAnalysisTab = tab; _renderBatchAnalysis(); }
// Tab-aware CSV export (button lives in the shared header, next to Print).
function _bcExportCSV() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV from Batch Analyze', { records: _batchAnalysisTab === 'pivot' ? [] : flRecordsByIds(_batchCompareIds), format: 'CSV' })) return;   // what members can take out (0114); EX1
  if (_batchAnalysisTab === 'pivot') exportBatchPivotCSV(); else exportBatchCompareCSV(); }
function _renderBatchAnalysis() {
  const panel = document.getElementById('batch-analysis-panel');
  if (!panel || panel.style.display === 'none') return;
  const render = () => {
    // Keep the panel's scroll areas steady across a toggle repaint; a tab
    // switch still starts at the top.
    const tab = _batchAnalysisTab;
    const restore = flScrollSnapshot(panel);
    const keepScroll = () => { if (tab === _batchAnalysisTab) restore(); };
    panel.innerHTML = _batchAnalysisShellHtml();
    if (_batchAnalysisTab === 'compare') { _batchCompareEnableResize(); _batchCompareStickSections(); }
    else if (typeof _enableAnalysisTable === 'function') _enableAnalysisTable('batch-pivot-table');   // click-to-sort + resizable columns
    keepScroll();
  };
  if (typeof withWorkingSync === 'function') withWorkingSync(render, 'Analyzing…');
  else render();
}
// Compare toggles call this to repaint.
function _bcRerender() { _renderBatchAnalysis(); }

function closeBatchCompare() {
  window._batchCompareFromElsewhere = false;
  const panel = document.getElementById('batch-analysis-panel');
  if (panel) { panel.style.display = 'none'; panel.innerHTML = ''; }
  _batchCompareIds = [];
  const listCard = _batchCompareListCard();
  if (listCard) listCard.style.display = '';
  _batchCompareToggleListExport(false);
  // Drop the reopen-return params so a later plain visit to Batches doesn't reopen.
  if (_currentParams && (_currentParams.compareIds || _currentParams._bpReturn)) { const p = { ..._currentParams }; delete p.compareIds; delete p._bpReturn; _currentParams = p; }
  if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar(typeof _batchBulkRegion === 'function' ? _batchBulkRegion() : 'batch-tbody');
}
// Reopen the Pivot on Back after a drill-down, keeping the restored group/metric/scope.
function _batchPivotReopen(state) {
  if (state) { _bpGroupBy = state.group || _bpGroupBy; _bpMetric = state.metric || _bpMetric; _bpScope = state.scope || _bpScope; }
  _batchAnalysisOpen('pivot', true);
}

// Tabbed shell (Pivot | Compare) — one card, one Close, tab-specific body.
function _batchAnalysisShellHtml() {
  const tabs = [
    { id: 'compare', label: '<span class="fl-compare" aria-hidden="true"></span> Compare' },
    { id: 'pivot', label: '<span class="fl-columns" aria-hidden="true"></span> Pivot' },
  ];
  const body = _batchAnalysisTab === 'pivot' ? _batchPivotHtml() : _batchCompareHtml(_batchCompareIds);
  return `<div class="card" style="overflow:hidden">
    <div class="card-header" style="gap:12px;flex-wrap:wrap">
      <h2 style="font-size:15px"><img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> Batch Analysis</h2>
      <div style="display:flex;gap:4px">
        ${tabs.map(t => `<button class="fa-tab${_batchAnalysisTab === t.id ? ' fa-tab-on' : ''}" onclick="_batchAnalysisSetTab('${t.id}')">${t.label}</button>`).join('')}
      </div>
      <div style="flex:1"></div>
      <button class="btn btn-secondary btn-sm" onclick="_bcExportCSV()" title="Export the current view as CSV"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> CSV</button>
      <button class="btn btn-secondary btn-sm btn-print" onclick="_batchComparePrint()" title="Print / save this view as PDF"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> Print / PDF</button>
      ${(typeof hasFeature !== 'function' || hasFeature('ai.analysis'))
        ? '<button class="btn btn-ai btn-sm fl-viewer-ok" onclick="batchAnalysisAskAI()">' + flMsg('ui.ai.ask_prompt', null, "✦ Ask AI") + '</button>'
        : '<button class="btn btn-ai btn-sm fl-viewer-ok" onclick="proUpsell(\'ai.analysis\')" data-tip="Asking AI about these batches is a Pro feature">' + flMsg('ui.ai.ask', null, "Ask AI") + ' <span class="fl-pro" aria-hidden="true"></span></button>'}
      <button class="btn btn-primary fl-viewer-ok btn-sm" onclick="closeBatchCompare()">✕ Close</button>
    </div>
    <div id="batch-analysis-content">${body}</div>
  </div>`;
}

// Drill into a batch FROM the comparison. Fold the compared ids into the
// Batches-view params so the nav-history entry captures them; Back (goBack) then
// restores Batches WITH those ids and renderBatches re-opens the comparison.
function _batchCompareDrillIn(batchId) {
  _currentParams = { ...(_currentParams || {}), compareIds: _batchCompareIds.slice() };
  navigate('batch-detail', batchId);
}

// ---- Data helpers ----
// Actual wt% per ingredient for a batch (flattened, sub-formulas expanded).
// Empty map when the batch has no as-prepared composition logged.
function _bcActualPctMap(batch) {
  const out = new Map();
  if (!batch || !Array.isArray(batch.actualComposition) || !batch.actualComposition.length) return out;
  if (typeof _flattenComposition !== 'function') return out;
  const r = _flattenComposition({ id: 'bc-actual:' + batch.id, composition: batch.actualComposition });
  for (const row of (r.rows || [])) {
    if (!row.ingredientId) continue;
    out.set(row.ingredientId, (out.get(row.ingredientId) || 0) + (row._weight || 0) * 100);
  }
  for (const [k, v] of out) out.set(k, parseFloat(v.toFixed(4)));
  return out;
}
// Proposed (target) wt% per ingredient for a formula.
function _bcProposedPctMap(formula) {
  const out = new Map();
  if (!formula || typeof _flattenComposition !== 'function') return out;
  const r = _flattenComposition(formula);
  for (const row of (r.rows || [])) {
    if (!row.ingredientId) continue;
    out.set(row.ingredientId, (out.get(row.ingredientId) || 0) + (row._weight || 0) * 100);
  }
  for (const [k, v] of out) out.set(k, parseFloat(v.toFixed(4)));
  return out;
}
// Target size in kg (mass units only). null for volume-anchored / no target.
function _bcTargetKg(b) {
  const q = parseFloat(b && b.targetQuantity);
  if (!isFinite(q)) return null;
  if (typeof isMassUnit === 'function' && typeof massToKg === 'function' && isMassUnit(b.unit)) {
    const f = massToKg(b.unit);
    return f != null ? q * f : null;
  }
  // Count-unit batch (tablet/capsule/…) with a per-unit mass → target mass = count × unit mass.
  const umk = (typeof _batchUnitMassKg === 'function') ? _batchUnitMassKg(b) : null;
  if (umk != null) return q * umk;
  return null;
}
// Yield % = actual produced mass / target mass. null unless both are mass-known.
function _bcYieldPct(b) {
  const tk = _bcTargetKg(b);
  const m = (typeof _batchActualMassKg === 'function') ? _batchActualMassKg(b) : null;
  if (tk == null || tk <= 0 || !m || !isFinite(m.kg)) return null;
  return m.kg / tk * 100;
}
// Spread severity across a run of wt% values. 0 = consistent, 1 = minor drift
// (amber), 2 = large drift (red). Thresholds are absolute wt% + relative.
function _bcSpreadLevel(vals) {
  if (!vals || vals.length < 2) return { level: 0, spread: 0 };
  const max = Math.max(...vals), min = Math.min(...vals);
  const spread = max - min;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const rel = mean > 0 ? spread / mean : (spread > 0 ? 1 : 0);
  let level = 0;
  if (spread >= 1 || rel >= 0.15) level = 2;
  else if (spread >= 0.25 || rel >= 0.05) level = 1;
  return { level, spread };
}
// Relative-only severity — for Amount mode, where absolute thresholds are
// meaningless (grams vs mg vs kg differ by orders of magnitude).
function _bcSpreadLevelRel(vals) {
  if (!vals || vals.length < 2) return { level: 0, spread: 0 };
  const max = Math.max(...vals), min = Math.min(...vals);
  const spread = max - min;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const rel = mean > 0 ? spread / mean : (spread > 0 ? 1 : 0);
  let level = 0;
  if (rel >= 0.15) level = 2;
  else if (rel >= 0.05) level = 1;
  return { level, spread };
}
// Actual amount (as entered) per ingredient — top-level rows only (mirrors the
// batch-detail Amounts view). Map<ingId, {amount, unit}>. Sums same-unit dupes.
function _bcAmountMap(batch) {
  const out = new Map();
  if (!batch || !Array.isArray(batch.actualComposition)) return out;
  batch.actualComposition.forEach(c => {
    if (!c.ingredientId) return;
    const amt = parseFloat(c.amount);
    if (!isFinite(amt)) return;
    const prev = out.get(c.ingredientId);
    if (!prev) out.set(c.ingredientId, { amount: amt, unit: c.unit || '' });
    else out.set(c.ingredientId, { amount: prev.amount + amt, unit: prev.unit }); // keep first unit on mixed
  });
  return out;
}

// ---- View state (composition value mode, deviations-only, sort, transpose, column widths) ----
let _bcCompMode = (function () { try { return localStorage.getItem('formlab_bc_comp_mode') || 'pct'; } catch (_) { return 'pct'; } })();
let _bcDevOnly = false;
let _bcSortBy = 'drift';     // 'drift' | 'name' | 'prop'
let _bcTranspose = false;    // false = fields as rows (default); true = runs as rows
let _bcColWidths = {};       // { colKey: px } — keyed by stable column key, survives re-render + mode/orientation switch

function _bcSetCompMode(m) {
  if (m !== 'pct' && m !== 'amount') return;
  if (_bcCompMode === m) return;
  _bcCompMode = m;
  try { localStorage.setItem('formlab_bc_comp_mode', m); } catch (_) {}
  _bcRerender();
}
function _bcToggleDevOnly(v) { _bcDevOnly = !!v; _bcRerender(); }
function _bcSetSortBy(s) { if (['drift', 'name', 'prop'].includes(s) && s !== _bcSortBy) { _bcSortBy = s; _bcRerender(); } }
function _bcToggleTranspose(v) { _bcTranspose = !!v; _bcRerender(); }
// (_bcRerender lives up top with the panel plumbing and re-renders the whole
// tabbed shell — NOT just the compare body — so the Compare/Pivot tabs survive
// a toggle. A stale body-only duplicate here used to shadow it and drop the tabs.)

// Draggable column widths — reuses the app's `.col-rh` handle. Keys widths by a
// stable data-colkey (field / proposed / b:<id>) so they persist across mode
// toggles that add/remove the Proposed column (index-based would misalign).
function _batchCompareEnableResize() {
  const table = document.getElementById('batch-compare-table');
  if (!table) return;
  const ths = Array.from(table.querySelectorAll('thead th'));
  const applyW = (idx, w) => {
    const px = w + 'px';
    const th = ths[idx];
    if (th) { th.style.width = px; th.style.minWidth = px; th.style.maxWidth = px; }
    table.querySelectorAll('tbody tr').forEach(tr => {
      if (tr.children.length !== ths.length) return;   // skip section (colspan) rows
      const td = tr.children[idx];
      if (td) { td.style.maxWidth = px; td.style.overflow = 'hidden'; td.style.textOverflow = 'ellipsis'; }
    });
  };
  ths.forEach((th, idx) => {
    const key = th.dataset.colkey || ('c' + idx);
    if (_bcColWidths[key] != null) applyW(idx, _bcColWidths[key]);
    if (!th.querySelector('.col-rh')) {
      const h = document.createElement('span');
      h.className = 'col-rh';
      h.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.attr.title.d5ca9ac9c3", { defaultValue: "Drag to resize column" }) : ('Drag to resize column'));
      th.appendChild(h);
      h.addEventListener('mousedown', e => {
        e.stopPropagation(); e.preventDefault();
        const startX = e.clientX, startW = th.offsetWidth;
        const onMove = ev => { const w = Math.max(60, startW + ev.clientX - startX); _bcColWidths[key] = w; applyW(idx, w); };
        const onUp = () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); _batchCompareStickSections(); };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    }
  });
}

// Pin the RUN / COMPOSITION section rows to the top, just below the sticky
// column-header row. The header height is dynamic (formula names wrap), so
// measure it and set each section cell's `top` in px. Re-run after any render.
function _batchCompareStickSections() {
  const table = document.getElementById('batch-compare-table');
  if (!table) return;
  const thead = table.querySelector('thead');
  const h = thead ? thead.getBoundingClientRect().height : 0;
  table.querySelectorAll('td.bc-section').forEach(td => { td.style.top = Math.round(h) + 'px'; });
}

// Tiny inline run-to-run sparkline for one ingredient. `vals` holds each run's
// value in column order (null = ingredient absent in that run → a gap). Colored
// by drift severity; the outlier run's point is marked red.
function _bcSparkline(vals, sevLevel, outlierIdx) {
  const pts = vals.map((v, i) => ({ v, i })).filter(p => p.v != null && isFinite(p.v));
  if (pts.length < 2) return '';
  const min = Math.min(...pts.map(p => p.v)), max = Math.max(...pts.map(p => p.v));
  const span = (max - min) || 1;
  const W = 68, H = 15, pad = 2;
  const n = vals.length;
  const x = i => pad + (n <= 1 ? 0 : (i / (n - 1)) * (W - 2 * pad));
  const y = v => pad + (1 - (v - min) / span) * (H - 2 * pad);
  const color = sevLevel === 2 ? '#dc2626' : (sevLevel === 1 ? '#d97706' : '#94a3b8');
  const poly = pts.map(p => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const dots = pts.map(p => `<circle cx="${x(p.i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="1.6" fill="${p.i === outlierIdx ? '#dc2626' : color}"/>`).join('');
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:inline-block;vertical-align:middle;overflow:visible" aria-hidden="true"><polyline points="${poly}" fill="none" stroke="${color}" stroke-width="1.3" stroke-linejoin="round"/>${dots}</svg>`;
}

// Most-representative run = the one closest to the cross-run mean (the opposite
// end of the same metric that names the outlier). Ties → first.
function _bcChampionRunId(withAct) {
  if (withAct.length <= 1) return withAct.length ? withAct[0].id : null;
  const maps = withAct.map(b => ({ id: b.id, m: _bcActualPctMap(b) }));
  const union = new Set(); maps.forEach(a => a.m.forEach((_v, k) => union.add(k)));
  const mean = new Map(); union.forEach(id => { const p = maps.filter(a => a.m.has(id)); if (p.length) mean.set(id, p.reduce((s, a) => s + a.m.get(id), 0) / p.length); });
  let best = null, bestS = Infinity;
  maps.forEach(a => { let s = 0; mean.forEach((mv, id) => { if (a.m.has(id)) s += Math.abs(a.m.get(id) - mv); }); if (s < bestS) { bestS = s; best = a.id; } });
  return best;
}

// One-click "promote a run to the formula": overwrite the linked formula's
// composition with a chosen run's as-prepared values (defaulting to the most
// consistent run). Reuses syncProposalFromBatch (audit + saveDB + _proHook).
function _bcPromoteToFormula() {
  const ids = _batchCompareIds || [];
  const batches = ids.map(id => db.batches.find(b => b.id === id)).filter(Boolean);
  const withAct = batches.filter(b => Array.isArray(b.actualComposition) && b.actualComposition.length);
  const fIds = new Set(batches.map(b => b.formulationId));
  if (fIds.size !== 1) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.message.toast.268b8baf48", { defaultValue: "Promote needs all runs on one formula." }) : ('Promote needs all runs on one formula.'))); return; }
  const formula = db.formulations.find(x => x.id === batches[0].formulationId);
  if (!formula) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.message.toast.269291ec8e", { defaultValue: "Linked formula not found." }) : ('Linked formula not found.'))); return; }
  if (!withAct.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.message.toast.e3a9f9fc0f", { defaultValue: "No run has an as-prepared composition to promote." }) : ('No run has an as-prepared composition to promote.'))); return; }
  const champId = _bcChampionRunId(withAct);
  const rows = withAct.map(b => {
    const champ = b.id === champId ? '<span style="color:var(--dk-green-fg, #16a34a);font-weight:600;font-size:11px;margin-left:6px">most consistent</span>' : '';
    return `<label style="display:flex;align-items:center;gap:9px;padding:7px 4px;cursor:pointer;border-bottom:1px solid var(--border)">
      <input type="radio" name="bcpromote" value="${b.id}" ${b.id === champId ? 'checked' : ''} style="width:auto;margin:0;flex-shrink:0">
      <span><strong>${esc(b.uid || b.id)}</strong>${champ}<span style="display:block;color:var(--text-muted);font-size:11.5px">${esc(b.preparedDate || '—')} · ${esc(b.preparedBy || '—')}</span></span>
    </label>`;
  }).join('');
  if (typeof showModal !== 'function') return;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.dialog.modal.170ffc9ae2", { defaultValue: "Promote a run to the formula" }) : ('Promote a run to the formula')),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.dialog.modal.a0e304d5e7", { defaultValue: "<div style=\"font-size:13px;color:var(--text);line-height:1.6;margin-bottom:10px\">Overwrite <strong>{{p0}}</strong>’s composition with a run’s <strong>as-prepared</strong> values, so future batches target what actually worked. Pick the run to promote:</div> <div style=\"border:1px solid var(--border);border-radius:8px;padding:2px 10px;max-height:230px;overflow:auto\">{{p1}}</div> <div style=\"font-size:11.5px;color:var(--text-muted);margin-top:9px;line-height:1.5\">The formula’s current composition is replaced (batch-only deviation notes stripped). Other batches / samples keep referencing the same recipe, which now matches the promoted run.</div>", p0: esc(formula.name), p1: rows }) : (`<div style="font-size:13px;color:var(--text);line-height:1.6;margin-bottom:10px">Overwrite <strong>${esc(formula.name)}</strong>’s composition with a run’s <strong>as-prepared</strong> values, so future batches target what actually worked. Pick the run to promote:</div>
     <div style="border:1px solid var(--border);border-radius:8px;padding:2px 10px;max-height:230px;overflow:auto">${rows}</div>
     <div style="font-size:11.5px;color:var(--text-muted);margin-top:9px;line-height:1.5">The formula’s current composition is replaced (batch-only deviation notes stripped). Other batches / samples keep referencing the same recipe, which now matches the promoted run.</div>`)),
    () => {
      const sel = document.querySelector('input[name=bcpromote]:checked');
      const id = sel ? sel.value : champId;
      const before = JSON.stringify(formula.composition || []);
      if (typeof syncProposalFromBatch === 'function') syncProposalFromBatch(id, true);
      const uid = (db.batches.find(b => b.id === id) || {}).uid || 'run';
      if (typeof toast === 'function') toast(JSON.stringify(formula.composition || []) === before ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.message.toast.3fb55f8d07", { defaultValue: "{{p0}} already matches {{p1}}.", p0: uid, p1: formula.name }) : (`${uid} already matches ${formula.name}.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.message.toast.006fa6acd2", { defaultValue: "Promoted {{p0}} to {{p1}}.", p0: uid, p1: formula.name }) : (`Promoted ${uid} to ${formula.name}.`)));
      _bcRerender();
    }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.dialog.modal.94ba38926e", { defaultValue: "Promote" }) : ('Promote')));
}

// ---- Render (Compare tab body — no outer card; the shell provides it) ----
function _batchCompareHtml(ids) {
  const batches = ids.map(id => db.batches.find(b => b.id === id)).filter(Boolean);
  if (batches.length < 2) {
    return `<div style="padding:34px 24px;text-align:center;color:var(--text-muted);font-size:13px;line-height:1.7">
      <div style="font-size:22px;margin-bottom:6px"><span class="fl-compare" aria-hidden="true"></span></div>
      Compare needs <strong>2 or more batches</strong>.<br>Close this, tick the batches you want to compare in the list, then hit the blue <strong>Compare</strong> button.
    </div>`;
  }

  const compMode = (_bcCompMode === 'amount') ? 'amount' : 'pct';
  const _ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const money = v => (v == null ? '—' : (typeof formatMoney === 'function' ? formatMoney(v, _ccy) : ('$' + (+v).toFixed(2))));
  const fmtAmt = v => (+v).toLocaleString(undefined, { maximumFractionDigits: 4 });

  // Per-batch derived data (compute once).
  const cols = batches.map(b => {
    const f = db.formulations.find(x => x.id === b.formulationId) || null;
    const actMap = _bcActualPctMap(b);
    const amtMap = _bcAmountMap(b);
    const mass = (typeof _batchActualMassKg === 'function') ? _batchActualMassKg(b) : null;
    let costPerKg = null;
    try { const c = (typeof computeBatchCost === 'function') ? computeBatchCost(b) : null; if (c && isFinite(c.perKg)) costPerKg = c.perKg; } catch (_) {}
    const hasActual = Array.isArray(b.actualComposition) && b.actualComposition.length > 0;
    return { b, f, actMap, amtMap, mass, costPerKg, yieldPct: _bcYieldPct(b), hasActual };
  });

  // Shared-formula reference: only when EVERY batch is the same formula.
  const fIds = new Set(batches.map(b => b.formulationId));
  const sharedFormula = (fIds.size === 1) ? cols[0].f : null;
  const proposed = sharedFormula ? _bcProposedPctMap(sharedFormula) : new Map();
  // Proposed column exists only in wt% mode with a shared formula (the proposal
  // is a wt% spec; there's no meaningful proposed *amount* across run sizes).
  const showProposed = (compMode === 'pct') && !!sharedFormula;
  const colsWithActuals = cols.filter(c => c.hasActual);

  // Ingredient rows for the active mode.
  let ingRows;
  if (compMode === 'amount') {
    const ingIds = new Set();
    cols.forEach(c => c.amtMap.forEach((_v, k) => ingIds.add(k)));
    ingRows = [...ingIds].map(ingId => {
      const present = colsWithActuals.filter(c => c.amtMap.has(ingId));
      const units = new Set(present.map(c => c.amtMap.get(ingId).unit || ''));
      const sameUnit = units.size === 1;
      const vals = present.map(c => c.amtMap.get(ingId).amount);
      const sev = (present.length >= 2 && sameUnit) ? _bcSpreadLevelRel(vals) : { level: 0, spread: 0 };
      return { ingId, name: (db.ingredients.find(i => i.id === ingId) || {}).name || ingId, sev, unit: sameUnit ? [...units][0] : null, prop: null };
    }).sort((a, b) => b.sev.level - a.sev.level || a.name.localeCompare(b.name));
  } else {
    const ingIds = new Set();
    proposed.forEach((_v, k) => ingIds.add(k));
    cols.forEach(c => c.actMap.forEach((_v, k) => ingIds.add(k)));
    ingRows = [...ingIds].map(ingId => {
      // Drift measured only across runs that CONTAIN the ingredient (else disjoint
      // cross-formula runs flag every row against an implied 0).
      const present = colsWithActuals.filter(c => c.actMap.has(ingId));
      const vals = present.map(c => c.actMap.get(ingId));
      const sev = present.length >= 2 ? _bcSpreadLevel(vals) : { level: 0, spread: 0 };
      return { ingId, name: (db.ingredients.find(i => i.id === ingId) || {}).name || ingId, sev, prop: proposed.has(ingId) ? proposed.get(ingId) : null };
    }).sort((a, b) => b.sev.level - a.sev.level || (b.prop || 0) - (a.prop || 0) || a.name.localeCompare(b.name));
  }

  // Sort the composition rows per the chosen order.
  const sortMode = (_bcSortBy === 'prop' && compMode === 'amount') ? 'drift' : _bcSortBy;
  if (sortMode === 'name') ingRows.sort((a, b) => a.name.localeCompare(b.name));
  else if (sortMode === 'prop') ingRows.sort((a, b) => (b.prop || 0) - (a.prop || 0) || a.name.localeCompare(b.name));
  else ingRows.sort((a, b) => b.sev.level - a.sev.level || (b.prop || 0) - (a.prop || 0) || a.name.localeCompare(b.name));

  const driftCount = ingRows.filter(r => r.sev.level >= 1).length;
  const shownRows = _bcDevOnly ? ingRows.filter(r => r.sev.level >= 1) : ingRows;

  // Outlier run: the run whose actual wt% is furthest (summed |Δ from cross-run
  // mean|) from the others. Only when 3+ runs have actuals AND one clearly leads
  // (>15% over the runner-up), so we don't flag when every run deviates equally.
  let outlierId = null, outlierUid = '';
  if (compMode === 'pct' && colsWithActuals.length >= 3) {
    const meanById = new Map();
    const union = new Set(); colsWithActuals.forEach(c => c.actMap.forEach((_v, k) => union.add(k)));
    union.forEach(id => { const p = colsWithActuals.filter(c => c.actMap.has(id)); if (p.length >= 2) meanById.set(id, p.reduce((s, c) => s + c.actMap.get(id), 0) / p.length); });
    const scores = colsWithActuals.map(c => { let s = 0; meanById.forEach((mean, id) => { if (c.actMap.has(id)) s += Math.abs(c.actMap.get(id) - mean); }); return { c, s }; }).sort((a, b) => b.s - a.s);
    if (scores.length >= 2 && scores[0].s > 0 && scores[0].s > scores[1].s * 1.15) { outlierId = scores[0].c.b.id; outlierUid = scores[0].c.b.uid || ''; }
  }

  // --- shared cell helpers ---
  // Build 31i: the shared comparison-table look (Compare Results / Formula
  // Compare): solid row backgrounds so the sticky label cell can inherit them —
  // drift tints (amber / red) over zebra rows — hairline row rules, quiet caps
  // section labels, and dark batch names (see #batch-compare-table in styles.css).
  const sevBg = lvl => lvl === 2 ? 'background:var(--dk-red-bg, #fef2f2)' : (lvl === 1 ? 'background:var(--dk-amber-bg, #fffbeb)' : '');
  let _zebra = 0;
  const zRow = (extra) => `class="bc-row${_zebra++ % 2 ? ' bc-band' : ''}"${extra ? ` style="${extra}"` : ''}`;
  const unitLbl = compMode === 'amount' ? '' : ' wt%';
  const sevBadge = sev => sev.level === 0 ? '' :
    `<span title="Spread across runs: ${fmtAmt(sev.spread)}${unitLbl}" style="margin-left:6px;font-size:10px;font-weight:700;color:${sev.level === 2 ? 'var(--dk-red-fg, #dc2626)' : 'var(--dk-amber-fg, #d97706)'}">±${fmtAmt(sev.spread)}</span>`;
  const th = (txt, key, align, extra) => `<th data-colkey="${key}" style="position:sticky;top:0;background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border);padding:9px 12px;text-align:${align || 'left'};font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;white-space:nowrap;z-index:2;${extra || ''}">${txt}</th>`;
  const rowLabelTd = (txt, sub, extra) => `<td style="position:sticky;left:0;background:inherit;box-shadow:inset -1px 0 0 var(--dk-line-soft, #eef1f5);padding:6px 12px;font-size:12.5px;font-weight:600;color:var(--text);white-space:nowrap;z-index:1;${extra || ''}">${txt}${sub ? `<div style="font-weight:400;font-size:11px;color:var(--text-muted)">${sub}</div>` : ''}</td>`;
  // The cell can only honor ONE sticky axis and top wins, so it pins vertically;
  // the label rides an inner sticky-LEFT span so it also stays in the frozen
  // first column when scrolled horizontally (the section rows only carry text in
  // the first column, so without this the label slides off-screen left).
  const sectionTr = (txt, span) => { _zebra = 0; return `<tr class="bc-sec"><td class="bc-section" colspan="${span}" style="background:var(--dk-surface, #fff);border-bottom:1px solid var(--border);color:var(--dk-muted, #64748b);font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;padding:12px 0 5px;position:sticky;z-index:3"><span style="position:sticky;left:0;display:inline-block;padding-left:12px">${txt}</span></td></tr>`; };
  // Every DATA cell is right-aligned (numbers, text, dates, badges) so each run
  // column reads as a clean right edge.
  const dcell = (inner, extra) => `<td style="padding:6px 12px;font-size:12.5px;font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right;${extra || ''}">${inner}</td>`;

  // --- per-value inner producers (return inner HTML, no <td>) ---
  const yieldInner = c => {
    if (c.yieldPct == null) return '<span style="color:var(--dk-faint, #94a3b8)">—</span>';
    const d = c.yieldPct - 100;
    const col = Math.abs(d) <= 2 ? '#16a34a' : (Math.abs(d) <= 8 ? '#d97706' : '#dc2626');
    return `<span style="font-weight:700;color:${col}">${c.yieldPct.toFixed(1)}%</span>`;
  };
  const pctInner = (c, ingId, propVal) => {
    if (!c.hasActual) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const v = c.actMap.get(ingId);
    if (v == null || v === 0) return '<span style="color:var(--dk-dim, #cbd5e1)">·</span>';
    let delta = '';
    if (propVal != null) { const d = v - propVal; if (Math.abs(d) >= 0.01) delta = ` <span style="font-size:10.5px;color:var(--dk-faint, #94a3b8)">${d > 0 ? '+' : ''}${d.toFixed(2)}</span>`; }
    return `${v.toFixed(2)}${delta}`;
  };
  const amtInner = (c, ingId) => {
    if (!c.hasActual) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const e = c.amtMap.get(ingId);
    if (!e) return '<span style="color:var(--dk-dim, #cbd5e1)">·</span>';
    return `${fmtAmt(e.amount)} <span translate="no" style="color:var(--dk-faint, #94a3b8);font-size:11px">${esc(e.unit || '')}</span>`;
  };
  const compInner = (c, r) => compMode === 'amount' ? amtInner(c, r.ingId) : pctInner(c, r.ingId, showProposed ? r.prop : null);

  // --- field descriptors (drive both orientations) ---
  const runFields = [
    { key: 'formula', label: 'Formula', inner: c => `<span style="color:var(--dk-muted, #64748b)">${esc((c.f && c.f.name) || c.b.formulationName || '—')}</span>` },
    { key: 'status', label: 'Status', inner: c => (typeof statusBadge === 'function') ? statusBadge(c.b.status) : esc(c.b.status || '—') },
    { key: 'target', label: 'Target', inner: c => c.b.targetQuantity != null ? `${esc(String(c.b.targetQuantity))} ${esc(c.b.unit || '')}` : '<span style="color:var(--dk-faint, #94a3b8)">—</span>' },
    { key: 'produced', label: 'Actual produced', sub: 'measured mass', inner: c => c.mass ? `${(+c.mass.amount).toLocaleString(undefined, { maximumFractionDigits: 3 })} ${esc(c.mass.unit)}` : '<span style="color:var(--dk-faint, #94a3b8)">—</span>' },
    { key: 'yield', label: 'Yield %', sub: 'actual ÷ target', inner: yieldInner },
    { key: 'cost', label: 'Cost / kg', inner: c => c.costPerKg == null ? '<span style="color:var(--dk-faint, #94a3b8)">—</span>' : money(c.costPerKg) },
    { key: 'prepared', label: 'Prepared', inner: c => esc(((typeof _fmtDateTime === 'function') ? _fmtDateTime(c.b.preparedDate, c.b.preparedTime) : c.b.preparedDate) || '—') },
    { key: 'preparedby', label: 'Prepared by', inner: c => esc(c.b.preparedBy || '—') },
  ].filter(fd => !(fd.key === 'cost' && (typeof flCostHidden === 'function' && flCostHidden())));   // 0267: no Cost / kg row for a Viewer with cost hidden
  const outlierIdx = outlierId ? cols.findIndex(c => c.b.id === outlierId) : -1;
  const sparkVals = r => cols.map(c => compMode === 'amount'
    ? (c.amtMap.has(r.ingId) ? c.amtMap.get(r.ingId).amount : null)
    : (c.actMap.has(r.ingId) ? c.actMap.get(r.ingId) : null));
  const compFields = shownRows.map(r => ({ key: 'ing:' + r.ingId, ingId: r.ingId, name: r.name, sev: r.sev, prop: r.prop, spark: _bcSparkline(sparkVals(r), r.sev.level, outlierIdx), inner: c => compInner(c, r) }));

  // outlier badge + no-actuals tag fragments
  const outlierTag = '<div style="margin-top:3px;font-size:10px;font-weight:700;color:var(--dk-red-fg, #dc2626);text-transform:none;letter-spacing:0" title="Furthest from the other runs — the biggest outlier by summed |Δ from the cross-run mean|.">⚑ outlier run</div>';
  const noActTag = '<div style="margin-top:3px;font-size:10px;font-weight:600;color:var(--dk-amber-fg, #d97706);text-transform:none;letter-spacing:0" title="No as-prepared composition logged, so composition cells are blank. Open the batch to record what was actually mixed."><span class="fl-warn" aria-hidden="true"></span> no as-prepared logged</div>';
  const batchIdentity = c => `<a class="bc-head-link" href="#" onclick="_batchCompareDrillIn('${c.b.id}');return false" style="font-weight:700;font-size:12.5px;text-decoration:none">${esc(c.b.uid || c.b.id)}</a>
    <div style="font-size:11px;color:var(--text-muted);margin-top:1px;white-space:normal">${esc((c.f && c.f.name) || c.b.formulationName || '—')}</div>
    <div style="margin-top:4px">${(typeof statusBadge === 'function') ? statusBadge(c.b.status) : esc(c.b.status || '')}</div>
    ${c.b.id === outlierId ? outlierTag : ''}${!c.hasActual ? noActTag : ''}`;

  // QC results, latest per parameter (DF-1216 follow-up, Jun: "yes"): a pilot and its scale-up compared on what was
  // measured, not only on the recipe (viscosity 1480 cP vs 940 never showed here). The batch card's own rollup, so a
  // reading a retest or a later rework replaced doesn't count. A change of 10% or more from the first run is amber.
  const _resOf = c => {
    const sm = typeof _batchTestSummary === 'function' ? _batchTestSummary(c.b.id, false) : null;
    const m = new Map();
    ((sm && sm.paramSummaries) || []).forEach(ps => { if (ps && ps.latest && Number.isFinite(ps.latest.value)) m.set(ps.name + (ps.cond ? ' · ' + ps.cond : ''), ps); });
    return m;
  };
  const resMaps = cols.map(_resOf);
  const resKeys = [];
  resMaps.forEach(m => m.forEach((_, k) => { if (!resKeys.includes(k)) resKeys.push(k); }));
  const _num = v => String(+(+v).toPrecision(4));
  const resInner = (ci, k) => {
    const ps = resMaps[ci].get(k);
    if (!ps) return '<span style="color:var(--dk-dim, #cbd5e1)">·</span>';
    const v = ps.latest.value, u = ps.unit ? ` <span translate="no" style="color:var(--dk-faint, #94a3b8);font-size:11px">${esc(ps.unit)}</span>` : '';
    const first = resMaps.map(x => x.get(k)).find(Boolean);
    const d = first && first !== ps && first.latest.value ? (v - first.latest.value) / Math.abs(first.latest.value) * 100 : null;
    const dTxt = d != null && Math.abs(d) >= 0.5 ? ` <span style="font-size:10.5px;color:${Math.abs(d) >= 10 ? 'var(--dk-amber-fg, #b45309);font-weight:600' : 'var(--dk-faint, #94a3b8)'}">${d > 0 ? '+' : ''}${d.toFixed(0)}%</span>` : '';
    const fail = ps.pf === 'fail' ? 'color:var(--dk-red-fg, #dc2626);font-weight:700' : '';
    return `<span style="${fail}">${_num(v)}</span>${u}${dTxt}`;
  };
  const resFields = resKeys.map(k => ({ key: 'res:' + k, label: k }));
  const sectionLabel = compMode === 'amount' ? 'Composition — amount (as entered)' : 'Composition — actual wt%' + (showProposed ? ' (Δ vs proposed)' : '');

  // ---- build the table (either orientation) ----
  let tableInner;
  if (_bcTranspose) {
    // Runs as ROWS, fields as COLUMNS.
    const compHdr = compFields.map((f, i) => th(
      `${esc(f.name)}${sevBadge(f.sev)}${showProposed && f.prop != null ? `<div style="font-weight:400;text-transform:none;letter-spacing:0;color:var(--dk-muted, #64748b)">prop ${f.prop.toFixed(2)}</div>` : ''}${f.spark ? `<div style="margin-top:2px">${f.spark}</div>` : ''}`,
      'ing:' + f.ingId, 'right', `min-width:88px;${sevBg(f.sev.level)}${i === 0 ? ';border-left:2px solid var(--border)' : ''}`)).join('');
    const runHdr = runFields.map(f => th(f.label, 'f:' + f.key, 'right', 'min-width:96px')).join('');
    const resHdr = resFields.map((f, i) => th(esc(f.label), f.key, 'right', `min-width:96px${i === 0 ? ';border-left:2px solid var(--border)' : ''}`)).join('');
    const head = `<tr>${th('Run', 'run', 'left', 'min-width:150px;left:0;z-index:4')}${runHdr}${compHdr}${resHdr}</tr>`;
    const bl = (i) => i === 0 ? 'border-left:2px solid var(--border);' : '';
    const propRow = showProposed
      ? `<tr ${zRow()}>${rowLabelTd('Proposed', 'formula target')}${runFields.map(() => dcell('')).join('')}${compFields.map((f, i) => dcell(f.prop != null ? `<span style="color:var(--dk-muted, #64748b);font-weight:600">${f.prop.toFixed(2)}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>', bl(i))).join('')}${resFields.map((f, i) => dcell('', bl(i))).join('')}</tr>`
      : '';
    const bodyRows = cols.map(c => `<tr ${zRow(c.b.id === outlierId ? 'background:var(--dk-red-bg, #fef2f2)' : '')}>${rowLabelTd(batchIdentity(c))}${runFields.map(f => dcell(f.inner(c))).join('')}${compFields.map((f, i) => dcell(f.inner(c), bl(i))).join('')}${resFields.map((f, i) => dcell(resInner(cols.indexOf(c), f.label), bl(i))).join('')}</tr>`).join('');
    tableInner = `<thead>${head}</thead><tbody>${propRow}${bodyRows}</tbody>`;
  } else {
    // Fields as ROWS, runs as COLUMNS (default).
    const totalCols = 1 + (showProposed ? 1 : 0) + cols.length;
    const headRow = `<tr>${th('Field', 'field', 'left', 'left:0;z-index:4')}${showProposed ? th('Proposed', 'proposed', 'right') : ''}${cols.map(c => th(
      `<div style="text-transform:none;letter-spacing:0">${batchIdentity(c)}</div>`, 'b:' + c.b.id, 'right', `min-width:150px;${c.b.id === outlierId ? 'box-shadow:inset 0 -3px 0 #dc2626;' : ''}`)).join('')}</tr>`;
    const runRows = [
      sectionTr('Run', totalCols),
      ...runFields.map(f => `<tr ${zRow()}>${rowLabelTd(f.label, f.sub)}${showProposed ? dcell('') : ''}${cols.map(c => dcell(f.inner(c))).join('')}</tr>`),
    ].join('');
    let compRows;
    if (!ingRows.length) compRows = sectionTr(sectionLabel, totalCols) + `<tr><td colspan="${totalCols}" style="padding:18px 12px;color:var(--dk-faint, #94a3b8)">No as-prepared composition logged on the selected batches yet.</td></tr>`;
    else if (!shownRows.length) compRows = sectionTr(sectionLabel, totalCols) + `<tr><td colspan="${totalCols}" style="padding:18px 12px;color:var(--dk-green-fg, #16a34a)">✓ No deviating ingredients — every ingredient is consistent across the runs. Uncheck “Deviations only” to see them all.</td></tr>`;
    else compRows = sectionTr(sectionLabel, totalCols) + compFields.map(f => `<tr ${zRow(sevBg(f.sev.level))}>${rowLabelTd(esc(f.name) + sevBadge(f.sev) + (f.spark ? ` <span style="margin-left:4px">${f.spark}</span>` : ''))}${showProposed ? dcell(f.prop != null ? `<span style="color:var(--dk-muted, #64748b);font-weight:600">${f.prop.toFixed(2)}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>') : ''}${cols.map(c => dcell(f.inner(c))).join('')}</tr>`).join('');
    const resRows = resFields.length
      ? sectionTr('Results · latest (Δ vs first run)', totalCols) + resFields.map(f => `<tr ${zRow()}>${rowLabelTd(esc(f.label))}${showProposed ? dcell('') : ''}${cols.map((c, ci) => dcell(resInner(ci, f.label))).join('')}</tr>`).join('')
      : '';
    tableInner = `<thead>${headRow}</thead><tbody>${runRows}${compRows}${resRows}</tbody>`;
  }

  // Reproducibility summary chip
  let summary;
  if (colsWithActuals.length < 2) summary = `<span style="color:var(--dk-amber-fg, #d97706)"><span class="fl-warn" aria-hidden="true"></span> Only ${colsWithActuals.length} of ${cols.length} selected batches have actual composition logged — reproducibility needs 2+.</span>`;
  else if (driftCount > 0) summary = `<span style="font-weight:600;color:var(--dk-amber-fg, #b45309)">${driftCount} ingredient${driftCount === 1 ? '' : 's'} drift</span> across the ${colsWithActuals.length} runs (highlighted below).`;
  else if (sharedFormula) summary = `<span style="color:var(--dk-green-fg, #16a34a);font-weight:600">✓ Runs are consistent</span> — no ingredient drifts beyond tolerance across the ${colsWithActuals.length} runs.`;
  else summary = `Comparing ${colsWithActuals.length} runs — drift is measured only for ingredients shared by 2+ runs.`;
  if (outlierId) summary += ` · <span style="color:var(--dk-red-fg, #dc2626);font-weight:600">⚑ ${esc(outlierUid)} is the biggest outlier.</span>`;

  const scopeNote = showProposed
    ? `All ${cols.length} runs of <strong>${esc(sharedFormula.name)}</strong> — the Proposed column is the formula's intended wt%; each run cell shows its Δ.`
    : (sharedFormula
      ? (compMode === 'amount'
        ? `All ${cols.length} runs of <strong>${esc(sharedFormula.name)}</strong> — amounts as entered (not size-normalized). Switch to wt% to compare runs of different sizes against the proposal.`
        : `All ${cols.length} runs of <strong>${esc(sharedFormula.name)}</strong>.`)
      : `<span style="color:var(--dk-amber-fg, #d97706)"><span class="fl-warn" aria-hidden="true"></span> Selection spans ${fIds.size} formulas — no single Proposed reference; comparing actuals only.</span>`);

  const modeToggle = `<span class="asm-toggle-group stab-seg" role="group" aria-label="Composition value mode">
    <button class="asm-toggle${compMode === 'pct' ? ' on' : ''}" aria-pressed="${compMode === 'pct'}" onclick="_bcSetCompMode('pct')" data-tip="Normalized for batch size (best for reproducibility)">wt%</button>
    <button class="asm-toggle${compMode === 'amount' ? ' on' : ''}" aria-pressed="${compMode === 'amount'}" onclick="_bcSetCompMode('amount')" data-tip="What each run actually weighed, as entered">Amount</button>
  </span>`;
  const sortSelect = `<label style="font-size:12px;color:var(--text-muted);display:inline-flex;align-items:center;gap:5px">Sort
    <select onchange="_bcSetSortBy(this.value)" style="padding:3px 6px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:inherit">
      <option value="drift"${_bcSortBy === 'drift' ? ' selected' : ''}>Drift (most first)</option>
      <option value="name"${_bcSortBy === 'name' ? ' selected' : ''}>Name (A–Z)</option>
      <option value="prop"${_bcSortBy === 'prop' ? ' selected' : ''}${compMode === 'amount' ? ' disabled' : ''}>Proposed (high→low)</option>
    </select></label>`;
  const devOnlyChk = `<label class="stab-check" data-tip="Only ingredients that drift across the runs"><input type="checkbox" ${_bcDevOnly ? 'checked' : ''} onchange="_bcToggleDevOnly(this.checked)"><span>Deviations only</span></label>`;
  const transposeChk = `<label class="stab-check" data-tip="Runs as rows, fields as columns"><input type="checkbox" ${_bcTranspose ? 'checked' : ''} onchange="_bcToggleTranspose(this.checked)"><span>Transpose</span></label>`;
  // Promote a run's as-prepared composition to the shared formula (Pro-style
  // write-back). Only when all runs share one formula and at least one has actuals.
  const promoteBtn = (sharedFormula && colsWithActuals.length >= 1)
    ? `<button class="btn btn-secondary btn-sm" onclick="_bcPromoteToFormula()" title="Overwrite ${esc(sharedFormula.name)}'s composition with a run's as-prepared values (defaults to the most consistent run). Future batches will target it.">⇧ Promote to formula…</button>`
    : '';

  return `<div style="padding:10px 18px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #fafafa);font-size:12.5px;display:flex;flex-direction:column;gap:3px">
      <div><span style="color:var(--text-muted)">Reproducibility · ${cols.length} runs — </span>${summary}</div>
      <div style="font-size:11.5px;color:var(--text-muted)">${scopeNote}</div>
    </div>
    <div style="padding:8px 18px;border-bottom:1px solid var(--border);display:flex;gap:14px;align-items:center;flex-wrap:wrap">
      <span style="font-size:10.5px;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em;font-weight:700">Composition</span>
      ${modeToggle}
      ${sortSelect}
      ${devOnlyChk}
      ${transposeChk}
      <span style="flex:1"></span>
      <span style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-right:4px">Drag a column edge to resize</span>
      ${promoteBtn}
    </div>
    <div class="bc-scroll" style="overflow:auto">
      <table style="border-collapse:collapse;width:100%" id="batch-compare-table">${tableInner}</table>
    </div>`;
}

// ============================================================
// PIVOT TAB — production / operations analytics over batches.
// Group by formula / status / month / preparer / project × a batch-native
// metric (count, avg yield %, total produced, avg cost, samples, tests).
// ============================================================
let _bpGroupBy = 'formula';
let _bpMetric = 'count';
let _bpScope = 'selected';   // 'all' | 'selected' — defaults to the selection; _bpScopedBatches falls back to All when nothing is selected
let _bpProducedMode = 'measured';  // 'measured' | 'planned' — 'planned' also counts Completed batches with no measurement at their target batch size (estimated)
let _bpChartOpen   = true;   // pivot donut (additive metrics only) below the table
let _bpChartLabels = false;  // chart option: category names ON the slices (off by default — names live in the legend)
let _bpChartValues = true;   // chart option: value numbers on the chart
let _bpChartPct    = true;   // chart option: share % on the chart
function _bpLoadChartPrefs() {
  if (typeof pivotChartPrefs !== 'function') return false;
  const p = pivotChartPrefs('batch', { open: true, labels: false, values: true, pct: true });
  const changed = p.open !== _bpChartOpen || p.labels !== _bpChartLabels || p.values !== _bpChartValues || p.pct !== _bpChartPct;
  _bpChartOpen = !!p.open; _bpChartLabels = !!p.labels; _bpChartValues = !!p.values; _bpChartPct = !!p.pct;
  return changed;
}
function _bpSaveChartPrefs() {
  if (typeof pivotChartPrefsSave === 'function') pivotChartPrefsSave('batch', { open: _bpChartOpen, labels: _bpChartLabels, values: _bpChartValues, pct: _bpChartPct });
}
try { _bpLoadChartPrefs(); } catch (_) {}
try {
  if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () {
    if (_bpLoadChartPrefs() && typeof _renderBatchAnalysis === 'function' && document.getElementById('batch-analysis-panel')) _renderBatchAnalysis();
  });
} catch (_) {}

function _bpSet(kind, v) {
  if (kind === 'group') _bpGroupBy = v;
  else if (kind === 'metric') _bpMetric = v;
  else if (kind === 'scope') { if (_bpScope === v) return; _bpScope = v; }
  else if (kind === 'produced') { if (_bpProducedMode === v) return; _bpProducedMode = v; }
  _renderBatchAnalysis();
}

// Produced mass a batch contributes to "Total produced", honoring _bpProducedMode.
// Measured mass always counts. In 'planned' mode, a Completed batch with NO measured
// mass falls back to its target batch size (an estimate of what it made). Non-Completed
// or target-less batches contribute nothing. Returns kg (number) or null.
function _bpProducedKg(b) {
  const m = (typeof _batchActualMassKg === 'function') ? _batchActualMassKg(b) : null;
  if (m && isFinite(m.kg)) return m.kg;
  if (_bpProducedMode === 'planned' && b && b.status === 'Completed') {
    const t = (typeof _bcTargetKg === 'function') ? _bcTargetKg(b) : null;
    if (t != null && isFinite(t) && t > 0) return t;
  }
  return null;
}

function _bpScopedBatches() {
  const sel = Array.isArray(_batchSelectedIds) ? _batchSelectedIds : [];
  if (_bpScope === 'selected' && sel.length) { const s = new Set(sel); return db.batches.filter(b => s.has(b.id)); }
  return db.batches;
}
// Human label for a group-by key, incl. dynamic custom-field dimensions ("cf:<name>").
function _bpGroupLabel(g) { return _BP_GROUPS[g] || (g && g.startsWith('cf:') ? g.slice(3) : g); }
// Distinct custom-field names across the parent formulas of the scoped batches.
function _bpCustomFieldNames() {
  const names = new Set();
  _bpScopedBatches().forEach(b => {
    const f = db.formulations.find(x => x.id === b.formulationId);
    (f && f.customFields || []).forEach(cf => { const n = cf && String(cf.name || '').trim(); if (n) names.add(n); });
  });
  return [...names].sort((a, b) => a.localeCompare(b));
}
function _bpGroupKey(b, groupBy) {
  if (groupBy === 'status') return b.status || '(no status)';
  if (groupBy === 'month') return (b.preparedDate || '').slice(0, 7) || '(no date)';
  if (groupBy === 'preparedBy') return b.preparedBy || '(unknown)';
  if (groupBy === 'project') { const f = db.formulations.find(x => x.id === b.formulationId); const p = f && (db.projects || []).find(pp => pp.id === f.projectId); return p ? (p.name || '(project)') : '(no project)'; }
  // Family / Owner / Regulatory Category and custom fields are formula-level — a
  // batch inherits them from its parent formula (same pattern as Project).
  if (groupBy === 'family' || groupBy === 'owner' || groupBy === 'regulatoryCategory') {
    const f = db.formulations.find(x => x.id === b.formulationId);
    return (f && (f[groupBy] || '').trim()) || `(no ${_bpGroupLabel(groupBy).toLowerCase()})`;
  }
  if (groupBy && groupBy.startsWith('cf:')) {
    const name = groupBy.slice(3);
    const f = db.formulations.find(x => x.id === b.formulationId);
    const cf = f && (f.customFields || []).find(c => c && c.name === name);
    return (cf && String(cf.value == null ? '' : cf.value).trim()) || '(none)';
  }
  return b.formulationName || (db.formulations.find(f => f.id === b.formulationId) || {}).name || '(no formula)';
}
function _bpBatchTestCount(b) {
  const sIds = new Set((db.samples || []).filter(s => s.batchId === b.id).map(s => s.id));
  return (db.testResults || []).filter(t => sIds.has(t.sampleId)).length;
}
function _bpMetricVal(bs, metric) {
  if (metric === 'count') return bs.length;
  if (metric === 'avg_yield') { const ys = bs.map(_bcYieldPct).filter(v => v != null); return ys.length ? +(ys.reduce((a, b) => a + b, 0) / ys.length).toFixed(1) : null; }
  if (metric === 'total_produced') { let kg = 0, any = false; bs.forEach(b => { const v = _bpProducedKg(b); if (v != null && isFinite(v)) { kg += v; any = true; } }); return any ? +kg.toFixed(3) : null; }
  if (metric === 'avg_cost') { const cs = bs.map(b => { try { const c = (typeof computeBatchCost === 'function') ? computeBatchCost(b) : null; return (c && isFinite(c.total)) ? c.total : null; } catch (_) { return null; } }).filter(v => v != null); return cs.length ? +(cs.reduce((a, b) => a + b, 0) / cs.length).toFixed(2) : null; }
  if (metric === 'total_cost') { let sum = 0, any = false; bs.forEach(b => { try { const c = (typeof computeBatchCost === 'function') ? computeBatchCost(b) : null; if (c && isFinite(c.total)) { sum += c.total; any = true; } } catch (_) {} }); return any ? +sum.toFixed(2) : null; }
  if (metric === 'total_samples') return bs.reduce((s, b) => s + (db.samples || []).filter(sm => sm.batchId === b.id).length, 0);
  if (metric === 'total_tests') return bs.reduce((s, b) => s + _bpBatchTestCount(b), 0);
  return 0;
}
const _BP_METRICS = { count: 'Batch count', total_produced: 'Total produced', avg_yield: 'Avg yield %', total_cost: 'Total cost', avg_cost: 'Avg cost / batch', total_samples: 'Total samples', total_tests: 'Total tests' };
// Grouped for the Value picker (order + optgroup headings). Every key here must
// exist in _BP_METRICS; _BP_METRICS remains the flat key→label lookup.
const _BP_METRIC_GROUPS = [
  ['Output', ['count', 'total_produced', 'avg_yield']],
  ['Cost', ['total_cost', 'avg_cost']],
  ['Activity', ['total_samples', 'total_tests']],
];
const _BP_GROUPS = { formula: 'Formula', status: 'Status', month: 'Month', preparedBy: 'Prepared by', project: 'Project', family: 'Family', owner: 'Owner', regulatoryCategory: 'Regulatory Category' };
function _bpFmt(v, metric) {
  if (v == null) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  const _ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  if (metric === 'avg_yield') return v.toFixed(1) + '%';
  if (metric === 'total_produced') return (+v).toLocaleString(undefined, { maximumFractionDigits: 3 }) + ' kg';
  if (metric === 'avg_cost' || metric === 'total_cost') return (typeof formatMoney === 'function') ? formatMoney(v, _ccy) : ('$' + (+v).toFixed(2));
  return (+v).toLocaleString();
}

// Short numeric label for on-bar text (no units, currency symbol kept).
function _bpFmtShort(v, metric) {
  if (v == null) return '';
  if (metric === 'avg_yield') return Math.round(v) + '%';
  if (metric === 'avg_cost' || metric === 'total_cost') { const _ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD'; return (typeof formatMoney === 'function') ? formatMoney(Math.round(v), _ccy) : ('$' + Math.round(v)); }
  if (metric === 'total_produced') return (+v >= 1000 ? (+v / 1000).toFixed(1) + 't' : Math.round(v) + '');
  return (+v).toLocaleString();
}

// Drill-down: clicking a group row that maps to a list filter (formula / status /
// prepared-by) closes the panel, applies that filter, and shows the list. It
// pushes a history entry carrying the PRE-drill filter + pivot state so Back
// reopens the Pivot exactly as it was (renderBatches restores it — see there).
function _bpDrillDown(groupBy, key) {
  if (!['formula', 'status', 'preparedBy', 'project'].includes(groupBy)) return;
  if (typeof _batchFilters === 'undefined') return;
  const prevReturn = { group: _bpGroupBy, metric: _bpMetric, scope: _bpScope, filters: { status: [..._batchFilters.status], formulationId: [..._batchFilters.formulationId], preparedBy: [..._batchFilters.preparedBy] } };
  // Apply the drill filter.
  _batchFilters.status.clear(); _batchFilters.formulationId.clear(); _batchFilters.preparedBy.clear();
  if (groupBy === 'status') _batchFilters.status.add(key);
  else if (groupBy === 'preparedBy') _batchFilters.preparedBy.add(key);
  // Project has no dedicated batch filter — expand it to the formulas it contains.
  else if (groupBy === 'formula' || groupBy === 'project') _bpScopedBatches().filter(b => _bpGroupKey(b, groupBy) === key).forEach(b => { if (b.formulationId) _batchFilters.formulationId.add(b.formulationId); });
  if (typeof _batchFilterRowVisible !== 'undefined') _batchFilterRowVisible = true;
  if (typeof _persistBatchFilters === 'function') _persistBatchFilters();
  // Close the panel FIRST (it strips reopen params), THEN stamp _bpReturn onto the
  // current params so navigate() pushes it as the history entry Back restores.
  closeBatchCompare();
  _currentParams = { ...(_currentParams || {}), _bpReturn: prevReturn };
  // navigate lands on a plain filtered list (no _bpReturn) so a later fresh visit won't reopen.
  if (typeof navigate === 'function') navigate('batches', { viewMode: (typeof _batchViewMode !== 'undefined' ? _batchViewMode : undefined) });
  else if (typeof renderBatches === 'function') renderBatches();
}

// Compact inline bar chart of the current metric aggregated by month.
function _bpTrendHtml(batches, metric) {
  const byMonth = {};
  batches.forEach(b => { const m = (b.preparedDate || '').slice(0, 7); if (m) (byMonth[m] = byMonth[m] || []).push(b); });
  const months = Object.keys(byMonth).sort();
  if (months.length < 2) return '';
  const vals = months.map(m => ({ m, v: _bpMetricVal(byMonth[m], metric) }));
  const max = Math.max(...vals.map(v => v.v == null ? 0 : v.v), 1);
  const slot = 54, W = Math.max(320, months.length * slot), H = 96, padB = 24, padT = 14;
  const bw = Math.min(38, slot * 0.62);
  const bars = vals.map((v, i) => {
    const x = (i + 0.5) * (W / months.length);
    const h = v.v == null ? 0 : (v.v / max) * (H - padB - padT);
    const y = H - padB - h;
    const lbl = v.m.slice(5) + '/' + v.m.slice(2, 4);
    return `<rect x="${(x - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="2" fill="var(--primary)"><title>${esc(v.m)}: ${_bpFmt(v.v, metric).replace(/<[^>]+>/g, '')}</title></rect>
      <text x="${x.toFixed(1)}" y="${(H - padB + 13).toFixed(1)}" text-anchor="middle" font-size="9" fill="#94a3b8">${lbl}</text>
      <text x="${x.toFixed(1)}" y="${(y - 3).toFixed(1)}" text-anchor="middle" font-size="9" fill="#64748b" font-weight="600">${_bpFmtShort(v.v, metric)}</text>`;
  }).join('');
  return `<div style="padding:10px 18px;border-bottom:1px solid var(--border);overflow-x:auto">
    <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;font-weight:600;margin-bottom:2px">${_BP_METRICS[metric]} by month</div>
    <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">${bars}</svg>
  </div>`;
}

// Explanatory caption under the pivot controls for the "Total produced" metric:
// says what it measures, how many batches are excluded, and (in 'planned' mode)
// how many Completed batches are folded in at target size. '' for other metrics.
function _bpProducedNote(batches) {
  if (_bpMetric !== 'total_produced') return '';
  const N = batches.length;
  if (!N) return '';
  let measured = 0, plannable = 0;
  batches.forEach(b => {
    const m = (typeof _batchActualMassKg === 'function') ? _batchActualMassKg(b) : null;
    if (m && isFinite(m.kg)) { measured++; return; }
    const t = (typeof _bcTargetKg === 'function') ? _bcTargetKg(b) : null;
    if (b.status === 'Completed' && t != null && isFinite(t) && t > 0) plannable++;
  });
  const missing = N - measured;
  const parts = ['<strong>Total produced</strong> sums measured finished mass — from a logged yield, as-prepared amounts, or measured volume × density.'];
  if (_bpProducedMode === 'measured') {
    if (missing > 0) {
      parts.push(`${missing} of ${N} ${missing === 1 ? 'batch has' : 'batches have'} none logged, so ${missing === 1 ? "it's" : "they're"} excluded.`);
      if (plannable > 0) parts.push(`<button onclick="_bpSet('produced','planned')" style="background:none;border:0;padding:0;color:var(--primary);font:inherit;font-size:11.5px;cursor:pointer;text-decoration:underline">Include ${plannable} Completed ${plannable === 1 ? 'batch' : 'batches'} at planned size →</button>`);
    }
  } else {
    if (plannable > 0) parts.push(`Includes ${plannable} Completed ${plannable === 1 ? 'batch' : 'batches'} with no measurement, counted at planned batch size <em>(estimated)</em>.`);
    const stillOut = missing - plannable;
    if (stillOut > 0) parts.push(`${stillOut} ${stillOut === 1 ? 'batch is' : 'batches are'} still excluded (not Completed, or no target size).`);
  }
  return `<div style="padding:8px 18px;font-size:11.5px;color:var(--text-muted);background:var(--dk-subtle, #fbfcfe);border-bottom:1px solid var(--border);line-height:1.55">${parts.join(' ')}</div>`;
}

function _batchPivotHtml() {
  const groupBy = _bpGroupBy, metric = _bpMetric;
  const batches = _bpScopedBatches();
  const groups = {};
  batches.forEach(b => { const k = _bpGroupKey(b, groupBy); (groups[k] = groups[k] || []).push(b); });
  const rows = Object.entries(groups).map(([key, bs]) => ({ key, bs, value: _bpMetricVal(bs, metric) }))
    .sort((a, b) => (b.value == null ? -Infinity : b.value) - (a.value == null ? -Infinity : a.value) || a.key.localeCompare(b.key));
  // "Share" only means something for additive metrics (counts / totals), not averages.
  const additive = (metric === 'count' || metric === 'total_produced' || metric === 'total_cost' || metric === 'total_samples' || metric === 'total_tests');
  const total = (additive && rows.some(r => r.value != null)) ? rows.reduce((s, r) => s + (r.value || 0), 0) : null;
  const maxVal = Math.max(...rows.map(r => (r.value == null ? 0 : r.value)), 1);

  const selN = Array.isArray(_batchSelectedIds) ? _batchSelectedIds.length : 0;
  const scopeToggle = selN ? `<div class="asm-toggle-group" role="group" aria-label="Scope" style="display:inline-flex;margin:0" title="Aggregate your ${selN} selected batches or every batch.">
      <button class="asm-toggle${_bpScope === 'selected' ? ' on' : ''}" onclick="_bpSet('scope','selected')" style="white-space:nowrap">Selected (${selN})</button>
      <button class="asm-toggle${_bpScope !== 'selected' ? ' on' : ''}" onclick="_bpSet('scope','all')" style="white-space:nowrap">All (${db.batches.length})</button>
    </div>` : '';
  const sel = (cur, v) => cur === v ? ' selected' : '';
  const _bpCfs = _bpCustomFieldNames();
  const _bpCfOpts = _bpCfs.length ? `<optgroup label="Custom fields">${_bpCfs.map(n => `<option value="cf:${esc(n)}"${sel(groupBy, 'cf:' + n)}>${esc(n)}</option>`).join('')}</optgroup>` : '';
  const groupSel = `<label style="font-size:12px;color:var(--text-muted);display:inline-flex;align-items:center;gap:5px;white-space:nowrap">Group by
    <select onchange="_bpSet('group',this.value)" style="padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:12.5px;font-family:inherit">
      ${Object.entries(_BP_GROUPS).map(([k, l]) => `<option value="${k}"${sel(groupBy, k)}>${l}</option>`).join('')}${_bpCfOpts}
    </select></label>`;
  const metricSel = `<label style="font-size:12px;color:var(--text-muted);display:inline-flex;align-items:center;gap:5px;white-space:nowrap">Value
    <select onchange="_bpSet('metric',this.value)" style="padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:12.5px;font-family:inherit">
      ${_BP_METRIC_GROUPS.filter(([g]) => !(g === 'Cost' && (typeof flCostHidden === 'function' && flCostHidden()))).map(([g, keys]) => `<optgroup label="${g}">${keys.map(k => `<option value="${k}"${sel(metric, k)}>${_BP_METRICS[k]}</option>`).join('')}</optgroup>`).join('')}
    </select></label>`;
  // Only "Total produced" has a measured-vs-planned choice; the other metrics don't.
  const producedToggle = (metric === 'total_produced') ? `<div class="asm-toggle-group" role="group" aria-label="Produced basis" style="display:inline-flex;margin:0" title="Measured: batches with a logged yield, as-prepared amounts or volume × density. + planned: also Completed batches at target size.">
      <button class="asm-toggle${_bpProducedMode === 'measured' ? ' on' : ''}" onclick="_bpSet('produced','measured')" style="white-space:nowrap">Measured</button>
      <button class="asm-toggle${_bpProducedMode === 'planned' ? ' on' : ''}" onclick="_bpSet('produced','planned')" style="white-space:nowrap">+ planned</button>
    </div>` : '';

  const th = (txt, align) => `<th style="position:sticky;top:0;background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border);padding:9px 12px;text-align:${align || 'left'};font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;white-space:nowrap;z-index:2">${txt}</th>`;
  const drillable = ['formula', 'status', 'preparedBy', 'project'].includes(groupBy);
  const body = rows.length ? rows.map(r => {
    const share = (additive && total) ? (r.value || 0) / total * 100 : null;
    const barW = Math.max(2, ((r.value == null ? 0 : r.value) / maxVal) * 100);
    const drill = drillable ? ` onclick="_bpDrillDown('${groupBy}',${JSON.stringify(r.key).replace(/"/g, '&quot;')})" style="cursor:pointer" title="Filter the batch list to this group" class="bp-drill-row" data-return-flash data-row-id="${esc('bp-' + r.key)}"` : '';   // Back reopens the pivot and flashes this row (26 Oct)
    return `<tr${drill}>
      <td style="padding:7px 12px;font-size:12.5px;font-weight:600;color:${drillable ? 'var(--primary)' : 'var(--text)'};white-space:nowrap">${esc(r.key)}<span style="font-weight:400;color:var(--text-muted);margin-left:7px">${r.bs.length} batch${r.bs.length === 1 ? '' : 'es'}</span>${drillable ? '<span style="color:var(--dk-dim, #cbd5e1);margin-left:6px">→</span>' : ''}</td>
      <td style="padding:7px 12px;font-size:12.5px;text-align:right;font-variant-numeric:tabular-nums;font-weight:600">${_bpFmt(r.value, metric)}</td>
      <td style="padding:7px 12px;width:34%"><div style="display:flex;align-items:center;gap:8px"><div style="flex:1;height:8px;background:var(--dk-raised-2, #e2e8f0);border-radius:2px;overflow:hidden"><div style="height:100%;width:${barW}%;background:var(--primary);border-radius:0 2px 2px 0"></div></div>${share != null ? `<span style="font-size:11px;color:var(--text-muted);width:44px;text-align:right;font-variant-numeric:tabular-nums">${share.toFixed(1)}%</span>` : ''}</div></td>
    </tr>`;
  }).join('') : `<tr><td colspan="3" style="padding:24px;text-align:center;color:var(--dk-faint, #94a3b8)">No batches ${_bpScope === 'selected' ? 'selected' : 'yet'}.</td></tr>`;
  const foot = (rows.length && additive) ? `<tfoot><tr style="border-top:2px solid var(--border);background:var(--dk-subtle, #fafafa)">
      <td style="padding:7px 12px;font-size:12.5px;font-weight:700">Total · ${rows.length} group${rows.length === 1 ? '' : 's'}</td>
      <td style="padding:7px 12px;text-align:right;font-weight:700;font-variant-numeric:tabular-nums">${_bpFmt(total, metric)}</td><td></td></tr></tfoot>` : '';

  return `<div style="padding:12px 18px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #fafafa);display:flex;gap:16px;align-items:center;flex-wrap:wrap">
      ${groupSel}${metricSel}${producedToggle}${scopeToggle}
    </div>
    ${_bpProducedNote(batches)}
    ${_bpTrendHtml(batches, metric)}
    <div class="bc-scroll" style="overflow:auto">
      <table class="fl-band" style="border-collapse:collapse;width:100%" id="batch-pivot-table">
        <thead><tr>${th(_bpGroupLabel(groupBy))}${th(_BP_METRICS[metric], 'right')}${th(additive ? 'Share' : 'Relative')}</tr></thead>
        <tbody>${body}</tbody>${foot}
      </table>
      ${(typeof pivotChartHtml === 'function') ? pivotChartHtml(rows, {
        isAdditive: additive, total: additive ? total : null,
        fmt: v => _bpFmt(v, metric), title: _BP_METRICS[metric],
        groupBy, useStatusColor: groupBy === 'status',
        open: _bpChartOpen, showLabels: _bpChartLabels, showValues: _bpChartValues, showPct: _bpChartPct,
        onToggle: '_toggleBpChart', onOpt: '_setBpChartOpt',
      }) : ''}
    </div>`;
}

function _toggleBpChart() { _bpChartOpen = !_bpChartOpen; _bpSaveChartPrefs(); _renderBatchAnalysis(); }
function _setBpChartOpt(key) {
  if (key === 'labels') _bpChartLabels = !_bpChartLabels;
  else if (key === 'values') _bpChartValues = !_bpChartValues;
  else if (key === 'pct') _bpChartPct = !_bpChartPct;
  _bpSaveChartPrefs();
  _renderBatchAnalysis();
}

function exportBatchPivotCSV() {
  const groupBy = _bpGroupBy, metric = _bpMetric;
  const batches = _bpScopedBatches();
  const groups = {};
  batches.forEach(b => { const k = _bpGroupKey(b, groupBy); (groups[k] = groups[k] || []).push(b); });
  const rows = Object.entries(groups).map(([key, bs]) => ({ key, n: bs.length, value: _bpMetricVal(bs, metric) }))
    .sort((a, b) => (b.value == null ? -Infinity : b.value) - (a.value == null ? -Infinity : a.value) || a.key.localeCompare(b.key));
  const q = (typeof csvCell === 'function') ? csvCell : (v => { let t = String(v == null ? '' : v); if (/^[=+\-@\t\r\n]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; });
  const metricHdr = _BP_METRICS[metric] + (metric === 'total_produced' ? (_bpProducedMode === 'planned' ? ' (measured + planned, kg)' : ' (measured, kg)') : '');
  // Cost values are in the display currency (what the table shows) — say which.
  const _ccyHdr = (metric === 'total_cost' || metric === 'avg_cost') ? ` (${(typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD'})` : '';
  const lines = [[_bpGroupLabel(groupBy), 'Batches', metricHdr + _ccyHdr].map(q).join(',')];
  rows.forEach(r => lines.push([r.key, r.n, r.value == null ? '' : r.value].map(q).join(',')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `batch-pivot-${groupBy}-${metric}-${flTodayIso()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---- CSV ----
// Built from the DATA, not by scraping the rendered table: scraping dragged in
// row subtitles ("actual ÷ target"), the drift badges, the "no as-prepared"
// tag and the "—"/"·" placeholders, and — crucially — the file needs a UTF-8
// BOM or Excel mangles every non-ASCII glyph (—, ÷, Δ → "‚Äî", "√∑"…). Same BOM
// convention as exportTableCSV (js/columns.js).
function exportBatchCompareCSV() {
  const ids = _batchCompareIds || [];
  const batches = ids.map(id => db.batches.find(b => b.id === id)).filter(Boolean);
  if (batches.length < 2) return;
  const q = (typeof csvCell === 'function') ? csvCell : (v => { let t = String(v == null ? '' : v); if (/^[=+\-@\t\r\n]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; });
  const _ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const money = v => (v == null ? '' : (typeof formatMoney === 'function' ? formatMoney(v, _ccy) : ('$' + (+v).toFixed(2))));

  const compMode = (_bcCompMode === 'amount') ? 'amount' : 'pct';
  const cols = batches.map(b => {
    const f = db.formulations.find(x => x.id === b.formulationId) || null;
    const actMap = _bcActualPctMap(b);
    const amtMap = _bcAmountMap(b);
    const mass = (typeof _batchActualMassKg === 'function') ? _batchActualMassKg(b) : null;
    let costPerKg = null;
    try { const c = (typeof computeBatchCost === 'function') ? computeBatchCost(b) : null; if (c && isFinite(c.perKg)) costPerKg = c.perKg; } catch (_) {}
    return { b, f, actMap, amtMap, mass, costPerKg, yieldPct: _bcYieldPct(b) };
  });
  const fIds = new Set(batches.map(b => b.formulationId));
  const sharedFormula = (fIds.size === 1) ? cols[0].f : null;
  const showProposed = (compMode === 'pct') && !!sharedFormula;
  const proposed = sharedFormula ? _bcProposedPctMap(sharedFormula) : new Map();
  const ingIds = new Set();
  if (compMode === 'amount') cols.forEach(c => c.amtMap.forEach((_v, k) => ingIds.add(k)));
  else { proposed.forEach((_v, k) => ingIds.add(k)); cols.forEach(c => c.actMap.forEach((_v, k) => ingIds.add(k))); }
  const ingRows = [...ingIds].map(id => ({ id, name: (db.ingredients.find(i => i.id === id) || {}).name || id, prop: proposed.has(id) ? proposed.get(id) : null }))
    .sort((a, b) => (b.prop || 0) - (a.prop || 0) || a.name.localeCompare(b.name));

  const header = ['Field'];
  if (showProposed) header.push('Proposed (wt%)');
  cols.forEach(c => header.push(c.b.uid || c.b.id));
  const lines = [header.map(q).join(',')];
  const row = (label, propVal, vals) => {
    const cells = [label];
    if (showProposed) cells.push(propVal == null ? '' : propVal);
    vals.forEach(v => cells.push(v == null ? '' : v));
    lines.push(cells.map(q).join(','));
  };

  row('Formula', '', cols.map(c => (c.f && c.f.name) || c.b.formulationName || ''));
  row('Status', '', cols.map(c => c.b.status || ''));
  row('Target', '', cols.map(c => c.b.targetQuantity != null ? `${c.b.targetQuantity} ${c.b.unit || ''}`.trim() : ''));
  row('Actual produced', '', cols.map(c => c.mass ? `${+(+c.mass.amount).toFixed(3)} ${c.mass.unit}` : ''));
  row('Yield %', '', cols.map(c => c.yieldPct == null ? '' : c.yieldPct.toFixed(1) + '%'));
  if (!(typeof flCostHidden === 'function' && flCostHidden())) row('Cost / kg', '', cols.map(c => money(c.costPerKg)));   // 0267
  row('Prepared', '', cols.map(c => ((typeof _fmtDateTime === 'function') ? _fmtDateTime(c.b.preparedDate, c.b.preparedTime) : c.b.preparedDate) || ''));
  row('Prepared by', '', cols.map(c => c.b.preparedBy || ''));

  lines.push('');
  if (compMode === 'amount') {
    lines.push(q('Composition (amount, as entered)'));
    ingRows.forEach(r => row(r.name, '',
      cols.map(c => c.amtMap.has(r.id) ? `${(+c.amtMap.get(r.id).amount)} ${c.amtMap.get(r.id).unit || ''}`.trim() : '')));
  } else {
    lines.push(q('Composition (actual wt%)'));
    ingRows.forEach(r => row(r.name, r.prop == null ? '' : r.prop.toFixed(2),
      cols.map(c => (!Array.isArray(c.b.actualComposition) || !c.b.actualComposition.length) ? '' : (c.actMap.has(r.id) ? c.actMap.get(r.id).toFixed(2) : ''))));
  }

  // ﻿ BOM so Excel reads UTF-8; CRLF line endings per RFC 4180.
  const blob = new Blob(['﻿' + flTakeCsvMark() + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `batch-compare-${flTodayIso()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---- Print ----
function _batchComparePrint() {
  const recs = _batchAnalysisTab === 'pivot' ? [] : flRecordsByIds(_batchCompareIds);
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a print of Batch Analyze', { records: recs, format: 'print' })) return;   // what members can take out (0114); EX1
  // The tab's content, cleaned as a report copies it, from a hidden frame: the screen stays as it is (29 Nov).
  const root = document.getElementById('batch-analysis-content');
  if (!root) return;
  flPlainPrint({ title: 'Batch Analysis', subject: _batchAnalysisTab === 'pivot' ? 'Pivot' : 'Compare', html: flViewReportCloneHtml(root), records: recs });
}

// ---- Ask AI (30 Nov) ----
// The panel's numbers already reach the assistant (_batchAnalysisAiSummary → "Batch Analysis on screen"); the
// button asks the question this tab is for.
function batchAnalysisAskAI() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) { if (typeof proUpsell === 'function') proUpsell('ai.analysis'); return; }
  const pivot = _batchAnalysisTab === 'pivot';
  if (!pivot && (_batchCompareIds || []).length < 2) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.message.toast.d94397fc6c", { defaultValue: "Pick at least 2 batches to ask AI." }) : ('Pick at least 2 batches to ask AI.'))); return; }
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.message.toast.5cb6003911", { defaultValue: "Set an AI key first. Open the AI assistant and click the settings icon." }) : ('Set an AI key first. Open the AI assistant and click the settings icon.')));
    return;
  }
  const prompt = pivot
    ? `In TTLab's Batch Analysis, I'm looking at the Pivot: ${_BP_METRICS[_bpMetric]} by ${_bpGroupLabel(_bpGroupBy)}. What stands out (leaders, laggards, gaps), what might explain it, and what should I look into? Start from the Batch Analysis section on screen, look up the batches you need, and keep it concise.`
    : `In TTLab's Batch Analysis, I'm comparing ${(_batchCompareIds || []).length} batch runs for reproducibility. How consistent are they? Name the outlier run and the ingredients that drift, compare yield and cost per kg, say what likely caused the differences, and what to check or change next. Start from the Batch Analysis section on screen, look up the batches you need, and keep it concise.`;
  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches-compare.message.toast.9c2be9c088", { defaultValue: "AI assistant unavailable." }) : ('AI assistant unavailable.'))); return; }
    inp.value = prompt;
    if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
  }));
}

// ---- AI grounding ----
// Compact text summary of whatever the Batch Analysis panel is showing right now
// (Compare reproducibility OR Pivot), so the in-app assistant answers "these
// runs / this pivot / which is the outlier" from the ACTUAL on-screen numbers
// instead of re-deriving. Consumed by buildDbContext() in js/gemini.js. Returns
// '' when the panel is closed. Same spirit as _asmAnalysisAiSummary (DOE).
function _batchAnalysisAiSummary() {
  if (typeof _batchCompareIsOpen !== 'function' || !_batchCompareIsOpen()) return '';
  if (typeof currentView !== 'undefined' && currentView !== 'batches') return '';
  const _ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const money = v => (v == null ? '—' : (typeof formatMoney === 'function' ? formatMoney(v, _ccy) : ('$' + (+v).toFixed(2))));

  if (_batchAnalysisTab === 'pivot') {
    const batches = _bpScopedBatches();
    const groups = {};
    batches.forEach(b => { const k = _bpGroupKey(b, _bpGroupBy); (groups[k] = groups[k] || []).push(b); });
    const rows = Object.entries(groups).map(([k, bs]) => ({ k, n: bs.length, v: _bpMetricVal(bs, _bpMetric) }))
      .sort((a, b) => (b.v == null ? -Infinity : b.v) - (a.v == null ? -Infinity : a.v)).slice(0, 14);
    const scoped = _bpScope === 'selected' && Array.isArray(_batchSelectedIds) && _batchSelectedIds.length;
    const out = [`The user is on the Batch Pivot right now: ${_BP_METRICS[_bpMetric]} by ${_bpGroupLabel(_bpGroupBy)}, scope = ${scoped ? 'Selected (' + _batchSelectedIds.length + ')' : 'All batches'} (${batches.length} batches).`];
    out.push('Rows (top): ' + rows.map(r => `${r.k} = ${String(_bpFmt(r.v, _bpMetric)).replace(/<[^>]+>/g, '')} [${r.n} batch${r.n === 1 ? '' : 'es'}]`).join('; ') + '.');
    if (_bpMetric === 'total_produced') out.push(_bpProducedMode === 'planned'
      ? 'Total produced basis = measured mass where logged, plus Completed batches with no measurement counted at their target batch size (an estimate). A "—" means no measured or estimable mass.'
      : 'Total produced basis = measured finished mass only (logged yield / as-prepared amounts / measured volume × density). Batches without any of these are excluded; a "—" means none of the group had a measurement.');
    out.push('When the user asks about "this pivot / these numbers / which formula/status/month leads", ground the answer in these aggregates.');
    return out.join('\n');
  }

  const ids = _batchCompareIds || [];
  const batches = ids.map(id => db.batches.find(b => b.id === id)).filter(Boolean);
  if (batches.length < 2) return '';
  const cols = batches.map(b => {
    const f = db.formulations.find(x => x.id === b.formulationId) || null;
    const actMap = _bcActualPctMap(b);
    const mass = (typeof _batchActualMassKg === 'function') ? _batchActualMassKg(b) : null;
    let cost = null; try { const c = (typeof computeBatchCost === 'function') ? computeBatchCost(b) : null; if (c && isFinite(c.perKg)) cost = c.perKg; } catch (_) {}
    return { b, f, actMap, mass, cost, yieldPct: _bcYieldPct(b), hasActual: Array.isArray(b.actualComposition) && b.actualComposition.length > 0 };
  });
  const fIds = new Set(batches.map(b => b.formulationId));
  const shared = fIds.size === 1 ? cols[0].f : null;
  const proposed = shared ? _bcProposedPctMap(shared) : new Map();
  const colsAct = cols.filter(c => c.hasActual);
  const ingIds = new Set(); proposed.forEach((_v, k) => ingIds.add(k)); cols.forEach(c => c.actMap.forEach((_v, k) => ingIds.add(k)));
  const drift = [...ingIds].map(id => {
    const present = colsAct.filter(c => c.actMap.has(id));
    const sev = present.length >= 2 ? _bcSpreadLevel(present.map(c => c.actMap.get(id))) : { level: 0, spread: 0 };
    return { name: (db.ingredients.find(i => i.id === id) || {}).name || id, level: sev.level, spread: sev.spread };
  }).filter(d => d.level >= 1).sort((a, b) => b.spread - a.spread);
  let outlier = '';
  if (colsAct.length >= 3) {
    const mean = new Map(), union = new Set(); colsAct.forEach(c => c.actMap.forEach((_v, k) => union.add(k)));
    union.forEach(id => { const p = colsAct.filter(c => c.actMap.has(id)); if (p.length >= 2) mean.set(id, p.reduce((s, c) => s + c.actMap.get(id), 0) / p.length); });
    const sc = colsAct.map(c => { let s = 0; mean.forEach((mv, id) => { if (c.actMap.has(id)) s += Math.abs(c.actMap.get(id) - mv); }); return { c, s }; }).sort((a, b) => b.s - a.s);
    if (sc.length >= 2 && sc[0].s > 0 && sc[0].s > sc[1].s * 1.15) outlier = sc[0].c.b.uid || sc[0].c.b.id;
  }
  const out = [`The user is on Batch Compare (reproducibility) right now, over ${batches.length} runs${shared ? ` of ${shared.name}` : ` spanning ${fIds.size} formulas`}: ${batches.map(b => b.uid || b.id).join(', ')}.`];
  out.push('Per run: ' + cols.map(c => {
    const y = c.yieldPct != null ? c.yieldPct.toFixed(1) + '%' : '—';
    const m = c.mass ? (+c.mass.amount).toFixed(2) + ' ' + c.mass.unit : '—';
    return `${c.b.uid || c.b.id} (yield ${y}, produced ${m}, cost/kg ${money(c.cost)}${!c.hasActual ? ', NO as-prepared logged' : ''})`;
  }).join('; ') + '.');
  if (colsAct.length < 2) out.push(`Only ${colsAct.length} of ${batches.length} runs have as-prepared composition logged, so reproducibility can't be assessed yet.`);
  else if (drift.length) out.push(`${drift.length} ingredient${drift.length === 1 ? '' : 's'} drift across the runs (wt%); biggest: ${drift.slice(0, 6).map(d => `${d.name} ±${d.spread.toFixed(2)}`).join(', ')}.${outlier ? ` ${outlier} is the biggest outlier run.` : ''}`);
  else out.push(`The runs are consistent — no ingredient drifts beyond tolerance.${outlier ? ` (${outlier} sits furthest from the others.)` : ''}`);
  out.push('When the user asks about "these runs / this comparison / reproducibility / which is the outlier / how consistent", ground the answer in these yields, costs, and drift numbers.');
  return out.join('\n');
}
