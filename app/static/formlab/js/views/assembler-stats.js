var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// ASSEMBLER — Statistics helpers (extracted from assembler.js)
// ------------------------------------------------------------
// Pure(ish) functions used by the Analyze workspace:
//   - Descriptive stats (mean, std, median, quartiles, ranks)
//   - p-value approximations (_normalCDF, _pFromT, Wilson-Hilferty)
//   - Significance starring + BH-FDR adjustment
//   - Single-variable fits: OLS, Poly2, Pearson, Spearman, LOESS
//   - Multi-variable: _statMultiRegression (+ SEs/t/p), LOOCV
//   - Response-surface fits: _statBilinear, _statRSM
//   - Inverse design helpers: _statSampleInputSpace,
//     _statSampleSimplex, _statGridSearch, _statPareto,
//     _statDesirability
//   - Matrix utilities: _mat3Inv, _solveLinear, _statInvertMatrix
//   - Clustering: _hclustOrder, _asmClusterOrder
//   - Color: _asmFadeColor
//
// Loaded BEFORE js/views/assembler.js so these functions exist by
// the time any UI code starts calling them. Functions are declared
// at top level, making them globally accessible to all subsequent
// scripts via the standard window namespace.
//
// _asmClusterOrder and _asmFadeColor technically reach into
// assembler.js state (_asmState.rows + asmCellVal), but that's OK
// — function bodies aren't executed at definition time, and by the
// time they're called (during user interaction) assembler.js has
// also loaded.
// ============================================================

function _statMean(xs) {
  if (!xs.length) return NaN;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}
function _statStd(xs) {
  if (xs.length < 2) return NaN;
  const m = _statMean(xs);
  const sq = xs.reduce((s, v) => s + (v - m) * (v - m), 0);
  return Math.sqrt(sq / (xs.length - 1));
}
function _statMedian(xs) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length, mid = Math.floor(n / 2);
  return n % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function _statQuartiles(xs) {
  if (xs.length < 4) return { q1: NaN, q3: NaN };
  const s = [...xs].sort((a, b) => a - b);
  return { q1: s[Math.floor(s.length * 0.25)], q3: s[Math.floor(s.length * 0.75)] };
}

// Normal CDF (Abramowitz & Stegun 26.2.17, ~7.5e-8 accuracy)
function _normalCDF(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804 * Math.exp(-x * x / 2);
  const p = d * t * (((((1.330274429 * t - 1.821255978) * t) + 1.781477937) * t - 0.356563782) * t + 0.319381530);
  return x > 0 ? 1 - p : p;
}
// Two-tailed p-value from t with df. Uses normal approximation for df > 30,
// and a basic incomplete-beta approximation otherwise — fine for screening.
function _pFromT(t, df) {
  const at = Math.abs(t);
  if (!Number.isFinite(at) || df < 1) return NaN;
  if (df > 30) return 2 * (1 - _normalCDF(at));
  // For small df, use a rough approximation: convert t → standard normal via Wilson–Hilferty-like correction.
  // Adequate for *,**,*** significance levels.
  const z = at * (1 - 1 / (4 * df));
  const sd = Math.sqrt(1 + at * at / (2 * df));
  return Math.max(0, Math.min(1, 2 * (1 - _normalCDF(z / sd))));
}
function _sigStars(p) {
  if (!Number.isFinite(p)) return '';
  if (p < 0.001) return '***';
  if (p < 0.01)  return '**';
  if (p < 0.05)  return '*';
  return '';
}

// Benjamini-Hochberg false-discovery-rate adjustment. Input is an array of
// raw p-values (with NaN allowed for missing). Returns an array of the
// same length with adjusted q-values. Standard step-up procedure with
// monotonicity enforcement.
function _bhAdjust(pVals) {
  const indexed = pVals.map((p, i) => ({ p, i, valid: Number.isFinite(p) }));
  const valid = indexed.filter(x => x.valid).sort((a, b) => a.p - b.p);
  const m = valid.length;
  const out = new Array(pVals.length).fill(NaN);
  if (m === 0) return out;
  // Step-up: traverse from largest p to smallest, propagating the min adj.
  let minAdj = 1.0;
  for (let i = m - 1; i >= 0; i--) {
    const rank = i + 1;
    const adj = Math.min(1, valid[i].p * m / rank);
    if (adj < minAdj) minAdj = adj;
    out[valid[i].i] = minAdj;
  }
  return out;
}

// Locally weighted linear regression (LOESS / LOWESS).
// At each query point x_q, fit a weighted linear regression on the nearest
// `bandwidth` fraction of points using tricube weights, then return ŷ(x_q).
// Bandwidth defaults to 0.5 (50% of points). Returns null if too few points.
function _statLOESS(xs, ys, bandwidth) {
  const n = xs.length;
  if (n < 4) return null;
  const bw = Math.max(0.15, Math.min(1.0, bandwidth || 0.5));
  const window = Math.max(3, Math.floor(bw * n));
  // For each query point in the x range, do a local weighted regression
  return (xQuery) => {
    // Find the `window` nearest x values
    const dists = xs.map((x, i) => ({ d: Math.abs(x - xQuery), i }));
    dists.sort((a, b) => a.d - b.d);
    const maxD = dists[window - 1].d || 1e-12;
    let sw = 0, swx = 0, swy = 0, swxx = 0, swxy = 0;
    for (let k = 0; k < window; k++) {
      const { d, i } = dists[k];
      const u = d / maxD;
      const w = Math.pow(1 - Math.pow(u, 3), 3);  // tricube
      const x = xs[i], y = ys[i];
      sw   += w;
      swx  += w * x;
      swy  += w * y;
      swxx += w * x * x;
      swxy += w * x * y;
    }
    const denom = sw * swxx - swx * swx;
    if (Math.abs(denom) < 1e-12) return swy / sw;
    const slope = (sw * swxy - swx * swy) / denom;
    const intercept = (swy - slope * swx) / sw;
    return intercept + slope * xQuery;
  };
}

// 95% CI on a Pearson r via Fisher's z-transform. Returns [lo, hi] or null
// when n < 4 (the SE is undefined for smaller samples).
function _rCI95(r, n) {
  if (!Number.isFinite(r) || !Number.isFinite(n) || n < 4) return null;
  // Clamp r away from ±1 so atanh is finite
  const rc = Math.max(-0.999999, Math.min(0.999999, r));
  const z = 0.5 * Math.log((1 + rc) / (1 - rc));  // atanh
  const se = 1 / Math.sqrt(n - 3);
  const zLo = z - 1.95996 * se;
  const zHi = z + 1.95996 * se;
  const lo = (Math.exp(2 * zLo) - 1) / (Math.exp(2 * zLo) + 1);
  const hi = (Math.exp(2 * zHi) - 1) / (Math.exp(2 * zHi) + 1);
  return [lo, hi];
}

