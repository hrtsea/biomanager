var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// PROJECTS — Portfolio Pivot
// ------------------------------------------------------------
// An Analyze overlay on the Projects dashboard: group the portfolio by any
// project attribute (status / phase / priority / business unit / site /
// customer / lead, or a custom field) and measure project count or rolled-up
// child activity (formulas / batches / samples), with the shared donut and a
// drill-down into the filtered Projects list. Loaded AFTER projects.js (which
// owns _projFilters / filterProjects) and charts.js (pivotChartHtml).
// ============================================================

let _ppGroupBy = 'status';
let _ppMetric = 'count';
let _ppChartOpen = true;    // pivot donut (additive metrics only)
let _ppChartLabels = false; // chart option: category names ON the slices
let _ppChartValues = true;  // chart option: value numbers on the chart
let _ppChartPct = true;     // chart option: share % on the chart
function _ppLoadChartPrefs() {
  if (typeof pivotChartPrefs !== 'function') return false;
  const p = pivotChartPrefs('project', { open: true, labels: false, values: true, pct: true });
  const changed = p.open !== _ppChartOpen || p.labels !== _ppChartLabels || p.values !== _ppChartValues || p.pct !== _ppChartPct;
  _ppChartOpen = !!p.open; _ppChartLabels = !!p.labels; _ppChartValues = !!p.values; _ppChartPct = !!p.pct;
  return changed;
}
function _ppSaveChartPrefs() {
  if (typeof pivotChartPrefsSave === 'function') pivotChartPrefsSave('project', { open: _ppChartOpen, labels: _ppChartLabels, values: _ppChartValues, pct: _ppChartPct });
}
try { _ppLoadChartPrefs(); } catch (_) {}
try {
  if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () {
    if (_ppLoadChartPrefs() && typeof _renderProjectPivot === 'function' && document.getElementById('projects-analysis-panel')) _renderProjectPivot();
  });
} catch (_) {}

// Group-by dimensions — each maps 1:1 to a _projFilters key, so all are drillable.
const _PP_GROUPS = { status: flMsg('ui.col.status', null, "Status"), phase: flMsg('ui.col.phase', null, "Phase"), priority: flMsg('ui.col.priority', null, "Priority"), businessUnit: flMsg('ui.col.business_unit', null, "Business Unit"), site: flMsg('ui.col.site', null, "Site"), customer: flMsg('ui.col.client', null, "Client"), lead: flMsg('ui.col.lead', null, "Lead") };
const _PP_METRICS = { count: flMsg('ui.ppiv.metric_count', null, "Project count"), total_formulas: flMsg('ui.ppiv.metric_total_formulas', null, "Total formulas"), total_batches: flMsg('ui.ppiv.metric_total_batches', null, "Total batches"), total_samples: flMsg('ui.ppiv.metric_total_samples', null, "Total samples"), total_cost: flMsg('ui.ppiv.metric_total_cost', null, "Total batch cost"), avg_formulas: flMsg('ui.ppiv.metric_avg_formulas', null, "Avg formulas / project"), avg_batches: flMsg('ui.ppiv.metric_avg_batches', null, "Avg batches / project"), avg_cost_batch: flMsg('ui.ppiv.metric_avg_cost_batch', null, "Avg cost / batch") };
const _PP_METRIC_GROUPS = [
  [flMsg('ui.dash.stat.projects', null, "Projects"), ['count']],
  [flMsg('ui.ppiv.group_totals', null, "Portfolio totals"), ['total_formulas', 'total_batches', 'total_samples', 'total_cost']],
  [flMsg('ui.ppiv.group_per_project', null, "Per project / batch"), ['avg_formulas', 'avg_batches', 'avg_cost_batch']],
];
const _PP_ADDITIVE = ['count', 'total_formulas', 'total_batches', 'total_samples', 'total_cost'];
const _PP_COST = ['total_cost', 'avg_cost_batch'];

