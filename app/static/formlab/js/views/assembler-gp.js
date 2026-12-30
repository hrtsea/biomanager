var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// GAUSSIAN PROCESS SURROGATE  (Phase 4 — docs/DOE_CONSTRAINTS_DOPTIMAL_PLAN.md)
// ------------------------------------------------------------
// A Gaussian process is a MODEL, not a design method. It sits exactly where the
// polynomial sits — what you fit to the results — which is why this is a swap
// inside the existing suggest-experiments loop rather than a new feature area.
// The loop already computes "acquisition = predicted improvement + uncertainty
// bonus"; all that changes is who supplies the prediction and the uncertainty.
//
// WHY BOTH MODELS STAY. A quadratic asserts the shape (a bowl or a saddle) and
// fits a handful of coefficients: strong assumption, few parameters, usable at
// the 8–16 runs a real formulation DOE has. A GP assumes only smoothness: weak
// assumption, effectively many parameters, needs feeding. At small N the
// polynomial is usually the better model, and — the part that matters in an ELN
// — it yields coefficients a chemist can write down and defend. A GP gives
// bands and no mechanism. So this is offered ALONGSIDE, gated on having enough
// runs to justify it, never as a silent replacement.
//
// The one thing a GP does strictly better: its uncertainty grows with distance
// from the data. Polynomial leverage says "how well-determined are the
// coefficients", which is silent about the model being the wrong SHAPE — a real
// bump a quadratic cannot represent yields error bars that are small and wrong.
// ============================================================

// Minimum runs before a GP is worth offering. Below this a fitted-hyperparameter
// GP has more freedom than the data can pin down and produces confident-looking
// bands built on very little — the same overreach the competitive note criticises.
const GP_MIN_RUNS = 20;

// ---- linear algebra ---------------------------------------------------------

// Cholesky: A = L·Lᵀ for symmetric positive-definite A. Returns null if the
// matrix is not PD, which is the caller's signal to add jitter and retry rather
// than to trust a NaN-laced result.
function _gpCholesky(A, n) {
  const L = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(s > 0) || !isFinite(s)) return null;
        L[i][i] = Math.sqrt(s);
      } else {
        L[i][j] = s / L[j][j];
      }
    }
  }
  return L;
}

// Solve A·x = b given the Cholesky factor L (forward then back substitution).
function _gpCholSolve(L, b, n) {
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

function _gpLogDetFromChol(L, n) {
  let s = 0;
  for (let i = 0; i < n; i++) s += Math.log(L[i][i]);
  return 2 * s;
}

// ---- kernel -----------------------------------------------------------------

// Squared-exponential (RBF) with ARD — one lengthscale PER factor. Per-factor
// lengthscales are what let the model say "viscosity varies fast with surfactant
// and slowly with water", which a single shared lengthscale cannot express and
// which is exactly the structure formulation data has.
function _gpKernel(xa, xb, ls, sigF2) {
  let d = 0;
  for (let j = 0; j < xa.length; j++) {
    const t = (xa[j] - xb[j]) / ls[j];
    d += t * t;
  }
  return sigF2 * Math.exp(-0.5 * d);
}

function _gpCovMatrix(X, ls, sigF2, sigN2) {
  const n = X.length;
  const K = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    K[i][i] = sigF2 + sigN2;
    for (let j = 0; j < i; j++) {
      const v = _gpKernel(X[i], X[j], ls, sigF2);
      K[i][j] = v; K[j][i] = v;
    }
  }
  return K;
}

// ---- fitting ----------------------------------------------------------------

