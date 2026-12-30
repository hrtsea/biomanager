var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// SORTING — single + shift-click multi-key
// ============================================================
//
// State shape per view: an ordered array of sort keys.
//   sortState[view] = [ { col, dir }, { col, dir }, ... ]
// First entry is the primary key; later entries break ties.
//
// Header click:  reset to single key by this column (toggling its dir
//                if it was already the sole key).
// Shift+click:   add this column as the next-priority key; if it's
//                already in the chain, asc→desc→remove cycle.
//
const sortState = {};
const _SORT_LS_KEY = 'formlab_sort_v1';

// Per-view DEFAULT sort — applied ONLY when the user has never explicitly sorted
// this view. Without it, sortData returned the raw insertion order (oldest-first
// for records, and not even stable across synced devices). Records → newest
// first; reference catalogs → name A–Z; formulas → most-recently-updated. Once
// the user clicks any header, their choice is stored and wins; a full shift-
// de-sort stores an explicit empty array (respected — back to insertion order).
const DEFAULT_SORT = {
  frResults:          { col: 'uid',          dir: 'asc'  },   // Find by Results: storage order read as #11, #29, #04
  recordHistory:      { col: 'when',         dir: 'desc' },   // History on every record: newest first
  ingredients:        { col: 'name',         dir: 'asc'  },
  formulations:       { col: 'updatedAt',    dir: 'desc' },
  samples:            { col: 'preparedDate', dir: 'desc' },
  batches:            { col: 'preparedDate', dir: 'desc' },
  batchSamples:       { col: 'preparedDate', dir: 'desc' },
  testing:            { col: 'testDate',     dir: 'desc' },
  projects:           { col: 'name',         dir: 'asc'  },
  suppliers:          { col: 'name',         dir: 'asc'  },
  clients:            { col: 'name',         dir: 'asc'  },
  shipments:          { col: 'shipDate',     dir: 'desc' },
  locations:          { col: 'name',         dir: 'asc'  },
  cliProjects:        { col: 'startDate',    dir: 'desc' },   // client page → Projects (30 Nov)
  cliShipments:       { col: 'date',         dir: 'desc' },   // client page → Shipments
  locItems:           { col: 'kind',         dir: 'asc' },    // a location's page → what is stored there (9 Dec)
  parameters:         { col: 'name',         dir: 'asc'  },
  equipment:          { col: 'name',         dir: 'asc'  },
  // 'status' is a synthetic key (no column) → low-stock first, then on-hand asc;
  // handled specially in _sortInventory. It's the meaningful default for a
  // "what needs attention" roll-up.
  // Trash: newest deletion first, in both the list and the per-type groups.
  trash:              { col: 'deletedAt',    dir: 'desc' },
  'trash-all':        { col: 'deletedAt',    dir: 'desc' },
  inventory:          { col: 'status',       dir: 'asc'  },
  materials:          { col: 'status',       dir: 'asc'  },
  'finished-goods':   { col: 'name',         dir: 'asc'  },
  templates:          { col: 'name',         dir: 'asc'  },
  procedureTemplates: { col: 'name',         dir: 'asc'  },
};

function _persistSortState() {
  // Route through saveViewPref (when present) so a sort change marks view-prefs
  // dirty and pings the Pro sync — sort order then follows the user across
  // devices. Pre-__pro / non-Pro it's an ordinary localStorage write.
  const val = (() => { try { return JSON.stringify(sortState); } catch { return null; } })();
  if (val == null) return;
  if (typeof saveViewPref === 'function') saveViewPref(_SORT_LS_KEY, val);
  else { try { localStorage.setItem(_SORT_LS_KEY, val); } catch {} }
}

// Mirror the persisted blob into the in-memory sortState. Clears first so a
// cloud pull that DROPPED a view's sort (an explicit de-sort on another device)
// converges here too, not just added/changed keys.
function reloadSortStateFromStorage() {
  try {
    const raw = localStorage.getItem(_SORT_LS_KEY);
    const obj = raw ? JSON.parse(raw) : null;
    Object.keys(sortState).forEach(k => { delete sortState[k]; });
    if (obj && typeof obj === 'object') Object.assign(sortState, obj);
  } catch {}
}
reloadSortStateFromStorage();   // initial load

// After a cloud pull mirrors formlab_sort_v1 into localStorage, re-read it. The
// active library view is repainted by applyViewPrefsFromCloud's re-navigate and
// the inventory family by its own rehydrator; this just refreshes the shared
// in-memory state they read. Registered before those so it runs first.
try { if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(reloadSortStateFromStorage); } catch (_) {}

