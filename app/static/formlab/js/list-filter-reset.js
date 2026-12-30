var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// LIST FILTER RESET — what `open_list` clears before it opens a list with its
// own target, and how to put it back.
// ------------------------------------------------------------
// A workflow is re-runnable, so a step's result must not depend on what was
// last clicked in the list it opens. It did: an `open_list` step replaced the
// search box but every saved chip survived — a Formula chip left from last
// week, a KPI tile, "★ Favorites only" — and silently narrowed the rows the
// step asked for, often to none (found 2026-09-21). The assistant's action
// cards run the same handler (_aiApplyOpenList), so they had it too.
//
// So the step starts the list from a clean filter state and applies only what
// it specifies. Those chips are the user's own setup, though, and silently
// wiping them is the other failure: the list says what it cleared, with
// Restore — the pattern Compare Results already uses when something outside
// seeds it (_tcClearedFilters).
//
// Each entry reaches the view's state by bare name: top-level `const` / `let`
// in another classic script are shared global bindings but NOT properties of
// window, so every access is typeof-guarded and written out per view.
// ============================================================

function _lfSnap(o) {
  const s = {};
  Object.keys(o).forEach(k => { s[k] = (o[k] instanceof Set) ? [...o[k]] : o[k]; });
  return s;
}
function _lfRestore(o, snap) {
  Object.keys(snap).forEach(k => {
    if (o[k] instanceof Set) { o[k].clear(); snap[k].forEach(v => o[k].add(v)); }
    else o[k] = snap[k];
  });
}
function _lfClear(o, scalars) {
  Object.keys(o).forEach(k => {
    if (o[k] instanceof Set) o[k].clear();
    else if (scalars && Object.prototype.hasOwnProperty.call(scalars, k)) o[k] = scalars[k];
  });
}
// Human labels for the active filters: [field, label, valueLabel?] triples.
function _lfDescribe(o, fields, scalars) {
  const out = [];
  fields.forEach(([k, label, vl]) => {
    const v = o[k];
    if (v instanceof Set) {
      if (v.size) out.push(`${label}: ${[...v].map(x => vl ? vl(x) : x).join(', ')}`);
    } else if (scalars && Object.prototype.hasOwnProperty.call(scalars, k) && v !== scalars[k]) {
      out.push(`${label}: ${vl ? vl(v) : v}`);
    }
  });
  return out;
}
const _lfName = (coll, dflt) => (id) => {
  if (id === '__none__') return dflt || '(none)';
  const r = (typeof db !== 'undefined' && db && (db[coll] || []).find(x => x && x.id === id));
  return r ? (r.name || r.uid || id) : id;
};
const _LF_FAV = '★ Favorites only';

// One definition per list route. `obj` returns the view's filter object (or
// null when the view's script isn't loaded); `fav` reads / writes its
// favorites-only toggle; `persist` saves where the view saves.
function _lfSetMapEntry(def) {
  return {
    describe() {
      const o = def.obj(); if (!o) return [];
      const out = _lfDescribe(o, def.fields, def.scalars);
      if (def.fav && def.fav.get()) out.push(_LF_FAV);
      if (def.extra) out.push(...def.extra.describe());
      return out;
    },
    snapshot() {
      const o = def.obj();
      return { o: o ? _lfSnap(o) : null, fav: def.fav ? def.fav.get() : null, extra: def.extra ? def.extra.snapshot() : null };
    },
    clear() {
      const o = def.obj(); if (o) _lfClear(o, def.scalars);
      if (def.fav) def.fav.set(false);
      if (def.extra) def.extra.clear();
      if (def.persist) def.persist();
    },
    restore(snap) {
      const o = def.obj(); if (o && snap.o) _lfRestore(o, snap.o);
      if (def.fav && snap.fav != null) def.fav.set(snap.fav);
      if (def.extra && snap.extra != null) def.extra.restore(snap.extra);
      if (def.persist) def.persist();
    },
  };
}

