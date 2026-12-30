var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// CHART INFRASTRUCTURE
// ============================================================
const _charts = {};
const CHART_PALETTE = ['#60a5fa','#34d399','#fbbf24','#f87171','#a78bfa','#fb923c','#38bdf8','#4ade80','#f472b6','#94a3b8'];
const STATUS_COLOR = {
  'Draft':'#94a3b8','Active':'#34d399','Approved':'#22c55e','Under Review':'#fbbf24','Archived':'#cbd5e1',
  'Planned':'#94a3b8','In Progress':'#60a5fa','Completed':'#34d399','Failed':'#f87171','Cancelled':'#e2e8f0',
  'Prepared':'#60a5fa','In Testing':'#fbbf24','Discarded':'#cbd5e1','Unknown':'#e2e8f0'
};

// Y-axis tick marks on every chart (2026-09-30). Chart.js draws tick marks as
// part of the axis GRID, and most charts here have grid lines OFF by default
// ("Grid lines" toggle) — which took the tick marks with them, leaving the
// y labels floating with nothing pointing at the value. For each visible
// vertical axis: keep short (5 px) marks outside the plot, and leave the inside
// exactly as the chart's own grid setting says (drawOnChartArea follows it).
// Scriptable grid options and charts that opted out (drawTicks: false) are left
// alone. One plugin here, so every chart — current and future — gets it.
if (typeof Chart !== 'undefined' && typeof Chart.register === 'function') {
  Chart.register({
    id: 'flYAxisTicks',
    beforeInit(chart) {
      const scales = (chart.config.options && chart.config.options.scales) || {};
      Object.keys(scales).forEach(id => {
        const s = scales[id];
        if (!s || typeof s !== 'object' || s.display === false) return;
        if (s.type === 'radialLinear' || s.position === 'top' || s.position === 'bottom') return;
        if ((s.axis || id.charAt(0)) !== 'y') return;
        const g = Object.assign({}, s.grid || {});
        if (typeof g.display === 'function' || typeof g.drawTicks === 'function' || g.drawTicks === false) return;
        if (g.display === false) { g.display = true; g.drawOnChartArea = false; }
        g.drawTicks = true;
        // Set outright: Chart.js has already merged its defaults in by now
        // (tickLength 8, and tickColor as a FUNCTION borrowing the faint grid
        // colour), so an "only if unset" check never fired. No chart here sets
        // either itself.
        // Match the x-axis marks (stability.js _stabXTickPlugin): 5 px, 1 px wide,
        // in the axis TICK-LABEL colour — dark slate, or light slate in dark mode
        // (_vizAxisColors). The first pass used a mid grey that read too faint.
        g.tickLength = 5;
        g.tickWidth = 1;
        g.tickColor = (typeof _vizAxisColors === 'function') ? _vizAxisColors().tick : '#475569';
        s.grid = g;
      });
    },
  });

  // X-axis tick marks on every chart (2026-09-30): short (5 px) marks INSIDE the
  // plot at each bottom-axis label, in the tick-label colour — the Stability
  // charts' look (stability.js _stabXTickPlugin), now everywhere. Chart.js only
  // draws tick marks outward and only with grid lines on, hence a plugin; the
  // outward ones are switched off on the axes this draws, so they never double.
  // Left alone:
  //   • a category axis on a BAR chart: its labels sit under the bars, so a mark
  //     there would be drawn over the bar it names (and the label already says
  //     which bar it is). Line / scatter charts on dates or numbers get marks;
  //   • charts already drawing their own (stabXTicks), radial charts, hidden
  //     axes, axes without labels, and `options.plugins.flXAxisTicks: false`.
  const _flXTicksOwn = chart => (chart.config.plugins || []).some(p => p && p.id === 'stabXTicks')
    || (chart.config.options && chart.config.options.plugins && chart.config.options.plugins.flXAxisTicks === false);
  const _flXTickable = (chart, type, offset) => type !== 'radialLinear'
    && !(type === 'category' && (chart.config.type === 'bar' || offset === true));
  Chart.register({
    id: 'flXAxisTicks',
    beforeInit(chart) {
      if (_flXTicksOwn(chart)) return;
      const scales = (chart.config.options && chart.config.options.scales) || {};
      Object.keys(scales).forEach(id => {
        const s = scales[id];
        if (!s || typeof s !== 'object' || s.display === false || s.position === 'top') return;
        if ((s.axis || id.charAt(0)) !== 'x') return;
        if (!_flXTickable(chart, s.type || (chart.config.type === 'scatter' ? 'linear' : 'category'), s.offset)) return;
        const g = Object.assign({}, s.grid || {});
        if (typeof g.drawTicks === 'function') return;
        g.drawTicks = false;
        s.grid = g;
      });
    },
    afterDraw(chart) {
      if (_flXTicksOwn(chart)) return;
      const a = chart.chartArea;
      if (!a) return;
      const color = (typeof _vizAxisColors === 'function') ? _vizAxisColors().tick : '#475569';
      Object.values(chart.scales || {}).forEach(x => {
        if (!x || !x.isHorizontal || !x.isHorizontal() || x.position !== 'bottom') return;
        const o = x.options || {};
        if (o.display === false || (o.ticks && o.ticks.display === false)) return;
        if (!_flXTickable(chart, x.type, o.offset)) return;
        const ctx = chart.ctx;
        ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.beginPath();
        (x.ticks || []).forEach((t, i) => {
          const px = Math.round(x.getPixelForTick(i)) + 0.5;
          if (!isFinite(px) || px < a.left - 0.5 || px > a.right + 0.5) return;
          ctx.moveTo(px, a.bottom); ctx.lineTo(px, a.bottom - 5);
        });
        ctx.stroke(); ctx.restore();
      });
    },
  });
}