const _SORT_RENDER_MAP = {
  ingredients:  () => typeof renderIngredients  === 'function' && renderIngredients(),
  documents:    () => typeof renderDocumentsLibrary === 'function' && renderDocumentsLibrary(),
  formulations: () => typeof renderFormulations === 'function' && renderFormulations(),
  batches:      () => typeof renderBatches      === 'function' && renderBatches(),
  samples:      () => typeof renderSamples      === 'function' && renderSamples(),
  testing:      () => typeof renderTesting      === 'function' && renderTesting(),
  parameters:   () => typeof renderParameters   === 'function' && renderParameters(),
  equipment:    () => typeof renderEquipment    === 'function' && renderEquipment(),
  inventory:    () => typeof renderInventory    === 'function' && renderInventory(),
  materials:    () => typeof renderMaterials     === 'function' && renderMaterials(),
  'finished-goods': () => typeof renderFinishedGoods === 'function' && renderFinishedGoods(),
  suppliers:    () => typeof renderSuppliers     === 'function' && renderSuppliers(),
  clients:      () => typeof renderClients       === 'function' && renderClients(),
  shipments:    () => typeof renderShipments     === 'function' && renderShipments(),
  locations:    () => typeof renderLocations     === 'function' && renderLocations(),
  templates:    () => typeof renderTemplates    === 'function' && renderTemplates(),
  procedureTemplates: () => typeof renderProcedureTemplates === 'function' && renderProcedureTemplates(),
  projects:     () => typeof renderProjects     === 'function' && renderProjects(),
  // Composition sort lives on the open formula's detail page; re-render
  // there so the table refreshes with the new order.
  composition:  () => {
    if (typeof currentView !== 'undefined' && currentView === 'formulation-detail'
        && typeof _currentParams !== 'undefined' && _currentParams
        && typeof renderFormulationDetail === 'function') {
      renderFormulationDetail(_currentParams);
    }
  },
  // Per-detail-page tables (re-render the detail view they live on).
  sampleTests: () => {
    if (typeof currentView !== 'undefined' && currentView === 'sample-detail'
        && typeof _currentParams !== 'undefined' && _currentParams
        && typeof renderSampleDetail === 'function') {
      renderSampleDetail(_currentParams);
    }
  },
  // Client page → Projects and Shipments tables.
  cliProjects: () => { if (typeof currentView !== 'undefined' && currentView === 'client-detail' && typeof _currentParams !== 'undefined' && _currentParams && typeof renderClientDetail === 'function') renderClientDetail(_currentParams); },
  locItems: () => { if (typeof currentView !== 'undefined' && currentView === 'location-detail' && typeof renderLocationDetail === 'function') renderLocationDetail(typeof _locDetailName !== 'undefined' ? _locDetailName : ''); },
  cliShipments: () => { if (typeof currentView !== 'undefined' && currentView === 'client-detail' && typeof _currentParams !== 'undefined' && _currentParams && typeof renderClientDetail === 'function') renderClientDetail(_currentParams); },
  // Batch detail → Samples table.
  batchSamples: () => {
    if (typeof currentView !== 'undefined' && currentView === 'batch-detail'
        && typeof _currentParams !== 'undefined' && _currentParams
        && typeof renderBatchDetail === 'function') {
      renderBatchDetail(_currentParams);
    }
  },
  testMeas: () => {
    if (typeof currentView !== 'undefined' && currentView === 'test-detail'
        && typeof _currentParams !== 'undefined' && _currentParams
        && typeof renderTestDetail === 'function') {
      renderTestDetail(_currentParams);
    }
  },
  // Ingredient detail → Usage & History → "Used In" table.
  ingUsedIn: () => {
    if (typeof currentView !== 'undefined' && currentView === 'ingredient-detail'
        && typeof _currentParams !== 'undefined' && _currentParams
        && typeof renderIngredientDetail === 'function') {
      renderIngredientDetail(_currentParams);
    }
  },
  // Find by Results matches table — re-render just the results pane.
  frResults: () => { if (typeof _frResultsNow === 'function') _frResultsNow(); },
  // Trash + Audit list tables.
  trash: () => typeof renderTrashView === 'function' && renderTrashView(),
  'trash-all': () => typeof renderTrashView === 'function' && renderTrashView(),
  audit: () => typeof renderAuditView === 'function' && renderAuditView(),
};

