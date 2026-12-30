// ============================================================
// PROJECTS
// ============================================================
function projectStatusBadge(status) {
  const map = { 'Active':'badge-green','On Hold':'badge-amber','Completed':'badge-blue','Archived':'badge-gray' };
  return status ? `<span class="badge ${map[status]||'badge-gray'}">${esc(status)}</span>` : '—';
}

// ---- List-shell state (search / filter / view mode / grouping) ----
const _projFilters = { status: new Set(), phase: new Set(), priority: new Set(), businessUnit: new Set(), site: new Set(), customer: new Set(), lead: new Set() };
let _projFilterRowVisible = false;
let _projSearchQuery = '';
let _projLastList = null;   // last filtered+sorted list rendered (Columns mode re-renders from it)
let _projFavOnly = false;   // toolbar "★ Favorites" filter (module state; persists across nav like _projViewMode)
// Default to Group view (by status / phase) — gives new users an at-a-
// glance read of Active vs Draft vs Completed work. Existing users
// keep whatever they had saved in localStorage.
let _projViewMode       = lsNormalizeViewMode(localStorage.getItem('formlab_proj_view_mode'), 'group', ['columns']);
let _projGroupField     = localStorage.getItem('formlab_proj_group_field')     || 'status';
let _projGroupColumnSort= localStorage.getItem('formlab_proj_group_col_sort')  || 'auto';
registerViewPrefRehydrator(function () {   // Pro cross-device view-pref sync
  _projViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_proj_view_mode'), 'group', ['columns']);
  _projGroupField = localStorage.getItem('formlab_proj_group_field') || 'status';
  _projGroupColumnSort = localStorage.getItem('formlab_proj_group_col_sort') || 'auto';
});
const _PROJ_FILTER_LS_KEY = 'formlab_proj_filter_v1';
const _PROJ_GROUP_OPTIONS = [
  { value: 'status',       label: 'Status' },
  { value: 'phase',        label: 'Phase' },
  { value: 'priority',     label: 'Priority' },
  { value: 'businessUnit', label: 'Business Unit' },
  { value: 'site',         label: 'Site' },
  { value: 'customer',     label: 'Client' },
  { value: 'lead',         label: 'Lead' },
];

(function _loadProjFiltersFromLS() {
  try {
    const raw = localStorage.getItem(_PROJ_FILTER_LS_KEY);
    if (!raw) return;
    const s = JSON.parse(raw) || {};
    _projSearchQuery = typeof s.q === 'string' ? s.q : '';
    Object.keys(_projFilters).forEach(k => {
      if (Array.isArray(s[k])) _projFilters[k] = new Set(s[k]);
    });
    _projFilterRowVisible = !!s.rowVisible;
  } catch {}
})();

function _persistProjFilters() {
  try {
    const out = { q: _projSearchQuery, rowVisible: _projFilterRowVisible };
    Object.keys(_projFilters).forEach(k => out[k] = [..._projFilters[k]]);
    localStorage.setItem(_PROJ_FILTER_LS_KEY, JSON.stringify(out));
  } catch {}
}

function setProjViewMode(mode) {
  const next = (mode === 'cards' || mode === 'group' || mode === 'columns') ? mode : 'table';
  if (next === _projViewMode) return;
  _projViewMode = next;
  saveViewPref('formlab_proj_view_mode', next);
  renderProjects();
}

function setProjGroupField(field) {
  _projGroupField = field;
  saveViewPref('formlab_proj_group_field', field);
  filterProjects();
}

function setProjGroupColumnSort(mode) {
  _projGroupColumnSort = mode;
  saveViewPref('formlab_proj_group_col_sort', mode);
  filterProjects();
}

// The three enumerated project fields, in the order the form offers them (and
// the order a project moves through). Free-text fields (lead, site, customer,
// business unit) have no declared order and stay alphabetical.
const _PROJ_ENUMS = {
  status:   ['Draft', 'Active', 'On Hold', 'Completed', 'Cancelled'],
  phase:    ['Concept', 'Feasibility', 'Development', 'Scale-up', 'Launch', 'Sustaining'],
  priority: ['High', 'Medium', 'Low'],
};

function _distinctProjValues(field) {
  const present = [...new Set(db.projects.map(p => p[field]).filter(v => v != null && v !== ''))];
  return _PROJ_ENUMS[field] ? flEnumOrder(present, _PROJ_ENUMS[field]) : present.sort(flByLabel);
}

function _projActiveFilterCount() {
  return Object.values(_projFilters).reduce((sum, s) => sum + s.size, 0);
}

function _projFilterChipsHtml(field, values) {
  if (!values.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">none</span>`;
  return values.map(v => {
    const on = _projFilters[field].has(v);
    const safe = escJsAttr(v);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="toggleProjFilter('${field}','${safe}')">${esc(String(v))}</button>`;
  }).join('');
}

function _projFilterRowHtml() {
  const fields = [
    { key: 'status',       label: 'Status' },
    { key: 'phase',        label: 'Phase' },
    { key: 'priority',     label: 'Priority' },
    { key: 'businessUnit', label: 'Business Unit' },
    { key: 'site',         label: 'Site' },
    { key: 'customer',     label: 'Client' },
    { key: 'lead',         label: 'Lead' },
  ];
  const groups = fields.map(f => {
    const vals = _distinctProjValues(f.key);
    return `<div class="ing-filter-group"><span class="ing-filter-label">${f.label}</span><div class="ing-filter-chips">${_projFilterChipsHtml(f.key, vals)}</div></div>`;
  }).join('');
  return `<div class="ing-filter-row" id="proj-filter-row" style="${_projFilterRowVisible ? '' : 'display:none'}">${flFilterRowCloseHtml('toggleProjFilterRow()')}
    ${groups}
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearProjFilters()">× Clear all</button></div>
  </div>`;
}

function toggleProjFilter(field, value) {
  const set = _projFilters[field];
  if (!set) return;
  if (set.has(value)) set.delete(value); else set.add(value);
  const wrap = document.getElementById('proj-filter-row');
  if (wrap) wrap.outerHTML = _projFilterRowHtml();
  filterProjects();
}

function clearProjFilters() {
  Object.keys(_projFilters).forEach(k => _projFilters[k].clear());
  const wrap = document.getElementById('proj-filter-row');
  if (wrap) wrap.outerHTML = _projFilterRowHtml();
  filterProjects();
}

function toggleProjFilterRow() {
  _projFilterRowVisible = !_projFilterRowVisible;
  const row = document.getElementById('proj-filter-row');
  if (row) { if (typeof flFilterRowShow === 'function') flFilterRowShow(row, _projFilterRowVisible); else row.style.display = _projFilterRowVisible ? '' : 'none'; }
  _updateProjFilterBadge();
  _persistProjFilters();
}

function _updateProjFilterBadge() {
  const btn = document.getElementById('proj-filter-toggle');
  if (!btn) return;
  _applyFilterToggleVisualState(btn, _projFilterRowVisible, _projActiveFilterCount(), true);
}

function _matchesProjFilters(p) {
  for (const f of Object.keys(_projFilters)) {
    const set = _projFilters[f];
    if (set.size && !set.has(p[f])) return false;
  }
  return true;
}

// ============================================================
// PROJECTS LIST — Draggable / Resizable Panel Grid
// ============================================================
const PROJS_PANELS = [
  // Charts — each can be re-rendered as donut/pie/bar/hbar/line via per-panel chart type setting
  { id: 'projs-status-chart',  label: 'Status Distribution',     span: 1, rowSpan: 1, chart: true, defaultType: 'donut', color: '#93c5fd' },
  { id: 'projs-phase-chart',   label: 'Phase Distribution',      span: 1, rowSpan: 1, chart: true, defaultType: 'donut', color: '#c4b5fd' },
  { id: 'projs-bu-chart',      label: 'Projects by Business Unit', span: 1, rowSpan: 1, chart: true, defaultType: 'donut', color: '#86efac' },
  { id: 'projs-forms-chart',   label: 'Formulas per Project',    span: 2, rowSpan: 1, chart: true, defaultType: 'hbar',  color: '#93c5fd' },
  { id: 'projs-batches-chart', label: 'Batches per Project',     span: 2, rowSpan: 1, chart: true, defaultType: 'hbar',  color: '#fcd34d' },
  { id: 'projs-samples-chart', label: 'Samples per Project',     span: 2, rowSpan: 1, chart: true, defaultType: 'hbar',  color: '#86efac' },
  { id: 'projs-tests-chart',   label: 'Test Reports per Project',span: 2, rowSpan: 1, chart: true, defaultType: 'hbar',  color: '#c4b5fd' },
  { id: 'projs-cost-chart',    label: 'Avg $/kg per Project',    span: 2, rowSpan: 1, chart: true, defaultType: 'hbar',  color: '#f9a8d4' },
  // Table — not a chart
  { id: 'projs-table',         label: 'All Projects',            span: 3, rowSpan: 2 },
];
const PROJS_DEFAULT_VISIBLE = ['projs-status-chart', 'projs-forms-chart', 'projs-table'];
const PROJS_CHART_TYPES = ['donut', 'pie', 'bar', 'hbar', 'line'];
const PROJS_LAYOUT_KEY = 'formlab_projects_layout';
const PROJS_COLS  = 3;
const PROJS_ROW_H = 220;
const PROJS_GAP   = 16;
let _projsEditMode = false;

function _loadProjsLayout() {
  let saved = null;
  try {
    const raw = localStorage.getItem(PROJS_LAYOUT_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {}
  if (!saved) saved = {};
  saved.order      ||= [];
  saved.spans      ||= {};
  saved.rowSpans   ||= {};
  saved.hidden     ||= [];
  saved.chartTypes ||= {};
  // First-time init: only the original three panels are visible; everything
  // else lands in `hidden` so users can opt in via the Add Panel menu.
  const visitedKnown = new Set([...saved.order, ...saved.hidden]);
  PROJS_PANELS.forEach(p => {
    if (!visitedKnown.has(p.id)) {
      if (PROJS_DEFAULT_VISIBLE.includes(p.id)) saved.order.push(p.id);
      else                                       saved.hidden.push(p.id);
    }
    if (saved.spans[p.id]    == null) saved.spans[p.id]    = p.span;
    if (saved.rowSpans[p.id] == null) saved.rowSpans[p.id] = p.rowSpan;
    if (p.chart && !saved.chartTypes[p.id]) saved.chartTypes[p.id] = p.defaultType;
  });
  return saved;
}

function _saveProjsLayout(opts) {
  const panels = [...document.querySelectorAll('#projs-grid .dash-panel[data-pid]')];
  const order = panels.map(el => el.dataset.pid);
  const spans = {};
  const rowSpans = {};
  panels.forEach(el => {
    spans[el.dataset.pid]    = parseInt(el.dataset.span)    || 1;
    rowSpans[el.dataset.pid] = parseInt(el.dataset.rowspan) || 1;
  });
  // Existing config to preserve chartTypes + hidden
  const prev = _loadProjsLayout();
  const visible = new Set(order);
  const hidden = PROJS_PANELS.map(p => p.id).filter(id => !visible.has(id));
  const chartTypes = { ...prev.chartTypes, ...(opts?.chartTypes || {}) };
  _projsPersistLayout({ order, spans, rowSpans, hidden, chartTypes });
}

// Persist the Projects-list layout. The key is in VIEW_PREF_KEYS, so it goes
// through saveViewPref like the Dashboard's _dashPersistLayout: for Pro the
// change is dirty-marked and pushed, and the arrangement follows the user to
// another device; Free / pre-__pro is a plain localStorage write. Only user
// actions call this (arrange, resize, remove, add, chart type), never a render —
// a render-time write here would be reverted by the next pull and re-run (see
// scripts/check-viewprefs.sh). A pull needs no rehydrator: 'projects' is in
// list-shell's _VIEW_PREF_VIEWS, so applyViewPrefsFromCloud re-navigates it.
function _projsPersistLayout(layout) {
  const val = JSON.stringify(layout);
  if (typeof saveViewPref === 'function') saveViewPref(PROJS_LAYOUT_KEY, val);
  else { try { localStorage.setItem(PROJS_LAYOUT_KEY, val); } catch (_) {} }
}

function _projsPanelBodyHtml(pid) {
  const noData = msg =>
    `<div style="display:flex;align-items:center;justify-content:center;height:100%;min-height:140px;color:var(--dk-faint, #94a3b8);font-size:13px">${msg}</div>`;
  const def = PROJS_PANELS.find(p => p.id === pid);
  if (def?.chart) {
    if (db.projects.length < 1) return noData('No projects yet');
    return `<div class="fl-chart-box" style="padding:12px 16px;position:relative;height:100%;min-height:160px"><canvas id="chart-${pid}"></canvas></div>`;
  }

  switch (pid) {
    case 'projs-table': {
      const activeCount = _projActiveFilterCount();
      const viewToggle = lsViewToggleHtml(_projViewMode, 'setProjViewMode', [['columns', 'Columns']]);
      const groupSelector = _projViewMode === 'group'
        ? `<span class="ing-group-ctl">${lsGroupFieldHtml(_PROJ_GROUP_OPTIONS, _projGroupField, 'setProjGroupField')
          + lsGroupColSortHtml(_projGroupColumnSort, 'setProjGroupColumnSort')}</span>`
        : '';
      // Match the Ingredients header: icon-only cogwheel (label folds into
      // the phone ⋯ menu), wrapped so it hides on phones like the others.
      const colsView  = (_projViewMode === 'cards' || _projViewMode === 'group') ? 'projects-cards' : 'projects';
      const colsLabel = (_projViewMode === 'cards' || _projViewMode === 'group') ? 'Card fields' : 'Columns';
      // Columns mode: same cogwheel slot, but it configures the preview card + depth.
      const fieldsBtn = `<span class="ing-cols-btn">${_projViewMode === 'columns' ? _pcColsBtnHtml() : colsBtn(colsView, colsLabel, true)}</span>`;
      const toolbar = lsListToolbarHtml({
        view: 'projects',
        tableId: 'proj-table',
        csvFilename: 'projects',
        pdfOnclick: 'printProjectsView()',
        fieldsBtn,
        exportMenu: false,   // CSV/XLSX/PDF live in the top action bar's Export ▾
        compact: true,
      });
      // The outer dash-panel header already displays "All Projects (N)"
      // (kept in sync by _updateProjHeaderCount on every filter). The
      // inner card-header used to show its own "All Projects (N)" too —
      // visually duplicating the title. Replaced with an empty spacer
      // so the flex layout still right-aligns the controls.
      return `
        <div class="card-header" style="border-top:none;justify-content:flex-end">
          <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
            <span class="ing-search-wrap"><input id="proj-search" type="text" placeholder="${_projViewMode === 'columns' ? 'Search projects — or type any UID / name to reveal it' : 'Search & filter'}" value="${esc(_projSearchQuery)}" oninput="filterProjects()" title="Search, or a query: status == Active AND priority == High. Fields: name, status, phase, lead, client, dates, custom fields." /><button type="button" class="ing-search-clear" onclick="_sfClear('proj-search')" title="Clear search" aria-label="Clear search">✕</button><button type="button" class="ing-search-info" aria-label="Search and filter help" data-help="<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by name / lead / business unit / status, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• formulas &gt; 3 AND status == 'Active'</div><div>• phase == 'Development'</div><div>• priority == 'High' OR businessUnit contains 'Coatings'</div><div style='margin-top:8px;opacity:.8'>Fields: name, status, phase, priority, lead, businessUnit, site, client, formulas, batches, samples, tests, startDate, targetLaunchDate, + custom. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
            ${groupSelector}
            <button id="proj-fav-toggle" type="button" class="btn btn-secondary btn-sm${_projFavOnly ? ' btn-active' : ''}" onclick="toggleProjFavOnly()" title="Show only favorited projects">${_projFavOnly ? '★' : '☆'} Favorites</button>
            ${viewToggle}
            <button id="proj-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleProjFilterRow()" title="Show filters" aria-label="Filter">
              ${ICON.funnel}${activeCount ? ` <span class="ing-filter-badge">${activeCount}</span>` : ''}
            </button>
            ${toolbar}
          </div>
        </div>
        ${_projFilterRowHtml()}
        <div id="proj-search-status" style="display:none"></div>
        <div id="proj-bulk-bar-wrap" style="display:${_projViewMode==='table'?'':'none'}">${_bulkBarHtml('proj-tbody','bulkDeleteProjects()')}</div>
        <div id="proj-table-region" style="display:${_projViewMode==='table'?'':'none'}">${_renderProjTableHtml(_sortProjects(db.projects))}</div>
        <div id="proj-visual-region" style="display:${_projViewMode==='table'?'none':''}">${_projViewMode==='table'?'':_renderProjVisualContent(_projLastList = _sortProjects(db.projects))}</div>`;
    }

    default: return '';
  }
}

function _projsPanelHtml(pid, span, rowSpan, label, chartType) {
  const def = PROJS_PANELS.find(p => p.id === pid);
  const isChart = !!def?.chart;
  const chartSelector = isChart
    ? `<select class="dash-chart-type" onchange="projsSetChartType('${pid}', this.value)" title="Chart type">
        ${PROJS_CHART_TYPES.map(t => `<option value="${t}"${t===chartType?' selected':''}>${t}</option>`).join('')}
      </select>`
    : '';
  return `<div class="dash-panel" data-pid="${pid}" data-span="${span}" data-rowspan="${rowSpan}"
      style="grid-column:span ${span};grid-row:span ${rowSpan}"
      draggable="true"
      ondragstart="projsDragStart(event,'${pid}')"
      ondragover="projsDragOver(event)"
      ondrop="projsDrop(event,'${pid}')"
      ondragleave="projsDragLeave(event)"
      ondragend="projsDragEnd(event)">
    <div class="card" style="height:100%;display:flex;flex-direction:column">
      <div class="card-header" style="flex-shrink:0">
        <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0">
          <span class="dash-drag-handle" title="Drag to reorder">⠿</span>
          <h2 style="font-size:14px">${label}</h2>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">${chartSelector}</div>
      </div>
      <div style="flex:1;min-height:0;overflow:auto">
        ${_projsPanelBodyHtml(pid)}
      </div>
    </div>
    <button class="dash-close" onclick="projsRemovePanel('${pid}')" title="Remove panel">×</button>
    <div class="dash-resize-handle" onpointerdown="projsResizeStart(event,'${pid}')" title="Drag to resize"></div>
  </div>`;
}

// Compute the labels + values series for a given chart panel id.
function _projsChartSeries(pid) {
  if (pid === 'projs-status-chart') {
    const sc = {};
    db.projects.forEach(p => { const s = p.status || 'Unknown'; sc[s] = (sc[s] || 0) + 1; });
    return { labels: Object.keys(sc), values: Object.values(sc), click: () => navigate('projects'), titleAxis: 'count' };
  }
  if (pid === 'projs-phase-chart') {
    const sc = {};
    db.projects.forEach(p => { const s = p.phase || 'Unspecified'; sc[s] = (sc[s] || 0) + 1; });
    return { labels: Object.keys(sc), values: Object.values(sc), click: () => navigate('projects'), titleAxis: 'count' };
  }
  if (pid === 'projs-bu-chart') {
    const sc = {};
    db.projects.forEach(p => { const s = p.businessUnit || 'Unspecified'; sc[s] = (sc[s] || 0) + 1; });
    return { labels: Object.keys(sc), values: Object.values(sc), click: () => navigate('projects'), titleAxis: 'count' };
  }
  const perProject = (countFn) => {
    const arr = db.projects.map(p => ({ id: p.id, name: p.name, count: countFn(p) }))
      .sort((a, b) => b.count - a.count).slice(0, 10);
    return {
      labels: arr.map(x => x.name),
      values: arr.map(x => x.count),
      click: label => { const p = arr.find(x => x.name === label); if (p) navigate('project-detail', p.id); },
    };
  };
  if (pid === 'projs-forms-chart')   return { ...perProject(p => db.formulations.filter(f => f.projectId === p.id).length), titleAxis: 'formulas' };
  if (pid === 'projs-batches-chart') return { ...perProject(p => {
    const fIds = new Set(db.formulations.filter(f => f.projectId === p.id).map(f => f.id));
    return db.batches.filter(b => fIds.has(b.formulationId)).length;
  }), titleAxis: 'batches' };
  if (pid === 'projs-samples-chart') return { ...perProject(p => {
    const fIds = new Set(db.formulations.filter(f => f.projectId === p.id).map(f => f.id));
    return db.samples.filter(s => fIds.has(s.formulationId)).length;
  }), titleAxis: 'samples' };
  if (pid === 'projs-tests-chart')   return { ...perProject(p => {
    const fIds = new Set(db.formulations.filter(f => f.projectId === p.id).map(f => f.id));
    const sampIds = new Set(db.samples.filter(s => fIds.has(s.formulationId)).map(s => s.id));
    return db.testResults.filter(t => sampIds.has(t.sampleId)).length;
  }), titleAxis: 'tests' };
  if (pid === 'projs-cost-chart')    return { ...perProject(p => {
    const projForms = db.formulations.filter(f => f.projectId === p.id);
    if (!projForms.length || typeof computeFormulationCost !== 'function') return 0;
    const sum = projForms.reduce((s, f) => s + (computeFormulationCost(f).perKg || 0), 0);
    return +(sum / projForms.length).toFixed(2);
  }), titleAxis: 'avg $/kg' };
  return null;
}

function _projsDrawPanelChart(def, layout) {
  const series = _projsChartSeries(def.id);
  if (!series || !series.labels.length) return;
  const canvasId = 'chart-' + def.id;
  const type = layout.chartTypes?.[def.id] || def.defaultType;
  const key = def.id;
  const total = series.values.reduce((a, b) => a + b, 0);
  const fmt = _smartChartFormat(series.values, series.titleAxis);
  const integerScale = _allIntegers(series.values);

  switch (type) {
    case 'pie': {
      const colors = series.labels.map((l, i) => STATUS_COLOR[l] || CHART_PALETTE[i % CHART_PALETTE.length]);
      makeChart(key, canvasId, {
        type: 'pie',
        data: { labels: series.labels, datasets: [{ data: series.values, backgroundColor: colors, borderWidth: 2, borderColor: '#fff', hoverOffset: 6 }] },
        options: {
          responsive: true, maintainAspectRatio: false,   // fill the box, as the donut (chartDonut)
          animation: { duration: 500 },
          plugins: {
            legend: {
              position: 'right',
              labels: {
                font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color, boxWidth: 10, padding: 8,
                generateLabels(chart) {
                  return chart.data.labels.map((label, i) => {
                    const pct = total > 0 ? Math.round(series.values[i] / total * 100) : 0;
                    return { text: `${label} · ${series.values[i].toLocaleString()} (${pct}%)`, fillStyle: colors[i], strokeStyle: '#fff', lineWidth: 2, index: i };
                  });
                },
              },
            },
            tooltip: {
              padding: 8,
              callbacks: {
                label: ctx => {
                  const pct = total > 0 ? Math.round(ctx.raw / total * 100) : 0;
                  return `  ${ctx.label}: ${fmt(ctx.raw)} (${pct}%)`;
                },
              },
            },
          },
          onClick: series.click ? (e, els) => { if (els.length) series.click(series.labels[els[0].index]); } : undefined,
        },
      });
      break;
    }
    case 'bar':
      chartVBar(key, canvasId, series.labels,
        [{ data: series.values, backgroundColor: def.color || '#93c5fd' }],
        series.titleAxis, series.click);
      break;
    case 'hbar':
      chartHBar(key, canvasId, series.labels, series.values, def.color || '#93c5fd', series.titleAxis, series.click);
      break;
    case 'line':
      makeChart(key, canvasId, {
        type: 'line',
        data: { labels: series.labels, datasets: [{
          data: series.values,
          borderColor: def.color || '#2563eb',
          backgroundColor: (def.color || '#2563eb') + '22',
          fill: true, tension: 0.3, pointRadius: 4, pointHoverRadius: 6, pointBackgroundColor: '#fff', pointBorderWidth: 2,
        }] },
        options: {
          responsive: true, maintainAspectRatio: false,
          animation: { duration: 500 },
          plugins: {
            legend: { display: false },
            tooltip: {
              padding: 8,
              callbacks: { label: ctx => `  ${fmt(ctx.raw)}${series.titleAxis ? ' ' + series.titleAxis : ''}` },
            },
          },
          onClick: series.click ? (e, els) => { if (els.length) series.click(series.labels[els[0].index]); } : undefined,
          scales: {
            x: { ticks: { font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color, maxRotation: 40, autoSkip: true }, grid: { display: false } },
            y: { beginAtZero: true,
                 ticks: { font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color, precision: integerScale ? 0 : undefined, callback: v => fmt(v) },
                 grid: { color: '#f1f5f9' } },
          },
        },
      });
      break;
    case 'donut':
    default:
      chartDonut(key, canvasId, series.labels, series.values, series.click);
  }
}

function _drawProjectsCharts() {
  if (!db.projects.length) return;
  const layout = _loadProjsLayout();
  for (const def of PROJS_PANELS) {
    if (!def.chart) continue;
    if (!layout.order.includes(def.id) || _projCostPanel(def.id)) continue;  // hidden
    _projsDrawPanelChart(def, layout);
  }
}

function projsSetChartType(pid, type) {
  if (!PROJS_CHART_TYPES.includes(type)) return;
  _saveProjsLayout({ chartTypes: { [pid]: type } });
  requestAnimationFrame(() => _drawProjectsCharts());
}

function projsRemovePanel(pid) { flPanelRemove('projs-grid', pid, () => _saveProjsLayout()); }

function projsOpenAddMenu(e) {
  flPanelAddMenu(e, { menuId: 'projs-add-menu', gridId: 'projs-grid', panels: PROJS_PANELS.filter(p => !_projCostPanel(p.id)), pickFn: 'projsAddPanel', emptyText: 'All panels are on the projects view' });
}

function projsAddPanel(pid) {
  document.getElementById('projs-add-menu')?.remove();
  const layout = _loadProjsLayout();
  layout.hidden = (layout.hidden || []).filter(id => id !== pid);
  if (!layout.order.includes(pid)) layout.order.push(pid);
  _projsPersistLayout(layout);
  // A new panel is ready to arrange: switch Arrange on BEFORE the redraw, so the
  // render draws the grid and the Done button itself (patching the button after
  // dropped its desktop-only class).
  _projsEditMode = true;
  renderProjects();
}

function renderProjects() {
  document.getElementById('page-title').textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.text.assigned.20e7199ad7", { defaultValue: "Projects" }) : ('Projects'));
  // Link projects to client records (js/clients.js): writes only what's missing.
  try { if (typeof ensureClientEntities === 'function') ensureClientEntities(); } catch (e) { console.warn('[clients] link', e); }
  // Back after a Portfolio Pivot drill-down: restore the pre-drill filter + pivot
  // dimensions BEFORE the list renders, then reopen the pivot in the rAF below.
  // _ppReturn is stamped by _ppDrillDown and rides the nav history entry.
  const _ppReopen = (_currentParams && _currentParams._ppReturn) ? _currentParams._ppReturn : null;
  if (_ppReopen) {
    try {
      Object.keys(_projFilters).forEach(k => { _projFilters[k] = new Set((_ppReopen.filters && _ppReopen.filters[k]) || []); });
      _projFilterRowVisible = _projActiveFilterCount() > 0;
      if (typeof _ppGroupBy !== 'undefined') _ppGroupBy = _ppReopen.group || _ppGroupBy;
      if (typeof _ppMetric !== 'undefined') _ppMetric = _ppReopen.metric || _ppMetric;
    } catch (_) {}
    if (typeof _persistProjFilters === 'function') _persistProjFilters();
  }
  // The Arrange button follows _projsEditMode: a re-render (Table/Cards/Group/
  // Columns switch, a filter) used to reset it to "Arrange" while the grid stayed
  // in arrange mode (Jun, 2026-09-30). Same on a Project page, where the primary
  // "Done" also stays out of the ⋯ menu (topbar-overflow never parks a primary).
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.c4402eb573", { defaultValue: "<button class=\"btn btn-secondary\" onclick=\"openProjectAnalyze()\" title=\"Pivot projects, or their formulas, batches and samples, by status, phase, site, customer and more.\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e\" alt=\"\"> Analyze</button> <button class=\"{{p0}} fl-viewer-ok\" id=\"projs-arrange-btn\" onclick=\"toggleProjsArrange()\">{{p1}}</button> {{p2}} <button class=\"btn btn-primary\" data-tour=\"projects.new\" onclick=\"openProjectModal()\" title=\"New Project\" aria-label=\"New Project\">+<span class=\"tb-cta-label\">&nbsp;Project</span></button>", p0: _projsEditMode ? 'btn btn-primary' : 'btn btn-secondary', p1: _projsEditMode ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.e60de669a9", { defaultValue: "✓ Done" }) : ('✓ Done')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.380e4518c3", { defaultValue: "{{p0}} Arrange", p0: ICON.edit }) : (`${ICON.edit} Arrange`)), p2: typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'proj-table', csvFilename: 'projects', pdfOnclick: 'printProjectsView()', btnClass: 'btn btn-secondary', wrapClass: 'proj-list-export' }) : '' }) : (`
    <button class="btn btn-secondary" onclick="openProjectAnalyze()" title="Pivot projects, or their formulas, batches and samples, by status, phase, site, customer and more."><img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> Analyze</button>
    <button class="${_projsEditMode ? 'btn btn-primary' : 'btn btn-secondary'} fl-viewer-ok" id="projs-arrange-btn" onclick="toggleProjsArrange()">${_projsEditMode ? '✓ Done' : `${ICON.edit} Arrange`}</button>
    ${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'proj-table', csvFilename: 'projects', pdfOnclick: 'printProjectsView()', btnClass: 'btn btn-secondary', wrapClass: 'proj-list-export' }) : ''}
    <button class="btn btn-primary" data-tour="projects.new" onclick="openProjectModal()" title="New Project" aria-label="New Project">+<span class="tb-cta-label">&nbsp;Project</span></button>`));

  const layout = _loadProjsLayout();
  const panelsHtml = layout.order.filter(pid => !_projCostPanel(pid)).map(pid => {
    const def = PROJS_PANELS.find(p => p.id === pid);
    const span      = layout.spans[pid]      ?? (def?.span    ?? 1);
    const rowSpan   = layout.rowSpans[pid]   ?? (def?.rowSpan ?? 1);
    const chartType = layout.chartTypes[pid] ?? def?.defaultType;
    return _projsPanelHtml(pid, span, rowSpan, def?.label ?? pid, chartType);
  }).join('');

  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.d8d8615595", { defaultValue: "{{p0}} <div id=\"projs-grid\" class=\"dash-grid{{p1}}\">{{p2}}</div> <button class=\"dash-add-tile\" onclick=\"projsOpenAddMenu(event)\" title=\"Add panel\"> <span class=\"dash-add-plus\">+</span> <span class=\"dash-add-label\">Add Panel</span> </button>", p0: typeof _projSectionTabsHtml === 'function' ? _projSectionTabsHtml('projects') : '', p1: _projsEditMode ? ' dash-edit' : '', p2: panelsHtml }) : (`
    ${typeof _projSectionTabsHtml === 'function' ? _projSectionTabsHtml('projects') : ''}
    <div id="projs-grid" class="dash-grid${_projsEditMode ? ' dash-edit' : ''}">${panelsHtml}</div>
    <button class="dash-add-tile" onclick="projsOpenAddMenu(event)" title="Add panel">
      <span class="dash-add-plus">+</span>
      <span class="dash-add-label">Add Panel</span>
    </button>
  `));
  if (typeof flPanelGridFit === 'function') flPanelGridFit(document.getElementById('projs-grid'));   // columns to fit the width

  // Restore persistent search + filter state so navigating away and back
  // doesn't reset what the user was looking at.
  if (_projSearchQuery || _projActiveFilterCount() || _projFavOnly) filterProjects();
  requestAnimationFrame(() => {
    _drawProjectsCharts();
    applyColConfig('proj-table','projects');
    flStripeRows('#proj-table tbody');
    _autoSizeProjsTablePanel();
    // Reopen the Portfolio Pivot on Back after a drill-down (state restored above).
    if (_ppReopen && typeof openProjectAnalyze === 'function') openProjectAnalyze();
  });
}

function toggleProjsArrange() {
  _projsEditMode = !_projsEditMode;
  const grid = document.getElementById('projs-grid');
  if (grid) grid.classList.toggle('dash-edit', _projsEditMode);
  const btn = document.getElementById('projs-arrange-btn');
  if (btn) {
    btn.innerHTML = _projsEditMode ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.e60de669a9", { defaultValue: "✓ Done" }) : ('✓ Done')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.380e4518c3", { defaultValue: "{{p0}} Arrange", p0: ICON.edit }) : (`${ICON.edit} Arrange`));
    btn.className = (_projsEditMode ? 'btn btn-primary' : 'btn btn-secondary') + ' fl-viewer-ok';   // layout = own view setting
  }
  window.flTopbarReflow?.();
}

function projsResizeStart(e, pid) {
  if (!_projsEditMode) return;
  // Shared engine (dashboard.js): auto-scroll + room below, so a bottom panel can grow.
  flPanelGridResize(e,
    document.querySelector(`#projs-grid .dash-panel[data-pid="${pid}"]`), document.getElementById('projs-grid'),
    { cols: PROJS_COLS, rowH: PROJS_ROW_H, gap: PROJS_GAP, onDone: () => {
      _saveProjsLayout();
      requestAnimationFrame(() => _drawProjectsCharts());
    } });
}

