var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// DOE ANALYZE — DESIGNER (predictor + inverse design)
// ============================================================
// Extracted from assembler.js to keep that file maintainable.
// The Designer view: builds per-output regression models (linear /
// quadratic / +interactions), live slider prediction, diagnostics
// (LOOCV, Q-Q, residuals), coefficient + tornado views, model export
// (TSV / Python / R), and inverse design (target controls, mixture
// constraints, grid/random search, candidate ranking, active learning).
//
// All globals (vanilla <script> namespace): calls the stats engine in
// assembler-stats.js + shared _asmAnalyze helpers, and is invoked by
// _asmRenderAnalyze; references resolve at runtime regardless of order.
// ============================================================

// ---- Designer (predictor) view ------------------------------------

// Shared "significant digits" formatter for Designer values — 1 dp ≥ 100,
// 2 dp ≥ 1, else 3 dp; non-finite → em-dash. Single source of truth (the
// tornado axis + candidate-table formatters round differently on purpose).
function _asmSigDigits(v) {
  return Number.isFinite(v)
    ? (Math.abs(v) >= 100 ? v.toFixed(1) : (Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3)))
    : '—';
}

function _asmDesignerMainHtml() {
  return `
    ${typeof _asmDesignerReturnNavHtml === 'function' ? _asmDesignerReturnNavHtml() : ''}
    ${_asmViewTitleBarHtml('designer')}
    <div class="asm-designer-wrap" id="asm-designer-wrap"></div>
  `;
}

// ---- Pro gate (PROTOTYPE) ------------------------------------------
// The inverse-design / optimizer block is gated behind 'doe.optimizer'.
// Model fitting, predictions, uncertainty, diagnostics and export stay Free.
// Tier is server-authoritative (Supabase workspaces.tier) — no client override.
// Free-tier teaser (see it work, pay to act): once a target is set, run a quiet,
// real search on the user's own model and show what Pro FOUND: the predicted
// outputs against each target, and the recipe's ingredient names with the
// amounts hidden (placeholders; the real amounts never reach the page).
// Cached on the setup, so slider drags and re-renders don't re-search.
function _asmDesignerTeaserHtml(A) {
  const cache = A._designerCache;
  if (!cache || !Array.isArray(cache.outputs) || !cache.outputs.length) return '';
  const targets = A.designerTargets || {};
  const active = cache.outputs.map((c, k) => ({ c, k, t: targets[c.key] })).filter(o => o.t && o.t.mode && o.t.mode !== 'off');
  const card = (inner) => `<div class="asm-designer-prolock asm-designer-teaser" style="margin-top:8px;padding:14px;border-radius:8px">${inner}</div>`;
  const cta = `<button class="btn btn-primary btn-sm" onclick="proUpsell('doe.optimizer')">${flMsg('ui.asd.unlock_recipe', null, "Unlock the recipe with Pro")}</button>`;
  if (!active.length) {
    return card(`<div style="font-weight:600;font-size:13px">${flMsg('ui.asd.set_target_pro', null, "Set a target and Pro finds the recipe")}</div>
      <div style="margin:6px 0 10px;font-size:12px;color:var(--dk-muted, #64748b);line-height:1.5">${flMsg('ui.asd.teaser_pick_target', null, "Pick a <strong>Target</strong> for an output (hit a value, a minimum, a maximum or a range). Pro searches your model for the recipe that gets there, and you'll see what it found right here.")}</div>
      <button class="btn btn-secondary btn-sm" onclick="proUpsell('doe.optimizer')">${flMsg('ui.stk.whats_in_pro', null, "What's in Pro?")}</button>`);
  }
  const key = JSON.stringify([A.designerModelType, cache.inputs.map(c => c.key), active.map(o => [o.c.key, o.t]), (cache.xAll || []).length]);
  if (!A._designerTeaser || A._designerTeaser.key !== key) {
    let res = null;
    try { res = _asmDesignerRunSearch({ scoreType: 'rmse', count: 1500, quiet: true }); } catch (_) { res = null; }
    const best = res && res.candidates && res.candidates[0];
    // Keep only what the card shows (predictions + each target's PI half-width
    // at the found recipe); the recipe itself is dropped here, not stored.
    const pis = {};
    if (best) active.forEach(({ c, k }) => {
      const m = cache.models[k];
      pis[c.key] = (typeof _asmDesignerPiHalf === 'function' && m) ? _asmDesignerPiHalf(m, best.xs) : 0;
    });
    A._designerTeaser = { key, preds: best ? best.preds.slice() : null, pis, n: res && res.candidates ? res.candidates.length : 0 };
    // The best point is a run already made (dogfood 11 Dec: a 2x2 DOE's best corner was DOE-004, offered back as
    // "Pro found a recipe" and a free use spent on it). That run is the user's own: name it, nothing to unlock.
    const same = best ? _asmDesignerSameRun(cache, best.xs) : null;
    if (same) { A._designerTeaser.sameRun = same; A._designerTeaser.xs = best.xs.slice(); }
    // A recipe the user spent a free use on is theirs, the only case the amounts are kept.
    if (best && typeof flMeterHas === 'function' && flMeterHas('doe.optimizer', key)) A._designerTeaser.xs = best.xs.slice();
  }
  const T = A._designerTeaser;
  if (!T.preds) return card(`<div style="font-weight:600;font-size:13px">${flMsg('ui.asd.no_recipe_yet', null, "No recipe found for these targets yet")}</div>
    <div style="margin:6px 0 10px;font-size:12px;color:var(--dk-muted, #64748b)">${flMsg('ui.asd.try_looser', null, "Try a looser target or a simpler model.")}</div>${cta}`);
  const sig = v => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3));
  const tText = t => t.mode === 'hit' ? `= ${sig(t.val)}` : t.mode === 'min' ? `≥ ${sig(t.val)}` : t.mode === 'max' ? `≤ ${sig(t.val)}` : t.mode === 'minimize' ? 'lowest' : t.mode === 'maximize' ? 'highest' : `${sig(t.val)}–${sig(t.val2)}`;
  const rows = active.map(({ c, k, t }) => {
    const pred = T.preds[k], pi = T.pis[c.key] || 0;
    const st = _statTargetStatus(t, pred, pi), ok = !!st && st.s === 'yes', dir = !!st && st.dir;
    return `<div style="display:flex;justify-content:space-between;gap:10px;font-size:12px;padding:2px 0">
        <span>${esc(c.label)} <span style="color:var(--dk-faint, #94a3b8)">target ${tText(t)}</span></span>
        <span style="font-variant-numeric:tabular-nums"><strong>${sig(pred)}</strong> ${dir ? `<span style="color:var(--dk-muted, #64748b)">${t.mode === 'minimize' ? '↓' : '↑'}</span>` : ok ? '<span style="color:var(--dk-green-fg, #16a34a)">✓</span>' : '<span style="color:var(--dk-amber-fg, #b45309)">≈</span>'}</span>
      </div>`;
  }).join('');
  // Ingredient names only; the amounts are placeholders, never the values.
  const recipe = cache.inputs.map((c, i) => `<div style="display:flex;justify-content:space-between;gap:10px;font-size:12px;padding:1px 0">
      <span>${esc(c.label)}</span>${T.xs ? `<strong style="font-variant-numeric:tabular-nums">${sig(T.xs[i])}</strong>` : '<span class="asm-teaser-blur" aria-hidden="true">00.00</span>'}</div>`).join('');
  if (T.sameRun) return card(`<div style="font-weight:600;font-size:13px">${flMsg('ui.asd.best_run_in_range_pre', null, "Your best run is already in range: ")}${esc(T.sameRun)}</div>
    <div style="margin:6px 0 4px;font-size:12px;color:var(--dk-muted, #64748b)">${flMsg('ui.asd.no_better_recipe', null, "No other recipe in your ranges beats it on this model. Widen a range in Generate to look further.")}</div>
    <div class="asm-teaser-recipe" style="margin-top:6px">${recipe}</div>`);   // nothing to unlock: no Pro button here
  const meter = _asmDesignerMeterState(T);
  const left = meter ? `<span style="flex:1"></span><span style="font-weight:400;font-size:11px;color:var(--dk-muted, #64748b)">${meter.left === 1 ? flMsg('ui.asd.free_recipe_left', { n: meter.left }, "{{n}} free recipe left") : flMsg('ui.asd.free_recipes_left', { n: meter.left }, "{{n}} free recipes left")}</span>` : '';
  return card(`<div style="display:flex;align-items:center;gap:6px;font-weight:600;font-size:13px"><span class="fl-pro" aria-hidden="true"></span> ${T.xs ? (active.length === 1 ? flMsg('ui.asd.your_recipe_target', null, "Your recipe for this target") : flMsg('ui.asd.your_recipe_targets', null, "Your recipes for these targets")) : (active.length === 1 ? flMsg('ui.asd.pro_found_recipe', null, "Pro found a recipe for your target") : flMsg('ui.asd.pro_found_recipes', null, "Pro found a recipe for your targets"))}${left}</div>
    <div style="margin:8px 0 4px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.04em">${flMsg('ui.props.predicted', null, "Predicted")}</div>
    ${rows}
    <div style="margin:10px 0 4px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.04em">${flMsg('ui.asd.recipe', null, "Recipe")}</div>
    <div class="asm-teaser-recipe">${recipe}</div>
    <div style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">${meter ? meter.html : cta}
      ${meter && meter.note ? `<span style="font-size:11px;color:var(--dk-muted, #64748b)">${meter.note}</span>` : ''}
      <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${flMsg('ui.asd.searched_n', { n: T.n.toLocaleString() }, "Searched {{n}} candidate recipes on your model.")}</span></div>`);
}
// Free's metered Find optimal, for the teaser card. Null = no meter (a guided tour, or the meter isn't loaded): the plain upsell.
// A made run at the recipe's point (every input within 1% of its observed span, at least 0.05): its formula's name.
function _asmDesignerSameRun(cache, xs) {
  if (!cache || !Array.isArray(xs) || !Array.isArray(cache.xAll)) return null;
  const k = xs.length; if (!k) return null;
  const tol = [];
  for (let j = 0; j < k; j++) {
    const col = cache.xAll.map(r => r && r[j]).filter(Number.isFinite);
    const span = col.length ? Math.max(...col) - Math.min(...col) : 0;
    tol.push(Math.max(0.05, span * 0.01));
  }
  const i = cache.xAll.findIndex(r => Array.isArray(r) && r.length >= k && xs.every((v, j) => Number.isFinite(r[j]) && Math.abs(r[j] - v) <= tol[j]));
  if (i < 0) return null;
  const meta = (cache.runMeta || [])[i] || {}, id = meta.rowId || (cache.rowIds || [])[i];
  if (typeof db === 'undefined' || !id) return flMsg('ui.asd.a_run_you_made', null, "a run you made");
  const f = (db.formulations || []).find(x => x.id === id);
  if (f) return f.name || f.uid || flMsg('ui.asd.a_run_you_made', null, "a run you made");
  const r = (db.samples || []).find(x => x.id === id) || (db.batches || []).find(x => x.id === id);
  return r ? (r.uid || r.name || flMsg('ui.asd.a_run_you_made', null, "a run you made")) : flMsg('ui.asd.a_run_you_made', null, "a run you made");
}
function _asmDesignerMeterState(T) {
  if (typeof flMeterLeft !== 'function' || !T.preds || (typeof flIsTour === 'function' && flIsTour())) return null;
  const left = flMeterLeft('doe.optimizer'), limit = flMeterLimit('doe.optimizer');
  if (T.xs) return { left, html: `<button class="btn btn-secondary btn-sm fl-viewer-ok" onclick="_asmDesignerMeterReveal()">${flMsg('ui.asd.move_sliders', null, "Move sliders to this recipe")}</button>`, note: flMsg('ui.asd.reopen_free', null, "Reopening is free.") };
  if (left > 0) return { left, html: `<button class="btn btn-primary btn-sm fl-viewer-ok" onclick="_asmDesignerMeterReveal()">${flMsg('ui.asd.show_recipe', null, "Show this recipe")}</button>`, note: flMsg('ui.asd.uses_one_of', { limit }, "Uses 1 of your {{limit}}.") };
  return { left, html: `<button class="btn btn-primary btn-sm" onclick="proUpsell('doe.optimizer',{source:'meter_exhausted'})">${flMsg('ui.appscr.upgrade_pro', null, "Upgrade to Pro")}</button>`, note: flMsg('ui.asd.recipes_stay_open', { limit }, "Your {{limit}} recipes stay open. New targets need Pro.") };
}
// Same search as the teaser, so the recipe is the one its predictions describe. Spends the use only once the search found it.
function _asmDesignerMeterReveal() {
  const A = _asmAnalyze, T = A._designerTeaser;
  if (!T || !T.preds || typeof flMeterUse !== 'function') return;
  let res = null;
  try { res = _asmDesignerRunSearch({ scoreType: 'rmse', count: 1500, quiet: true }); } catch (_) { res = null; }
  const best = res && res.candidates && res.candidates[0];
  if (!best) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.message.toast.5700cf5b66", { defaultValue: "No recipe found for these targets." }) : ('No recipe found for these targets.'))); return; }
  if (!flMeterUse('doe.optimizer', T.key)) { proUpsell('doe.optimizer', { source: 'meter_exhausted' }); return; }
  res.inputs.forEach((c, i) => { A.designerSliders[c.key] = best.xs[i]; });
  A._designerBestRecipe = { fresh: true, score: best.score, desir: best.desir, scoreType: 'rmse' };
  A._designerTeaser = null;   // redrawn with the amounts
  _asmRenderDesigner();
  _asmDesignerFlashRecipe();
}
function _asmDesignerProLock(A) {
  const teaser = _asmDesignerTeaserHtml(A);
  if (teaser) return `
    <div class="asm-designer-section-title" style="margin-top:14px">${flMsg('ui.asd.inverse_design', null, "Inverse design")}
      <span class="fl-pro" aria-hidden="true" style="margin-left:6px"></span></div>${teaser}`;
  return `
    <div class="asm-designer-section-title" style="margin-top:14px">${flMsg('ui.asd.inverse_design', null, "Inverse design")}
      <span class="fl-pro" aria-hidden="true" style="margin-left:6px"></span></div>
    <div class="asm-designer-prolock" style="margin-top:8px;padding:16px 14px;border-radius:8px;text-align:center">
      <div style="font-size:22px;line-height:1"><span class="fl-pro" aria-hidden="true"></span></div>
      <div class="asm-designer-prolock-title" style="margin-top:6px;font-weight:600;font-size:13px">${flMsg('ui.asd.optimizer_pro', null, "Optimizer is a Pro feature")}</div>
      <div style="margin:6px auto 12px;max-width:280px;font-size:12px;color:var(--dk-muted, #64748b);line-height:1.5">
        ${flMsg('ui.asd.prolock_body', null, "<strong>Find optimal</strong>, <strong>Suggest next experiments</strong> (active learning) and desirability scoring turn your model into recommendations. Model fitting, predictions and diagnostics stay free.")}
      </div>
      <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap">
        <button class="btn btn-primary btn-sm" onclick="proUpsell('doe.optimizer')">${flMsg('ui.stk.whats_in_pro', null, "What's in Pro?")}</button>
      </div>
    </div>`;
}

// 95% prediction-interval half-width at a specific input vector.
//
// Polynomial: t · rmse · √(1 + 1/n) — CONSTANT across the space (the existing
// simplification; it ignores leverage).
// GP: 1.96 · predSd, which VARIES with xs. That variation is the entire reason
// to offer a GP — its uncertainty grows away from the data — so collapsing it to
// a constant band would throw away the thing being bought.
function _asmDesignerPiHalf(m, xs) {
  if (!m) return 0;
  if (m.isGp && typeof m.predictWithUncertainty === 'function') {
    const u = m.predictWithUncertainty(xs);
    return 1.96 * (u && Number.isFinite(u.predSd) ? u.predSd : 0);
  }
  return _tCrit95(Math.max(1, m.n - (m.rank || m.p))) * m.rmse * Math.sqrt(1 + 1 / m.n);
}

// Fitting a GP costs ~300 ms per output, and the Designer rebuilds its cache on
// every sidebar change — with six outputs that was ~1.8 s of frozen UI each
// time, which is what a user reads as "the app hung". The fit depends only on
// the data, so it is memoised: re-renders that do not change the numbers reuse
// the fit and cost nothing.
function _asmGpKey(X, y) {
  // Content signature. A collision would silently serve a model fitted to
  // different data, so position is mixed in as well as magnitude rather than
  // summing (which would collide on any reordering).
  let h = 2166136261 >>> 0;
  const mix = (v) => {
    h ^= (Math.round((Number.isFinite(v) ? v : 0) * 1e6) | 0);
    h = Math.imul(h, 16777619) >>> 0;
  };
  mix(X.length); mix(X[0] ? X[0].length : 0);
  for (let i = 0; i < X.length; i++) {
    const row = X[i];
    for (let j = 0; j < row.length; j++) mix(row[j] * (j + 1));
    mix(y[i] * (i + 1));
  }
  return h.toString(36);
}
function _asmGpCached(X, y) {
  const A = _asmAnalyze;
  if (!A._gpCache) A._gpCache = new Map();
  const key = _asmGpKey(X, y);
  if (A._gpCache.has(key)) return A._gpCache.get(key);
  const m = (typeof gpAsModel === 'function') ? gpAsModel(X, y) : null;
  A._gpCache.set(key, m);
  // Bounded — a stale eviction costs only a refit, never a wrong answer, since
  // the key is derived from the data itself.
  if (A._gpCache.size > 24) A._gpCache.delete(A._gpCache.keys().next().value);
  return m;
}

// Per-model help. The three polynomial forms previously shared one blurb that
// described Quad + Int regardless of the selection — telling a Linear user about
// response-surface curvature they are not fitting. Each now states its own
// trade-off: what it can see, and what it costs in runs.
//
// Collapsed to a lead sentence by default-open, using the same collapse helpers
// as the DOE generator so there is one mechanism rather than two.
function _asmDesignerModelHelpHtml(A) {
  const gp = _asmDesignerGpOn(A);
  const t = A.designerModelType;
  const TEXT = {
    linear: {
      lead: flMsg('ui.asd.help_linear_lead', null, "Main effects only — each input moves the output by a fixed amount."),
      more: ' ' + flMsg('ui.asd.help_linear_more', null, "Cheapest to fit and the most stable at low run counts, but it cannot see curvature (an optimum in the middle of a range) or interactions (two inputs that matter only together). If the residuals show a pattern, step up."),
    },
    quadratic: {
      lead: flMsg('ui.asd.help_quad_lead', null, "Main effects plus curvature on each input."),
      more: ' ' + flMsg('ui.asd.help_quad_more', null, "Adds an x² term per input, so it can find a peak or valley within a range. It still assumes the inputs act independently — no cross terms — so an effect that only appears when two inputs are high together will be missed."),
    },
    'quadratic-int': {
      lead: flMsg('ui.asd.help_quadint_lead', null, "Full response surface — curvature plus every two-way interaction."),
      more: ' ' + flMsg('ui.asd.help_quadint_more', null, "The most expressive polynomial here, and the usual choice for optimization. It also has the most coefficients, so it needs the most runs: keep the input count low or the fit becomes unstable."),
    },
  };
  const gpText = {
    lead: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.ui.object.df3253bc8d", { defaultValue: "Fits no fixed equation — it learns the shape from the data." }) : ('Fits no fixed equation — it learns the shape from the data.')),
    more: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.ui.object.20060feeae", { defaultValue: "Its prediction bands widen where you have not measured, which a polynomial cannot do. In exchange it needs more runs, and it reports lengthscales rather than coefficients, so there is no equation to write into a report." }) : (' Its prediction bands widen where you have not measured, which a polynomial cannot do. In exchange it needs more runs, and it reports lengthscales rather than coefficients, so there is no equation to write into a report.')),
  };
  const x = gp ? gpText : (TEXT[t] || TEXT['quadratic-int']);
  const open = (typeof _asmDoeOpen === 'function') ? _asmDoeOpen('designer-model', false) : false;
  return `<div data-doe-collapse="designer-model" class="asm-side-help asm-doe-collapse${open ? ' is-open' : ''}">
      ${esc(x.lead)}<span class="asm-doe-collapse-detail">${esc(x.more)}</span>
      <button type="button" data-doe-collapse-btn onclick="_asmDoeToggleOpen('designer-model', false)"
              style="border:none;background:none;color:var(--dk-blue-fg, #1d4ed8);text-decoration:underline;cursor:pointer;font-size:11px;padding:0 0 0 4px">${open ? flMsg('ui.doegen.less', null, "Less") : flMsg('ui.doegen.more', null, "More")}</button>
    </div>`;
}

// Search results belong to the MODEL that produced them. Switching models (or
// changing which columns are in the model) leaves candidates and a Recommended
// recipe on screen that a different model computed — and "Create formula" /
// "Send to Generate" sit one click away from that recipe, so it is a stale
// recommendation you can act on, not just a stale number.
//
// Cleared rather than silently recomputed: Find optimal is an explicit action,
// and re-running a ~1.5 s search (longer under a GP) because someone toggled a
// checkbox would be doing unasked-for work at exactly the wrong moment. The
// note says what happened so re-running is an obvious next step.
function _asmDesignerInvalidateSearch(reason) {
  const A = _asmAnalyze;
  if (!A) return;
  const had = (A.designerCandidates || []).length || A._designerBestRecipe;
  A.designerCandidates = [];
  A.designerShowCandidates = false;
  A._designerBestRecipe = null;
  A._designerVisibleCandidates = null;
  A._designerSearchStale = had ? (reason || flMsg('ui.asd.model_changed', null, "The model changed.")) : null;
}

// A GP fit blocks paint. For a big dataset that's ~1s+, so we render a
// "Fitting…" message first (one frame) THEN run the blocking fit + re-render —
// the deliberate 1-0-1 the user noticed. But for a SMALL DOE the fit is instant,
// so that flash is pure noise: render ONCE. Threshold on row count (GP is ~O(n³)).
// Either path preserves the right-pane scroll: capture it up front and re-arm
// _designerPendingScroll before each render, so a re-render doesn't re-capture
// from the momentarily rebuilt-but-not-yet-restored wrap and yank it to the top.
function _asmDesignerGpDefer() {
  const w = document.querySelector('#asm-analyze-overlay .asm-designer-wrap');
  const keep = w ? w.scrollTop : 0;
  const n = ((typeof _asmState !== 'undefined' && _asmState.rows) || []).length;
  if (n <= 40) {                       // fast fit — no perceptible freeze, skip the flash
    _asmAnalyze._designerPendingScroll = keep;
    _asmRenderAnalyze();
    return;
  }
  _asmAnalyze._gpFitting = true;
  _asmAnalyze._designerPendingScroll = keep;
  _asmRenderAnalyze();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    _asmAnalyze._gpFitting = false;
    _asmAnalyze._designerPendingScroll = keep;
    _asmRenderAnalyze();
  }));
}

// Why a GP can't be fitted to the data the Designer last fitted ('' when it can, or before any fit). Dogfood 11 Dec:
// with 4 runs the GP button lit up while the Linear model stayed fitted, so the button said one thing, the model another.
function _asmDesignerGpBlocked() {
  const c = _asmAnalyze && _asmAnalyze._designerCache;
  if (!c || typeof gpIsWorthwhile !== 'function' || typeof gpGateReason !== 'function') return '';
  const n = Math.max(0, ...((c.yLists || []).map(y => (y || []).length)));
  const k = (c.inputs || []).length;
  if (gpIsWorthwhile(n, k)) return '';
  return typeof gpGateShort === 'function' ? gpGateShort(n, k) : gpGateReason(n, k);
}

// Is the Gaussian process the model actually fitted? A GP chosen earlier falls back to the polynomial below its run
// gate, and the toggles must light the model in use (rerun 11 Dec: GP stayed lit while Linear was fitted).
function _asmDesignerGpOn(A) {
  return !!A && A.designerSurrogate === 'gp' && !(typeof _asmDesignerGpBlocked === 'function' && _asmDesignerGpBlocked());
}

function _asmDesignerSetModel(t) {
  if (t === 'gp') {
    const why = _asmDesignerGpBlocked();
    if (why) { if (typeof toast === 'function') toast(why); return; }
  }
  _asmDesignerInvalidateSearch(flMsg('ui.asd.stale_model', null, "Model changed — earlier candidates were found with the previous model."));
  if (t === 'gp') {
    _asmAnalyze.designerSurrogate = 'gp';
    _asmDesignerGpDefer();
    return;
  }
  _asmAnalyze.designerSurrogate = 'poly';
  _asmAnalyze.designerModelType = t;
  // Re-render the whole workspace (not just the main pane) so the
  // Model toggle buttons in the sidebar refresh their .on class —
  // _asmRenderDesigner only touches the main wrap.
  _asmRenderAnalyze();
}
function _asmDesignerToggle(kind, key, on) {
  const field = kind === 'input' ? 'designerInputs' : 'designerOutputs';
  const set = new Set(_asmAnalyze[field]);
  if (on) set.add(key); else set.delete(key);
  _asmAnalyze[field] = [...set];
  _asmDesignerInvalidateSearch(kind === 'input' ? flMsg('ui.asd.stale_inputs', null, "Inputs changed — earlier candidates were found over a different model.") : flMsg('ui.asd.stale_outputs', null, "Outputs changed — earlier candidates were found over a different model."));
  // Changing the inputs or outputs invalidates the GP cache, so this re-render
  // pays the SAME blocking fit as switching to the GP does (measured at 1.1-1.8 s
  // on 60 runs). Same two-frame handoff as the model switch — via the shared
  // helper so the right-pane scroll is preserved across both renders.
  if (_asmAnalyze.designerSurrogate === 'gp') {
    _asmDesignerGpDefer();
    return;
  }
  _asmRenderAnalyze();
}
function _asmDesignerClear(kind) {
  const field = kind === 'input' ? 'designerInputs' : 'designerOutputs';
  _asmAnalyze[field] = [];
  _asmDesignerInvalidateSearch(kind === 'input' ? flMsg('ui.asd.stale_inputs', null, "Inputs changed — earlier candidates were found over a different model.") : flMsg('ui.asd.stale_outputs', null, "Outputs changed — earlier candidates were found over a different model."));
  _asmRenderAnalyze();
}
function _asmDesignerSelectAllOutputs() {
  const isOut = typeof _asmColIsOutput === 'function' ? _asmColIsOutput : (c => c.key.startsWith('param:'));
  _asmAnalyze.designerOutputs = (_asmPctCols(_asmAnalyze)).filter(isOut).map(c => c.key);
  _asmDesignerInvalidateSearch(flMsg('ui.asd.stale_outputs', null, "Outputs changed — earlier candidates were found over a different model."));
  _asmRenderAnalyze();
}
// Auto-select inputs that actually vary across visible rows (relative
// range > 5% of mean). Drops constant ingredients that contribute no
// predictive information.
//
// It also drops COMPUTED (ƒx) columns whenever raw composition columns are
// available, because they are derived from that composition and so carry almost
// no independent information: measured on the demo data, "P:B ratio" is 97%
// predictable from the ingredients alone, and adding all four ƒx columns moved
// R² from 0.8388 to 0.8392 — nothing — in exchange for four more parameters.
//
// That trade is not merely wasteful, it is what breaks the richest model: six
// ingredients need 28 coefficients for quadratic + interactions and fit
// comfortably in 60 runs, while the eleven columns auto-select used to return
// need 78 and cannot be fitted at all. Computed columns are still selectable by
// hand — and are picked automatically when there is no raw composition to use,
// as on a pasted table.
// Runs of one design made at several levels of an index (a soap's superfat): its factors and the index are what was
// varied. By % of the total every other ingredient moves too, as the lye grows (dogfood 25 Dec: the Designer picked
// olive and coconut, left superfat out, and showed coconut's effect the wrong way round). [] when that isn't the case.
function _asmDesignerDesignInputs(cols) {
  const ids = [...new Set((_asmState.rows || []).map(r => ((r._formulas || [])[0] || {}).doeDesignId || ''))];
  const d = ids.length === 1 && ids[0] ? (db.doeDesigns || []).find(x => x && x.id === ids[0]) : null, st = (d && d.settings) || {};
  if (!d || !((st.followLevels || []).length > 1)) return [];
  const varied = (d.factors || []).filter(f => +f.low !== +f.high).map(f => 'ing:' + (f.ingredientId || f.formulationId)).filter(k => k !== 'ing:' + st.baseBalanceId);
  const moves = c => { const v = (_asmState.rows || []).map(r => parseFloat(asmCellVal(r, c))).filter(Number.isFinite); return v.length > 2 && Math.max(...v) - Math.min(...v) > 0.01 * Math.max(...v.map(Math.abs)); };
  const names = typeof FL_RX_PAIRS !== 'undefined' ? FL_RX_PAIRS.map(p => String(p.preset || '').toLowerCase()) : [];
  const idx = cols.filter(c => String(c.key).startsWith('theo:') && (c.key.slice(5).toLowerCase() === 'superfat' || names.includes(c.key.slice(5).toLowerCase())) && moves(c));
  const ing = cols.filter(c => varied.includes(c.key));
  return idx.length === 1 && ing.length === varied.length ? [...ing, ...idx] : [];
}
function _asmDesignerAutoSelect() {
  const allCols = _asmPctCols(_asmAnalyze);
  const isIn = typeof _asmColIsInput === 'function' ? _asmColIsInput : (c => c.key.startsWith('ing:') || c.key.startsWith('comp:'));
  const isDerived = (c) => String(c.key || '').startsWith('theo:');
  const allIn = allCols.filter(isIn);
  const raw = allIn.filter(c => !isDerived(c));
  const inputCols = raw.length ? raw : allIn;
  const rows = _asmState.rows || [];
  const varying = inputCols.filter(c => {
    const vals = rows.map(r => parseFloat(asmCellVal(r, c))).filter(Number.isFinite);   // as written: held at 2.86 parts is held
    if (vals.length < 3) return false;
    const mn = Math.min(...vals), mx = Math.max(...vals);
    const mean = _statMean(vals);
    const relRange = mean === 0 ? (mx - mn) : (mx - mn) / Math.abs(mean);
    return relRange > 0.05;   // > 5% of mean
  });
  const own = _asmDesignerDesignInputs(allCols);
  _asmAnalyze.designerInputs = (own.length ? own : varying).map(c => c.key);
  _asmDesignerInvalidateSearch(flMsg('ui.asd.stale_inputs', null, "Inputs changed — earlier candidates were found over a different model."));
  if (own.length) { _asmRenderAnalyze(); return; }
  const dropped = allIn.length - inputCols.length;
  if (dropped > 0 && typeof toast === 'function') {
    toast((varying.length === 1 ? flMsg('ui.asd.selected_varying_input', { n: varying.length }, "Selected {{n}} varying composition input.") : flMsg('ui.asd.selected_varying_inputs', { n: varying.length }, "Selected {{n}} varying composition inputs.")) + ' ' + (dropped === 1 ? flMsg('ui.asd.skipped_column_one', { n: dropped }, "Skipped {{n}} computed (ƒx) column — they are derived from the composition, so they add parameters without adding information. Tick one by hand if you want it.") : flMsg('ui.asd.skipped_column_many', { n: dropped }, "Skipped {{n}} computed (ƒx) columns — they are derived from the composition, so they add parameters without adding information. Tick one by hand if you want it.")));
  }
  _asmRenderAnalyze();
}
// A worked-out column (an index, PVC, HLB) ticked with the ingredients it comes from: each slider then claims to move
// while the other stands still, which no recipe can do (dogfood 19 Dec: a coating read −141 s of hardness).
function _asmDesignerRepeats(inputs, xAll) {
  const ing = inputs.map((c, i) => (c.key.startsWith('ing:') ? i : -1)).filter(i => i >= 0);
  if (!ing.length || xAll.length < ing.length + 2) return [];
  return inputs.filter((c, i) => {
    if (!c.key.startsWith('theo:')) return false;
    const m = _statMultiRegression(xAll.map(r => ing.map(j => r[j])), xAll.map(r => r[i]), 'linear');
    return !!(m && m.r2 > 0.98);
  });
}
function _asmDesignerRepeatsHtml(inputs, xAll) {
  const rep = _asmDesignerRepeats(inputs, xAll);
  if (!rep.length) return '';
  return `<div class="asm-designer-repeats" style="margin:0 0 10px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:10px;color:var(--dk-amber-fg, #78350f);font-size:12px;line-height:1.5">
      <strong>${esc(rep.map(c => c.label.replace(/^ƒx\s*/, '')).join(', '))}</strong> ${rep.length === 1 ? flMsg('ui.asd.repeats_from_one', null, "comes from the ingredients below, so moving one slider alone isn’t a real recipe.") : flMsg('ui.asd.repeats_from_many', null, "come from the ingredients below, so moving one slider alone isn’t a real recipe.")}
      <a onclick="_asmDesignerKeepInputs(false)" style="cursor:pointer;text-decoration:underline">${flMsg('ui.asd.use_ingredients_link', null, "Use ingredients")}</a> or <a onclick="_asmDesignerKeepInputs(true)" style="cursor:pointer;text-decoration:underline">${rep.length === 1 ? flMsg('ui.asd.use_it_alone', null, "use it alone") : flMsg('ui.asd.use_them_alone', null, "use them alone")}</a>.</div>`;
}
function _asmDesignerKeepInputs(derived) {
  const A = _asmAnalyze;
  A.designerInputs = (A.designerInputs || []).filter(k => k.startsWith('theo:') === !!derived);
  _asmDesignerInvalidateSearch(flMsg('ui.asd.stale_inputs', null, "Inputs changed — earlier candidates were found over a different model."));
  _asmRenderAnalyze();
}
// The recipe after input i goes to v with the total kept: the others give or take inside their tested ranges, else in
// proportion. The slider and the curve both move by this, so a curve shows what its slider does (dogfood 19 Dec: water's
// curve rose while dragging water up lowered the prediction).
function _asmDesignerMixMove(xs, i, v, total, rows) {
  const out = xs.slice(); out[i] = v;
  if (!rows || !rows.length || out.length < 2) return out;
  const lo = xs.map((_, j) => Math.min(...rows.map(r => r[j]))), hi = xs.map((_, j) => Math.max(...rows.map(r => r[j])));
  const re = _statRebalance(out, lo, hi, total, i);
  if (re) return re;
  if (lo.reduce((a, b) => a + b, 0) > total + 1e-9 || hi.reduce((a, b) => a + b, 0) < total - 1e-9) return out;
  const left = Math.max(0, total - v), rest = out.reduce((a, b, j) => a + (j === i ? 0 : b), 0);
  return out.map((x, j) => (j === i ? x : rest > 1e-9 ? x * left / rest : left / (out.length - 1)));
}
function _asmDesignerSliderInput(key, value) {
  const A = _asmAnalyze;
  const v = parseFloat(value);
  if (!Number.isFinite(v)) return;
  // Manually dragging leaves the docked optimum → drop the "Recommended
  // recipe" card. Remove it from the DOM directly since the live-prediction
  // update below doesn't do a full re-render.
  if (A._designerBestRecipe && A._designerBestRecipe.fresh) {
    A._designerBestRecipe = null;
    const card = document.getElementById('asm-designer-best-recipe');
    if (card) card.remove();
  }
  A.designerSliders[key] = v;
  // Mixture mode: dragging one slider rebalances the others so the
  // mixture-group sum stays at designerMixtureTotal. Use proportional
  // rescaling when other sliders are non-zero; equal split otherwise.
  if (A.designerMixture && A._designerCache) {
    const inputs = A._designerCache.inputs;
    const total = Math.max(0, +A.designerMixtureTotal || 100);
    const next = _asmDesignerMixMove(inputs.map(c => A.designerSliders[c.key] || 0), inputs.findIndex(c => c.key === key), v, total, A._designerCache.xAll);
    inputs.forEach((c, j) => { A.designerSliders[c.key] = next[j]; });
  }
  _asmDesignerUpdatePredictions();
}

// Term count for a polynomial model over k inputs (matches the "need ≥ N obs"
// message): linear k+1, quadratic 2k+1, quad+int adds the k(k-1)/2 pairwise terms.
function _asmDesignerTermCount(type, k) {
  return type === 'linear' ? k + 1
       : type === 'quadratic' ? 2 * k + 1
       : 1 + 2 * k + k * (k - 1) / 2;
}
// A model "fits with room" when the runs exceed its term count by a few residual
// degrees of freedom — otherwise it saturates (R²=1, no real fit) or can't fit.
function _asmDesignerModelFits(type) {
  const A = _asmAnalyze;
  const k = (A.designerInputs || []).length;
  const nObs = (typeof _asmState !== 'undefined' && _asmState && _asmState.rows) ? _asmState.rows.length : 0;
  return nObs >= _asmDesignerTermCount(type, k) + 3;
}
// Sparse DOE data (few runs vs inputs) can't support quadratic + interactions, so
// the quad-int default lands on "not enough data to fit". Step the model DOWN to
// the richest one the data actually supports (never up, never past linear), so the
// user lands on a real fit. Skips the Gaussian-process surrogate (its own path).
function _asmDesignerAutoDowngradeModel() {
  const A = _asmAnalyze;
  if (A.designerSurrogate === 'gp') return;
  const order = ['quadratic-int', 'quadratic', 'linear'];
  let idx = order.indexOf(A.designerModelType);
  if (idx < 0) return;
  while (idx < order.length - 1 && !_asmDesignerModelFits(order[idx])) idx++;
  A.designerModelType = order[idx];
}

// First time the Designer opens in a session, pre-fill a working model:
// all test-parameter outputs + the composition inputs that actually vary.
// So the user lands on live predictions instead of a blank "pick things"
// wall. Runs once (guarded by _designerAutoInit); if the user then clears
// a selection it won't fight them. Sets state only — caller renders.
function _asmDesignerEnsureInit() {
  const A = _asmAnalyze;
  const allCols = _asmPctCols(A);
  // Picks kept from another study name none of these columns: start over, or the Designer opens empty and says nothing
  // varies (dogfood 19 Dec: a PU coating after a cleaner). A pick the user cleared stays cleared.
  if (allCols.length) {
    const has = new Set(allCols.map(c => c.key)), lost = (keys, real) => !!(keys && keys.length) && !keys.some(k => has.has(k) && (!real || !String(k).startsWith('cost:')))
      && keys.some(k => !has.has(k));
    const inLost = lost(A.designerInputs), outLost = lost(A.designerOutputs, true);
    if (inLost) { A.designerInputs = []; A.designerModelType = 'quadratic-int'; }
    if (outLost) A.designerOutputs = [];
    if (inLost || outLost) { A._designerAutoInit = false; A._designerCache = null; }
  }
  if (A._designerAutoInit) return;
  A._designerAutoInit = true;
  const isIn = typeof _asmColIsInput === 'function' ? _asmColIsInput : (c => c.key.startsWith('ing:') || c.key.startsWith('comp:'));
  const isOut = typeof _asmColIsOutput === 'function' ? _asmColIsOutput : (c => c.key.startsWith('param:') || c.key === 'cost:perkg');
  if (!A.designerOutputs || !A.designerOutputs.length) {
    A.designerOutputs = allCols.filter(isOut).map(c => c.key);
  }
  if (!A.designerInputs || !A.designerInputs.length) {
    const allIn = allCols.filter(isIn), raw = allIn.filter(c => !String(c.key).startsWith('theo:'));
    const inputCols = raw.length ? raw : allIn;   // an index is worked out from the ingredients: never picked beside them
    const rows = _asmState.rows || [];
    const relRangeOf = (c) => {
      const vals = rows.map(r => parseFloat(asmCellVal(r, c))).filter(Number.isFinite);
      if (vals.length < 3) return -1;   // too sparse to judge — sorts to the bottom
      const mn = Math.min(...vals), mx = Math.max(...vals), mean = _statMean(vals);
      return mean === 0 ? (mx - mn) : (mx - mn) / Math.abs(mean);
    };
    const varying = inputCols.filter(c => relRangeOf(c) > 0.05);
    let chosen = (varying.length ? varying : inputCols.slice(0, 8));
    // Cap the auto-selection to what the runs can actually fit: a linear model needs
    // k+1 observations, so keep the MOST-VARYING inputs up to a few residual df
    // (k ≤ nObs−4). Without this, sparse data (few runs vs many varying ingredients)
    // lands on "not enough data to fit" no matter the model. The user can tick more
    // inputs by hand; this is only the default. No effect when runs are plentiful.
    const nObs = rows.length;
    if (nObs >= 6 && chosen.length > nObs - 4) {
      chosen = [...chosen].sort((a, b) => relRangeOf(b) - relRangeOf(a)).slice(0, Math.max(2, nObs - 4));
    }
    const own = _asmDesignerDesignInputs(allCols);
    A.designerInputs = (own.length ? own : chosen).map(c => c.key);
  }
  // Land on a model the data can actually fit (drop quad-int → linear when sparse).
  _asmDesignerAutoDowngradeModel();
}

// "Recommended recipe" card — the clear answer after Find optimal: the
// input combination it found + the predicted outputs at the active targets.
// Auto-hides once the user drags a slider off the optimum (so it always
// reflects a real found solution, not stale numbers).
// The recipe's total, red when the runs all total something else.
// The dialed recipe's reacting pair (DF-1215b E5): its index, or a soap's superfat, beside the total.
function _asmDesignerRxChipHtml() {
  if (typeof flRxBalance !== 'function' || typeof _asmDesignerCurrentComposition !== 'function') return '';
  try {
    const list = flRxBalance(_asmDesignerCurrentComposition().rows || []);
    if (!Array.isArray(list) || !list.length || list[0].index == null) return '';
    const x = list[0], soap = x.superfat != null, v = soap ? x.superfat : x.index;
    const off = soap ? (v < 2 || v > 10) : !x.unit && (v < 95 || v > 110);
    return `<span class="asm-designer-recipe-chip"${off ? ` data-tip="${soap ? flMsg('ui.asd.outside_superfat', null, "Outside a 2–10% superfat") : flMsg('ui.asd.outside_95110', null, "Outside 95–110")}"` : ''}><span class="asm-designer-recipe-chip-lbl">${esc(soap ? flMsg('ui.asd.superfat', null, "Superfat") : x.label)}</span> <strong${x.lyeExcess ? ' style="color:var(--dk-red-fg, #dc2626)"' : off ? ' style="color:var(--dk-amber-fg, #b45309)"' : ''}>${(+v).toFixed(1)}${soap ? '%' : x.unit || ''}</strong></span>`;
  } catch (_) { return ''; }
}
// Beside the sliders: the index, and with the index itself as an input, the amount that gives it (DF-1222).
function _asmDesignerRxLiveHtml() {
  const p = _asmAnalyze._designerPartner ? _asmDesignerCurrentComposition().partner : null;
  return _asmDesignerRxChipHtml() + (p ? ` <span class="asm-designer-recipe-chip"><span class="asm-designer-recipe-chip-lbl">${esc(p.label)}</span> <strong>${_asmSigDigits(p.amount)}</strong></span>` : '');
}
function _asmDesignerRecipeTotalHtml(A, inputs, fmt) {
  let extra = '', pAmt = 0;
  if (A._designerPartner) {
    const p = _asmDesignerCurrentComposition().partner;
    if (!p) return '';
    pAmt = p.amount;
    extra = `<span class="asm-designer-recipe-chip" data-tip="${esc(flMsg('ui.asd.amount_gives', { name: A._designerPartner.pair.label.toLowerCase() }, "The amount that gives this {{name}}"))}"><span class="asm-designer-recipe-chip-lbl">${esc(p.label)}</span> <strong>${fmt(p.amount)}</strong></span>`;
    inputs = inputs.filter(c => c.key.startsWith('ing:')).concat([{ key: p.key, label: p.label }]);
  }
  if (!inputs.length || !inputs.every(c => c.key.startsWith('ing:'))) return '';
  const sum = inputs.reduce((s, c) => s + (+A.designerSliders[c.key] || 0), pAmt), want = A._designerRunTotal;
  const bal = A._designerBalance;
  // What every run holds at the base's amounts (the lotion's oil, glycerin, preservative): the balance tops the varied
  // rows up to what is left, so the recipe's Total counts them too (dogfood 17 Dec, round 8: the card read
  // "Water q.s. 77.91 · Total 81.00" for a 100% lotion).
  const held = A._designerHeld || [], heldSum = held.reduce((s, h) => s + (+h.amount || 0), 0);
  const heldChip = held.length ? `<span class="asm-designer-recipe-chip" data-tip="${esc(held.map(h => `${h.label} ${fmt(h.amount)}`).join(', '))}"><span class="asm-designer-recipe-chip-lbl">${flMsg('ui.asd.held_every_run', null, "Held in every run")}</span> <strong>${fmt(heldSum)}</strong></span>` : '';
  if (bal) {
    const { q, along } = _asmDesignerQs(bal, sum), neg = q < -1e-9;
    return `${extra}<span class="asm-designer-recipe-chip" data-tip="${esc(flMsg('ui.asd.tops_up_to', { name: bal.label, total: fmt(bal.total) }, "{{name}} tops every run up to {{total}}, so it makes up the rest here."))}"><span class="asm-designer-recipe-chip-lbl">${esc(bal.label)} q.s.</span> <strong${neg ? ' style="color:var(--dk-red-fg, #dc2626)"' : ''}>${fmt(q)}</strong></span>`
      + along.map(x => `<span class="asm-designer-recipe-chip"><span class="asm-designer-recipe-chip-lbl">${esc(x.label)}</span> <strong>${fmt(x.amount)}</strong></span>`).join('')
      + heldChip + `<span class="asm-designer-recipe-chip"><span class="asm-designer-recipe-chip-lbl">${flMsg('ui.cost.col_total', null, "Total")}</span> <strong>${fmt(bal.total + heldSum)}</strong></span>`;
  }
  if (inputs.length < 2) return '';
  if (extra) return extra + heldChip;
  const off = want != null && Math.abs(sum - want) > 0.5;
  return heldChip
    + `<span class="asm-designer-recipe-chip"${off ? ` data-tip="${flMsg('ui.asd.every_run_totals', { want: fmt(want) }, "Every run totals {{want}}. Treat inputs as mixture keeps a recipe there.")}"` : ''}><span class="asm-designer-recipe-chip-lbl">${flMsg('ui.cost.col_total', null, "Total")}</span> <strong${off ? ' style="color:var(--dk-red-fg, #dc2626)"' : ''}>${fmt(sum + heldSum)}</strong></span>`;
}
function _asmDesignerBestRecipeHtml(A, inputs, outputs, models, sliderVals, fmt) {
  const br = A._designerBestRecipe;
  // Shown only while "fresh" — set by Find optimal, cleared the moment the
  // user drags a slider or changes a target (so it always reflects the
  // current docked optimum). Reads live slider values, so it matches the
  // sliders even if the optimizer's pick was clamped into range.
  if (!br || !br.fresh || !inputs.length) return '';
  const chip = (label, valHtml) => `<span class="asm-designer-recipe-chip"><span class="asm-designer-recipe-chip-lbl">${esc(label)}</span> ${valHtml}</span>`;
  const inputChips = inputs.map(c => chip(c.label, `<strong>${fmt(A.designerSliders[c.key])}</strong>`)).join('');
  let nTargets = 0, nMet = 0, nMax = 0, nMin = 0;
  // Every output's prediction, for the formula Create makes (DF-1214c #8: it kept nothing of what the model said).
  A._designerLastPreds = [];
  const outChips = outputs.map((c, k) => {
    const t = A.designerTargets[c.key];
    const m = models[k]; if (!m) return '';
    const pred = m.predict(sliderVals);
    if (Number.isFinite(pred)) A._designerLastPreds.push({ label: c.label, pred, mode: t && t.mode && t.mode !== 'off' ? t.mode : null });
    // An output with no target still shows what the model expects (a cost, say), plain, after the targets.
    if (!t || !t.mode || t.mode === 'off') return '';
    if (t.mode === 'maximize') nMax++; else if (t.mode === 'minimize') nMin++;
    const piHalf = _asmDesignerPiHalf(m, sliderVals);
    const st = _statTargetStatus(t, pred, piHalf);
    const inRange = !!st && st.s === 'yes', near = !!st && st.s === 'near', dir = !!st && st.dir;
    if (!dir) { nTargets++; if (inRange) nMet++; }   // a min ↓ / max ↑ goal is not a limit to meet
    const sym = dir ? (t.mode === 'minimize' ? '↓' : '↑') : inRange ? '✓' : near ? '≈' : '✗';
    const col = dir ? 'var(--dk-muted, #64748b)' : inRange ? 'var(--dk-green-fg, #16a34a)' : near ? 'var(--dk-amber-fg, #b45309)' : 'var(--dk-red-fg, #dc2626)';
    const ys = A._designerCache && A._designerCache.yLists && A._designerCache.yLists[k];
    if (_asmDesignerBeyond(pred, ys)) return chip(c.label, `<strong>${fmt(pred)}</strong> <span style="color:var(--dk-amber-fg, #b45309);font-weight:700" data-tip="${flMsg('ui.asd.measured_extrapolating', { lo: fmt(Math.min(...ys)), hi: fmt(Math.max(...ys)) }, "Measured {{lo}} to {{hi}}. The model is extrapolating.")}">${flMsg('ui.asd.beyond_data', null, "beyond data")}</span>`);
    return chip(c.label, `<strong>${fmt(pred)}</strong> <span style="color:${col};font-weight:700"${dir && st.tip ? ` data-tip="${esc(st.tip)}"` : ''}>${sym}</span>`);
  }).join('') + outputs.map((c, k) => {
    const t = A.designerTargets[c.key];
    if (t && t.mode && t.mode !== 'off') return '';
    const m = models[k]; if (!m) return '';
    const pred = m.predict(sliderVals);
    return Number.isFinite(pred) ? chip(c.label, `<span style="color:var(--dk-muted, #64748b)" data-tip="${flMsg('ui.asd.no_target_expects', null, "No target set: what the model expects")}">${fmt(pred)}</span>`) : '';
  }).join('');
  // The raw search score is a loss (0 = dead on), so "score 0.000" read like a
  // fail (dogfood 11 Dec). Say how many targets the recipe meets instead;
  // desirability (0–1, higher is better) is the DOE term people know, so it stays.
  const scoreTxt = (br.scoreType === 'desirability' && br.desir != null) ? flMsg('ui.asd.desirability_score', { v: br.desir.toFixed(3) }, "desirability {{v}}")
                 : [nTargets ? (nTargets === 1 ? flMsg('ui.asd.limits_met_one', { met: nMet, n: nTargets }, "{{met}} of {{n}} limit met") : flMsg('ui.asd.limits_met_many', { met: nMet, n: nTargets }, "{{met}} of {{n}} limits met")) : '', nMax ? flMsg('ui.asd.n_maximized', { n: nMax }, "{{n}} maximized") : '', nMin ? flMsg('ui.asd.n_minimized', { n: nMin }, "{{n}} minimized") : ''].filter(Boolean).join(', ');
  // ("1 of 1 target met" under "2 active targets" read as a miss; a maximize goal is not a limit, DF-1214c #8.)
  // An index or another worked-out column alone can't be weighed: say so here, not after Create formula is clicked.
  let noRows = false;
  try { noRows = !inputs.some(c => c.key.startsWith('ing:')); } catch (_) {}
  const actions = noRows
    ? `<button class="btn btn-secondary btn-sm" onclick="_asmDesignerAutoSelect()">${flMsg('ui.asd.use_ingredients_inputs', null, "Use ingredients as inputs")}</button>`
    : `<button class="btn btn-primary btn-sm" onclick="_asmDesignerCreateFormula()" data-tip="${flMsg('ui.asd.create_draft_tip', null, "Create a draft formula from this recipe, ready to batch &amp; test")}">${flMsg('ui.asd.create_formula', null, "+ Create formula")}</button>
        <button class="btn btn-secondary btn-sm" onclick="_asmDesignerSendToGenerate()" data-tip="${flMsg('ui.asd.send_generate_tip', null, "Open Generate with factor ranges seeded ±10% around this recipe, a tight confirmation DOE centered on the optimum")}">${flMsg('ui.asd.send_to_generate', null, "→ Send to Generate")}</button>`;
  return `<div id="asm-designer-best-recipe" class="asm-designer-recipe" style="border-radius:8px;padding:12px 14px;margin:12px 0 14px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">
        <strong class="asm-designer-recipe-title" style="font-size:13px"><span class="asm-step-badge asm-step-badge-done">4</span> ${noRows ? flMsg('ui.asd.recommended_setting', null, "Recommended setting") : flMsg('ui.asd.recommended_recipe', null, "Recommended recipe")}</strong>
        ${scoreTxt ? `<span class="asm-designer-recipe-score" style="font-size:11px">${scoreTxt}</span>` : ''}
        <span style="flex:1"></span>
        ${actions}
        <button class="btn btn-secondary btn-sm" onclick="_asmDesignerDismissRecipe()" data-tip="${flMsg('ui.asd.hide_card', null, "Hide this card")}">✕</button>
      </div>
      <div class="asm-designer-recipe-sub" style="font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4px">${flMsg('ui.asd.inputs_sub', null, "Inputs")}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${inputChips}${_asmDesignerRecipeTotalHtml(A, inputs, fmt)}${_asmDesignerRxChipHtml()}</div>
      ${noRows ? `<div style="font-size:12px;margin-top:8px;color:var(--dk-muted, #64748b)">${flMsg('ui.asd.cant_weigh_alone', null, "Worked out from the recipe, so it can’t be weighed on its own.")}</div>` : ''}
      ${outChips ? `<div class="asm-designer-recipe-sub" style="font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;margin:9px 0 4px">${flMsg('ui.asd.predicted_vs_target', null, "Predicted vs target")}</div><div style="display:flex;flex-wrap:wrap;gap:6px">${outChips}</div>` : ''}
    </div>`;
}

// Render the Designer main pane: input sliders on the left, predictions
// on the right. Re-fits each output's model from scratch on render.
function _asmRenderDesigner() {
  const wrap = document.getElementById('asm-designer-wrap');
  if (!wrap) return;
  // Preserve the scroll position: replacing wrap.innerHTML below resets the
  // scroll container to the top, so a left-side change (model, Find optimal,
  // input toggle…) would yank the right pane back up. For direct re-renders
  // use the live wrap scroll; when _asmRenderAnalyze rebuilt the overlay it
  // stashes the pre-rebuild scroll in _designerPendingScroll (the live wrap
  // is already at 0 by then).
  const A = _asmAnalyze;
  const _prevScroll = (A._designerPendingScroll != null) ? A._designerPendingScroll : wrap.scrollTop;
  A._designerPendingScroll = null;
  _asmDesignerEnsureInit();
  const _isOut = (typeof _asmColIsOutput === 'function') ? _asmColIsOutput : (c => c.key.startsWith('param:'));
  const inputs  = (_asmPctCols(A)).filter(c => A.designerInputs.includes(c.key) && !_isOut(c));
  const outputs = (_asmPctCols(A)).filter(c => A.designerOutputs.includes(c.key));
  if (!inputs.length || !outputs.length) {
    wrap.innerHTML = `
      <div class="asm-designer-empty">
        <h3>${flMsg('ui.asd.title_predictor', null, "Designer — Predictor")}</h3>
        <p style="color:var(--dk-muted, #64748b);line-height:1.55">
          ${!outputs.length
            // Outputs on offer but none ticked: say so (dogfooding 14 Dec, DF-1214 #10: "No test-parameter columns"
            // beside a sidebar listing twenty of them).
            ? ((_asmPctCols(A)).some(c => _isOut(c))
              ? flMsg('ui.asd.pick_outputs', null, "Pick what to predict: tick one or more outputs in the sidebar (B · Outputs), such as a test result.")
              : flMsg('ui.asd.no_results', null, "No test results to predict on these rows yet. Add test reports on their samples, then reopen the Designer."))
            : flMsg('ui.asd.no_varying_inputs', null, "No composition inputs vary across these rows. Pick input columns in the sidebar, or widen your row filter to include formulas that differ.")}
        </p>
        <p style="color:var(--dk-faint, #94a3b8);font-size:11.5px;margin-top:12px">
          ${flMsg('ui.asd.intro_hint', null, "The Designer fits a model from your rows: dial inputs with sliders to predict outputs, set a <strong>Target</strong>, then <em>Find optimal</em> to get the best recipe.")}
        </p>
      </div>`;
    return;
  }

  // Build PER-OUTPUT models: each output fits over the rows where the inputs AND
  // that output are finite. (A single shared observation matrix would require
  // EVERY selected output present in a row — so a stale/cross-project selection,
  // where no row has all outputs, zeroed the whole fit. Per-output, an output
  // that can't fit just shows "not enough data" on its own row.)
  const rows = _asmState.rows || [];
  const inputRows = [];   // rows with all inputs finite → the explored input space
  rows.forEach(r => {
    const xs = inputs.map(c => parseFloat(_asmPctVal(r, c)));
    if (xs.every(Number.isFinite)) inputRows.push({ xs, r });
  });
  // Canonical row order so the model fit AND the Find-optimal seed are
  // DEVICE-INDEPENDENT. `_asmState.rows` is in the matrix's DISPLAY order, which
  // legitimately varies — a cloud fetch and a local load return the same rows in
  // a different order, and a column sort reorders them. But the search seed hashes
  // each output's first/last row value, and the least-squares fit sums over rows —
  // both order-sensitive — so an unsorted feed made "reproducible Find optimal"
  // hand out different recipes on cloud vs local for identical data. Sorting by a
  // stable id here makes everything downstream deterministic regardless of display.
  inputRows.sort((a, b) => String((a.r && a.r._rowId) || '').localeCompare(String((b.r && b.r._rowId) || '')));
  const xAll = inputRows.map(o => o.xs);
  _asmDesignerAutoMixture(inputs, xAll);
  // Mixture on with sliders off the total (an input deselected, then back at 104.6%). Unset sliders are still to be
  // seeded at their means, which total it anyway.
  if (A.designerMixture && inputs.every(c => A.designerSliders[c.key] != null)) {
    const _mixTotal = +A.designerMixtureTotal || 100;
    if (Math.abs(inputs.reduce((s, c) => s + A.designerSliders[c.key], 0) - _mixTotal) > 0.5) _asmDesignerRebalanceSliders(inputs, _mixTotal, -1, xAll);
  }
  // Recipe left open by a q.s. ingredient that isn't an input: the recipe card and Create formula fill it in.
  A._designerPartner = _asmDesignerRxPartner(inputs, inputRows);
  const _ir = _asmDesignerIngRows(inputs, inputRows, A._designerPartner);
  A._designerBalance = A._designerRunTotal == null ? _asmDesignerBalanceCol(_ir.inputs, _ir.inputRows) : null;
  // Ingredients every run carries at one amount and the model leaves out (a DOE built on a base: its dates, seeds,
  // salt). The recipe is not a recipe without them (17 Nov: Create formula saved 4 of 8 rows, 76%).
  A._designerHeld = _asmDesignerHeldCols(_ir.inputs, _ir.inputRows, A._designerBalance);
  const xByOutput = outputs.map(() => []);
  const yLists = outputs.map(() => []);
  outputs.forEach((oc, k) => {
    inputRows.forEach(({ xs, r }) => {
      const y = parseFloat(_asmPctVal(r, oc));
      if (Number.isFinite(y)) { xByOutput[k].push(xs); yLists[k].push(y); }
    });
  });
  // Retrospective learning curve ("Progress over rounds"): per-run response
  // values aligned 1:1 with xAll (NaN where that run lacks the response), plus
  // each run's chronology + DOE round resolved from its source entity via _rowId.
  // Kept on the cache so the curve reuses the exact same rows/fit as the model.
  const _dGrain = (typeof db !== 'undefined' && db.assembler && db.assembler.rowGrain) || (typeof _asmState !== 'undefined' && _asmState.rowGrain) || 'formulation';
  const yAll = outputs.map(oc => inputRows.map(({ r }) => parseFloat(_asmPctVal(r, oc))));
  const runMeta = inputRows.map(({ r }) => _asmDesignerRunMeta(r && r._rowId, _dGrain));
  // Surrogate selection. A GP is only fitted when there are enough runs to pin
  // one down; below that it would produce confident-looking bands built on very
  // little, so it falls back to the polynomial — and says so rather than
  // silently serving a different model than the one the toggle shows.
  const _wantGp = A.designerSurrogate === 'gp';
  let _gpFellBack = '';
  const models = outputs.map((c, k) => {
    const X = xByOutput[k], y = yLists[k];
    if (!X.length) return null;
    // Pending pass: do not fit yet — this render exists purely to paint the
    // "fitting" state before the blocking work starts.
    if (_wantGp && A._gpFitting) return null;
    if (_wantGp && typeof gpAsModel === 'function' && typeof gpIsWorthwhile === 'function') {
      if (gpIsWorthwhile(X.length, inputs.length)) {
        const g = _asmGpCached(X, y);
        if (g) return g;
        _gpFellBack = _gpFellBack || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.ui.var.768fe0326d", { defaultValue: "The Gaussian process could not be fitted to this data, so the polynomial is shown instead." }) : ('The Gaussian process could not be fitted to this data, so the polynomial is shown instead.'));
      } else {
        _gpFellBack = _gpFellBack || (typeof gpGateReason === 'function' ? gpGateReason(X.length, inputs.length) : '');
      }
    }
    return _statMultiRegression(X, y, A.designerModelType);
  });
  const _usingGp = models.some(m => m && m.isGp);
  const nObs = Math.max(0, ...models.filter(Boolean).map(m => m.n || 0)); // best-fit output's n

  // Slider bounds from ALL input-complete rows (the full explored space).
  const inputStats = inputs.map((c, i) => {
    const col = xAll.map(row => row[i]);
    if (!col.length) return { min: 0, max: 1, mean: 0.5 };
    const mn = Math.min(...col), mx = Math.max(...col);
    return { min: mn, max: mx, mean: _statMean(col) };
  });
  inputs.forEach((c, i) => {
    if (A.designerSliders[c.key] == null) {
      A.designerSliders[c.key] = inputStats[i].mean;
    } else {
      // Clamp existing slider into the current data range
      const s = inputStats[i];
      A.designerSliders[c.key] = Math.max(s.min, Math.min(s.max, A.designerSliders[c.key]));
    }
  });
  // Compute LOO-CV R² for each output if requested
  // During the GP pending pass the models are deliberately unfitted, so running
  // _statLOOCV here would compute a POLYNOMIAL score and print it under a
  // "fitting Gaussian process" banner — the exact mislabelling this pass exists
  // to avoid.
  const looR2s = (A.designerLOOCV && !(A.designerSurrogate === 'gp' && A._gpFitting))
    ? outputs.map((c, k) => {
        const m = models[k];
        if (m && m.isGp) return Number.isFinite(m.looR2) ? m.looR2 : null;
        return xByOutput[k].length >= 5 ? _statLOOCV(xByOutput[k], yLists[k], A.designerModelType) : null;
      })
    : outputs.map(() => null);

  const sigDigits = _asmSigDigits;

  // Render
  const sliderRows = inputs.map((c, i) => {
    const s = inputStats[i];
    const v = A.designerSliders[c.key];
    const step = Math.max(1e-6, (s.max - s.min) / 200);
    return `
      <div class="asm-designer-slider-row">
        <div class="asm-designer-slider-head">
          <label class="asm-designer-slider-label">${esc(c.label)}</label>
          <button type="button" class="asm-designer-pin${_asmDesignerPinned(c.key) ? ' is-on' : ''}" aria-pressed="${_asmDesignerPinned(c.key) ? 'true' : 'false'}"
                  onclick="_asmDesignerTogglePin('${escJsAttr(c.key)}')"
                  data-tip="${_asmDesignerPinned(c.key) ? 'Held at this value while searching. Click to release.' : 'Hold this value: Find optimal keeps it and moves the others.'}"><span class="fl-pin" aria-hidden="true"></span></button>
          <input type="number" step="${step}" value="${sigDigits(v)}"
                 oninput="_asmDesignerSliderInput('${escJsAttr(c.key)}', this.value)"
                 class="asm-designer-slider-num" />
        </div>
        <div class="asm-designer-slider-bar">
          <div class="asm-designer-slider-track">
            <input type="range" min="${s.min}" max="${s.max}" step="${step}" value="${v}"
                   oninput="_asmDesignerSliderInput('${escJsAttr(c.key)}', this.value)" />
            ${(() => {
              // The min/max labels sit INSIDE the chart (its x-axis is the
              // slider's). With no chart they have no box to sit in and collapse
              // onto the slider itself — which is exactly what happens when the
              // model cannot be fitted, i.e. precisely when things are already
              // confusing. So the overlay is used only when a chart exists.
              const _pk = _asmDesignerProfileIndex(A, outputs, models);
              const _svg = A.designerShowProfiles
                ? _asmDesignerProfileSvg(models[_pk], inputs, inputStats, inputs.map(x => A.designerSliders[x.key]), i,
                    { yRange: _asmDesignerProfileYRange({ yLists }, _pk), mix: _asmDesignerProfileMix(xAll) })
                : '';
              const _ends = `<div class="asm-designer-slider-ends"><span>${sigDigits(s.min)}</span><span>${sigDigits(s.max)}</span></div>`;
              return _svg
                ? `<span class="asm-profile-host" data-profile-for="${esc(c.key)}" data-tip="${A.designerMixture ? flMsg('ui.asd.profile_tip_mix', null, "Predicted response as this input varies, the others sharing the rest of the total. Shaded = 95% prediction band; dashed line = the current value.") : flMsg('ui.asd.profile_tip_fixed', null, "Predicted response as this input varies, with the others held where they are now. Shaded = 95% prediction band; dashed line = the current value.")}">${_svg}${_ends}</span>`
                : `<div class="asm-designer-slider-ends asm-ends-static">${sigDigits(s.min)}<span style="flex:1"></span>${sigDigits(s.max)}</div>`;
            })()}
          </div>
        </div>
      </div>`;
  }).join('');

  // Initial predictions
  const sliderVals = inputs.map(c => A.designerSliders[c.key]);
  const predictionRows = outputs.map((c, k) => {
    const m = models[k];
    if (!m) {
      // Under a GP the polynomial term count is not the reason it failed, so
      // quoting it would send the user to fix the wrong thing.
      return `<tr><td>${esc(c.label)}</td><td colspan="4" style="color:var(--dk-faint, #94a3b8);font-style:italic">${A.designerSurrogate === 'gp'
        ? flMsg('ui.asd.gp_no_fit_rows', null, "Could not fit a Gaussian process for this output — too few complete rows.")
        : flMsg('ui.asd.not_enough_fit', { n: A.designerModelType === 'linear' ? inputs.length + 1 : A.designerModelType === 'quadratic' ? 2*inputs.length + 1 : 1 + 2*inputs.length + inputs.length*(inputs.length-1)/2 }, "Not enough data to fit (need ≥ {{n}} obs).")}</td></tr>`;
    }
    const yObs = yLists[k];
    const yMin = Math.min(...yObs), yMax = Math.max(...yObs);
    const pred = m.predict(sliderVals);
    const piHalf = _asmDesignerPiHalf(m, sliderVals);
    const r2Cls = m.isGp ? 'r2-medium' : (m.r2 > 0.9 ? 'r2-strong' : m.r2 > 0.7 ? 'r2-medium' : 'r2-weak');
    const looHtml = (A.designerLOOCV && looR2s[k] != null && !(m && m.isGp))
      ? `<span class="asm-designer-r2 asm-designer-loo ${looR2s[k] > 0.7 ? 'r2-medium' : 'r2-weak'}" data-tip="${flMsg('ui.asd.loo_cv_tip', null, "Leave-one-out CV R² — honest generalization estimate")}">LOO ${looR2s[k].toFixed(3)}</span>`
      : '';
    // Target column
    const tgt = A.designerTargets[c.key] || { mode: 'off' };
    const targetCell = _asmDesignerTargetCellHtml(c, tgt, yMin, yMax, sigDigits);
    // Hit indicator (mirrors logic in update fn)
    let hitHtml = '';
    if (tgt.mode && tgt.mode !== 'off') {
      hitHtml = _asmDesignerHitHtml(tgt, _statTargetStatus(tgt, pred, piHalf));
    }
    return `
      <tr data-output="${esc(c.key)}">
        <td class="asm-designer-out-name">${esc(c.label)}</td>
        <td class="asm-designer-out-pred">
          <strong>${sigDigits(pred)}</strong>
          <span class="asm-designer-pi">±${sigDigits(piHalf)}</span>${hitHtml}
        </td>
        <td class="asm-designer-out-target">${targetCell}</td>
        <td class="asm-designer-out-range">${sigDigits(yMin)}–${sigDigits(yMax)}</td>
        <td class="asm-designer-out-r2"><div class="asm-designer-out-r2-inner">
          ${m.isGp
            ? (Number.isFinite(m.looR2)
                ? `<span class="asm-designer-r2 ${m.looR2 > 0.9 ? 'r2-strong' : m.looR2 > 0.7 ? 'r2-medium' : 'r2-weak'}" data-tip="${flMsg('ui.asd.gp_loo_tip', { n: (m.noiseSd != null ? m.noiseSd : 0).toPrecision(2) }, "Leave-one-out R² for the GP, comparable to the polynomial one. Inferred noise: ±{{n}}.")}">LOO ${m.looR2.toFixed(3)}</span>`
                : `<span class="asm-designer-r2 r2-weak" data-tip="${flMsg('ui.asd.gp_no_loo_tip', null, "Gaussian process. Leave-one-out could not be computed for this fit.")}">${flMsg('ui.asd.gp_no_loo', null, "GP · no LOO")}</span>`)
            : `<span class="asm-designer-r2 ${r2Cls}" data-tip="${flMsg('ui.asd.r2_train_tip', null, "R² of model fit on training data")}">R² ${m.r2.toFixed(3)}</span>`}
          ${looHtml}
        </div></td>
      </tr>`;
  }).join('');

  // Active-target indices for Pareto filtering
  const activeK = [];
  outputs.forEach((c, k) => {
    const t = A.designerTargets[c.key];
    if (t && t.mode && t.mode !== 'off') activeK.push(k);
  });

  // Candidates panel (top-K results from last grid search). The same
  // panel renders three flavors based on the search mode that produced
  // the list: rmse-style "find optimal", desirability, or AL (active
  // learning — shows acquisition + uncertainty instead of error).
  let candidatesHtml = '';
  if (A.designerShowCandidates && A.designerCandidates.length) {
    const searchMode = A._designerSearchMode || A.designerScoreType || 'rmse';
    const isAL = searchMode === 'al';
    let list = A.designerCandidates.slice();
    // Pareto filter applies only to inverse-design modes (not AL,
    // which has a different acquisition shape and isn't comparable).
    if (!isAL && A.designerParetoOnly && activeK.length >= 2) {
      list = _statPareto(list, activeK);
    }
    list = list.slice(0, A.designerTopN || 10);
    A._designerVisibleCandidates = list;
    // Mark Pareto-optimal in the full top-50 (for badge) — inverse-
    // design modes only.
    const paretoSet = isAL ? new Set() : new Set(_statPareto(A.designerCandidates.slice(0, 50), activeK).map(c => c));
    const inputHeaders = inputs.map(c => `<th>${esc(c.label)}</th>`).join('');
    // In AL mode, show ALL selected outputs (with σ). In inverse-design
    // modes, only the outputs that have targets set.
    const outputSelector = isAL ? outputs.map((c, k) => k) : outputs.map((c, k) => k).filter(k => activeK.includes(k));
    const outputHeaders = outputSelector.map(k => `<th>${esc(outputs[k].label)}${isAL ? ' <span style="font-weight:400;color:var(--dk-faint, #94a3b8)">± σ</span>' : ''}</th>`).join('');
    // Novelty: distance from existing formulas in full standardized input space —
    // "is this genuinely new territory, or an interpolation of what I've made?"
    const novelty = _asmDesignerNovelty(list, xAll);
    const showNovelty = !!novelty;
    const novCell = (i) => {
      if (!showNovelty) return '';
      const nv = novelty[i]; if (!nv) return '<td></td>';
      const r = nv.ratio;
      const txt = !Number.isFinite(r) ? '≫' : (r < 0.05 ? '0×' : (r < 10 ? r.toFixed(1) : String(Math.round(r))) + '×');
      const rTxt = Number.isFinite(r) ? r.toFixed(2) + '×' : flMsg('ui.asd.large_multiple', null, "a very large multiple of");
      const cls = nv.tag === 'far' ? 'r2-medium' : 'r2-neutral';   // amber only for extrapolation
      const title = !Number.isFinite(r)
        ? flMsg('ui.asd.novelty_far', null, "Far from every existing formula (your data barely varies to compare against) — treat the prediction with caution.")
        : nv.tag === 'near'  ? flMsg('ui.asd.novelty_near', { r: rTxt }, "Close to a formula you already have ({{r}} the typical gap between existing formulas) — likely an interpolation of what you've made.")
        : nv.tag === 'novel' ? flMsg('ui.asd.novelty_novel', { r: rTxt }, "Genuinely new but still near explored space ({{r}} the typical gap between existing formulas) — new territory the models can still stand behind.")
        :                      flMsg('ui.asd.novelty_outside', { r: rTxt }, "Well outside your data ({{r}} the typical gap between existing formulas) — the models are extrapolating here, so treat the prediction with more caution.");
      return `<td><span class="asm-designer-r2 ${cls}" data-tip="${esc(title)}">${txt}</span></td>`;
    };
    const candRows = list.map((cand, i) => {
      const isPareto = !isAL && paretoSet.has(cand);
      const inputCells = cand.xs.map(v => `<td>${sigDigits(v)}</td>`).join('');
      const outCells = outputSelector.map(k => {
        const y = cand.preds[k];
        if (isAL) {
          const s = cand.sigmas ? cand.sigmas[k] : NaN;
          const sigTxt = Number.isFinite(s) ? ` <span style="color:var(--dk-faint, #94a3b8);font-size:10.5px">±${sigDigits(s)}</span>` : '';
          // Color the σ chip: relative-to-output-range buckets
          const cls = !Number.isFinite(s) ? 'r2-medium' : 'r2-strong';
          return `<td><span class="asm-designer-r2 ${cls}" data-tip="${flMsg('ui.asd.pred_y_sigma_tip', null, "Predicted ŷ with epistemic standard deviation")}">${sigDigits(y)}${sigTxt}</span></td>`;
        }
        const err = cand.errors[k];
        // A highest / lowest goal has no value to meet: its "error" is the distance from the best run measured, so
        // the best recipe found read red as if it failed (DF-1214b #6). Rank those against the other candidates.
        const tg = _asmAnalyze.designerTargets && _asmAnalyze.designerTargets[outputs[k].key];
        if (tg && (tg.mode === 'maximize' || tg.mode === 'minimize')) {
          const ys = list.map(c => c.preds[k]).filter(Number.isFinite);
          const best = tg.mode === 'maximize' ? Math.max(...ys) : Math.min(...ys);
          const top = Number.isFinite(best) && Math.abs(y - best) <= Math.abs(best) * 1e-6;
          return `<td><span class="asm-designer-r2 ${top ? 'r2-strong' : 'r2-medium'}"${top ? ` data-tip="${tg.mode === 'maximize' ? flMsg('ui.asd.highest_cand', null, "Highest of these candidates") : flMsg('ui.asd.lowest_cand', null, "Lowest of these candidates")}"` : ''}>${sigDigits(y)}</span></td>`;
        }
        const cls = err < 1e-9 ? 'r2-strong' : err < 0.1 ? 'r2-medium' : 'r2-weak';
        return `<td><span class="asm-designer-r2 ${cls}" data-tip="${flMsg('ui.asd.norm_err_tip', null, "Normalized error vs target")}">${sigDigits(y)}</span></td>`;
      }).join('');
      let scoreVal;
      if (isAL) scoreVal = (cand.acq != null ? cand.acq : -cand.score).toFixed(3);
      else if (A.designerScoreType === 'desirability' && cand.desir != null) scoreVal = cand.desir.toFixed(3);
      else scoreVal = cand.score.toFixed(3);
      return `
        <tr>
          <td class="asm-designer-cand-rank">${i + 1}${isPareto ? ' <span class="asm-designer-pareto-badge" data-tip="' + flMsg('ui.asd.pareto_badge_tip', null, "Pareto-optimal, not dominated by any other candidate on the active targets") + '">P</span>' : ''}</td>
          <td class="asm-designer-cand-score">${scoreVal}</td>
          ${novCell(i)}
          ${inputCells}
          ${outCells}
          <td><button class="btn btn-secondary btn-sm" onclick="_asmDesignerApplyCandidate(${i})" data-tip="${isAL ? flMsg('ui.asd.apply_al_tip', null, "Load this candidate experiment into the sliders; run it next in the lab") : flMsg('ui.asd.apply_vals_tip', null, "Load these input values into the sliders")}">${flMsg('ui.asd.apply', null, "Apply")}</button></td>
        </tr>`;
    }).join('');
    const scoreLabel = isAL
      ? (activeK.length ? flMsg('ui.asd.acq_short', null, "acquisition") : flMsg('ui.asd.uncertainty_short', null, "uncertainty (σ)"))
      : (A.designerScoreType === 'desirability' ? flMsg('ui.asd.desir_short', null, "desirability") : flMsg('ui.asd.error_short', null, "error"));
    const scoreLabelFull = isAL
      ? (activeK.length ? flMsg('ui.asd.score_full_al', null, "Acquisition = predicted improvement toward your target + an uncertainty bonus. Higher = better.") : flMsg('ui.asd.score_full_unc', null, "Predictive uncertainty (σ) — the experiments the model knows least about. Higher = more informative."))
      : (A.designerScoreType === 'desirability' ? flMsg('ui.asd.score_full_desir', null, "Desirability: geometric mean of per-target scores. 1 = ideal, 0 = a target fully missed. Higher = better.") : flMsg('ui.asd.score_full_err', null, "Total normalized error against your targets. Lower = better; 0 = every target met."));
    const _beyondN = isAL ? 0 : list.filter(c => activeK.some(k => _asmDesignerBeyond(c.preds[k], yLists[k]))).length;
    const panelTitle = isAL ? '<span class="fl-search" aria-hidden="true"></span> ' + flMsg('ui.asd.suggested_next', null, "Suggested next experiments") : flMsg('ui.asd.top_candidates', null, "Top candidates");
    candidatesHtml = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.ui.var.f313921639", { defaultValue: "<div class=\"asm-designer-candidates\"> <div class=\"asm-designer-section-title\"> {{p0}} <span style=\"color:var(--dk-faint, #94a3b8);font-weight:400;font-size:11px;white-space:nowrap\" data-tip=\"{{p1}}\">{{p2}} · by {{p3}}</span> {{p4}} {{p5}} <span style=\"flex:1\"></span> {{p6}} <span class=\"asm-designer-candzoom\" data-tip=\"{{p7}}\"> <button class=\"btn btn-secondary btn-sm\" onclick=\"_asmDesignerCandZoom(-1)\" aria-label=\"{{p8}}\" data-tip=\"{{p9}}\">−</button> <span id=\"asm-cand-zoom-label\">{{p10}}%</span> <button class=\"btn btn-secondary btn-sm\" onclick=\"_asmDesignerCandZoom(1)\" aria-label=\"Zoom in\" data-tip=\"{{p11}}\">+</button> </span> {{p12}} {{p13}} <button class=\"btn btn-secondary btn-sm\" onclick=\"_asmDesignerToggleCandFullscreen()\" data-tip=\"{{p14}}\">{{p15}}</button> <button class=\"btn btn-secondary btn-sm\" onclick=\"_asmDesignerHideCandidates()\" data-tip=\"{{p16}}\">✕</button> </div> <div class=\"asm-designer-cand-scroll\"> <table class=\"asm-designer-table asm-designer-cand-table\" style=\"zoom:{{p17}}\"> <thead><tr> <th>#</th> <th>{{p18}}</th> {{p19}} {{p20}} {{p21}} <th></th> </tr></thead> <tbody>{{p22}}</tbody> </table> </div> <div class=\"asm-designer-help\" style=\"margin-top:4px\"> {{p23}} {{p24}} </div> </div>", p0: panelTitle, p1: esc(scoreLabelFull), p2: list.length, p3: scoreLabel, p4: _beyondN ? `<span style="font-weight:400;font-size:11px;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:4px;padding:1px 6px" data-tip="${flMsg('ui.asd.beyond_tip', null, "Predicted past the measured range on a target. The model is extrapolating.")}">${_beyondN} ${flMsg('ui.asd.beyond_data', null, "beyond data")}</span>` : '', p5: (!_beyondN && !isAL && A.designerScoreType !== 'desirability' && list.length > 1 && list.every(c => Number.isFinite(c.score) && c.score === 0))
            ? `<span style="font-weight:400;font-size:11px;color:var(--dk-green-fg, #166534);background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:4px;padding:1px 6px" data-tip="${flMsg('ui.asd.all_targets_met_tip', null, "Total miss against your targets. Every row here meets them all; ordered by margin, then least extrapolation.")}">${flMsg('ui.asd.all_targets_met', null, "all targets met")}</span>`
            : '', p6: !isAL && activeK.length >= 2 ? `<label class="asm-side-check" style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;font-size:11px;font-weight:500;text-transform:none;letter-spacing:0;cursor:pointer">
            <input type="checkbox" ${A.designerParetoOnly?'checked':''} onchange="_asmDesignerToggleParetoOnly(this.checked)" style="margin:0" />
            ${flMsg('ui.asd.pareto_only', null, "Pareto only")}
          </label>` : '', p7: flMsg('ui.asd.candzoom_tip', null, "Zoom the candidates table"), p8: flMsg('ui.skt.zoom_out', null, "Zoom out"), p9: flMsg('ui.asd.zoom_out_tip', null, "Zoom out (see more columns)"), p10: Math.round((A.designerCandZoom || 1) * 100), p11: flMsg('ui.asd.zoom_in_tip', null, "Zoom in (read bigger)"), p12: (typeof hasFeature === 'function' && hasFeature('ai.analysis')) ? `<button class="btn btn-secondary btn-sm asm-btn-explain" onclick="asmDesignerExplainSuggestions()" data-tip="${flMsg('ui.asd.tip_ask_ai_why', null, "Ask the AI why these are the most informative next experiments.")}">${flMsg('ui.ai.explain_these', null, "✦ Explain these")}</button>` : '', p13: inputs.some(c => c.key.startsWith('ing:')) ? `<button class="btn btn-secondary btn-sm" onclick="_asmDesignerCreateAllCandidates()" data-tip="${flMsg('ui.asd.create_all_tip', { n: list.length }, "Create all {{n}} candidates as draft formulas; find them in Formulas to batch and test in parallel")}">${flMsg('ui.asd.create_all_drafts', null, "+ Create all as drafts")}</button>` : '', p14: flMsg('ui.asd.fullscreen_tip', null, "Expand the candidates table to full screen"), p15: (typeof document !== 'undefined' && document.body.classList.contains('asm-cand-fullscreen')) ? flMsg('ui.asd.collapse_cand', null, "⤡ Collapse") : flMsg('ui.doegen.expand', null, "⤢ Expand"), p16: flMsg('ui.asd.hide_cands_tip', null, "Hide candidates panel"), p17: A.designerCandZoom || 1, p18: isAL ? flMsg('ui.asd.col_acq', null, "Acq.") : (A.designerScoreType === 'desirability' ? flMsg('ui.asd.col_desir', null, "Desir.") : flMsg('ui.asd.col_score', null, "Score")), p19: showNovelty ? '<th data-tip="' + flMsg('ui.asd.novelty_col_tip', null, "Distance from your existing formulas. ~1× typical gap · ≥2× extrapolation · ~0× near-duplicate.") + '"' + flMsg('ui.asd.novelty', null, "Novelty") + '</th>' : '', p20: inputHeaders, p21: outputHeaders, p22: candRows, p23: isAL
            ? (activeK.length
                ? flMsg('ui.asd.help_al_ucb', null, "<strong>Active learning (Upper Confidence Bound):</strong> ranks candidate experiments by <em>predicted improvement vs target + κ·σ</em>. Surfaces experiments that are likely to be good <em>and</em> that the model is uncertain about — running them gives you the biggest knowledge gain per run. <strong>±σ</strong> = epistemic uncertainty (shrinks as you collect more data).")
                : flMsg('ui.asd.help_unc_sampling', null, "<strong>Pure uncertainty sampling:</strong> with no target set, ranks candidates by the model's epistemic uncertainty (predictive σ). Running the top-N gives you the biggest learning per run — best for early-stage exploration before you know what \"good\" looks like.")
                  + (A._designerUncClamped ? ' <em>' + flMsg('ui.asd.help_unc_clamped', null, "Picks are kept within the range your data can actually reach — otherwise σ just runs off to the extreme corners, where the model extrapolates to unreal values.") + '</em>' : ''))
            : (A.designerScoreType === 'desirability'
                ? flMsg('ui.asd.help_desirability', null, "<strong>Desirability</strong> = geometric mean of per-target Derringer-Suich scores. 1 = ideal, 0 = at least one target fully missed. Higher = better.")
                : flMsg('ui.asd.help_score', null, "<strong>Score</strong> = √Σ(normalized error)². Lower = better.")), p24: !isAL && activeK.length >= 2 ? flMsg('ui.asd.help_pareto_badge', null, "<strong>P</strong> badge = Pareto-optimal (no candidate beats it on every active target).") : '' }) : (`
      <div class="asm-designer-candidates">
        <div class="asm-designer-section-title">
          ${panelTitle}
          <span style="color:var(--dk-faint, #94a3b8);font-weight:400;font-size:11px;white-space:nowrap" data-tip="${esc(scoreLabelFull)}">${list.length} · by ${scoreLabel}</span>
          ${_beyondN ? `<span style="font-weight:400;font-size:11px;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:4px;padding:1px 6px" data-tip="${flMsg('ui.asd.beyond_tip', null, "Predicted past the measured range on a target. The model is extrapolating.")}">${_beyondN} ${flMsg('ui.asd.beyond_data', null, "beyond data")}</span>` : ''}
          ${(!_beyondN && !isAL && A.designerScoreType !== 'desirability' && list.length > 1 && list.every(c => Number.isFinite(c.score) && c.score === 0))
            ? `<span style="font-weight:400;font-size:11px;color:var(--dk-green-fg, #166534);background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:4px;padding:1px 6px" data-tip="${flMsg('ui.asd.all_targets_met_tip', null, "Total miss against your targets. Every row here meets them all; ordered by margin, then least extrapolation.")}">${flMsg('ui.asd.all_targets_met', null, "all targets met")}</span>`
            : ''}
          <span style="flex:1"></span>
          ${!isAL && activeK.length >= 2 ? `<label class="asm-side-check" style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;font-size:11px;font-weight:500;text-transform:none;letter-spacing:0;cursor:pointer">
            <input type="checkbox" ${A.designerParetoOnly?'checked':''} onchange="_asmDesignerToggleParetoOnly(this.checked)" style="margin:0" />
            ${flMsg('ui.asd.pareto_only', null, "Pareto only")}
          </label>` : ''}
          <span class="asm-designer-candzoom" data-tip="${flMsg('ui.asd.candzoom_tip', null, "Zoom the candidates table")}">
            <button class="btn btn-secondary btn-sm" onclick="_asmDesignerCandZoom(-1)" aria-label="${flMsg('ui.skt.zoom_out', null, "Zoom out")}" data-tip="${flMsg('ui.asd.zoom_out_tip', null, "Zoom out (see more columns)")}">−</button>
            <span id="asm-cand-zoom-label">${Math.round((A.designerCandZoom || 1) * 100)}%</span>
            <button class="btn btn-secondary btn-sm" onclick="_asmDesignerCandZoom(1)" aria-label="Zoom in" data-tip="${flMsg('ui.asd.zoom_in_tip', null, "Zoom in (read bigger)")}">+</button>
          </span>
          ${(typeof hasFeature === 'function' && hasFeature('ai.analysis')) ? `<button class="btn btn-secondary btn-sm asm-btn-explain" onclick="asmDesignerExplainSuggestions()" data-tip="${flMsg('ui.asd.tip_ask_ai_why', null, "Ask the AI why these are the most informative next experiments.")}">${flMsg('ui.ai.explain_these', null, "✦ Explain these")}</button>` : ''}
          ${inputs.some(c => c.key.startsWith('ing:')) ? `<button class="btn btn-secondary btn-sm" onclick="_asmDesignerCreateAllCandidates()" data-tip="${flMsg('ui.asd.create_all_tip', { n: list.length }, "Create all {{n}} candidates as draft formulas; find them in Formulas to batch and test in parallel")}">${flMsg('ui.asd.create_all_drafts', null, "+ Create all as drafts")}</button>` : ''}
          <button class="btn btn-secondary btn-sm" onclick="_asmDesignerToggleCandFullscreen()" data-tip="${flMsg('ui.asd.fullscreen_tip', null, "Expand the candidates table to full screen")}">${(typeof document !== 'undefined' && document.body.classList.contains('asm-cand-fullscreen')) ? flMsg('ui.asd.collapse_cand', null, "⤡ Collapse") : flMsg('ui.doegen.expand', null, "⤢ Expand")}</button>
          <button class="btn btn-secondary btn-sm" onclick="_asmDesignerHideCandidates()" data-tip="${flMsg('ui.asd.hide_cands_tip', null, "Hide candidates panel")}">✕</button>
        </div>
        <div class="asm-designer-cand-scroll">
          <table class="asm-designer-table asm-designer-cand-table" style="zoom:${A.designerCandZoom || 1}">
            <thead><tr>
              <th>#</th>
              <th>${isAL ? flMsg('ui.asd.col_acq', null, "Acq.") : (A.designerScoreType === 'desirability' ? flMsg('ui.asd.col_desir', null, "Desir.") : flMsg('ui.asd.col_score', null, "Score"))}</th>
              ${showNovelty ? '<th data-tip="' + flMsg('ui.asd.novelty_col_tip', null, "Distance from your existing formulas. ~1× typical gap · ≥2× extrapolation · ~0× near-duplicate.") + '"' + flMsg('ui.asd.novelty', null, "Novelty") + '</th>' : ''}
              ${inputHeaders}
              ${outputHeaders}
              <th></th>
            </tr></thead>
            <tbody>${candRows}</tbody>
          </table>
        </div>
        <div class="asm-designer-help" style="margin-top:4px">
          ${isAL
            ? (activeK.length
                ? flMsg('ui.asd.help_al_ucb', null, "<strong>Active learning (Upper Confidence Bound):</strong> ranks candidate experiments by <em>predicted improvement vs target + κ·σ</em>. Surfaces experiments that are likely to be good <em>and</em> that the model is uncertain about — running them gives you the biggest knowledge gain per run. <strong>±σ</strong> = epistemic uncertainty (shrinks as you collect more data).")
                : flMsg('ui.asd.help_unc_sampling', null, "<strong>Pure uncertainty sampling:</strong> with no target set, ranks candidates by the model's epistemic uncertainty (predictive σ). Running the top-N gives you the biggest learning per run — best for early-stage exploration before you know what \"good\" looks like.")
                  + (A._designerUncClamped ? ' <em>' + flMsg('ui.asd.help_unc_clamped', null, "Picks are kept within the range your data can actually reach — otherwise σ just runs off to the extreme corners, where the model extrapolates to unreal values.") + '</em>' : ''))
            : (A.designerScoreType === 'desirability'
                ? flMsg('ui.asd.help_desirability', null, "<strong>Desirability</strong> = geometric mean of per-target Derringer-Suich scores. 1 = ideal, 0 = at least one target fully missed. Higher = better.")
                : flMsg('ui.asd.help_score', null, "<strong>Score</strong> = √Σ(normalized error)². Lower = better."))}
          ${!isAL && activeK.length >= 2 ? flMsg('ui.asd.help_pareto_badge', null, "<strong>P</strong> badge = Pareto-optimal (no candidate beats it on every active target).") : ''}
        </div>
      </div>`));
  }

  // --- Guided header: plain-language model-quality badge + flow strip ---
  // Training R² only — a GP has none (it interpolates), so it contributes through
  // LOO below instead, which is the comparable metric anyway.
  const _qR2 = models.filter(m => m && !m.isGp).map(m => m.r2).filter(Number.isFinite);
  const _avgR2 = _qR2.length ? _qR2.reduce((a, b) => a + b, 0) / _qR2.length : null;
  const _loo = looR2s.filter(v => v != null);
  const _avgLoo = _loo.length ? _loo.reduce((a, b) => a + b, 0) / _loo.length : null;
  const _q = _avgLoo != null ? _avgLoo : _avgR2;
  const _anyGp = models.some(m => m && m.isGp);
  const _gpPending = A.designerSurrogate === 'gp' && A._gpFitting;
  // Saturated: a polynomial with no more runs than terms passes through every point, so its R² is 1 by construction
  // and says nothing. Dogfood 11 Dec: 4 runs, 4 terms read "Excellent · R² 1.00". Without LOO, say so instead.
  const _saturated = _avgLoo == null && _asmDesignerSaturated(models);
  // One or two runs to spare (dogfood 11 Dec: 4 runs, 3 terms read "Excellent · R² 0.98"): a high R² is close to
  // guaranteed there, so it reads "Few runs" until there are more runs than that or LOO can check it.
  const _fewSpare = !_saturated && _avgLoo == null && (models || []).some(m => m && !m.isGp && Number.isFinite(m.n) && Number.isFinite(m.p) && m.p > 0 && m.n - _asmDesignerEffP(m) <= 2);
  const _qLabel = _saturated ? flMsg('ui.nl.ca.sat_fat', null, "Saturated") : _q == null ? flMsg('ui.asd.q_no_fit', null, "no fit") : _fewSpare ? flMsg('ui.asd.q_few_runs', null, "Few runs") : _q > 0.9 ? flMsg('ui.asd.q_excellent', null, "Excellent") : _q > 0.75 ? flMsg('ui.rpt.badge_good', null, "Good") : _q > 0.5 ? flMsg('ui.asd.q_fair', null, "Fair") : flMsg('ui.asd.q_weak', null, "Weak");
  const _qCls   = _saturated ? 'weak' : _q == null ? 'none' : _fewSpare ? 'fair' : _q > 0.75 ? 'good' : _q > 0.5 ? 'fair' : 'weak';
  const _r2Range = _saturated ? flMsg('ui.asd.no_spare_runs', null, "no spare runs") : _qR2.length
    // One number when the ends agree (dogfood 15 Dec: "R² 0.99–0.99" for one output).
    ? (Math.min(..._qR2).toFixed(2) === Math.max(..._qR2).toFixed(2) ? Math.min(..._qR2).toFixed(2) : `${Math.min(..._qR2).toFixed(2)}–${Math.max(..._qR2).toFixed(2)}`)
    : (_avgLoo != null ? `${_avgLoo.toFixed(2)} ${flMsg('ui.asd.loo_short', null, "(LOO)")}` : '—');
  const _qNote = _avgLoo != null ? flMsg('ui.asd.q_crossvalidated', null, "cross-validated") : (nObs < 5 ? flMsg('ui.asd.q_few_points', null, "few data points — treat as indicative") : flMsg('ui.asd.q_training_fit', null, "training fit"));
  // Model quality is folded into the Model-health header (below) rather than a
  // separate floating pill — both answer "can I trust this fit?".
  const quality = {
    gpPending: _gpPending, gpNeedLoo: (_anyGp && _avgLoo == null),
    label: _qLabel, cls: _qCls, r2Range: _r2Range, note: _qNote, avgLoo: _avgLoo, nObs,
  };
  // The 1→2→3→4 workflow moved BELOW the diagnostic cards — a footer reference,
  // so the top leads with the model verdict and the actionable cards.
  const flowStripHtml = `<div class="asm-designer-flowstrip asm-designer-flowstrip-foot"><span class="asm-step-badge">1</span> ${flMsg('ui.asd.flow_steps', null, "pick outputs &amp; inputs (sidebar) <span class=\"fl-ar fl-ar-e\"></span> <span class=\"asm-step-badge\">2</span> set a <strong>Target</strong> on a result <span class=\"fl-ar fl-ar-e\"></span> <span class=\"asm-step-badge\">3</span> <strong>Find optimal</strong> <span class=\"fl-ar fl-ar-e\"></span> <span class=\"asm-step-badge\">4</span> Apply the recipe")}</div>`;

  // Set the cache BEFORE building innerHTML: the Progress card's learning curve reads
  // it during the template, so a stale (previous-render) cache with a different
  // output set would mis-index yAll. All fields below are already computed above.
  _asmAnalyze._designerCache = { inputs, outputs, models, xAll, xByOutput, yLists, inputStats, yAll, runMeta, rowIds: inputRows.map(o => o.r && o.r._rowId) };
  // A lowest / highest goal scores against THESE runs' measured range. The range was stored when the goal was picked,
  // so a goal kept from another study (a paint DOE's $1.41-2.05/kg) judged every granola recipe "far off" (dogfood 12 Dec).
  outputs.forEach((c, k) => {
    const t = _asmAnalyze.designerTargets && _asmAnalyze.designerTargets[c.key], ys = (yLists[k] || []).filter(Number.isFinite);
    if (t && (t.mode === 'minimize' || t.mode === 'maximize') && ys.length) { t.val = Math.min(...ys); t.val2 = Math.max(...ys); }
  });

  // Build the three advisory cards first (each stashes its summary bits), then wrap
  // them in one collapsible group whose header can roll them up to a single line.
  // Nothing fits: the callout says why, and sliders, predictions and advice with no model behind them stay hidden (the
  // grid is kept in the DOM, so nothing reading it has to care).
  const _cantFit = _asmDesignerCantFitHtml(A, inputs, outputs, models, xAll, xByOutput);
  const _mhHtml = _asmDesignerModelHealthHtml(A, inputs, outputs, models, looR2s, inputStats, yLists, quality);
  const _nrHtml = _asmDesignerNextRunsHtml(A, inputs, outputs, models, looR2s, inputStats);
  const _pcHtml = _asmDesignerProgressHtml(A, inputs, outputs);
  const _advisorHtml = _asmDesignerAdvisorGroupHtml(A, _mhHtml, _nrHtml, _pcHtml);
  // The advisor's toggle + collapsed rollup live in the (pinned) Designer titlebar,
  // outside the scrolling pane — fill that slot here (it's rendered by the shell).
  const _advHdr = (typeof document !== 'undefined') ? document.getElementById('asm-adv-hdr') : null;
  if (_advHdr) _advHdr.innerHTML = _asmDesignerAdvisorHeaderHtml(A, quality, !_cantFit && !!(_mhHtml || _nrHtml || _pcHtml));

  wrap.innerHTML = `
    ${(!_cantFit && typeof obTipHtml === 'function' && typeof hasFeature === 'function' && hasFeature('ai.analysis'))
      ? obTipHtml('doe-designer', flMsg('ui.asd.obtip_askai', null, "<strong>Ask AI</strong> explains the model.") + (hasFeature('doe.optimizer') ? flMsg('ui.asd.obtip_suggest', null, " <strong>Suggest next experiments</strong> ranks your next runs.") : ''))
      : ''}
    ${_cantFit}
    ${/* The grid is hidden, and Free's inverse-design teaser with it. */ (_cantFit && typeof hasFeature === 'function' && !hasFeature('doe.optimizer')) ? _asmDesignerProLock(A) : ''}
    ${_cantFit ? '' : _advisorHtml}
    ${_cantFit ? '' : flowStripHtml}
    ${_cantFit ? '' : _asmDesignerRepeatsHtml(inputs, xAll)}
    <div class="asm-designer-grid"${_cantFit ? ' style="display:none"' : ''}>
      <div class="asm-designer-inputs">
        <div class="asm-designer-section-title"><span class="asm-step-badge">1</span> ${flMsg('ui.asd.inputs_sub', null, "Inputs")}
          <span class="asm-designer-curvebar">
            <label class="asm-designer-curvetoggle" data-tip="${flMsg('ui.asd.curves_tip', null, "Show a predicted-response curve under each input. Turn off for a compact list when you have many inputs.")}">
              <input type="checkbox" ${A.designerShowProfiles ? 'checked' : ''} onchange="_asmDesignerToggleProfiles(this.checked)" />
              ${flMsg('ui.doegen.resp_curves', null, "Curves")}
            </label>
            ${A.designerShowProfiles && outputs.length ? (
              !models.some(Boolean)
                ? `<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.asd.no_model_plot', null, "no model to plot")}</span>`
                : (outputs.length > 1
                  ? `<select onchange="_asmDesignerSetProfileOutput(this.value)" data-tip="${flMsg('ui.asd.curve_output_tip', null, "Which output the response curves describe. They show one output at a time.")}">
                       ${outputs.map((o, oi) => `<option value="${esc(o.key)}"${oi === _asmDesignerProfileIndex(A, outputs, models) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}
                     </select>`
                  : `<span>${flMsg('ui.asd.showing', null, "showing")} <strong style="color:var(--dk-text-2, #334155)">${esc(outputs[0].label)}</strong></span>`)
            ) : ''}
          </span>
        </div>
        ${sliderRows}
        <div id="asm-designer-rx" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${_asmDesignerRxLiveHtml()}</div>
        <div class="asm-designer-help">
          ${flMsg('ui.asd.model_prefix', null, "Model: ")}<strong>${_usingGp ? flMsg('ui.asd.model_gp', null, "Gaussian process") : (A.designerModelType === 'linear' ? flMsg('ui.viz.linear', null, "Linear") : A.designerModelType === 'quadratic' ? flMsg('ui.aplt.type_quadratic', null, "Quadratic") : flMsg('ui.asd.model_quadint', null, "Quadratic + interactions"))}</strong> ·
          ${_gpFellBack ? `<span style="color:var(--dk-amber-fg, #b45309)">${esc(_gpFellBack)}</span> ·` : ''}
          ${xAll.length} ${flMsg('ui.asd.complete_inputs_note', null, "rows with complete inputs · fit per output · predictions update as you drag.")}
        </div>
      </div>
      <div class="asm-designer-outputs">
        <div class="asm-designer-section-title">
          <span class="asm-step-badge">2</span> ${flMsg('ui.asd.predicted_outputs', null, "Predicted outputs")} <span style="color:var(--dk-faint, #94a3b8);font-weight:400;font-size:11px">${flMsg('ui.asd.target_hint', null, "set a target on any row · ± 95% PI")}</span>
          <span style="flex:1"></span>
          <button class="btn btn-secondary btn-sm" onclick="_asmDesignerExportModels()" data-tip="${flMsg('ui.asd.export_models_tip', null, "Copy the fitted coefficients as TSV, Python (NumPy), or R.")}"><img class="emoji-icon-sm" src="icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt=""> ${flMsg('ui.asd.export_models', null, "Export models")}</button>
        </div>
        <table class="asm-designer-table">
          <thead><tr>
            <th>${flMsg('ui.asd.col_output', null, "Output")}</th>
            <th>${flMsg('ui.props.predicted', null, "Predicted")}</th>
            <th>${flMsg('ui.rpt.col_target', null, "Target")}</th>
            <th>${flMsg('ui.asd.observed_range', null, "Observed range")}</th>
            <th>${flMsg('ui.doegen.model', null, "Model")}</th>
          </tr></thead>
          <tbody>${predictionRows}</tbody>
        </table>
        <div class="asm-designer-invdesign">${hasFeature('doe.optimizer') ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.html.template.ba832b7c8f", { defaultValue: "<div class=\"asm-designer-section-title\" style=\"margin-top:10px\"><span class=\"asm-step-badge\">3</span> {{p0}} <span style=\"color:var(--dk-faint, #94a3b8);font-weight:400;font-size:11px\">{{p1}}</span><span style=\"flex:1\"></span><button class=\"asm-designer-help-link\" onclick=\"_asmDesignerExplainMethods()\" data-tip=\"{{p2}}\">ⓘ {{p3}}</button></div> {{p4}} <div style=\"display:grid;grid-template-columns:1fr 1fr;gap:6px\"> <button class=\"btn btn-primary fl-viewer-ok btn-sm\" style=\"width:100%\" onclick=\"_asmDesignerFindOptimal()\" data-tip=\"{{p5}}\">↦ {{p6}}{{p7}}</button> <div style=\"display:flex;gap:2px\"> <button class=\"btn btn-secondary btn-sm\" style=\"flex:1\" onclick=\"_asmDesignerShowTopCandidates()\" data-tip=\"{{p8}}\">{{p9}}{{p10}}</button> <input type=\"number\" value=\"{{p11}}\" min=\"1\" max=\"50\" data-tip=\"{{p12}}\" oninput=\"_asmDesignerSetTopN(this.value)\" class=\"asm-designer-num-input\" style=\"width:38px;padding:4px 2px;border:1px solid var(--border);border-radius:6px;font-size:12px;text-align:center\" /> </div> </div> <div class=\"asm-designer-role-cap\"><span class=\"asm-role-cap-use\">{{p13}}</span> → {{p14}}</div> <div class=\"asm-designer-al-cluster\" style=\"margin-top:9px\"> <button class=\"btn btn-secondary btn-sm asm-btn-suggest\" onclick=\"_asmDesignerSuggestExperiments()\" style=\"width:100%\" data-tip=\"{{p15}}\"><span class=\"fl-search\" aria-hidden=\"true\"></span> {{p16}} <span style=\"color:#10b981;font-weight:600\">(AL)</span></button> <div style=\"margin-top:6px;display:flex;align-items:center;gap:6px;opacity:{{p17}}\"{{p18}}> <span style=\"font-size:10px;color:var(--dk-faint, #94a3b8);white-space:nowrap\">{{p19}}</span> <input type=\"range\" min=\"0\" max=\"3\" step=\"0.1\" value=\"{{p20}}\" oninput=\"_asmDesignerSetKappa(this.value)\"{{p21}} style=\"flex:1;min-width:0;cursor:{{p22}}\"{{p23}} /> <span style=\"font-size:10px;color:var(--dk-faint, #94a3b8);white-space:nowrap\">{{p24}}</span> <span id=\"asm-designer-kappa-label\" style=\"font-size:10px;color:var(--dk-muted, #64748b);min-width:62px;text-align:right;white-space:nowrap\">{{p25}}</span> </div> </div> <div style=\"margin-top:7px;display:flex;gap:6px;align-items:center\"> <label style=\"font-size:11px;color:var(--dk-muted, #64748b);white-space:nowrap\">{{p26}}</label> <span class=\"asm-toggle-group stab-seg\" role=\"group\" aria-label=\"{{p27}}\" style=\"flex:1;min-width:0\" data-tip=\"{{p28}}\">{{p29}}</span> <button class=\"btn btn-secondary btn-sm\" onclick=\"_asmDesignerClearTargets()\" data-tip=\"{{p30}}\">{{p31}}</button> </div> <div style=\"margin-top:7px;display:flex;align-items:center;gap:6px\"> <label style=\"font-size:11px;color:var(--dk-muted, #64748b);white-space:nowrap\">{{p32}}</label> <div class=\"asm-toggle-group\" style=\"flex:1;margin-bottom:0\"> <button class=\"asm-toggle{{p33}}\" onclick=\"_asmDesignerSetScoreType('rmse')\" data-tip=\"{{p34}}\">√Σerr²</button> <button class=\"asm-toggle{{p35}}\" onclick=\"_asmDesignerSetScoreType('desirability')\" data-tip=\"{{p36}}\">{{p37}}</button> </div> <button class=\"asm-designer-help-link\" onclick=\"_asmDesignerExplainScore()\" data-tip=\"{{p38}}\">ⓘ</button> </div>", p0: flMsg('ui.asd.inverse_design', null, "Inverse design"), p1: activeK.length === 1 ? flMsg('ui.asd.active_targets_n', { n: activeK.length }, "{{n}} active target") : flMsg('ui.asd.active_targets_np', { n: activeK.length }, "{{n}} active targets"), p2: flMsg('ui.asd.which_to_use_tip', null, "Find optimal and Show top pick a recipe from the model.&#10;Suggest (AL) picks runs that improve the model.&#10;&#10;Click for the full guide."), p3: flMsg('ui.asd.which_to_use', null, "Which to use?"), p4: A._designerSearchStale ? `<div style="margin:4px 0 7px;padding:6px 9px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:5px;font-size:11px;color:var(--dk-amber-fg, #78350f)">${esc(A._designerSearchStale)} ${flMsg('ui.asd.rerun_with_model', null, "Run <strong>Find optimal</strong> again to search with the model now selected.")}</div>` : '', p5: flMsg('ui.asd.find_optimal_tip', null, "Run a grid/random search across the input space and dock the sliders to the best candidate that meets your active targets."), p6: flMsg('ui.asd.find_optimal', null, "Find optimal"), p7: activeK.length ? ` · ${activeK.length === 1 ? flMsg('ui.asd.n_targets_label', { n: activeK.length }, "{{n}} target") : flMsg('ui.asd.n_targets_label_p', { n: activeK.length }, "{{n}} targets")}` : '', p8: flMsg('ui.asd.show_top_tip', null, "Run a search and show the top N candidate input combinations (max 50)."), p9: flMsg('ui.asd.show_top_pre', null, "Show top "), p10: A.designerTopN||10, p11: A.designerTopN||10, p12: flMsg('ui.asd.top_n_tip', null, "Number of candidates to show (1–50)"), p13: flMsg('ui.asd.use_model', null, "Use the model"), p14: flMsg('ui.asd.use_model_desc', null, "the best recipe to act on now"), p15: flMsg('ui.asd.suggest_tip', null, "Rank experiments by how much they would improve the model. With a target: predicted gain plus uncertainty."), p16: flMsg('ui.asd.suggest_next', null, "Suggest next experiments"), p17: activeK.length ? 1 : 0.5, p18: activeK.length ? '' : ' data-tip="' + flMsg('ui.asd.kappa_disabled_tip', null, "With no target, Suggest ranks by model uncertainty and the dial does nothing. Set a target in step 2.") + '"', p19: flMsg('ui.asd.exploit', null, "Exploit"), p20: (A.designerKappa != null && Number.isFinite(A.designerKappa)) ? A.designerKappa : 1.5, p21: activeK.length ? '' : ' disabled', p22: activeK.length ? 'pointer' : 'not-allowed', p23: activeK.length ? ' data-tip="' + flMsg('ui.asd.kappa_tip', null, "Tunes Suggest (AL). Left: refine near the predicted optimum. Right: try what the model knows least.") + '"' : '', p24: flMsg('ui.asd.explore', null, "Explore"), p25: activeK.length ? _asmDesignerKappaWord((A.designerKappa != null && Number.isFinite(A.designerKappa)) ? A.designerKappa : 1.5) : flMsg('ui.asd.no_target_label', null, "no target"), p26: flMsg('ui.asd.resolution', null, "Resolution"), p27: flMsg('ui.asd.resolution', null, "Resolution"), p28: flMsg('ui.asd.resolution_tip', null, "Candidates tried per search. Fast ≈ 1,000 · Balanced ≈ 5,000 · Thorough ≈ 20,000."), p29: [[1000, flMsg('ui.asd.fast', null, "Fast"), (A.designerSearchCount || 5000) <= 1500], [5000, flMsg('ui.asd.balanced', null, "Balanced"), (A.designerSearchCount || 5000) > 1500 && (A.designerSearchCount || 5000) < 12000], [20000, flMsg('ui.asd.thorough', null, "Thorough"), (A.designerSearchCount || 5000) >= 12000]].map(([v, lbl, on]) =>
                `<button type="button" class="asm-toggle${on ? ' on' : ''}" aria-pressed="${on}" style="flex:1" onclick="flSegPick(this); _asmAnalyze.designerSearchCount=${v}">${lbl}</button>`).join(''), p30: flMsg('ui.asd.clear_targets_tip', null, "Clear all targets and hide the candidates panel"), p31: flMsg('ui.common.clear', null, "Clear"), p32: flMsg('ui.asd.scoring', null, "Scoring"), p33: A.designerScoreType==='rmse'?' on':'', p34: flMsg('ui.asd.rmse_tip', null, "Sum of squared normalized errors (default). Lower = better. Tolerates missing one target if others compensate."), p35: A.designerScoreType==='desirability'?' on':'', p36: flMsg('ui.asd.desir_tip', null, "Derringer-Suich geometric-mean desirability. 0 = any one target fully missed; 1 = all met. Strict — won't trade off targets."), p37: flMsg('ui.viz.plot_desirability', null, "Desirability"), p38: flMsg('ui.asd.score_help_tip', null, "√Σerr² vs Desirability — what's the difference?") }) : (`
          <div class="asm-designer-section-title" style="margin-top:10px"><span class="asm-step-badge">3</span> ${flMsg('ui.asd.inverse_design', null, "Inverse design")} <span style="color:var(--dk-faint, #94a3b8);font-weight:400;font-size:11px">${activeK.length === 1 ? flMsg('ui.asd.active_targets_n', { n: activeK.length }, "{{n}} active target") : flMsg('ui.asd.active_targets_np', { n: activeK.length }, "{{n}} active targets")}</span><span style="flex:1"></span><button class="asm-designer-help-link" onclick="_asmDesignerExplainMethods()" data-tip="${flMsg('ui.asd.which_to_use_tip', null, "Find optimal and Show top pick a recipe from the model.&#10;Suggest (AL) picks runs that improve the model.&#10;&#10;Click for the full guide.")}">ⓘ ${flMsg('ui.asd.which_to_use', null, "Which to use?")}</button></div>
          ${A._designerSearchStale ? `<div style="margin:4px 0 7px;padding:6px 9px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:5px;font-size:11px;color:var(--dk-amber-fg, #78350f)">${esc(A._designerSearchStale)} ${flMsg('ui.asd.rerun_with_model', null, "Run <strong>Find optimal</strong> again to search with the model now selected.")}</div>` : ''}
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
            <button class="btn btn-primary fl-viewer-ok btn-sm" style="width:100%" onclick="_asmDesignerFindOptimal()" data-tip="${flMsg('ui.asd.find_optimal_tip', null, "Run a grid/random search across the input space and dock the sliders to the best candidate that meets your active targets.")}">↦ ${flMsg('ui.asd.find_optimal', null, "Find optimal")}${activeK.length ? ` · ${activeK.length === 1 ? flMsg('ui.asd.n_targets_label', { n: activeK.length }, "{{n}} target") : flMsg('ui.asd.n_targets_label_p', { n: activeK.length }, "{{n}} targets")}` : ''}</button>
            <div style="display:flex;gap:2px">
              <button class="btn btn-secondary btn-sm" style="flex:1" onclick="_asmDesignerShowTopCandidates()" data-tip="${flMsg('ui.asd.show_top_tip', null, "Run a search and show the top N candidate input combinations (max 50).")}">${flMsg('ui.asd.show_top_pre', null, "Show top ")}${A.designerTopN||10}</button>
              <input type="number" value="${A.designerTopN||10}" min="1" max="50" data-tip="${flMsg('ui.asd.top_n_tip', null, "Number of candidates to show (1–50)")}" oninput="_asmDesignerSetTopN(this.value)" class="asm-designer-num-input" style="width:38px;padding:4px 2px;border:1px solid var(--border);border-radius:6px;font-size:12px;text-align:center" />
            </div>
          </div>
          <div class="asm-designer-role-cap"><span class="asm-role-cap-use">${flMsg('ui.asd.use_model', null, "Use the model")}</span> → ${flMsg('ui.asd.use_model_desc', null, "the best recipe to act on now")}</div>
          <div class="asm-designer-al-cluster" style="margin-top:9px">
            <button class="btn btn-secondary btn-sm asm-btn-suggest" onclick="_asmDesignerSuggestExperiments()" style="width:100%" data-tip="${flMsg('ui.asd.suggest_tip', null, "Rank experiments by how much they would improve the model. With a target: predicted gain plus uncertainty.")}"><span class="fl-search" aria-hidden="true"></span> ${flMsg('ui.asd.suggest_next', null, "Suggest next experiments")} <span style="color:#10b981;font-weight:600">(AL)</span></button>
            <div style="margin-top:6px;display:flex;align-items:center;gap:6px;opacity:${activeK.length ? 1 : 0.5}"${activeK.length ? '' : ' data-tip="' + flMsg('ui.asd.kappa_disabled_tip', null, "With no target, Suggest ranks by model uncertainty and the dial does nothing. Set a target in step 2.") + '"'}>
              <span style="font-size:10px;color:var(--dk-faint, #94a3b8);white-space:nowrap">${flMsg('ui.asd.exploit', null, "Exploit")}</span>
              <input type="range" min="0" max="3" step="0.1" value="${(A.designerKappa != null && Number.isFinite(A.designerKappa)) ? A.designerKappa : 1.5}" oninput="_asmDesignerSetKappa(this.value)"${activeK.length ? '' : ' disabled'} style="flex:1;min-width:0;cursor:${activeK.length ? 'pointer' : 'not-allowed'}"${activeK.length ? ' data-tip="' + flMsg('ui.asd.kappa_tip', null, "Tunes Suggest (AL). Left: refine near the predicted optimum. Right: try what the model knows least.") + '"' : ''} />
              <span style="font-size:10px;color:var(--dk-faint, #94a3b8);white-space:nowrap">${flMsg('ui.asd.explore', null, "Explore")}</span>
              <span id="asm-designer-kappa-label" style="font-size:10px;color:var(--dk-muted, #64748b);min-width:62px;text-align:right;white-space:nowrap">${activeK.length ? _asmDesignerKappaWord((A.designerKappa != null && Number.isFinite(A.designerKappa)) ? A.designerKappa : 1.5) : flMsg('ui.asd.no_target_label', null, "no target")}</span>
            </div>
          </div>
          <div style="margin-top:7px;display:flex;gap:6px;align-items:center">
            <label style="font-size:11px;color:var(--dk-muted, #64748b);white-space:nowrap">${flMsg('ui.asd.resolution', null, "Resolution")}</label>
            <span class="asm-toggle-group stab-seg" role="group" aria-label="${flMsg('ui.asd.resolution', null, "Resolution")}" style="flex:1;min-width:0"
                  data-tip="${flMsg('ui.asd.resolution_tip', null, "Candidates tried per search. Fast ≈ 1,000 · Balanced ≈ 5,000 · Thorough ≈ 20,000.")}">${[[1000, flMsg('ui.asd.fast', null, "Fast"), (A.designerSearchCount || 5000) <= 1500], [5000, flMsg('ui.asd.balanced', null, "Balanced"), (A.designerSearchCount || 5000) > 1500 && (A.designerSearchCount || 5000) < 12000], [20000, flMsg('ui.asd.thorough', null, "Thorough"), (A.designerSearchCount || 5000) >= 12000]].map(([v, lbl, on]) =>
                `<button type="button" class="asm-toggle${on ? ' on' : ''}" aria-pressed="${on}" style="flex:1" onclick="flSegPick(this); _asmAnalyze.designerSearchCount=${v}">${lbl}</button>`).join('')}</span>
            <button class="btn btn-secondary btn-sm" onclick="_asmDesignerClearTargets()" data-tip="${flMsg('ui.asd.clear_targets_tip', null, "Clear all targets and hide the candidates panel")}">${flMsg('ui.common.clear', null, "Clear")}</button>
          </div>
          <div style="margin-top:7px;display:flex;align-items:center;gap:6px">
            <label style="font-size:11px;color:var(--dk-muted, #64748b);white-space:nowrap">${flMsg('ui.asd.scoring', null, "Scoring")}</label>
            <div class="asm-toggle-group" style="flex:1;margin-bottom:0">
              <button class="asm-toggle${A.designerScoreType==='rmse'?' on':''}" onclick="_asmDesignerSetScoreType('rmse')" data-tip="${flMsg('ui.asd.rmse_tip', null, "Sum of squared normalized errors (default). Lower = better. Tolerates missing one target if others compensate.")}">√Σerr²</button>
              <button class="asm-toggle${A.designerScoreType==='desirability'?' on':''}" onclick="_asmDesignerSetScoreType('desirability')" data-tip="${flMsg('ui.asd.desir_tip', null, "Derringer-Suich geometric-mean desirability. 0 = any one target fully missed; 1 = all met. Strict — won't trade off targets.")}">${flMsg('ui.viz.plot_desirability', null, "Desirability")}</button>
            </div>
            <button class="asm-designer-help-link" onclick="_asmDesignerExplainScore()" data-tip="${flMsg('ui.asd.score_help_tip', null, "√Σerr² vs Desirability — what's the difference?")}">ⓘ</button>
          </div>`)) : _asmDesignerProLock(A)}
        </div>
        ${_asmDesignerBestRecipeHtml(A, inputs, outputs, models, sliderVals, sigDigits)}
      </div>
    </div>
    ${candidatesHtml}
    ${_asmDesignerDiagnosticsHtml(A, inputs, outputs, models, xByOutput, yLists)}
    ${_asmDesignerTornadoHtml(A, inputs, outputs, models, xAll)}
    ${_asmDesignerCoeffsHtml(A, inputs, outputs, models)}
  `;
  // (Cache is set above, before innerHTML — see note there. xAll = input
  //  observation space / slider bounds; xByOutput[k] = the rows that fit output k.)
  // Scroll handling. Normally restore the pre-render position (sync + one rAF in
  // case content height shifted). But when an action asked to reveal the candidates
  // panel (Show top / Suggest AL), fold that scroll into the render's OWN restore so
  // it can't be cancelled by a later re-render — notably the GP two-render defer,
  // which fires a second render mid-animation and otherwise yanks the pane back.
  // The flag persists until a render actually finds the panel, so whichever render
  // is last wins.
  if (A._pendingScrollToCandidates && A.designerShowCandidates) {
    const _cand = wrap.querySelector('.asm-designer-candidates');
    if (_cand) {
      A._pendingScrollToCandidates = false;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const p = wrap.querySelector('.asm-designer-candidates');
        if (p) p.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }));
    } else {
      wrap.scrollTop = _prevScroll;
      requestAnimationFrame(() => { wrap.scrollTop = _prevScroll; });
    }
  } else {
    wrap.scrollTop = _prevScroll;
    requestAnimationFrame(() => { wrap.scrollTop = _prevScroll; });
  }
}

// "Model health" read — the consolidated "can I trust this fit AND its
// Find-optimal result?" answer, built entirely from numbers the Designer already
// computes (n/p estimability, LOO-CV, ANOVA lack-of-fit) plus two cheap local
// checks: is the found optimum interior or pinned to a factor edge, and (for a
// GP surrogate) how big is the predictive uncertainty across the region. Compact
// colored chips, each with a plain-English tooltip. Rebuilt on every refit since
// it rides _asmRenderDesigner's innerHTML. First slice of the Sequential DOE loop
// (docs/SEQUENTIAL_DOE_LOOP_PLAN.md) — a pure READ, no new actions, deliberately.
// When NOTHING fits (inputs + outputs are selected but every model is null), the
// health / next-runs / quality cards all return '' and the top of the Designer
// goes silent — confusing. This diagnoses WHY and says what to do, with a one-click
// fix where there is one. Returns '' whenever at least one model fits.
// The single project that would give the most complete rows — the scope suggestion when a cross-project selection can't
// fit. Each project is judged on the inputs IT uses: over a mixed library no row has all 47, so asking for every selected
// input found nothing and the button never showed. A row counts when it has them all and a test result, and there must be
// enough rows for a straight-line model of those inputs, or the button leads to "Can't build a model".
// Formula-grain only (filterFormulationIds scopes by formula id). Returns null
// unless the rows span >1 project AND some project yields ≥5 complete rows.
function _asmDesignerBestScopeProject(inputs, axes) {
  try {
    const rows = (typeof _asmState !== 'undefined' && _asmState.rows) || [];
    const grain = (typeof db !== 'undefined' && db.assembler && db.assembler.rowGrain) || 'formulation';
    if (grain !== 'formulation' || !rows.length) return null;
    const pidOf = new Map((db.formulations || []).map(f => [f.id, f.projectId]));
    const has = (r, c) => Number.isFinite(parseFloat(_asmPctVal(r, c)));
    const outs = ((_asmAnalyze && _asmAnalyze.numericCols) || []).filter(c => c.key.startsWith('param:'));
    const rowsBy = {};
    rows.forEach(r => { const pid = pidOf.get(_asmRowEntityId(r._rowId)); if (pid) (rowsBy[pid] = rowsBy[pid] || []).push(r); });
    const byProj = {};
    Object.keys(rowsBy).forEach(pid => {
      const own = inputs.filter(c => rowsBy[pid].some(r => has(r, c)));
      const complete = own.length ? rowsBy[pid].filter(r => own.every(c => has(r, c)) && outs.some(c => has(r, c))).length : 0;
      byProj[pid] = { pid, complete: complete >= own.length + 2 ? complete : 0,
        onAxes: (axes || []).length ? rowsBy[pid].filter(r => axes.every(c => has(r, c))).length : 0 };
    });
    const projCount = Object.keys(byProj).length;
    if (projCount < 2) return null;
    const best = Object.values(byProj).filter(x => x.complete >= 5).sort((a, b) => (b.onAxes - a.onAxes) || (b.complete - a.complete))[0];   // the study the plot's axes are from, first
    if (!best) return null;
    const p = (db.projects || []).find(x => x.id === best.pid);
    return { pid: best.pid, name: (p && p.name) || flMsg('ui.asd.this_project', null, "this project"), complete: best.complete };
  } catch (_) { return null; }
}

// Scope the DOE matrix (and therefore the Designer) to one project's formulas, then
// refit. Invoked only from the can't-fit suggestion — never automatically.
function _asmDesignerScopeToProject(pid) {
  try {
    const asm = (typeof asmInit === 'function') ? asmInit() : (db.assembler || {});
    const ids = (db.formulations || []).filter(f => f.projectId === pid && !f.deletedAt).map(f => f.id);
    if (!ids.length) return;
    asm.filterFormulationIds = ids;
    // Sliders sat at library values (Designer's clamped to this study's minimums, predicting far outside its results).
    if (_asmAnalyze) { _asmAnalyze.contourOthers = {}; _asmAnalyze.designerSliders = {}; _asmAnalyze.designerMixtureTouched = false; _asmAnalyze._scatterPair = null; }
    try { if (typeof saveDB === 'function') saveDB(); } catch (_) {}
    if (typeof renderDoeMatrix === 'function') renderDoeMatrix();   // rebuild _asmState (scoped rows + cols)
    // Every Analyze tab reads the new columns: Contour and 3D reseat their axes, the Designer refits.
    if (_asmAnalyze && _asmAnalyze.open && typeof asmOpenScatter === 'function') asmOpenScatter();
    else if (typeof _asmRenderDesigner === 'function') _asmRenderDesigner();
    const p = (db.projects || []).find(x => x.id === pid);
    if (typeof toast === 'function') toast((ids.length === 1 ? flMsg('ui.asd.scoped_toast', { name: (p && p.name) || flMsg('ui.asd.the_project', null, "the project"), n: ids.length }, "Scoped to “{{name}}” — {{n}} formula") : flMsg('ui.asd.scoped_toast_p', { name: (p && p.name) || flMsg('ui.asd.the_project', null, "the project"), n: ids.length }, "Scoped to “{{name}}” — {{n}} formulas")) + '.');
  } catch (_) {}
}

function _asmStudyBtnHtml(scope) {
  return `<button class="btn btn-secondary btn-sm asm-cantfit-btn" onclick="_asmDesignerScopeToProject('${escJsAttr(scope.pid)}')">${flMsg('ui.asd.analyze_just_study', { name: scope.name, n: scope.complete }, "Analyze just “{{name}}” ({{n}} formulas)")}</button>`;
}
// For a plot that needs one study: the lead and the button, or null when no study would help.
function _asmStudyNoteHtml(lead, inputs, axes) {
  const scope = _asmDesignerBestScopeProject(inputs, axes);
  return scope ? `<div>${esc(lead)}</div><div style="margin-top:6px">${_asmStudyBtnHtml(scope)}</div>` : null;
}

function _asmDesignerCantFitHtml(A, inputs, outputs, models, xAll, xByOutput) {
  if (!inputs || !inputs.length || !outputs || !outputs.length) return '';  // the empty-state screen handles this
  if ((models || []).some(Boolean)) return '';                              // something fit → normal cards
  const modelType = A.designerModelType || 'linear';
  const p = (typeof _statModelBasis === 'function') ? _statModelBasis(inputs.length, modelType).p : inputs.length + 1;
  const maxRows = Math.max(0, ...((xByOutput || []).map(x => x.length)));
  let reason, fix, action = '';
  if (!xAll || xAll.length === 0) {
    reason = flMsg('ui.asd.cantfit_no_input_rows', null, "No row has every selected input.");
    fix = flMsg('ui.asd.cantfit_pick_study', null, "Pick one study, or deselect inputs that don’t apply to every row.");
    // Suggestion (not automatic): if one project would give a fittable set, offer to
    // scope to it in one click. Only surfaces AFTER the fit fails, and only when the
    // selection actually spans several projects.
    const scope = _asmDesignerBestScopeProject(inputs);
    if (scope) action = _asmStudyBtnHtml(scope);
  } else if (maxRows === 0) {
    reason = flMsg('ui.asd.cantfit_no_output', null, "No row has a measured value for any selected output.");
    fix = flMsg('ui.asd.cantfit_choose_outputs', null, "Choose outputs your formulas actually have test results for.");
  } else if (maxRows < p + 1) {
    reason = (maxRows === 1 ? flMsg('ui.asd.cantfit_few_usable_one', { n: maxRows, model: modelType === 'quadratic-int' ? flMsg('ui.asd.model_quadint', null, "Quadratic + interactions") : modelType, p }, "Only {{n}} usable run for a {{model}} model that needs {{p}} terms.") : flMsg('ui.asd.cantfit_few_usable_many', { n: maxRows, model: modelType === 'quadratic-int' ? flMsg('ui.asd.model_quadint', null, "Quadratic + interactions") : modelType, p }, "Only {{n}} usable runs for a {{model}} model that needs {{p}} terms."));
    fix = flMsg('ui.asd.cantfit_simpler', null, "Fit a simpler model, use fewer inputs, or add runs.");
    if (modelType !== 'linear') action = `<button class="btn btn-secondary btn-sm asm-cantfit-btn" onclick="_asmDesignerSetModel('linear')">${flMsg('ui.asd.switch_linear', null, "Switch to Linear")}</button>`;
  } else {
    reason = flMsg('ui.asd.cantfit_singular', null, "The fit came out singular — the inputs are likely collinear.");
    fix = flMsg('ui.asd.cantfit_mixture_sum', null, "Common when mixture components sum to a constant. Try fewer inputs, or a different model.");
  }
  return `<div class="asm-mh-card asm-cantfit">
      <div class="asm-cantfit-head"><span class="asm-cantfit-icon" aria-hidden="true">⚠</span> ${flMsg('ui.asd.cantfit_title', null, "Can’t build a model yet")}</div>
      <div class="asm-cantfit-reason">${esc(reason)}</div>
      <div class="asm-cantfit-fix">${esc(fix)}${action ? ' ' + action : ''}</div>
    </div>`;
}

// PURE. True when any fitted polynomial has no more runs than terms (no residual degrees of freedom).
// A model's terms as the Data chip counts them: in a mixture the components sum to a fixed total, so the intercept
// and the linear terms share one degree of freedom. The chip said "7 runs / 6 terms" while the verdict beside it
// called the same fit "Saturated · no spare runs" off p = 7 (dogfood 25 Dec). One count, used by both.
function _asmDesignerEffP(m) {
  if (!m || !Number.isFinite(m.p) || m.p <= 0) return 0;
  if (m.rank && m.rank < m.p) return m.rank;   // counted by the fit itself
  if (!(typeof _asmAnalyze !== 'undefined' && _asmAnalyze && _asmAnalyze.designerMixture)) return m.p;
  // A total held only roughly: squares repeat the products too, so at most k(k+1)/2 terms, not p − 1 (28 Dec).
  const k = (m.terms || []).filter(t => t && t.kind === 'linear').length;
  return Math.max(1, Math.min(m.p - 1, k && m.modelType !== 'linear' ? k * (k + 1) / 2 : m.p - 1));
}
function _asmDesignerSaturated(models) {
  return (models || []).some(m => m && !m.isGp && Number.isFinite(m.n) && Number.isFinite(m.p) && m.p > 0 && m.n <= _asmDesignerEffP(m));
}

function _asmDesignerModelHealthHtml(A, inputs, outputs, models, looR2s, inputStats, yLists, quality) {
  A._advisorHealthWorst = null; A._advisorHealthWorstLabel = '';   // for the collapsed advisor rollup
  const fitted = (models || []).filter(Boolean);
  if (!fitted.length || !inputs || !inputs.length) return '';
  const chips = [];
  let _worst = 'good', _worstLabel = '';   // worst status + which check, for the collapsed dot
  const _rank = { good: 0, neutral: 1, warn: 2, bad: 3 };
  const chip = (cls, label, val, tip) => {
    if (_rank[cls] > _rank[_worst]) { _worst = cls; _worstLabel = label; }
    chips.push(`<span class="asm-mh-chip asm-mh-${cls}" data-tip="${esc(tip)}" aria-label="${esc(label + ' — ' + val + '. ' + tip)}"><span class="asm-mh-dot"></span><strong>${esc(label)}</strong> ${esc(val)}</span>`);
  };

  // 1) Estimability — runs vs model terms (polynomials only; a GP has no fixed p).
  const polys = fitted.filter(m => !m.isGp);
  if (polys.length) {
    let worst = Infinity, wn = 0, wp = 0;
    // Mixture inputs sum to a fixed total, so the intercept and the linear terms share one degree of freedom: a
    // 3-component quadratic estimates 6 terms, as Generate's Scheffé count says, not 7 (DF-1214b #10).
    polys.forEach(m => { const pe = _asmDesignerEffP(m); const r = pe ? m.n / pe : Infinity; if (r < worst) { worst = r; wn = m.n; wp = pe; } });
    const cls = worst >= 2 ? 'good' : worst >= 1.3 ? 'warn' : 'bad';
    chip(cls, flMsg('ui.asd.mh_data', null, "Data"), `${wn} runs / ${wp} terms (${worst === Infinity ? '∞' : worst.toFixed(1)}×)`,
      flMsg('ui.asd.mh_data_tip', { n: wn, p: wp, x: worst === Infinity ? flMsg('ui.asd.mh_data_plenty', null, "plenty") : worst.toFixed(1) + '×' }, "{{n}} runs fitting {{p}} model terms ({{x}} the minimum). Aim for at least ~2×; below ~1.3× the coefficients are unstable and the fit is thin. Add runs (Suggest next experiments) to strengthen it."));
  } else {
    const gn = Math.max(0, ...fitted.map(m => m.n || 0));
    chip('good', flMsg('ui.asd.mh_data', null, "Data"), `${gn} runs (GP)`, flMsg('ui.asd.mh_gp_tip', { n: gn }, "A Gaussian process has no fixed term count — it uses all {{n}} runs. More runs sharpen it, especially near a curved response."));
  }

  // 2) Generalization — leave-one-out CV (the honest score). Report the WORST output.
  const loos = (looR2s || []).map((v, k) => ({ v, k })).filter(o => o.v != null);
  if (loos.length) {
    const worst = loos.reduce((a, b) => (b.v < a.v ? b : a));
    const cls = worst.v >= 0.75 ? 'good' : worst.v >= 0.5 ? 'warn' : 'bad';
    const mk = models[worst.k];
    const overfit = mk && !mk.isGp && Number.isFinite(mk.r2) && (mk.r2 - worst.v) > 0.2;
    chip(cls, flMsg('ui.asd.mh_generalization', null, "Generalization"), `LOO R² ${worst.v.toFixed(2)}${overfit ? flMsg('ui.asd.mh_overfits', null, " · overfits") : ''}`,
      flMsg('ui.asd.mh_loo_tip', null, "Worst-output leave-one-out cross-validated R² — how well the model predicts runs it did NOT see (honest, unlike training R²). ≥0.75 trustworthy · 0.5–0.75 rough · <0.5 weak.") + (overfit ? flMsg('ui.asd.mh_overfit_tip', { r2: mk.r2.toFixed(2), loo: worst.v.toFixed(2) }, "\n\nOVERFITS: this output fits its own runs well (training R² {{r2}}) but predicts held-out runs poorly (LOO {{loo}}). A gap that big means the model has largely MEMORISED your data instead of learning the pattern — so it predicts new formulas badly, and its Find-optimal recipe is chasing noise rather than a real optimum. Trust the LOO number, not the training R². Fix: use a simpler model (fewer terms), or add runs (Suggest next experiments).") : ''));
  } else {
    chip('neutral', flMsg('ui.asd.mh_generalization', null, "Generalization"), flMsg('ui.asd.mh_loo_off', null, "LOO-CV off"),
      flMsg('ui.asd.mh_loo_enable_tip', null, "Turn on LOO-CV in the sidebar (needs ≥5 runs) for an honest cross-validated score. A training R² alone can look great while the model generalizes poorly."));
  }

  // 3) Model form — ANOVA lack-of-fit (only estimable when there are replicate runs).
  const lofs = polys.map(m => m.anova && m.anova.lackOfFit).filter(Boolean);
  if (lofs.length) {
    const sig = lofs.filter(l => Number.isFinite(l.pF) && l.pF < 0.05);
    if (sig.length) chip('bad', flMsg('ui.asd.mh_model_form', null, "Model form"), flMsg('ui.asd.mh_lack_fit', { p: Math.min(...sig.map(l => l.pF)).toFixed(3) }, "lack of fit (p={{p}})"),
      flMsg('ui.asd.mh_lack_fit_tip', null, "A significant lack-of-fit test: the chosen polynomial misses real structure your replicate runs reveal. Try a higher-order model (Quadratic / Quad + Int) or a Gaussian process."));
    else chip('good', flMsg('ui.asd.mh_model_form', null, "Model form"), flMsg('ui.asd.mh_adequate', null, "adequate"),
      flMsg('ui.asd.mh_adequate_tip', null, "The lack-of-fit test is not significant — the model form is consistent with the noise seen in your replicate runs."));
  }

  // 4) Optimum location — interior, or pinned to a factor's edge (extrapolation)?
  const br = A._designerBestRecipe, cand = (A.designerCandidates || [])[0];
  if (br && br.fresh && cand && Array.isArray(cand.xs)) {
    const pinned = [];
    cand.xs.forEach((x, i) => {
      const s = inputStats[i]; if (!s) return; const span = s.max - s.min; if (!(span > 0)) return;
      const f = (x - s.min) / span;
      if (f <= 0.02) pinned.push(inputs[i].label + flMsg('ui.asd.mh_edge_low', null, " (low)"));
      else if (f >= 0.98) pinned.push(inputs[i].label + flMsg('ui.asd.mh_edge_high', null, " (high)"));
    });
    if (pinned.length) chip('warn', flMsg('ui.asd.mh_optimum', null, "Optimum"), flMsg('ui.asd.mh_on_edge', null, "on a factor edge"),
      flMsg('ui.asd.mh_on_edge_tip', { names: pinned.join(', ') }, "The optimum sits at the edge of your tested range for: {{names}}. That usually means the true optimum is OUTSIDE what you've explored and the model is extrapolating there. Widen those factors and add runs before trusting it."));
    else chip('good', flMsg('ui.asd.mh_optimum', null, "Optimum"), flMsg('ui.asd.mh_interior', null, "interior"),
      flMsg('ui.asd.mh_interior_tip', null, "The optimum sits inside the tested ranges on every factor (interpolated)."));
  }

  // 5) Prediction uncertainty — GP predictive SD swept across the reachable region.
  const gpk = models.findIndex(m => m && m.isGp && typeof m.predictWithUncertainty === 'function');
  if (gpk >= 0 && typeof _statSampleInputSpace === 'function') {
    try {
      const gp = models[gpk];
      const pts = _statSampleInputSpace(inputStats, 200);
      if (pts.length) {
        let mx = 0, sum = 0, n = 0;
        for (const xs of pts) { const u = gp.predictWithUncertainty(xs); const sd = (u && Number.isFinite(u.sd)) ? u.sd : 0; if (sd > mx) mx = sd; sum += sd; n++; }
        const mean = n ? sum / n : 0;
        const ys = (yLists && yLists[gpk]) || [];
        const yr = ys.length ? (Math.max(...ys) - Math.min(...ys)) : 0;
        const rel = yr > 0 ? mx / yr : null;
        const cls = rel == null ? 'neutral' : rel > 0.3 ? 'warn' : 'good';
        chip(cls, flMsg('ui.asd.mh_uncertainty', null, "Uncertainty"), rel != null ? flMsg('ui.asd.mh_unc_pct', { v: (rel * 100).toFixed(0) }, "max ±{{v}}% of range") : `max ±${mx.toPrecision(2)}`,
          flMsg('ui.asd.mh_unc_tip', { mx: mx.toPrecision(2), mean: mean.toPrecision(2) }, "Gaussian-process predictive uncertainty swept across the reachable region — max ±{{mx}} (mean ±{{mean}}). Where it is high the model is guessing; those are the best spots to add a run, and \"Suggest next experiments\" targets exactly them."));
      }
    } catch (_) {}
  }

  if (!chips.length) return '';
  A._advisorHealthWorst = _worst; A._advisorHealthWorstLabel = _worstLabel;   // hand the worst check to the rollup
  const collapsed = !!A.designerHealthCollapsed;
  // When collapsed, a single worst-status dot in the header still flags trouble.
  const summaryDot = _worst !== 'good'
    ? `<span class="asm-mh-dot asm-mh-summary asm-mh-${_worst}" data-tip="${flMsg('ui.asd.mh_summary_dot_tip', { label: _worstLabel ? ' — ' + esc(_worstLabel) : '' }, "The verdict is the average fit; this dot is the worst single check{{label}}. Expand to see which.")}"></span>`
    : '';
  // Model-quality verdict, folded into the header (was a separate floating pill).
  // stopPropagation so clicking the verdict opens the explainer without toggling
  // the card. Handles the GP-fitting / GP-needs-LOO states too.
  let verdict = '';
  if (quality) {
    if (quality.gpPending) {
      verdict = `<span class="asm-mh-verdict asm-mq-none"><span class="sp" style="display:inline-block;width:8px;height:8px;border:2px solid #94a3b8;border-top-color:transparent;border-radius:50%;animation:fl-spin .7s linear infinite;vertical-align:-1px;margin-right:4px"></span>${flMsg('ui.asd.fitting_gp', null, "Fitting GP…")}</span>`;
    } else if (quality.gpNeedLoo) {
      verdict = `<span class="asm-mh-verdict asm-mq-none" onclick="event.stopPropagation();_asmDesignerExplainQuality()" data-tip="${flMsg('ui.asd.gp_need_loo_tip', null, "A Gaussian process interpolates its training data, so a training-set R² is ~1.00 by construction. Turn on LOO-CV in the sidebar for an honest number.")}">${flMsg('ui.asd.gp_enable_loo', null, "GP · enable LOO-CV")} <span style="opacity:.7">ⓘ</span></span>`;
    } else {
      verdict = `<span class="asm-mh-verdict asm-mq-${quality.cls}" onclick="event.stopPropagation();_asmDesignerExplainQuality()" data-tip="${flMsg('ui.asd.verdict_tip', null, "Overall model fit across the selected outputs — click for what R² / LOO-CV mean.") + (quality.avgLoo != null ? flMsg('ui.asd.verdict_loo_tip', null, " Leave-one-out cross-validated — an honest generalization estimate.") : flMsg('ui.asd.verdict_train_tip', null, " Training-set R²; collect ≥5 rows for cross-validation."))}">${esc(quality.label)} · R² ${esc(quality.r2Range)} <span style="opacity:.7">ⓘ</span></span>`;
    }
  }
  return `<div class="asm-mh-card${collapsed ? ' collapsed' : ''}">
    <button type="button" class="asm-mh-head" onclick="_asmDesignerToggleHealth()" aria-expanded="${!collapsed}">
      <span class="asm-mh-caret" aria-hidden="true"></span>
      <span class="asm-mh-title">Model health</span>
      ${verdict}
      <span class="asm-mh-sub">${flMsg('ui.asd.mh_sub', null, "can you trust this fit &amp; its optimum?")}</span>
      ${summaryDot}
    </button>
    <div class="asm-mh-chips">${chips.join('')}</div>
  </div>`;
}

// "What to run next" — the prescription that follows the Model health diagnosis.
// The three augmentation engines already exist but answer different questions;
// this reads the campaign state, RECOMMENDS one, explains why in plain English,
// and routes to it (manual pick — no auto-run). Pro-gated: it's the orchestration
// value-add, and two of the three engines (D-optimal augment, active learning)
// are already Pro. First step of the Sequential DOE loop's Phase 1.
function _asmDesignerNextRunsHtml(A, inputs, outputs, models, looR2s, inputStats) {
  A._advisorRecName = null;   // for the collapsed advisor rollup (stays null when not applicable / Free)
  const fitted = (models || []).filter(Boolean);
  if (!fitted.length || !inputs || !inputs.length) return '';
  // Pro-only. For Free users WITH a fitted model, show a compact teaser instead of
  // hiding it outright — the model advisor is a natural upgrade moment (you get the
  // free diagnosis; the prescription is Pro).
  if (typeof hasFeature === 'function' && !hasFeature('doe.optimizer')) {
    return _asmDesignerAdvisorTeaser(flMsg('ui.asd.what_to_run', null, "What to run next"), flMsg('ui.asd.nr_teaser_body', null, "the most informative next experiments toward your targets — <strong>Pro</strong>"));
  }

  // Read the state (same signals the health card uses).
  const polys = fitted.filter(m => !m.isGp);
  let ratio = Infinity;
  polys.forEach(m => { const pe = _asmDesignerEffP(m), r = pe ? m.n / pe : Infinity; if (r < ratio) ratio = r; });
  const dataThin = polys.length ? ratio < 1.5 : (Math.max(0, ...fitted.map(m => m.n || 0)) < inputs.length * 2);
  const loos = (looR2s || []).filter(v => v != null);
  const worstLoo = loos.length ? Math.min(...loos) : null;
  const weakModel = worstLoo != null && worstLoo < 0.5;
  let anyOverfit = false;
  outputs.forEach((c, k) => { const m = models[k]; if (m && !m.isGp && Number.isFinite(m.r2) && looR2s[k] != null && (m.r2 - looR2s[k]) > 0.2) anyOverfit = true; });
  const activeK = outputs.filter(c => { const t = A.designerTargets[c.key]; return t && t.mode && t.mode !== 'off'; }).length;
  const targetsSet = activeK > 0;

  // Recommend: can't trust the model yet → Explore; have a goal → Target; else Sharpen.
  const rec = (dataThin || weakModel) ? 'explore' : (targetsSet ? 'target' : 'sharpen');
  A._advisorRecName = rec === 'explore' ? flMsg('ui.asd.strat_explore', null, "Explore") : rec === 'target' ? flMsg('ui.asd.strat_target', null, "Target") : flMsg('ui.asd.strat_sharpen', null, "Sharpen");

  const strat = {
    explore: {
      name: flMsg('ui.asd.strat_explore', null, "Explore"), tag: flMsg('ui.asd.tag_space_filling', null, "space-filling"),
      desc: flMsg('ui.asd.desc_explore', null, "Spread runs into the least-sampled regions to map the space."),
      why: dataThin ? flMsg('ui.asd.why_thin', { r: ratio === Infinity ? '—' : ratio.toFixed(1) }, "Only {{r}}× the data needed to fit the model — too thin to trust yet, so cover more ground first.")
        : weakModel ? flMsg('ui.asd.why_weak', { v: worstLoo.toFixed(2) }, "The model validates weakly (worst LOO {{v}}) — broaden coverage before optimizing.")
        : flMsg('ui.asd.why_fill', null, "Fill in the untested regions of your factor space."),
      action: _asmDesignSpaceOn() ? `asmAnalyzeSetView('designspace')` : '', label: flMsg('ui.asd.label_open_designspace', null, "Open Design Space →"),
    },
    sharpen: {
      name: flMsg('ui.asd.strat_sharpen', null, "Sharpen"), tag: flMsg('ui.asd.tag_dopt', null, "variance-optimal (D-optimal)"),
      desc: flMsg('ui.asd.desc_sharpen', null, "Add the runs that most tighten the model’s coefficients."),
      why: anyOverfit ? flMsg('ui.asd.why_overfit', null, "The fit form is usable but noisy (training R² outruns LOO) — D-optimal runs cut that coefficient noise.")
        : flMsg('ui.asd.why_sharpen', null, "The model form looks trustworthy; D-optimal runs shrink its coefficient uncertainty with the fewest experiments."),
      action: `_asmDesignerNextRunsToGenerate()`, label: flMsg('ui.asd.label_dopt_augment', null, "D-optimal augment →"),
    },
    target: {
      name: flMsg('ui.asd.strat_target', null, "Target"), tag: flMsg('ui.asd.tag_al', null, "active learning"),
      desc: flMsg('ui.asd.desc_target', null, "Rank the runs that best move you toward your targets (predicted gain + model uncertainty)."),
      why: activeK === 1 ? flMsg('ui.asd.why_target_one', { n: activeK }, "You have {{n}} target and a working model — active learning picks the most informative runs toward it.") : flMsg('ui.asd.why_target_many', { n: activeK }, "You have {{n}} targets and a working model — active learning picks the most informative runs toward them."),
      action: `_asmDesignerNextRunsTarget()`, label: flMsg('ui.asd.label_suggest_next_arrow', null, "Suggest next experiments →"),
    },
  };

  const order = ['explore', 'sharpen', 'target'];
  const rows = order.map(k => {
    const s = strat[k], isRec = k === rec;
    return `<div class="asm-nr-row${isRec ? ' asm-nr-rec' : ''}">
      <div class="asm-nr-head"><span class="asm-nr-name">${s.name}</span><span class="asm-nr-tag">${s.tag}</span>${isRec ? `<span class="asm-nr-badge">${flMsg('ui.asd.recommended_badge', null, "Recommended")}</span>` : ''}</div>
      <div class="asm-nr-desc">${s.desc}</div>
      <div class="asm-nr-why">${esc(s.why)}</div>
      ${s.action ? `<button class="btn ${isRec ? 'btn-primary' : 'btn-secondary'} btn-sm asm-nr-btn" onclick="${s.action}">${s.label}</button>` : ''}
    </div>`;
  }).join('');

  const distinctionTip = esc(flMsg('ui.asd.distinction_tip', null, "Three engines, three questions.\n\nExplore (space-filling) — map where you haven’t looked. Model-blind coverage of untested regions.\n\nSharpen (D-optimal) — add runs that make the model’s coefficients precise. Best when the model FORM is right but the numbers are noisy.\n\nTarget (active learning) — add runs where the response is most uncertain on the way to your goal. Best when you don’t yet trust the surface itself.\n\nIn short: Sharpen tightens the equation you already have; Target explores the surface you don’t."));
  const collapsed = !!A.designerNextRunsCollapsed;
  return `<div class="asm-nr-card${collapsed ? ' collapsed' : ''}">
    <button type="button" class="asm-nr-title asm-nr-head-btn" onclick="_asmDesignerToggleNextRuns()" aria-expanded="${!collapsed}">
      <span class="asm-nr-caret" aria-hidden="true"></span>${flMsg('ui.asd.what_to_run', null, "What to run next")}<span class="asm-nr-info" data-tip="${distinctionTip}" onclick="event.stopPropagation()" tabindex="0" role="img" aria-label="${flMsg('ui.asd.strategies_diff_aria', null, "How the three strategies differ")}">ⓘ</span>
      <span class="asm-nr-sub">${flMsg('ui.asd.nr_sub', null, "pick a strategy for your next experiments — the highlighted one fits where your model is now")}</span>
      ${collapsed ? `<span class="asm-nr-collapsed-rec">${strat[rec].name}</span>` : ''}
    </button>
    <div class="asm-nr-rows">${rows}</div>
  </div>`;
}

// Collapse / expand the "What to run next" card (in place, persisted).
function _asmDesignerToggleNextRuns() {
  _asmAnalyze.designerNextRunsCollapsed = !_asmAnalyze.designerNextRunsCollapsed;
  const card = document.querySelector('.asm-nr-card');
  if (card) {
    card.classList.toggle('collapsed', _asmAnalyze.designerNextRunsCollapsed);
    const btn = card.querySelector('.asm-nr-head-btn');
    if (btn) btn.setAttribute('aria-expanded', String(!_asmAnalyze.designerNextRunsCollapsed));
  }
  try { if (typeof saveDB === 'function') saveDB(); } catch (_) {}
}

// Target route: run active learning, then scroll the resulting candidates panel
// into view so the user sees what the button produced (it renders below the fold).
function _asmDesignerNextRunsTarget() {
  _asmDesignerSuggestExperiments();
  _asmDesignerScrollToCandidates();
}

// ============================================================
// PROGRESS OVER ROUNDS — the retrospective learning curve (Phase 3a)
// ============================================================
// A pure read on EXISTING data: order a campaign's runs chronologically, refit
// the model at each cumulative prefix, and plot how leave-one-out CV improves as
// runs accumulate. Reuses the Designer's own fit + LOO engines, so it can never
// disagree with the live model. DESCRIPTIVE, not a controlled claim — the past
// runs weren't chosen by the loop (the caveat is shown in the card).

// Resolve a matrix row back to its source entity for chronology (createdAt) and
// DOE round (doeDesignId). Grain-aware; degrades gracefully (unknown → nulls,
// which sink the run to the end of the chronological order in stable id order).
// ✓ / ≈ / ✗ against a limit; ↓ / ↑ (muted) for a lowest / highest goal, which has no line to miss.
function _asmDesignerHitHtml(t, st) {
  st = st || { s: 'no', tip: '' };
  if (st.dir) return ` <span class="asm-designer-hit asm-designer-hit-dir" data-tip="${esc(st.tip || '')}">${t && t.mode === 'maximize' ? '↑' : '↓'}</span>`;
  const inRange = st.s === 'yes', near = st.s === 'near';
  const cls = inRange ? 'asm-designer-hit-yes' : near ? 'asm-designer-hit-near' : 'asm-designer-hit-no';
  return ` <span class="asm-designer-hit ${cls}" data-tip="${st.tip || ''}">${inRange ? '✓' : near ? '≈' : '✗'}</span>`;
}
function _asmDesignerRunMeta(rowId, grain) {
  try {
    if (typeof db === 'undefined' || !rowId) return { rowId, createdAt: null, designId: null };
    const F = db.formulations || [], B = db.batches || [], S = db.samples || [];
    let createdAt = null, f = null;
    if (grain === 'batch')      { const b = B.find(x => x.id === rowId); if (b) { createdAt = b.createdAt; f = F.find(x => x.id === b.formulationId); } }
    else if (grain === 'sample'){ const s = S.find(x => x.id === rowId); if (s) { createdAt = s.createdAt; f = F.find(x => x.id === s.formulationId); } }
    else                        { const fid = _asmRowEntityId(rowId); f = F.find(x => x.id === fid); if (f) createdAt = f.createdAt; }
    return { rowId, createdAt: createdAt || (f ? f.createdAt : null) || null, designId: (f && f.doeDesignId) || null };
  } catch (_) { return { rowId, createdAt: null, designId: null }; }
}

// Human label for a round given its DOE design (or ad-hoc). Enriched with the
// recommendation strategy when the design was generated from one (Phase 3b).
function _asmDesignerRoundLabel(designId, roundNo) {
  if (!designId) return flMsg('ui.asd.round_prefix', null, "Round ") + roundNo + flMsg('ui.asd.round_suffix', null, " 轮") + flMsg('ui.asd.round_adhoc', null, " · ad-hoc");
  // A design in Trash still names its round (36b); purged → plain "Round N".
  const d = (typeof db !== 'undefined' && db.doeDesigns || []).find(x => x.id === designId)
    || ((typeof flTrashEntryFor === 'function' && flTrashEntryFor('doeDesign', designId)) || {}).item;
  const t = d ? (d.designType || '') : '';
  const typeLbl = { dopt: flMsg('ui.doegen.type_dopt', null, "D-optimal"), full: flMsg('ui.asd.type_full_factorial', null, "full factorial"), lhs: flMsg('ui.asd.type_space_filling', null, "space-filling"), ccd: 'CCD', bbd: 'BBD', pb: flMsg('ui.doegen.type_pb', null, "Plackett-Burman"), simplex: flMsg('ui.asd.type_mixture', null, "mixture") }[t] || '';
  const strat = d && d.sourceRecommendation && d.sourceRecommendation.strategy;
  const stratLbl = { explore: flMsg('ui.asd.strat_explore', null, "Explore"), sharpen: flMsg('ui.asd.strat_sharpen', null, "Sharpen"), target: flMsg('ui.asd.tag_al', null, "active learning"), confirm: flMsg('ui.asd.strat_confirm', null, "confirm optimum") }[strat];
  return flMsg('ui.asd.round_prefix', null, "Round ") + roundNo + flMsg('ui.asd.round_suffix', null, " 轮") + (typeLbl ? flMsg('ui.asd.round_sep', null, " · ") + typeLbl : '') + (stratLbl ? flMsg('ui.asd.round_sep', null, " · ") + stratLbl : '');
}

// Snapshot of the CURRENT model, stamped onto a recommendation-generated design so
// a round records why it was run + the state it was meant to improve (Phase 3b).
function _asmDesignerRecoSnapshot(A, strategy) {
  const cache = A._designerCache;
  const nBefore = (cache && cache.xAll) ? cache.xAll.length : null;
  let worstLoo = null;
  try {
    if (cache && cache.xByOutput && cache.yLists) {
      cache.outputs.forEach((oc, k) => {
        const X = cache.xByOutput[k], y = cache.yLists[k];
        if (X && X.length >= 5 && typeof _statLOOCV === 'function') {
          const loo = _statLOOCV(X, y, A.designerModelType);
          if (loo != null && Number.isFinite(loo) && (worstLoo == null || loo < worstLoo)) worstLoo = loo;
        }
      });
    }
  } catch (_) {}
  return { strategy, nBefore, worstLoo: worstLoo != null ? +worstLoo.toFixed(3) : null };
}

// Compute the curve. Memoised on a signature so it runs once per data change, not
// per render (slider drags don't recompute). Prefix count capped so cost stays
// bounded for large N.
function _asmDesignerLearningCurve(A, inputs, outputs) {
  const cache = A._designerCache;
  if (!cache || !cache.runMeta || !cache.yAll) return null;
  const { xAll, yAll, runMeta } = cache;
  const N = xAll.length;
  const modelType = A.designerModelType || 'linear';
  const basis = (typeof _statModelBasis === 'function') ? _statModelBasis(inputs.length, modelType) : null;
  const p = basis ? basis.p : inputs.length + 1;
  const kMin = Math.max(p + 1, 5);                 // LOO needs ≥5 rows; the fit needs > p
  if (N < kMin) return { tooFew: true, need: kMin, have: N };

  const sig = [N, modelType, inputs.map(c => c.key).join(','), outputs.map(c => c.key).join(','),
               runMeta.map(m => m.rowId).join('|')].join('#');
  if (A._designerCurveCache && A._designerCurveCache.sig === sig) return A._designerCurveCache.val;

  // Chronological order; runs with no timestamp sink to the end (stable by id).
  const order = runMeta.map((m, i) => i).sort((a, b) => {
    const ta = runMeta[a].createdAt, tb = runMeta[b].createdAt;
    if (ta && tb) return ta < tb ? -1 : ta > tb ? 1 : 0;
    if (ta) return -1; if (tb) return 1;
    return String(runMeta[a].rowId).localeCompare(String(runMeta[b].rowId));
  });

  // Cap prefix evaluations (each is an O(n²) LOO) so large campaigns stay fast.
  const MAX_PTS = 24, span = N - kMin;
  const ks = [];
  if (span + 1 <= MAX_PTS) { for (let k = kMin; k <= N; k++) ks.push(k); }
  else { for (let s = 0; s < MAX_PTS; s++) ks.push(Math.round(kMin + span * s / (MAX_PTS - 1))); ks[ks.length - 1] = N; }
  const uniqueKs = [...new Set(ks)];

  const points = uniqueKs.map(k => {
    const idx = order.slice(0, k);
    let worstLoo = Infinity, anyLoo = false;
    outputs.forEach((oc, oi) => {
      const yrow = yAll[oi]; if (!yrow) return;   // defensive: outputs/yAll count mismatch
      const Xk = [], Yk = [];
      idx.forEach(i => { const y = yrow[i]; if (Number.isFinite(y)) { Xk.push(xAll[i]); Yk.push(y); } });
      if (Xk.length < 5) return;
      const loo = (typeof _statLOOCVFast === 'function') ? _statLOOCVFast(Xk, Yk, modelType)
                : (typeof _statLOOCV === 'function') ? _statLOOCV(Xk, Yk, modelType) : null;
      if (loo != null && Number.isFinite(loo)) { anyLoo = true; if (loo < worstLoo) worstLoo = loo; }
    });
    return { n: k, designId: runMeta[order[k - 1]].designId || null, worstLoo: anyLoo ? worstLoo : null };
  }).filter(pt => pt.worstLoo != null);

  // Round boundaries: where the designId changes along the chronological order.
  const rounds = [];
  let prev = '__none__', roundNo = 0;
  order.forEach((i, pos) => {
    const key = runMeta[i].designId || 'adhoc';
    if (key !== prev) { roundNo++; rounds.push({ at: pos + 1, designId: runMeta[i].designId || null, label: _asmDesignerRoundLabel(runMeta[i].designId || null, roundNo) }); prev = key; }
  });

  const val = { points, rounds, N };
  A._designerCurveCache = { sig, val };
  return val;
}

// Render the curve as a compact inline SVG (theme-aware via CSS vars).
function _asmDesignerCurveSvg(curve) {
  const pts = curve.points;
  const W = 560, H = 150, mL = 32, mR = 10, mT = 10, mB = 22;
  const xMin = Math.min(...pts.map(p => p.n)), xMax = Math.max(curve.N, ...pts.map(p => p.n));
  const yMin = Math.min(0, ...pts.map(p => p.worstLoo)), yMax = 1;
  const px = n => mL + (xMax === xMin ? 0 : (n - xMin) / (xMax - xMin)) * (W - mL - mR);
  const py = v => mT + (1 - (v - yMin) / (yMax - yMin)) * (H - mT - mB);
  const grid = [0, 0.5, 0.75, 1].filter(g => g >= yMin && g <= yMax).map(g =>
    `<line x1="${mL}" y1="${py(g).toFixed(1)}" x2="${W - mR}" y2="${py(g).toFixed(1)}" class="asm-pc-grid"/>` +
    `<text x="${(mL - 4).toFixed(0)}" y="${(py(g) + 3).toFixed(1)}" class="asm-pc-axlbl" text-anchor="end">${g}</text>`).join('');
  const guides = (curve.rounds || []).filter(r => r.at > xMin && r.at <= xMax).map(r =>
    `<line x1="${px(r.at).toFixed(1)}" y1="${mT}" x2="${px(r.at).toFixed(1)}" y2="${(H - mB).toFixed(1)}" class="asm-pc-guide" data-tip="${esc(r.label + flMsg('ui.asd.from_run_n', { n: r.at }, " — from run {{n}}"))}"/>`).join('');
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${px(p.n).toFixed(1)},${py(p.worstLoo).toFixed(1)}`).join('');
  const dots = pts.map(p => `<circle cx="${px(p.n).toFixed(1)}" cy="${py(p.worstLoo).toFixed(1)}" r="2.6" class="asm-pc-dot" data-tip="${flMsg('ui.asd.dot_tip', { n: p.n, v: p.worstLoo.toFixed(2) }, "{{n}} runs · worst-output LOO R² {{v}}") + (p.worstLoo < 0 ? flMsg('ui.asd.worse_than_mean', null, " (worse than the mean)") : '')}"/>`).join('');
  return `<svg class="asm-pc-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${flMsg('ui.asd.curve_aria', null, "Model learning curve — leave-one-out R² vs cumulative runs")}">
    ${grid}${guides}
    <path d="${path}" class="asm-pc-line" fill="none"/>${dots}
    <text x="${(W / 2).toFixed(0)}" y="${(H - 4).toFixed(0)}" class="asm-pc-axlbl" text-anchor="middle">${flMsg('ui.asd.cumulative_runs', null, "cumulative runs →")}</text>
  </svg>`;
}

// Tiny axis-less sparkline of the LOO curve for the COLLAPSED header — a preview
// that matches Model health's summary dot and What-to-run-next's strategy chip.
function _asmDesignerCurveSparkline(curve) {
  const pts = curve.points;
  if (!pts || pts.length < 2) return '';
  const W = 60, H = 16, pad = 2;
  const xs = pts.map(p => p.n), ys = pts.map(p => p.worstLoo);
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const yMin = Math.min(...ys), yMax = Math.max(1, ...ys);
  const px = n => pad + (xMax === xMin ? 0 : (n - xMin) / (xMax - xMin)) * (W - 2 * pad);
  const py = v => pad + (1 - (v - yMin) / ((yMax - yMin) || 1)) * (H - 2 * pad);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${px(p.n).toFixed(1)},${py(p.worstLoo).toFixed(1)}`).join('');
  const last = pts[pts.length - 1];
  return `<span class="asm-pc-spark" data-tip="${flMsg('ui.asd.spark_tip', null, "Worst-output LOO R² over runs — expand for the full curve")}"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><path d="${path}" class="asm-pc-spark-line" fill="none"/><circle cx="${px(last.n).toFixed(1)}" cy="${py(last.worstLoo).toFixed(1)}" r="1.6" class="asm-pc-spark-dot"/></svg></span>`;
}

// The "Progress over rounds" card. Default COLLAPSED. The curve is computed even
// when collapsed (cheap now — closed-form LOO + memoised) to feed the header
// sparkline. Persisted via designerProgressCollapsed.
function _asmDesignerProgressHtml(A, inputs, outputs) {
  A._advisorTrend = null;   // reset each render; set below when a curve is available
  if (!inputs || !inputs.length || !outputs || !outputs.length) return '';
  // Pro-only (moved from Free 2026-09-01). For Free users WITH a fitted model, tease
  // it; when nothing fits yet, stay silent so the "can't build a model" callout leads.
  if (typeof hasFeature === 'function' && !hasFeature('doe.optimizer')) {
    const hasFit = ((_asmAnalyze._designerCache && _asmAnalyze._designerCache.models) || []).some(Boolean);
    return hasFit ? _asmDesignerAdvisorTeaser(flMsg('ui.asd.progress_over_rounds', null, "Progress over rounds"), flMsg('ui.asd.progress_teaser_body', null, "how your model’s accuracy improved as runs accumulated — <strong>Pro</strong>")) : '';
  }
  const collapsed = A.designerProgressCollapsed !== false;   // undefined → collapsed by default
  // Compute always (cheap now via closed-form LOO, memoised) so the COLLAPSED header
  // can show a sparkline — a preview that matches the summary dot (Model health) and
  // the strategy chip (What to run next).
  const curve = _asmDesignerLearningCurve(A, inputs, outputs);
  const spark = (curve && !curve.tooFew && curve.points && curve.points.length >= 2)
    ? _asmDesignerCurveSparkline(curve) : '';
  // Stash the sparkline + trend direction for the collapsed advisor rollup.
  if (spark && curve.points.length >= 2) {
    const d = curve.points[curve.points.length - 1].worstLoo - curve.points[0].worstLoo;
    A._advisorTrend = { spark, dir: d > 0.05 ? 'up' : d < -0.05 ? 'down' : 'flat' };
  } else {
    A._advisorTrend = null;
  }
  const shell = (bodyHtml) => `<div class="asm-pc-card${collapsed ? ' collapsed' : ''}">
      <button type="button" class="asm-pc-head" onclick="_asmDesignerToggleProgress()" aria-expanded="${!collapsed}">
        <span class="asm-pc-caret" aria-hidden="true"></span>${flMsg('ui.asd.progress_over_rounds', null, "Progress over rounds")}
        <span class="asm-pc-sub">${flMsg('ui.asd.progress_sub', null, "how your model's accuracy improved as runs accumulated")}</span>
        ${collapsed ? spark : ''}
      </button>
      <div class="asm-pc-body">${bodyHtml}</div>
    </div>`;
  if (collapsed) return shell('');
  if (!curve) return shell('<div class="asm-pc-empty">' + flMsg('ui.asd.build_curve', null, "Build a model to trace its learning curve.") + '</div>');
  if (curve.tooFew) return shell('<div class="asm-pc-empty">' + flMsg('ui.asd.add_runs_curve', { need: curve.need, have: curve.have }, "Add a few more runs — need ≥ {{need}} to trace the curve ({{have}} so far).") + '</div>');
  if (!curve.points.length) return shell('<div class="asm-pc-empty">' + flMsg('ui.asd.not_enough_cv', null, "Not enough cross-validated points yet.") + '</div>');
  const last = curve.points[curve.points.length - 1], first = curve.points[0];
  const trend = (last.worstLoo - first.worstLoo);
  const trendTxt = curve.points.length >= 2
    ? (trend > 0.05 ? flMsg('ui.asd.trend_rose', { a: first.worstLoo.toFixed(2), b: last.worstLoo.toFixed(2) }, "Worst-output LOO R² rose {{a}} → {{b}} as runs grew.")
       : trend < -0.05 ? flMsg('ui.asd.trend_fell', { a: first.worstLoo.toFixed(2), b: last.worstLoo.toFixed(2) }, "Worst-output LOO R² fell {{a}} → {{b}} — more of the same isn't helping.")
       : flMsg('ui.asd.trend_flat', { v: last.worstLoo.toFixed(2) }, "Worst-output LOO R² is flat near {{v}} — the model has plateaued; a new strategy may beat more of the same."))
    : '';
  // Rounds strip — the ledger's narrative payoff, shown once there are ≥2 rounds
  // (a seed + at least one follow-up). Labels carry the recommendation strategy
  // when a round was generated from one.
  const roundsStrip = (curve.rounds && curve.rounds.length >= 2)
    ? `<div class="asm-pc-rounds">${curve.rounds.map(r => `<span class="asm-pc-round" data-tip="${flMsg('ui.asd.from_run_short', { n: r.at }, "from run {{n}}")}">${esc(r.label)}</span>`).join('<span class="asm-pc-round-arr">→</span>')}</div>`
    : '';
  return shell(
    _asmDesignerCurveSvg(curve)
    + (trendTxt ? `<div class="asm-pc-trend">${esc(trendTxt)}</div>` : '')
    + roundsStrip
    + `<div class="asm-pc-caveat">${flMsg('ui.asd.caveat_order', null, "Convergence of the collected runs, in the order collected.")}</div>`
  );
}

function _asmDesignerToggleProgress() {
  // Currently collapsed (default / true) → expand (false); expanded → collapse.
  _asmAnalyze.designerProgressCollapsed = (_asmAnalyze.designerProgressCollapsed !== false) ? false : true;
  try { if (typeof saveDB === 'function') saveDB(); } catch (_) {}
  _asmRenderDesigner();
}

// ============================================================
// MODEL ADVISOR GROUP — one collapse over the three advisory cards
// ============================================================
// Model health (diagnose) → What to run next (decide) → Progress over rounds
// (track) are a coherent trio above the working prediction table. Wrap them in a
// single group so the whole advisory strip can be tucked away to reach the
// predictions, and — when collapsed — condense the three into a one-line rollup
// (verdict · recommended strategy · trend sparkline) so no signal is lost. Each
// card keeps its OWN collapse when the group is open. The rollup reads the summary
// bits each card stashes during its own render (worst check, recommendation,
// trend), so it can never disagree with the cards it summarises.
function _asmDesignerAdvisorGroupHtml(A, mhHtml, nrHtml, pcHtml) {
  const cards = [mhHtml, nrHtml, pcHtml].filter(Boolean).join('');
  if (!cards) return '';                          // no fit yet → nothing (can't-fit callout stands alone)
  if (A.designerAdvisorCollapsed) return '';      // collapsed → the rollup lives in the Designer titlebar
  return `<div class="asm-advisor-cards">${cards}</div>`;
}

// The advisor's toggle + label/rollup, rendered into the Designer TITLE BAR (not the
// scrolling pane) so it stays pinned above the predictions. Expanded → "Model advisor"
// with a down caret over the cards below; collapsed → the one-line rollup in the title
// row, freeing the whole pane for predictions. Empty when nothing fits.
function _asmDesignerAdvisorHeaderHtml(A, quality, hasCards) {
  if (!hasCards) return '';
  const collapsed = !!A.designerAdvisorCollapsed;
  const inner = collapsed
    ? _asmDesignerAdvisorRollup(A, quality)
    : '<span class="asm-adv-hdr-label">' + flMsg('ui.asd.model_advisor', null, "Model advisor") + '</span>';
  const tip = collapsed
    ? flMsg('ui.asd.advisor_expand_tip', null, "Expand the model advisor — health, what to run next, progress over rounds.")
    : flMsg('ui.asd.advisor_collapse_tip', null, "Collapse the advisor to a one-line summary and free up room for the predictions.");
  return `<button type="button" class="asm-adv-hdr-btn${collapsed ? ' collapsed' : ''}" onclick="_asmDesignerToggleAdvisor()" aria-expanded="${!collapsed}" data-tip="${esc(tip)}">
    <span class="asm-advisor-caret" aria-hidden="true"></span>${inner}
  </button>`;
}

// Compact one-line summary shown in the advisor header when the group is collapsed:
// the model verdict (with the worst-check dot), the recommended next strategy, and
// the learning-curve sparkline — mirroring the three cards it stands in for.
function _asmDesignerAdvisorRollup(A, quality) {
  const parts = [];
  if (quality && quality.label && quality.cls && quality.cls !== 'none') {
    const worst = A._advisorHealthWorst;
    const dot = (worst === 'warn' || worst === 'bad') ? `<span class="asm-advisor-roll-dot ${worst}" data-tip="${flMsg('ui.asd.tip_worst_check', { label: A._advisorHealthWorstLabel ? ' — ' + esc(A._advisorHealthWorstLabel) : '' }, "Worst single check{{label}}. Expand for detail.")}"></span>` : '';
    parts.push(`<span class="asm-advisor-roll-verdict asm-mq-${quality.cls}">${dot}${esc(quality.label)} · R² ${esc(quality.r2Range)}</span>`);
  }
  if (A._advisorRecName) parts.push(`<span class="asm-advisor-roll-strat">Next: <strong>${esc(A._advisorRecName)}</strong></span>`);
  if (A._advisorTrend && A._advisorTrend.spark) parts.push(`<span class="asm-advisor-roll-trend">${A._advisorTrend.spark}</span>`);
  // Free users: the verdict is theirs, but next-run guidance + progress are Pro —
  // a small persistent nudge in the (now pinned) rollup.
  if (typeof hasFeature === 'function' && !hasFeature('doe.optimizer')) {
    parts.push(`<span class="asm-advisor-roll-pro" role="button" tabindex="0" onclick="event.stopPropagation();proUpsell('doe.optimizer')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();proUpsell('doe.optimizer')}" data-tip="${flMsg('ui.asd.tip_next_steps_pro', null, "Next-run guidance and progress-over-rounds are Pro features.")}"><span class="fl-pro" aria-hidden="true"></span>${flMsg('ui.asd.next_steps_pro', null, "Next steps in Pro")}</span>`);
  }
  if (!parts.length) return '<span class="asm-advisor-sub">expand for model health &amp; next-run guidance</span>';
  return `<span class="asm-advisor-rollup">${parts.join('')}</span>`;
}

// A compact locked teaser standing in for a Pro advisor card (What to run next /
// Progress over rounds) when a Free user has a fitted model — shows the name +
// what it does, routes to the upsell. Same footprint as a collapsed card header,
// so it teases without dominating the pane.
function _asmDesignerAdvisorTeaser(title, sub) {
  return `<div class="asm-adv-teaser" role="button" tabindex="0" onclick="proUpsell('doe.optimizer')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();proUpsell('doe.optimizer')}" data-tip="${flMsg('ui.asd.tip_pro_feature', null, "A Pro feature — click to see what Pro adds to the Designer.")}">
    <span class="asm-adv-teaser-lock fl-pro" aria-hidden="true"></span>
    <span class="asm-adv-teaser-title">${esc(title)}</span>
    <span class="asm-adv-teaser-sub">${sub}</span>
    <span class="asm-adv-teaser-cta">${flMsg('ui.asd.unlock_with_pro', null, "Unlock with Pro →")}</span>
  </div>`;
}

// Collapse / expand the whole advisor group (persisted per-device). Full re-render
// so the cards show/hide and the rollup rebuilds from fresh summary bits.
function _asmDesignerToggleAdvisor() {
  _asmAnalyze.designerAdvisorCollapsed = !_asmAnalyze.designerAdvisorCollapsed;
  try { if (typeof saveDB === 'function') saveDB(); } catch (_) {}
  _asmRenderDesigner();
}

// ============================================================
// 3c — Sequential-DOE acceptance test (DEV-ONLY, not user-facing)
// ============================================================
// The CONTROLLED proof the loop pays off — chart #1 (Progress over rounds) is only
// descriptive. On a synthetic response with a KNOWN optimum + noise, run two arms to
// the SAME run budget: (a) LOOP = seed → fit → UCB-pick informative runs → refit →
// repeat; (b) ONE-SHOT = one space-filling design. Metric = how close each arm's
// fitted-model optimum lands to the true optimum (the DOE goal), averaged over reps.
// Pass = the loop beats one-shot. This is the gate before ever trusting a Phase-2
// auto chooser. Run from the console: _seqDoeAcceptanceTest().
// See docs/DEV_FLAGS.md and docs/SEQUENTIAL_DOE_PHASE3_SPEC.md.
function _seqDoeAcceptanceTest(opts) {
  opts = opts || {};
  const reps = opts.reps || 12, seedSize = opts.seedSize || 6, roundSize = opts.roundSize || 3,
        budget = opts.budget || 21, noiseSd = (opts.noiseSd != null ? opts.noiseSd : 2), kappa = (opts.kappa != null ? opts.kappa : 1.5);
  let s = (opts.seed || 20260901) >>> 0;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const gauss = () => { const u = Math.max(1e-9, rnd()); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd()); };
  const box = [[0, 10], [0, 10]], xstar = [5, 6];
  // Quadratic true surface with an interior max near xstar (so a quadratic model CAN fit it).
  const trueF = x => 100 - 2 * (x[0] - 5) ** 2 - 3 * (x[1] - 6) ** 2 + 0.6 * (x[0] - 5) * (x[1] - 6);
  const sample = () => box.map(([lo, hi]) => lo + rnd() * (hi - lo));
  const meas = x => trueF(x) + noiseSd * gauss();
  const fit = (X, Y) => (X.length >= 6 ? _statMultiRegression(X, Y, 'quadratic') : null);
  const argmax = model => { let best = null, bv = -Infinity; for (let i = 0; i < 2500; i++) { const c = sample(); const y = model ? model.predict(c) : -Infinity; if (y > bv) { bv = y; best = c; } } return best; };
  const err = model => { const a = argmax(model); return a ? Math.hypot(a[0] - xstar[0], a[1] - xstar[1]) : Infinity; };
  // DOE goal = find the best RECIPE, so the metric is regret: how far the best
  // sampled run falls short of the true optimum's response. (Model-argmax error is
  // also tracked — a modelling, not optimisation, goal.)
  const fmax = trueF(xstar);
  const regret = X => fmax - X.reduce((m, c) => Math.max(m, trueF(c)), -Infinity);
  const loopArm = () => {
    const X = [], Y = [], curve = [];
    for (let i = 0; i < seedSize; i++) { const c = sample(); X.push(c); Y.push(meas(c)); }
    while (X.length < budget) {
      const model = fit(X, Y);
      curve.push({ n: X.length, loo: model ? _statLOOCVFast(X, Y, 'quadratic') : null });
      for (let k = 0; k < roundSize && X.length < budget; k++) {
        let best = null, bv = -Infinity;
        for (let i = 0; i < 700; i++) { const c = sample(); if (!model || !model.predictWithUncertainty) { best = c; break; } const u = model.predictWithUncertainty(c); const sc = u.mean + kappa * u.sd; if (sc > bv) { bv = sc; best = c; } }
        X.push(best); Y.push(meas(best));
      }
    }
    return { regret: regret(X), err: err(fit(X, Y)), curve };
  };
  const oneShotArm = () => { const X = [], Y = []; for (let i = 0; i < budget; i++) { const c = sample(); X.push(c); Y.push(meas(c)); } return { regret: regret(X), err: err(fit(X, Y)) }; };
  const loopReg = [], oneReg = [], loopErrs = [], oneErrs = []; let wins = 0, lastCurve = null;
  for (let r = 0; r < reps; r++) { const L = loopArm(), O = oneShotArm(); loopReg.push(L.regret); oneReg.push(O.regret); loopErrs.push(L.err); oneErrs.push(O.err); if (L.regret < O.regret) wins++; lastCurve = L.curve; }
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const loopMeanReg = mean(loopReg), oneMeanReg = mean(oneReg);
  const looStart = lastCurve && lastCurve[0] && lastCurve[0].loo, looEnd = lastCurve && lastCurve[lastCurve.length - 1] && lastCurve[lastCurve.length - 1].loo;
  const res = {
    reps, budget, seedSize, roundSize, noiseSd,
    metric: 'regret = true optimum response − best sampled response (lower is better)',
    loopMeanRegret: +loopMeanReg.toFixed(3), oneShotMeanRegret: +oneMeanReg.toFixed(3),
    improvement: +((1 - loopMeanReg / oneMeanReg) * 100).toFixed(1) + '%',
    loopWinRate: +(wins / reps).toFixed(2),
    modelArgmaxErr: { loop: +mean(loopErrs).toFixed(3), oneShot: +mean(oneErrs).toFixed(3) },
    sampleCurveLOO: lastCurve ? lastCurve.map(p => (p.loo != null ? +p.loo.toFixed(2) : null)) : null,
    looRose: (looStart != null && looEnd != null) ? looEnd > looStart : null,
    pass: loopMeanReg < oneMeanReg,
  };
  try { console.log('[seq-DOE 3c]', res.pass ? 'PASS' : 'FAIL', res); } catch (_) {}
  return res;
}
if (typeof window !== 'undefined') window._seqDoeAcceptanceTest = _seqDoeAcceptanceTest;

// Sharpen route: open the DOE Matrix's Generate page (same helper as "Send to
// Generate"), seeded with the current ingredient factors at their full observed
// ranges. Its Cancel drops you right back in the Designer (13 Dec).
function _asmDesignerNextRunsToGenerate() {
  const A = _asmAnalyze, cache = A._designerCache;
  const factors = []; let skipped = 0;
  (cache ? cache.inputs : []).forEach((c, i) => {
    if (c.key.indexOf('ing:') === 0) {
      const s = (cache.inputStats && cache.inputStats[i]) || { min: 0, max: 100 };
      factors.push({ id: c.key.slice(4), low: +Number(s.min).toFixed(3), high: +Number(s.max).toFixed(3), unit: '%' });
    } else skipped++;
  });
  if (!factors.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.message.toast.c2bf25e621", { defaultValue: "No ingredient inputs to augment — the selected inputs are computed/derived columns." }) : ('No ingredient inputs to augment — the selected inputs are computed/derived columns.'))); return; }
  if (typeof _asmDoeGen !== 'undefined') {
    _asmDesignerSeedGenFactors(factors);
    if (typeof _asmDoeInvalidatePreview === 'function') _asmDoeInvalidatePreview();
  }
  if (typeof asmOpenDoeGenerator === 'function') {
    asmOpenDoeGenerator({ sourceRecommendation: _asmDesignerRecoSnapshot(A, 'sharpen'), onSuccess: () => { if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze(); } });
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.message.toast.04115f97ec", { defaultValue: "Factors seeded from your data at their full ranges. Pick a D-optimal design and “Augment existing runs” to sharpen the model with the fewest new runs." }) : ('Factors seeded from your data at their full ranges. Pick a D-optimal design and “Augment existing runs” to sharpen the model with the fewest new runs.')));
  }
}

// Collapse / expand the Model health card. Toggles a class in place (no re-fit)
// and persists the choice.
function _asmDesignerToggleHealth() {
  _asmAnalyze.designerHealthCollapsed = !_asmAnalyze.designerHealthCollapsed;
  const card = document.querySelector('.asm-mh-card');
  if (card) {
    card.classList.toggle('collapsed', _asmAnalyze.designerHealthCollapsed);
    const btn = card.querySelector('.asm-mh-head');
    if (btn) btn.setAttribute('aria-expanded', String(!_asmAnalyze.designerHealthCollapsed));
  }
  try { if (typeof saveDB === 'function') saveDB(); } catch (_) {}
}

// Residual diagnostics block — shown below the candidates panel when
// "Show residual plots" is toggled in the sidebar. Picks one output via
// the sidebar dropdown and renders inline SVG Q-Q + residual-vs-predicted
// charts; flagged outliers (|standardized resid| > 2) appear in red.
function _asmDesignerDiagnosticsHtml(A, inputs, outputs, models, xByOutput, yLists) {
  if (!A.designerShowDiag || !outputs.length) return '';
  // Default to first output if none picked or stale
  if (!A.designerDiagOutput || !outputs.some(c => c.key === A.designerDiagOutput)) {
    A.designerDiagOutput = outputs[0].key;
  }
  const k = outputs.findIndex(c => c.key === A.designerDiagOutput);
  const out = outputs[k];
  const m = models[k];
  // A GP interpolates its training data, so its residuals are ~0 by construction
  // and the Q-Q / residual-vs-predicted plots would look flawless no matter how
  // good the model is. Showing them would be a diagnostic that cannot fail.
  if (m && m.isGp) {
    return `<div class="asm-side-help" style="margin-top:14px">${flMsg('ui.asd.gp_resid_warn', null, "Residual diagnostics assume a model that does <em>not</em> pass exactly through its data. A Gaussian process interpolates, so its residuals are ~0 by construction and these plots would look perfect regardless of fit quality. Switch to <strong>Polynomial</strong> for residual diagnostics, or judge the GP by its prediction bands — they widen where it has no data.")}</div>`;
  }
  if (!m) return `<div class="asm-side-help" style="margin-top:14px">${flMsg('ui.asd.no_model_for', { name: esc(out.label) }, "No model for {{name}} — try a simpler model type or pick fewer inputs.")}</div>`;
  const yObs  = yLists[k];
  const yPred = (xByOutput[k] || []).map(xs => m.predict(xs));
  const resid = yObs.map((y, i) => y - yPred[i]);
  const sd    = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, resid.length - 1));
  const sres  = resid.map(r => r / Math.max(1e-9, sd));
  // Q-Q: sorted standardized residuals vs theoretical normal quantiles
  const n = sres.length;
  const sorted = [...sres].sort((a, b) => a - b);
  const qq = sorted.map((y, i) => [_statNormalInverseCDF((i + 0.5) / n), y]);
  const w = 320, h = 200;
  return `
    <div class="asm-designer-diag" style="margin-top:16px;padding:14px 16px;border:1px solid var(--border);border-radius:8px">
      <div class="asm-designer-section-title">${flMsg('ui.asd.residual_diag_title', null, "Residual diagnostics — ")}${esc(out.label)}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
        <div>
          <div style="font-size:11px;color:var(--dk-muted, #64748b);text-align:center;margin-bottom:4px">${flMsg('ui.asd.qq_caption', null, "Normal Q-Q · points on the dashed line = normal residuals")}</div>
          ${_asmDiagQQSvg(qq, w, h)}
        </div>
        <div>
          <div style="font-size:11px;color:var(--dk-muted, #64748b);text-align:center;margin-bottom:4px">${flMsg('ui.asd.resid_caption', null, "Residual vs Predicted · random scatter = good fit (red = |z| > 2)")}</div>
          ${_asmDiagResidSvg(yPred, sres, w, h)}
        </div>
      </div>
      <div style="margin-top:8px;font-size:11px;color:var(--dk-muted, #64748b)">
        n = ${n} · RMSE = ${m.rmse.toFixed(3)} · residual SD = ${sd.toFixed(3)} ·
        ${sres.filter(r => Math.abs(r) > 2).length} ${flMsg('ui.asd.potential_outliers', null, "potential outlier(s) at |z| > 2")} ·
        ${sres.filter(r => Math.abs(r) > 3).length} at |z| > 3.
        ${flMsg('ui.asd.diag_advice', null, "Curvature in either plot suggests trying a higher-order model; a fan shape in Resid-vs-Pred suggests heteroscedasticity.")}
      </div>
    </div>`;
}

function _asmDiagQQSvg(qq, w, h) {
  const dark = _asmAnalyze.darkPlot;
  const m = { l: 40, r: 8, t: 10, b: 28 };
  const PW = w - m.l - m.r, PH = h - m.t - m.b;
  const xs = qq.map(p => p[0]).filter(Number.isFinite);
  const ys = qq.map(p => p[1]).filter(Number.isFinite);
  if (!xs.length) return '';
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const yMin = Math.min(...ys), yMax = Math.max(...ys);
  const xPad = (xMax - xMin) * 0.1 || 1, yPad = (yMax - yMin) * 0.1 || 1;
  const xR = [xMin - xPad, xMax + xPad];
  const yR = [yMin - yPad, yMax + yPad];
  const xp = (x) => m.l + (x - xR[0]) / (xR[1] - xR[0]) * PW;
  const yp = (y) => m.t + (1 - (y - yR[0]) / (yR[1] - yR[0])) * PH;
  const refMin = Math.max(xR[0], yR[0]);
  const refMax = Math.min(xR[1], yR[1]);
  const bg = dark ? flDk('#0f172a') : '#fff';
  const bd = dark ? flDk('#374151') : '#cbd5e1';
  const ax = dark ? flDk('#94a3b8') : '#64748b';
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="display:block;height:auto;background:${bg};border:1px solid ${bd};border-radius:4px">
    <line x1="${xp(refMin)}" y1="${yp(refMin)}" x2="${xp(refMax)}" y2="${yp(refMax)}" stroke="${bd}" stroke-dasharray="4,3" />
    ${qq.map(p => Number.isFinite(p[0]) && Number.isFinite(p[1]) ? `<circle cx="${xp(p[0])}" cy="${yp(p[1])}" r="2.6" fill="${Math.abs(p[1]) > 2 ? '#dc2626' : '#2563eb'}" fill-opacity="0.8" />` : '').join('')}
    <text x="${m.l + PW/2}" y="${h - 8}" text-anchor="middle" font-size="10" fill="${ax}">${flMsg('ui.asd.theoretical_quantile', null, "theoretical quantile")}</text>
    <text x="14" y="${m.t + PH/2}" text-anchor="middle" font-size="10" fill="${ax}" transform="rotate(-90,14,${m.t + PH/2})">${flMsg('ui.asd.std_residual', null, "std residual")}</text>
  </svg>`;
}
function _asmDiagResidSvg(yPred, sres, w, h) {
  const dark = _asmAnalyze.darkPlot;
  const m = { l: 40, r: 8, t: 10, b: 28 };
  const PW = w - m.l - m.r, PH = h - m.t - m.b;
  const xMin = Math.min(...yPred), xMax = Math.max(...yPred);
  const yMax = Math.max(2.5, ...sres.map(Math.abs));
  const xPad = (xMax - xMin) * 0.05 || 1;
  const xR = [xMin - xPad, xMax + xPad];
  const yR = [-yMax * 1.1, yMax * 1.1];
  const xp = (x) => m.l + (x - xR[0]) / (xR[1] - xR[0]) * PW;
  const yp = (y) => m.t + (1 - (y - yR[0]) / (yR[1] - yR[0])) * PH;
  const bg = dark ? flDk('#0f172a') : '#fff';
  const bd = dark ? flDk('#374151') : '#cbd5e1';
  const ax = dark ? flDk('#94a3b8') : '#64748b';
  const warn = dark ? 'rgba(251,191,36,0.6)' : 'rgba(217,119,6,0.45)';
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="display:block;height:auto;background:${bg};border:1px solid ${bd};border-radius:4px">
    <line x1="${m.l}" y1="${yp(0)}" x2="${m.l+PW}" y2="${yp(0)}" stroke="${bd}" stroke-dasharray="4,3" />
    <line x1="${m.l}" y1="${yp( 2)}" x2="${m.l+PW}" y2="${yp( 2)}" stroke="${warn}" stroke-dasharray="2,3" />
    <line x1="${m.l}" y1="${yp(-2)}" x2="${m.l+PW}" y2="${yp(-2)}" stroke="${warn}" stroke-dasharray="2,3" />
    ${yPred.map((p, i) => {
      const r = sres[i];
      const fill = Math.abs(r) > 2 ? '#dc2626' : '#2563eb';
      return `<circle cx="${xp(p)}" cy="${yp(r)}" r="2.6" fill="${fill}" fill-opacity="0.8" />`;
    }).join('')}
    <text x="${m.l + PW/2}" y="${h - 8}" text-anchor="middle" font-size="10" fill="${ax}">${flMsg('ui.asd.predicted_yhat', null, "predicted ŷ")}</text>
    <text x="14" y="${m.t + PH/2}" text-anchor="middle" font-size="10" fill="${ax}" transform="rotate(-90,14,${m.t + PH/2})">${flMsg('ui.asd.std_residual', null, "std residual")}</text>
  </svg>`;
}


// Export the fitted Designer models in three copy-paste-friendly forms
// (TSV for Excel, Python+NumPy, R) so the user can reproduce the
// predictions outside TTLab — drop into a notebook, paste into a
// spreadsheet, etc.
function _asmDesignerExportModels() {
  const A = _asmAnalyze;
  const cache = A._designerCache;
  if (!cache || !cache.models.some(Boolean)) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.message.toast.b27222f3fe", { defaultValue: "Pick inputs + outputs and let a model fit before exporting." }) : ('Pick inputs + outputs and let a model fit before exporting.')));
    return;
  }
  const { inputs, outputs, models } = cache;
  const gpOuts   = outputs.filter((c, k) => models[k] && models[k].isGp);
  const polyOuts = outputs.filter((c, k) => models[k] && !models[k].isGp);
  const isGp = gpOuts.length >= polyOuts.length && gpOuts.length > 0;
  const keep = isGp ? gpOuts : polyOuts;
  const keepModels = models.filter(m => m && (isGp ? m.isGp : !m.isGp));
  const omitted = outputs.filter(c => !keep.includes(c)).map(c => c.label);
  const note = omitted.length
    ? `<div class="asm-side-help" style="margin-bottom:10px">${(omitted.length === 1 ? flMsg('ui.asd.export_only_one', { type: isGp ? flMsg('ui.asd.export_type_gp', null, "Gaussian-process") : flMsg('ui.asd.export_type_poly', null, "polynomial"), names: esc(omitted.join(', ')) }, "Exporting the {{type}} model only. <strong>{{names}}</strong> is fitted with the other model type — a Gaussian process and a polynomial cannot share one export format. Switch the model to export it.") : flMsg('ui.asd.export_only_many', { type: isGp ? flMsg('ui.asd.export_type_gp', null, "Gaussian-process") : flMsg('ui.asd.export_type_poly', null, "polynomial"), names: esc(omitted.join(', ')) }, "Exporting the {{type}} models only. <strong>{{names}}</strong> are fitted with the other model type — a Gaussian process and a polynomial cannot share one export format. Switch the model to export them."))}</div>`
    : '';
  const tsv = isGp ? _asmExportGpTsv(inputs, keep, keepModels)    : _asmExportModelsTsv(inputs, keep, keepModels);
  const py  = isGp ? _asmExportGpPython(inputs, keep, keepModels) : _asmExportModelsPython(inputs, keep, keepModels);
  const r   = isGp ? _asmExportGpR(inputs, keep, keepModels)      : _asmExportModelsR(inputs, keep, keepModels);
  showModal('<img class="svg-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ' + flMsg('ui.asd.export_fitted', null, "Export fitted models"), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.dialog.modal.008f78c9d1", { defaultValue: "{{p0}} <div style=\"display:flex;gap:4px;margin-bottom:10px\"> <button class=\"btn btn-secondary btn-sm asm-export-tab on\" onclick=\"_asmExportShowTab(event, 'tsv')\">TSV (Excel)</button> <button class=\"btn btn-secondary btn-sm asm-export-tab\" onclick=\"_asmExportShowTab(event, 'py')\">Python (NumPy)</button> <button class=\"btn btn-secondary btn-sm asm-export-tab\" onclick=\"_asmExportShowTab(event, 'r')\">R</button> </div> {{p1}}", p0: note, p1: ['tsv','py','r'].map(kk => `
      <div class="asm-export-pane" id="asm-export-pane-${kk}" style="${kk === 'tsv' ? '' : 'display:none'}">
        <textarea readonly style="width:100%;min-height:260px;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:11.5px;white-space:pre;tab-size:18;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px;padding:8px 10px;color:var(--dk-text, #0f172a)">${esc(kk === 'tsv' ? tsv : kk === 'py' ? py : r)}</textarea>
        <button class="btn btn-secondary btn-sm" onclick="_asmExportCopyTextarea(this)" style="margin-top:6px"><img class="svg-icon" src="icns-svg/actions/duplicate.svg?v=dcbf5dcc5c" alt=""> ${flMsg('ui.asd.copy_clipboard', null, "Copy to clipboard")}</button>
      </div>`).join('') }) : (`
    ${note}
    <div style="display:flex;gap:4px;margin-bottom:10px">
      <button class="btn btn-secondary btn-sm asm-export-tab on" onclick="_asmExportShowTab(event, 'tsv')">TSV (Excel)</button>
      <button class="btn btn-secondary btn-sm asm-export-tab" onclick="_asmExportShowTab(event, 'py')">Python (NumPy)</button>
      <button class="btn btn-secondary btn-sm asm-export-tab" onclick="_asmExportShowTab(event, 'r')">R</button>
    </div>
    ${['tsv','py','r'].map(kk => `
      <div class="asm-export-pane" id="asm-export-pane-${kk}" style="${kk === 'tsv' ? '' : 'display:none'}">
        <textarea readonly style="width:100%;min-height:260px;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:11.5px;white-space:pre;tab-size:18;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px;padding:8px 10px;color:var(--dk-text, #0f172a)">${esc(kk === 'tsv' ? tsv : kk === 'py' ? py : r)}</textarea>
        <button class="btn btn-secondary btn-sm" onclick="_asmExportCopyTextarea(this)" style="margin-top:6px"><img class="svg-icon" src="icns-svg/actions/duplicate.svg?v=dcbf5dcc5c" alt=""> ${flMsg('ui.asd.copy_clipboard', null, "Copy to clipboard")}</button>
      </div>`).join('')}
  `)), () => true, /*wide*/ true);
}

function _asmExportShowTab(evt, key) {
  ['tsv', 'py', 'r'].forEach(k => {
    const el = document.getElementById('asm-export-pane-' + k);
    if (el) el.style.display = k === key ? '' : 'none';
  });
  document.querySelectorAll('.asm-export-tab').forEach(b => b.classList.remove('on'));
  evt.target.classList.add('on');
}
function _asmExportCopyTextarea(btn) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.asd.export_audit_desc', null, "a copy of fitted models"), { records: typeof _asmExportRecords === 'function' ? _asmExportRecords() : [], format: 'copy' })) return;   // what members can take out (0114); EX1
  const ta = btn.parentElement.querySelector('textarea');
  if (!ta) return;
  navigator.clipboard.writeText(ta.value).then(() => {
    const orig = btn.innerHTML;
    btn.textContent = flMsg('ui.asd.copied', null, "✓ Copied");
    setTimeout(() => { btn.innerHTML = orig; }, 1500);
  }).catch(() => {
    ta.select(); document.execCommand('copy');
    btn.textContent = flMsg('ui.asd.copied', null, "✓ Copied");
    setTimeout(() => { btn.innerHTML = '<img class="svg-icon" src="icns-svg/actions/duplicate.svg?v=dcbf5dcc5c" alt=""> ' + flMsg('ui.asd.copy_clipboard', null, "Copy to clipboard") + ''; }, 1500);
  });
}

function _asmExportTermName(t, inputs) {
  if (t.kind === 'intercept') return '(Intercept)';
  const lab = (i) => inputs[i].label;
  if (t.kind === 'linear') return lab(t.i);
  if (t.kind === 'sq')     return `${lab(t.i)}^2`;
  if (t.kind === 'int')    return `${lab(t.i)} * ${lab(t.j)}`;
  return t.label || '?';
}

// Nine figures, not six decimals: a squared rpm term is ~1e-5, and six decimals kept one digit of it.
function _asmExportCoef(c) { return String(+(+c).toPrecision(9)); }
function _asmExportModelsTsv(inputs, outputs, models) {
  const m = models.find(Boolean);
  if (!m) return '';
  const terms = m.terms;
  const header = ['Term', ...outputs.map(o => o.label), 'Inputs (order)'].join('\t');
  const rows = terms.map((t, i) => {
    const vals = models.map(mm => mm ? _asmExportCoef(mm.coeffs[i]) : '—');
    return [_asmExportTermName(t, inputs), ...vals].join('\t');
  });
  const r2Line = ['R²', ...models.map(mm => mm ? mm.r2.toFixed(4) : '—')].join('\t');
  const nLine  = ['n',  ...models.map(mm => mm ? mm.n : '—')].join('\t');
  const inputList = inputs.map((c, i) => `${i+1}. ${c.label}`).join(', ');
  return [
    `# TTLab Designer — fitted models`,
    `# Inputs (in order): ${inputList}`,
    header,
    ...rows,
    r2Line,
    nLine,
  ].join('\n');
}

function _asmExportModelsPython(inputs, outputs, models) {
  const m = models.find(Boolean);
  const lines = [
    '# Generated by TTLab Designer',
    'import numpy as np',
    '',
    '# Input order:',
  ];
  inputs.forEach((c, i) => lines.push(`#   x[${i}] = ${c.label}`));
  lines.push('', 'def design_row(x):');
  lines.push('    """Build the model design vector from input array x."""');
  if (m) {
    const exprs = m.terms.map(t => {
      if (t.kind === 'intercept') return '1.0';
      if (t.kind === 'linear')    return `x[${t.i}]`;
      if (t.kind === 'sq')        return `x[${t.i}] ** 2`;
      if (t.kind === 'int')       return `x[${t.i}] * x[${t.j}]`;
      return '0';
    });
    lines.push(`    return np.array([${exprs.join(', ')}])`);
  } else {
    lines.push('    return np.array([])');
  }
  lines.push('');
  lines.push('# Coefficients per output (np.dot with design_row to predict):');
  lines.push('coefficients = {');
  outputs.forEach((o, k) => {
    const mm = models[k];
    if (!mm) return;
    lines.push(`    ${JSON.stringify(o.label)}: np.array([${mm.coeffs.map(_asmExportCoef).join(', ')}]),  # R² = ${mm.r2.toFixed(4)}, n = ${mm.n}`);
  });
  lines.push('}');
  lines.push('');
  lines.push('# Example: predict one new point');
  lines.push(`# x = np.array([${inputs.map(() => '0').join(', ')}])`);
  lines.push(`# y = coefficients[${JSON.stringify(outputs[0]?.label || 'output1')}] @ design_row(x)`);
  return lines.join('\n');
}

function _asmExportModelsR(inputs, outputs, models) {
  const m = models.find(Boolean);
  const lines = ['# Generated by TTLab Designer', '', '# Input order:'];
  inputs.forEach((c, i) => lines.push(`#   x[${i+1}] = ${c.label}`));
  lines.push('', 'design_row <- function(x) {');
  if (m) {
    const exprs = m.terms.map(t => {
      if (t.kind === 'intercept') return '1';
      if (t.kind === 'linear')    return `x[${t.i+1}]`;
      if (t.kind === 'sq')        return `x[${t.i+1}]^2`;
      if (t.kind === 'int')       return `x[${t.i+1}] * x[${t.j+1}]`;
      return '0';
    });
    lines.push(`  c(${exprs.join(', ')})`);
  } else {
    lines.push('  numeric(0)');
  }
  lines.push('}');
  lines.push('');
  lines.push('coefficients <- list(');
  const blocks = [];
  outputs.forEach((o, k) => {
    const mm = models[k];
    if (mm) blocks.push(`  \`${o.label}\` = c(${mm.coeffs.map(_asmExportCoef).join(', ')})   # R² = ${mm.r2.toFixed(4)}, n = ${mm.n}`);
  });
  lines.push(blocks.join(',\n'));
  lines.push(')');
  lines.push('');
  lines.push('# predict <- function(out, x) sum(coefficients[[out]] * design_row(x))');
  lines.push(`# predict("${outputs[0]?.label || 'output1'}", c(${inputs.map(() => '0').join(', ')}))`);
  return lines.join('\n');
}

// ANOVA-style coefficient table for one chosen output. Pairs with the
// "Show coefficient table" diagnostic toggle. Shows each term's
// coefficient, std error, t-stat, p-value, and a significance code so
// the user can see which terms actually drive the fit (vs. terms only
// added because Quadratic+Int was selected).
function _asmDesignerCoeffsHtml(A, inputs, outputs, models) {
  if (!A.designerShowCoeffs || !outputs.length) return '';
  if (!A.designerDiagOutput || !outputs.some(c => c.key === A.designerDiagOutput)) {
    A.designerDiagOutput = outputs[0].key;
  }
  const k = outputs.findIndex(c => c.key === A.designerDiagOutput);
  const out = outputs[k];
  const m   = models[k];
  if (!m) return `<div class="asm-side-help" style="margin-top:14px">${flMsg('ui.asd.coeff_no_model', { name: esc(out.label) }, "No model for {{name}}.")}</div>`;
  // A GP has no coefficient table at all — that is a property of the model, not
  // a failure to compute one, so it must not borrow the "singular matrix"
  // message. What it does have is a lengthscale per factor.
  if (m.isGp) {
    const ls = m.lengthscales || [];
    const rows = inputs.map((c, i) => ({ label: c.label, ls: ls[i] }))
      .filter(r => Number.isFinite(r.ls))
      .sort((a, b) => a.ls - b.ls);
    if (!rows.length) return `<div class="asm-side-help" style="margin-top:14px">${flMsg('ui.asd.coeff_no_lengthscales', { name: esc(out.label) }, "No lengthscales available for {{name}}.")}</div>`;
    return `<div style="margin-top:14px">
      <div style="font-size:11px;color:var(--dk-muted, #64748b);margin-bottom:6px">${flMsg('ui.asd.gp_no_coeffs', null, "A Gaussian process has no coefficients — it does not assume an equation, so there is none to report. What it learns instead is a <strong>lengthscale</strong> per input: how far you must move along that input before the response changes appreciably. <strong>Short = influential.</strong>")}</div>
      <table class="fl-band" style="width:100%;border-collapse:collapse;font-size:11.5px">
        <thead><tr style="border-bottom:1px solid var(--border)">
          <th style="text-align:left;padding:4px 10px">${flMsg('ui.asd.gp_input_col', null, "Input")}</th>
          <th style="text-align:right;padding:4px 10px">${flMsg('ui.asd.gp_lengthscale_col', null, "Lengthscale")}</th>
        </tr></thead>
        <tbody>${rows.map(r => `<tr>
          <td style="padding:4px 10px">${esc(r.label)}</td>
          <td style="padding:4px 10px;text-align:right;font-variant-numeric:tabular-nums">${r.ls < 0.01 ? r.ls.toExponential(2) : r.ls.toPrecision(3)}</td>
        </tr>`).join('')}</tbody>
      </table>
      <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:6px">${flMsg('ui.asd.gp_noise', { sd: (m.noiseSd != null ? m.noiseSd : 0).toPrecision(2) }, "Noise the model inferred: ±{{sd}} in response units.")}</div>
    </div>`;
  }
  if (!m.SEs) return `<div class="asm-side-help" style="margin-top:14px">${flMsg('ui.asd.se_unavailable', null, "Standard errors unavailable (singular design matrix; try a simpler model).")}</div>`;
  const fmtN = v => Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(2) : Math.abs(v) >= 1 ? v.toFixed(4) : v.toFixed(5)) : '—';
  const fmtP = p => !Number.isFinite(p) ? '—' : (p < 1e-4 ? '<0.0001' : p.toFixed(4));
  const sigStars = p => p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : p < 0.1 ? '.' : '';
  const rows = m.terms.map((t, i) => {
    const star = sigStars(m.pVals[i]);
    return `<tr>
      <td style="padding:4px 10px">${esc(_asmExportTermName(t, inputs))}</td>
      <td style="padding:4px 10px;text-align:right;font-variant-numeric:tabular-nums">${fmtN(m.coeffs[i])}</td>
      <td style="padding:4px 10px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dk-muted, #64748b)">${fmtN(m.SEs[i])}</td>
      <td style="padding:4px 10px;text-align:right;font-variant-numeric:tabular-nums">${m.tStats[i].toFixed(2)}</td>
      <td style="padding:4px 10px;text-align:right;font-variant-numeric:tabular-nums">${fmtP(m.pVals[i])}</td>
      <td style="padding:4px 10px;color:var(--dk-green-fg, #16a34a);font-weight:700">${star}</td>
    </tr>`;
  }).join('');
  const anovaHtml = _asmDesignerAnovaHtml(m, out);
  return `
    <div class="asm-designer-coeffs" style="margin-top:16px;padding:14px 16px;border:1px solid var(--border);border-radius:8px">
      <div class="asm-designer-section-title">${flMsg('ui.asd.coeff_table_title', { name: esc(out.label) }, "Coefficient table — {{name}}")}</div>
      <table class="asm-designer-table" style="width:auto;min-width:480px">
        <thead><tr>
          <th style="padding:6px 10px">${flMsg('ui.asd.coeff_term_col', null, "Term")}</th>
          <th style="padding:6px 10px;text-align:right">${flMsg('ui.asd.coeff_coef_col', null, "Coef")}</th>
          <th style="padding:6px 10px;text-align:right">${flMsg('ui.asd.coeff_se_col', null, "SE")}</th>
          <th style="padding:6px 10px;text-align:right">t</th>
          <th style="padding:6px 10px;text-align:right">p</th>
          <th style="padding:6px 10px"></th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="asm-designer-help" style="margin-top:8px">
        <strong>R² = ${m.r2.toFixed(4)}</strong>, RMSE = ${m.rmse.toFixed(4)}, n = ${m.n}, ${flMsg('ui.asd.residual_df', null, "residual df = ")}${m.dfR}.
        ${flMsg('ui.asd.sig_codes', null, "Significance codes: ")}<span style="color:var(--dk-green-fg, #16a34a);font-weight:700">***</span> p&lt;0.001, <span style="color:var(--dk-green-fg, #16a34a);font-weight:700">**</span> p&lt;0.01, <span style="color:var(--dk-green-fg, #16a34a);font-weight:700">*</span> p&lt;0.05, <strong>.</strong> p&lt;0.1.
        ${flMsg('ui.asd.se_p_formula', { t: '<span class="fl-ar fl-ar-e"></span>' }, "SE = √(σ²·diag((XᵀX)⁻¹)); p uses Wilson-Hilferty t{{t}}Z transform.")}
      </div>
    </div>${anovaHtml}`;
}

// Overall ANOVA table for one fitted polynomial: the F-test of whether the
// model as a whole explains more variance than the mean alone, plus adjusted
// R². When the design carries genuine replicates, the error row is split into
// lack-of-fit + pure-error and a second F-test is shown; otherwise that split
// is omitted (there is no model-free error estimate without replicates).
function _asmDesignerAnovaHtml(m, out) {
  const a = m && m.anova;
  if (!a) {
    // Explain WHY the F-test is unavailable instead of silently omitting the
    // whole block — the usual cause is a saturated model, and the fix (simplify
    // the model or trim inputs) is not obvious unless we say so.
    if (!m || !Number.isFinite(m.n) || !Number.isFinite(m.p)) return '';
    const n = m.n, p = _asmDesignerEffP(m) || m.p;
    let reason;
    if (n - p < 1) {
      // Saturated / over-parameterized: no residual df left to test against.
      reason = flMsg('ui.asd.anova_saturated', {
        p, n,
        term: p === 1 ? flMsg('ui.asd.model_term_one', null, "model term") : flMsg('ui.asd.model_term_many', null, "model terms"),
        run: n === 1 ? flMsg('ui.asd.run_one', null, "run") : flMsg('ui.asd.run_many', null, "runs"),
        fix: m.modelType === 'linear'
          ? flMsg('ui.asd.anova_fix_deselect', null, "deselect some inputs")
          : flMsg('ui.asd.anova_fix_simpler', null, "switch to a simpler model (Linear has the fewest terms) or deselect some inputs"),
      }, "This fit has <strong>{{p}} {{term}}</strong> but only <strong>{{n}} {{run}}</strong>, so no residual degrees of freedom remain to test against — the model saturates the data and passes through every point exactly (its R² = 1 is not evidence of a good fit). To get an F-test, {{fix}} until <em>runs exceed model terms</em>.");
    } else if (p - 1 < 1) {
      reason = flMsg('ui.asd.anova_no_varying', null, "This fit has no varying terms to test. Add inputs or choose a richer model.");
    } else {
      reason = flMsg('ui.asd.anova_output_constant', null, "The selected output does not vary across these runs, so the F-test has nothing to explain.");
    }
    return `
    <div class="asm-designer-coeffs" style="margin-top:16px;padding:14px 16px;border:1px solid var(--border);border-radius:8px">
      <div class="asm-designer-section-title">${flMsg('ui.asd.anova_title', { name: esc(out.label) }, "ANOVA — {{name}}")}</div>
      <div class="asm-designer-help" style="margin-top:0">
        <strong>${flMsg('ui.asd.anova_no_test', null, "No ANOVA F-test for this fit.")}</strong> ${reason}
      </div>
    </div>`;
  }
  const fmtSS = v => !Number.isFinite(v) ? '—' : (Math.abs(v) >= 1000 || (Math.abs(v) > 0 && Math.abs(v) < 0.001) ? v.toExponential(2) : v.toFixed(3));
  const fmtF  = v => !Number.isFinite(v) ? '—' : v.toFixed(2);
  const fmtP  = v => !Number.isFinite(v) ? '—' : (v < 1e-4 ? '<0.0001' : v.toFixed(4));
  const cell  = (v, extra) => `<td style="padding:4px 10px;text-align:right;font-variant-numeric:tabular-nums${extra || ''}">${v}</td>`;
  const lof = a.lackOfFit;
  // With a replicate split the plain "Error" row becomes the sum of its two
  // parts, indented beneath it for clarity.
  const errorRows = lof
    ? `<tr>
         <td style="padding:4px 10px">${flMsg('ui.asd.anova_error', null, "Error")}</td>
         ${cell(a.dfError)}${cell(fmtSS(a.ssError))}${cell(fmtSS(a.msError))}${cell('')}${cell('')}
       </tr>
       <tr style="color:var(--dk-muted, #64748b)">
         <td style="padding:4px 10px 4px 22px">${flMsg('ui.asd.anova_lof', null, "Lack of fit")}</td>
         ${cell(lof.dfLOF)}${cell(fmtSS(lof.ssLOF))}${cell(fmtSS(lof.msLOF))}${cell(fmtF(lof.F))}${cell(fmtP(lof.pF))}
       </tr>
       <tr style="color:var(--dk-muted, #64748b)">
         <td style="padding:4px 10px 4px 22px">${flMsg('ui.asd.anova_pure_error', null, "Pure error")}</td>
         ${cell(lof.dfPure)}${cell(fmtSS(lof.ssPure))}${cell(fmtSS(lof.msPure))}${cell('')}${cell('')}
       </tr>`
    : `<tr>
         <td style="padding:4px 10px">${flMsg('ui.asd.anova_error', null, "Error")}</td>
         ${cell(a.dfError)}${cell(fmtSS(a.ssError))}${cell(fmtSS(a.msError))}${cell('')}${cell('')}
       </tr>`;
  // A significant lack-of-fit (small p) is a WARNING — the model misses real
  // structure — so it is flagged rather than celebrated.
  const lofNote = lof
    ? (Number.isFinite(lof.pF) && lof.pF < 0.05
        ? ` <span style="color:var(--dk-red-fg, #dc2626)">${flMsg('ui.asd.lof_sig', { p: fmtP(lof.pF), rep: lof.dfPure + 1 <= 2 ? flMsg('ui.asd.replicate_one', null, "replicate") : flMsg('ui.asd.replicate_many', null, "replicates") }, "Lack-of-fit is significant (p={{p}}) — the model misses curvature the {{rep}} reveal; consider a richer model.")}</span>`
        : ` ${flMsg('ui.asd.lof_not_sig', { p: fmtP(lof.pF) }, "Lack-of-fit is not significant (p={{p}}) — no evidence the model misses structure the replicates can see.")}`)
    : ' ' + flMsg('ui.asd.lof_no_replicates', null, "No replicated design points, so lack-of-fit cannot be separated from pure error.");
  return `
    <div class="asm-designer-coeffs" style="margin-top:16px;padding:14px 16px;border:1px solid var(--border);border-radius:8px">
      <div class="asm-designer-section-title">${flMsg('ui.asd.anova_title', { name: esc(out.label) }, "ANOVA — {{name}}")}</div>
      <table class="asm-designer-table" style="width:auto;min-width:460px">
        <thead><tr>
          <th style="padding:6px 10px">${flMsg('ui.col.source', null, "Source")}</th>
          <th style="padding:6px 10px;text-align:right">df</th>
          <th style="padding:6px 10px;text-align:right">SS</th>
          <th style="padding:6px 10px;text-align:right">MS</th>
          <th style="padding:6px 10px;text-align:right">F</th>
          <th style="padding:6px 10px;text-align:right">p</th>
        </tr></thead>
        <tbody>
          <tr>
            <td style="padding:4px 10px"><strong>${flMsg('ui.doegen.model', null, "Model")}</strong></td>
            ${cell(a.dfModel)}${cell(fmtSS(a.ssModel))}${cell(fmtSS(a.msModel))}${cell(`<strong>${fmtF(a.F)}</strong>`)}${cell(`<strong>${fmtP(a.pF)}</strong>`)}
          </tr>
          ${errorRows}
          <tr style="border-top:1px solid var(--border)">
            <td style="padding:4px 10px">${flMsg('ui.asd.anova_total', null, "Total")}</td>
            ${cell(a.dfTot)}${cell(fmtSS(a.ssTot))}${cell('')}${cell('')}${cell('')}
          </tr>
        </tbody>
      </table>
      <div class="asm-designer-help" style="margin-top:8px">
        <strong>R² = ${m.r2.toFixed(4)}</strong>, ${flMsg('ui.asd.anova_adj_r2', null, "adjusted R² = ")}${Number.isFinite(a.adjR2) ? a.adjR2.toFixed(4) : '—'}.
        ${flMsg('ui.asd.anova_f_explain', null, "The Model F-test asks whether the fit explains more than the mean alone; small p ⇒ yes.")}${lofNote}
      </div>
    </div>`;
}

// Sensitivity tornado — for one chosen output, vary each input from
// its observed min to its observed max (others held at the current
// slider position), measure swing in predicted Y, and draw horizontal
// bars ranked by absolute swing. Answers "which input matters most?".
function _asmDesignerTornadoHtml(A, inputs, outputs, models, xMatrix) {
  if (!A.designerShowTornado || !outputs.length) return '';
  if (!A.designerDiagOutput || !outputs.some(c => c.key === A.designerDiagOutput)) {
    A.designerDiagOutput = outputs[0].key;
  }
  const k = outputs.findIndex(c => c.key === A.designerDiagOutput);
  const out = outputs[k];
  const m   = models[k];
  if (!m) return '';
  // Baseline = current slider position
  const baseVec = inputs.map(c => +A.designerSliders[c.key] || 0);
  const baseline = m.predict(baseVec);
  // Per-input swing: hold others at baseline, vary this one min→max
  const sens = inputs.map((c, i) => {
    const col = xMatrix.map(r => r[i]);
    const lo = Math.min(...col), hi = Math.max(...col);
    const vLo = baseVec.slice(); vLo[i] = lo;
    const vHi = baseVec.slice(); vHi[i] = hi;
    const yLo = m.predict(vLo) - baseline;
    const yHi = m.predict(vHi) - baseline;
    return {
      input: c, lo, hi,
      dLo: Math.min(yLo, yHi),
      dHi: Math.max(yLo, yHi),
      swing: Math.abs(yHi - yLo),
      direction: yHi >= yLo ? 1 : -1,   // does input <span class="fl-ar fl-ar-n"></span> raise output?
    };
  }).sort((a, b) => b.swing - a.swing);

  const maxAbs = Math.max(1e-9, ...sens.map(s => Math.max(Math.abs(s.dLo), Math.abs(s.dHi))));
  // padL is the left gutter for input labels. It was 150 with an 11px label,
  // which clipped longer ingredient names ("Calcium Carbonate (extender) (%)")
  // off the SVG's left edge. Wider gutter + a smaller label font + a truncation
  // safety net keep every name inside the frame.
  const padL = 190, padR = 90, padT = 36, padB = 28, rowH = 26;
  const w = 640;
  const PW = w - padL - padR;
  const h = padT + sens.length * rowH + padB;
  const center = padL + PW / 2;
  const xp = (d) => center + (d / maxAbs) * (PW / 2);
  const dark = A.darkPlot;
  const bg = dark ? flDk('#0f172a') : '#fff';
  const bd = dark ? flDk('#374151') : '#cbd5e1';
  const txt = dark ? '#e5e7eb' : '#475569';
  const lbl = dark ? flDk('#cbd5e1') : '#64748b';
  const fmt = v => Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3);
  // Truncate a label that's still wider than the gutter (≈5.6 viewBox units per
  // char at font-size 10), keeping the full name in a <title> for hover.
  const maxLabelChars = Math.max(8, Math.floor((padL - 10) / 5.6));
  const truncLabel = t => (t.length > maxLabelChars ? t.slice(0, maxLabelChars - 1) + '…' : t);
  const bars = sens.map((s, i) => {
    const y = padT + i * rowH + rowH / 2;
    const x1 = xp(s.dLo), x2 = xp(s.dHi);
    const fill = s.direction > 0 ? '#2563eb' : '#dc2626';
    return `
      <g>
        <rect x="${Math.min(x1, x2)}" y="${y - 8}" width="${Math.max(2, Math.abs(x2 - x1))}" height="16" fill="${fill}" fill-opacity="0.78" />
        <text x="${padL - 8}" y="${y}" text-anchor="end" font-size="10" dominant-baseline="middle" fill="${txt}"><title>${esc(s.input.label)}</title>${esc(truncLabel(s.input.label))}</text>
        <text x="${padL + PW + 6}" y="${y}" font-size="9.5" dominant-baseline="middle" fill="${lbl}">Δ ${fmt(s.swing)}</text>
      </g>`;
  }).join('');

  return `
    <div class="asm-designer-tornado" style="margin-top:16px;padding:14px 16px;border:1px solid var(--border);border-radius:8px;background:${dark ? flDk('#1f2937') : 'var(--dk-subtle, #f8fafc)'}">
      <div class="asm-designer-section-title">${flMsg('ui.asd.tornado_title', { name: esc(out.label) }, "Sensitivity tornado — {{name}}")}</div>
      <svg viewBox="0 0 ${w} ${h}" width="100%" style="background:${bg};border:1px solid ${bd};border-radius:4px">
        <line x1="${center}" y1="${padT - 6}" x2="${center}" y2="${padT + sens.length * rowH + 4}" stroke="${bd}" stroke-dasharray="3,3" />
        <text x="${center}" y="${padT - 14}" text-anchor="middle" font-size="10.5" fill="${dark ? flDk('#f1f5f9') : '#0f172a'}" font-weight="600">${flMsg('ui.asd.tornado_baseline', null, "baseline ŷ = ")}${fmt(baseline)}</text>
        ${bars}
        <text x="${padL}" y="${padT + sens.length * rowH + 18}" font-size="9.5" fill="${lbl}">${fmt(-maxAbs)}</text>
        <text x="${center}" y="${padT + sens.length * rowH + 18}" text-anchor="middle" font-size="9.5" fill="${lbl}">${flMsg('ui.asd.tornado_zero', null, "0 (baseline)")}</text>
        <text x="${padL + PW}" y="${padT + sens.length * rowH + 18}" text-anchor="end" font-size="9.5" fill="${lbl}">+${fmt(maxAbs)}</text>
      </svg>
      <div style="margin-top:8px;font-size:11px;color:${lbl}">
        ${flMsg('ui.asd.tornado_explain', { name: esc(out.label) }, "Bar shows predicted {{name}} swing when each input is varied from its observed min to max, with all other inputs held at the current slider position.")}
        <strong style="color:var(--dk-blue-fg, #2563eb)">${flMsg('ui.asd.tornado_blue', null, "Blue")}</strong> = input <span class="fl-ar fl-ar-n"></span> ${flMsg('ui.asd.tornado_raises', null, "raises output")};
        <strong style="color:var(--dk-red-fg, #dc2626)">${flMsg('ui.asd.tornado_red', null, "red")}</strong> = input <span class="fl-ar fl-ar-n"></span> ${flMsg('ui.asd.tornado_lowers', null, "lowers output")}.
        ${flMsg('ui.asd.tornado_lever', null, "Top of the list = biggest lever.")}
      </div>
    </div>`;
}

// Compact target editor for one output row. Renders a mode dropdown plus
// 1-2 numeric inputs depending on the chosen mode.
function _asmDesignerTargetCellHtml(col, tgt, yMin, yMax, sigDigits) {
  const k = escJsAttr(col.key);
  const seedVal = Number.isFinite(tgt.val) ? tgt.val : (yMin + yMax) / 2;
  const seedVal2 = Number.isFinite(tgt.val2) ? tgt.val2 : yMax;
  const opt = (val, lbl) => `<option value="${val}" ${tgt.mode === val ? 'selected' : ''}>${lbl}</option>`;
  let valInputs = '';
  if (tgt.mode === 'hit') {
    valInputs = `<input type="number" value="${sigDigits(seedVal)}" oninput="_asmDesignerSetTargetVal('${k}','val',this.value)" class="asm-designer-target-num" />`;
  } else if (tgt.mode === 'min') {
    valInputs = `<input type="number" value="${sigDigits(seedVal)}" oninput="_asmDesignerSetTargetVal('${k}','val',this.value)" class="asm-designer-target-num" />`;
  } else if (tgt.mode === 'max') {
    valInputs = `<input type="number" value="${sigDigits(seedVal)}" oninput="_asmDesignerSetTargetVal('${k}','val',this.value)" class="asm-designer-target-num" />`;
  } else if (tgt.mode === 'range') {
    valInputs = `<input type="number" value="${sigDigits(seedVal)}" oninput="_asmDesignerSetTargetVal('${k}','val',this.value)" class="asm-designer-target-num" /><span class="asm-designer-target-dash">–</span><input type="number" value="${sigDigits(seedVal2)}" oninput="_asmDesignerSetTargetVal('${k}','val2',this.value)" class="asm-designer-target-num" />`;
  } else if (tgt.mode === 'minimize' || tgt.mode === 'maximize') {
    valInputs = `<span class="asm-designer-target-dir" style="font-size:11px;color:var(--dk-muted, #64748b)">${tgt.mode === 'minimize' ? flMsg('ui.asd.lower_is_better', null, "lower is better") : flMsg('ui.asd.higher_is_better', null, "higher is better")}</span>`;
  }
  return `
    <div class="asm-designer-target-row">
      <select class="asm-designer-target-mode" onchange="_asmDesignerSetTargetMode('${k}', this.value)" data-tip="${flMsg('ui.asd.target_tip', null, "off · hit value · ≥ min · ≤ max · within range · as high as possible · as low as possible")}">
        ${opt('off', '—')}
        ${opt('hit', flMsg('ui.asd.target_hit', null, "hit"))}
        ${opt('min', '≥')}
        ${opt('max', '≤')}
        ${opt('range', flMsg('ui.asd.target_range', null, "range"))}
        ${opt('maximize', flMsg('ui.asd.target_maximize', null, "max ↑"))}
        ${opt('minimize', flMsg('ui.asd.target_minimize', null, "min ↓"))}
      </select>
      ${valInputs}
    </div>`;
}

// Live update predictions when a slider moves — re-evaluate the cached
// models without re-rendering the whole pane.
function _asmDesignerUpdatePredictions() {
  // Keep the profiler in step with the sliders: the curves are conditioned on
  // the other inputs' current values, so they are not static pictures.
  try { _asmDesignerUpdateProfiles(); } catch (_) {}

  const A = _asmAnalyze;
  // Slider drags update predictions without a full re-render — snapshot
  // here so designerSliders survives a reload mid-iteration.
  _asmPersistAnalyzeState();
  const cache = A._designerCache;
  if (!cache) return;
  const sliderVals = cache.inputs.map(c => A.designerSliders[c.key]);
  const sigDigits = _asmSigDigits;
  cache.outputs.forEach((c, k) => {
    const m = cache.models[k];
    if (!m) return;
    const tr = document.querySelector(`tr[data-output="${CSS.escape(c.key)}"]`);
    if (!tr) return;
    const predCell = tr.querySelector('.asm-designer-out-pred');
    if (!predCell) return;
    const pred = m.predict(sliderVals);
    const piHalf = _asmDesignerPiHalf(m, sliderVals);
    // Hit indicator: green ✓ / yellow ~ / red ✗ when a target is active.
    let hitHtml = '';
    const t = A.designerTargets[c.key];
    if (t && t.mode && t.mode !== 'off') {
      hitHtml = _asmDesignerHitHtml(t, _statTargetStatus(t, pred, piHalf));
    }
    predCell.innerHTML = `<strong>${sigDigits(pred)}</strong> <span class="asm-designer-pi">±${sigDigits(piHalf)}</span>${hitHtml}`;
  });
  const _rx = document.getElementById('asm-designer-rx');
  if (_rx) _rx.innerHTML = _asmDesignerRxLiveHtml();
  // Sync the numeric input next to each slider in case the change came
  // from the range input (or vice-versa).
  cache.inputs.forEach((c) => {
    const v = A.designerSliders[c.key];
    document.querySelectorAll(`input[oninput*="_asmDesignerSliderInput('${c.key}'"]`).forEach(el => {
      if (document.activeElement !== el) el.value = sigDigits(v);
    });
  });
}

// ---- Inverse design: target controls --------------------------------
function _asmDesignerSetTargetMode(key, mode) {
  const A = _asmAnalyze;
  if (!A.designerTargets[key]) A.designerTargets[key] = { mode: 'off' };
  // When activating, seed value(s) from the observed range if missing.
  const cache = A._designerCache;
  if (mode !== 'off' && cache) {
    const idx = cache.outputs.findIndex(c => c.key === key);
    if (idx >= 0) {
      const ys = cache.yLists[idx];
      const yMin = Math.min(...ys), yMax = Math.max(...ys);
      const t = A.designerTargets[key];
      if (t.val == null || !Number.isFinite(t.val)) t.val = (yMin + yMax) / 2;
      if (mode === 'range' && (t.val2 == null || !Number.isFinite(t.val2) || t.val2 <= t.val)) t.val2 = yMax;
      // Minimize / maximize score against the measured range, not a typed threshold.
      if (mode === 'minimize' || mode === 'maximize') { t.val = yMin; t.val2 = yMax; }
    }
  }
  A.designerTargets[key].mode = mode;
  A._designerBestRecipe = null; // optimum is stale once targets change
  _asmRenderDesigner();
}
function _asmDesignerSetTargetVal(key, which, val) {
  const A = _asmAnalyze;
  if (!A.designerTargets[key]) A.designerTargets[key] = { mode: 'off' };
  A.designerTargets[key][which] = parseFloat(val);
  if (A._designerBestRecipe && A._designerBestRecipe.fresh) {
    A._designerBestRecipe = null;
    const card = document.getElementById('asm-designer-best-recipe');
    if (card) card.remove();
  }
  _asmDesignerUpdatePredictions();
  _asmDesignerRefreshTeaserSoon();
}
// Typing a target value only patches the prediction rows (to keep the caret),
// so the Free "Pro found a recipe" card would keep showing the OLD target's
// result. Re-search and swap just that card once typing pauses.
let _asmDesignerTeaserTimer = 0;
function _asmDesignerRefreshTeaserSoon() {
  clearTimeout(_asmDesignerTeaserTimer);
  _asmDesignerTeaserTimer = setTimeout(() => {
    const el = document.querySelector('.asm-designer-teaser');
    if (!el || typeof _asmDesignerTeaserHtml !== 'function') return;
    const tmp = document.createElement('div');
    tmp.innerHTML = _asmDesignerTeaserHtml(_asmAnalyze);
    if (tmp.firstElementChild) el.replaceWith(tmp.firstElementChild);
  }, 250);
}
function _asmDesignerClearTargets() {
  _asmAnalyze.designerTargets = {};
  _asmAnalyze.designerCandidates = [];
  _asmAnalyze.designerShowCandidates = false;
  _asmRenderDesigner();
}

// Toggle mixture mode + rebalance current slider values onto the
// constraint surface so the user sees a valid composition immediately.
// The sliders onto the total, inside the tested ranges (their bounds). false when the ranges can't reach it.
function _asmDesignerRebalanceSliders(inputs, total, pin, rows) {
  const A = _asmAnalyze, xAll = rows || (A._designerCache && A._designerCache.xAll) || [];
  if (!xAll.length || typeof _statRebalance !== 'function') return false;
  const lo = inputs.map((c, i) => Math.min(...xAll.map(r => r[i]))), hi = inputs.map((c, i) => Math.max(...xAll.map(r => r[i])));
  const re = _statRebalance(inputs.map(c => A.designerSliders[c.key] || 0), lo, hi, total, pin);
  if (re) inputs.forEach((c, i) => { A.designerSliders[c.key] = re[i]; });
  return !!re;
}
// Can these inputs hit the total inside their tested ranges? Part of a recipe often can't: five of six paint ingredients
// reach 92.8 at most. Then the search stays in the ranges without the total, and the sidebar says why.
function _asmDesignerMixReach(inputs, xAll, total) {
  if (!inputs || !inputs.length || !xAll || !xAll.length) return { ok: true };
  const lo = inputs.reduce((s, c, i) => s + Math.min(...xAll.map(r => r[i])), 0), hi = inputs.reduce((s, c, i) => s + Math.max(...xAll.map(r => r[i])), 0);
  return { ok: lo <= total + 1e-9 && hi >= total - 1e-9, lo, hi };
}
function _asmDesignerMixReachMsg(reach, total) {
  const fmt = v => +v.toFixed(1);
  return total > reach.hi ? flMsg('ui.asd.mix_reach_max', { hi: fmt(reach.hi), total: fmt(total) }, "These inputs reach {{hi}} at most, not {{total}}.") : flMsg('ui.asd.mix_reach_min', { lo: fmt(reach.lo), total: fmt(total) }, "These inputs total at least {{lo}}, not {{total}}.");
}
// What every run totals, when the inputs are ingredients and they all total the same (±0.5): the recipe is closed, and a
// recommendation has to close too. null otherwise.
function _asmDesignerRunTotal(inputs, xAll) {
  if (!inputs || inputs.length < 2 || !inputs.every(c => c.key.startsWith('ing:')) || !xAll || xAll.length < 3) return null;
  const sums = xAll.map(r => r.reduce((a, b) => a + b, 0));
  if (Math.max(...sums) - Math.min(...sums) > 0.5) return null;
  const total = +(sums.reduce((a, b) => a + b, 0) / sums.length).toFixed(2);
  return total > 0 ? total : null;
}
// The one ingredient left out of the inputs that tops every run up to the same total (water q.s. to 100). The recipe card
// and Create formula fill it in, so a recipe on five of six ingredients reads, and saves, as the whole formula instead
// of "Total 5.38".
// The recipe's ingredient columns, the ones hidden in the matrix included: a row the user hid to make room (an epoxy
// DOE's resin, silica, defoamer) is still in every run, and the balance, the index partner and the held rows need it
// (23 Dec: with those hidden, the dialed recipe had 3 rows and its index chip read 1202).
function _asmDesignerIngCols() {
  const cols = _asmPctCols(_asmAnalyze).filter(c => c && c.key && c.key.startsWith('ing:')), seen = new Set(cols.map(c => c.key));
  (((typeof _asmState !== 'undefined' && _asmState && _asmState.allCols) || [])).forEach(c => {
    if (c && c.key && c.key.startsWith('ing:') && !seen.has(c.key)) { seen.add(c.key); cols.push(c.pctLabel ? { ...c, label: c.pctLabel } : c); }
  });
  return cols;
}
function _asmDesignerBalanceCol(inputs, inputRows) {
  if (!inputs || !inputs.length || !inputs.every(c => c.key.startsWith('ing:')) || !inputRows || inputRows.length < 3) return null;
  const sel = new Set(inputs.map(c => c.key));
  const cands = _asmDesignerIngCols().filter(c => !sel.has(c.key));
  // Runs written in parts: the reference and every row held at its parts (resin 100, silica 2.858) move together in wt%,
  // so they share what the inputs leave, in those proportions (round 14: the silica dropped out of the recipe).
  for (const c of cands) {
    const base = inputRows.map(o => parseFloat(_asmPctVal(o.r, c)));
    if (!base.every(v => v > 0) || Math.max(...base) - Math.min(...base) <= 0.005) continue;
    const along = cands.filter(x => x !== c).map(x => {
      const rs = inputRows.map((o, i) => parseFloat(_asmPctVal(o.r, x)) / base[i]);
      const lo = Math.min(...rs), hi = Math.max(...rs);
      return rs.every(Number.isFinite) && lo > 0 && hi < 1 && hi - lo <= 0.002 * hi ? { key: x.key, label: x.label, ratio: rs.reduce((a, b) => a + b, 0) / rs.length } : null;
    }).filter(Boolean);
    if (!along.length) continue;
    const k = 1 + along.reduce((n, x) => n + x.ratio, 0);
    const tots = inputRows.map((o, i) => o.xs.reduce((a, b) => a + b, 0) + base[i] * k);
    if (Math.max(...tots) - Math.min(...tots) <= 0.1) return { key: c.key, label: c.label, total: +(tots.reduce((a, b) => a + b, 0) / tots.length).toFixed(2), along };
  }
  for (const c of cands) {
    const tots = inputRows.map(o => o.xs.reduce((a, b) => a + b, 0) + parseFloat(_asmPctVal(o.r, c)));
    if (!tots.every(Number.isFinite) || Math.max(...tots) - Math.min(...tots) > 0.5) continue;
    const total = +(tots.reduce((a, b) => a + b, 0) / tots.length).toFixed(2);
    if (total > 0) return { key: c.key, label: c.label, total };
  }
  return null;
}
// What the balance takes when the inputs come to `sum`, and the rows that follow it: { q, along: [{ key, label, amount }] }.
// An index as an input beside its ingredient (carbomer and degree of neutralization): the ingredient on the other side of
// the reaction isn't an input, so its amount is worked out from the index (DF-1222: the recipe named no base at all).
// { key, label, pair, idxKey }: the one ingredient left out that carries the other side and varies. null otherwise.
function _asmDesignerRxPartner(inputs, inputRows) {
  if (typeof FL_RX_PAIRS === 'undefined' || typeof flRxIngMeq !== 'function' || !inputs || !inputRows || inputRows.length < 2) return null;
  const theo = inputs.filter(c => !c.key.startsWith('ing:'));
  if (theo.length !== 1 || !theo[0].key.startsWith('theo:') || inputs.length < 2) return null;
  const name = theo[0].key.slice(5).trim().toLowerCase();
  const pair = FL_RX_PAIRS.find(p => (p.soap ? p.label : p.preset || p.label).toLowerCase() === name);
  if (!pair) return null;
  const meqOf = key => flRxIngMeq((db.ingredients || []).find(i => i.id === key.slice(4)) || {});
  const on = (key, side) => { const m = meqOf(key); return side.some(g => (m[g] || 0) > 0); };
  const sel = new Set(inputs.map(c => c.key)), ings = inputs.filter(c => c.key.startsWith('ing:'));
  const cands = _asmDesignerIngCols().filter(c => !sel.has(c.key) && inputRows.some(o => parseFloat(_asmPctVal(o.r, c)) > 0));
  for (const [side, other] of [[pair.num, pair.den], [pair.den, pair.num]]) {
    const mine = cands.filter(c => on(c.key, side));
    if (mine.length === 1 && !ings.some(c => on(c.key, side)) && (ings.some(c => on(c.key, other)) || cands.some(c => on(c.key, other)))) {
      return { key: mine[0].key, label: mine[0].label, pair, idxKey: theo[0].key };
    }
  }
  return null;
}
// The ingredient columns the recipe is closed on, and each run's amounts of them: the inputs, plus the worked-out partner.
function _asmDesignerIngRows(inputs, inputRows, partner) {
  if (!partner) return { inputs, inputRows };
  const at = inputs.map((c, i) => (c.key.startsWith('ing:') ? i : -1)).filter(i => i >= 0), col = { key: partner.key, label: partner.label };
  return {
    inputs: at.map(i => inputs[i]).concat([col]),
    inputRows: inputRows.map(o => ({ xs: at.map(i => o.xs[i]).concat([parseFloat(_asmPctVal(o.r, col)) || 0]), r: o.r })),
  };
}
// The partner's amount at the sliders: a bisection through the rows the recipe would have (the q.s. row gives way).
function _asmDesignerPartnerAmount(A, rowsAt) {
  const p = A._designerPartner;
  if (!p || typeof flRxEval !== 'function' || typeof _flRxRows !== 'function') return null;
  const v = +A.designerSliders[p.idxKey], want = p.pair.soap ? 100 - v : v;
  if (!Number.isFinite(want) || want < 0) return null;
  const g = a => { const x = flRxEval(p.pair, _flRxRows(rowsAt(a))).index; return x == null ? NaN : x - want; };
  let lo = 1e-6, hi = 100, glo = g(lo), ghi = g(hi);
  if (!(Number.isFinite(glo) && Number.isFinite(ghi)) || glo * ghi > 0) return Math.abs(glo) < 1e-3 ? 0 : null;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2, gm = g(mid); if (!Number.isFinite(gm)) return null; if (gm * glo > 0) { lo = mid; glo = gm; } else hi = mid; }
  return (lo + hi) / 2;
}
function _asmDesignerQs(bal, sum) {
  const al = bal.along || [], q = (bal.total - sum) / (1 + al.reduce((n, x) => n + x.ratio, 0));
  return { q, along: q > 0 ? al.map(x => ({ key: x.key, label: x.label, amount: q * x.ratio })) : [] };
}
function _asmDesignerHeldCols(inputs, inputRows, bal) {
  if (!inputs || !inputs.length || !inputs.every(c => c.key.startsWith('ing:')) || !inputRows || inputRows.length < 2) return [];
  const sel = new Set(inputs.map(c => c.key));
  if (bal) [bal, ...(bal.along || [])].forEach(x => sel.add(x.key));
  return _asmDesignerIngCols().filter(c => !sel.has(c.key)).map(c => {
    const vs = inputRows.map(o => parseFloat(_asmPctVal(o.r, c)));
    if (!vs.every(Number.isFinite) || Math.max(...vs) - Math.min(...vs) > 0.005 || vs[0] <= 0) return null;
    return { key: c.key, label: c.label, amount: vs[0] };
  }).filter(Boolean);
}
// Mixture is on by default where the runs are closed (recipes came out at 110%). Your own tick or untick stands until the
// matrix is rescoped; a default that stops applying (an input deselected) goes back off.
function _asmDesignerAutoMixture(inputs, xAll) {
  const A = _asmAnalyze, total = _asmDesignerRunTotal(inputs, xAll);
  A._designerRunTotal = total;
  if (total != null) {
    if (!A.designerMixture && !A.designerMixtureTouched) { A.designerMixture = true; A.designerMixtureAuto = true; }
    if (A.designerMixtureAuto) A.designerMixtureTotal = total;
  } else if (A.designerMixtureAuto) { A.designerMixture = false; A.designerMixtureAuto = false; }
  // The sidebar was drawn before this ran.
  if (typeof document === 'undefined') return;
  const box = document.getElementById('asm-designer-mix-check'), row = document.getElementById('asm-designer-mix-total'), inp = document.getElementById('asm-designer-mix-total-input');
  if (box) box.checked = !!A.designerMixture;
  if (row) row.style.display = A.designerMixture ? 'flex' : 'none';
  if (inp && document.activeElement !== inp) inp.value = A.designerMixtureTotal;
  const note = document.getElementById('asm-designer-mix-note');
  if (note) {
    const reach = A.designerMixture ? _asmDesignerMixReach(inputs, xAll, +A.designerMixtureTotal || 100) : { ok: true };
    note.style.display = reach.ok ? 'none' : '';
    note.textContent = reach.ok ? '' : _asmDesignerMixReachMsg(reach, +A.designerMixtureTotal || 100);
  }
}
// A prediction past what was measured (by 5% of the span): the model extrapolating, not a result to promise.
function _asmDesignerBeyond(v, ys) {
  if (!Number.isFinite(v) || !ys || !ys.length) return false;
  const lo = Math.min(...ys), hi = Math.max(...ys), tol = Math.max((hi - lo) * 0.05, Math.abs(hi) * 1e-6, 1e-9);   // never 0: identical readings and float noise
  return v > hi + tol || v < lo - tol;
}
// Factors for the generator from the Designer. Runs that all total the same stay that way: water, or else the largest
// ingredient, balances each one.
function _asmDesignerSeedGenFactors(factors) {
  const A = _asmAnalyze, cache = A._designerCache;
  _asmDoeGen.importAmt = null;
  _asmDoeGen.factors = factors;
  _asmDoeGen.baseFormulaId = ''; _asmDoeGen.baseBalanceId = '';
  const closed = A._designerRunTotal != null && cache && factors.length === cache.inputs.length;
  _asmDoeGen.mixtureMode = !!closed;
  _asmDoeGen.balanceFactorId = closed ? _asmDoePickBalance(factors.map(f => ({ id: f.id, a: f.high }))).id : '';
  // The D-optimal model follows mixture mode, as ticking it does (_asmDoeGenSetMixture).
  const m = _asmDoeGen.doptModel || '';
  if (closed && !/^scheffe/.test(m)) _asmDoeGen.doptModel = m === 'linear' ? 'scheffe-linear' : 'scheffe-quadratic';
  else if (!closed && /^scheffe/.test(m)) _asmDoeGen.doptModel = m === 'scheffe-linear' ? 'linear' : 'quadratic-int';
}
function _asmDesignerToggleMixture(on) {
  const A = _asmAnalyze;
  A.designerMixture = !!on;
  A.designerMixtureTouched = true; A.designerMixtureAuto = false;
  if (on && A._designerCache) {
    const inputs = A._designerCache.inputs;
    const total = Math.max(0, +A.designerMixtureTotal || 100);
    // Rescale current slider values to sum to total. If all are 0,
    // distribute equally.
    const curSum = inputs.reduce((s, c) => s + (A.designerSliders[c.key] || 0), 0);
    if (_asmDesignerRebalanceSliders(inputs, total, -1)) { /* in range */ }
    else if (!_asmDesignerMixReach(inputs, A._designerCache.xAll, total).ok) { /* can't reach it: the sidebar says so */ }
    else if (curSum > 1e-9) {
      const ratio = total / curSum;
      inputs.forEach(c => { A.designerSliders[c.key] = (A.designerSliders[c.key] || 0) * ratio; });
    } else if (inputs.length) {
      const each = total / inputs.length;
      inputs.forEach(c => { A.designerSliders[c.key] = each; });
    }
  }
  _asmRenderDesigner();
}
function _asmDesignerSetMixtureTotal(val) {
  const A = _asmAnalyze;
  A.designerMixtureTotal = Math.max(0, parseFloat(val) || 0);
  // If mixture mode is on, rescale current sliders to the new total
  if (A.designerMixture && A._designerCache) {
    const inputs = A._designerCache.inputs;
    const curSum = inputs.reduce((s, c) => s + (A.designerSliders[c.key] || 0), 0);
    if (curSum > 1e-9) {
      const ratio = A.designerMixtureTotal / curSum;
      inputs.forEach(c => { A.designerSliders[c.key] = (A.designerSliders[c.key] || 0) * ratio; });
    }
    _asmDesignerUpdatePredictions();
  }
}

// Build the per-output models and run a grid/random search. Returns
// the sorted candidate list, the active-target indices, and the
// cached models + outputs so callers can reuse them.
function _asmDesignerRunSearch(opts) {
  opts = opts || {};
  // A fresh search supersedes whatever the note was warning about. (A quiet
  // run, the Free teaser, is not the user's search and leaves that alone.)
  if (_asmAnalyze && !opts.quiet) _asmAnalyze._designerSearchStale = null;

  const A = _asmAnalyze;
  const cache = A._designerCache;
  if (!cache) return null;
  const { inputs, outputs, models, xAll, yLists } = cache;
  // Active-target check
  const activeK = [];
  for (let k = 0; k < outputs.length; k++) {
    const t = A.designerTargets[outputs[k].key];
    if (t && t.mode && t.mode !== 'off') activeK.push(k);
  }
  // Targets are required for the inverse-design score modes (rmse,
  // desirability) but OPTIONAL for active-learning — when no target is
  // set, AL falls back to pure uncertainty sampling across all picked
  // outputs.
  const scoreType = opts.scoreType || A.designerScoreType || 'rmse';
  if (scoreType !== 'al' && !activeK.length) {
    if (!opts.quiet) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.message.toast.8d8df6256b", { defaultValue: "Set at least one target (in the Predicted-outputs table) before searching." }) : ('Set at least one target (in the Predicted-outputs table) before searching.')));
    return null;
  }
  if (!models.every(Boolean)) {
    // Name the outputs that can't be fitted (dogfood, 12 Dec: Contrast ratio had a few readings and no target, and the
    // toast said to try fewer inputs or a simpler model, which didn't help).
    const bad = outputs.filter((c, k) => !models[k]).map(c => c.label || c.key);
    if (!opts.quiet) toast(bad.length ? flMsg('ui.asd.not_enough_readings', { names: bad.join(', '), it: bad.length === 1 ? flMsg('ui.asd.untick_it', null, "it") : flMsg('ui.asd.untick_them', null, "them") }, "{{names}}: not enough readings to fit. Untick {{it}} under Outputs, or try a simpler model.") : flMsg('ui.asd.not_enough_data_models', null, "Not enough data to fit all models. Try fewer inputs or a simpler model."));
    return null;
  }
  // Compute input bounds (over the full input space) + output ranges
  const inputStats = inputs.map((c, i) => {
    const col = (xAll || []).map(row => row[i]);
    // A pinned input doesn't move: its range is the value the person set.
    if (_asmDesignerPinned(c.key)) { const v = +A.designerSliders[c.key] || 0; return { min: v, max: v }; }
    return { min: Math.min(...col), max: Math.max(...col) };
  });
  const outRanges = outputs.map((c, k) => {
    const ys = yLists[k];
    return Math.max(1e-9, Math.max(...ys) - Math.min(...ys));
  });
  const targets = {};
  outputs.forEach(c => { targets[c.key] = A.designerTargets[c.key] || { mode: 'off' }; });
  // Mixture mask: in mixture mode every selected Input participates.
  // (Future enhancement: per-input mixture toggle.)
  const mixtureTotal = +A.designerMixtureTotal || 100;
  const reach = A.designerMixture ? _asmDesignerMixReach(inputs, xAll, mixtureTotal) : { ok: true };
  if (!reach.ok && !opts.quiet && typeof toast === 'function') toast(`${_asmDesignerMixReachMsg(reach, mixtureTotal)} ${flMsg('ui.asd.searching_tested_ranges', null, "Searching their tested ranges.")}`);
  // In a mixture the balance is shared by the inputs that can still move, so a held one stays out of it.
  const mixtureMask = (A.designerMixture && reach.ok) ? inputs.map(c => !_asmDesignerPinned(c.key)) : null;
  // What the movable rows must add up to: the total, less whatever the held ones take.
  const _pinSum = inputs.reduce((s, c) => s + (_asmDesignerPinned(c.key) ? (+A.designerSliders[c.key] || 0) : 0), 0);
  const candidates = _statGridSearch({
    inputs, outputs, models, inputStats, targets, outRanges, yLists,
    count: opts.count || A.designerSearchCount || 5000,
    mixtureMask, mixtureTotal: Math.max(1e-9, mixtureTotal - _pinSum),
    seedPoints: scoreType === 'al' ? null : cache.xAll,   // "run next" never offers a run already made
    scoreType,
    kappa: (A.designerKappa != null && Number.isFinite(A.designerKappa)) ? A.designerKappa : 1.5,
  });
  // Keep pure-uncertainty picks inside the reachable region.
  // With NO target, active learning ranks by predictive σ alone. For an OLS
  // polynomial that is degenerate: leverage-based σ grows without bound toward
  // the extreme corners of the sampling box, so "max σ" is ALWAYS the farthest
  // corner — an extrapolation where the model predicts physically absurd values
  // (negative gloss, 100k viscosity). Ranking σ there suggests runs no one could
  // make. So drop far-extrapolation candidates (novelty ≥ 2× the training grain)
  // and rank σ among the recipes your data can actually reach. Only for the
  // no-target case — with a target the EI exploit term already pulls picks back
  // toward observed, realistic responses. Tiered fallback + a floor so sparse
  // data never yields an empty list.
  let outCands = candidates;
  if (scoreType === 'al' && !activeK.length && Array.isArray(cache.xAll) && cache.xAll.length > 2
      && typeof _asmDesignerNovelty === 'function') {
    const nov = _asmDesignerNovelty(candidates, cache.xAll);
    if (nov) {
      const within = (cap) => candidates.filter((c, i) => nov[i] && Number.isFinite(nov[i].ratio) && nov[i].ratio < cap);
      let realistic = within(2);
      if (realistic.length < 8) realistic = within(3);
      if (realistic.length >= 8) { outCands = realistic; A._designerUncClamped = true; }
      else A._designerUncClamped = false;
    }
  } else if (scoreType === 'al') {
    A._designerUncClamped = false;
  }
  return { candidates: outCands, activeK, inputs, outputs, models, scoreType };
}

// A pinned input is one the person fixed: Find optimal holds it and moves the others. Typing 8% solvent and
// 5% surfactant and pressing it gave back 7.93 and 2.07, with no way to say "these two stay" (dogfood 25 Dec).
function _asmDesignerPinned(key) {
  return !!((_asmAnalyze && _asmAnalyze.designerPins) || {})[key];
}
function _asmDesignerTogglePin(key) {
  const A = _asmAnalyze;
  A.designerPins = A.designerPins || {};
  if (A.designerPins[key]) delete A.designerPins[key]; else A.designerPins[key] = true;
  // A held value changes what a search would answer, so the last recipe no longer stands.
  A._designerBestRecipe = null;
  A._designerSearchStale = (A.designerCandidates || []).length ? 'A held value changed. Search again.' : A._designerSearchStale;
  _asmRenderDesigner();
}

// "Find optimal" → run search, dock sliders to best candidate.
function _asmDesignerFindOptimal() {
  const res = _asmDesignerRunSearch();
  if (!res) return;
  const A = _asmAnalyze;
  const best = res.candidates[0];
  if (!best) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.message.toast.be78472925", { defaultValue: "No feasible candidates found." }) : ('No feasible candidates found.'))); return; }
  res.inputs.forEach((c, i) => { A.designerSliders[c.key] = best.xs[i]; });
  // Flag the recipe "fresh" so the card shows; it clears the moment the
  // user drags a slider or edits a target (see _asmDesignerSliderInput).
  A._designerBestRecipe = {
    fresh: true,
    score: best.score,
    desir: best.desir,
    scoreType: res.scoreType,
  };
  A._designerSearchMode = res.scoreType;
  A.designerCandidates = res.candidates.slice(0, 50);
  A.designerShowCandidates = true;
  _asmRenderDesigner();
  // Surface the result: scroll to the Recommended-recipe card and pulse it (the
  // card can render off-screen when the sidebar controls are scrolled down).
  _asmDesignerFlashRecipe();
}

function _asmDesignerDismissRecipe() {
  _asmAnalyze._designerBestRecipe = null;
  _asmRenderDesigner();
}

// ---- Output bridges: turn the current input recipe into real work ----
// Designer inputs are wt-% values (pct mode), so composition rows use '%'.
// Novelty of each candidate = how far it sits from your EXISTING formulas,
// measured in FULL input space (every model input, z-scored so a 14% filler and
// a 0.9% dispersant count comparably) — deliberately NOT a lossy 2-D/ternary
// projection, which can put a candidate visually "in the gap" when it isn't.
// Reported as a ratio to how spread out your own formulas already are (the median
// nearest-neighbour gap in the training set), so it's comparable across projects:
//   ~0   → almost a duplicate of a formula you already have
//   ~1×  → as novel as the typical gap between your existing formulas
//   ≥2×  → extrapolation beyond your data — the models are less reliable there
// `X` is the training design matrix (xAll); each candidate carries the same
// column order in `.xs`. Returns one {dist, ratio, tag} per candidate, or null
// when there isn't enough data (or variation) to measure a distance.
function _asmDesignerNovelty(list, X) {
  if (!Array.isArray(list) || !list.length || !Array.isArray(X) || X.length < 2) return null;
  const K = X[0].length;
  const mean = new Array(K).fill(0);
  for (const r of X) for (let k = 0; k < K; k++) mean[k] += r[k] / X.length;
  const std = new Array(K).fill(0);
  for (const r of X) for (let k = 0; k < K; k++) std[k] += (r[k] - mean[k]) ** 2;
  for (let k = 0; k < K; k++) std[k] = Math.sqrt(std[k] / Math.max(1, X.length - 1));
  const dims = [];
  for (let k = 0; k < K; k++) if (std[k] > 1e-9) dims.push(k);   // drop constant dims (no info)
  if (!dims.length) return null;
  const zdist = (a, b) => { let s = 0; for (const k of dims) { const d = (a[k] - b[k]) / std[k]; s += d * d; } return Math.sqrt(s); };
  const nnTo = (v, skip) => { let dm = Infinity; for (let j = 0; j < X.length; j++) { if (j === skip) continue; const d = zdist(v, X[j]); if (d < dm) dm = d; } return dm; };
  // Reference grain: the median nearest-neighbour distance AMONG training formulas.
  const refs = X.map((r, i) => nnTo(r, i)).filter(Number.isFinite).sort((a, b) => a - b);
  const dRef = refs.length ? refs[Math.floor(refs.length / 2)] : 0;
  return list.map(cand => {
    const dist = Array.isArray(cand.xs) ? nnTo(cand.xs, -1) : Infinity;
    const ratio = dRef > 1e-9 ? dist / dRef : (dist > 1e-9 ? Infinity : 0);
    const tag = !Number.isFinite(ratio) ? 'far' : ratio < 0.75 ? 'near' : ratio < 2 ? 'novel' : 'far';
    return { dist, ratio, tag };
  });
}

// Only direct ingredient inputs (ing:*) map to rows; computed columns
// (comp:*) can't be written and are reported as skipped.
function _asmDesignerCompositionFromXs(xs) {
  const cache = _asmAnalyze._designerCache;
  if (!cache) return { rows: [], skipped: 0 };
  const rows = []; let skipped = 0;
  cache.inputs.forEach((c, i) => {
    if (c.key.indexOf('ing:') === 0) {
      rows.push({ ingredientId: c.key.slice(4), amount: (+(xs[i] || 0)).toFixed(3), unit: '%', role: '', devReason: '', devNote: '' });
    } else { skipped++; }
  });
  // As the single recipe gets: the q.s. ingredient outside the inputs, and what every run holds at one amount.
  const A = _asmAnalyze, row = (key, amt) => ({ ingredientId: key.slice(4), amount: (+amt).toFixed(3), unit: '%', role: '', devReason: '', devNote: '' });
  if (rows.length === cache.inputs.length) {
    const bal = A._designerBalance;
    if (bal) { const { q, along } = _asmDesignerQs(bal, cache.inputs.reduce((s, c, i) => s + (+xs[i] || 0), 0)); if (q > 0) rows.push(row(bal.key, q), ...along.map(x => row(x.key, x.amount))); }
    (A._designerHeld || []).forEach(h => rows.push(row(h.key, h.amount)));
    if (typeof _asmDesignerAsideRows === 'function') _asmDesignerAsideRows(typeof _asmDesignerTemplateFormula === 'function' ? _asmDesignerTemplateFormula(cache) : null).forEach(r => rows.push(r));
  }
  return { rows, skipped };
}
// The parts the runs' recipe counts outside the mix (1 wick, marked "Not mixed in"): no composition column, so the
// model never sees them, but a recipe from the Designer is not the candle without them (3 Dec).
function _asmDesignerAsideRows(tpl) {
  if (!tpl || !Array.isArray(tpl.composition) || typeof flIsPieceUnit !== 'function') return [];
  return tpl.composition.filter(c => c && c.ingredientId && !c.formulationId && flIsPieceUnit(c.unit)
      && ((db.ingredients || []).find(i => i.id === c.ingredientId) || {}).notMixedIn)
    .map(c => ({ ingredientId: c.ingredientId, amount: c.amount, unit: c.unit, role: c.role || '', devReason: '', devNote: '' }));
}

// Shared project picker for the Designer's Create-formula modals. Lists
// existing projects plus a "+ Create new project…" option that reveals an
// inline name field — so a user can file the new formula(s) into a fresh
// project without leaving the Designer. `idPrefix` namespaces the element ids.
function _asmDesignerProjectFieldHtml(idPrefix) {
  const projects = (typeof db !== 'undefined' && Array.isArray(db.projects))
    ? db.projects.filter(p => !p.deletedAt).sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    : [];
  // Default to the project the analyzed formulas came from, when they share one
  // (a DOE campaign lives in a project; its optimum + confirmation runs belong
  // there too). Falls back to "No project" when the rows span several / none.
  const defId = (typeof _asmScopeProjectId === 'function') ? _asmScopeProjectId() : null;
  const hasDef = defId && projects.some(p => p.id === defId);
  const opts = projects.map(p => `<option value="${esc(p.id)}"${(hasDef && p.id === defId) ? ' selected' : ''}>${esc(flProjOptionLabel(p))}</option>`).join('');
  return `
    <label style="font-size:12px;font-weight:600;display:block;margin-bottom:4px">${flMsg('ui.proj.new_label', null, "Project")} <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.tt.optional', null, "(optional)")}</span></label>
    <select id="${idPrefix}-project" onchange="var w=document.getElementById('${idPrefix}-newproj-wrap');var n=document.getElementById('${idPrefix}-newproj-name');if(this.value==='__new__'){w.style.display='block';if(n)n.focus();}else{w.style.display='none';}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:13px">
      <option value=""${hasDef ? '' : ' selected'}>${flMsg('ui.fm.no_project', null, "— No project —")}</option>
      ${opts}
      <option value="__new__">${flMsg('ui.asd.create_new_project', null, "+ Create new project…")}</option>
    </select>
    ${hasDef ? `<div style="font-size:10.5px;color:var(--text-muted);margin-top:4px">${flMsg('ui.asd.project_prefilled', null, "Prefilled from the formulas you analyzed; change it if needed.")}</div>` : ''}
    <div id="${idPrefix}-newproj-wrap" style="display:none;margin-top:6px">
      <input id="${idPrefix}-newproj-name" type="text" placeholder="${flMsg('ui.asd.new_project_name', null, "New project name")}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
    </div>`;
}

// Resolve the chosen project id from a _asmDesignerProjectFieldHtml picker.
// If "+ Create new project…" is selected with a non-blank name, creates the
// project and returns its id; blank name or no selection → '' (no project).
function _asmDesignerResolveProjectId(idPrefix) {
  const sel = document.getElementById(idPrefix + '-project');
  if (!sel) return '';
  if (sel.value === '__new__') {
    const nm = (document.getElementById(idPrefix + '-newproj-name')?.value || '').trim();
    if (!nm || typeof createProject !== 'function') return '';
    const p = createProject({ name: nm });
    return p ? p.id : '';
  }
  return sel.value || '';
}

function _asmDesignerCreateAllCandidates() {
  const A = _asmAnalyze;
  const list = A._designerVisibleCandidates || [];
  if (!list.length || typeof createFormulation !== 'function') return;
  if (typeof showModal !== 'function') {
    const tpl = _asmDesignerTemplateFormula(_asmAnalyze._designerCache);
    list.forEach((c, i) => { const { rows } = _asmDesignerCompositionFromXs(c.xs); if (rows.length) createFormulation({ name: `DOE Opt ${i + 1}`, composition: _asmDoeFillRoles(rows, tpl), type: 'DOE', status: 'Draft', versionNote: flMsg('ui.asd.created_from_candidates', null, "Created from DOE Designer top candidates"), ..._asmDoeIdentity(tpl) }); });
    return;
  }
  const cache = A._designerCache;
  const fmt = v => Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(2)) : '—';
  const isDesir = A.designerScoreType === 'desirability';
  const scoreLabel = isDesir ? flMsg('ui.asd.score_abbr', null, "Desir.") : flMsg('ui.asd.score_label', null, "Score");
  const inputHeaders = cache ? cache.inputs.map(c => `<th style="padding:3px 6px;color:var(--dk-muted, #64748b);font-weight:500;white-space:nowrap">${esc(c.label)}</th>`).join('') : '';
  const candRows = list.map((c, i) => {
    const scoreVal = (isDesir && c.desir != null) ? c.desir.toFixed(3) : c.score.toFixed(3);
    const inputCells = cache ? cache.inputs.map((_, j) => `<td style="padding:3px 6px;text-align:right;white-space:nowrap">${fmt(c.xs[j])}</td>`).join('') : '';
    return `<tr>
      <td style="padding:3px 6px"><input type="checkbox" data-idx="${i}" checked /></td>
      <td style="padding:3px 6px;color:var(--dk-muted, #64748b)">#${i + 1}</td>
      ${inputCells}
      <td style="padding:3px 6px;text-align:right;color:var(--dk-muted, #64748b)">${scoreVal}</td>
    </tr>`;
  }).join('');
  const body = `
    <div style="margin-bottom:12px">${_asmDesignerProjectFieldHtml('asm-alldraft')}</div>
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
      <span style="font-size:12px;font-weight:600">${flMsg('ui.asd.select_candidates_create', null, "Select candidates to create")}</span>
      <label style="font-size:11.5px;color:var(--text-muted);cursor:pointer;display:flex;align-items:center;gap:4px">
        <input type="checkbox" id="asm-alldraft-selectall" checked onchange="document.querySelectorAll('#asm-alldraft-list [data-idx]').forEach(cb=>cb.checked=this.checked)" />
        ${flMsg('ui.asd.select_all', null, "All")}
      </label>
    </div>
    <div style="border:1px solid var(--border);border-radius:6px;max-height:260px;overflow-y:auto;overflow-x:auto">
      <table id="asm-alldraft-list" class="fl-band" style="width:100%;border-collapse:collapse;font-size:12px">
        <thead style="position:sticky;top:0;background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
          <tr><th style="padding:3px 6px;width:28px"></th><th style="padding:3px 6px;color:var(--dk-muted, #64748b);text-align:left">#</th>${inputHeaders}<th style="padding:3px 6px;color:var(--dk-muted, #64748b)">${scoreLabel}</th></tr>
        </thead>
        <tbody>${candRows}</tbody>
      </table>
    </div>`;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.dialog.modal.6af5f541a9", { defaultValue: "Create draft formulas" }) : ('Create draft formulas')), body, () => {
    const selected = [...document.querySelectorAll('#asm-alldraft-list [data-idx]:checked')].map(cb => parseInt(cb.dataset.idx));
    if (!selected.length) { flRefuse(flMsg('ui.asd.no_candidates_selected', null, "No candidates selected.")); return false; }
    const projectId = _asmDesignerResolveProjectId('asm-alldraft');
    const _tpl = _asmDesignerTemplateFormula(_asmAnalyze._designerCache);
    let created = 0;
    selected.forEach(idx => {
      const c = list[idx];
      const { rows } = _asmDesignerCompositionFromXs(c.xs);
      if (!rows.length) return;
      const data = { name: `DOE Opt ${idx + 1}`, composition: _asmDoeFillRoles(rows, _tpl), type: 'DOE', status: 'Draft', versionNote: flMsg('ui.asd.created_from_candidates', null, "Created from DOE Designer top candidates"), ..._asmDoeIdentity(_tpl) };
      if (projectId) data.projectId = projectId;
      createFormulation(data);
      created++;
    });
    if (!created) return;
    const plural = created === 1 ? '' : 's';
    // If the drafts were filed into a project, jump there so the user sees them
    // grouped; back returns to the Designer (renderDoeMatrix reopens via the
    // _reopenOnReturn flag). With no project there's no single destination, so
    // stay in the Designer and just confirm via toast.
    if (projectId && typeof navigate === 'function') {
      toast(created === 1 ? flMsg('ui.asd.created_one_in_project', null, "Created 1 draft formula in this project.") : flMsg('ui.asd.created_n_in_project', { n: created }, "Created {{n}} draft formulas in this project."));
      _asmAnalyze._reopenOnReturn = true;
      if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze();
      navigate('project-detail', projectId);
    } else {
      toast(created === 1 ? flMsg('ui.asd.created_one_find', null, "Created 1 draft formula — find them in Formulas.") : flMsg('ui.asd.created_n_find', { n: created }, "Created {{n}} draft formulas — find them in Formulas."));
    }
  });
}

function _asmDesignerCurrentComposition() {
  const A = _asmAnalyze;
  const cache = A._designerCache;
  if (!cache) return { rows: [], skipped: 0 };
  const rows = []; let skipped = 0;
  cache.inputs.forEach(c => {
    if (c.key.indexOf('ing:') === 0) {
      rows.push({ ingredientId: c.key.slice(4), amount: +(+(A.designerSliders[c.key] || 0)).toFixed(3), unit: 'wt%', role: '', devReason: '', devNote: '' });
    } else { skipped++; }
  });
  // The q.s. ingredient left out of the inputs makes up the rest, as in every run.
  const bal = A._designerBalance;
  const mk = (key, amount) => ({ ingredientId: key.slice(4), amount: +(+amount).toFixed(3), unit: 'wt%', role: '', devReason: '', devNote: '' });
  let partnerAmt = null;
  if (A._designerPartner) {
    const own = cache.inputs.filter(c => c.key.indexOf('ing:') === 0), ownSum = own.reduce((s, c) => s + (+(A.designerSliders[c.key] || 0)), 0);
    partnerAmt = _asmDesignerPartnerAmount(A, a => {
      const out = own.map(c => ({ ingredientId: c.key.slice(4), amount: +(A.designerSliders[c.key] || 0), unit: 'wt%' }));
      out.push({ ingredientId: A._designerPartner.key.slice(4), amount: a, unit: 'wt%' });
      if (bal) { const { q, along } = _asmDesignerQs(bal, ownSum + a); if (q > 0) [{ key: bal.key, amount: q }, ...along].forEach(x => out.push({ ingredientId: x.key.slice(4), amount: x.amount, unit: 'wt%' })); }
      (A._designerHeld || []).forEach(h => out.push({ ingredientId: h.key.slice(4), amount: +h.amount, unit: 'wt%' }));
      return out;
    });
    if (partnerAmt != null) { rows.push(mk(A._designerPartner.key, partnerAmt)); skipped = 0; }
  }
  if (bal && rows.length === cache.inputs.length) {
    const { q, along } = _asmDesignerQs(bal, cache.inputs.reduce((s, c) => s + (c.key.indexOf('ing:') === 0 ? +(A.designerSliders[c.key] || 0) : 0), partnerAmt || 0));
    if (q > 0) [{ key: bal.key, amount: q }, ...along].forEach(x => rows.push({ ingredientId: x.key.slice(4), amount: +x.amount.toFixed(3), unit: 'wt%', role: '', devReason: '', devNote: '' }));
  }
  const held = rows.length >= cache.inputs.length ? (A._designerHeld || []) : [];
  held.forEach(h => rows.push({ ingredientId: h.key.slice(4), amount: +(+h.amount).toFixed(3), unit: 'wt%', role: '', devReason: '', devNote: '' }));   // numbers, as the form saves them (29 Nov)
  // Each row's role and unit, and the order, as the recipe the runs came from has them (DOE drill, 29 Nov: the optimum
  // of a paint DOE saved every row with no role, "%" for "wt%", factors first).
  const tpl = typeof _asmDesignerTemplateFormula === 'function' ? _asmDesignerTemplateFormula(cache) : null;
  if (rows.length && rows.length >= cache.inputs.length && typeof _asmDesignerAsideRows === 'function') _asmDesignerAsideRows(tpl).forEach(r => rows.push(r));
  if (tpl && Array.isArray(tpl.composition)) {
    const at = new Map(tpl.composition.map((c, i) => [c && c.ingredientId, { c, i }]));
    rows.forEach(r => { const t = at.get(r.ingredientId); if (t) { r.role = t.c.role || ''; if (t.c.unit && /%/.test(t.c.unit)) r.unit = t.c.unit; } });
    rows.sort((a, b) => ((at.get(a.ingredientId) || { i: 1e9 }).i) - ((at.get(b.ingredientId) || { i: 1e9 }).i));
  }
  return { rows, skipped, held: held.length, tpl, partner: partnerAmt == null ? null : { key: A._designerPartner.key, label: A._designerPartner.label, amount: partnerAmt } };
}
// The formula the analyzed runs were built from: their DOE design's base, else the run most of them are (a formula
// grain's row is a formula; a sample's or a test's leads to one). Null when the rows aren't formulas.
function _asmDesignerTemplateFormula(cache) {
  if (typeof db === 'undefined' || !db || !cache || !Array.isArray(cache.rowIds)) return null;
  const forms = db.formulations || [];
  const formOf = (id) => {
    if (!id) return null;
    const f = forms.find(x => x.id === id); if (f) return f;
    const t = (db.testResults || []).find(x => x.id === id);
    const s = (db.samples || []).find(x => x.id === (t ? t.sampleId : id));
    return s ? forms.find(x => x.id === s.formulationId) || null : null;
  };
  const runs = cache.rowIds.map(formOf).filter(Boolean);
  if (!runs.length) return null;
  const d = runs[0].doeDesignId ? (db.doeDesigns || []).find(x => x.id === runs[0].doeDesignId) : null;
  const baseId = d && d.settings && d.settings.baseFormulaId;
  return (baseId && forms.find(x => x.id === baseId)) || runs[0];
}

// "Create formula" — materialise the current recipe as a draft formulation,
// then jump to it (ready to batch & test).
function _asmDesignerTotalWarnHtml() {
  const A = _asmAnalyze, c = A._designerCache, want = A._designerRunTotal;
  if (!c || want == null) return '';
  const sum = c.inputs.reduce((s, k) => s + (+A.designerSliders[k.key] || 0), 0);
  return Math.abs(sum - want) > 0.5 ? `<strong style="color:var(--dk-red-fg, #dc2626)">${flMsg('ui.asd.total_warn', { sum: sum.toFixed(1), want }, "This recipe totals {{sum}}; every run totals {{want}}.")}</strong> ` : '';
}
function _asmDesignerRoundRows(rows) {
  const pct = (rows || []).filter(r => r && /%/.test(String(r.unit || '')) && Number.isFinite(+r.amount));
  if (!pct.length) return rows;
  const sum = pct.reduce((t, r) => t + (+r.amount), 0);
  pct.forEach(r => { const v = +r.amount; r.amount = +(v < 1 ? v.toFixed(2) : v.toFixed(1)); });
  const after = pct.reduce((t, r) => t + r.amount, 0), big = pct.reduce((a, r) => (r.amount > a.amount ? r : a), pct[0]);
  const fix = +(sum - after).toFixed(4);
  if (Math.abs(fix) > 1e-9 && big.amount + fix > 0) big.amount = +(big.amount + fix).toFixed(2);
  return rows;
}
function _asmDesignerCreateFormula() {
  const { rows, skipped, held, tpl } = _asmDesignerCurrentComposition();
  if (!rows.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.message.toast.63f807a763", { defaultValue: "No ingredient inputs to turn into a recipe — the selected inputs are computed/derived columns, which can't be written as composition rows." }) : ('No ingredient inputs to turn into a recipe — the selected inputs are computed/derived columns, which can\'t be written as composition rows.'))); return; }
  if (typeof createFormulation !== 'function') { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.message.toast.ba542d1d87", { defaultValue: "Cannot create formulas here." }) : ('Cannot create formulas here.'))); return; }
  // Amounts you can weigh (DF-1214c #8: 75.581 / 8.806 / 15.613): % rows to 0.1 (0.01 under 1), the total kept on the largest.
  _asmDesignerRoundRows(rows);
  const A = _asmAnalyze, cache = A._designerCache;
  const preds = (A._designerLastPreds || []).map(p => `${p.label} ${typeof sigDigits === 'function' ? sigDigits(p.pred) : +p.pred.toPrecision(4)}${p.mode === 'maximize' ? flMsg('ui.asd.maximized', null, " (maximized)") : p.mode === 'minimize' ? flMsg('ui.asd.minimized', null, " (minimized)") : ''}`);
  const runsN = cache && Array.isArray(cache.rowIds) ? cache.rowIds.length : 0;
  const modelName = A.designerSurrogate === 'gp' ? flMsg('ui.asd.model_gp', null, "Gaussian process") : ({ linear: flMsg('ui.asd.model_linear', null, "linear"), quadratic: flMsg('ui.asd.model_quadratic', null, "quadratic"), 'quadratic-int': flMsg('ui.asd.model_quad_int', null, "quadratic + interactions") }[A.designerModelType] || A.designerModelType || '');
  const origin = `${flMsg('ui.asd.origin_from_designer', null, "From the DOE Designer")}${modelName ? flMsg('ui.asd.origin_model', { name: modelName }, ", {{name}} model") : ''}${runsN ? flMsg('ui.asd.origin_runs', { n: runsN }, " on {{n}} runs") : ''}.${preds.length ? flMsg('ui.asd.origin_predicted', { preds: preds.join(', ') }, " Predicted: {{preds}}.") : ''}`;
  const make = (name, projectId) => {
    // A recipe to make, not a run: the base's type and family (it read "Type: DOE"), Draft like any new formula.
    const data = { name: name || flMsg('ui.asd.designer_optimum', null, "Designer optimum"), composition: _asmDoeFillRoles(rows, tpl), type: 'DOE',
      status: 'Draft', versionNote: flMsg('ui.asd.created_from_designer', null, "Created from the DOE Designer"), description: origin, ..._asmDoeIdentity(tpl) };
    // The recipe is the same product as its runs: the base's label setup (a 40 g bar, 6 per box) and fill come along,
    // as Generate gives every run (dogfood 12 Dec: the optimum's label fell back to 100 g).
    if (tpl && tpl.label && Object.keys(tpl.label).length) data.label = JSON.parse(JSON.stringify(tpl.label));
    if (tpl && tpl.pricing && tpl.pricing.fill && parseFloat(tpl.pricing.fill.value) > 0) data.pricing = { fill: { ...tpl.pricing.fill } };
    if (projectId) data.projectId = projectId;
    const f = createFormulation(data);
    _asmAnalyze._reopenOnReturn = true;
    if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze();
    if (typeof navigate === 'function') navigate('formulation-detail', { id: f.id, tab: 'composition' });
  };
  // Named after the base it improves ("Honey almond granola bar, optimum"), not a generic "Designer optimum".
  // A run as the base ("FC-A mix 001") names it by its series: "FC-A mix, optimum".
  const _isRun = tpl && (tpl.type === 'DOE' || tpl.doeDesign || tpl.doeDesignId);
  const series = _isRun && tpl.name ? String(tpl.name).replace(/[\s#_-]*\d+\s*$/, '').trim() : '';
  const defName = tpl && !_isRun && tpl.name ? `${tpl.name}, optimum` : series ? `${series}, optimum` : flMsg('ui.asd.designer_optimum', null, "Designer optimum");
  if (typeof showModal !== 'function') { make(defName); return; }
  const body = `
    <p style="font-size:13px;color:var(--text-muted);margin-bottom:10px;line-height:1.5">
      ${_asmDesignerTotalWarnHtml()}${flMsg('ui.asd.create_formula_body', { n: rows.length, ing: rows.length === 1 ? flMsg('ui.asd.ingredient_one', null, "ingredient") : flMsg('ui.asd.ingredient_many', null, "ingredients"), weigh: held ? flMsg('ui.asd.weigh_held', { n: held }, ", {{n}} at the amount every run has") : '', skip: skipped ? (skipped === 1 ? flMsg('ui.asd.skip_computed_one', { n: skipped }, " ({{n}} computed input skipped.)") : flMsg('ui.asd.skip_computed_many', { n: skipped }, " ({{n}} computed inputs skipped.)")) : '' }, "Creates a draft formula from the current recipe: {{n}} {{ing}} in wt%, rounded to weigh{{weigh}}. Its description keeps what the model predicts.{{skip}}")}
    </p>
    <label style="font-size:12px;font-weight:600;display:block;margin-bottom:4px">${flMsg('ui.fm.formula_name_ph', null, "Formula name")}</label>
    <input id="asm-newform-name" type="text" value="${esc(defName)}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" autofocus />
    <div style="margin-top:12px">${_asmDesignerProjectFieldHtml('asm-newform')}</div>`;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.dialog.modal.80ca9147a0", { defaultValue: "Create formula from recipe" }) : ('Create formula from recipe')), body, () => {
    const name = document.getElementById('asm-newform-name')?.value.trim() || defName;
    const projectId = _asmDesignerResolveProjectId('asm-newform');
    make(name, projectId);
  });
}

// "Send to Generate" — seed the DOE generator's factors to a tight window
// (±10%) around the current recipe, then open Generate: a confirmation
// design centred on the predicted optimum.
function _asmDesignerSendToGenerate() {
  const A = _asmAnalyze;
  const cache = A._designerCache;
  if (!cache) return;
  const factors = []; let skipped = 0;
  cache.inputs.forEach(c => {
    if (c.key.indexOf('ing:') === 0) {
      const v = +(A.designerSliders[c.key] || 0);
      factors.push({ id: c.key.slice(4), low: +(v * 0.9).toFixed(3), high: +(v * 1.1).toFixed(3), unit: '%' });
    } else { skipped++; }
  });
  // The partner an index input stands for goes along, so both sides can be varied or set.
  if (A._designerPartner) {
    const p = _asmDesignerCurrentComposition().partner;
    if (p && p.amount > 0) { factors.push({ id: p.key.slice(4), low: +(p.amount * 0.9).toFixed(3), high: +(p.amount * 1.1).toFixed(3), unit: '%' }); skipped = 0; }
  }
  if (!factors.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.message.toast.65b3e6a3ba", { defaultValue: "No ingredient inputs to send — the selected inputs are computed/derived columns." }) : ('No ingredient inputs to send — the selected inputs are computed/derived columns.'))); return; }
  if (typeof _asmDoeGen !== 'undefined') {
    _asmDesignerSeedGenFactors(factors);
    // Seed the generator's project to the campaign the analyzed formulas came
    // from (when unambiguous), so a confirmation DOE lands in the same project
    // as its parent — matching the Create-formula default. User can still change
    // it in the generator. Only override when we have a definite source project.
    const srcProj = (typeof _asmScopeProjectId === 'function') ? _asmScopeProjectId() : null;
    if (srcProj) _asmDoeGen.projectId = srcProj;
    // Factors just changed, so a plotted preview describes the previous spec.
    if (typeof _asmDoeInvalidatePreview === 'function') _asmDoeInvalidatePreview();
  }
  if (skipped && typeof toast === 'function') {
    toast(flMsg('ui.asd.sent_factors', { n: factors.length, ing: factors.length === 1 ? flMsg('ui.asd.ingredient_one', null, "ingredient") : flMsg('ui.asd.ingredient_many', null, "ingredients") }, "Sent {{n}} {{ing}} as factors, ±10% around the current recipe.") + ' ' + flMsg('ui.asd.skipped_cols_sent', { n: skipped, col: skipped === 1 ? flMsg('ui.asd.computed_column_one', null, "computed column") : flMsg('ui.asd.computed_column_many', null, "computed columns") }, "Skipped {{n}} {{col}} — a DOE varies what you can weigh out."));
  }
  if (typeof asmOpenDoeGenerator === 'function') {
    asmOpenDoeGenerator({
      sourceRecommendation: _asmDesignerRecoSnapshot(A, 'confirm'),
      onSuccess: () => { if (typeof asmCloseAnalyze === 'function') asmCloseAnalyze(); },
    });
  }
}

// Changing the scoring rule must RE-RUN the search, not just relabel it.
// asmAnalyzeSet only re-rendered, which left the previous ranking on screen
// under the new name — and worse, the per-row value fell back to the old score
// while the column header now read "Desir.". A value of 0.073 means "excellent"
// as an error score and "target essentially missed" as a desirability, so the
// relabel inverted the meaning of the number without changing it.
function _asmDesignerSetScoreType(v) {
  const A = _asmAnalyze;
  A.designerScoreType = v;
  // Active-learning results are ranked by acquisition, which this toggle does
  // not affect — leave them alone rather than silently swapping the panel.
  const showing = A.designerShowCandidates && (A.designerCandidates || []).length;
  if (showing && A._designerSearchMode !== 'al') {
    _asmDesignerShowTopCandidates();
    return;
  }
  _asmRenderAnalyze();
}

// "Show top candidates" → run search, populate the panel below.
function _asmDesignerSetTopN(val) {
  _asmAnalyze.designerTopN = Math.max(1, Math.min(50, parseInt(val) || 10));
}

function _asmDesignerShowTopCandidates() {
  const A = _asmAnalyze;
  const res = _asmDesignerRunSearch();
  if (!res) return;
  A._designerSearchMode = res.scoreType;
  A.designerCandidates = res.candidates.slice(0, Math.max(50, A.designerTopN || 10));
  A.designerShowCandidates = true;
  A._pendingScrollToCandidates = true;   // render folds this into its scroll-restore (race-proof)
  _asmRenderDesigner();
}

// Scroll the candidates panel into view — it renders below the fold, so a search
// that fills it should bring it to the user rather than leave them scrolling.
function _asmDesignerScrollToCandidates() {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const panel = document.querySelector('.asm-designer-candidates');
    if (panel && typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}

// Plain-language explainer for the three inverse-design actions — the
// exploit-vs-explore distinction trips up users new to active learning.
function _asmDesignerExplainMethods() {
  if (typeof showModal !== 'function') return;
  const card = (title, tag, tagColor, body) => `
    <div style="border:1px solid var(--border);border-radius:8px;padding:11px 13px;margin-bottom:10px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:5px">
        <strong style="font-size:13px;color:var(--text)">${title}</strong>
        <span style="font-size:10px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;color:${tagColor};border:1px solid ${tagColor}55;border-radius:4px;padding:1px 6px">${tag}</span>
      </div>
      <div style="font-size:12.5px;color:var(--text-muted);line-height:1.55">${body}</div>
    </div>`;
  const body = `
    <p style="font-size:13px;color:var(--text-muted);line-height:1.55;margin:0 0 12px">
      ${flMsg('ui.asd.guide_inv_intro', null, "All three search the same parameters but serve different goals. The first two options <strong>use</strong> the model to find a recipe, while the third option actively <strong>improves</strong> the model itself.")}
    </p>
    ${card(flMsg('ui.asd.card_find_optimal', null, "↦ Find optimal"), flMsg('ui.asd.card_best_recipe', null, "best recipe"), '#2563eb',
      flMsg('ui.asd.card_find_optimal_body', null, "Returns the <strong>single</strong> input combination the model predicts best meets your targets (lowest error / highest desirability), <strong>docks the sliders</strong> to it, and shows the green Recommended-recipe card. Use when you want <em>the answer</em> to act on."))}
    ${card(flMsg('ui.asd.card_top_n', null, "Show top N"), flMsg('ui.asd.card_best_recipes', null, "best recipes"), '#2563eb',
      flMsg('ui.asd.card_top_n_body', null, "Same ranking as Find optimal, as a table of the <strong>top N</strong> candidates, Pareto-optimal ones marked with 2+ targets."))}
    ${card(flMsg('ui.asd.card_suggest_al', null, "🔍 Suggest next experiments (AL)"), flMsg('ui.asd.card_most_informative', null, "most informative"), '#10b981',
      flMsg('ui.asd.card_suggest_al_body', null, "<strong>Active learning.</strong> Does <em>not</em> just pick the best-predicted recipe — it ranks runs by how much they’d <strong>improve the model</strong>. With targets: predicted improvement <strong>+ an uncertainty bonus</strong> (Upper-Confidence-Bound), surfacing runs that look good <em>and</em> that the model is unsure about. With no target: pure uncertainty — the points the model knows <strong>least</strong> about. Use when the fit is shaky or you’re still exploring."))}
    <p style="font-size:12px;color:var(--text-muted);line-height:1.5;margin:12px 0 0;padding-top:10px;border-top:1px dashed var(--border)">
      <strong>${flMsg('ui.asd.guide_same_runs_q', null, "Do they pick the same runs?")}</strong> ${flMsg('ui.asd.guide_same_runs_a', null, "Not quite. When your target is <em>easy to hit</em>, many recipes satisfy it — both draw from that same set, so their top lists look similar (AL just reorders toward the one the model is least sure about). When the target is a <em>stretch</em>, they diverge sharply: Find optimal drives to the single best-predicted extreme, while AL shifts toward uncertain, informative runs.")}
    </p>
    <p style="font-size:12px;color:var(--text-muted);line-height:1.5;margin:10px 0 0">
      <strong>${flMsg('ui.asd.guide_al_trap_title', null, "The trap AL avoids:")}</strong> ${flMsg('ui.asd.guide_al_trap_body', null, "Find optimal will confidently point at a recipe in a region with <em>no data</em>, where the model is just extrapolating. A robust workflow: run AL’s suggestions → measure them → refit → <em>then</em> Find optimal, once the model is trustworthy.")}
    </p>`;
  showModal(flMsg('ui.asd.guide_inverse', null, "Inverse design — which to use?"), body, null, true, null, flMsg('ui.common.got_it', null, "Got it"));
}

// Explainer: the two scoring methods for ranking inverse-design candidates.
function _asmDesignerExplainScore() {
  if (typeof showModal !== 'function') return;
  const body = `
    <p style="font-size:13px;color:var(--text-muted);line-height:1.55;margin:0 0 12px">
      ${flMsg('ui.asd.guide_score_intro', null, "With more than one target, the optimizer needs a single number to rank candidates by. These two ways of combining the per-target errors behave very differently.")}
    </p>
    <div style="border:1px solid var(--border);border-radius:8px;padding:11px 13px;margin-bottom:10px">
      <strong style="font-size:13px">${flMsg('ui.asd.guide_sse_title', null, "√Σerr² ")}<span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.asd.guide_sse_sub', null, "(sum of squared errors)")}</span></strong>
      <div style="font-size:12.5px;color:var(--text-muted);line-height:1.55;margin-top:5px">
        ${flMsg('ui.asd.guide_sse_body', null, "Adds up each target's normalized miss, squared. <strong>Lower is better.</strong> It's <em>compensatory</em>: a candidate that hits five of six targets but misses one can still score well if the others are excellent. Good when targets are \"nice to have\" and you'll accept trade-offs, by default.")}
      </div>
    </div>
    <div style="border:1px solid var(--border);border-radius:8px;padding:11px 13px">
      <strong style="font-size:13px">${flMsg('ui.viz.plot_desirability', null, "Desirability")} <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.asd.guide_desir_sub', null, "(Derringer-Suich geometric mean)")}</span></strong>
      <div style="font-size:12.5px;color:var(--text-muted);line-height:1.55;margin-top:5px">
        ${flMsg('ui.asd.guide_desir_body', null, "Scores each target 0–1, then takes the <strong>geometric mean</strong>. Range 0–1, <strong>higher = better.</strong> It's <em>strict</em>: because it multiplies, <strong>any one target fully missed drops the whole score to 0</strong> — no amount of over-performance elsewhere compensates. Use when <em>every</em> target is a hard requirement (a spec that must all be met at once).")}
      </div>
    </div>
    <p style="font-size:12px;color:var(--text-muted);line-height:1.5;margin:12px 0 0;padding-top:10px;border-top:1px dashed var(--border)">
      <strong>${flMsg('ui.asd.guide_rule_thumb', null, "Rule of thumb:")}</strong> ${flMsg('ui.asd.guide_rule_body', null, "start with √Σerr² to explore what's reachable; switch to Desirability when you need a recipe that satisfies all specs simultaneously.")}
    </p>`;
  showModal(flMsg('ui.asd.guide_scoring', null, "Scoring — √Σerr² vs Desirability"), body, null, true, null, flMsg('ui.common.got_it', null, "Got it"));
}

// Explainer: what the model-quality badge (R² / LOO-CV) actually means.
function _asmDesignerExplainQuality() {
  if (typeof showModal !== 'function') return;
  const body = `
    <p style="font-size:13px;color:var(--text-muted);line-height:1.55;margin:0 0 12px">
      ${flMsg('ui.asd.guide_quality_intro', null, "The badge summarizes how well the fitted model explains your data (how much to trust its predictions and the optimizer's recommendations).")}
    </p>
    <div style="border:1px solid var(--border);border-radius:8px;padding:11px 13px;margin-bottom:10px">
      <strong style="font-size:13px">R² <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.asd.guide_r2_sub', null, "(variance explained)")}</span></strong>
      <div style="font-size:12.5px;color:var(--text-muted);line-height:1.55;margin-top:5px">
        ${flMsg('ui.asd.guide_r2_body', null, "A 0-to-1 score showing how much variation the model accounts for, where 1.00 means a perfect fit on your training data. High training R² can be <em>over-optimistic</em> because a flexible model easily fits random noise.")}
      </div>
    </div>
    <div style="border:1px solid var(--border);border-radius:8px;padding:11px 13px;margin-bottom:10px">
      <strong style="font-size:13px">LOO-CV R² <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.asd.guide_loocv_sub', null, "(leave-one-out cross-validation)")}</span></strong>
      <div style="font-size:12.5px;color:var(--text-muted);line-height:1.55;margin-top:5px">
        ${flMsg('ui.asd.guide_loocv_body', null, "Refits the model with each row held out to check prediction accuracy. A lower LOO-CV R² than training R² indicates overfitting. Enable via <em>Show LOO-CV R²</em> in the sidebar (needs ≥ 5 rows). When active, the summary badge updates automatically.")}
      </div>
    </div>
    <div style="font-size:12.5px;color:var(--text-muted);line-height:1.7">
      <strong>${flMsg('ui.asd.guide_reading_label', null, "Reading the label:")}</strong>
      <span style="color:var(--dk-green-fg, #16a34a);font-weight:600">${flMsg('ui.asd.guide_quality_excellent', null, "Excellent")}</span> &gt; 0.9 ·
      <span style="color:var(--dk-green-fg, #16a34a);font-weight:600">${flMsg('ui.rpt.badge_good', null, "Good")}</span> &gt; 0.75 ·
      <span style="color:var(--dk-amber-fg, #b45309);font-weight:600">${flMsg('ui.asd.guide_quality_fair', null, "Fair")}</span> &gt; 0.5 ·
      <span style="color:var(--dk-red-fg, #dc2626);font-weight:600">${flMsg('ui.asd.guide_quality_weak', null, "Weak")}</span> ≤ 0.5.
      ${flMsg('ui.asd.guide_quality_advice', null, "Fair/Weak → collect more rows or simplify the model (fewer inputs, linear vs quadratic) before trusting Find optimal.")}
    </div>`;
  showModal(flMsg('ui.asd.guide_quality', null, "Model quality — R² &amp; cross-validation"), body, null, true, null, flMsg('ui.common.got_it', null, "Got it"));
}

// "Suggest experiments" → active-learning search: rank candidates by
// acquisition (predicted improvement toward target + uncertainty
// bonus). When no target is set, falls back to pure uncertainty
// sampling — surfaces the points where the model knows the LEAST,
// which are the most informative next experiments to run.
function _asmDesignerSuggestExperiments() {
  const res = _asmDesignerRunSearch({ scoreType: 'al' });
  if (!res) return;
  _asmAnalyze._designerSearchMode = 'al';
  _asmAnalyze.designerCandidates = res.candidates.slice(0, 50);
  _asmAnalyze.designerShowCandidates = true;
  _asmAnalyze._pendingScrollToCandidates = true;   // render folds this into its scroll-restore (race-proof)
  _asmRenderDesigner();
}

// Explore↔exploit dial: the AL κ (UCB uncertainty bonus). A plain-English word for
// the current setting, and the setter (applies on the next Suggest run).
function _asmDesignerKappaWord(k) {
  return k <= 0.5 ? flMsg('ui.asd.kappa_exploit', null, "exploit") : k <= 1.1 ? flMsg('ui.asd.kappa_lean_exploit', null, "lean exploit") : k <= 1.9 ? flMsg('ui.asd.kappa_balanced', null, "balanced") : k <= 2.5 ? flMsg('ui.asd.kappa_lean_explore', null, "lean explore") : flMsg('ui.asd.kappa_explore', null, "explore");
}
function _asmDesignerSetKappa(v) {
  const A = _asmAnalyze;
  A.designerKappa = Math.max(0, Math.min(3, parseFloat(v)));
  if (!Number.isFinite(A.designerKappa)) A.designerKappa = 1.5;
  try { if (typeof saveDB === 'function') saveDB(); } catch (_) {}
  // Live-update just the word; the value is read on the next Suggest run (re-running
  // the search on every drag tick would be wasteful and jumpy).
  const lbl = document.getElementById('asm-designer-kappa-label');
  if (lbl) lbl.textContent = _asmDesignerKappaWord(A.designerKappa);
}

function _asmDesignerHideCandidates() {
  _asmAnalyze.designerShowCandidates = false;
  document.body.classList.remove('asm-cand-fullscreen'); // never leave it stuck
  _asmRenderDesigner();
}

function _asmDesignerToggleParetoOnly(on) {
  _asmAnalyze.designerParetoOnly = !!on;
  _asmRenderDesigner();
}

// "Apply" a candidate: dock the sliders to its input values so the
// predictions reflect it, AND surface it as the Recommended recipe so the
// Create-formula / Send-to-Generate bridges are one click away.
function _asmDesignerApplyCandidate(idx) {
  const A = _asmAnalyze;
  const cache = A._designerCache;
  if (!cache) return;
  const list = A._designerVisibleCandidates || A.designerCandidates;
  const c = list[idx];
  if (!c) return;
  cache.inputs.forEach((col, i) => { A.designerSliders[col.key] = c.xs[i]; });
  A._designerBestRecipe = { fresh: true, score: c.score, desir: c.desir, scoreType: A._designerSearchMode || A.designerScoreType };
  const candScroll = document.querySelector('.asm-designer-cand-scroll');
  const savedScrollLeft = candScroll ? candScroll.scrollLeft : 0;
  _asmRenderDesigner();
  requestAnimationFrame(() => {
    const el = document.querySelector('.asm-designer-cand-scroll');
    if (el) el.scrollLeft = savedScrollLeft;
    // Apply is clicked in the candidates table (below the fold), but the recipe
    // it produces renders up in the left column — scroll to it and pulse it so
    // the user sees where Apply landed and finds the Create-formula / Send-to-
    // Generate exits.
    _asmDesignerFlashRecipe();
  });
}

// Scroll the Recommended-recipe card into view and pulse a ring around it, so a
// docking action (Apply, or Find optimal when the card is off-screen) visibly
// lands somewhere the user is looking. No-op if the card isn't rendered.
function _asmDesignerFlashRecipe() {
  requestAnimationFrame(() => {
    const card = document.getElementById('asm-designer-best-recipe');
    if (!card) return;
    if (typeof card.scrollIntoView === 'function') card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.remove('asm-designer-recipe-flash');
    void card.offsetWidth;              // force reflow so re-adding restarts the animation
    card.classList.add('asm-designer-recipe-flash');
  });
}

// Toggle the candidates panel between in-pane and full-screen. Pure body
// class (CSS promotes the live element) so re-renders + Apply/zoom keep
// working. Re-render refreshes the button label.
function _asmDesignerToggleCandFullscreen() {
  document.body.classList.toggle('asm-cand-fullscreen');
  _asmRenderDesigner();
}

// Per-table zoom for the (wide) candidates table. CSS `zoom` so the scroll
// container reflows to the scaled size. Updated in place — no full re-render.
function _asmDesignerCandZoom(dir) {
  const A = _asmAnalyze;
  let z = (A.designerCandZoom || 1) + dir * 0.1;
  z = Math.max(0.6, Math.min(2, Math.round(z * 10) / 10));
  A.designerCandZoom = z;
  const t = document.querySelector('.asm-designer-cand-table');
  if (t) t.style.zoom = z;
  const lbl = document.getElementById('asm-cand-zoom-label');
  if (lbl) lbl.textContent = Math.round(z * 100) + '%';
}


// ============================================================
// DESIGNER → AI  ("Explain this model")
// ============================================================
// Snapshot the live Designer fit into a compact, HONEST structured object the
// AI can interpret — it explains numbers the same engine computed, never
// invents them. _asmDesignerSummarize is PURE (no DOM/db) so it's unit-tested;
// _asmDesignerSnapshot gathers live state (refits, like the render) and calls it.

// PURE. ctx = { inputCols:[{label}], outputs:[{name, model, looCV}], ranges:[num],
// modelType, nRows }. Drivers ranked by effect across the observed input range
// (unit-robust); flags derived from LOO-CV vs training R² and n vs #terms.
function _asmDesignerSummarize(ctx) {
  const inputCols = ctx.inputCols || [];
  const termName = (typeof _asmExportTermName === 'function') ? _asmExportTermName : (t => t.label || '?');
  const ranges = ctx.ranges || [];
  const outputs = (ctx.outputs || []).map(o => {
    const m = o.model;
    if (!m || !Array.isArray(m.terms)) return { name: o.name, error: 'no model (singular or too few runs)' };

    // A GP has no coefficients, so "what drives this output" has to be answered
    // by ASKING the model rather than reading an equation. Two honest numbers:
    //  - effect: predict at each input's low and high (others held at mid), and
    //    report the change. That is a real model-derived statement with a
    //    direction, which is what a formulator actually wants to know.
    //  - lengthscale: how far you must move before the response changes at all.
    //    Short relative to the explored range = influential.
    // No p-values: a GP does not test coefficients, and inventing significance
    // would be the exact fabrication this whole surrogate avoids.
    if (m.isGp) {
      const stats = ctx.inputStats || [];
      const mid = stats.map(st => (st && Number.isFinite(st.min) && Number.isFinite(st.max)) ? (st.min + st.max) / 2 : 0);
      const gpDrivers = inputCols.map((c, i) => {
        const st = stats[i];
        if (!st || !Number.isFinite(st.min) || !Number.isFinite(st.max) || st.max === st.min) return null;
        const lo = mid.slice(); lo[i] = st.min;
        const hi = mid.slice(); hi[i] = st.max;
        let delta;
        try { delta = m.predict(hi) - m.predict(lo); } catch (_) { return null; }
        if (!Number.isFinite(delta)) return null;
        const ls = (m.lengthscales && Number.isFinite(m.lengthscales[i])) ? m.lengthscales[i] : null;
        return {
          term: c.label,
          effectAcrossRange: delta,
          sign: delta >= 0 ? '+' : '-',
          lengthscale: ls,
          // Wiggles across the explored range: >1 means the response turns
          // within the range, which is what a polynomial would have to model
          // explicitly and a GP picks up on its own.
          rangeOverLengthscale: (ls && ls > 0) ? (st.max - st.min) / ls : null,
          impact: Math.abs(delta),
        };
      }).filter(Boolean).sort((a, b) => b.impact - a.impact).slice(0, 4);
      const looGp = (o.looCV != null && Number.isFinite(o.looCV)) ? o.looCV
                  : (Number.isFinite(m.looR2) ? m.looR2 : null);
      return {
        name: o.name, model: 'gaussian-process',
        r2: null, looCV: looGp, n: m.n, nTerms: null,
        noiseSd: Number.isFinite(m.noiseSd) ? m.noiseSd : null,
        drivers: gpDrivers,
        note: 'Gaussian process: no coefficients or p-values exist for this model. Drivers are the predicted change across each input\'s observed range, with the others held at mid-range; lengthscale is how far the input must move before the response changes.',
        flags: {
          lowN: m.n < (typeof GP_MIN_RUNS === 'number' ? GP_MIN_RUNS : 20),
          overfit: false,
          weak: looGp != null && looGp < 0.3,
          strong: looGp != null && looGp >= 0.7,
        },
      };
    }

    const drivers = m.terms.map((t, i) => {
      if (t.kind === 'intercept') return null;
      const ri = (ranges[t.i] != null && Number.isFinite(ranges[t.i])) ? ranges[t.i] : 1;
      const rj = (t.kind === 'int' && ranges[t.j] != null && Number.isFinite(ranges[t.j])) ? ranges[t.j] : 1;
      const scale = t.kind === 'linear' ? ri : t.kind === 'sq' ? ri * ri : ri * rj;
      const coef = (m.midCoeffs || m.coeffs)[i], ps = m.midPVals || m.pVals;   // at mid-range, not at zero
      return {
        term: termName(t, inputCols),
        coef,
        sign: coef >= 0 ? '+' : '-',
        p: (ps && Number.isFinite(ps[i])) ? ps[i] : null,
        impact: Math.abs(coef) * scale,
      };
    }).filter(Boolean).sort((a, b) => b.impact - a.impact).slice(0, 4);
    const looCV = (o.looCV != null && Number.isFinite(o.looCV)) ? o.looCV : null;
    const r2 = m.r2;
    return {
      name: o.name, r2, looCV, n: m.n, nTerms: _asmDesignerEffP(m) || m.p, rmse: m.rmse, drivers,
      flags: {
        lowN: m.n < (_asmDesignerEffP(m) || m.p) + 2,
        overfit: looCV != null && (r2 - looCV) > 0.2,
        weak: looCV != null && looCV < 0.3,
        strong: looCV != null && looCV >= 0.7,
      },
    };
  });
  return { ok: true, modelType: ctx.modelType, nRows: ctx.nRows, inputs: inputCols.map(c => c.label), inputRanges: ctx.inputStats || null, outputs };
}

// Gather the live Designer fit (refits with the SAME engine as the render).
function _asmDesignerSnapshot() {
  const A = (typeof _asmAnalyze !== 'undefined') ? _asmAnalyze : null;
  if (!A) return { ok: false, reason: flMsg('ui.asd.open_designer_first', null, "Open the Designer first.") };
  const inputCols  = (_asmPctCols(A)).filter(c => (A.designerInputs  || []).includes(c.key));
  const outputCols = (_asmPctCols(A)).filter(c => (A.designerOutputs || []).includes(c.key));
  if (!inputCols.length || !outputCols.length) return { ok: false, reason: flMsg('ui.asd.pick_io_first', null, "Pick at least one input and one output in the Designer first.") };
  const rows = (typeof _asmState !== 'undefined' && _asmState.rows) || [];
  const xMatrix = [];
  const yLists = outputCols.map(() => []);
  rows.forEach(r => {
    const xs = inputCols.map(c => parseFloat(_asmPctVal(r, c)));
    const ys = outputCols.map(c => parseFloat(_asmPctVal(r, c)));
    if (xs.every(Number.isFinite) && ys.every(Number.isFinite)) {
      xMatrix.push(xs);
      ys.forEach((y, k) => yLists[k].push(y));
    }
  });
  if (xMatrix.length < 3) return { ok: false, reason: flMsg('ui.asd.not_enough_rows_model', null, "Not enough complete rows to fit a model (need ≥3).") };
  const inputStats = inputCols.map((c, i) => {
    const col = xMatrix.map(r => r[i]);
    return { min: Math.min(...col), max: Math.max(...col) };
  });
  const ranges = inputStats.map(s => s.max - s.min);
  const outputs = outputCols.map((c, k) => ({
    name: c.label,
    model: (A.designerSurrogate === 'gp' && typeof _asmGpCached === 'function'
            && typeof gpIsWorthwhile === 'function' && gpIsWorthwhile(xMatrix.length, inputCols.length))
      ? (_asmGpCached(xMatrix, yLists[k]) || _statMultiRegression(xMatrix, yLists[k], A.designerModelType))
      : _statMultiRegression(xMatrix, yLists[k], A.designerModelType),
    looCV: (A.designerSurrogate === 'gp')
      ? null   // a GP carries its own closed-form LOO on the model
      : (xMatrix.length >= 5 ? _statLOOCV(xMatrix, yLists[k], A.designerModelType) : null),
  }));
  // Honest model-type comparison: for each candidate complexity, fit + score by
  // LOO-CV (NOT training R² — that always rises with complexity). The recommender
  // is parsimony-biased: it only prefers a richer model when it actually
  // cross-validates better. Needs ≥5 rows for a LOO signal.
  let modelComparison = null, recommendedModelType = null;
  if (xMatrix.length >= 5) {
    const types = ['linear', 'quadratic-int', 'quadratic'];
    modelComparison = types.map(t => {
      const loos = outputCols.map((c, k) => _statLOOCV(xMatrix, yLists[k], t))
        .filter(v => v != null && Number.isFinite(v));
      const m0 = _statMultiRegression(xMatrix, yLists[0], t);
      const meanLoo = loos.length ? loos.reduce((a, b) => a + b, 0) / loos.length : null;
      return { type: t, meanLoo, nParams: m0 ? m0.p : null, fits: !!m0 && loos.length > 0 };
    }).filter(c => c.fits && c.meanLoo != null);
    // The GP as a REAL candidate, not a spectator. It used to be excluded from
    // this comparison entirely, so a GP user was told to switch to a polynomial
    // that cross-validated WORSE than the model already on screen (measured:
    // GP 0.883 vs the recommended linear 0.871). Only enter it where a GP is
    // actually defensible — below gpIsWorthwhile() the Designer falls back to
    // the polynomial anyway, so scoring one here would compare against a model
    // the user cannot have. It carries nParams:Infinity (sorts last = most
    // complex) and its own higher adoption bar; see GP_ADOPT_MARGIN.
    if (typeof gpIsWorthwhile === 'function' && gpIsWorthwhile(xMatrix.length, inputCols.length)
        && typeof _asmGpCached === 'function') {
      const gpLoos = outputCols.map((c, k) => {
        const g = _asmGpCached(xMatrix, yLists[k]);
        return (g && Number.isFinite(g.looR2)) ? g.looR2 : null;
      }).filter(v => v != null);
      if (gpLoos.length === outputCols.length) {
        modelComparison.push({
          type: 'gaussian-process',
          meanLoo: gpLoos.reduce((a, b) => a + b, 0) / gpLoos.length,
          nParams: Infinity,
          margin: GP_ADOPT_MARGIN,
          nonParametric: true,
          fits: true,
        });
      }
    }
    recommendedModelType = _asmRecommendModelType(modelComparison);
  }
  // Report the model actually fitted, not the one selected: below the GP's data
  // floor the fit falls back to the polynomial, and saying otherwise would have
  // the assistant explain a model that is not on screen.
  const _snapIsGp = outputs.some(o => o.model && o.model.isGp);
  const snap = _asmDesignerSummarize({ inputCols, outputs, ranges, inputStats,
    modelType: _snapIsGp ? 'gaussian-process' : A.designerModelType,
    nRows: xMatrix.length });
  snap.modelComparison = modelComparison;
  snap.recommendedModelType = recommendedModelType;
  return snap;
}

// How much better a GAUSSIAN PROCESS must cross-validate than the best
// polynomial before the engine recommends switching to it. Deliberately higher
// than the 0.03 that governs polynomial-vs-polynomial, for three reasons:
//
//   1. NON-PARAMETRIC. A GP has no term count to trade off; it is the most
//      flexible thing on the menu, so a narrow LOO edge is weak evidence that
//      it found structure rather than noise.
//   2. ITS LOO IS MILDLY OPTIMISTIC. The closed-form LOO holds hyperparameters
//      that were themselves tuned on the full data, so it is not held out in
//      the same sense as the polynomials' _statLOOCV. Comparing them at face
//      value slightly favours the GP.
//   3. INTERPRETABILITY IS A REAL COST. A polynomial hands the formulator
//      coefficients, an equation and a runnable export they can defend in a
//      review. A GP hands them lengthscales. Taking that away should require
//      more than a rounding difference.
//
// Tunable in one place on purpose — if this proves too strict or too lax in
// practice it is a single constant, not a rewrite.
const GP_ADOPT_MARGIN = 0.05;

// PURE. Parsimony-biased model-type pick from LOO-CV scores.
// comparison: [{ type, meanLoo, nParams, margin? }] (already filtered to fitting
// types). Walks simplest → most complex; adopts a richer model ONLY when it
// beats the current pick's LOO-CV by that candidate's own bar (`margin`, else
// the shared default 0.03). A candidate may set `nParams: Infinity` to declare
// itself the most complex option — that is how the non-parametric GP sorts last
// and therefore has to clear every simpler model in turn. Returns
// { type, meanLoo, leader, leaderLoo, parsimony } — parsimony=true means a
// higher-LOO model existed but the gain wasn't worth the added complexity.
function _asmRecommendModelType(comparison, margin) {
  const m = (margin == null) ? 0.03 : margin;
  const valid = (comparison || []).filter(c => c && Number.isFinite(c.meanLoo));
  if (!valid.length) return null;
  const bySimple = valid.slice().sort((a, b) => (a.nParams || 0) - (b.nParams || 0));
  let best = bySimple[0];
  for (let i = 1; i < bySimple.length; i++) {
    const bar = Number.isFinite(bySimple[i].margin) ? bySimple[i].margin : m;
    if (bySimple[i].meanLoo > best.meanLoo + bar) best = bySimple[i];
  }
  const leader = valid.slice().sort((a, b) => b.meanLoo - a.meanLoo)[0];
  return {
    type: best.type, meanLoo: best.meanLoo,
    leader: leader.type, leaderLoo: leader.meanLoo,
    parsimony: leader.type !== best.type,
    // The bar the LEADER would have had to clear — lets the text explain why a
    // better-scoring model was passed over without re-deriving the threshold.
    leaderMargin: Number.isFinite(leader.margin) ? leader.margin : m,
  };
}

// Format the snapshot as an explicit text block — the real numbers the AI must
// interpret (and only these).
function _asmDesignerSnapshotText(snap) {
  if (!snap || !snap.ok) return '';
  const f = (v, d) => (v == null || !Number.isFinite(v)) ? '—' : (+v).toFixed(d == null ? 3 : d);
  const inLine = (snap.inputRanges && snap.inputRanges.length === snap.inputs.length)
    ? snap.inputs.map((nm, i) => `${nm} (explored ${f(snap.inputRanges[i].min, 2)}–${f(snap.inputRanges[i].max, 2)})`).join(', ')
    : snap.inputs.join(', ');
  const lines = [
    `Model type: ${snap.modelType}; fitted on ${snap.nRows} runs.`,
    `Inputs (factors): ${inLine}.`,
  ];
  snap.outputs.forEach(o => {
    if (o.error) { lines.push(`• ${o.name}: ${o.error}.`); return; }
    const loo = o.looCV == null ? 'n/a (need ≥5 runs)' : f(o.looCV);
    const isGpOut = o.model === 'gaussian-process';
    const drv = (o.drivers || []).map(d => isGpOut
      ? `${d.term} (${d.sign}${f(Math.abs(d.effectAcrossRange), 4)} across its range${d.lengthscale != null ? `, lengthscale ${f(d.lengthscale, 3)}` : ''}${d.rangeOverLengthscale != null && d.rangeOverLengthscale > 1.5 ? `, non-monotonic — ~${f(d.rangeOverLengthscale, 1)} lengthscales wide` : ''})`
      : `${d.term} (coef ${f(d.coef, 4)}${d.p != null ? `, p ${f(d.p, 3)}` : ''})`).join('; ');
    const flags = [];
    if (o.flags.lowN)    flags.push(o.model === 'gaussian-process' ? `few runs for a GP (<${typeof GP_MIN_RUNS === 'number' ? GP_MIN_RUNS : 20}) — treat bands with caution` : 'few runs vs #terms (unstable)');
    if (o.flags.overfit) flags.push('training R² ≫ LOO-CV (overfit)');
    if (o.flags.weak)    flags.push('low LOO-CV (poor generalization)');
    if (o.flags.strong)  flags.push('strong LOO-CV');
    if (isGpOut) {
      lines.push(`• ${o.name} [Gaussian process — NO coefficients, NO p-values, no equation]: LOO-CV R²=${loo}, n=${o.n}${o.noiseSd != null ? `, inferred noise ±${f(o.noiseSd, 4)}` : ''}. Effect of each input across its observed range (others held mid-range): ${drv || '—'}.${flags.length ? ` Flags: ${flags.join(', ')}.` : ''}`);
      lines.push(`  Do NOT report coefficients, p-values or significance for ${o.name} — they do not exist for this model. Describe direction and size of effect, and say the model is non-parametric.`);
      // Lengthscales are a GP's answer to "which input matters", the way
      // coefficients are a polynomial's — the coefficient panel shows them as a
      // table. Previously they reached the assistant only as a non-monotonicity
      // aside above rangeOverLengthscale > 1.5, so on smooth data the word never
      // appeared and it had nothing to reason with.
      lines.push(`  Lengthscale = how far that input must move before the response changes. SHORT relative to the input's explored range = influential (the response turns within the range); LONG = the response is nearly flat in it. This is the GP's equivalent of "which term is big", so use lengthscales, not coefficients, when saying what drives ${o.name}.`);
      return;
    }
    lines.push(`• ${o.name}: R²=${f(o.r2)}, LOO-CV R²=${loo}, n=${o.n}, terms=${o.nTerms}, RMSE=${f(o.rmse, 4)}. Top drivers: ${drv || '—'}.${flags.length ? ` Flags: ${flags.join(', ')}.` : ''}`);
  });
  if (snap.modelComparison && snap.modelComparison.length > 1) {
    const labels = { 'linear': 'linear', 'quadratic-int': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.ui.object.9b89bde4d4", { defaultValue: "linear + interactions" }) : ('linear + interactions')), 'quadratic': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.ui.object.659dfe5f04", { defaultValue: "full quadratic" }) : ('full quadratic')), 'gaussian-process': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.ui.object.5e54e74c43", { defaultValue: "Gaussian process" }) : ('Gaussian process')) };
    const row = snap.modelComparison
      .map(c => `${labels[c.type] || c.type} (${c.nonParametric ? 'non-parametric' : `${c.nParams} terms`}): mean LOO-CV R²=${f(c.meanLoo)}`)
      .join('; ');
    // The GP is now a real candidate here (it used to be excluded, which had the
    // engine tell a GP user to switch to a polynomial that cross-validated
    // WORSE than the model on screen). It only appears when gpIsWorthwhile()
    // passes, so its absence is itself meaningful — say which case we are in
    // rather than letting the assistant assume it was considered.
    const _gpScored = snap.modelComparison.some(c => c.type === 'gaussian-process');
    lines.push(`Model-type comparison (current type is "${snap.modelType}")${_gpScored ? ', Gaussian process included' : ', POLYNOMIAL candidates only'}: ${row}.`);
    const rec = snap.recommendedModelType;
    if (rec) {
      const scope = _gpScored ? 'model' : 'POLYNOMIAL';
      lines.push(`Best ${scope} by cross-validation: ${labels[rec.type] || rec.type}` +
        (rec.parsimony
          ? ` — it is the simplest candidate within ${f(rec.leaderMargin, 2)} LOO-CV of the leader (${labels[rec.leader] || rec.leader}, ${f(rec.leaderLoo)}); the extra complexity does not pay off.`
          : ` — it has the best LOO-CV (${f(rec.meanLoo)}).`));
    }
    if (_gpScored) {
      // Two caveats the assistant must carry, because the numbers alone do not
      // show either: the GP's LOO is not held out the way the polynomials' is,
      // and a GP cannot be handed to a colleague as an equation.
      lines.push(`Caveat on that comparison: the Gaussian process's LOO-CV holds hyperparameters fitted on the FULL data, so it is mildly optimistic against the polynomials' held-out LOO — which is why the engine only switches to a GP when it wins by more than ${f(GP_ADOPT_MARGIN, 2)}. A GP also has no coefficients or equation to export, so recommending it trades interpretability for fit; say so if you relay the recommendation.`);
    } else if (snap.modelType === 'gaussian-process') {
      // Reachable only when the GP fitted but at least one output failed to
      // yield a finite closed-form LOO — the data floor is the SAME gate that
      // admits it to the comparison, so "below the floor" cannot be the reason
      // here (below the floor the Designer falls back and modelType is not
      // 'gaussian-process' at all). Do not name a cause we have not established.
      lines.push(`A Gaussian process is fitted and on screen but is NOT in that comparison — at least one output did not return a usable cross-validation score for it, so it could not be ranked against the polynomials. Do NOT tell the user to switch away from the GP on the strength of these numbers; the only honest claim here is which POLYNOMIAL cross-validates best.`);
    }
  }
  return lines.join('\n');
}

// "Ask AI" inside the Designer — explain the live model in plain English.
// Read-only: injects the REAL snapshot into the drawer and asks for interpretation
// (no confirm-card action — nothing is mutated).
function asmDesignerAskAI() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) { if (typeof proUpsell === 'function') proUpsell('ai.analysis'); return; }
  const snap = _asmDesignerSnapshot();
  if (!snap || !snap.ok) { if (typeof toast === 'function') toast(snap && snap.reason ? snap.reason : flMsg('ui.asd.build_model_first', null, "Build a model in the Designer first.")); return; }
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast(flMsg('ui.doegen.ai_key_first', null, "Set an AI key first. Open the AI assistant and click the settings icon."));
    return;
  }
  const block = _asmDesignerSnapshotText(snap);
  const prompt = `Here is the regression model I built in TTLab's DOE Designer. Explain it in plain English for a formulator:\n` +
    `• for each output, what drives it (which factors, sign + relative magnitude)\n` +
    `• whether the fit is trustworthy — compare training R² to LOO-CV R² (a big gap = overfit; few runs vs #terms = unstable)\n` +
    `• which model type to use: I included a model-type comparison scored by LOO-CV (cross-validated, NOT training R²). State the engine's recommendation and WHY (a richer model is only worth it when it cross-validates better — do not push complexity for a higher training R²). If the recommended type differs from the current one, tell me to switch.\n` +
    `• any caveats, and DIRECTIONAL next steps to improve it — e.g. simplify the model (too many terms vs runs → overfit; suggest a simpler model type), add replicate or confirmation runs, drop a weak factor, or widen a factor's explored range.\n` +
    `Do NOT invent a specific recipe or a single "best experiment" — you don't have the model's uncertainty surface. For a concrete most-informative next run, tell me to use the Designer's "Suggest next experiments" button (active learning).\n` +
    `IMPORTANT: interpret ONLY the numbers below — do not invent coefficients, p-values, or data.\n\n` +
    `MODEL SNAPSHOT:\n${block}`;
  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast(flMsg('ui.doegen.ai_unavailable', null, "AI assistant unavailable.")); return; }
    inp.value = prompt;
    if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
  }));
}

// ============================================================
// DESIGNER → AI  ("Explain these suggestions" — narrate active learning)
// ============================================================
// Turn the top suggested-experiment candidates into a compact, HONEST structure
// the AI narrates — WHY each run is informative (epistemic σ, acquisition), not
// just a recipe list. PURE so it's unit-tested; the live gather reads the same
// candidates the panel renders.
//
// ctx = { mode:'al'|'rmse'|'desirability', inputs:[{label}], outputs:[{label}],
//   candidates:[{xs, preds, sigmas, acq, score, errors, desir}],
//   inputStats:[{min,max}], outRanges:[num], targets:{label:{mode,...}}, topN }
// Returns { ok, mode, inputs, outputs, hasTargets, rows:[{ rank, acq, score,
//   inputs:[{label,val,atBound}], outputs:[{label,val,sigma,sigmaRel}] }] }.
function _asmDesignerSuggestSummarize(ctx) {
  const inputs = ctx.inputs || [], outputs = ctx.outputs || [];
  const cands = (ctx.candidates || []).slice(0, ctx.topN || 5);
  if (!inputs.length || !outputs.length || !cands.length) return { ok: false };
  const istats = ctx.inputStats || [];
  const orange = ctx.outRanges || [];
  const targets = ctx.targets || {};
  const hasTargets = outputs.some(o => { const t = targets[o.label]; return t && t.mode && t.mode !== 'off'; });
  const atBound = (v, s) => {
    if (!s || !Number.isFinite(s.min) || !Number.isFinite(s.max) || s.max <= s.min) return null;
    const frac = (v - s.min) / (s.max - s.min);
    if (frac <= 0.05) return 'low';
    if (frac >= 0.95) return 'high';
    return null;
  };
  const rows = cands.map((c, i) => ({
    rank: i + 1,
    acq: (c.acq != null && Number.isFinite(c.acq)) ? c.acq : (Number.isFinite(c.score) ? -c.score : null),
    score: Number.isFinite(c.score) ? c.score : null,
    desir: (c.desir != null && Number.isFinite(c.desir)) ? c.desir : null,
    inputs: inputs.map((col, j) => ({ label: col.label, val: c.xs ? c.xs[j] : null, atBound: atBound(c.xs ? c.xs[j] : NaN, istats[j]) })),
    outputs: outputs.map((col, k) => {
      const sd = c.sigmas ? c.sigmas[k] : NaN;
      const rng = orange[k];
      return {
        label: col.label,
        val: c.preds ? c.preds[k] : null,
        sigma: Number.isFinite(sd) ? sd : null,
        sigmaRel: (Number.isFinite(sd) && Number.isFinite(rng) && rng > 0) ? sd / rng : null,
      };
    }),
  }));
  return { ok: true, mode: ctx.mode || 'al', inputs: inputs.map(c => c.label), outputs: outputs.map(c => c.label), hasTargets, rows };
}

// Format the suggestion snapshot as the explicit numbers the AI must narrate.
function _asmDesignerSuggestSnapshotText(snap) {
  if (!snap || !snap.ok) return '';
  const f = (v, d) => (v == null || !Number.isFinite(v)) ? '—' : (+v).toFixed(d == null ? 3 : d);
  const lines = [];
  const modeLabel = snap.mode === 'al'
    ? (snap.hasTargets
        ? 'Active learning (Upper Confidence Bound): ranked by predicted improvement toward the target + κ·σ uncertainty bonus.'
        : 'Pure uncertainty sampling (no target set): ranked by the model\'s epistemic σ — the experiments it knows the least about.')
    : (snap.mode === 'desirability'
        ? 'Inverse design ranked by overall desirability (geometric mean of per-target scores).'
        : 'Inverse design ranked by total normalized error vs targets.');
  lines.push(`Search mode: ${modeLabel}`);
  lines.push(`Inputs: ${snap.inputs.join(', ')}. Outputs: ${snap.outputs.join(', ')}.`);
  snap.rows.forEach(r => {
    const ins = r.inputs.map(x => `${x.label}=${f(x.val, 3)}${x.atBound ? ` [at ${x.atBound} edge]` : ''}`).join(', ');
    const outs = r.outputs.map(y => `${y.label} ŷ=${f(y.val, 3)}${y.sigma != null ? ` ±σ${f(y.sigma, 3)}${y.sigmaRel != null ? ` (${(y.sigmaRel * 100).toFixed(0)}% of range)` : ''}` : ''}`).join('; ');
    const metric = snap.mode === 'al' ? `acquisition=${f(r.acq)}` : (r.desir != null ? `desirability=${f(r.desir)}` : `score=${f(r.score)}`);
    lines.push(`#${r.rank} (${metric}): set ${ins} → predicted ${outs}.`);
  });
  return lines.join('\n');
}

// "Explain these suggestions" — narrate the active-learning / candidate list in
// plain English. Read-only: injects the REAL candidate numbers and asks the AI
// to explain WHY they're informative (σ, acquisition), never to invent a recipe.
function asmDesignerExplainSuggestions() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) { if (typeof proUpsell === 'function') proUpsell('ai.analysis'); return; }
  const A = (typeof _asmAnalyze !== 'undefined') ? _asmAnalyze : null;
  const cache = A && A._designerCache;
  if (!A || !cache || !(A.designerCandidates || []).length) { if (typeof toast === 'function') toast(flMsg('ui.asd.run_suggest_first', null, "Run \"Suggest next experiments\" (or Find optimal) first.")); return; }
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast(flMsg('ui.doegen.ai_key_first', null, "Set an AI key first. Open the AI assistant and click the settings icon."));
    return;
  }
  const { inputs, outputs, xAll, yLists } = cache;
  const inputStats = inputs.map((c, i) => { const col = (xAll || []).map(row => row[i]); return { min: Math.min(...col), max: Math.max(...col) }; });
  const outRanges = outputs.map((c, k) => { const ys = (yLists && yLists[k]) || []; return ys.length ? Math.max(1e-9, Math.max(...ys) - Math.min(...ys)) : 1; });
  const targets = {};
  outputs.forEach(c => { targets[c.label] = (A.designerTargets && A.designerTargets[c.key]) || { mode: 'off' }; });
  const snap = _asmDesignerSuggestSummarize({
    mode: A._designerSearchMode || A.designerScoreType || 'rmse',
    inputs, outputs, candidates: A.designerCandidates, inputStats, outRanges, targets, topN: 5,
  });
  if (!snap.ok) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-designer.message.toast.06e868ea8b", { defaultValue: "No candidates to explain." }) : ('No candidates to explain.'))); return; }
  const block = _asmDesignerSuggestSnapshotText(snap);
  const prompt = `Here are the next experiments TTLab's DOE Designer suggested. Explain them in plain English for a formulator:\n` +
    `• WHY these runs are worth doing next — refer to the search mode (active-learning surfaces high-uncertainty / high-acquisition points; inverse-design hits a target). Tie it to the numbers: a large ±σ means the model is uncertain there, so running it teaches the model the most; an input sitting "at the edge" means the suggestion explores the boundary of what you've tried.\n` +
    `• which 1–2 to run first and what you'd learn from each.\n` +
    `• one caveat (e.g. predictions are extrapolations where σ is large; confirm before trusting).\n` +
    `Do NOT invent extra candidates, σ values, or predictions — interpret ONLY the numbers below.\n\n` +
    `SUGGESTIONS:\n${block}`;
  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast(flMsg('ui.doegen.ai_unavailable', null, "AI assistant unavailable.")); return; }
    inp.value = prompt;
    if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
  }));
}

// ============================================================
// AI → DESIGNER  (pre-configure on "Open in DOE Matrix")
// ============================================================
// Match an AI variable label to a Designer numeric-column key, normalized
// (exact → starts/ends → includes). PURE. Returns the column or null.
function _asmDesignerMatchCol(name, cols) {
  const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');
  const target = norm(name);
  if (!target) return null;
  let best = null, bestScore = 0;
  (cols || []).forEach(c => {
    const cl = norm(c.label);
    if (!cl) return;
    let score = 0;
    if (cl === target) score = 3;
    else if (cl.startsWith(target) || target.startsWith(cl)) score = 2;
    else if (cl.includes(target) || target.includes(cl)) score = 1;
    if (score > bestScore) { bestScore = score; best = c; }
  });
  return best;
}

// Apply an AI "open in Designer" config: map input/output labels → column keys,
// set the model type, and (for find_optimum) dock the optimum into the sliders.
// Robust to partial matches: an UNMATCHED dimension (e.g. the AI named an input
// by a chemical abbreviation like "TiO2" that doesn't match the column
// "Titanium Dioxide") is left empty and re-auto-selected by the Designer
// (varying inputs / all outputs) so the user never lands on an EMPTY model.
// Returns true if at least one input OR output matched.
function _asmDesignerApplyConfig(cfg) {
  const A = (typeof _asmAnalyze !== 'undefined') ? _asmAnalyze : null;
  if (!A || !cfg) return false;
  const cols = _asmPctCols(A);
  const rawIn = (cfg.inputs || []).map(n => _asmDesignerMatchCol(n, cols));      // may contain nulls (keep index)
  const outNames = cfg.outputs || (cfg.output ? [cfg.output] : []);
  const outCols = outNames.map(n => _asmDesignerMatchCol(n, cols)).filter(Boolean);
  const inCols = rawIn.filter(Boolean);
  if (!inCols.length && !outCols.length) return false;   // nothing matched — leave Designer as-is
  if (cfg.modelType === 'linear' || cfg.modelType === 'quadratic' || cfg.modelType === 'quadratic-int') {
    A.designerModelType = cfg.modelType;
  }
  // Honor matched dimensions; clear an unmatched one and let _asmDesignerEnsureInit
  // re-auto-select it (it only fills an EMPTY dimension, so a matched one is kept).
  let reInit = false;
  if (inCols.length) { A.designerInputs = inCols.map(c => c.key); }
  else { A.designerInputs = []; reInit = true; }
  if (outCols.length) { A.designerOutputs = outCols.map(c => c.key); }
  else { A.designerOutputs = []; reInit = true; }
  if (reInit) A._designerAutoInit = false;
  // Dock the optimum only when EVERY input matched (index alignment intact).
  if (Array.isArray(cfg.optimum) && rawIn.length && inCols.length === rawIn.length) {
    A.designerSliders = A.designerSliders || {};
    rawIn.forEach((c, i) => { if (c && Number.isFinite(cfg.optimum[i])) A.designerSliders[c.key] = cfg.optimum[i]; });
    // The AI's find_optimum hand-off: carry its targets and show ITS recipe as the
    // Recommended recipe. Re-searching here would land on another point of a
    // non-unique optimum (the drink clip: sucrose 4.66 % in chat, 7.03 % here).
    const rawOut = outNames.map(n => _asmDesignerMatchCol(n, cols));
    if (Array.isArray(cfg.targets) && cfg.recipe && rawOut.length && rawOut.every(Boolean)) {
      A.designerTargets = A.designerTargets || {};
      rawOut.forEach((c, k) => {
        const t = cfg.targets[k];
        if (t && t.mode) A.designerTargets[c.key] = { mode: t.mode, val: t.val, ...(t.val2 != null ? { val2: t.val2 } : {}) };
      });
      // The AI searched on the run total; keep the Designer on it so its render
      // doesn't rebalance the recipe it is about to show.
      if (cfg.mixtureTotal > 0) {
        A.designerMixture = true; A.designerMixtureTotal = cfg.mixtureTotal;
        if (!A.designerMixtureTouched) A.designerMixtureAuto = true;
      }
      A.designerCandidates = []; A.designerShowCandidates = false; A._designerSearchStale = null;
      A._designerBestRecipe = { fresh: true, desir: cfg.recipe.desir, score: cfg.recipe.score, scoreType: 'desirability', fromAi: true };
    }
  }
  return true;
}

// ============================================================
// EXPORTING A GAUSSIAN PROCESS
// ------------------------------------------------------------
// A GP has no equation to paste into a script: predicting from one needs the
// training data, the kernel and the fitted hyperparameters. So rather than
// refuse the export (leaving "take your model with you" true only for
// polynomials), these emit a genuinely RUNNABLE predictor — the same algebra
// TTLab uses, roughly fifteen lines of it, with the fitted numbers inlined.
//
// The alternative considered and rejected: exporting a polynomial fit alongside
// as an "approximation". That would hand someone a different model from the one
// they were looking at, under the same name.
// ============================================================
function _asmGpExportRows(models) {
  return models.map(m => (m && m.isGp && m.exportData) ? m.exportData : null);
}
function _asmGpNum(v) { return String(+v); }
function _asmGpNumList(a) {
  // Round-trip-exact, not rounded. Truncating the inlined training data to 6 dp
  // was invisible inside the data but grew to 4e-4 when extrapolating, because
  // the kernel values are tiny out there and the solve amplifies the difference.
  // An export whose purpose is to REPRODUCE the model must not lose precision in
  // formatting; JS numbers stringify round-trip by default.
  return '[' + a.map(_asmGpNum).join(', ') + ']';
}

function _asmExportGpTsv(inputs, outputs, models) {
  const lines = [];
  lines.push('# Gaussian process — fitted hyperparameters');
  lines.push('# A GP has no coefficients. Lengthscale = how far an input must move');
  lines.push('# before the response changes; short relative to the range = influential.');
  lines.push(['output', 'n', 'LOO-CV R²', 'noise SD', ...inputs.map(c => 'lengthscale: ' + c.label)].join('\t'));
  outputs.forEach((o, k) => {
    const m = models[k];
    if (!m || !m.isGp) { lines.push([o.label, '—', '—', '—'].join('\t')); return; }
    lines.push([
      o.label, m.n,
      Number.isFinite(m.looR2) ? m.looR2.toFixed(4) : '—',
      Number.isFinite(m.noiseSd) ? m.noiseSd.toPrecision(4) : '—',
      ...(m.lengthscales || []).map(v => Number.isFinite(v) ? v.toPrecision(4) : '—'),
    ].join('\t'));
  });
  lines.push('');
  lines.push('# To PREDICT from this model you need the training data too — use the');
  lines.push('# Python or R tab, which emit a complete runnable predictor.');
  return lines.join('\n');
}

function _asmExportGpPython(inputs, outputs, models) {
  const data = _asmGpExportRows(models);
  const L = [];
  L.push('# Gaussian process predictor exported from TTLab.');
  L.push('# A GP has no closed-form equation: prediction needs the training data,');
  L.push('# the kernel and the fitted hyperparameters. All are inlined below, so');
  L.push('# this file runs on its own with only NumPy.');
  L.push('#');
  L.push('# predict() returns (mean, sd). The sd GROWS away from the training data —');
  L.push('# that is the property a polynomial cannot give you.');
  L.push('#');
  L.push('# NOTE: that sd is the LATENT sd, and it will not match the band shown in');
  L.push('# the Designer. The panel plots a 95% prediction interval, which also');
  L.push('# carries the observation noise: 1.96 * sqrt(sd**2 + sig_n2 * y_sd**2).');
  L.push('# The means agree exactly; only the width differs, and it differs by a lot.');
  L.push('import numpy as np');
  L.push('');
  L.push('INPUTS = ' + JSON.stringify(inputs.map(c => c.label)));
  L.push('');
  L.push('MODELS = {');
  outputs.forEach((o, k) => {
    const d = data[k];
    if (!d) return;
    L.push('    ' + JSON.stringify(o.label) + ': {');
    L.push('        "X": np.array([' + d.X.map(r => _asmGpNumList(r)).join(',\n                      ') + ']),');
    L.push('        "y": np.array(' + _asmGpNumList(d.y) + '),');
    L.push('        "lo": np.array(' + _asmGpNumList(d.lo) + '),');
    L.push('        "span": np.array(' + _asmGpNumList(d.span) + '),');
    L.push('        "y_mean": ' + _asmGpNum(d.yMean) + ', "y_sd": ' + _asmGpNum(d.ySd) + ',');
    L.push('        "ls": np.array(' + _asmGpNumList(d.lengthscalesScaled) + '),');
    L.push('        "sig_f2": ' + _asmGpNum(d.sigF2) + ', "sig_n2": ' + _asmGpNum(d.sigN2) + ',');
    L.push('    },');
  });
  L.push('}');
  L.push('');
  L.push('def _k(A, B, ls, sig_f2):');
  L.push('    """Squared-exponential kernel with one lengthscale per input (ARD)."""');
  L.push('    d = ((A[:, None, :] - B[None, :, :]) / ls) ** 2');
  L.push('    return sig_f2 * np.exp(-0.5 * d.sum(-1))');
  L.push('');
  L.push('def predict(output, x):');
  L.push('    """x: sequence of input values in INPUTS order. Returns (mean, sd)."""');
  L.push('    m = MODELS[output]');
  L.push('    Xs = (m["X"] - m["lo"]) / m["span"]          # same scaling as the fit');
  L.push('    ys = (m["y"] - m["y_mean"]) / m["y_sd"]');
  L.push('    xs = ((np.asarray(x, float) - m["lo"]) / m["span"])[None, :]');
  L.push('    K = _k(Xs, Xs, m["ls"], m["sig_f2"]) + m["sig_n2"] * np.eye(len(Xs))');
  L.push('    Lc = np.linalg.cholesky(K)');
  L.push('    alpha = np.linalg.solve(Lc.T, np.linalg.solve(Lc, ys))');
  L.push('    ks = _k(Xs, xs, m["ls"], m["sig_f2"])[:, 0]');
  L.push('    mean = ks @ alpha');
  L.push('    v = np.linalg.solve(Lc, ks)');
  L.push('    var = max(0.0, m["sig_f2"] - v @ v)          # clamp: rounding can go negative');
  L.push('    return mean * m["y_sd"] + m["y_mean"], np.sqrt(var) * m["y_sd"]');
  L.push('');
  L.push('if __name__ == "__main__":');
  L.push('    for name, m in MODELS.items():');
  L.push('        mid = (m["lo"] + m["span"] / 2)');
  L.push('        mu, sd = predict(name, mid)');
  L.push('        print(f"{name}: mid-range prediction {mu:.6g} +/- {sd:.3g}")');
  return L.join('\n');
}

function _asmExportGpR(inputs, outputs, models) {
  const data = _asmGpExportRows(models);
  const L = [];
  L.push('# Gaussian process predictor exported from TTLab.');
  L.push('# A GP has no closed-form equation: prediction needs the training data,');
  L.push('# the kernel and the fitted hyperparameters, all inlined below. Base R only.');
  L.push('#');
  L.push('# predict_gp() returns c(mean, sd). The sd GROWS away from the training');
  L.push('# data — the property a polynomial cannot give you.');
  L.push('');
  L.push('INPUTS <- c(' + inputs.map(c => JSON.stringify(c.label)).join(', ') + ')');
  L.push('');
  L.push('MODELS <- list(');
  const blocks = [];
  outputs.forEach((o, k) => {
    const d = data[k];
    if (!d) return;
    const b = [];
    b.push('  ' + JSON.stringify(o.label) + ' = list(');
    b.push('    X = matrix(c(' + d.X.map(r => r.map(_asmGpNum).join(', ')).join(',\n                 ') + '),');
    b.push('               nrow = ' + d.X.length + ', ncol = ' + (d.X[0] ? d.X[0].length : 0) + ', byrow = TRUE),');
    b.push('    y = c(' + d.y.map(_asmGpNum).join(', ') + '),');
    b.push('    lo = c(' + d.lo.map(_asmGpNum).join(', ') + '),');
    b.push('    span = c(' + d.span.map(_asmGpNum).join(', ') + '),');
    b.push('    y_mean = ' + _asmGpNum(d.yMean) + ', y_sd = ' + _asmGpNum(d.ySd) + ',');
    b.push('    ls = c(' + d.lengthscalesScaled.map(_asmGpNum).join(', ') + '),');
    b.push('    sig_f2 = ' + _asmGpNum(d.sigF2) + ', sig_n2 = ' + _asmGpNum(d.sigN2));
    b.push('  )');
    blocks.push(b.join('\n'));
  });
  L.push(blocks.join(',\n'));
  L.push(')');
  L.push('');
  L.push('.k <- function(A, B, ls, sig_f2) {');
  L.push('  # Squared-exponential kernel, one lengthscale per input (ARD).');
  L.push('  out <- matrix(0, nrow(A), nrow(B))');
  L.push('  for (i in seq_len(nrow(A))) for (j in seq_len(nrow(B))) {');
  L.push('    d <- (A[i, ] - B[j, ]) / ls');
  L.push('    out[i, j] <- sig_f2 * exp(-0.5 * sum(d * d))');
  L.push('  }');
  L.push('  out');
  L.push('}');
  L.push('');
  L.push('predict_gp <- function(output, x) {');
  L.push('  m  <- MODELS[[output]]');
  L.push('  Xs <- sweep(sweep(m$X, 2, m$lo, "-"), 2, m$span, "/")   # same scaling as the fit');
  L.push('  ys <- (m$y - m$y_mean) / m$y_sd');
  L.push('  xs <- matrix((x - m$lo) / m$span, nrow = 1)');
  L.push('  K  <- .k(Xs, Xs, m$ls, m$sig_f2) + diag(m$sig_n2, nrow(Xs))');
  L.push('  Lc <- t(chol(K))                                        # chol() is upper');
  L.push('  alpha <- backsolve(t(Lc), forwardsolve(Lc, ys))');
  L.push('  ks <- as.vector(.k(Xs, xs, m$ls, m$sig_f2))');
  L.push('  v  <- forwardsolve(Lc, ks)');
  L.push('  var <- max(0, m$sig_f2 - sum(v * v))                     # clamp for rounding');
  L.push('  c(mean = sum(ks * alpha) * m$y_sd + m$y_mean, sd = sqrt(var) * m$y_sd)');
  L.push('}');
  L.push('');
  L.push('for (nm in names(MODELS)) {');
  L.push('  m <- MODELS[[nm]]');
  L.push('  cat(nm, ":", predict_gp(nm, m$lo + m$span / 2), "\\n")');
  L.push('}');
  return L.join('\n');
}

// ============================================================
// PREDICTION PROFILER — the model, drawn
// ------------------------------------------------------------
// One small response curve per input, sitting in that input's slider row: sweep
// the input across its observed range with every OTHER input held at its current
// slider value (a mixture: rebalanced to its total, as the slider does), and plot what the model predicts, with its uncertainty band and
// a marker at the current position.
//
// Why per-input curves rather than one chart: this is the question a formulator
// actually asks ("what happens if I raise the surfactant?"), and it is the view
// that makes Find optimal legible — the marker jumps AND the other curves
// redraw, so you see why that point won rather than only where it landed.
//
// It is also the only place the GP's advantage is visible rather than asserted:
// its band widens where there is no data, while a polynomial's stays flat.
const _ASM_PROFILE_STEPS = 36;

function _asmDesignerProfileMix(rows) {
  const A = _asmAnalyze;
  return A.designerMixture && rows && rows.length ? { total: Math.max(0, +A.designerMixtureTotal || 100), rows } : null;
}
function _asmDesignerProfileSvg(model, inputs, inputStats, sliderVals, i, opts) {
  if (!model || !inputs[i]) return '';
  const o = opts || {};
  const w = o.w || 150, h = o.h || 32;
  const s = inputStats[i];
  if (!s || !Number.isFinite(s.min) || !Number.isFinite(s.max) || s.max === s.min) return '';

  const xs = [], mu = [], lo = [], hi = [];
  // Mixture inputs: the others move as they do under the slider, so the recipe keeps its total.
  const at = (x) => { if (o.mix) return _asmDesignerMixMove(sliderVals, i, x, o.mix.total, o.mix.rows); const q = sliderVals.slice(); q[i] = x; return q; };
  for (let t = 0; t < _ASM_PROFILE_STEPS; t++) {
    const x = s.min + (s.max - s.min) * (t / (_ASM_PROFILE_STEPS - 1));
    const probe = at(x);
    let m, half;
    try {
      m = model.predict(probe);
      half = _asmDesignerPiHalf(model, probe);
    } catch (_) { return ''; }
    if (!Number.isFinite(m)) return '';
    xs.push(x); mu.push(m);
    lo.push(m - half); hi.push(m + half);
  }
  let yMin, yMax;
  if (o.yRange && Number.isFinite(o.yRange.min) && o.yRange.max > o.yRange.min) {
    yMin = o.yRange.min; yMax = o.yRange.max;
  } else {
    yMin = Math.min(...mu); yMax = Math.max(...mu);
    if (!(yMax > yMin)) yMax = yMin + 1;
  }
  const pad = (yMax - yMin) * 0.08;
  yMin -= pad; yMax += pad;
  const px = (x) => ((x - s.min) / (s.max - s.min)) * (w - 2) + 1;
  const py = (y) => h - 1 - ((y - yMin) / (yMax - yMin)) * (h - 2);

  const bandTop = xs.map((x, t) => `${px(x).toFixed(1)},${py(hi[t]).toFixed(1)}`).join(' ');
  const bandBot = xs.map((x, t) => `${px(x).toFixed(1)},${py(lo[t]).toFixed(1)}`).reverse().join(' ');
  const line = xs.map((x, t) => `${px(x).toFixed(1)},${py(mu[t]).toFixed(1)}`).join(' ');

  const cur = sliderVals[i];
  const curX = px(Math.max(s.min, Math.min(s.max, cur)));
  let curY = null;
  try { const v = model.predict(sliderVals); if (Number.isFinite(v)) curY = py(v); } catch (_) {}

  const cid = 'asmpf' + i + '_' + Math.round(w) + 'x' + Math.round(h);
  return `<svg class="asm-profile" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <clipPath id="${cid}"><rect x="0" y="0" width="${w}" height="${h}"/></clipPath>
      <g clip-path="url(#${cid})">
      <polygon points="${bandTop} ${bandBot}" fill="rgba(37,99,235,0.13)" />
      <polyline points="${line}" fill="none" stroke="#2563eb" stroke-width="1.4" />
      <line x1="${curX.toFixed(1)}" y1="0" x2="${curX.toFixed(1)}" y2="${h}" stroke="#0f172a" stroke-width="1" stroke-dasharray="2,2" opacity="0.5" />
      ${curY != null ? `<circle cx="${curX.toFixed(1)}" cy="${curY.toFixed(1)}" r="2.6" fill="#0f172a" />` : ''}
      </g>
    </svg>`;
}

// Profiles for every input, for ONE output (the first with a target set, else
// the first fitted). Showing every output at once would need a grid; the point
// here is a glance, not a report.
// The shared y scale: what this output actually does across the runs you have.
// Every panel and both models use it, so band widths are comparable.
function _asmDesignerProfileYRange(cache, k) {
  const ys = (cache.yLists && cache.yLists[k]) || [];
  if (!ys.length) return null;
  return { min: Math.min(...ys), max: Math.max(...ys) };
}

function _asmDesignerProfileIndex(A, outputs, models) {
  // An explicit choice wins, but only while that output is still selected and
  // actually fitted — otherwise fall back rather than plot nothing.
  if (A.designerProfileOutput) {
    const pick = outputs.findIndex((c, k) => c.key === A.designerProfileOutput && models[k]);
    if (pick >= 0) return pick;
  }
  let idx = outputs.findIndex((c, k) => {
    const t = A.designerTargets[c.key];
    return models[k] && t && t.mode && t.mode !== 'off';
  });
  if (idx < 0) idx = models.findIndex(Boolean);
  return idx;
}

// Redraw in place — called on every slider move, so it must not rebuild the DOM
// around it. The GP path costs ~36 predictions per input; measured at ~4 ms for
// three inputs, which is inside a frame.
function _asmDesignerUpdateProfiles() {
  const A = _asmAnalyze;
  const cache = A._designerCache;
  if (!cache || !A.designerShowProfiles) return;
  const { inputs, outputs, models, inputStats } = cache;
  const k = _asmDesignerProfileIndex(A, outputs, models);
  if (k < 0) return;
  const m = models[k];
  const sliderVals = inputs.map(c => A.designerSliders[c.key]);
  const yRange = _asmDesignerProfileYRange(cache, k);
  inputs.forEach((c, i) => {
    const host = document.querySelector(`[data-profile-for="${CSS.escape(c.key)}"]`);
    if (!host) return;
    const svg = _asmDesignerProfileSvg(m, inputs, inputStats, sliderVals, i, { yRange, mix: _asmDesignerProfileMix(cache.xAll) });
    // Keep the end labels: they live inside the host alongside the chart.
    const ends = host.querySelector('.asm-designer-slider-ends');
    host.innerHTML = svg + (ends ? ends.outerHTML : '');
  });
}

function _asmDesignerSetProfileOutput(key) {
  _asmAnalyze.designerProfileOutput = key || null;
  _asmRenderDesigner();
}

function _asmDesignerToggleProfiles(on) {
  _asmAnalyze.designerShowProfiles = !!on;
  _asmRenderAnalyze();
}