// Inverse t-distribution at p=0.025 (two-tailed 95%) — Hill's approximation.
// Good to ~3 decimal places for df ≥ 3; returns 1.96 for very large df.
function _tCrit95(df) {
  if (df < 1) return Infinity;
  const z = 1.95996;
  if (df > 500) return z;
  return z + (z * z * z + z) / (4 * df);
}
// Convert a CSS color (#rgb / #rrggbb / rgb(...) / named primary palette
// entry) into an rgba string with the given alpha. Falls back to a
// reasonable gray if parsing fails.
function _asmFadeColor(color, alpha) {
  if (typeof color !== 'string') return `rgba(100, 116, 139, ${alpha})`;
  // #RGB / #RRGGBB
  let m = color.match(/^#([0-9a-f]{3})$/i);
  if (m) {
    const r = parseInt(m[1][0] + m[1][0], 16);
    const g = parseInt(m[1][1] + m[1][1], 16);
    const b = parseInt(m[1][2] + m[1][2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  m = color.match(/^#([0-9a-f]{6})$/i);
  if (m) {
    const r = parseInt(m[1].slice(0, 2), 16);
    const g = parseInt(m[1].slice(2, 4), 16);
    const b = parseInt(m[1].slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  m = color.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const parts = m[1].split(',').map(s => parseFloat(s.trim()));
    return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
  }
  return `rgba(100, 116, 139, ${alpha})`;
}

// Linear regression by Ordinary Least Squares.
// Returns { slope, intercept, r2, rmse, n, pSlope } or null if too few points.
function _statOLS(xs, ys) {
  if (xs.length !== ys.length || xs.length < 2) return null;
  const n = xs.length;
  const mx = _statMean(xs), my = _statMean(ys);
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const ssRes = ys.reduce((s, y, i) => { const f = intercept + slope * xs[i]; return s + (y - f) * (y - f); }, 0);
  const r2 = syy === 0 ? 1 : 1 - ssRes / syy;
  const rmse = Math.sqrt(ssRes / Math.max(1, n - 2));
  const seSlope = rmse / Math.sqrt(sxx);
  const tSlope = slope / (seSlope || 1e-12);
  return { slope, intercept, r2, rmse, n, pSlope: _pFromT(tSlope, n - 2) };
}

// Quadratic fit y = a + b·x + c·x²  via normal equations (3x3 inverse).
function _statPoly2(xs, ys) {
  if (xs.length < 3) return null;
  const n = xs.length;
  let Sx = 0, Sx2 = 0, Sx3 = 0, Sx4 = 0, Sy = 0, Sxy = 0, Sx2y = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i], x2 = x * x;
    Sx += x; Sx2 += x2; Sx3 += x2 * x; Sx4 += x2 * x2;
    Sy += y; Sxy += x * y; Sx2y += x2 * y;
  }
  // Solve [[n, Sx, Sx2],[Sx, Sx2, Sx3],[Sx2, Sx3, Sx4]] · [a, b, c] = [Sy, Sxy, Sx2y]
  const M = [[n, Sx, Sx2], [Sx, Sx2, Sx3], [Sx2, Sx3, Sx4]];
  const v = [Sy, Sxy, Sx2y];
  const inv = _mat3Inv(M);
  if (!inv) return null;
  const a = inv[0][0]*v[0] + inv[0][1]*v[1] + inv[0][2]*v[2];
  const b = inv[1][0]*v[0] + inv[1][1]*v[1] + inv[1][2]*v[2];
  const c = inv[2][0]*v[0] + inv[2][1]*v[1] + inv[2][2]*v[2];
  const my = _statMean(ys);
  const ssRes = ys.reduce((s, y, i) => { const f = a + b * xs[i] + c * xs[i] * xs[i]; return s + (y - f) * (y - f); }, 0);
  const ssTot = ys.reduce((s, y) => s + (y - my) * (y - my), 0);
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
  return { a, b, c, r2, n };
}
// PURE. { lin, quad } = each fit's R², when a curve explains clearly more than a straight line does, else null
// (dogfood 28 Dec: salt against viscosity read R² 0.03 with the line, 0.67 with a curve, and nothing said to look).
// Clearly: at least 0.15 more, p < 0.01 for the squared term, and three or more distinct x.
function _statCurveBeatsLine(xs, ys) {
  const n = xs.length;
  if (n < 6 || new Set(xs).size < 3) return null;
  const mx = _statMean(xs), h = Math.max(...xs.map(x => Math.abs(x - mx))) || 1, z = xs.map(x => (x - mx) / h);
  const l = _statOLS(z, ys), q = _statPoly2(z, ys);
  if (!l || !q || !(q.r2 - l.r2 >= 0.15)) return null;
  const F = (q.r2 - l.r2) / Math.max(1e-12, (1 - q.r2) / (n - 3));
  return _statFToP(F, 1, n - 3) < 0.01 ? { lin: l.r2, quad: q.r2 } : null;
}
function _mat3Inv(m) {
  const [a,b,c] = m[0], [d,e,f] = m[1], [g,h,i] = m[2];
  const det = a*(e*i-f*h) - b*(d*i-f*g) + c*(d*h-e*g);
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1/det;
  return [
    [ (e*i-f*h)*inv, (c*h-b*i)*inv, (b*f-c*e)*inv ],
    [ (f*g-d*i)*inv, (a*i-c*g)*inv, (c*d-a*f)*inv ],
    [ (d*h-e*g)*inv, (b*g-a*h)*inv, (a*e-b*d)*inv ],
  ];
}

// Pearson correlation
function _statPearson(xs, ys) {
  if (xs.length !== ys.length || xs.length < 2) return null;
  const n = xs.length;
  const mx = _statMean(xs), my = _statMean(ys);
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxx += dx*dx; syy += dy*dy; sxy += dx*dy;
  }
  if (sxx === 0 || syy === 0) return null;
  const r = sxy / Math.sqrt(sxx * syy);
  const t = r * Math.sqrt((n - 2) / Math.max(1e-12, 1 - r * r));
  return { r, p: _pFromT(t, n - 2), n };
}
// Spearman = Pearson on ranks. Ties get fractional ranks.
function _ranks(xs) {
  const sorted = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const r = new Array(xs.length);
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j+1].v === sorted[i].v) j++;
    const rk = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[sorted[k].i] = rk;
    i = j + 1;
  }
  return r;
}
function _statSpearman(xs, ys) {
  if (xs.length !== ys.length || xs.length < 2) return null;
  return _statPearson(_ranks(xs), _ranks(ys));
}

// Hierarchical clustering (average linkage / UPGMA) on a distance matrix.
// Returns the order in which the original indices appear as leaves of the
// dendrogram — adjacent indices in the output correspond to nearby leaves,
// which makes correlated variables sit next to each other when used to
// permute heatmap rows/columns.
function _hclustOrder(D) {
  const N = D.length;
  if (N <= 1) return [...Array(N).keys()];
  if (N === 2) return [0, 1];
  // Active clusters, each tracking its member-leaf indices.
  let clusters = Array.from({ length: N }, (_, i) => ({ members: [i], leaves: [i] }));
  while (clusters.length > 1) {
    let bestD = Infinity, bi = 0, bj = 1;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        // Average linkage: mean pairwise distance across members
        let sum = 0, count = 0;
        for (const a of clusters[i].members) {
          for (const b of clusters[j].members) {
            sum += D[a][b]; count++;
          }
        }
        const avg = sum / count;
        if (avg < bestD) { bestD = avg; bi = i; bj = j; }
      }
    }
    // Orient the merge so the more-similar endpoints face each other.
    // Compare each pairing of edges: (left.last↔right.first) vs (left.last↔right.last) etc.
    const L = clusters[bi].leaves, R = clusters[bj].leaves;
    const pairs = [
      { o: [...L, ...R], d: D[L[L.length-1]][R[0]] },
      { o: [...L, ...R.slice().reverse()], d: D[L[L.length-1]][R[R.length-1]] },
      { o: [...L.slice().reverse(), ...R], d: D[L[0]][R[0]] },
      { o: [...L.slice().reverse(), ...R.slice().reverse()], d: D[L[0]][R[R.length-1]] },
    ];
    pairs.sort((a, b) => a.d - b.d);
    const merged = {
      members: [...clusters[bi].members, ...clusters[bj].members],
      leaves: pairs[0].o,
    };
    clusters.splice(bj, 1);
    clusters[bi] = merged;
  }
  return clusters[0].leaves;
}

// Build a distance matrix D[i][j] = 1 − |r| from the given columns'
// values across rows, then return the hclust-ordered index permutation.
// fn is the correlation function (_statPearson | _statSpearman).
// NB: reaches into _asmState.rows + asmCellVal from assembler.js — fine
// because both exist by the time this is called from heatmap rendering.
function _asmClusterOrder(cols, fn) {
  const N = cols.length;
  if (N <= 2) return cols.map((_, i) => i);
  const values = cols.map(c => _asmState.rows.map(r => parseFloat(asmCellVal(r, c))));
  const D = Array.from({ length: N }, () => Array(N).fill(0));
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      const xs = [], ys = [];
      for (let k = 0; k < values[i].length; k++) {
        const a = values[i][k], b = values[j][k];
        if (Number.isFinite(a) && Number.isFinite(b)) { xs.push(a); ys.push(b); }
      }
      const res = fn(xs, ys);
      const d = res && Number.isFinite(res.r) ? 1 - Math.abs(res.r) : 1;
      D[i][j] = d; D[j][i] = d;
    }
  }
  return _hclustOrder(D);
}

// General Gaussian-elimination solver for A·x = b. Returns x or null.
function _solveLinear(A, b) {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let max = Math.abs(M[i][i]), pivot = i;
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(M[k][i]) > max) { max = Math.abs(M[k][i]); pivot = k; }
    }
    if (max < 1e-12) return null;
    if (pivot !== i) [M[i], M[pivot]] = [M[pivot], M[i]];
    for (let k = i + 1; k < n; k++) {
      const f = M[k][i] / M[i][i];
      for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
  }
  return x;
}

