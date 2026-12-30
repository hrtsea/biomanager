var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// DOE ANALYZE — PLOT RENDERERS (scatter / heatmap / 3D)
// ============================================================
// Extracted from assembler.js to keep that file maintainable.
// Contains the canvas drawing for the Scatter+Regression, Correlation
// Heatmap, and 3D Surface views, plus brush selection, the heatmap
// list/sort/filter, per-row colors, and the analyze report/image export
// helpers (study name/notes, filename, print, save-image).
//
// Everything is global (vanilla <script> namespace) — it calls shared
// helpers that stay in assembler.js (_asmAnalyze, vizEngine, the stats
// engine, etc.) and is itself called by _asmRenderAnalyze / the contour
// view; all references resolve at runtime regardless of load order.
// ============================================================

// ---- Scatter drawing ----------------------------------------------

// 95% data (concentration) ellipse for a set of {x,y} points. Returns the
// perimeter as a closed loop of {x,y}, or null when no real ellipse exists
// (n<3, or the points are collinear → the covariance is singular). Method:
// eigen-decompose the 2×2 sample covariance — the eigenVECTORS are the ellipse
// axes, and each semi-axis is sqrt(eigenVALUE · χ²) with χ²₂,₀.₉₅ = 5.991 (the
// 95% level for 2 dof under bivariate normality). One overlay that carries the
// covariance structure, the eigenvectors, AND the 95% contour together.
function _asmDataEllipsePoints(pts, chi2, nSeg) {
  const P = (pts || []).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
  const n = P.length;
  if (n < 3) return null;
  let mx = 0, my = 0;
  for (const p of P) { mx += p.x; my += p.y; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of P) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const df = n - 1;
  sxx /= df; syy /= df; sxy /= df;
  // Eigenvalues of [[sxx,sxy],[sxy,syy]].
  const tr = sxx + syy, det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const l1 = tr / 2 + disc;   // larger  → major axis
  const l2 = tr / 2 - disc;   // smaller → minor axis
  if (!Number.isFinite(l1) || l2 <= 1e-12) return null;   // degenerate / collinear
  // Eigenvector for l1 (major-axis direction).
  let vx, vy;
  if (Math.abs(sxy) > 1e-12) { vx = l1 - syy; vy = sxy; }
  else { vx = (sxx >= syy) ? 1 : 0; vy = (sxx >= syy) ? 0 : 1; }
  const vlen = Math.hypot(vx, vy) || 1; vx /= vlen; vy /= vlen;
  const cos = vx, sin = vy;   // rotation from the unit eigenvector
  const c2 = chi2 || 5.991;
  const a = Math.sqrt(l1 * c2), b = Math.sqrt(l2 * c2);   // semi-axes
  const N = nSeg || 72;
  const out = [];
  for (let k = 0; k <= N; k++) {
    const t = (k / N) * 2 * Math.PI;
    const ex = a * Math.cos(t), ey = b * Math.sin(t);
    out.push({ x: mx + ex * cos - ey * sin, y: my + ex * sin + ey * cos });
  }
  return out;
}

function _asmDrawScatter() {
  const A = _asmAnalyze;
  const xCol = A.numericCols.find(c => c.key === A.xKey);
  const yCol = A.numericCols.find(c => c.key === A.yKey);
  if (!xCol || !yCol) return;
  const colorCol = A.colorKey ? A.colorByCols.find(c => c.key === A.colorKey) : null;
  const shapeCol = A.shapeKey ? A.colorByCols.find(c => c.key === A.shapeKey) : null;
  const linkCol  = A.linkOrderKey ? A.numericCols.find(c => c.key === A.linkOrderKey) : null;
  const sizeCol  = A.sizeKey      ? A.numericCols.find(c => c.key === A.sizeKey)      : null;
  const rowColors = (db.assembler?.rowColors) || {};

  const points = _asmState.rows.map(r => {
    const x = parseFloat(asmCellVal(r, xCol));
    const y = parseFloat(asmCellVal(r, yCol));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const series  = colorCol ? String(asmCellVal(r, colorCol) || flMsg('ui.proj.chart_unspec', null, "Unspecified")) : 'all';
    const shapeKey = shapeCol ? String(asmCellVal(r, shapeCol) || flMsg('ui.aplt.unspec_shape', null, "Unspecified")) : '';
    const linkVal = linkCol ? parseFloat(asmCellVal(r, linkCol)) : null;
    const sizeVal = sizeCol ? parseFloat(asmCellVal(r, sizeCol)) : null;
    return {
      x, y, series, shapeKey, linkVal, sizeVal,
      rowId: r._rowId,
      label: r._meta?.['meta:formulationName'] || r._meta?.['meta:sampleId'] || r._rowId,
      override: rowColors[r._rowId] || null,
    };
  }).filter(Boolean);

  const seriesNames = colorCol ? [...new Set(points.map(p => p.series))].sort() : ['all'];
  const shapeNames  = shapeCol ? [...new Set(points.map(p => p.shapeKey))].sort() : [];
  const palette = _asmSeriesPalette();
  const seriesColor = (name, i) => palette[i % palette.length];
  const shapeFor = (key) => shapeCol ? _ASM_SHAPES[shapeNames.indexOf(key) % _ASM_SHAPES.length] : 'circle';

  // Compute size scaling if a size-by column is set.
  let sizeScale = null;
  if (sizeCol) {
    const sVals = points.map(p => p.sizeVal).filter(Number.isFinite);
    const sMin = Math.min(...sVals), sMax = Math.max(...sVals);
    const sRange = sMax - sMin || 1;
    // Map size values into radii [3, 14]
    sizeScale = (v) => {
      if (!Number.isFinite(v)) return 5;
      const t = (v - sMin) / sRange;
      return 3 + t * 11;
    };
  }

  const datasets = [];
  // Group by series, then by shape so each Chart.js dataset has a single pointStyle.
  seriesNames.forEach((name, sIdx) => {
    const color = seriesColor(name, sIdx);
    const sPoints = points.filter(p => p.series === name);
    if (shapeCol) {
      shapeNames.forEach((shp, shIdx) => {
        const subset = sPoints.filter(p => p.shapeKey === shp);
        if (!subset.length) return;
        datasets.push(_asmBuildPointDataset(subset, color, shapeFor(shp),
          colorCol && shapeCol ? `${name} · ${shp}` : (colorCol ? name : shp), shIdx === 0, sizeScale));
      });
    } else {
      datasets.push(_asmBuildPointDataset(sPoints, color, 'circle', colorCol ? name : (yCol.label + flMsg('ui.aplt.vs', null, " vs ") + xCol.label), true, sizeScale));
    }
  });

  // Line connecting points (per series) if a link-order column is selected
  if (linkCol) {
    seriesNames.forEach((name, sIdx) => {
      const color = seriesColor(name, sIdx);
      const sorted = points.filter(p => p.series === name && Number.isFinite(p.linkVal))
                            .sort((a, b) => a.linkVal - b.linkVal);
      if (sorted.length < 2) return;
      datasets.push({
        type: 'line',
        label: flMsg('ui.aplt.trend_label', { p0: name }, "{{p0}} · trend"),
        data: sorted.map(p => ({ x: p.x, y: p.y })),
        borderColor: color, backgroundColor: 'transparent', borderWidth: 1.5,
        pointRadius: 0, fill: false, showLine: true, tension: 0,
        order: 99, _isLink: true,
      });
    });
  }

  // Trendlines. We also collect a list of fit summaries to render as
  // equation overlay text on top of the chart.
  const fitSummaries = [];
  // Collected linear-fit specs when "Extend linear fit" is on — the extension
  // to the axis edges is drawn by a plugin (see below) so it never affects
  // axis auto-scaling the way a wide data segment would.
  let _linExtFits = null;
  // B2: when "Compare all models" is on, draw all three trendlines at
  // once (linear+quadratic+LOESS). In compare mode we collapse to one
  // series so the chart stays readable, and use fixed per-type colors.
  const tTypes = A.scatterCompareAll
    ? ['linear', 'quadratic', 'loess']
    : (A.trendline !== 'none' ? [A.trendline] : []);
  const tTypeColor = (t) => ({ linear: '#dc2626', quadratic: '#16a34a', loess: '#2563eb' }[t]
    || (A.darkPlot ? flDk('#f1f5f9') : '#0f172a'));
  const tTypeDash  = (t) => (t === 'linear' ? [] : t === 'loess' ? [2, 2] : [4, 4]);
  if (tTypes.length) {
    const xMinAll = Math.min(...points.map(p => p.x));
    const xMaxAll = Math.max(...points.map(p => p.x));
    if (A.extendFit && tTypes.includes('linear')) _linExtFits = { fits: [], xMin: xMinAll, xMax: xMaxAll };
    // Single-series fit color flips for dark mode so the line stays visible.
    const singleFitColor = A.darkPlot ? flDk('#f1f5f9') : '#0f172a';
    const fitGroups = (A.trendlinePerSeries && colorCol && !A.scatterCompareAll)
      ? seriesNames.map((name, i) => ({ name, color: seriesColor(name, i), pts: points.filter(p => p.series === name) }))
      : [{ name: 'fit', color: singleFitColor, pts: points }];
    tTypes.forEach(tType => {
    fitGroups.forEach(g => {
      const fitColor = A.scatterCompareAll ? tTypeColor(tType) : g.color;
      const labelPrefix = tType === 'linear' ? flMsg('ui.viz.linear', null, "Linear") : tType === 'quadratic' ? flMsg('ui.rpt.model_quadratic', null, "Quadratic") : flMsg('ui.aplt.loess', null, "LOESS");
      const xs = g.pts.map(p => p.x), ys = g.pts.map(p => p.y);
      const need = tType === 'loess' ? 4 : tType === 'quadratic' ? 3 : 2;
      if (xs.length < need) return;
      let curve = [], label = '';
      if (tType === 'linear') {
        const fit = _statOLS(xs, ys);
        if (!fit) return;
        const xs2 = [xMinAll, xMaxAll];
        curve = xs2.map(x => ({ x, y: fit.intercept + fit.slope * x }));
        if (_linExtFits) _linExtFits.fits.push({ slope: fit.slope, intercept: fit.intercept, color: fitColor });
        label = flMsg('ui.aplt.fit_r2', { p0: g.name === 'fit' ? labelPrefix : g.name, p1: fit.r2.toFixed(3) }, "{{p0}} fit · R²={{p1}}");
        // Equation summary for on-chart overlay
        const fmtN = v => Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(3);
        fitSummaries.push({
          name: A.scatterCompareAll ? labelPrefix : g.name, color: fitColor,
          equation: flMsg('ui.aplt.eq_linear', { p0: fmtN(fit.slope), p1: fit.intercept < 0 ? '−' : '+', p2: fmtN(Math.abs(fit.intercept)) }, "y = {{p0}}·x {{p1}} {{p2}}"),
          r2: fit.r2,
        });
        // Optional 95% confidence band — two parallel curves filled between.
        if (A.showCI && !A.scatterCompareAll && fit.n > 2) {
          const mx = _statMean(xs);
          const sxx = xs.reduce((s, x) => s + (x - mx) * (x - mx), 0);
          const t = _tCrit95(fit.n - 2);
          // Sample N intermediate x values so the curve renders smoothly.
          const N = 40;
          const upper = [], lower = [];
          let maxMargin = 0;
          for (let k = 0; k <= N; k++) {
            const x = xMinAll + (xMaxAll - xMinAll) * (k / N);
            const yHat = fit.intercept + fit.slope * x;
            const seMean = fit.rmse * Math.sqrt(1 / fit.n + Math.pow(x - mx, 2) / Math.max(sxx, 1e-12));
            const margin = t * seMean;
            if (margin > maxMargin) maxMargin = margin;
            upper.push({ x, y: yHat + margin });
            lower.push({ x, y: yHat - margin });
          }
          // Convert color (hex or rgb) to a transparent fill via opacity
          const fill = _asmFadeColor(fitColor, 0.16);
          datasets.push({
            type: 'line', label: flMsg('ui.aplt.ci_label', { p0: label }, "{{p0}} · 95% CI"), data: upper,
            borderColor: 'transparent', backgroundColor: fill,
            pointRadius: 0, fill: '+1', showLine: true, tension: 0,
            order: 101, _isTrend: true,
          });
          datasets.push({
            type: 'line', label: flMsg('ui.aplt.ci_lower', { p0: label }, "{{p0}} · 95% CI (lower)"), data: lower,
            borderColor: 'transparent', backgroundColor: 'transparent',
            pointRadius: 0, fill: false, showLine: true, tension: 0,
            order: 102, _isTrend: true,
          });
          // Razor-thin band guard: when the fit is near-exact the shaded area
          // collapses under the trend line (sub-pixel) and reads as "CI isn't
          // showing". Flag it on the fit summary so the user sees the band IS
          // there, just tiny — turning confusion into a signal about how tight
          // the fit is.
          const _yspan = (Math.max.apply(null, ys) - Math.min.apply(null, ys)) || 1;
          if ((2 * maxMargin) / _yspan < 0.015) {
            const _s = fitSummaries[fitSummaries.length - 1];
            if (_s) _s.ciNote = flMsg('ui.aplt.ci_tight', { p0: fmtN(maxMargin) }, "95% CI ±{{p0}} · too tight to shade");
          }
        }
      } else if (tType === 'quadratic') {
        const fit = _statPoly2(xs, ys);
        if (!fit) return;
        const N = 60;
        for (let i = 0; i <= N; i++) {
          const x = xMinAll + (xMaxAll - xMinAll) * (i / N);
          curve.push({ x, y: fit.a + fit.b * x + fit.c * x * x });
        }
        label = flMsg('ui.aplt.fit_r2_quad', { p0: g.name === 'fit' ? labelPrefix : g.name, p1: fit.r2.toFixed(3) }, "{{p0}} fit · R²={{p1}}");
        const fmtN = v => Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(3);
        fitSummaries.push({
          name: A.scatterCompareAll ? labelPrefix : g.name, color: fitColor,
          equation: flMsg('ui.aplt.eq_quad', { p0: fmtN(fit.c), p1: fit.b < 0 ? '−' : '+', p2: fmtN(Math.abs(fit.b)), p3: fit.a < 0 ? '−' : '+', p4: fmtN(Math.abs(fit.a)) }, "y = {{p0}}·x² {{p1}} {{p2}}·x {{p3}} {{p4}}"),
          r2: fit.r2,
        });
      } else {
        // LOESS smoother — non-parametric local linear regression.
        const loess = _statLOESS(xs, ys, 0.5);
        if (!loess) return;
        const N = 80;
        for (let i = 0; i <= N; i++) {
          const x = xMinAll + (xMaxAll - xMinAll) * (i / N);
          curve.push({ x, y: loess(x) });
        }
        // Compute pseudo-R² for LOESS via residual variance vs total variance.
        const my = _statMean(ys);
        let ssRes = 0, ssTot = 0;
        for (let i = 0; i < xs.length; i++) {
          const yPred = loess(xs[i]);
          ssRes += (ys[i] - yPred) * (ys[i] - yPred);
          ssTot += (ys[i] - my) * (ys[i] - my);
        }
        const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
        label = flMsg('ui.aplt.smoother_r2', { p0: g.name === 'fit' ? labelPrefix : g.name, p1: r2.toFixed(3) }, "{{p0}} smoother · R²={{p1}}");
        fitSummaries.push({ name: A.scatterCompareAll ? labelPrefix : g.name, color: fitColor, equation: flMsg('ui.aplt.loess_eq', null, "LOESS smoother (non-parametric)"), r2 });
      }
      datasets.push({
        type: 'line', label, data: curve,
        borderColor: fitColor, backgroundColor: 'transparent', borderWidth: 2,
        pointRadius: 0, fill: false, showLine: true, tension: 0,
        borderDash: tTypeDash(tType),
        order: 100, _isTrend: true,
      });
    });
    });  // end tTypes.forEach
  }

  // 95% data ellipse(s) — the covariance/eigenvector/95%-contour overlay. Drawn
  // as a dashed closed loop (outline only; a fill would bleed to the axis on a
  // Chart.js line). Per-series when a Color-by is active and the sub-option is
  // on, else a single ellipse over all points. Skipped on log axes, where a
  // linear-space covariance ellipse would misrepresent the spread.
  if (A.dataEllipse && !A.xLog && !A.yLog) {
    const singleColor = A.darkPlot ? flDk('#f1f5f9') : '#0f172a';
    const groups = (A.dataEllipsePerSeries && colorCol)
      ? seriesNames.map((name, i) => ({ color: seriesColor(name, i), pts: points.filter(p => p.series === name), label: flMsg('ui.aplt.ellipse_named', { p0: name }, "{{p0}} · 95% ellipse") }))
      : [{ color: singleColor, pts: points, label: flMsg('ui.aplt.ellipse', null, "95% ellipse") }];
    groups.forEach(g => {
      const ell = _asmDataEllipsePoints(g.pts, 5.991, 72);
      if (!ell) return;
      datasets.push({
        type: 'line', label: g.label, data: ell,
        borderColor: g.color, backgroundColor: 'transparent', borderWidth: 1.5,
        // Dash-DOT, distinct from every trendline (linear solid, quadratic [4,4],
        // LOESS [2,2]) so the ellipse never reads as a fitted curve.
        borderDash: [9, 4, 2, 4], pointRadius: 0, fill: false, showLine: true,
        tension: 0, order: 103, _isTrend: true,
      });
    });
  }

  const canvas = document.getElementById('asm-scatter-canvas');
  if (!canvas) return;
  // Fewer than two rows with both values: say so in the plot (52e), not only "too few points" under it.
  {
    const host = canvas.parentElement;
    let note = host && host.querySelector(':scope > .asm-plot-empty');
    if (points.length < 2 && host) {
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      if (!note) { note = document.createElement('div'); note.className = 'asm-plot-empty'; host.appendChild(note); }
      note.textContent = points.length ? flMsg('ui.aplt.empty_one_row', { p0: xCol.label, p1: yCol.label }, "Only 1 row has both {{p0}} and {{p1}}.") : flMsg('ui.aplt.empty_no_rows', { p0: xCol.label, p1: yCol.label }, "No rows have both {{p0}} and {{p1}}.");
    } else if (note) note.remove();
  }
  if (window._asmScatterChart) window._asmScatterChart.destroy();

  const dark = A.darkPlot;
  const gridC  = dark ? flDk('#334155') : '#e5e7eb';
  const tickC  = dark ? flDk('#cbd5e1') : '#64748b';
  const titleC = dark ? flDk('#e2e8f0') : '#0f172a';
  const xScale = { title: { display: true, text: xCol.label, font: { size: 12 }, color: titleC }, ticks: { color: tickC }, grid: { color: gridC, display: !A.hideGrid } };
  const yScale = { title: { display: true, text: yCol.label, font: { size: 12 }, color: titleC }, ticks: { color: tickC }, grid: { color: gridC, display: !A.hideGrid } };
  if (A.xLog) { xScale.type = 'logarithmic'; }
  if (A.yLog) { yScale.type = 'logarithmic'; }
  // A little room past the outermost points, so a point on the edge isn't
  // drawn half off the plot. Linear axes only (grace doesn't apply to log), and
  // only while the user hasn't set the range (min/max below override it).
  if (!A.xLog) xScale.grace = '5%';
  if (!A.yLog) yScale.grace = '5%';
  // Steady frame: the plot area must not jump when a control changes. Tick
  // labels change width with the scale (log ticks, a new range), which slid
  // the whole plot sideways, so the y axis reserves a fixed minimum width.
  yScale.afterFit = (sc) => { sc.width = Math.max(sc.width, 72); };
  const xMinN = parseFloat(A.xMin); if (Number.isFinite(xMinN)) xScale.min = xMinN;
  const xMaxN = parseFloat(A.xMax); if (Number.isFinite(xMaxN)) xScale.max = xMaxN;
  const yMinN = parseFloat(A.yMin); if (Number.isFinite(yMinN)) yScale.min = yMinN;
  const yMaxN = parseFloat(A.yMax); if (Number.isFinite(yMaxN)) yScale.max = yMaxN;

  window._asmScatterChart = new Chart(canvas, {
    type: 'scatter',
    data: { datasets },
    _asmFitSummaries: fitSummaries,
    plugins: [{
      // Faded, dashed extrapolation of the LINEAR fit out to the axis edges.
      // Drawn in a plugin (not as data) so the extension reaches the true axis
      // bounds without dragging auto-scaling out with it. Never the CI band
      // (its uncertainty balloons off-range) or quadratic/LOESS (they diverge).
      id: 'asmExtendFit',
      afterDatasetsDraw: (chart) => {
        if (!_linExtFits || !_linExtFits.fits.length) return;
        const xS = chart.scales.x, yS = chart.scales.y, area = chart.chartArea, ctx = chart.ctx;
        if (!xS || !yS) return;
        const axMin = xS.min, axMax = xS.max;
        ctx.save();
        ctx.beginPath();
        ctx.rect(area.left, area.top, area.right - area.left, area.bottom - area.top);
        ctx.clip();
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 2;
        ctx.globalAlpha = 0.4;   // faint → reads as "beyond the data", not the fit itself
        _linExtFits.fits.forEach(f => {
          ctx.strokeStyle = f.color;
          const yAt = x => f.intercept + f.slope * x;
          if (axMin < _linExtFits.xMin) {
            ctx.beginPath();
            ctx.moveTo(xS.getPixelForValue(axMin), yS.getPixelForValue(yAt(axMin)));
            ctx.lineTo(xS.getPixelForValue(_linExtFits.xMin), yS.getPixelForValue(yAt(_linExtFits.xMin)));
            ctx.stroke();
          }
          if (axMax > _linExtFits.xMax) {
            ctx.beginPath();
            ctx.moveTo(xS.getPixelForValue(_linExtFits.xMax), yS.getPixelForValue(yAt(_linExtFits.xMax)));
            ctx.lineTo(xS.getPixelForValue(axMax), yS.getPixelForValue(yAt(axMax)));
            ctx.stroke();
          }
        });
        ctx.restore();
      },
    }, {
      id: 'asmDataLabels',
      afterDatasetsDraw: (chart) => {
        const A2 = _asmAnalyze;
        if (!A2.showLabels && !A2.labelOutliers) return;
        const ctx = chart.ctx;
        const pts = [];
        chart.data.datasets.forEach(ds => {
          if (ds._isTrend || ds._isLink) return;
          ds.data.forEach(p => { if (p.rowId) pts.push(p); });
        });
        let toLabel = [];
        if (A2.showLabels) {
          toLabel = pts;
        } else if (A2.labelOutliers && pts.length >= 3) {
          const xs2 = pts.map(p => p.x), ys2 = pts.map(p => p.y);
          const fit = _statOLS(xs2, ys2);
          if (fit) {
            const res = pts.map(p => p.y - (fit.intercept + fit.slope * p.x));
            const sd = _statStd(res);
            if (sd > 0) {
              toLabel = pts.filter((p, i) => Math.abs(res[i]) > 2 * sd);
            }
          }
        }
        if (!toLabel.length) return;
        ctx.save();
        ctx.font = '500 10.5px sans-serif';
        ctx.textBaseline = 'middle';
        toLabel.forEach(p => {
          const x = chart.scales.x.getPixelForValue(p.x);
          const y = chart.scales.y.getPixelForValue(p.y);
          const label = String(p.label || '');
          const w = ctx.measureText(label).width;
          // Right of the point, unless that runs past the plot's right edge:
          // then left of it, so a point near the edge keeps a whole label. And
          // never above the top / below the bottom of the canvas.
          const area = chart.chartArea;
          const left = (x + 8 + w + 6 > area.right) && (x - 8 - w - 6 >= area.left - 4);
          const bx = left ? x - 8 - (w + 6) : x + 8;
          const yy = Math.min(Math.max(y, 8), chart.height - 8);
          // Small whitish background pill so labels stay readable over points
          ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.fillRect(bx, yy - 7, w + 6, 14);
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.18)';
          ctx.strokeRect(bx, yy - 7, w + 6, 14);
          ctx.fillStyle = '#0f172a';   // on the fixed white pill above, both themes
          ctx.fillText(label, bx + 3, yy);
        });
        ctx.restore();
      },
    }],
    options: {
      responsive: true, maintainAspectRatio: false,
      // No animation. The workbench redraws this scatter on every one of its
      // ~15 settings, so an entry animation replays constantly; it is also moot
      // now that animation is off app-wide (js/charts.js), which overrides a
      // chart-level `animation` object anyway. This used to carry a 150ms one
      // ONLY so its onComplete could flash the point we drilled from once the
      // pixels had settled. onComplete does still fire on an unanimated chart
      // (measured), but "after the animation" is a meaningless moment when
      // there is no animation, so the flash now runs from a frame after
      // construction instead (bottom of this function).
      scales: { x: xScale, y: yScale },
      plugins: {
        // Always shown (it names the series even alone): hiding it for
        // "trendline: None" moved the plot area up 21px on that one change.
        legend: { display: true,
                  position: 'top', labels: { boxWidth: 12, font: { size: 11 }, color: tickC, filter: (l) => !l.text.endsWith(flMsg('ui.aplt.trend_suffix', null, "· trend")) } },
        tooltip: {
          // Lean: bold name, one values line, the pooled-readings note only
          // when it applies. No "click" footer (the pointer cursor says it).
          // The shared HTML tip (one tooltip look, 12 Dec): Chart.js's own was a black box on the canvas.
          enabled: false, external: typeof _vizExternalTip === 'function' ? _vizExternalTip : undefined,
          callbacks: {
            title: items => (items[0] && items[0].raw && items[0].raw.label) || '',
            label: ctx => flMsg('ui.aplt.tip_xy', { p0: (+ctx.parsed.x).toLocaleString(), p1: (+ctx.parsed.y).toLocaleString() }, "X {{p0}} · Y {{p1}}"),
            // A point at the Formulas grain can pool several runs per axis — say
            // so, and where to see them (the n= badge in the matrix).
            afterLabel: ctx => {
              const rowId = ctx.raw && ctx.raw.rowId;
              if (!rowId || typeof _asmCellCount !== 'function' || !_asmState || !Array.isArray(_asmState.rows)) return '';
              const row = _asmState.rows.find(r => r._rowId === rowId);
              const cols = (_asmAnalyze.numericCols && _asmAnalyze.numericCols.length) ? _asmAnalyze.numericCols : (_asmState.visibleCols || []);
              const colOf = k => cols.find(c => c.key === k);
              const bits = [];
              [['x', _asmAnalyze.xKey], ['y', _asmAnalyze.yKey]].forEach(([ax, k]) => {
                const c = k && colOf(k); if (!row || !c || !String(k).startsWith('param:')) return;
                const n = _asmCellCount(row, c);
                if (n > 1) bits.push(flMsg('ui.aplt.readings_agg', { p0: ax, p1: (db.assembler.aggregation || {})[c.pivotedFromKey || k] || _asmDefaultAgg(c), p2: n }, "{{p0}}: {{p1}} of {{p2}} readings"));
              });
              return bits.length ? bits.join(' · ') : '';
            },
          },
        },
      },
      // Pointer cursor over a point (outside brush mode) signals it's openable.
      onHover: (e, els) => {
        if (!e || !e.native || _asmAnalyze.brushMode) return;
        const t = e.native.target; if (t) t.style.cursor = (els && els.length) ? 'pointer' : 'default';
      },
      onClick: (e, els) => {
        // Click a point (when NOT brushing) → open that record, like Design
        // Space. Brush mode keeps click for the drag-select (handled by the
        // brush handlers), so we bail here to avoid double-acting.
        // The click opens a menu (the record + the readings behind each axis)
        // rather than navigating, same as every other analysis chart.
        if (_asmAnalyze.brushMode || !els || !els.length) return;
        const ch = window._asmScatterChart;
        if (!ch) return;
        const ds = ch.data.datasets[els[0].datasetIndex];
        if (!ds || ds._isTrend || ds._isLink) return;
        const pt = ds.data[els[0].index];
        // Shift-click adds the point to the selection (or takes it out); a plain click opens it.
        if (pt && pt.rowId && e.native && e.native.shiftKey) { _asmSelToggle(pt.rowId); return; }
        if (pt && pt.rowId) _asmScatterPointMenu(e, pt.rowId);
      },
    },
  });

  // Drag-to-zoom (Stability's box zoom). A zoom here IS the axis range: the
  // window is written into x/yMin/Max and the chart rebuilt from them, so the
  // range boxes and sliders under the chart show it and ↺ undoes it. Reset
  // (double-click, Esc, Ctrl/⌘-wheel back out) returns both axes to auto.
  // Off in Brush selection mode, where a drag selects points instead.
  if (!A.brushMode && typeof flChartBoxZoom === 'function') {
    flChartBoxZoom(window._asmScatterChart, { axes: 'xy', onChange: _asmScatterZoomChanged });
  }

  // Container-resize observer. Chart.js's `responsive: true` listens for
  // WINDOW resize but not for the container shrinking due to flex layout
  // redistribution (e.g. when the stats panel below it populates with
  // more rows). Without this observer the canvas keeps its initial
  // height and overflows visually into the stats panel — the x-axis
  // tick labels and axis title literally render on top of the
  // Statistics table. Caught when scatter chart looked overlapped
  // against the stats below in DOE Matrix → Scatter+Regression.
  const wrap = canvas.parentElement;
  if (wrap && typeof ResizeObserver !== 'undefined') {
    // Tear down any previous observer attached to this wrap. New chart =
    // new observer, otherwise leftover observers stack up across mode
    // switches and fire chart.resize for destroyed charts.
    if (wrap._asmRO) { try { wrap._asmRO.disconnect(); } catch (_) {} }
    const ro = new ResizeObserver(() => {
      const ch = window._asmScatterChart;
      if (!ch) return;
      try { ch.resize(); } catch (_) {}
    });
    ro.observe(wrap);
    wrap._asmRO = ro;
  }

  // Click handler for annotation placement. We listen on the canvas
  // directly (and stop early when not placing) because Chart.js's own
  // event handling can swallow click bubbling in some scenarios.
  canvas.onclick = (e) => {
    if (!_asmAnalyze._annotPlacing) return;
    _asmHandleChartClickForAnnotation(e, 'scatter');
  };

  // Right-click handler on canvas for per-point color picker
  canvas.oncontextmenu = (e) => {
    e.preventDefault();
    const chart = window._asmScatterChart;
    if (!chart) return;
    const els = chart.getElementsAtEventForMode(e, 'nearest', { intersect: true }, true);
    const el = els[0];
    const ds = el ? chart.data.datasets[el.datasetIndex] : null;
    const pt = ds && !ds._isTrend && !ds._isLink ? ds.data[el.index] : null;
    // Two or more selected: a right-click on one of them, or on empty plot, acts on the selection.
    if (_asmSelMenuFor(pt && pt.rowId)) { _asmOpenSelMenu(e.clientX, e.clientY); return; }
    if (!pt?.rowId) return;
    _asmOpenRowColorMenu(e.clientX, e.clientY, pt.rowId);
  };

  _asmAttachBrushHandlers(canvas, points, xCol, yCol);
  _asmSelChipSync(canvas);
  _asmRenderStatsPanel(points, xCol, yCol, colorCol, seriesNames, seriesColor);
  _asmRenderScatterAnnotations();
  _asmRenderEquationOverlay(fitSummaries);
  // Ring the point we drilled from, now that the chart exists. This used to ride
  // the entry animation's onComplete (see the `animation` note above); with no
  // animation the geometry is final at construction, so one frame later is the
  // same moment, stated explicitly. Still a no-op unless a return set
  // _scatterFlashRowId, and still one-shot.
  requestAnimationFrame(() => { try { _asmScatterMaybeFlash(); } catch (_) {} });
}