function projsDragStart(e, pid) { flPanelDragStart(e, 'projs-grid', pid, _projsEditMode); }
function projsDragOver(e) { flPanelDragOver(e); }
function projsDragLeave(e) { flPanelDragLeave(e); }
function projsDrop(e, targetPid) { flPanelDrop(e, 'projs-grid', targetPid, () => _saveProjsLayout()); }
function projsDragEnd(e) { flPanelDragEnd('projs-grid'); }

// Centralised project sort used by the table, cards, and group renderers
// so they all agree on row order.
function _sortProjects(list) {
  return sortData(list, 'projects', (p, col) => {
    if (col === 'formCount') return db.formulations.filter(f => f.projectId === p.id).length;
    return p[col] ?? '';
  });
}

function _renderProjTableHtml(list) {
  return `<div class="table-wrap">
    <table id="proj-table">
      <thead><tr>
        ${bulkCheckboxTh('proj-tbody')}
        ${thSort('projects','uid','ID')}
        ${thSort('projects','name','Name')}
        ${thSort('projects','status','Status')}
        ${thSort('projects','phase','Phase')}
        ${thSort('projects','priority','Priority')}
        ${thSort('projects','lead','Lead')}
        ${thSort('projects','businessUnit','Business Unit')}
        ${thSort('projects','site','Site')}
        ${thSort('projects','customer','Client')}
        ${thSort('projects','startDate','Start Date')}
        ${thSort('projects','targetLaunchDate','Target Launch')}
        ${thSort('projects','formCount','Formulas')}
        ${thSort('projects','description','Description')}
        <th data-col="actions">Actions</th>
      </tr></thead>
      <tbody id="proj-tbody">${renderProjectRows(list)}</tbody>
    </table>
  </div>`;
}

function _renderProjVisualContent(list) {
  if (_projViewMode === 'cards') return _renderProjCardsHtml(list);
  if (_projViewMode === 'group') return _renderProjGroupsHtml(list, _projGroupField);
  if (_projViewMode === 'columns' && typeof _renderProjColumnsHtml === 'function') return _renderProjColumnsHtml(list);
  return '';
}

function _renderProjCardsHtml(list) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flNoMatchMsg('projects', 'projects')}</div>`;
  const hidden = flColHidden('projects-cards');
  return `<div class="ing-card-grid">${list.map(p => _renderProjCardHtml(p, hidden)).join('')}</div>`;
}

function _renderProjCardHtml(p, hidden) {
  hidden = hidden || flColHidden('projects-cards');
  const show = k => !hidden.has(k);
  const fCount = db.formulations.filter(f => f.projectId === p.id).length;
  const badges = `${show('status')   && p.status   ? projectStatusBadge(p.status) : ''}
                  ${show('phase')    && p.phase    ? phaseBadge(p.phase)          : ''}
                  ${show('priority') && p.priority ? priorityBadge(p.priority)    : ''}`.trim();
  const meta = (key, label, value) => show(key) && value
    ? `<div><div style="font-size:10.5px;color:var(--text-muted);letter-spacing:normal">${label}</div><div style="font-size:12.5px">${esc(value)}</div></div>`
    : '';
  const safeName = escJsAttr(p.name);
  return `<div class="ing-card" data-row-id="${p.id}" onclick="navigate('project-detail','${p.id}')">
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);openProjectModal('${p.id}')">${ICON.edit} Edit</button>
        <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateProjectUI('${p.id}')">${ICON.dup} Duplicate</button>
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('project','${p.id}','${safeName}',event)">✕ Delete</button>
      </div>
    </div>
    <div class="ing-card-body">
      <!-- Full-width name, at most three lines (rest on hover); the ID on its own line. -->
      <div class="fl-card-name" style="font-weight:600;font-size:14px;line-height:1.25;color:var(--text);word-break:break-word" data-tip-cropped data-tip="${esc(p.name)}"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('project', p.id)}</span>${esc(p.name)}${_projLockHtml(p)}</div>
      ${show('uid') ? `<div style="margin-top:4px;min-width:0"><span style="font-family:monospace;font-size:10.5px;color:var(--text-muted);white-space:nowrap;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:1px 6px;display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:middle">${esc(p.uid || '')}</span></div>` : ''}
      ${badges ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">${badges}</div>` : ''}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 10px;margin-top:8px">
        ${meta('lead',         'Lead',          p.lead)}
        ${meta('businessUnit', 'Business Unit', p.businessUnit)}
        ${meta('site',         'Site',          p.site)}
        ${meta('customer',     'Client',        p.customer)}
        ${meta('startDate',    'Start',         p.startDate)}
        ${meta('targetLaunchDate','Target Launch', p.targetLaunchDate)}
      </div>
      ${show('description') && p.description ? `<div style="font-size:12px;color:var(--text-muted);margin-top:8px;line-height:1.4">${esc(p.description)}</div>` : ''}
      ${show('formCount') ? `<div style="margin-top:8px;font-size:11.5px;color:var(--text-muted)">${fCount} formula${fCount===1?'':'s'}</div>` : ''}
    </div>
  </div>`;
}

function _renderProjGroupsHtml(list, field) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flNoMatchMsg('projects', 'projects')}</div>`;
  const groups = new Map();
  for (const p of list) {
    const key = (p[field] || '').toString().trim() || 'Unspecified';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  let sortedKeys = [...groups.keys()];
  const mode = _projGroupColumnSort || 'auto';
  if (mode === 'az')         sortedKeys.sort((a, b) => a.localeCompare(b));
  else if (mode === 'za')    sortedKeys.sort((a, b) => b.localeCompare(a));
  else if (mode === 'count-desc') sortedKeys.sort((a, b) => groups.get(b).length - groups.get(a).length || a.localeCompare(b));
  else if (mode === 'count-asc')  sortedKeys.sort((a, b) => groups.get(a).length - groups.get(b).length || a.localeCompare(b));
  const unspecIdx = sortedKeys.indexOf('Unspecified');
  if (unspecIdx >= 0) { sortedKeys.splice(unspecIdx, 1); sortedKeys.push('Unspecified'); }
  const fieldLabel = _PROJ_GROUP_OPTIONS.find(o => o.value === field)?.label || field;
  const hidden = flColHidden('projects-cards');
  return `<div class="ing-group-board">
    ${sortedKeys.map(key => `
      <div class="ing-group-col">
        <div class="ing-group-head">
          <div style="font-size:11px;letter-spacing:normal;color:rgba(255,255,255,0.7);font-weight:600">${esc(fieldLabel)}</div>
          <div style="font-weight:600;font-size:13.5px;margin-top:2px;color:#fff">${esc(key)}</div>
          <div style="font-size:11px;color:rgba(255,255,255,0.7);margin-top:2px">${groups.get(key).length} project${groups.get(key).length===1?'':'s'}</div>
        </div>
        <div class="ing-group-list">
          ${groups.get(key).map(p => _renderProjGroupCardHtml(p, hidden)).join('')}
        </div>
      </div>
    `).join('')}
  </div>`;
}

function _renderProjGroupCardHtml(p, hidden) {
  hidden = hidden || flColHidden('projects-cards');
  const show = k => !hidden.has(k);
  const fCount = db.formulations.filter(f => f.projectId === p.id).length;
  const badges = `${show('status')   && p.status   ? projectStatusBadge(p.status) : ''}
                  ${show('phase')    && p.phase    ? phaseBadge(p.phase)          : ''}
                  ${show('priority') && p.priority ? priorityBadge(p.priority)    : ''}`.trim();
  const safeName = escJsAttr(p.name);
  return `<div class="ing-group-card" data-row-id="${p.id}" onclick="navigate('project-detail','${p.id}')">
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);openProjectModal('${p.id}')">${ICON.edit} Edit</button>
        <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateProjectUI('${p.id}')">${ICON.dup} Duplicate</button>
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('project','${p.id}','${safeName}',event)">✕ Delete</button>
      </div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px">
      <div style="min-width:0;flex:1">
        <div style="font-weight:500;font-size:13px;color:var(--text);word-break:break-word"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('project', p.id)}</span>${esc(p.name)}${_projLockHtml(p)}</div>
      </div>
      ${show('uid') ? `<span style="font-family:monospace;font-size:10px;color:var(--text-muted);white-space:nowrap">${esc(p.uid || '')}</span>` : ''}
    </div>
    ${badges ? `<div style="display:flex;flex-wrap:wrap;gap:3px;margin-top:4px">${badges}</div>` : ''}
    ${show('lead') && p.lead ? `<div style="font-size:11px;color:var(--text-muted);margin-top:4px">${ntr(esc(p.lead))}</div>` : ''}
    ${show('businessUnit') && p.businessUnit ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${ntr(esc(p.businessUnit))}</div>` : ''}
    ${show('customer') && p.customer ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${ntr(esc(p.customer))}</div>` : ''}
    ${show('formCount') ? `<div style="font-size:11px;color:var(--text);margin-top:4px;font-weight:500">${fCount} formula${fCount===1?'':'s'}</div>` : ''}
  </div>`;
}

function printProjectsView() {
  if (_projViewMode === 'table') return printTable('proj-table', 'Projects');
  const region = document.getElementById('proj-visual-region');
  if (!region || !region.children.length) return printTable('proj-table', 'Projects');
  const count = _projViewMode === 'cards'
    ? region.querySelectorAll('.ing-card').length
    : region.querySelectorAll('.ing-group-card').length;
  const extraMeta = _projViewMode === 'group'
    ? `grouped by ${_PROJ_GROUP_OPTIONS.find(o => o.value === _projGroupField)?.label || _projGroupField}`
    : '';
  lsPrintViewWindow({ title: 'Projects', regionHtml: region.innerHTML, mode: _projViewMode, count, extraMeta });
}

function renderProjectRows(list) {
  list = _sortProjects(list);
  if (!list.length) return '<tr class="empty-row"><td colspan="15">No projects match. Click "+ Project" to start.</td></tr>';
  const maxForms = Math.max(...list.map(p => db.formulations.filter(f => f.projectId === p.id).length));
  return list.map(p => {
    const fCount = db.formulations.filter(f => f.projectId === p.id).length;
    return `<tr id="proj-row-${p.id}" data-row-id="${p.id}">
      ${bulkCheckboxTd(p.id, 'proj-tbody')}
      <td>${uidNavBadge(p.uid, 'project-detail', p.id)}</td>
      <td><span onclick="event.stopPropagation()" style="margin-right:5px">${favStarHtml('project', p.id)}</span><a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="navigate('project-detail','${p.id}')">${esc(p.name)}</a>${_projLockHtml(p)}</td>
      <td>${projectStatusBadge(p.status)}</td>
      <td>${phaseBadge(p.phase)}</td>
      <td>${priorityBadge(p.priority)}</td>
      <td>${esc(p.lead||'—')}</td>
      <td>${esc(p.businessUnit||'—')}</td>
      <td>${esc(p.site||'—')}</td>
      <td>${esc(p.customer||'—')}</td>
      <td>${esc(p.startDate ||'—')}</td>
      <td>${p.targetLaunchDate||'—'}</td>
      <td>${miniBar(fCount, maxForms, '#93c5fd')}</td>
      <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-muted)">${esc(p.description||'—')}</td>
      <td data-col="actions" style="white-space:nowrap;text-align:right">${rowActionKebabHtml([
        { label: 'Edit', icon: ICON.edit, onclick: `openProjectModal('${p.id}')` },
        { label: 'Duplicate', icon: ICON.dup, onclick: `duplicateProjectUI('${p.id}')` },
        { label: 'Delete', icon: '<span class="fl-cross" aria-hidden="true"></span>', danger: true, onclick: `confirmDelete('project','${p.id}','${escJsAttr(p.name)}',event)` },
      ])}</td>
    </tr>`;
  }).join('');
}

function toggleProjFavOnly() {
  _projFavOnly = !_projFavOnly;
  const b = document.getElementById('proj-fav-toggle');
  if (b) { b.classList.toggle('btn-active', _projFavOnly); b.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.bfa54be07b", { defaultValue: "{{p0}} Favorites", p0: _projFavOnly ? '★' : '☆' }) : ((_projFavOnly ? '★' : '☆') + ' Favorites')); }
  filterProjects();
}

function filterProjects() {
  _projSearchQuery = document.getElementById('proj-search')?.value || '';
  const rawQ = _projSearchQuery.trim();
  const searchFields = ['name','lead','description','businessUnit','site','customer','phase','priority','status'];
  let filtered = db.projects;
  // Smart-query path via shared engine — falls back to plain text when
  // the query isn't a structured expression. Matches the pattern used
  // in batches.js / samples.js / testing.js / ingredients.js / formulations.js.
  const smart = (typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, db.projects, _smartProjectView, _smartProjectVocab)
    : { filtered: db.projects, isSmart: false, error: '', analysis: null };
  if (smart.isSmart) {
    filtered = smart.filtered;
  } else if (rawQ) {
    const q = rawQ.toLowerCase();
    filtered = filtered.filter(p =>
      searchFields.some(f => (p[f]||'').toString().toLowerCase().includes(q)) ||
      (p.customFields||[]).some(cf => (cf.name||'').toLowerCase().includes(q) || (cf.value||'').toLowerCase().includes(q))
    );
  }
  _renderSmartStatusInto('proj-search-status', smart);
  filtered = filtered.filter(_matchesProjFilters);
  if (_projFavOnly && typeof isFavorite === 'function') filtered = filtered.filter(p => isFavorite('project', p.id));
  let sorted = _sortProjects(filtered);
  // Columns mode: a plain query that matches no project may still name a
  // formula / batch / sample / report — reveal the path to it instead of a
  // blank strip (see _pcRevealFor). Smart queries stay project-scoped.
  if (typeof _pcRevealHint !== 'undefined') _pcRevealHint = '';
  if (_projViewMode === 'columns' && rawQ && !smart.isSmart && !sorted.length && typeof _pcRevealFor === 'function' && _pcRevealFor(rawQ)) {
    sorted = _sortProjects(db.projects);
  }
  _projLastList = sorted;   // the Columns mode re-renders from this on selection
  // Keep the table populated even when hidden — Sort / CSV / PDF / Columns
  // read from the table DOM regardless of view mode.
  const tableRegion = document.getElementById('proj-table-region');
  if (tableRegion) tableRegion.innerHTML = _renderProjTableHtml(sorted);
  const visualRegion = document.getElementById('proj-visual-region');
  if (visualRegion) visualRegion.innerHTML = _renderProjVisualContent(sorted);
  applyColConfig('proj-table','projects');
  flStripeRows('#proj-table tbody');
  _bulkUpdateBar('proj-tbody');
  _updateProjFilterBadge();
  _updateProjHeaderCount(sorted.length);   // a Columns-mode reveal shows every project again
  _persistProjFilters();
  requestAnimationFrame(_autoSizeProjsTablePanel);
}

// Grow the projs-table dashboard panel to fit its natural content height
// when the row count is small, so users don't see an internal scrollbar
// just because the project list is short. Capped so very long lists
// still scroll internally instead of pushing every other panel off-screen.
function _autoSizeProjsTablePanel() {
  const panel = document.querySelector('[data-pid="projs-table"]');
  if (!panel) return;
  const card = panel.querySelector('.card');
  if (!card) return;
  const cardHeader = card.querySelector('.card-header');
  const filterRow  = card.querySelector('#proj-filter-row');
  const tableRegion= card.querySelector('#proj-table-region');
  const visualReg  = card.querySelector('#proj-visual-region');
  const headerH = (cardHeader?.offsetHeight || 0);
  const filterH = (filterRow && filterRow.style.display !== 'none' ? filterRow.offsetHeight : 0);
  const bodyH = _projViewMode === 'table'
    ? (tableRegion?.scrollHeight || 0)
    : (visualReg?.scrollHeight || 0);
  // Add an outer padding allowance for the panel chrome + card padding
  const needed = headerH + filterH + bodyH + 40;
  const rowsNeeded = Math.ceil(needed / (PROJS_ROW_H + PROJS_GAP));
  // Keep within sane bounds: at least the saved layout's value, at most 20
  const layout = _loadProjsLayout();
  const minRow = layout.rowSpans?.['projs-table'] ?? 2;
  const newSpan = Math.min(20, Math.max(minRow, rowsNeeded));
  panel.dataset.rowspan = newSpan;
  panel.style.gridRow = `span ${newSpan}`;
}

function _updateProjHeaderCount(shown) {
  const h2 = document.querySelector('[data-pid="projs-table"] .card-header h2');
  if (!h2) return;
  const total = db.projects.length;
  h2.textContent = shown === total ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.text.assigned.0eac190205", { defaultValue: "All Projects ({{p0}})", p0: total }) : (`All Projects (${total})`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.text.assigned.10ecaefdfe", { defaultValue: "Projects ({{p0}} of {{p1}})", p0: shown, p1: total }) : (`Projects (${shown} of ${total})`));
}