// Response Surface Methodology (second-order):
//   z = a + b·x + c·y + d·x·y + e·x² + f·y²
// Returns { coeffs, r2, n, stationary } or null if too few points / singular.
function _statRSM(xs, ys, zs) {
  if (xs.length !== ys.length || xs.length !== zs.length) return null;
  if (xs.length < 6) return null;
  const XtX = Array.from({ length: 6 }, () => Array(6).fill(0));
  const Xtz = Array(6).fill(0);
  for (let i = 0; i < xs.length; i++) {
    const row = [1, xs[i], ys[i], xs[i]*ys[i], xs[i]*xs[i], ys[i]*ys[i]];
    for (let r = 0; r < 6; r++) {
      Xtz[r] += row[r] * zs[i];
      for (let c = 0; c < 6; c++) XtX[r][c] += row[r] * row[c];
    }
  }
  const c = _solveLinear(XtX, Xtz);
  if (!c) return null;
  const [a, b, cc, d, e, f] = c;
  // Stationary point: gradient = 0
  //   ∂z/∂x = b + d·y + 2e·x = 0
  //   ∂z/∂y = cc + d·x + 2f·y = 0
  // Solve linear 2×2 system:
  //   [ 2e   d ] [x] = [-b]
  //   [  d  2f ] [y]   [-cc]
  let stationary = null;
  const stat = _solveLinear([[2*e, d], [d, 2*f]], [-b, -cc]);
  if (stat && Number.isFinite(stat[0]) && Number.isFinite(stat[1])) {
    const sx = stat[0], sy = stat[1];
    const sz = a + b*sx + cc*sy + d*sx*sy + e*sx*sx + f*sy*sy;
    // Classify via determinant of Hessian: H = 4ef - d²
    const detH = 4 * e * f - d * d;
    let kind = flMsg('ui.ast.saddle', null, "saddle");
    if (detH > 0) kind = e < 0 ? flMsg('ui.ast.maximum', null, "maximum") : flMsg('ui.ast.minimum', null, "minimum");
    stationary = { x: sx, y: sy, z: sz, kind };
  }
  const mz = _statMean(zs);
  let ssRes = 0, ssTot = 0;
  for (let i = 0; i < xs.length; i++) {
    const pred = a + b*xs[i] + cc*ys[i] + d*xs[i]*ys[i] + e*xs[i]*xs[i] + f*ys[i]*ys[i];
    ssRes += (zs[i] - pred) * (zs[i] - pred);
    ssTot += (zs[i] - mz)   * (zs[i] - mz);
  }
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
  return {
    coeffs: { intercept: a, x: b, y: cc, xy: d, x2: e, y2: f },
    predict: (x, y) => a + b*x + cc*y + d*x*y + e*x*x + f*y*y,
    r2, n: xs.length, stationary,
  };
}
// Bilinear plane fit (no curvature): z = a + b·x + c·y + d·x·y
// Falls back to simple plane z = a + b·x + c·y if the bilinear system is
// singular (e.g. X and Y are perfectly correlated, common in mixture DOE).
function _statBilinear(xs, ys, zs) {
  if (xs.length < 3) return null;
  const fit = (terms) => {
    const k = terms.length;
    const XtX = Array.from({ length: k }, () => Array(k).fill(0));
    const Xtz = Array(k).fill(0);
    for (let i = 0; i < xs.length; i++) {
      const row = terms.map(fn => fn(xs[i], ys[i]));
      for (let r = 0; r < k; r++) {
        Xtz[r] += row[r] * zs[i];
        for (let c = 0; c < k; c++) XtX[r][c] += row[r] * row[c];
      }
    }
    return _solveLinear(XtX, Xtz);
  };
  // Try full 4-param bilinear first
  let coeffs = xs.length >= 4
    ? fit([() => 1, (x) => x, (_, y) => y, (x, y) => x * y])
    : null;
  let predict, c;
  let degenerate = false;
  if (coeffs) {
    const [a, b, cc, d] = coeffs;
    c = { intercept: a, x: b, y: cc, xy: d };
    predict = (x, y) => a + b * x + cc * y + d * x * y;
  } else {
    // Fall back to simple plane (3-param) — survives mild collinearity.
    coeffs = fit([() => 1, (x) => x, (_, y) => y]);
    if (coeffs) {
      const [a, b, cc] = coeffs;
      c = { intercept: a, x: b, y: cc, xy: 0 };
      predict = (x, y) => a + b * x + cc * y;
      degenerate = true;
    } else {
      // X and Y are perfectly collinear (common in mixture DOE).
      // Fall back to 1D regression on whichever input correlates more with Z.
      const cx = _statPearson(xs, zs);
      const cy = _statPearson(ys, zs);
      const useX = !cy || (cx && Math.abs(cx.r) >= Math.abs(cy.r));
      const fit1 = _statOLS(useX ? xs : ys, zs);
      if (!fit1) return null;
      const a = fit1.intercept, b = fit1.slope;
      if (useX) {
        c = { intercept: a, x: b, y: 0, xy: 0 };
        predict = (x, _y) => a + b * x;
      } else {
        c = { intercept: a, x: 0, y: b, xy: 0 };
        predict = (_x, y) => a + b * y;
      }
      degenerate = true;
    }
  }
  const mz = _statMean(zs);
  let ssRes = 0, ssTot = 0;
  for (let i = 0; i < xs.length; i++) {
    const pred = predict(xs[i], ys[i]);
    ssRes += (zs[i] - pred) * (zs[i] - pred);
    ssTot += (zs[i] - mz)   * (zs[i] - mz);
  }
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
  return { coeffs: c, predict, r2, n: xs.length, degenerate };
}

// Multi-input multivariate regression with optional quadratic + interaction
// terms. xMatrix is an n×m array of input rows; y is the n-length response.
// modelType:
//   'linear'         → 1 + x1 + x2 + ... + xm                 (1+m params)
//   'quadratic'      → linear + x1² + ... + xm²               (1+2m params)
//   'quadratic-int'  → quadratic + all pairwise xi·xj          (1+2m+m(m-1)/2)
// Returns { coeffs, predict, r2, rmse, n, p, terms } or null if singular.
// ---- Shared model basis -----------------------------------------------------
// The term list and the design-row builder, factored out of _statMultiRegression
// so the D-optimal generator builds its model matrix from THE SAME code the
// fitter uses. If they drift, the generator optimises |XᵀX| for one model while
// the Designer fits another — the design would be optimal for a model nobody
// runs, and nothing would visibly break to reveal it.
//
// Term ORDER is part of the contract: coefficients are reported positionally
// against terms[], so reordering silently relabels every coefficient in the
// Designer's table. Intercept, then linear, then squares, then interactions.
function _statModelBasis(k, modelType) {
  // ---- Scheffé canonical polynomials (MIXTURE models) ------------------------
  // In a mixture the components sum to a constant, so they are linearly
  // dependent by construction: x₁ + … + x_k = 1. An ordinary polynomial is then
  // singular — the intercept IS the sum of the components, and each pure square
  // is recoverable from the cross-products. Scheffé's form removes exactly that
  // redundancy: no intercept, no pure squares, only the component terms and
  // their products. The coefficients read directly as blend effects (βᵢ is the
  // response at pure component i), which is also why chemists find them natural.
  if (modelType === 'scheffe-linear' || modelType === 'scheffe-quadratic' || modelType === 'scheffe-cubic') {
    const terms = [];
    for (let j = 0; j < k; j++) terms.push({ kind: 'mixLinear', i: j, label: `x${j+1}` });
    if (modelType !== 'scheffe-linear') {
      for (let j = 0; j < k; j++) {
        for (let m2 = j + 1; m2 < k; m2++) terms.push({ kind: 'mixInt', i: j, j: m2, label: `x${j+1}·x${m2+1}` });
      }
    }
    if (modelType === 'scheffe-cubic') {
      // "Special cubic": the three-way blends only. The full cubic also carries
      // xᵢxⱼ(xᵢ−xⱼ) terms, which cost many more runs for a shape real
      // formulation data rarely supports.
      for (let a = 0; a < k; a++) {
        for (let b = a + 1; b < k; b++) {
          for (let c = b + 1; c < k; c++) terms.push({ kind: 'mixCubic', i: a, j: b, m: c, label: `x${a+1}·x${b+1}·x${c+1}` });
        }
      }
    }
    const p = terms.length;
    const row = (xs) => terms.map(t => {
      if (t.kind === 'mixLinear') return xs[t.i];
      if (t.kind === 'mixInt') return xs[t.i] * xs[t.j];
      return xs[t.i] * xs[t.j] * xs[t.m];
    });
    return { terms, p, k, modelType, row, mixture: true };
  }

  const terms = [{ kind: 'intercept', label: '1' }];
  for (let j = 0; j < k; j++) terms.push({ kind: 'linear', i: j, label: `x${j+1}` });
  if (modelType === 'quadratic' || modelType === 'quadratic-int') {
    for (let j = 0; j < k; j++) terms.push({ kind: 'sq', i: j, label: `x${j+1}²` });
  }
  if (modelType === 'quadratic-int') {
    for (let j = 0; j < k; j++) {
      for (let m2 = j + 1; m2 < k; m2++) {
        terms.push({ kind: 'int', i: j, j: m2, label: `x${j+1}·x${m2+1}` });
      }
    }
  }
  const p = terms.length;
  const row = (xs) => {
    const out = new Array(p);
    let idx = 0;
    out[idx++] = 1;
    for (let j = 0; j < k; j++) out[idx++] = xs[j];
    if (modelType === 'quadratic' || modelType === 'quadratic-int') {
      for (let j = 0; j < k; j++) out[idx++] = xs[j] * xs[j];
    }
    if (modelType === 'quadratic-int') {
      for (let j = 0; j < k; j++) {
        for (let m2 = j + 1; m2 < k; m2++) out[idx++] = xs[j] * xs[m2];
      }
    }
    return out;
  };
  return { terms, p, k, modelType, row, mixture: false };
}

// Minimum runs an exactly-determined fit needs for this model. The D-optimal UI
// uses it to stop a user budgeting fewer runs than there are coefficients.
function _statModelMinRuns(k, modelType) { return _statModelBasis(k, modelType).p; }