// Open the record behind a scatter point, mirroring Design Space's click-through.
// Rows carry _rowId = their entity id; the grain says which detail view. Back
// re-opens the plot (via _reopenOnReturn) and flashes the point we came from.
const _ASM_ROW_ROUTES = { formulation: 'formulation-detail', lineageRoot: 'formulation-detail', batch: 'batch-detail', sample: 'sample-detail', test: 'test-detail' };
function _asmScatterGrain() {
  return (typeof asmInit === 'function' ? asmInit().rowGrain : (_asmAnalyze && _asmAnalyze.rowGrain)) || 'formulation';
}
function _asmScatterOpenRow(rowId) {
  if (!rowId) return;
  const route = _ASM_ROW_ROUTES[_asmScatterGrain()];
  if (!route) return;   // e.g. pasted-data grain — nothing to open
  _asmScatterPrepLeave(rowId);
  if (typeof navigate !== 'function') return;
  // A formula opened from an ANALYSIS surface lands on Composition, not
  // Overview: you came here from a plot of its results, so the recipe is the
  // next thing you want (settled 2026-09-15, "landing should depend where the
  // action is from"). The Designer's optimum and Design Space's champion
  // already did this; the scatter drill was passing a bare id and inheriting
  // whatever tab was sticky, so it landed on Overview (Jun, 2026-09-20). The
  // DOE matrix grid itself has no formula link, so this drill IS how you open a
  // formula from there. Other grains keep the plain id — batch / sample / report
  // pages have no equivalent origin rule.
  const id = _asmRowEntityId(rowId);   // an earlier recipe's row opens its formula, on Versions
  navigate(route, route === 'formulation-detail' ? { id, tab: id === rowId ? 'composition' : 'versions' } : id);
}
// Leaving the plot for a record or a report: Back re-opens it and flashes the point.
function _asmScatterPrepLeave(rowId) {
  _asmAnalyze._reopenOnReturn = true;
  _asmAnalyze._scatterFlashRowId = rowId;
  if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze();
}
// Point menu: open the record, or any reading behind the X / Y value.
const _ASM_ROW_NOUNS = { formulation: flMsg('ui.aplt.noun_formulation', null, "formula"), lineageRoot: flMsg('ui.aplt.noun_lineage', null, "formula"), batch: flMsg('ui.aplt.noun_batch', null, "batch"), sample: flMsg('ui.aplt.noun_sample', null, "sample"), test: flMsg('ui.aplt.noun_report', null, "report") };
// `axes` (optional) names the columns to list readings for: the 3D surface and the contour pass X, Y and Z.
function _asmScatterPointMenu(evt, rowId, axes) {
  if (typeof flReadingsMenu !== 'function') { _asmScatterOpenRow(rowId); return; }
  const row = (_asmState.rows || []).find(r => r._rowId === rowId);
  const grain = _asmScatterGrain();
  const q = (v) => JSON.stringify(v).replace(/"/g, "'");
  const cols = (_asmAnalyze.numericCols && _asmAnalyze.numericCols.length) ? _asmAnalyze.numericCols : (_asmState.visibleCols || []);
  const readings = [];
  (axes || [['X', _asmAnalyze.xKey], ['Y', _asmAnalyze.yKey]]).forEach(([ax, k]) => {
    const c = k && cols.find(cc => cc.key === k);
    const got = c && typeof _asmReadingsFor === 'function' ? _asmReadingsFor(row, c) : null;
    if (!got || !got.readings.length) return;
    const g = flMsg('ui.aplt.readings_group', { p0: ax, p1: got.param, p2: got.readings.length > 1 ? flMsg('ui.aplt.readings_of', { p0: got.agg, p1: got.readings.length }, "({{p0}} of {{p1}})") : '' }, "{{p0}} · {{p1}}{{p2}}");
    got.readings.forEach(r => readings.push(Object.assign({}, r, { group: g })));
  });
  const actions = _ASM_ROW_ROUTES[grain] ? [{ label: flMsg('ui.aplt.open_noun', { p0: _ASM_ROW_NOUNS[grain] || flMsg('ui.aplt.noun_record', null, "record") }, "Open {{p0}}"), sub: esc(_asmRowName(row)), onclick: `_asmScatterOpenRow(${q(rowId)})`, title: flMsg('ui.aplt.open_record', null, "Open this record") }] : [];
  if (!actions.length && !readings.length) return;
  flReadingsMenu(evt, readings, { title: esc(_asmRowName(row)), actions, beforeOpen: `_asmScatterPrepLeave(${q(rowId)});` });
}

// After the scatter (re)draws, if we just returned from drilling into a point,
// pulse a ring on it. Chart.js owns the pixel geometry, so we read the point's
// settled position from its dataset meta and drop the shared flash ring over the
// chart wrapper. Consumed once so later redraws don't re-trigger it.
function _asmScatterMaybeFlash() {
  const A = _asmAnalyze;
  const rowId = A && A._scatterFlashRowId;
  if (!rowId) return;
  const chart = window._asmScatterChart;
  if (!chart) return;
  A._scatterFlashRowId = null;            // one-shot: this is the settled post-return draw
  let px = null, py = null;
  chart.data.datasets.forEach((ds, di) => {
    if (ds._isTrend || ds._isLink) return;
    ds.data.forEach((pt, i) => {
      if (px == null && pt && pt.rowId === rowId) {
        const m = chart.getDatasetMeta(di).data[i];
        if (m) { px = m.x; py = m.y; }
      }
    });
  });
  if (px == null) return;                 // point not on the current plot — no-op
  _asmPlotFlashAt(chart.canvas, px, py);
}
// The 3D surface and the contour are hand-drawn canvases: their dots live in a pick list of screen positions
// (A._3dPick / A._contourPick). A click on a dot opens the same menu as a scatter point, and Back flashes it.
function _asmPickPointMenu(e, p, cols) {
  if (!p || !p.rowId || _asmAnalyze._annotPlacing) return;
  if (typeof _asm3DHideTip === 'function') _asm3DHideTip();
  cols = cols || {};
  _asmScatterPointMenu(e, p.rowId, [['X', cols.xCol && cols.xCol.key], ['Y', cols.yCol && cols.yCol.key], ['Z', cols.zCol && cols.zCol.key]]);
}
function _asmPickMaybeFlash(canvas, list) {
  const A = _asmAnalyze;
  const rowId = A && A._scatterFlashRowId;
  if (!rowId || !canvas) return;
  A._scatterFlashRowId = null;            // one-shot, as on the scatter
  const all = list || [];
  for (let i = all.length - 1; i >= 0; i--) {   // front-most first
    if (all[i].rowId === rowId) {
      // These canvases redraw as the reopened overlay settles its size (the dot moved 75px under a ring placed
      // on the first draw), so the ring is remembered and follows its dot on every later draw while it lives.
      A._pickFlash = { rowId, ring: _asmPlotFlashAt(canvas, all[i].sx, all[i].sy) };
      return;
    }
  }
}
function _asmPickFlashSync(canvas, list) {
  const f = _asmAnalyze && _asmAnalyze._pickFlash;
  if (!f) return;
  if (!f.ring || !f.ring.isConnected) { _asmAnalyze._pickFlash = null; return; }
  const all = list || [];
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i].rowId === f.rowId) { const at = _asmPlotFlashPos(canvas, all[i].sx, all[i].sy); if (at) { f.ring.style.left = at.left; f.ring.style.top = at.top; } return; }
  }
}
function _asmPlotFlashPos(canvas, px, py) {
  const wrap = canvas && canvas.closest('.asm-chart-wrap');
  if (!wrap) return null;
  // meta.x/y are relative to the CANVAS, but the ring is absolutely positioned
  // inside the wrap — and the wrap pads the canvas inward (8px + 1px border). An
  // absolute `left` is measured from the wrap's padding box, so offset by the
  // canvas's position within that box (rect delta minus the border) or the ring
  // lands up-left of the point.
  const wRect = wrap.getBoundingClientRect(), cRect = canvas.getBoundingClientRect();
  const ws = getComputedStyle(wrap);
  const offX = (cRect.left - wRect.left) - (parseFloat(ws.borderLeftWidth) || 0);
  const offY = (cRect.top  - wRect.top)  - (parseFloat(ws.borderTopWidth)  || 0);
  return { wrap, left: (offX + px) + 'px', top: (offY + py) + 'px' };
}
function _asmPlotFlashAt(canvas, px, py) {
  const at = _asmPlotFlashPos(canvas, px, py);
  if (!at) return null;
  const ring = document.createElement('div');
  ring.className = 'asm-plot-flash';
  ring.style.left = at.left;
  ring.style.top  = at.top;
  at.wrap.appendChild(ring);
  setTimeout(() => { try { ring.remove(); } catch (_) {} }, 1700);
  return ring;
}

