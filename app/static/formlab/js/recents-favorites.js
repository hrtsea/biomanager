var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// RECENTS + FAVORITES
// ------------------------------------------------------------
// Two small, complementary persistence layers, both backed by
// localStorage and both deliberately centralized in their own
// store (not embedded in entity records):
//
//   - Recents: auto-maintained "last N items viewed per entity",
//     populated by a router hook. Powers a Dashboard widget so
//     the user lands back on their last-touched formula / batch /
//     sample / ingredient with zero effort.
//
//   - Favorites: explicit star/pin, toggled per row. Powers a
//     "★ Favorites" filter chip on each list view and a separate
//     Dashboard widget showing all pinned items.
//
// Why localStorage + central store (not isFavorite on each record):
//   1. No data-model migration. Existing records keep their shape.
//   2. Migrates cleanly to a cloud `favorites(user_id, entity,
//      entity_id)` table later (per the cloud schema sketch).
//   3. Recents is intrinsically a session-scoped UX concern — it
//      doesn't belong in the entity table either way.
//
// Entity names are short keys ('formulation', 'ingredient', etc.),
// chosen to match the singular form rather than the db collection
// name. The router maps view names ('formulation-detail') to these
// short keys via _RECENT_VIEW_MAP in router.js.
// ============================================================

// ---- RECENTS ----------------------------------------------

const _RECENT_KEY = 'formlab_recent_items';
const _RECENT_CAP = 24;  // global cap; per-entity slicing happens in recentForEntity()

// Returns the full deduped list, newest first. Each entry is
// { entity: string, id: string, ts: epochMs }. Stored as JSON.
function recentList() {
  try { return JSON.parse(localStorage.getItem(_RECENT_KEY) || '[]'); }
  catch { return []; }
}

// Push a (entity, id) onto the recents. Dedupes — if the pair
// exists already, it's moved to the front. Capped at _RECENT_CAP.
// Called from router.js after every detail-view navigation.
function recentPush(entity, id) {
  if (!entity || !id) return;
  const ts = Date.now();
  let list = recentList();
  list = list.filter(r => !(r.entity === entity && r.id === id));
  list.unshift({ entity, id, ts });
  if (list.length > _RECENT_CAP) list = list.slice(0, _RECENT_CAP);
  try { localStorage.setItem(_RECENT_KEY, JSON.stringify(list)); } catch {}
  // Write-through to the cloud (Pro): per-user, cross-device recents. Best-effort;
  // localStorage stays the offline/Free store. The Pro hook upserts the row with ts.
  try { (typeof window !== 'undefined' ? window.__pro : null)?.onRecent?.(entity, id, ts); } catch (_) {}
}

// Merge cloud recents into the local list — UNION by (entity,id) keeping the most
// recent view time, newest-first, capped. Recents have no "removal" (they age out
// past the cap), so a timestamp union is the correct convergence: every device
// ends up showing the globally most-recent views. The Pro layer seeds local-only
// recents up once so nothing is lost. `rows` = [{ entity, id, ts }].
function recentsApplyCloud(rows) {
  if (!Array.isArray(rows)) return;
  const byKey = new Map();
  const add = (r) => {
    if (!r || !r.entity || !r.id) return;
    const k = r.entity + '\u0000' + r.id;
    const ts = Number(r.ts) || 0;
    const cur = byKey.get(k);
    if (!cur || ts > cur.ts) byKey.set(k, { entity: r.entity, id: String(r.id), ts });
  };
  recentList().forEach(add);
  rows.forEach(add);
  const merged = [...byKey.values()].sort((a, b) => b.ts - a.ts).slice(0, _RECENT_CAP);
  if (JSON.stringify(merged) !== JSON.stringify(recentList())) {
    try { localStorage.setItem(_RECENT_KEY, JSON.stringify(merged)); } catch {}
    if (typeof reRender === 'function') { try { reRender(); } catch (_) {} }
  }
}

// Returns the N most-recent entries (any entity). Resolves each
// entry against db to drop stale references (deleted records).
function recentResolved(limit) {
  const cap = limit || 10;
  const out = [];
  for (const r of recentList()) {
    const rec = _recentResolveOne(r);
    if (rec) out.push({ ...r, record: rec });
    if (out.length >= cap) break;
  }
  return out;
}