// How many of a model's terms the data can tell apart. When the inputs total the same in every run (a formula at 100%),
// the intercept repeats the inputs and each square repeats the products: 4 components with squares and pairs are 15 terms
// written but 10 estimated. Counted as 15, the error had too few degrees of freedom and the 95% range came out a fifth
// too wide (dogfood 28 Dec). Only for inputs that repeat each other; otherwise every term counts.
function _statEstimableTerms(XtX, basis) {
  const p = basis.p;
  if (basis.mixture) return p;
  const rankOf = idx => {   // pivoted Cholesky on the scaled matrix; 1e-6 = a column 99.9999% explained by the others
    const d = idx.map(i => Math.sqrt(XtX[i][i]) || 0), n = idx.length;
    const G = idx.map((i, a) => idx.map((j, b) => (d[a] && d[b] ? XtX[i][j] / (d[a] * d[b]) : 0)));
    const left = new Set(idx.map((_, a) => a));
    let r = 0;
    while (left.size) {
      let k = -1;
      left.forEach(a => { if (k < 0 || G[a][a] > G[k][k]) k = a; });
      if (!(G[k][k] > 1e-6)) break;
      left.delete(k); r++;
      left.forEach(a => { const f = G[a][k] / G[k][k]; for (let b = 0; b < n; b++) if (b !== k) G[a][b] -= f * G[k][b]; });
    }
    return r;
  };
  const first = basis.terms.map((t, a) => (t.kind === 'intercept' || t.kind === 'linear' ? a : -1)).filter(a => a >= 0);
  if (rankOf(first) === first.length) return p;
  return Math.max(1, rankOf(basis.terms.map((_, a) => a)));
}

function _statMultiRegression(xMatrix, y, modelType) {
  if (!Array.isArray(xMatrix) || xMatrix.length === 0) return null;
  if (xMatrix.length !== y.length) return null;
  const n = xMatrix.length;
  const m = xMatrix[0].length;
  if (m < 1) return null;
  const basis = _statModelBasis(m, modelType);
  const terms = basis.terms;
  const p = basis.p;
  if (n < p) return null;   // under-determined
  // Fitted on centered, scaled inputs (each −1..1 across its runs), then written back in the real units. On raw values
  // the squares swamped the diagonal and the ridge below erased the curvature of any input far from zero: 70–90 °C,
  // an index of 95–115, 85–95 % water all fitted as a near-straight line (dogfood 19 Dec: R² 0.28 for a true 0.99).
  // A Scheffé model has no intercept to take up a shift, so its components are only scaled.
  const mid = Array(m).fill(0), half = Array(m).fill(1);
  for (let j = 0; j < m; j++) {
    const col = xMatrix.map(r => r[j]), lo = Math.min(...col), hi = Math.max(...col);
    if (!basis.mixture) mid[j] = (lo + hi) / 2;
    half[j] = (basis.mixture ? Math.max(Math.abs(lo), Math.abs(hi)) : (hi - lo) / 2) || 1;
  }
  const designRow = (xs) => basis.row(mid.map((c, j) => (xs[j] - c) / half[j]));
  // Normal equations: (XᵀX) · β = Xᵀy
  const XtX = Array.from({ length: p }, () => Array(p).fill(0));
  const Xty = Array(p).fill(0);
  for (let i = 0; i < n; i++) {
    const row = designRow(xMatrix[i]);
    for (let a = 0; a < p; a++) {
      Xty[a] += row[a] * y[i];
      for (let b = 0; b < p; b++) {
        XtX[a][b] += row[a] * row[b];
      }
    }
  }
  // Small ridge, so inputs that only repeat each other (rows that always total the same, an index beside the ingredients
  // it is worked out from) share the effect: fitted freely, the rounding between them set slopes of thousands per %.
  // The intercept is left free. A Scheffé blend holds its total by its form, so it needs only enough to solve.
  const rank = _statEstimableTerms(XtX, basis);   // before the ridge
  let traceMean = 0;
  for (let a = 0; a < p; a++) traceMean += XtX[a][a];
  traceMean /= p;
  const lambda = traceMean * (basis.mixture ? 1e-9 : 1e-5);
  for (let a = 0; a < p; a++) XtX[a][a] += terms[a].kind === 'intercept' ? 0 : lambda;
  let fitted = _solveLinear(XtX, Xty);
  if (!fitted) return null;
  // Once more from there: a real effect loses the ridge's bias, a repeat stays damped.
  fitted = _solveLinear(XtX, Xty.map((v, a) => v + (terms[a].kind === 'intercept' ? 0 : lambda * fitted[a]))) || fitted;
  // Each raw-unit coefficient as a combination of the fitted ones: (x−c)²/h² is x²/h² − 2cx/h² + c²/h².
  const toRaw = Array.from({ length: p }, () => Array(p).fill(0));
  const at = new Map(terms.map((t, a) => [`${t.kind}:${t.i ?? ''}:${t.j ?? ''}`, a]));
  const iLin = i => at.get(`linear:${i}:`);
  terms.forEach((t, a) => {
    const ci = mid[t.i], cj = mid[t.j], hi = half[t.i], hj = half[t.j];
    if (t.kind === 'intercept') toRaw[0][a] = 1;
    else if (t.kind === 'linear') { toRaw[a][a] = 1 / hi; toRaw[0][a] = -ci / hi; }
    else if (t.kind === 'sq') { const h2 = hi * hi; toRaw[a][a] = 1 / h2; toRaw[iLin(t.i)][a] = -2 * ci / h2; toRaw[0][a] = ci * ci / h2; }
    else if (t.kind === 'int') { const h2 = hi * hj; toRaw[a][a] = 1 / h2; toRaw[iLin(t.i)][a] = -cj / h2; toRaw[iLin(t.j)][a] = -ci / h2; toRaw[0][a] = ci * cj / h2; }
    else toRaw[a][a] = 1 / (hi * (t.j != null ? hj : 1) * (t.m != null ? half[t.m] : 1));
  });
  // Each term's coefficient at mid-range: what it does across the runs. A raw linear term next to a squared one is its
  // slope at zero, which ranks drivers wrong.
  const midCoeffs = fitted.map((v, a) => v * toRaw[a][a]);
  const coeffs = toRaw.map(r => r.reduce((sum, v, b) => sum + v * fitted[b], 0));
  // R² and residual variance
  const my = _statMean(y);
  let ssRes = 0, ssTot = 0;
  for (let i = 0; i < n; i++) {
    const row = designRow(xMatrix[i]);
    let yPred = 0;
    for (let a = 0; a < p; a++) yPred += row[a] * fitted[a];
    ssRes += (y[i] - yPred) * (y[i] - yPred);
    ssTot += (y[i] - my)    * (y[i] - my);
  }
  const r2   = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
  const dfR  = Math.max(1, n - rank);
  const rmse = Math.sqrt(ssRes / dfR);
  // Coefficient std errors / t-stats / p-values via σ²·diag((XᵀX)⁻¹).
  // Uses the *original* XtX (with ridge already added) so SEs are
  // slightly optimistic when the ridge bites, but for typical
  // well-conditioned designs the ridge is negligible.
  let SEs = null, tStats = null, pVals = null, midPVals = null;
  const inv = _statInvertMatrix(XtX);
  if (inv) {
    const sigma2 = rmse * rmse;
    const rawVar = i => toRaw[i].reduce((t, u, a) => t + (u ? u * toRaw[i].reduce((q, v, c) => q + inv[a][c] * v, 0) : 0), 0);
    SEs    = coeffs.map((_, i) => Math.sqrt(Math.max(0, sigma2 * rawVar(i))));
    tStats = coeffs.map((c, i) => (SEs[i] > 0 ? c / SEs[i] : NaN));
    pVals  = tStats.map(t => _statTToP(t, dfR));
    midPVals = fitted.map((v, a) => { const se = Math.sqrt(Math.max(0, sigma2 * inv[a][a])); return se > 0 ? _statTToP(v / se, dfR) : NaN; });
  }
  // Predictive uncertainty at a new input vector x via leverage:
  //   h(x) = xᵀ · (XᵀX)⁻¹ · x          (the design row's leverage)
  //   σ²_mean(x)  = σ̂² · h(x)          (uncertainty about the mean response)
  //   σ²_pred(x)  = σ̂² · (1 + h(x))     (uncertainty about a new observation)
  // For active-learning ranking, σ_mean is what theory uses (epistemic
  // variance). For displaying "where will the new measurement land",
  // σ_pred is what users want.
  const predictWithUncertainty = inv ? (xs) => {
    const row = designRow(xs);
    let yp = 0;
    for (let a = 0; a < p; a++) yp += row[a] * fitted[a];
    let h = 0;
    for (let a = 0; a < p; a++) {
      let acc = 0;
      for (let b = 0; b < p; b++) acc += inv[a][b] * row[b];
      h += row[a] * acc;
    }
    h = Math.max(0, h);                   // numerical safety
    const sigmaMean = rmse * Math.sqrt(h);
    const sigmaPred = rmse * Math.sqrt(1 + h);
    return { mean: yp, sd: sigmaMean, predSd: sigmaPred };
  } : null;
  // ---- Overall ANOVA (F-test of model significance + adjusted R²) ------
  // Partition the mean-corrected total SS (same ssTot the coefficient
  // t-tests use) into model + error:
  //   df_model = p − 1   (one df for the mean — the explicit intercept in
  //                        ordinary models, or the implicit constant carried
  //                        by the Scheffé linear terms in a mixture model)
  //   df_error = n − p    df_total = n − 1 = df_model + df_error
  // F = MS_model / MS_error tests H₀: all non-intercept coefficients are 0.
  // Adjusted R² uses df_error = n − p (our `p` INCLUDES the intercept, so it
  // is n−p, not the textbook n−k−1 written for k = predictors-sans-intercept).
  let anova = null;
  const dfModel = rank - 1;   // rank = p unless the inputs repeat each other
  const dfError = n - rank;
  if (dfModel >= 1 && dfError >= 1 && ssTot > 0) {
    const ssModel = Math.max(0, ssTot - ssRes);
    const msModel = ssModel / dfModel;
    const msError = ssRes / dfError;
    const F = msError > 1e-30 ? msModel / msError : NaN;
    const pF = Number.isFinite(F) ? _statFToP(F, dfModel, dfError) : NaN;
    const adjR2 = 1 - (1 - r2) * (n - 1) / dfError;
    anova = {
      ssModel, ssError: ssRes, ssTot,
      dfModel, dfError, dfTot: n - 1,
      msModel, msError, F, pF, adjR2,
    };
    // ---- Lack-of-fit test (only when the design has genuine replicates) --
    // Group runs with identical factor settings. Within-group scatter is
    // pure experimental error (model-free); the rest of the residual SS is
    // lack of fit. A large F_LOF = MS_LOF / MS_pure means the polynomial is
    // systematically missing curvature the replicates prove is real.
    //   SS_pure = Σ_groups Σ (y − ȳ_group)²      df_pure = n − (#unique pts)
    //   SS_LOF  = SS_error − SS_pure             df_LOF  = df_error − df_pure
    // Omitted gracefully when no point is replicated (df_pure = 0) or the
    // model saturates the unique points (df_LOF ≤ 0).
    const groups = new Map();
    for (let i = 0; i < n; i++) {
      // Round to tame floating-point noise so true replicates collide.
      const key = xMatrix[i].map(v => (+v).toPrecision(9)).join('|');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(y[i]);
    }
    let ssPure = 0, dfPure = 0;
    for (const ys of groups.values()) {
      if (ys.length < 2) continue;
      const gm = _statMean(ys);
      for (const v of ys) ssPure += (v - gm) * (v - gm);
      dfPure += ys.length - 1;
    }
    const dfLOF = dfError - dfPure;
    if (dfPure >= 1 && dfLOF >= 1) {
      const ssLOF = Math.max(0, ssRes - ssPure);
      const msLOF = ssLOF / dfLOF;
      const msPure = ssPure / dfPure;
      const Flof = msPure > 1e-30 ? msLOF / msPure : NaN;
      const pLof = Number.isFinite(Flof) ? _statFToP(Flof, dfLOF, dfPure) : NaN;
      anova.lackOfFit = {
        ssLOF, dfLOF, msLOF,
        ssPure, dfPure, msPure,
        F: Flof, pF: pLof,
      };
    }
  }
  return {
    coeffs,
    terms,
    predict: (xs) => {
      const row = designRow(xs);
      let yp = 0;
      for (let a = 0; a < p; a++) yp += row[a] * fitted[a];
      return yp;
    },
    predictWithUncertainty,
    r2, rmse, n, p, rank, modelType,
    SEs, tStats, pVals, midCoeffs, midPVals, dfR, anova,
  };
}