function makeChart(key, canvasId, config) {
  if (_charts[key]) { try { _charts[key].destroy(); } catch(e){} delete _charts[key]; }
  const el = document.getElementById(canvasId);
  if (!el || typeof Chart === 'undefined') return null;
  _charts[key] = new Chart(el, config);
  return _charts[key];
}

const CHART_DEFAULTS = {
  font: { family: 'system-ui, sans-serif', size: 11 },
  // Read when a chart is built, so a theme switch reaches the next draw (flInk, js/utils.js).
  get color() { return (typeof flInk === 'function') ? flInk('#64748b') : '#64748b'; },
};

// No chart animation, anywhere.
//
// Chart.js 4 defaults to a 1000ms easeOutQuart entry, and a fresh line chart
// animates its points UP FROM THE Y-AXIS BASE. On an analysis plot that is not
// a one-off flourish: every control toggle DESTROYS and recreates the chart
// rather than updating it, so the whole series replays the rise on each redraw.
// Measured on a pH series (2026-09-20): after toggling grid lines the first
// point restarted 92px below where it settled and climbed for a second, and
// because the axis starts at 5.8 rather than 0, the line swept through pH
// values the sample never held. A measurement plot should draw where the data
// is.
//
// This one line covers EVERY chart, including ones that pass an `animation` of
// their own. Measured, because the first guess was wrong: with the default at
// false, a chart-level `animation: { duration: 400 }` no longer animates (a bar
// is at its final length 15ms in, where the stock default has it at 13%). In
// Chart.js 4 the per-property specs under `options.animations` (numbers,
// colors) resolve their duration through `animation` as a fallback, and once
// that resolves to false a chart-level object cannot revive it. So there are no
// exceptions to audit: no chart in the app animates, the dashboard and pivot
// builders below carry no `animation` key, and test/chart-no-animation.test.js
// fails if one reappears. `onComplete` still fires (also measured), so callbacks
// hung off an animation keep working — but nothing hangs off one any more.
// Guarded because Chart.js comes from a CDN.
if (typeof Chart !== 'undefined') Chart.defaults.animation = false;
// A bar is at most 48 px thick, anywhere (Jun, 2026-10-20: "bar widths are very wide for smaller number
// (1-3) of data categories"). Chart.js fills each category's slot, so one or two categories made bars a
// third of the plot wide. Capped, they stay bar-shaped and sit centred in the slot. A chart whose bars
// must fill their slot (the Stability histogram: bars as wide as their bins) sets its own maxBarThickness.
if (typeof Chart !== 'undefined' && Chart.defaults.datasets && Chart.defaults.datasets.bar) Chart.defaults.datasets.bar.maxBarThickness = 48;
// One tooltip look for every chart (DESIGN §10, Jun 12 Dec: "check other tooltips in dark mode"). Chart.js drew its own
// black box on the canvas, in Light and Dark alike; every chart now shows the shared HTML tip (_vizExternalTip, js/viz/
// engine.js), which takes the app's tooltip surface from styles.css. A chart can still set its own tooltip options.
if (typeof Chart !== 'undefined' && Chart.defaults.plugins && Chart.defaults.plugins.tooltip) {
  Chart.defaults.plugins.tooltip.enabled = false;
  Chart.defaults.plugins.tooltip.external = function (ctx) { if (typeof _vizExternalTip === 'function') _vizExternalTip(ctx); };
}
// While a box-zoom drag is in progress (flChartBoxZoom sets $flZoom.dragging),
// hover must not open tooltips: they covered the marquee and the points being
// boxed (Jun, 2026-09-24). Swallow pointer moves for tooltip/hover purposes;
// the drag itself runs on DOM listeners, not Chart.js events.
if (typeof Chart !== 'undefined' && Chart.register) Chart.register({
  id: 'flZoomNoTip',
  beforeEvent(chart, args) {
    if (chart.$flZoom && chart.$flZoom.dragging && args.event && args.event.type === 'mousemove') return false;
  },
});