function getSortState(view) {
  const s = sortState[view];
  if (Array.isArray(s)) return s;   // explicit choice (incl. an intentionally-empty array)
  // Backwards-compat: legacy single-object shape
  if (s && s.col) return [{ col: s.col, dir: s.dir || 'asc' }];
  // Never explicitly sorted → the per-view default (stable, meaningful order).
  return DEFAULT_SORT[view] ? [{ ...DEFAULT_SORT[view] }] : [];
}

function toggleSort(view, col, shiftKey) {
  // Suppress the synthetic click that follows a column-resize drag — the
  // resize handle lives on the header, so dragging it would otherwise resort
  // the table. enableColResize() stamps this flag on drag-end (see columns.js).
  if (window._colResizeJustEnded && (Date.now() - window._colResizeJustEnded) < 400) {
    window._colResizeJustEnded = 0;
    return;
  }
  const cur = getSortState(view).slice();

  if (shiftKey) {
    const idx = cur.findIndex(k => k.col === col);
    if (idx < 0) {
      cur.push({ col, dir: 'asc' });
    } else if (cur[idx].dir === 'asc') {
      cur[idx] = { col, dir: 'desc' };
    } else {
      // desc → remove from chain
      cur.splice(idx, 1);
    }
  } else {
    // Plain click: single-key sort, toggle direction on same column
    if (cur.length === 1 && cur[0].col === col) {
      cur[0] = { col, dir: cur[0].dir === 'asc' ? 'desc' : 'asc' };
    } else {
      cur.length = 0;
      cur.push({ col, dir: 'asc' });
    }
  }

  sortState[view] = cur;
  _persistSortState();
  // Re-rendering the view rewrites #content innerHTML, which resets
  // scroll on the page-level container AND any horizontal table-wrap
  // div the user had scrolled inside. _withScrollPreserved captures
  // both before the render and restores after two RAFs.
  _withScrollPreserved(() => _SORT_RENDER_MAP[view]?.());
}

// Snapshot scroll state on the main content scroller + every visible
// table-wrap, run the render, then restore. Used by toggleSort /
// clearSort so a sort click doesn't snap a vertically-scrolled list
// back to top, or a horizontally-scrolled wide table back to the
// leftmost column. Two RAFs let the new DOM finish layout before
// the restore.
function _withScrollPreserved(fn) {
  // Stable identifiers for scrollable elements we need to restore:
  //   • the main content area (window or #main, whichever scrolls)
  //   • every visible .table-wrap (each has its own internal scroll)
  // We key table-wraps by their first ancestor table's id when
  // present (most data tables have one); fall back to indexed
  // position when not.
  const saved = [];
  // Main scrollable region. Some layouts scroll #main; others scroll
  // window. Capture both — restore is idempotent.
  saved.push({ kind: 'window', y: window.scrollY, x: window.scrollX });
  // Capture every internal scroller: the per-table .table-wrap AND the list
  // views' scroll region (#…-table-region — this is where the Ingredients table
  // actually scrolls horizontally, so a sort must not reset it to the start).
  document.querySelectorAll('.table-wrap, [id$="-table-region"]').forEach((el, i) => {
    if (el.scrollLeft || el.scrollTop) {
      const table = el.querySelector('table[id]');
      // Prefer the element's own id (regions have one); else its inner table id.
      const key = el.id ? ('#' + el.id) : (table?.id || `idx:${i}`);
      saved.push({ kind: 'scroller', key, left: el.scrollLeft, top: el.scrollTop });
    }
  });

  fn();

  // Restore after layout settles. Skip when nothing was scrolled.
  const anyScroll = saved.some(s => (s.x || s.y || s.left || s.top));
  if (!anyScroll) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    saved.forEach(s => {
      if (s.kind === 'window') {
        window.scrollTo(s.x, s.y);
      } else {
        // Resolve the scroller: '#id' → that element; else an inner table id →
        // its .table-wrap; else an index fallback.
        let target = null;
        if (s.key.startsWith('#')) {
          target = document.getElementById(s.key.slice(1));
        } else if (s.key.startsWith('idx:')) {
          const idx = parseInt(s.key.slice(4), 10);
          target = document.querySelectorAll('.table-wrap')[idx];
        } else {
          target = document.getElementById(s.key)?.closest('.table-wrap');
        }
        if (target) { target.scrollLeft = s.left; target.scrollTop = s.top; }
      }
    });
  }));
}

function clearSort(view) {
  delete sortState[view];
  _persistSortState();
  _withScrollPreserved(() => _SORT_RENDER_MAP[view]?.());
}