// Leave-one-out cross-validated R² — drops one observation at a time,
// refits, predicts the held-out point. Honest measure of generalisation.
// Closed-form leave-one-out CV for OLS via the PRESS identity: the LOO residual is
// e_i / (1 − h_ii), where h_ii is the leverage — so ONE fit + n leverage evals gives
// the same number as n refits, at O(n·p²) instead of O(n²·p²). Used by the learning
// curve, which evaluates LOO at many cumulative prefixes. Falls back to the brute
// _statLOOCV for models without leverage (GP / singular). The tiny ridge in
// _statMultiRegression makes this a hair approximate vs textbook OLS — negligible.
function _statLOOCVFast(xMatrix, y, modelType) {
  const n = xMatrix.length;
  if (n < 5) return null;
  const m = _statMultiRegression(xMatrix, y, modelType);
  if (!m || typeof m.predictWithUncertainty !== 'function' || !(m.rmse > 0)) {
    return _statLOOCV(xMatrix, y, modelType);
  }
  const my = _statMean(y);
  let ssRes = 0, ssTot = 0;
  for (let i = 0; i < n; i++) {
    const u = m.predictWithUncertainty(xMatrix[i]);
    let h = u.sd / m.rmse; h = h * h;                 // h_ii = (σ_mean / σ̂)²
    h = Math.min(0.9999, Math.max(0, h));             // guard 1/(1−h)
    const e = (y[i] - u.mean) / (1 - h);
    ssRes += e * e;
    ssTot += (y[i] - my) * (y[i] - my);
  }
  return ssTot === 0 ? 1 : 1 - ssRes / ssTot;
}

function _statLOOCV(xMatrix, y, modelType) {
  const n = xMatrix.length;
  if (n < 5) return null;
  const my = _statMean(y);
  let ssRes = 0, ssTot = 0;
  for (let i = 0; i < n; i++) {
    const trainX = xMatrix.filter((_, k) => k !== i);
    const trainY = y.filter((_, k) => k !== i);
    const fit = _statMultiRegression(trainX, trainY, modelType);
    if (!fit) return null;
    const yPred = fit.predict(xMatrix[i]);
    ssRes += (y[i] - yPred) * (y[i] - yPred);
    ssTot += (y[i] - my)    * (y[i] - my);
  }
  return ssTot === 0 ? 1 : 1 - ssRes / ssTot;
}

// ---- Inverse design (grid search) + Pareto frontier ----------------
// Generate candidate input vectors covering the input space. For ≤ 4
// inputs we use a full uniform grid; for higher dimensions we fall back
// to random sampling.
function _statSampleInputSpace(inputStats, targetCount) {
  const m = inputStats.length;
  if (m === 0) return [];
  if (m <= 4) {
    // Grid: pick per-axis points so that perAxis^m ≈ targetCount
    const perAxis = Math.max(3, Math.floor(Math.pow(targetCount, 1 / m)));
    const total = Math.pow(perAxis, m);
    const points = [];
    for (let p = 0; p < total; p++) {
      const xs = new Array(m);
      let t = p;
      for (let j = 0; j < m; j++) {
        const i = t % perAxis;
        t = Math.floor(t / perAxis);
        const s = inputStats[j];
        const span = s.max - s.min;
        xs[j] = perAxis === 1 ? s.min : s.min + (span * i) / (perAxis - 1);
      }
      points.push(xs);
    }
    return points;
  }
  // High-dimensional: random sampling
  const points = [];
  for (let p = 0; p < targetCount; p++) {
    points.push(inputStats.map(s => s.min + _statRand() * (s.max - s.min)));
  }
  return points;
}

// Deterministic PRNG for the candidate search.
//
// The search samples the input space randomly, so with Math.random() two
// presses of "Find optimal" returned two different "optimal" recipes — measured
// on the demo data, three consecutive runs gave three different answers. That
// makes a recommendation impossible to reproduce or to defend in a review, and
// it reads as a bug even though every answer was individually valid. Same rule
// the D-optimal generator already follows: identical inputs, identical output.
//
// Reseeded per search from the data itself, so changing the model, the targets
// or the rows genuinely changes the sample — it is reproducible, not frozen.
let _statSearchSeed = 12345;
function _statSeedSearch(seed) { _statSearchSeed = (seed >>> 0) || 12345; }
function _statRand() {
  _statSearchSeed = (_statSearchSeed * 1664525 + 1013904223) >>> 0;
  return _statSearchSeed / 4294967296;
}

// Sample one point uniformly from the (n-1)-simplex with the given
// total: i.e. n non-negative values summing to `total`. Standard
// "sorted uniforms" trick — pick n-1 uniforms, sort, take differences.
// Move a recipe onto a total without leaving its ranges: everything is clamped, then the gap is shared out in proportion
// to the room each one has. `pin` (an index) stays as it is. null when the ranges can't reach the total.
function _statRebalance(xs, lo, hi, total, pin) {
  const out = xs.map((v, i) => (i === pin ? v : Math.min(hi[i], Math.max(lo[i], v))));
  const gap = total - out.reduce((a, b) => a + b, 0);
  const room = out.map((v, i) => (i === pin ? 0 : gap > 0 ? hi[i] - v : v - lo[i]));
  const roomSum = room.reduce((a, b) => a + b, 0);
  if (Math.abs(gap) > roomSum + 1e-9) return null;
  return roomSum > 0 ? out.map((v, i) => v + gap * room[i] / roomSum) : out;
}