// Smart per-chart number formatter. Auto-picks integer / decimal / currency
// formatting from the actual data + axis label so callers don't have to pass
// extra flags.
function _smartChartFormat(values, axisLabel) {
  const numeric    = values.filter(v => isFinite(v));
  const allInts    = numeric.length > 0 && numeric.every(v => Number.isInteger(v));
  const isCurrency = axisLabel && /[$€£¥₹]/.test(axisLabel);
  return v => {
    const n = Number(v);
    if (!isFinite(n)) return String(v);
    if (isCurrency) return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(n);
    if (allInts)    return n.toLocaleString();
    return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  };
}
function _allIntegers(values) { return values.length > 0 && values.every(v => isFinite(v) && Number.isInteger(v)); }
// Slightly lighter version of a hex colour, for hover states.
function _lighten(hex, amount = 0.18) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mix = (c) => Math.round(c + (255 - c) * amount);
  return '#' + ((1 << 24) | (mix(r) << 16) | (mix(g) << 8) | mix(b)).toString(16).slice(1);
}

function chartDonut(key, canvasId, labels, values, onClickSegment) {
  const total = values.reduce((a, b) => a + b, 0);
  const colors = labels.map((l, i) => STATUS_COLOR[l] || CHART_PALETTE[i % CHART_PALETTE.length]);

  const centerPlugin = {
    id: 'center_' + key,
    afterDraw(chart) {
      const { ctx, chartArea: { width, height, left, top } } = chart;
      const cx = left + width / 2, cy = top + height / 2;
      const active = chart.getActiveElements();
      ctx.save();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (active.length) {
        const idx = active[0].index;
        const pct = total > 0 ? Math.round(values[idx] / total * 100) : 0;
        ctx.font = 'bold 17px system-ui,sans-serif'; ctx.fillStyle = flInk('#1e293b');
        ctx.fillText(pct + '%', cx, cy - 9);
        ctx.font = '10px system-ui,sans-serif'; ctx.fillStyle = flInk('#64748b');
        ctx.fillText(labels[idx], cx, cy + 8);
      } else {
        ctx.font = 'bold 17px system-ui,sans-serif'; ctx.fillStyle = flInk('#1e293b');
        ctx.fillText(total, cx, cy - 7);
        ctx.font = '10px system-ui,sans-serif'; ctx.fillStyle = flInk('#94a3b8');
        ctx.fillText(flMsg('ui.ap.total', null, "total"), cx, cy + 8);
      }
      ctx.restore();
    }
  };

  makeChart(key, canvasId, {
    type: 'doughnut',
    data: { labels, datasets: [{ data: values, backgroundColor: colors, borderWidth: 2, borderColor: flInk('#fff'), hoverOffset: 10 }] },
    options: {
      // Fill the box, not a square cut from its width (Jun, 2026-10-18: Status Distribution flipped
      // between the whole ring and a half ring before settling, and sometimes stayed half). With the
      // aspect kept, Chart.js's first draw is width × width, taller than a 220 px card, until its
      // resize pass clamps it; the card's scrollbar coming and going changed the width again, and a
      // device that stopped the loop mid-way kept the top half. The ring stays round in any box.
      responsive: true, maintainAspectRatio: false, cutout: '60%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color, padding: 12, boxWidth: 10,
            generateLabels(chart) {
              return chart.data.labels.map((label, i) => {
                const pct = total > 0 ? Math.round(values[i]/total*100) : 0;
                return {
                  text: `${label} · ${values[i].toLocaleString()} (${pct}%)`,
                  fillStyle: colors[i], strokeStyle: flInk('#fff'), lineWidth: 2, index: i,
                  hidden: chart.getDatasetMeta(0).data[i]?.hidden,
                };
              });
            }
          }
        },
        tooltip: {
          callbacks: {
            label: ctx => {
              const pct = total > 0 ? Math.round(ctx.raw / total * 100) : 0;
              return `  ${ctx.label}: ${ctx.raw} (${pct}%)`;
            }
          }
        }
      },
      onClick: onClickSegment ? (evt, elements) => {
        if (elements.length) onClickSegment(labels[elements[0].index]);
      } : undefined
    },
    plugins: [centerPlugin]
  });
}

function chartHBar(key, canvasId, labels, values, color, xLabel, onClickBar) {
  const height = Math.max(120, labels.length * 26);
  const el = document.getElementById(canvasId);
  if (el) el.parentElement.style.height = height + 'px';
  const fmt = _smartChartFormat(values, xLabel);
  const integerScale = _allIntegers(values);
  const hoverColor = _lighten(color || '#93c5fd', 0.12);
  makeChart(key, canvasId, {
    type: 'bar',
    data: { labels, datasets: [{
      data: values, backgroundColor: color, hoverBackgroundColor: hoverColor,
      borderRadius: 3, borderSkipped: 'start',   // square at the base, a small corner at the value end (30 Nov)
    }] },
    options: {
      indexAxis: 'y', responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          padding: 8,
          callbacks: {
            label: ctx => `  ${fmt(ctx.raw)}${xLabel ? ' ' + xLabel : ''}`,
          },
        },
      },
      onHover: onClickBar ? (evt, elements) => {
        evt.native.target.style.cursor = elements.length ? 'pointer' : 'default';
      } : undefined,
      onClick: onClickBar ? (evt, elements) => {
        if (elements.length) onClickBar(labels[elements[0].index], elements[0].index);
      } : undefined,
      scales: {
        x: {
          beginAtZero: true,
          ticks: { font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color,
                   precision: integerScale ? 0 : undefined, callback: v => fmt(v) },
          grid:  { color: flInk('#f1f5f9') },
          title: { display: !!xLabel, text: xLabel, font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color },
        },
        y: { ticks: { font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color }, grid: { display: false } },
      },
    },
  });
}