const _LF_STATUS = ['status', 'Status'];
const _LF_REGISTRY = {
  formulations: _lfSetMapEntry({
    obj: () => (typeof _formFilters !== 'undefined' ? _formFilters : null),
    fields: [_LF_STATUS, ['type', 'Type'], ['project', 'Project', _lfName('projects', 'No project')], ['ingredients', 'Contains', _lfName('ingredients')]],
    fav: { get: () => (typeof _formFavOnly !== 'undefined' && _formFavOnly), set: (v) => { if (typeof _formFavOnly !== 'undefined') _formFavOnly = v; } },
    persist: () => { if (typeof _persistFormFilters === 'function') _persistFormFilters(); },
  }),
  ingredients: _lfSetMapEntry({
    obj: () => (typeof _ingFilters !== 'undefined' ? _ingFilters : null),
    fields: [['grade', 'Grade'], ['state', 'State'], ['function', 'Function'], ['class', 'Class'], ['supplier', 'Supplier'],
             ['pictograms', 'Pictogram'], ['frAllergen', 'Fragrance allergen'], ['used', 'Used in formulas'], ['hasSequence', 'Sequence'], ['hasTaxon', 'Taxon']],
    scalars: { used: 'all', hasSequence: 'all', hasTaxon: 'all' },
    fav: { get: () => (typeof _ingFavOnly !== 'undefined' && _ingFavOnly), set: (v) => { if (typeof _ingFavOnly !== 'undefined') _ingFavOnly = v; } },
    persist: () => { if (typeof _persistIngFilters === 'function') _persistIngFilters(); },
  }),
  batches: _lfSetMapEntry({
    obj: () => (typeof _batchFilters !== 'undefined' ? _batchFilters : null),
    fields: [_LF_STATUS, ['formulationId', 'Formula', _lfName('formulations')], ['preparedBy', 'Prepared by']],
    persist: () => { if (typeof _persistBatchFilters === 'function') _persistBatchFilters(); },
  }),
  samples: _lfSetMapEntry({
    obj: () => (typeof _sampleFilters !== 'undefined' ? _sampleFilters : null),
    fields: [_LF_STATUS, ['formulationId', 'Formula', _lfName('formulations')], ['preparedBy', 'Prepared by']],
  }),
  testing: _lfSetMapEntry({
    obj: () => (typeof _testFilters !== 'undefined' ? _testFilters : null),
    fields: [['passfail', 'Pass / fail'], ['lab', 'Lab'], ['performedBy', flMsg('ui.test.performed_by', null, "Performed by")], ['formulationId', 'Formula', _lfName('formulations')]],
    persist: () => { if (typeof _persistTestFilters === 'function') _persistTestFilters(); },
  }),
  templates: _lfSetMapEntry({
    obj: () => (typeof _tmplFilters !== 'undefined' ? _tmplFilters : null),
    fields: [['industry', 'Industry', (x) => x === '__none__' ? 'No industry' : x], ['specCoverage', 'Specs'], ['usage', 'Usage']],
    fav: { get: () => (typeof _tmplFavOnly !== 'undefined' && _tmplFavOnly), set: (v) => { if (typeof _tmplFavOnly !== 'undefined') _tmplFavOnly = v; } },
    persist: () => { if (typeof _persistTmplFilters === 'function') _persistTmplFilters(); },
  }),
  'procedure-templates': _lfSetMapEntry({
    obj: () => (typeof _ptmplFilters !== 'undefined' ? _ptmplFilters : null),
    fields: [['industry', 'Industry'], ['traits', 'Traits']],
    fav: { get: () => (typeof _ptmplFavOnly !== 'undefined' && _ptmplFavOnly), set: (v) => { if (typeof _ptmplFavOnly !== 'undefined') _ptmplFavOnly = v; } },
    persist: () => { if (typeof _persistPtmplFilters === 'function') _persistPtmplFilters(); },
  }),
  projects: _lfSetMapEntry({
    obj: () => (typeof _projFilters !== 'undefined' ? _projFilters : null),
    fields: [_LF_STATUS, ['phase', 'Phase'], ['priority', 'Priority'], ['businessUnit', 'Business unit'], ['site', 'Site'], ['customer', 'Client'], ['lead', 'Lead']],
    fav: { get: () => (typeof _projFavOnly !== 'undefined' && _projFavOnly), set: (v) => { if (typeof _projFavOnly !== 'undefined') _projFavOnly = v; } },
    persist: () => { if (typeof _persistProjFilters === 'function') _persistProjFilters(); },
  }),
  // Parameters and Equipment keep a bare Set (category) plus toggles.
  parameters: _lfSetMapEntry({
    obj: () => null,
    fields: [],
    fav: { get: () => (typeof _paramFavOnly !== 'undefined' && _paramFavOnly), set: (v) => { if (typeof _paramFavOnly !== 'undefined') _paramFavOnly = v; } },
    extra: {
      describe: () => {
        const out = [];
        if (typeof _paramCategoryFilter !== 'undefined' && _paramCategoryFilter.size) out.push('Category: ' + [..._paramCategoryFilter].join(', '));
        if (typeof _paramShowRetired !== 'undefined' && _paramShowRetired) out.push('Including retired');
        return out;
      },
      snapshot: () => ({ cat: (typeof _paramCategoryFilter !== 'undefined') ? [..._paramCategoryFilter] : [], retired: (typeof _paramShowRetired !== 'undefined') ? _paramShowRetired : false }),
      clear: () => { if (typeof _paramCategoryFilter !== 'undefined') _paramCategoryFilter.clear(); if (typeof _paramShowRetired !== 'undefined') _paramShowRetired = false; },
      restore: (s) => { if (typeof _paramCategoryFilter !== 'undefined') { _paramCategoryFilter.clear(); s.cat.forEach(v => _paramCategoryFilter.add(v)); } if (typeof _paramShowRetired !== 'undefined') _paramShowRetired = s.retired; },
    },
  }),
  equipment: _lfSetMapEntry({
    obj: () => null,
    fields: [],
    fav: { get: () => (typeof _equipFavOnly !== 'undefined' && _equipFavOnly), set: (v) => { if (typeof _equipFavOnly !== 'undefined') _equipFavOnly = v; } },
    extra: {
      describe: () => (typeof _equipCategoryFilter !== 'undefined' && _equipCategoryFilter.size) ? ['Category: ' + [..._equipCategoryFilter].join(', ')] : [],
      snapshot: () => (typeof _equipCategoryFilter !== 'undefined') ? [..._equipCategoryFilter] : [],
      clear: () => { if (typeof _equipCategoryFilter !== 'undefined') _equipCategoryFilter.clear(); },
      restore: (s) => { if (typeof _equipCategoryFilter !== 'undefined') { _equipCategoryFilter.clear(); s.forEach(v => _equipCategoryFilter.add(v)); } },
    },
  }),
  // Documents: chips plus a quick-filter tile. The search text (`q`) is the
  // step's own to set, so it is left alone here.
  documents: _lfSetMapEntry({
    obj: () => (typeof _docLibFilter !== 'undefined' ? _docLibFilter : null),
    fields: [['types', 'Type'], ['fmts', 'Format'], ['expiries', 'Expiry']],
    extra: {
      describe: () => (typeof _docLibKpi !== 'undefined' && _docLibKpi) ? ['Tile: ' + _docLibKpi] : [],
      snapshot: () => (typeof _docLibKpi !== 'undefined') ? _docLibKpi : null,
      clear: () => { if (typeof _docLibKpi !== 'undefined') _docLibKpi = null; },
      restore: (s) => { if (typeof _docLibKpi !== 'undefined') _docLibKpi = s; },
    },
  }),
};
// Inventory, Materials, Finished goods and Suppliers share one list engine:
// its KPI tiles and facet chips live per view in _invState(cfg).
['inventory', 'materials', 'finished-goods', 'suppliers', 'clients', 'shipments', 'locations'].forEach(route => {
  const st = () => {
    if (typeof _invCfgFor !== 'function' || typeof _invState !== 'function') return null;
    const cfg = _invCfgFor(route);
    return cfg ? _invState(cfg) : null;
  };
  _LF_REGISTRY[route] = {
    describe() {
      const s = st(); if (!s) return [];
      const out = [];
      if (s.kpi && s.kpi.size) out.push('Tile: ' + [...s.kpi].join(', '));
      Object.keys(s.facets || {}).forEach(f => { const v = s.facets[f]; if (v && v.size) out.push(`${f}: ${[...v].join(', ')}`); });
      return out;
    },
    snapshot() {
      const s = st(); if (!s) return null;
      const facets = {};
      Object.keys(s.facets || {}).forEach(f => { facets[f] = [...s.facets[f]]; });
      return { kpi: [...(s.kpi || [])], facets };
    },
    clear() {
      const s = st(); if (!s) return;
      if (s.kpi) s.kpi.clear();
      Object.keys(s.facets || {}).forEach(f => s.facets[f].clear());
    },
    restore(snap) {
      const s = st(); if (!s || !snap) return;
      if (s.kpi) { s.kpi.clear(); snap.kpi.forEach(k => s.kpi.add(k)); }
      Object.keys(snap.facets).forEach(f => {
        if (!s.facets[f]) s.facets[f] = new Set();
        s.facets[f].clear(); snap.facets[f].forEach(v => s.facets[f].add(v));
      });
    },
  };
});