// Per-entity recents, deepest-first. Same auto-prune as recentResolved.
function recentForEntity(entity, limit) {
  const cap = limit || 8;
  const out = [];
  for (const r of recentList()) {
    if (r.entity !== entity) continue;
    const rec = _recentResolveOne(r);
    if (rec) out.push({ ...r, record: rec });
    if (out.length >= cap) break;
  }
  return out;
}

// Ids of records sitting in Trash, cascade children included (35q). The prunes
// below ran at every app start and treated those as gone, so a starred record
// that was deleted lost its star and its recents at the next load, and a
// Restore brought it back without them. A record in Trash keeps both; they go
// when it is purged (permanentlyDeleteFromTrash / emptyTrash prune again).
// Pro's favorites and recents are cloud-authoritative, so there a restore
// already got them back on the next sync; this is the Free / local fix.
function _favTrashIds() {
  const out = new Set();
  try {
    ((typeof db !== 'undefined' && db && db.trash) || []).forEach(e => {
      if (!e) return;
      if (e.item && e.item.id != null) out.add(String(e.item.id));
      (e.children || []).forEach(c => { if (c && c.item && c.item.id != null) out.add(String(c.item.id)); });
    });
  } catch (_) {}
  return out;
}

// Drop entries that point at records that are gone for good (not live, not in
// Trash). Safe to call frequently — O(n).
function recentPruneMissing() {
  const trashed = _favTrashIds();
  const list = recentList().filter(r => _recentResolveOne(r) || (r && trashed.has(String(r.id))));
  try { localStorage.setItem(_RECENT_KEY, JSON.stringify(list)); } catch {}
}

// Internal: look up the actual db record an entry points at.
// Returns null if the record has been deleted (so the entry can be
// pruned). Centralizes the entity → db collection mapping.
function _recentResolveOne(r) {
  if (!r || !r.entity || !r.id) return null;
  if (typeof db === 'undefined' || !db) return null;
  const colMap = {
    formulation:       'formulations',
    ingredient:        'ingredients',
    batch:             'batches',
    sample:            'samples',
    test:              'testResults',
    project:           'projects',
    template:          'templates',
    procedureTemplate: 'procedureTemplates',
    parameter:         'parameters',
    equipment:         'equipment',
  };
  const col = colMap[r.entity];
  if (!col || !Array.isArray(db[col])) return null;
  return db[col].find(x => x.id === r.id) || null;
}

// Human label for a record from an entity (used by Dashboard widget).
// Falls back through name → reportName → uid → id so every entity
// type renders something sensible.
function recentDisplayLabel(rec) {
  if (!rec) return '—';
  return rec.name || rec.reportName || rec.uid || rec.id || '—';
}

// Map an entity key to the route used to open its detail page.
// Used by Dashboard widgets to wire each row's click handler.
function recentRouteFor(entity) {
  return ({
    formulation:       'formulation-detail',
    ingredient:        'ingredient-detail',
    batch:             'batch-detail',
    sample:            'sample-detail',
    test:              'test-detail',
    project:           'project-detail',
    template:          'template-detail',
    procedureTemplate: 'procedure-template-detail',
    parameter:         'parameter-detail',
    equipment:         'equipment-detail',
  })[entity] || '';
}

// Short, sentence-case label for an entity. Used in widget headings
// and tooltips.
function recentEntityLabel(entity) {
  return ({
    formulation:       flMsg('ui.col.formula', null, "Formula"),
    ingredient:        flMsg('ui.col.ingredient', null, "Ingredient"),
    batch:             flMsg('ui.col.batch', null, "Batch"),
    sample:            flMsg('ui.col.sample', null, "Sample"),
    test:              flMsg('ui.col.test', null, "Test"),
    project:           flMsg('ui.col.project', null, "Project"),
    template:          flMsg('ui.test.fallback_panel', null, "Test panel"),
    procedureTemplate: flMsg('ui.recfav.step_preset', null, "Step preset"),
    parameter:         flMsg('ui.test.fallback_method', null, "Test method"),
    equipment:         flMsg('ui.col.equipment', null, "Equipment"),
  })[entity] || entity;
}

// ---- FAVORITES --------------------------------------------

const _FAVORITES_KEY = 'formlab_favorites';