function chartVBar(key, canvasId, labels, datasets, yLabel, onClickBar) {
  // Collapse all dataset values for smart formatting + tick precision
  const flatValues = datasets.flatMap(d => d.data || []);
  const fmt = _smartChartFormat(flatValues, yLabel);
  const integerScale = _allIntegers(flatValues);
  makeChart(key, canvasId, {
    type: 'bar',
    data: { labels, datasets: datasets.map(d => ({
      ...d, borderRadius: 3, borderSkipped: 'start',
      hoverBackgroundColor: _lighten(d.backgroundColor || '#93c5fd', 0.12),
    })) },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: datasets.length > 1, position: 'top', labels: { font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color, boxWidth: 10, padding: 12 } },
        tooltip: {
          padding: 8,
          callbacks: {
            label: ctx => {
              const head = datasets.length > 1 && ctx.dataset.label ? `${ctx.dataset.label}: ` : '';
              return `  ${head}${fmt(ctx.raw)}${yLabel ? ' ' + yLabel : ''}`;
            },
          },
        },
      },
      onHover: onClickBar ? (evt, elements) => {
        evt.native.target.style.cursor = elements.length ? 'pointer' : 'default';
      } : undefined,
      onClick: onClickBar ? (evt, elements) => {
        if (elements.length) onClickBar(labels[elements[0].index], elements[0].index);
      } : undefined,
      scales: {
        x: { ticks: { font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color, maxRotation: 40, autoSkip: true }, grid: { display: false } },
        y: {
          beginAtZero: true,
          ticks: { font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color,
                   precision: integerScale ? 0 : undefined, callback: v => fmt(v) },
          grid:  { color: flInk('#f1f5f9') },
          title: { display: !!yLabel, text: yLabel, font: CHART_DEFAULTS.font, color: CHART_DEFAULTS.color },
        },
      },
    },
  });
}







function drawDashboardCharts() {
  const fsc = {}, bsc = {}, ssc = {}, psc = {};
  db.formulations.forEach(f => { const s=f.status||'Unknown'; fsc[s]=(fsc[s]||0)+1; });
  db.batches.forEach(b => { const s=b.status||'Unknown'; bsc[s]=(bsc[s]||0)+1; });
  db.samples.forEach(s => { const st=s.status||'Unknown'; ssc[st]=(ssc[st]||0)+1; });
  db.projects.forEach(p => { const s=p.status||'Unknown'; psc[s]=(psc[s]||0)+1; });
  if (db.formulations.length) chartDonut('dash-form','chart-dash-form', Object.keys(fsc), Object.values(fsc), () => navigate('formulations'));
  if (db.batches.length) chartDonut('dash-batch','chart-dash-batch', Object.keys(bsc), Object.values(bsc), () => navigate('batches'));
  if (db.samples.length) chartDonut('dash-samp','chart-dash-samp', Object.keys(ssc), Object.values(ssc), () => navigate('samples'));
  if (db.projects.length) {
    chartDonut('dash-proj','chart-dash-proj', Object.keys(psc), Object.values(psc), () => navigate('projects'));
    const projWithForms = db.projects.map(p => ({
      name: p.name,
      id: p.id,
      count: db.formulations.filter(f => f.projectId === p.id).length
    })).sort((a,b) => b.count - a.count).slice(0, 10);
    if (projWithForms.some(x => x.count > 0)) {
      chartHBar('dash-proj-forms','chart-dash-proj-forms',
        projWithForms.map(x => x.name),
        projWithForms.map(x => x.count),
        '#a78bfa', flMsg('ui.dash.fold.formulas', null, "Formulas"),
        (label) => { const p = projWithForms.find(x=>x.name===label); if(p) navigate('project-detail', p.id); });
    }
  }
}