// The corners of the region the search may use, plus the observed runs. Mixture inputs: each vertex of the box cut by
// "sum = total" (every input but one at its low or high, that one filling the total inside its range). Other inputs: at
// their low and high. Capped so a wide model stays quick.
function _statSeedPoints(inputStats, mixtureMask, total, observed) {
  const n = inputStats.length, CAP = 4096, out = [];
  const mixIdx = [], freeIdx = [];
  inputStats.forEach((_, i) => ((mixtureMask && mixtureMask[i]) ? mixIdx : freeIdx).push(i));
  const lo = i => inputStats[i].min, hi = i => inputStats[i].max;
  let mixVerts = [[]];
  if (mixIdx.length && mixIdx.length <= 12) {
    mixVerts = [];
    const m = mixIdx.length, seen = new Set();
    for (let j = 0; j < m && mixVerts.length < CAP; j++) {
      const others = mixIdx.filter((_, k) => k !== j);
      for (let mask = 0; mask < (1 << others.length) && mixVerts.length < CAP; mask++) {
        const v = new Array(m);
        let sum = 0;
        others.forEach((idx, b) => { const k = mixIdx.indexOf(idx); v[k] = (mask >> b) & 1 ? hi(idx) : lo(idx); sum += v[k]; });
        const fill = total - sum;
        if (fill < lo(mixIdx[j]) - 1e-9 || fill > hi(mixIdx[j]) + 1e-9) continue;
        v[j] = fill;
        const key = v.map(x => x.toFixed(6)).join(',');
        if (!seen.has(key)) { seen.add(key); mixVerts.push(v); }
      }
    }
  } else if (mixIdx.length) mixVerts = [];
  const freeCorners = freeIdx.length <= 8 ? 1 << freeIdx.length : 0;
  for (const mv of mixVerts) {
    for (let mask = 0; mask < Math.max(1, freeCorners) && out.length < CAP; mask++) {
      const xs = new Array(n);
      mixIdx.forEach((idx, k) => { xs[idx] = mv[k]; });
      freeIdx.forEach((idx, b) => { xs[idx] = freeCorners ? ((mask >> b) & 1 ? hi(idx) : lo(idx)) : (lo(idx) + hi(idx)) / 2; });
      if (xs.every(Number.isFinite)) out.push(xs);
    }
  }
  (observed || []).forEach(row => {
    if (Array.isArray(row) && row.length === n && row.every(Number.isFinite) && out.length < CAP + 2000) out.push(row.slice());
  });
  return out;
}

function _statSampleSimplex(n, total) {
  if (n <= 1) return [total];
  const u = [];
  for (let i = 0; i < n - 1; i++) u.push(_statRand());
  u.sort((a, b) => a - b);
  const out = new Array(n);
  let prev = 0;
  for (let i = 0; i < n - 1; i++) {
    out[i] = (u[i] - prev) * total;
    prev = u[i];
  }
  out[n - 1] = (1 - prev) * total;
  return out;
}

// Score every candidate input vector against the active targets.
// Returns sorted-by-score (best first) list of { xs, preds, errors, score }.
//   - models[k]: fitted model for outputs[k]; .predict(xs) is the prediction
//   - targets[colKey]: { mode, val, val2 } where mode ∈ off|hit|min|max|range
//   - outRanges[k]: observed range of outputs[k] (for error normalization)
// Derringer-Suich-style desirability for a single output given a
// target spec. Returns d ∈ [0, 1]; 1 = perfectly meets target,
// 0 = far outside the acceptable band. Width parameters scale with
// the output's observed range so units don't matter.
// Minimize / maximize goals carry no threshold: val..val2 is the observed range and
// lower (higher) is better across it. "Brix as low as possible" used to be a ceiling
// set half a range BELOW anything measured, which scored every reachable recipe ~0
// and let it swamp the other targets (the drink: taste 6.2 at desirability 0.03).
function _statIsDirGoal(t) { return !!t && (t.mode === 'minimize' || t.mode === 'maximize'); }
// Where y sits for a direction goal: 1 = best observed end, 0 = worst.
function _statDirFrac(y, t) {
  const span = Math.max(1e-9, (+t.val2) - (+t.val));
  const f = t.mode === 'minimize' ? ((+t.val2) - y) / span : (y - (+t.val)) / span;
  return Math.max(0, Math.min(1, f));
}
// One verdict for a prediction against a target, shared by every ✓/≈/✗ in the
// Designer. pi = the 95% prediction-interval half-width.
function _statTargetStatus(t, y, pi) {
  if (!t || !t.mode || t.mode === 'off' || !Number.isFinite(y)) return null;
  if (_statIsDirGoal(t)) {
    const f = _statDirFrac(y, t);
    const s = f >= 0.75 ? 'yes' : f >= 0.5 ? 'near' : 'no';
    const end = t.mode === 'minimize' ? flMsg('ui.ast.dir_lowest', null, "lowest") : flMsg('ui.ast.dir_highest', null, "highest");
    // dir: a goal, not a limit, so it is never "missed" (dogfood 12 Dec: cost "min ↓" read ✗ and "1 of 3 targets met"
    // on a recipe that met both limits). The Designer marks it ↓ / ↑ and leaves it out of the count.
    return { s, dir: true, tip: s === 'yes' ? flMsg('ui.ast.tip_in_quarter', { p0: end }, "In the {{p0}} quarter of the measured range") : s === 'near' ? flMsg('ui.ast.tip_toward_half', { p0: end }, "Toward the {{p0}} half of the measured range") : flMsg('ui.ast.tip_far_from', { p0: end }, "Far from the {{p0}} measured values") };
  }
  const p = Math.max(0, pi || 0);
  // The optimizer stops on the line (5.998 for "≥ 6", shown as 6.00): a hair under counts as on it.
  const eps = 1e-3 * Math.max(1, Math.abs(+t.val || 0));
  const inRange = (t.mode === 'hit' && Math.abs(y - t.val) <= p) || (t.mode === 'min' && y >= t.val - eps)
    || (t.mode === 'max' && y <= t.val + eps) || (t.mode === 'range' && y >= t.val - eps && y <= t.val2 + eps);
  const near = !inRange && ((t.mode === 'hit' && Math.abs(y - t.val) <= 2 * p) || (t.mode === 'min' && t.val - y <= 2 * p)
    || (t.mode === 'max' && y - t.val <= 2 * p) || (t.mode === 'range' && Math.max(t.val - y, y - t.val2) <= 2 * p));
  const s = inRange ? 'yes' : near ? 'near' : 'no';
  return { s, tip: s === 'yes' ? flMsg('ui.ast.tip_met_pi', null, "Target met within 95% PI") : s === 'near' ? flMsg('ui.ast.tip_within_pi', null, "Within 2× PI of target") : flMsg('ui.ast.tip_outside_pi', null, "Outside target by more than 2× PI") };
}

function _statDesirability(y, target, range) {
  if (!target || target.mode === 'off') return 1;
  if (_statIsDirGoal(target)) return _statDirFrac(y, target);   // Derringer one-sided ramp over the observed range
  const r = Math.max(1e-9, range);
  switch (target.mode) {
    case 'hit': {
      // Gaussian falloff with width = 25% of observed range
      const tol = r * 0.25;
      const d = Math.exp(-Math.pow((y - target.val) / tol, 2));
      return Math.max(0, Math.min(1, d));
    }
    case 'min': {
      if (y >= target.val) return 1;
      // Linear fall to 0 over 50% of range below target
      return Math.max(0, 1 - (target.val - y) / (r * 0.5));
    }
    case 'max': {
      if (y <= target.val) return 1;
      return Math.max(0, 1 - (y - target.val) / (r * 0.5));
    }
    case 'range': {
      if (y >= target.val && y <= target.val2) return 1;
      const dist = y < target.val ? target.val - y : y - target.val2;
      return Math.max(0, 1 - dist / (r * 0.5));
    }
  }
  return 1;
}

// Standard normal PDF, complement to _statNormalCDF. Needed for the
// Expected Improvement acquisition function.
function _statNormalPDF(z) {
  return Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
}

// Active-learning acquisition for ONE output at a candidate point.
// Returns a "higher is better" score combining:
//   - exploit: improvement of the predicted mean μ toward the target
//   - explore: model's predictive uncertainty σ (always added)
// Per-target behavior:
//   - hit target value:   acquisition = -|μ-t| / max(σ, ε)   (closer + more uncertain wins)
//                                       + κ · σ              (uncertainty bonus)
//   - min ≤ t:            Expected Improvement (Jones et al.) with f_best = best observed
//                                       + κ · σ
//   - max ≥ t:            symmetric EI
//   - range [v1, v2]:     P(y ∈ [v1, v2]) under N(μ, σ²) + κ · σ
//   - off (no target):    pure σ — equivalent to v0 uncertainty sampling
// f_best for min/max comes from observed y values (yObs).
function _statALAcquisition(mu, sigma, target, fBest, range, kappa) {
  const k = kappa != null ? kappa : 1.5;
  const eps = Math.max(1e-9, (range || 1) * 1e-4);
  const s = Math.max(eps, sigma);
  if (!target || target.mode === 'off') {
    // Pure exploration — normalize by output range so multi-output sums make sense
    return s / Math.max(1e-9, range || 1);
  }
  let exploit = 0;
  if (target.mode === 'hit') {
    exploit = -Math.abs(mu - target.val) / Math.max(1e-9, range || 1);
  } else if (target.mode === 'min') {
    // We want low y. f_best is the BEST (lowest) observed.
    const z = ((fBest - mu) - 0) / s;          // improvement (in σ units)
    exploit = (fBest - mu) * _statNormalCDF(z) + s * _statNormalPDF(z);
    exploit /= Math.max(1e-9, range || 1);
  } else if (target.mode === 'max') {
    const z = (mu - fBest) / s;
    exploit = (mu - fBest) * _statNormalCDF(z) + s * _statNormalPDF(z);
    exploit /= Math.max(1e-9, range || 1);
  } else if (target.mode === 'minimize') {
    const z = (fBest - mu) / s;                // EI toward lower y
    exploit = (fBest - mu) * _statNormalCDF(z) + s * _statNormalPDF(z);
    exploit /= Math.max(1e-9, range || 1);
  } else if (target.mode === 'maximize') {
    const z = (mu - fBest) / s;                // EI toward higher y
    exploit = (mu - fBest) * _statNormalCDF(z) + s * _statNormalPDF(z);
    exploit /= Math.max(1e-9, range || 1);
  } else if (target.mode === 'range') {
    // Probability the new observation falls inside [v1, v2]
    const pHigh = _statNormalCDF((target.val2 - mu) / s);
    const pLow  = _statNormalCDF((target.val  - mu) / s);
    exploit = pHigh - pLow;
  }
  return exploit + k * (s / Math.max(1e-9, range || 1));
}