// Where the equation box opens until it is dragged: the corner of the plot with the fewest points under it, top left first
// (dogfood 25 Dec: it sat on the hardest bar's point).
function _asmPlaceEquation(wrap) {
  const ch = window._asmScatterChart, a = ch && ch.chartArea, cv = ch && ch.canvas;
  if (!a || !cv || !wrap.offsetWidth || !wrap.parentElement) return;
  const c = cv.getBoundingClientRect(), p = wrap.parentElement.getBoundingClientRect(), ox = c.left - p.left, oy = c.top - p.top;
  const w = wrap.offsetWidth, h = wrap.offsetHeight, pad = 8, dots = [];
  ch.data.datasets.forEach((d, i) => { if (!d._isTrend && !d._isLink) (ch.getDatasetMeta(i).data || []).forEach(e => { if (Number.isFinite(e.x) && Number.isFinite(e.y)) dots.push([e.x + ox, e.y + oy]); }); });
  const L = a.left + ox + pad, R = a.right + ox - w - pad, T = a.top + oy + pad, B = a.bottom + oy - h - pad;
  const best = [[L, T], [R, T], [L, B], [R, B]].map(([x, y]) => ({ x, y, n: dots.filter(d => d[0] > x - pad && d[0] < x + w + pad && d[1] > y - pad && d[1] < y + h + pad).length }))
    .reduce((m, q) => (q.n < m.n ? q : m));
  wrap.style.left = Math.max(0, best.x) + 'px'; wrap.style.top = Math.max(0, best.y) + 'px';
}
// HTML-based draggable equation pill rendered over the chart. Replaces
// the older canvas-drawn version so it can be styled with proper
// padding and dragged to any position by the user. Captured by
// html2canvas during Save image / Print PDF because it's regular DOM.
function _asmRenderEquationOverlay(summaries) {
  const wrap = document.getElementById('asm-eq-overlay');
  if (!wrap) return;
  if (!summaries || !summaries.length) {
    wrap.innerHTML = '';
    wrap.style.display = 'none';
    return;
  }
  wrap.style.display = '';
  // Use last user position if set, else default top-left inside chart area.
  const pos = _asmAnalyze._eqPos || { x: 18, y: 18 };
  wrap.style.left = pos.x + 'px';
  wrap.style.top  = pos.y + 'px';
  const minimized = !!_asmAnalyze._eqMinimized;
  wrap.classList.toggle('asm-eq-minimized', minimized);
  if (minimized) {
    // Collapsed form: tiny "ƒx" badge. Click the same button to expand.
    wrap.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-plots.html.template.052765edfe", { defaultValue: "<button type=\"button\" class=\"asm-eq-toggle asm-eq-toggle-mini\" onmousedown=\"event.stopPropagation()\" onclick=\"event.stopPropagation();_asmToggleEqMinimize()\" data-tip=\"{{p0}}\">ƒx</button>", p0: flMsg('ui.aplt.eq_show_tip', null, "Show fit equation(s)") }) : (`
      <button type="button" class="asm-eq-toggle asm-eq-toggle-mini" onmousedown="event.stopPropagation()" onclick="event.stopPropagation();_asmToggleEqMinimize()" data-tip="${flMsg('ui.aplt.eq_show_tip', null, "Show fit equation(s)")}">ƒx</button>
    `));
  } else {
    wrap.innerHTML = `
      <div class="asm-eq-body">
        ${summaries.map(s => `
          <div class="asm-eq-line">
            <span class="asm-eq-dot" style="background:${s.color}"></span>
            <span class="asm-eq-text">${esc(s.equation)} &nbsp; R²=${s.r2.toFixed(3)}${s.ciNote ? ` <span style="opacity:.55;font-size:.9em;font-style:italic">· ${esc(s.ciNote)}</span>` : ''}</span>
          </div>
        `).join('')}
      </div>
      <button type="button" class="asm-eq-toggle" onmousedown="event.stopPropagation()" onclick="event.stopPropagation();_asmToggleEqMinimize()" data-tip="${flMsg('ui.pane.minimize_aria', null, "Minimize")}">–</button>
    `;
  }
  // Attach drag handlers once per element.
  if (!_asmAnalyze._eqPos) _asmPlaceEquation(wrap);
  if (!wrap._asmDragBound) {
    wrap._asmDragBound = true;
    let dragging = false, ox = 0, oy = 0;
    wrap.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      const r = wrap.getBoundingClientRect();
      ox = e.clientX - r.left;
      oy = e.clientY - r.top;
      wrap.classList.add('asm-eq-dragging');
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const parent = wrap.parentElement;
      if (!parent) return;
      const pr = parent.getBoundingClientRect();
      const x = Math.max(0, Math.min(pr.width  - wrap.offsetWidth,  e.clientX - pr.left - ox));
      const y = Math.max(0, Math.min(pr.height - wrap.offsetHeight, e.clientY - pr.top  - oy));
      wrap.style.left = x + 'px';
      wrap.style.top  = y + 'px';
      _asmAnalyze._eqPos = { x, y };
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      wrap.classList.remove('asm-eq-dragging');
    });
  }
}

// Position scatter annotations over the canvas at their data-space (x, y)
// coordinates. Each annotation is an absolutely-positioned div in the
// chart-wrap so html2canvas captures it during save/print.
function _asmRenderScatterAnnotations() {
  const layer = document.getElementById('asm-annot-layer');
  const chart = window._asmScatterChart;
  if (!layer || !chart) return;
  const notes = _asmAnnotationsForView('scatter');
  if (!notes.length) { layer.innerHTML = ''; return; }
  layer.innerHTML = notes.map(a => {
    const x = chart.scales.x.getPixelForValue(a.x);
    const y = chart.scales.y.getPixelForValue(a.y);
    return `<div class="asm-annot${a.bg ? ' asm-annot-bg' : ' asm-annot-transparent'}" data-id="${a.id}" style="left:${x}px;top:${y}px" data-tip="${flMsg('ui.viz.annot_move_tip', null, "Drag to move · double-click to edit")}${flMsg('ui.aplt.annot_del', null, " · use Delete in the editor to remove")}">${a.html}</div>`;
  }).join('');
  layer.querySelectorAll('.asm-annot').forEach(_asmFitAnnotation);
  _asmAttachAnnotationDrag(layer, 'scatter');
}
function _asmEditAnnotation(id) {
  const a = _asmAnalyze.annotations.find(x => x.id === id);
  if (a) _asmOpenAnnotationEditor({ ...a });
}

// Make annotations draggable. Layer is delegate; identifies which annot
// via data-id and updates its data position on drag end.
function _asmAttachAnnotationDrag(layer, viewName) {
  if (layer._asmAnnotDragBound) return;
  layer._asmAnnotDragBound = true;
  let dragging = null, ox = 0, oy = 0;
  layer.addEventListener('mousedown', (e) => {
    const el = e.target.closest('.asm-annot');
    if (!el) return;
    if (e.button !== 0) return;
    dragging = el;
    const r = el.getBoundingClientRect();
    ox = e.clientX - r.left;
    oy = e.clientY - r.top;
    el.classList.add('asm-annot-dragging');
    e.preventDefault();
    e.stopPropagation();
  });
  layer.addEventListener('dblclick', (e) => {
    const el = e.target.closest('.asm-annot');
    if (!el) return;
    const id = el.dataset.id;
    if (id) _asmEditAnnotation(id);
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const parent = dragging.parentElement;   // the layer
    if (!parent) return;
    const pr = parent.getBoundingClientRect();
    const px = Math.max(0, Math.min(pr.width  - dragging.offsetWidth,  e.clientX - pr.left - ox));
    const py = Math.max(0, Math.min(pr.height - dragging.offsetHeight, e.clientY - pr.top  - oy));
    // Translate using transform — fast, and only applied during drag.
    dragging.style.left = (px + dragging.offsetWidth  / 2) + 'px';
    dragging.style.top  = (py + dragging.offsetHeight / 2) + 'px';
  });
  window.addEventListener('mouseup', (e) => {
    if (!dragging) return;
    const el = dragging;
    const id = el.dataset.id;
    el.classList.remove('asm-annot-dragging');
    dragging = null;
    // Persist the new position: convert pixels back to data coords for scatter.
    const a = _asmAnalyze.annotations.find(x => x.id === id);
    if (a) {
      const parent = el.parentElement;
      const pr = parent.getBoundingClientRect();
      const cx = parseFloat(el.style.left);
      const cy = parseFloat(el.style.top);
      if (viewName === 'scatter') {
        const chart = window._asmScatterChart;
        if (chart) {
          a.x = chart.scales.x.getValueForPixel(cx);
          a.y = chart.scales.y.getValueForPixel(cy);
          a.mode = 'data';
        }
      } else {
        a.x = cx; a.y = cy; a.mode = 'pixel';
      }
      // Persist the new annotation position so a reload doesn't snap
      // it back to where it was placed.
      _asmPersistAnalyzeState();
    }
  });
}

function _asmScatterZoomChanged(chart) {
  const z = chart && chart.$flZoom;
  if (!z) return;
  const A = _asmAnalyze;
  if (z.on && z.win) {
    ['x', 'y'].forEach(a => {
      const w = z.win[a];
      if (!w) return;
      if (w.min != null && isFinite(w.min)) A[a + 'Min'] = String(Number(w.min.toPrecision(6)));
      if (w.max != null && isFinite(w.max)) A[a + 'Max'] = String(Number(w.max.toPrecision(6)));
    });
    A._zoomed = true;    // Esc undoes this before it closes Analyze
  } else {
    A.xMin = ''; A.xMax = ''; A.yMin = ''; A.yMax = '';
    A._zoomed = false;
  }
  // Rebuild after the zoom helper's own handler has finished with this chart.
  setTimeout(() => _asmRenderAnalyze(), 0);
}

// ---- Brush selection on the scatter canvas ------------------------

function _asmToggleBrushMode() {
  _asmAnalyze.brushMode = !_asmAnalyze.brushMode;
  // Don't redraw the full canvas — just toggle the cursor + sidebar
  _asmRenderAnalyze();
}
function _asmClearBrushSelection() {
  _asmAnalyze.brushSelectionIds = new Set();
  _asmDrawScatter();
  _asmRenderAnalyze();
}

function _asmAttachBrushHandlers(canvas, points, xCol, yCol) {
  const wrap = canvas.closest('.asm-chart-wrap');
  if (!wrap) return;
  // Create or reuse the brush rectangle overlay
  let overlay = wrap.querySelector('.asm-brush-rect');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'asm-brush-rect';
    overlay.style.display = 'none';
    wrap.appendChild(overlay);
  }
  // Update cursor to communicate mode
  canvas.style.cursor = _asmAnalyze.brushMode ? 'crosshair' : '';

  // Clear previous listeners by cloning would be invasive; instead use a
  // single delegated mousedown that bails out if brush mode is off.
  canvas._asmBrushBound = canvas._asmBrushBound || (function bind() {
    let dragging = false, sx = 0, sy = 0;
    canvas.addEventListener('mousedown', (e) => {
      if (!_asmAnalyze.brushMode || e.button !== 0) return;
      const rect = canvas.getBoundingClientRect();
      sx = e.clientX - rect.left;
      sy = e.clientY - rect.top;
      dragging = true;
      overlay.style.left = sx + 'px';
      overlay.style.top = sy + 'px';
      overlay.style.width = '0px';
      overlay.style.height = '0px';
      overlay.style.display = 'block';
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const rect = canvas.getBoundingClientRect();
      const cx = Math.max(0, Math.min(rect.width,  e.clientX - rect.left));
      const cy = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      overlay.style.left = Math.min(sx, cx) + 'px';
      overlay.style.top  = Math.min(sy, cy) + 'px';
      overlay.style.width  = Math.abs(cx - sx) + 'px';
      overlay.style.height = Math.abs(cy - sy) + 'px';
    });
    window.addEventListener('mouseup', (e) => {
      if (!dragging) return;
      dragging = false;
      overlay.style.display = 'none';
      const chart = window._asmScatterChart;
      if (!chart) return;
      const rect = canvas.getBoundingClientRect();
      const cx = Math.max(0, Math.min(rect.width,  e.clientX - rect.left));
      const cy = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const x1 = Math.min(sx, cx), x2 = Math.max(sx, cx);
      const y1 = Math.min(sy, cy), y2 = Math.max(sy, cy);
      // Tiny drags = click, treat as clear. With Shift: the point under it joins or leaves the selection.
      if (x2 - x1 < 4 && y2 - y1 < 4) {
        if (e.shiftKey) {
          // Nearest drawn point within 9px of the release (the mouseup is on window, so Chart.js' own
          // event lookup, which reads offsets from the event target, is not used here).
          let hitId = null, bestD = 81;
          chart.data.datasets.forEach((ds, di) => {
            if (ds._isTrend || ds._isLink) return;
            chart.getDatasetMeta(di).data.forEach((m, i) => {
              const dx = m.x - cx, dy = m.y - cy, d = dx * dx + dy * dy;
              if (d <= bestD && ds.data[i] && ds.data[i].rowId) { bestD = d; hitId = ds.data[i].rowId; }
            });
          });
          if (hitId) { _asmSelToggle(hitId); return; }
        } else _asmAnalyze.brushSelectionIds = new Set();
      } else {
        const xS = chart.scales.x, yS = chart.scales.y;
        const xMin = xS.getValueForPixel(x1), xMax = xS.getValueForPixel(x2);
        // Y axis is inverted in screen coords
        const yMin = yS.getValueForPixel(y2), yMax = yS.getValueForPixel(y1);
        const sel = new Set(e.shiftKey ? (_asmAnalyze.brushSelectionIds || []) : []);   // Shift-drag adds to the selection
        chart.data.datasets.forEach(ds => {
          if (ds._isTrend || ds._isLink) return;
          ds.data.forEach(pt => {
            if (pt.x >= xMin && pt.x <= xMax && pt.y >= yMin && pt.y <= yMax) {
              if (pt.rowId) sel.add(pt.rowId);
            }
          });
        });
        _asmAnalyze.brushSelectionIds = sel;
      }
      _asmDrawScatter();   // re-render with highlights
      _asmRenderAnalyze(); // refresh sidebar (clear-selection button visibility)
    });
    return true;
  })();
}

// ---- Selecting several points (Scatter and Contour, 14e) -----------
// One selection (A.brushSelectionIds) for both plots: a Brush drag or Shift-click on the Scatter, Shift-click
// on the Contour. A right-click on it, or the "N selected" chip on the plot, offers the compare hand-offs and
// one color for all. Leaving closes Analyze through the doe-matrix leave hook, so Back reopens the plot with
// the selection still on it.
function _asmSelIds() {
  const sel = _asmAnalyze.brushSelectionIds;
  if (!sel || !sel.size) return [];
  return (_asmState.rows || []).map(r => r._rowId).filter(id => sel.has(id));
}
// The plot is redrawn now, not on the next frame: a second Shift-click can land before that frame (and a
// hidden pane holds frames back), and it must find the points where the selection just put them.
function _asmSelRedraw() {
  _asmRenderAnalyze();
  try { if (_asmAnalyze.view === 'scatter') _asmDrawScatter(); else if (_asmAnalyze.view === 'contour' && typeof _asmRenderContour === 'function') _asmRenderContour(); } catch (_) {}
}
function _asmSelToggle(rowId) {
  if (!rowId) return;
  const s = new Set(_asmAnalyze.brushSelectionIds || []);
  if (s.has(rowId)) s.delete(rowId); else s.add(rowId);
  _asmAnalyze.brushSelectionIds = s;
  _asmSelRedraw();
}
// Does a right-click on this point (or on empty plot: no rowId) belong to the selection?
function _asmSelMenuFor(rowId) {
  const ids = _asmSelIds();
  return ids.length >= 2 && (!rowId || ids.includes(rowId));
}
const _ASM_SEL_TC_MODE = { formulation: 'formulations', lineageRoot: 'formulations', batch: 'batches', sample: 'samples', test: 'tests' };
function _asmSelFormulaIds(ids) {
  const grain = _asmScatterGrain();
  const byId = (list, id) => (list || []).find(x => x && x.id === id);
  return [...new Set((ids || []).map(id => {
    if (grain === 'formulation' || grain === 'lineageRoot') return id;
    if (grain === 'batch') return (byId(db.batches, id) || {}).formulationId;
    const smp = grain === 'sample' ? byId(db.samples, id) : byId(db.samples, (byId(db.testResults, id) || {}).sampleId);
    return grain === 'test' && (byId(db.testResults, id) || {}).formulationId
      || (smp && (smp.formulationId || (byId(db.batches, smp.batchId) || {}).formulationId));
  }).filter(Boolean))];
}
function _asmSelCompareFormulas() {
  if (typeof openFormulaCompareWith === 'function') openFormulaCompareWith(_asmSelFormulaIds(_asmSelIds()));
}
function _asmSelCompareResults() {
  const mode = _ASM_SEL_TC_MODE[_asmScatterGrain()];
  if (mode && typeof openTestCompareWith === 'function') openTestCompareWith(mode, _asmSelIds());
}
function _asmSelSetColor(color) {
  const asm = asmInit();
  asm.rowColors ||= {};
  _asmSelIds().forEach(id => { if (color) asm.rowColors[id] = color; else delete asm.rowColors[id]; });
  saveDB();
  _asmSelRedraw();
}
function _asmSelClear() {
  _asmAnalyze.brushSelectionIds = new Set();
  _asmSelRedraw();
}
function _asmOpenSelMenu(x, y, trigger) {
  const n = _asmSelIds().length;
  if (n < 2) return;
  const item = (o) => (typeof flMenuItemHtml === 'function') ? flMenuItemHtml(o) : '';
  const cmp = _ASM_SEL_TC_MODE[_asmScatterGrain()]
    ? item({ onclick: '_asmSelCompareFormulas()', label: flMsg('ui.aplt.compare_formulas', null, "Compare formulas"), sub: flMsg('ui.aplt.compare_formulas_sub', null, "Recipes side by side") })
      + item({ onclick: '_asmSelCompareResults()', label: flMsg('ui.aplt.compare_results', null, "Compare results"), sub: flMsg('ui.aplt.compare_results_sub', null, "Side by side in Compare Results") })
    : '';
  _asmPlotMenuOpen(x, y, trigger, flMsg('ui.aplt.n_selected', { p0: n }, "{{p0}} selected"),
    cmp + _asmPlotMenuColorsHtml('_asmSelSetColor', '', !!cmp)
    + item({ onclick: '_asmSelSetColor()', label: flMsg('ui.aplt.reset_series_color', null, "Reset to series color") })
    + item({ sep: true, onclick: '_asmSelClear()', label: flMsg('ui.tc.clear_selection', null, "Clear selection") }));
}
// The plots' point menus in the app's standard menu (.fl-menu through flMenuOpen: same look, Esc and outside
// click close it, it stays on screen). Anchored at the pointer, or under `trigger` (the "N selected" chip).
function _asmPlotMenuOpen(x, y, trigger, titleHtml, bodyHtml) {
  if (typeof flMenuOpen !== 'function') return;
  if (typeof flMenuClose === 'function') flMenuClose();
  const old = document.getElementById('asm-plot-menu'); if (old) old.remove();
  let el = trigger && trigger.getBoundingClientRect ? trigger : null;
  if (!el) {
    el = document.getElementById('asm-plot-menu-anchor');
    if (!el) {
      el = document.createElement('div');
      el.id = 'asm-plot-menu-anchor';
      el.style.cssText = 'position:fixed;width:1px;height:1px;pointer-events:none;opacity:0';
      document.body.appendChild(el);
    }
    el.style.left = (x || 0) + 'px';
    el.style.top = (y || 0) + 'px';
  }
  const menu = document.createElement('div');
  menu.id = 'asm-plot-menu';
  menu.className = 'fl-menu';
  menu.setAttribute('data-align', 'left');
  menu.setAttribute('style', 'display:none;min-width:220px;max-width:300px;padding:0');
  menu.innerHTML = `<div style="display:flex;align-items:flex-start;gap:8px;padding:8px 8px 6px 12px;font-size:11px;color:var(--text-muted);border-bottom:1px solid var(--border)">
      <span style="flex:1;min-width:0;padding-top:2px"><strong style="color:var(--text)">${titleHtml}</strong></span>
      <button type="button" onclick="flMenuClose()" title="${flMsg('ui.common.close', null, "Close")}" aria-label="${flMsg('ui.pane.close', null, "Close")}" style="flex-shrink:0;width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--border);border-radius:10px;background:var(--dk-surface, #fff);color:var(--dk-muted, #64748b);cursor:pointer;font-size:13px;line-height:1">✕</button>
    </div>${bodyHtml}`;
  document.body.appendChild(menu);
  if (typeof flHideChartTooltips === 'function') flHideChartTooltips();
  if (typeof _asm3DHideTip === 'function') _asm3DHideTip();
  flMenuOpen('asm-plot-menu', el);
}
// The "Color" group: the heading the readings menu uses for its groups, then the swatch grid.
function _asmPlotMenuColorsHtml(fn, argPrefix, sep) {
  const palette = [..._ASM_PALETTE, '#0f172a','#94a3b8','#fbbf24','#22c55e','#f43f5e'];
  return `<div style="padding:6px 12px 2px;font-size:10.5px;font-weight:600;letter-spacing:.02em;color:var(--text-muted);text-transform:uppercase${sep ? ';border-top:1px solid var(--border);margin-top:2px' : ''}">${flMsg('ui.ap.color', null, "Color")}</div>
    <div class="asm-color-swatches" style="padding:4px 12px 6px;margin:0">
      ${palette.map(c => `<button type="button" class="asm-color-swatch" style="background:${c}" aria-label="${c}" onclick="${fn}(${argPrefix}'${c}')"></button>`).join('')}
    </div>`;
}
// The "N selected" chip in the plot's bottom-left corner (clear of the equation pill and the legend): the
// visible way into the same menu.
function _asmSelChipSync(canvas) {
  const wrap = canvas && canvas.closest('.asm-chart-wrap');
  if (!wrap) return;
  let chip = wrap.querySelector('.asm-sel-chip');
  const n = _asmSelIds().length;
  if (n < 2) { if (chip) chip.remove(); return; }
  if (!chip) {
    chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'asm-sel-chip';
    chip.setAttribute('data-html2canvas-ignore', 'true');
    chip.onclick = (e) => { e.stopPropagation(); _asmOpenSelMenu(0, 0, chip); };
    wrap.appendChild(chip);
  }
  chip.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-plots.text.assigned.5c488dc5d3", { defaultValue: "{{p0}} selected", p0: n }) : (`${n} selected`));
}