// Tie-breaker (build 35j). When every chosen key ties, rows used to keep STORAGE
// order: the three 60-formula projects read LD-001, 002, 003 only because they
// were created that way, and storage order can differ per device or after a
// cloud re-pull, so tied rows could reshuffle. Record lists now finish on the
// list-order convention: named records A–Z (numbers as numbers, #2 before #10),
// dated records newest first, then the UID, then the id. Opt-in per view: lists
// whose order is itself data (a formula's composition rows, DOE runs,
// measurements, the audit trail) keep their order on ties.
const SORT_NATURAL = {
  projects: 'named', formulations: 'named', ingredients: 'named', templates: 'named',
  procedureTemplates: 'named', equipment: 'named', parameters: 'named', suppliers: 'named', clients: 'named', cliProjects: 'named',
  projFormulas: 'named', ingUsedIn: 'named',
  batches: 'dated', samples: 'dated', testing: 'dated', projBatches: 'dated', projSamples: 'dated', projTests: 'dated',
  formBatches: 'dated', formSamples: 'dated', batchSamples: 'dated', sampleTests: 'dated',
};
function _flNat(a, b) {
  return typeof flNatCmp === 'function' ? flNatCmp(a, b) : String(a == null ? '' : a).localeCompare(String(b == null ? '' : b), undefined, { numeric: true, sensitivity: 'base' });
}
// The convention's own order for a record. Also what the Columns view uses for
// every column below the first (js/views/tree-columns.js).
function flNaturalCompare(kind, a, b) {
  a = a || {}; b = b || {};
  if (kind === 'dated') {
    const da = String(a.testDate || a.preparedDate || a.createdAt || '');
    const dd = String(b.testDate || b.preparedDate || b.createdAt || '');
    if (da !== dd) { if (!da) return 1; if (!dd) return -1; return da < dd ? 1 : -1; }   // newest first, undated last
    return _flNat(b.uid, a.uid) || _flNat(b.id, a.id);                                    // same day: latest UID first
  }
  return _flNat(a.name || a.reportName, b.name || b.reportName) || _flNat(a.uid, b.uid) || _flNat(a.id, b.id);
}

function sortData(list, view, accessor) {
  const keys = getSortState(view);
  if (!keys.length) return list;   // an explicitly cleared sort means insertion order
  const kind = SORT_NATURAL[view];
  return [...list].sort((a, b) => {
    for (const { col, dir } of keys) {
      let va = accessor(a, col);
      let vb = accessor(b, col);
      if (va == null) va = '';
      if (vb == null) vb = '';
      if (typeof va === 'string') va = va.toLowerCase();
      if (typeof vb === 'string') vb = vb.toLowerCase();
      if (va < vb) return dir === 'asc' ? -1 : 1;
      if (va > vb) return dir === 'asc' ? 1 : -1;
    }
    return kind ? flNaturalCompare(kind, a, b) : 0;
  });
}

// `customTitle` (optional) replaces the default sort tooltip — for headers like the
// Composition Table's "% of Total" / "Cost" that want to point at their basis toolbar
// while still getting the standard sort indicator + multi-key behavior. Must be
// attribute-safe (pre-escaped) since it lands in title="...".
// The ONE sort indicator every sortable header uses: a filled triangle only
// on the actively-sorted column (up = asc, down = desc), nothing on unsorted
// columns. Hand-rolled headers (DOE matrix, heat-map list, formula compare)
// call this too so the cue is identical across the app. `priority` (1-based)
// adds the small multi-key superscript.
function sortIndicatorHtml(dir, priority) {
  if (dir !== 'asc' && dir !== 'desc') return '';
  const src = dir === 'asc'
    ? 'icns-svg/arrows/triangle-up.svg?v=6c75f51066'
    : 'icns-svg/arrows/triangle-down.svg?v=75e481e59f';
  const sup = (priority && priority > 0)
    ? `<sup style="font-size:9px;color:var(--primary);margin-left:1px">${priority}</sup>` : '';
  return `<img class="th-sort-icon" src="${src}" alt="">${sup}`;
}