// What a project delete touches (35r): nothing moves with it, but its formulas
// (and their batches, samples, reports) lose their project until it is
// restored. The row / card / bulk deletes said only "moves it to Trash", even
// for a project holding 60 formulas. Lines are HTML-escaped; inUse drives
// Shift's no-confirm delete (js/modals.js).
function _projectDeleteImpact(ids) {
  const set = new Set(ids);
  const it = ids.length === 1 ? 'it' : 'them';
  const plural = (n, w, pl) => `${n} ${n === 1 ? w : (pl || w + 's')}`;
  const forms = (db.formulations || []).filter(f => f && set.has(f.projectId));
  // DOE designs belong to a project too: a project holding only designs counted
  // as unused, so Shift+click deleted it without a word (36b).
  const designs = (db.doeDesigns || []).filter(d => d && set.has(d.projectId));
  const designLine = designs.length ? `• ${plural(designs.length, 'DOE design')} ${designs.length === 1 ? 'keeps its' : 'keep their'} link and reconnect${designs.length === 1 ? 's' : ''} when you restore ${it}.` : '';
  if (!forms.length) return designs.length ? { lines: [designLine], inUse: true } : { lines: [], inUse: false };
  const fids = new Set(forms.map(f => f.id));
  const batches = (db.batches || []).filter(b => b && fids.has(b.formulationId)).length;
  const samples = (db.samples || []).filter(s => s && fids.has(s.formulationId));
  const sids = new Set(samples.map(s => s.id));
  const tests = (db.testResults || []).filter(t => t && sids.has(t.sampleId)).length;
  const under = [batches ? plural(batches, 'batch', 'batches') : '', samples.length ? plural(samples.length, 'sample') : '', tests ? plural(tests, 'test report') : ''].filter(Boolean);
  const withText = under.length ? ` (with ${under.length > 1 ? under.slice(0, -1).join(', ') + ' and ' + under[under.length - 1] : under[0]})` : '';
  return {
    lines: [`• ${plural(forms.length, 'formula')}${withText} ${forms.length === 1 ? 'keeps its link and reconnects' : 'keep their link and reconnect'} when you restore ${it}. Until then ${forms.length === 1 ? 'it shows' : 'they show'} no project.`, designLine].filter(Boolean),
    inUse: true,
  };
}

function bulkDeleteProjects(_confirmed) {
  const ids = getBulkSelected('proj-tbody');
  if (!ids.length) return;
  if (!_confirmed) {
    const imp = _projectDeleteImpact(ids);
    const tail = imp.lines.length ? `\n\nThis also affects:\n${imp.lines.join('\n')}` : '';
    confirmDataAction({ title: `Delete ${ids.length} project${ids.length !== 1 ? 's' : ''}?`, message: `${(ids.length === 1 ? 'You can recover this in Trash.' : 'You can recover these in Trash.')}${tail}`, confirmLabel: ids.length > 1 ? `Delete ${ids.length}` : 'Delete', danger: true, onConfirm: () => bulkDeleteProjects(true) });
    return;
  }
  ids.forEach(id => deleteProject(id));
  flKeepScroll(renderProjects);
}

// ============================================================
// PROJECT DETAIL — tabs (PT1), Overview = Draggable / Resizable Panel Grid
// ============================================================
// PT1 (Jun, 17 Oct, "hybrid"): the four lists grew with the project and pushed Files and the
// Notebook out of reach, so they moved to tabs: Overview · Formulas · Batches · Samples ·
// Test reports · Files & notes, with counts. Overview keeps the arrangeable summary cards. Team's
// access card (_projAccessHtml) stays above the tabs. A tab opens through
// navigate('project-detail', { id, tab }) as on the batch page; there is no URL routing.
// 0267: the money panels, off for a Viewer the owner hides cost from (the saved layout keeps them).
function _projCostPanel(pid) { return (pid === 'proj-cost' || pid === 'projs-cost-chart') && (typeof flCostHidden === 'function' && flCostHidden()); }
const PROJ_DETAIL_PANELS = [
  { id: 'proj-info',     label: 'Project Info', span: 2, rowSpan: 1 },
  { id: 'proj-stats',    label: 'Statistics',   span: 1, rowSpan: 1 },
  { id: 'proj-gantt',    label: 'Pipeline Timeline', span: 3, rowSpan: 2 },
  { id: 'proj-cost',     label: 'Project Cost', span: 3, rowSpan: 1 },
];
// The lists, each a tab now. A saved arrangement keeps their old place untouched (_saveProjLayout),
// so the change is layout only.
const PROJ_LIST_PANELS = [
  { id: 'proj-formulas', tab: 'formulas', label: 'Formulas' },
  { id: 'proj-batches',  tab: 'batches',  label: 'Batches' },
  { id: 'proj-samples',  tab: 'samples',  label: 'Samples' },
  { id: 'proj-tests',    tab: 'tests',    label: 'Test reports' },
];
const PROJ_DETAIL_TABS = ['overview', 'formulas', 'batches', 'samples', 'tests', 'files', 'history'];
// A project's records: one rule for the page's tabs, cards and counts and for its Report (26v).
// A sample belongs by its formula or its batch (a mini-prep sample has no batch, and the page
// used to miss it and its test reports while the report counted them); a test by its sample.
function projRecords(p) {
  const formulations = (db.formulations || []).filter(f => f.projectId === p.id);
  const fIds = new Set(formulations.map(f => f.id));
  const batches = (db.batches || []).filter(b => fIds.has(b.formulationId));
  const bIds = new Set(batches.map(b => b.id));
  const samples = (db.samples || []).filter(s => fIds.has(s.formulationId) || bIds.has(s.batchId));
  const sIds = new Set(samples.map(s => s.id));
  const tests = (db.testResults || []).filter(t => sIds.has(t.sampleId));
  return { formulations, batches, samples, tests };
}
let _activeProjTab = 'overview';
let _lastProjDetailId = null;
const PROJ_DEFAULT_VISIBLE = ['proj-info','proj-stats','proj-gantt','proj-cost'];
const PROJ_LAYOUT_KEY = 'formlab_proj_layout';
const PROJ_COLS  = 3;
const PROJ_ROW_H = 220;
const PROJ_GAP   = 16;
let _projEditMode = false;
let _projDetailId = null;

