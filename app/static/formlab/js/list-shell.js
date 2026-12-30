var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// LIST SHELL — reusable UI chrome for entity list views.
//
// Pure-function helpers that build the toolbar / filter row /
// print artefacts used by Ingredients (and, going forward,
// Formulas / Batches / Samples / Test Reports). State stays
// per-entity so this module is just the visual + behavioural
// scaffolding.
//
// Convention: every public helper is prefixed `ls`.
// ============================================================

const LS_GROUP_COL_SORT_OPTIONS = [
  { value: 'auto',       label: 'Follow item sort' },
  { value: 'az',         label: 'A → Z' },
  { value: 'za',         label: 'Z → A' },
  { value: 'count-desc', label: 'Most items first' },
  { value: 'count-asc',  label: 'Fewest items first' },
];

// Normalize a saved list view-mode. A legacy build stored the singular 'card';
// current code expects 'cards' (plural) — an un-migrated value matches no render
// branch and blanks the list (table region hidden, visual region empty). Migrate
// 'card' → 'cards' and clamp any unknown value to the view's default. list-shell
// loads before every view file, so this is defined before the views' top-level
// `let _xViewMode = lsNormalizeViewMode(...)` runs.
function lsNormalizeViewMode(raw, fallback, extra) {
  let v = raw;
  if (v === 'card') v = 'cards';
  return (v === 'cards' || v === 'table' || v === 'group' || (Array.isArray(extra) && extra.includes(v))) ? v : (fallback || 'table');
}

// ====================================================================
// Cross-device library VIEW PREFERENCES (Pro)
// --------------------------------------------------------------------
// Each library (Ingredients / Formulations / Samples / Batches / Test
// Reports / Projects) remembers its view mode, group-by field, group
// column-sort, and cards/groups-per-row in localStorage (per-device).
// For Pro these ride the workspace_settings blob under a per-USER
// sub-key (data.viewPrefs[uid]) so they follow the user across devices
// WITHOUT leaking between members of a shared workspace. The Pro module
// (js/pro/index.js) reads this whitelist to push/pull, and calls
// applyViewPrefsFromCloud() after a pull to re-read the in-memory vars.
// Non-Pro / local mode: these are inert (no __pro hook) — just the same
// localStorage behavior as before.
// ====================================================================
const VIEW_PREF_KEYS = [
  'formlab_req_colw',    // Projects › Requests column widths (22 Nov)
  'formlab_disc_seen',   // when I last opened Projects › Discussions (13 Nov): the quiet "new" dot counts from it
  'formlab_ing_view_mode', 'formlab_ing_group_field', 'formlab_ing_group_col_sort', 'formlab_ing_cards_per_row', 'formlab_ing_groups_per_row',
  'formlab_form_view_mode', 'formlab_form_group_field', 'formlab_form_group_col_sort', 'formlab_form_cards_per_row', 'formlab_form_groups_per_row',
  'formlab_sample_view_mode', 'formlab_sample_group_field', 'formlab_sample_group_col_sort',
  'formlab_batch_view_mode', 'formlab_batch_group_field', 'formlab_batch_group_col_sort',
  'formlab_test_view_mode', 'formlab_test_group_field', 'formlab_test_group_col_sort',
  'formlab_proj_view_mode', 'formlab_proj_group_field', 'formlab_proj_group_col_sort',
  // Theme (Preferences → Theme). Per-user like the rest, so the workspace's
  // look follows you across devices without imposing it on other members.
  // formlab_app_bg_image (the "an image is set" flag) rides along now that the
  // BYTES follow too — they go to the formlab-theme Storage bucket, and
  // flRestoreBgImage() pulls them on a device that has the flag but no local
  // copy. Before that existed, syncing the flag alone told a second device it
  // had an image it could not load.
  'formlab_sidebar_bg', 'formlab_sidebar_dock', 'formlab_sidebar_translucent',
  'formlab_sidebar_border', 'formlab_page_edges', 'formlab_app_bg',
  'formlab_app_bg_image', 'formlab_app_bg_texture', 'formlab_app_bg_show', 'formlab_glass',
  // Dashboard panel layout (order / spans / hidden) + chosen preset. Per-user
  // like the rest, so a Pro user's arranged dashboard follows them across
  // devices. Written via saveViewPref() in dashboard.js; the pull re-renders
  // the dashboard through its registered rehydrator when it's the active view.
  'formlab_dash_layout',
  // Projects list + Project page panel layouts (order / spans / hidden, and the
  // list's chart types) — the same tile grid as the Dashboard, so they follow the
  // user the same way. Written via saveViewPref() in projects.js. The list
  // repaints through the re-navigate below ('projects' is in _VIEW_PREF_VIEWS);
  // an open Project page through projects.js's rehydrator, only when its layout
  // changed.
  'formlab_projects_layout', 'formlab_proj_layout',
  // A formula's cost basis and % basis, per formula: each person's own view (Jun, 18 Oct).
  'formlab_fml_basis',
  // Needs Attention level (Critical / Important / All, 12b): a person's own
  // threshold, so it follows them; the project flag Exploration is shared data.
  'formlab_dash_att_level', 'formlab_dash_explore_dismissed',
  // Needs Attention Mine / Everyone (Team) and the rows marked Seen (per workspace inside), Jun 22 Oct.
  'formlab_dash_att_scope', 'formlab_dash_att_seen',
  // Wordmark gradient (Pro sidebar flourish) + colorblind-safe chart palette
  // (accessibility). Both are per-user personalisation like the theme above, so
  // they follow the user across devices. Re-applied after a pull by rehydrators
  // registered in data.js (syncWordmarkGradientToTier) and viz/engine.js
  // (_applyVizColorblindFromStorage). Display currency syncs separately via the
  // profiles table (onDisplayCurrency / applyDisplayCurrencyFromCloud).
  'formlab_wordmark_gradient', 'formlab_viz_colorblind',
  // Preferences → Interface: the two chrome toggles (version label, topbar
  // workflow strip). '1' = hidden, '0' = shown (a removed key also means shown).
  'formlab_hide_version', 'formlab_hide_wf',
  // Inventory-family view settings (Overview / Materials / Finished goods):
  // group-by, card-vs-table mode, and the Overview source filter. Per-user like
  // the library views, so a Pro user's inventory layout follows them across
  // devices. Written via saveViewPref() in inventory-engine.js; after a pull the
  // _invRehydrateViewPrefs() rehydrator re-reads them into _INV_ST and repaints
  // the active inventory view (these views aren't in _VIEW_PREF_VIEWS, so
  // list-shell's own re-navigate skips them — the rehydrator repaints instead).
  // Column layout for these views already syncs separately via db.colConfig.
  'formlab_inventory_group', 'formlab_inventory_mode', 'formlab_inventory_source',
  'formlab_materials_group', 'formlab_materials_mode', 'formlab_materials_source',
  'formlab_finished-goods_group', 'formlab_finished-goods_mode', 'formlab_finished-goods_source',
  'formlab_suppliers_group', 'formlab_suppliers_mode', 'formlab_suppliers_source',
  'formlab_clients_group', 'formlab_clients_mode', 'formlab_clients_source',
  'formlab_shipments_group', 'formlab_shipments_mode', 'formlab_shipments_source',
  'formlab_locations_group', 'formlab_locations_mode', 'formlab_locations_source',
  // Multi-column sort order (every list + inventory view; one blob keyed by view)
  // and the freeze-first-column toggle (global, all list tables). Per-user like the
  // rest, so a Pro user's chosen sort and pinned first column follow them across
  // devices. After a pull, sorting.js's rehydrator re-reads formlab_sort_v1 into its
  // in-memory sortState and lsApplyFreezeCol() re-applies the freeze.
  'formlab_sort_v1', 'formlab_freeze_col',
  // Columns view: each level's column width (Projects / Formulas / Batches …),
  // dragged on its right edge (tree-columns.js _pcColResizeStart, build 11b).
  // Read fresh on every render, so a pull needs no rehydrator.
  'formlab_pc_col_widths',
  // Secondary list views (Equipment, Test Methods, Test Panels, Step Presets):
  // table-vs-cards mode + cards-per-row, on par with the six primary lists above.
  // Each view re-reads its module var via a registered rehydrator after a pull.
  'formlab_equip_view_mode', 'formlab_param_view_mode',
  'formlab_tmpl_view_mode', 'formlab_tmpl_cards_per_row',
  'formlab_ptmpl_view_mode', 'formlab_ptmpl_cards_per_row',
  // Test Compare resizable-column widths (bespoke resizers, not the shared column
  // picker): the results-table column widths and the entity-picker pane width.
  // Per-user so a tuned compare layout follows the user. testing-compare.js's
  // rehydrator re-reads them into its module vars; the compare view reads those at
  // render time, so a fresh open on another device shows the synced widths. Not in
  // _VIEW_PREF_VIEWS on purpose — that view is heavy (remounts viz/AI) and a forced
  // re-nav on an unrelated settings pull isn't worth an in-place width refresh.
  'formlab_tc_col_widths', 'formlab_test_compare_picker_widths',
  // Ingredient Cost tab "show price per …" unit (cost.js getDisplayCostUnit).
  // Per-user like the display currency; read at render time, no rehydrator needed.
  'formlab_cost_display_unit',
  // Barcode-label print defaults (barcode.js openLabelPrintModal): code type,
  // label size, copies per record, and the die-cut stock. These describe how a
  // person labels their bench, not what this browser is, so they follow the user
  // to a second machine. Read fresh each time the dialog opens, so no rehydrator.
  // NOT here on purpose: the "start at label N" offset, which describes the one
  // part-used sheet physically in the printer and must never follow anyone.
  'formlab_label_style', 'formlab_label_size', 'formlab_label_copies', 'formlab_label_stock',
  // ✦ Ask AI context scope (focused / full workspace) — per-user, read at send time.
  'formlab_ai_context_mode',
  'formlab_report_color',
  'formlab_report_font',
  'formlab_report_style',
  // Chart settings: Stability's plot options + overlays, and the viz engine's
  // per-host plot type / Y axis / transpose / values / grid (one blob keyed by
  // host). Selections and plot notes stay device-local. Each module registers a
  // rehydrator that overlays these and repaints the chart if it's showing.
  'formlab_stab_chart_prefs', 'formlab_viz_prefs', 'formlab_pivot_chart_prefs', 'formlab_picker_prefs',
  // DOE Matrix → Analyze display settings (Log / Grid lines / trendline / heatmap /
  // 3D / Designer / Contour toggles, dark + colour-blind, and the Design Space
  // scope, mode, colour, axes and collapsed panels). Data choices (axis columns,
  // ranges, notes, targets) stay device-local. assembler.js's rehydrator overlays
  // them and repaints the overlay if it's open.
  'formlab_doe_analyze_prefs',
  // Readings drill-down (sparkline → table) order: newest / oldest first (samples.js).
  'formlab_readings_order',
  // Test Analytics settings (14 Nov): the mode, grains, cell value, Rankings sort / zoom, Drift basis, and the
  // Coverage Matrix's column / row order, sort, head counts and total row. Filters and picks stay device-local
  // (formlab_test_analytics_v1). test-analytics.js's rehydrator overlays them and repaints the view if it's open.
  'formlab_ta_prefs',
  // The Label tab's amber notes on or off (17 Nov): one choice per person, every formula.
  'formlab_nl_notes',
];
try { if (typeof window !== 'undefined') window.VIEW_PREF_KEYS = VIEW_PREF_KEYS; } catch (_) {}