function thSort(view, col, label, extraStyle, customTitle) {
  const keys = getSortState(view);
  const idx  = keys.findIndex(k => k.col === col);
  const active = idx >= 0;
  const dir  = active ? keys[idx].dir : null;
  const showPriority = active && keys.length > 1;
  // Sort indicator: a single triangle only when the column is actively sorted
  //   active asc  → triangle-up.svg
  //   active desc → triangle-down.svg
  //   inactive    → nothing (no arrows on unsorted columns)
  const indicator = active ? sortIndicatorHtml(dir, showPriority ? idx + 1 : 0) : '';
  // Emphasize the actively-sorted column header: bold + black text.
  const sortedStyle = active ? 'color:var(--text);font-weight:700;' : '';
  // Header text WRAPS (not nowrap): a single-line header set the column's
  // hard minimum width, so a resized-narrow column couldn't shrink past its
  // header. Wrapping lets the column truly narrow (cells already ellipsis-
  // truncate); overflow-wrap breaks an over-long single word at the floor.
  const style = 'cursor:pointer;user-select:none;white-space:normal;overflow-wrap:break-word;' + sortedStyle + (extraStyle || '');
  // Clicking to sort is obvious; the tip names only the hidden gesture.
  const title = customTitle || flMsg('ui.col.sort_tip', null, 'Shift+click adds a secondary sort');
  const colSlug = String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const shownLabel = colSlug ? flMsg('ui.col.' + colSlug, null, label) : label;
  return `<th data-col="${col}" style="${style}" data-tip="${title}" onclick="toggleSort('${view}','${col}',event.shiftKey)">${shownLabel}${indicator}</th>`;
}

// ============================================================
// SORT PANEL — discoverable UI for multi-key sort (alternative
// to shift+click on column headers)
// ============================================================
let _sortPanelEl      = null;
let _sortPanelView    = null;
let _sortPanelTableId = null;

function _getSortableColumns(tableId, view) {
  const t = document.getElementById(tableId);
  if (t) {
    const cols = [...t.querySelectorAll('thead th[data-col]')]
      .filter(th => (th.getAttribute('onclick') || '').includes('toggleSort'))
      .map(th => {
        // Strip the sort arrow span and priority sup so we get a clean label
        const clone = th.cloneNode(true);
        clone.querySelectorAll('span, sup').forEach(el => el.remove());
        return { col: th.dataset.col, label: clone.textContent.trim() };
      });
    if (cols.length) return cols;
  }
  // Fallback when the table isn't in the DOM (e.g. a card view has no <thead>):
  // derive the sortable columns from COL_DEFS/COL_LABELS so the Sort panel still
  // lists them. Skip the non-sortable action/expand columns.
  if (view && typeof COL_DEFS !== 'undefined' && Array.isArray(COL_DEFS[view])) {
    const skip = new Set(['actions', 'expand', '_actions']);
    return COL_DEFS[view].filter(c => !skip.has(c)).map(c => ({ col: c, label: typeof flColLabel === 'function' ? flColLabel(view, c) : c }));
  }
  return [];
}

function openSortPanel(view, tableId, btn) {
  // Toggle off if already open for the same view
  if (_sortPanelEl && _sortPanelView === view) { closeSortPanel(); return; }
  closeSortPanel();
  _sortPanelView    = view;
  _sortPanelTableId = tableId;

  const el = document.createElement('div');
  el.id = 'sort-panel';
  el.className = 'sort-panel';
  el.style.position = 'fixed';
  document.body.appendChild(el);
  _sortPanelEl = el;

  // Position below the trigger button, anchored to its right edge
  const rect = btn.getBoundingClientRect();
  const PANEL_W = 380;
  el.style.minWidth = PANEL_W + 'px';
  el.style.top  = (rect.bottom + 6) + 'px';
  el.style.left = Math.max(8, Math.min(window.innerWidth - PANEL_W - 8, rect.right - PANEL_W)) + 'px';

  _renderSortPanel();

  // Close on outside click (deferred so the opening click doesn't close immediately)
  setTimeout(() => {
    document.addEventListener('mousedown', _sortPanelOutsideHandler);
  }, 0);
}

function _sortPanelOutsideHandler(e) {
  if (!_sortPanelEl) return;
  if (_sortPanelEl.contains(e.target)) return;
  if (e.target.closest('[data-sort-panel-btn]')) return;
  // The column picker is the app's own dropdown, whose menu opens on <body>, outside the panel: a pick there is not
  // an outside click (Jun, 28 Nov: choosing a column closed the panel before Asc/Desc).
  if (e.target.closest('.fl-dd-menu')) return;
  closeSortPanel();
}

function closeSortPanel() {
  if (_sortPanelEl) _sortPanelEl.remove();
  _sortPanelEl = null;
  _sortPanelView = null;
  _sortPanelTableId = null;
  document.removeEventListener('mousedown', _sortPanelOutsideHandler);
}