function _loadProjLayout() {
  let saved = null;
  try {
    const raw = localStorage.getItem(PROJ_LAYOUT_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {}
  if (!saved) saved = {};
  saved.order    ||= [];
  saved.spans    ||= {};
  saved.rowSpans ||= {};
  saved.hidden   ||= [];
  saved.sized    ||= [];   // cards the user resized (26v); the rest size to their content
  const visitedKnown = new Set([...saved.order, ...saved.hidden]);
  PROJ_DETAIL_PANELS.forEach(p => {
    if (!visitedKnown.has(p.id)) {
      if (PROJ_DEFAULT_VISIBLE.includes(p.id)) saved.order.push(p.id);
      else                                      saved.hidden.push(p.id);
    }
    if (saved.spans[p.id]    == null) saved.spans[p.id]    = p.span;
    if (saved.rowSpans[p.id] == null) saved.rowSpans[p.id] = p.rowSpan;
  });
  return saved;
}

function _saveProjLayout() {
  const panels = [...document.querySelectorAll('#proj-detail-grid .dash-panel[data-pid]')];
  const order = panels.map(el => el.dataset.pid);
  const spans = {};
  const rowSpans = {};
  panels.forEach(el => {
    spans[el.dataset.pid]    = parseInt(el.dataset.span)    || 1;
    rowSpans[el.dataset.pid] = parseInt(el.dataset.rowspan) || 1;
  });
  const visible = new Set(order);
  const hidden = PROJ_DETAIL_PANELS.map(p => p.id).filter(id => !visible.has(id));
  // The lists live in tabs (PT1): whatever a saved arrangement held for them is carried as it was.
  const prev = _loadProjLayout(), listIds = PROJ_LIST_PANELS.map(l => l.id);
  prev.order.filter(id => listIds.includes(id)).forEach(id => order.push(id));
  prev.hidden.filter(id => listIds.includes(id)).forEach(id => hidden.push(id));
  listIds.forEach(id => {
    if (prev.spans[id] != null) spans[id] = prev.spans[id];
    if (prev.rowSpans[id] != null) rowSpans[id] = prev.rowSpans[id];
  });
  const sized = new Set(prev.sized);
  if (_projJustSized) { sized.add(_projJustSized); _projJustSized = null; }
  PROJ_DETAIL_PANELS.forEach(d => { if (!sized.has(d.id) && prev.rowSpans[d.id] != null) rowSpans[d.id] = prev.rowSpans[d.id]; });
  _projPersistLayout({ order, spans, rowSpans, hidden, sized: [...sized] });
}

// Persist the Project-page layout (one layout for every project). Synced like
// the Projects list above — saveViewPref, user actions only, never on render.
function _projPersistLayout(layout) {
  const val = JSON.stringify(layout);
  if (typeof saveViewPref === 'function') saveViewPref(PROJ_LAYOUT_KEY, val);
  else { try { localStorage.setItem(PROJ_LAYOUT_KEY, val); } catch (_) {} }
}

// The stored layout string the open Project page was last painted from. The
// rehydrator below compares against it, so a settings pull repaints the page
// only when the layout really changed — the page carries the notebook and
// attachments, and repainting it on every 60 s pull would throw away a note
// being typed. 'project-detail' is not in _VIEW_PREF_VIEWS, so nothing else
// repaints it after a pull.
let _projLayoutPainted = null;

// One-time carry-over (19o). Before this build both layouts were device-local, so
// no Pro user's cloud copy holds them yet, and a settings pull removes a synced key
// the cloud lacks — every existing Projects arrangement would reset once. So at load
// (before Pro boots) this device's two layouts are stashed with the account that
// owned the device (formlab_db_owner), and the first rehydrate after a pull hands
// them to saveViewPref only where that pull left the key empty, i.e. the cloud had
// none. A different account (or a Free session's leftovers, owner null) gets
// nothing. Spent once either way: '0' means spent or nothing to carry.
const PROJ_LAYOUT_CARRY_KEY = 'formlab_proj_layouts_carry';
try {
  if (localStorage.getItem(PROJ_LAYOUT_CARRY_KEY) === null) {
    const vals = {};
    [PROJS_LAYOUT_KEY, PROJ_LAYOUT_KEY].forEach(k => { const v = localStorage.getItem(k); if (v) vals[k] = v; });
    localStorage.setItem(PROJ_LAYOUT_CARRY_KEY, Object.keys(vals).length
      ? JSON.stringify({ owner: localStorage.getItem('formlab_db_owner'), vals }) : '0');
  }
} catch (_) {}
function _projLayoutCarrySpend() {
  let c = null;
  try { const raw = localStorage.getItem(PROJ_LAYOUT_CARRY_KEY); if (raw && raw !== '0') c = JSON.parse(raw); } catch (_) {}
  if (!c || !c.vals) return;
  const u = window.__pro?.getCurrentUser?.();
  const uid = u && (u.userId || u.id);
  if (!uid) return;   // no signed-in user yet (identity reset runs early): wait for the pull
  try { localStorage.setItem(PROJ_LAYOUT_CARRY_KEY, '0'); } catch (_) {}
  if (c.owner !== uid) return;
  Object.keys(c.vals).forEach(k => {
    if ((k === PROJS_LAYOUT_KEY || k === PROJ_LAYOUT_KEY) && localStorage.getItem(k) === null) saveViewPref(k, c.vals[k]);
  });
}

if (typeof registerViewPrefRehydrator === 'function') {
  registerViewPrefRehydrator(function () {
    try { _projLayoutCarrySpend(); } catch (_) {}
    try {
      if (typeof currentView === 'undefined' || currentView !== 'project-detail' || !_projDetailId || _projEditMode) return;
      let raw = null;
      try { raw = localStorage.getItem(PROJ_LAYOUT_KEY); } catch (_) {}
      if (raw !== _projLayoutPainted) renderProjectDetail(_projDetailId);
    } catch (_) {}
  });
}

// Project Pipeline Timeline: a Gantt of the project (29 Nov; it was dots on a date line, one row per formula, and
// showed when things happened but not how far along the project is).
//   Top row:  the project, start → target launch (or end date), the part behind today filled in.
//   A row per formula, ordered by when its lab work began: a bar from its first batch to its latest test, colored by
//             the formula's status; batches as small squares and tests as dots (pass / fail) on it; passes at the end.
//   Lines:    today (blue) and target launch (dashed) down every row. Formulas with no lab work share one row.
// Every line is drawn inside its own row, so the project report can split the chart between pages (opt.print: no
// links, no scrolling, up to 40 rows).
const _projGanttAll = new Set();   // projects showing every formula row
function _projGanttToggleAll(id) {
  if (_projGanttAll.has(id)) _projGanttAll.delete(id); else _projGanttAll.add(id);
  if (typeof renderProjectDetail === 'function') renderProjectDetail(id);
}
// A narrow panel: month labels that would run into the one before are hidden, again on every resize.
function _projGanttThin() {
  document.querySelectorAll('.fl-gantt-ticks').forEach(box => {
    const run = () => {
      let right = -Infinity;
      [...box.children].forEach(sp => {
        sp.style.visibility = '';
        const r = sp.getBoundingClientRect();
        if (r.left < right + 4) sp.style.visibility = 'hidden'; else right = r.right;
      });
    };
    run();
    if (!box.__thin && typeof ResizeObserver === 'function') { box.__thin = new ResizeObserver(run); box.__thin.observe(box); }
  });
}
const _GANTT_FORM_COL = { 'Approved': '#16a34a', 'Active': '#16a34a', 'Under Review': '#d97706', 'Draft': '#3b82f6', 'Archived': '#94a3b8', 'Rejected': '#dc2626' };
function _projGanttHtml(p, formulations, batches, samples, tests, opt) {
  const print = !!(opt && opt.print), DAY = 86400000;
  const e = s => (typeof _rEsc === 'function' && print) ? _rEsc(s) : esc(s);
  const day = v => { if (!v) return null; const ms = Date.parse(flLocalDay(v)); return Number.isFinite(ms) ? ms : null; };   // a local day, read as its UTC midnight
  const fmt = (ms, yr) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(yr ? { year: 'numeric' } : {}), timeZone: 'UTC' });   // plain days parse to UTC midnights
  const empty = msg => print ? '' : `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--dk-faint, #94a3b8);font-size:13px;text-align:center;padding:24px">${msg}</div>`;
  if (!formulations.length) return empty('No formulas yet. Add one to start the timeline.');

  const today = Date.parse(flTodayIso());
  const start = day(p.startDate), launch = day(p.targetLaunchDate), end = day(p.endDate);
  const goal = launch || end;
  const live = !['Completed', 'Cancelled'].includes(p.status);

  // Per formula: its batches, samples and tests, dated.
  const testState = t => typeof _testRollupStatus === 'function' ? _testRollupStatus(t.measurements || [], t.templateId, t) : '';
  const lanes = formulations.map(f => {
    const fb = batches.filter(b => b.formulationId === f.id);
    const bIds = new Set(fb.map(b => b.id));
    const fs = samples.filter(s => bIds.has(s.batchId));
    const sIds = new Set(fs.map(s => s.id));
    const ft = tests.filter(t => sIds.has(t.sampleId));
    const ev = [];
    fb.forEach(b => { const ms = day(b.preparedDate || b.createdAt); if (ms != null) ev.push({ k: 'b', ms, r: b }); });
    fs.forEach(s => { const ms = day(s.preparedDate || s.createdAt); if (ms != null) ev.push({ k: 's', ms, r: s }); });
    ft.forEach(t => { const ms = day(t.testDate || t.createdAt); if (ms != null) ev.push({ k: 't', ms, r: t, st: testState(t) }); });
    // Shipments (Jun, 11 Dec, dogfooding "start to ship": the timeline stopped at the last test). One mark per
    // shipment, on the formula's row; the bar runs to the last one.
    // Same day, one mark (three shipments of BATCH-0230 on 11 Dec sat on one spot): its tip lists them.
    const shipDay = new Map();
    fb.forEach(b => ((typeof _batchLedger === 'function') ? _batchLedger(b) : (b.stockLedger || [])).forEach(x => {
      if (!x || x.kind !== 'shipment') return;
      const ms = day(x.ts || x.at); if (ms == null) return;
      const v = shipDay.get(ms) || { k: 'sh', ms, r: b, xs: [] };
      v.xs.push({ b, x }); shipDay.set(ms, v);
    }));
    shipDay.forEach(v => ev.push(v));
    const pass = ev.filter(x => x.k === 't' && x.st === 'pass').length, fail = ev.filter(x => x.k === 't' && x.st === 'fail').length;
    const first = ev.length ? Math.min(...ev.map(x => x.ms)) : null, last = ev.length ? Math.max(...ev.map(x => x.ms)) : null;
    return { f, ev, first, last, pass, fail, judged: pass + fail };
  });
  const active = lanes.filter(l => l.first != null).sort((a, b) => a.first - b.first || a.last - b.last);
  const idle = lanes.filter(l => l.first == null);

  const pts = active.flatMap(l => [l.first, l.last]).concat([start, goal].filter(x => x != null));
  if (live) pts.push(today);
  if (!active.length && start == null && goal == null) return empty('No dates yet. Set a start and target launch, or make a batch.');
  let t0 = Math.min(...pts), t1 = Math.max(...pts);
  if (t1 - t0 < 14 * DAY) { const mid = (t0 + t1) / 2; t0 = mid - 7 * DAY; t1 = mid + 7 * DAY; }
  const pad = (t1 - t0) * 0.03; t0 -= pad; t1 += pad;
  const x = ms => Math.max(0, Math.min(100, (ms - t0) / (t1 - t0) * 100));
  const X = ms => x(ms).toFixed(2) + '%';

  const days = (t1 - t0) / DAY;
  const stepD = days <= 60 ? 7 : days <= 180 ? 14 : days <= 400 ? 30 : days <= 800 ? 61 : days <= 1900 ? 91 : 182;
  const ticks = [];
  if (stepD >= 30) {   // month starts
    const d = new Date(t0); let y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    const every = Math.round(stepD / 30.4);
    for (let ms = Date.UTC(y, m, 1); ms <= t1; ) { ticks.push(ms); m += every; ms = Date.UTC(y, m, 1); }
  } else { for (let ms = Math.ceil(t0 / (stepD * DAY)) * stepD * DAY; ms <= t1; ms += stepD * DAY) ticks.push(ms); }
  // "Aug", "Sep" … with the year on the first and on January ("Aug 26" read as a day); weekly ticks "Aug 3".
  const tickLbl = (ms, i) => { const d = new Date(ms); return d.toLocaleDateString(undefined, stepD >= 30 ? { month: 'short', ...(i === 0 || d.getUTCMonth() === 0 ? { year: 'numeric' } : {}), timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' }); };

  const LABEL_W = print ? 170 : 200, END_W = 44, ROW_H = print ? 20 : 26;
  // Printed on white paper: darker greys and status colors, 4.5 : 1 or more (30 Nov: month labels read 2.6 : 1 in the
  // project report). The screen keeps its own.
  const BLUE = '#2563eb', GREY = print ? '#64748b' : 'var(--dk-faint, #94a3b8)';
  const OK_C = print ? '#15803d' : 'var(--dk-green-fg, #16a34a)', MID_C = print ? '#b45309' : 'var(--dk-amber-fg, #d97706)', BAD_C = print ? '#b91c1c' : 'var(--dk-red-fg, #dc2626)';
  // The lines every row carries: month guides, today, target launch.
  const guides = ticks.map(ms => `<i style="position:absolute;left:${X(ms)};top:0;bottom:0;width:1px;background:var(--dk-raised, #eef1f5)"></i>`).join('')
    + (live && today >= t0 && today <= t1 ? `<i style="position:absolute;left:${X(today)};top:0;bottom:0;width:0;border-left:2px solid ${BLUE};opacity:.55"></i>` : '')
    + (goal != null ? `<i style="position:absolute;left:${X(goal)};top:0;bottom:0;width:0;border-left:1.5px dashed ${GREY}"></i>` : '');
  const link = (view, id, inner, style, tip) => print ? `<span style="${style}">${inner}</span>`
    : `<a onclick="navigate('${view}','${id}')"${tip ? ` title="${e(tip)}"` : ''} style="${style};cursor:pointer">${inner}</a>`;
  const row = (label, track, endCell, opts = {}) => `<div class="fl-gantt-row" style="display:flex;align-items:stretch;height:${opts.h || ROW_H}px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)${opts.bg ? ';background:' + opts.bg : ''}">
      <div style="width:${LABEL_W}px;flex-shrink:0;display:flex;align-items:center;gap:6px;padding:0 8px;min-width:0;font-size:${print ? 10 : 11.5}px">${label}</div>
      <div style="flex:1;position:relative;min-width:0">${guides}${track}</div>
      <div style="width:${END_W}px;flex-shrink:0;display:flex;align-items:center;justify-content:flex-end;padding-right:8px;font-size:${print ? 9.5 : 11}px;font-variant-numeric:tabular-nums">${endCell || ''}</div>
    </div>`;

  // Header: Today and Launch on a row of their own above the month labels, so neither covers a date (29 Nov: "Feb" ran
  // into "Launch"). Close together, they turn away from each other: the earlier reads left of its line, the later right.
  const fl = [];
  if (goal != null) fl.push({ ms: goal, txt: launch ? 'Launch' : 'End', col: 'var(--dk-text-3, #475569)' });
  if (live && today >= t0 && today <= t1) fl.push({ ms: today, txt: 'Today', col: BLUE });
  fl.sort((a, b) => a.ms - b.ms);
  // Close together (or one at an edge pushing into the other), they share one label between their lines.
  const close = fl.length === 2 && x(fl[1].ms) - x(fl[0].ms) < 12;
  const flag = (f, i) => {
    const at = x(f.ms), shift = at > 92 ? '-100%' : at < 8 ? '0' : '-50%';
    return `<span style="position:absolute;left:${X(f.ms)};top:0;transform:translateX(${shift});font-size:${print ? 8.5 : 10}px;line-height:1.3;font-weight:600;color:${f.col};white-space:nowrap;padding:0 3px">${f.txt}</span>`;
  };
  if (close) fl.splice(0, 2, { ms: (fl[0].ms + fl[1].ms) / 2, txt: `<span style="color:${fl[0].col}">${fl[0].txt}</span> · <span style="color:${fl[1].col}">${fl[1].txt}</span>`, col: GREY });
  const lblH = print ? 14 : 16, flagH = fl.length ? (print ? 12 : 14) + 2 : 0;   // + 2: a gap, so the flags never touch the months (the report's line height ran them together, 30 Nov)
  const head = `<div style="display:flex;height:${lblH + flagH}px;border-bottom:1px solid var(--border, #e2e8f0)">
      <div style="width:${LABEL_W}px;flex-shrink:0"></div>
      <div style="flex:1;position:relative;min-width:0">
        ${fl.length ? `<div style="position:absolute;left:0;right:0;top:1px;height:${flagH}px">${fl.map(flag).join('')}</div>` : ''}
        <div class="fl-gantt-ticks" style="position:absolute;left:0;right:0;bottom:0;height:${lblH}px">${ticks.map((ms, i) => `<span style="position:absolute;left:${X(ms)};bottom:3px;padding-left:3px;font-size:${print ? 8.5 : 10}px;line-height:1.2;color:${GREY};white-space:nowrap">${e(tickLbl(ms, i))}</span>`).join('')}</div>
      </div>
      <div style="width:${END_W}px;flex-shrink:0;display:flex;align-items:flex-end;justify-content:flex-end;padding:0 8px 3px 0;font-size:${print ? 8.5 : 10}px;line-height:1.2;color:${GREY}"${print ? '' : ' title="Tests passed of those judged"'}>Pass</div>
    </div>`;

  // The project row: start → goal, the elapsed part filled.
  let projTrack = '';
  if (start != null && goal != null && goal > start) {
    const done = Math.max(start, Math.min(goal, live ? today : goal));
    projTrack = `<div style="position:absolute;left:${X(start)};width:${(x(goal) - x(start)).toFixed(2)}%;top:50%;height:12px;margin-top:-6px;border-radius:6px;background:${BLUE}1f;border:1px solid ${BLUE}66;overflow:hidden"><div style="width:${((done - start) / (goal - start) * 100).toFixed(1)}%;height:100%;background:${BLUE}59"></div></div>`;
  } else if (start != null && live && today > start) {   // no goal date: start → today, open at the end
    projTrack = `<div style="position:absolute;left:${X(start)};width:${(x(today) - x(start)).toFixed(2)}%;top:50%;height:12px;margin-top:-6px;border-radius:6px 0 0 6px;background:${BLUE}59;border:1px solid ${BLUE}66;border-right:0"></div>`;
  } else if (start != null) projTrack = `<i style="position:absolute;left:${X(start)};top:50%;margin-top:-5px;width:10px;height:10px;border-radius:50%;background:${BLUE};transform:translateX(-50%)"></i>`;
  if (goal != null) projTrack += `<i style="position:absolute;left:${X(goal)};top:50%;width:9px;height:9px;margin-top:-4.5px;background:var(--dk-text-3, #475569);transform:translateX(-50%) rotate(45deg)"></i>`;
  let progress = '';
  if (start != null && goal != null && goal > start) {
    const total = Math.round((goal - start) / DAY), left = Math.round((goal - today) / DAY);
    progress = !live ? `${e(p.status)}` : today < start ? `Starts in ${Math.round((start - today) / DAY)} days`
      : left >= 0 ? `Day ${Math.round((today - start) / DAY) + 1} of ${total} · ${left} day${left === 1 ? '' : 's'} to ${launch ? 'launch' : 'end'}`
      : `<span style="color:var(--dk-red-fg, #dc2626)">${-left} day${left === -1 ? '' : 's'} past ${launch ? 'target launch' : 'end date'}</span>`;
  }
  const projLabel = `<span style="font-weight:600;color:var(--dk-text, #0f172a);white-space:nowrap">Project</span>${p.phase ? (print ? `<span style="color:${GREY};white-space:nowrap">${e(p.phase)}</span>` : (typeof phaseBadge === 'function' ? phaseBadge(p.phase) : e(p.phase))) : ''}`;

  const passCell = l => l.judged ? `<span style="color:${l.fail ? (l.pass ? MID_C : BAD_C) : OK_C};font-weight:600">${l.pass}/${l.judged}</span>` : '';
  const laneHtml = l => {
    const col = _GANTT_FORM_COL[l.f.status] || '#3b82f6';
    const w = Math.max(x(l.last) - x(l.first), 0.8);
    const bar = link('formulation-detail', l.f.id, '', `position:absolute;left:${X(l.first)};width:${w.toFixed(2)}%;top:50%;height:${print ? 8 : 10}px;margin-top:${print ? -4 : -5}px;border-radius:5px;background:${col}26;border:1px solid ${col}99;z-index:1;display:block`);
    const shipTip = v => v.xs.map(({ b, x }) => { const c = x.clientId ? ((db.clients || []).find(y => y && y.id === x.clientId) || {}).name : ''; const q = Math.abs(parseFloat(x.delta) || 0);
      return `${b.uid || 'Batch'} shipped ${+q.toFixed(3)} ${b.unit || ''}${(c || x.customer) ? ' to ' + (c || x.customer) : ''}`; }).join('\n') + ` · ${fmt(v.ms)}`;
    const marks = l.ev.filter(v => v.k !== 's').map(v => v.k === 'sh'
      ? link('batch-detail', v.r.id, '', `position:absolute;left:${X(v.ms)};top:50%;width:0;height:0;margin-top:-4px;transform:translateX(-50%);border-left:4px solid transparent;border-right:4px solid transparent;border-bottom:7px solid #7c3aed;z-index:3;display:block`, shipTip(v))
      : v.k === 'b'
      ? link('batch-detail', v.r.id, '', `position:absolute;left:${X(v.ms)};top:50%;width:6px;height:6px;margin-top:-3px;transform:translateX(-50%);background:#b45309;border-radius:1px;z-index:2;display:block`, `${v.r.uid || 'Batch'} · ${fmt(v.ms)}`)
      : link('test-detail', v.r.id, '', `position:absolute;left:${X(v.ms)};top:50%;width:6px;height:6px;margin-top:-3px;transform:translateX(-50%);border-radius:50%;background:${v.st === 'pass' ? '#16a34a' : v.st === 'fail' ? '#dc2626' : '#64748b'};box-shadow:0 0 0 1px var(--dk-surface, #fff);z-index:3;display:block`, `${v.r.reportName || v.r.uid || 'Test'} · ${fmt(v.ms)}`)).join('');
    const name = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dk-text, #0f172a);font-weight:500"${print ? '' : ` title="${e(l.f.name || '')}"`}>${e(l.f.name || l.f.uid || 'Formula')}</span>`;
    return row(print ? name : link('formulation-detail', l.f.id, name, 'display:flex;min-width:0;text-decoration:none;color:inherit'), bar + marks, passCell(l));
  };

  // On paper the chart stays whole on one page (30 Nov: 30 rows split it across a page break, its frame and today line
  // running through the gap); the report's Formulas table lists them all.
  const cap = print ? 16 : (_projGanttAll.has(p.id) || active.length <= 14 ? Infinity : 12);
  const shown = active.slice(0, cap), hidden = active.length - shown.length;
  let rows = shown.map(laneHtml).join('');
  if (hidden > 0) rows += row(print ? `<span style="color:${GREY}">+${hidden} more formula${hidden === 1 ? '' : 's'}</span>`
    : `<button type="button" class="btn btn-ghost btn-sm btn-mini" onclick="_projGanttToggleAll('${p.id}')" style="padding:1px 6px;font-size:11px">Show all ${active.length}</button>`, '', '');
  else if (!print && _projGanttAll.has(p.id) && active.length > 14) rows += row(`<button type="button" class="btn btn-ghost btn-sm btn-mini" onclick="_projGanttToggleAll('${p.id}')" style="padding:1px 6px;font-size:11px">Show fewer</button>`, '', '');
  if (idle.length) rows += row(`<span style="color:${GREY};white-space:nowrap;overflow:hidden;text-overflow:ellipsis"${print ? '' : ` title="${e(idle.map(l => l.f.name || l.f.uid).join(', '))}"`}>${idle.length} formula${idle.length === 1 ? '' : 's'} not made yet</span>`, '', '');

  const counts = `${active.length} of ${formulations.length} formula${formulations.length === 1 ? '' : 's'} made · ${batches.length} batch${batches.length === 1 ? '' : 'es'} · ${tests.length} test${tests.length === 1 ? '' : 's'}`;
  const sw = (bg, br, r) => `<span style="display:inline-block;width:${r ? 6 : 12}px;height:${r ? 6 : 7}px;background:${bg};${br ? 'border:1px solid ' + br + ';' : ''}border-radius:${r ? '50%' : '3px'};vertical-align:0"></span>`;
  const legend = `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:${print ? 9 : 11}px;color:var(--dk-muted, #64748b);margin:${print ? '4px 0 0' : '0 0 6px'}">
      <span>${sw('#3b82f626', '#3b82f699')} lab work, by formula status</span>
      <span><span style="display:inline-block;width:6px;height:6px;background:#b45309;border-radius:1px"></span> batch</span>
      <span>${sw('#16a34a', '', 1)} pass</span><span>${sw('#dc2626', '', 1)} fail</span>
      <span><span style="display:inline-block;width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-bottom:7px solid #7c3aed;vertical-align:0"></span> shipment</span>
      <span><span style="display:inline-block;width:0;height:10px;border-left:2px solid ${BLUE};vertical-align:-1px"></span> today</span>
      ${goal != null ? `<span><span style="display:inline-block;width:0;height:10px;border-left:1.5px dashed ${GREY};vertical-align:-1px"></span> ${launch ? 'target launch' : 'end date'}</span>` : ''}
      ${print ? '' : `<span style="margin-left:auto;color:${GREY}">${counts}</span>`}
    </div>`;
  const sumLine = (start != null || goal != null) ? `<div style="font-size:${print ? 10 : 12}px;color:var(--dk-text-3, #475569);margin:0 0 6px">${start != null ? e(fmt(start, true)) : '…'} → ${goal != null ? e(fmt(goal, true)) : '…'}${goal != null ? ` <span style="color:${GREY}">(${launch ? 'target launch' : 'end date'})</span>` : ''}${progress ? ' · ' + progress : ''}</div>` : '';

  if (print) return `<div class="rpt-gantt rpt-chart">${sumLine}<div style="border:1px solid #d6dae0;border-radius:4px">${head}${row(projLabel, projTrack, '', { bg: '#f8fafc' })}${rows}</div>${legend}</div>`;
  return `<div style="height:100%;display:flex;flex-direction:column;padding:8px 12px 6px;overflow:hidden;font-size:12px;color:var(--dk-text-3, #475569)">
    ${legend}${sumLine}
    <div style="flex:1;min-height:0;overflow-y:auto;border:1px solid var(--border);border-radius:6px;background:var(--dk-surface, #fff)">
      <div style="position:sticky;top:0;z-index:5;background:var(--dk-surface, #fff)">${head}${row(projLabel, projTrack, '', { bg: 'var(--dk-subtle, #f8fafc)' })}</div>
      ${rows}
    </div>
  </div>`;
}

// Project-detail sub-tables that get sort + column-resize. Maps the sort
// "view" key → the panel id that renders it + the table's DOM id.
const _PROJ_SUBTABLES = {
  projFormulas: { pid: 'proj-formulas', tableId: 'proj-formulas-table' },
  projBatches:  { pid: 'proj-batches',  tableId: 'proj-batches-table' },
  projSamples:  { pid: 'proj-samples',  tableId: 'proj-samples-table' },
  // Test reports sort and resize like the other tabs (Jun, 2026-10-20).
  projTests:    { pid: 'proj-tests',    tableId: 'proj-tests-table' },
};

// Re-render one panel body in place (sort clicks + compare-selection) without
// rebuilding the whole grid, then re-apply column-resize handles.
function _projRerenderPanel(pid) {
  const p = db.projects.find(x => x.id === _projDetailId);
  if (!p) return;
  // Preserve the Formulas selection across the re-render (e.g. sort).
  if (pid === 'proj-formulas' && document.getElementById('proj-formulas-tbody')) {
    _projFormSelStore = { projectId: _projDetailId, ids: getBulkSelected('proj-formulas-tbody') };
  }
  const formulations = db.formulations.filter(f => f.projectId === p.id);
  const el = document.getElementById('proj-panel-body-' + pid);
  if (!el) return;
  el.innerHTML = _projPanelBodyHtml(pid, p, formulations);
  if (pid === 'proj-gantt') _projGanttThin();
  _projApplyColConfig();
  // Re-sync the selection bar + select-all to the (re-checked) rows.
  if (pid === 'proj-formulas' && document.getElementById('proj-formulas-tbody')) bulkCbChange('proj-formulas-tbody');
}

// Enable column-resize on whichever sub-tables are currently mounted.
function _projApplyColConfig() {
  if (typeof applyColConfig !== 'function') return;
  Object.entries(_PROJ_SUBTABLES).forEach(([view, { tableId }]) => {
    if (document.getElementById(tableId)) applyColConfig(tableId, view);
  });
}

// Register sort re-render hooks once (sorting.js is loaded before this file).
if (typeof _SORT_RENDER_MAP !== 'undefined') {
  Object.entries(_PROJ_SUBTABLES).forEach(([view, { pid }]) => {
    _SORT_RENDER_MAP[view] = () => _projRerenderPanel(pid);
  });
}

// Persisted Formulas-table selection for the current project, so it survives
// the round-trip to Compare (back button) and sort re-renders. Scoped by
// project id; a different project starts fresh.
let _projFormSelStore = null; // { projectId, ids: [] }
function _projFormIsSelected(id) {
  return !!_projFormSelStore && _projFormSelStore.projectId === _projDetailId && _projFormSelStore.ids.includes(id);
}
function _projFormClearSel() {
  _projFormSelStore = null;
  bulkClearAll('proj-formulas-tbody');
}

// Compare the formulas selected in the project's Formulas table — reuses the
// Formulations Analyze "Compare" workspace (composition / cost / properties).
function formProjCompare() {
  const ids = getBulkSelected('proj-formulas-tbody');
  if (ids.length < 2) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.56a64cf7a8", { defaultValue: "Pick at least 2 formulas to compare." }) : ('Pick at least 2 formulas to compare.'))); return; }
  _projFormSelStore = { projectId: _projDetailId, ids };   // remember for the back trip
  _fCompareIds = ids.slice(0, 8);
  _fAnalysisTab = 'compare';
  _fAnalysisOpen = true;   // module state in formulations.js; the panel opens on render
  navigate('formulations');
}

function _projPanelBodyHtml(pid, p, formulations) {
  const { batches: projBatches, samples: projSamples, tests: projTests } = projRecords(p);

  switch (pid) {
    case 'proj-gantt':
      return _projGanttHtml(p, formulations, projBatches, projSamples, projTests);

    case 'proj-info': {
      const cf = (p.customFields || []).filter(c => c.name);
      return `<div style="padding:16px 18px">
        <div class="detail-grid" style="grid-template-columns:repeat(4,1fr)">
          <div class="detail-field"><div class="label">ID</div><div class="value">${uidBadge(p.uid)}</div></div>
          <div class="detail-field"><div class="label">Status</div><div class="value">${projectStatusBadge(p.status)}</div></div>
          <div class="detail-field"><div class="label">Phase</div><div class="value">${phaseBadge(p.phase)}</div></div>
          <div class="detail-field"><div class="label">Priority</div><div class="value">${priorityBadge(p.priority)}</div></div>
          <div class="detail-field"><div class="label">Lead</div><div class="value">${esc(p.lead||'—')}</div></div>
          <div class="detail-field"><div class="label">Business Unit</div><div class="value">${esc(p.businessUnit||'—')}</div></div>
          <div class="detail-field"><div class="label">Site / Location</div><div class="value">${esc(p.site||'—')}</div></div>
          <div class="detail-field"><div class="label">Client</div><div class="value">${p.customer ? (typeof clientLinkHtml === 'function' ? clientLinkHtml(p.customer, p.clientId) : esc(p.customer)) : '—'}</div></div>
          <div class="detail-field"><div class="label">Start Date</div><div class="value">${esc(p.startDate ||'—')}</div></div>
          <div class="detail-field"><div class="label">End Date</div><div class="value">${esc(p.endDate ||'—')}</div></div>
          <div class="detail-field"><div class="label">Target Launch</div><div class="value">${p.targetLaunchDate||'—'}</div></div>
          <div class="detail-field"></div>
          <div class="detail-field" style="grid-column:span 4"><div class="label">Description</div><div class="value">${esc(p.description||'—')}</div></div>
          ${p.notes ? `<div class="detail-field" style="grid-column:span 4"><div class="label">Notes</div><div class="value">${esc(p.notes)}</div></div>` : ''}
          ${cf.length ? `<div class="detail-field" style="grid-column:span 4">
            <div class="label">Custom Fields</div>
            <div class="value" style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px 16px;margin-top:4px">
              ${cf.map(c => `<div><div style="font-size:11px;color:var(--text-muted);letter-spacing:normal">${esc(c.name)}</div><div>${esc(c.value||'—')}</div></div>`).join('')}
            </div>
          </div>` : ''}
        </div>
      </div>`;
    }

    case 'proj-stats':
      return `<div style="padding:14px 16px;display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div class="stat-card blue"  style="padding:12px"><div class="label">Formulas</div><div class="value" style="font-size:22px">${formulations.length}</div></div>
        <div class="stat-card amber" style="padding:12px"><div class="label">Batches</div><div class="value" style="font-size:22px">${projBatches.length}</div></div>
        <div class="stat-card amber" style="padding:12px"><div class="label">Samples</div><div class="value" style="font-size:22px">${projSamples.length}</div></div>
        <div class="stat-card blue"  style="padding:12px"><div class="label">Test Reports</div><div class="value" style="font-size:22px">${projTests.length}</div></div>
      </div>`;

    case 'proj-cost': {
      if (typeof computeProjectCost !== 'function') return '<div style="padding:18px;color:var(--dk-faint, #94a3b8)">Cost module not loaded.</div>';
      const cost = computeProjectCost(p.id);
      if (!cost) return '<div style="padding:18px;color:var(--dk-faint, #94a3b8)">Could not compute project cost.</div>';
      const formCount = formulations.length;
      const formAvg = formCount
        ? formulations.map(f => computeFormulationCost(f, cost.currency).perKg).reduce((s,v) => s+(v||0), 0) / formCount
        : 0;
      return `<div style="padding:18px;display:grid;grid-template-columns:repeat(4,1fr);gap:14px 24px">
        <div style="grid-column:1 / -1;display:flex;justify-content:flex-end;align-items:center;gap:6px">${typeof displayCurrencyControlHtml === 'function' ? displayCurrencyControlHtml(`renderProjectDetail('${p.id}')`) : ''}</div>
        <div>
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Formulas</div>
          <div style="font-size:22px;font-weight:700">${formCount}</div>
        </div>
        <div>
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Avg cost / kg</div>
          <div style="font-size:22px;font-weight:700">${formCount ? formatMoney(formAvg, cost.currency) : '—'}</div>
        </div>
        <div>
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Batches priced</div>
          <div style="font-size:22px;font-weight:700">${cost.pricedBatchCount} / ${cost.batchCount}</div>
        </div>
        <div>
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Total spent (priced batches)</div>
          <div style="font-size:22px;font-weight:700;color:var(--text)">${formatMoney(cost.total, cost.currency)}</div>
        </div>
        ${cost.batchSummaries.length ? `
          <div style="grid-column:1 / -1;margin-top:6px">
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:6px">Per-batch breakdown</div>
            <table style="width:100%;font-size:12px">
              <thead><tr style="border-bottom:1px solid var(--border)">
                <th style="text-align:left;padding:4px 8px">Batch</th>
                <th style="text-align:left;padding:4px 8px">Formula</th>
                <th style="text-align:right;padding:4px 8px">$/kg</th>
                <th style="text-align:right;padding:4px 8px">Size</th>
                <th style="text-align:right;padding:4px 8px">Total</th>
              </tr></thead>
              <tbody>
                ${cost.batchSummaries.map(({ batch, summary }) => `<tr style="border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
                  <td style="padding:4px 8px"><a style="color:var(--primary);cursor:pointer" onclick="navigate('batch-detail','${batch.id}')">${esc(batch.uid)}</a></td>
                  <td style="padding:4px 8px">${esc(summary.formulation.name)}</td>
                  <td style="padding:4px 8px;text-align:right">${formatMoney(summary.perKg, summary.currency)}</td>
                  <td style="padding:4px 8px;text-align:right">${summary.sizeKg != null ? summary.sizeKg.toFixed(2) + ' kg' : '—'}</td>
                  <td style="padding:4px 8px;text-align:right;font-weight:600">${summary.total != null ? formatMoney(summary.total, summary.currency) : '—'}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>` : ''}
      </div>`;
    }

    case 'proj-formulas': {
      const costPerBasis = (f) => {
        const cs = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f, undefined, flCostBasisFor(f)) : null;
        return (cs && cs.basisOk && cs.perBasis != null && cs.perBasis > 0) ? cs.perBasis : null;
      };
      const fList = sortData(formulations, 'projFormulas', (f, col) => {
        switch (col) {
          case 'uid': return f.uid || '';
          case 'name': return f.name || '';
          case 'version': return f.version || '';
          case 'type': return f.type || '';
          case 'status': return f.status || '';
          case 'ingredients': return (f.composition || []).length;
          case 'samples': return db.samples.filter(s => s.formulationId === f.id).length;
          case 'cost': { const v = costPerBasis(f); return v == null ? -1 : v; }
          case 'updated': return f.updatedAt || '';
          default: return '';
        }
      });
      return `
        <div id="bulk-bar-proj-formulas-tbody" class="bulk-bar" style="display:none;align-items:center;gap:8px;margin-bottom:8px">
          <span class="bulk-count" style="font-size:12px;color:var(--text-muted)"></span>
          <button class="btn btn-primary fl-viewer-ok btn-sm" onclick="formProjCompare()" title="Open the selected formulas side-by-side in the Compare workspace (composition, cost, properties)."><span class="fl-compare" aria-hidden="true"></span> Compare selected</button>
          <button class="btn btn-secondary btn-sm" onclick="_projFormClearSel()">Clear</button>
        </div>
        <div class="table-wrap"><table id="proj-formulas-table">
        <thead><tr>
          ${bulkCheckboxTh('proj-formulas-tbody')}
          ${thSort('projFormulas','uid','ID')}
          ${thSort('projFormulas','name','Name')}
          ${thSort('projFormulas','version','Version')}
          ${thSort('projFormulas','type','Type')}
          ${thSort('projFormulas','status','Status')}
          ${thSort('projFormulas','ingredients','Ingredients')}
          ${thSort('projFormulas','samples','Samples')}
          ${(typeof flCostHidden === 'function' && flCostHidden()) ? '' : thSort('projFormulas','cost','Total Cost','text-align:right')}
          ${thSort('projFormulas','updated','Updated')}
          <th>Actions</th>
        </tr></thead>
        <tbody id="proj-formulas-tbody">
          ${fList.length ? fList.map(f => {
            const sCount = db.samples.filter(s => s.formulationId === f.id).length;
            const basisUnit = flCostBasisFor(f);
            const cs = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f, undefined, basisUnit) : null;
            const costCell = (cs && cs.basisOk && cs.perBasis != null && cs.perBasis > 0)
              ? `<span style="font-weight:500">${formatMoney(cs.perBasis, cs.currency)} / ${basisUnit}</span>${cs.missing.length ? `<div style="font-size:10px;color:var(--dk-amber-fg, #d97706)" title="${esc(cs.missing.map(m => (m.ingredient?.name||'?') + ': ' + m.reason).join('; '))}"><span class="fl-warn" aria-hidden="true"></span> ${cs.missing.length} unpriced</div>` : ''}`
              : `<span style="color:var(--dk-dim, #cbd5e1)">—</span>`;
            return `<tr data-row-id="${f.id}">
              ${bulkCheckboxTd(f.id, 'proj-formulas-tbody', _projFormIsSelected(f.id))}
              <td>${uidNavBadge(f.uid, 'formulation-detail', f.id)}</td>
              <td><a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}">${esc(f.name)}</a></td>
              <td>${esc(f.version||'—')}</td>
              <td>${f.type?`<span class="badge badge-purple fl-val">${esc(f.type)}</span>`:'—'}</td>
              <td>${statusBadge(f.status)}</td>
              <td>${(f.composition||[]).length}</td>
              <td>${sCount}</td>
              ${(typeof flCostHidden === 'function' && flCostHidden()) ? '' : `<td style="text-align:right;white-space:nowrap;font-size:12px">${costCell}</td>`}
              <td>${shortDate(f.updatedAt)}</td>
              <td style="white-space:nowrap">
                <button class="btn btn-secondary btn-sm btn-icon" onclick="navigate('formulation-detail','${f.id}')" title="Open">${ICON.open}</button>
                <button class="btn btn-secondary btn-sm btn-icon" onclick="openFormulationModal('${f.id}')">${ICON.edit}</button>
              </td>
            </tr>`;
          }).join('') : '<tr class="empty-row"><td colspan="11">No formulas linked to this project yet.</td></tr>'}
        </tbody>
      </table></div>`;
    }

    case 'proj-batches': {
      const bList = sortData(projBatches, 'projBatches', (b, col) => {
        const f = db.formulations.find(x => x.id === b.formulationId);
        switch (col) {
          case 'uid': return b.uid || '';
          case 'description': return b.description || '';
          case 'formula': return f ? (f.name || '') : '';
          case 'date': return b.preparedDate || '';
          case 'status': return b.status || '';
          case 'samples': return db.samples.filter(s => s.batchId === b.id).length;
          default: return '';
        }
      });
      return `<div class="table-wrap"><table id="proj-batches-table">
        <thead><tr>
          ${thSort('projBatches','uid','ID')}
          ${thSort('projBatches','description','Description')}
          ${thSort('projBatches','formula','Formula')}
          ${thSort('projBatches','date','Date')}
          ${thSort('projBatches','status','Status')}
          ${thSort('projBatches','samples','Samples')}
        </tr></thead>
        <tbody>
          ${bList.length ? bList.map(b => {
            const f = db.formulations.find(x => x.id === b.formulationId);
            const sCount = db.samples.filter(s => s.batchId === b.id).length;
            return `<tr data-row-id="${b.id}">
              <td>${uidNavBadge(b.uid, 'batch-detail', b.id)}</td>
              <td>${esc(b.description||'—')}</td>
              <td>${formulaCellHtml(b.formulationId, f?.name)}</td>
              <td>${esc(b.preparedDate ||'—')}</td>
              <td>${batchStatusBadge(b.status)}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : ''}</td>
              <td>${sCount}</td>
            </tr>`;
          }).join('') : '<tr class="empty-row"><td colspan="6">No batches yet.</td></tr>'}
        </tbody>
      </table></div>`;
    }

    case 'proj-samples': {
      const sList = sortData(projSamples, 'projSamples', (s, col) => {
        const b = db.batches.find(x => x.id === s.batchId);
        switch (col) {
          case 'uid': return s.uid || '';
          case 'batch': return b ? (b.uid || '') : '';
          case 'date': return s.preparedDate || '';
          case 'status': return s.status || '';
          case 'tests': return db.testResults.filter(t => t.sampleId === s.id).length;
          default: return '';
        }
      });
      return `<div class="table-wrap"><table id="proj-samples-table">
        <thead><tr>
          ${thSort('projSamples','uid','ID')}
          ${thSort('projSamples','batch','Batch')}
          ${thSort('projSamples','date','Date')}
          ${thSort('projSamples','status','Status')}
          ${thSort('projSamples','tests','Tests')}
        </tr></thead>
        <tbody>
          ${sList.length ? sList.map(s => {
            const b = db.batches.find(x => x.id === s.batchId);
            const tCount = db.testResults.filter(t => t.sampleId === s.id).length;
            return `<tr data-row-id="${s.id}">
              <td>${uidNavBadge(s.uid, 'sample-detail', s.id)}</td>
              <td>${b?`<a style="color:var(--primary);cursor:pointer" onclick="navigate('batch-detail','${b.id}')">${esc(b.uid)}</a>`:'—'}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : ''}</td>
              <td>${esc(s.preparedDate ||'—')}</td>
              <td>${sampleStatusBadge(s.status)}</td>
              <td>${tCount}</td>
            </tr>`;
          }).join('') : '<tr class="empty-row"><td colspan="5">No samples yet.</td></tr>'}
        </tbody>
      </table></div>`;
    }

    case 'proj-tests': {
      const tList = sortData(projTests, 'projTests', (t, col) => {
        switch (col) {
          case 'uid': return t.uid || '';
          case 'sample': return ((db.samples.find(x => x.id === t.sampleId) || {}).uid) || '';
          case 'date': return t.testDate || '';
          case 'by': return t.performedBy || '';
          case 'lab': return t.lab || '';
          case 'meas': return (t.measurements || []).length;
          default: return '';
        }
      });
      return `<div class="table-wrap"><table id="proj-tests-table">
        <thead><tr>
          ${thSort('projTests','uid','ID')}
          ${thSort('projTests','sample','Sample')}
          ${thSort('projTests','date','Date')}
          ${thSort('projTests','by','Performed By')}
          ${thSort('projTests','lab','Lab')}
          ${thSort('projTests','meas','Measurements')}
        </tr></thead>
        <tbody>
          ${tList.length ? tList.map(t => {
            const s = db.samples.find(x => x.id === t.sampleId);
            return `<tr data-row-id="${t.id}">
              <td>${uidNavBadge(t.uid, 'test-detail', t.id)}</td>
              <td>${s?`<a style="color:var(--primary);cursor:pointer" onclick="navigate('sample-detail','${s.id}')" data-sample-popover-id="${s.id}">${esc(s.uid)}</a>`:'—'}</td>
              <td>${esc(String(t.testDate||'—'))}</td>
              <td>${esc(t.performedBy||'—')}</td>
              <td>${esc(t.lab||'—')}</td>
              <td>${(t.measurements||[]).length}</td>
            </tr>`;
          }).join('') : '<tr class="empty-row"><td colspan="6">No test reports yet.</td></tr>'}
        </tbody>
      </table></div>`;
    }

    default: return '';
  }
}

function _projPanelHtml(pid, span, rowSpan, label, p, formulations, opts) {
  // This project's children, matching how renderProjectDetail derives them, so
  // the "Open in …" scoped list shows exactly what the card does. The old
  // batches/samples "View All" went to the UNFILTERED list (every workspace
  // batch), which isn't what "view all" means from a project — scope it.
  const { batches: _pBatches, samples: _pSamples, tests: _pTests } = projRecords(p);
  const _openBtn = (view, recs) => (typeof openInListBtnHtml === 'function' ? openInListBtnHtml(view, recs) : '');
  const actionBtn =
    pid === 'proj-formulas' ? `${_openBtn('formulas', formulations)}<button class="btn btn-primary btn-sm" onclick="openFormulationModal(null,'${p.id}')">+ New Formula</button>` :
    pid === 'proj-batches'  ? _openBtn('batches', _pBatches) :
    pid === 'proj-samples'  ? _openBtn('samples', _pSamples) :
    pid === 'proj-tests'    ? _openBtn('test', _pTests) : '';
  if (opts && opts.tab) {
    // A list in its tab (PT1): one full-width card, the same header and body as the old panel
    // (proj-panel-body-<pid>, so a sort still re-renders it in place).
    return `<div class="card proj-tab-card">
      <div class="card-header">
        <h2 style="font-size:14px">${label}</h2>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">${actionBtn}</div>
      </div>
      <div id="proj-panel-body-${pid}">${_projPanelBodyHtml(pid, p, formulations)}</div>
    </div>`;
  }

  return `<div class="dash-panel" data-pid="${pid}" data-span="${span}" data-rowspan="${rowSpan}"
      style="grid-column:span ${span};grid-row:span ${rowSpan}${opts && opts.maxPx ? `;max-height:${opts.maxPx}px` : ''}"
      draggable="true"
      ondragstart="projDragStart(event,'${pid}')"
      ondragover="projDragOver(event)"
      ondrop="projDrop(event,'${pid}')"
      ondragleave="projDragLeave(event)"
      ondragend="projDragEnd(event)">
    <div class="card" style="height:100%;display:flex;flex-direction:column">
      <div class="card-header" style="flex-shrink:0">
        <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0">
          <span class="dash-drag-handle" title="Drag to reorder">⠿</span>
          <h2 style="font-size:14px">${label}</h2>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
          ${actionBtn}
        </div>
      </div>
      <div id="proj-panel-body-${pid}" style="flex:1;min-height:0;overflow:auto">
        ${_projPanelBodyHtml(pid, p, formulations)}
      </div>
    </div>
    <button class="dash-close" onclick="projRemovePanel('${pid}')" title="Remove panel">×</button>
    <div class="dash-resize-handle" onpointerdown="projResizeStart(event,'${pid}')" title="Drag to resize"></div>
  </div>`;
}

function renderProjectDetail(id) {
  // {id, tab} lands on a tab (a link, the AI's open_record), applied once per request so a
  // re-render with the same params (a sync, a sort) keeps the tab the user moved to. Opening a
  // different project starts on Overview. The batch page's rule (renderBatchDetail).
  let _wantTab = null;
  if (id && typeof id === 'object') {
    if (!id._tabUsed) { _wantTab = id.tab || null; try { id._tabUsed = true; } catch (_) {} }
    id = id.id;
  }
  const p = getProject(id);
  if (!p) { navigate('projects'); return; }
  _projDetailId = id;
  if (_lastProjDetailId !== id) _activeProjTab = 'overview';
  _lastProjDetailId = id;
  if (_wantTab && PROJ_DETAIL_TABS.includes(_wantTab)) _activeProjTab = _wantTab;
  const formulations = db.formulations.filter(f => f.projectId === p.id);
  const { batches: projBatches, samples: projSamples, tests: projTests } = projRecords(p);
  const notesN = typeof getNotebookEntries === 'function' ? getNotebookEntries('project', p.id).length : 0;

  {
    const _star = (typeof favStarHtml === 'function') ? favStarHtml('project', p.id) + ' ' : '';
    document.getElementById('page-title').innerHTML = _star + esc(p.name || '') + _projLockHtml(p);
  }
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.452c0cc8d4", { defaultValue: "<button class=\"btn btn-secondary\" onclick=\"openProjectModal('{{p0}}')\">{{p1}} Edit</button> <button class=\"{{p2}} fl-viewer-ok\" data-of=\"always\" id=\"proj-arrange-btn\" onclick=\"toggleProjArrange()\"{{p3}} title=\"Arrange the Overview cards\">{{p4}}</button> {{p5}} {{p6}} {{p7}} <button class=\"btn btn-primary\" onclick=\"openFormulationModal(null,'{{p8}}')\" title=\"New Formula\" aria-label=\"New Formula\">+<span class=\"tb-cta-label\">&nbsp;Formula</span></button>", p0: p.id, p1: ICON.edit, p2: _projEditMode ? 'btn btn-primary' : 'btn btn-secondary', p3: _activeProjTab === 'overview' ? '' : ' style="display:none"', p4: _projEditMode ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.e60de669a9", { defaultValue: "✓ Done" }) : ('✓ Done')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.380e4518c3", { defaultValue: "{{p0}} Arrange", p0: ICON.edit }) : (`${ICON.edit} Arrange`)), p5: typeof openReportModal === 'function' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.6561b3b285", { defaultValue: "<button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openReportModal('project','{{p0}}')\" title=\"Generate a printable project report (PDF)\"><img class=\"print-icon\" src=\"icns-svg/actions/report.svg?v=2a4ccf44a0\" alt=\"\"> Report</button>", p0: p.id }) : (`<button class="btn btn-secondary" data-of="always" onclick="openReportModal('project','${p.id}')" title="Generate a printable project report (PDF)"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Report</button>`)) : '', p6: typeof flShareBtnHtml === 'function' ? flShareBtnHtml('project', p.id) : '', p7: projTests.length && typeof scForProject === 'function' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.a2f42a1fe2", { defaultValue: "<button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openSpecChangeModal(scForProject('{{p0}}'))\" title=\"Change a parameter’s spec on this project’s test reports only\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/test-reports.svg?v=c10516d302\" alt=\"\" aria-hidden=\"true\"> Change spec on its reports…</button>", p0: escJsAttr(p.id) }) : (`<button class="btn btn-secondary" data-of="always" onclick="openSpecChangeModal(scForProject('${escJsAttr(p.id)}'))" title="Change a parameter\u2019s spec on this project\u2019s test reports only"><img class="svg-icon" src="icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt="" aria-hidden="true"> Change spec on its reports…</button>`)) : '', p8: p.id }) : (`
    <button class="btn btn-secondary" onclick="openProjectModal('${p.id}')">${ICON.edit} Edit</button>
    <button class="${_projEditMode ? 'btn btn-primary' : 'btn btn-secondary'} fl-viewer-ok" data-of="always" id="proj-arrange-btn" onclick="toggleProjArrange()"${_activeProjTab === 'overview' ? '' : ' style="display:none"'} title="Arrange the Overview cards">${_projEditMode ? '✓ Done' : `${ICON.edit} Arrange`}</button>
    ${typeof openReportModal === 'function' ? `<button class="btn btn-secondary" data-of="always" onclick="openReportModal('project','${p.id}')" title="Generate a printable project report (PDF)"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Report</button>` : ''}
    ${typeof flShareBtnHtml === 'function' ? flShareBtnHtml('project', p.id) : ''}
    ${projTests.length && typeof scForProject === 'function' ? `<button class="btn btn-secondary" data-of="always" onclick="openSpecChangeModal(scForProject('${escJsAttr(p.id)}'))" title="Change a parameter\u2019s spec on this project\u2019s test reports only"><img class="svg-icon" src="icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt="" aria-hidden="true"> Change spec on its reports…</button>` : ''}
    <button class="btn btn-primary" onclick="openFormulationModal(null,'${p.id}')" title="New Formula" aria-label="New Formula">+<span class="tb-cta-label">&nbsp;Formula</span></button>`));

  try { _projLayoutPainted = localStorage.getItem(PROJ_LAYOUT_KEY); } catch (_) {}
  const layout = _loadProjLayout();
  const panelsHtml = layout.order.filter(pid => PROJ_DETAIL_PANELS.some(pp => pp.id === pid) && !_projCostPanel(pid)).map(pid => {
    const def = PROJ_DETAIL_PANELS.find(pp => pp.id === pid);
    const span    = layout.spans[pid]    ?? (def?.span    ?? 1);
    const sized   = layout.sized.includes(pid);
    const rowSpan = sized ? (layout.rowSpans[pid] ?? (def?.rowSpan ?? 1)) : 1;
    return _projPanelHtml(pid, span, rowSpan, def?.label ?? pid, p, formulations,
      { maxPx: _projRowsPx(sized ? rowSpan : PROJ_AUTO_MAX_ROWS) });
  }).join('');

  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.56ee2354c2", { defaultValue: "<div class=\"breadcrumb\"> <a onclick=\"navigate('projects')\">Projects</a> <span class=\"sep\">›</span> <span>{{p0}}</span> </div> {{p1}} {{p2}} <div class=\"tabs proj-tabs\" id=\"proj-tabs\" role=\"tablist\"> {{p3}} </div> <div id=\"tab-proj-overview\" class=\"proj-tab-body\"{{p4}}> <div id=\"proj-detail-grid\" class=\"dash-grid{{p5}}\"> {{p6}} </div> <button class=\"dash-add-tile\" onclick=\"projOpenAddMenu(event)\" title=\"Add panel\"> <span class=\"dash-add-plus\">+</span> <span class=\"dash-add-label\">Add Panel</span> </button> </div> {{p7}} <div id=\"tab-proj-files\" class=\"proj-tab-body proj-tab-files\"{{p8}}> {{p9}} {{p10}} </div> <div id=\"tab-proj-history\" class=\"proj-tab-body\"{{p11}}> {{p12}} </div>", p0: esc(p.name), p1: typeof flTalkBarHtml === 'function' ? flTalkBarHtml('project', p) : '', p2: _projAccessHtml(p), p3: [['overview', 'Overview', null], ['formulas', 'Formulas', formulations.length], ['batches', 'Batches', projBatches.length],
         ['samples', 'Samples', projSamples.length], ['tests', 'Test reports', projTests.length], ['files', 'Files &amp; notes', notesN],
         ['history', 'History', typeof flHistoryCount === 'function' ? flHistoryCount('project', p.id) : null]]
        .map(([k, label, n]) => `<div class="tab${k === _activeProjTab ? ' active' : ''}" data-tab="${k}" role="tab" tabindex="0" onclick="projTabClick('${k}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();projTabClick('${k}')}">${label}${n == null ? '' : `<span id="proj-tab-n-${k}">${flTabCount(n)}</span>`}</div>`).join(''), p4: _activeProjTab === 'overview' ? '' : ' style="display:none"', p5: _projEditMode ? ' dash-edit' : '', p6: panelsHtml, p7: PROJ_LIST_PANELS.map(l => `<div id="tab-proj-${l.tab}" class="proj-tab-body"${_activeProjTab === l.tab ? '' : ' style="display:none"'}>
      ${_projPanelHtml(l.id, 0, 0, l.label, p, formulations, { tab: true })}
    </div>`).join(''), p8: _activeProjTab === 'files' ? '' : ' style="display:none"', p9: typeof attachSectionHtml === 'function' ? attachSectionHtml('project', p.id) : '', p10: typeof renderNotebookHtml === 'function' ? renderNotebookHtml('project', p.id) : '', p11: _activeProjTab === 'history' ? '' : ' style="display:none"', p12: typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('project', p.id, { hostId: 'proj-history' }) : '' }) : (`
    <div class="breadcrumb">
      <a onclick="navigate('projects')">Projects</a>
      <span class="sep">›</span>
      <span>${esc(p.name)}</span>
    </div>
    ${typeof flTalkBarHtml === 'function' ? flTalkBarHtml('project', p) : ''}
    ${_projAccessHtml(p)}
    <div class="tabs proj-tabs" id="proj-tabs" role="tablist">
      ${[['overview', 'Overview', null], ['formulas', 'Formulas', formulations.length], ['batches', 'Batches', projBatches.length],
         ['samples', 'Samples', projSamples.length], ['tests', 'Test reports', projTests.length], ['files', 'Files &amp; notes', notesN],
         ['history', 'History', typeof flHistoryCount === 'function' ? flHistoryCount('project', p.id) : null]]
        .map(([k, label, n]) => `<div class="tab${k === _activeProjTab ? ' active' : ''}" data-tab="${k}" role="tab" tabindex="0" onclick="projTabClick('${k}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();projTabClick('${k}')}">${label}${n == null ? '' : `<span id="proj-tab-n-${k}">${flTabCount(n)}</span>`}</div>`).join('')}
    </div>
    <div id="tab-proj-overview" class="proj-tab-body"${_activeProjTab === 'overview' ? '' : ' style="display:none"'}>
      <div id="proj-detail-grid" class="dash-grid${_projEditMode ? ' dash-edit' : ''}">
        ${panelsHtml}
      </div>
      <button class="dash-add-tile" onclick="projOpenAddMenu(event)" title="Add panel">
        <span class="dash-add-plus">+</span>
        <span class="dash-add-label">Add Panel</span>
      </button>
    </div>
    ${PROJ_LIST_PANELS.map(l => `<div id="tab-proj-${l.tab}" class="proj-tab-body"${_activeProjTab === l.tab ? '' : ' style="display:none"'}>
      ${_projPanelHtml(l.id, 0, 0, l.label, p, formulations, { tab: true })}
    </div>`).join('')}
    <div id="tab-proj-files" class="proj-tab-body proj-tab-files"${_activeProjTab === 'files' ? '' : ' style="display:none"'}>
      ${typeof attachSectionHtml === 'function' ? attachSectionHtml('project', p.id) : ''}
      ${typeof renderNotebookHtml === 'function' ? renderNotebookHtml('project', p.id) : ''}
    </div>
    <div id="tab-proj-history" class="proj-tab-body"${_activeProjTab === 'history' ? '' : ' style="display:none"'}>
      ${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('project', p.id, { hostId: 'proj-history' }) : ''}
    </div>`));
  if (typeof flPanelGridFit === 'function') flPanelGridFit(document.getElementById('proj-detail-grid'));   // columns to fit the width

  // Enable column-resize on the sortable sub-tables once they're in the DOM,
  // and restore the Formulas selection bar (rows render pre-checked from the
  // store, so returning from Compare keeps the selection).
  requestAnimationFrame(() => {
    _projApplyColConfig();
    if (document.getElementById('proj-formulas-tbody')) bulkCbChange('proj-formulas-tbody');
    _projGanttThin();
  });

  if (typeof attachRenderInto === 'function') {
    requestAnimationFrame(() => {
      attachRenderInto(`attach-list-${p.id}`, 'project', p.id);
    });
  }
  // Files & notes counts both: the notes now, the files once they load (they live in IndexedDB).
  if (typeof attachListFor === 'function') {
    attachListFor('project', p.id).then(rows => {
      const el = document.getElementById('proj-tab-n-files');
      if (el && _projDetailId === p.id) el.textContent = flTabCount(notesN + (rows ? rows.length : 0));
    }).catch(() => {});
  }
  if (p.restricted === true && _projCan('project.staff')) _projLoadStaff(p.id);
}

// Switch tab in place (PT1): every tab body is already on the page, so nothing re-renders and
// Team's access card above the tabs is left alone. Arrange only arranges Overview.
function projTabClick(tab) {
  _activeProjTab = PROJ_DETAIL_TABS.includes(tab) ? tab : 'overview';
  document.querySelectorAll('#proj-tabs .tab').forEach(el => el.classList.toggle('active', el.dataset.tab === _activeProjTab));
  PROJ_DETAIL_TABS.forEach(t => {
    const el = document.getElementById('tab-proj-' + t);
    if (el) el.style.display = t === _activeProjTab ? '' : 'none';
  });
  const arr = document.getElementById('proj-arrange-btn');
  if (arr) arr.style.display = _activeProjTab === 'overview' ? '' : 'none';
  window.flTopbarReflow?.();
}

// ---- Restricted projects (Team walls, 2E; RP1-RP4) ----------------------------
// Team workspaces only. A restricted project and its records are seen by its staff, the owner and
// lab managers; for anyone else they don't exist (the server enforces it, 0149). The switch shows
// for project.restrict, the staff list for project.staff, the note for everyone who can see it.
// Pro, Free and Local: the capability list is null and nothing appears.
function _projLockHtml(p) { return flProjLockHtml(p && typeof p === 'object' ? p : null); }   // the shared marker (utils.js)
function _projCan(cap) { const c = window.flMyCaps; return Array.isArray(c) && c.includes(cap); }
function _projAccessHtml(p) {
  if (!Array.isArray(window.flMyCaps)) return '';
  // The switch waits for the server's wall (0149): before it, restricting would hide nothing.
  const ready = window.__pro && window.__pro.wallsReady ? window.__pro.wallsReady() === true : false;
  const on = p.restricted === true, canSwitch = ready && _projCan('project.restrict');
  if (!on && !canSwitch) return '';
  // Two states that look different at a glance (Jun, 17 Oct): a quiet "Open" card, and an amber
  // "Restricted" card with a closed lock. The icons are drawn here so they take the card's colour.
  const lock = on
    ? '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>'
    : '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/></svg>';
  return `<div class="proj-access ${on ? 'on' : 'open'}" id="proj-access-${esc(p.id)}">
      <div class="proj-access-row">
        <span class="proj-access-pill">${lock}${on ? 'Restricted' : 'Open'}</span>
        <span class="proj-access-text">${on
          ? 'Only its staff, the owner, lab managers and auditors can see this project and its records.'
          : 'Everyone in this workspace can see this project and its records.'}</span>
        ${canSwitch ? `<button class="btn btn-secondary proj-access-btn" onclick="projToggleRestricted('${escJsAttr(p.id)}')">${on ? 'Lift restriction' : 'Restrict access'}</button>` : ''}
      </div>
      ${on && _projCan('project.staff') ? `<div class="proj-staff" id="proj-staff-${esc(p.id)}"><span class="proj-staff-note">Loading staff\u2026</span></div>` : ''}
    </div>`;
}

// 4D (PT-6, 0222): restricting a Team project names, before anything changes, who keeps seeing it and who stops,
// with what each one made in it; the people who'd stop are offered as staff (those who made something are ticked).
// Restrict then adds the staff and restricts, in that order, so nobody loses it for a moment.
async function _projRestrictWithReport(id) {
  const p = getProject(id);
  const pro = window.__pro;
  const r = pro && pro.talk && pro.talk.rpc ? await pro.talk.rpc('fl_restrict_preview', { p_project: id }) : null;
  if (!r || !r.ok) return false;   // not there (Pro, an older server): the plain confirm
  // Who always sees it (the owner, and those who see every project) stays a line; everyone else is one ticked list
  // of who will be staff (Jun, 25 Nov). Staff from an earlier restriction come back ticked and can be dropped here,
  // where they used to sit in "Keep seeing it" with no way to take them off.
  const always = r.people.filter(x => x.keeps && x.why !== 'staff').sort((a, b) => (a.why === 'owner' ? 0 : 1) - (b.why === 'owner' ? 0 : 1));   // the owner first, as on the project card
  const pick = r.people.filter(x => !(x.keeps && x.why !== 'staff'));
  const wasStaff = new Set(pick.filter(x => x.why === 'staff').map(x => x.user_id));
  // A person with no display name comes back named by their email: the name the members list gives, else the email.
  const nm = x => { const n = x.name && !String(x.name).includes('@') ? x.name : ((typeof flNameForAccount === 'function' && flNameForAccount(x.email || x.name)) || x.email || x.name); return esc(n || 'Someone'); };
  const made = x => { const m = x.made || {}; const bits = [['formulas', 'formula'], ['batches', 'batch'], ['samples', 'sample'], ['reports', 'report']]
    .filter(([k]) => m[k] > 0).map(([k, one]) => `${m[k]} ${m[k] === 1 ? one : k}`); return bits.length ? `made ${bits.join(', ')}` : ''; };
  const ticked = new Set(pick.filter(x => wasStaff.has(x.user_id) || made(x)).map(x => x.user_id));
  const pickHtml = pick.length ? `<div class="rx-list">${pick.map(x => {
      const sub = [x.role || '', wasStaff.has(x.user_id) ? 'staff before' : '', made(x)].filter(Boolean).join(' · ');
      return `<label class="rx-row"><input type="checkbox" class="rx-staff" value="${esc(x.user_id)}"${ticked.has(x.user_id) ? ' checked' : ''}>
      <span><b>${nm(x)}</b> <span class="rx-sub">${esc(sub)}</span></span></label>`; }).join('')}</div><p class="rx-sub rx-foot">Anyone not ticked stops seeing it.</p>`
    : '<p class="rx-sub">Nobody else reads this workspace.</p>';
  const whyLbl = w => (w === 'sees every project' ? 'sees every project' : w || '');
  confirmDataAction({
    title: 'Restrict this project?',
    message: `<p>Only its staff and the people below will see "${esc(p.name || '')}" and everything in it: formulas, batches, samples, results, notes and files.</p>
      <div class="rx-h">Always see it</div><p class="rx-keep">${always.map(x => `${nm(x)} <span class="rx-sub">(${esc(whyLbl(x.why))})</span>`).join(', ')}</p>
      <div class="rx-h">Staff</div>${pickHtml}`.replace(/>\s*\n\s*</g, '><'),   // the message box keeps line breaks (pre-wrap): drop the template's, or they show as blank gaps
    confirmLabel: 'Restrict',
    onConfirm: async () => {
      for (const uid of ticked) { if (!wasStaff.has(uid)) { try { await pro.setProjectStaff(id, uid, true); } catch (_) {} } }
      for (const uid of wasStaff) { if (!ticked.has(uid)) { try { await pro.setProjectStaff(id, uid, false); } catch (_) {} } }
      if (!updateProject(id, { restricted: true })) return;
      renderProjectDetail(id);
      const sent = pro.accessChanged ? await pro.accessChanged() : false;
      const out = pick.length - ticked.size;
      if (typeof toast === 'function') toast(sent
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.16dfbcaf5e", { defaultValue: "Restricted. {{p0}} on staff{{p1}}.", p0: ticked.size, p1: out ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.45910cd712", { defaultValue: "; {{p0}} no longer see{{p1}} it", p0: out, p1: out === 1 ? 's' : '' }) : (`; ${out} no longer see${out === 1 ? 's' : ''} it`)) : '' }) : (`Restricted. ${ticked.size} on staff${out ? `; ${out} no longer see${out === 1 ? 's' : ''} it` : ''}.`))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.9613950a7f", { defaultValue: "Saved on this device; it takes effect for others once it reaches the cloud." }) : ('Saved on this device; it takes effect for others once it reaches the cloud.')));
    },
  });
  // The dialog's checkboxes are gone by the time Restrict runs: follow them as they change.
  document.querySelectorAll('.rx-staff').forEach(cb => cb.addEventListener('change', () => { if (cb.checked) ticked.add(cb.value); else ticked.delete(cb.value); }));
  return true;
}

async function projToggleRestricted(id) {
  const p = getProject(id);
  if (!p || !_projCan('project.restrict')) return;
  const on = p.restricted === true;
  if (!on && await _projRestrictWithReport(id)) return;
  confirmDataAction({
    title: on ? 'Lift the restriction?' : 'Restrict this project?',
    message: on
      ? `Everyone in this workspace will see "${esc(p.name || '')}" and all its formulas, batches, samples and results again. Its staff are kept: restrict it again and they come back ticked.`
      : `Only its staff, the owner and lab managers will see "${esc(p.name || '')}" and everything in it: formulas, batches, samples, results, notes and files. ` +
        'Everyone else stops seeing them, on every device, within seconds. Add its staff next.',
    confirmLabel: on ? 'Lift restriction' : 'Restrict',
    onConfirm: async () => {
      if (!updateProject(id, { restricted: !on })) return;
      renderProjectDetail(id);
      const sent = window.__pro && window.__pro.accessChanged ? await window.__pro.accessChanged() : false;
      if (typeof toast === 'function') toast(sent
        ? (on ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.75063e17d9", { defaultValue: "Restriction lifted. Everyone sees this project again." }) : ('Restriction lifted. Everyone sees this project again.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.e6ad83468e", { defaultValue: "Restricted. Only its staff, the owner, lab managers and auditors see it now." }) : ('Restricted. Only its staff, the owner, lab managers and auditors see it now.')))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.9613950a7f", { defaultValue: "Saved on this device; it takes effect for others once it reaches the cloud." }) : ('Saved on this device; it takes effect for others once it reaches the cloud.')));
    },
  });
}

// A person's Team role for the staff pills (the People screen's names), from __pro.memberRoles:
// { name, free (a free viewer seat), key }, or null when unknown.
function projRoleOf(userId, roles) {
  const r = Array.isArray(roles) ? roles.find(x => x && x.user_id === userId) : null;
  if (!r) return null;
  const free = r.seat === 'viewer', reads = /(^|_)viewer$/.test(r.main || '');
  // RS1: a writing role on a free seat can only read (the seat wins); say so until 0151's fix runs.
  return { name: (r.roleName || r.main || '') + (free && !reads ? ' \u00b7 read only' : ''), free, key: r.main || '' };
}
function _projRolePill(r) {
  if (!r || !r.name) return '';
  return `<span class="proj-role-pill${r.free ? ' free' : ''}" title="${r.free ? 'Free viewer seat: sees, can\u2019t change' : 'Paid author seat'}">${esc(r.name)}${r.free ? ' \u00b7 free' : ''}</span>`;
}
// Who sees every restricted project without being on its staff (RP3): the owner and lab managers (a main
// or extra role). [{ userId, name, why }], the owner first; with roles unknown, the owner alone.
// Auditors too (0185: they read every project; dogfooding 30 Nov: the card left Ava out while the restrict dialog and
// the card's own note named auditors).
function projSeesAll(members, roles) {
  const has = (uid, key) => Array.isArray(roles) && roles.some(r => r && r.user_id === uid && [r.main, ...(r.extra || [])].includes(key));
  const aud = (uid) => has(uid, 'team_auditor') || (Array.isArray(roles) && roles.some(r => r && r.user_id === uid && r.seat === 'auditor'));
  const why = (m) => m.role === 'owner' ? 'Owner' : has(m.userId, 'team_lab_manager') ? 'Lab manager' : 'Auditor';
  const rank = { Owner: 0, 'Lab manager': 1, Auditor: 2 };
  return (members || []).filter(m => m && (m.role === 'owner' || has(m.userId, 'team_lab_manager') || aud(m.userId)))
    .map(m => ({ userId: m.userId, name: m.name, why: why(m) }))
    .sort((a, b) => rank[a.why] - rank[b.why]);
}
const _projStaffCands = {};   // project id -> the people the Add staff menu offers
const _projStaffGroups = {};  // project id -> the same people grouped by main role (flGroupPeopleByRole), for the menu
async function _projLoadStaff(id) {
  const box = document.getElementById(`proj-staff-${id}`);
  if (!box || !window.__pro || !window.__pro.projectStaff) return;
  let [staff, members, roles] = await Promise.all([window.__pro.projectStaff(id), window.__pro.listMembers ? window.__pro.listMembers() : [],
    window.__pro.memberRoles ? window.__pro.memberRoles() : null]);
  const el = document.getElementById(`proj-staff-${id}`);
  if (!el) return;
  if (!Array.isArray(staff)) { el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.d03370120e", { defaultValue: "<span class=\"proj-staff-note\">Couldn’t load the staff list. Try again when online.</span>" }) : ('<span class="proj-staff-note">Couldn\u2019t load the staff list. Try again when online.</span>')); return; }
  // PL1: the project's lead can't see it (not on the staff, and not the owner or a lab manager).
  const outside = projLeadOutside(getProject(id), staff.map(s => s.user_id), members, roles);
  const leadWarn = outside ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.ui.var.77d8f868bf", { defaultValue: "<div class=\"proj-lead-warn\">{{p0}} leads this project but isn’t on its staff, so they can’t see it. <button class=\"btn btn-secondary\" onclick=\"projSetStaff('{{p1}}','{{p2}}',true)\">Add to staff</button></div>", p0: esc(outside.name), p1: escJsAttr(id), p2: escJsAttr(outside.userId) }) : (`<div class="proj-lead-warn">${esc(outside.name)} leads this project but isn\u2019t on its staff, so they can\u2019t see it.
      <button class="btn btn-secondary" onclick="projSetStaff('${escJsAttr(id)}','${escJsAttr(outside.userId)}',true)">Add to staff</button></div>`)) : '';
  const byId = new Map((members || []).map(m => [m.userId, m]));
  // By main role, then A–Z, like People (Jun, 19 Oct); the role pill on each chip says which.
  const mainOf = (uid) => { const r = Array.isArray(roles) ? roles.find(x => x && x.user_id === uid) : null; return r ? r.main : ''; };
  staff = flGroupPeopleByRole(staff, s => (byId.get(s.user_id) || {}).name || '', s => mainOf(s.user_id)).flatMap(g => g.people);
  const on = new Set(staff.map(s => s.user_id));
  const who = (uid) => { const m = byId.get(uid); return m ? `${m.avatar || ''}<span>${esc(m.name)}</span>` : '<span>A former member</span>'; };
  const chips = staff.map(s => `<span class="proj-staff-chip">${who(s.user_id)}${_projRolePill(projRoleOf(s.user_id, roles))}
      <button class="proj-staff-x" title="Take off the staff" aria-label="Take off the staff" onclick="projStaffRemove('${escJsAttr(id)}','${escJsAttr(s.user_id)}')">\u00d7</button></span>`).join('');
  _projStaffNames[id] = Object.fromEntries(staff.map(s => [s.user_id, (byId.get(s.user_id) || {}).name || 'This person']));
  // The owner and lab managers see every restricted project already; the menu offers everyone else.
  const seesAll = new Set(projSeesAll(members, roles).map(a => a.userId));
  _projStaffCands[id] = (members || []).filter(m => !on.has(m.userId) && !seesAll.has(m.userId)).map(m => ({ ...m, role: projRoleOf(m.userId, roles) }));
  _projStaffGroups[id] = flGroupPeopleByRole(_projStaffCands[id], m => m.name || '', m => (m.role && m.role.key) || '');
  // Everyone else who sees it, so the box answers "who can see this project?" (they can't be removed).
  const also = projSeesAll(members, roles);
  const alsoLine = also.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.ui.var.06b35a9787", { defaultValue: "<div class=\"proj-staff-also\">Also sees it: {{p0}}</div>", p0: also.map(a => `<span>${esc(a.name)} <em>(${a.why})</em></span>`).join(', ') }) : (`<div class="proj-staff-also">Also sees it: ${also.map(a => `<span>${esc(a.name)} <em>(${a.why})</em></span>`).join(', ')}</div>`)) : '';
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.343520735f", { defaultValue: "{{p0}}<span class=\"proj-staff-label\">Staff</span> {{p1}} {{p2}} {{p3}}<div id=\"proj-cross-{{p4}}\"></div>", p0: leadWarn, p1: chips || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.5700d5d82a", { defaultValue: "<span class=\"proj-staff-note\">No staff yet: only the owner, lab managers and auditors see it.</span>" }) : ('<span class="proj-staff-note">No staff yet: only the owner, lab managers and auditors see it.</span>')), p2: _projStaffCands[id].length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.994897b474", { defaultValue: "<button class=\"proj-staff-add\" aria-haspopup=\"menu\" onclick=\"projStaffMenu(event,'{{p0}}')\">+ Add staff…</button>", p0: escJsAttr(id) }) : (`<button class="proj-staff-add" aria-haspopup="menu" onclick="projStaffMenu(event,'${escJsAttr(id)}')">+ Add staff\u2026</button>`)) : '', p3: alsoLine, p4: esc(id) }) : (`${leadWarn}<span class="proj-staff-label">Staff</span>
    ${chips || '<span class="proj-staff-note">No staff yet: only the owner, lab managers and auditors see it.</span>'}
    ${_projStaffCands[id].length ? `<button class="proj-staff-add" aria-haspopup="menu" onclick="projStaffMenu(event,'${escJsAttr(id)}')">+ Add staff\u2026</button>` : ''}
    ${alsoLine}<div id="proj-cross-${esc(id)}"></div>`));
  // 2F (0157): records outside this project that use something inside it (owner and lab managers; [] for others).
  if (window.__pro.wallCrossings) window.__pro.wallCrossings().then(list => {
    const mine = (list || []).filter(x => x && x.usesProject === id);
    const box2 = document.getElementById(`proj-cross-${id}`);
    if (!box2 || !mine.length) return;
    const how = { 'sub-formula': 'uses as a sub-formula', 'doe-design': 'lists in its design', 'blend-batch': 'blends from', 'blend-sample': 'blends from' };
    box2.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.9d9288257d", { defaultValue: "<div class=\"proj-staff-also\">Used outside this project (people outside it see these, not what they use): {{p0}}. Move them into this project, or replace what they use.</div>", p0: mine.map(x => `<span><strong>${esc(x.uid || '')}</strong>${x.name ? ' ' + esc(x.name) : ''} ${how[x.kind] || 'uses'} <strong>${esc(x.usesUid || '')}</strong></span>`).join('; ') }) : (`<div class="proj-staff-also">Used outside this project (people outside it see these, not what they use):
      ${mine.map(x => `<span><strong>${esc(x.uid || '')}</strong>${x.name ? ' ' + esc(x.name) : ''} ${how[x.kind] || 'uses'} <strong>${esc(x.usesUid || '')}</strong></span>`).join('; ')}.
      Move them into this project, or replace what they use.</div>`));
  }).catch(() => {});
}
const _projStaffNames = {};   // project id -> { user id: name } of its staff, for the remove confirm
// Taking someone off the staff asks first: the project leaves their devices within seconds.
function projStaffRemove(id, userId) {
  const p = getProject(id), name = (_projStaffNames[id] || {})[userId] || 'This person';
  confirmDataAction({
    title: `Take ${esc(name)} off the staff?`,
    message: `"${esc((p && p.name) || 'This project')}" and everything in it leaves ${esc(name)}\u2019s devices within seconds. Nothing is deleted, and you can add them back any time.`,
    confirmLabel: 'Take off staff',
    onConfirm: () => projSetStaff(id, userId, false),
  });
}
// The Add staff menu: each person with their avatar, name, email and role pill.
function projStaffMenu(ev, id) {
  ev.stopPropagation();
  const old = document.getElementById('proj-staff-menu');
  if (old) { old.remove(); if (old.dataset.for === id) return; }
  const btn = ev.currentTarget, groups = _projStaffGroups[id] || [{ key: '', people: _projStaffCands[id] || [] }];
  const m = document.createElement('div');
  m.id = 'proj-staff-menu'; m.className = 'proj-staff-menu'; m.dataset.for = id; m.setAttribute('role', 'menu');
  // Grouped by main role (Jun, 19 Oct), a heading over each group when there's more than one.
  const opt = c => `<button type="button" role="menuitem" class="proj-staff-opt" onclick="_projStaffMenuClose();projSetStaff('${escJsAttr(id)}','${escJsAttr(c.userId)}',true)">
      ${c.avatar || ''}<span class="proj-staff-opt-name">${esc(c.name)}${c.email && c.email !== c.name ? `<small>${esc(c.email)}</small>` : ''}</span>${_projRolePill(c.role)}</button>`;
  m.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.6be7d61b7a", { defaultValue: "{{p0}}<div class=\"proj-staff-menu-foot\">The owner and lab managers see every restricted project already.</div>", p0: groups.map(g => (groups.length > 1 ? `<div class="proj-staff-group" role="presentation">${esc(FL_TEAM_ROLE_GROUP[g.key] || 'No role yet')}</div>` : '')
      + g.people.map(opt).join('')).join('') }) : (groups.map(g => (groups.length > 1 ? `<div class="proj-staff-group" role="presentation">${esc(FL_TEAM_ROLE_GROUP[g.key] || 'No role yet')}</div>` : '')
      + g.people.map(opt).join('')).join('')
    + '<div class="proj-staff-menu-foot">The owner and lab managers see every restricted project already.</div>'));
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect();
  m.style.top = `${r.bottom + window.scrollY + 4}px`;
  m.style.left = `${Math.max(8, Math.min(r.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - m.offsetWidth - 8))}px`;
  m.addEventListener('keydown', e => {
    const items = [...m.querySelectorAll('.proj-staff-opt')], i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { _projStaffMenuClose(); btn.focus(); }
    else if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });
  // One marker (31h): the mouse moves the focus the arrow keys move, on a real
  // move only, so a list scrolled under a still pointer keeps the keyboard's row.
  let xy = '';
  m.addEventListener('mousemove', e => {
    const k = e.clientX + ',' + e.clientY;
    if (k === xy) return;
    xy = k;
    const o = e.target.closest('.proj-staff-opt');
    if (o && o !== document.activeElement) o.focus({ preventScroll: true });
  });
  setTimeout(() => document.addEventListener('click', _projStaffMenuOutside), 0);
  m.querySelector('.proj-staff-opt')?.focus();
}
function _projStaffMenuOutside(e) { if (!e.target.closest('#proj-staff-menu')) _projStaffMenuClose(); }
function _projStaffMenuClose() {
  document.getElementById('proj-staff-menu')?.remove();
  document.removeEventListener('click', _projStaffMenuOutside);
}

async function projSetStaff(id, userId, on) {
  if (!window.__pro || !window.__pro.setProjectStaff) return;
  const r = await window.__pro.setProjectStaff(id, userId, on);
  if (!r || !r.ok) {
    const why = { 'not-allowed': 'Only the owner or a lab manager can change the staff.', 'not-member': 'That person isn\u2019t a member of this workspace.',
                  'not-team': 'Restricted projects are a Team feature.', 'no-project': 'This project hasn\u2019t reached the cloud yet. Try again in a moment.' }[r && r.error];
    if (typeof toast === 'function') toast(why || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.b85016f6d3", { defaultValue: "Couldn’t change the staff. Try again when online." }) : ('Couldn\u2019t change the staff. Try again when online.')));
  } else if (typeof toast === 'function') toast(on ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.5edabb6c1d", { defaultValue: "Added to the staff. They see this project within seconds." }) : ('Added to the staff. They see this project within seconds.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.53df15838f", { defaultValue: "Taken off the staff. This project leaves their devices within seconds." }) : ('Taken off the staff. This project leaves their devices within seconds.')));
  _projLoadStaff(id);
}

function toggleProjArrange() {
  _projEditMode = !_projEditMode;
  const grid = document.getElementById('proj-detail-grid');
  if (grid) grid.classList.toggle('dash-edit', _projEditMode);
  const btn = document.getElementById('proj-arrange-btn');
  if (btn) {
    btn.innerHTML = _projEditMode ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.e60de669a9", { defaultValue: "✓ Done" }) : ('✓ Done')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.380e4518c3", { defaultValue: "{{p0}} Arrange", p0: ICON.edit }) : (`${ICON.edit} Arrange`));
    btn.className = (_projEditMode ? 'btn btn-primary' : 'btn btn-secondary') + ' fl-viewer-ok';   // layout = own view setting
  }
  window.flTopbarReflow?.();
}

function projResizeStart(e, pid) {
  if (!_projEditMode) return;
  // The card's cap follows the rows being dragged, so it grows and shrinks live (smart heights).
  const el = document.querySelector(`#proj-detail-grid .dash-panel[data-pid="${pid}"]`);
  const sync = () => { if (el) el.style.maxHeight = _projRowsPx(parseInt(el.dataset.rowspan) || 1) + 'px'; };
  document.addEventListener('pointermove', sync);
  flPanelGridResize(e,
    document.querySelector(`#proj-detail-grid .dash-panel[data-pid="${pid}"]`), document.getElementById('proj-detail-grid'),
    { cols: PROJ_COLS, rowH: PROJ_ROW_H, gap: PROJ_GAP, onDone: () => { document.removeEventListener('pointermove', sync); sync(); _projJustSized = pid; _saveProjLayout(); } });
}

// Smart heights (Jun, 17 Oct: "for overview, maybe find a way to smart size those cards as
// default?"). The Overview grid's rows are at least PROJ_ROW_H and grow to their content (CSS,
// #proj-detail-grid), so a card the user hasn't resized is as tall as what it holds, up to
// PROJ_AUTO_MAX_ROWS rows (a longer timeline scrolls inside), and cards side by side share the
// taller height. A card resized in Arrange keeps that size: layout.sized, capped at its rows.
// Pure layout, nothing measured, so it works whichever tab the page opens on.
const PROJ_AUTO_MAX_ROWS = 3;
let _projJustSized = null;
function _projRowsPx(n) { return n * PROJ_ROW_H + (n - 1) * PROJ_GAP; }

function projRemovePanel(pid) { flPanelRemove('proj-detail-grid', pid, () => _saveProjLayout()); }

function projOpenAddMenu(e) {
  flPanelAddMenu(e, { menuId: 'proj-add-menu', gridId: 'proj-detail-grid', panels: PROJ_DETAIL_PANELS.filter(p => !_projCostPanel(p.id)), pickFn: 'projAddPanel', emptyText: 'All panels are on the project detail' });
}

function projAddPanel(pid) {
  document.getElementById('proj-add-menu')?.remove();
  const layout = _loadProjLayout();
  layout.hidden = (layout.hidden || []).filter(id => id !== pid);
  if (!layout.order.includes(pid)) layout.order.push(pid);
  _projPersistLayout(layout);
  // A new panel is ready to arrange: switch Arrange on BEFORE the redraw, so the
  // render draws the grid and the Done button itself (patching the button after
  // dropped its desktop-only class).
  _projEditMode = true;
  if (_projDetailId) renderProjectDetail(_projDetailId);
}

function projDragStart(e, pid) { flPanelDragStart(e, 'proj-detail-grid', pid, _projEditMode); }
function projDragOver(e) { flPanelDragOver(e); }
function projDragLeave(e) { flPanelDragLeave(e); }
function projDrop(e, targetPid) { flPanelDrop(e, 'proj-detail-grid', targetPid, () => _saveProjLayout()); }
function projDragEnd(e) { flPanelDragEnd('proj-detail-grid'); }

function duplicateProjectUI(id) {
  const newP = duplicateProject(id);
  if (!newP) return;
  renderProjects();
  requestAnimationFrame(() => {
    // Pages with both a hidden table region and a visible cards/group
    // region keep the row in BOTH DOM trees. Pick the one that the
    // user actually sees (offsetParent !== null means it has a visible
    // ancestor chain).
    const matches = document.querySelectorAll(`[data-row-id="${newP.id}"]`);
    const row = [...matches].find(el => el.offsetParent !== null) || matches[0];
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof flPaintRowFlash === 'function') flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
    const nameCell = row.querySelector('td:nth-child(2)');
    if (nameCell) {
      nameCell.insertAdjacentHTML('beforeend',
        ` <span style="font-size:10px;background:#fbbf24;color:var(--dk-amber-fg, #78350f);padding:2px 7px;border-radius:10px;font-weight:600;vertical-align:middle;white-space:nowrap"><span class="fl-edit" aria-hidden="true"></span> Needs review</span>`
      );
    }
  });
}

// `opts.onSaved(project)` — optional. When provided, this fires AFTER
// the project is created/updated and SUPPRESSES the default
// renderProjects() / renderProjectDetail() navigation, so the caller
// can decide where the user should land next (e.g. the DOE Generate
// Runs modal reopens with the new project pre-selected).
function openProjectModal(id, opts) {
  opts = opts || {};
  const p = id ? getProject(id) : null;
  // Autosuggest from values already used across the project library
  // Business unit / site: the values used, once each (case ignored), in the shared A–Z order.
  const _uniq = (vals) => { const m = new Map(); vals.forEach(v => { const k = v.toLowerCase(); if (!m.has(k)) m.set(k, v); }); return [...m.values()].sort(typeof flTextCompare === 'function' ? flTextCompare : undefined); };
  const buList   = _uniq(db.projects.map(x => (x.businessUnit||'').trim()).filter(Boolean));
  const siteList = _uniq(db.projects.map(x => (x.site||'').trim()).filter(Boolean));
  // Clients first-class (js/clients.js): every client plus names no client matches yet, in a real
  // dropdown (js/combo.js) so the list shows on a click, not only after typing.
  const custOpts = typeof clientSuggestions === 'function'
    ? clientSuggestions().map(s => ({ value: s.name, sub: s.client ? (s.client.kind === 'internal' ? 'Internal team' : s.client.uid) : 'Not a client yet: saving adds it' }))
    : [...new Set(db.projects.map(x => (x.customer||'').trim()).filter(Boolean))].sort().map(n => ({ value: n }));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.dialog.modal.ba18206f42", { defaultValue: "{{p0}} Project", p0: p ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.dialog.modal.ccea8d2039", { defaultValue: "Edit" }) : ('Edit')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.dialog.modal.110984d362", { defaultValue: "New" }) : ('New')) }) : (`${p ? 'Edit' : 'New'} Project`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.dialog.modal.11957846e4", { defaultValue: "<div class=\"form-grid\"> {{p0}} <div class=\"form-group span-2\"> <label>Project Name *</label> <input id=\"pm-name\" value=\"{{p1}}\" placeholder=\"e.g. Sunscreen Line 2025\" required /> </div> <div class=\"form-group\"> <label>Status</label> {{p2}} </div> <div class=\"form-group\"> <label>Phase</label> {{p3}} </div> <!-- Exploration sits under Status / Phase: it decides how the project's results behave, so it is chosen with the project, not tucked under Notes (Jun, 2026-10-07). --> <div class=\"form-group span-2\"> <label style=\"display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0;font-weight:500;cursor:pointer\"> <input type=\"checkbox\" id=\"pm-exploratory\" {{p4}} style=\"width:auto;margin:0\" /> <span>Exploration project (DOE, screening) <span style=\"margin-left:4px;font-weight:400;font-size:12px;color:var(--text-muted)\" data-tip=\"Its runs are expected to fail specs: no Needs Attention alerts, one summary line instead.\">Out-of-spec runs show as one summary line, not alerts.</span></span> </label> </div> <div class=\"form-group\"> <label>Priority</label> {{p5}} </div> <div class=\"form-group\"> <label>Lead</label> {{p6}} <div id=\"pm-lead-hint\" style=\"font-size:12px;color:var(--text-muted);margin-top:4px;min-height:1em\"></div> </div> <div class=\"form-group\"> <label>Start Date</label> <input id=\"pm-start\" type=\"date\" value=\"{{p7}}\" /> </div> <div class=\"form-group\"> <label>End Date{{p8}}</label> <input id=\"pm-end\" type=\"date\" value=\"{{p9}}\" /> <div id=\"pm-end-hint\" class=\"pm-date-hint\"></div> </div> <div class=\"form-group\"> <label>Target Launch Date{{p10}}</label> <input id=\"pm-launch\" type=\"date\" value=\"{{p11}}\" /> <div id=\"pm-launch-hint\" class=\"pm-date-hint\"></div> </div> <div class=\"form-group\"> <label>Client</label> {{p12}} <div id=\"pm-customer-hint\" style=\"font-size:12px;color:var(--text-muted);margin-top:4px;min-height:1em\"></div> </div> <div class=\"form-group\"> <label>Business Unit</label> {{p13}} </div> <div class=\"form-group\"> <label>Site / Location</label> {{p14}} </div> <div class=\"form-group span-2\"> <label>Description</label> <input id=\"pm-desc\" value=\"{{p15}}\" placeholder=\"Brief description of the project goal\" /> </div> <div class=\"form-group span-2\"> <label>Notes</label> <textarea id=\"pm-notes\">{{p16}}</textarea> </div> <div class=\"form-group span-2\"> <div style=\"display:flex;align-items:center;justify-content:space-between;margin-bottom:8px\"> <label style=\"margin:0\">Custom Fields</label> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"pmAddCustomField()\">+ Add Field</button> </div> {{p17}} <div id=\"pm-custom-fields\"> {{p18}} </div> <div id=\"pm-cf-empty\" style=\"font-size:12px;color:var(--dk-faint, #94a3b8);padding:4px 0;{{p19}}\">No custom fields. Click \"+ Add Field\" for org-specific data like Cost Center, Budget, Product Line, ERP IDs.</div> </div> </div>", p0: uidFieldHtml('PROJ', db.projects, p?.uid, { compact: true }), p1: esc(p?.name||''), p2: otherSelectHtml('pm-status', ['Active','On Hold','Completed','Cancelled','Draft'], p?.status||'Active'), p3: otherSelectHtml('pm-phase', ['Concept','Feasibility','Development','Scale-up','Launch','Sustaining'], p?.phase||''), p4: p?.exploratory ? 'checked' : '', p5: otherSelectHtml('pm-priority', ['High','Medium','Low'], p?.priority||''), p6: flComboHtml('pm-lead', { value: p?.lead || '', placeholder: 'Project lead name', attrs: `data-lead-user-id="${esc(p?.leadUserId || '')}"` }), p7: esc(p?.startDate ||''), p8: flDateQuickHtml('pm-end', { from: 'pm-start', fromLabel: 'start date', add: [[3, 'm'], [6, 'm'], [1, 'y']] }), p9: esc(p?.endDate ||''), p10: flDateQuickHtml('pm-launch', { from: 'pm-start', fromLabel: 'start date', add: [[3, 'm'], [6, 'm'], [1, 'y']] }), p11: p?.targetLaunchDate||'', p12: flComboHtml('pm-customer', { value: p?.customer || '', placeholder: 'A client, or an internal team' }), p13: flComboHtml('pm-bu', { value: p?.businessUnit || '', placeholder: 'e.g. Personal Care, Industrial Coatings' }), p14: flComboHtml('pm-site', { value: p?.site || '', placeholder: 'e.g. Cincinnati R&D, Plant 3' }), p15: esc(p?.description||''), p16: esc(p?.notes||''), p17: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('pm-cf-name-list', 'projects.customFields[].name') : '', p18: (p?.customFields||[]).map(cf => pmCustomFieldRowHtml(cf.name, cf.value)).join(''), p19: (p?.customFields||[]).length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.dialog.modal.c2be6cfe29", { defaultValue: "display:none" }) : ('display:none')) : '' }) : (`
    <div class="form-grid">
      ${uidFieldHtml('PROJ', db.projects, p?.uid, { compact: true })}
      <div class="form-group span-2">
        <label>Project Name *</label>
        <input id="pm-name" value="${esc(p?.name||'')}" placeholder="e.g. Sunscreen Line 2025" required />
      </div>
      <div class="form-group">
        <label>Status</label>
        ${otherSelectHtml('pm-status', ['Active','On Hold','Completed','Cancelled','Draft'], p?.status||'Active')}
      </div>
      <div class="form-group">
        <label>Phase</label>
        ${otherSelectHtml('pm-phase', ['Concept','Feasibility','Development','Scale-up','Launch','Sustaining'], p?.phase||'')}
      </div>
      <!-- Exploration sits under Status / Phase: it decides how the project's results behave, so it is
           chosen with the project, not tucked under Notes (Jun, 2026-10-07). -->
      <div class="form-group span-2">
        <label style="display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0;font-weight:500;cursor:pointer">
          <input type="checkbox" id="pm-exploratory" ${p?.exploratory ? 'checked' : ''} style="width:auto;margin:0" />
          <span>Exploration project (DOE, screening)
            <span style="margin-left:4px;font-weight:400;font-size:12px;color:var(--text-muted)" data-tip="Its runs are expected to fail specs: no Needs Attention alerts, one summary line instead.">Out-of-spec runs show as one summary line, not alerts.</span></span>
        </label>
      </div>
      <div class="form-group">
        <label>Priority</label>
        ${otherSelectHtml('pm-priority', ['High','Medium','Low'], p?.priority||'')}
      </div>
      <div class="form-group">
        <label>Lead</label>
        ${flComboHtml('pm-lead', { value: p?.lead || '', placeholder: 'Project lead name', attrs: `data-lead-user-id="${esc(p?.leadUserId || '')}"` })}
        <div id="pm-lead-hint" style="font-size:12px;color:var(--text-muted);margin-top:4px;min-height:1em"></div>
      </div>
      <div class="form-group">
        <label>Start Date</label>
        <input id="pm-start" type="date" value="${esc(p?.startDate ||'')}" />
      </div>
      <div class="form-group">
        <label>End Date${flDateQuickHtml('pm-end', { from: 'pm-start', fromLabel: 'start date', add: [[3, 'm'], [6, 'm'], [1, 'y']] })}</label>
        <input id="pm-end" type="date" value="${esc(p?.endDate ||'')}" />
        <div id="pm-end-hint" class="pm-date-hint"></div>
      </div>
      <div class="form-group">
        <label>Target Launch Date${flDateQuickHtml('pm-launch', { from: 'pm-start', fromLabel: 'start date', add: [[3, 'm'], [6, 'm'], [1, 'y']] })}</label>
        <input id="pm-launch" type="date" value="${p?.targetLaunchDate||''}" />
        <div id="pm-launch-hint" class="pm-date-hint"></div>
      </div>
      <div class="form-group">
        <label>Client</label>
        ${flComboHtml('pm-customer', { value: p?.customer || '', placeholder: 'A client, or an internal team' })}
        <div id="pm-customer-hint" style="font-size:12px;color:var(--text-muted);margin-top:4px;min-height:1em"></div>
      </div>
      <div class="form-group">
        <label>Business Unit</label>
        ${flComboHtml('pm-bu', { value: p?.businessUnit || '', placeholder: 'e.g. Personal Care, Industrial Coatings' })}
      </div>
      <div class="form-group">
        <label>Site / Location</label>
        ${flComboHtml('pm-site', { value: p?.site || '', placeholder: 'e.g. Cincinnati R&D, Plant 3' })}
      </div>
      <div class="form-group span-2">
        <label>Description</label>
        <input id="pm-desc" value="${esc(p?.description||'')}" placeholder="Brief description of the project goal" />
      </div>
      <div class="form-group span-2">
        <label>Notes</label>
        <textarea id="pm-notes">${esc(p?.notes||'')}</textarea>
      </div>
      <div class="form-group span-2">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
          <label style="margin:0">Custom Fields</label>
          <button type="button" class="btn btn-secondary btn-sm" onclick="pmAddCustomField()">+ Add Field</button>
        </div>
        ${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('pm-cf-name-list', 'projects.customFields[].name') : ''}
        <div id="pm-custom-fields">
          ${(p?.customFields||[]).map(cf => pmCustomFieldRowHtml(cf.name, cf.value)).join('')}
        </div>
        <div id="pm-cf-empty" style="font-size:12px;color:var(--dk-faint, #94a3b8);padding:4px 0;${(p?.customFields||[]).length ? 'display:none' : ''}">No custom fields. Click "+ Add Field" for org-specific data like Cost Center, Budget, Product Line, ERP IDs.</div>
      </div>
    </div>`)), () => {
    const name = document.getElementById('pm-name').value.trim();
    if (!name) { flRefuse('Project name is required.', 'pm-name'); return false; }
    const uid = v('modal-uid').trim();
    const uidErr = validateUid(uid, p?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }
    const customFields = [];
    document.querySelectorAll('#pm-custom-fields .pm-cf-row').forEach(row => {
      const cfName = row.querySelector('.pm-cf-name')?.value.trim();
      const cfVal  = row.querySelector('.pm-cf-val')?.value.trim();
      if (cfName) customFields.push({ name: cfName, value: cfVal || '' });
    });
    const data = {
      uid, name,
      status: getSelectOrOther('pm-status'),
      ..._pmLeadData(p),
      startDate: v('pm-start'),
      endDate: v('pm-end'),
      businessUnit: v('pm-bu'),
      site: v('pm-site'),
      ..._pmCustomerData(v('pm-customer')),
      priority: getSelectOrOther('pm-priority'),
      phase: getSelectOrOther('pm-phase'),
      targetLaunchDate: v('pm-launch'),
      description: v('pm-desc'),
      notes: v('pm-notes'),
      customFields,
      exploratory: !!document.getElementById('pm-exploratory')?.checked,
    };
    const _prevClient = p ? p.clientId : null;
    if (p) updateProject(p.id, data); else flCreatedToast(createProject(data));
    // CL5: the client this project no longer names, if it was only ever that typed name.
    if (_prevClient && _prevClient !== data.clientId && typeof clientTidyIfUnused === 'function') {
      const gone = clientById(_prevClient);
      if (clientTidyIfUnused(_prevClient) && gone) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.message.toast.09d95575af", { defaultValue: "Unused client “{{p0}}” moved to Trash.", p0: gone.name }) : (`Unused client “${gone.name}” moved to Trash.`)));
    }
    const saved = p || db.projects[db.projects.length - 1];
    // Caller can intercept the post-save landing (e.g. reopen the DOE
    // generator with this new project pre-selected); otherwise default
    // to renderProjects / renderProjectDetail like before.
    if (typeof opts.onSaved === 'function') {
      opts.onSaved(saved);
      return; // skip default navigation
    }
    // New project → open its detail: fixes the sidebar highlight if it was created
    // from another section, and lands you on what you just made. Edits stay put.
    if (!p && saved && saved.id) { navigate('project-detail', saved.id); return; }
    if (currentView === 'project-detail') renderProjectDetail(p?.id || saved.id);
    else renderProjects();
  });
  // New project: start in Name (the ID is already suggested).
  if (!p) document.getElementById('pm-name')?.focus();
  // An existing customer that matches its client exactly needs no hint; anything else says what
  // saving will do.
  if (p && p.customer && !(p.clientId && typeof clientById === 'function' && clientById(p.clientId)?.name === p.customer)) _pmCustomerHint();
  flComboSet('pm-customer', { options: custOpts, onInput: _pmCustomerHint, onPick: _pmCustomerHint,
    footer: custOpts.length ? 'Your clients. A new name becomes a new client when you save.' : null });
  // Business unit and site: the values already used, in the same dropdown (one click lists them).
  flComboSet('pm-bu', { options: buList.map(v => ({ value: v })) });
  flComboSet('pm-site', { options: siteList.map(v => ({ value: v })) });
  ['pm-start', 'pm-end', 'pm-launch'].forEach(id => { const el = document.getElementById(id); if (el) { el.addEventListener('input', _pmDateHint); el.addEventListener('change', _pmDateHint); } });
  _pmDateHint();
  _pmLeadLoad(p);
}

// End or target launch before the start: said under the field, never blocking (a project can be
// re-planned; the dates are the lab's to set).
function pmDateWarnings(start, end, launch) {
  const before = (d) => !!(start && d && d < start);
  return { end: before(end) ? 'Before the start date.' : '', launch: before(launch) ? 'Before the start date.' : '' };
}
function _pmDateHint() {
  const w = pmDateWarnings(v('pm-start'), v('pm-end'), v('pm-launch'));
  const put = (id, t) => { const el = document.getElementById(id); if (el) el.innerHTML = t ? `<span class="fl-warn-inline">⚠ ${esc(t)}</span>` : ''; };
  put('pm-end-hint', w.end); put('pm-launch-hint', w.launch);
}

// ---- Lead → a workspace member (CL3, Team Phase 1) ---------------------------------------------
// Pro / Team: the field lists the workspace's members. Picking one links them (leadUserId) and
// puts their name in `lead`; a typed name stays plain text, and when it is exactly one member's
// name or email the hint offers the link. Nothing links by itself; Unlink keeps the name. A lead who
// has left the workspace shows as the name only. Free has no members: plain text, as before.
let _pmLeadMembers = null;   // null = not loaded (Free, offline, or not answered yet)
let _pmLeadAccess = null;    // a restricted project's { staff: [user ids], roles: list_member_roles } (PL1); null otherwise
function _pmLeadNorm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase(); }
// The one member a text means (name or email, case and spacing ignored); null if none or several.
function leadMemberFor(text, members) {
  const t = _pmLeadNorm(text);
  if (!t || !Array.isArray(members)) return null;
  const hits = members.filter(m => m && (_pmLeadNorm(m.name) === t || _pmLeadNorm(m.email) === t));
  return hits.length === 1 ? hits[0] : null;
}
// Options for the Lead list: a member's name, or their email when two members share the name.
// You first (Jun, 18 Oct), marked "You".
function leadMemberOptions(members, meId) {
  const n = {};
  (members || []).forEach(m => { const k = _pmLeadNorm(m.name); n[k] = (n[k] || 0) + 1; });
  const me = o => !!meId && o.userId === meId;
  return (members || []).map(m => ({ value: n[_pmLeadNorm(m.name)] > 1 ? m.email : m.name, label: (meId && m.userId === meId ? 'You \u00b7 ' : '') + m.email, userId: m.userId }))
    .sort((a, b) => (me(b) - me(a)) || a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: 'base' }));
}
// PL1 (Jun, 16 Oct: "warn"): Lead is a label, not a permission. A restricted project's linked lead who
// can't see it (not on its staff, not the owner, not a lab manager) is pointed out, so they're added
// to the staff. Returns that member, or null; null too when the roles aren't known (never a guess).
function projLeadOutside(p, staffIds, members, roles) {
  if (!p || p.restricted !== true || !p.leadUserId || !Array.isArray(roles)) return null;
  if ((staffIds || []).includes(p.leadUserId)) return null;
  const m = (members || []).find(x => x && x.userId === p.leadUserId);
  if (!m || m.role === 'owner') return null;
  const r = roles.find(x => x && x.user_id === p.leadUserId);
  if (r && [r.main, ...(r.extra || [])].some(k => k === 'team_lab_manager' || k === 'pro_owner')) return null;
  return m;
}
function _pmLeadLoad(p) {
  _pmLeadMembers = null;
  _pmLeadAccess = null;
  const combo = (opts) => flComboSet('pm-lead', { options: opts, onInput: _pmLeadInput, onPick: o => _pmLeadLink(o.key),
    footer: opts.length ? 'Members of this workspace. Anyone else: just type their name.' : null });
  combo([]);
  const pro = typeof window !== 'undefined' ? window.__pro : null;
  if (!pro || typeof pro.listMembers !== 'function') return;
  // A restricted project: who's on its staff and who sees it anyway, for the lead warning (PL1).
  if (p && p.restricted === true && Array.isArray(window.flMyCaps) && pro.projectStaff && pro.memberRoles) {
    Promise.all([pro.projectStaff(p.id), pro.memberRoles()]).then(([staff, roles]) => {
      if (!Array.isArray(staff) || !Array.isArray(roles) || !document.getElementById('pm-lead')) return;
      _pmLeadAccess = { staff: staff.map(x => x.user_id), roles };
      _pmLeadHint();
    }).catch(() => {});
  }
  Promise.resolve(pro.listMembers()).then(list => {
    if (!Array.isArray(list) || !document.getElementById('pm-lead')) return;
    _pmLeadMembers = list;
    combo(leadMemberOptions(list, flMyUserId()).map(o => ({ value: o.value, sub: o.label, key: o.userId, icon: (list.find(m => m.userId === o.userId) || {}).avatar || '' })));
    _pmLeadHint();
  }).catch(() => {});
}
// A pick from the list (or "Link to …") links; typing changes the text and drops a link it no longer matches.
function _pmLeadInput(e) {
  const el = document.getElementById('pm-lead');
  if (!el) return;
  const m = leadMemberFor(el.value, _pmLeadMembers);
  const picked = !e || e.inputType === 'insertReplacementText' || e.inputType == null;
  if (m && picked) el.dataset.leadUserId = m.userId;
  else if (el.dataset.leadUserId && (!m || m.userId !== el.dataset.leadUserId)) el.dataset.leadUserId = '';
  _pmLeadHint();
}
function _pmLeadLink(userId) {
  const el = document.getElementById('pm-lead'), m = (_pmLeadMembers || []).find(x => x.userId === userId);
  if (!el || !m) return;
  el.dataset.leadUserId = m.userId; el.value = m.name;
  _pmLeadHint();
}
function _pmLeadUnlink() {
  const el = document.getElementById('pm-lead');
  if (el) { el.dataset.leadUserId = ''; _pmLeadHint(); }
}
function _pmLeadHint() {
  const el = document.getElementById('pm-lead'), out = document.getElementById('pm-lead-hint');
  if (!el || !out || !Array.isArray(_pmLeadMembers)) return;
  const linked = el.dataset.leadUserId ? _pmLeadMembers.find(m => m.userId === el.dataset.leadUserId) : null;
  if (el.dataset.leadUserId && !linked) el.dataset.leadUserId = '';   // no longer a member: the name stays
  if (linked) {
    const outside = _pmLeadAccess && projLeadOutside({ restricted: true, leadUserId: linked.userId }, _pmLeadAccess.staff, _pmLeadMembers, _pmLeadAccess.roles);
    out.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.ae23ea18a0", { defaultValue: "{{p0}}<span style=\"color:var(--dk-green-fg, #15803d)\">✓ Member <strong>{{p1}}</strong> ({{p2}})</span> · <a href=\"#\" onclick=\"event.preventDefault();_pmLeadUnlink()\">Unlink</a>", p0: linked.avatar ? `<span class="pm-lead-ava">${linked.avatar}</span>` : '', p1: esc(linked.name), p2: esc(linked.email) }) : (`${linked.avatar ? `<span class="pm-lead-ava">${linked.avatar}</span>` : ''}<span style="color:var(--dk-green-fg, #15803d)">✓ Member <strong>${esc(linked.name)}</strong> (${esc(linked.email)})</span> · <a href="#" onclick="event.preventDefault();_pmLeadUnlink()">Unlink</a>`))
      + (outside ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.55205db5a5", { defaultValue: "<div class=\"pm-lead-warn\">{{p0}} isn’t on this project’s staff, so they can’t see it. Being Lead gives no access: add them from the Staff list on the project page.</div>", p0: esc(linked.name) }) : (`<div class="pm-lead-warn">${esc(linked.name)} isn\u2019t on this project\u2019s staff, so they can\u2019t see it. Being Lead gives no access: add them from the Staff list on the project page.</div>`)) : '');
    return;
  }
  const m = leadMemberFor(el.value, _pmLeadMembers);
  out.innerHTML = m ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.projects.html.template.af6c3baf62", { defaultValue: "<a href=\"#\" onclick=\"event.preventDefault();_pmLeadLink('{{p0}}')\" style=\"font-weight:600\">Link to member {{p1}}</a> <span>({{p2}})</span>", p0: escJsAttr(m.userId), p1: esc(m.name), p2: esc(m.email) }) : (`<a href="#" onclick="event.preventDefault();_pmLeadLink('${escJsAttr(m.userId)}')" style="font-weight:600">Link to member ${esc(m.name)}</a> <span>(${esc(m.email)})</span>`)) : '';
}
// The saved lead: the member's name and id when linked; otherwise the text. Without a member list
// (Free, offline) an untouched lead keeps the link it had.
function _pmLeadData(p) {
  const el = document.getElementById('pm-lead');
  const text = String(el ? el.value : '').replace(/\s+/g, ' ').trim();
  if (!Array.isArray(_pmLeadMembers)) return { lead: text, leadUserId: (p && text === (p.lead || '')) ? (p.leadUserId || null) : null };
  const m = el && el.dataset.leadUserId ? _pmLeadMembers.find(x => x.userId === el.dataset.leadUserId) : null;
  return { lead: m ? m.name : text, leadUserId: m ? m.userId : null };
}

// Client field → client record (js/clients.js): what the field will be linked to on save.
function _pmCustomerHint() {
  const out = document.getElementById('pm-customer-hint');
  if (out && typeof clientNameHintHtml === 'function') out.innerHTML = clientNameHintHtml(v('pm-customer'), 'pm-customer');
}
// The saved customer: the client's spelling when the name matches one (the hint said so), and the
// link. A blank customer clears the link.
function _pmCustomerData(typed) {
  const nm = String(typed || '').replace(/\s+/g, ' ').trim();
  const c = nm && typeof clientEntityFor === 'function' ? clientEntityFor(nm, 'project form') : null;
  return { customer: c ? c.name : nm, clientId: c ? c.id : null };
}

function pmCustomFieldRowHtml(name = '', value = '') {
  return `<div class="pm-cf-row" style="display:flex;gap:6px;margin-bottom:6px;align-items:center">
    <input class="pm-cf-name" list="pm-cf-name-list" value="${esc(name)}" placeholder="Field name (e.g. Cost Center)" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
    <input class="pm-cf-val"  value="${esc(value)}" placeholder="Value" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
    <span onclick="this.closest('.pm-cf-row').remove();pmUpdateCfEmpty()" style="cursor:pointer;color:var(--dk-faint, #94a3b8);font-size:18px;font-weight:700;padding:0 4px;line-height:1;user-select:none" title="Remove field">×</span>
  </div>`;
}

function pmAddCustomField() {
  const container = document.getElementById('pm-custom-fields');
  if (!container) return;
  container.insertAdjacentHTML('beforeend', pmCustomFieldRowHtml());
  pmUpdateCfEmpty();
  container.querySelectorAll('.pm-cf-row:last-child .pm-cf-name')[0]?.focus();
}

function pmUpdateCfEmpty() {
  const container = document.getElementById('pm-custom-fields');
  const empty = document.getElementById('pm-cf-empty');
  if (!container || !empty) return;
  empty.style.display = container.querySelectorAll('.pm-cf-row').length ? 'none' : '';
}

function priorityBadge(priority) {
  if (!priority) return '—';
  const cls = { High: 'badge-red', Medium: 'badge-amber', Low: 'badge-gray' }[priority] || 'badge-gray';
  return `<span class="badge ${cls}">${esc(priority)}</span>`;
}

function phaseBadge(phase) {
  if (!phase) return '—';
  const cls = {
    'Concept': 'badge-gray', 'Feasibility': 'badge-blue', 'Development': 'badge-purple',
    'Scale-up': 'badge-amber', 'Launch': 'badge-green', 'Sustaining': 'badge-gray',
  }[phase] || 'badge-gray';
  return `<span class="badge ${cls}">${esc(phase)}</span>`;
}