function _asmBuildPointDataset(pts, color, shape, label, showInLegend, sizeScale) {
  const sel = _asmAnalyze.brushSelectionIds;
  const hasSel = sel && sel.size > 0;
  const dim = (c) => _asmFadeColor(c, 0.18);
  const radius = pts.map(p => {
    const base = sizeScale ? sizeScale(p.sizeVal) : 5;
    if (hasSel && sel.has(p.rowId)) return base + 2;  // emphasize selected
    return base;
  });
  return {
    type: 'scatter', label, data: pts,
    backgroundColor: pts.map(p => {
      const base = p.override || color;
      if (!hasSel) return base;
      return sel.has(p.rowId) ? base : dim(base);
    }),
    borderColor: pts.map(p => {
      const base = p.override || color;
      if (!hasSel) return base;
      return sel.has(p.rowId) ? ((typeof flInk === 'function') ? flInk('#0f172a') : '#0f172a') : dim(base);   // light edge on dark plots
    }),
    borderWidth: pts.map(p => (hasSel && sel.has(p.rowId)) ? 1.5 : 0.6),
    pointStyle: shape,
    pointRadius: radius,
    pointHoverRadius: 8,
    showLine: false,
    _showInLegend: showInLegend,
  };
}

function _asmRenderStatsPanel(points, xCol, yCol, colorCol, seriesNames, seriesColor) {
  const A = _asmAnalyze;
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const xQ = _statQuartiles(xs), yQ = _statQuartiles(ys);
  const fmt = v => Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(3)) : '—';
  // If the user has a brush selection, compute the subset stats too.
  const sel = A.brushSelectionIds;
  const hasSel = sel && sel.size > 0;
  const selPoints = hasSel ? points.filter(p => sel.has(p.rowId)) : [];
  const sxs = selPoints.map(p => p.x), sys = selPoints.map(p => p.y);

  const summaryRow = (label, axisLabel, vals, q) => `
    <div class="asm-stat-line">
      <strong>${label}</strong> <span style="color:var(--dk-muted, #64748b)">${esc(axisLabel)}</span>
      <span class="asm-stat-chip">n = ${vals.length}</span>
      <span class="asm-stat-chip">${flMsg('ui.aplt.stat_mean', { p0: fmt(_statMean(vals)) }, "mean = {{p0}}")}</span>
      <span class="asm-stat-chip">${flMsg('ui.aplt.stat_median', { p0: fmt(_statMedian(vals)) }, "median = {{p0}}")}</span>
      <span class="asm-stat-chip">${flMsg('ui.aplt.stat_std', { p0: fmt(_statStd(vals)) }, "std = {{p0}}")}</span>
      <span class="asm-stat-chip">${flMsg('ui.aplt.stat_min', { p0: fmt(Math.min(...vals)) }, "min = {{p0}}")}</span>
      <span class="asm-stat-chip">${flMsg('ui.aplt.stat_max', { p0: fmt(Math.max(...vals)) }, "max = {{p0}}")}</span>
      <span class="asm-stat-chip">${flMsg('ui.aplt.stat_q1', { p0: fmt(q.q1) }, "Q1 = {{p0}}")}</span>
      <span class="asm-stat-chip">${flMsg('ui.aplt.stat_q3', { p0: fmt(q.q3) }, "Q3 = {{p0}}")}</span>
    </div>`;

  let regressionHtml = '';
  const statsTypes = A.scatterCompareAll
    ? ['linear', 'quadratic', 'loess']
    : (A.trendline !== 'none' ? [A.trendline] : []);
  if (statsTypes.length) {
    const groups = (A.trendlinePerSeries && colorCol && !A.scatterCompareAll)
      ? seriesNames.map((n, i) => ({ name: n, color: seriesColor(n, i), pts: points.filter(p => p.series === n) }))
      : [{ name: flMsg('ui.aplt.all_points', null, "All points"), color: flInk('#0f172a'), pts: points }];
    regressionHtml = '<div class="asm-stat-line" style="border-top:1px solid var(--border);padding-top:8px;margin-top:6px"><strong>' + flMsg('ui.aplt.regression', null, "Regression") + '</strong></div>';
    statsTypes.forEach(tType => {
    const typeColor = ({ linear: '#dc2626', quadratic: '#16a34a', loess: '#2563eb' }[tType]);
    const typeLabel = tType === 'linear' ? flMsg('ui.aplt.type_linear', null, "Linear") : tType === 'quadratic' ? flMsg('ui.aplt.type_quadratic', null, "Quadratic") : flMsg('ui.aplt.type_loess', null, "LOESS");
    groups.forEach(g => {
      const useColor = A.scatterCompareAll ? typeColor : g.color;
      const namePrefix = A.scatterCompareAll ? typeLabel : g.name;
      const xs = g.pts.map(p => p.x), ys = g.pts.map(p => p.y);
      if (tType === 'linear') {
        const fit = _statOLS(xs, ys);
        if (!fit) { regressionHtml += `<div class="asm-stat-line"><span style="color:var(--dk-faint, #94a3b8)">${esc(namePrefix)}${flMsg('ui.aplt.few_linear', null, ": too few points")}</span></div>`; return; }
        const stars = _sigStars(fit.pSlope);
        const pTxt  = Number.isFinite(fit.pSlope) ? (fit.pSlope < 0.001 ? 'p < 0.001' : 'p = ' + fit.pSlope.toFixed(3)) : '';
        regressionHtml += `<div class="asm-stat-line">
          <span class="asm-series-dot" style="background:${useColor}"></span>
          <strong>${esc(namePrefix)}</strong>
          <span class="asm-stat-chip">y = ${fmt(fit.slope)}·x ${fit.intercept < 0 ? '−' : '+'} ${fmt(Math.abs(fit.intercept))}</span>
          <span class="asm-stat-chip">R² = ${fit.r2.toFixed(3)}</span>
          <span class="asm-stat-chip">RMSE = ${fmt(fit.rmse)}</span>
          <span class="asm-stat-chip">n = ${fit.n}</span>
          <span class="asm-stat-chip">${pTxt} ${stars}</span>
        </div>`;
      } else if (tType === 'quadratic') {
        const fit = _statPoly2(xs, ys);
        if (!fit) { regressionHtml += `<div class="asm-stat-line"><span style="color:var(--dk-faint, #94a3b8)">${esc(namePrefix)}${flMsg('ui.aplt.few_quad', null, ": too few points")}</span></div>`; return; }
        regressionHtml += `<div class="asm-stat-line">
          <span class="asm-series-dot" style="background:${useColor}"></span>
          <strong>${esc(namePrefix)}</strong>
          <span class="asm-stat-chip">y = ${fmt(fit.c)}·x² ${fit.b < 0 ? '−' : '+'} ${fmt(Math.abs(fit.b))}·x ${fit.a < 0 ? '−' : '+'} ${fmt(Math.abs(fit.a))}</span>
          <span class="asm-stat-chip">R² = ${fit.r2.toFixed(3)}</span>
          <span class="asm-stat-chip">n = ${fit.n}</span>
        </div>`;
      } else {
        // LOESS — compute pseudo-R²
        const loess = _statLOESS(xs, ys, 0.5);
        if (!loess) { regressionHtml += `<div class="asm-stat-line"><span style="color:var(--dk-faint, #94a3b8)">${esc(namePrefix)}${flMsg('ui.aplt.few_loess', null, ": too few points")}</span></div>`; return; }
        const my = _statMean(ys);
        let ssRes = 0, ssTot = 0;
        for (let i = 0; i < xs.length; i++) {
          const yp = loess(xs[i]);
          ssRes += (ys[i] - yp) * (ys[i] - yp);
          ssTot += (ys[i] - my) * (ys[i] - my);
        }
        const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
        regressionHtml += `<div class="asm-stat-line">
          <span class="asm-series-dot" style="background:${useColor}"></span>
          <strong>${esc(namePrefix)}</strong>
          <span class="asm-stat-chip">${flMsg('ui.aplt.loess_smoother', null, "LOESS smoother")}</span>
          <span class="asm-stat-chip">R² = ${r2.toFixed(3)}</span>
          <span class="asm-stat-chip">n = ${xs.length}</span>
        </div>`;
      }
    });
    });  // end statsTypes.forEach
  }

  // Pearson + Spearman for the displayed X/Y pair
  const pearson  = _statPearson(xs, ys);
  const spearman = _statSpearman(xs, ys);
  const corrHtml = `<div class="asm-stat-line" style="border-top:1px solid var(--border);padding-top:8px;margin-top:6px">
      <strong>${flMsg('ui.aplt.corr_xy', null, "Correlation (X ↔ Y)")}</strong>
      ${pearson  ? `<span class="asm-stat-chip">${flMsg('ui.aplt.pearson_corr', { p0: pearson.r.toFixed(3), p1: _sigStars(pearson.p), p2: pearson.p<0.001?'< 0.001':'= '+pearson.p.toFixed(3) }, "Pearson  r = {{p0}} {{p1}} (p {{p2}})")}</span>` : ''}
      ${spearman ? `<span class="asm-stat-chip">${flMsg('ui.aplt.spearman_corr', { p0: spearman.r.toFixed(3), p1: _sigStars(spearman.p), p2: spearman.p<0.001?'< 0.001':'= '+spearman.p.toFixed(3) }, "Spearman ρ = {{p0}} {{p1}} (p {{p2}})")}</span>` : ''}
    </div>`;

  // Subset stats for the brush selection — recompute regression & corr.
  let selectionHtml = '';
  if (hasSel && selPoints.length >= 2) {
    const sxQ = _statQuartiles(sxs), syQ = _statQuartiles(sys);
    const sFit = _statOLS(sxs, sys);
    const sPea = _statPearson(sxs, sys);
    selectionHtml = `
      <div class="asm-stat-line" style="border-top:1px solid var(--border);padding-top:8px;margin-top:6px;background:var(--dk-amber-bg, #fffbeb);border-radius:4px;padding-left:8px"><strong>${flMsg('ui.aplt.selection_pts', { p0: selPoints.length }, "▭ Selection ({{p0}} pts)")}</strong></div>
      ${summaryRow('X', xCol.label, sxs, sxQ)}
      ${summaryRow('Y', yCol.label, sys, syQ)}
      ${sPea ? `<div class="asm-stat-line"><span class="asm-stat-chip">${flMsg('ui.aplt.sel_pearson', { p0: sPea.r.toFixed(3), p1: _sigStars(sPea.p), p2: sPea.p<0.001?'< 0.001':'= '+sPea.p.toFixed(3) }, "Pearson r = {{p0}} {{p1}} (p {{p2}})")}</span></div>` : ''}
      ${sFit ? `<div class="asm-stat-line"><span class="asm-stat-chip">${flMsg('ui.aplt.sel_eq', { p0: fmt(sFit.slope), p1: sFit.intercept<0?'−':'+', p2: fmt(Math.abs(sFit.intercept)) }, "y = {{p0}}·x {{p1}} {{p2}}")}</span><span class="asm-stat-chip">R² = ${sFit.r2.toFixed(3)}</span><span class="asm-stat-chip">n = ${sFit.n}</span></div>` : ''}
    `;
  } else if (hasSel) {
    selectionHtml = `<div class="asm-stat-line" style="color:var(--dk-amber-fg, #92400e);border-top:1px solid var(--border);padding-top:8px;margin-top:6px">${flMsg('ui.aplt.sel_few', { p0: selPoints.length }, "▭ Selection: only {{p0}} point — drag a wider rectangle to get useful subset stats.")}</div>`;
  }

  const panel = document.getElementById('asm-stats-panel');
  if (!panel) return;
  _asmSetStatsHtml(panel, `
    <div class="asm-stats-title">${flMsg('ui.proj.panel_stats', null, "Statistics")}</div>
    ${summaryRow('X', xCol.label, xs, xQ)}
    ${summaryRow('Y', yCol.label, ys, yQ)}
    ${corrHtml}
    ${regressionHtml}
    ${selectionHtml}
  `);
}