function _renderSortPanel() {
  if (!_sortPanelEl) return;
  const view = _sortPanelView;
  const cols = _getSortableColumns(_sortPanelTableId, _sortPanelView);
  const keys = getSortState(view);
  const last = keys.length - 1;

  const escLabel = (s) => (typeof esc === 'function' ? esc(s) : s);

  const keysHtml = keys.length === 0
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.sorting.ui.var.78a59a0e4b", { defaultValue: "<div class=\"sort-empty\">No sort applied. Click <strong>+ Add sort column</strong> below.</div>" }) : ('<div class="sort-empty">No sort applied. Click <strong>+ Add sort column</strong> below.</div>'))
    : keys.map((k, idx) => {
        const otherUsed = new Set(keys.filter((_, i) => i !== idx).map(x => x.col));
        const options = cols.map(c =>
          `<option value="${c.col}"${c.col === k.col ? ' selected' : ''}${otherUsed.has(c.col) ? ' disabled' : ''}>${escLabel(c.label)}</option>`
        ).join('');
        return `
          <div class="sort-key-row">
            <span class="sort-key-num">${idx + 1}</span>
            <select class="sort-key-col" data-fl-engine onchange="sortPanelChangeCol('${view}', ${idx}, this.value)">${options}</select>
            <div class="sort-dir-toggle">
              <button class="sort-dir-btn${k.dir === 'asc'  ? ' on' : ''}" onclick="sortPanelSetDir('${view}', ${idx}, 'asc')"><span class="fl-ar fl-ar-n"></span> Asc</button>
              <button class="sort-dir-btn${k.dir === 'desc' ? ' on' : ''}" onclick="sortPanelSetDir('${view}', ${idx}, 'desc')"><span class="fl-ar fl-ar-s"></span> Desc</button>
            </div>
            <button class="sort-key-move"   onclick="sortPanelMoveKey('${view}', ${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="Move up"><span class="fl-tri fl-tri-up"></span></button>
            <button class="sort-key-move"   onclick="sortPanelMoveKey('${view}', ${idx},  1)" ${idx === last ? 'disabled' : ''} title="Move down"><span class="fl-tri fl-tri-down"></span></button>
            <button class="sort-key-remove" onclick="sortPanelRemoveKey('${view}', ${idx})" title="Remove this sort key"><span class="fl-cross" aria-hidden="true"></span></button>
          </div>`;
      }).join('');

  const remaining = cols.filter(c => !keys.some(k => k.col === c.col));
  const footerLeft  = remaining.length
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.sorting.ui.var.727ef9a380", { defaultValue: "<button class=\"btn btn-secondary btn-sm\" onclick=\"sortPanelAddKey('{{p0}}')\">+ Add sort column</button>", p0: view }) : (`<button class="btn btn-secondary btn-sm" onclick="sortPanelAddKey('${view}')">+ Add sort column</button>`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.sorting.ui.var.9c1ee43ea2", { defaultValue: "<span style=\"color:var(--dk-faint, #94a3b8);font-size:12px\">All columns added</span>" }) : (`<span style="color:var(--dk-faint, #94a3b8);font-size:12px">All columns added</span>`));
  const footerRight = keys.length
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.sorting.ui.var.b58287fe95", { defaultValue: "<button class=\"btn btn-secondary btn-sm\" onclick=\"sortPanelClearAll('{{p0}}')\">Clear all</button>", p0: view }) : (`<button class="btn btn-secondary btn-sm" onclick="sortPanelClearAll('${view}')">Clear all</button>`))
    : '';

  _sortPanelEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.sorting.html.template.92f6c3b280", { defaultValue: "<div class=\"sort-panel-header\"> <span>Sort by{{p0}}</span> <button class=\"sort-panel-close\" onclick=\"closeSortPanel()\" title=\"Close\"><span class=\"fl-cross\" aria-hidden=\"true\"></span></button> </div> <div class=\"sort-panel-body\">{{p1}}</div> <div class=\"sort-panel-footer\"> {{p2}} <span style=\"flex:1\"></span> {{p3}} </div>", p0: keys.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.sorting.html.template.888cbd9e38", { defaultValue: "<span style=\"color:var(--text-muted);font-weight:400\">({{p0}} active)</span>", p0: keys.length }) : (` <span style="color:var(--text-muted);font-weight:400">(${keys.length} active)</span>`)) : '', p1: keysHtml, p2: footerLeft, p3: footerRight }) : (`
    <div class="sort-panel-header">
      <span>Sort by${keys.length ? ` <span style="color:var(--text-muted);font-weight:400">(${keys.length} active)</span>` : ''}</span>
      <button class="sort-panel-close" onclick="closeSortPanel()" title="Close"><span class="fl-cross" aria-hidden="true"></span></button>
    </div>
    <div class="sort-panel-body">${keysHtml}</div>
    <div class="sort-panel-footer">
      ${footerLeft}
      <span style="flex:1"></span>
      ${footerRight}
    </div>
  `));
}