function _statGridSearch(opts) {
  const { inputs, outputs, models, inputStats, targets, outRanges, count, mixtureMask, mixtureTotal, scoreType, yLists } = opts;
  // Active-learning explore↔exploit weight (κ in UCB / the σ bonus). Higher = more
  // exploration (chase uncertainty); lower = more exploitation (refine the optimum).
  const kappa = (opts.kappa != null && Number.isFinite(opts.kappa)) ? opts.kappa : 1.5;
  // Reproducible sampling: the same setup must yield the same candidates, or
  // pressing Find optimal twice gives two different answers and neither can be
  // trusted. Derived from the setup so a real change still re-samples.
  {
    let h = 2166136261 >>> 0;
    const mix = (v) => { h ^= (Math.round((Number.isFinite(v) ? v : 0) * 1e4) | 0); h = Math.imul(h, 16777619) >>> 0; };
    mix(inputStats.length); mix(outputs.length); mix(count || 0);
    mix(mixtureTotal || 0);
    inputStats.forEach(st => { mix(st.min); mix(st.max); });
    outputs.forEach(c => {
      const t = targets[c.key] || {};
      mix((t.mode || 'off').length); mix(t.val); mix(t.val2);
    });
    (yLists || []).forEach(ys => { mix(ys.length); if (ys.length) { mix(ys[0]); mix(ys[ys.length - 1]); } });
    _statSeedSearch(h);
  }
  // Generate candidate points. If a mixture mask is provided, the masked inputs sum to mixtureTotal INSIDE their tested
  // ranges. They used to come from the whole 0–total simplex: with six ingredients none of the top 50 candidates was in
  // range, the sliders then clamped the pick, and the recipe shown was not the one scored. The plain simplex is left for
  // ranges that can't reach the total (a part of a recipe ticked as the mixture); other inputs sample over their range.
  let points;
  const hasMix = mixtureMask && mixtureMask.some(Boolean) && (mixtureTotal > 0);
  if (hasMix) {
    const N = count || 5000;
    const mixIdx    = [];
    const freeIdx   = [];
    mixtureMask.forEach((m, i) => { (m ? mixIdx : freeIdx).push(i); });
    const mixLo = mixIdx.map(i => inputStats[i].min), mixHi = mixIdx.map(i => inputStats[i].max);
    const reachable = mixLo.reduce((a, b) => a + b, 0) <= mixtureTotal && mixHi.reduce((a, b) => a + b, 0) >= mixtureTotal;
    points = [];
    for (let p = 0; p < N; p++) {
      const xs = new Array(inputStats.length);
      const simplex = (reachable && _statRebalance(mixLo.map((l, k) => l + _statRand() * (mixHi[k] - l)), mixLo, mixHi, mixtureTotal))
        || _statSampleSimplex(mixIdx.length, mixtureTotal);
      mixIdx.forEach((idx, k) => { xs[idx] = simplex[k]; });
      freeIdx.forEach(idx => {
        const s = inputStats[idx];
        xs[idx] = s.min + _statRand() * (s.max - s.min);
      });
      points.push(xs);
    }
  } else {
    points = _statSampleInputSpace(inputStats, count || 5000);
  }
  // Corners and the runs already made (dogfood 15 Dec): random draws alone rarely land on a corner of the ranges, and a
  // linear model's best recipe is always at one. "Pro found 6.06" sat below a run the user had made (6.20 predicted,
  // 6.40 measured). Every vertex of the allowed region and every observed run is scored with the draws.
  points = _statSeedPoints(inputStats, hasMix ? mixtureMask : null, mixtureTotal, opts.seedPoints).concat(points);
  const activeK = [];
  for (let k = 0; k < outputs.length; k++) {
    const t = targets[outputs[k].key];
    if (t && t.mode && t.mode !== 'off') activeK.push(k);
  }
  // ---- Active-learning mode ----
  // Different scoring loop: ranks candidates by acquisition function
  // (predicted improvement toward target + κ·σ uncertainty bonus).
  // When no targets are active, falls through to pure uncertainty
  // sampling (max σ) over the SELECTED outputs (or all outputs if
  // none selected). Returns the same { xs, preds, sigmas, score, … }
  // shape so the candidates panel can render it directly.
  if (scoreType === 'al') {
    // Pure-uncertainty mode includes all outputs the user picked;
    // exploit/exploit-explore mode focuses on the active-target ones,
    // but ALL outputs get their predictive σ computed so the user can
    // see uncertainty per output in the candidates table.
    const targetIndices = activeK.slice();
    const allOutIdx = outputs.map((_, k) => k);
    const scoringIdx = targetIndices.length ? targetIndices : allOutIdx;
    // Pre-compute observed best per output for EI direction
    const fBest = outputs.map((c, k) => {
      const ys = (yLists && yLists[k]) || [];
      const t = targets[c.key];
      if (!t || t.mode === 'off' || !ys.length) return 0;
      if (t.mode === 'min') return Math.min(...ys);
      if (t.mode === 'max') return Math.max(...ys);
      if (t.mode === 'minimize') return Math.min(...ys);
      if (t.mode === 'maximize') return Math.max(...ys);
      return 0;
    });
    const scored = new Array(points.length);
    for (let p = 0; p < points.length; p++) {
      const xs = points[p];
      const preds  = new Array(outputs.length);
      const sigmas = new Array(outputs.length);
      for (let k = 0; k < outputs.length; k++) {
        const m = models[k];
        if (m && m.predictWithUncertainty) {
          const r = m.predictWithUncertainty(xs);
          preds[k] = r.mean;
          sigmas[k] = r.sd;
        } else if (m) {
          preds[k] = m.predict(xs);
          sigmas[k] = NaN;
        } else {
          preds[k] = NaN; sigmas[k] = NaN;
        }
      }
      let acquisition = 0;
      if (targetIndices.length) {
        // MULTI-RESPONSE combination — desirability-weighted, not a plain sum.
        // A plain sum lets an already-satisfied but noisy output hijack the pick
        // via its κ·σ term. Instead, weight each output's acquisition by how far
        // it is from its target (1 − desirability), normalised to sum to 1, so
        // the combined score is dominated by the output currently LIMITING
        // overall desirability. Weights summing to 1 means a single target
        // reduces exactly to the previous EI+κσ (no behaviour change), and the
        // acquisition scale stays per-output (not K×) across candidates.
        const gaps = scoringIdx.map(k => {
          const range = Math.max(1e-9, outRanges[k] || 1);
          return 1 - _statDesirability(preds[k], targets[outputs[k].key], range);
        });
        const gapSum = gaps.reduce((s, g) => s + g, 0);
        const equal = gapSum < 1e-9;   // every targeted output already satisfied here → weight evenly
        scoringIdx.forEach((k, i) => {
          const range = Math.max(1e-9, outRanges[k] || 1);
          const w = equal ? (1 / scoringIdx.length) : (gaps[i] / gapSum);
          acquisition += w * _statALAcquisition(preds[k], sigmas[k], targets[outputs[k].key], fBest[k], range, kappa);
        });
      } else {
        // Pure-uncertainty mode (no targets): sum σ over the selected outputs.
        for (const k of scoringIdx) {
          const range = Math.max(1e-9, outRanges[k] || 1);
          acquisition += _statALAcquisition(preds[k], sigmas[k], targets[outputs[k].key], fBest[k], range, kappa);
        }
      }
      // Keep "score" semantics consistent with other modes (lower =
      // better) so the existing candidates table sorts correctly:
      // store negated acquisition as score, real value as `acq`.
      scored[p] = { xs, preds, sigmas, errors: [], score: -acquisition, acq: acquisition, activeK: scoringIdx };
    }
    // Acquisition already discriminates continuously, so no tie-break is needed.
    scored.sort((a, b) => a.score - b.score);
    return scored;
  }

  if (activeK.length === 0) return [];
  const useDesirability = scoreType === 'desirability';
  const marginCap = outputs.map((c, k) => {
    const ys = (yLists && yLists[k]) || [];
    if (!ys.length) return null;
    return { hi: Math.max(...ys), lo: Math.min(...ys) };
  });
  const scored = new Array(points.length);
  for (let p = 0; p < points.length; p++) {
    const xs = points[p];
    const preds = new Array(outputs.length);
    for (let k = 0; k < outputs.length; k++) {
      preds[k] = models[k] ? models[k].predict(xs) : NaN;
    }
    const errors = new Array(outputs.length).fill(0);
    let scoreSq = 0;
    let hardSq = 0, dirSq = 0, nDir = 0;   // spec targets (hit, ≥, ≤, range) vs lowest / highest goals
    let dProd = 1;   // for geometric-mean desirability
    let margin = 0;  // how far one-sided targets are cleared BY (tie-break only)
    let extrap = 0;  // how far predictions sit OUTSIDE anything observed
    for (const k of activeK) {
      const t = targets[outputs[k].key];
      const range = Math.max(1e-9, outRanges[k] || 1);
      const y = preds[k];
      let e = 0;
      if (!Number.isFinite(y)) e = 1e6;
      else if (t.mode === 'hit')   e = Math.abs(y - t.val) / range;
      else if (t.mode === 'min')   e = Math.max(0, t.val - y) / range;
      else if (t.mode === 'max')   e = Math.max(0, y - t.val) / range;
      else if (t.mode === 'range') e = Math.max(0, t.val - y, y - t.val2) / range;
      else if (t.mode === 'minimize') e = Math.max(0, y - t.val) / range;    // distance from the lowest measured
      else if (t.mode === 'maximize') e = Math.max(0, t.val2 - y) / range;   // distance from the highest measured
      errors[k] = e;
      scoreSq += e * e;
      if (_statIsDirGoal(t)) { dirSq += e * e; nDir++; } else hardSq += e * e;
      // Distance beyond the observed output range. Two candidates that both
      // satisfy the targets are not equally believable: one predicting just past
      // what you have measured is a modest step, one predicting far past it is
      // the model guessing where it has no data.
      const capX = marginCap[k];
      if (capX && Number.isFinite(y)) extrap += Math.max(0, y - capX.hi, capX.lo - y) / range;
      if (e === 0) {
        const cap = marginCap[k];
        if (t.mode === 'min') {
          const capped = cap ? Math.min(y, cap.hi) : y;
          margin += Math.max(0, capped - t.val) / range;
        } else if (t.mode === 'max') {
          const capped = cap ? Math.max(y, cap.lo) : y;
          margin += Math.max(0, t.val - capped) / range;
        }
      }
      if (useDesirability) {
        const d = Number.isFinite(y) ? _statDesirability(y, t, range) : 0;
        dProd *= d;
      }
    }
    // Sorting key: always smaller = better. For desirability mode, the
    // "score" we sort by is (1 − D^(1/k)) so that the Pareto / candidate
    // table keeps its lower-is-better semantics, but we also stash the
    // desirability value itself for display.
    const desir = useDesirability ? Math.pow(Math.max(0, dProd), 1 / activeK.length) : null;
    // A spec target comes before a lowest / highest goal (Dan, 29 Nov: "cost lowest" with contrast ≥ 0.955 and scrub
    // ≥ 450 recommended 0.948 and 401, both missed, because one sum let the cheaper recipe win). With both kinds set, a
    // recipe that meets every spec scores 0–1 by its goals; one that misses scores 1 + its miss, so it never ranks above.
    const nHard = activeK.length - nDir;
    const sortScore = useDesirability ? (1 - desir)
      : (nHard && nDir) ? (hardSq > 1e-12 ? 1 + Math.sqrt(hardSq) : Math.sqrt(dirSq / nDir))
      : Math.sqrt(scoreSq);
    scored[p] = { xs, preds, errors, score: sortScore, desir, margin, extrap, activeK };
  }
  // Score first (lower = better), then margin (higher = better). Without the
  // second key, candidates that all satisfy a one-sided target tie at 0 and
  // arrive in whatever order the search happened to generate them.
  scored.sort((a, b) =>
    (a.score - b.score)
    || ((b.margin || 0) - (a.margin || 0))
    || ((a.extrap || 0) - (b.extrap || 0)));
  return scored;
}