// Write a view pref to localStorage and, ONLY when the value actually
// changed, ping the Pro sync so it debounce-pushes. Change-detection
// means render-time re-writes (which pass the current value) never emit
// a spurious push. Safe before __pro exists (guarded).
// Marker meaning "this device has a view-pref change the cloud hasn't got yet".
// It lives in localStorage on purpose: the push is debounced 600ms, so a reload
// inside that window used to lose the change AND let the next pull overwrite it
// with the stale cloud value — the setting appeared to revert on refresh. The
// marker survives that reload, so the pull knows to defer to local and re-push.
const VIEW_PREF_DIRTY_KEY = 'formlab_viewprefs_dirty';
try { if (typeof window !== 'undefined') window.VIEW_PREF_DIRTY_KEY = VIEW_PREF_DIRTY_KEY; } catch (_) {}
// When a view pref last changed here or was last pushed, in any tab. A settings read that started before then can hold
// the older value, so the pull doesn't mirror it (pullSettings, 11-06: Arrhenius jumped back to Shelf life).
const VIEW_PREF_TOUCH_KEY = 'formlab_viewprefs_touched';
try { if (typeof window !== 'undefined') window.VIEW_PREF_TOUCH_KEY = VIEW_PREF_TOUCH_KEY; } catch (_) {}
function saveViewPref(key, val) {
  let prev = null;
  try { prev = localStorage.getItem(key); } catch (_) {}
  try { localStorage.setItem(key, val); } catch (_) {}
  if (String(prev) !== String(val)) {
    try { localStorage.setItem(VIEW_PREF_TOUCH_KEY, String(Date.now())); } catch (_) {}
    // Only mark dirty (and push) when a Pro layer can actually sync. In Free mode
    // there is no cloud target — and a stray dirty flag is actively harmful: the
    // NEXT Pro account to sign in on this browser would see dirty=1 on its first
    // pull, treat this device's anonymous value as an unflushed change, and PUSH
    // it into that account's cloud — leaking one person's theme/prefs into
    // another's. localStorage still holds the value for the Free session itself.
    const pro = (typeof window !== 'undefined') ? window.__pro : null;
    if (pro && typeof pro.onViewPrefsChanged === 'function') {
      try { localStorage.setItem(VIEW_PREF_DIRTY_KEY, '1'); } catch (_) {}
      try { pro.onViewPrefsChanged(); } catch (_) {}
    }
  }
}

// View files register a fn that re-reads their module vars from
// localStorage (called after a cloud pull mirrors new values in).
if (typeof window !== 'undefined') window._viewPrefRehydrators = window._viewPrefRehydrators || [];
function registerViewPrefRehydrator(fn) {
  if (typeof window !== 'undefined' && typeof fn === 'function') window._viewPrefRehydrators.push(fn);
}

// Library views whose active render should refresh when prefs change
// from another device (matches `currentView` values).
const _VIEW_PREF_VIEWS = ['ingredients', 'formulations', 'samples', 'batches', 'testing', 'projects', 'equipment', 'parameters', 'templates', 'procedure-templates'];

// Called by the Pro module's pullSettings() after it mirrors this
// user's cloud view-prefs into localStorage. Re-reads every view's
// in-memory vars, then repaints the active library view (skipHistory,
// viewMode param stripped so the rehydrated module var drives it).
if (typeof window !== 'undefined') window.applyViewPrefsFromCloud = function () {
  const fns = window._viewPrefRehydrators || [];
  for (let i = 0; i < fns.length; i++) { try { fns[i](); } catch (_) {} }
  try {
    if (typeof navigate === 'function' && typeof currentView !== 'undefined' && _VIEW_PREF_VIEWS.indexOf(currentView) >= 0) {
      const p = Object.assign({}, (typeof _currentParams !== 'undefined' && _currentParams) || {});
      delete p.viewMode;   // let the rehydrated module var win over a stale nav param
      // Stripping viewMode makes p !== _currentParams, so the router's _sameDest is
      // false and it SKIPS its scroll capture/restore — which snapped a scrolled-down
      // list back to the top whenever a settings-pull landed (the "click render on a
      // card → jump to top" bug). Preserve scroll across this same-view repaint here.
      // If the pull actually changed viewMode, the scroll container's id changes, so
      // _restoreScroll finds nothing to restore and the new layout opens at the top —
      // which is the correct behavior for a genuine layout switch.
      const _keepScroll = (typeof _captureScroll === 'function') ? _captureScroll() : null;
      navigate(currentView, p, true);
      if (_keepScroll && typeof _restoreScroll === 'function') _restoreScroll(_keepScroll);
    }
  } catch (_) {}
};

// Debounce list-search re-renders. Each list's search box fires oninput per
// keystroke, and every filterX() rebuilds the WHOLE row/card set — expensive at
// thousands of records (a 2k-formula list was ~1s per keystroke). Coalesce a burst
// of keystrokes so the list only re-renders after the user pauses (~180ms). Keyed
// per view so different lists don't cancel each other. filterX() still reads the
// live input value at fire time, so the newest text always wins.
const _flSearchTimers = {};
function flFilterDebounced(key, fn, ms) {
  clearTimeout(_flSearchTimers[key]);
  _flSearchTimers[key] = setTimeout(() => { try { if (typeof fn === 'function') fn(); } catch (_) {} }, ms == null ? 180 : ms);
}