// Negative log marginal likelihood. This is the quantity that chooses the
// hyperparameters: it balances fit against complexity on its own, which is why a
// GP does not need a separate validation split at these sample sizes.
function _gpNLML(X, y, ls, sigF2, sigN2) {
  const n = X.length;
  let K = _gpCovMatrix(X, ls, sigF2, sigN2);
  let L = _gpCholesky(K, n);
  // Jitter ladder: a near-duplicate pair of runs makes K numerically singular,
  // and formulation data has near-duplicates all the time (replicates).
  let jitter = 1e-10;
  while (!L && jitter < 1e-2) {
    for (let i = 0; i < n; i++) K[i][i] += jitter;
    L = _gpCholesky(K, n);
    jitter *= 10;
  }
  if (!L) return { nlml: Infinity, L: null, alpha: null };
  const alpha = _gpCholSolve(L, y, n);
  let quad = 0;
  for (let i = 0; i < n; i++) quad += y[i] * alpha[i];
  const nlml = 0.5 * quad + 0.5 * _gpLogDetFromChol(L, n) + 0.5 * n * Math.log(2 * Math.PI);
  return { nlml, L, alpha };
}

// Fit hyperparameters by coordinate descent on log-scale, from several starts.
// Deliberately not gradient-based: the gradients are easy to get subtly wrong,
// the parameter count is tiny (k + 2), and a wrong gradient fails silently by
// converging somewhere plausible. The plan flagged hyperparameter STABILITY, not
// the algebra, as the fiddly part — so this prefers robustness over speed.
function _gpFitHypers(X, y, opts) {
  const o = opts || {};
  const n = X.length, k = X[0].length;
  const starts = o.starts || 4;
  let best = null;

  // Deterministic: the same runs must always yield the same recommendation, or
  // a user who re-opens the panel gets a different answer and trusts neither.
  let seed = 20260721 >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  for (let st = 0; st < starts; st++) {
    // log-space parameters: [log ls_1..k, log sigF2, log sigN2]
    const p = new Array(k + 2);
    for (let j = 0; j < k; j++) p[j] = Math.log(0.25 + rnd() * 1.0);
    p[k] = Math.log(0.5 + rnd());          // signal variance (y is standardised)
    p[k + 1] = Math.log(0.01 + rnd() * 0.1); // noise
    const evalAt = (q) => {
      const ls = q.slice(0, k).map(Math.exp);
      return _gpNLML(X, y, ls, Math.exp(q[k]), Math.exp(q[k + 1])).nlml;
    };
    let cur = evalAt(p);
    let step = 1.0;
    for (let sweep = 0; sweep < 60 && step > 1e-3; sweep++) {
      let improved = false;
      for (let d = 0; d < p.length; d++) {
        for (const dir of [+1, -1]) {
          const q = p.slice();
          q[d] += dir * step;
          // Keep parameters in a sane box: a lengthscale far larger than the
          // input range makes the model a constant, far smaller makes it
          // interpolate noise. Both are local optima worth refusing.
          if (d < k && (q[d] < Math.log(0.02) || q[d] > Math.log(20))) continue;
          if (d === k && (q[d] < Math.log(1e-3) || q[d] > Math.log(1e3))) continue;
          if (d === k + 1 && (q[d] < Math.log(1e-6) || q[d] > Math.log(10))) continue;
          const v = evalAt(q);
          if (v < cur - 1e-9) { cur = v; p[d] = q[d]; improved = true; break; }
        }
      }
      if (!improved) step *= 0.5;
    }
    if (!best || cur < best.nlml) {
      best = { nlml: cur, ls: p.slice(0, k).map(Math.exp), sigF2: Math.exp(p[k]), sigN2: Math.exp(p[k + 1]) };
    }
  }
  return best;
}

// ---- leave-one-out, in closed form ------------------------------------------
// A GP does not need n refits to get its LOO predictions. With α = K⁻¹y and the
// diagonal of K⁻¹ (Rasmussen & Williams, eq. 5.12):
//
//     μ_i^LOO = y_i − α_i / [K⁻¹]_ii
//
// So the honest generalisation estimate costs one extra set of triangular solves
// instead of refitting the model n times. This matters because it makes the GP
// directly comparable to the polynomial's LOO-CV R² — the same metric, both
// leave-one-out — rather than leaving the GP with no quality number at all.
//
// One caveat kept deliberately: the hyperparameters are those fitted on the FULL
// data, not re-fitted per fold. That is the standard treatment and is mildly
// optimistic; refitting per fold would cost the n fits this formula avoids.
function _gpLooR2(L, alpha, y, n) {
  // Diagonal of K⁻¹, one unit-vector solve per row.
  const e = new Float64Array(n);
  const invDiag = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    e.fill(0); e[i] = 1;
    const col = _gpCholSolve(L, e, n);
    invDiag[i] = col[i];
  }
  let ssRes = 0, mean = 0;
  for (let i = 0; i < n; i++) mean += y[i];
  mean /= n;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    if (!(Math.abs(invDiag[i]) > 1e-12)) return null;
    const looPred = y[i] - alpha[i] / invDiag[i];
    const d = y[i] - looPred;
    ssRes += d * d;
    const dt = y[i] - mean;
    ssTot += dt * dt;
  }
  if (!(ssTot > 0)) return null;
  return 1 - ssRes / ssTot;
}