// Pareto-optimal subset over the given active-target indices.
// A candidate is non-dominated when no other candidate is ≤ on every
// active target's error AND strictly < on at least one. O(N²) — fine
// for the top-K we feed it.
// Standard normal CDF — Abramowitz & Stegun 26.2.17 polynomial
// approximation. Accurate to ~7.5e-8.
function _statNormalCDF(z) {
  if (z < -8) return 0;
  if (z >  8) return 1;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp(-z * z / 2);
  const p = d * t * ((((1.330274429*t - 1.821255978)*t + 1.781477937)*t - 0.356563782)*t + 0.319381530);
  return z >= 0 ? 1 - p : p;
}

// Two-tailed p-value for a t-statistic with df degrees of freedom.
// Uses the Wilson-Hilferty transform to convert t→Z, then evaluates
// the normal CDF. Accurate enough for ANOVA-style reporting.
function _statTToP(t, df) {
  if (!Number.isFinite(t) || df < 1) return NaN;
  if (df > 100) return 2 * (1 - _statNormalCDF(Math.abs(t)));
  const a = df - 0.5;
  const ts = (t * t) / df;
  const z  = t * (1 - 1 / (4 * a)) / Math.sqrt(1 + ts / (2 * a));
  return 2 * (1 - _statNormalCDF(Math.abs(z)));
}

// Natural log of the gamma function (Lanczos approximation, g=5, n=6).
// Building block for the regularized incomplete beta below, which the
// overall-ANOVA F-test needs. Accurate to ~1e-10 for x > 0.
function _statLogGamma(x) {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091,
             -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) { y += 1; ser += g[j] / y; }
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}

// Continued fraction for the incomplete beta function (Numerical Recipes
// "betacf"), evaluated with the modified Lentz algorithm.
function _statBetaCF(a, b, x) {
  const MAXIT = 300, EPS = 3e-12, FPMIN = 1e-300;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1;
  let d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

// Regularized incomplete beta I_x(a,b) — Numerical Recipes "betai".
function _statRegIncBeta(x, a, b) {
  if (!(x > 0)) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(_statLogGamma(a + b) - _statLogGamma(a) - _statLogGamma(b)
                      + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return bt * _statBetaCF(a, b, x) / a;
  return 1 - bt * _statBetaCF(b, a, 1 - x) / b;
}

// Upper-tail p-value for an F-statistic with (d1, d2) degrees of freedom:
//   P(F > f) = I_{d2/(d2 + d1·f)}(d2/2, d1/2)
// via the regularized incomplete beta — no small-df approximation error,
// so it is exact enough to cross-check against F-tables. Powers the
// overall-model F-test in the ANOVA panel.
function _statFToP(f, d1, d2) {
  if (!Number.isFinite(f) || f <= 0 || d1 < 1 || d2 < 1) return NaN;
  const x = d2 / (d2 + d1 * f);
  return _statRegIncBeta(x, d2 / 2, d1 / 2);
}

// Gauss-Jordan matrix inversion. Returns null on singular input.
// Used by _statMultiRegression to derive coefficient SEs from the
// diagonal of σ²·(XᵀX)⁻¹.
function _statInvertMatrix(A) {
  const n = A.length;
  // Augmented [A | I]
  const M = A.map((row, i) => {
    const aug = row.slice();
    for (let j = 0; j < n; j++) aug.push(i === j ? 1 : 0);
    return aug;
  });
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    }
    if (Math.abs(M[piv][i]) < 1e-12) return null;
    if (piv !== i) [M[i], M[piv]] = [M[piv], M[i]];
    const d = M[i][i];
    for (let c = 0; c < 2 * n; c++) M[i][c] /= d;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r][i];
      if (Math.abs(f) < 1e-14) continue;
      for (let c = 0; c < 2 * n; c++) M[r][c] -= f * M[i][c];
    }
  }
  return M.map(row => row.slice(n));
}

// Approximate inverse normal CDF (Beasley-Springer-Moro). Accurate to
// ~1e-9 in the central region, slightly looser in the tails. Needed for
// theoretical quantiles on a Q-Q plot of residuals.
function _statNormalInverseCDF(p) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return  Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pLow = 0.02425, pHigh = 1 - pLow;
  let q, r;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
  }
  if (p <= pHigh) {
    q = p - 0.5;
    r = q * q;
    return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
}

function _statPareto(candidates, activeK) {
  if (!candidates.length || !activeK || !activeK.length) return candidates.slice();
  const out = [];
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i];
    let dominated = false;
    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue;
      const b = candidates[j];
      let allLE = true, anyLT = false;
      for (const k of activeK) {
        if (b.errors[k] > a.errors[k] + 1e-12) { allLE = false; break; }
        if (b.errors[k] < a.errors[k] - 1e-12) anyLT = true;
      }
      if (allLE && anyLT) { dominated = true; break; }
    }
    if (!dominated) out.push(a);
  }
  return out;
}