// ============================================================
// Adaptive pivot chart — shared by the Formulas + Batches pivots.
// A chart only earns its place when it tells a story the table can't:
//   • additive metric  → DONUT of each group's share of the whole
//   • average metric   → ranked horizontal BAR chart (a share pie of an
//     average would be meaningless, so we never draw one).
// The CALLER owns the display state (open + Labels/Values/% toggles) and passes
// handler NAMES (onToggle / onOpt) so its own re-render fires on a click.
// ------------------------------------------------------------
// rows : [{ key:String, value:Number|null }]   (donut drops null / ≤0 slices)
// o    : { isAdditive, total, fmt(v)->str|num, title, groupBy, useStatusColor,
//          open, showLabels, showValues, showPct,      // booleans
//          onToggle:'fnName', onOpt:'fnName' }          // onOpt(key): labels|values|pct
// Pivot donut settings (open / labels / values / %) persist per host
// ('batch' | 'project') and ride the per-user view-prefs sync for Pro.
const PIVOT_CHART_PREFS_KEY = 'formlab_pivot_chart_prefs';
function pivotChartPrefs(host, defaults) {
  let all = {};
  try { all = JSON.parse(localStorage.getItem(PIVOT_CHART_PREFS_KEY) || '{}') || {}; } catch (_) {}
  return Object.assign({}, defaults, (all && all[host]) || {});
}
function pivotChartPrefsSave(host, prefs) {
  let all = {};
  try { all = JSON.parse(localStorage.getItem(PIVOT_CHART_PREFS_KEY) || '{}') || {}; } catch (_) {}
  all[host] = prefs;
  const v = JSON.stringify(all);
  if (typeof saveViewPref === 'function') saveViewPref(PIVOT_CHART_PREFS_KEY, v);
  else try { localStorage.setItem(PIVOT_CHART_PREFS_KEY, v); } catch (_) {}
}

function pivotChartHtml(rows, o) {
  // Only additive metrics get a chart: the DONUT adds a part-to-whole view the
  // table can't. Average metrics get nothing — the table's own Bar column already
  // ranks them, so a bar chart here would just duplicate it.
  if (!o.isAdditive) return '';
  const esc2  = (typeof esc === 'function') ? esc : (s => String(s));
  const strip = s => String(s).replace(/<[^>]+>/g, '');
  const data  = rows.filter(r => r.value != null && r.value > 0);
  // Nothing to plot (a single group is no story): show a bare note — no caret,
  // no Labels/Values/% chips, since there's no chart for them to act on.
  if (data.length < 2) return `<div style="border-top:1px solid var(--border);padding:10px 18px;font-size:11.5px;color:var(--dk-faint, #94a3b8)">${flMsg('ui.charts.no_chart_one_group', { p0: esc2(o.title) }, "No chart — <strong>{{p0}}</strong> has just one group, which tells no story.")}</div>`;
  const caret = o.open ? '▾' : '▸';
  // On/off options → checkbox + label (same convention as the Stability /
  // Compare chart options), not filled pills that read like buttons.
  const chip = (key, label, on, tip) => `<label class="stab-check" title="${tip}"><input type="checkbox" ${on ? 'checked' : ''} onchange="${o.onOpt}('${key}')"><span>${label}</span></label>`;
  const optChips = o.open ? `<span style="display:inline-flex;align-items:center;gap:6px 14px;margin-left:10px;flex-wrap:wrap">${chip('labels',flMsg('ui.equip.labels', null, "Labels"),o.showLabels,flMsg('ui.charts.opt_labels_tip', null, "Group names on the slices"))}${chip('values',flMsg('ui.stab.values', null, "Values"),o.showValues,flMsg('ui.charts.opt_values_tip', null, "Value on each slice"))}${chip('pct','%',o.showPct,flMsg('ui.charts.opt_pct_tip', null, "Share % on each slice"))}</span>` : '';
  const header = `<div style="display:flex;align-items:center;gap:8px;padding:10px 18px;user-select:none;flex-wrap:wrap">
      <span style="cursor:pointer;display:inline-flex;align-items:center;gap:8px" onclick="${o.onToggle}()" title="${flMsg('ui.charts.toggle_title', null, "Show / hide chart")}">
        <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${caret}</span>
        <span style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;font-weight:600">${flMsg('ui.charts.share_title', { p0: esc2(o.title) }, "Share — {{p0}}")}</span>
      </span>${optChips}
    </div>`;
  if (!o.open) return `<div style="border-top:1px solid var(--border)">${header}</div>`;
  return `<div style="border-top:1px solid var(--border)">${header}${_pivotDonutSvg(data, o, strip, esc2)}</div>`;
}