// Per-point color picker (right-click on a point)
function _asmOpenRowColorMenu(x, y, rowId) {
  const row = (_asmState.rows || []).find(r => r._rowId === rowId);
  const arg = JSON.stringify(String(rowId)).replace(/"/g, "'");
  _asmPlotMenuOpen(x, y, null, esc(row ? _asmRowName(row) : flMsg('ui.aplt.point', null, "Point")),
    _asmPlotMenuColorsHtml('_asmSetRowColor', arg + ',', false)
    + ((typeof flMenuItemHtml === 'function') ? flMenuItemHtml({ onclick: `_asmSetRowColor(${arg}, null)`, label: flMsg('ui.aplt.reset_series_color_row', null, "Reset to series color") }) : ''));
}
function _asmSetRowColor(rowId, color) {
  const asm = asmInit();
  asm.rowColors ||= {};
  if (color) asm.rowColors[rowId] = color;
  else delete asm.rowColors[rowId];
  saveDB();
  _asmDrawScatter();
  _asmRenderAnalyze();
}

// ---- Heatmap drawing ----------------------------------------------

// Composition (ingredient) columns carry the mixture "closure" constraint —
// a formula's components sum to a constant, which injects spurious NEGATIVE
// correlations between components regardless of any real relationship.
function _asmHasCompCols(cols) { return (cols || []).some(c => c && /^(ing:|comp:)/.test(c.key || '')); }

// A column's values for the correlations. A calculated one that only moves by rounding is constant (round 14: an index
// held at 100 read 99.99 in some runs and ranked as the second driver, since Spearman sees only the order).
// An ingredient weighed the same in every run was held: its % only moves because the total does (dogfood 25 Dec: shea,
// castor, and water, the same grams in all six soaps, ranked as drivers of hardness at 0.94).
function _asmHeldByWeight(c, vs) {
  const id = String(c.key || '').startsWith('ing:') ? c.key.slice(4) : '', rows = _asmState.rows || [];
  if (!id || rows.length < 3) return false;
  const ok = vs.filter(Number.isFinite), hi = Math.max(...ok);
  if (ok.length < rows.length || hi - Math.min(...ok) > 0.05 * Math.abs(hi)) return false;
  const amt = rows.map(r => {
    const l = (((r._formulas || [])[0] || {}).composition || []).filter(x => x && x.ingredientId === id);
    return l.length === 1 && l[0].unit && !/%/.test(l[0].unit) ? [parseFloat(l[0].amount), l[0].unit] : null;
  });
  return amt.every(a => a && a[1] === amt[0][1] && Math.abs(a[0] - amt[0][0]) <= 1e-4 * Math.abs(amt[0][0]));
}
// The balance of a mixture (the water a DOE tops every run up with) moves only because the others do, so its
// correlation with any result is the others' mirror, not a finding of its own. It led the ranked list at
// −0.964 with nothing saying so (dogfood 25 Dec). True when this column is that row in most runs.
function _asmIsBalanceCol(c) {
  const key = String((c && c.key) || '');
  if (!key.startsWith('ing:')) return false;
  const id = key.slice(4), rows = (_asmState && _asmState.rows) || [];
  let seen = 0, bal = 0;
  rows.forEach(r => {
    const comp = (((r._formulas || [])[0] || {}).composition) || [];
    const row = comp.find(x => x && x.ingredientId === id);
    if (!row) return;
    seen++;
    if (String(row.role || '') === 'Balance (q.s.)') bal++;
  });
  return seen > 0 && bal / seen > 0.5;
}
function _asmCorrValues(c) {
  const vs = _asmState.rows.map(r => parseFloat(asmCellVal(r, c)));
  if (_asmHeldByWeight(c, vs)) return vs.map(() => vs[0]);
  if (!String(c.key || '').startsWith('theo:')) return vs;
  const ok = vs.filter(Number.isFinite), lo = Math.min(...ok), hi = Math.max(...ok);
  return ok.length && hi > lo && hi - lo <= 5e-4 * Math.max(Math.abs(lo), Math.abs(hi)) ? vs.map(v => Number.isFinite(v) ? lo : v) : vs;
}
// Closure only holds when every formula's ingredients add to the same total. Dogfood 11 Dec: a 2x2 epoxy DOE ran
// 80-97% (no filler), so its resin/hardener pairs were never forced negative, yet the warning showed.
function _asmClosureHolds(A) {
  const comp = ((A && A.numericCols) || []).filter(c => c && /^(ing:|comp:)/.test(c.key || ''));
  const rows = (typeof _asmState !== 'undefined' && _asmState && _asmState.rows) || [];
  if (!comp.length || rows.length < 2 || typeof asmCellVal !== 'function') return true;
  const tot = rows.map(r => comp.reduce((n, c) => { const v = parseFloat(asmCellVal(r, c)); return n + (isFinite(v) ? v : 0); }, 0));
  return Math.max(...tot) - Math.min(...tot) <= 1;
}

// Effective correlation method. The default 'auto' picks Spearman when the
// matrix involves composition columns — formulation relationships are often
// monotonic/non-linear and datasets are small + outlier-prone, which suits rank
// correlation — and Pearson otherwise. An explicit user pick always wins.
function _asmEffectiveCorr(A, hasComp) {
  if (A && (A.corrType === 'pearson' || A.corrType === 'spearman')) return A.corrType;
  return hasComp ? 'spearman' : 'pearson';
}

// The Correlation method toggle (side panel). Reflects the resolved method and
// shows a subtle "· auto" tag when it's being auto-picked (not user-pinned).
function _asmCorrToggleHtml(A) {
  const hasComp = _asmHasCompCols(A && A.numericCols);
  const method  = _asmEffectiveCorr(A, hasComp);
  const auto    = !(A && (A.corrType === 'pearson' || A.corrType === 'spearman'));
  const autoTag = auto
    ? ` <span style="font-weight:400;color:var(--dk-faint, #94a3b8);font-size:10.5px" data-tip="${flMsg('ui.aplt.corr_auto_tip', null, "Auto-picks Spearman for compositions, Pearson otherwise. Click a method to pin it.")}">${flMsg('ui.aplt.auto_tag', null, "· auto")}</span>`
    : '';
  return `<div class="asm-side-title">${flMsg('ui.aplt.correlation', null, "Correlation")}${autoTag}</div>
        <div class="asm-toggle-group">
          <button class="asm-toggle${method === 'pearson' ? ' on' : ''}" onclick="asmAnalyzeSet('corrType','pearson')">${flMsg('ui.aplt.pearson', null, "Pearson")}</button>
          <button class="asm-toggle${method === 'spearman' ? ' on' : ''}" onclick="asmAnalyzeSet('corrType','spearman')">${flMsg('ui.aplt.spearman', null, "Spearman")}</button>
        </div>`;
}

// Plain-text summary of the CURRENTLY-VISIBLE analysis result, for the AI's
// current-screen context — so the assistant interprets THIS plot (its fit,
// R², stationary point, top correlations) instead of giving a generic
// how-to-read-a-chart tutorial. Recomputed on demand from the live state using
// the same stat primitives the plots do; each view is guarded independently.
function _asmAnalysisAiSummary() {
  try {
    const A = _asmAnalyze;
    if (!A || !A.open || typeof _asmState === 'undefined' || !_asmState || !Array.isArray(_asmState.rows)) return '';
    const cols = A.numericCols || [];
    const col = k => cols.find(c => c.key === k);
    const lbl = k => (col(k) || {}).label || k;
    const fmt = v => !Number.isFinite(v) ? '?' : (Math.abs(v) >= 100 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(3) : Number(v.toPrecision(3)).toString());
    const triple = (kx, ky, kz) => {
      const cx = col(kx), cy = col(ky), cz = col(kz); const xs = [], ys = [], zs = [];
      if (cx && cy && cz) _asmState.rows.forEach(r => {
        const x = parseFloat(asmCellVal(r, cx)), y = parseFloat(asmCellVal(r, cy)), z = parseFloat(asmCellVal(r, cz));
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) { xs.push(x); ys.push(y); zs.push(z); }
      });
      return { xs, ys, zs };
    };
    const pair = (kx, ky) => {
      const cx = col(kx), cy = col(ky); const xs = [], ys = [];
      if (cx && cy) _asmState.rows.forEach(r => {
        const x = parseFloat(asmCellVal(r, cx)), y = parseFloat(asmCellVal(r, cy));
        if (Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y); }
      });
      return { xs, ys };
    };

    if (A.view === 'scatter') {
      const { xs, ys } = pair(A.xKey, A.yKey);
      if (xs.length < 3) return '';
      const fit = typeof _statOLS === 'function' ? _statOLS(xs, ys) : null;
      const pea = typeof _statPearson === 'function' ? _statPearson(xs, ys) : null;
      const spe = typeof _statSpearman === 'function' ? _statSpearman(xs, ys) : null;
      let s = flMsg('ui.aplt.ai_fitted', { p0: lbl(A.yKey), p1: lbl(A.xKey), p2: xs.length }, "Fitted result on screen — {{p0}} (Y) vs {{p1}} (X), n={{p2}}. ");
      if (fit) s += flMsg('ui.aplt.ai_linear', { p0: fmt(fit.slope), p1: fit.intercept < 0 ? '−' : '+', p2: fmt(Math.abs(fit.intercept)), p3: fit.r2.toFixed(3) }, "Linear fit: y = {{p0}}·x {{p1}} {{p2}}, R²={{p3}}. ");
      if (pea) s += flMsg('ui.aplt.ai_pearson', { p0: pea.r.toFixed(3), p1: spe ? flMsg('ui.aplt.ai_spearman', { p0: spe.r.toFixed(3) }, ", Spearman ρ={{p0}}") : '' }, "Pearson r={{p0}}{{p1}}.");
      return s;
    }

    if (A.view === '3d' || A.view === 'contour') {
      const isContour = A.view === 'contour';
      const kx = isContour ? A.contourXKey : A.xKey, ky = isContour ? A.contourYKey : A.yKey, kz = isContour ? A.contourZKey : A.zKey;
      const { xs, ys, zs } = triple(kx, ky, kz);
      if (xs.length < 6) return xs.length ? flMsg('ui.aplt.ai_few3d', { p0: isContour ? flMsg('ui.aplt.contour_map', null, "Contour map") : flMsg('ui.aplt.surface_3d', null, "3D surface"), p1: lbl(kz), p2: lbl(kx), p3: lbl(ky), p4: xs.length }, "{{p0}} on screen: {{p1}} (Z) over {{p2}} (X) × {{p3}} (Y), n={{p4}} — too few points for a fit.") : '';
      const mode = (!isContour && A.surfaceMode === 'plane') ? 'plane' : 'rsm';
      const fit = mode === 'plane' && typeof _statBilinear === 'function' ? _statBilinear(xs, ys, zs)
        : typeof _statRSM === 'function' ? _statRSM(xs, ys, zs) : null;
      let s = flMsg('ui.aplt.ai_3d', { p0: isContour ? flMsg('ui.aplt.contour_map2', null, "Contour map") : flMsg('ui.aplt.response_3d', null, "3D response surface"), p1: lbl(kz), p2: lbl(kx), p3: lbl(ky), p4: xs.length }, "{{p0}} on screen — {{p1}} (Z) over {{p2}} (X) and {{p3}} (Y), n={{p4}}. ");
      if (fit) {
        s += flMsg('ui.aplt.ai_fit_r2', { p0: mode === 'plane' ? flMsg('ui.aplt.plane', null, "Plane") : flMsg('ui.aplt.quad_rsm', null, "Quadratic RSM"), p1: fit.r2.toFixed(3) }, "{{p0}} fit R²={{p1}}. ");
        const c = fit.coeffs;
        if (c) s += flMsg('ui.aplt.ai_3d_eq', { p0: fmt(c.intercept), p1: c.x < 0 ? '−' : '+', p2: fmt(Math.abs(c.x)), p3: c.y < 0 ? '−' : '+', p4: fmt(Math.abs(c.y)), p5: c.xy != null ? flMsg('ui.aplt.ai_3d_eq_tail', { p0: c.xy < 0 ? '−' : '+', p1: fmt(Math.abs(c.xy)), p2: c.x2 < 0 ? '−' : '+', p3: fmt(Math.abs(c.x2)), p4: c.y2 < 0 ? '−' : '+', p5: fmt(Math.abs(c.y2)) }, " {{p0}} {{p1}}·XY {{p2}} {{p3}}·X² {{p4}} {{p5}}·Y²") : '' }, "z = {{p0}} {{p1}} {{p2}}·X {{p3}} {{p4}}·Y{{p5}}. ");
        if (fit.stationary) {
          const st = fit.stationary, xr = [Math.min(...xs), Math.max(...xs)], yr = [Math.min(...ys), Math.max(...ys)];
          const outside = st.x < xr[0] || st.x > xr[1] || st.y < yr[0] || st.y > yr[1];
          s += flMsg('ui.aplt.ai_stationary', { p0: st.kind, p1: fmt(st.x), p2: fmt(st.y), p3: fmt(st.z), p4: outside ? flMsg('ui.aplt.ai_outside', { p0: fmt(xr[0]), p1: fmt(xr[1]), p2: fmt(yr[0]), p3: fmt(yr[1]) }, " — OUTSIDE the tested range (X {{p0}}..{{p1}}, Y {{p2}}..{{p3}}), so there is no interior optimum; within the data the response is monotonic in the two factors") : '' }, "Stationary point: a {{p0}} at X={{p1}}, Y={{p2}} (predicted Z={{p3}}){{p4}}.");
        } else s += flMsg('ui.aplt.ai_no_stationary', null, "No interior stationary point (essentially planar).");
      }
      // On the Contour tab, the ▲max / ▼min markers come from the FULL sliced
      // model at the current held-fixed inputs (not the 2D-RSM above), so report
      // those actual on-screen values — that is what the user is looking at.
      if (!isContour && A.surfaceMode === 'slice' && typeof _asmSliceFit === 'function') {
        const sf = _asmSliceFit(kx, ky, kz);
        if (sf) s += flMsg('ui.aplt.ai_slice', { p0: sf.modelType, p1: sf.r2.toFixed(3), p2: sf.fixed.length ? flMsg('ui.aplt.ai_held_fixed', { p0: sf.fixed.map(f => `${f.label}=${fmt(f.value)}`).join(', ') }, ", with {{p0}} held fixed") : '' }, " The surface DRAWN is the Contour model slice ({{p0}}, all inputs, R²={{p1}}){{p2}}; the fit above is a 2-factor reference.");
      }
      if (isContour && A._contourExtremes) {
        const ex = A._contourExtremes;
        s += flMsg('ui.aplt.ai_extremes', { p0: ex.zLabel, p1: fmt(ex.max.z), p2: fmt(ex.max.x), p3: fmt(ex.max.y), p4: fmt(ex.min.z), p5: fmt(ex.min.x), p6: fmt(ex.min.y) }, " In this slice, the fitted {{p0}} peaks at {{p1}} (X={{p2}}, Y={{p3}}) and bottoms at {{p4}} (X={{p5}}, Y={{p6}})");
        s += ex.fixed && ex.fixed.length ? flMsg('ui.aplt.ai_held_fixed_end', { p0: ex.fixed.map(f => `${f.label}=${fmt(f.value)}`).join(', ') }, ", with {{p0}} held fixed.") : '.';
        if (ex.beyond && ex.measured) s += flMsg('ui.aplt.ai_extrap', { p0: ex.zLabel, p1: fmt(ex.measured[0]), p2: fmt(ex.measured[1]) }, " The measured {{p0}} only spans {{p1}} to {{p2}}, so the fitted extremes past that are extrapolation into corners with no runs, not predictions to trust.");
      }
      return s;
    }

    if (A.view === 'heatmap') {
      const ins = cols.filter(_asmColIsInput), outs = cols.filter(_asmColIsOutput);
      if (!ins.length || !outs.length) return '';
      const hasComp = typeof _asmHasCompCols === 'function' && (_asmHasCompCols(ins) || _asmHasCompCols(outs));
      const method = A.corrType === 'spearman' ? 'spearman' : A.corrType === 'pearson' ? 'pearson' : (hasComp ? 'spearman' : 'pearson');
      const fn = method === 'spearman' ? _statSpearman : _statPearson;
      const pairs = [];
      ins.forEach(ic => outs.forEach(oc => {
        const { xs, ys } = pair(ic.key, oc.key);
        if (xs.length >= 3) { const r = fn(xs, ys); if (r && Number.isFinite(r.r)) pairs.push({ a: ic.label, b: oc.label, r: r.r }); }
      }));
      pairs.sort((p, q) => Math.abs(q.r) - Math.abs(p.r));
      if (!pairs.length) return '';
      const top = pairs.slice(0, 6).map(p => `${p.a}→${p.b} ${p.r >= 0 ? '+' : ''}${p.r.toFixed(2)}`).join('; ');
      return flMsg('ui.aplt.ai_heatmap', { p0: method, p1: ins.length, p2: outs.length, p3: top }, "Correlation heatmap on screen ({{p0}}, {{p1}} inputs × {{p2}} outputs). Strongest input→output correlations: {{p3}}.");
    }

    if (A.view === 'designspace') {
      // The live map: scope, axes (chosen / auto / roles / PCA), colouring and
      // the same Insights numbers the sidebar card shows.
      if (typeof _asmDsAiSummary === 'function') return _asmDsAiSummary();
      return flMsg('ui.aplt.ai_designspace', null, "Design Space map on screen. The shaded envelope is where you have formulated; the white space inside it is untested ingredient combinations.");
    }

    return '';
  } catch (_) { return ''; }
}