// Freeze-header-column preference (global, all list tables). Default ON. Controls
// only the horizontal freeze of the first column (ID/checkbox) — the header ROW
// is always sticky vertically regardless. The column picker exposes the toggle;
// _renderFrozenCols reads this on every render, and toggling re-runs it live.
function lsFreezeColOn() { return localStorage.getItem('formlab_freeze_col') !== '0'; }
function lsApplyFreezeCol() {
  if (typeof _renderFrozenCols === 'function') {
    document.querySelectorAll('.list-card [id$="-table-region"] table[id]').forEach(t => {
      try { _renderFrozenCols(t); } catch (e) { /* non-fatal */ }
    });
  }
}
function lsSetFreezeCol(on) {
  // Route through saveViewPref so a change marks the view-prefs dirty and pings
  // the Pro sync (cross-device); falls back to a plain write pre-__pro.
  if (typeof saveViewPref === 'function') saveViewPref('formlab_freeze_col', on ? '1' : '0');
  else { try { localStorage.setItem('formlab_freeze_col', on ? '1' : '0'); } catch (_) {} }
  lsApplyFreezeCol();
}
// Re-apply the freeze after a cloud pull mirrors a new formlab_freeze_col value in.
try { if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () { try { lsApplyFreezeCol(); } catch (_) {} }); } catch (_) {}

// View-mode segmented control (Table / Cards / Group). `setterFn` is the
// name of the global function that will receive the clicked mode.
function lsViewToggleHtml(currentMode, setterFn, extraModes) {
  const modes = [['table', flMsg('ui.toolbar.table', null, 'Table')], ['cards', flMsg('ui.toolbar.cards', null, 'Cards')], ['group', flMsg('ui.toolbar.group', null, 'Group')]].concat(Array.isArray(extraModes) ? extraModes : []);
  // Segmented buttons on desktop; a compact <select> dropdown on phones (the
  // .view-toggle / .view-toggle-select swap is CSS-driven). Both drive the same
  // setter, so this multi-choice control reads as a single dropdown on phones.
  return `<div class="view-toggle" role="group" aria-label="${flMsg('ui.toolbar.view_mode', null, 'View mode')}">
    ${modes.map(([m, lbl]) =>
      `<button class="view-toggle-btn${currentMode===m?' on':''}" onclick="${setterFn}('${m}')">${lbl}</button>`
    ).join('')}
  </div><select class="view-toggle-select" aria-label="${flMsg('ui.toolbar.view_mode', null, 'View mode')}" onchange="${setterFn}(this.value)">${
    modes.map(([m, lbl]) => `<option value="${m}"${currentMode===m?' selected':''}>${lbl}</option>`).join('')
  }</select>`;
}

// "by Field" dropdown for picking which field to group by. `labelPrefix`
// defaults to "by " (e.g. "by Supplier"); pass "Grouped by: " for a more
// self-explanatory label, or "" for the bare field name.
function lsGroupFieldHtml(options, currentValue, setterFn, labelPrefix) {
  const pre = labelPrefix == null ? (flMsg('ui.toolbar.group_by_prefix', null, 'by') + ' ') : labelPrefix;
  return `<select onchange="${setterFn}(this.value)" style="width:auto;padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;flex-shrink:0" title="${flMsg('ui.toolbar.group_by_title', null, 'Field to group by')}">
    ${options.map(o => `<option value="${o.value}"${o.value===currentValue?' selected':''}>${pre}${o.label}</option>`).join('')}
  </select>`;
}

// "Cols: …" dropdown for ordering group columns independently of item sort.
// `labelPrefix` defaults to "Cols: "; pass "" when the control sits under its
// own label (e.g. a "Column order" row in a menu).
function lsGroupColSortHtml(currentValue, setterFn, options, labelPrefix) {
  const opts = options || LS_GROUP_COL_SORT_OPTIONS;
  const pre = labelPrefix == null ? (flMsg('ui.toolbar.cols_prefix', null, 'Cols:') + ' ') : labelPrefix;
  return `<select onchange="${setterFn}(this.value)" style="width:auto;padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;flex-shrink:0" title="${flMsg('ui.toolbar.cols_title', null, 'How to order the group columns themselves')}">
    ${opts.map(o => `<option value="${o.value}"${o.value===currentValue?' selected':''}>${pre}${o.label}</option>`).join('')}
  </select>`;
}


// A labelled filter group: "Grade: [Food] [HPLC] …"
function lsFilterGroupHtml(label, chipsHtml) {
  if (!chipsHtml) chipsHtml = `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">${flMsg('ui.list.none', null, 'none')}</span>`;
  return `<div class="ing-filter-group"><span class="ing-filter-label">${esc(label)}</span><div class="ing-filter-chips">${chipsHtml}</div></div>`;
}


// CSS that the print window needs to render cards / groups offline.
// Kept here so every list view's PDF output looks the same.
const LS_PRINT_CSS = `
  *{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:var(--dk-text, #1e293b);padding:24px}
  h1{font-size:18px;font-weight:700;margin-bottom:4px}
  .meta{font-size:11px;color:var(--dk-muted, #64748b);margin-bottom:18px}

  .ing-card-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
  .ing-card{background:var(--dk-surface, #fff);border:1px solid var(--dk-line, #cbd5e1);border-radius:6px;overflow:hidden;page-break-inside:avoid;display:flex;flex-direction:column}
  .ing-card-thumb{background:var(--dk-subtle, #f8fafc);padding:8px;height:80px;display:flex;align-items:center;justify-content:center;border-bottom:1px solid var(--dk-line-soft, #e2e8f0)}
  .ing-card-thumb img{max-width:100%;max-height:100%;object-fit:contain}
  .ing-card-body{padding:8px 10px 10px;font-size:11.5px}

  .ing-group-board{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
  .ing-group-col{background:var(--dk-subtle, #f8fafc);border:1px solid var(--dk-line, #cbd5e1);border-radius:6px;page-break-inside:avoid}
  .ing-group-head{padding:8px 10px;border-bottom:1px solid var(--dk-line-soft, #e2e8f0);background:#334155;color:#fff;border-radius:6px 6px 0 0}
  .ing-group-list{padding:8px;display:flex;flex-direction:column;gap:6px}
  .ing-group-card{background:var(--dk-surface, #fff);border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:4px;padding:6px 8px;cursor:default}

  .badge{display:inline-block;padding:1px 6px;border-radius:9999px;font-size:10px;font-weight:500;margin-right:2px}
  .badge-blue{background:var(--dk-blue-bg2, #dbeafe);color:var(--dk-blue-fg, #1d4ed8)}
  .badge-gray{background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569)}
  .badge-purple{background:var(--dk-violet-bg2, #ede9fe);color:var(--dk-violet-fg, #6d28d9)}

  .ghs-pictogram{display:inline-flex;flex-direction:column;align-items:center}

  /* Inline icons: the print window doesn't load the app stylesheet, so these
     <img>/<svg> icons would otherwise render at their natural pixel size
     (a 512px PNG, a full-size SVG) — the "giant icons" bug in card/group PDF.
     Constrain them, and hide the interactive kebab action menu (no place in a
     printout, and its action icons were the worst offenders). */
  .card-kebab-wrap{display:none!important}
  .svg-icon{width:13px;height:13px;vertical-align:-2px;display:inline-block}
  .emoji-icon{width:13px;height:13px;vertical-align:-2px;display:inline-block;object-fit:contain}
  .emoji-icon-sm{width:11px;height:11px;vertical-align:-1px;display:inline-block;object-fit:contain}
  .emoji-icon-lg{width:16px;height:16px;vertical-align:-3px;display:inline-block;object-fit:contain}
  .emoji-icon[src$="clipboard.png"],.emoji-icon[src$="file.png"]{filter:brightness(0)}
  .sample-card-cover-mini{width:44px;height:44px;object-fit:cover;border-radius:5px;border:1px solid var(--dk-line-soft, #e2e8f0);flex-shrink:0}
  .fav-star{font-size:12px}

  @media print{body{padding:12px}@page{margin:14mm}}`;