// Donut (SVG stroke-dasharray segments) + legend, for additive metrics. Groups
// past the top 8 fold into an "Other" slice so the ring stays readable.
function _pivotDonutSvg(data, o, strip, esc2) {
  const palette = (typeof CHART_PALETTE !== 'undefined') ? CHART_PALETTE : ['#60a5fa','#34d399','#fbbf24','#f87171','#a78bfa','#fb923c','#38bdf8','#4ade80','#f472b6','#94a3b8'];
  const statusColor = (typeof STATUS_COLOR !== 'undefined') ? STATUS_COLOR : {};
  const TOP = 8;
  let slices = data;
  if (data.length > TOP) {
    const head = data.slice(0, TOP);
    const otherVal = data.slice(TOP).reduce((s, r) => s + r.value, 0);
    slices = [...head, { key: 'Other', value: otherVal, _other: true }];
  }
  const total = (o.total != null && o.total > 0) ? o.total : slices.reduce((s, r) => s + r.value, 0);
  const colorAt = (r, i) => r._other ? '#cbd5e1' : ((o.useStatusColor && statusColor[r.key]) ? statusColor[r.key] : palette[i % palette.length]);
  const trunc = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  // Box is wide enough that labels on BOTH sides clear the edges; the donut is
  // centred so the left and right label gutters are symmetric (no cropping).
  const R = 58, SW = 22, LR = R + SW / 2 + 14;   // LR = leader end / label radius
  const GUTTER = 96;                              // horizontal room reserved for a label
  const cx = LR + GUTTER, cy = 105, W = cx * 2, H = 210, C = 2 * Math.PI * R;
  const wantLabel = o.showLabels || o.showValues || o.showPct;
  let acc = 0;
  const rings = [], callouts = [];
  slices.forEach((s, i) => {
    const frac = s.value / total, dash = frac * C;
    rings.push(`<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${colorAt(s, i)}" stroke-width="${SW}" stroke-dasharray="${dash.toFixed(2)} ${(C - dash).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${s._other ? flMsg('ui.dash.addmenu.other', null, "Other") : esc2(s.key)}: ${strip(o.fmt(s.value))} (${(frac * 100).toFixed(1)}%)</title></circle>`);
    // Data-label drawn ON the graph, at the end of a STRAIGHT radial leader (no
    // elbow → no zigzag). Skip slivers (<6% of the ring) so labels don't collide;
    // those stay in the legend key beside the chart.
    if (wantLabel && frac >= 0.06) {
      const a = -Math.PI / 2 + ((acc + dash / 2) / C) * 2 * Math.PI;
      const cos = Math.cos(a), sin = Math.sin(a), side = cos >= 0 ? 1 : -1;
      const p0x = cx + (R + SW / 2) * cos, p0y = cy + (R + SW / 2) * sin;
      const lxEnd = cx + LR * cos, lyEnd = cy + LR * sin;   // straight line ends here
      const lx = lxEnd + side * 3, anchor = side > 0 ? 'start' : 'end';
      const lines = [];
      if (o.showLabels) lines.push({ t: trunc(esc2(s.key), 16), c: 'var(--text)' });
      const num = [];
      if (o.showValues) num.push(strip(o.fmt(s.value)));
      if (o.showPct) num.push((frac * 100).toFixed(1) + '%');
      if (num.length) lines.push({ t: num.join(' · '), c: '#64748b' });
      if (lines.length) {
        const y0 = lyEnd - (lines.length - 1) * 5.5;
        const tspans = lines.map((ln, li) => `<tspan x="${lx.toFixed(1)}" dy="${li === 0 ? 0 : 11}" fill="${ln.c}">${ln.t}</tspan>`).join('');
        callouts.push(`<line x1="${p0x.toFixed(1)}" y1="${p0y.toFixed(1)}" x2="${lxEnd.toFixed(1)}" y2="${lyEnd.toFixed(1)}" stroke="#cbd5e1" stroke-width="1"/><text x="${lx.toFixed(1)}" y="${y0.toFixed(1)}" text-anchor="${anchor}" font-size="9.5">${tspans}</text>`);
      }
    }
    acc += dash;
  });
  const center = o.showValues ? `<text x="${cx}" y="${cy - 6}" text-anchor="middle" font-size="20" font-weight="700" fill="var(--text)">${strip(o.fmt(total))}</text><text x="${cx}" y="${cy + 12}" text-anchor="middle" font-size="10" fill="#94a3b8" style="text-transform:uppercase;letter-spacing:.5px">${flMsg('ui.cost.col_total', null, "Total")}</text>` : '';
  // Legend is a fixed color-key (swatch + name) — identity only; the numbers now
  // live on the chart via the toggles above, not here.
  const legend = slices.map((s, i) => `<div style="display:flex;align-items:center;gap:7px;font-size:12px;padding:2px 0">
      <span style="width:11px;height:11px;border-radius:3px;background:${colorAt(s, i)};flex:none"></span>
      <span style="color:var(--text-muted);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${s._other ? flMsg('ui.dash.addmenu.other', null, "Other") : esc2(s.key)}</span>
    </div>`).join('');
  return `<div style="display:flex;gap:20px;align-items:center;flex-wrap:wrap;padding:4px 18px 18px">
      <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="flex:none;max-width:100%">${rings.join('')}${callouts.join('')}${center}</svg>
      <div style="flex:1;min-width:170px;max-width:320px">${legend}</div>
    </div>`;
}