function _ppGroupLabel(g) { return _PP_GROUPS[g] || (g && g.startsWith('cf:') ? g.slice(3) : g); }
function _ppCustomFieldNames() {
  const names = new Set();
  (db.projects || []).forEach(p => (p.customFields || []).forEach(cf => { const n = cf && String(cf.name || '').trim(); if (n) names.add(n); }));
  return [...names].sort((a, b) => a.localeCompare(b));
}
function _ppFormsOf(p) { return db.formulations.filter(f => f.projectId === p.id); }
function _ppBatchesOf(p) { const ids = new Set(_ppFormsOf(p).map(f => f.id)); return db.batches.filter(b => ids.has(b.formulationId)); }
function _ppBatchCount(p) { return _ppBatchesOf(p).length; }
function _ppSampleCount(p) { const ids = new Set(_ppFormsOf(p).map(f => f.id)); return db.samples.filter(s => ids.has(s.formulationId)).length; }
// Batch-production cost for a project: sum of each batch's cost (cost/kg × size),
// and the count of batches that HAVE a computable cost (for a weighted average).
function _ppBatchCost(p) {
  let sum = 0, count = 0;
  _ppBatchesOf(p).forEach(b => { try { const c = (typeof computeBatchCost === 'function') ? computeBatchCost(b) : null; if (c && isFinite(c.total)) { sum += c.total; count++; } } catch (_) {} });
  return { sum, count };
}
function _ppMetricVal(projs, metric) {
  if (metric === 'count') return projs.length;
  if (metric === 'total_formulas') return projs.reduce((s, p) => s + _ppFormsOf(p).length, 0);
  if (metric === 'total_batches') return projs.reduce((s, p) => s + _ppBatchCount(p), 0);
  if (metric === 'total_samples') return projs.reduce((s, p) => s + _ppSampleCount(p), 0);
  if (metric === 'total_cost') { let sum = 0, count = 0; projs.forEach(p => { const c = _ppBatchCost(p); sum += c.sum; count += c.count; }); return count ? +sum.toFixed(2) : null; }
  // Weighted average batch cost = total cost ÷ number of costed batches (not a
  // mean of per-project means — the honest portfolio figure).
  if (metric === 'avg_cost_batch') { let sum = 0, count = 0; projs.forEach(p => { const c = _ppBatchCost(p); sum += c.sum; count += c.count; }); return count ? +(sum / count).toFixed(2) : null; }
  if (metric === 'avg_formulas') return projs.length ? +(projs.reduce((s, p) => s + _ppFormsOf(p).length, 0) / projs.length).toFixed(1) : null;
  if (metric === 'avg_batches') return projs.length ? +(projs.reduce((s, p) => s + _ppBatchCount(p), 0) / projs.length).toFixed(1) : null;
  return 0;
}
// Raw field value (NOT trimmed) so a drilled filter matches _matchesProjFilters,
// which compares against the raw p[field]. Custom fields resolve from customFields.
function _ppGroupKey(p, groupBy) {
  if (groupBy && groupBy.startsWith('cf:')) {
    const name = groupBy.slice(3);
    const cf = (p.customFields || []).find(c => c && c.name === name);
    return (cf && cf.value) || '(none)';
  }
  return p[groupBy] || flMsg('ui.ppiv.no_group_value', { p0: _ppGroupLabel(groupBy).toLowerCase() }, "(no {{p0}})");
}