// Opens a print window with the supplied region HTML, after stripping
// onclick handlers (they reference functions that don't exist in the
// popup) so links don't blow up if a user clicks them in print preview.
function lsPrintViewWindow({ title, regionHtml, mode, count, extraMeta }) {
  // EX1 (dogfooding 26 Nov): the cards' records (each carries data-row-id), so a restricted project's wall applies here
  // as it does to the table print.
  const recs = typeof flRecordsByIds === 'function' ? flRecordsByIds([...String(regionHtml).matchAll(/data-row-id="([^"]+)"/g)].map(m => m[1])) : [];
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a print of a list', { records: recs, format: 'print' })) return;   // what members can take out (0114); EX1
  const clean = regionHtml.replace(/\s+onclick="[^"]*"/g, '');
  const meta = `${count} item${count===1?'':'s'} · ${mode.charAt(0).toUpperCase()+mode.slice(1)} view${extraMeta?' · '+extraMeta:''} · ${new Date().toLocaleString()}`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>${LS_PRINT_CSS}</style></head>
    <body>
      <h1>${esc(title)}</h1>
      <div class="meta">${esc(meta)}</div>
      ${clean}
      <script>window.onload=()=>setTimeout(()=>window.print(),200)</script>
    </body></html>`;
  const win = flOpenPrintWindow('width=1200,height=800');
  if (!win) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.list-shell.message.toast.4cc71e4b78", { defaultValue: "Couldn’t open the print view. Try again." }) : ('Couldn\u2019t open the print view. Try again.'))); return; }
  win.document.write(html);
  win.document.close();
  if (typeof flPreparePrintWindow === "function") flPreparePrintWindow(win);
}

// Banner shown above views that don't translate well to mobile screens
// (DOE Matrix, Composition editor, etc.). Hidden on desktop via CSS;
// visible at viewport ≤768px.
function mobileWarnBannerHtml(message) {
  return `<div class="mobile-warn mobile-warn-banner">
    <span>${message || 'This view is optimized for a desktop screen — some controls may be hard to use on mobile.'}</span>
  </div>`;
}

// Kebab popup menu used by every list card. The trigger is a small ⋮
// button rendered in the top-right corner of each card; clicking it
// toggles a small dropdown with Edit / Duplicate / Delete actions. We
// keep one popup open at a time and close on any outside click.
// ── Modal backdrop shared by every popup menu ──────────────────────────────
// A full-screen layer under the open menu (z just below it). It makes the popup
// modal — NO other button is reachable while a menu is open — and it swallows the
// dismiss click so closing a menu never reaches the table's selection click-out
// (right-clicking / dismissing keeps a multi-selection intact).
function _menuBackdrop() {
  let b = document.getElementById('fl-menu-backdrop');
  if (!b) {
    b = document.createElement('div');
    b.id = 'fl-menu-backdrop';
    // Dismiss on click. But if the click lands over ANOTHER row's ⋮ trigger (which
    // sits under the backdrop), hop straight to it — open that row's menu in one
    // click instead of forcing a close-then-open.
    b.addEventListener('mousedown', (e) => {
      e.preventDefault(); e.stopPropagation();
      b.style.pointerEvents = 'none';
      const under = document.elementFromPoint(e.clientX, e.clientY);
      b.style.pointerEvents = '';
      const trigger = under && under.closest && under.closest('.card-kebab');
      _closeAllCardKebabs();
      if (trigger) _toggleCardKebab(trigger);
    });
    b.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      b.style.pointerEvents = 'none';
      const under = document.elementFromPoint(e.clientX, e.clientY);
      b.style.pointerEvents = '';
      _closeAllCardKebabs();
      const row = under && under.closest && under.closest('tr[data-row-id]');
      const wrap = row && row.querySelector('.card-kebab-wrap');
      const menu = wrap && (wrap.querySelector('.card-kebab-menu') || [...document.querySelectorAll('.card-kebab-menu')].find(m => m._kebabHome === wrap));
      if (menu) _openCardKebabAtPoint(menu, e.clientX, e.clientY);
    });
    document.body.appendChild(b);
  }
  return b;
}
function _showMenuBackdrop() { _menuBackdrop().classList.add('show'); }
function _hideMenuBackdrop() { const b = document.getElementById('fl-menu-backdrop'); if (b) b.classList.remove('show'); }

// Find the menu for a ⋮ trigger — its next sibling normally, but while OPEN it's
// portaled to <body>, so fall back to the open menu whose home is this wrap.
function _menuForKebabBtn(btn) {
  const sib = btn && btn.nextElementSibling;
  if (sib && sib.classList && sib.classList.contains('card-kebab-menu')) return sib;
  const wrap = btn && btn.closest('.card-kebab-wrap');
  return [...document.querySelectorAll('.card-kebab-menu.open, .card-kebab-menu.closing')].find(m => m._kebabHome === wrap) || null;
}

// Return a (portaled) menu to its home wrap and clear its float styles.
function _finalizeKebabMenu(m) {
  clearTimeout(m._closeTimer);
  m.classList.remove('closing');
  m.style.position = ''; m.style.top = ''; m.style.left = ''; m.style.right = ''; m.style.zIndex = '';
  const home = m._kebabHome;
  if (home) {
    home.style.zIndex = '';
    if (m.parentElement !== home) home.appendChild(m);
    m._kebabHome = null;
  } else {
    const wrap = m.closest('.card-kebab-wrap'); if (wrap) wrap.style.zIndex = '';
  }
}

// Reset a kebab menu. `instant` skips the 0.2s fade-out (used when a new menu is
// opening on top). Otherwise it fades out in place, then returns home.
function _resetKebabMenu(m, instant) {
  if (!m) return;
  m.classList.remove('open');
  if (instant) { _finalizeKebabMenu(m); return; }
  m.classList.add('closing');                 // CSS fades opacity → 0 over .2s
  clearTimeout(m._closeTimer);
  m._closeTimer = setTimeout(() => _finalizeKebabMenu(m), 200);
}
function _closeAllCardKebabs() {
  document.querySelectorAll('.card-kebab-menu.open').forEach(m => _resetKebabMenu(m));
  // Any trigger, not only the ⋯: Export ▾ and Data ▾ open through here too, and kept their pressed look after the
  // menu closed (Dec 2026 sweep).
  document.querySelectorAll('.card-kebab.open, .open[onclick*="_toggleCardKebab"]').forEach(b => b.classList.remove('open'));
  _hideMenuBackdrop();
}

function _toggleCardKebab(btn) {
  // Look the menu up via the helper — after opening it's portaled to <body> so
  // btn.nextElementSibling is no longer it (that broke re-click-to-close).
  const menu = _menuForKebabBtn(btn);
  if (!menu) return;
  const wasOpen = menu.classList.contains('open');
  _closeAllCardKebabs();
  // Opening a kebab menu also dismisses an open column picker — its own
  // outside-click handler excludes its anchor (now the ⋯ trigger), so it
  // wouldn't close on a re-press otherwise.
  if (typeof closeColPicker === 'function') closeColPicker();
  // Toggled OFF: let _closeAllCardKebabs's fade+finalize run (it returns the menu
  // to its wrap). Must NOT cancel that timer here or the menu is orphaned in
  // <body> and the next click can't find it ("open once per row, then dead").
  if (wasOpen) return;
  clearTimeout(menu._closeTimer); menu.classList.remove('closing');   // re-opening: cancel any in-flight fade
  menu.classList.add('open'); btn.classList.add('open');
  // The .card-kebab-wrap is position:absolute+z-index:3 → its own stacking context,
  // so a later sibling card's wrap (also z-3, painted later) would cover this menu.
  // Lift THIS wrap above the others while open so its menu wins.
  const wrap = btn.closest('.card-kebab-wrap'); if (wrap) wrap.style.zIndex = '4000';
  // Float the menu on a top layer. PORTAL it into <body> so no table stacking /
  // overflow context can clip or paint over it — Safari in particular paints a
  // position:fixed descendant of an overflow scroller BEHIND later rows, which is
  // the "popup clipping behind the table" bug (Chromium renders it on top, hence
  // it doesn't repro there). As a direct child of <body>, position:fixed just works.
  menu._kebabHome = wrap || menu.parentElement;
  document.body.appendChild(menu);
  _showMenuBackdrop();
  const r = btn.getBoundingClientRect();
  menu.style.position = 'fixed';
  menu.style.zIndex = '4000';
  menu.style.right = 'auto';
  const mw = menu.offsetWidth || 150;
  const mh = menu.offsetHeight || 0;
  let left = Math.max(8, Math.min(r.right - mw, window.innerWidth - mw - 8));
  let top = r.bottom + 4;
  const up = top + mh > window.innerHeight - 8;
  if (up) top = Math.max(8, r.top - mh - 4);
  menu.classList.toggle('fl-menu-up', up);   // unfolds upward when it opens above the button
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  // If Shift is already held as the menu opens, arm the delete item immediately.
  if (_kbdShiftHeld) _kebabArmShiftDelete(true);
}

// Fast-delete affordance: while a row ⋮ menu is open, holding Shift swaps its
// Delete item to "⚡ Delete now" so the no-confirmation path is visible before
// you click. Pure label swap (onclick unchanged); restores on release. Works
// for both table and card kebabs since it targets the open menu's .danger item.
let _kbdShiftHeld = false;
function _kebabArmShiftDelete(held) {
  const del = document.querySelector('.card-kebab-menu.open button.danger');
  if (!del) return;
  if (held) {
    if (del.dataset.origLabel == null) del.dataset.origLabel = del.innerHTML;
    // Keep the button's existing ✕ / cross icon; just append "now" to the word
    // so the no-confirm mode reads clearly without swapping in a new icon.
    del.innerHTML = del.dataset.origLabel.replace(/\bDelete\b/, 'Delete now');
    del.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.list-shell.attr.title.0de213fdeb", { defaultValue: "Delete immediately — no confirmation (still recoverable from Trash)" }) : ('Delete immediately — no confirmation (still recoverable from Trash)'));
  } else if (del.dataset.origLabel != null) {
    del.innerHTML = del.dataset.origLabel;
    del.removeAttribute('title');
    delete del.dataset.origLabel;
  }
}
if (typeof document !== 'undefined' && !window._kebabShiftInit) {
  window._kebabShiftInit = true;
  document.addEventListener('keydown', e => { if (e.key === 'Shift' && !e.repeat) { _kbdShiftHeld = true; _kebabArmShiftDelete(true); } });
  document.addEventListener('keyup',   e => { if (e.key === 'Shift') { _kbdShiftHeld = false; _kebabArmShiftDelete(false); } });
  window.addEventListener('blur',      () => { _kbdShiftHeld = false; _kebabArmShiftDelete(false); });
}

function _closeCardKebab(btnInsideMenu) {
  const menu = btnInsideMenu?.closest('.card-kebab-menu');
  // The trigger lives in the home wrap (the menu is portaled to <body> while open,
  // so previousElementSibling is no longer the ⋮ button).
  const trigger = (menu?._kebabHome || menu?.parentElement)?.querySelector('.card-kebab');
  _resetKebabMenu(menu);
  trigger?.classList.remove('open');
  _hideMenuBackdrop();   // else the invisible backdrop lingers and eats the next click
}

// Shared row-action kebab for LIST TABLE rows — collapses the per-row action
// buttons (Edit / Duplicate / Delete …) into one ⋮ menu, matching the card
// views. Reuses _toggleCardKebab, which floats the menu (position:fixed) so it
// isn't clipped by the table's overflow. `items` is an array of
//   { label, icon?(html), onclick(JS string), danger?(bool) }
// Each item auto-closes the menu before running its onclick.
function rowActionKebabHtml(items) {
  const menu = (items || []).filter(Boolean).map(it =>
    `<button class="${it.danger ? 'danger' : ''}" onclick="event.stopPropagation();_closeCardKebab(this);${it.onclick}">${it.icon || ''} ${it.label}</button>`
  ).join('');
  // Centred in the row (Jun, 22 Oct: "the action ... in Test Reports don't seem to be center aligned vertically"): the
  // inline-block sat on the text baseline, 6px below the row's middle, and the ⋮ glyph isn't centred in its own box
  // (font metrics), and the card view's corner rule (.card-kebab-wrap { top: 6px }) nudged the relative wrap down.
  // So: top/right auto, a block wrap (sized to the button, right-aligned) the cell centres, and drawn dots.
  return `<div class="card-kebab-wrap" onclick="event.stopPropagation()" style="position:relative;top:auto;right:auto;display:flex;width:max-content;margin-left:auto">
    <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="Row actions" aria-label="Row actions"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false" style="fill:currentColor;display:block"><circle cx="8" cy="3" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="8" cy="13" r="1.5"/></svg></button>
    <div class="card-kebab-menu">${menu}</div>
  </div>`;
}

(function _initCardKebabOutsideClick() {
  if (window._cardKebabOutsideClickInit) return;
  window._cardKebabOutsideClickInit = true;
  document.addEventListener('click', (e) => {
    // Ignore clicks on the trigger wrap, the (body-portaled) menu, OR the backdrop
    // — the backdrop's own mousedown already handled dismiss/hop; letting this
    // fire too would re-close a menu it just hopped to.
    if (e.target.closest('.card-kebab-wrap, .card-kebab-menu, #fl-menu-backdrop')) return;
    _closeAllCardKebabs();
  });
  // A fixed-position menu would detach from its button on scroll — close it.
  window.addEventListener('scroll', () => {
    if (document.querySelector('.card-kebab-menu.open')) _closeAllCardKebabs();
  }, true);
})();

// Open an existing card kebab menu at an arbitrary point (used by right-click).
function _openCardKebabAtPoint(menu, x, y) {
  if (!menu) return;
  const wrap = menu.closest('.card-kebab-wrap') || menu._kebabHome;   // capture before close portals it
  _closeAllCardKebabs();
  clearTimeout(menu._closeTimer); menu.classList.remove('closing');    // cancel any in-flight fade
  const btn = wrap ? wrap.querySelector('.card-kebab') : menu.previousElementSibling; if (btn) btn.classList.add('open');
  if (wrap) wrap.style.zIndex = '4000';
  menu.classList.add('open');
  menu._kebabHome = wrap || menu.parentElement;   // portal to <body> (see _toggleCardKebab)
  document.body.appendChild(menu);
  _showMenuBackdrop();
  menu.style.position = 'fixed';
  menu.style.zIndex = '4000';
  menu.style.right = 'auto';
  const mw = menu.offsetWidth || 150, mh = menu.offsetHeight || 0;
  menu.style.left = Math.max(8, Math.min(x, window.innerWidth  - mw - 8)) + 'px';
  menu.style.top  = Math.max(8, Math.min(y, window.innerHeight - mh - 8)) + 'px';
}

// Right-click a card → open its ⋮ menu at the cursor instead of the native
// context menu. Scoped to cards that actually have a kebab; we bow out (and
// keep the native menu) when text is selected or the target is an editable /
// link element, so "copy text", "open link", etc. still work.
(function _initCardKebabRightClick() {
  if (window._cardKebabRightClickInit) return;
  window._cardKebabRightClickInit = true;
  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea, select, a, [contenteditable="true"]')) return;
    try { if (window.getSelection && String(window.getSelection()).trim()) return; } catch (_) {}
    // Locate the kebab-wrap to open: (1) anywhere on a list-table ROW → that row's
    // ⋮ menu; (2) anywhere on a card that has a ⋮.
    let wrap = null;
    const row = e.target.closest('tr[data-row-id]');
    if (row) wrap = row.querySelector('.card-kebab-wrap');
    if (!wrap) {
      const wraps = document.querySelectorAll('.card-kebab-wrap');
      for (let i = 0; i < wraps.length; i++) {
        const card = wraps[i].parentElement;
        if (card && card.contains(e.target)) { wrap = wraps[i]; break; }
      }
    }
    if (!wrap) return;            // nothing with a kebab here → leave the native menu
    // The menu is inside the wrap, unless it's currently portaled to <body>.
    const menu = wrap.querySelector('.card-kebab-menu')
      || [...document.querySelectorAll('.card-kebab-menu')].find(m => m._kebabHome === wrap);
    if (!menu) return;
    e.preventDefault();
    _openCardKebabAtPoint(menu, e.clientX, e.clientY);
  });
})();

// Build the toolbar's Sort / CSV / PDF / Card-fields button row.
// Accepts a `view` (the canonical sort/columns key), the data table id
// for CSV exports, a custom PDF onclick (the entity's view-aware
// printer), and a label for the fields button.
//
// Opt-in density flags (used by Ingredients; other views keep the
// original wide layout for now):
//   exportMenu — collapse CSV / XLSX / PDF into one "Export ▾" dropdown
//                (mirrors the "Import ▾" menu; reuses card-kebab plumbing).
//   compact    — render Sort icon-only (tooltip-labelled) to save width.
// "Export ▾" dropdown holding CSV / Excel / PDF — reusable so it can live either
// in a list toolbar (default .btn-sm) or up in the top action bar (.btn). The
// card-kebab-wrap is forced to inline-flow (its default is absolute corner
// placement on cards); _toggleCardKebab + the global outside-click/scroll close
// handle the rest.
// importItems (menu-button HTML): the one top-bar "Data ▾" instead, Import above Export (Jun, 27 Oct: busy top bars).
function lsExportMenuHtml({ tableId, csvFilename, pdfOnclick, btnClass, wrapClass, importItems, importTitle }) {
  const cls = btnClass || 'btn btn-secondary btn-sm';
  const btn = importItems
    ? `<button class="${cls}" onclick="_toggleCardKebab(this)" title="${importTitle || flMsg('ui.toolbar.data_title', null, 'Bring data in, or take the current view out (CSV, Excel, PDF)')}"><img class="dl-icon" src="icns-svg/actions/import.svg?v=6ecba9920d" alt=""> ${flMsg('ui.toolbar.data', null, 'Data')} <span class="fl-dd-chev fl-menu-chev" aria-hidden="true"></span></button>`
    : `<button class="${cls}" onclick="_toggleCardKebab(this)"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ${flMsg('ui.toolbar.export', null, 'Export')} <span class="fl-dd-chev fl-menu-chev" aria-hidden="true"></span></button>`;
  return `<span class="card-kebab-wrap ${wrapClass || ''}" style="position:static;display:inline-flex">
      ${btn}
      <div class="card-kebab-menu">${importItems ? `
        <div class="kebab-section">${flMsg('ui.toolbar.import', null, 'Import')}</div>${importItems}
        <div class="kebab-section">${flMsg('ui.toolbar.export_current', null, 'Export the current view')}</div>` : ''}
        <button onclick="_closeAllCardKebabs();exportTableCSV('${tableId}','${csvFilename}')" title="${flMsg('ui.toolbar.export_csv_title', null, 'Export visible data to CSV (current filter + sort + visible columns)')}"><img class="svg-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ${flMsg('ui.toolbar.csv_item', null, 'CSV (.csv)')}</button>
        <button onclick="_closeAllCardKebabs();exportTableXLSX('${tableId}','${csvFilename}')" title="${flMsg('ui.toolbar.export_excel_title', null, 'Export to Excel (.xlsx): Pro · current filter + sort + visible columns')}"><img class="svg-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ${flMsg('ui.toolbar.excel_item', null, 'Excel (.xlsx)')}${typeof flXlsxLockHtml === 'function' ? flXlsxLockHtml() : ''}</button>
        <button onclick="_closeAllCardKebabs();${pdfOnclick}" title="${flMsg('ui.toolbar.print_title', null, 'Print / Save as PDF. Uses current view (table, cards, or group)')}"><img class="svg-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ${flMsg('ui.toolbar.print_item', null, 'Print / PDF…')}</button>
      </div>
    </span>`;
}

function lsListToolbarHtml({ view, tableId, csvFilename, pdfOnclick, fieldsBtn, exportMenu, compact }) {
  const sortBtn = compact
    ? `<button class="btn btn-secondary btn-sm" data-sort-panel-btn onclick="openSortPanel('${view}','${tableId}',this)" title="${flMsg('ui.toolbar.sort_title', null, 'Sort by one or more columns')}" aria-label="${flMsg('ui.toolbar.sort_aria', null, 'Sort')}"><img class="sort-icon" src="icns-svg/arrows/bidir-vertical.svg?v=7e060840ac" alt=""></button>`
    : `<button class="btn btn-secondary btn-sm" data-sort-panel-btn onclick="openSortPanel('${view}','${tableId}',this)" title="${flMsg('ui.toolbar.sort_title', null, 'Sort by one or more columns')}"><img class="sort-icon" src="icns-svg/arrows/bidir-vertical.svg?v=7e060840ac" alt=""> ${flMsg('ui.toolbar.sort', null, 'Sort')}</button>`;

  // exportMenu === false → omit export entirely (the view hosts it elsewhere,
  // e.g. Ingredients moves Export ▾ up to the top action bar).
  if (exportMenu === false) return `${sortBtn}${fieldsBtn}`;

  if (exportMenu) {
    return `${sortBtn}${lsExportMenuHtml({ tableId, csvFilename, pdfOnclick })}${fieldsBtn}`;
  }

  return `
    ${sortBtn}
    <button class="btn btn-secondary btn-sm" onclick="exportTableCSV('${tableId}','${csvFilename}')" title="${flMsg('ui.toolbar.export_csv_title', null, 'Export visible data to CSV (current filter + sort + visible columns)')}"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ${flMsg('ui.toolbar.csv', null, 'CSV')}</button>
    <button class="btn btn-secondary btn-sm" onclick="exportTableXLSX('${tableId}','${csvFilename}')" title="${flMsg('ui.toolbar.export_excel_title', null, 'Export to Excel (.xlsx): Pro · current filter + sort + visible columns')}"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ${flMsg('ui.toolbar.xlsx', null, 'XLSX')}${typeof flXlsxLockHtml === 'function' ? flXlsxLockHtml() : ''}</button>
    <button class="btn btn-secondary btn-sm btn-print" onclick="${pdfOnclick}" title="${flMsg('ui.toolbar.print_title', null, 'Print / Save as PDF. Uses current view (table, cards, or group)')}"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ${flMsg('ui.toolbar.pdf', null, 'PDF')}</button>
    ${fieldsBtn}`;
}

// Zebra-band the visible data rows of a table body. Skips group-header / empty
// rows (no [data-col] cells) and re-counts only real rows, so banding stays
// correct after filtering, grouping or sorting. The .row-band background comes
// from the list CSS. Every list view's _stripe<View>Rows() delegates here.
// `tbodySelector` is a CSS selector for the <tbody> (e.g. '#batch-table tbody').
function flStripeRows(tbodySelector) {
  const tb = document.querySelector(tbodySelector);
  if (!tb) return;
  let i = 0;
  Array.from(tb.children).forEach(tr => {
    if (tr.tagName !== 'TR') return;
    const isDataRow = !!tr.querySelector(':scope > td[data-col]');
    if (isDataRow) { tr.classList.toggle('row-band', i % 2 === 1); i++; }
    else tr.classList.remove('row-band');
  });
}

// One filter pattern on every list (Jun, 20 Nov: "be consistent"): the filter opens as a row inside the list card,
// under the search bar, capped at part of the screen and sliding open and shut, as Samples and Batches already did.
// The popup these views used is the same element mounted in the card (class fl-filter-inline restyles it); a page
// with no list card keeps the popup. Unmounting drops the id at once, so a click during the slide opens a fresh one.
// Esc closes the filter row only when nothing sits on top of it (QA, 20 Nov: Esc in New Formula closed the dialog and
// the filter row behind it, now that the row stays open under dialogs).
// The dialog's own Esc handler runs first and closes it, so by the time this is asked the dialog is gone: what was on
// top is noted in the capture phase, before any handler has acted on the key.
let _flEscCovered = null;   // { t: the keydown's timeStamp, covered }
function _flEscTopNow() {
  const mb = document.getElementById('modal-backdrop');
  return !!((mb && getComputedStyle(mb).display !== 'none') || document.querySelector('.fl-menu, .card-kebab-menu.open'));
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('keydown', e => { if (e.key === 'Escape') _flEscCovered = { t: e.timeStamp, covered: _flEscTopNow() }; }, true);
}
function flFilterEscOk(e) {
  if (!e || e.key !== 'Escape') return false;
  if (_flEscCovered && _flEscCovered.t === e.timeStamp) return !_flEscCovered.covered;
  return !_flEscTopNow();
}
// The row lives in the list card, so a view that redraws its card would drop it with its Filter button still lit and
// its Esc listener attached. While it is open a light watch puts it back, or closes it properly once its list is gone.
function _flFilterWatch(back) {
  clearInterval(back._flWatch);
  const view = typeof currentView !== 'undefined' ? currentView : '';
  back._flWatch = setInterval(() => {
    if (back.classList.contains('is-closing')) { clearInterval(back._flWatch); return; }
    _flFilterCueUpdate(back);
    if (back.isConnected) return;
    const sameView = (typeof currentView !== 'undefined' ? currentView : '') === view;
    const card = sameView && document.querySelector('#content .list-card');
    if (card && Array.from(card.children).some(c => c.classList && c.classList.contains('card-header'))) { flFilterRemount(back); return; }
    clearInterval(back._flWatch);
    const fn = (typeof window !== 'undefined') ? window[_FL_FILTER_CLOSERS[back.id]] : null;
    if (back._flEsc) document.removeEventListener('keydown', back._flEsc);
    if (typeof fn === 'function') fn(); else if (typeof back._flOnClose === 'function') back._flOnClose();
  }, 250);
}
// "More below" on a filter row that scrolls (Jun, 24 Nov): the row stops at 38vh, and with a long chip list (projects)
// nothing said there was more under it. The modal's pill (.fl-scroll-cue-more) rides the row's bottom edge while
// there is more below; a click scrolls on. Kept current by the row's own scroll and the watch above.
function _flFilterCueUpdate(back) {
  if (!back || !back.classList.contains('fl-filter-inline')) return;
  let wrap = back._flCue;
  if (!wrap) {
    wrap = back._flCue = document.createElement('div');
    wrap.className = 'fl-filter-cue';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML = `<span class="fl-scroll-cue-more">${flMsg('ui.list.more_below', null, 'More below')} <span class="fl-scroll-cue-arrow"></span></span>`;
    wrap.firstChild.addEventListener('click', (e) => {
      e.stopPropagation();
      back.scrollBy({ top: Math.max(80, Math.round(back.clientHeight * 0.75)), behavior: 'smooth' });
    });
    back.addEventListener('scroll', () => _flFilterCueUpdate(back), { passive: true });
  }
  if (wrap.parentNode !== back || back.lastElementChild !== wrap) back.appendChild(wrap);
  const more = back.scrollHeight - back.scrollTop - back.clientHeight > 8;
  const disp = more ? 'flex' : 'none';
  if (wrap.style.display !== disp) wrap.style.display = disp;
}
function _flFilterStill() { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; }
function flFilterMount(back) {
  const card = document.querySelector('#content .list-card');
  const head = card && Array.from(card.children).find(c => c.classList && c.classList.contains('card-header'));
  if (!head) { document.body.appendChild(back); return; }
  back.classList.add('fl-filter-inline');
  const panel = back.querySelector('.ing-filter-overlay');
  if (panel) { panel.removeAttribute('aria-modal'); panel.setAttribute('role', 'region'); }   // a row in the page, not a dialog
  head.insertAdjacentElement('afterend', back);
  _flFilterWatch(back);
  _flFilterCueUpdate(back);
  if (!_flFilterStill()) { back.classList.add('is-opening'); setTimeout(() => back.classList.remove('is-opening'), 240); }
}
// A list that redraws its whole card (Inventory) puts its open filter row back, with no slide.
function flFilterRemount(back) {
  const card = document.querySelector('#content .list-card');
  const head = card && Array.from(card.children).find(c => c.classList && c.classList.contains('card-header'));
  if (!head || !back) return;
  back.classList.remove('is-opening', 'is-closing');
  head.insertAdjacentElement('afterend', back);
}
function flFilterUnmount(ov) {
  if (!ov) return;
  clearInterval(ov._flWatch);
  if (!ov.classList.contains('fl-filter-inline') || _flFilterStill()) { ov.remove(); return; }
  ov.removeAttribute('id');
  ov.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
  ov.classList.remove('is-opening'); ov.classList.add('is-closing');
  setTimeout(() => ov.remove(), 200);
}
// Standard list-view filter shell (once a small content-sized popup; now mounted inline, see above).
// Builds the backdrop + .ing-filter-overlay, wires click-outside / Esc / the
// close button, and appends to <body>. The chip-groups `bodyHtml` goes into a
// <div id="<bodyId>"> so the caller can re-render just that on chip toggle.
// `onClose` runs after the overlay is removed (e.g. to clear the Filter badge
// tint). Every <view>'s toggle<View>FilterRow / close<View>FilterOverlay
// delegates here, so the shell lives in one place.
function flOpenFilterModal(id, bodyId, label, bodyHtml, onClose) {
  if (document.getElementById(id)) { flCloseFilterModal(id, onClose); return; }
  const back = document.createElement('div');
  back.id = id;
  back.className = 'ing-filter-backdrop';
  back.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.list-shell.html.template.5d02c44b5a", { defaultValue: "<div class=\"ing-filter-overlay\" role=\"dialog\" aria-modal=\"true\" aria-label=\"{{p0}}\"> <div class=\"ing-filter-overlay-head\"> <span>Filter</span> <button class=\"ing-filter-overlay-close\" data-fl-close aria-label=\"Close filters\"><span class=\"fl-cross\" aria-hidden=\"true\"></span></button> </div> <div class=\"ing-filter-overlay-body\" id=\"{{p1}}\">{{p2}}</div> </div>", p0: label, p1: bodyId, p2: bodyHtml }) : (`
    <div class="ing-filter-overlay" role="dialog" aria-modal="true" aria-label="${label}">
      <div class="ing-filter-overlay-head">
        <span>Filter</span>
        <button class="ing-filter-overlay-close" data-fl-close aria-label="Close filters"><span class="fl-cross" aria-hidden="true"></span></button>
      </div>
      <div class="ing-filter-overlay-body" id="${bodyId}">${bodyHtml}</div>
    </div>`));
  const close = () => flCloseFilterModal(id, onClose);
  back._flEsc = e => { if (flFilterEscOk(e)) close(); };
  back._flOnClose = onClose;
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  back.querySelector('[data-fl-close]').addEventListener('click', close);
  document.addEventListener('keydown', back._flEsc);
  flFilterMount(back);
}
function flCloseFilterModal(id, onClose) {
  const ov = document.getElementById(id);
  if (ov) { if (ov._flEsc) document.removeEventListener('keydown', ov._flEsc); flFilterUnmount(ov); }
  if (typeof onClose === 'function') onClose();
}

// Every list view's filter overlay, by the id it mounts under → its own closer.
// Each closer also clears that view's Filter badge and persists "closed", which
// a bare remove() would skip.
const _FL_FILTER_CLOSERS = {
  'form-filter-overlay':  'closeFormFilterOverlay',
  'ing-filter-overlay':   'closeIngFilterOverlay',
  'tmpl-filter-overlay':  'closeTmplFilterOverlay',
  'ptmpl-filter-overlay': 'closePtmplFilterOverlay',
  'doc-filter-overlay':   'closeDocFilterOverlay',
  'equip-filter-overlay': 'closeEquipFilterOverlay',
  'param-filter-overlay': 'closeParamFilterOverlay',
};

// Dismiss whatever filter overlay is open. The router calls this when you leave
// a view: the overlay is appended to <body>, not to #content, so re-rendering
// the page underneath does not touch it — open the Formulas filter, click
// Batches, and the Formulas filter was still sitting on top of the Batches list
// (found 2026-09-21). Same reasoning as the column picker and the row kebabs.
function flCloseAnyFilterOverlay() {
  document.querySelectorAll('.ing-filter-backdrop').forEach(el => {
    const fn = (typeof window !== 'undefined') ? window[_FL_FILTER_CLOSERS[el.id]] : null;
    if (typeof fn === 'function') fn();
    else flCloseFilterModal(el.id);   // an id nobody claims: at least take it off the screen
  });
}

// ============================================================
// Shared list-table row interaction — click to select, double-click to open
// ------------------------------------------------------------
// Any list table that has bulk checkboxes (a .bulk-row-cb per row inside an
// id'd <tbody>) becomes directly selectable, so the row hover-fill finally does
// something. Model mirrors Finder / Airtable / Gmail:
//   • plain click              → select only that row (and set the anchor)
//   • Cmd/Ctrl + click         → toggle that one row (and set the anchor)
//   • Shift + click            → select the contiguous range from the anchor
//   • Cmd/Ctrl + Shift + click → ADD the anchor→row range to the selection
//   • double-click             → open the row (fires its name-cell link)
// The anchor is the last plain- or Cmd-clicked row, so a Shift range always
// extends from "the last row you deliberately picked" and can be re-extended.
// Clicks that land on a genuine control inside the row (links, buttons, the
// checkbox itself, the ⋮ kebab, chips/pills with their own onclick) are left to
// that control — selection only triggers on the row's "empty" space.
let _flRowAnchor = { tbodyId: null, id: null };
function _flResetRowAnchor() { _flRowAnchor = { tbodyId: null, id: null }; }

// Body flag while Shift is held, so the bulk bar's Delete button can swap to a
// no-confirm "Delete Now" label as a hint that Shift skips the confirm dialog.
document.addEventListener('keydown', (e) => { if (e.key === 'Shift') document.body.classList.add('fl-shift-held'); });
document.addEventListener('keyup',   (e) => { if (e.key === 'Shift') document.body.classList.remove('fl-shift-held'); });
window.addEventListener('blur', () => document.body.classList.remove('fl-shift-held'));

function _flRowCtx(e) {
  const tr = e.target.closest('tr[data-row-id]');
  if (!tr) return null;
  const cb = tr.querySelector('.bulk-row-cb');
  if (!cb) return null;                          // table isn't bulk-selectable
  const tbody = tr.closest('tbody');
  if (!tbody || !tbody.id) return null;
  // A hit on a real inner control (anything but the <tr> itself) belongs to it.
  const hit = e.target.closest('a,button,input,select,textarea,label,summary,[role="button"],[onclick],.card-kebab-wrap');
  if (hit && hit !== tr && tr.contains(hit)) return null;
  return { tr, cb, tbody, tbodyId: tbody.id, id: tr.getAttribute('data-row-id') };
}

// Shift+click natively extends the browser's TEXT selection (the blue highlight)
// between the two click points — which flashes over the rows while range-selecting
// them. The click handler below clears it after the fact, but the drag-select
// starts on mousedown, so suppress it there: preventDefault on a Shift-mousedown
// that lands on a bulk-selectable row body (not on an inner control, since
// _flRowCtx returns null for those). Only fires on Shift, so normal text
// selection / focus is untouched.
document.addEventListener('mousedown', (e) => {
  if (!e.shiftKey) return;
  if (_flRowCtx(e)) e.preventDefault();
});

document.addEventListener('click', (e) => {
  const ctx = _flRowCtx(e);
  if (!ctx) return;
  const { cb, tbody, tbodyId, id } = ctx;
  const cmd = e.metaKey || e.ctrlKey;
  const shift = e.shiftKey;
  const cbs = [...tbody.querySelectorAll('.bulk-row-cb')];
  const anchorHere = _flRowAnchor.tbodyId === tbodyId && _flRowAnchor.id != null;

  if (shift) {
    // Shift+click is ADDITIVE: it adds the range from the anchor to the clicked
    // row and NEVER clears rows you already ticked (individually, via Cmd, or an
    // earlier range). Previously plain Shift wiped the selection first, so ticking
    // a few boxes then Shift-selecting a block reset the individual picks.
    const ids = cbs.map(c => c.value);
    const b = ids.indexOf(id);
    let a = anchorHere ? ids.indexOf(_flRowAnchor.id) : -1;
    if (a === -1) a = b;                                   // no anchor → range is just this row
    if (b !== -1) {
      const lo = Math.min(a, b), hi = Math.max(a, b);
      for (let i = lo; i <= hi; i++) if (cbs[i]) cbs[i].checked = true;
    }
    if (!anchorHere) _flRowAnchor = { tbodyId, id };       // adopt an anchor if we had none
    const sel = window.getSelection && window.getSelection();  // drop the blue text drag-select
    if (sel) sel.removeAllRanges();
    // anchor otherwise stays put so the range can be re-extended
  } else if (cmd || tbody.hasAttribute('data-fl-multiselect')) {
    // Cmd/Ctrl+click toggles one row. Tables marked data-fl-multiselect (Test
    // Reports, whose selection feeds Compare / Stability) treat a PLAIN click the
    // same way — every click accumulates, like a checklist — so you don't have to
    // hold a modifier to pick several.
    cb.checked = !cb.checked;
    _flRowAnchor = cb.checked ? { tbodyId, id } : { tbodyId: null, id: null };
  } else {
    // Plain click: select ONLY this row — except clicking the row that is
    // already the sole selection toggles it back off (deselect).
    const soleSelf = cb.checked && cbs.filter(c => c.checked).length === 1;
    cbs.forEach(c => { c.checked = false; });
    if (soleSelf) {
      _flRowAnchor = { tbodyId: null, id: null };
    } else {
      cb.checked = true;
      _flRowAnchor = { tbodyId, id };
    }
  }
  if (typeof bulkCbChange === 'function') bulkCbChange(tbodyId);  // sync select-all + bulk bar
});

// ⌘A / Ctrl+A selects every row of the page's list (Dan, 12 Dec), like Finder. Not while typing in a field, not over a
// popup or dialog; on a page with no selectable list the browser's own select-all runs as before.
document.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || String(e.key).toLowerCase() !== 'a') return;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  // Only a popup that is really up blocks it: a closed dropdown can linger in the page (hidden), which used to let the
  // browser's own select-all through, highlighting all the text (Dan, 12 Dec).
  const up = el => el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden' && !el.classList.contains('fld-out');
  if ([...document.querySelectorAll('.modal-backdrop, #fl-paywall-backdrop, #fl-signedout-backdrop, .fld-menu')].some(up)) return;
  const tbody = [...document.querySelectorAll('#content tbody[id]')].find(tb => tb.querySelector('.bulk-row-cb'));
  if (!tbody) return;
  e.preventDefault();
  tbody.querySelectorAll('.bulk-row-cb').forEach(cb => { if (!cb.disabled) cb.checked = true; });
  if (typeof bulkCbChange === 'function') bulkCbChange(tbody.id);
});

// Toggling a row's checkbox directly moves the anchor to that row, so a following
// Shift+click extends the range from the box you just ticked. (Combined with the
// additive Shift above, ticking a few boxes then Shift-selecting a block keeps
// the individual picks.)
document.addEventListener('change', (e) => {
  const cb = e.target && e.target.closest && e.target.closest('.bulk-row-cb');
  if (!cb) return;
  const tr = cb.closest('tr[data-row-id]');
  const tbody = cb.closest('tbody');
  if (!tr || !tbody || !tbody.id) return;
  _flRowAnchor = cb.checked
    ? { tbodyId: tbody.id, id: tr.getAttribute('data-row-id') }
    : { tbodyId: null, id: null };
});

// Cancel a live selection when the user does anything else — click a toolbar
// button (filter / sort / settings), a top-bar action (import / export / add),
// a nav item, or just empty space. Finder-style: selection is transient. Clicks
// on a selectable row, the bulk bar (its buttons act ON the selection), a table
// header (select-all / sort headers), a modal/kebab spawned by a bulk action, or
// any control explicitly marked [data-keep-selection] (top-bar Analyze / Compare
// / Stability, which CONSUME the selection) are exempt so they don't nuke the
// very selection they operate on.
document.addEventListener('click', (e) => {
  // A click whose own inline handler re-rendered its container detaches e.target
  // from the document BEFORE this bubble-phase delegate runs (e.g. the Formula
  // Analysis header buttons — Columns / Diff Only / Transpose — rebuild
  // #analysis-content synchronously). Such a click was consumed intentionally; it
  // isn't a "click empty space to cancel" gesture, and its orphaned target can no
  // longer resolve the [data-keep-selection] exemption below via closest(), which
  // would wrongly wipe the very selection it consumed. Treat a detached target as exempt.
  if (!e.target.isConnected) return;
  // The stand-in press that closes a menu (_flPokeOutside in utils.js, on an outside press or Esc)
  // is not a choice to drop the selection: closing a menu keeps the rows you picked.
  if (e._flPoke) return;
  // #back-btn / #fwd-btn navigate and deliberately preserve / restore the
  // selection (and close the Analyze panel with it intact), so they're exempt —
  // otherwise this handler would wipe the selection goBack() just restored.
  if (e.target.closest('tr[data-row-id], .bulk-bar, thead, .modal-backdrop, [role="dialog"], .card-kebab-menu, #fl-menu-backdrop, .ing-filter-backdrop, [data-keep-selection], #back-btn, #fwd-btn')) return;
  const dirty = document.querySelectorAll('tbody[id] .bulk-row-cb:checked');
  if (!dirty.length) return;
  const ids = new Set();
  dirty.forEach(cb => { const tb = cb.closest('tbody'); if (tb && tb.id) ids.add(tb.id); });
  ids.forEach(id => { if (typeof bulkClearAll === 'function') bulkClearAll(id); });
  _flRowAnchor = { tbodyId: null, id: null };
});

// Double-click a row to open it — with a CONFIGURABLE window (the OS double-click
// speed can't be read/overridden from JS, so we detect the double-click ourselves
// off two clicks on the same row within `lsDblclickMs()`). Default 400ms; the
// column picker exposes a 100–1000ms slider.
function lsDblclickMs() {
  const v = parseInt(localStorage.getItem('formlab_dblclick_ms'), 10);
  return (v >= 100 && v <= 1000) ? v : 400;
}
function lsSetDblclickMs(ms) {
  const v = Math.max(100, Math.min(1000, parseInt(ms, 10) || 400));
  localStorage.setItem('formlab_dblclick_ms', String(v));
}
let _flDblId = null, _flDblT = 0;
document.addEventListener('click', (e) => {
  const ctx = _flRowCtx(e);
  if (!ctx) { _flDblId = null; return; }
  if (_flDblId === ctx.id && (e.timeStamp - _flDblT) <= lsDblclickMs()) {
    _flDblId = null;
    // Open = whatever the row's name cell links to (navigate to a detail view or
    // open the record modal). Tables whose name isn't a link simply don't open.
    const opener = ctx.tr.querySelector('td a[onclick]');
    if (opener) opener.click();
    return;
  }
  _flDblId = ctx.id; _flDblT = e.timeStamp;
});

// Press feedback: a light outline the instant the mouse goes down on a row,
// before the click commits the full selection outline + fill on release.
document.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const ctx = _flRowCtx(e);
  if (ctx) ctx.tr.classList.add('row-pressed');
});
document.addEventListener('mouseup', () => {
  document.querySelectorAll('tr.row-pressed').forEach(tr => tr.classList.remove('row-pressed'));
});

// Shift+Delete (or Shift+Backspace on Mac) removes the current selection —
// skips the confirm dialog, the deliberate power-user gesture (rows land in
// Trash, so it's recoverable). Ignored while typing in a field.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Delete' && e.key !== 'Backspace') return;
  if (!e.shiftKey) return;
  const ae = document.activeElement;
  if (ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) return;
  const checked = document.querySelector('.bulk-row-cb:checked');
  if (!checked) return;
  const tbody = checked.closest('tbody');
  const bar = tbody && tbody.id && document.getElementById('bulk-bar-' + tbody.id);
  if (!bar) return;
  e.preventDefault();
  const call = bar.getAttribute('data-bulk-delete') || '';
  // The shortcut skips the button, so it asks the same gate the button does (view-only, or a Team role
  // that can't delete these records): say why and stop, as a click on the greyed button would.
  const why = (typeof window.flWriteBlocked === 'function') ? window.flWriteBlocked(call) : null;
  if (why) { if (typeof toast === 'function') toast(why); return; }
  const m = call.match(/^(\w+)\s*\(/);   // bulkDeleteX() → call bulkDeleteX(true) to skip confirm
  if (m && typeof window[m[1]] === 'function') window[m[1]](true);
  else { const del = bar.querySelector('.btn-danger'); if (del) del.click(); }
});