// ============================================================
// BOX ZOOM — drag a region to magnify it (js/views/stability.js)
// ------------------------------------------------------------
// Hand-rolled rather than chartjs-plugin-zoom: the plugin registers globally
// (it would reach every chart in the app), defaults to hijacking the wheel, and
// wants hammer.js for pinch. All this needs from Chart.js is already public —
// scale.getValueForPixel() to read a drag, and options.scales.*.min/max plus
// update('none') to apply one.
//
// Gestures, one meaning each:
//   drag a box          magnify that region
//   ⌘/ctrl + wheel      zoom about the cursor (plain wheel still scrolls the
//                       PAGE — a tall analysis view must not lose its scroll)
//   double-click / Esc  back to the full range
//
// A drag must not also register as a click: the host chart's click opens the
// readings menu, so a released drag swallows the click that follows it (window
// capture, which runs before Chart.js's own canvas listener).
const _FL_ZOOMED = new Set();     // charts currently zoomed, for the Esc handler
let _flZoomEscBound = false;

function _flZoomAxes(chart, which) {
  const out = [];
  if (which !== 'y' && chart.scales.x) out.push('x');
  if (which !== 'x' && chart.scales.y) out.push('y');
  return out;
}

// What the chart's own options asked for, so a reset restores exactly that
// (undefined is a real value here — it means "fit the data").
function _flZoomBase(chart, axes) {
  const base = {};
  axes.forEach(a => {
    const sc = (chart.options.scales && chart.options.scales[a]) || {};
    base[a] = { min: sc.min, max: sc.max };
  });
  return base;
}

// The extents currently on screen, per axis.
function _flZoomSeen(chart, axes) {
  const seen = {};
  axes.forEach(a => {
    const sc = chart.scales[a];
    seen[a] = sc ? { min: sc.min, max: sc.max } : null;
  });
  return seen;
}

function flChartZoomState(chart) {
  return (chart && chart.$flZoom && chart.$flZoom.on) ? chart.$flZoom.win : null;
}

function flChartZoomReset(chart) {
  const z = chart && chart.$flZoom;
  if (!z) return;
  Object.keys(z.base).forEach(a => {
    const sc = chart.options.scales[a];
    if (!sc) return;
    if (z.base[a].min === undefined) delete sc.min; else sc.min = z.base[a].min;
    if (z.base[a].max === undefined) delete sc.max; else sc.max = z.base[a].max;
  });
  z.on = false; z.win = null;
  _FL_ZOOMED.delete(chart);
  try { chart.update('none'); } catch (_) {}
  if (typeof z.onChange === 'function') z.onChange(chart);
}

// A category axis (the date axis) is indexed, so its window is whole indices at
// least one apart; a linear axis takes the values as they come. A log axis can
// never take a min of 0 or less.
// getValueForPixel is pixel arithmetic, so a window edge arrives as
// 3620.0000000000014 and the axis prints it verbatim. Twelve significant digits
// keeps every real value and drops the float dust.
function _flZoomTidy(v) {
  return (typeof v === 'number' && isFinite(v)) ? Number(v.toPrecision(12)) : v;
}

function _flZoomApply(chart, win) {
  const z = chart.$flZoom;
  z.win = z.win || {};
  Object.keys(win).forEach(a => {
    const sc = chart.options.scales[a];
    const scale = chart.scales[a];
    if (!sc || !scale) return;
    let { min, max } = win[a];
    if (min > max) { const t = min; min = max; max = t; }
    if (scale.type === 'category') {
      min = Math.max(0, Math.floor(min));
      max = Math.min((chart.data.labels || []).length - 1, Math.ceil(max));
      if (max - min < 1) return;                       // a single column is not a window
    } else {
      if (!(max > min)) return;
      if (scale.type === 'logarithmic' && !(min > 0)) min = undefined;
    }
    if (min !== undefined) sc.min = _flZoomTidy(min);
    sc.max = _flZoomTidy(max);
    z.win[a] = { min: sc.min, max: sc.max, type: scale.type };
  });
  z.on = true;
  _FL_ZOOMED.add(chart);
  try { chart.update('none'); } catch (_) {}
  if (typeof z.onChange === 'function') z.onChange(chart);
}