// ---- public API -------------------------------------------------------------

// Fit a GP to (X, y). X is an array of raw factor vectors, y the responses.
// Returns a model with predict(x) -> { mean, sd } in the ORIGINAL response
// units, or null when there is not enough data to fit one honestly.
//
// Inputs are scaled to [0,1] per factor and the response standardised, so the
// hyperparameter search operates on comparable magnitudes regardless of whether
// a factor is measured in % or ppm.
function gpFit(X, y, opts) {
  const o = opts || {};
  if (!Array.isArray(X) || !Array.isArray(y) || X.length !== y.length) return null;
  const n = X.length;
  if (n < (o.minRuns == null ? 4 : o.minRuns)) return null;
  const k = X[0].length;
  if (!k) return null;

  const lo = new Array(k).fill(Infinity), hi = new Array(k).fill(-Infinity);
  X.forEach(row => row.forEach((v, j) => { if (v < lo[j]) lo[j] = v; if (v > hi[j]) hi[j] = v; }));
  const span = lo.map((v, j) => (hi[j] - v) || 1);
  const Xs = X.map(row => row.map((v, j) => (v - lo[j]) / span[j]));

  let mean = 0; y.forEach(v => mean += v); mean /= n;
  let sd = 0; y.forEach(v => sd += (v - mean) * (v - mean));
  sd = Math.sqrt(sd / Math.max(1, n - 1)) || 1;
  const ys = Float64Array.from(y.map(v => (v - mean) / sd));

  const hp = _gpFitHypers(Xs, ys, o);
  if (!hp) return null;
  const fit = _gpNLML(Xs, ys, hp.ls, hp.sigF2, hp.sigN2);
  if (!fit.L) return null;

  const scaleX = (x) => x.map((v, j) => (v - lo[j]) / span[j]);
  // Scale-free, so it is the SAME number the polynomial reports — computed on
  // the standardised response, but R² is invariant to that.
  const looR2 = _gpLooR2(fit.L, fit.alpha, ys, n);
  return {
    n, k, hypers: hp, nlml: fit.nlml, looR2,
    // Response scale, so callers can put the learned noise back into real units.
    yMean: mean, ySd: sd,
    // Everything an EXTERNAL predictor needs. A GP cannot be exported as an
    // equation — prediction requires the training data, the kernel and the
    // fitted hyperparameters — so the export ships exactly these and the ~15
    // lines of algebra that turn them into a prediction.
    exportData: {
      X: X.map(r => r.slice()), y: y.slice(),
      lo: lo.slice(), span: span.slice(),
      yMean: mean, ySd: sd,
      lengthscalesScaled: hp.ls.slice(),   // in the [0,1]-scaled input space
      sigF2: hp.sigF2, sigN2: hp.sigN2,
    },
    // Per-factor lengthscales, reported in INPUT units. This is the one piece of
    // interpretable structure a GP offers: a short lengthscale means the response
    // changes quickly along that factor. It is not a coefficient table, and must
    // not be presented as one.
    lengthscales: hp.ls.map((v, j) => v * span[j]),
    predict(x) {
      const xs = scaleX(x);
      const kv = new Float64Array(n);
      for (let i = 0; i < n; i++) kv[i] = _gpKernel(Xs[i], xs, hp.ls, hp.sigF2);
      let mu = 0;
      for (let i = 0; i < n; i++) mu += kv[i] * fit.alpha[i];
      const v = _gpCholSolve(fit.L, kv, n);
      let dot = 0;
      for (let i = 0; i < n; i++) dot += kv[i] * v[i];
      // Posterior variance. Clamped at 0: it is mathematically non-negative but
      // can go slightly negative through rounding, and a negative variance
      // downstream becomes a NaN standard deviation.
      const varS = Math.max(0, hp.sigF2 - dot);
      return { mean: mu * sd + mean, sd: Math.sqrt(varS) * sd };
    },
  };
}