function sortPanelAddKey(view) {
  const cols = _getSortableColumns(_sortPanelTableId, _sortPanelView);
  const keys = getSortState(view).slice();
  const next = cols.find(c => !keys.some(k => k.col === c.col));
  if (!next) return;
  keys.push({ col: next.col, dir: 'asc' });
  sortState[view] = keys;
  _persistSortState();
  _withScrollPreserved(() => _SORT_RENDER_MAP[view]?.());
  _renderSortPanel();
}

function sortPanelChangeCol(view, idx, newCol) {
  const keys = getSortState(view).slice();
  if (!keys[idx]) return;
  const dup = keys.findIndex((k, i) => k.col === newCol && i !== idx);
  if (dup >= 0) {
    // Swap so we don't get a duplicate column in the chain
    keys[dup] = { ...keys[dup], col: keys[idx].col };
  }
  keys[idx] = { ...keys[idx], col: newCol };
  sortState[view] = keys;
  _persistSortState();
  _withScrollPreserved(() => _SORT_RENDER_MAP[view]?.());
  _renderSortPanel();
}

function sortPanelSetDir(view, idx, dir) {
  const keys = getSortState(view).slice();
  if (!keys[idx]) return;
  keys[idx] = { ...keys[idx], dir };
  sortState[view] = keys;
  _persistSortState();
  _withScrollPreserved(() => _SORT_RENDER_MAP[view]?.());
  _renderSortPanel();
}

function sortPanelMoveKey(view, idx, delta) {
  const keys = getSortState(view).slice();
  const j = idx + delta;
  if (j < 0 || j >= keys.length) return;
  [keys[idx], keys[j]] = [keys[j], keys[idx]];
  sortState[view] = keys;
  _persistSortState();
  _withScrollPreserved(() => _SORT_RENDER_MAP[view]?.());
  _renderSortPanel();
}

function sortPanelRemoveKey(view, idx) {
  const keys = getSortState(view).slice();
  keys.splice(idx, 1);
  sortState[view] = keys;
  _persistSortState();
  _withScrollPreserved(() => _SORT_RENDER_MAP[view]?.());
  _renderSortPanel();
}

function sortPanelClearAll(view) {
  delete sortState[view];
  _persistSortState();
  _withScrollPreserved(() => _SORT_RENDER_MAP[view]?.());
  _renderSortPanel();
}