// Snapshot, describe and clear a list's filters before a step opens it.
// Returns { route, snap, labels } — labels empty when nothing was active.
function flListFiltersReset(route) {
  const e = _LF_REGISTRY[route];
  if (!e) return null;
  let labels = [], snap = null;
  try { labels = e.describe(); snap = e.snapshot(); } catch (_) { return null; }
  if (!labels.length) return { route, snap, labels };
  try { e.clear(); } catch (_) {}
  return { route, snap, labels };
}

// Put them back and repaint the list if it is still on screen.
function flListFiltersRestore(cleared) {
  const e = cleared && _LF_REGISTRY[cleared.route];
  if (!e || !cleared.snap) return;
  try { e.restore(cleared.snap); } catch (_) {}
  try {
    if (typeof currentView !== 'undefined' && currentView === cleared.route && typeof navigate === 'function') {
      // Same view + same params is an in-place refresh (no history entry).
      navigate(cleared.route, (typeof _currentParams !== 'undefined') ? _currentParams : undefined);
    }
  } catch (_) {}
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.list-filter-reset.message.toast.1e48c71eea", { defaultValue: "✓ Filters restored." }) : ('✓ Filters restored.')));
}

// The notice: what was cleared, and the way back.
function flListFiltersNotice(cleared) {
  if (!cleared || !cleared.labels || !cleared.labels.length || typeof toast !== 'function') return;
  const n = cleared.labels.length;
  // 15 s (the toast cap) rather than length-based: the Restore action has to
  // stay reachable while the user looks at the list it just changed.
  const el = toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.list-filter-reset.message.toast.f7c357907a", { defaultValue: "Cleared {{p0}} saved filter{{p1}} so the list shows what was asked for: {{p2}}", p0: n, p1: n === 1 ? '' : 's', p2: cleared.labels.join(' · ') }) : (`Cleared ${n} saved filter${n === 1 ? '' : 's'} so the list shows what was asked for: ${cleared.labels.join(' · ')}`)), 'info', { duration: 15000 });
  if (!el || typeof document === 'undefined') return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'toast-action';
  btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.list-filter-reset.text.assigned.8e90538515", { defaultValue: "Restore" }) : ('Restore'));
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    flListFiltersRestore(cleared);
    const x = el.querySelector('.toast-close'); if (x) x.click();
  });
  const close = el.querySelector('.toast-close');
  el.insertBefore(btn, close || null);
}