// ---- Open / close the overlay ----
// Hide / restore the dashboard's own topbar controls that are redundant or
// meaningless while the pivot overlays it: Export ▾ (the pivot has its own
// scoped CSV/Print) and Arrange (it edits the now-hidden dashboard grid).
function _ppToggleDashChrome(hide) {
  const exp = document.querySelector('.proj-list-export');
  if (exp) exp.style.display = hide ? 'none' : 'inline-flex';
  const arr = document.getElementById('projs-arrange-btn');
  if (arr) arr.style.display = hide ? 'none' : '';
}
function openProjectAnalyze() {
  const grid = document.getElementById('projs-grid');
  const addBtn = document.querySelector('.dash-add-tile');
  if (grid) grid.style.display = 'none';
  if (addBtn) addBtn.style.display = 'none';
  _ppToggleDashChrome(true);
  let panel = document.getElementById('projects-analysis-panel');
  if (!panel) { panel = document.createElement('div'); panel.id = 'projects-analysis-panel'; document.getElementById('content')?.appendChild(panel); }
  panel.style.display = '';
  _renderProjectPivot();
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function closeProjectPivot() {
  const panel = document.getElementById('projects-analysis-panel');
  if (panel) { panel.style.display = 'none'; panel.innerHTML = ''; }
  const grid = document.getElementById('projs-grid');
  const addBtn = document.querySelector('.dash-add-tile');
  if (grid) grid.style.display = '';
  if (addBtn) addBtn.style.display = '';
  _ppToggleDashChrome(false);
  // Drop the reopen marker so a later navigate-away (with the pivot now CLOSED)
  // doesn't stamp it and wrongly reopen the pivot on Back. (_ppDrillDown re-adds
  // it right after closing, before it navigates.)
  if (typeof _currentParams !== 'undefined' && _currentParams && _currentParams._ppReturn) {
    const p = { ..._currentParams }; delete p._ppReturn; _currentParams = p;
  }
}
function _projectPivotIsOpen() { const p = document.getElementById('projects-analysis-panel'); return !!p && p.style.display !== 'none'; }

// Reopen-on-Back: when navigating away from Projects while the pivot is open
// (e.g. clicking an AI-assistant link out to a project), stamp the pivot state
// onto the pushed history entry so Back restores the pivot (renderProjects
// reopens on _ppReturn). Registered globally; router.navigate() calls it.
if (typeof window !== 'undefined') {
  window._viewReturnCapturers = window._viewReturnCapturers || {};
  window._viewReturnCapturers.projects = function () {
    if (typeof _projectPivotIsOpen !== 'function' || !_projectPivotIsOpen()) return null;
    const filters = {};
    if (typeof _projFilters !== 'undefined') Object.keys(_projFilters).forEach(k => { filters[k] = [..._projFilters[k]]; });
    return { _ppReturn: { group: _ppGroupBy, metric: _ppMetric, filters } };
  };
}

function _ppSet(kind, v) {
  if (kind === 'group') _ppGroupBy = v;
  else if (kind === 'metric') _ppMetric = v;
  _renderProjectPivot();
}
function _toggleProjChart() { _ppChartOpen = !_ppChartOpen; _ppSaveChartPrefs(); _renderProjectPivot(); }
function _setProjChartOpt(key) {
  if (key === 'labels') _ppChartLabels = !_ppChartLabels;
  else if (key === 'values') _ppChartValues = !_ppChartValues;
  else if (key === 'pct') _ppChartPct = !_ppChartPct;
  _ppSaveChartPrefs();
  _renderProjectPivot();
}

function _renderProjectPivot() {
  const panel = document.getElementById('projects-analysis-panel');
  if (!panel) return;
  const keepScroll = flScrollSnapshot(panel);   // toggles repaint in place; don't jump to top
  panel.innerHTML = `<div class="card" style="overflow:hidden">
    <div class="card-header" style="gap:12px;flex-wrap:wrap">
      <h2 style="font-size:15px"><img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> ${flMsg('ui.ppiv.title', null, "Portfolio Pivot")}</h2>
      <div style="flex:1"></div>
      <button class="btn btn-secondary btn-sm" onclick="exportProjectPivotCSV()" title="${flMsg('ui.ppiv.export_csv_title', null, "Export this pivot as CSV")}"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> CSV</button>
      <button class="btn btn-secondary btn-sm btn-print" onclick="printProjectPivot()" title="${flMsg('ui.ppiv.print_title', null, "Print / save this view as PDF")}"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ${flMsg('ui.ppiv.print_btn', null, "Print / PDF")}</button>
      <button class="btn btn-primary fl-viewer-ok btn-sm" onclick="closeProjectPivot()">✕ ${flMsg('ui.common.close', null, "Close")}</button>
    </div>
    <div id="proj-pivot-content">${_projectPivotHtml()}</div>
  </div>`;
  if (typeof _enableAnalysisTable === 'function') _enableAnalysisTable('proj-pivot-table');
  keepScroll();
}

function _projectPivotHtml() {
  const groupBy = _ppGroupBy, metric = _ppMetric;
  const projects = db.projects || [];
  const groups = {};
  projects.forEach(p => { const k = _ppGroupKey(p, groupBy); (groups[k] = groups[k] || []).push(p); });
  const additive = _PP_ADDITIVE.includes(metric);
  const rows = Object.entries(groups).map(([key, ps]) => ({ key, ps, value: _ppMetricVal(ps, metric) }))
    .sort((a, b) => (b.value == null ? -Infinity : b.value) - (a.value == null ? -Infinity : a.value) || a.key.localeCompare(b.key));
  const total = (additive && rows.some(r => r.value != null)) ? rows.reduce((s, r) => s + (r.value || 0), 0) : null;
  const maxVal = Math.max(...rows.map(r => r.value == null ? 0 : r.value), 1);
  const _ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const money = v => (typeof formatMoney === 'function') ? formatMoney(v, _ccy) : ('$' + (+v).toFixed(2));
  const fmtVal = v => _PP_COST.includes(metric) ? money(v) : (metric.startsWith('avg') ? (+v).toFixed(1) : v);

  const sel = (cur, v) => cur === v ? ' selected' : '';
  const cfs = _ppCustomFieldNames();
  const cfOpts = cfs.length ? `<optgroup label="${flMsg('ui.audit.field.custom_fields', null, "Custom fields")}">${cfs.map(n => `<option value="cf:${esc(n)}"${sel(groupBy, 'cf:' + n)}>${esc(n)}</option>`).join('')}</optgroup>` : '';
  const groupSel = `<label style="font-size:12px;color:var(--text-muted);display:inline-flex;align-items:center;gap:5px;white-space:nowrap">${flMsg('ui.tpl.group_by', null, "Group by")}
    <select onchange="_ppSet('group',this.value)" style="padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:12.5px;font-family:inherit">
      ${Object.entries(_PP_GROUPS).map(([k, l]) => `<option value="${k}"${sel(groupBy, k)}>${l}</option>`).join('')}${cfOpts}
    </select></label>`;
  const metricSel = `<label style="font-size:12px;color:var(--text-muted);display:inline-flex;align-items:center;gap:5px;white-space:nowrap">${flMsg('ui.col.value', null, "Value")}
    <select onchange="_ppSet('metric',this.value)" style="padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:12.5px;font-family:inherit">
      ${_PP_METRIC_GROUPS.map(([g, keys]) => `<optgroup label="${g}">${keys.filter(k => !(_PP_COST.includes(k) && (typeof flCostHidden === 'function' && flCostHidden()))).map(k => `<option value="${k}"${sel(metric, k)}>${_PP_METRICS[k]}</option>`).join('')}</optgroup>`).join('')}
    </select></label>`;

  const th = (txt, align) => `<th style="position:sticky;top:0;background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border);padding:9px 12px;text-align:${align || 'left'};font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;white-space:nowrap;z-index:2">${txt}</th>`;
  const drillable = !groupBy.startsWith('cf:') && typeof _projFilters !== 'undefined' && !!_projFilters[groupBy];
  const noVal = k => /^\(no /.test(k) || k === '(none)';
  const body = rows.length ? rows.map(r => {
    const share = (additive && total) ? (r.value || 0) / total * 100 : null;
    const barW = Math.max(2, ((r.value == null ? 0 : r.value) / maxVal) * 100);
    const canDrill = drillable && !noVal(r.key);
    const drill = canDrill ? ` onclick="_ppDrillDown('${groupBy}',${JSON.stringify(r.key).replace(/"/g, '&quot;')})" style="cursor:pointer" title="${flMsg('ui.ppiv.drill_title', null, "Filter the Projects list to this group")}" class="pp-drill-row" data-return-flash data-row-id="${esc('pp-' + r.key)}"` : '';   // Back reopens the pivot and flashes this row (26 Oct)
    return `<tr${drill}>
      <td style="padding:7px 12px;font-size:12.5px;font-weight:600;color:${canDrill ? 'var(--primary)' : 'var(--text)'};white-space:nowrap">${esc(r.key)}<span style="font-weight:400;color:var(--text-muted);margin-left:7px">${flMsg('ui.ppiv.project_count', { p0: r.ps.length }, "{{p0}} project(s)")}</span>${canDrill ? '<span style="color:var(--dk-dim, #cbd5e1);margin-left:6px">→</span>' : ''}</td>
      <td style="padding:7px 12px;font-size:12.5px;text-align:right;font-variant-numeric:tabular-nums;font-weight:600">${r.value == null ? '<span style="color:var(--dk-dim, #cbd5e1)">—</span>' : fmtVal(r.value)}</td>
      <td style="padding:7px 12px;width:34%"><div style="display:flex;align-items:center;gap:8px"><div style="flex:1;height:8px;background:var(--dk-raised-2, #e2e8f0);border-radius:2px;overflow:hidden"><div style="height:100%;width:${barW}%;background:var(--primary);border-radius:0 2px 2px 0"></div></div>${share != null ? `<span style="font-size:11px;color:var(--text-muted);width:44px;text-align:right;font-variant-numeric:tabular-nums">${share.toFixed(1)}%</span>` : ''}</div></td>
    </tr>`;
  }).join('') : `<tr><td colspan="3" style="padding:24px;text-align:center;color:var(--dk-faint, #94a3b8)">${flMsg('ui.ppiv.no_projects', null, "No projects yet.")}</td></tr>`;
  const foot = (rows.length && additive) ? `<tfoot><tr style="border-top:2px solid var(--border);background:var(--dk-subtle, #fafafa)">
      <td style="padding:7px 12px;font-size:12.5px;font-weight:700">${flMsg('ui.ppiv.total_groups', { p0: rows.length }, "Total · {{p0}} group(s)")}</td>
      <td style="padding:7px 12px;text-align:right;font-weight:700;font-variant-numeric:tabular-nums">${total == null ? '<span style="color:var(--dk-dim, #cbd5e1)">—</span>' : fmtVal(total)}</td><td></td></tr></tfoot>` : '';

  const chartHtml = (typeof pivotChartHtml === 'function') ? pivotChartHtml(rows, {
    isAdditive: additive, total: additive ? total : null,
    fmt: v => fmtVal(v), title: _PP_METRICS[metric],
    groupBy, useStatusColor: groupBy === 'status',
    open: _ppChartOpen, showLabels: _ppChartLabels, showValues: _ppChartValues, showPct: _ppChartPct,
    onToggle: '_toggleProjChart', onOpt: '_setProjChartOpt',
  }) : '';

  return `<div style="padding:12px 18px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #fafafa);display:flex;gap:16px;align-items:center;flex-wrap:wrap">
      ${groupSel}${metricSel}
    </div>
    <div class="pp-scroll" style="overflow:auto;max-height:calc(100vh - 320px)">
      <table class="fl-band" style="border-collapse:collapse;width:100%" id="proj-pivot-table">
        <thead><tr>${th(_ppGroupLabel(groupBy))}${th(_PP_METRICS[metric], 'right')}${th(additive ? flMsg('ui.ppiv.col_share', null, "Share") : flMsg('ui.ppiv.col_relative', null, "Relative"))}</tr></thead>
        <tbody>${body}</tbody>${foot}
      </table>
      ${chartHtml}
    </div>`;
}

// Drill: filter the Projects list to the clicked group, then close the pivot.
// Mirrors the Batches pivot drill (_bpDrillDown): snapshot the pre-drill pivot +
// filter state as _ppReturn on the OUTGOING params so navigate() pushes it onto
// the history stack — Back then restores the pre-drill state and reopens the pivot.
function _ppDrillDown(groupBy, key) {
  if (typeof _projFilters === 'undefined' || !_projFilters[groupBy]) return;
  const prevReturn = { group: _ppGroupBy, metric: _ppMetric, filters: {} };
  Object.keys(_projFilters).forEach(k => { prevReturn.filters[k] = [..._projFilters[k]]; });
  Object.keys(_projFilters).forEach(k => _projFilters[k].clear());
  _projFilters[groupBy].add(key);
  if (typeof _projFilterRowVisible !== 'undefined') _projFilterRowVisible = true;
  if (typeof _persistProjFilters === 'function') _persistProjFilters();
  closeProjectPivot();
  _currentParams = { ...(_currentParams || {}), _ppReturn: prevReturn };
  // Land on a plain filtered dashboard (clean params, so a fresh visit won't reopen).
  if (typeof navigate === 'function') navigate('projects', {});
  else if (typeof renderProjects === 'function') renderProjects();
}

function exportProjectPivotCSV() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.ppiv.export_allow_desc', null, "a CSV of a project pivot"))) return;   // what members can take out (0114)
  const groupBy = _ppGroupBy, metric = _ppMetric;
  const groups = {};
  (db.projects || []).forEach(p => { const k = _ppGroupKey(p, groupBy); (groups[k] = groups[k] || []).push(p); });
  const rows = Object.entries(groups).map(([key, ps]) => ({ key, n: ps.length, value: _ppMetricVal(ps, metric) }))
    .sort((a, b) => (b.value == null ? -Infinity : b.value) - (a.value == null ? -Infinity : a.value) || a.key.localeCompare(b.key));
  const q = (typeof csvCell === 'function') ? csvCell : (v => { let t = String(v == null ? '' : v); if (/^[=+\-@\t\r\n]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; });
  // Cost values are in the display currency (what the table shows) — say which.
  const _ccyHdr = _PP_COST.includes(metric) ? ` (${(typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD'})` : '';
  const lines = [[_ppGroupLabel(groupBy), 'Projects', _PP_METRICS[metric] + _ccyHdr].map(q).join(',')];
  rows.forEach(r => lines.push([r.key, r.n, r.value == null ? '' : r.value].map(q).join(',')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `project-pivot-${groupBy}-${metric}-${flTodayIso()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// AI grounding: when the Portfolio Pivot is open, summarize the group×metric
// rollup so "this pivot / which business unit / site leads" answers from the
// on-screen numbers. '' when closed / not on Projects.
function _projectPivotAiSummary() {
  if (typeof _projectPivotIsOpen !== 'function' || !_projectPivotIsOpen()) return '';
  if (typeof currentView !== 'undefined' && currentView !== 'projects') return '';
  const groupBy = _ppGroupBy, metric = _ppMetric;
  const groups = {};
  (db.projects || []).forEach(p => { const k = _ppGroupKey(p, groupBy); (groups[k] = groups[k] || []).push(p); });
  const rows = Object.entries(groups).map(([k, ps]) => ({ k, n: ps.length, v: _ppMetricVal(ps, metric) }))
    .sort((a, b) => (b.v == null ? -Infinity : b.v) - (a.v == null ? -Infinity : a.v)).slice(0, 20);
  const _ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const money = v => (typeof formatMoney === 'function') ? formatMoney(v, _ccy) : ('$' + (+v).toFixed(2));
  const fmt = v => v == null ? '—' : (_PP_COST.includes(metric) ? money(v) : (metric.startsWith('avg') ? (+v).toFixed(1) : v));
  const out = [`The user is on the Projects Portfolio Pivot: ${_PP_METRICS[metric]} by ${_ppGroupLabel(groupBy)} across ${(db.projects || []).length} projects.`];
  out.push('Rows (top): ' + rows.map(r => `${r.k} = ${fmt(r.v)} [${r.n} project${r.n === 1 ? '' : 's'}]`).join('; ') + '.');
  if (metric === 'total_cost' || metric === 'avg_cost_batch') out.push('Cost = each batch\'s cost/kg × size, summed over the group\'s projects; "Avg cost / batch" is total ÷ costed-batch count (weighted).');
  out.push('When the user asks about "this pivot / these numbers / which group leads", ground the answer in these aggregates.');
  return out.join('\n');
}

function printProjectPivot() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.ppiv.print_allow_desc', null, "a print of a project pivot"))) return;   // what members can take out (0114)
  // The pivot, cleaned as a report copies it, from a hidden frame: the screen stays as it is (29 Nov).
  const root = document.getElementById('proj-pivot-content');
  if (!root) return;
  flPlainPrint({ title: flMsg('ui.dash.stat.projects', null, "Projects"), subject: flMsg('ui.ppiv.print_subject', null, "Pivot"), meta: [[flMsg('ui.audit.showing', null, "Showing"), flMsg('ui.ppiv.print_meta', { p0: _PP_METRICS[_ppMetric], p1: _ppGroupLabel(_ppGroupBy) }, "{{p0}} by {{p1}}")]], html: flViewReportCloneHtml(root) });
}