// Stored shape: { entity: [id, id, ...] }, ids newest-first.
function favoritesGet() {
  try {
    const parsed = JSON.parse(localStorage.getItem(_FAVORITES_KEY) || '{}');
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch { return {}; }
}
function _favoritesSave(map) {
  try { localStorage.setItem(_FAVORITES_KEY, JSON.stringify(map)); } catch {}
}

function isFavorite(entity, id) {
  const map = favoritesGet();
  return !!(map[entity] && map[entity].includes(id));
}

// Toggle and return the NEW state (true = now favorited).
function toggleFavorite(entity, id) {
  if (!entity || !id) return false;
  const map = favoritesGet();
  if (!map[entity]) map[entity] = [];
  const i = map[entity].indexOf(id);
  let nowOn;
  if (i >= 0) { map[entity].splice(i, 1); nowOn = false; }
  else        { map[entity].unshift(id);  nowOn = true;  }
  _favoritesSave(map);
  // Write-through to the cloud (Pro). localStorage stays the offline/Free store;
  // the Pro hook persists per-user, cross-device + workspace-aware. Best-effort.
  try { (typeof window !== 'undefined' ? window.__pro : null)?.onFavorite?.(entity, id, nowOn); } catch (_) {}
  return nowOn;
}

// Mirror the cloud favorites into the local map — cloud is the source of truth
// for the signed-in user + active workspace, so this REPLACES the local set
// (per entity) with the cloud set. An earlier version UNION-merged and "never
// dropped a local fav", which meant unfavoriting on one machine left the star on
// every other device — the cross-device divergence users reported. The Pro layer
// seeds any local-only stars UP to the cloud once per workspace BEFORE calling
// this, so a user's pre-existing favorites aren't lost by the replace.
// `byEntity` = { entity: [id, ...] } — the complete cloud set for this workspace.
function favoritesApplyCloud(byEntity) {
  if (!byEntity || typeof byEntity !== 'object') return;
  const next = {};
  for (const ent of Object.keys(byEntity)) {
    next[ent] = (Array.isArray(byEntity[ent]) ? byEntity[ent] : []).map(String);
  }
  // Repaint only if the resolved set actually changed (pulls are frequent-ish).
  const flat = (m) => Object.keys(m).sort().flatMap(e => (m[e] || []).map(String).sort().map(id => e + '\u0000' + id));
  const changed = JSON.stringify(flat(favoritesGet())) !== JSON.stringify(flat(next));
  _favoritesSave(next);
  if (changed && typeof reRender === 'function') { try { reRender(); } catch (_) {} }
}


// Drop favorited ids that no longer correspond to a record.
function favoritesPruneMissing() {
  if (typeof db === 'undefined' || !db) return;
  const map = favoritesGet();
  const colMap = {
    formulation: 'formulations', ingredient: 'ingredients',
    batch: 'batches', sample: 'samples',
    test: 'testResults', project: 'projects',
    template: 'templates', procedureTemplate: 'procedureTemplates',
    parameter: 'parameters', equipment: 'equipment',
  };
  let mutated = false;
  const trashed = _favTrashIds();   // a record in Trash keeps its star (35q)
  for (const ent of Object.keys(map)) {
    const col = colMap[ent];
    if (!col || !Array.isArray(db[col])) continue;
    const validIds = new Set(db[col].map(r => r.id));
    const before = map[ent].length;
    map[ent] = map[ent].filter(id => validIds.has(id) || trashed.has(String(id)));
    if (map[ent].length !== before) mutated = true;
  }
  if (mutated) _favoritesSave(map);
}

// Wipe ALL favorites — local store AND the cloud copy (Pro). Used by clean-slate
// actions (wipe / demo load) where pruning isn't enough: a demo reuses stable
// ids, so prune would keep matching stars, and the cloud union would re-add any
// pruned ones on the next pull. Clearing the cloud side too gives a true reset.
function favoritesClearAll() {
  try { localStorage.removeItem(_FAVORITES_KEY); } catch {}
  try { (typeof window !== 'undefined' ? window.__pro : null)?.onFavoritesClear?.(); } catch {}
}

// Wipe ALL recents (the global list + the composition-picker recents).
// Device-local only — no cloud copy to clear.
function recentsClearAll() {
  try { localStorage.removeItem(_RECENT_KEY); } catch {}
  try { localStorage.removeItem('formlab_recent_ingredients'); } catch {}
  try { (typeof window !== 'undefined' ? window.__pro : null)?.onRecentsClear?.(); } catch {}
}

// All favorites resolved to records, grouped by entity. Used by
// the Dashboard "★ Favorites" widget so it can render one section
// per entity type.
function favoritesAllResolved() {
  if (typeof db === 'undefined' || !db) return {};
  const map = favoritesGet();
  const out = {};
  const colMap = {
    formulation: 'formulations', ingredient: 'ingredients',
    batch: 'batches', sample: 'samples',
    test: 'testResults', project: 'projects',
    template: 'templates', procedureTemplate: 'procedureTemplates',
    parameter: 'parameters', equipment: 'equipment',
  };
  for (const ent of Object.keys(map)) {
    const col = colMap[ent];
    if (!col || !Array.isArray(db[col])) continue;
    const recs = map[ent].map(id => db[col].find(r => r.id === id)).filter(Boolean);
    if (recs.length) out[ent] = recs;
  }
  return out;
}

// ---- STAR ICON HELPERS ------------------------------------

// Renders a star toggle that can be dropped into any list-row cell.
// Click is event.stopPropagation'd so the row's own click handler
// (which usually navigates to detail) doesn't fire. After toggle,
// we re-render via _favRefreshCurrentView() so any filter chip
// state stays in sync.
//
// Usage in a row template:
//   <td>${favStarHtml('formulation', f.id)}</td>
function favStarHtml(entity, id) {
  const on = isFavorite(entity, id);
  return `<span class="fav-star${on ? ' fav-on' : ''}" data-entity="${entity}" data-id="${id}" onclick="event.stopPropagation();_favClickHandler(this)" title="${on ? flMsg('ui.recfav.unfavorite', null, "Unfavorite") : flMsg('ui.recfav.add_to_favorites', null, "Add to favorites")}" role="button" aria-pressed="${on ? 'true' : 'false'}">${on ? '★' : '☆'}</span>`;
}

// Click handler for favStarHtml. Toggles state, then refreshes the
// current view so a Favorites filter chip (if active) gets
// re-applied. The refresh is a re-navigate to the same view with
// the same params — keeps history clean (passes _skipHistory=true).
function _favClickHandler(el) {
  const entity = el.dataset.entity;
  const id     = el.dataset.id;
  if (!entity || !id) return;
  const on = toggleFavorite(entity, id);
  // In place (Jun, 2026-10-17: "why i star one row, all rows seem to refresh once"): every star for
  // this record on the page flips, and the view is re-rendered only when what it shows depends on
  // favorites. Re-rendering on every click repainted the whole list for one glyph.
  const q = (v) => String(v).replace(/["\\]/g, '\\$&');
  document.querySelectorAll(`.fav-star[data-entity="${q(entity)}"][data-id="${q(id)}"]`).forEach(s => _favPaintStar(s, on));
  if (_favViewNeedsRefresh()) _favRefreshCurrentView();
}
function _favPaintStar(s, on) {
  s.classList.toggle('fav-on', on);
  s.textContent = on ? '★' : '☆';
  s.title = on ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.recents-favorites.attr.title.5b9c18f2df", { defaultValue: "Unfavorite" }) : ('Unfavorite')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.recents-favorites.attr.title.c7c211ea94", { defaultValue: "Add to favorites" }) : ('Add to favorites'));
  s.setAttribute('aria-pressed', on ? 'true' : 'false');
}
// What a star changes beyond itself: the Dashboard's Favorites widget, and a list showing only
// favorites (each list's "★ Favorites" toolbar filter). Anything else keeps its rows as they are.
function _favViewNeedsRefresh() {
  if (typeof currentView !== 'undefined' && currentView === 'dashboard') return true;
  const flags = [
    typeof _formFavOnly !== 'undefined' && _formFavOnly, typeof _ingFavOnly !== 'undefined' && _ingFavOnly,
    typeof _projFavOnly !== 'undefined' && _projFavOnly, typeof _equipFavOnly !== 'undefined' && _equipFavOnly,
    typeof _tmplFavOnly !== 'undefined' && _tmplFavOnly, typeof _ptmplFavOnly !== 'undefined' && _ptmplFavOnly,
    typeof _paramFavOnly !== 'undefined' && _paramFavOnly,
  ];
  return flags.some(Boolean);
}

// Re-render the current view in place so the star reflects new
// state, the Favorites filter re-evaluates, and Dashboard widgets
// repopulate. Uses navigate(view, params, true) — the true flag
// skips history, so this doesn't pollute the back stack.
function _favRefreshCurrentView() {
  if (typeof navigate !== 'function' || typeof currentView === 'undefined') return;
  navigate(currentView, _currentParams, true);
}