function flChartBoxZoom(chart, opts) {
  if (!chart || !chart.canvas || chart.$flZoom) return;
  const o = opts || {};
  const axes = _flZoomAxes(chart, o.axes || 'xy');
  if (!axes.length) return;
  const minPx = o.minPx || 10;
  const canvas = chart.canvas;
  const host = canvas.parentNode;
  if (host && getComputedStyle(host).position === 'static') host.style.position = 'relative';
  // Two records, and they are not the same thing: `base` is what the options
  // asked for (so a reset restores exactly that, undefined included), while
  // `full` is the window actually on screen before any zoom — the thing a
  // zoom-out must stop at. Reading it from the laid-out scales covers
  // suggestedMin/Max and the overlay datasets without scanning any data.
  chart.$flZoom = {
    base: _flZoomBase(chart, axes), full: _flZoomSeen(chart, axes),
    on: false, win: null, onChange: o.onChange,
  };

  // The marquee is a DOM box over the canvas, not a canvas draw: Chart.js owns
  // that bitmap and an inline plugin cannot be added after construction.
  let rect = null, from = null, dragged = false;
  const inArea = (x, y) => {
    const a = chart.chartArea;
    return a && x >= a.left && x <= a.right && y >= a.top && y <= a.bottom;
  };
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const clampToArea = (p) => {
    const a = chart.chartArea;
    return { x: Math.min(Math.max(p.x, a.left), a.right), y: Math.min(Math.max(p.y, a.top), a.bottom) };
  };
  const killRect = () => { if (rect) { rect.remove(); rect = null; } };

  const onDown = (e) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey) return;
    const p = at(e);
    if (!inArea(p.x, p.y)) return;
    from = p; dragged = false;
  };
  const onMove = (e) => {
    if (!from) return;
    const p = clampToArea(at(e));
    const w = Math.abs(p.x - from.x), h = Math.abs(p.y - from.y);
    if (!dragged && Math.max(w, h) < minPx) return;
    if (!dragged) {
      // Drag begins: clear any open tooltip; flZoomNoTip keeps new ones away.
      chart.$flZoom.dragging = true;
      try { chart.tooltip && chart.tooltip.setActiveElements([], { x: 0, y: 0 }); chart.setActiveElements([]); chart.draw(); } catch (_) {}
    }
    dragged = true;
    if (!rect && host) {
      rect = document.createElement('div');
      rect.className = 'fl-zoom-marquee';
      host.appendChild(rect);
    }
    if (!rect) return;
    const onlyX = axes.length === 1 && axes[0] === 'x';
    const a = chart.chartArea;
    rect.style.left   = Math.min(from.x, p.x) + 'px';
    rect.style.width  = w + 'px';
    rect.style.top    = (onlyX ? a.top : Math.min(from.y, p.y)) + 'px';
    rect.style.height = (onlyX ? (a.bottom - a.top) : h) + 'px';
  };
  const onUp = (e) => {
    if (!from) return;
    chart.$flZoom.dragging = false;
    const start = from; from = null;
    if (!dragged) { killRect(); return; }
    const p = clampToArea(at(e));
    killRect();
    // A released drag is not a click: Chart.js's canvas listener would open the
    // readings menu for whatever point happens to sit under the release.
    const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener('click', swallow, true);
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    const win = {};
    axes.forEach(a => {
      const sc = chart.scales[a];
      if (!sc) return;
      const p0 = a === 'x' ? start.x : start.y;
      const p1 = a === 'x' ? p.x : p.y;
      win[a] = { min: sc.getValueForPixel(Math.min(p0, p1)), max: sc.getValueForPixel(Math.max(p0, p1)) };
      // Pixels grow downward, so the y window comes back inverted.
      if (a === 'y' && win[a].min > win[a].max) win[a] = { min: win[a].max, max: win[a].min };
    });
    _flZoomApply(chart, win);
  };
  const onWheel = (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;              // plain wheel = page scroll
    const p = at(e);
    if (!inArea(p.x, p.y)) return;
    e.preventDefault();
    const k = e.deltaY > 0 ? 1.18 : 1 / 1.18;           // out / in
    const z = chart.$flZoom;
    const win = {};
    let atFull = true;
    axes.forEach(a => {
      const sc = chart.scales[a];
      if (!sc) return;
      const anchor = sc.getValueForPixel(a === 'x' ? p.x : p.y);
      const lo = sc.min, hi = sc.max;
      if (!isFinite(lo) || !isFinite(hi) || !isFinite(anchor)) return;
      let min = anchor - (anchor - lo) * k, max = anchor + (hi - anchor) * k;
      // Never zoom out past where we started: an unbounded wheel leaves the
      // series as a squiggle in the middle of an empty plot.
      const f = z.full[a];
      if (f && isFinite(f.min) && isFinite(f.max)) {
        min = Math.max(min, f.min); max = Math.min(max, f.max);
        if (min > f.min || max < f.max) atFull = false;
      } else atFull = false;
      win[a] = { min, max };
    });
    // Wheeling out until everything fits again IS a reset, so the chip clears
    // itself rather than sitting there over an unzoomed chart.
    if (k > 1 && atFull) { flChartZoomReset(chart); return; }
    _flZoomApply(chart, win);
  };
  const onDbl = () => flChartZoomReset(chart);

  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  canvas.addEventListener('dblclick', onDbl);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  if (!_flZoomEscBound && typeof window !== 'undefined') {
    _flZoomEscBound = true;
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !_FL_ZOOMED.size) return;
      // Never steal Esc from a dialog or a menu that is on top.
      if (document.querySelector('.modal-backdrop, .ing-filter-backdrop:not(.fl-filter-inline), .fl-menu')) return;
      [..._FL_ZOOMED].forEach(c => { if (c.canvas && c.canvas.isConnected) flChartZoomReset(c); else _FL_ZOOMED.delete(c); });
    });
  }

  // The chart is destroyed and rebuilt on every control change, which takes the
  // canvas (and its listeners) with it — but the window-level ones and the Esc
  // registry have to be let go explicitly.
  const origDestroy = chart.destroy.bind(chart);
  chart.destroy = function () {
    killRect();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    _FL_ZOOMED.delete(chart);
    return origDestroy();
  };
}