// Should a GP be offered for this dataset? Kept as one predicate so the gate is
// stated once rather than re-decided at each call site.
function gpIsWorthwhile(n, k) {
  return n >= GP_MIN_RUNS && n >= 3 * (k || 1);
}
// Tooltip / toast length (CLAUDE.md: short, no reasons). gpGateReason keeps the full explanation for the model help.
function gpGateShort(n, k) {
  if (n < GP_MIN_RUNS) return `${flMsg('ui.agp.gate_short_min_runs', { p0: GP_MIN_RUNS, p1: n }, "Needs about {{p0}} runs; you have {{p1}}.")}`;
  if (n < 3 * (k || 1)) return `${flMsg('ui.agp.gate_short_factors', { p0: 3 * k, p1: k, p2: n }, "Needs {{p0}} runs for {{p1}} factors; you have {{p2}}.")}`;
  return '';
}
function gpGateReason(n, k) {
  if (n < GP_MIN_RUNS) return `${flMsg('ui.agp.gate_reason_min_runs', { p0: GP_MIN_RUNS, p1: n }, "A Gaussian process needs about {{p0}} runs before its uncertainty is trustworthy — you have {{p1}}. The polynomial model is the better choice at this size, and it also gives you coefficients you can defend.")}`;
  if (n < 3 * (k || 1)) return `${flMsg('ui.agp.gate_reason_factors', { p0: k, p1: 3 * k, p2: n }, "With {{p0}} factors, a Gaussian process wants at least {{p1}} runs — you have {{p2}}.")}`;
  return '';
}

// Wrap a GP in the same shape _statMultiRegression returns, so the Designer's
// prediction and active-learning code can consume either surrogate without
// knowing which it has. The acquisition loop ranks on `sd`, which is exactly
// where the two models differ in kind: leverage for the polynomial, posterior
// variance for the GP.
//
// `coeffs` and `terms` are deliberately EMPTY rather than faked. A GP has no
// coefficient table, and inventing one would destroy the property that makes
// the polynomial worth keeping — that a chemist can read the mechanism off it.
// Callers that render coefficients must branch on `isGp` and show the
// lengthscales instead, which say which factors matter without claiming to be
// an equation.
function gpAsModel(X, y, opts) {
  const g = gpFit(X, y, opts);
  if (!g) return null;
  return {
    isGp: true,
    n: g.n,
    coeffs: [],
    terms: [],
    lengthscales: g.lengthscales,
    nlml: g.nlml,
    looR2: g.looR2,
    exportData: g.exportData,
    // Measurement noise the model inferred, in RESPONSE units. This is the
    // closest thing a GP has to "how good is the fit" that is not ~1.00 by
    // construction, and it is directly meaningful: it is what the model
    // concluded about repeatability.
    noiseSd: Math.sqrt(g.hypers.sigN2) * g.ySd,
    predict: (xs) => g.predict(xs).mean,
    predictWithUncertainty: (xs) => {
      const r = g.predict(xs);
      // A GP's posterior sd is uncertainty about the MEAN. The spread of a new
      // observation additionally carries the learned noise, mirroring the
      // polynomial's σ_pred = σ̂·√(1+h). sigN2 is learned on the STANDARDISED
      // response, so it has to be scaled back or predSd comes out in the wrong
      // units entirely — small and wrong for any response not near unit variance.
      const noiseSd = Math.sqrt(g.hypers.sigN2) * g.ySd;
      return { mean: r.mean, sd: r.sd, predSd: Math.sqrt(r.sd * r.sd + (noiseSd * noiseSd)) };
    },
  };
}