function _asmDrawHeatmap() {
  const A = _asmAnalyze;
  const allCols = A.numericCols;
  if (allCols.length < 2) {
    document.getElementById('asm-heatmap-wrap').innerHTML = '<p style="color:var(--dk-faint, #94a3b8);padding:24px">' + flMsg('ui.aplt.need2cols', null, "Need at least 2 numeric columns visible.") + '</p>';
    return;
  }
  // Classify visible numeric columns into inputs (composition + computed)
  // and outputs (test parameters). The default "io" mode renders a
  // rectangular inputs (X) × outputs (Y) matrix — no redundancy.
  // Classify by explicit DOE role when present (pasted-data columns carry
  // c.role = input/output); otherwise fall back to the key-prefix heuristic
  // used for the app's own grains (composition = input, test params = output).
  const inputCols  = allCols.filter(typeof _asmColIsInput === 'function' ? _asmColIsInput : (c => c.key.startsWith('ing:') || c.key.startsWith('comp:')));
  // Cost / kg counts as a response (like a test parameter) so it isn't
  // dropped from the inputs×outputs layout — surfaces cost drivers and,
  // in "All" mode, cost-vs-performance tradeoffs.
  const outputCols = allCols.filter(typeof _asmColIsOutput === 'function' ? _asmColIsOutput : (c => c.key.startsWith('param:') || c.key === 'cost:perkg'));
  const hasIO = inputCols.length > 0 && outputCols.length > 0;
  let rowCols, colCols, layoutTag;
  if (A.heatmapMode === 'all' || !hasIO) {
    rowCols = allCols; colCols = allCols; layoutTag = 'all';
  } else if (A.heatmapMode === 'oi') {
    rowCols = inputCols; colCols = outputCols; layoutTag = 'oi';
  } else {
    rowCols = outputCols; colCols = inputCols; layoutTag = 'io';
  }
  // Apply free-text label filter (matches input OR output side).
  if (A.hmFilter) {
    const f = A.hmFilter.toLowerCase();
    const rowMatches = rowCols.filter(c => c.label.toLowerCase().includes(f));
    const colMatches = colCols.filter(c => c.label.toLowerCase().includes(f));
    // Apply only the axes that had a match. If a row matches, keep all
    // columns (its full row of correlations). Same in reverse. This lets
    // searching "salt" focus on salt-containing variables on either side.
    if (rowMatches.length > 0) rowCols = rowMatches;
    if (colMatches.length > 0) colCols = colMatches;
    if (rowMatches.length === 0 && colMatches.length === 0) {
      document.getElementById('asm-heatmap-wrap').innerHTML =
        `<p style="color:var(--dk-faint, #94a3b8);padding:24px;text-align:center">${flMsg('ui.aplt.no_match', { p0: esc(A.hmFilter) }, "No variables match \"<strong>{{p0}}</strong>\".")} <a style="color:var(--primary);cursor:pointer" onclick="_asmHmSetFilter('')">${flMsg('ui.aplt.clear_filter', null, "Clear filter")}</a>.</p>`;
      return;
    }
  }
  // Resolve the correlation method (auto → Spearman for composition matrices).
  // Stashed on A so Copy-TSV / Save-image filename reuse the effective method.
  const hasComp = _asmHasCompCols(rowCols) || _asmHasCompCols(colCols);
  const method = _asmEffectiveCorr(A, hasComp);
  A._corrResolved = method;
  // Apply hierarchical-clustering reorder if enabled. In 'all' (symmetric)
  // mode we use the same permutation on rows and columns so the diagonal
  // stays a diagonal; in IO modes each side gets its own ordering.
  if (A.hmCluster) {
    const fn = method === 'spearman' ? _statSpearman : _statPearson;
    if (layoutTag === 'all') {
      const ord = _asmClusterOrder(allCols, fn);
      rowCols = ord.map(i => allCols[i]);
      colCols = rowCols;
    } else {
      const rOrd = _asmClusterOrder(rowCols, fn);
      const cOrd = _asmClusterOrder(colCols, fn);
      rowCols = rOrd.map(i => rowCols[i]);
      colCols = cOrd.map(i => colCols[i]);
    }
  }
  let Nr = rowCols.length, Nc = colCols.length;
  // Build values arrays once per side.
  const rowValues = rowCols.map(_asmCorrValues);
  const colValues = colCols.map(_asmCorrValues);
  // Compute the correlation matrix (rectangular)
  let cells = [];
  for (let i = 0; i < Nr; i++) {
    const row = [];
    for (let j = 0; j < Nc; j++) {
      // Self-correlation only happens when rowCols[i] is the same column as
      // colCols[j] (e.g. in 'all' mode along the diagonal).
      const same = rowCols[i].key === colCols[j].key;
      if (same) { row.push({ r: 1, p: 0, n: rowValues[i].filter(Number.isFinite).length, diag: true }); continue; }
      const xs = [], ys = [];
      for (let k = 0; k < rowValues[i].length; k++) {
        const a = rowValues[i][k], b = colValues[j][k];
        if (Number.isFinite(a) && Number.isFinite(b)) { xs.push(a); ys.push(b); }
      }
      const fn = method === 'spearman' ? _statSpearman : _statPearson;
      const res = fn(xs, ys);
      row.push(res ? { r: res.r, p: res.p, n: res.n } : { r: NaN, p: NaN, n: xs.length });
    }
    cells.push(row);
  }
  // A variable with no correlation at all (no pair has enough shared rows) is a row or column of "—" only: over a mixed
  // library that was most of the grid (52e). Drop those, say how many in the subtitle; the symmetric layout drops the
  // same variables on both sides. Nothing drawable at all: keep the grid as it was, "no overlapping pairs" says why.
  let hmHidden = 0;
  {
    const ok = (c) => c && !c.diag && Number.isFinite(c.r);
    let rKeep = cells.map(row => row.some(ok));
    let cKeep = colCols.map((_, j) => cells.some(row => ok(row[j])));
    if (layoutTag === 'all') { cKeep = rKeep.slice(); }
    if (rKeep.some(Boolean) && cKeep.some(Boolean) && (rKeep.includes(false) || cKeep.includes(false))) {
      const ri = rKeep.map((k, i) => k ? i : -1).filter(i => i >= 0), ci = cKeep.map((k, j) => k ? j : -1).filter(j => j >= 0);
      const hiddenKeys = new Set([...rowCols.filter((_, i) => !rKeep[i]), ...colCols.filter((_, j) => !cKeep[j])].map(c => c.key));
      hmHidden = hiddenKeys.size;
      rowCols = ri.map(i => rowCols[i]); colCols = ci.map(j => colCols[j]);
      cells = ri.map(i => ci.map(j => cells[i][j]));
      Nr = rowCols.length; Nc = colCols.length;
    }
  }
  // Render as a grid: rows + columns of <button>s.
  // In default mode we use red ↔ blue. In color-blind mode we use the
  // PuOr-style orange ↔ purple ramp which works for the two most common
  // forms of red-green color blindness.
  const cb = _asmAnalyze.colorBlindMode;
  // Dark: the same ends, through slate instead of white (flDarkDiverge); numbers white.
  const dark = typeof flIsDarkTheme === 'function' && flIsDarkTheme() && typeof flDarkDiverge === 'function';
  const colorFor = r => {
    if (!Number.isFinite(r)) return dark ? flDk('#18212f') : '#f8fafc';
    const t = Math.max(-1, Math.min(1, r));
    if (dark) return cb ? flDarkDiverge(t, [213, 94, 0], [124, 58, 237], 0.85) : flDarkDiverge(t, [220, 38, 38], [37, 99, 235], 0.85);
    if (cb) {
      // Color-blind palette: orange (#D55E00) negative → white → purple (#7c3aed) positive
      if (t >= 0) {
        const a = 1 - t * 0.85;
        const R = Math.round(255 * a + 0x7c * (1 - a));
        const G = Math.round(255 * a + 0x3a * (1 - a));
        const B = Math.round(255 * a + 0xed * (1 - a));
        return `rgb(${R}, ${G}, ${B})`;
      } else {
        const a = 1 + t * 0.85;
        const R = Math.round(255 * a + 0xD5 * (1 - a));
        const G = Math.round(255 * a + 0x5E * (1 - a));
        const B = Math.round(255 * a + 0x00 * (1 - a));
        return `rgb(${R}, ${G}, ${B})`;
      }
    }
    if (t >= 0) {
      // white → blue
      const c = Math.round(255 * (1 - t * 0.85));
      return `rgb(${c}, ${c}, 255)`;
    } else {
      const c = Math.round(255 * (1 + t * 0.85));
      return `rgb(255, ${c}, ${c})`;
    }
  };
  const rowLabels = rowCols.map(c => c.label);
  const colLabels = colCols.map(c => c.label);
  // Optional BH-FDR adjustment over all off-diagonal p-values
  if (A.hmFDR) {
    const flat = [];
    cells.forEach((row, i) => row.forEach((c, j) => {
      if (c.diag) { flat.push(null); return; }
      flat.push(Number.isFinite(c.p) ? c.p : null);
    }));
    const adjusted = _bhAdjust(flat.map(x => (x == null ? NaN : x)));
    let k = 0;
    cells.forEach(row => row.forEach(c => {
      const adj = adjusted[k++];
      c.pAdj = Number.isFinite(adj) ? adj : NaN;
    }));
  } else {
    cells.forEach(row => row.forEach(c => { c.pAdj = NaN; }));
  }
  // Compute the range of correlations present (skip diagonal cells), for
  // an informative legend. Also collect a flat list for the table view.
  let rMin = Infinity, rMax = -Infinity;
  const flatPairs = [];
  cells.forEach((row, i) => row.forEach((c, j) => {
    if (c.diag) return;
    if (Number.isFinite(c.r)) {
      if (c.r < rMin) rMin = c.r;
      if (c.r > rMax) rMax = c.r;
      flatPairs.push({ rIdx: i, cIdx: j, r: c.r, p: c.p, n: c.n });
    }
  }));
  flatPairs.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  const rangeText = Number.isFinite(rMin) && Number.isFinite(rMax)
    ? flMsg('ui.aplt.r_range', { p0: rMin.toFixed(2), p1: rMax.toFixed(2) }, "r ranges from {{p0}} to {{p1}}")
    : flMsg('ui.aplt.no_overlap', null, "no overlapping pairs");
  const layoutLabel = layoutTag === 'io'  ? flMsg('ui.aplt.layout_io', { p0: outputCols.length, p1: inputCols.length }, "<strong>{{p0}}</strong> outputs (Y) × <strong>{{p1}}</strong> inputs (X)")
                    : layoutTag === 'oi'  ? flMsg('ui.aplt.layout_oi', { p0: inputCols.length, p1: outputCols.length }, "<strong>{{p0}}</strong> inputs (Y) × <strong>{{p1}}</strong> outputs (X)")
                    : flMsg('ui.aplt.layout_all', { p0: Nr, p1: Nc }, "<strong>{{p0}}</strong> × <strong>{{p1}}</strong> (all numeric)");

  // Data rows render first. Column headers are placed at the BOTTOM so
  // they're adjacent to the row labels on the left (L-shaped axis anchor).
  const dataRows = cells.map((row, i) => {
    const rowHdr = `<div class="asm-hm-cell asm-hm-rowhdr" data-hm-row="${i}">${esc(rowLabels[i])}</div>`;
    const cellsHtml = row.map((c, j) => {
      const r = c.r, bg = colorFor(r);
      const textColor = dark ? flDk('#f1f5f9') : (Number.isFinite(r) && Math.abs(r) > 0.55) ? '#fff' : '#0f172a';
      // Effective p-value: adjusted (q) when FDR is on, raw otherwise.
      const pEff = A.hmFDR && Number.isFinite(c.pAdj) ? c.pAdj : c.p;
      const stars = Number.isFinite(pEff) ? _sigStars(pEff) : '';
      const valText = Number.isFinite(r) ? r.toFixed(2) : '—';
      const showVal = _asmAnalyze.showCorrValues ? valText : '';
      const isDiag = c.diag;
      // Scatter pair: X = column axis, Y = row axis (matches the heatmap layout)
      const insig = A.hmMaskInsig && Number.isFinite(pEff) && pEff >= 0.05;
      const lowN  = A.hmMinN > 0 && Number.isFinite(c.n) && c.n < A.hmMinN;
      const fadeCls = (insig || lowN) ? ' asm-hm-insig' : '';
      return `<button class="asm-hm-cell asm-hm-data${isDiag?' asm-hm-diag':''}${fadeCls}"
              data-hm-row="${i}" data-hm-col="${j}"
              style="background:${bg};color:${textColor}"
              onclick="${isDiag?'':`asmAnalyzeOpenPair('${escJsAttr(colCols[j].key)}','${escJsAttr(rowCols[i].key)}','heatmap',${i},${j},null,event)`}">
              <span class="asm-hm-val">${esc(showVal)}</span>
              <span class="asm-hm-stars">${stars}</span>
            </button>`;
    }).join('');
    return rowHdr + cellsHtml;
  }).join('');
  // Footer row: corner cell + column labels at the BOTTOM (text wraps onto
  // up to 4 lines, no rotation — easier to read at a glance).
  const footRow = `<div class="asm-hm-cell asm-hm-corner"></div>` +
    colLabels.map((l, j) => `<div class="asm-hm-cell asm-hm-colhdr-bot" data-hm-col="${j}">${esc(l)}</div>`).join('');

  const gridCols = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-plots.ui.var.29fb2c30bc", { defaultValue: "minmax(160px, 220px) repeat({{p0}}, minmax(72px, 1fr))", p0: Nc }) : (`minmax(160px, 220px) repeat(${Nc}, minmax(72px, 1fr))`));
  const wrap = document.getElementById('asm-heatmap-wrap');
  const studyName = (db.assembler?.studyName || '').trim();
  const reportTitle = studyName || flMsg('ui.aplt.corr_heatmap', null, "Correlation Heatmap");
  const _autoLabel = !(A.corrType === 'pearson' || A.corrType === 'spearman') ? flMsg('ui.aplt.auto_paren', null, " (auto)") : '';
  const subtitle =
    `${method === 'spearman' ? flMsg('ui.aplt.spearman_rho', null, "Spearman ρ") : flMsg('ui.aplt.pearson_r', null, "Pearson r")}${_autoLabel} · ` +
    `${layoutTag === 'all' ? flMsg('ui.aplt.symmetric', { p0: Nr, p1: Nc }, "{{p0}}×{{p1}} (symmetric)") : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-plots.ui.var.df5335a93a", { defaultValue: "{{p0}} {{p1}} (Y) × {{p2}} {{p3}} (X)", p0: Nr, p1: layoutTag === 'io' ? flMsg('ui.aplt.outputs_y', null, "outputs") : flMsg('ui.aplt.inputs_y', null, "inputs"), p2: Nc, p3: layoutTag === 'io' ? flMsg('ui.aplt.inputs_x', null, "inputs") : flMsg('ui.aplt.outputs_x', null, "outputs") }) : (`${Nr} ${layoutTag === 'io' ? flMsg('ui.aplt.outputs_y', null, "outputs") : flMsg('ui.aplt.inputs_y', null, "inputs")} (Y) × ${Nc} ${layoutTag === 'io' ? flMsg('ui.aplt.inputs_x', null, "inputs") : flMsg('ui.aplt.outputs_x', null, "outputs")} (X)`))} · ` +
    `${_asmState.rows.length} ${_asmState.rows.length === 1 ? flMsg('ui.aplt.row_one', null, "row") : flMsg('ui.aplt.rows_many', null, "rows")} · ` +
    `${rangeText}` +
    (hmHidden ? ` · <span data-tip="${flMsg('ui.aplt.hidden_tip', null, "These hold one value, or share too few rows with the rest. Narrow the rows (a project or a filter) to bring back the second kind.")}" style="cursor:help">${flMsg('ui.aplt.hidden_count', { p0: hmHidden }, "{{p0}} with nothing to compare hidden")}</span>` : '');
  wrap.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-plots.html.template.7a507e8ac3", { defaultValue: "<div class=\"asm-hm-titlebar\"> <div class=\"asm-hm-title-text\"> <div class=\"asm-hm-title\">{{p0}}</div> <div class=\"asm-hm-subtitle\">{{p1}}</div> {{p2}} </div> <div class=\"asm-hm-actions asm-hm-screen-only\"> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"_asmSaveAnalyzeImage('heatmap')\">{{p3}}</button> <button type=\"button\" class=\"btn btn-secondary btn-sm btn-print\" onclick=\"_asmPrintAnalyzeReport('heatmap')\"><img class=\"print-icon\" src=\"icns-svg/actions/printer.svg?v=c22bc95dcb\" alt=\"\"> {{p4}}</button> </div> </div> <div class=\"asm-hm-legend\"> <span class=\"asm-hm-legend-text\">−1.00</span> <span class=\"asm-hm-bar\"></span> <span class=\"asm-hm-legend-text\">+1.00</span> <span class=\"asm-hm-sigkey\"><strong>*</strong> p&lt;0.05 · <strong>**</strong> p&lt;0.01 · <strong>***</strong> p&lt;0.001</span> </div> {{p5}} {{p6}} <div class=\"asm-hm-scroll\" id=\"asm-hm-scroll\"> <div class=\"asm-hm-grid\" id=\"asm-hm-grid\" style=\"grid-template-columns:{{p7}}\"> {{p8}} {{p9}} </div> </div> {{p10}}", p0: esc(reportTitle), p1: subtitle, p2: (db.assembler?.studyNotes || '').trim() ? `<div class="asm-hm-notes">${esc(db.assembler.studyNotes)}</div>` : '', p3: flMsg('ui.aplt.save_image', null, "⤓ Save image"), p4: flMsg('ui.dash.topbar.print_pdf', null, "Print PDF"), p5: (cols => { const b = (cols || []).filter(c => _asmIsBalanceCol(c)).map(c => c.label || c.name || flMsg('ui.aplt.the_balance', null, "the balance")); return b.length
        ? `<div class="asm-hm-caveat" style="font-size:11px;color:var(--dk-faint, #94a3b8);line-height:1.45;padding:4px 2px 0"><span style="color:var(--dk-amber-fg, #d97706)">⚠</span> ${esc(b[0])} ${flMsg('ui.aplt.balance_caveat', null, "tops each run up to 100%, so it falls as the others rise: its correlations mirror theirs.")}</div>` : ''; })(allCols), p6: hasComp && _asmClosureHolds(A) ? `<div class="asm-hm-caveat" style="font-size:11px;color:var(--dk-faint, #94a3b8);line-height:1.45;padding:4px 2px 0"><span style="color:var(--dk-amber-fg, #d97706)">⚠</span> ${flMsg('ui.aplt.closure_caveat', null, "Ingredient↔ingredient pairs lean negative here: the composition sums to 100% (mixture <em>closure</em>).")}</div>` : '', p7: gridCols, p8: dataRows, p9: footRow, p10: A.hmShowList ? _asmHeatmapListHtml(flatPairs, rowCols, colCols, rowLabels, colLabels) : '' }) : (`
    <div class="asm-hm-titlebar">
      <div class="asm-hm-title-text">
        <div class="asm-hm-title">${esc(reportTitle)}</div>
        <div class="asm-hm-subtitle">${subtitle}</div>
        ${(db.assembler?.studyNotes || '').trim() ? `<div class="asm-hm-notes">${esc(db.assembler.studyNotes)}</div>` : ''}
      </div>
      <div class="asm-hm-actions asm-hm-screen-only">
        <button type="button" class="btn btn-secondary btn-sm" onclick="_asmSaveAnalyzeImage('heatmap')">${flMsg('ui.aplt.save_image', null, "⤓ Save image")}</button>
        <button type="button" class="btn btn-secondary btn-sm btn-print" onclick="_asmPrintAnalyzeReport('heatmap')"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ${flMsg('ui.dash.topbar.print_pdf', null, "Print PDF")}</button>
      </div>
    </div>
    <div class="asm-hm-legend">
      <span class="asm-hm-legend-text">−1.00</span>
      <span class="asm-hm-bar"></span>
      <span class="asm-hm-legend-text">+1.00</span>
      <span class="asm-hm-sigkey"><strong>*</strong> p&lt;0.05 · <strong>**</strong> p&lt;0.01 · <strong>***</strong> p&lt;0.001</span>
    </div>
    ${(cols => { const b = (cols || []).filter(c => _asmIsBalanceCol(c)).map(c => c.label || c.name || flMsg('ui.aplt.the_balance', null, "the balance")); return b.length
        ? `<div class="asm-hm-caveat" style="font-size:11px;color:var(--dk-faint, #94a3b8);line-height:1.45;padding:4px 2px 0"><span style="color:var(--dk-amber-fg, #d97706)">⚠</span> ${esc(b[0])} ${flMsg('ui.aplt.balance_caveat', null, "tops each run up to 100%, so it falls as the others rise: its correlations mirror theirs.")}</div>` : ''; })(allCols)}
    ${hasComp && _asmClosureHolds(A) ? `<div class="asm-hm-caveat" style="font-size:11px;color:var(--dk-faint, #94a3b8);line-height:1.45;padding:4px 2px 0"><span style="color:var(--dk-amber-fg, #d97706)">⚠</span> ${flMsg('ui.aplt.closure_caveat', null, "Ingredient↔ingredient pairs lean negative here: the composition sums to 100% (mixture <em>closure</em>).")}</div>` : ''}
    <div class="asm-hm-scroll" id="asm-hm-scroll">
      <div class="asm-hm-grid" id="asm-hm-grid" style="grid-template-columns:${gridCols}">
        ${dataRows}
        ${footRow}
      </div>
    </div>
    ${A.hmShowList ? _asmHeatmapListHtml(flatPairs, rowCols, colCols, rowLabels, colLabels) : ''}
  `));
  // Stash the current matrix on the analyze object so Copy-as-TSV can
  // serialize the actual visible numbers without recomputing, and so the
  // scatter prev/next navigation can step through pairs.
  _asmAnalyze._lastMatrix = { rowCols, colCols, rowLabels, colLabels, cells, sortedPairs: flatPairs };
  _asmAttachHeatmapHover();
  // Arrived from Scatter by the tab bar: find that pair's cell (scatter X is a
  // column, Y a row, as a drill-down opens it; else try it transposed) and
  // flash it like a drill-down return. Not in the grid → nothing.
  if (_asmAnalyze._flashPair) {
    const fp = _asmAnalyze._flashPair, lm = _asmAnalyze._lastMatrix;
    _asmAnalyze._flashPair = null;
    if (lm && lm.colCols && lm.rowCols && fp.x !== fp.y) {
      const at = (cKey, rKey) => ({ c: lm.colCols.findIndex(k => k.key === cKey), r: lm.rowCols.findIndex(k => k.key === rKey) });
      let hit = at(fp.x, fp.y);
      if (hit.c < 0 || hit.r < 0) hit = at(fp.y, fp.x);
      if (hit.c >= 0 && hit.r >= 0 && !_asmAnalyze._flashCell) _asmAnalyze._flashCell = { rIdx: hit.r, cIdx: hit.c };
    }
  }
  // If we just returned from a scatter drill-down, briefly flash the cell
  // we came from so the user can spot the spot they navigated from.
  if (_asmAnalyze._flashCell) {
    const { rIdx, cIdx } = _asmAnalyze._flashCell;
    _asmAnalyze._flashCell = null;
    requestAnimationFrame(() => {
      const cell = document.querySelector(`.asm-hm-data[data-hm-row="${rIdx}"][data-hm-col="${cIdx}"]`);
      if (!cell) return;
      cell.classList.add('asm-hm-flash');
      cell.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      setTimeout(() => cell.classList.remove('asm-hm-flash'), 1800);
    });
  }
}