// ============================================================
// A TABLE INSIDE A TAB, TO THE APP STANDARD (Jun, 26 Dec: "make them pretty and adhere to app standard (banded rows,
// sortable, column width adjust)"). flStdTable(table, view) after the table is drawn: banded rows, headers that sort
// in place through the app's own sort state (toggleSort: the arrows, Shift+click for a second key, kept across
// devices), and column widths (drag a header edge, double-click to fit, saved per view). Never sorted, the rows keep
// the order they were drawn in. A row with a colspan (a divider such as "1% and under: any order") stands only in that
// order; a <tfoot> total never moves. A header with data-nosort, or none of text, doesn't sort. A cell's data-sort is
// its sort value; else its text, as a number when it reads as one ("12.5 %", "−3").
// ============================================================
function _flStdSlug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24); }
function _flStdVal(td) {
  if (!td) return '';
  const raw = td.dataset.sort != null ? td.dataset.sort : td.textContent.trim();
  if (raw === '—' || raw === '–') return '';
  // One number, then no more digits: "12.5 %" is 12.5, "2026-12-09" stays text.
  const n = /^[−\-+]?\s*[$€£¥₹]?\s*\d[\d,]*(\.\d+)?[^\d]*$/.test(raw) ? parseFloat(raw.replace(/[−]/g, '-').replace(/[^0-9.eE+\-]/g, '')) : NaN;
  return Number.isFinite(n) ? n : raw.toLowerCase();
}
function flStdTable(table, view, opts) {
  if (!table || !view || !table.tHead || !table.tHead.rows[0] || !table.tBodies[0]) return;
  opts = opts || {};
  if (!table.id) table.id = 'std-' + view;
  table.classList.add('fl-band', 'resizable-cols', 'fl-std-table');
  table.dataset.stdView = view;
  const ths = [...table.tHead.rows[0].cells], used = new Set();
  ths.forEach((th, i) => {
    let col = th.dataset.col || _flStdSlug(th.textContent) || ('c' + i);
    while (used.has(col)) col += '-' + i;
    used.add(col); th.dataset.col = col;
    const sorts = opts.sort !== false && th.dataset.nosort == null && th.textContent.trim();
    if (sorts && !th.dataset.stdSort) {
      th.dataset.stdSort = '1'; th.classList.add('sortable');
      th.style.cursor = 'pointer'; th.style.userSelect = 'none';
      if (!th.dataset.tip && !th.title) th.dataset.tip = 'Shift+click adds a secondary sort';
      th.addEventListener('click', e => { if (e.target.closest('.col-rh')) return; toggleSort(view, col, e.shiftKey); });
    }
  });
  [...table.tBodies[0].rows].forEach((tr, i) => {
    if (tr.dataset.stdI == null) tr.dataset.stdI = String(i);
    if ([...tr.cells].some(c => c.colSpan > 1)) { tr.dataset.stdBreak = '1'; return; }
    [...tr.cells].forEach((td, j) => { if (ths[j] && !td.dataset.col) td.dataset.col = ths[j].dataset.col; });
  });
  if (typeof _SORT_RENDER_MAP !== 'undefined' && !_SORT_RENDER_MAP[view]) {
    _SORT_RENDER_MAP[view] = () => document.querySelectorAll(`table[data-std-view="${view}"]`).forEach(_flStdResort);
  }
  _flStdResort(table);
  if (opts.resize !== false && typeof enableColResize === 'function') {
    try { if (typeof _renderColWidths === 'function') _renderColWidths(table, view); enableColResize(table, view); } catch (_) {}
  }
}
function _flStdResort(table) {
  const view = table.dataset.stdView, body = table.tBodies[0];
  if (!view || !body) return;
  const keys = typeof getSortState === 'function' ? getSortState(view) : [];
  const all = [...body.rows].concat(table._stdOut || []);
  table._stdOut = [];
  const byDrawn = (a, b) => (+a.dataset.stdI) - (+b.dataset.stdI);
  let rows;
  if (!keys.length) rows = all.sort(byDrawn);
  else {
    const idx = Object.fromEntries([...table.tHead.rows[0].cells].map((th, i) => [th.dataset.col, i]));
    table._stdOut = all.filter(r => r.dataset.stdBreak);
    rows = all.filter(r => !r.dataset.stdBreak).sort((a, b) => {
      for (const { col, dir } of keys) {
        const i = idx[col]; if (i == null) continue;
        const va = _flStdVal(a.cells[i]), vb = _flStdVal(b.cells[i]);
        if (va === vb) continue;
        if (va === '' || vb === '') return va === '' ? 1 : -1;   // blanks last, either way
        const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true });
        if (c) return dir === 'asc' ? c : -c;
      }
      return byDrawn(a, b);
    });
    table._stdOut.forEach(r => r.remove());
  }
  // Already in order: leave the rows alone, so an input inside one keeps its focus.
  if (rows.length !== body.rows.length || rows.some((r, i) => body.rows[i] !== r)) rows.forEach(r => body.appendChild(r));
  [...table.tHead.rows[0].cells].forEach(th => {
    if (!th.dataset.stdSort) return;
    th.querySelectorAll('.th-sort-icon, sup').forEach(x => x.remove());
    const k = keys.findIndex(x => x.col === th.dataset.col);
    th.style.color = k >= 0 ? 'var(--text)' : ''; th.style.fontWeight = k >= 0 ? '700' : '';
    if (k >= 0 && typeof sortIndicatorHtml === 'function') {
      const rh = th.querySelector('.col-rh');
      const html = sortIndicatorHtml(keys[k].dir, keys.length > 1 ? k + 1 : 0);
      if (rh) rh.insertAdjacentHTML('beforebegin', html); else th.insertAdjacentHTML('beforeend', html);
    }
  });
}
// Upgrades every table drawn with data-std="<view>" (data-std-sort="off": banded and resizable only), as tabs draw and
// redraw, so a table only needs the attribute.
function flStdTablesIn(root) {
  (root || document).querySelectorAll('table[data-std]:not([data-std-view])').forEach(t => {
    try { flStdTable(t, t.dataset.std, { sort: t.dataset.stdSort !== 'off' }); } catch (_) {}
  });
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('DOMContentLoaded', () => {
    const c = document.getElementById('content');
    if (!c || typeof MutationObserver !== 'function') return;
    let raf = 0;
    new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; flStdTablesIn(c); }); }).observe(c, { childList: true, subtree: true });
  });
}
