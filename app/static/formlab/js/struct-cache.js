// ============================================================
// STRUCTURE-IMAGE CACHE — durable per-ingredient cover PNGs (IndexedDB)
// ------------------------------------------------------------
// Ingredient cover images (`structureImg`, a base64 PNG fetched from PubChem /
// generated from SMILES) used to live INSIDE the localStorage `formlab_db` blob.
// On large libraries the PNGs pushed the db past the ~5 MB localStorage cap, so
// saveDB threw QuotaExceededError — silently swallowed — and the images never
// persisted: they regenerated on every login.
//
// Now they're kept OUT of the synced/localStorage db (saveDB strips `structureImg`
// before writing) and cached here in IndexedDB (hundreds of MB), keyed by
// ingredient id. At boot we hydrate them back onto db.ingredients[].structureImg
// so the existing synchronous renderers work unchanged. Pro additionally syncs the
// bytes to cloud Storage (see js/pro/index.js) so they follow the user across
// devices; this module is the device-local durable layer (Free + Pro).
// ============================================================

const STRUCT_DB_NAME    = 'formlab_struct_imgs';
const STRUCT_DB_VERSION = 1;
const STRUCT_STORE      = 'covers';

function _structDb() {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(STRUCT_DB_NAME, STRUCT_DB_VERSION);
      req.onupgradeneeded = (e) => {
        const idb = e.target.result;
        if (!idb.objectStoreNames.contains(STRUCT_STORE)) {
          idb.createObjectStore(STRUCT_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    } catch (e) { reject(e); }
  });
}
function _structReq(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror   = () => reject(request.error);
  });
}

// Write/replace one ingredient's cover PNG (data URL). Best-effort — private mode
// or a blocked IndexedDB just means it isn't cached durably (renders this session).
async function structImgPut(id, dataUrl) {
  if (!id || !dataUrl) return false;
  try {
    const idb = await _structDb();
    const tx  = idb.transaction(STRUCT_STORE, 'readwrite');
    await _structReq(tx.objectStore(STRUCT_STORE).put({ id: String(id), dataUrl: dataUrl }));
    return true;
  } catch (e) { console.warn('[struct-cache] put', e); return false; }
}

async function structImgGet(id) {
  if (!id) return null;
  try {
    const idb = await _structDb();
    const r = await _structReq(idb.transaction(STRUCT_STORE, 'readonly').objectStore(STRUCT_STORE).get(String(id)));
    return (r && r.dataUrl) || null;
  } catch (e) { return null; }
}

async function structImgDelete(id) {
  if (!id) return;
  try {
    const idb = await _structDb();
    await _structReq(idb.transaction(STRUCT_STORE, 'readwrite').objectStore(STRUCT_STORE).delete(String(id)));
  } catch (e) { /* ignore */ }
}

// Load every cached cover and apply it onto db.ingredients[].structureImg (for
// ingredients that don't already have one in memory), then re-render so covers
// appear without a re-fetch. Called at boot + after a workspace switch (which
// replaces db.ingredients wholesale). Idempotent.
// Repaint the open view after covers are applied.
//
// This used to call `reRender()` guarded by `typeof reRender === 'function'` —
// which was ALWAYS false. reRender lives inside js/pro/index.js's IIFE, so it is
// not a global, and this file is a classic script that can only see globals. The
// guard therefore swallowed the repaint silently: hydrate wrote covers into
// db.ingredients but the already-painted view kept its ↗ placeholders, so every
// thumbnail looked lost until the user navigated away and back. Worse for Free,
// where pro/index.js never loads and reRender cannot exist at all.
//
// (js/pro/index.js's reRender carries a comment about the same defect one level
// up: it used to test `window.currentView`, which is never set because router.js
// declares it with `let`. Same trap, same silent no-op.)
//
// navigate + currentView ARE reachable here: router.js is a classic script too,
// so its top-level `let` bindings share this global lexical scope as bare
// identifiers. Mirrors Pro's reRender, including the skip-history flag and the
// don't-clobber-an-open-editor guard.
function _structRepaint() {
  try {
    if (typeof navigate !== 'function' || typeof currentView !== 'string') return;
    const ae = document.activeElement;
    if (ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName || '') || ae.isContentEditable)) return;
    const params = (typeof _currentParams !== 'undefined') ? _currentParams : undefined;
    navigate(currentView, params, true);
  } catch (_) { /* repaint is best-effort — never break hydration */ }
}

let _structHydrating = false;
async function structImgHydrate() {
  if (_structHydrating) return;
  if (typeof db === 'undefined' || !db || !Array.isArray(db.ingredients) || !db.ingredients.length) return;
  _structHydrating = true;
  try {
    const idb = await _structDb();
    const all = await _structReq(idb.transaction(STRUCT_STORE, 'readonly').objectStore(STRUCT_STORE).getAll());
    if (!all || !all.length) return;
    const byId = new Map(all.map(r => [r.id, r.dataUrl]));
    let applied = 0;
    for (const ing of db.ingredients) {
      if (ing && ing.id && !ing.structureImg && byId.has(String(ing.id))) {
        ing.structureImg = byId.get(String(ing.id));
        applied++;
      }
    }
    if (applied) _structRepaint();
  } catch (e) { console.warn('[struct-cache] hydrate', e); }
  finally { _structHydrating = false; }
}