function _asmHeatmapListHtml(pairs, rowCols, colCols, rowLabels, colLabels) {
  const A = _asmAnalyze;
  const threshold = (typeof A.hmListMinR === 'number') ? A.hmListMinR : 0.3;
  // In "All numeric" the matrix is symmetric, so every pair appears twice — once
  // above the diagonal and once below. The grid wants both cells; this list does
  // not: it printed "Water -> Cost" and "Cost -> Water" as two findings with the
  // same r, halving how many distinct pairs fit on screen. Keep one orientation
  // (upper triangle). Inputs x Outputs is not symmetric and is untouched.
  const symmetric = rowCols.length === colCols.length
    && rowCols.every((c, i) => c.key === colCols[i].key);
  const uniq = symmetric ? pairs.filter(p => p.rIdx < p.cIdx) : pairs;
  // Project into a flatter shape for sorting/display. _rIdx/_cIdx/_pairIdx
  // travel with each row so clicks can open the scatter with full source
  // context (back-button + prev/next navigation).
  const projected = uniq
    .filter(p => Math.abs(p.r) >= threshold)
    .map((p, _origIdx) => ({
      x:    colLabels[p.cIdx],
      y:    rowLabels[p.rIdx],
      xKey: colCols[p.cIdx].key,
      yKey: rowCols[p.rIdx].key,
      r:    p.r,
      absR: Math.abs(p.r),
      p:    p.p,
      n:    p.n,
      _rIdx: p.rIdx,
      _cIdx: p.cIdx,
      _xBal: _asmIsBalanceCol(colCols[p.cIdx]),
      _yBal: _asmIsBalanceCol(rowCols[p.rIdx]),
      _pairIdx: pairs.indexOf(p),  // index in the sorted-by-|r| pairs array
    }));
  // Apply user-chosen sort
  const sort = A.hmListSort || { col: 'absR', dir: 'desc' };
  const cmpStr = (a, b) => String(a).localeCompare(String(b));
  const cmpNum = (a, b) => (a == null ? 1 : b == null ? -1 : a - b);
  const cmpFor = (key) => {
    if (key === 'x' || key === 'y') return (a, b) => cmpStr(a[key], b[key]);
    return (a, b) => cmpNum(a[key], b[key]);
  };
  projected.sort(cmpFor(sort.col));
  if (sort.dir === 'desc') projected.reverse();

  const stars = pv => Number.isFinite(pv) ? _sigStars(pv) : '';
  const fmt = v => Number.isFinite(v) ? v.toFixed(3) : '—';
  // Column widths
  const w = A.hmListColW || {};
  const wX = w.x || 280, wY = w.y || 280;

  // Sort header helper: clickable, shows direction arrow, resizable handle
  // on resizable columns.
  const sortArrow = (col) => {
    return sort.col === col ? sortIndicatorHtml(sort.dir === 'desc' ? 'desc' : 'asc') : '';
  };
  const sortableHdr = (col, label, extra) => {
    const align = extra?.align || 'left';
    const cls   = extra?.cls   || '';
    const resizable = extra?.resizable ? `<div class="asm-hm-list-resizer" onmousedown="_asmListColResize(event,'${col}')" ondblclick="_asmListColResetWidth('${col}')" data-tip="${flMsg('ui.aplt.resize_tip', null, "Drag to resize · double-click to reset")}"></div>` : '';
    return `<th class="${cls}" data-col="${col}" style="text-align:${align};cursor:pointer;user-select:none;position:relative" onclick="_asmListSetSort('${col}')">${label} ${sortArrow(col)}${resizable}</th>`;
  };

  return `
    <div class="asm-hm-list-section">
      <div class="asm-hm-list-toolbar asm-hm-screen-only">
        <div class="asm-hm-list-title">
          ${flMsg('ui.aplt.strongest', null, "Strongest correlations")} <span class="asm-hm-list-count">${flMsg('ui.aplt.list_count', { p0: projected.length, p1: uniq.length }, "{{p0}} of {{p1}} pairs · click any column to sort · click a row to open the scatter")}</span>
        </div>
        <label class="asm-hm-list-filter-label">
          ${flMsg('ui.aplt.min_r', null, "Min |r|")} <span style="color:var(--dk-faint, #94a3b8);font-weight:400">${flMsg('ui.aplt.hide_weak', null, "hide weak")}</span>
          <input type="number" step="0.05" min="0" max="1" value="${threshold}" oninput="_asmHmListSetThreshold(this.value)" class="asm-hm-list-filter-input"/>
        </label>
      </div>
      <div class="asm-hm-list-print-title asm-hm-print-only">${flMsg('ui.aplt.print_title', { p0: threshold, p1: sort.col === 'absR' ? flMsg('ui.aplt.abs_r', null, "|r|") : sort.col, p2: sort.dir }, "Strongest correlations (|r| ≥ {{p0}}, sorted by {{p1}}, {{p2}})")}</div>
      <div class="asm-hm-list-tablewrap">
        <table class="asm-hm-list-table">
          <colgroup>
            <col style="width:48px">
            <col style="width:${wX}px">
            <col style="width:${wY}px">
            <col style="width:90px">
            <col style="width:80px">
            <col style="width:50px">
            <col style="width:60px">
          </colgroup>
          <thead><tr>
            ${sortableHdr('rank', '#',         { align: 'right',  cls: 'asm-hm-list-rank' })}
            ${sortableHdr('x',    flMsg('ui.aplt.col_x', null, "X (column)"),{ align: 'left',   resizable: true })}
            ${sortableHdr('y',    flMsg('ui.aplt.row_y', null, "Y (row)"),   { align: 'left',   resizable: true })}
            ${sortableHdr('absR', 'r',         { align: 'right',  cls: 'asm-hm-list-num' })}
            ${sortableHdr('p',    'p',         { align: 'right',  cls: 'asm-hm-list-num' })}
            ${sortableHdr('n',    'n',         { align: 'right',  cls: 'asm-hm-list-num' })}
            <th class="asm-hm-list-sig" style="text-align:center">${flMsg('ui.aplt.sig', null, "sig.")}</th>
          </tr></thead>
          <tbody>
            ${projected.length === 0
              ? `<tr><td colspan="7" style="text-align:center;padding:18px;color:var(--dk-faint, #94a3b8);font-style:italic">${flMsg('ui.aplt.no_pair', { p0: threshold }, "No pair has |r| ≥ {{p0}}. Lower the threshold to see more.")}</td></tr>`
              : projected.map((p, idx) => {
                const dir = p.r > 0 ? '<span class="fl-ar fl-ar-ne"></span>' : '<span class="fl-ar fl-ar-se"></span>';
                const sigCls = p.p < 0.001 ? 'sig-3' : p.p < 0.01 ? 'sig-2' : p.p < 0.05 ? 'sig-1' : '';
                return `<tr class="asm-hm-list-row" data-hm-row="${p._rIdx}" data-hm-col="${p._cIdx}" onclick="asmAnalyzeOpenPair('${escJsAttr(p.xKey)}','${escJsAttr(p.yKey)}','heatmap',${p._rIdx},${p._cIdx},${p._pairIdx},event)">
                  <td class="asm-hm-list-rank">${idx + 1}</td>
                  <td>${esc(p.x)}${p._xBal ? ' <span class="asm-hm-bal" data-tip="This row tops each run up to 100%, so it falls as the others rise. Its correlations mirror theirs.">balance</span>' : ''}</td>
                  <td>${esc(p.y)}${p._yBal ? ' <span class="asm-hm-bal" data-tip="This row tops each run up to 100%, so it falls as the others rise. Its correlations mirror theirs.">balance</span>' : ''}</td>
                  <td class="asm-hm-list-num asm-hm-list-r ${p.r > 0 ? 'pos' : 'neg'}">${dir} ${fmt(p.r)}</td>
                  <td class="asm-hm-list-num">${p.p < 0.001 ? '< 0.001' : fmt(p.p)}</td>
                  <td class="asm-hm-list-num">${p.n}</td>
                  <td class="asm-hm-list-sig ${sigCls}">${stars(p.p) || '—'}</td>
                </tr>`;
              }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// Click a sortable header: toggle direction if same col, else set it as
// the new sort column with a sensible default direction.
function _asmListSetSort(col) {
  // A drag on the resize handle ends in a mouseup on (or bubbling to) this th,
  // which fires this inline onclick and resorts the table — the "changing column
  // width forces sort" report. columns.js solved exactly this with a timestamp
  // flag; mirror it here. 250ms comfortably covers the gap between a resize
  // mouseup and the synthesised click without swallowing a genuine later click.
  if (window._asmListResizeJustEnded && (Date.now() - window._asmListResizeJustEnded) < 250) return;
  const A = _asmAnalyze;
  if (!A.hmListSort) A.hmListSort = { col: 'absR', dir: 'desc' };
  if (A.hmListSort.col === col) {
    A.hmListSort.dir = A.hmListSort.dir === 'desc' ? 'asc' : 'desc';
  } else {
    A.hmListSort.col = col;
    // Strings default to ascending, numbers default to descending so the
    // largest |r| stays at top.
    A.hmListSort.dir = (col === 'x' || col === 'y' || col === 'rank') ? 'asc' : 'desc';
  }
  _asmDrawHeatmap();
}

let _asmListResizeState = null;
function _asmListColResize(e, col) {
  // NOT preventDefault: on some engines it cancels the drag gesture, so the
  // divider stops tracking the mouse partway ("mouse drag doesn't grip"). Stop
  // propagation only, so the th's onclick doesn't fire on the initial mousedown.
  e.stopPropagation();
  const th = e.target.closest('th');
  if (!th) return;
  // Measure the start width from the <col> we are about to write, not the th —
  // they can differ by border/padding, and the divider jumped by that offset on
  // the first move because startW and the written width disagreed.
  const table = th.closest('table');
  const colIdx = [...th.parentNode.children].indexOf(th);
  const colEl = table && table.querySelectorAll('col')[colIdx];
  const startW = colEl ? parseFloat(colEl.style.width) || th.getBoundingClientRect().width
                       : th.getBoundingClientRect().width;
  _asmListResizeState = {
    col,
    startX: e.clientX,
    startW,
    th,
    colEl,
    _moved: false,
  };
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
  document.addEventListener('mousemove', _asmOnListColResizeMove);
  document.addEventListener('mouseup', _asmOnListColResizeEnd);
}
function _asmOnListColResizeMove(e) {
  const st = _asmListResizeState;
  if (!st) return;
  const dx = e.clientX - st.startX;
  if (Math.abs(dx) > 1) st._moved = true;
  const newW = Math.max(60, Math.min(800, Math.round(st.startW + dx)));
  st._lastW = newW;
  st.th.style.width    = newW + 'px';
  st.th.style.minWidth = newW + 'px';
  // The <col> drives the actual cell widths; keep it in lockstep with the th.
  if (st.colEl) st.colEl.style.width = newW + 'px';
}
function _asmOnListColResizeEnd() {
  const st = _asmListResizeState;
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
  document.removeEventListener('mousemove', _asmOnListColResizeMove);
  document.removeEventListener('mouseup', _asmOnListColResizeEnd);
  if (st && st._lastW != null) {
    _asmAnalyze.hmListColW = _asmAnalyze.hmListColW || {};
    _asmAnalyze.hmListColW[st.col] = st._lastW;
  }
  // Tell the header's onclick to ignore the click this mouseup is about to fire —
  // but only if this was a real drag, so a plain click on the handle still sorts
  // nothing and a genuine header click still sorts.
  if (st && st._moved) window._asmListResizeJustEnded = Date.now();
  _asmListResizeState = null;
}
function _asmListColResetWidth(col) {
  if (!_asmAnalyze.hmListColW) return;
  delete _asmAnalyze.hmListColW[col];
  _asmDrawHeatmap();
}

function _asmHmListSetThreshold(v) {
  const n = parseFloat(v);
  _asmAnalyze.hmListMinR = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.3;
  _asmDrawHeatmap();
}
function _asmHmSetFilter(v) {
  _asmAnalyze.hmFilter = (v || '').trim();
  _asmDrawHeatmap();
}
function _asmHmToggleMinN(enabled) {
  _asmAnalyze.hmMinN = enabled ? (_asmAnalyze._lastMinN || 5) : 0;
  _asmDrawHeatmap();
}
function _asmHmSetMinN(v) {
  const n = parseInt(v, 10);
  const val = (Number.isFinite(n) && n >= 2) ? n : 5;
  _asmAnalyze._lastMinN = val;
  if (_asmAnalyze.hmMinN > 0) _asmAnalyze.hmMinN = val;
  _asmDrawHeatmap();
}

// Copy the full correlation matrix to the clipboard as TSV. First row is
// the column labels, first column is the row labels, the remaining cells
// are correlation coefficients to 4 decimals (or empty for missing).
async function _asmCopyHeatmapTsv() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.aplt.export_matrix', null, "a copy of the correlation matrix"), { records: typeof _asmExportRecords === 'function' ? _asmExportRecords() : [], format: 'copy' })) return;   // what members can take out (0114); EX1
  const m = _asmAnalyze._lastMatrix;
  if (!m) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-plots.message.toast.64eb3c5d7e", { defaultValue: "Open the heatmap view first." }) : ('Open the heatmap view first.'))); return; }
  const { rowLabels, colLabels, cells } = m;
  const corr = _asmAnalyze._corrResolved || (_asmAnalyze.corrType === 'spearman' ? 'spearman' : 'pearson');
  const lines = [];
  lines.push([`${corr} r`, ...colLabels].map(s => String(s).replace(/\t/g, ' ')).join('\t'));
  cells.forEach((row, i) => {
    const cells = row.map(c => Number.isFinite(c.r) ? c.r.toFixed(4) : '');
    lines.push([rowLabels[i].replace(/\t/g, ' '), ...cells].join('\t'));
  });
  const tsv = lines.join('\n');
  try {
    await navigator.clipboard.writeText(tsv);
    // Briefly flash the button's label so the user knows it worked
    const btn = document.querySelector('button[onclick="_asmCopyHeatmapTsv()"]');
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-plots.text.assigned.cb9f4258c9", { defaultValue: "✓ Copied to clipboard" }) : ('✓ Copied to clipboard'));
      btn.style.background = 'var(--dk-green-bg2, #dcfce7)';
      btn.style.borderColor = 'var(--dk-green-line, #86efac)';
      btn.style.color = 'var(--dk-green-fg, #166534)';
      setTimeout(() => {
        btn.textContent = orig;
        btn.style.background = '';
        btn.style.borderColor = '';
        btn.style.color = '';
      }, 1400);
    }
  } catch (e) {
    // Fall back to a textarea-based copy
    const ta = document.createElement('textarea');
    ta.value = tsv;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(flMsg('ui.aplt.copied_toast', null, "Copied to clipboard.")); }
    catch { toast(flMsg('ui.aplt.copy_failed', null, "Copy failed. Select the TSV manually:\n\n") + tsv.slice(0, 200) + (tsv.length > 200 ? '…' : '')); }
    finally { document.body.removeChild(ta); }
  }
}

// Persist the user's study name from the sidebar input.
function _asmSetStudyName(name) {
  const asm = asmInit();
  asm.studyName = (name || '').trim();
  saveDB();
}
function _asmSetStudyNotes(notes) {
  const asm = asmInit();
  asm.studyNotes = (notes || '').replace(/\s+$/, '');  // trim trailing only
  saveDB();
}
function _asmStudyNameSlug(name) {
  return (name || '').toLowerCase().replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '');
}
// Build a descriptive filename (no extension) for the current view.
// viewName is optional and defaults to the active analyze view.
//   heatmap: sourdough-doe-correlation-pearson-io-12x46-50rows-2026-05-15-1342
//   scatter: sourdough-doe-scatter-bread-flour-vs-crumb-softness-2026-05-15-1342
//   3d:      sourdough-doe-3dsurface-x-y-z-2026-05-15-1342
function _asmReportFilename(viewName) {
  const asm = asmInit();
  const A = _asmAnalyze;
  const view = viewName || A.view || 'analyze';
  const slug = _asmStudyNameSlug(asm.studyName || '');
  const rows = (_asmState.rows || []).length;
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const parts = [];
  if (slug) parts.push(slug);
  if (view === 'heatmap') {
    const m = A._lastMatrix;
    const corr = A._corrResolved || (A.corrType === 'spearman' ? 'spearman' : 'pearson');
    const layout = (A.heatmapMode === 'all') ? 'all' : (A.heatmapMode === 'oi') ? 'oi' : 'io';
    parts.push('correlation', corr, layout);
    if (m) parts.push(`${m.cells.length}x${(m.cells[0] || []).length}`);
  } else if (view === 'scatter') {
    const xCol = A.numericCols?.find(c => c.key === A.xKey);
    const yCol = A.numericCols?.find(c => c.key === A.yKey);
    parts.push('scatter');
    if (xCol && yCol) parts.push(`${_asmStudyNameSlug(xCol.label)}-vs-${_asmStudyNameSlug(yCol.label)}`);
    if (A.trendline && A.trendline !== 'none') parts.push(A.trendline);
  } else if (view === '3d') {
    const xCol = A.numericCols?.find(c => c.key === A.xKey);
    const yCol = A.numericCols?.find(c => c.key === A.yKey);
    const zCol = A.numericCols?.find(c => c.key === A.zKey);
    parts.push('3dsurface');
    if (xCol && yCol && zCol) parts.push(`${_asmStudyNameSlug(xCol.label)}-${_asmStudyNameSlug(yCol.label)}-${_asmStudyNameSlug(zCol.label)}`);
    if (A.surfaceMode && A.surfaceMode !== 'none') parts.push(A.surfaceMode);
  }
  if (rows) parts.push(rows + 'rows');
  parts.push(stamp);
  return parts.join('-');
}

// Swap rows and columns in the heatmap (io ↔ oi).
function _asmHeatmapTranspose() {
  const A = _asmAnalyze;
  if (A.heatmapMode === 'all') return;
  A.heatmapMode = A.heatmapMode === 'io' ? 'oi' : 'io';
  _asmRenderAnalyze();
}

// Reveal a correlations-list row WITHIN the list's own scroll container only —
// never scroll the shared analyze panel (that would move whatever the mouse is
// over). If the list container itself is off-screen (the grid fills the view),
// do nothing: the highlight still lands and is seen when the user scrolls down.
function _asmHmScrollListRow(row) {
  const wrap = document.querySelector('.asm-hm-list-tablewrap');
  if (!wrap || !row) return;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const wr = wrap.getBoundingClientRect();
  if (wr.bottom < 40 || wr.top > vh - 40) return;   // list container off-screen → highlight-only
  const rr = row.getBoundingClientRect();
  const top = Math.max(wr.top, 0), bot = Math.min(wr.bottom, vh);
  if (rr.top < top) wrap.scrollTop -= (top - rr.top) + 6;
  else if (rr.bottom > bot) wrap.scrollTop += (rr.bottom - bot) + 6;
}

// Cross-highlight the heatmap grid and the correlations list — the two views of
// the same pairwise correlations. Hovering a grid cell lights its whole row +
// column AND its matching list row; hovering a list row outlines its grid cell.
// Scroll is deliberately conservative (see _asmHmScrollListRow) so a full-screen
// grid or list never yanks the view out from under the pointer.
function _asmAttachHeatmapHover() {
  const grid = document.getElementById('asm-hm-grid');
  const main = document.querySelector('.asm-analyze-main');
  const clearLinks = () => {
    (main || document).querySelectorAll('.asm-hm-hl-row, .asm-hm-hl-col, .asm-hm-linked')
      .forEach(el => el.classList.remove('asm-hm-hl-row', 'asm-hm-hl-col', 'asm-hm-linked'));
  };
  if (grid) {
    grid.addEventListener('mouseover', (e) => {
      const cell = e.target.closest('[data-hm-row], [data-hm-col]');
      if (!cell) return;
      const r = cell.getAttribute('data-hm-row');
      const c = cell.getAttribute('data-hm-col');
      clearLinks();
      if (r) grid.querySelectorAll(`[data-hm-row="${r}"]`).forEach(el => el.classList.add('asm-hm-hl-row'));
      if (c) grid.querySelectorAll(`[data-hm-col="${c}"]`).forEach(el => el.classList.add('asm-hm-hl-col'));
      // Only a DATA cell maps 1:1 to a list row (headers span a whole line).
      if (r != null && c != null && cell.classList.contains('asm-hm-data')) {
        const row = document.querySelector(`.asm-hm-list-row[data-hm-row="${r}"][data-hm-col="${c}"]`);
        if (row) { row.classList.add('asm-hm-linked'); _asmHmScrollListRow(row); }
      }
    });
    grid.addEventListener('mouseleave', clearLinks);
  }
  // List → grid. Delegate on the list wrap so it survives the list being toggled
  // on/off (the wrap is re-rendered, and this attach runs on every heatmap render).
  const listWrap = document.querySelector('.asm-hm-list-tablewrap');
  if (listWrap) {
    listWrap.addEventListener('mouseover', (e) => {
      const row = e.target.closest('.asm-hm-list-row');
      if (!row) return;
      const r = row.getAttribute('data-hm-row');
      const c = row.getAttribute('data-hm-col');
      if (r == null || c == null) return;
      clearLinks();
      row.classList.add('asm-hm-linked');
      // Outline the cell + tint its row/col headers so it's findable at a glance.
      const gcell = grid && grid.querySelector(`.asm-hm-data[data-hm-row="${r}"][data-hm-col="${c}"]`);
      if (gcell) gcell.classList.add('asm-hm-linked');
      if (grid) {
        grid.querySelectorAll(`.asm-hm-rowhdr[data-hm-row="${r}"]`).forEach(el => el.classList.add('asm-hm-hl-row'));
        grid.querySelectorAll(`.asm-hm-colhdr-bot[data-hm-col="${c}"]`).forEach(el => el.classList.add('asm-hm-hl-col'));
      }
      // No scroll here: grid + list share the main scroll, so scrolling to the
      // cell would move the row being hovered. Highlight-only is correct — it's
      // visible if the grid is on-screen, a harmless no-op if it isn't.
    });
    listWrap.addEventListener('mouseleave', clearLinks);
  }
}

// Capture the heatmap area (title + grid + list) as a PNG via html2canvas
// and trigger download. No prompt — uses the persisted study name from
// the sidebar and auto-generates a descriptive filename.
// Capture the current analyze view (title bar + chart + stats) as a PNG.
// Works for heatmap / scatter / 3D. The viewName argument is optional
// and just feeds the filename; if missing we fall back to the active view.
async function _asmSaveAnalyzeImage(viewName) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('image', flMsg('ui.aplt.export_chart_image', null, "a DOE chart image"), { records: typeof _asmExportRecords === 'function' ? _asmExportRecords() : [], format: 'PNG', noBand: true })) return;   // what members can take out (0114); EX1 (logged; an image carries no band)
  // Capture the analyze-main pane which contains the title bar + chart
  // + (for heatmap) the correlations list, regardless of which view is
  // open. Falls back to the heatmap wrap for backwards compatibility.
  const wrap = document.querySelector('.asm-analyze-main')
            || document.getElementById('asm-heatmap-wrap');
  if (!wrap || typeof html2canvas !== 'function') {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-plots.message.toast.5f285a6a6c", { defaultValue: "Image capture not available." }) : ('Image capture not available.')));
    return;
  }
  // Clear any transient highlight / flash before capture.
  wrap.querySelectorAll('.asm-hm-hl-row, .asm-hm-hl-col, .asm-hm-flash').forEach(el =>
    el.classList.remove('asm-hm-hl-row', 'asm-hm-hl-col', 'asm-hm-flash'));
  // Freeze the chart-wrap's current pixel height so that when the export
  // CSS drops flex:1 (to stack chart + full stats as a block), Chart.js's
  // responsive canvas keeps its size instead of collapsing/overflowing
  // into the statistics panel below.
  const _chartWrap = wrap.querySelector('.asm-chart-wrap');
  const _restoreH = _chartWrap ? _chartWrap.style.height : null;
  if (_chartWrap) _chartWrap.style.height = _chartWrap.offsetHeight + 'px';
  // The Showing strip sits above the captured pane: a filtered image has to say it's filtered.
  const _strip = document.querySelector('.asm-analyze-panel > .asm-filter-strip');
  const _stripCopy = (_strip && !wrap.contains(_strip)) ? _strip.cloneNode(true) : null;
  if (_stripCopy) wrap.prepend(_stripCopy);
  document.body.classList.add('asm-exporting-image');
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  try {
    // NB: do NOT pass windowWidth/windowHeight. html2canvas clones the WHOLE
    // document, so forcing the window to the wrap's own width made it lay the
    // page out (fixed sidebar included) in a window as narrow as the content —
    // squeezing the chart to ~78% width and skewing the saved image's aspect
    // ratio. Letting it use the real window reproduces the on-screen layout
    // 1:1; the export CSS already expands the panel so the full height is
    // captured regardless of window size.
    const scale = Math.max(2, window.devicePixelRatio || 1), bg = _asmAnalyze.darkPlot ? flDk('#0f172a') : '#ffffff';
    const canvas = await flBrandCanvas(await html2canvas(wrap, {
      scale,
      backgroundColor: bg,
      logging: false,
      useCORS: true,
    }), scale, bg);
    canvas.toBlob((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const view = viewName || _asmAnalyze.view || 'analyze';
      a.download = _asmReportFilename(view) + '.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }, 'image/png');
  } catch (e) {
    toast(flMsg('ui.aplt.save_image_failed', null, "Save image failed: ") + (e?.message || e));
  } finally {
    document.body.classList.remove('asm-exporting-image');
    if (_stripCopy) _stripCopy.remove();
    if (_chartWrap) _chartWrap.style.height = _restoreH || '';
  }
}

// Open the browser's print dialog so the user can save the heatmap +
// correlations list as a PDF. The default filename comes from
// document.title — we set it synchronously here, then also write the
// raw <title> element to be extra defensive about title commit timing,
// and give the browser a moment to flush the title change before the
// print dialog opens.
function _asmPrintAnalyzeReport(viewName) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('image', flMsg('ui.aplt.export_chart_print', null, "a DOE chart print"), { records: typeof _asmExportRecords === 'function' ? _asmExportRecords() : [], format: 'print', noBand: true })) return;   // what members can take out (0114); EX1 (band below)
  const _recs = typeof _asmExportRecords === 'function' ? _asmExportRecords() : [];
  const _unband = typeof _asmPrintBand === 'function' ? _asmPrintBand(document.querySelector('.asm-analyze-main'), _recs, 'inside') : () => {};
  const origTitle = document.title;
  const view = viewName || _asmAnalyze.view || 'analyze';
  const newTitle = _asmReportFilename(view);
  // Update both the document.title property AND the <title> element's
  // text node — browsers should keep them in sync, but the redundancy
  // avoids subtle differences in some print pipelines.
  document.title = newTitle;
  const titleEl = document.querySelector('head > title');
  if (titleEl) titleEl.textContent = newTitle;
  document.body.classList.add('asm-printing-heatmap');  // class name kept for CSS back-compat
  // 2× RAF + a 50ms timeout to let layout AND the title change commit
  // before the (blocking) print dialog snapshots the document.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      setTimeout(() => {
        window.print();
        setTimeout(() => {
          document.body.classList.remove('asm-printing-heatmap');
          document.title = origTitle;
          if (titleEl) titleEl.textContent = origTitle;
          _unband();
        }, 200);
      }, 50);
    });
  });
}

// ---- 3D surface drawing -------------------------------------------

function _asmDraw3D() {
  const A = _asmAnalyze;
  const xCol = A.numericCols.find(c => c.key === A.xKey);
  const yCol = A.numericCols.find(c => c.key === A.yKey);
  const zCol = A.numericCols.find(c => c.key === A.zKey);
  if (!xCol || !yCol || !zCol) return;
  const colorCol = A.colorKey ? A.colorByCols.find(c => c.key === A.colorKey) : null;
  const canvas = document.getElementById('asm-3d-canvas');
  if (!canvas) return;
  // Keep the stashed hit-positions (_3dPick) in sync when the container resizes.
  if (typeof _asmAttachPlotResize === 'function') _asmAttachPlotResize(canvas.parentElement, '3d', _asmDraw3D);

  // Collect 3D points
  const rowColors = (db.assembler?.rowColors) || {};
  const points = _asmState.rows.map(r => {
    const x = parseFloat(asmCellVal(r, xCol));
    const y = parseFloat(asmCellVal(r, yCol));
    const z = parseFloat(asmCellVal(r, zCol));
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    const series = colorCol ? String(asmCellVal(r, colorCol) || flMsg('ui.test.unspecified', null, "Unspecified")) : 'all';
    return {
      x, y, z, series,
      rowId: r._rowId,
      label: r._meta?.['meta:formulationName'] || r._meta?.['meta:sampleId'] || r._rowId,
      override: rowColors[r._rowId] || null,
    };
  }).filter(Boolean);

  // Sizes — canvas is absolutely positioned via CSS (inset: 8px) to fill
  // the wrap exactly. We read the canvas's own rendered rect so the
  // pixel buffer matches the displayed size.
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const W = Math.max(80, rect.width);
  const H = Math.max(80, rect.height);
  canvas.width  = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const dark = _asmAnalyze.darkPlot;
  ctx.fillStyle = dark ? flDk('#0f172a') : '#ffffff';
  ctx.fillRect(0, 0, W, H);

  if (points.length < 3) {
    _asmPlotNote(canvas.parentElement, null);
    ctx.fillStyle = flInk('#94a3b8');
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(flMsg('ui.aplt.need3points', null, "Need at least 3 points with all three values present."), W/2, H/2);
    _asmAttach3DInteraction(canvas);
    _asmRender3DStats(null, xCol, yCol, zCol, points.length);
    return;
  }

  // Bounds for normalization (pad 5%)
  const pad = (lo, hi) => { const r = hi - lo || 1; return [lo - r * 0.05, hi + r * 0.05]; };
  const xs = points.map(p => p.x), ys = points.map(p => p.y), zs = points.map(p => p.z);
  const bounds = {
    x: pad(Math.min(...xs), Math.max(...xs)),
    y: pad(Math.min(...ys), Math.max(...ys)),
    z: pad(Math.min(...zs), Math.max(...zs)),
  };

  const cam = A.cam;
  const project = (x, y, z) => _asm3DProject(x, y, z, cam, bounds, W, H);

  // Fit surface if requested
  let surfaceFit = null;
  if (A.surfaceMode === 'plane') surfaceFit = _statBilinear(xs, ys, zs);
  else if (A.surfaceMode === 'rsm') surfaceFit = _statRSM(xs, ys, zs);
  else if (A.surfaceMode === 'slice') surfaceFit = _asmSliceFit(A.xKey, A.yKey, A.zKey);
  // Free's preview can't change the surface: show the richest one these rows can fit.
  if (!surfaceFit && A.surfaceMode && A.surfaceMode !== 'none' && _asmIsProPreview('3d')) surfaceFit = _statRSM(xs, ys, zs) || _statBilinear(xs, ys, zs);
  // Smooth surface switch: while a morph runs, draw a blend of the previous
  // surface and this one (shape, colour scale, opacity). Stats + legend show
  // the new fit throughout so the panel never jumps.
  const targetFit = surfaceFit;
  // A surface was asked for and none can be fitted: say so instead of a chart that just lacks one.
  _asmPlotNote(canvas.parentElement, (A.surfaceMode === 'none' || !A.surfaceMode || targetFit) ? null
    : A.surfaceMode === 'slice'
      ? (_asmStudyNoteHtml(flMsg('ui.aplt.slice_one_study', null, "Slice needs one study."), A.numericCols.filter(_asmColIsInput), [xCol, yCol, zCol]) || flMsg('ui.aplt.no_slice', null, "No slice: needs 4 rows with every input, and two inputs on X and Y."))
      : flMsg('ui.aplt.no_surface', { p0: points.length }, "No surface: too few rows ({{p0}})."), true);
  const morph = _asm3DMorphState();
  if (morph) surfaceFit = _asm3DBlendFit(morph.from, morph.toNone ? null : targetFit, morph.e);
  A._drawnSurfaceFit = surfaceFit;

  // -- Draw bounding box wireframe --
  _asmDraw3DBox(ctx, bounds, project, xCol, yCol, zCol);

  // -- Floor contour projection (surfc-style): the surface's iso-z lines on the
  //    base plane. Drawn before the surface so it paints over them = the classic
  //    "surface floating above its contour map" look. --
  if (surfaceFit && A.surfaceFloorContours) {
    _asm3DFloorContours(ctx, surfaceFit, bounds, project);
  }

  // -- Draw response surface (wireframe + filled patches sorted by depth) --
  if (surfaceFit) {
    _asmDraw3DSurface(ctx, surfaceFit, bounds, project);
  }

  // -- Residual drop-lines: a stem from each point to the fitted surface at its
  //    (x, y); length = residual, warm above / cool below the fit. --
  if (surfaceFit && A.surfaceResiduals && !surfaceFit.slice && !morph) {
    ctx.lineWidth = 1;
    points.forEach(p => {
      const zf = surfaceFit.predict(p.x, p.y);
      const a = project(p.x, p.y, p.z), b = project(p.x, p.y, zf);
      ctx.strokeStyle = p.z >= zf ? 'rgba(220,38,38,0.55)' : 'rgba(37,99,235,0.55)';
      ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
    });
  }

  // -- Draw points: depth sort back-to-front --
  const seriesNames = colorCol ? [...new Set(points.map(p => p.series))].sort() : ['all'];
  const palette3D = _asmSeriesPalette();
  const seriesColor = (name) => palette3D[seriesNames.indexOf(name) % palette3D.length];
  const projected = points.map(p => {
    const pr = project(p.x, p.y, p.z);
    return { ...p, sx: pr.sx, sy: pr.sy, depth: pr.depth };
  }).sort((a, b) => a.depth - b.depth);
  // Stash the projected screen positions so the hover-pick + right-click
  // handlers (canvas has no Chart.js) can map a cursor to the nearest point.
  A._3dPick = projected.map(p => ({ sx: p.sx, sy: p.sy, label: p.label, x: p.x, y: p.y, z: p.z, rowId: p.rowId }));
  A._3dLabels = { xCol, yCol, zCol };
  if (A._pickFlash) _asmPickFlashSync(canvas, A._3dPick);
  if (A._scatterFlashRowId) requestAnimationFrame(() => { try { _asmPickMaybeFlash(canvas, _asmAnalyze._3dPick); } catch (_) {} });

  projected.forEach(p => {
    const color = p.override || (colorCol ? seriesColor(p.series) : _ASM_PALETTE[0]);
    ctx.fillStyle = color;
    ctx.strokeStyle = flInk('#0f172a');
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });

  // Point labels (front-to-back so nearer labels win when they overlap).
  if (A.show3DLabels) {
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let i = projected.length - 1; i >= 0; i--) {
      const p = projected[i];
      const txt = String(p.label || '');
      if (!txt) continue;
      ctx.lineWidth = 3;
      ctx.strokeStyle = dark ? 'rgba(15,23,42,0.85)' : 'rgba(255,255,255,0.85)';
      ctx.strokeText(txt, p.sx + 8, p.sy);   // halo for legibility over the surface
      ctx.fillStyle = dark ? flDk('#e2e8f0') : '#334155';
      ctx.fillText(txt, p.sx + 8, p.sy);
    }
  }

  // -- Legend (for series + surface) --
  if (colorCol || targetFit) {
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'left';
    let lx = 14, ly = 18;
    if (colorCol) {
      seriesNames.forEach(name => {
        ctx.fillStyle = seriesColor(name);
        ctx.fillRect(lx, ly - 8, 10, 10);
        ctx.fillStyle = flInk('#1e293b');
        ctx.fillText(name, lx + 16, ly);
        ly += 16;
      });
    }
    if (targetFit) {
      ctx.fillStyle = 'rgba(37, 99, 235, 0.45)';
      ctx.fillRect(lx, ly - 8, 10, 10);
      ctx.fillStyle = flInk('#1e293b');
      ctx.fillText(targetFit.slice
        ? flMsg('ui.aplt.model_slice', { p0: _ASM_MODEL_LABEL[targetFit.modelType] || targetFit.modelType, p1: targetFit.r2.toFixed(3) }, "Model slice ({{p0}}) · R² = {{p1}}")
        : flMsg('ui.aplt.fit_r2_3d', { p0: A.surfaceMode === 'plane' ? flMsg('ui.aplt.plane_3d', null, "Plane") : flMsg('ui.aplt.rsm', null, "RSM"), p1: targetFit.r2.toFixed(3) }, "{{p0}} fit · R² = {{p1}}"), lx + 16, ly);
    }
  }

  // -- Response colorbar (maps surface/floor color → Z) --
  if (targetFit && surfaceFit) _asm3DColorbar(ctx, (surfaceFit.slice || surfaceFit._sliceW > 0) && surfaceFit._colorRange ? { ...bounds, z: surfaceFit._colorRange } : bounds, W, H, zCol, dark, surfaceFit._sliceW);

  // -- XYZ orientation gizmo (top-right) — rotates with the camera so
  //    the user always knows which way each axis points.
  _asm3DDrawGizmo(ctx, cam, W, H, dark, xCol, yCol, zCol);

  _asmAttach3DInteraction(canvas);
  _asmRender3DStats(targetFit, xCol, yCol, zCol, points.length);
  _asmRender3DAnnotations();
}

// Shared height ramp cool(blue)→warm(orange) for t in [0,1] — same mapping the
// surface patches use, so surface, floor contours and colorbar all agree.
function _asm3DRamp(t, sliceW) {
  t = Math.max(0, Math.min(1, t));
  // Model slice uses the Contour's scale, so overhead it reads as the same map.
  // sliceW (0..1) mixes the two scales while a surface switch morphs between them.
  if (sliceW == null) sliceW = (_asmAnalyze && _asmAnalyze.surfaceMode === 'slice') ? 1 : 0;
  const warm = [
    Math.round(40  + 215 * t),
    Math.round(100 + 70  * (1 - Math.abs(t - 0.5) * 2)),
    Math.round(255 - 185 * t),
  ];
  if (sliceW <= 0) return warm;
  const vir = _asmContourColor(t).match(/\d+/g).map(Number);
  if (sliceW >= 1) return vir;
  return warm.map((c, i) => Math.round(c + (vir[i] - c) * sliceW));
}

// Project the fitted surface's iso-response contours onto the base plane
// (z = floor). Marching squares over a predict() grid; each segment endpoint is
// projected through the 3D camera at the floor height, so the contour map sits
// correctly under the surface as the scene rotates.
function _asm3DFloorContours(ctx, fit, bounds, project) {
  const N = 40;
  const x0 = bounds.x[0], x1 = bounds.x[1], y0 = bounds.y[0], y1 = bounds.y[1], zFloor = bounds.z[0];
  const grid = new Float64Array(N * N);
  let gmin = Infinity, gmax = -Infinity;
  for (let iy = 0; iy < N; iy++) {
    for (let ix = 0; ix < N; ix++) {
      const x = x0 + (x1 - x0) * (ix / (N - 1));
      const y = y0 + (y1 - y0) * (iy / (N - 1));
      const v = fit.predict(x, y);
      grid[iy * N + ix] = v;
      if (v < gmin) gmin = v; if (v > gmax) gmax = v;
    }
  }
  if (!(gmax > gmin)) return;
  const toScreen = (tx, ty) => project(x0 + (x1 - x0) * tx, y0 + (y1 - y0) * ty, zFloor);
  ctx.lineWidth = 0.9;
  const nLev = 8;
  for (let L = 1; L <= nLev; L++) {
    const lev = gmin + (gmax - gmin) * (L / (nLev + 1));
    const [r, g, b] = _asm3DRamp((lev - gmin) / (gmax - gmin), fit._sliceW);
    ctx.strokeStyle = `rgba(${r},${g},${b},${(0.55 * (fit._fade == null ? 1 : fit._fade)).toFixed(3)})`;
    ctx.beginPath();
    for (let iy = 0; iy < N - 1; iy++) {
      for (let ix = 0; ix < N - 1; ix++) {
        const v00 = grid[iy*N+ix], v10 = grid[iy*N+ix+1], v11 = grid[(iy+1)*N+ix+1], v01 = grid[(iy+1)*N+ix];
        const c = (v00>lev?1:0)|(v10>lev?2:0)|(v11>lev?4:0)|(v01>lev?8:0);
        if (c === 0 || c === 15) continue;
        const ax = ix/(N-1), ay = iy/(N-1), bx = (ix+1)/(N-1), by = (iy+1)/(N-1);
        const ip = (a, va, bb, vb) => a + (lev - va) / (vb - va) * (bb - a);
        const eBot = () => [ip(ax,v00,bx,v10), ay], eTop = () => [ip(ax,v01,bx,v11), by];
        const eLft = () => [ax, ip(ay,v00,by,v01)], eRgt = () => [bx, ip(ay,v10,by,v11)];
        const segs = {1:[eBot,eLft],2:[eBot,eRgt],3:[eLft,eRgt],4:[eTop,eRgt],5:[eLft,eTop,eBot,eRgt],
          6:[eBot,eTop],7:[eLft,eTop],8:[eLft,eTop],9:[eBot,eTop],10:[eBot,eLft,eTop,eRgt],
          11:[eTop,eRgt],12:[eLft,eRgt],13:[eBot,eRgt],14:[eBot,eLft]}[c];
        if (!segs) continue;
        for (let s = 0; s < segs.length; s += 2) {
          const p1 = toScreen(...segs[s]()), p2 = toScreen(...segs[s+1]());
          ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy);
        }
      }
    }
    ctx.stroke();
  }
}

// Vertical colorbar keying the surface/floor color to the Z (response) value.
function _asm3DColorbar(ctx, bounds, W, H, zCol, dark, sliceW) {
  const bw = 12, bh = Math.min(160, H * 0.42), bx = W - 24, by = H * 0.5 - bh / 2;
  const zMin = bounds.z[0], zMax = bounds.z[1];
  const steps = 48;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const [r, g, b] = _asm3DRamp(t, sliceW);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(bx, by + bh * (1 - t) - bh / steps, bw, bh / steps + 1);
  }
  ctx.strokeStyle = dark ? flDk('#475569') : '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(bx, by, bw, bh);
  ctx.fillStyle = dark ? flDk('#cbd5e1') : '#475569';
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(zMax.toFixed(1), bx - 4, by);
  ctx.fillText(zMin.toFixed(1), bx - 4, by + bh);
  ctx.textBaseline = 'alphabetic';
}

// Small XYZ axis indicator drawn in the top-right corner of the 3D
// canvas. Reuses the camera rotation math so axes rotate in sync with
// the scene. Sorted by depth so the back axes draw first and the front
// axes overlay cleanly.
function _asm3DDrawGizmo(ctx, cam, W, H, dark, xCol, yCol, zCol) {
  const r = 22;                          // arrow length
  const pad = 18;                        // distance from corner
  const cx = W - pad - r - 6;
  const cy = pad + r + 6;
  const az = cam.azimuth   * Math.PI / 180;
  const el = cam.elevation * Math.PI / 180;
  const project = (vx, vy, vz) => {
    const rx =  vx * Math.cos(az) - vy * Math.sin(az);
    const ry =  vx * Math.sin(az) + vy * Math.cos(az);
    const rz =  vz;
    const ry2 = ry * Math.cos(el) - rz * Math.sin(el);
    const rz2 = ry * Math.sin(el) + rz * Math.cos(el);
    return { x: cx + rx * r, y: cy - rz2 * r, depth: ry2 };
  };
  const axes = [
    { v: [1, 0, 0], color: '#ef4444', label: 'X' },
    { v: [0, 1, 0], color: '#22c55e', label: 'Y' },
    { v: [0, 0, 1], color: '#3b82f6', label: 'Z' },
  ];
  ctx.save();
  // Background pill so axis arrows read against both light and dark plots
  ctx.beginPath();
  ctx.arc(cx, cy, r + 12, 0, Math.PI * 2);
  ctx.fillStyle   = dark ? 'rgba(31,41,55,0.88)' : 'rgba(248,250,252,0.92)';
  ctx.strokeStyle = dark ? flDk('#374151') : '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.fill();
  ctx.stroke();
  // Origin dot
  ctx.beginPath();
  ctx.arc(cx, cy, 2, 0, Math.PI * 2);
  ctx.fillStyle = dark ? flDk('#cbd5e1') : '#64748b';
  ctx.fill();
  // Sort axes back-to-front
  const projected = axes
    .map(a => ({ ...a, p: project(a.v[0], a.v[1], a.v[2]) }))
    .sort((a, b) => b.p.depth - a.p.depth);
  projected.forEach(a => {
    ctx.strokeStyle = a.color;
    ctx.fillStyle   = a.color;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(a.p.x, a.p.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(a.p.x, a.p.y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    // Label past the arrowhead in the same direction
    const dx = a.p.x - cx, dy = a.p.y - cy;
    const mag = Math.sqrt(dx * dx + dy * dy) || 1;
    const lx = a.p.x + (dx / mag) * 8;
    const ly = a.p.y + (dy / mag) * 8;
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = a.color;
    ctx.fillText(a.label, lx, ly);
  });
  ctx.restore();
}

