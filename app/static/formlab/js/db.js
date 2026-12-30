var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// DATA MODEL / DB
// ============================================================
// TWO on-device stores (2026-07-05) — "local is just local":
//   • DB_KEY        'formlab_db'        — the DEVICE library: FREE data AND Pro
//                                         LOCAL (no-sync) mode. One and the same —
//                                         Local mode is simply Free's on-device
//                                         library with cloud sync paused, so a Pro
//                                         user in Local mode sees exactly the data
//                                         they had as Free (nothing to re-load).
//   • DB_KEY_CLOUD  'formlab_db_cloud'  — Pro CLOUD cache: a TEMP mirror of the
//                                         server workspace (deleted on sign-out,
//                                         re-pulled on login).
// Free and Pro-Cloud used to SHARE `formlab_db` (Free's data cloned onto the cloud
// on sign-in, and vice versa) — the CLOUD is what got its own key to fix that. The
// device library never needed splitting: Free and Pro-Local ARE the same on-device
// data. (An earlier `formlab_db_local` split just made Local look empty — retired.)
//
// db.js is the single source of truth for WHICH store is live (loadDB/saveDB/seed/
// storage-meter all agree). Store selection is the ONE place core reads the tier —
// the `fv_tier` cookie + the Local-mode flag decide Cloud vs on-device. (Feature-
// gating still NEVER checks tier; that invariant holds.)
const DB_KEY = 'formlab_db';
// Pro starts in the cloud. Local mode (sync off) is a choice for the tab that
// made it: it survives that tab's reloads (the sessionStorage mark) but a new
// tab or a browser restart opens the cloud workspace again. It used to stick to
// the device, so a Pro user could come back days later, or switch accounts,
// and land in Local without noticing (Jun, 2026-09-29). Runs before the first
// activeDbKey() so the store is chosen after the reset.
const LOCAL_TAB_MARK = 'formlab_pro_local_tab';
// Decided ONCE, when the tab opens, from this tab's own sessionStorage mark,
// and never re-read. The old flag was one localStorage key for the whole
// browser, read live: turning Local on in one tab silently switched every
// other open tab too (its saves went into the Local store, its edits stopped
// reaching the cloud — 2026-09-29). A mode change reloads the tab anyway.
// A fresh sign-in always starts in the cloud.
let _flLocalAtBoot = false;
try {
  if (sessionStorage.getItem('fv_fresh_login') === '1') sessionStorage.removeItem(LOCAL_TAB_MARK);
  _flLocalAtBoot = sessionStorage.getItem(LOCAL_TAB_MARK) === '1';
  // The shared flag is kept only for anything still reading it.
  if (_flLocalAtBoot) localStorage.setItem('formlab_pro_local_mode', '1');
  else if (localStorage.getItem('formlab_pro_local_mode') === '1') localStorage.removeItem('formlab_pro_local_mode');
} catch (_) {}
function flIsLocalMode() { return _flLocalAtBoot; }
const DB_KEY_CLOUD = 'formlab_db_cloud';
const DB_KEY_LOCAL = 'formlab_db_local';   // retired — kept only so old references resolve
// Cloud or on-device is ALSO decided once, when the tab opens (17y — Jun,
// 2026-10-06). It was read live from the fv_tier cookie, which is one per
// browser: opening TTLab Free in another tab ("Continue to TTLab Free" or
// /free sets fv_tier=free) silently moved this signed-in Pro tab onto the Free
// store. Its next save wrote the cloud workspace's mirror over the Free tab's
// on-device library, its edits stopped landing in its own cache, and the Free
// tab's saves raised "Another browser tab changed TTLab data" here. Same
// class as the Local-mode flag (2026-09-29). Every in-app tier change reloads
// the tab (sign-in, sign-out, the no-session drop, "use Free instead"); the one
// that doesn't — an unpaid account shown the paywall — now stays on the cloud
// store behind it instead of writing into the Free one.
const _flCloudAtBoot = (() => {
  try { return /(?:^|;\s*)fv_tier=pro(?:\s*;|\s*$)/.test(document.cookie || ''); } catch (_) { return false; }
})();
function activeDbKey() {
  try {
    // Pro Local mode → the shared on-device library (same as Free). Checked FIRST so
    // a Pro user (fv_tier=pro) who flips to Local reads their device data, not cloud.
    if (_flLocalAtBoot) return DB_KEY;
    // Pro Cloud → the temp server-mirror cache (decided at tab start, above).
    if (_flCloudAtBoot) return DB_KEY_CLOUD;
    // Free → the on-device library.
    return DB_KEY;
  } catch (_) { return DB_KEY; }
}

// ---- One-slot "restore point" before a destructive action -------------------
// A user-initiated wipe / import / demo-load replaces or clears data with no
// built-in undo. captureRestorePoint() snapshots the live data (what saveDB
// writes) first so the action is reversible from Settings → Data ("Restore previous
// data"). Best-effort: if serialization or quota fails, the snapshot is skipped
// and the action still proceeds (never blocks). Restore reuses applyDataset() —
// the same faithful path Import uses — and re-diverges from cloud, so a Pro user
// then Publishes to push the restored data back up. One slot only: each new
// destructive action overwrites the previous restore point.
const RESTORE_KEY = 'formlab_restore_point';           // legacy localStorage slot (migrated away)
const RESTORE_IDB = 'formlab-restore';
const RESTORE_STORE = 'slot';

// The snapshot is a full copy of the db blob — MBs. It used to live in
// localStorage next to the db itself, which meant a workspace over ~2.5 MB could
// not save at all once a restore point existed: the snapshot ate the headroom the
// next setItem() needed, so every save threw QuotaExceededError and the on-disk
// copy silently went stale. It lives in IndexedDB now, the same call js/backups.js
// already makes for its rolling snapshots ("too big to keep several copies in
// localStorage"). `_rpMeta` mirrors the label/date in memory so getRestorePoint()
// can stay synchronous for the Settings card.
let _rpMeta = null;
function _rpIdb() {
  return new Promise((resolve, reject) => {
    let req; try { req = indexedDB.open(RESTORE_IDB, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(RESTORE_STORE)) idb.createObjectStore(RESTORE_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function _rpPut(rec) {
  return _rpIdb().then(idb => new Promise((res, rej) => {
    const tx = idb.transaction(RESTORE_STORE, 'readwrite');
    tx.objectStore(RESTORE_STORE).put(rec, 'current');
    tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error);
  }));
}
function _rpGet() {
  return _rpIdb().then(idb => new Promise((res, rej) => {
    const tx = idb.transaction(RESTORE_STORE, 'readonly');
    const r = tx.objectStore(RESTORE_STORE).get('current');
    r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error);
  }));
}
function _rpDel() {
  return _rpIdb().then(idb => new Promise((res) => {
    const tx = idb.transaction(RESTORE_STORE, 'readwrite');
    tx.objectStore(RESTORE_STORE).delete('current');
    tx.oncomplete = () => res(true); tx.onerror = () => res(false);
  })).catch(() => false);
}

// Load the slot's metadata at boot (and migrate any legacy localStorage slot off
// the quota-constrained store). Fire-and-forget: the Settings card re-renders.
function initRestorePoint() {
  try {
    const legacy = localStorage.getItem(RESTORE_KEY);
    if (legacy) {
      localStorage.removeItem(RESTORE_KEY);   // free the space FIRST — that is the whole point
      try {
        const rec = JSON.parse(legacy);
        if (rec && typeof rec.blob === 'string') {
          _rpMeta = { label: rec.label || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.ui.object.623793d7b2", { defaultValue: "a data action" }) : ('a data action')), savedAt: rec.savedAt || 0, key: rec.key || '' };
          return _rpPut(rec).catch(() => { _rpMeta = null; });
        }
      } catch (_) { /* unparseable legacy slot — dropped, space reclaimed */ }
    }
  } catch (_) {}
  return _rpGet().then(rec => {
    _rpMeta = (rec && typeof rec.blob === 'string')
      ? { label: rec.label || 'a data action', savedAt: rec.savedAt || 0, key: rec.key || '' } : null;
  }).catch(() => { _rpMeta = null; });
}

// Returns whether a snapshot COULD be taken, synchronously — callers warn the
// user before a wipe when it can't. The blob is read here (sync) and written to
// IDB fire-and-forget, so callers never need to await before replacing data.
function captureRestorePoint(label) {
  try {
    // The live data, not the localStorage copy: past ~5 MB that copy is stale or missing while
    // saves carry on in IndexedDB, and Undo brought back old data or nothing (found 11-05).
    const blob = serializeDb();
    const rec = { v: 2, label: String(label || 'a data action'), savedAt: Date.now(), key: activeDbKey(), blob: blob };
    _rpMeta = { label: rec.label, savedAt: rec.savedAt, key: rec.key };
    _rpPut(rec).catch(e => {
      if (typeof console !== 'undefined') console.warn('[restore] capture skipped', e);
      _rpMeta = null;
    });
    return true;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[restore] capture skipped', e);
    _rpMeta = null;
    return false;
  }
}

// Can a wipe/import/demo-load be undone right now? False when IndexedDB, where the
// snapshot goes, isn't working: the caller must say the action has NO backup. A full
// localStorage doesn't matter here.
function canCaptureRestorePoint() {
  try { return typeof indexedDB !== 'undefined' && !_dbIdbFailed; } catch (_) { return false; }
}
// Synchronous by design — the Settings card renders inline. Reads the in-memory
// mirror that initRestorePoint()/captureRestorePoint() keep in step with IDB.
// Only a snapshot of the store in use counts: restoreRestorePoint refuses a
// snapshot from the other store (cloud vs Local), so offering it here put an
// "Undo Add Large DOE demo?" on Local storage whose Restore could only refuse.
// Not cleared — switching back to that store offers it again.
function getRestorePoint() {
  if (!_rpMeta) return null;
  try { if (_rpMeta.key && _rpMeta.key !== activeDbKey()) return null; } catch (_) {}
  return { label: _rpMeta.label, savedAt: _rpMeta.savedAt };
}
// Async now that the blob lives in IDB. Callers await it (data.js).
async function restoreRestorePoint() {
  try {
    const rec = await _rpGet();
    if (!rec || typeof rec.blob !== 'string') return false;
    // Only restore into the SAME store the snapshot was taken from. The cloud
    // store (formlab_db) and the local-only store (formlab_db_local) are separate;
    // restoring a cloud snapshot while in local-only mode (or vice versa) would
    // write it into the wrong store. If the mode changed since capture, refuse.
    if (rec.key && rec.key !== activeDbKey()) {
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.49f33ca78f", { defaultValue: "That backup was taken in a different storage mode — switch back to restore it." }) : ('That backup was taken in a different storage mode — switch back to restore it.')));
      return false;
    }
    applyDataset(JSON.parse(rec.blob));   // same path as Import → faithful round-trip + re-diverge
    // sync-exempt: bulk local replace. applyDataset() fires __pro.onBulkReplace()
    // which marks the device diverged from cloud; the user Publishes to push it
    // back. Not a per-entity edit, so there's no per-entity sync hook — same
    // model as wipe / import / demo-load.
    saveDB();
    await clearRestorePoint();            // consume the slot
    return true;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[restore] restore failed', e);
    return false;
  }
}
function clearRestorePoint() { _rpMeta = null; return _rpDel(); }
// True when the current db holds user records worth snapshotting before a
// destructive replace (skip capturing a restore point over an empty/default db).
function dbHasUserData() {
  try { return recordTotal(db) > 0; } catch (_) { return false; }
}

// Does a wholesale replace (demo load / import) from HERE reach the shared cloud
// workspace? Answered by the Pro module, which alone knows the session, the role
// and whether local mode is on — see __pro.wouldPublishBulkReplace.
//
// Why every destructive confirm must consult this as well as dbHasUserData():
// the local count answers "is there anything on this DEVICE to lose?", but an
// owner's bulk replace auto-publishes. With an empty local store — a fresh
// device, a cleared browser, or a first pull that failed on a flaky connection —
// the local count is 0, the confirm is skipped, and a full cloud workspace is
// replaced with no prompt and no restore point (captureRestorePoint snapshots
// the local blob, so there is nothing for it to save either).
// False on Free, in Local mode, for non-owners, and whenever Pro isn't loaded.
function bulkReplaceHitsCloud() {
  try {
    return !!(typeof window !== 'undefined' && window.__pro
      && typeof window.__pro.wouldPublishBulkReplace === 'function'
      && window.__pro.wouldPublishBulkReplace());
  } catch (_) { return false; }
}

// ============================================================
// DEMO MANIFESTS — "Remove demo data"
// ------------------------------------------------------------
// A demo load is currently one-way: the only ways out are loading another demo,
// restoring the single undo slot, or wiping everything. So a Pro user who loads
// the Showcase to evaluate TTLab has no clean way to get their workspace back
// to their own work — which makes "explore the demo" a bigger commitment than it
// looks, and is the real reason replace-vs-additive felt like it mattered.
//
// Each loader records WHICH ids it created. Removal then deletes exactly those,
// leaving anything the user made afterwards untouched.
//
// Two capture modes, because id diffing alone is wrong for a replace: the demos
// use DETERMINISTIC ids (`ing-doe-0`), so loading the same demo twice would diff
// to an empty set and the manifest would claim the demo added nothing.
//   'replace' — applyDataset() wiped everything, so every id present is the demo's
//   'add'     — diff against a snapshot taken before the load
// ── What counts as a "record" ────────────────────────────────────────────────
// One definition, because there used to be five copies of a seven-entry list
// (backups.js _BK_COUNT_KEYS, two blocks in views/data.js, _cloudBackupPut, and
// dbHasUserData) and they all omitted the same six collections: equipment, test
// methods, step presets, inventory lots, notebook entries and DOE designs.
//
// That undercount had teeth. dbHasUserData() gates captureRestorePoint(), so a
// workspace holding an imported method + equipment library and nothing else read
// as EMPTY: no snapshot taken before a wipe or demo load, and no undo card after.
// The demo-load confirm had the same hole — it itemised what you were about to
// lose and silently left out the libraries.
//
// [key, singular, plural]. Order is display order.
const RECORD_COLLECTIONS = [
  ['projects',           'project',        'projects'],
  ['ingredients',        'ingredient',     'ingredients'],
  ['formulations',       'formula',        'formulas'],
  ['batches',            'batch',          'batches'],
  ['samples',            'sample',         'samples'],
  ['testResults',        'test result',    'test results'],
  ['templates',          'test panel',     'test panels'],
  ['parameters',         'test method',    'test methods'],
  ['equipment',          'equipment item', 'equipment'],
  ['lots',               'inventory lot',  'inventory lots'],
  ['procedureTemplates', 'step preset',    'step presets'],
  ['notebookEntries',    'notebook entry', 'notebook entries'],
  ['doeDesigns',         'DOE design',     'DOE designs'],
];
const RECORD_KEYS = RECORD_COLLECTIONS.map(function (r) { return r[0]; });
// Non-zero counts keyed by collection. `src` is any db-shaped object.
function recordCounts(src) {
  const out = {};
  if (!src) return out;
  RECORD_KEYS.forEach(k => { const a = src[k]; if (Array.isArray(a) && a.length) out[k] = a.length; });
  return out;
}
function recordTotal(src) {
  return Object.values(recordCounts(src)).reduce((a, b) => a + b, 0);
}
function recordLabel(key, n) {
  const row = RECORD_COLLECTIONS.find(r => r[0] === key);
  if (!row) return key;
  return n === 1 ? row[1] : row[2];
}

const DEMO_COLLECTIONS = [
  'projects', 'ingredients', 'formulations', 'batches', 'samples', 'testResults',
  'templates', 'parameters', 'equipment', 'lots', 'procedureTemplates',
  'notebookEntries', 'doeDesigns',
];

function demoIdSnapshot() {
  const out = {};
  DEMO_COLLECTIONS.forEach(c => { out[c] = (db[c] || []).map(r => r && r.id).filter(Boolean); });
  return out;
}

// Queue the workspace-settings push. Anything that rides that JSONB blob rather
// than the per-record entity engine (custom units, import formats, lot strategy,
// the demo manifests) has to say so explicitly — a db.* write plus saveDB() does
// not sync on its own.
function _proSettingsChanged() {
  try { const p = (typeof window !== 'undefined') ? window.__pro : null;
        if (p && typeof p.onSettingsChanged === 'function') p.onSettingsChanged(); } catch (_) {}
}

// Record that a demo's manifest was dropped, and when. Synced with the
// manifests so a pull merging an older copy of the list can't bring it back
// (see pullSettings); a later load of the same key is newer and wins.
function demoMarkRemoved(key) {
  if (!key) return;
  if (!db.demoRemovals || typeof db.demoRemovals !== 'object') db.demoRemovals = {};
  db.demoRemovals[key] = now();
}

// Call AFTER applyDataset()/creation, BEFORE saveDB().
function recordDemoLoad(key, label, opts) {
  // Link name-only test-method and instrument references to their library
  // records NOW. Otherwise the next load's migrations do it — re-stamping every
  // such record, and until then removal can't see the link (a QC-series report
  // naming "pH" did not protect the Showcase's pH method). Methods minted here
  // are new since `before`, so they join this demo's manifest.
  try { if (typeof _migrateParameterLibrary === 'function') _migrateParameterLibrary(db); } catch (e) { console.warn('[demo] method link', e); }
  try { if (typeof _migrateEquipment === 'function') _migrateEquipment(db); } catch (e) { console.warn('[demo] equipment link', e); }
  try {
    opts = opts || {};
    const before = opts.before || null;               // required for mode 'add'
    // An additive demo can be loaded AGAIN — all three offer "add another copy" —
    // and each copy's records are just as much this dataset's. So the entry for a
    // key UNIONS the copies instead of being replaced by the newest one: replacing
    // it left the earlier copy in the workspace with nothing describing it and no
    // Remove button, which is exactly the state that stranded 163 QC records
    // (found 2026-09-21). Ids a "Remove & reload" already deleted are harmless —
    // demoRemovalPlan filters the manifest against the records actually present.
    const prior = (opts.mode === 'add') ? (db.demoLoads || []).find(d => d && d.key === key) : null;
    const ids = {};
    DEMO_COLLECTIONS.forEach(c => {
      const now_ = (db[c] || []).map(r => r && r.id).filter(Boolean);
      const fresh = (opts.mode === 'add' && before)
        ? now_.filter(id => (before[c] || []).indexOf(id) < 0)
        : now_;
      const list = prior ? [...new Set([...((prior.ids || {})[c] || []), ...fresh])] : fresh;
      if (list.length) ids[c] = list;
    });
    // A replace destroyed whatever earlier demos had left, so their manifests are
    // stale — drop them rather than leave entries pointing at nothing.
    const keep = (opts.mode === 'add') ? (db.demoLoads || []).filter(d => d && d.key !== key) : [];
    if (opts.mode !== 'add') (db.demoLoads || []).forEach(d => { if (d && d.key !== key) demoMarkRemoved(d.key); });
    db.demoLoads = keep.concat([{ key, label, loadedAt: now(), ids }]);
    // The caller saves; this queues the workspace-blob push so the manifest
    // reaches the other devices that can see these records.
    _proSettingsChanged();
  } catch (e) { if (typeof console !== 'undefined') console.warn('[demo] manifest', e); }
  // Demo-engagement beacon (once/browser/key) — every demo load routes through
  // here, so this one call covers all datasets. Softer than activation; the
  // internal-traffic filter drops dev loads. Separate try: analytics must never
  // affect the manifest write above.
  // opts.silent: the load was not the visitor's choice, so it is not engagement.
  // Only the Tour's automatic seed uses it (js/tour.js flTourSeedIfNeeded): it
  // fired on every tour open and was 9 of the 14 "Loaded a demo" events for
  // 2026-09-26..29. A demo a visitor loads by hand still counts, even in the Tour.
  if (!(opts && opts.silent)) {
    try { if (typeof flDemo === 'function') flDemo(key); } catch (_) {}
  }
  // The "Add" loaders leave Settings → Data open, which kept showing the
  // pre-load state (no tab dot, no "is loaded · Remove" card, the Add button
  // still primary) until it was reopened (Jun, 2026-09-29). Redraw it once the
  // loader has saved; a no-op when the page isn't on screen.
  // The page that is open shows the new records too (Jun, 2026-10-08: an open
  // Ingredients list read "(0)" after a demo load until it was opened again):
  // the page under the Data tools when they are in a dialog, or any page when a
  // pack is loaded from the console. The Tour seeds its own sandbox and is left alone.
  if (typeof setTimeout === 'function') setTimeout(() => {
    try {
      const dataPage = (typeof _dataViewRefreshIfOpen === 'function') && _dataViewRefreshIfOpen() && (typeof _dataViewTarget === 'undefined' || _dataViewTarget === 'content');
      if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
      if (!dataPage && typeof window !== 'undefined' && !window.__flTour && typeof navigate === 'function' && typeof currentView === 'string' && currentView) {
        navigate(currentView, (typeof _currentParams !== 'undefined') ? _currentParams : undefined, true);
      }
    } catch (_) {}
  }, 0);
}

// loadDemoAdditive(), the shared plumbing every additive demo loader calls,
// lives in js/views/data.js next to _demoSyncSnapshot/_demoSyncNewRecords —
// see it there.

// Which OTHER records point at a given record: target collection → [[source
// collection, source record → ids it references]]. Read both ways: backwards to
// find who uses a demo record (so the user's work keeps it), forwards to find
// what a kept record needs (so it keeps that too). Deleting a demo formulation
// that a user's batch references would otherwise cascade the batch away, or
// leave it pointing at nothing.
const _DEMO_NB_COLL = {   // notebook entityType → collection
  project: 'projects', ingredient: 'ingredients', formulation: 'formulations', batch: 'batches',
  sample: 'samples', test: 'testResults', testResult: 'testResults', lot: 'lots',
  equipment: 'equipment', template: 'templates', parameter: 'parameters',
};
const _nbRef = (coll) => ['notebookEntries', n => (n && _DEMO_NB_COLL[n.entityType] === coll) ? [n.entityId] : []];
let _demoLotDraws = {};   // batchId → lot ids it drew stock from (the movement ledger); set per plan
// Some records name a test method or instrument without its id until the next
// load's library migration links them (the QC-series demo's measurements carry
// only `parameter: "pH"`). Resolve those by name, the way that migration does,
// or a demo's removal deletes methods another demo's reports still use.
let _demoParamByName = new Map(), _demoEquipByKey = new Map();
const _demoLc = (s) => String(s || '').trim().toLowerCase();
const _paramRef = (id, name) => id || _demoParamByName.get(_demoLc(name)) || null;
const _equipRef = (i) => i && (i.equipmentId || _demoEquipByKey.get(_demoLc(i.name) + '|' + _demoLc(i.model)) || null);
// A formula's steps name ingredients and sub-formulas too (step.ingredientIds / subFormulaIds, a batch's
// stepsOverride the same), and a saved version keeps the composition and steps it had then. Removing a demo
// deleted a run formula the user's step still named, and ones older versions of the user's formulas nested, so a
// Restore brought back rows pointing at nothing (28 Oct, Jun's Large DOE cleanup).
const _demoStepIds = (steps, key) => (Array.isArray(steps) ? steps : []).flatMap(st => (st && Array.isArray(st[key])) ? st[key] : []);
const _demoVerSnap = (v) => (v && v.snapshot) || {};
const _DEMO_REFS = {
  ingredients:  [['formulations', f => (f.composition || []).map(r => r && r.ingredientId).concat(_demoStepIds(f.steps, 'ingredientIds'))],
                 ['batches',      b => _demoStepIds(b.stepsOverride, 'ingredientIds')],
                 ['formulaVersions', v => (_demoVerSnap(v).composition || []).map(r => r && r.ingredientId).concat(_demoStepIds(_demoVerSnap(v).steps, 'ingredientIds'))],
                 ['lots',         l => [l.ingredientId]],
                 _nbRef('ingredients')],
  // Sub-formula rows carry the child in `formulationId` (js/nesting.js). This
  // read `subFormulationId`, which nothing writes, so a user formula nesting a
  // demo formula never protected it.
  formulations: [['batches',      b => [b.formulationId].concat(_demoStepIds(b.stepsOverride, 'subFormulaIds'))],
                 ['samples',      s => [s.formulationId]],
                 ['formulations', f => (f.composition || []).map(r => r && (r.formulationId || r.subFormulationId)).concat(_demoStepIds(f.steps, 'subFormulaIds'))],
                 ['formulaVersions', v => (_demoVerSnap(v).composition || []).map(r => r && (r.formulationId || r.subFormulationId)).concat(_demoStepIds(_demoVerSnap(v).steps, 'subFormulaIds'))],
                 _nbRef('formulations')],
  batches:      [['samples',      s => [s.batchId]], _nbRef('batches')],
  samples:      [['testResults',  t => [t.sampleId]], _nbRef('samples')],
  testResults:  [_nbRef('testResults')],
  projects:     [['formulations', f => [f.projectId]],
                 ['batches',      b => [b.projectId]],
                 ['doeDesigns',   d => [d.projectId]],
                 ['notebookEntries', n => [n.projectId].concat(n && n.entityType === 'project' ? [n.entityId] : [])]],
  templates:    [['testResults',  t => [t.templateId]], _nbRef('templates')],
  // Panels too (35x): removing a demo trashed a method the user's own panel used.
  parameters:   [['testResults',  t => (t.measurements || []).map(m => m && _paramRef(m.parameterId, m.parameter || m.name))],
                 ['templates',    t => (t.parameters || []).map(r => r && _paramRef(r.parameterId, r.name || r.parameter))],
                 ['doeDesigns',   d => [d.responseId]],
                 _nbRef('parameters')],
  // A batch that drew stock from a demo lot needs that lot for its history.
  lots:         [['batches',      b => _demoLotDraws[b.id] || []], _nbRef('lots')],
  // Everything that can link equipment (35w): the report-level field was the
  // only check, so removing a demo trashed equipment the user's own formulas,
  // batches, methods, panels, presets and readings still used.
  equipment:    [['testResults',  t => [t.instrumentId, t.equipmentId].concat((t.measurements || []).flatMap(m => m ? [m.equipmentId, ...(m.alsoUsed || []).map(x => x && x.equipmentId)] : []))],
                 ['parameters',   p => [p.equipmentId]],
                 ['templates',    t => (t.instruments || []).map(_equipRef)],
                 ['procedureTemplates', t => [t.equipmentId].concat((t.equipmentList || []).map(e => e && e.equipmentId), (t.instruments || []).map(_equipRef))],
                 ['formulations', f => (f.steps || []).flatMap(st => [st && st.equipmentId].concat(((st && st.equipmentList) || []).map(e => e && e.equipmentId)))],
                 ['batches',      b => [b.equipmentUsedId].concat((b.equipmentUsedList || []).map(e => e && e.equipmentId),
                                    (b.stepsOverride || []).flatMap(st => [st && st.equipmentId].concat(((st && st.equipmentList) || []).map(e => e && e.equipmentId))))],
                 _nbRef('equipment')],
};

// The record a source belongs to, for "is this the demo's own reference": a saved version is part of its formula,
// so a demo formula's own history never protects another demo record.
const _demoSrcOf = (srcColl, src) => (srcColl === 'formulaVersions') ? ['formulations', src && src.formulationId] : [srcColl, src && src.id];

// An edit this close to ANY demo load or removal may be the app's own work (the
// library bootstrap links methods and equipment across demos), so it doesn't
// make a demo record the user's.
const _DEMO_EDIT_GRACE_MS = 120000;

// Dry run. Returns what removal WOULD do, so the confirm can state it honestly
// instead of promising a number it might not hit.
//
// A demo record STAYS when:
//   'used'   — the user's own work references it
//   'edited' — the user changed it after the load (it's theirs now)
//   'needed' — a record that stays depends on it (its formula's ingredients, a
//              sample's batch and formula, a report's panel and methods, …),
//              followed to the end so nothing kept points at something deleted
// and it is HANDED OVER (stays, joins their manifests) when only other loaded
// demos use it — removing the last of them takes it out. Demos share records:
// an additive load reuses an id that already exists (Showcase and Bread + Paint
// both ship proj-paint / ing-tio2), and the library bootstrap links later demos
// to an earlier one's methods and equipment.
function demoRemovalPlan(key) {
  const man = (db.demoLoads || []).find(d => d && d.key === key);
  if (!man) return null;
  const owned = {};                                   // coll -> Set of this demo's ids
  DEMO_COLLECTIONS.forEach(c => { owned[c] = new Set((man.ids || {})[c] || []); });
  const others = (db.demoLoads || []).filter(d => d && d.key !== key);
  const ownersOf = (coll, id) => others.filter(d => ((d.ids || {})[coll] || []).indexOf(id) >= 0).map(d => d.key);
  _demoLotDraws = {};
  (db.stockMovements || []).forEach(m => {
    if (m && m.batchId && m.lotId) (_demoLotDraws[m.batchId] = _demoLotDraws[m.batchId] || []).push(m.lotId);
  });
  _demoParamByName = new Map();
  (db.parameters || []).forEach(p => { if (p && p.name && !_demoParamByName.has(_demoLc(p.name))) _demoParamByName.set(_demoLc(p.name), p.id); });
  _demoEquipByKey = new Map();
  (db.equipment || []).forEach(e => { if (e && e.name) { const k = _demoLc(e.name) + '|' + _demoLc(e.model); if (!_demoEquipByKey.has(k)) _demoEquipByKey.set(k, e.id); } });

  const byId = {};                                    // coll -> Map(id -> record), this demo's present records
  DEMO_COLLECTIONS.forEach(c => { byId[c] = new Map((db[c] || []).filter(r => r && owned[c].has(r.id)).map(r => [r.id, r])); });
  const why = new Map();                              // 'coll:id' -> 'used' | 'edited' | 'needed'
  const handTo = new Map();                           // 'coll:id' -> Set of other demo keys
  const keep = (c, id, reason) => { const k = c + ':' + id; if (!why.has(k)) why.set(k, reason); handTo.delete(k); };
  const hand = (c, id, keys) => {
    const k = c + ':' + id;
    if (why.has(k)) return false;
    const set = handTo.get(k) || new Set();
    const before = set.size;
    keys.forEach(x => set.add(x));
    handTo.set(k, set);
    return set.size > before;
  };

  // 1. Edited by a PERSON since the load — `editedAt`, never updatedAt: load-time
  // repairs and migrations bump updatedAt on records nobody touched (see
  // _markEdited). The quiet windows and the future-stamp check stay as a guard.
  const loadT = Date.parse(man.loadedAt || '') || 0;
  const quiet = others.map(d => Date.parse(d.loadedAt || '') || 0)
    .concat(Object.values(db.demoRemovals || {}).map(t => Date.parse(t) || 0)).filter(Boolean);
  // A stamp ahead of now is the dataset's own, not the user's: a real edit is
  // stamped with the current time. No shipped dataset does this any more (the
  // Test Results demo dated reports into 2027 until 38u; test/demo-no-future-
  // stamps.test.js holds the line), but workspaces that loaded it before still
  // carry those stamps, as can an imported file from a skewed clock.
  const nowT = Date.now();
  DEMO_COLLECTIONS.forEach(c => byId[c].forEach((r, id) => {
    const t = Date.parse(r.editedAt || '') || 0;
    if (!loadT || t <= loadT + _DEMO_EDIT_GRACE_MS || t > nowT + _DEMO_EDIT_GRACE_MS) return;
    if (quiet.some(q => Math.abs(t - q) <= _DEMO_EDIT_GRACE_MS)) return;
    keep(c, id, 'edited');
  }));

  // 2. Referenced from outside this demo: the user's work, or another demo's.
  DEMO_COLLECTIONS.forEach(c => (_DEMO_REFS[c] || []).forEach(([srcColl, get]) => {
    (db[srcColl] || []).forEach(src => {
      if (!src) return;
      const [oc, oid] = _demoSrcOf(srcColl, src);
      if (owned[oc] && owned[oc].has(oid)) return;   // demo → same demo is fine
      const refs = (get(src) || []).filter(id => id && byId[c].has(id));
      if (!refs.length) return;
      const by = ownersOf(oc, oid);
      refs.forEach(id => { if (!by.length) keep(c, id, 'used'); else hand(c, id, by); });
    });
  }));

  // 3. Follow what the staying records depend on, until nothing changes. A kept
  // record's needs are kept; a handed-over record's needs go with it.
  let changed = true;
  while (changed) {
    changed = false;
    DEMO_COLLECTIONS.forEach(c => (_DEMO_REFS[c] || []).forEach(([srcColl, get]) => {
      if (!byId[srcColl]) return;
      byId[srcColl].forEach((src, srcId) => {
        const sk = srcColl + ':' + srcId;
        const kept = why.has(sk), handed = handTo.get(sk);
        if (!kept && !handed) return;
        (get(src) || []).forEach(id => {
          if (!id || !byId[c].has(id)) return;
          const k = c + ':' + id;
          if (kept) { if (!why.has(k)) { keep(c, id, 'needed'); changed = true; } }
          else if (hand(c, id, [...handed])) changed = true;
        });
      });
    }));
  }

  const remove = {}, kept = [], handoff = [];
  let removeN = 0;
  DEMO_COLLECTIONS.forEach(c => {
    const del = [];
    byId[c].forEach((r, id) => {
      const k = c + ':' + id, name = r.name || r.uid || r.id;
      if (why.has(k)) kept.push({ coll: c, id, name, why: why.get(k) });
      else if (handTo.has(k)) handoff.push({ coll: c, id, name, to: [...handTo.get(k)] });
      else del.push(id);
    });
    if (del.length) { remove[c] = del; removeN += del.length; }
  });
  return { key, label: man.label, loadedAt: man.loadedAt, remove, removeN, kept, keptN: kept.length, handoff, handoffN: handoff.length };
}

// Is any of this demo's data actually still in the workspace? A manifest can
// outlive its records — a cloud wipe, a bulk delete, a Trash purge — and a
// manifest pointing at nothing must not read as "loaded": it lit the tab dot,
// hid the Add button and refused an Add with "Remove it first" while no Remove
// card existed (nothing to remove), a dead end (found 2026-09-23).
function demoIsLive(key) {
  const plan = demoRemovalPlan(key);
  return !!plan && (plan.removeN + plan.keptN + (plan.handoffN || 0)) > 0;
}

// Delete order: dependents first, so nothing is orphaned mid-run and the core
// delete functions' own cascades never fire on something we still need.
const _DEMO_DELETE_ORDER = [
  'testResults', 'samples', 'batches', 'doeDesigns', 'formulations', 'lots',
  'ingredients', 'templates', 'parameters', 'equipment', 'procedureTemplates',
  'notebookEntries', 'projects',
];
// Go through the CORE delete functions, never a raw splice: they push to trash,
// cascade children and mark the row for cloud tombstoning. Splicing would drop
// the record locally and leave it alive in the cloud, to be pulled back later.
const _DEMO_DELETE_FN = {
  testResults: 'deleteTestResult', samples: 'deleteSample', batches: 'deleteBatch',
  doeDesigns: 'deleteDoeDesign', formulations: 'deleteFormulation', lots: 'deleteLot',
  ingredients: 'deleteIngredient', templates: 'deleteTemplate', parameters: 'deleteParameter',
  equipment: 'deleteEquipment', projects: 'deleteProject',
  procedureTemplates: 'deleteProcedureTemplate', notebookEntries: 'deleteNotebookEntry',
};

function removeDemoData(key) {
  const plan = demoRemovalPlan(key);
  if (!plan) return null;
  let deleted = 0, failed = 0;
  // One save at the end, not one per record (see flHoldSaves).
  flHoldSaves(() => _DEMO_DELETE_ORDER.forEach(coll => {
    const ids = plan.remove[coll] || [];
    const fnName = _DEMO_DELETE_FN[coll];
    const fn = (typeof window !== 'undefined') ? window[fnName] : null;
    ids.forEach(id => {
      // Re-check presence: an earlier collection's cascade may already have taken it.
      if (!(db[coll] || []).some(r => r && r.id === id)) { deleted++; return; }
      if (typeof fn === 'function') { try { fn(id); deleted++; } catch (_) { failed++; } }
      else { db[coll] = (db[coll] || []).filter(r => !r || r.id !== id); deleted++; }
    });
  }));
  const movesDropped = _demoDropStockMovements(plan.remove.ingredients || []);
  // The RECORDS are deleted through the core delete functions above, each of
  // which tombstones for the cloud via _proHook (see _DEMO_DELETE_FN and the note
  // above it). The manifest itself now travels too, in the workspace_settings
  // blob (pushSettings / pullSettings) rather than as an entity.
  //
  // It used to be deliberately device-local, on the reasoning that "syncing the
  // manifest would let one device's removed state erase the other's record of
  // what it still holds". That worry does not survive contact with the records:
  // they are WORKSPACE-wide, so a manifest describing them belongs to the
  // workspace, and a removal here deletes them for everyone. Keeping it local
  // meant the only affordance for removing workspace-wide records lived on
  // whichever device happened to load them — Jun's cloud workspace ended up
  // holding 166 demo-qc-* records with an empty manifest and no way to remove
  // them (2026-09-21). The pull MERGES by key so a demo loaded on another device
  // is never dropped, and a stale entry pointing at deleted records is harmless:
  // demoRemovalPlan returns removeN 0 and the card does not render.
  // Shared records another demo still uses move into that demo's manifest.
  plan.handoff.forEach(h => h.to.forEach(k => {
    const d = (db.demoLoads || []).find(x => x && x.key === k);
    if (!d) return;
    d.ids = d.ids || {};
    const list = d.ids[h.coll] || (d.ids[h.coll] = []);
    if (list.indexOf(h.id) < 0) list.push(h.id);
  }));
  db.demoLoads = (db.demoLoads || []).filter(d => d && d.key !== key);
  demoMarkRemoved(key);
  saveDB();
  _proSettingsChanged();
  return { deleted, failed, kept: plan.keptN, handedOff: plan.handoffN, movesDropped };
}

// The stock ledger of the ingredients a demo removal just took (54i). Their
// movements stayed behind, pointing at lots and batches that were gone (32 for
// Showcase), and kept syncing; deleting a demo batch even added reversals to
// them. Runs AFTER the records go, so those reversals are caught too. A
// movement stays when its ingredient is still here (its balance is base plus
// ledger, so taking one would shift a shared ingredient's stock), or when it
// is tied to a batch, lot or sample that is still here. The Trash copies are
// rebased onto the balance they show, so a Restore reads the same without the
// ledger. Returns how many went.
function _demoDropStockMovements(ingIds) {
  const gone = new Set((ingIds || []).filter(id => !(db.ingredients || []).some(i => i && i.id === id)));
  if (!gone.size || !Array.isArray(db.stockMovements)) return 0;
  const has = (coll, id) => !!id && (db[coll] || []).some(r => r && r.id === id);
  const drop = db.stockMovements.filter(m => m && gone.has(m.ingredientId)
    && !has('batches', m.batchId) && !has('lots', m.lotId) && !has('samples', m.sampleId));
  if (!drop.length) return 0;
  const ids = new Set(drop.map(m => m.id));
  db.stockMovements = db.stockMovements.filter(m => !(m && ids.has(m.id)));
  drop.forEach(m => _proHook('stockMovement', 'delete', { id: m.id }));
  (db.trash || []).forEach(e => [{ type: e && e.type, item: e && e.item }].concat((e && e.children) || []).forEach(c => {
    const it = c && c.item;
    if (!it) return;
    if (c.type === 'ingredient' && gone.has(it.id) && _stockNum(it.stockBase) != null) {
      const v = _stockNum(it.stockOnHand); it.stockBase = v == null ? 0 : v; delete it.stockBaseFrom;
    } else if (c.type === 'lot' && gone.has(it.ingredientId) && _stockNum(it.qtyBase) != null) {
      it.qtyBase = _stockNum(it.qtyRemaining) || 0; delete it.qtyBaseFrom;
    }
  }));
  return drop.length;
}

// The line appended to a replace confirm when the destruction will publish.
// Says the two things the local counts cannot: it leaves this device, and the
// numbers above are the device's, not the workspace's.
function cloudReplaceWarning() {
  return flMsg('ui.db.cloud_warning', null, "\n\nThis workspace SYNCS TO THE CLOUD and you are its owner — the replacement is published to the shared cloud workspace, replacing it for everyone in it. The counts above are what is on THIS device; the cloud may hold more.");
}

// ============================================================
// PRO EXTENSION HOOKS
// ------------------------------------------------------------
// TTLab is one codebase that runs both tiers. Free uses the core
// modules below (js/db.js + js/views/*) and ends here. Pro users
// additionally load js/pro/index.js — that module sets window.__pro
// with implementations for any of the hooks below, and core's
// optional-chained calls start firing for real.
//
// Two unbreakable rules to keep this simple:
//   1. Core code (this file + js/views/*) never reads fv_tier or
//      asks "am I Pro?". It only calls window.__pro?.xxx?.(). If
//      __pro is undefined (Free), every hook is a silent no-op.
//   2. Pro features COMPOSE on top of core. They never rewrite core
//      logic. Cloud sync wraps mutations via onMutation. Multi-user
//      adds UI via the still-to-come __pro.renderCollabAvatars hook.
//      Audit trail listens to onMutation. None of them modify
//      createIngredient / saveDB / etc.
//
// Hook contract (Pro side fills these in):
//   onMutation(entity, action, data)  fires after every persisted
//                                     CRUD. Cloud sync queues each
//                                     event for replay to the server.
//   onSignout()                       fires when "Switch account"
//                                     runs. Pro should flush the
//                                     sync queue + clear tokens.
//   onAuthError(err)                  fires when refresh fails.
//                                     Pro should redirect to /signin/.
//   getCurrentUser()                  returns {id,email,tier} or null.
//                                     Free returns null → core renders
//                                     "TTLab Free" in the sidebar.
//   syncStatus()                      returns {lastSyncAt, queueDepth,
//                                     online}. Sidebar uses it to show
//                                     "Synced 2m ago" or "Offline".
//
// Adding a new hook = one line here + one site in core that calls
// it. Adding a new entity to onMutation = one _proHook() call in
// the entity's create/update/delete.
// ============================================================
function _proHook(entity, action, data) {
  if (typeof _formlab_stale_tab !== 'undefined' && _formlab_stale_tab) return;   // stale tab: never queue under the other account's session
  try {
    const pro = (typeof window !== 'undefined') ? window.__pro : null;
    if (pro && typeof pro.onMutation === 'function') { pro.onMutation(entity, action, data); return; }
    // The Pro layer (js/pro/index.js) is injected AFTER the core scripts, so a
    // hook fired during boot — the load-time library migrations in loadDB() —
    // used to vanish: the record stayed local-only and every other device saw
    // a dangling reference. Buffer it; the Pro layer drains the buffer once the
    // session (and its viewer / diverged gates) is known.
    if (typeof window !== 'undefined') (window._proHookPending = window._proHookPending || []).push([entity, action, data]);
  }
  catch (e) { console.warn('[__pro.onMutation]', e); }
}
function getCurrentUser() {
  try { return (typeof window !== 'undefined' ? window.__pro : null)?.getCurrentUser?.() ?? null; }
  catch (e) { console.warn('[__pro.getCurrentUser]', e); return null; }
}
function syncStatus() {
  try { return (typeof window !== 'undefined' ? window.__pro : null)?.syncStatus?.() ?? { lastSyncAt: null, queueDepth: 0, online: true }; }
  catch (e) { console.warn('[__pro.syncStatus]', e); return { lastSyncAt: null, queueDepth: 0, online: true }; }
}
function onAuthError(err) {
  try { (typeof window !== 'undefined' ? window.__pro : null)?.onAuthError?.(err); }
  catch (e) { console.warn('[__pro.onAuthError]', e); }
}

// Toggles the sidebar. On desktop this swaps between expanded and the
// 48px icon-only mode; on mobile (≤768px) the same call slides the
// fixed-position drawer in/out and pairs with a backdrop overlay.
function toggleSidebar() {
  const sb = document.getElementById('sidebar');
  const isMobile = window.matchMedia('(max-width: 768px)').matches;
  if (isMobile) {
    const open = sb.classList.toggle('mobile-open');
    document.body.classList.toggle('sidebar-open', open);
    return;
  }
  const btn = sb.querySelector('.sidebar-toggle');
  const collapsed = sb.classList.toggle('collapsed');
  if (btn) {
    btn.textContent = collapsed ? '›' : '‹';
    btn.title = collapsed ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.attr.title.2064293db6", { defaultValue: "Expand sidebar" }) : ('Expand sidebar')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.attr.title.e90eb6936f", { defaultValue: "Collapse sidebar" }) : ('Collapse sidebar'));
  }
  localStorage.setItem('formlab_sidebar_collapsed', collapsed ? '1' : '');
  _flSyncRailTitles(collapsed);
  if (collapsed) _flInstallRailTips(); else _flRailHide();
}

/* ── Collapsed-rail labels ──────────────────────────────────────────────────
 * At 48px every nav item is an unlabelled glyph, and the browser's own tooltip
 * is the wrong instrument for a column of them: it waits ~1s before the first
 * one, and then waits AGAIN for every icon you move to. Reading down a rail of
 * 20 icons that way is unusable.
 *
 * So: one shared bubble that follows the pointer down the rail. It costs the
 * usual delay ONCE on entry, and after that re-labels instantly for as long as
 * the pointer stays inside the sidebar — which is exactly how a rail is read,
 * scanning up and down rather than landing on one target. Leaving the sidebar
 * closes it and re-arms the delay.
 *
 * The native tooltip has to be suppressed while this is up, or both appear.
 * `title` is moved to `data-fl-title` and put back on expand, so nothing is
 * lost for expanded mode, for screen readers (aria-label carries it) or if
 * this code never runs.
 */
var _flRailTip = null, _flRailTimer = null, _flRailArmed = false;

function _flRailTipEl() {
  if (_flRailTip && document.body.contains(_flRailTip)) return _flRailTip;
  _flRailTip = document.createElement('div');
  _flRailTip.id = 'fl-rail-tip';
  _flRailTip.setAttribute('role', 'tooltip');
  document.body.appendChild(_flRailTip);
  return _flRailTip;
}

/* The label for a rail target. Prefers the stashed title, then aria-label, then
 * the element's own text — nav items keep their words in the DOM at font-size 0,
 * so textContent is a reliable last resort. */
function _flRailLabel(el) {
  var t = el.getAttribute('data-fl-title') || el.getAttribute('title') || el.getAttribute('aria-label');
  if (!t) {
    // textContent would weld the count badge onto the name — "Formulas2",
    // "Equipment4". Walk the direct children and skip the badge instead.
    t = '';
    el.childNodes.forEach(function (n) {
      if (n.nodeType === 3) { t += n.textContent; return; }
      if (n.nodeType === 1 && !n.classList.contains('nav-count')) t += n.textContent;
    });
    t = t.replace(/\s+/g, ' ').trim();
  }
  return t.replace(/\s*\(.*\)\s*$/, '');    // "Account (TTLab Free)" → "Account"
}

function _flRailShow(el) {
  var sb = document.getElementById('sidebar');
  if (!sb || !sb.classList.contains('collapsed')) return;
  var label = _flRailLabel(el);
  if (!label) return;
  var tip = _flRailTipEl();
  tip.textContent = label;
  tip.classList.add('on');
  // Vertically centred on the target, just clear of the rail. Clamped so the
  // first and last items don't render half off-screen.
  var r = el.getBoundingClientRect();
  var top = r.top + r.height / 2 - tip.offsetHeight / 2;
  top = Math.max(6, Math.min(top, window.innerHeight - tip.offsetHeight - 6));
  tip.style.left = Math.round(r.right + 10) + 'px';
  tip.style.top = Math.round(top) + 'px';
  _flRailArmed = true;                       // subsequent targets re-label instantly
}

function _flRailHide() {
  clearTimeout(_flRailTimer);
  _flRailArmed = false;
  if (_flRailTip) _flRailTip.classList.remove('on');
}

function _flInstallRailTips() {
  var sb = document.getElementById('sidebar');
  if (!sb || sb.__flRailTips) return;
  sb.__flRailTips = true;
  var SEL = '.nav-item, .sidebar-account, .sidebar-toggle, .sidebar-scan, .sidebar-ai, .pro-ws-selector, .pro-sync-status';
  sb.addEventListener('mouseover', function (e) {
    if (!sb.classList.contains('collapsed')) return;
    var el = e.target.closest ? e.target.closest(SEL) : null;
    if (!el || !sb.contains(el)) return;
    // Inside a popup the items are labelled already — a bubble there is noise.
    if (e.target.closest('.sidebar-account-popup')) return;
    clearTimeout(_flRailTimer);
    if (_flRailArmed) _flRailShow(el);                                  // instant
    else _flRailTimer = setTimeout(function () { _flRailShow(el); }, 450);
  });
  // Only leaving the SIDEBAR disarms — moving between icons inside it must not,
  // or every step down the rail would pay the delay again.
  sb.addEventListener('mouseleave', _flRailHide);
  sb.addEventListener('mousedown', _flRailHide);   // a click has its own feedback
  window.addEventListener('blur', _flRailHide);
}

/* Native tooltips off while the rail bubble owns labelling, and back on when
 * the sidebar expands. */
function _flSyncRailTitles(collapsed) {
  var sb = document.getElementById('sidebar');
  if (!sb) return;
  sb.querySelectorAll('.nav-item, .sidebar-account, .sidebar-scan, .sidebar-ai, .sidebar-toggle').forEach(function (el) {
    if (collapsed) {
      var t = el.getAttribute('title');
      if (t === null) t = el.getAttribute('data-fl-tt');   // under the pointer: utils.js's tooltip holds it there
      if (t !== null) { el.setAttribute('data-fl-title', t); el.removeAttribute('title'); el.removeAttribute('data-fl-tt'); }
    } else {
      var d = el.getAttribute('data-fl-title');
      if (d !== null) { el.setAttribute('title', d); el.removeAttribute('data-fl-title'); }
    }
  });
}

function closeMobileSidebar() {
  const sb = document.getElementById('sidebar');
  sb?.classList.remove('mobile-open');
  document.body.classList.remove('sidebar-open');
}

// Toggle the small popup above the sidebar account button. Popup is
// position: fixed (so it can escape #sidebar's overflow: hidden); we
// anchor its left/bottom to the button's bounding rect each time it
// opens, so it stays glued to the button across sidebar resizes,
// collapses, and window resizes.
function toggleAccountMenu() {
  const popup = document.getElementById('account-popup');
  const btn = document.getElementById('account-btn');
  if (!popup) return;
  const opening = !popup.classList.contains('open');
  popup.classList.toggle('open');
  if (opening && btn) {
    const rect = btn.getBoundingClientRect();
    popup.style.left = `${Math.max(8, rect.left)}px`;
    popup.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 6)}px`;
  }
}

// "Switch account" — clears the fv_tier routing cookie (and the
// future Pro cookies fv_uid / fv_refresh, defensively, even though
// they shouldn't exist on Free) and bounces back to /signin/. The
// next visit to localhost:60000/ will see no cookie and re-route to
// signin, exactly like a first-time visitor.
//
// Local lab data in IndexedDB / localStorage stays put — the user's
// formulations, ingredients, batches, etc. are still on this device
// when they return. The cookie is purely a routing hint.
function signoutAndGoSignin() {
  // Pro hook — give the loaded Pro module a chance to revoke its refresh
  // token, flush any pending sync queue, and tear down its WebSocket. The
  // Pro module is expected to RESOLVE (not return a promise) before we
  // clear cookies; if it throws we still proceed, because the user's
  // intent here is "get me out" — losing a queue entry is preferable to
  // stranding them on a half-signed-in screen.
  let _serverSignout = null;
  try { _serverSignout = (typeof window !== 'undefined' ? window.__pro : null)?.onSignout?.(); }
  catch (e) { console.warn('[__pro.onSignout]', e); }
  // Explicit sign-out is a clean-slate / hand-off intent — drop the saved
  // last-view so the next login starts on the Dashboard, not a half-open record.
  // (A session that merely EXPIRED never comes through here, so it still restores.)
  if (typeof clearLastView === 'function') clearLastView();
  // ...and drop Analyze/filter view-state that references entities, so a signed-in
  // session never inherits the Free (or another account's) filters. This path is
  // both sign-OUT and the Free "Sign In" button (index.html: signoutAndGoSignin →
  // /signin), so it covers the reported Free-explore → log-in case. Full reload
  // below re-inits the view modules from the now-cleared state.
  if (typeof clearAnalyzeViewState === 'function') clearAnalyzeViewState();
  // Belt-and-braces clear on both `/` and bare-path scope, since the
  // cookie could theoretically be set with either Path attribute by
  // older versions of the routing code.
  ['fv_tier', 'fv_uid', 'fv_refresh'].forEach(name => {
    document.cookie = name + '=; Path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  });
  // Wait (briefly) for the server to end this session before leaving the page.
  // Navigating at once cancelled that request, so the session stayed alive on
  // the server: every sign-out, idle timeout and account switch left a row in
  // Settings → Security's session list (Jun had dozens, 2026-10-05).
  const go = () => location.replace('/signin/');
  if (_serverSignout && typeof _serverSignout.then === 'function') {
    Promise.race([_serverSignout, new Promise(r => setTimeout(r, 2500))]).then(go, go);
  } else go();
}

// Free → Sign In (Jun, 1 Nov; BUGS.md BUG-008's leftover). The same clean hand-off as a sign-out (no saved view or
// Free filters carried in, the routing cookies cleared), but there is no session to end, and the accounts saved on this
// device and "Remember me" stay: a session that expired lands on Free, and its owner is signing back in, not asking to
// be forgotten (signoutAndGoSignin wipes both, rightly, for a Log out).
function goSigninFromFree() {
  if (typeof clearLastView === 'function') clearLastView();
  if (typeof clearAnalyzeViewState === 'function') clearAnalyzeViewState();
  ['fv_tier', 'fv_uid', 'fv_refresh'].forEach(name => {
    document.cookie = name + '=; Path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  });
  location.replace('/signin/');
}
// The account menu's one button: Log out with a live session (Pro, or a Free account), else Sign In.
function flAccountAction() {
  const b = document.body;
  if (b && (b.classList.contains('signed-in') || b.classList.contains('free-account'))) return signoutAndGoSignin();
  return goSigninFromFree();
}

document.addEventListener('click', (e) => {
  const popup = document.getElementById('account-popup');
  if (!popup || !popup.classList.contains('open')) return;
  if (e.target.closest('#account-btn') || e.target.closest('#account-popup')) return;
  popup.classList.remove('open');
});

(function initSidebar() {
  document.addEventListener('DOMContentLoaded', () => {
    const sb = document.getElementById('sidebar');
    if (!sb) return;
    if (localStorage.getItem('formlab_sidebar_collapsed')) {
      sb.classList.add('collapsed');
      const tog = sb.querySelector('.sidebar-toggle');
      if (tog) tog.textContent = '›';
      // Boot straight into collapsed: same two steps toggleSidebar() does, or
      // the rail would have no labels until the user collapsed it by hand once.
      _flSyncRailTitles(true);
      _flInstallRailTips();
    }
    // On mobile, auto-close the drawer whenever the user navigates via
    // a nav item — the existing onclick handlers fire first, this runs
    // after as a cleanup. We listen on the nav container so we don't
    // need to know about every nav-item ahead of time.
    sb.querySelector('nav')?.addEventListener('click', (e) => {
      if (e.target.closest('.nav-item') && window.matchMedia('(max-width: 768px)').matches) {
        closeMobileSidebar();
      }
    });
  });
})();

(function initSidebarResize() {
  const STORAGE_KEY = 'formlab_sidebar_width';
  const MIN_W = 148; // roughly where the longest sidebar label ("Data Actions") fits
  const MAX_W = 400;

  document.addEventListener('DOMContentLoaded', () => {
    const sb      = document.getElementById('sidebar');
    const resizer = document.getElementById('sidebar-resizer');
    if (!sb || !resizer) return;

    // Restore saved width
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) document.documentElement.style.setProperty('--sidebar-width', saved + 'px');

    let startX, startW;

    resizer.addEventListener('mousedown', e => {
      if (sb.classList.contains('collapsed')) return;
      e.preventDefault();
      startX = e.clientX;
      startW = sb.offsetWidth;
      sb.classList.add('resizing');
      resizer.classList.add('dragging');

      function onMove(e) {
        const w = Math.min(MAX_W, Math.max(MIN_W, startW + e.clientX - startX));
        document.documentElement.style.setProperty('--sidebar-width', w + 'px');
      }
      function onUp() {
        sb.classList.remove('resizing');
        resizer.classList.remove('dragging');
        localStorage.setItem(STORAGE_KEY, sb.offsetWidth);
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });
})();

function defaultDB() {
  return {
    version: 1,
    projects: [],
    ingredients: [],
    formulations: [],
    batches: [],
    samples: [],
    testResults: [],
    templates: [],
    parameters: [],      // Test Methods library — canonical, shared parameter
                         // definitions referenced by panels + measurements via
                         // parameterId. See _migrateParameterLibrary().
    equipment: [],       // Equipment / instruments library — canonical gear
                         // referenced by panel/step-preset instruments[] (via
                         // equipmentId) + Test Methods. See _migrateEquipment().
    stockMovements: [],  // Append-only inventory log: each entry is a delta
                         // applied to an ingredient's stockOnHand. See
                         // recordStockMovement() in db.js. Tier 1+2 scope.
    lots: [],            // Tier 3 lot tracking: received batches of an
                         // ingredient with their own qtyRemaining. See lot CRUD
                         // below + js/inventory-lots.js. Optional per ingredient.
    suppliers: [],       // Supplier / manufacturer entities (traceability Phase
                         // 2a). Name strings on ingredients/sources/lots stay as
                         // display fallback; supplierId/manufacturerId point here.
    clients: [],         // Client records (Team Phase 1, docs/team/CLIENTS_DESIGN.md).
                         // project.customer stays as the display name;
                         // project.clientId points here. js/clients.js.
    attachments: [],     // [{ id, testResultId, fileName, fileType, fileSize, dataUrl, uploadedAt }]
    savedCompares: [],   // [{ id, name, createdAt, mode, aggregation, orientation, filters, selectionIds }] — Phase 2D snapshots
    doeDesigns: [],      // Saved DOE designs — the RECIPE for a batch of runs, not
                         // the runs themselves. Before this existed, Generate stamped
                         // only doeDesign/doeMixture on each formulation and threw the
                         // factor ranges, constraints, model, run budget, seed and
                         // D-efficiency away, so a design could never be reproduced or
                         // audited. See createDoeDesign() below + js/views/assembler-doegen.js.
    assembler: { filterFormulationIds: [], hiddenCols: [], cellOverrides: {}, customRows: [] },
    colConfig: {},
    customUnits: {},
    // Lot auto-consume strategy (Phase 3): how batch/sample consumption draws
    // from an ingredient's lots — 'fefo' (default) | 'fifo' | 'off'. Workspace-
    // level; rides the settings blob for Pro cloud sync (like customUnits).
    lotStrategy: 'fefo',
    // Default TARGET shelf life (months) for stability verdicts when a formula
    // sets none. Workspace-level; rides the settings blob like lotStrategy.
    defaultShelfLifeMonths: null,
    uidHighWater: {},    // highest UID number per prefix ever purged: never reissued (genUid, 35l)
    uidRetiredChildren: {},   // purged child-UID suffixes per parent ('BATCH-001.': ['2']) (genChildUid, 35o)
    // Entitlement / tier state — scaffolding for the eventual Free→Pro→Team
    // →Enterprise tiers (see docs/TIERING_AND_CLOUD_SYNC.md). No feature is
    // gated on this yet; today every install is an unrestricted local 'free'.
    entitlement: { tier: 'free', seats: 1, expiresAt: null, source: 'local', email: null, grandfathered: false },
  };
}

// Swap in a freshly built dataset (demo / seed / import / wipe) WITHOUT
// discarding account-level state that isn't part of a dataset. The loaders
// build a fresh object and used to do `db = {...}` directly, which dropped the
// Pro `entitlement` (silently downgrading the Pro UI to Free until the next
// page reload) plus any top-level key the literal omitted. Preserve the
// entitlement + custom units carried by the live session, then backfill every
// key the canonical shape guarantees so `db` matches a fresh loadDB().
// S2-6 (security review, 5 Nov 2026): a backup or import from before a project was restricted must not lift its wall when
// it's republished. Every project restricted here stays restricted, and one the backup doesn't have stays as it is.
// Lifting a wall is a deliberate act, on the project's own page.
function flKeepWallsOnReplace(next) {
  if (!next || typeof db === 'undefined' || !db || !Array.isArray(db.projects)) return 0;
  if (!Array.isArray(next.projects)) next.projects = [];
  var kept = 0;
  db.projects.forEach(function (p) {
    if (!p || !p.restricted || p.deletedAt) return;
    var there = next.projects.find(function (x) { return x && x.id === p.id; });
    if (!there) { next.projects.push(p); kept++; }
    else if (!there.restricted) { there.restricted = p.restricted; kept++; }
  });
  return kept;
}
function applyDataset(next) {
  var _wallsKept = 0; try { _wallsKept = flKeepWallsOnReplace(next); } catch (_) {}
  if (_wallsKept && typeof toast === 'function') setTimeout(function () { toast(_wallsKept === 1 ? flMsg('ui.db.walls_kept_one', { n: _wallsKept }, "{{n}} project stays restricted, as it is now. Change that on the project\u2019s page.") : flMsg('ui.db.walls_kept_many', { n: _wallsKept }, "{{n}} projects stay restricted, as it is now. Change that on the project\u2019s page.")); }, 400);
  var prevEnt   = (typeof db !== 'undefined' && db && db.entitlement) ? db.entitlement : null;
  var prevUnits = (typeof db !== 'undefined' && db && db.customUnits) ? db.customUnits : null;
  db = next || {};
  // Imported / restored / demo data: unsafe ids out before anything renders.
  if (typeof flScrubDbIds === 'function') flScrubDbIds(db);
  var def = defaultDB();
  Object.keys(def).forEach(function (k) { if (db[k] === undefined) db[k] = def[k]; });
  // Arrays loadDB() guarantees that aren't part of defaultDB().
  ['trash', 'auditLog', 'formulaVersions', 'notebookEntries', 'procedureTemplates']
    .forEach(function (k) { if (!Array.isArray(db[k])) db[k] = []; });
  if (prevEnt) db.entitlement = prevEnt;                                  // never lose Pro on a dataset swap
  if (prevUnits && next && next.customUnits === undefined) db.customUnits = prevUnits;
  // Favorites + recents live OUTSIDE db (their own localStorage keys), so a
  // wholesale swap doesn't touch them — leaving stars/recents pointing at records
  // the new dataset no longer has (the "favorites & recents survive a demo load"
  // surprise). Reconcile by ID: drop any that don't resolve in the new dataset
  // (demo/import with fresh ids → cleared; restore with original ids → kept).
  try { if (typeof favoritesPruneMissing === 'function') favoritesPruneMissing(); } catch (_) {}
  try { if (typeof recentPruneMissing === 'function') recentPruneMissing(); } catch (_) {}
  // Pro: a wholesale local replace (demo/import/wipe) diverges this device from
  // the cloud. Tell the Pro module so it freezes sync (no per-edit fragment can
  // leak to teammates) until the user publishes or discards the draft.
  if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.onBulkReplace === 'function') {
    try { window.__pro.onBulkReplace(); } catch (_) {}
  }
  return db;
}

function loadDB() {
  try {
    const raw = localStorage.getItem(activeDbKey());
    if (!raw) return defaultDB();
    return _normalizeDb(JSON.parse(raw));
  } catch { return defaultDB(); }
}

// Every migration/backfill loadDB() applies, split out so a database adopted
// from IndexedDB (dbReady) goes through exactly the same path as one read from
// the localStorage cache — otherwise the oversized workspaces that most need
// the IDB copy would be the only ones skipping the migrations.
function _normalizeDb(parsed) {
  try {
    const db = parsed;
    if (!db || typeof db !== 'object') return defaultDB();
    // Unsafe ids out before anything reads them (flScrubDbIds, utils.js).
    if (typeof flScrubDbIds === 'function') flScrubDbIds(db);
    // Migrations / defaults
    if (!db.projects) db.projects = [];
    if (!db.batches) db.batches = [];
    if (!db.testResults) db.testResults = [];
    if (!db.templates) db.templates = [];
    if (!Array.isArray(db.parameters)) db.parameters = [];
    if (!Array.isArray(db.equipment)) db.equipment = [];
    if (!Array.isArray(db.stockMovements)) db.stockMovements = [];
    if (!Array.isArray(db.lots)) db.lots = [];
    if (!Array.isArray(db.suppliers)) db.suppliers = [];
    if (!Array.isArray(db.clients)) db.clients = [];
    // Remembered instrument-export formats for the Test Report "Paste data"
    // drawer (Instrument integration Phase 1). A blob-synced convenience list,
    // NOT a per-record synced entity — see saveInstrumentImportTemplate.
    if (!Array.isArray(db.instrumentImportTemplates)) db.instrumentImportTemplates = [];
    if (!db.assembler) db.assembler = { filterFormulationIds: [], hiddenCols: [], cellOverrides: {}, customRows: [] };
    if (!db.colConfig) db.colConfig = {};
    if (!db.customUnits) db.customUnits = {};
    if (db.lotStrategy == null) db.lotStrategy = 'fefo';
    if (db.defaultShelfLifeMonths === undefined) db.defaultShelfLifeMonths = null;
    if (!db.uidHighWater || typeof db.uidHighWater !== 'object') db.uidHighWater = {};
    if (!db.uidRetiredChildren || typeof db.uidRetiredChildren !== 'object') db.uidRetiredChildren = {};
    if (!Array.isArray(db.trash)) db.trash = [];
    if (!Array.isArray(db.auditLog)) db.auditLog = [];
    if (!Array.isArray(db.formulaVersions)) db.formulaVersions = [];
    if (!Array.isArray(db.notebookEntries)) db.notebookEntries = [];
    if (!Array.isArray(db.procedureTemplates)) db.procedureTemplates = [];
    if (!Array.isArray(db.attachments)) db.attachments = [];
    if (!Array.isArray(db.savedCompares)) db.savedCompares = [];
    if (!Array.isArray(db.doeDesigns)) db.doeDesigns = [];
    // Test Reports: backfill Phase-1 schema fields on records loaded
    // from old localStorage so the new dashboard / stability / compare
    // / attachments code can treat every record uniformly.
    db.testResults.forEach(t => {
      if (!Array.isArray(t.attachmentIds)) t.attachmentIds = [];
      if (typeof t.controlSample !== 'boolean') t.controlSample = false;
      // Stable per-measurement id. Attachments used to bind to a measurement by
      // its PARAMETER NAME, so renaming the parameter silently orphaned its
      // files. Every measurement gets an id once; the pass below re-points any
      // legacy name-bound attachment at it.
      (t.measurements || []).forEach(m => { if (m && !m.id) m.id = uid(); });
    });
    // One-time migration: bind name-scoped attachments to the measurement's id.
    // Keeps measurementParameter as-is (harmless, and the fallback path for any
    // attachment whose measurement no longer exists).
    (db.attachments || []).forEach(a => {
      if (!a || a.measurementId || !a.measurementParameter) return;
      const t = db.testResults.find(x => x && x.id === a.testResultId);
      if (!t) return;
      const nm = String(a.measurementParameter).trim().toLowerCase();
      const m = (t.measurements || []).find(x => x && (x.parameter || '').trim().toLowerCase() === nm);
      if (m && m.id) a.measurementId = m.id;
    });
    // Ingredient CSV import before 48i saved a price as a bare number beside costUnit / costCurrency; the cost engine
    // reads ing.cost.value, so those prices were invisible. Fold them into the cost object.
    (db.ingredients || []).forEach(ing => {
      if (!ing || ing.cost == null || typeof ing.cost === 'object') return;
      const v = parseFloat(ing.cost);
      if (Number.isFinite(v)) ing.cost = { value: v, currency: ing.costCurrency || 'USD', unit: ing.costUnit || 'kg', source: 'csv', updatedAt: ing.updatedAt || ing.createdAt || null };
      else delete ing.cost;
      delete ing.costCurrency; delete ing.costUnit;
    });
    db.samples.forEach(s => {
      if (!s.actualVariants) s.actualVariants = [];
      // Backfill canonical flag: if no variant is marked canonical,
      // the first one inherits it. Keeps "the" actual unambiguous so
      // downstream tools (DOE Matrix "Use measured composition") always
      // have a single source of truth per sample.
      if (s.actualVariants.length && !s.actualVariants.some(v => v.isCanonical)) {
        s.actualVariants[0].isCanonical = true;
      }
      // Backfill _autoSeeded flag on legacy variants (pre-Pass-2).
      // If the variant's composition is structurally identical to its
      // sample's proposal formula AND no row carries a deviation flag,
      // it's almost certainly a pristine auto-copy of the proposal —
      // mark it so the lookup chain treats it as "no override" and
      // lets batch-level actuals show through. User edits will flip
      // the flag off on first save.
      if (s.formulationId && s.actualVariants.length) {
        const f = db.formulations.find(x => x.id === s.formulationId);
        if (f) {
          s.actualVariants.forEach(v => {
            if (typeof v._autoSeeded === 'boolean') return; // already migrated
            v._autoSeeded = _variantMatchesProposal(v, f);
          });
        }
      }
    });
    // One-time scrub: coerce any numeric createdAt / updatedAt fields
    // to ISO strings. Test-harness code paths (eval scripts injected
    // through the preview) sometimes write entities with createdAt:
    // Date.now() — a number — which then crashes the dashboard sort
    // (`.localeCompare` on a number throws). Once a single bad entity
    // is in db.samples / db.batches / etc., boot bricks until it's
    // hand-cleaned. Migration here makes loadDB always produce a
    // consistent shape; new entities go through createX helpers that
    // already use now() (ISO string), so this only fires on legacy /
    // dirty state.
    const _coerceTs = (obj) => {
      if (!obj) return;
      if (typeof obj.createdAt === 'number') obj.createdAt = new Date(obj.createdAt).toISOString();
      if (typeof obj.updatedAt === 'number') obj.updatedAt = new Date(obj.updatedAt).toISOString();
    };
    ['formulations','samples','batches','projects','testResults','templates','parameters','equipment','procedureTemplates','ingredients','stockMovements','lots','formulaVersions','notebookEntries','attachments','doeDesigns']
      .forEach(k => { if (Array.isArray(db[k])) db[k].forEach(_coerceTs); });

    // Batches own the as-prepared composition (the actual mixing event).
    // Samples pulled from a batch inherit this — a sample only gets its
    // own variant when it was modified post-batch (e.g. added stabilizer
    // to one aliquot). actualComposition shares the proposal's row shape
    // (ingredientId | formulationId + amount + unit + role + devReason +
    // devNote). Single composition per batch (one mixing event = one
    // actual; re-mixes are tracked as separate batches).
    db.batches.forEach(b => { if (!Array.isArray(b.actualComposition)) b.actualComposition = []; });
    // Lineage: a batch can be derived from another batch ("split 500g of
    // Powder Blend A into 10 discs", "fire those discs at 1400°C"). The
    // chain lives on the batch — samples don't carry a parent pointer
    // because Morgan-style workflows treat replicate groups, not
    // individual aliquots, as the unit of lineage. parentBatchId points
    // up; downstream is a reverse-lookup (filter db.batches by it).
    // process is a free-text label of how the derivation happened
    // ("Fire @ 1400°C, 2h", "Split aliquot 500g").
    db.batches.forEach(b => {
      if (b.parentBatchId === undefined) b.parentBatchId = null;
      if (b.process === undefined) b.process = null;
    });
    // Theoretical parameters: formula-level computed scalars (NV, OHV,
    // PVC, VOC, …) defined as expressions over composition rows +
    // ingredient-library properties. Lives on Formulation; Batches
    // inherit and can override via theoreticalParamsOverride (same
    // pattern as Procedure's stepsOverride).
    db.formulations.forEach(f => {
      if (!Array.isArray(f.theoreticalParameters)) f.theoreticalParameters = [];
    });
    // Entitlement scaffolding — backfill for databases created before tiers
    // existed. Defaults to local 'free'.
    // No grandfathered flag here: the one-shot below decides it. Writing false here meant the oldest installs, the case
    // it exists for, were never stamped (found 2026-11-06).
    if (!db.entitlement || typeof db.entitlement !== 'object') {
      db.entitlement = { tier: 'free', seats: 1, expiresAt: null, source: 'local', email: null };
    }
    // Grandfather decision (one-shot, 2026-06-03): installs that already had
    // content when tier gates landed keep the then-free features (advanced DOE
    // generators, contour/3D — GRANDFATHERED in js/features.js). Brand-new / empty installs see the real
    // Free line. Decided once, then persisted, so deleting content later can't
    // revoke a grandfathered user's access.
    if (db.entitlement.grandfathered === undefined) {
      const priorContent = ((db.formulations && db.formulations.length) || 0)
                         + ((db.ingredients && db.ingredients.length) || 0)
                         + ((db.batches && db.batches.length) || 0);
      db.entitlement.grandfathered = priorContent > 0;
    }
    // Downgrade backstop: a stale paid tier must not survive on the Free path.
    //
    // js/pro/index.js is the only code that reconciles entitlement.tier against
    // the server — and it is only injected when the fv_tier cookie says 'pro'.
    // So every route OFF Pro that flips the cookie without going through the
    // module left tier:'pro' sitting in localStorage forever, and currentTier()
    // happily read it: /signin's "Continue to Free" (_signinPickFree sets the
    // cookie and reloads, touching nothing else) and sign-out (its cleanup does
    // not clear entitlement). Anyone who was ever Pro then moved to Free kept
    // every client-side paid gate — Excel export, AI analysis, inventory lots.
    // Found 2026-07-20 on a real install reading tier:'pro' / source:'subscription'
    // under an fv_tier=free cookie with the module never loaded.
    //
    // Gated on the cookie NOT being 'pro', which is deliberate: when the cookie
    // DOES say pro the bootstrap intends a grace path (a Pro user whose module
    // 404s still reaches their data, and Pro Local mode keeps the cookie at pro
    // with sync paused). Those must be left alone. Grandfathered access is
    // preserved — it is an install property, not an entitlement.
    try {
      const _cookiePro = /(?:^|;\s*)fv_tier=pro(?:\s*;|\s*$)/.test(
        (typeof document !== 'undefined' && document.cookie) || '');
      if (!_cookiePro && db.entitlement.tier && db.entitlement.tier !== 'free') {
        db.entitlement.tier = 'free';
        db.entitlement.seats = 1;
        db.entitlement.expiresAt = null;
      }
    } catch (_) { /* document unavailable — leave the stored value alone */ }
    // One-shot: mint the Parameter (Test Methods) library from the parameter
    // names already in use across panels + measurements, and backfill
    // parameterId onto those inline objects so analysis keys by stable id.
    _migrateParameterLibrary(db);   // every load — idempotent; heals dangling method refs (see the function)
    // One-shot: promote inline panel/step-preset instruments[] into a shared
    // Equipment library, backfilling equipmentId pointers.
    if (!db._equipmentMigrated) _migrateEquipment(db);
    // One-shot: fold legacy ing.sds[] files into the unified ing.documents[]
    // store (docType 'SDS'). GHS data in ing.safety is untouched.
    if (!db._documentsMigrated) _migrateDocuments(db);
    return db;
  } catch { return defaultDB(); }
}

// Fold legacy per-ingredient SDS files (ing.sds[]) into the unified
// ing.documents[] store with docType 'SDS'. Idempotent via
// db._documentsMigrated. Only the SDS *file* moves — the GHS structured data
// in ing.safety stays put (and stays Free). PDS / CoA / Other were always
// written straight to ing.documents, so they need no migration.
function _migrateDocuments(database) {
  const dbx = database;
  (dbx.ingredients || []).forEach(ing => {
    if (Array.isArray(ing.sds) && ing.sds.length) {
      ing.documents = ing.documents || [];
      ing.sds.forEach(f => {
        ing.documents.push({
          id: uid(),
          docType: 'SDS',
          filename: f.filename,
          size: f.size,
          type: f.type,
          dataUrl: f.dataUrl,
          source: f.source || 'upload',
          uploadedAt: f.uploadedAt || now(),
        });
      });
    }
    if ('sds' in ing) delete ing.sds;
  });
  dbx._documentsMigrated = true;
}

// Move legacy inline base64 documents (ing.documents[].dataUrl) into
// IndexedDB (+ Supabase Storage when Pro) via js/doc-blobs.js, stripping
// the base64 so it leaves the localStorage db AND the synced row. This is
// what frees a db that's already over the ~5MB ceiling. ASYNC (hashing /
// IDB / upload), so — unlike _migrateDocuments — it is NEVER called inline
// in loadDB; it runs best-effort after boot and on import. Idempotent:
// per-doc skip when a blobRef already exists. Returns count moved.
async function _migrateDocBlobs() {
  if (typeof storeDocFile !== 'function' || typeof dataUrlToBlob !== 'function') return 0;
  // Every file family, one table. `key` = the file array on the record; null
  // when the record IS the file (db.attachments). `pathId` = the record id the
  // Storage path is filed under. `persist` re-syncs the LIVE record when a
  // background upload lands (flStorageLanded).
  //   Record uploads (record.fileAttachments[], js/attachments.js): an Export
  //   inlines them as base64, so an Import (or a bundle) brings them back the
  //   same way (38f). Links carry no bytes.
  const attColl = (typeof _ATTACH_ENTITY_COLL !== 'undefined') ? _ATTACH_ENTITY_COLL : {};
  const attPro = (typeof _ATTACH_PRO_ENTITY !== 'undefined') ? _ATTACH_PRO_ENTITY : {};
  const fams = [
    { coll: 'ingredients', key: 'documents', entity: 'ingredient', hook: 'ingredient', pathId: r => r.id,
      name: f => f.filename || 'document.pdf', mime: f => f.type || 'application/pdf',
      persist: live => { if (typeof _docPersistIngredient === 'function') _docPersistIngredient(live); } },
    { coll: 'attachments', key: null, entity: 'attachment', hook: 'attachment', pathId: r => r.testResultId,
      name: f => f.fileName || 'attachment', mime: f => f.fileType || 'application/octet-stream',
      persist: live => _testAttachPersist(live) },
    { coll: 'notebookEntries', key: 'attachments', entity: 'notebook', hook: 'notebookEntry', pathId: r => r.id,
      name: f => f.filename || 'attachment', mime: f => f.type || 'application/octet-stream',
      persist: live => { if (typeof _notebookPersist === 'function') _notebookPersist(live); } },
  ].concat(Object.keys(attColl).map(et => ({
    coll: attColl[et], key: 'fileAttachments', entity: et, hook: attPro[et] || et, pathId: r => r.id, links: true,
    name: f => f.name || 'attachment', mime: f => f.mime || '',
    persist: live => { if (typeof _attachPersist === 'function') _attachPersist(et, live, 'Files stored in cloud storage (no content change)'); },
  })));
  const filesOf = (rec, key) => key ? (Array.isArray(rec[key]) ? rec[key] : []) : [rec];
  const locate = (fam, recId, fileId) => {
    const rec = (db[fam.coll] || []).find(r => r && r.id === recId);
    const f = rec ? filesOf(rec, fam.key).find(x => x && String(x.id) === String(fileId)) : null;
    return f ? { rec, f } : null;
  };
  // List the work first. Every await below lets a pull replace records in db
  // (the initial pull runs at boot too), and writing onto the object captured
  // before the await put the blobRef on a copy that no longer synced (38i). So
  // each file is looked up again, live, after its await.
  const todo = [];
  for (const fam of fams) {
    for (const rec of (db[fam.coll] || [])) {
      if (!rec) continue;
      for (const f of filesOf(rec, fam.key)) {
        if (!f || (fam.links && f.kind === 'link')) continue;
        // (a) legacy / imported inline base64 → IndexedDB (+ Storage if Pro).
        if (f.dataUrl && !f.blobRef) todo.push({ fam, recId: rec.id, fileId: f.id, inline: true });
        // (b) an ingredient doc with a local blob but no Storage copy → backfill (Pro).
        else if (fam.coll === 'ingredients' && f.blobRef && !f.blobRef.storagePath && typeof backfillDocToStorage === 'function') {
          todo.push({ fam, recId: rec.id, fileId: f.id, inline: false });
        }
      }
    }
  }
  let moved = 0;
  const changed = new Map();   // coll:id → fam
  for (const t of todo) {
    const h = locate(t.fam, t.recId, t.fileId);
    if (!h) continue;
    try {
      if (t.inline) {
        const blob = dataUrlToBlob(h.f.dataUrl);
        const file = new File([blob], t.fam.name(h.f), { type: t.fam.mime(h.f) || blob.type || 'application/octet-stream' });
        const blobRef = await storeDocFile(file, { entityType: t.fam.entity, recordId: t.fam.pathId(h.rec), docId: t.fileId,
          onStorage: flStorageLanded(t.fam.coll, t.recId, t.fam.key, t.fileId, t.fam.persist) });
        const h2 = locate(t.fam, t.recId, t.fileId);
        if (!h2 || h2.f.blobRef || !h2.f.dataUrl) continue;
        h2.f.blobRef = blobRef;
        if (t.fam.key === 'fileAttachments' && !h2.f.size) h2.f.size = blob.size;
        delete h2.f.dataUrl;
        moved++;
      } else {
        const sha = h.f.blobRef.sha256;
        const path = await backfillDocToStorage('ingredient', t.recId, h.f);
        if (!path || !flLandStoragePath('ingredients', t.recId, 'documents', t.fileId, path, sha)) continue;
      }
      changed.set(t.fam.coll + ':' + t.recId, t.fam);
    } catch (e) { console.warn('[doc-blobs] migrate failed', t.fam.coll, t.recId, t.fileId, e); }
  }
  // One sync hook per changed record, then ONE save: the save waits until every
  // file is out, so a large import can't trip the localStorage quota midway.
  changed.forEach((fam, k) => {
    const rec = (db[fam.coll] || []).find(r => r && fam.coll + ':' + r.id === k);
    if (!rec) return;
    rec.updatedAt = now();
    _proHook(fam.hook, 'update', rec);
  });
  if (changed.size) saveDB();
  if (moved) console.info(`[doc-blobs] moved ${moved} document(s) out of localStorage`);
  return moved;
}

// Promote inline instrument entries (on Test Panels + Step Presets) to a
// shared Equipment library. Idempotent via db._equipmentMigrated. Mints one
// Equipment record per unique name+model (case-insensitive) and stamps
// equipmentId onto each inline entry — which KEEPS its name/model/role/notes
// snapshot (role + notes are usage-contextual and stay inline). Renaming the
// Equipment record never detaches a panel; unresolved entries fall back to
// their inline text everywhere.
function _migrateEquipment(database) {
  const db = database;
  if (!Array.isArray(db.equipment)) db.equipment = [];
  const key = (name, model) => `${String(name || '').trim().toLowerCase()}|${String(model || '').trim().toLowerCase()}`;
  const byKey = new Map();
  db.equipment.forEach(e => { if (e && e.name) byKey.set(key(e.name, e.model), e); });

  const ensure = (inst) => {
    const name = String(inst.name || '').trim();
    if (!name) return null;
    const k = key(name, inst.model);
    let e = byKey.get(k);
    if (!e) {
      e = {
        id: uid(),
        uid: genUid('EQP', db.equipment.filter(y => y.uid)),
        name,
        model: String(inst.model || '').trim(),
        serial: '', manufacturer: '', location: '', owner: '',
        status: 'In service',
        notes: '',
        attachmentIds: [],
        createdAt: now(), updatedAt: now(),
      };
      db.equipment.push(e);
      byKey.set(k, e);
      try { if (typeof _proHook === 'function') _proHook('equipment', 'create', e); } catch (_) {}   // sync it (was local-only)
    }
    return e;
  };

  const walk = (records, entity) => (records || []).forEach(r => {
    let changed = false;
    (r.instruments || []).forEach(inst => {
      const e = ensure(inst);
      if (e && !inst.equipmentId) { inst.equipmentId = e.id; changed = true; }
    });
    if (changed) { try { if (typeof _proHook === 'function') _proHook(entity, 'update', r); } catch (_) {} }
  });
  walk(db.templates, 'template');
  walk(db.procedureTemplates, 'procedureTemplate');

  db._equipmentMigrated = true;
}

// Promote inline parameter definitions to a shared library. Idempotent via the
// db._paramLibMigrated flag. Builds one canonical Parameter per distinct name
// (case-insensitive), preferring a Test Panel definition (which carries spec /
// type / decimals) over a bare measurement occurrence as the source of truth.
// Inline objects keep ALL their existing snapshot fields and merely gain a
// parameterId pointer — so renames in the library never detach history, and
// legacy rows without a pointer still resolve by name everywhere.
// Runs on EVERY load (idempotent, cheap): the flag alone was not enough. In a
// cloud workspace the flag rides the local db blob, so every fresh login /
// device re-ran this and minted methods that were never pushed to the cloud
// (db.parameters.push without _proHook — the direct-db-push class of bug).
// Reports then linked to those local-only ids by name; on the next device the
// methods were gone and the measurements pointed at nothing ("Tensile strength"
// as plain text while its neighbours linked). Now: created methods are synced,
// a DANGLING parameterId (method gone) is re-linked by name — to an existing
// method or a freshly minted one — and the relinked records are synced too.
function _migrateParameterLibrary(database) {
  const db = database;
  if (!Array.isArray(db.parameters)) db.parameters = [];
  const norm = s => String(s || '').trim().toLowerCase();
  // Index any parameters that somehow already exist (re-run safety).
  const byName = new Map();
  db.parameters.forEach(p => { if (p && p.name) byName.set(norm(p.name), p); });
  const haveId = new Set(db.parameters.map(p => p && p.id).filter(Boolean));
  const linked = (id) => !!id && haveId.has(id);
  const hook = (entity, action, rec) => { try { if (typeof _proHook === 'function') _proHook(entity, action, rec); } catch (_) {} };
  // Team (replacement-lot sim, 21 Nov). This heal ran in every member's tab at load. A technician's tab minted a
  // method the server refused (it stayed, local, with a UID someone else's local method also had), and a lab
  // manager's reload minted the real one and re-linked the technician's report to it: a save, by a bystander, that
  // dropped QA's approval of that report 11 minutes after it was given. So on Team only a member who may edit the
  // library mints or links a panel, only one who may enter results links a report, and a report that is sent for
  // review or approved is never written here (its readings still resolve by name). Capabilities not loaded yet = no.
  const team = /^(team|enterprise)$/.test(String((db.entitlement && db.entitlement.tier) || ''));
  const caps = (typeof window !== 'undefined' && Array.isArray(window.flMyCaps)) ? window.flMyCaps : null;
  const mayMint = !team || !!(caps && caps.includes('library.edit'));
  const mayLink = !team || !!(caps && caps.includes('result.enter'));
  const underReview = t => { const st = t && t.review && t.review.state; return st === 'sent' || st === 'approved'; };

  const ensure = (rawName, src) => {
    const name = String(rawName || '').trim();
    if (!name) return null;
    const key = norm(name);
    let p = byName.get(key);
    if (!p && !mayMint) return null;
    if (!p) {
      p = {
        id: uid(),
        uid: genUid('PARAM', db.parameters.filter(y => y.uid)),
        name,
        type: src.type || 'scalar',
        defaultUnit: src.unit || '',
        defaultMethod: src.method || '',
        // No spec from the panel row or reading it was minted from (14q): that
        // spec belongs to that panel (or reading), and on the shared method it
        // judged every OTHER panel's readings that set none — one panel's
        // "=pass" failing another's descriptive "Clear, pale yellow".
        specRaw: '',
        acceptanceCriteria: null,
        decimals: (src.decimals === 0 || src.decimals) ? src.decimals : null,
        scaleKey: src.scaleKey || '',
        // Tier 2 — SOP / training payload (empty until authored)
        sopText: '', samplePrep: '', equipment: '', calcFormula: '',
        attachmentIds: [],
        version: 1, approvedBy: '', retired: false,
        notes: '',
        createdAt: now(), updatedAt: now(),
      };
      db.parameters.push(p);
      byName.set(key, p);
      haveId.add(p.id);
      hook('parameter', 'create', p);
    } else {
      // Backfill richer fields from a panel definition if the library entry
      // (likely minted from a bare measurement) is missing them.
      let changed = false;
      // A panel's spec is NOT copied into an empty method spec (14q). This ran on
      // every load, so a method spec someone cleared on purpose came back from
      // the first panel that set one (Appearance's "=pass", 2026-10-04).
      // Nor a unit or method (Jun, 2026-10-18): an existing method's empty default unit is a choice
      // ("pH has no unit"), not a gap. Clearing pH's "g" lasted until the next load, which refilled it
      // from an old panel row or reading and synced it back. A new method still starts from its source.
      // A ranked method minted from a row that named no scale picks up the
      // first scale a panel or reading declares for it.
      // A method with its own grades keeps them (custom:<id>), never a panel's built-in scale (1 Dec).
      if (p.type === 'ordinal' && !p.scaleKey && Array.isArray(p.customScale) && p.customScale.length >= 2) { p.scaleKey = 'custom:' + p.id; changed = true; }
      else if (p.type === 'ordinal' && !p.scaleKey && src.scaleKey) { p.scaleKey = src.scaleKey; changed = true; }
      if (changed) { p.updatedAt = now(); hook('parameter', 'update', p); }
    }
    return p;
  };

  // Pass 1 — Test Panels are the authoritative spec source.
  (db.templates || []).forEach(t => {
    let changed = false;
    (t.parameters || []).forEach(row => {
      const name = row.parameter || row.name;
      const p = ensure(name, row);
      if (p && mayMint && !linked(row.parameterId)) { row.parameterId = p.id; changed = true; }
    });
    if (changed) { t.updatedAt = now(); hook('template', 'update', t); }
  });
  // Pass 2 — measurements (may surface names no panel defines).
  (db.testResults || []).forEach(t => {
    if (!mayLink || underReview(t)) return;
    let changed = false;
    (t.measurements || []).forEach(m => {
      const p = ensure(m.parameter, m);
      if (p && !linked(m.parameterId)) { m.parameterId = p.id; changed = true; }
    });
    if (changed) { t.updatedAt = now(); hook('testResult', 'update', t); }
  });

  db._paramLibMigrated = true;
}

// Demo-time library bootstrap. Runs after seed.json or any of the demo
// datasets load — auto-populates the Test Methods + Equipment libraries
// from the strings already present on the loaded records, and enriches
// library entries (category, model, manufacturer, notes, default-method
// ASTM reference, spec) from the examples libraries on name match.
//
// Why this exists separately from _migrateParameterLibrary / _migrateEquipment:
//   - those run synchronously at every load and only handle structural
//     linking (panel params → method record, instruments[] → equipment).
//   - this one is async (fetches examples JSONs), runs ONCE per demo
//     load, and ALSO sweeps free-text equipment fields on procedure
//     steps / batch.equipmentUsed / parameter.equipment SOP — fields no
//     other migration touches.
//
// Returns a summary { methodsCreated, methodsLinked, equipmentCreated,
// equipmentLinked, methodsCategorized, equipmentCategorized } so the
// demo loaders can mention the bootstrap effect in their toast.
async function _demoBootstrapLibraries(database) {
  if (!database) return null;
  database.parameters ||= [];
  database.equipment ||= [];

  // Lazy-load + cache the example libraries — only need each once per session.
  if (!_demoBootstrapLibraries._examplesCache) {
    _demoBootstrapLibraries._examplesCache = {};
    try { _demoBootstrapLibraries._examplesCache.pm = await fetch('data/test-method-examples.json', { cache: 'reload' }).then(r => r.ok ? r.json() : null); } catch { _demoBootstrapLibraries._examplesCache.pm = null; }
    try { _demoBootstrapLibraries._examplesCache.eq = await fetch('data/equipment-examples.json', { cache: 'reload' }).then(r => r.ok ? r.json() : null); } catch { _demoBootstrapLibraries._examplesCache.eq = null; }
  }
  const pmEx = _demoBootstrapLibraries._examplesCache.pm;
  const eqEx = _demoBootstrapLibraries._examplesCache.eq;

  const lc = s => String(s || '').trim().toLowerCase();
  const pmExByName = new Map(); ((pmEx && pmEx.methods)   || []).forEach(m => pmExByName.set(lc(m.name), m));
  const eqExByName = new Map(); ((eqEx && eqEx.equipment) || []).forEach(e => eqExByName.set(lc(e.name), e));

  let methodsCreated = 0, methodsLinked = 0, methodsCategorized = 0, methodsEquipped = 0;
  let equipmentCreated = 0, equipmentLinked = 0, equipmentCategorized = 0;

  // ---- Test Methods --------------------------------------------------
  // Index existing library; categorize anything that matches an example.
  const pmByName = new Map();
  database.parameters.forEach(p => {
    if (!p.name) return;
    pmByName.set(lc(p.name), p);
    const ex = pmExByName.get(lc(p.name));
    if (!p.category && ex) {
      p.category = ex.category || '';
      if (p.category) methodsCategorized++;
    }
    // Backfill the curated INSTRUMENT the same way category is backfilled.
    // findOrCreateMethod only fills new records, so without this a library that
    // predates the curation never gains it — and a Test Report could never
    // derive which instrument produced a measurement (_trMeasInstrument).
    if (!p.equipment && ex && ex.equipment) {
      p.equipment = ex.equipment;
      methodsEquipped++;
    }
  });

  const findOrCreateMethod = (rawName, snapshot) => {
    const name = String(rawName || '').trim();
    if (!name) return '';
    const k = lc(name);
    const existing = pmByName.get(k);
    if (existing && !existing.retired) {
      // Enrich in place: a caller may know the instrument even when the method
      // already exists (e.g. a Test Panel row that declares which equipment its
      // parameter runs on). Without this the method stays instrument-less and a
      // Test Report can't derive per-measurement attribution.
      if (!existing.equipment && snapshot && snapshot.equipment) {
        existing.equipment = snapshot.equipment; methodsEquipped++;
      }
      return existing.id;
    }
    const ex = pmExByName.get(k);
    const type = (snapshot && snapshot.type) || (ex && ex.type) || 'scalar';
    const created = {
      id: uid(),
      uid: genUid('PARAM', database.parameters.filter(y => y.uid)),
      name,
      type,
      // analyte = the PROPERTY measured, behind an instrument-specific name
      // ("Viscosity (Ford cup #4)" → "Viscosity"). Prefer the curated value from
      // the example library; otherwise derive it the same way the Method modal
      // does, so a bootstrapped method never lands blank and still groups with
      // its siblings. Without this every method auto-created from a demo/panel
      // had no analyte and the grouping did nothing.
      analyte:       (ex && ex.analyte) ||
                     (typeof _pmDeriveAnalyte === 'function' ? _pmDeriveAnalyte(name) : ''),
      category:      (ex && ex.category) || '',
      defaultUnit:   (snapshot && snapshot.unit)   || (ex && ex.defaultUnit)   || '',
      defaultMethod: (snapshot && snapshot.method) || (ex && ex.defaultMethod) || '',
      // The method's own spec comes from the curated example library only, never
      // from the panel row it was found on (14q: that spec stays on the panel).
      // A spec taken from the example library is judged too, against the
      // method's scale when it is ranked; text alone ('>= H') enforced nothing.
      // Not a CATEGORICAL one (12 Nov): "=Conforms | Pass" is that library's vocabulary, and a demo that records
      // "Clear, pale yellow" then failed every Appearance reading from day zero (the AI read it as a real failure).
      specRaw:       (ex && ex.specRaw && type !== 'categorical') ? ex.specRaw : '',
      acceptanceCriteria: (() => {
        const raw = (ex && ex.specRaw && type !== 'categorical') ? ex.specRaw : '';
        if (!raw || typeof _parseSpec !== 'function') return null;
        const sk = (snapshot && snapshot.scaleKey) || (type === 'ordinal' && ex && ex.scaleKey) || '';
        const vals = sk && typeof TEST_ORDINAL_SCALES !== 'undefined' && TEST_ORDINAL_SCALES[sk] ? TEST_ORDINAL_SCALES[sk].values : null;
        if (type === 'ordinal' && !vals) return null;
        try { return _parseSpec(raw, type, vals) || null; } catch (_) { return null; }
      })(),
      decimals: null,
      // The grading scale an ordinal method's spec resolves against (">=4B" on
      // ASTM D3359). Hardcoded '' dropped the curated one, as it once did
      // analyte and equipment below.
      scaleKey: (snapshot && snapshot.scaleKey) || (type === 'ordinal' && ex && ex.scaleKey) || '',
      sopText: '', samplePrep: '',
      // Curated instrument from the example library. This is what lets a Test
      // Report DERIVE which equipment produced each measurement (see
      // _trMeasInstrument in js/views/testing.js) — hardcoding '' here was the
      // same bug analyte had: the curated value existed but never landed.
      // Example names match the Equipment library verbatim, so resolve to a live
      // record when one is already present (display also falls back to matching
      // by name, so a later-created record still links).
      equipment: (snapshot && snapshot.equipment) || (ex && ex.equipment) || '',
      equipmentId: (() => {
        const en = lc((snapshot && snapshot.equipment) || (ex && ex.equipment) || '');
        if (!en) return '';
        const hit = (database.equipment || []).find(e => e && lc(e.name || '') === en);
        return hit ? hit.id : '';
      })(),
      calcFormula: '',
      attachmentIds: [], version: 1, approvedBy: '', retired: false,
      notes: (ex && ex.notes) || '',
      createdAt: now(), updatedAt: now(),
    };
    database.parameters.push(created);
    pmByName.set(k, created);
    try { if (typeof _proHook === 'function') _proHook('parameter', 'create', created); } catch (_) {}   // sync (was local-only → dangling refs on the next device)
    methodsCreated++;
    return created.id;
  };

  // Walk panels → set parameterId where missing.
  (database.templates || []).forEach(t => {
    (t.parameters || []).forEach(row => {
      const name = row.parameter || row.name;
      if (!name) return;
      const id = findOrCreateMethod(name, row);
      if (id && !row.parameterId) { row.parameterId = id; methodsLinked++; }
    });
  });
  // Walk measurements → same.
  (database.testResults || []).forEach(t => {
    (t.measurements || []).forEach(m => {
      const id = findOrCreateMethod(m.parameter, m);
      if (id && !m.parameterId) { m.parameterId = id; methodsLinked++; }
    });
  });

  // ---- Equipment -----------------------------------------------------
  const eqByName = new Map();
  database.equipment.forEach(e => {
    if (!e.name) return;
    eqByName.set(lc(e.name), e);
    if (!e.category && eqExByName.has(lc(e.name))) {
      const ex = eqExByName.get(lc(e.name));
      e.category = ex.category || '';
      if (!e.model && ex.model) e.model = ex.model;
      if (!e.manufacturer && ex.manufacturer) e.manufacturer = ex.manufacturer;
      if (!e.notes && ex.notes) e.notes = ex.notes;
      if (e.category) equipmentCategorized++;
    }
  });

  // Now that equipment is indexed, resolve each method's curated instrument NAME
  // to a live record id. Display already falls back to an exact-name match, so
  // this is belt-and-braces — but storing the id keeps the link across a rename.
  database.parameters.forEach(p => {
    if (!p || !p.equipment || p.equipmentId) return;
    const hit = eqByName.get(lc(p.equipment));
    if (hit) p.equipmentId = hit.id;
  });

  const findOrCreateEquipment = (rawName) => {
    const name = String(rawName || '').trim();
    if (!name) return '';
    const k = lc(name);
    const existing = eqByName.get(k);
    if (existing) return existing.id;
    const ex = eqExByName.get(k);
    const created = {
      id: uid(),
      uid: genUid('EQP', database.equipment.filter(y => y.uid)),
      name,
      category:     (ex && ex.category) || '',
      assetTag: '',
      model:        (ex && ex.model)        || '',
      serial: '',
      manufacturer: (ex && ex.manufacturer) || '',
      status: 'In service',
      location: '', owner: '',
      notes:        (ex && ex.notes) || '',
      attachmentIds: [],
      createdAt: now(), updatedAt: now(),
    };
    database.equipment.push(created);
    try { if (typeof _proHook === 'function') _proHook('equipment', 'create', created); } catch (_) {}   // sync (was local-only)
    eqByName.set(k, created);
    equipmentCreated++;
    return created.id;
  };

  // Walk formulation steps for inline equipment strings.
  (database.formulations || []).forEach(f => {
    (f.steps || []).forEach(s => {
      if (s.equipmentId || !s.equipment) return;
      const id = findOrCreateEquipment(s.equipment);
      if (id) { s.equipmentId = id; equipmentLinked++; }
    });
  });
  // Walk batch step overrides + batch-level equipmentUsed.
  (database.batches || []).forEach(b => {
    (b.stepsOverride || []).forEach(s => {
      if (s.equipmentId || !s.equipment) return;
      const id = findOrCreateEquipment(s.equipment);
      if (id) { s.equipmentId = id; equipmentLinked++; }
    });
    if (b.equipmentUsed && !b.equipmentUsedId) {
      const id = findOrCreateEquipment(b.equipmentUsed);
      if (id) { b.equipmentUsedId = id; equipmentLinked++; }
    }
  });
  // Walk Step Preset top-level equipment.
  (database.procedureTemplates || []).forEach(t => {
    if (t.equipmentId || !t.equipment) return;
    const id = findOrCreateEquipment(t.equipment);
    if (id) { t.equipmentId = id; equipmentLinked++; }
  });
  // Walk Test Method SOP equipment field.
  database.parameters.forEach(p => {
    if (p.equipmentId || !p.equipment) return;
    const id = findOrCreateEquipment(p.equipment);
    if (id) { p.equipmentId = id; equipmentLinked++; }
  });

  return { methodsCreated, methodsLinked, methodsCategorized, methodsEquipped, equipmentCreated, equipmentLinked, equipmentCategorized };
}

// Heuristic: is this variant a pristine copy of the formula's proposal?
// Compares row-by-row on the structural fields (ref + amount + unit).
// Ignores devReason/devNote (variant-only) and role (proposal-only
// quirk). Any divergence at all = not pristine.
function _variantMatchesProposal(variant, formulation) {
  if (!variant || !formulation) return false;
  const v = variant.composition || [];
  const p = formulation.composition || [];
  if (v.length !== p.length) return false;
  for (let i = 0; i < v.length; i++) {
    const a = v[i], b = p[i];
    if (a.devReason) return false;
    if ((a.ingredientId || '') !== (b.ingredientId || '')) return false;
    if ((a.formulationId || '') !== (b.formulationId || '')) return false;
    if (String(a.amount ?? '') !== String(b.amount ?? '')) return false;
    if ((a.unit || '') !== (b.unit || '')) return false;
  }
  return true;
}

// ============================================================
// MULTI-TAB & QUOTA SAFETY
// ============================================================
// Two silent-data-loss surfaces this module guards against (both
// caught 2026-05-31 by the multi-tab / quota stress test):
//
// 1) Lost-update race across tabs.
//    Tab A loads `db` into memory, Tab B opens TTLab in another
//    tab and saves a change. Tab A's next saveDB() flushes its stale
//    snapshot back to localStorage and silently overwrites Tab B's
//    work. No `storage` event listener and no version stamp meant
//    this was structural before the guard below.
//
//    Fix: stamp every write with a per-tab token + monotonic counter.
//    A `storage` event with a counter we didn't write means another
//    tab is editing. We arm a flag and, on this tab's next save,
//    block with a confirm modal explaining the conflict.
//
// 2) localStorage quota exceeded throws uncaught.
//    Save silently fails — toast never fires, the in-memory db
//    diverges from disk, every subsequent save also fails. Users
//    keep working assuming everything is saved.
//
//    Fix: wrap setItem in try/catch. On QuotaExceededError surface
//    a persistent toast guiding the user to export + free space.
// ============================================================
const _FORMLAB_TAB_ID = (() => {
  // Random 8-char token, distinct per tab. We cannot use Date.now() at
  // module load because some QA harnesses mock time; performance.now is
  // fine and high-entropy enough for a 5-second collision window.
  const n = Math.floor((typeof performance !== 'undefined' && performance.now ? performance.now() : 1) * 1000);
  return 'tab-' + n.toString(36) + '-' + Math.floor(Math.random() * 1e8).toString(36);
})();
const DB_WRITER_KEY = 'formlab_db_writer';

// ── One editing tab (37p, reworked 37s) ────────────────────────────────────
// Several TTLab tabs may be open, but only ONE of them (per store) saves and
// syncs. The others are read-only: they stay live (reload whenever the
// editing tab saves) and show a bar with "Edit in this tab". Why: every tab
// kept its own copy of the whole database and saved all of it (the last save
// won on this device), and in Pro the tabs shared one upload queue.
//
// 37s (Jun: "still last write wins, no read-only warning"): 37p handed editing
// to whichever tab you clicked into, so you never saw a read-only tab, and a
// form left open in the other tab kept its old values and overwrote newer
// changes when saved. Now:
//  - editing moves only when you click "Edit in this tab", or by itself when
//    the editing tab is gone (closed or crashed);
//  - the browser's own tab lock (Web Locks) decides who edits: released the
//    moment a tab closes, and not slowed down in background tabs the way the
//    old 1.5 s heartbeat was (an idle tab's lease lapsed and was taken);
//    browsers without it use the localStorage lease;
//  - a read-only tab says so where it matters: a form opened there carries a
//    notice and its Save is refused, and a save attempted there says "not
//    saved" instead of nothing;
//  - taking over with a form open, after the other tab saved, warns that the
//    form may be out of date.
const _FL_LEASE_MS = 4000, _FL_BEAT_MS = 1500;
const _flHasLocks = typeof navigator !== 'undefined' && !!(navigator.locks && typeof navigator.locks.request === 'function');
let _flRole = 'editor';             // 'pending' (lock not decided yet) | 'editor' | 'viewer'
let _flClaimedAt = 0, _flBeat = null, _flRelease = null;
let _flRefreshCount = 0, _flViewerStamp = 0, _flPendingDirty = false, _flUserInputAt = 0, _flNotSavedAt = 0;
function _flLockName() { return 'formlab-editor:' + activeDbKey(); }
function _flLeaseKey() { return 'formlab_editor_tab:' + activeDbKey(); }
function _flLeaseRead() { try { return JSON.parse(localStorage.getItem(_flLeaseKey()) || 'null'); } catch (_) { return null; } }
function _flLeaseLive(l) { return !!(l && l.tab && Date.now() - (l.at || 0) < _FL_LEASE_MS); }
function _flLeaseWrite() { try { localStorage.setItem(_flLeaseKey(), JSON.stringify({ tab: _FORMLAB_TAB_ID, at: Date.now() })); } catch (_) {} }
function _flTabOff() { return typeof window === 'undefined' || !!window.__flTour; }   // the Tour is its own sandbox
function flTabIsEditor() { return _flTabOff() || _flRole === 'editor'; }
// Timers here must never keep a Node test process alive.
function _flUnref(t) { if (t && typeof t.unref === 'function') t.unref(); return t; }

// Hold the tab lock. mode: 'try' (only if free) or 'steal' (take it over).
// Resolves true when this tab holds it. A stolen lock rejects the holder's
// request, which is how the old editor learns it lost editing.
function _flLockAcquire(mode) {
  return new Promise((resolve) => {
    let settled = false;
    const opts = mode === 'steal' ? { steal: true } : { ifAvailable: true };
    navigator.locks.request(_flLockName(), opts, (lock) => {
      if (!lock) { settled = true; resolve(false); return undefined; }
      settled = true; resolve(true);
      return new Promise((release) => { _flRelease = release; });
    }).catch(() => {
      _flRelease = null;
      if (!settled) { settled = true; resolve(false); return; }
      _flBecomeViewer();   // stolen by the tab that clicked "Edit in this tab"
    });
  });
}
function _flStartBeat() {   // localStorage lease: only when Web Locks is missing
  if (_flHasLocks) return;
  if (_flBeat) clearInterval(_flBeat);
  _flBeat = _flUnref(setInterval(() => {
    if (_flRole !== 'editor') { clearInterval(_flBeat); _flBeat = null; return; }
    const l = _flLeaseRead();
    if (l && l.tab !== _FORMLAB_TAB_ID && _flLeaseLive(l)) { _flBecomeViewer(); return; }
    _flLeaseWrite();
  }, _FL_BEAT_MS));
}
function _flBecameEditor(fromViewer) {
  _flRole = 'editor';
  _flClaimedAt = Date.now();
  if (!_flHasLocks) { _flLeaseWrite(); _flStartBeat(); }
  _flViewerBar(false);
  _flModalNotes(false);
  // A form opened while another tab was saving may hold older values.
  if (fromViewer && _flRefreshCount > _flViewerStamp) _flStaleFormWarning();
  // sync-exempt: writes a boot save that was held while the lock was decided;
  // each change it contains already fired its own _proHook.
  if (_flPendingDirty) { _flPendingDirty = false; saveDB(); }
  try { const p = window.__pro; if (p && typeof p.onBecameEditor === 'function') p.onBecameEditor(); } catch (_) {}
}
function _flBecomeViewer() {
  if (_flTabOff() || _flRole === 'viewer') return;
  const wasPending = _flRole === 'pending';
  _flRole = 'viewer';
  _flPendingDirty = false;   // a boot save while undecided: the editing tab's copy wins
  _flViewerStamp = _flRefreshCount;
  if (_flBeat) { clearInterval(_flBeat); _flBeat = null; }
  _flViewerBar(true);
  _flModalNotes(true);
  if (!wasPending && typeof toast === 'function') toast(flMsg('ui.db.editing_moved', null, "Editing moved to another TTLab tab. This tab is read-only now."));
}
// Give up editing without a word: this tab is about to reload as another account
// (js/pro/index.js _onAccountChangedElsewhere), and the tab the person is using should
// edit, not this background one. A read-only tab saves nothing, so the old account's
// data in memory never reaches the store the new account now reads.
function flTabYield() {
  if (_flTabOff() || _flRole === 'viewer') return;
  _flRole = 'viewer';
  _flPendingDirty = false;
  if (_flBeat) { clearInterval(_flBeat); _flBeat = null; }
  if (_flHasLocks) { const r = _flRelease; _flRelease = null; if (r) r(); }
  else { const cur = _flLeaseRead(); if (cur && cur.tab === _FORMLAB_TAB_ID) { try { localStorage.removeItem(_flLeaseKey()); } catch (_) {} } }
}
// "Edit in this tab": catch up on what the editing tab saved, then take over.
async function flTabClaim() {
  if (_flTabOff() || _flRole === 'editor') return;
  try { await _flTabReloadDb(); } catch (_) {}
  if (_flHasLocks) { if (!(await _flLockAcquire('steal'))) return; }
  const redraw = _flRefreshCount > _flViewerStamp;
  _flBecameEditor(true);
  if (redraw) _flRedrawView();
}
// The editing tab is gone (closed, crashed): the tab you are looking at takes
// over by itself. Nobody else was editing, so nothing can be overwritten.
async function _flTakeOverIfFree() {
  if (_flTabOff() || _flRole !== 'viewer' || document.visibilityState !== 'visible') return;
  if (_flHasLocks) {
    let held = true;
    try { const q = await navigator.locks.query(); held = (q.held || []).some(l => l.name === _flLockName()); } catch (_) {}
    if (held || !(await _flLockAcquire('try'))) return;
    try { await _flTabReloadDb(); } catch (_) {}
    _flBecameEditor(true);
    _flRedrawView();
  } else if (!_flLeaseLive(_flLeaseRead())) {
    flTabClaim();
  }
}

// A read-only tab says so three ways (Dan, 21 Oct; it was one loud amber bar across the top):
//  - an orange "!" at the top that explains itself, with "Edit in this tab", on hover or focus;
//  - a note bottom-left with the same button, which can be closed and comes back when an edit is refused;
//  - write controls greyed, as for a view-only member (body.fl-tab-ro, js/viewer-gate.js).
const _FL_TAB_RO_MSG = flMsg('ui.tab.readonly_msg', null, 'Read-only here: TTLab is being edited in another tab.');
function _flViewerBar(on) {
  if (typeof document === 'undefined') return;
  if (!document.body) { if (on) document.addEventListener('DOMContentLoaded', () => _flViewerBar(_flRole === 'viewer'), { once: true }); return; }
  if (document.body.classList) document.body.classList.toggle('fl-tab-ro', !!on);
  let ind = document.getElementById('fl-tab-ro');
  let note = document.getElementById('fl-tab-ro-note');
  if (!on) { if (ind) ind.remove(); if (note) note.remove(); _flTabRoGate(); return; }
  if (!ind) {
    ind = document.createElement('div');
    ind.id = 'fl-tab-ro';
    ind.className = 'fl-tab-ro-ind';
    ind.innerHTML = '<button type="button" class="fl-tab-ro-mark" aria-label="' + _FL_TAB_RO_MSG + '" aria-describedby="fl-tab-ro-card">!</button>' +
      '<div class="fl-tab-ro-card" id="fl-tab-ro-card" role="tooltip"><span>' + _FL_TAB_RO_MSG + flMsg('ui.db.ro_changes_unsaved', null, " Changes made here won\u2019t be saved.") + '</span>' +
      '<button type="button" class="btn btn-sm fl-viewer-bar-btn" onclick="flTabClaim()">' + flMsg('ui.tab.edit_hint', null, "Edit in this tab") + '</button></div>';
    document.body.appendChild(ind);
  }
  if (!note) _flTabRoNote(true);
  _flTabRoGate();
}
// The bottom-left note. show: put it back if it was closed (an edit was refused).
function _flTabRoNote(show) {
  let note = document.getElementById('fl-tab-ro-note');
  if (!show) { if (note) note.remove(); return null; }
  if (!note) {
    note = document.createElement('div');
    note.id = 'fl-tab-ro-note';
    note.className = 'fl-tab-ro-note';
    note.setAttribute('role', 'status');
    note.innerHTML = '<span class="fl-tab-ro-mark" aria-hidden="true">!</span><span>' + _FL_TAB_RO_MSG + '</span>' +
      '<button type="button" class="btn btn-sm fl-viewer-bar-btn" onclick="flTabClaim()">' + flMsg('ui.tab.edit_hint', null, "Edit in this tab") + '</button>' +
      '<button type="button" class="fl-tab-ro-x" aria-label="' + flMsg('ui.common.close', null, "Close") + '" title="' + flMsg('ui.common.close', null, "Close") + '" onclick="_flTabRoNote(false)">\u2715</button>';
    document.body.appendChild(note);
  }
  return note;
}
// An edit was refused in this tab: bring the note back and make it noticed.
function flTabRoNudge() {
  if (flTabIsEditor() || typeof document === 'undefined' || !document.body) return;
  const note = _flTabRoNote(true);
  if (note) { note.classList.remove('fl-flash'); void note.offsetWidth; note.classList.add('fl-flash');   // over an open dialog for a few seconds, then back under it
    clearTimeout(flTabRoNudge._t); flTabRoNudge._t = setTimeout(() => note.classList.remove('fl-flash'), 6000); }
}
function _flTabRoGate() { try { if (window.__flViewerGate && window.__flViewerGate.refresh) window.__flViewerGate.refresh(); } catch (_) {} }
// The same notice inside an open form, whose Save is refused while read-only.
function _flModalNotes(on) {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.modal-backdrop .modal-body').forEach(body => {
    const cur = body.querySelector(':scope > .fl-ro-note');
    if (!on) { if (cur) cur.remove(); return; }
    if (cur || !body.closest('.modal').querySelector('.modal-footer .btn-primary')) return;
    const n = document.createElement('div');
    n.className = 'fl-ro-note';
    n.innerHTML = '<span>' + flMsg('ui.db.ro_modal_msg', null, "Read-only here: another TTLab tab is editing, so this form can’t be saved from this tab.") + '</span>' +
      '<button type="button" class="btn btn-sm fl-viewer-bar-btn" onclick="flTabClaim()">' + flMsg('ui.tab.edit_hint', null, "Edit in this tab") + '</button>';
    body.prepend(n);
  });
}
function _flStaleFormWarning() {
  document.querySelectorAll('.modal-backdrop .modal-body').forEach(body => {
    if (body.querySelector(':scope > .fl-stale-note') || !body.closest('.modal').querySelector('.modal-footer .btn-primary')) return;
    const n = document.createElement('div');
    n.className = 'fl-stale-note';
    n.innerHTML = '<span>' + flMsg('ui.db.stale_form_msg', null, "This form was opened before changes saved in another tab. Saving it may undo them.") + '</span>' +
      '<button type="button" class="btn btn-sm btn-secondary" onclick="closeModal()">' + flMsg('ui.edtw.btn_close_form', null, "Close form") + '</button>' +
      '<button type="button" class="btn btn-sm btn-secondary" onclick="this.parentElement.remove()">' + flMsg('ui.common.keep_editing', null, "Keep editing") + '</button>';
    body.prepend(n);
  });
}
// A save attempted in a read-only tab: say so (only right after a click or a
// key, so background work never raises it).
function _flNotSavedNotice() {
  const t = Date.now();
  if (t - _flUserInputAt > 2500 || t - _flNotSavedAt < 4000) return;
  _flNotSavedAt = t;
  if (typeof toast === 'function') toast(flMsg('ui.db.ro_not_saved', null, "Not saved: another TTLab tab is editing. “Edit in this tab” takes over here."), 'error');
  flTabRoNudge();
}
function _flRedrawView() {
  if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
  const modalOpen = !!document.querySelector('#modal-backdrop');
  if (!modalOpen && typeof navigate === 'function' && typeof currentView === 'string') {
    try { navigate(currentView, (typeof _currentParams !== 'undefined') ? _currentParams : undefined, true); } catch (_) {}
  }
}

(function _flTabElect() {
  if (_flTabOff()) return;
  if (_flHasLocks) {
    // Undecided for the few milliseconds the lock takes; a save meanwhile is
    // held (see saveDB) and written only if this tab turns out to edit.
    _flRole = 'pending';
    _flLockAcquire('try').then(got => { if (got) _flBecameEditor(false); else _flBecomeViewer(); });
  } else {
    const l = _flLeaseRead();
    if (_flLeaseLive(l) && l.tab !== _FORMLAB_TAB_ID) { _flRole = 'viewer'; _flViewerBar(true); }
    else { _flRole = 'editor'; _flClaimedAt = Date.now(); _flLeaseWrite(); _flStartBeat(); }
    window.addEventListener('storage', (e) => {
      if (e.key !== _flLeaseKey()) return;
      let l2 = null; try { l2 = JSON.parse(e.newValue || 'null'); } catch (_) {}
      if (_flRole === 'editor' && l2 && l2.tab !== _FORMLAB_TAB_ID) _flBecomeViewer();
      else if (_flRole === 'viewer' && !l2) _flTakeOverIfFree();
    });
    window.addEventListener('pagehide', () => {
      const cur = _flLeaseRead();
      if (_flRole === 'editor' && cur && cur.tab === _FORMLAB_TAB_ID) { try { localStorage.removeItem(_flLeaseKey()); } catch (_) {} }
    });
  }
  _flUnref(setInterval(_flTakeOverIfFree, 2000));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') _flTakeOverIfFree(); });
  const mark = () => { _flUserInputAt = Date.now(); };
  document.addEventListener('pointerdown', mark, true);
  document.addEventListener('keydown', mark, true);
})();

// Read the store again (localStorage, or the IndexedDB copy when it is newer)
// into the live `db`, keeping what a saved blob never carries (Pro's
// cloud-derived Trash, ingredient cover images). Used by read-only tabs after
// the editing tab saves, and by a tab taking editing over.
async function _flTabReloadDb() {
  // Another workspace's records are in the shared store: this tab keeps its own, and
  // writes them over the store when it takes over editing (11-09: a takeover read them
  // in and sync sent the ones with matching ids up to this workspace).
  if (_flStoreIsForeign()) {
    if (!flTabIsEditor()) _flPendingDirty = true;
    return false;
  }
  const key = activeDbKey();
  let blob = null, at = 0;
  try { blob = localStorage.getItem(key); at = _lsStamp(key); } catch (_) {}
  try { const rec = await _dbIdbGet(key); if (rec && typeof rec.blob === 'string' && rec.savedAt > at) { blob = rec.blob; at = rec.savedAt; } } catch (_) {}
  if (!blob) return false;
  let parsed; try { parsed = _normalizeDb(JSON.parse(blob)); } catch (_) { return false; }
  const keepTrash = db.trash;
  const imgs = new Map((db.ingredients || []).filter(i => i && i.structureImg).map(i => [i.id, i.structureImg]));
  Object.keys(db).forEach(k => { delete db[k]; });
  Object.assign(db, parsed);
  if (!Array.isArray(db.trash) || (!db.trash.length && Array.isArray(keepTrash) && keepTrash.length && _isProCloud())) db.trash = keepTrash || [];
  (db.ingredients || []).forEach(i => { if (i && !i.structureImg && imgs.has(i.id)) i.structureImg = imgs.get(i.id); });
  return true;
}
let _flTabRefreshT = null;
function _flTabRefreshSoon() {
  if (_flTabRefreshT) clearTimeout(_flTabRefreshT);
  _flTabRefreshT = setTimeout(async () => {
    _flTabRefreshT = null;
    if (!(await _flTabReloadDb())) return;
    _flRefreshCount++;
    _flRedrawView();   // not under an open form; it redraws on close
  }, 300);
}
let _formlab_local_write_count = 0;
let _formlab_external_dirty = false;

// This tab's active cloud workspace, or null (Free / local-only / not signed in).
// Read from the in-memory Pro session — NOT localStorage — because another tab
// signing in clobbers the shared localStorage tags but can't touch our session.
function _flOwnWsId() {
  try {
    const u = window.__pro && window.__pro.getCurrentUser && window.__pro.getCurrentUser();
    return (u && u.workspaceId) || null;
  } catch (_) { return null; }
}

// Whose records the cloud store holds: the workspace of the tab that last saved it.
// formlab_db_ws can't say, because every tab sets it at boot and a read-only tab can't
// clear the store it just retagged. Null when unknown, and for Free and Local stores.
function flStoreSavedWs() {
  try {
    if (activeDbKey() !== DB_KEY_CLOUD) return null;
    const w = JSON.parse(localStorage.getItem(DB_WRITER_KEY) || 'null');
    return (w && w.store === DB_KEY_CLOUD && w.ws) || null;
  } catch (_) { return null; }
}
function _flStoreIsForeign() {
  const mine = _flOwnWsId(), saved = flStoreSavedWs();
  return !!(mine && saved && mine !== saved);
}

function _flOwnUserId() {
  try {
    const u = window.__pro && window.__pro.getCurrentUser && window.__pro.getCurrentUser();
    return (u && u.userId) || null;
  } catch (_) { return null; }
}

function _markOwnWrite() {
  _formlab_local_write_count++;
  try {
    localStorage.setItem(DB_WRITER_KEY, JSON.stringify({
      tab: _FORMLAB_TAB_ID,
      user: _flOwnUserId(),      // the same person on another workspace is not another account
      ws: _flOwnWsId() || flStoreSavedWs(),   // a boot save before sign-in resolves writes what it loaded
                                 // so other tabs can tell a same-workspace edit (real
                                 // conflict) from a different account/workspace signing in
      store: activeDbKey(),      // a Local tab and a cloud tab write different stores
      n: _formlab_local_write_count,
      at: new Date().toISOString(),
    }));
  } catch (_) { /* writer-tag is best-effort */ }
}

function _isExternalWrite(newValue) {
  if (!newValue) return false;
  try {
    const w = JSON.parse(newValue);
    if (!w || typeof w !== 'object') return false;
    return w.tab !== _FORMLAB_TAB_ID;
  } catch (_) { return false; }
}

// Sticky banner for cross-tab edits. We can't use native confirm() in
// saveDB (banned — the webview suppresses it), and confirmDataAction is
// async/modal which would force every saveDB caller to handle promises.
// A persistent banner is the right tradeoff: the user is informed the
// moment another tab writes; their next save is their explicit choice
// to overwrite. Reload button lets them sync trivially.
function _showCrossTabBanner(accountSwitch) {
  const sameUser = accountSwitch && _formlab_stale_same_user;
  const mode = accountSwitch ? (sameUser ? 'workspace' : 'switch') : 'edit';
  const existing = document.getElementById('formlab-crosstab-banner');
  // Re-render only if the situation escalated (edit → account switch); otherwise
  // leave the existing banner in place.
  if (existing) {
    if (existing.dataset.mode === mode) return;
    existing.remove();
  }
  const div = document.createElement('div');
  div.id = 'formlab-crosstab-banner';
  div.className = 'formlab-crosstab-banner';
  div.dataset.mode = mode;
  div.innerHTML = accountSwitch
    // Different workspace = the browser signed in to another account in another
    // tab. The "your save will overwrite" framing is wrong here (separate cloud
    // workspaces — neither overwrites the other), so say what actually happened.
    ? `
      <span class="ctb-icon" aria-hidden="true">!</span>
      <span class="ctb-msg">${sameUser ? flMsg('ui.db.crosstab_diff_ws', null, "Another tab opened a different workspace. Saving is paused here. Reload to continue there.") : flMsg('ui.db.crosstab_diff_account', null, "This browser signed in to a different account in another tab. Saving is paused here — TTLab uses one account per browser. Reload to continue as that account, or open a separate browser profile / Incognito window to use both at once.")}</span>
      <button type="button" class="ctb-reload" onclick="location.reload()">${flMsg('ui.pwa.reload', null, "Reload")}</button>
    `
    // Same workspace edited in another tab → a genuine overwrite conflict.
    : `
      <span class="ctb-icon" aria-hidden="true">!</span>
      <span class="ctb-msg">${flMsg('ui.db.crosstab_data_changed', null, "Another browser tab changed TTLab data. Your next save here will overwrite those changes.")}</span>
      <button type="button" class="ctb-reload" onclick="location.reload()">${flMsg('ui.db.crosstab_reload_sync', null, "Reload to sync")}</button>
      <button type="button" class="ctb-dismiss" onclick="this.parentElement.remove()" title="${flMsg('ui.db.crosstab_dismiss_title', null, "Dismiss (next save will overwrite)")}">×</button>
    `;
  document.body.appendChild(div);
}
function _hideCrossTabBanner() {
  if (_formlab_stale_tab) return;   // the stale banner stays until reload
  document.getElementById('formlab-crosstab-banner')?.remove();
}

// Cross-tab change detection. We listen on the writer-tag rather than
// the db key directly because the db payload is large; tagging is a
// cheap heartbeat that fires on every save.
window.addEventListener('storage', (e) => {
  if (e.key !== DB_WRITER_KEY) return;
  if (!_isExternalWrite(e.newValue)) return;
  let _w = null; try { _w = JSON.parse(e.newValue) || {}; } catch (_) { _w = {}; }
  if (_w.store && _w.store !== activeDbKey()) return;   // another store (a Local tab vs a cloud tab)
  // The editing tab saved. A read-only tab (or one that took editing over a
  // moment ago, racing the old editor's last save) just reloads the data,
  // unless the write came from another workspace/account (handled below).
  const _sameWs = !(_w.ws && _flOwnWsId() && _w.ws !== _flOwnWsId());
  if (_sameWs && (!flTabIsEditor() || Date.now() - _flClaimedAt < 3000)) { _flTabRefreshSoon(); return; }
  _formlab_external_dirty = true;
  // Different workspace in the writer tag than our own session ⇒ the browser
  // switched accounts in another tab (separate cloud workspaces), NOT a same-data
  // overwrite conflict. Only flag a switch when BOTH sides are known and differ —
  // a missing ws (Free / local-only) falls back to the plain edit-conflict banner.
  let extWs = null;
  try { extWs = (JSON.parse(e.newValue) || {}).ws || null; } catch (_) {}
  const myWs = _flOwnWsId();
  const accountSwitch = !!(extWs && myWs && extWs !== myWs);
  if (accountSwitch) {
    _formlab_stale_tab = true;   // sticky until reload (see saveDB)
    _formlab_stale_same_user = !!(_w.user && _w.user === _flOwnUserId());
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => _showCrossTabBanner(accountSwitch), { once: true });
  } else {
    _showCrossTabBanner(accountSwitch);
  }
  if (typeof toast === 'function') {
    toast(accountSwitch
      ? (_formlab_stale_same_user ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.232a655d08", { defaultValue: "Another tab opened a different workspace." }) : ('Another tab opened a different workspace.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.d579e04906", { defaultValue: "This browser signed in to a different account in another tab." }) : ('This browser signed in to a different account in another tab.')))
      : flMsg('ui.db.toast_data_changed', null, "TTLab data changed in another tab. Reload to see the latest."));
  }
});

function clearExternalEditFlag() {
  _formlab_external_dirty = false;
  _hideCrossTabBanner();
}

// Approximate localStorage cap (~5 MB of UTF-16 chars in most browsers). The
// whole db persists as one blob under DB_KEY, so its length is a good proxy for
// how close we are to the cap. We warn ONCE per session at 85% so a near-full
// device gets a heads-up to free space / export BEFORE a save actually fails —
// especially important for Free users, who have no cloud backup.
// Only while IndexedDB is unusable (Jun, 22 Nov: "is this a problem", on the sandbox's Team workspace at 86%). Since the
// durable copy moved to IndexedDB this blob is a boot cache: filling it costs a slower next load and nothing else, and
// saveDB handles that quietly. The heads-up told every member of a mid-sized workspace, once a session, that their
// changes might stop saving, and to clear a Trash a cloud workspace does not even keep here. With IndexedDB down
// (private mode, blocked) this blob IS the only copy on the device, and the warning is true again.
let _storageWarned = false;
function _storageWarnIfNear(chars) {
  if (_storageWarned) return;
  if (!_dbIdbFailed) return;
  const CAP = 5 * 1024 * 1024;
  if (!(chars >= CAP * 0.85)) return;
  _storageWarned = true;
  if (typeof toast === 'function') {
    toast(flMsg('ui.db.storage_nearly_full', null, "Heads up: TTLab is using most of this device’s local storage. Export a backup and clear old Trash / attachments so your changes keep saving."));
  }
}

// True only when a Pro session has resolved a CLOUD workspace (not Free, not
// Pro local-mode). Used to switch trash from device-local to workspace-derived.
function _isProCloud() {
  try {
    const u = (typeof window !== 'undefined' && window.__pro && window.__pro.getCurrentUser)
      ? window.__pro.getCurrentUser() : null;
    return !!(u && u.workspaceId);
  } catch (_) { return false; }
}

// Sticky per-tab "stale" state: set the moment another tab signs this browser
// in to a DIFFERENT account, cleared only by a reload. From then on this tab's
// in-memory db belongs to the previous account while the browser's auth session
// (shared across tabs) belongs to the new one — so a save here would (a) write
// the old account's data into the local cache the new account's tab now owns
// and (b) push under the new account's token to the old workspace, which RLS
// rejects. Neither is recoverable from inside the tab, so saving is refused
// outright and the banner (with no dismiss) points at Reload. Deliberately NOT
// lifted when the other account signs out again: the tab's session is gone
// either way, and a reload is the only path back to a working, signed-in tab.
let _formlab_stale_tab = false, _formlab_stale_toasted = false, _formlab_stale_same_user = false;
function flTabIsStale() { return _formlab_stale_tab; }

// Hold saves across a bulk operation and write once at the end. Every core
// delete saves the whole workspace, so removing the Large DOE demo (~900
// records) serialized ~1.6 MB 900 times: 10-20 s of frozen page (Jun,
// 2026-09-29). Nested holds are fine; the save runs when the last one ends,
// and only if something asked for one.
var _saveHold = 0, _saveHeldDirty = false;
function flHoldSaves(fn) {
  // sync-exempt: only defers saves; each held write already fired its own _proHook.
  _saveHold++;
  try { return fn(); }
  finally {
    _saveHold--;
    if (!_saveHold && _saveHeldDirty) { _saveHeldDirty = false; saveDB(); }
  }
}

function saveDB() {
  if (_saveHold > 0) { _saveHeldDirty = true; return; }
  // A read-only tab never writes: its copy may be older than the editing
  // tab's, and saving it would overwrite that tab's changes (37p). While the
  // tab lock is still being decided (a few ms at boot) the save is held.
  if (!flTabIsEditor()) {
    if (_flRole === 'pending') { _flPendingDirty = true; return; }
    _flNotSavedNotice();
    return;
  }
  // A write ends any per-draw index (utils.js flPassMemo, build 11l), so a draw
  // never reads one older than this. A held save is a batch in progress (its
  // release saves again); a read-only tab never writes.
  if (typeof flPassInvalidate === 'function') flPassInvalidate();
  // TTLab Tour read-only chapters (Analyze, AI): a sample lab is swapped in
  // memory. Never persist it over the visitor's own Tour records.
  if (typeof window !== 'undefined' && window.__flTour && window.__flTourReadOnly) {
    if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
    return;
  }
  if (_formlab_stale_tab) {
    _showCrossTabBanner(true);
    if (!_formlab_stale_toasted && typeof toast === 'function') {
      _formlab_stale_toasted = true;
      toast(_formlab_stale_same_user ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.90e94a3410", { defaultValue: "Not saved: another tab opened a different workspace. Reload to continue." }) : ('Not saved: another tab opened a different workspace. Reload to continue.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.dc4dbb25b1", { defaultValue: "Not saved — this tab is signed out. Reload to continue." }) : ('Not saved — this tab is signed out. Reload to continue.')));
    }
    return;
  }
  // Quota guard. Wrapping is the only defense against a saveDB() that
  // silently throws — without this, the in-memory db diverges from disk
  // and every subsequent save also fails, with the user none the wiser.
  try {
    // Strip ingredient cover PNGs (`structureImg`, base64) from the persisted
    // blob — they live in the IndexedDB struct-cache instead (regenerable, and
    // they used to bloat localStorage past quota → covers silently failed to save
    // and regenerated every login). In-memory db keeps them for rendering; this
    // only affects what's written to localStorage.
    // Also strip `trash` when on a CLOUD workspace (Pro): there, trash is derived
    // on demand from the workspace's tombstoned rows (the shared, cross-device
    // source of truth), so persisting a per-device copy would both bloat the blob
    // with full snapshots AND risk the cross-user/workspace residue class. Free /
    // local-mode keeps `trash` persisted (it's the only copy).
    const _payload = serializeDb();
    // Quota back-off. Once localStorage is full EVERY save throws, and in a cloud
    // workspace a sync pull or an edit can fire several a second — each one
    // re-serializing MBs, logging, and re-mounting a banner the user just closed.
    // While blocked we skip the write outright and only re-attempt once a minute;
    // the in-memory db is unaffected (it was already the only live copy, since the
    // write was failing anyway). A successful retry clears the block.
    const _key = activeDbKey();
    const _now = Date.now();
    // DURABLE write first, and unconditionally: IndexedDB has no 5 MB ceiling,
    // so this is the copy that must not fail. Fire-and-forget — callers do not
    // await saveDB() and never have.
    _dbIdbPut(_key, _payload, _now).catch(e => {
      _dbIdbFailed = true;
      if (typeof console !== 'undefined') console.warn('[TTLab] durable save failed', e);
      // The durable write is async, so at the moment the cache threw we could
      // not yet know IDB was down. Raise the alarm from HERE instead of waiting
      // for the next save — which the 60s back-off would have skipped anyway,
      // leaving a minute of silent total data loss.
      if (_storageBlockedAt) _showStorageFullBanner();
    });

    // TTLab Tour (/tour): IndexedDB only. The localStorage quota (~5 MB) is
    // shared with the real app on this origin, so a Tour copy there could push
    // someone's real workspace toward its cap. dbReady() adopts the IDB copy on
    // boot because there is no cache stamp to beat it.
    if (typeof window !== 'undefined' && window.__flTour) {
      _markOwnWrite();
      if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
      return;
    }
    // BOOT CACHE write, best-effort. Skipped while backing off from a recent
    // quota failure so we do not re-serialise and re-throw on every mutation.
    if (_bootCacheOff || (_storageBlockedAt && (_now - _storageBlockedAt) < STORAGE_RETRY_MS)) {
      _markOwnWrite();
      if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
      return;
    }
    localStorage.setItem(_key, _payload);
    // Stamp when the cache was written, so dbReady() can tell whether the IDB
    // copy is newer (i.e. the cache went stale because it stopped fitting).
    try { localStorage.setItem(_key + DB_STAMP_SUFFIX, String(_now)); } catch (_) {}
    _storageBlockedAt = 0; _storageBannerDismissed = false;
    _clearStorageFullBanner();             // a successful save means storage is OK again — drop the banner
    _storageWarnIfNear(_payload.length);   // gentle once-per-session heads-up before we hit the cap
    _markOwnWrite();
    // A successful save means this tab won any cross-tab race; clear
    // the banner so we don't keep nagging.
    if (_formlab_external_dirty) clearExternalEditFlag();
    // Keep the sidebar count chips live after ANY mutation (local action OR
    // a remote sync pull) — central hook beats remembering a refresh call in
    // every action handler. Cheap: reads array lengths into ~12 spans.
    if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
  } catch (e) {
    const isQuota = e && (e.name === 'QuotaExceededError'
      || e.code === 22 || e.code === 1014
      || /quota/i.test(String(e.message || e)));
    if (typeof console !== 'undefined' && console.error && !_storageBlockedAt) {
      console.error('[TTLab] saveDB failed:', e);
    }
    if (isQuota) {
      // Back off either way — re-serialising megabytes per mutation to throw
      // again is pure waste. But only ALARM the user if the durable IndexedDB
      // copy is also failing: with IDB healthy the data is saved, and the
      // localStorage cache going cold costs a slightly slower next boot,
      // not a byte of work. Raising a "storage full" banner then would be
      // crying wolf about a problem the app just handled.
      _storageBlockedAt = Date.now();
      if (_dbIdbFailed) _showStorageFullBanner();
      flFreeBootCache();
    } else if (typeof toast === 'function') {
      toast(flMsg('ui.db.save_failed_pre', null, "Save failed — ") + (e && e.message ? e.message : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.0f39e8a1ef", { defaultValue: "unknown error" }) : ('unknown error'))) + flMsg('ui.db.save_failed_suf', null, ". Export a backup to be safe."));
    }
    // Re-throw only when nothing durable was written. A quota error from the
    // boot cache alone is not a failed save any more — export-after-save paths
    // check this to decide whether they may claim success.
    if (!isQuota || _dbIdbFailed) throw e;
  }
}

// ── Durable store: IndexedDB, with localStorage as a boot cache ─────────────
// localStorage is ~5 MB per origin, counted in UTF-16 bytes, and saveDB()
// rewrites the WHOLE database on every mutation. Past the cap every save threw,
// the in-memory db silently diverged from disk, and backups (which read the
// persisted string) inherited the ceiling. IndexedDB has no such limit and is
// already where everything large lives — attachments, the struct cache, the
// backup snapshots, the restore point.
//
// So: IDB is now the DURABLE copy and is always written. localStorage is kept
// as a best-effort BOOT CACHE, because it is the only store readable
// synchronously — `let db = loadDB()` runs at script scope, long before any
// promise could settle, and hundreds of call sites assume `db` is there. When
// the blob fits, boot is instant and unchanged. When it does not, the write is
// skipped rather than fatal, and dbReady() adopts the IDB copy behind the boot
// splash before the app does anything with it.
//
// Cross-tab note: the "edited in another tab" signal rides on the storage
// event, which IDB writes do not fire. Keeping the localStorage write (when it
// fits) preserves that for every normal-sized workspace; an oversized one loses
// the signal, which is a fair trade against not saving at all.
const DB_IDB = 'formlab-store';
const DB_IDB_STORE = 'db';
const DB_STAMP_SUFFIX = '__at';       // localStorage companion: when the cache was written
let _dbIdbFailed = false;             // IDB unusable (private mode, blocked) → localStorage only

function _dbIdbOpen() {
  return new Promise((resolve, reject) => {
    let req; try { req = indexedDB.open(DB_IDB, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(DB_IDB_STORE)) idb.createObjectStore(DB_IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function _dbIdbPut(key, blob, savedAt) {
  return _dbIdbOpen().then(idb => new Promise((res, rej) => {
    const tx = idb.transaction(DB_IDB_STORE, 'readwrite');
    tx.objectStore(DB_IDB_STORE).put({ key, blob, savedAt }, key);
    tx.oncomplete = () => res(true);
    tx.onerror = () => rej(tx.error);
  }));
}
function _dbIdbGet(key) {
  return _dbIdbOpen().then(idb => new Promise((res, rej) => {
    const tx = idb.transaction(DB_IDB_STORE, 'readonly');
    const r = tx.objectStore(DB_IDB_STORE).get(key);
    r.onsuccess = () => res(r.result || null);
    r.onerror = () => rej(r.error);
  }));
}
function _dbIdbDelete(key) {
  return _dbIdbOpen().then(idb => new Promise((res, rej) => {
    const tx = idb.transaction(DB_IDB_STORE, 'readwrite');
    tx.objectStore(DB_IDB_STORE).delete(key);
    tx.oncomplete = () => res(true);
    tx.onerror = () => rej(tx.error);
  }));
}
// The Pro cloud mirror is dropped from BOTH stores (LS1, Team 2E). Sign-out and an account switch
// removed only the localStorage boot cache: the durable IndexedDB copy stayed on disk, and the next
// boot adopted it. Free (`formlab_db`) and Local are never touched. Resolves once both are gone.
// final (sign-out, account switch, removed from the workspace): the page is leaving, so every later
// save is held for good; one landing during the wait (a sync) used to write the mirror back.
function flDropCloudCache(final) {
  if (final) _saveHold++;
  try { localStorage.removeItem(DB_KEY_CLOUD); localStorage.removeItem(DB_KEY_CLOUD + DB_STAMP_SUFFIX); } catch (_) {}
  if (typeof indexedDB === 'undefined') return Promise.resolve(false);
  return _dbIdbDelete(DB_KEY_CLOUD).catch(() => false);
}
// The file-cache keys (doc blobs, shared by content hash) that the device's own stores (Free's
// library; the retired Local one) still use, so a cloud wipe never frees a file only they hold.
async function flDeviceStoreBlobKeys() {
  const keys = new Set();
  const walk = (v, depth) => {
    if (!v || typeof v !== 'object' || depth > 6) return;
    if (Array.isArray(v)) { v.forEach(x => walk(x, depth + 1)); return; }
    if (v.blobRef && v.blobRef.idbKey != null) keys.add(v.blobRef.idbKey);
    for (const k in v) if (k !== 'blobRef') walk(v[k], depth + 1);
  };
  for (const key of [DB_KEY, DB_KEY_LOCAL]) {
    try { const s = localStorage.getItem(key); if (s) walk(JSON.parse(s), 0); } catch (_) {}
    try { const rec = await _dbIdbGet(key); if (rec && rec.blob) walk(typeof rec.blob === 'string' ? JSON.parse(rec.blob) : rec.blob, 0); } catch (_) {}
  }
  return keys;
}
// The cloud mirror's boot cache stopped fitting: the copy left behind is out of date and holds the room everything else in
// localStorage needs. The sync queue lives there too, so a full store kept every change on this device, under "Synced" (6 Nov).
// Only the mirror (never Free's library, its only copy), and only once the live data is safe in IndexedDB; boot adopts that copy.
// No more cache writes this page load, or the next one would fill the room again. Resolves true when room was made.
let _bootCacheOff = false, _bootCacheFreeing = null;
function flFreeBootCache() {
  if (_bootCacheFreeing) return _bootCacheFreeing;
  let key = null; try { key = activeDbKey(); } catch (_) {}
  let held = false; try { held = localStorage.getItem(DB_KEY_CLOUD) != null; } catch (_) {}
  if (key !== DB_KEY_CLOUD || !held || _saveHold > 0 || _dbIdbFailed || _formlab_stale_tab || !flTabIsEditor()) return Promise.resolve(false);
  _bootCacheFreeing = _dbIdbPut(key, serializeDb(), Date.now()).then(() => {
    _bootCacheOff = true;
    localStorage.removeItem(DB_KEY_CLOUD); localStorage.removeItem(DB_KEY_CLOUD + DB_STAMP_SUFFIX);
    return true;
  }).catch(() => false).finally(() => { _bootCacheFreeing = null; });
  return _bootCacheFreeing;
}
// Room for the small writes everything else depends on: the sign-in's token above all.
function flStoreHasRoom() {
  try { localStorage.setItem('fl_room_probe', 'x'.repeat(16384)); localStorage.removeItem('fl_room_probe'); return true; }
  catch (_) { return false; }
}
// A page opening on a full store, before the sign-in reads it (js/supabase.js waits for this). Supabase re-saves the session as
// it starts; refused, that reads as "no session", and the signed-out path deletes the mirror, with any unsent change in it.
// The cache's text goes to IndexedDB first unless a copy at least as new is there.
async function flMakeBootRoom() {
  if (_bootCacheOff || flStoreHasRoom()) return false;
  let key = null, raw = null; try { key = activeDbKey(); raw = localStorage.getItem(DB_KEY_CLOUD); } catch (_) {}
  if (key !== DB_KEY_CLOUD || raw == null) return false;
  const at = _lsStamp(key);
  const rec = await _dbIdbGet(key);
  if (!rec || typeof rec.blob !== 'string' || rec.savedAt < at) await _dbIdbPut(key, raw, at || Date.now());
  _bootCacheOff = true;
  localStorage.removeItem(DB_KEY_CLOUD); localStorage.removeItem(DB_KEY_CLOUD + DB_STAMP_SUFFIX);
  return true;
}
if (typeof window !== 'undefined') { window.flStoreHasRoom = flStoreHasRoom; window.flMakeBootRoom = flMakeBootRoom; window.flFreeBootCache = flFreeBootCache; window.flDropCloudCache = flDropCloudCache; window.flDeviceStoreBlobKeys = flDeviceStoreBlobKeys; }
function _lsStamp(key) {
  try { return Number(localStorage.getItem(key + DB_STAMP_SUFFIX) || 0); } catch (_) { return 0; }
}

// Awaited once at boot, before anything reads `db`. Adopts the IndexedDB copy
// when it is newer than whatever localStorage handed us synchronously — which
// is exactly the case where the cache was too big to write, or was written by
// an older build. In-place key swap, so every module holding a reference to
// `db` sees the adopted data.
// One adoption per page load, shared by every caller (build 11g): init.js on
// DOMContentLoaded and the Pro boot, which must not look at `db` before it lands.
let _dbReadyP = null;
function flDbReadyOnce() {
  if (!_dbReadyP) _dbReadyP = dbReady().then(v => { _dbAdoptRelease(); return v; }, e => { _dbAdoptRelease(); throw e; });
  return _dbReadyP;
}
// No save before the durable copy has been read (build 12d). saveDB() writes
// IndexedDB unconditionally, so a save that ran before adoption wrote the
// localStorage boot cache over the durable copy — and a workspace too big for
// the cache leaves only a stale, near-empty one there. The Pro boot did exactly
// that (marking the session's tier) ~5 ms before dbReady read the store: the
// 20k e2e workspace re-downloaded all 20,000 rows on every reload, and anything
// held only in the durable copy (an offline edit, a Free workspace past 5 MB)
// was overwritten. Saves asked for before adoption are held and run once after
// it (flHoldSaves' mechanism); adoption starts at load, with a 10 s release in
// case IndexedDB never answers.
let _dbAdoptHeld = false;
function _dbAdoptRelease() {
  // sync-exempt: only replays saves held during boot; each held write already fired its own _proHook.
  if (!_dbAdoptHeld) return;
  _dbAdoptHeld = false;
  _saveHold--;
  if (!_saveHold && _saveHeldDirty) { _saveHeldDirty = false; saveDB(); }
}
if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined' && !window.__flNoAdoptHold) {
  _dbAdoptHeld = true;
  _saveHold++;
  setTimeout(() => { try { flDbReadyOnce(); } catch (_) { _dbAdoptRelease(); } }, 0);
  setTimeout(_dbAdoptRelease, 10000);
}
async function dbReady() {
  const key = activeDbKey();
  try {
    const rec = await _dbIdbGet(key);
    if (!rec || typeof rec.blob !== 'string') return false;
    if (rec.savedAt <= _lsStamp(key)) return false;      // cache is current
    const parsed = JSON.parse(rec.blob);
    Object.keys(db).forEach(k => { delete db[k]; });
    Object.assign(db, _normalizeDb ? _normalizeDb(parsed) : parsed);
    return true;
  } catch (e) {
    _dbIdbFailed = true;
    if (typeof console !== 'undefined') console.warn('[TTLab] dbReady', e);
    return false;
  }
}

// Quota state. `_storageBlockedAt` is when the last quota failure happened —
// while set (and fresh) saveDB() skips the write entirely instead of throwing
// once per mutation. `_storageBannerDismissed` remembers the user closed the
// banner so it does not immediately re-mount on the next failed save.
let _storageBlockedAt = 0;
let _storageBannerDismissed = false;
const STORAGE_RETRY_MS = 60 * 1000;

// The exact bytes saveDB() would write: ingredient cover PNGs stripped (they
// live in the IndexedDB struct-cache and used to blow the localStorage quota),
// and `trash` stripped on Pro cloud (derived there from tombstoned rows).
// Exposed so backups can snapshot the LIVE db through the same filter instead
// of re-reading whatever last managed to reach localStorage.
function serializeDb(src) {
  const _proCloud = _isProCloud();
  return JSON.stringify(src || db, (k, v) =>
    (k === 'structureImg' || (k === 'trash' && _proCloud)) ? undefined : v);
}

// ---- "Storage full" sticky banner -------------------------------------------
// localStorage has hit its cap (~5 MB) and saveDB() can no longer persist — a
// persistent, data-affecting state (every edit silently fails) that deserves
// more than a toast. Shown from saveDB()'s quota catch; auto-cleared by the next
// successful save. Idempotent (one banner) and self-mounting (no view needed).
function _showStorageFullBanner() {
  if (typeof document === 'undefined' || document.getElementById('storage-full-banner')) return;
  if (_storageBannerDismissed) return;    // closed by the user; a successful save re-arms it
  const b = document.createElement('div');
  b.id = 'storage-full-banner';
  b.className = 'storage-full-banner';
  b.innerHTML =
    '<span class="sfb-icon" aria-hidden="true">⚠️</span>' +
    '<span class="sfb-msg"><strong>' + flMsg('ui.db.sfb_title', null, "This browser’s storage is full — your last change wasn’t saved.") + '</strong> ' +
    flMsg('ui.db.sfb_body', null, "This is the browser’s own ~5 MB store for your records, not your cloud storage or your attachments — emptying Trash or deleting files will not free it. Export a backup, then open Manage data.") + '</span>' +
    '<span class="sfb-actions">' +
      '<button class="sfb-btn" type="button" onclick="if(typeof exportData===\'function\')exportData()">' + flMsg('ui.db.export_backup', null, "Export backup") + '</button>' +
      // Opening Manage data IS the acknowledgement — stand the notice down so it
      // doesn't cover the screen the user just opened to fix the problem. It
      // re-arms on the next failed save after a successful one.
      '<button class="sfb-btn sfb-btn-2" type="button" onclick="_dismissStorageFullBanner();if(typeof openSettingsModal===\'function\')openSettingsModal(\'data\');else if(typeof navigate===\'function\')navigate(\'data\')">' + flMsg('ui.db.manage_data', null, "Manage data") + '</button>' +
      '<button class="sfb-close" type="button" aria-label="' + flMsg('ui.test.dismiss', null, "Dismiss") + '" onclick="_dismissStorageFullBanner()">×</button>' +
    '</span>';
  document.body.appendChild(b);
}
function _dismissStorageFullBanner() { _storageBannerDismissed = true; _clearStorageFullBanner(); }
function _clearStorageFullBanner() {
  if (typeof document === 'undefined') return;
  const b = document.getElementById('storage-full-banner');
  if (b) b.remove();
}

// Single source of truth for the "persist a direct-mutation edit AND enqueue a
// cloud sync" contract that the per-view helpers (_fmlSyncSave / _ingSyncSave /
// _smpSyncSave / _batchSyncSave / _docPersistIngredient) wrap. Stamp updatedAt
// (LWW), persist, fire the sync hook. db.js loads first, so now/saveDB/_proHook
// are always defined here — no typeof guards needed.
// keys (optional): the fields this edit changed. The Team reason prompt reads them to say whether the approval is
// kept (js/pro/index.js _reasonKeeps). Returns true once saved; the Pro write gate returns null when it holds or
// refuses the save.
function _persistAndSync(entity, rec, keys) {
  if (!rec) return;
  rec.updatedAt = now();
  rec.editedAt = rec.updatedAt;   // a person's edit (see _markEdited)
  saveDB();
  _proHook(entity, 'update', rec);
  return true;
}

// After a bulk data action launched from the Settings modal (import, wipe, demo
// dataset loads): close Settings and re-render the app so the user lands on the
// fresh data instead of a stale screen hidden behind the modal.
function _closeSettingsAndGo(view) {
  if (typeof closeSettingsModal === 'function') { try { closeSettingsModal(); } catch (_) {} }
  if (typeof navigate === 'function') navigate(view || 'dashboard');
  // After a significant data action, reset scroll so the sync-state indicator
  // (top of the sidebar nav) and the dashboard header are both in view — runs
  // after navigate()'s render via a 0ms defer.
  setTimeout(function () {
    try {
      var nav = document.querySelector('#sidebar nav'); if (nav) nav.scrollTop = 0;
      var sb = document.getElementById('sidebar'); if (sb) sb.scrollTop = 0;
      var content = document.getElementById('content') || document.querySelector('.content, .main-content, #main, main');
      if (content) content.scrollTop = 0;
      window.scrollTo(0, 0);
    } catch (_) {}
  }, 0);
}

let db = loadDB();
// Hydrate the restore-point metadata (and migrate any legacy localStorage slot
// off the quota-constrained store — that migration alone frees ~2 MB on any
// workspace that ever loaded a demo). Fire-and-forget; the Settings card reads
// _rpMeta and re-renders on navigation.
try { if (typeof initRestorePoint === 'function') initRestorePoint(); } catch (_) {}

// First-run policy: EVERY new install starts EMPTY — no preloaded demo data.
// (This used to auto-load data/seed.json for Free first-run; Pro already started
// empty.) Rationale: a clean slate keeps cloud sync predictable — a Free user who
// later upgrades to Pro migrates only their REAL work into the new workspace,
// never demo clutter. Demo data is still available on demand via
// Settings → Data → "Load demo data" (loadSeedDataConfirmed), so onboarding/
// exploration is one click away. Kept as a no-op (rather than deleted) so the
// init.js call site and doc references stay valid; safe to remove in a cleanup.
async function loadSeedIfFirstRun() {
  return false;
}

function migrateUids() {
  // Back-fill UIDs for any records created before this feature
  let dirty = false;
  db.projects.forEach(x => { if (!x.uid) { x.uid = genUid('PROJ', db.projects.filter(y => y.uid)); dirty = true; } });
  db.ingredients.forEach(x => { if (!x.uid) { x.uid = genUid('ING', db.ingredients.filter(y => y.uid)); dirty = true; } });
  db.formulations.forEach(x => { if (!x.uid) { x.uid = genUid('FORM', db.formulations.filter(y => y.uid)); dirty = true; } });
  db.batches.forEach(x => { if (!x.uid) { x.uid = genUid('BATCH', db.batches.filter(y => y.uid)); dirty = true; } });
  db.samples.forEach(x => { if (!x.uid) { x.uid = genUid('SAMP', db.samples.filter(y => y.uid)); dirty = true; } });
  db.testResults.forEach(x => { if (!x.uid) { x.uid = genUid('TEST', db.testResults.filter(y => y.uid)); dirty = true; } });
  db.templates.forEach(x => { if (!x.uid) { x.uid = genUid('TMPL', db.templates.filter(y => y.uid)); dirty = true; } });
  (db.parameters || []).forEach(x => { if (!x.uid) { x.uid = genUid('PARAM', db.parameters.filter(y => y.uid)); dirty = true; } });
  (db.equipment || []).forEach(x => { if (!x.uid) { x.uid = genUid('EQP', db.equipment.filter(y => y.uid)); dirty = true; } });
  if (dirty) saveDB();
}

// ---- Project operations ----
// ---- CRUD operations
// Every create/update/delete below adds a single _proHook() call after
// saveDB() so Pro's sync module sees each persisted change. Trailing
// position is intentional: hook fires only after the local commit
// succeeds, so a saveDB() throw (e.g. quota exceeded) doesn't enqueue
// a phantom mutation to sync upstream.
function createProject(data) {
  const p = { id: uid(), uid: genUid('PROJ', db.projects), createdAt: now(), updatedAt: now(), ...data };
  db.projects.push(p);
  _audit('create', 'project', p.id, `Created project "${p.name || p.uid}"`);
  saveDB(); _proHook('project', 'create', p); if (typeof flashNewRow === 'function') flashNewRow(p.id); return p;
}
function updateProject(id, data) {
  const i = db.projects.findIndex(x => x.id === id);
  if (i < 0) return null;
  const _prev = db.projects[i];
  db.projects[i] = { ...db.projects[i], ...data, updatedAt: now() };
  _audit('update', 'project', id, `Updated project "${db.projects[i].name || db.projects[i].uid}"`, _changedFieldNames(data, _prev));
  saveDB(); _proHook('project', 'update', db.projects[i]); return db.projects[i];
}
// RD1 (0152): only the owner and lab managers (project.restrict) move a restricted project to Trash or
// back; the server refuses anyone else. No capability list (Pro, Free, Local): nothing to gate.
function _rd1CanRestrict() {
  const c = typeof window !== 'undefined' ? window.flMyCaps : null;
  return !Array.isArray(c) || c.includes('project.restrict');
}
function deleteProject(id) {
  const item = db.projects.find(x => x.id === id);
  if (!item) return;
  if (item.restricted === true && !_rd1CanRestrict()) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.00226b4077", { defaultValue: "Only the owner or a lab manager can delete a restricted project." }) : ('Only the owner or a lab manager can delete a restricted project.')));
    return;
  }
  db.projects = db.projects.filter(x => x.id !== id);
  // Note: formulations keep their projectId — if the project is later restored
  // they reconnect automatically. If permanently deleted, the link becomes stale
  // (callers should treat unknown projectIds as "no project").
  _trashPush('project', item);
  _audit('delete', 'project', id, `Deleted project "${item.name || item.uid}" (moved to trash)`);
  saveDB(); _proHook('project', 'delete', { id });
}
function getProject(id) { return db.projects.find(x => x.id === id); }

// ---- Exploration (build 12b) ------------------------------------------------
// DOE and screening runs are meant to probe the edges, so their readings fail
// specs by design. They used to flood Needs Attention: on the demo workspace 321
// of 323 "out of spec" were DOE runs, burying the 2 real product failures.
// A formula is EXPLORATION when its project is marked so (project.exploratory),
// it is marked itself, or it came out of a saved DOE design, unless it was
// Approved (a run promoted to a product counts as a product again). Their
// results still show everywhere; only the alerts step back, to one summary line.
function flExplorationFormulaIds() {
  const build = () => {
    const out = new Set();
    const proj = new Set((db.projects || []).filter(p => p && p.exploratory).map(p => p.id));
    const fromDoe = new Set();
    (db.doeDesigns || []).forEach(d => (d && d.formulationIds || []).forEach(id => fromDoe.add(id)));
    (db.formulations || []).forEach(f => {
      if (!f) return;
      if (f.exploratory || proj.has(f.projectId) || (fromDoe.has(f.id) && f.status !== 'Approved')) out.add(f.id);
    });
    return out;
  };
  return (typeof flPassMemo === 'function') ? flPassMemo('explorationIds', build) : build();
}
function flIsExplorationFormula(fid) { return !!fid && flExplorationFormulaIds().has(fid); }
// Projects that look like explorations but aren't marked (named DOE / screening /
// exploration, or mostly made of DOE-design runs): Needs Attention offers to mark them.
function flExplorationCandidates() {
  const marked = flExplorationFormulaIds();
  const fromDoe = new Set();
  (db.doeDesigns || []).forEach(d => (d && d.formulationIds || []).forEach(id => fromDoe.add(id)));
  const byProj = new Map();
  (db.formulations || []).forEach(f => { if (f && f.projectId) { let a = byProj.get(f.projectId); if (!a) byProj.set(f.projectId, a = []); a.push(f); } });
  return (db.projects || []).filter(p => {
    if (!p || p.exploratory) return false;
    const fs = byProj.get(p.id) || [];
    if (!fs.length || fs.every(f => marked.has(f.id))) return false;
    const named = /\b(DOE|D\.O\.E\.|screening|exploration|exploratory|design of experiments)\b/i.test(p.name || '');
    const doeShare = fs.filter(f => fromDoe.has(f.id)).length / fs.length;
    return named || doeShare >= 0.5;
  });
}
// Resolve the Project a batch/sample/test belongs to, via its formula chain.
// (batch/sample/test → formulationId → formulation.projectId → project).
function _projectOfRecord(rec) {
  if (!rec) return null;
  let fid = rec.formulationId;
  if (!fid && rec.sampleId) { const s = db.samples.find(x => x.id === rec.sampleId); fid = s && s.formulationId; }
  if (!fid && rec.batchId)  { const b = db.batches.find(x => x.id === rec.batchId);  fid = b && b.formulationId; }
  const f = fid ? db.formulations.find(x => x.id === fid) : null;
  return f ? db.projects.find(p => p.id === f.projectId) : null;
}
// A record made from another (Duplicate, paste, bundle import) gets its OWN file
// entries: same stored bytes, new ids, cover re-pointed, no inherited file Trash
// or delete markers. Duplicates used to share the source's arrays by reference,
// so a file added to one landed on both and a delete could hit the wrong record
// (attachment lookups go by id). Returns a new object; `rec` is not changed.
function flFreshFileCopies(rec) {
  if (!rec || typeof rec !== 'object') return rec;
  const out = { ...rec };
  const idMap = {};
  const fresh = (list, mint) => (Array.isArray(list) ? list : []).filter(Boolean).map(f => {
    const c = JSON.parse(JSON.stringify(f));
    const nid = mint();
    if (f.id != null) idMap[String(f.id)] = nid;
    c.id = nid;
    delete c._readdedAt; delete c._wasCover;
    return c;
  });
  const attId = () => 'att-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  if (Array.isArray(rec.fileAttachments)) out.fileAttachments = fresh(rec.fileAttachments, attId);
  if (Array.isArray(rec.documents)) out.documents = fresh(rec.documents, uid);
  if (rec.coverAttId != null) {
    const n = idMap[String(rec.coverAttId)];
    if (n) out.coverAttId = n; else delete out.coverAttId;
  }
  delete out._trashedFiles;
  delete out._delFiles;
  delete out._purgedFiles;
  return out;
}

function duplicateProject(id) {
  const src = getProject(id);
  if (!src) return null;
  // A restricted project's copy stays restricted (Team walls), which only the owner or a lab manager
  // may set (0144); anyone else's copy would be refused by the server, so it's refused here, saying why.
  const _caps = typeof window !== 'undefined' ? window.flMyCaps : null;
  if (src.restricted === true && !(Array.isArray(_caps) && _caps.includes('project.restrict'))) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.eb1cd01578", { defaultValue: "A restricted project can only be duplicated by the owner or a lab manager." }) : ('A restricted project can only be duplicated by the owner or a lab manager.')));
    return null;
  }
  const { id: _id, uid: _uid, createdAt: _c, updatedAt: _u, ...rest } = flFreshFileCopies(src);
  const copy = createProject({
    ...rest,
    name: src.name + ' (Copy)',
    status: 'Draft',
  });
  return copy;
}

// ---- Ingredient operations ----
function createIngredient(data) {
  const ing = {
    id: uid(), uid: genUid('ING', db.ingredients), createdAt: now(),
    // ---- Inventory Tier 1 defaults ----
    // stockOnHand / stockUnit / reorderThreshold are optional. When null the
    // ingredient simply isn't tracked — Adjust Stock from the detail page
    // turns it on, no migration required for legacy records.
    stockOnHand: null, stockUnit: '', reorderThreshold: null,
    ...data,
  };
  db.ingredients.push(ing);
  _audit('create', 'ingredient', ing.id, `Created ingredient "${ing.name || ing.uid}"`);
  if (typeof flActivate === 'function') flActivate('ingredient');   // activation milestone (once/user)
  saveDB();
  _proHook('ingredient', 'create', ing);
  if (typeof flashNewRow === 'function') flashNewRow(ing.id);
  return ing;
}

// ====== Inventory Tier 1 — stock movements ======================
// Append-only log of stock changes, mirrors db.auditLog. Each entry:
//   { id, ingredientId, delta, unit, reason, batchId?, note, actor, at }
// `reason` ∈ { 'receive' | 'consume' | 'set' | 'batch' | 'batch-reverse'
//             | 'batch-adjust' | 'lot-delete' | 'correction' }
// 'lot-delete' is the write-off posted when a lot is deleted WITH its remaining
// balance (deleteLotUI's pre-ticked option) — the lot's own twin of
// 'batch-reverse'. It carries lotId and no batchId.
// `batchId` populated only for Tier 2 auto-decrement entries so movement
// history can click through to the batch that consumed the stock.

// Apply a stock-movement, mutating the ingredient's stockOnHand AND
// appending to db.stockMovements. Returns the appended record, or null
// if the ingredient doesn't exist. Pass `silent: true` in opts to skip
// the audit-log entry (used when multiple movements are part of a single
// user action — caller emits one summary audit).
// Reasons that legitimately CAN push stockOnHand below zero:
//   - 'set'           — absolute set; user-driven; could target negative
//   - 'correction'    — manual reconciliation; user knows the truth
//   - 'receive'       — always positive in practice; safe default
//   - '*-reverse'     — undoing a prior movement; symmetric by construction
//   - '*-restore'     — re-applying after trash restore; replays history
// Reasons that should NEVER push below zero (conservation invariant):
//   - 'batch', 'sample', 'consume', 'batch-adjust' — physical material use
// Callers needing to bypass (e.g. import-from-export replay) pass opts.force.
// Ceiling on the quantity ONE movement may carry (or, for an absolute set, on
// the value being set). Not a policy limit — a precision one. Float64 holds
// ~15.95 significant digits, so a ledger that promises 6 decimals is only exact
// below ~1e9; past that a running total starts absorbing the small deltas added
// to it and the history can no longer be reconciled by replaying it. A single
// 1e291 lot receipt on 2026-09-20 destroyed a real 74.525021 lb balance the
// instant it landed — irrecoverably, since every later repair was computed as a
// delta against the ruined number. So this is a data-integrity guard, and
// opts.force does NOT lift it: no caller has a legitimate use for a delta that
// breaks the ledger's own precision contract.
const STOCK_QTY_MAX = 1e9;

const _STOCK_REASONS_ALLOW_NEG = new Set([
  'set', 'correction', 'receive',
  'batch-reverse', 'batch-restore',
  'batch-add-reverse', 'batch-add-restore',   // manual-spike refund/replay (positive by construction)
  'sample-reverse', 'sample-restore',
]);

// A movement's time is also its place in the ledger: balances fold in (at, id) order since 24n.
// Two movements in the same millisecond — a lot's write-off and its reversal on a quick restore,
// a count and the draw right after it — fell back on their random ids, so the replay order was a
// coin toss (CI: "the write-off is undone on the lot" failed once on 4eb2ad39, passed on rerun).
// This device's movements now get strictly increasing times, at least 1 ms apart. Across devices
// a tie is still broken by id, which is deterministic everywhere.
let _stockLastAtMs = 0;
function _stockMovementAt() {
  let t = Date.now();
  if (t <= _stockLastAtMs) t = _stockLastAtMs + 1;
  _stockLastAtMs = t;
  return new Date(t).toISOString();
}
function recordStockMovement(payload, opts) {
  if (!payload || !payload.ingredientId) return null;
  const ing = (db.ingredients || []).find(i => i.id === payload.ingredientId);
  if (!ing) return null;
  if (!Array.isArray(db.stockMovements)) db.stockMovements = [];
  const delta = parseFloat(payload.delta);
  if (!isFinite(delta)) return null;
  const unit = payload.unit || ing.stockUnit || '';
  const reason = payload.reason || 'correction';

  // Conservation guard. Consume-like reasons aren't allowed to pull the
  // ledger below zero — you can't physically use material you don't have.
  // This is the data-layer back-stop; the UI confirm modals already warn
  // users at decision time, but a runaway code path or scripted call
  // could otherwise corrupt the ledger silently (caught 2026-05-31 in a
  // stress test where a direct delta of -100 against stock 0.000001
  // landed cleanly at -99.999999).
  const curStock = parseFloat(ing.stockOnHand);
  const before = isFinite(curStock) ? curStock : 0;
  // An absolute set is AUTHORITATIVE: the caller passes the number that should
  // end up on hand (setTo), so assign it instead of re-deriving before + delta.
  // The two agree in ordinary use, but a delta only round-trips while both
  // numbers share an exponent: from a ruined total like 1e291, the target is
  // absorbed (74.525021 - 1e291 === -1e291) and "= Set absolute" silently lands
  // on 0 instead of the typed value — which made the one tool built for fixing
  // a bad balance the one tool that could not fix one. The recorded delta stays
  // as-is so the history still reads as a single linear step.
  const setToRaw = (payload.setTo != null && payload.setTo !== '') ? parseFloat(payload.setTo) : NaN;
  const absolute = isFinite(setToRaw);
  const after = absolute ? +setToRaw.toFixed(6) : +((before + delta).toFixed(6));
  // Precision ceiling (see STOCK_QTY_MAX). Judged on the TARGET for an absolute
  // set and on the delta otherwise — so setting a sane value is always allowed,
  // however broken the number it replaces. That is what keeps a poisoned
  // balance repairable through the normal UI.
  const magnitude = Math.abs(absolute ? setToRaw : delta);
  if (magnitude > STOCK_QTY_MAX) {
    const msg = flMsg('ui.db.stock_limit', { kind: absolute ? flMsg('ui.db.stock_level', null, "Stock level") : flMsg('ui.audit.type.stock_movement', null, "Stock movement"), qty: magnitude, unit, name: ing.name || ing.uid, max: STOCK_QTY_MAX }, "{{kind}} of {{qty}} {{unit}} on \"{{name}}\" exceeds the {{max}} {{unit}} ledger limit. Movement skipped.");
    if (typeof console !== 'undefined' && console.warn) console.warn(`[TTLab inventory] ${msg}`);
    if (typeof toast === 'function') toast(msg);
    return null;
  }
  const wouldGoNeg = delta < 0 && after < 0;
  const forced = !!(opts && opts.force);
  if (wouldGoNeg && !forced && !_STOCK_REASONS_ALLOW_NEG.has(reason)) {
    const msg = flMsg('ui.db.stock_short', { name: ing.name || ing.uid, have: before, unit, qty: -delta, reason }, "Not enough \"{{name}}\" in stock: have {{have}} {{unit}}, attempting to remove {{qty}} {{unit}} ({{reason}}). Movement skipped.");
    if (typeof console !== 'undefined' && console.warn) console.warn(`[TTLab inventory] ${msg}`);
    if (typeof toast === 'function') toast(msg);
    return null;
  }

  // A caller may name the movement (24m): the batch-start take derives its ids from the batch,
  // so two devices starting the same batch from the same synced state write the SAME records
  // and sync keeps one of each. An id this device already holds is not applied twice.
  if (payload.id && db.stockMovements.some(m => m && m.id === payload.id)) {
    return db.stockMovements.find(m => m && m.id === payload.id);
  }
  // Give the ingredient (and lot) a base from what it shows BEFORE this movement
  // joins the ledger, so the fold keeps every balance as shown (24n).
  _stockEnsureIngBase(ing, _stockMovesOf('ingredientId', ing.id));
  const _lotLive = (payload.lotId && Array.isArray(db.lots)) ? db.lots.find(l => l.id === payload.lotId) : null;
  if (_lotLive) _stockEnsureLotBase(_lotLive, _stockMovesOf('lotId', _lotLive.id));
  const lotSetRaw = (payload.lotSetTo != null && payload.lotSetTo !== '') ? parseFloat(payload.lotSetTo) : NaN;
  const entry = {
    id: payload.id || uid(),
    ingredientId: ing.id,
    delta,
    unit,
    reason,
    batchId: payload.batchId || null,
    // sampleId mirrors batchId for the opt-in mini-prep consumption flow.
    // When a sample with no batchId, a quantity, and a formula opts in
    // via the checkbox on the New Sample modal, its movements are
    // tagged with sampleId so we can reverse on delete + re-apply on
    // restore (same shape as the batch flow).
    sampleId: payload.sampleId || null,
    // Tier 3: which lot this delta drew from / added to (optional, backward
    // compatible — legacy movements have no lotId). Lets traceability link a
    // batch's consumption to specific lots and keep each lot's balance current.
    lotId: payload.lotId || null,
    note: payload.note || '',
    actor: _currentActor(),
    at: _stockMovementAt(),
    updatedAt: now(),          // append-only, but lets the LWW merge treat movements uniformly
  };
  // A stock count says what it set, so every device's fold lands on it (24n).
  if (absolute) entry.setTo = after;
  if (entry.lotId && isFinite(lotSetRaw)) entry.lotSetTo = Math.max(0, +lotSetRaw.toFixed(6));
  // HL1: a draw from a lot on hold, made with an override, keeps the reason (inventory.js _heldGateMount).
  if (entry.lotId && payload.heldUse && payload.heldUse.reason) entry.heldUse = { reason: String(payload.heldUse.reason).slice(0, 200), status: payload.heldUse.status || 'hold' };
  db.stockMovements.push(entry);
  // Sync the movement to the workspace (entity 'stockMovement'). The ingredient
  // hook below carries the new stockOnHand; this carries the ledger entry.
  _proHook('stockMovement', 'create', entry);
  // Update the ingredient — initialize stockOnHand if missing (first
  // movement is what turns tracking on). Belt-and-braces 6-decimal
  // rounding scrubs any accumulated IEEE 754 dust from historical
  // deltas: every new movement settles the running sum to a clean
  // value, so dust doesn't compound across years of activity even if
  // some legacy movement landed with a tail. Matches the precision
  // computeBatchConsumption / computeBatchAdjustment use at the
  // inventory boundary; 6 decimals is well finer than any practical
  // stock unit (microgram in kg-terms, microlitre in L-terms).
  // With a base, the balance IS the fold — the same number a pull re-derives,
  // even when a teammate's movement sorts after this one (24n).
  const _ingFold = _stockIngValue(ing, _stockMovesOf('ingredientId', ing.id));
  ing.stockOnHand = _ingFold != null ? _ingFold : after;
  // The first movement sets the unit; with an unlocked stock unit (nothing counted in it, 5 Dec) the user's pick replaces it.
  if (unit && (!ing.stockUnit || (ing.stockUnit !== unit && _stockMovesOf('ingredientId', ing.id).length === 1 && !(db.lots || []).some(l => l && l.ingredientId === ing.id && l.id !== entry.lotId)))) ing.stockUnit = unit;
  ing.updatedAt = now();
  // Tier 3: if this movement is tied to a lot, keep that lot's remaining
  // balance in step with the same delta (clamped at 0, 6-dp like stockOnHand).
  // The ledger is thus the single mutator of both stockOnHand and qtyRemaining,
  // so they can never drift. Sync the lot too (its qtyRemaining is LWW state).
  if (entry.lotId && Array.isArray(db.lots)) {
    const lot = db.lots.find(l => l.id === entry.lotId);
    if (lot) {
      const lotCur = parseFloat(lot.qtyRemaining);
      // lotSetTo is the lot-level twin of setTo: "= Set remaining" knows the
      // balance it wants, so assign it rather than re-deriving it from a delta
      // that a ruined qtyRemaining would absorb.
      const _lotFold = _stockLotValue(lot, _stockMovesOf('lotId', lot.id));
      lot.qtyRemaining = _lotFold != null ? _lotFold : isFinite(lotSetRaw)
        ? Math.max(0, +lotSetRaw.toFixed(6))
        : Math.max(0, +(((isFinite(lotCur) ? lotCur : 0) + delta).toFixed(6)));
      lot.updatedAt = now();
      if (_stockMayPush('lot')) _proHook('lot', 'update', lot);
    }
  }
  if (!(opts && opts.silent) && typeof _audit === 'function') {
    const sign = delta > 0 ? '+' : '';
    _audit('update', 'ingredient', ing.id, `Stock movement on "${ing.name || ing.uid}": ${sign}${delta} ${unit} (${entry.reason})`);
  }
  saveDB();
  // stockOnHand is a synced ingredient field. A role the server refuses the
  // ingredient row (a Technician) leaves it to the movement: every device
  // re-derives on-hand from the ledger (24n).
  if (_stockMayPush('ingredient')) _proHook('ingredient', 'update', ing);
  return entry;
}

// Set absolute stockOnHand (mode='set'). Logs a synthetic delta movement
// so the history stays linear (delta = new - old), and passes the target as
// setTo so the result is the typed number even when the delta itself cannot
// express the move (a balance ruined by an oversized entry — see setTo in
// recordStockMovement).
function setStockOnHand(ingredientId, newAmount, unit, note) {
  const ing = (db.ingredients || []).find(i => i.id === ingredientId);
  if (!ing) return null;
  const cur = parseFloat(ing.stockOnHand);
  const oldAmt = isFinite(cur) ? cur : 0;
  const tgt = parseFloat(newAmount);
  if (!isFinite(tgt)) return null;
  return recordStockMovement({
    ingredientId, delta: +(tgt - oldAmt).toFixed(6), unit: unit || ing.stockUnit,   // 6 dp: a stocktake logged -0.010000000000005116 (11 Dec)
    // setTo makes the set genuinely absolute; delta rides along so the
    // movements history still reads as one linear step.
    reason: 'set', setTo: tgt, note: note || '',
  });
}

// ====== Balances two devices agree on (24n) ===================================
// The ledger syncs row by row (append-only, every movement survives), but the
// running balances ride the ingredient (stockOnHand) and lot (qtyRemaining)
// rows, which sync merges whole-record, last writer wins. Two devices drawing
// on one ingredient at about the same time each wrote their own balance: the
// ledger kept both draws, on-hand kept one (e2e stock-concurrent: 143 on hand,
// 133 in the ledger). So a balance is now DERIVED: a base plus the ledger,
// folded in time order, and every device recomputes it after a pull.
//   stockBase / qtyBase — the part of the balance the ledger doesn't explain
//     (demo and CSV numbers, anything from before the ledger). Set once per
//     record from what it shows (Jun, 10-14: keep balances as shown, never snap
//     them to the ledger), and again whenever a balance is written directly.
//   stockBaseFrom / qtyBaseFrom — {at, id} of the last movement the base
//     already includes, only when a history can't be replayed linearly (a lot
//     clamped at 0, a total ruined by an oversized entry): then only later
//     movements count.
// A movement with setTo (lotSetTo) is a stock count: the balance becomes that
// number whatever came before it. Movements logged before 24n carry no setTo
// and count as their delta. A lot clamps at 0 once, at the end, so an overdraw
// two devices made together is still repaid by a later refund.
function _stockNum(v) { const n = parseFloat(v); return isFinite(n) ? n : null; }
function _stockKey(m) { return String((m && m.at) || '') + '|' + String((m && m.id) || ''); }
function _stockSort(list) { return list.slice().sort((a, b) => { const x = _stockKey(a), y = _stockKey(b); return x < y ? -1 : x > y ? 1 : 0; }); }
function _stockFold(base, from, moves, setKey) {
  const fk = from ? _stockKey(from) : null;
  let bal = base;
  for (const m of moves) {
    if (fk !== null && _stockKey(m) <= fk) continue;
    const set = _stockNum(m[setKey]);
    if (set != null) { bal = +set.toFixed(6); continue; }
    const d = _stockNum(m.delta);
    if (d != null) bal = +(bal + d).toFixed(6);
  }
  return bal;
}
function _stockIngValue(ing, moves) {
  const base = _stockNum(ing.stockBase);
  return base == null ? null : _stockFold(base, ing.stockBaseFrom || null, moves, 'setTo');
}
function _stockLotValue(lot, moves) {
  const base = _stockNum(lot.qtyBase);
  return base == null ? null : Math.max(0, _stockFold(base, lot.qtyBaseFrom || null, moves, 'lotSetTo'));
}
// Give `rec` the base that makes the fold show `want` (moves sorted). A linear
// base when replaying from it lands on `want`; otherwise anchored after the
// last movement. Returns true when the base changed.
function _stockSetBase(rec, want, moves, isLot) {
  const bk = isLot ? 'qtyBase' : 'stockBase', fk = isLot ? 'qtyBaseFrom' : 'stockBaseFrom';
  const value = isLot ? _stockLotValue : _stockIngValue;
  const prev = JSON.stringify([rec[bk], rec[fk] || null]);
  const sum = moves.reduce((s, m) => s + (_stockNum(m.delta) || 0), 0);
  rec[bk] = +(want - sum).toFixed(6);
  delete rec[fk];
  if (!isFinite(rec[bk]) || Math.abs(value(rec, moves) - want) > 1e-6) {
    const last = moves[moves.length - 1];
    rec[bk] = +want.toFixed(6);
    if (last) rec[fk] = { at: last.at || '', id: last.id || '' };
  }
  return JSON.stringify([rec[bk], rec[fk] || null]) !== prev;
}
function _stockMovesOf(key, id) {
  return _stockSort((db.stockMovements || []).filter(m => m && m[key] === id));
}
// First base for a record that has none (from the balance it shows now).
function _stockEnsureIngBase(ing, moves) {
  if (_stockNum(ing.stockBase) != null) return false;
  const cur = _stockNum(ing.stockOnHand);
  if (cur == null && !moves.length) return false;            // not tracked
  if (cur == null) { ing.stockBase = 0; delete ing.stockBaseFrom; return true; }   // nothing outside the ledger yet
  return _stockSetBase(ing, cur, moves, false);
}
function _stockEnsureLotBase(lot, moves) {
  if (_stockNum(lot.qtyBase) != null) return false;
  return _stockSetBase(lot, _stockNum(lot.qtyRemaining) || 0, moves, true);
}
// A balance written directly (CSV import, a restored lot's catch-up): move the
// base so the fold keeps showing it. No-op for a record without a base yet.
function _stockRebaseIng(ing) {
  if (!ing || _stockNum(ing.stockBase) == null) return false;
  const cur = _stockNum(ing.stockOnHand);
  return cur != null && _stockSetBase(ing, cur, _stockMovesOf('ingredientId', ing.id), false);
}
function _stockRebaseLot(lot) {
  if (!lot || _stockNum(lot.qtyBase) == null) return false;
  return _stockSetBase(lot, _stockNum(lot.qtyRemaining) || 0, _stockMovesOf('lotId', lot.id), true);
}
// May this device send this record type? A Team role the server would refuse
// (a Technician holds inventory.move, not library.edit, so not the ingredient
// row): the refused push is restored and toasted on every try. Such a device
// corrects its own copy and leaves the row to the movement, which carries the
// truth to every device. Pro and Free hold every capability.
function _stockMayPush(entity) {
  // Team, role list still loading: hold (the balance is derived; every device re-derives it from the ledger, 24n).
  if (typeof window !== 'undefined' && window.flCapsPending) return false;
  const g = (typeof window !== 'undefined') ? window.FL_ROLE_GATE : null;
  const caps = (typeof window !== 'undefined') ? window.flMyCaps : null;
  return !(g && Array.isArray(caps) && g.missing(caps, g.forEntity(entity)));
}

// Recompute balances from base + ledger. ingIds: the ingredients to look at
// (null = all). opts.migrate gives a base to records that have none, which is
// only safe once this device has pulled the workspace (else a teammate's
// movement still on its way would be folded into the base). A corrected row is
// pushed without a new updatedAt: it is derived, so it must not outrank a
// teammate's real edit, and every device derives the same number anyway.
// Returns { ingredients, lots } — how many records changed.
function reconcileStockBalances(ingIds, opts) {
  const out = { ingredients: 0, lots: 0 };
  if (!Array.isArray(db.ingredients)) return out;
  const migrate = !!(opts && opts.migrate);
  const want = ingIds ? new Set(ingIds) : null;
  const byIng = new Map(), byLot = new Map();
  (db.stockMovements || []).forEach(m => {
    if (!m) return;
    if (m.ingredientId && (!want || want.has(m.ingredientId))) (byIng.get(m.ingredientId) || byIng.set(m.ingredientId, []).get(m.ingredientId)).push(m);
    if (m.lotId) (byLot.get(m.lotId) || byLot.set(m.lotId, []).get(m.lotId)).push(m);
  });
  const sorted = new Map();
  const movesFor = (map, id) => { const k = (map === byIng ? 'i:' : 'l:') + id; if (!sorted.has(k)) sorted.set(k, _stockSort(map.get(id) || [])); return sorted.get(k); };
  const pushIng = _stockMayPush('ingredient'), pushLot = _stockMayPush('lot');
  const touched = [];
  db.ingredients.forEach(ing => {
    if (!ing || (want && !want.has(ing.id))) return;
    const moves = movesFor(byIng, ing.id);
    let dirty = migrate && _stockEnsureIngBase(ing, moves);
    // An ingredient nobody tracked on this device, whose first movement just arrived from a teammate (onboarding sim,
    // 20 Nov: a technician received the first lot, cannot save the ingredient itself, and the formulator's open tab
    // kept it untracked, so his batch drew nothing). Nothing is outside the ledger, so the base is 0 at any time.
    if (!migrate && _stockNum(ing.stockBase) == null && _stockNum(ing.stockOnHand) == null && moves.length) { ing.stockBase = 0; delete ing.stockBaseFrom; dirty = true; }
    const v = _stockIngValue(ing, moves);
    if (v != null && _stockNum(ing.stockOnHand) !== v) {
      ing.stockOnHand = v;
      if (!ing.stockUnit && moves.length) ing.stockUnit = moves[moves.length - 1].unit || '';
      dirty = true;
    }
    if (dirty) { out.ingredients++; if (pushIng) touched.push(['ingredient', ing]); }
  });
  (db.lots || []).forEach(lot => {
    if (!lot || (want && !want.has(lot.ingredientId))) return;
    const moves = movesFor(byLot, lot.id);
    let dirty = migrate && _stockEnsureLotBase(lot, moves);
    const v = _stockLotValue(lot, moves);
    if (v != null && _stockNum(lot.qtyRemaining) !== v) { lot.qtyRemaining = v; dirty = true; }
    if (dirty) { out.lots++; if (pushLot) touched.push(['lot', lot]); }
  });
  if (touched.length || out.ingredients || out.lots) {
    saveDB();
    // The trail names whoever saves a row. This save is this device recalculating a balance after a teammate's
    // movement arrived (recall drill, 19 Nov: Leo's batch showed as "Dan Liu updated ... stock on hand"), so it
    // carries a reason that says so and names whose movement it was.
    touched.forEach(([e, r]) => {
      let why = '';
      try {
        const mv = movesFor(e === 'ingredient' ? byIng : byLot, r.id);
        const last = mv.length ? mv[mv.length - 1] : null;
        const who = last ? (typeof _movActorName === 'function' ? _movActorName(last) : (last.actor || '')) : '';
        why = 'Balance recalculated from the stock ledger' + (who ? ` (last movement by ${who})` : '');
      } catch (_) {}
      // Pro / Team: written only over the version it was derived from (dogfooding 8 Dec: a full-row push from an older
      // copy wiped the cost a teammate had just saved). Free: the device's own store, as before.
      const P = typeof window !== 'undefined' ? window.__pro : null;
      if (P && typeof P.pushDerived === 'function') {
        if (!(typeof _formlab_stale_tab !== 'undefined' && _formlab_stale_tab)) P.pushDerived(e, r, why);
        return;
      }
      try { if (P && typeof P.setReason === 'function') P.setReason(e, r.id, why); } catch (_) {}
      _proHook(e, 'update', r);
    });
  }
  return out;
}

// The sync's side (js/pro/index.js). flStockAfterMerge(dbKey, rows) after each
// merge notes which ingredients the merged rows touch; flStockAfterMerge(null)
// at the end of a pull or reconcile recomputes them, before that pass saves and
// repaints, and returns true when a balance moved. The first pull of a
// workspace in this page load looks at every record and gives each its base.
let _stockPending = null, _stockMigratedWs = null;
function flStockAfterMerge(dbKey, rows) {
  if (dbKey !== null) {
    if (_stockPending === 'all' || !Array.isArray(rows)) return false;
    const ids = _stockPending || (_stockPending = new Set());
    rows.forEach(r => {
      if (!r) return;
      if (dbKey === 'ingredients') ids.add(r.id);
      else if ((dbKey === 'stockMovements' || dbKey === 'lots') && r.data && r.data.ingredientId) ids.add(r.data.ingredientId);
    });
    return false;
  }
  const u = (typeof window !== 'undefined' && window.__pro && window.__pro.getCurrentUser) ? window.__pro.getCurrentUser() : null;
  const ws = (u && u.workspaceId) || null;
  if (ws && ws !== _stockMigratedWs) { _stockMigratedWs = ws; _stockPending = 'all'; }
  const p = _stockPending; _stockPending = null;
  if (!p || (p !== 'all' && !p.size)) return false;
  try {
    const r = reconcileStockBalances(p === 'all' ? null : Array.from(p), { migrate: p === 'all' });
    return !!(r.ingredients || r.lots);
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[TTLab inventory] stock recompute', e);
    return false;
  }
}
if (typeof window !== 'undefined') window.flStockAfterMerge = flStockAfterMerge;
if (typeof window !== 'undefined') window.flRenumberFormulaVersions = flRenumberFormulaVersions;

// Reverse every movement linked to a batch (Tier 2 — batch delete /
// cancel). Each reversal is its own movement so the audit trail is
// complete. Returns the count reversed.
// Reverse every movement that contributes to this sample's net
// inventory effect: original 'sample' consumption + any 'sample-restore'
// entries (from a trash → restore round trip). Mirrors
// reverseBatchStockMovements; samples don't have an 'adjust' reason
// because edit-time delta consumption isn't supported for samples
// (mini-prep flow is opt-in at creation only, per the design memo).
//
// Idempotency: each 'sample-reverse' entry's note carries
// movement-id:<id> of what it reversed. Multiple delete+restore cycles
// stay clean because we skip movements that already have a paired
// reverse entry.
function reverseSampleStockMovements(sampleId, opts) {
  if (!sampleId || !Array.isArray(db.stockMovements)) return 0;
  const reversed = new Set(db.stockMovements
    .filter(m => m.reason === 'sample-reverse' && m.sampleId === sampleId)
    .map(m => m.note && m.note.match(/movement-id:([\w-]+)/)?.[1]).filter(Boolean));
  const _kind = (r) => r === 'sample-restore' ? 'restoration' : 'consumption';
  let n = 0;
  const only = opts && opts.ingredientId;   // one ingredient's share (a refund replayed on its restore, 35k)
  db.stockMovements.filter(m => m.sampleId === sampleId
      && (m.reason === 'sample' || m.reason === 'sample-restore')
      && (!only || m.ingredientId === only)
      && !reversed.has(m.id)).forEach(m => {
    // Drawn from a lot that has since been deleted or disposed (QA, 20 Nov): that material left with the lot, so
    // there is nothing to put back, neither into the lot nor as loose stock.
    if (m.lotId) { const l = (db.lots || []).find(x => x && x.id === m.lotId); if (!l || l.status === 'disposed') return; }
    // Counted only when it posts: an ingredient sitting in Trash can't take a
    // movement, and that refund is owed until it comes back (_settleSkippedRefunds).
    if (recordStockMovement({
      ingredientId: m.ingredientId, delta: -m.delta, unit: m.unit,
      reason: 'sample-reverse', sampleId, lotId: m.lotId || null,
      note: `Reversed sample ${_kind(m.reason)} · movement-id:${m.id}` + (opts && opts.note ? ` · ${opts.note}` : ''),
    }, { silent: true })) n++;
  });
  return n;
}

function reverseBatchStockMovements(batchId, opts) {
  if (!batchId || !Array.isArray(db.stockMovements)) return 0;
  // Reverse every movement that contributes to this batch's net
  // inventory effect: original 'batch' consumption, any 'batch-adjust'
  // deltas (edit-driven), and any 'batch-restore' entries (from
  // restore-from-trash). All three pull stock in the negative
  // direction during the batch's "live" state; undoing only one would
  // leave the others orphaned.
  //
  // Idempotency: each reversal entry's note carries movement-id:<id>
  // of what it reversed. If we've already paired a given movement,
  // skip it on subsequent calls so deleteBatch + status→Cancelled
  // running in any order can't double-reverse.
  // Two reversal families, tracked separately so their idempotency sets
  // don't cross-contaminate:
  //   • formula consumption ('batch' / 'batch-adjust' / 'batch-restore')
  //     → paired with 'batch-reverse'
  //   • manual spikes ('batch-add' / 'batch-add-restore') → paired with
  //     'batch-add-reverse'
  // A cancelled/deleted batch should refund BOTH — "this didn't happen"
  // applies to the spiked catalyst just as much as the formula draw. The
  // distinct spike reasons keep the reconciliation engine (which skips the
  // batch-add family) from ever seeing these, while restoreFromTrash can
  // still re-apply each family from its own reverse entries.
  const reversed = new Set(db.stockMovements
    .filter(m => (m.reason === 'batch-reverse' || m.reason === 'batch-add-reverse') && m.batchId === batchId)
    .map(m => m.note && m.note.match(/movement-id:([\w-]+)/)?.[1]).filter(Boolean));
  const _kind = (r) => r === 'batch-adjust' ? 'adjustment' : r === 'batch-restore' ? 'restoration'
    : (r === 'batch-add' || r === 'batch-add-restore') ? 'addition' : 'consumption';
  let n = 0;
  const only = opts && opts.ingredientId;   // one ingredient's share (a refund replayed on its restore, 35k)
  db.stockMovements.filter(m => m.batchId === batchId
      && (m.reason === 'batch' || m.reason === 'batch-adjust' || m.reason === 'batch-restore'
          || m.reason === 'batch-add' || m.reason === 'batch-add-restore')
      && (!only || m.ingredientId === only)
      && !reversed.has(m.id)).forEach(m => {
    const spike = (m.reason === 'batch-add' || m.reason === 'batch-add-restore');
    // Counted only when it posts: an ingredient sitting in Trash can't take a
    // movement, and that refund is owed until it comes back (_settleSkippedRefunds).
    if (recordStockMovement({
      ingredientId: m.ingredientId, delta: -m.delta, unit: m.unit,
      reason: spike ? 'batch-add-reverse' : 'batch-reverse', batchId, lotId: m.lotId || null,
      note: `Reversed batch ${_kind(m.reason)} · movement-id:${m.id}` + (opts && opts.note ? ` · ${opts.note}` : ''),
    }, { silent: true })) n++;
  });
  return n;
}

// A lot back from Trash (35u), two ways a restore used to leave it wrong:
//  1. Movements recorded against it while it sat in Trash (a batch that drew
//     from it deleted, and so refunded) reached the ingredient but not the lot,
//     whose balance recordStockMovement only moves while the lot is live:
//     restored, it read 0 kg while the ingredient counted the refund. Replay
//     those deltas onto the lot (no new ledger entry: they're already there).
//  2. Deleting with "also take it out of on-hand" posts a 'lot-delete'
//     write-off; restore brought the lot back empty and the stock gone, unlike
//     a disposed lot or a restored batch. Reverse it with 'lot-delete-reverse'
//     (paired by "undoes <id>", so a second restore never double-counts).
// Balances stay within 0..received (33c). Returns { caughtUp, putBack }.
function _settleRestoredLot(lot, deletedAt) {
  const out = { caughtUp: 0, putBack: 0 };
  if (!lot || !Array.isArray(db.stockMovements)) return out;
  const received = parseFloat(lot.qtyReceived);
  const clamp = v => +Math.max(0, isFinite(received) ? Math.min(received, v) : v).toFixed(6);
  const since = String(deletedAt || '');
  if (since) {
    db.stockMovements.forEach(m => {
      if (!m || m.lotId !== lot.id || m.reason === 'lot-delete' || m.reason === 'lot-delete-reverse') return;
      if (!(String(m.at || '') > since)) return;
      const d = parseFloat(m.delta); if (!isFinite(d) || !d) return;
      lot.qtyRemaining = clamp((parseFloat(lot.qtyRemaining) || 0) + d);
      out.caughtUp++;
    });
    if (out.caughtUp) _stockRebaseLot(lot);   // the caught-up balance is what the fold shows from here (24n)
  }
  const undone = new Set(db.stockMovements.filter(m => m && m.lotId === lot.id && m.reason === 'lot-delete-reverse')
    .map(m => m.note && m.note.match(/undoes\s+([\w-]+)/)?.[1]).filter(Boolean));
  db.stockMovements.filter(m => m && m.lotId === lot.id && m.reason === 'lot-delete' && !undone.has(m.id)).forEach(m => {
    const put = +Math.abs(parseFloat(m.delta) || 0).toFixed(6); if (!put) return;
    const r = recordStockMovement({ ingredientId: m.ingredientId || lot.ingredientId, delta: put, unit: m.unit || lot.unit || '',
      reason: 'lot-delete-reverse', lotId: lot.id, note: `Lot ${lot.lotNumber || lot.uid} restored from Trash · undoes ${m.id}` }, { silent: true });
    if (r) out.putBack = +(out.putBack + put).toFixed(6);
  });
  return out;
}

// Refunds the Trash skipped (35k). Deleting a batch, or setting it Cancelled /
// Failed, gives its stock back; so does deleting a sample that drew stock. A
// movement needs its ingredient, so while the ingredient sat in Trash its share
// of that refund was skipped, silently: restore the ingredient and its stock was
// short by the batch's usage, with nothing in the log to say why. On restore,
// every movement of this ingredient whose batch is gone (in Trash or purged) or
// cancelled-like, or whose sample is gone, gets the reversal it should have had.
// The movement-id pairing makes this a no-op for refunds that did post.
const _REFUND_OWED_BATCH_STATUSES = new Set(['Cancelled', 'Failed']);
function _settleSkippedRefunds(ingredientId) {
  if (!ingredientId || !Array.isArray(db.stockMovements)) return 0;
  const batchIds = new Set(), sampleIds = new Set();
  db.stockMovements.forEach(m => {
    if (!m || m.ingredientId !== ingredientId) return;
    if (m.batchId) {
      const b = (db.batches || []).find(x => x.id === m.batchId);
      if (!b || _REFUND_OWED_BATCH_STATUSES.has(b.status)) batchIds.add(m.batchId);
    } else if (m.sampleId && !(db.samples || []).some(x => x.id === m.sampleId)) {
      sampleIds.add(m.sampleId);
    }
  });
  const note = 'Refund owed while the ingredient was in Trash';
  let n = 0;
  batchIds.forEach(id => { n += reverseBatchStockMovements(id, { ingredientId, note }); });
  sampleIds.forEach(id => { n += reverseSampleStockMovements(id, { ingredientId, note }); });
  return n;
}

// ====== Inventory Tier 3 — lots ==================================
// A lot is a received batch of one ingredient with its own balance. Optional
// per ingredient: an ingredient with no lots keeps Tier-1 aggregate behavior.
// qtyRemaining is mutated ONLY through recordStockMovement (a movement carrying
// the lotId), so the ledger stays the single source of truth for both the
// ingredient's stockOnHand and each lot's remaining balance. See
// js/inventory-lots.js for the pure balance/allocation/traceability helpers.
function createLot(data) {
  if (!data || !data.ingredientId) return null;
  if (!Array.isArray(db.lots)) db.lots = [];
  const ing = (db.ingredients || []).find(i => i.id === data.ingredientId);
  const qtyReceived = parseFloat(data.qtyReceived);
  const purityRaw = parseFloat(data.purity);
  const lot = {
    id: uid(),
    uid: genUid('LOT', db.lots),
    ingredientId: data.ingredientId,
    lotNumber: data.lotNumber || '',
    receivedDate: data.receivedDate || now(),
    qtyReceived: isFinite(qtyReceived) ? qtyReceived : 0,
    qtyRemaining: 0,                       // filled by the receive movement (single source of truth)
    unit: data.unit || (ing && ing.stockUnit) || '',
    supplier: data.supplier || (ing && ing.supplier) || '',
    // Which APPROVED SOURCE (ing.sources[].id) this lot came from. The supplier
    // string above stays as a display fallback for lots received before sources
    // existed. See docs/SUPPLIER_TRACEABILITY_PLAN.md (Phase 1b).
    sourceId: data.sourceId || null,
    supplierId: data.supplierId || null,   // Phase 2a: supplier entity (see js/views/suppliers.js)
    // Assay / % active for this specific received batch (from its CoA). Falls
    // back to the ingredient's nominal purity, else null (= treat as 100%).
    purity: (data.purity != null && data.purity !== '' && isFinite(purityRaw))
      ? purityRaw
      : ((ing && ing.purity != null && isFinite(parseFloat(ing.purity))) ? parseFloat(ing.purity) : null),
    expiryDate: data.expiryDate || null,
    coaDocId: data.coaDocId || null,
    status: data.status || 'active',       // Pro: always 'active'. Team adds quarantine/released/rejected.
    // Purchase cost for THIS lot: unitCost = price per one lot.unit (e.g. $/kg),
    // in unitCostCcy. Rides the lot JSONB (no migration). Lets stock value reflect
    // what you actually paid, lot by lot, and values each draw at its lot's cost.
    unitCost: data.unitCost != null && data.unitCost !== '' && isFinite(parseFloat(data.unitCost)) ? parseFloat(data.unitCost) : null,
    unitCostCcy: data.unitCostCcy || (ing && ing.cost && ing.cost.currency) || (typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD'),
    location: data.location || null,
    createdAt: now(),
    updatedAt: now(),
  };
  db.lots.push(lot);
  _audit('create', 'lot', lot.id, `Created lot "${lot.lotNumber || lot.uid}" for "${(ing && (ing.name || ing.uid)) || data.ingredientId}"`);
  saveDB();
  _proHook('lot', 'create', lot);
  return lot;
}
// opts.summary replaces the generic audit line for actions whose meaning the
// changed-field list can't carry (hold / release keep the reason on record).
function updateLot(id, data, opts) {
  const i = (db.lots || []).findIndex(l => l.id === id);
  if (i < 0) return null;
  // qtyRemaining is ledger-derived — guard against a caller setting it directly
  // here (would desync from stockOnHand). Use recordStockMovement to change it.
  const safe = { ...data };
  delete safe.qtyRemaining;
  const _prev = db.lots[i];
  db.lots[i] = { ...db.lots[i], ...safe, updatedAt: now() };
  _audit('update', 'lot', id, (opts && opts.summary) || `Updated lot "${db.lots[i].lotNumber || db.lots[i].uid}"`, _changedFieldNames(safe, _prev));
  saveDB();
  _proHook('lot', 'update', db.lots[i]);
  return db.lots[i];
}
// LR1 (0252): a hold or a release, the only lot change lot.release allows (a QA reviewer without inventory.move). The
// data gate asks lot.release for this save; the server's guard (fl_lot_release_guard) holds the same line. It saves
// through updateLot as defined here, taken before js/pro wraps the global one (which asks inventory.move).
const _LOT_HOLD_KEYS = new Set(['status', 'holdReason', 'holdAt', 'expiryDate']);
const _updateLotRaw = updateLot;
function setLotHold(id, data, opts) {
  const keys = Object.keys(data || {});
  if (!keys.length || keys.some(k => !_LOT_HOLD_KEYS.has(k)) || !['active', 'hold'].includes(data.status)) return null;
  // HL1 (0259): a release names the hold it ends. The server lets a lot leave hold only with it (fl_lot_hold_keep), so
  // a teammate's stale copy that still says "active" can't release it by saving a draw. Taken out there, never stored.
  const cur = (db.lots || []).find(l => l && l.id === id);
  if (data.status === 'active' && cur && cur.status === 'hold') data = { ...data, _release: cur.holdAt || '-' };
  return _updateLotRaw(id, data, opts);
}
// BH1 (0260): a hold or a release on a finished batch, the only batch change lot.release allows (a QA reviewer
// without batch.record). hold = { reason, at, by } or null. The data gate asks batch.record or lot.release for this
// save; the server's guard (fl_batch_hold_guard) holds the same line. why = the trail's reason.
// A release no longer clears the hold (28 Nov): it stays on the batch with releasedAt / releasedBy / releaseNote, so
// the record (and MCP) can say a batch was held and released, and with which lot. A batch is on hold while fgHold.at
// is set and releasedAt is not. A new hold after a release moves the released one into fgHold.log (newest last, 20
// kept). 0260's guard only asks a non-null fgHold for a reason and a time, which a released hold keeps.
function setBatchHold(id, hold, why) {
  const b = (db.batches || []).find(x => x && x.id === id);
  if (!b) return null;
  if (hold && !(hold.reason && hold.at)) return null;
  const prev = b.fgHold || null;
  const prevHeld = !!(prev && prev.at && !prev.releasedAt);
  let log = Array.isArray(prev && prev.log) ? prev.log.slice() : [];
  if (!hold) {
    if (!prevHeld) return b;   // nothing to release
    b.fgHold = { ...prev, releasedAt: now(), releasedBy: (typeof flMyName === 'function' && flMyName()) || '', releaseNote: String(why || '').slice(0, 200) };
  } else {
    if (prev && prev.at && prev.releasedAt) { const { log: _l, ...done } = prev; log.push(done); }
    const { releasedAt: _a, releasedBy: _b, releaseNote: _c, log: _d, ...h } = hold;
    b.fgHold = { ...h, ...(log.length ? { log: log.slice(-20) } : {}) };
  }
  b.updatedAt = now();
  try { if (why && typeof window !== 'undefined' && window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('batch', id, why); } catch (_) {}
  _audit('update', 'batch', id, `${b.uid || 'Batch'}: ${why || (hold ? flMsg('ui.stk.put_on_hold', null, "Put on hold") : flMsg('ui.stk.released_from_hold', null, "Released from hold"))}`);
  saveDB();
  _proHook('batch', 'update', b);
  return b;
}
// A Certificate of Analysis as issued (27s, 0268): appended to the batch, never changed. The data gate asks coa.issue;
// the server (fl_batch_hold_guard) keeps saved ones as issued and refuses a new one without the right.
function addBatchCoa(id, coa) {
  const b = (db.batches || []).find(x => x && x.id === id);
  if (!b || !coa || !coa.id || !coa.issuedAt) return null;
  b.coas = (Array.isArray(b.coas) ? b.coas : []).concat([coa]);
  b.updatedAt = now();
  try { if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('batch', id, `Certificate of Analysis ${coa.n || ''} issued${coa.customer ? ' for ' + coa.customer : ''}`); } catch (_) {}
  saveDB();
  _proHook('batch', 'update', b);
  return coa;
}
// Void a saved certificate (Jun, 4 Dec: "Yes, build void"). Never deleted: it keeps its number and contents, marked
// void with who, when and why; a shipment that went with it keeps the link. Once only (0269 holds it on the server).
function voidBatchCoa(id, coaId, reason) {
  const b = (db.batches || []).find(x => x && x.id === id);
  const c = b && Array.isArray(b.coas) ? b.coas.find(x => x && x.id === coaId) : null;
  const why = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!c || c.voidedAt || !why) return null;
  c.voidedAt = now();
  c.voidedBy = String((typeof flMyName === 'function' && flMyName()) || '').slice(0, 200);
  c.voidReason = why;
  b.updatedAt = c.voidedAt;
  try { if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('batch', id, `Certificate of Analysis ${c.n || ''} voided: ${why}`); } catch (_) {}
  _audit('update', 'batch', id, `${b.uid || 'Batch'}: Certificate of Analysis ${c.n || ''} voided: ${why}`, ['coas']);
  saveDB();
  _proHook('batch', 'update', b);
  return c;
}
function deleteLot(id) {
  const lot = (db.lots || []).find(l => l.id === id);
  if (!lot) return;
  db.lots = db.lots.filter(l => l.id !== id);
  _trashPush('lot', lot);
  _audit('delete', 'lot', id, `Deleted lot "${lot.lotNumber || lot.uid}" (moved to trash)`);
  saveDB();
  _proHook('lot', 'delete', { id });
}
function getLot(id) { return (db.lots || []).find(l => l.id === id); }

// ============================================================
// DOE designs — the RECIPE behind a generated batch of runs
// ============================================================
// A design record answers "why do these formulations exist and how would I
// reproduce them". Generate used to stamp only doeDesign/doeMixture on each
// formulation, which meant the factor ranges, the constraints, the model the
// runs were optimised for, the run budget, the PRNG seed and the D-efficiency
// were all discarded the moment the batch was created — the runs survived, the
// reasoning did not. Everything needed to regenerate the identical design (or
// to defend it in a review) lives here instead, and each generated formulation
// carries doeDesignId pointing back.
function createDoeDesign(data) {
  if (!data) return null;
  if (!Array.isArray(db.doeDesigns)) db.doeDesigns = [];
  const d = {
    id: uid(),
    uid: genUid('DOE', db.doeDesigns),
    name: data.name || '',
    projectId: data.projectId || null,
    designType: data.designType || '',      // 'full' | 'pb' | 'ccd' | 'bbd' | 'lhs' | 'simplex' | 'dopt'
    mixtureMode: !!data.mixtureMode,
    balanceFactorId: data.balanceFactorId || null,
    // [{ ingredientId, name, low, high, unit }] — the name is denormalised so a
    // design still reads correctly if the ingredient is later renamed or deleted.
    factors: Array.isArray(data.factors) ? data.factors : [],
    constraints: Array.isArray(data.constraints) ? data.constraints : [],
    responseId: data.responseId || null,
    responseText: data.responseText || '',
    // Generation settings, kept verbatim so the design can be re-run exactly.
    settings: data.settings || {},          // { replicates, centerPoints, alpha, nRuns, seed, simplexDegree, doptRuns, doptModel, maxRuns }
    // Outcome of the generation itself.
    runCount: data.runCount || 0,
    dEfficiency: data.dEfficiency != null ? data.dEfficiency : null,
    // 'absolute' — the textbook 100·|XᵀX|^(1/p)/N on coded factors, where 100%
    //   means orthogonal (process-variable models).
    // 'relative' — this design against the best achievable for the same model
    //   and run count IN ITS OWN DESIGN REGION. Used whenever the orthogonal
    //   ideal is unreachable by construction: a mixture (components collinear,
    //   so ~33% at its own optimum) or a region carved by linear rules (an
    //   orthogonal design generally does not survive the cut).
    dEfficiencyKind: data.dEfficiencyKind || null,
    // The absolute measure, retained alongside a relative one so a report can
    // still say what the rules cost against the uncut box. Null when the headline
    // number is already absolute.
    dEfficiencyAbsolute: data.dEfficiencyAbsolute != null ? data.dEfficiencyAbsolute : null,
    droppedRuns: data.droppedRuns || 0,
    augmentedFromProjectId: data.augmentedFromProjectId || null,
    // Sequential-DOE provenance (Phase 3b): set when this design was generated
    // from a What-to-run-next / Send-to-Generate recommendation. Shape:
    // { strategy: 'explore'|'sharpen'|'target'|'confirm', nBefore, worstLoo }.
    // Lets the "Progress over rounds" curve label rounds by why they were run and
    // makes the loop prospective. Null for a hand-built design.
    sourceRecommendation: data.sourceRecommendation || null,
    // A choice crossed with the design (3 Dec: a wick per run): { rowId, name, ids, names }; each run's pick is its
    // `_swap`. Null for a design without one.
    choice: data.choice || null,
    // The generated matrix: [{ <ingredientId>: amount, ... }] in run order.
    runs: Array.isArray(data.runs) ? data.runs : [],
    formulationIds: Array.isArray(data.formulationIds) ? data.formulationIds : [],
    notes: data.notes || '',
    createdAt: now(),
    updatedAt: now(),
  };
  db.doeDesigns.push(d);
  _audit('create', 'doeDesign', d.id, `Generated DOE design "${d.name || d.uid}" (${d.designType || '?'}, ${d.runCount} runs)`);
  saveDB();
  _proHook('doeDesign', 'create', d);
  return d;
}
function updateDoeDesign(id, data) {
  const i = (db.doeDesigns || []).findIndex(d => d.id === id);
  if (i < 0) return null;
  const _prev = db.doeDesigns[i];
  db.doeDesigns[i] = { ...db.doeDesigns[i], ...data, updatedAt: now() };
  _audit('update', 'doeDesign', id, `Updated DOE design "${db.doeDesigns[i].name || db.doeDesigns[i].uid}"`, _changedFieldNames(data, _prev));
  saveDB();
  _proHook('doeDesign', 'update', db.doeDesigns[i]);
  return db.doeDesigns[i];
}
// Deleting a design does NOT delete the formulations it generated — those are
// real lab records with batches and results hanging off them. The link is left
// dangling on purpose; getDoeDesign returns undefined and the UI degrades to
// the old "DOE" badge.
function deleteDoeDesign(id) {
  const d = (db.doeDesigns || []).find(x => x.id === id);
  if (!d) return;
  db.doeDesigns = db.doeDesigns.filter(x => x.id !== id);
  _trashPush('doeDesign', d);
  _audit('delete', 'doeDesign', id, `Deleted DOE design "${d.name || d.uid}" (moved to trash)`);
  saveDB();
  _proHook('doeDesign', 'delete', { id });
}
function getDoeDesign(id) { return (db.doeDesigns || []).find(d => d.id === id); }
function getDoeDesignFormulations(id) {
  const d = getDoeDesign(id);
  if (!d) return [];
  // Prefer the stored id list, but fall back to the back-pointer so a design
  // still resolves its runs if a formulation was created outside the batch.
  const ids = new Set(d.formulationIds || []);
  return (db.formulations || []).filter(f => f && !f._trashed && (ids.has(f.id) || f.doeDesignId === id));
}

function getLotsForIngredient(ingredientId) {
  return (db.lots || []).filter(l => l.ingredientId === ingredientId);
}
// High-level "receive a lot": create the lot then post a +qtyReceived 'receive'
// movement carrying its lotId. The movement raises stockOnHand AND sets the
// lot's qtyRemaining — one ledger entry, both balances, fully traceable.
function receiveLot(data) {
  // Check the quantity BEFORE the lot exists. recordStockMovement would refuse
  // an oversized receipt on its own, but createLot has already run by then, so
  // the caller would be left holding a lot whose receipt never posted.
  const _qty = parseFloat(data && data.qtyReceived);
  if (isFinite(_qty) && Math.abs(_qty) > STOCK_QTY_MAX) {
    const _u = (data && data.unit) || '';
    if (typeof toast === 'function') toast(flMsg('ui.db.lot_limit', { qty: _qty, unit: _u, max: STOCK_QTY_MAX }, "{{qty}} {{unit}} exceeds the {{max}} {{unit}} ledger limit — stock is tracked to 6 decimals, which stops being exact above that. Lot not created."));
    return null;
  }
  const lot = createLot(data);
  if (!lot) return null;
  if (lot.qtyReceived > 0) {
    recordStockMovement({
      ingredientId: lot.ingredientId,
      delta: lot.qtyReceived,
      unit: lot.unit,
      reason: 'receive',
      lotId: lot.id,
      note: (data && data.note) ? data.note : ('Received lot ' + (lot.lotNumber || lot.uid)),
    });
  }
  return lot;
}

function updateIngredient(id, data) {
  const i = db.ingredients.findIndex(x => x.id === id);
  if (i < 0) return null;
  const _prev = db.ingredients[i];
  db.ingredients[i] = { ...db.ingredients[i], ...data, updatedAt: now() };
  // A balance set straight onto the ingredient (CSV import's Stock On Hand
  // column) is the new truth: move the base so the ledger fold shows it (24n).
  if (data && 'stockOnHand' in data && _stockNum(data.stockOnHand) !== _stockNum(_prev.stockOnHand)) _stockRebaseIng(db.ingredients[i]);
  _audit('update', 'ingredient', id, `Updated ingredient "${db.ingredients[i].name || db.ingredients[i].uid}"`, _changedFieldNames(data, _prev));
  saveDB();
  _proHook('ingredient', 'update', db.ingredients[i]);
  return db.ingredients[i];
}
function deleteIngredient(id) {
  const item = db.ingredients.find(x => x.id === id);
  if (!item) return;
  db.ingredients = db.ingredients.filter(x => x.id !== id);
  // Cascade the ingredient's inventory lots. Without this they survive with a
  // dangling ingredientId: invisible everywhere (getLotsForIngredient filters by
  // it) EXCEPT the dashboard's lot-expiry card, which renders them as "(unknown)"
  // — and they keep counting toward inventory. The demo remover already encodes
  // this dependency (_DEMO_REFS.ingredients lists 'lots'); the user-facing delete
  // did not. The lots ride the ingredient's Trash entry as cascade children, so
  // one Restore brings the ingredient back WITH its stock. (They used to be
  // pushed as separate entries, which restoreFromTrash never walks, so
  // restoring the ingredient left every lot behind in Trash.)
  const orphanLots = (db.lots || []).filter(l => l && l.ingredientId === id);
  if (orphanLots.length) db.lots = db.lots.filter(l => !(l && l.ingredientId === id));
  _trashPush('ingredient', item, orphanLots.map(lot => ({ type: 'lot', item: lot })));
  orphanLots.forEach(lot => _proHook('lot', 'delete', { id: lot.id }));
  _audit('delete', 'ingredient', id,
    `Deleted ingredient "${item.name || item.uid}" (moved to trash)`
    + (orphanLots.length ? ` with ${orphanLots.length} inventory lot${orphanLots.length === 1 ? '' : 's'}` : ''));
  saveDB();
  _proHook('ingredient', 'delete', { id });
}

// ---- Formulation operations ----
//
// Composition row shape (formulation.composition[]):
//   { ingredientId, amount, unit, ...meta }        — ingredient row
//   { formulationId, amount, unit, ...meta }       — sub-formula row (nested formulation)
// Exactly one of `ingredientId` / `formulationId` is set. See js/nesting.js
// for the helpers that flatten and validate the resulting tree.
function createFormulation(data) {
  const { versionNote: _vNote, ...rest } = data || {};
  const f = { id: uid(), uid: genUid('FORM', db.formulations), createdAt: now(), updatedAt: now(), composition: [], steps: [], ...rest };
  db.formulations.push(f);
  _snapshotFormulation(f, _vNote || 'Initial version', null, null, { draftHead: true });
  _audit('create', 'formulation', f.id, `Created formula "${f.name || f.uid}"`);
  if (typeof flActivate === 'function') flActivate('formula');   // activation milestone (once/user)
  saveDB();
  _proHook('formulation', 'create', f);
  if (typeof flashNewRow === 'function') flashNewRow(f.id);
  return f;
}
function updateFormulation(id, data) {
  const i = db.formulations.findIndex(x => x.id === id);
  if (i < 0) return null;
  const { versionNote: _vNote, ...rest } = data || {};
  const _prev = db.formulations[i];
  // A formula with NO history yet (demo data, an import, a bundle or workspace
  // copy, data from before versioning — none go through createFormulation):
  // record its state as it was first, so the first edit has a "before" to Diff
  // and Restore against. Its first save used to become v1 holding the edited
  // state, and the original was gone (Jun, 2026-10-07, 18n).
  if (!(db.formulaVersions || []).some(v => v && v.formulationId === id)) {
    _snapshotFormulation(_prev, 'State before first tracked edit', _prev.updatedAt, '');   // who saved it last is not recorded
  }
  db.formulations[i] = { ...db.formulations[i], ...rest, updatedAt: now() };
  // A draft still being written keeps one version (Jun, 30 Nov: "Yes, do both"; Dan's new formula was at version 3
  // before its first batch): while it has only its first version, no batch, no review history, isn't a sub-formula of
  // another formula, and the save carries no version note, the edit refreshes version 1 in place. The first batch, the
  // first send for review, or a note starts the history as before. The audit trail keeps every edit either way.
  const _draftVer = _vNote ? null : _flDraftVersionToRefresh(db.formulations[i]);
  if (_draftVer) _flRefreshDraftVersion(_draftVer, db.formulations[i]);
  else _snapshotFormulation(db.formulations[i], _vNote || '');
  _audit('update', 'formulation', id, `Updated formula "${db.formulations[i].name || db.formulations[i].uid}"`, _changedFieldNames(rest, _prev));
  saveDB();
  _proHook('formulation', 'update', db.formulations[i]);
  return db.formulations[i];
}

// The one version a draft formula's edit may refresh, or null (see updateFormulation).
function _flDraftVersionToRefresh(f) {
  if (!f || !f.id) return null;
  const vs = (db.formulaVersions || []).filter(v => v && v.formulationId === f.id);
  // Only a version 1 made by createFormulation (draftHead): never a "State before first tracked edit" snapshot, and
  // never a formula from before this rule (its versions stay as they were).
  if (vs.length !== 1 || !vs[0].draftHead || (vs[0].versionNumber || 1) !== 1 || !vs[0].snapshot) return null;
  if ((db.batches || []).some(b => b && b.formulationId === f.id)) return null;
  const rv = f.review;
  if (rv && typeof rv === 'object' && Object.keys(rv).length) return null;
  if ((db.formulations || []).some(o => o && o.id !== f.id && (o.composition || []).some(c => c && c.formulationId === f.id))) return null;
  return vs[0];
}
// Version 1 takes the formula's state now, through the same snapshot rules (a dry-run snapshot is built and its
// snapshot and pass rate copied over, so files, ids and sub-formula pins are handled one way).
function _flRefreshDraftVersion(ver, f) {
  const built = _snapshotFormulation(f, ver.changeNote || 'Initial version', null, null, { dryRun: true });
  if (!built) return;
  ver.snapshot = built.snapshot;
  ver.passRateSnapshot = built.passRateSnapshot;
  ver.snapshotAt = now();
  ver.updatedAt = now();
  ver.snapshotBy = _currentActor();
  if (typeof _proHook === 'function') _proHook('formulaVersion', 'update', ver);
}

// Captures a deep snapshot of a formula's current state into db.formulaVersions.
// Versions are append-only — even when the live formula is later trashed and
// restored, its history survives intact. versionNumber is per-formula and
// monotonic; the note is what the user (optionally) wrote in the modal.
function _snapshotFormulation(f, note, at, by, opts) {
  if (!Array.isArray(db.formulaVersions)) db.formulaVersions = [];
  const existing = db.formulaVersions.filter(v => v.formulationId === f.id);
  const versionNumber = existing.reduce((m, v) => Math.max(m, v.versionNumber || 0), 0) + 1;   // after the highest, not the count (18n)
  const snapshot = JSON.parse(JSON.stringify(f));
  delete snapshot.id;
  delete snapshot.createdAt;
  delete snapshot._savedBy;   // the formula's sync stamp: the version row gets its own when it uploads (18n)
  // Files aren't versioned (a restore keeps the live ones), so a snapshot doesn't
  // carry them: they only bloated the row and pinned their Storage objects (38h).
  ['fileAttachments', '_trashedFiles', '_delFiles', '_purgedFiles', 'coverAttId', 'coverThumb'].forEach(k => { delete snapshot[k]; });

  // For nested formulations: pin each sub-formula row to whichever version
  // the sub-formula is at right now. Future readers of this snapshot can
  // resolve subFormulaVersionId via db.formulaVersions to reconstruct exactly
  // what the sub-formula looked like at the moment we saved. Falls back to
  // the live sub-formula if the pointer is missing (e.g. pre-nesting data).
  if (Array.isArray(snapshot.composition)) {
    snapshot.composition.forEach(c => {
      if (!c.formulationId) return;
      const subVersions = db.formulaVersions.filter(v => v.formulationId === c.formulationId);
      const latest = subVersions[subVersions.length - 1];
      if (latest) c.subFormulaVersionId = latest.id;
    });
  }

  // Pass-rate snapshot at cut time — lets a report show version-over-version
  // performance (tests link to a sample, not a version, so we freeze the
  // cumulative rate here at each cut). Best-effort: needs testing.js's evaluator.
  let passRateSnapshot = null;
  try {
    if (typeof _evalPassFail === 'function') {
      const sIds = new Set((db.samples || []).filter(s => s.formulationId === f.id).map(s => s.id));
      let pass = 0, fail = 0;
      (db.testResults || []).filter(t => sIds.has(t.sampleId)).forEach(t => (t.measurements || []).forEach(m => {
        const st = _evalPassFail(m, t.templateId);
        if (st === 'pass') pass++; else if (st === 'fail') fail++;
      }));
      const evaluated = pass + fail;
      if (evaluated) passRateSnapshot = { pass, fail, evaluated, rate: Math.round(100 * pass / evaluated) };
    }
  } catch (_) {}

  const ver = {
    id: uid(),
    formulationId: f.id,
    versionNumber,
    snapshotAt: at || now(),   // `at`: the "before" snapshot is dated when that state was last saved
    updatedAt: now(),          // append-only, but lets the LWW merge treat versions uniformly
    snapshotBy: by != null ? by : _currentActor(),
    changeNote: note || '',
    passRateSnapshot,
    snapshot,
    ...(opts && opts.draftHead ? { draftHead: true } : {}),
  };
  if (opts && opts.dryRun) return ver;   // built, not kept (a draft's version 1 refresh)
  db.formulaVersions.push(ver);
  // Sync the new version to the workspace (entity 'formulaVersion'). Caller
  // saveDB()s right after; the hook enqueues + debounced-flushes.
  if (typeof _proHook === 'function') _proHook('formulaVersion', 'create', ver);
}

// Two devices that save the same formula a moment apart each number their version from what they hold, so both
// can be v2 (Team sim, 27 Nov: "latest" sat on the version that lost). Ties are told apart the same way on every
// device: by version number, then saved time, then id; a repeat (or a lower number) takes the next one up. Numbers
// that don't clash stay as they are. The stored rows aren't re-uploaded: every device works the same numbers out.
function flRenumberFormulaVersions(formulationId) {
  const by = new Map();
  (db.formulaVersions || []).forEach(v => {
    if (!v || !v.formulationId || (formulationId && v.formulationId !== formulationId)) return;
    if (!by.has(v.formulationId)) by.set(v.formulationId, []);
    by.get(v.formulationId).push(v);
  });
  let moved = 0;
  by.forEach(vs => {
    if (vs.length < 2) return;
    vs.sort((a, b) => ((a.versionNumber || 0) - (b.versionNumber || 0))
      || String(a.snapshotAt || '').localeCompare(String(b.snapshotAt || '')) || String(a.id).localeCompare(String(b.id)));
    let last = 0;
    vs.forEach(v => {
      const n = Math.max(v.versionNumber || 0, last + 1);
      if (n !== v.versionNumber) { v.versionNumber = n; moved++; }
      last = n;
    });
  });
  return moved;
}
function getFormulaVersions(formulationId) {
  flRenumberFormulaVersions(formulationId);
  return (db.formulaVersions || [])
    .filter(v => v.formulationId === formulationId)
    .sort((a, b) => b.versionNumber - a.versionNumber);   // newest first
}

function getFormulaVersion(versionId) {
  return (db.formulaVersions || []).find(v => v.id === versionId);
}

// Restore copies a snapshot back onto the live formula and creates a new
// snapshot (the restore itself is a save), so history stays append-only.
function restoreFormulaVersion(versionId) {
  const v = getFormulaVersion(versionId);
  if (!v) return null;
  const i = db.formulations.findIndex(f => f.id === v.formulationId);
  if (i < 0) return null;
  const f = db.formulations[i];
  // Preserve identity fields on the live record; everything else comes from snapshot.
  // Files are not versioned: the live attachments, their Trash, delete markers
  // and cover stay. Taking the snapshot's made files added since vanish, out of
  // Trash too (and then reclaimable), and brought back ones already purged (38h).
  const liveFiles = {};
  ['fileAttachments', '_trashedFiles', '_delFiles', '_purgedFiles', 'coverAttId', 'coverThumb'].forEach(k => { if (f[k] !== undefined) liveFiles[k] = f[k]; });
  const restored = { ...v.snapshot };
  ['fileAttachments', '_trashedFiles', '_delFiles', '_purgedFiles', 'coverAttId', 'coverThumb'].forEach(k => { delete restored[k]; });
  db.formulations[i] = { ...restored, ...liveFiles, id: f.id, uid: f.uid, createdAt: f.createdAt, updatedAt: now() };
  _snapshotFormulation(db.formulations[i], `Restored from v${v.versionNumber}`);
  _audit('update', 'formulation', f.id, `Restored formula "${db.formulations[i].name}" to v${v.versionNumber}`);
  saveDB();
  _proHook('formulation', 'update', db.formulations[i]);
  return db.formulations[i];
}
function deleteFormulation(id) {
  const item = db.formulations.find(x => x.id === id);
  if (!item) return;
  db.formulations = db.formulations.filter(x => x.id !== id);
  _trashPush('formulation', item);
  _audit('delete', 'formulation', id, `Deleted formula "${item.name || item.uid}" (moved to trash)`);
  saveDB();
  _proHook('formulation', 'delete', { id });
}
function getFormulation(id) { return (typeof flFindById === 'function') ? flFindById('formulations', id) : db.formulations.find(x => x.id === id); }   // indexed during a draw (12a)
function duplicateFormulation(id) {
  const src = getFormulation(id);
  if (!src) return null;
  // A copy is unreviewed (DF-1215b M1: the Draft copy showed the original's "Approved by …" bar until a redraw) and is
  // not the original's DOE run (M6: "DOE run 1" came along).
  const { id: _id, uid: _uid, createdAt: _c, updatedAt: _u, review: _rv, _made: _md, ...rest } = flFreshFileCopies(src);
  const copy = createFormulation({
    ...rest,
    name: src.name + ' (Copy)',
    status: 'Draft',
    startedFromId: src.id,   // "Started from …" on its page, as a Start from copy (2026-10-20)
    version: '',   // its own history starts at v1 (dogfood 17 Dec, round 8: the copy read "Version label 2.0" at v1)
    composition: JSON.parse(JSON.stringify(src.composition || [])),
    steps: JSON.parse(JSON.stringify(src.steps || [])),
    customFields: JSON.parse(JSON.stringify((src.customFields || []).filter(c => !(c && /^(doe\s*)?run(\s*(#|no\.?|number))?$/i.test(String(c.name || '').trim()))))),
  });
  return copy;
}

// ---- Sample operations ----
function createSample(data) {
  const s = { id: uid(), uid: genUid('SAMP', db.samples), createdAt: now(), ...data };
  if (!Array.isArray(s.actualVariants)) s.actualVariants = [];
  // Sample-level auto-seed runs ONLY when the sample has no batch (or
  // the batch has no actual logged). When a batch is present and has
  // an actualComposition, the sample inherits from it — no variant is
  // created, the diff panel will show "Inherited from batch X". This
  // avoids logging the same actual 5× when 5 samples come from 1 batch;
  // edit at the batch level and every sample picks it up. Sample
  // variants are reserved for the rarer case of an aliquot being
  // further modified post-batch (added stabilizer, etc.).
  const batch = s.batchId ? db.batches.find(b => b.id === s.batchId) : null;
  const batchHasActual = batch && Array.isArray(batch.actualComposition) && batch.actualComposition.length;
  if (!s.actualVariants.length && s.formulationId && !batchHasActual) {
    const f = db.formulations.find(x => x.id === s.formulationId);
    if (f && Array.isArray(f.composition) && f.composition.length) {
      s.actualVariants.push({
        id: uid(),
        createdAt: now(),
        name: `As-prepared — ${f.name || ''}`.trim().replace(/\s*—\s*$/, ''),
        notes: '',
        composition: JSON.parse(JSON.stringify(f.composition)),
        isCanonical: true,
        _autoSeeded: true,
      });
    }
  }
  db.samples.push(s);
  _audit('create', 'sample', s.id, `Created sample "${s.uid}"`);
  saveDB();
  _proHook('sample', 'create', s);
  if (typeof flashNewRow === 'function') flashNewRow(s.id);
  return s;
}
function updateSample(id, data, opts) {
  const i = db.samples.findIndex(x => x.id === id);
  if (i < 0) return null;
  const _prev = db.samples[i];
  db.samples[i] = { ...db.samples[i], ...data, updatedAt: now() };
  _audit('update', 'sample', id, (opts && opts.summary) || `Updated sample "${db.samples[i].uid}"`, _changedFieldNames(data, _prev));
  saveDB();
  _proHook('sample', 'update', db.samples[i]);
  return db.samples[i];
}
// Cascade helper — take every attachment of the given test-result ids OUT of
// db.attachments so it can ride its report's Trash entry, and tombstone each in
// the cloud (a per-child delete hook: without it the cloud row keeps
// deleted_at = null and merges back in as an orphan on the next pull, caught
// 2026-06-10). It used to HARD-delete them on the reasoning that "attachments
// aren't separately user-facing", but they are the files on a report's
// Attachments card (instrument PDFs, photos): deleting a sample or report and
// restoring it brought the report back with none of its files (35p). The blob
// itself was never removed here; it stays until the Trash entry is purged
// (_trashEntryStoragePaths). Keyed by testResultId, so it also catches files
// missing from a test's attachmentIds. Does NOT saveDB() — the caller persists.
function _takeAttachmentsForTests(testIds) {
  if (!Array.isArray(db.attachments) || !db.attachments.length) return [];
  const ids = new Set(testIds);
  const taken = db.attachments.filter(a => a && ids.has(a.testResultId));
  if (!taken.length) return [];
  const takenIds = new Set(taken.map(a => a.id));
  db.attachments = db.attachments.filter(a => !takenIds.has(a.id));
  taken.forEach(a => _proHook('attachment', 'delete', { id: a.id }));
  return taken;
}
function deleteSample(id) {
  const item = db.samples.find(x => x.id === id);
  if (!item) return;
  // Reverse any Tier 2 stock consumption logged against this sample —
  // each 'sample' movement gets a paired 'sample-reverse' entry so
  // stockOnHand snaps back and the audit trail stays linear. No-op when
  // the sample never opted into stock deduction (the common case: most
  // samples are aliquots from a batch and don't touch inventory).
  const reversedN = (typeof reverseSampleStockMovements === 'function')
    ? reverseSampleStockMovements(id, { note: `Sample ${item.uid || id} deleted` })
    : 0;
  // Cascade: trash test reports that belong to this sample, bundled with it
  // so they restore together.
  const relatedTests = db.testResults.filter(x => x.sampleId === id);
  db.testResults = db.testResults.filter(x => x.sampleId !== id);
  // Those tests' files ride the same Trash entry and restore with them (35p).
  const relatedFiles = _takeAttachmentsForTests(relatedTests.map(t => t.id));
  db.samples = db.samples.filter(x => x.id !== id);
  _trashPush('sample', item, relatedTests.map(t => ({ type: 'testResult', item: t }))
    .concat(relatedFiles.map(a => ({ type: 'attachment', item: a }))));
  _audit('delete', 'sample', id, `Deleted sample "${item.uid}"${relatedTests.length ? ` and ${relatedTests.length} test result${relatedTests.length === 1 ? '' : 's'}` : ''} (moved to trash)${reversedN ? ` · ${reversedN} stock movement${reversedN === 1 ? '' : 's'} reversed` : ''}`);
  saveDB();
  _proHook('sample', 'delete', { id });
  // Cloud cascade: tombstone each cascaded test report so it doesn't merge
  // back in as an orphan (sample gone) on the next Pro pull. The sample's
  // delete hook above only tombstones the sample row. Unblocks trash Phase 2b
  // (cascade restore via delete_group_id) — see docs/TRASH_SYNC_PLAN.md.
  relatedTests.forEach(t => _proHook('testResult', 'delete', { id: t.id }));
}
function getSample(id) { return (typeof flFindById === 'function') ? flFindById('samples', id) : db.samples.find(x => x.id === id); }
function duplicateSample(id) {
  const src = getSample(id);
  if (!src) return null;
  const { id: _id, uid: _uid, createdAt: _c, updatedAt: _u, ...rest } = flFreshFileCopies(src);
  const copy = createSample({
    ...rest,
    status: 'Prepared',
    actualVariants: JSON.parse(JSON.stringify(src.actualVariants || [])),
  });
  // A copy of a lot sample is a second sample taken from that lot (QA, 20 Nov: the lot row showed two samples and the
  // ledger one draw). It deducts like the first, or says why not.
  if (copy && copy.lotId && typeof _sampleLotDeduct === 'function') _sampleLotDeduct(copy);
  return copy;
}

// ---- Batch operations ----
// BV1 (out-of-spec sim, 19 Nov): a batch keeps the formula version it was made from. Batch 1 was made at 0.5% citric
// acid; the formula was then revised to 1.2% and batch 1's weigh-out, stock and cost all followed the new recipe,
// because a batch read its formula live. A new batch is stamped with the formula's latest version; an older batch is
// matched to the version that was current when it was created. flBatchFormula(batch) is the formula as of that
// version (the live record when that is the latest, so nothing changes until the formula is revised).
function batchFormulaVersion(batch) {
  if (!batch || !batch.formulationId) return null;
  const vs = (db.formulaVersions || []).filter(v => v && v.formulationId === batch.formulationId && v.snapshot)
    .sort((a, b) => (a.versionNumber || 0) - (b.versionNumber || 0));
  if (!vs.length) return null;
  if (batch.formulaVersionId) return vs.find(v => v.id === batch.formulaVersionId) || null;
  if (!batch.createdAt) return null;   // a preview (not saved yet): the live formula
  let hit = vs[0];
  vs.forEach(v => { if (String(v.snapshotAt || '') <= String(batch.createdAt)) hit = v; });
  return hit;
}
function flBatchFormula(batch) {
  const live = batch && batch.formulationId ? (db.formulations || []).find(x => x && x.id === batch.formulationId) : null;
  if (!live) return live || null;
  const v = batchFormulaVersion(batch);
  if (!v) return live;
  const newest = (db.formulaVersions || []).reduce((m, x) => (x && x.formulationId === live.id && (x.versionNumber || 0) > m) ? x.versionNumber : m, 0);
  if ((v.versionNumber || 0) >= newest) return live;
  return Object.assign({}, live, v.snapshot, { id: live.id, uid: live.uid, _asOfVersion: v.versionNumber, _latestVersion: newest });
}
// Results belong to the recipe they were made from (dogfooding 22 Dec, DF-1222: after a preservative swap the DOE
// Matrix gave the old sample the new recipe, and the formula page averaged both, 10,750 cP in spec beside a fail).
// A recipe is what goes in and how much: a rename, a note or a new step is a new version of the same recipe. A sample
// with a batch follows the batch's version; one with no batch records no version, so it follows the live formula.
function flRecipeKey(f) {
  return ((f && f.composition) || []).filter(c => c && (c.ingredientId || c.formulationId)).map(c => {
    const n = parseFloat(c.amount);
    return (c.ingredientId || 'f:' + c.formulationId) + '|' + (Number.isFinite(n) ? n : '') + '|' + (c.unit || '');
  }).sort().join('\n');
}
function _flFormulaVersionList(fid) {
  return ((typeof flGroupBy === 'function') ? (flGroupBy('formulaVersions', 'formulationId').get(fid) || [])
    : (db.formulaVersions || []).filter(v => v && v.formulationId === fid)).filter(v => v.snapshot);
}
// The recipe a batch (or a sample's batch) was made on, for analysis: the as-made composition on the live formula, so
// its name, project and Params stay current.
function flAsMadeFormula(f, batch) {
  if (!f || !batch || batch.formulationId !== f.id || _flFormulaVersionList(f.id).length < 2) return f || null;
  const m = flBatchFormula(batch);
  return m && m._asOfVersion ? Object.assign({}, m, { name: f.name, projectId: f.projectId, theoreticalParameters: f.theoreticalParameters, factorValues: f.factorValues }) : f;
}
// A formula's reports split by recipe, newest first: [{ version, current, formula, tests }]. `version` is null while
// the formula has one version; otherwise the newest version number with that recipe.
function flRecipeGroups(f, tests) {
  const list = tests || [], vs = f ? _flFormulaVersionList(f.id) : [];
  if (!f || vs.length < 2) return list.length ? [{ version: null, current: true, formula: f, tests: list }] : [];
  const newest = vs.reduce((m, v) => Math.max(m, v.versionNumber || 0), 0), liveKey = flRecipeKey(f);
  const find = (k, id) => (typeof flFindById === 'function') ? flFindById(k, id) : (db[k] || []).find(x => x && x.id === id);
  const bySample = new Map(), groups = new Map();
  list.forEach(t => {
    if (!bySample.has(t.sampleId)) {
      const s = find('samples', t.sampleId), m = flAsMadeFormula(f, s && s.batchId ? find('batches', s.batchId) : null);
      bySample.set(t.sampleId, { key: m === f ? liveKey : flRecipeKey(m), formula: m });
    }
    const r = bySample.get(t.sampleId), current = r.key === liveKey;
    if (!groups.has(r.key)) groups.set(r.key, { version: current ? newest : 0, current, formula: current ? f : r.formula, tests: [] });
    const g = groups.get(r.key);
    if (!current && (r.formula._asOfVersion || 0) > g.version) { g.version = r.formula._asOfVersion; g.formula = r.formula; }
    g.tests.push(t);
  });
  return [...groups.values()].sort((a, b) => b.version - a.version);
}
// What a formula's results say today: the reports of its newest tested recipe. `older` = reports on earlier recipes.
function flNewestRecipe(f, tests) {
  const g = flRecipeGroups(f, tests);
  return g.length ? Object.assign({}, g[0], { older: g.slice(1).reduce((n, x) => n + x.tests.length, 0) }) : { version: null, current: true, formula: f, tests: [], older: 0 };
}
// " v1 of 2" beside the batch's formula, only when the formula has moved on since.
function flBatchVersionTagHtml(b) {
  const f = flBatchFormula(b);
  if (f && f._asOfVersion) return ` <span class="fl-bw-tag" data-tip="This batch was made from version ${f._asOfVersion} of its formula. The formula is now at version ${f._latestVersion}.">Formula v${f._asOfVersion} of ${f._latestVersion}</span>`;
  // On the latest version of a formula that has been revised: say which one, quietly (dogfooding 28 Nov: after an
  // approved change to v2, the batch page never said it followed v2, and the version label still read 1.0).
  const v = batchFormulaVersion(b);
  return v && (v.versionNumber || 0) > 1 ? ` <span class="fl-batch-ver" style="font-size:12px;color:var(--text-muted)">· version ${v.versionNumber}</span>` : '';
}
function createBatch(data) {
  const b = {
    id: uid(),
    uid: genUid('BATCH', db.batches),
    createdAt: now(),
    updatedAt: now(),
    parentBatchId: null,
    process: null,
    ...data,
  };
  if (b.formulationId && !b.formulaVersionId) {
    const _vs = (db.formulaVersions || []).filter(v => v && v.formulationId === b.formulationId);
    const _last = _vs.reduce((m, v) => (!m || (v.versionNumber || 0) > (m.versionNumber || 0)) ? v : m, null);
    if (_last) { b.formulaVersionId = _last.id; b.formulaVersionNumber = _last.versionNumber; }
  }
  db.batches.push(b);
  _audit('create', 'batch', b.id, `Created batch "${b.uid}"`);
  if (typeof flActivate === 'function') flActivate('batch');   // activation milestone (once/user)
  saveDB();
  _proHook('batch', 'create', b);
  if (typeof flashNewRow === 'function') flashNewRow(b.id);
  return b;
}

// Walk the parentBatchId chain upward. Returns oldest→newest ancestors,
// not including the batch itself. Capped at 10 hops to prevent runaway
// loops if data ever gets cyclic (shouldn't, but the parent picker also
// guards against it).
function getBatchAncestors(id) {
  const out = [];
  const seen = new Set([id]);
  let cur = db.batches.find(b => b.id === id);
  for (let i = 0; i < 10 && cur && cur.parentBatchId; i++) {
    const parent = db.batches.find(b => b.id === cur.parentBatchId);
    if (!parent || seen.has(parent.id)) break;
    seen.add(parent.id);
    out.push(parent);
    cur = parent;
  }
  return out.reverse();
}

// Direct children only (one hop). Used both by the lineage card and by
// the parent picker to forbid picking a descendant as parent.
function getBatchChildren(id) {
  return db.batches.filter(b => b.parentBatchId === id);
}

// All descendants, breadth-first. Returns [{batch, depth}] so the UI
// can indent. Capped at 10 levels deep to avoid runaway data.
function getBatchDescendants(id) {
  const out = [];
  const seen = new Set([id]);
  let frontier = getBatchChildren(id).map(b => ({ batch: b, depth: 1 }));
  let guard = 10;
  while (frontier.length && guard-- > 0) {
    const next = [];
    frontier.forEach(({ batch, depth }) => {
      if (seen.has(batch.id)) return;
      seen.add(batch.id);
      out.push({ batch, depth });
      getBatchChildren(batch.id).forEach(c => next.push({ batch: c, depth: depth + 1 }));
    });
    frontier = next;
  }
  return out;
}
function updateBatch(id, data, opts) {
  const i = db.batches.findIndex(x => x.id === id);
  if (i < 0) return null;
  const _prev = db.batches[i];
  db.batches[i] = { ...db.batches[i], ...data, updatedAt: now() };
  _audit('update', 'batch', id, (opts && opts.summary) || `Updated batch "${db.batches[i].uid}"`, _changedFieldNames(data, _prev));
  saveDB();
  _proHook('batch', 'update', db.batches[i]);
  return db.batches[i];
}
function duplicateBatch(id) {
  const src = db.batches.find(x => x.id === id);
  if (!src) return null;
  // A copy is a new batch (27s, 27t): none of the original's shipments or other stock movements, hold, certificates,
  // pinned lots or adjusted best-by come with it. Those belong to the batch that was made.
  // Nor what was measured when it was made (dogfood 5 Dec: a Planned repeat of BATCH-0190 showed its 1.96 kg yield):
  // yield, density, volume, as-prepared rows, equipment, when it was prepared, and which formula version it was made
  // from and whether that was approved. The copy takes the formula as it is now.
  const { id: _id, uid: _uid, createdAt: _c, updatedAt: _u, coas: _coas, stockLedger: _sl, fgHold: _h, lotPins: _lp,
    bestByAdjust: _bb, actualYield: _ay, measuredDensity: _md, densityTemp: _dt, measuredVolume: _mv,
    actualComposition: _ac, equipmentUsed: _eu, equipmentUsedId: _eui, equipmentUsedList: _eul, preparedDate: _pd,
    preparedTime: _pt, tzOffset: _tz, formulaVersionId: _fv, formulaVersionNumber: _fvn, formulaUnapproved: _fu,
    preparedBy: _pb, notes: _nt, procedureNote: _pn, procedureNoteBy: _pnb, procedureNoteAt: _pna, repeatOf: _ro, ...rest } = flFreshFileCopies(src);
  // Nor who made it or what its notes said (DF-1216 S2: a 200 kg copy read "Prepared by Demo User" and the pilot's
  // "NV 49.6%; pH 8.1; 1480 cP"), its deviation note, or a rework step added after it was made. It remembers which
  // batch it repeats (S1), so the two can be compared.
  if (Array.isArray(rest.stepsOverride)) rest.stepsOverride = rest.stepsOverride.filter(x => !(x && x.rework));
  const unappr = rest.formulationId && typeof flBatchFormulaUnapproved === 'function' && flBatchFormulaUnapproved(rest.formulationId);
  const copy = createBatch({
    ...rest,
    actualYield: null, measuredDensity: null, measuredVolume: null, actualComposition: [], equipmentUsedList: [],
    description: (src.description || '') + ' (Copy)',
    status: 'Planned',
    preparedBy: typeof flMyName === 'function' ? flMyName() : '',
    repeatOf: src.id,
    ...(unappr ? { formulaUnapproved: true } : {}),
  });
  return copy;
}

function deleteBatch(id) {
  const item = db.batches.find(x => x.id === id);
  if (!item) return;
  // Reverse any Tier 2 stock consumption logged against this batch — each
  // movement gets a paired 'batch-reverse' entry so stockOnHand snaps back
  // and the audit trail stays linear. No-op when the batch never decremented
  // anything (untracked ingredients / older demo data).
  const reversedN = (typeof reverseBatchStockMovements === 'function')
    ? reverseBatchStockMovements(id, { note: `Batch ${item.uid || id} deleted` })
    : 0;
  // Samples keep their batchId — if the batch is restored they auto-reconnect.
  // Code that reads batchId already tolerates missing batches.
  db.batches = db.batches.filter(x => x.id !== id);
  _trashPush('batch', item);
  _audit('delete', 'batch', id, `Deleted batch "${item.uid}" (moved to trash)${reversedN ? ` · ${reversedN} stock movement${reversedN === 1 ? '' : 's'} reversed` : ''}`);
  saveDB();
  _proHook('batch', 'delete', { id });
}
function getBatch(id) { return (typeof flFindById === 'function') ? flFindById('batches', id) : db.batches.find(x => x.id === id); }

// ---- Template operations ----
function createTemplate(data) {
  const t = { id: uid(), uid: genUid('TMPL', db.templates), createdAt: now(), parameters: [], ...data };
  db.templates.push(t);
  _audit('create', 'template', t.id, `Created test panel "${t.name || t.uid}"`);
  saveDB();
  _proHook('template', 'create', t);
  if (typeof flashNewRow === 'function') flashNewRow(t.id);
  return t;
}
function updateTemplate(id, data) {
  const i = db.templates.findIndex(x => x.id === id);
  if (i < 0) return null;
  const _prev = db.templates[i];
  // updatedAt (build 11u): it was missing here and in updateTestResult, so an
  // edit carried no time — the sync merge fell back to createdAt, a tie, and
  // the cloud copy won over an unsynced local edit (and a teammate's open form
  // could not tell a newer version from the one it opened on).
  db.templates[i] = { ...db.templates[i], ...data, updatedAt: now() };
  _audit('update', 'template', id, `Updated test panel "${db.templates[i].name || db.templates[i].uid}"`, _changedFieldNames(data, _prev));
  saveDB();
  _proHook('template', 'update', db.templates[i]);
  return db.templates[i];
}
function deleteTemplate(id) {
  const item = db.templates.find(x => x.id === id);
  if (!item) return;
  db.templates = db.templates.filter(x => x.id !== id);
  _trashPush('template', item);
  _audit('delete', 'template', id, `Deleted test panel "${item.name || item.uid}" (moved to trash)`);
  saveDB();
  _proHook('template', 'delete', { id });
}
function getTemplate(id) { return db.templates.find(x => x.id === id); }

// Clone a panel as a starting point for a related one (e.g. "Paint QC v1"
// → "Paint QC v2 with new spec"). Deep-copies parameters (including
// spec / required / minReps) so edits on the copy don't mutate the
// source. Name suffixed with " (copy)" — user is expected to rename.
function duplicateTemplate(id) {
  const src = getTemplate(id);
  if (!src) return null;
  const params = JSON.parse(JSON.stringify(src.parameters || []));
  const copy = {
    id: uid(),
    uid: genUid('TMPL', db.templates),
    createdAt: now(),
    name: (src.name || 'Panel') + ' (copy)',
    description: src.description || '',
    parameters: params,
  };
  db.templates.push(copy);
  _audit('create', 'template', copy.id, `Duplicated test panel "${src.name || src.uid}" → "${copy.name}"`);
  saveDB();
  _proHook('template', 'create', copy);
  return copy;
}

// ---- Parameter (Test Methods) library operations ----
// A Parameter is the canonical, shared definition of a single test reading:
// name, measurement type, default unit/method, acceptance spec, decimals,
// plus the Tier-2 SOP / training payload (method text, sample prep, equipment,
// calc formula, attachments, version, approver). Panels + measurements point
// at it via parameterId; the inline objects keep a snapshot so history is
// reproducible even after the library is later revised.
// A ranked-scale method with its own grades and no scale key reads on those grades (custom:<id>), wherever it was made.
function _paramFillScaleKey(p) {
  if (p && p.type === 'ordinal' && !p.scaleKey && Array.isArray(p.customScale) && p.customScale.length >= 2) p.scaleKey = 'custom:' + p.id;
  return p;
}
function createParameter(data) {
  const p = {
    id: uid(), uid: genUid('PARAM', db.parameters), createdAt: now(), updatedAt: now(),
    type: 'scalar', defaultUnit: '', defaultMethod: '', specRaw: '', acceptanceCriteria: null,
    decimals: null, scaleKey: '', sopText: '', samplePrep: '', equipment: '', calcFormula: '',
    // category — broad measurement-type bucket (Rheology, Optical & color,
    // Mechanical, etc.). Drives the list filter chips + the examples-importer
    // grouping; same role as `category` on Equipment.
    category: '',
    attachmentIds: [], version: 1, approvedBy: '', retired: false, notes: '',
    ...data,
  };
  _paramFillScaleKey(p);
  db.parameters.push(p);
  _audit('create', 'parameter', p.id, `Created test method "${p.name || p.uid}"`);
  saveDB();
  _proHook('parameter', 'create', p);
  return p;
}
function updateParameter(id, data) {
  const i = db.parameters.findIndex(x => x.id === id);
  if (i < 0) return null;
  const _prev = db.parameters[i];
  db.parameters[i] = _paramFillScaleKey({ ...db.parameters[i], ...data, updatedAt: now() });
  _audit('update', 'parameter', id, `Updated test method "${db.parameters[i].name || db.parameters[i].uid}"`, _changedFieldNames(data, _prev));
  saveDB();
  _proHook('parameter', 'update', db.parameters[i]);
  return db.parameters[i];
}
function deleteParameter(id) {
  const item = db.parameters.find(x => x.id === id);
  if (!item) return;
  db.parameters = db.parameters.filter(x => x.id !== id);
  // Panels / measurements keep their parameterId + snapshot fields, so they
  // still render and resolve by name; restoring the method reconnects them.
  _trashPush('parameter', item);
  _audit('delete', 'parameter', id, `Deleted test method "${item.name || item.uid}" (moved to trash)`);
  saveDB();
  _proHook('parameter', 'delete', { id });
}
function getParameter(id) { return db.parameters.find(x => x.id === id); }
function duplicateParameter(id) {
  const src = getParameter(id);
  if (!src) return null;
  const { id: _id, uid: _uid, createdAt: _c, updatedAt: _u, ...rest } = flFreshFileCopies(src);
  const copy = createParameter({ ...JSON.parse(JSON.stringify(rest)), name: (src.name || 'Method') + ' (copy)' });
  return copy;
}

// ---- Equipment / Instruments library operations ----
// A piece of Equipment is the canonical record for one instrument: name,
// model, serial, manufacturer, location, owner, service status, notes, plus
// per-instrument attachments (calibration certs, setup photos). Panels +
// step-presets reference it from their instruments[] via equipmentId; the
// inline entry keeps a name/model snapshot so it still renders if the record
// is later deleted. (Calibration / maintenance tracking is deferred.)
function createEquipment(data) {
  const e = {
    id: uid(), uid: genUid('EQP', db.equipment), createdAt: now(), updatedAt: now(),
    name: '', model: '', serial: '', manufacturer: '', location: '', owner: '',
    // category — broad equipment type (Mixers, Viscometers, etc.). Drives
    // the list filter chips + the examples-importer grouping.
    // assetTag — your lab's internal asset / inventory number, distinct from
    // the manufacturer serial. Free text; non-unique tolerated for now.
    category: '', assetTag: '',
    status: 'In service', notes: '', attachmentIds: [],
    ...data,
  };
  db.equipment.push(e);
  _audit('create', 'equipment', e.id, `Created equipment "${e.name || e.uid}"`);
  saveDB();
  _proHook('equipment', 'create', e);
  if (typeof flashNewRow === 'function') flashNewRow(e.id);
  return e;
}
// opts.noAudit: the caller writes its own trail line (a file added from Log calibration: flFileTrail, 0266).
function updateEquipment(id, data, opts) {
  const i = db.equipment.findIndex(x => x.id === id);
  if (i < 0) return null;
  const _prev = db.equipment[i];
  db.equipment[i] = { ...db.equipment[i], ...data, updatedAt: now() };
  // opts.auditNote: the change in words, after the name (a status reason, a failed calibration; 30 Nov).
  if (!(opts && opts.noAudit)) _audit('update', 'equipment', id, `Updated equipment "${db.equipment[i].name || db.equipment[i].uid}"${opts && opts.auditNote ? ' · Reason: ' + opts.auditNote : ''}`, _changedFieldNames(data, _prev));
  saveDB();
  _proHook('equipment', 'update', db.equipment[i]);
  return db.equipment[i];
}
function deleteEquipment(id) {
  const item = db.equipment.find(x => x.id === id);
  if (!item) return;
  db.equipment = db.equipment.filter(x => x.id !== id);
  // Panels / step-presets keep their instruments[] snapshot (name/model) and
  // still render; restoring the record reconnects them by equipmentId.
  _trashPush('equipment', item);
  _audit('delete', 'equipment', id, `Deleted equipment "${item.name || item.uid}" (moved to trash)`);
  saveDB();
  _proHook('equipment', 'delete', { id });
}
function getEquipment(id) { return db.equipment.find(x => x.id === id); }

// ---- Suppliers (traceability Phase 2a; UI + name→entity matching in js/views/suppliers.js) ----
function createSupplier(data) {
  if (!Array.isArray(db.suppliers)) db.suppliers = [];
  const s = {
    id: uid(), uid: genUid('SUP', db.suppliers), createdAt: now(), updatedAt: now(),
    name: '', kind: 'supplier',   // 'supplier' | 'manufacturer' | 'both'
    website: '', contact: '', email: '', phone: '', notes: '',
    address: '', country: '',     // free-text address block (as printed on the invoice) + country (facet)
    ...data,
  };
  s.name = String(s.name || '').replace(/\s+/g, ' ').trim();
  // Provenance for diagnostics: which path auto-created this record (source save,
  // lot receipt, ingredient form, migration) — audit-only, not stored on the record.
  const via = s._via; delete s._via;
  db.suppliers.push(s);
  _audit('create', 'supplier', s.id, `Created supplier "${s.name || s.uid}"${via ? ` (auto: ${via})` : ''}`);
  saveDB();
  _proHook('supplier', 'create', s);
  return s;
}
function updateSupplier(id, data) {
  if (!Array.isArray(db.suppliers)) db.suppliers = [];
  const i = db.suppliers.findIndex(x => x.id === id);
  if (i < 0) return null;
  const _prev = db.suppliers[i];
  db.suppliers[i] = { ...db.suppliers[i], ...data, updatedAt: now() };
  _audit('update', 'supplier', id, `Updated supplier "${db.suppliers[i].name || db.suppliers[i].uid}"`, _changedFieldNames(data, _prev));
  saveDB();
  _proHook('supplier', 'update', db.suppliers[i]);
  return db.suppliers[i];
}
function deleteSupplier(id) {
  const item = (db.suppliers || []).find(x => x.id === id);
  if (!item) return;
  db.suppliers = db.suppliers.filter(x => x.id !== id);
  // References (supplierId on ingredients/sources/lots) keep their name string,
  // so they still display; restoring the record reconnects them by id.
  _trashPush('supplier', item);
  _audit('delete', 'supplier', id, `Deleted supplier "${item.name || item.uid}" (moved to trash)`);
  saveDB();
  _proHook('supplier', 'delete', { id });
}
function getSupplier(id) { return (db.suppliers || []).find(x => x.id === id); }

// ---- Clients (Team Phase 1; name→record matching, merge and rename in js/clients.js) ----
// A client made from a typed name gets an id derived from the name (clientIdForName), so two
// devices that both see "Acme" create the same record, not two.
function createClientRecord(data) {
  if (!Array.isArray(db.clients)) db.clients = [];
  const c = {
    id: uid(), uid: genUid('CLI', db.clients), createdAt: now(), updatedAt: now(),
    name: '', code: '', kind: 'client',   // 'client' | 'internal' (an internal team is never walled)
    contact: '', email: '', phone: '', notes: '',
    aliases: [],                          // name keys that also mean this client (merged / old names)
    ...data,
  };
  c.name = String(c.name || '').replace(/\s+/g, ' ').trim();
  const via = c._via; delete c._via;
  db.clients.push(c);
  _audit('create', 'client', c.id, `Created client "${c.name || c.uid}"${via ? ` (auto: ${via})` : ''}`);
  saveDB();
  _proHook('client', 'create', c);
  return c;
}
function updateClientRecord(id, data) {
  if (!Array.isArray(db.clients)) db.clients = [];
  const i = db.clients.findIndex(x => x.id === id);
  if (i < 0) return null;
  const _prev = db.clients[i];
  db.clients[i] = { ...db.clients[i], ...data, updatedAt: now() };
  _audit('update', 'client', id, `Updated client "${db.clients[i].name || db.clients[i].uid}"`, _changedFieldNames(data, _prev));
  saveDB();
  _proHook('client', 'update', db.clients[i]);
  return db.clients[i];
}
function deleteClientRecord(id) {
  const item = (db.clients || []).find(x => x.id === id);
  if (!item) return;
  db.clients = db.clients.filter(x => x.id !== id);
  // Projects keep their customer name, so they still display; restoring reconnects them by id.
  _trashPush('client', item);
  _audit('delete', 'client', id, `Deleted client "${item.name || item.uid}" (moved to trash)`);
  saveDB();
  _proHook('client', 'delete', { id });
}
function getClientRecord(id) { return (db.clients || []).find(x => x.id === id); }
// Point projects at clients in one write: [{ id, clientId, customer? }]. The automatic linking of
// existing projects (ensureClientEntities) and merge / rename use it. Audited as { system: true }
// when `system` is set, so linking doesn't count as a person editing the project (demo removal
// reads that). One save; every project pushed.
function linkProjectsToClients(links, system) {
  const done = [];
  (links || []).forEach(l => {
    const i = db.projects.findIndex(x => x.id === l.id);
    if (i < 0) return;
    const patch = { clientId: l.clientId || null };
    if (l.customer != null) patch.customer = l.customer;
    const _prev = db.projects[i];
    if (_prev.clientId === patch.clientId && (patch.customer == null || _prev.customer === patch.customer)) return;
    db.projects[i] = { ..._prev, ...patch, updatedAt: now() };
    const cl = (db.clients || []).find(c => c.id === patch.clientId);
    _audit('update', 'project', l.id, `Linked project "${_prev.name || _prev.uid}" to client "${cl ? (cl.name || cl.uid) : '—'}"`,
      { ...(_changedFieldNames(patch, _prev) || {}), ...(system ? { system: true } : {}) });
    done.push(db.projects[i]);
  });
  if (!done.length) return 0;
  saveDB();
  done.forEach(p => _proHook('project', 'update', p));
  return done.length;
}
function duplicateEquipment(id) {
  const src = getEquipment(id);
  if (!src) return null;
  // The calibration history belongs to the physical unit, so the copy starts without it
  // (it keeps the interval: same kind of instrument, same schedule) — 22p.
  const { id: _id, uid: _uid, createdAt: _c, updatedAt: _u, attachmentIds: _a, calibrations: _cal, ...rest } = flFreshFileCopies(src);
  const copy = createEquipment({ ...JSON.parse(JSON.stringify(rest)), name: (src.name || 'Equipment') + ' (copy)', attachmentIds: [] });
  return copy;
}

// ---- Instrument-import templates (Test Report "Paste data" drawer) ----
// A remembered instrument-export format: the user pastes/drops a raw
// instrument dump once, corrects the column mapping if needed, and saves it
// under a name. Next time a paste with the same header signature is detected,
// the drawer recognizes it and re-applies the saved column map + mode.
//
// These are workspace-level convenience config, NOT a per-record synced
// entity. They ride the low-frequency `workspace_settings` JSONB blob (same
// channel as customUnits) via onSettingsChanged() — so there's no new table
// or migration. Each template:
//   { id, name, signature, columnMap, mode, headerMode, createdAt, updatedAt }
function _instrTplSettingsChanged() {
  try {
    if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.onSettingsChanged === 'function') {
      window.__pro.onSettingsChanged();
    }
  } catch (_) {}
}
// Create or update by signature (a re-save of the same format overwrites the
// prior one rather than piling up duplicates). Returns the stored template.
function saveInstrumentImportTemplate(tpl) {
  // sync-exempt: not a per-record entity — rides the workspace_settings blob
  // via _instrTplSettingsChanged() → window.__pro.onSettingsChanged() (same
  // channel as customUnits), so no _proHook / entity update() applies here.
  if (!Array.isArray(db.instrumentImportTemplates)) db.instrumentImportTemplates = [];
  if (!tpl || !tpl.signature) return null;
  const nowIso = (typeof now === 'function') ? now() : new Date().toISOString();
  const existing = db.instrumentImportTemplates.find(t => t.signature === tpl.signature);
  if (existing) {
    Object.assign(existing, {
      name: tpl.name || existing.name,
      columnMap: tpl.columnMap || existing.columnMap,
      mode: tpl.mode || existing.mode,
      headerMode: tpl.headerMode || existing.headerMode,
      updatedAt: nowIso,
    });
    saveDB();
    _instrTplSettingsChanged();
    return existing;
  }
  const rec = {
    id: uid(), name: tpl.name || 'Instrument format', signature: tpl.signature,
    columnMap: tpl.columnMap || null, mode: tpl.mode || 'match',
    headerMode: tpl.headerMode || 'auto', createdAt: nowIso, updatedAt: nowIso,
  };
  db.instrumentImportTemplates.push(rec);
  saveDB();
  _instrTplSettingsChanged();
  return rec;
}
function deleteInstrumentImportTemplate(id) {
  // sync-exempt: workspace_settings-blob synced (see saveInstrumentImportTemplate).
  if (!Array.isArray(db.instrumentImportTemplates)) return;
  const before = db.instrumentImportTemplates.length;
  db.instrumentImportTemplates = db.instrumentImportTemplates.filter(t => t.id !== id);
  if (db.instrumentImportTemplates.length !== before) {
    saveDB();
    _instrTplSettingsChanged();
  }
}
function findInstrumentImportTemplateBySignature(signature) {
  if (!signature || !Array.isArray(db.instrumentImportTemplates)) return null;
  return db.instrumentImportTemplates.find(t => t.signature === signature) || null;
}

// ---- Test Report operations ----
// Schema (current shape — fields added as the feature matures):
//   id, uid, createdAt        — system fields
//   sampleId                  — what was tested
//   reportName, testDate      — when / what to call it
//   performedBy, lab,
//   instrument, notes         — metadata
//   measurements: [{
//     parameter, valueType, value, unit, method, notes,
//     specRaw, acceptanceCriteria, scale, scaleKey,
//     points, bins              (for time_series / distribution)
//   }]
//   controlSample: bool        — QC control vs. product test (powers
//                                future SPC charts / control-limit calcs)
//   attachmentIds: string[]    — IDs of attached files (CSV, PDF, image)
//                                — placeholder, upload UI lands later
function createTestResult(data) {
  const defaults = { controlSample: false, attachmentIds: [] };
  const t = { id: uid(), uid: genUid('TEST', db.testResults), createdAt: now(), ...defaults, ...data };
  db.testResults.push(t);
  _audit('create', 'testResult', t.id, `Created test result "${t.uid}"`);
  if (typeof flActivate === 'function') flActivate('test');   // activation milestone (once/user)
  saveDB();
  _proHook('testResult', 'create', t);
  return t;
}
// opts.reason (build 33b): the editor's optional "Reason for change". Kept on
// the audit entry (extra.reason + the summary), never on the record itself.
function updateTestResult(id, data, opts) {
  const i = db.testResults.findIndex(x => x.id === id);
  if (i < 0) return null;
  const _prev = db.testResults[i];
  db.testResults[i] = { ...db.testResults[i], ...data, updatedAt: now() };   // stamped since 11u (see updateTemplate)
  const reason = String((opts && opts.reason) || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const changed = _changedFieldNames(data, _prev);
  const extra = reason ? { ...(changed || {}), reason } : changed;
  _audit('update', 'testResult', id, `Updated test result "${db.testResults[i].uid}"${reason ? ` · reason: "${reason}"` : ''}`, extra);
  saveDB();
  _proHook('testResult', 'update', db.testResults[i]);
  return db.testResults[i];
}
function deleteTestResult(id) {
  const item = db.testResults.find(x => x.id === id);
  if (!item) return;
  db.testResults = db.testResults.filter(x => x.id !== id);
  // Its files go to Trash with it and come back on restore (35p); they used
  // to be hard-deleted, so a restored report had none. The helper also
  // tombstones each in the cloud so they don't reappear as orphans on the
  // next Pro pull.
  const files = _takeAttachmentsForTests([id]);
  _trashPush('testResult', item, files.map(a => ({ type: 'attachment', item: a })));
  _audit('delete', 'testResult', id, `Deleted test result "${item.uid}" (moved to trash)`);
  saveDB();
  _proHook('testResult', 'delete', { id });
}

// ---- Attachments (test-result attachments) -------------------------
// Stored as base64 data URLs inside db.attachments so they survive
// localStorage round-trips. Storage budget is the localStorage cap
// (~5 MB total for the whole DB across most browsers) — UI should
// warn before crossing 80 % usage.

// MIME types + extensions that can carry active code. These are
// blocked at createAttachment time so a poisoned file can't be
// rendered later as <img>/<iframe>/<a href=data:...>. Same shape
// as ATTACH_BLOCKED_MIMES in attachments.js (IDB path); duplicated
// here because that module is async and createAttachment is sync.
const _LEGACY_ATTACH_BLOCKED_MIMES = new Set([
  'image/svg+xml',
  'text/html',
  'application/xhtml+xml',
  'application/x-msdownload',
  'application/x-executable',
  'application/javascript',
  'text/javascript',
  'application/x-shockwave-flash',
]);
const _LEGACY_ATTACH_BLOCKED_EXT_RE = /\.(html?|svg|exe|bat|cmd|sh|js|com|scr|vbs|ps1|jar)$/i;

async function createAttachment(data) {
  if (!Array.isArray(db.attachments)) db.attachments = [];
  // Security gate. Block SVG/HTML/executable attachments before
  // they reach storage — an SVG <a href="data:image/svg+xml,...">
  // opened in a new tab will execute embedded scripts, and the
  // legacy test-attachment card historically rendered an un-escaped
  // href that would also be vulnerable to attribute-breakout via
  // a poisoned data URL. Caught 2026-05-31 by attachment stress test.
  const mime = ((data.file && data.file.type) || data.fileType || '').toLowerCase();
  const name = ((data.file && data.file.name) || data.fileName || '').toLowerCase();
  if (_LEGACY_ATTACH_BLOCKED_MIMES.has(mime) || _LEGACY_ATTACH_BLOCKED_EXT_RE.test(name)) {
    const reason = flMsg('ui.db.attach_blocked', { type: mime || name.split('.').pop() }, "Files of type \"{{type}}\" can't be attached for security reasons (SVG/HTML/executables can run code).");
    if (typeof toast === 'function') toast(reason);
    throw new Error(reason);
  }
  // Defensive: data URLs that don't start with the expected `data:`
  // prefix shouldn't reach storage either — they'd render as
  // relative links and could navigate to unintended places.
  if (data.dataUrl && !/^data:/i.test(data.dataUrl)) {
    const reason = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.ui.var.7565188912", { defaultValue: "Attachment data URL is malformed (must begin with data:)." }) : ('Attachment data URL is malformed (must begin with data:).'));
    if (typeof toast === 'function') toast(reason);
    throw new Error(reason);
  }
  // Every file belongs to a record (Jun, 13 Dec): a test file needs its test report.
  if (!data.testResultId || !(db.testResults || []).some(x => x && x.id === data.testResultId)) {
    const reason = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.ui.var.356e1d58ee", { defaultValue: "A file has to be attached to a test report." }) : ('A file has to be attached to a test report.'));
    if (typeof toast === 'function') toast(reason);
    throw new Error(reason);
  }
  const a = {
    id: uid(),
    testResultId: data.testResultId,
    // NEW: per-measurement scoping. When set, this attachment belongs
    // to a specific parameter within the test (chromatogram for
    // Viscosity, photo of failed gel for Gel time, etc). When null/
    // omitted, the attachment is test-level (the existing behavior).
    measurementParameter: data.measurementParameter || null,
    // Stable binding to the measurement itself. measurementParameter above is
    // kept for back-compat + as a fallback, but a parameter RENAME must not
    // orphan the file — so the id is the source of truth when present.
    measurementId: data.measurementId || null,
    fileName: (data.file && data.file.name) || data.fileName || 'untitled',
    fileType: (data.file && data.file.type) || data.fileType || 'application/octet-stream',
    fileSize: Math.max(0, (data.file && data.file.size) || data.fileSize || 0),
    blobRef: null,
    uploadedAt: now(),
    addedBy: (typeof flFileAddedBy === 'function') ? flFileAddedBy() : null,
    updatedAt: now(),
  };
  db.attachments.push(a);
  // Also reference from the test record for easy lookup
  const t = db.testResults.find(x => x.id === a.testResultId);
  if (t) {
    if (!Array.isArray(t.attachmentIds)) t.attachmentIds = [];
    t.attachmentIds.push(a.id);
  }
  // Offload the file to IndexedDB (+ Supabase Storage when Pro) instead of
  // base64-in-localStorage — keeps the DB lean and lets workspace members share
  // the actual file. The doc-blobs machinery (used for SDS) is record-agnostic.
  if (data.file && typeof storeDocFile === 'function') {
    a.blobRef = await storeDocFile(data.file, { entityType: 'attachment', recordId: a.testResultId, docId: a.id,
      onStorage: flStorageLanded('attachments', a.id, null, null, _testAttachPersist) });
  } else if (data.dataUrl) {
    a.dataUrl = data.dataUrl;   // legacy / import path — resolver handles it; migrated later
  }
  const scope = a.measurementParameter ? ` · param "${a.measurementParameter}"` : '';
  _audit('create', 'attachment', a.id, `Attached "${a.fileName}" to test ${t?.uid || a.testResultId}${scope}`);
  saveDB();
  _proHook('attachment', 'create', a);
  return a;
}
// Re-sync a test report file after its background Storage upload stamps
// storagePath (so members can fetch the file). Guards against a stale callback
// firing after the attachment was deleted.
// NOT `_attachPersist`: that is js/attachments.js's (entityType, rec) for
// record.fileAttachments[], and it loads later, so a same-named function here
// was shadowed and every call became a silent no-op (fixed build 38g;
// test/global-function-names.test.js now catches a repeat).
function _testAttachPersist(a) {
  if (!a || !Array.isArray(db.attachments)) return;
  if (!db.attachments.some(x => x === a)) return;   // the live row only (a replaced copy's changes never sync, 38i)
  a.updatedAt = now();
  saveDB();
  _proHook('attachment', 'update', a);
}
// Boot (Pro): re-upload any test report file that has a LOCAL blob but no
// storagePath: its background upload failed, or (before build 38g) it landed
// but the path never synced because the re-persist above was shadowed. On this
// device the file opens from IndexedDB, which hides the gap; other devices
// can't fetch it until the path exists. Stamps the path and re-persists
// (updatedAt bump → syncs). Idempotent: skips synced paths and files whose
// bytes aren't on this device (the device that has them heals them).
async function backfillTestAttachmentsToStorage() {
  if (typeof db === 'undefined' || !db || !Array.isArray(db.attachments) || typeof _docCtx !== 'function') return 0;
  const ctx = _docCtx();
  if (!ctx || !ctx.upload || !ctx.sb) return 0;   // Pro cloud, may write
  if (typeof flLocalBlobFor !== 'function' || typeof flBackfillUpload !== 'function' || typeof flLandStoragePath !== 'function'
      || typeof docBlobStoragePath !== 'function' || typeof docBlobExt !== 'function') return 0;
  const todo = db.attachments.filter(a => a && a.blobRef && !a.blobRef.storagePath && a.blobRef.sha256)
    .map(a => ({ id: a.id, testResultId: a.testResultId, fileName: a.fileName, fileType: a.fileType,
      ref: { idbKey: a.blobRef.idbKey, sha256: a.blobRef.sha256 } }));
  let healed = 0;
  for (const t of todo) {
    try {
      const row = await flLocalBlobFor(t.ref);   // sha-checked: a synced idbKey names another file here
      if (!row) continue;   // bytes not on this device → the device that has them heals it
      const mime = row.mime || t.fileType || 'application/octet-stream';
      const path = docBlobStoragePath(ctx.workspaceId, 'attachment', t.testResultId, t.id, docBlobExt(mime, t.fileName));
      if (!(await flBackfillUpload(ctx, path, row.blob, mime))) continue;
      const live = flLandStoragePath('attachments', t.id, null, null, path, t.ref.sha256);   // the live row (38i)
      if (live) { _testAttachPersist(live); healed++; }
    } catch (e) { console.warn('[attach] test file storage backfill failed', t.id, e); }
  }
  return healed;
}
// A test report's file goes to Trash (build 36g), like every other file. It used
// to be deleted outright, its blob removed from the device and cloud Storage at
// once ("This cannot be undone"), the one file type with no way back. The blob
// now stays until the Trash entry is purged (_trashEntryStoragePaths). Restore
// puts it back on its report (lookup is by testResultId).
function deleteAttachment(id) {
  const a = (db.attachments || []).find(x => x.id === id);
  if (!a) return;
  db.attachments = db.attachments.filter(x => x.id !== id);
  const t = db.testResults.find(x => x.id === a.testResultId);
  if (t && Array.isArray(t.attachmentIds)) {
    t.attachmentIds = t.attachmentIds.filter(x => x !== id);
  }
  _trashPush('attachment', a);
  _audit('delete', 'attachment', id, `Removed attachment "${a.fileName}" (moved to trash)`);
  saveDB();
  _proHook('attachment', 'delete', { id });
}
function getAttachmentsForTest(testResultId) {
  return (db.attachments || []).filter(a => a.testResultId === testResultId);
}
// Per-measurement attachments. Prefers the STABLE measurementId so renaming a
// parameter never orphans its files; falls back to the legacy name match for
// attachments that predate the id (and for any whose measurement is gone).
// Test-level attachments (no measurement scope) are NOT returned here; use
// getAttachmentsForTest and filter by !a.measurementParameter for those.
function getAttachmentsForMeasurement(testResultId, parameterName, measurementId) {
  const name = (parameterName || '').trim();
  const all = (db.attachments || []).filter(a => a && a.testResultId === testResultId);
  if (measurementId) {
    const byId = all.filter(a => a.measurementId === measurementId);
    // An id match is authoritative — don't also pull in same-named strays.
    if (byId.length) return byId;
  }
  if (!name) return [];
  // Legacy/unmigrated: match by name, but skip rows already bound to a DIFFERENT
  // measurement (otherwise a renamed row would re-capture its old sibling's file).
  return all.filter(a =>
    (a.measurementParameter || '').trim() === name &&
    (!a.measurementId || !measurementId || a.measurementId === measurementId)
  );
}
// Best-effort estimate of how full localStorage is. Browsers don't
// expose the exact limit so we use the conservative 5 MB convention
// and report bytes used + a percentage so the UI can show a meter.
function _dbStorageInfo() {
  let used = 0;
  try {
    const raw = localStorage.getItem(activeDbKey()) || '';
    used = raw.length * 2; // JS strings are UTF-16
  } catch (_) {}
  const limit = 5 * 1024 * 1024;  // 5 MB conservative
  return { usedBytes: used, limitBytes: limit, pct: Math.min(100, (used / limit) * 100) };
}

// Pure helper — used by update*() audit entries to record WHICH fields changed
// ("name, cas, density") without dumping the full diff. Shown in the Activity
// view, its CSV and the per-record History panel (js/views/audit.js).
//
// Pass `prev` (the record before the merge): form saves send EVERY field, so the
// patch keys alone would claim the whole record changed. With `prev`, only keys
// whose value really differs count; blank-ish values ('' / null / undefined /
// [] / {}) are equal to each other. A nested object sent by the SAME reference
// as prev can't be compared (the caller mutated it in place, then re-sent it —
// e.g. updateIngredient(id, { safety: ing.safety })), so those keys are reported
// only when nothing else differs. Without `prev`, every patch key is reported.
function _changedFieldNames(data, prev) {
  if (!data || typeof data !== 'object') return undefined;
  let keys = Object.keys(data).filter(k => !['updatedAt', '_release'].includes(k));
  if (prev && typeof prev === 'object') {
    const norm = (v) => {
      if (v === null || v === undefined || v === '') return '';
      if (Array.isArray(v)) return v.length ? v.map(norm) : '';
      if (typeof v === 'object') {
        const ks = Object.keys(v).filter(k => norm(v[k]) !== '').sort();
        return ks.length ? ks.map(k => [k, norm(v[k])]) : '';
      }
      return v;
    };
    const same = (a, b) => { try { return JSON.stringify(norm(a)) === JSON.stringify(norm(b)); } catch (_) { return false; } };
    const inPlace = keys.filter(k => data[k] !== null && typeof data[k] === 'object' && data[k] === prev[k]);
    const differs = keys.filter(k => !inPlace.includes(k) && !same(data[k], prev[k]));
    keys = differs.length ? differs : inPlace;
  }
  if (!keys.length) return undefined;
  return { fields: keys };
}

// ============================================================
// TRASH — soft-delete container. Items move here on delete and
// can be restored or permanently removed from the Trash view.
// ============================================================
const _TRASH_TYPE_TO_ARRAY = {
  ingredient:  'ingredients',
  formulation: 'formulations',
  project:     'projects',
  batch:       'batches',
  sample:      'samples',
  template:    'templates',
  parameter:   'parameters',
  equipment:   'equipment',
  supplier:    'suppliers',
  client:      'clients',
  testResult:  'testResults',
  lot:         'lots',
  notebookEntry: 'notebookEntries',
  doeDesign:   'doeDesigns',
  procedureTemplate: 'procedureTemplates',   // step presets go to Trash too (36a)
  attachment:  'attachments',   // a test report's files, only ever as a cascade child (35p)
};

function _trashPush(type, item, children = []) {
  if (!Array.isArray(db.trash)) db.trash = [];
  // A record's notebook notes go with it (36c): they stayed live, so a deleted
  // formula's note (and its files) sat in Documents and the AI context linking
  // to nothing, and after a purge they were orphaned for good, their files never
  // reclaimed from storage. Taken for the record AND its cascade children.
  const notes = _takeNotesFor([{ type, item }, ...(children || [])]);
  db.trash.unshift({
    trashId:   uid(),
    type,
    item,
    children: notes.length ? [...(children || []), ...notes] : children,   // [{ type, item }] — cascade entries restored alongside
    deletedAt: now(),
  });
}
// One-time cleanup (36d) for notes orphaned before 36c, when deleting a record
// left its notes live: a note whose record is gone moves to Trash. If the record
// is itself in Trash the note joins its entry (restores / purges with it);
// otherwise (deleted for good) it becomes its own Trash entry, so its files are
// reclaimed when Trash is emptied, or it can be restored as it was. Only types
// a note can hang off are judged; nothing is deleted outright. Returns counts.
const _NOTE_PARENT_COLL = { formulation: 'formulations', ingredient: 'ingredients', batch: 'batches', sample: 'samples',
  test: 'testResults', testResult: 'testResults', project: 'projects', template: 'templates', parameter: 'parameters',
  equipment: 'equipment', procedureTemplate: 'procedureTemplates', supplier: 'suppliers', client: 'clients', lot: 'lots', doeDesign: 'doeDesigns' };
function flCleanupOrphanNotes() {
  const out = { withRecord: 0, alone: 0 };
  const notes = db.notebookEntries || [];
  const orphans = notes.filter(n => {
    const coll = n && _NOTE_PARENT_COLL[n.entityType];
    return !!coll && n.entityId != null && !(db[coll] || []).some(r => r && r.id === n.entityId);
  });
  if (!orphans.length) return out;
  const ids = new Set(orphans.map(n => n.id));
  db.notebookEntries = notes.filter(n => !n || !ids.has(n.id));
  if (!Array.isArray(db.trash)) db.trash = [];
  orphans.forEach(n => {
    const tt = n.entityType === 'test' ? 'testResult' : n.entityType;
    const hit = e => e && e.item && e.type === tt && e.item.id === n.entityId;
    const home = db.trash.find(e => hit(e) || (e && (e.children || []).some(hit)));
    if (home) { if (!Array.isArray(home.children)) home.children = []; home.children.push({ type: 'notebookEntry', item: n }); out.withRecord++; }
    else { _trashPush('notebookEntry', n); out.alone++; }
    _proHook('notebookEntry', 'delete', { id: n.id });
  });
  _audit('delete', 'note', null, `Moved ${orphans.length} notebook note${orphans.length === 1 ? '' : 's'} whose record was deleted to Trash (one-time cleanup)`);
  saveDB();
  return out;
}

// Moves the notebook entries attached to these records out of the live list and
// returns them as Trash children; each is tombstoned in the cloud (a per-child
// delete hook, as for a report's files). A note's entityType is the record's
// Trash type, except a test report's ('test').
function _takeNotesFor(recs) {
  if (!Array.isArray(db.notebookEntries) || !db.notebookEntries.length) return [];
  const keys = new Set((recs || []).filter(r => r && r.item && r.item.id != null && r.type !== 'notebookEntry')
    .map(r => r.type + ':' + r.item.id));
  if (!keys.size) return [];
  const norm = t => (t === 'test' ? 'testResult' : t);
  const taken = db.notebookEntries.filter(n => n && keys.has(norm(n.entityType) + ':' + n.entityId));
  if (!taken.length) return [];
  const ids = new Set(taken.map(n => n.id));
  db.notebookEntries = db.notebookEntries.filter(n => !n || !ids.has(n.id));
  taken.forEach(n => _proHook('notebookEntry', 'delete', { id: n.id }));
  return taken.map(n => ({ type: 'notebookEntry', item: n }));
}

// Change a record while it sits in Trash (24d). Re-read specs (js/views/data.js) gives a trashed
// Test Method or panel its rule too, because a trashed one still judges the readings that point at
// it (35x). The record keeps its place in Trash. On a Pro cloud workspace Trash is the cloud's
// soft-deleted rows, rebuilt on every Trash pull, so the change goes up as an update of that row
// (__pro.onTrashedUpdate). Elsewhere db.trash is the only copy and saveDB keeps it. The data layer
// gate doesn't wrap this one, so it checks read-only access and the role itself.
const _TRASH_EDIT_LABEL = { parameter: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.ui.object.440e350e96", { defaultValue: "test method" }) : ('test method')), template: 'test panel' };
function updateTrashedRecord(type, id, data) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return null;
  const G = typeof window !== 'undefined' ? window.FL_ROLE_GATE : null;
  const caps = typeof window !== 'undefined' ? window.flMyCaps : null;
  const miss = G && Array.isArray(caps) ? G.missing(caps, G.forEntity(type)) : null;
  if (miss) { if (typeof toast === 'function') toast(G.message(caps, miss)); return null; }
  const entry = (db.trash || []).find(e => e && e.type === type && e.item && e.item.id === id);
  if (!entry) return null;
  const prev = { ...entry.item };
  // In place: the Trash lookups (_trTrashItem) hold this object.
  Object.assign(entry.item, data, { updatedAt: now() });
  _audit('update', type, id, `Updated ${_TRASH_EDIT_LABEL[type] || type} "${entry.item.name || entry.item.uid || id}" in Trash`, _changedFieldNames(data, prev));
  saveDB();
  try { (typeof window !== 'undefined' ? window.__pro : null)?.onTrashedUpdate?.(type, entry.item); }
  catch (e) { console.warn('[__pro.onTrashedUpdate]', e); }
  return entry.item;
}

function restoreFromTrash(trashId) {
  const idx = db.trash.findIndex(t => t.trashId === trashId);
  if (idx < 0) return false;
  const entry = db.trash[idx];
  if (entry.type === 'project' && entry.item && entry.item.restricted === true && !_rd1CanRestrict()) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.63a6129d4c", { defaultValue: "Only the owner or a lab manager can restore a restricted project." }) : ('Only the owner or a lab manager can restore a restricted project.')));
    return false;
  }
  // A test report's file needs its report (36g): restored alone it would hang
  // off nothing. Its report restores first (and a file deleted WITH its report
  // rides that entry instead).
  if (entry.type === 'attachment' && entry.item && !(db.testResults || []).some(t => t && t.id === entry.item.testResultId)) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.118012df44", { defaultValue: "Restore its test report first." }) : ('Restore its test report first.')));
    return false;
  }
  if (entry.type === 'attachment' && entry.item) {
    const t = (db.testResults || []).find(x => x && x.id === entry.item.testResultId);
    if (t && Array.isArray(t.attachmentIds) && !t.attachmentIds.includes(entry.item.id)) {
      t.attachmentIds.push(entry.item.id);
      _proHook('testResult', 'update', t);
    }
  }
  const arrName = _TRASH_TYPE_TO_ARRAY[entry.type];
  if (!arrName || !Array.isArray(db[arrName])) return false;
  // Guard against UID collision in case a new item was created with the same UID
  if (entry.item.uid && db[arrName].some(x => x.uid === entry.item.uid)) {
    entry.item = { ...entry.item, uid: entry.item.uid + '-restored' };
  }
  db[arrName].push(entry.item);
  // Restore cascade children
  for (const ch of (entry.children || [])) {
    const childArr = _TRASH_TYPE_TO_ARRAY[ch.type];
    if (childArr && Array.isArray(db[childArr])) db[childArr].push(ch.item);
  }
  db.trash.splice(idx, 1);
  // Ingredient → its lots, for lots filed as their OWN entries: local entries
  // made before lots became cascade children, and any the cloud pull did not
  // nest. Same ingredient AND deleted within 2 minutes of it, so a lot the user
  // deleted on its own earlier stays in Trash.
  const sweptLots = [];
  if (entry.type === 'ingredient' && Array.isArray(db.lots)) {
    const t0 = Date.parse(entry.deletedAt || '');
    const sameDelete = e => e && e.type === 'lot' && e.item && e.item.ingredientId === entry.item.id
      && isFinite(t0) && Math.abs(Date.parse(e.deletedAt || '') - t0) <= 120000;
    const hits = db.trash.filter(sameDelete);
    hits.forEach(e => {
      const lot = (e.item.uid && db.lots.some(x => x.uid === e.item.uid)) ? { ...e.item, uid: e.item.uid + '-restored' } : e.item;
      db.lots.push(lot);
      sweptLots.push(lot);
    });
    if (hits.length) db.trash = db.trash.filter(e => !hits.includes(e));
  }
  // B1: batches got their stock reversed on delete (deleteBatch calls
  // reverseBatchStockMovements). On restore, the user expects "undo
  // delete" — that includes the stock side. Re-apply the consumption
  // by recording new 'batch-restore' movements that mirror the
  // 'batch-reverse' entries we created on the way into trash. The
  // batch-reverse entries STAY in the log (audit truth: stock WAS in
  // the reversed state while the batch was trashed); the new
  // batch-restore entries are equal-and-opposite so the net effect of
  // the batch on inventory matches its pre-delete state.
  let restoredMovementsN = 0;
  // The re-take goes back to the lot the reversal refunded, while that lot is
  // still here: without it the ingredient total came back right but the lot
  // kept the refund, so its lots added up to more than the stock (QA 11-07).
  const _restoreLotId = rev => (rev.lotId && (db.lots || []).some(l => l && l.id === rev.lotId)) ? rev.lotId : null;
  // Sample restore mirror of the batch-restore logic — opt-in mini-prep
  // samples can have stock movements that got reversed on delete; on
  // restore, re-apply via 'sample-restore' entries that nullify the
  // 'sample-reverse' pairs. Same "undoes <id>" note pattern for
  // idempotency across delete→restore cycles.
  if (entry.type === 'sample' && Array.isArray(db.stockMovements)) {
    const alreadyRestoredReverseIds = new Set(
      db.stockMovements
        .filter(m => m.sampleId === entry.item.id && m.reason === 'sample-restore')
        .map(m => m.note && m.note.match(/undoes\s+([\w-]+)/)?.[1])
        .filter(Boolean));
    const reverses = db.stockMovements.filter(m =>
      m.sampleId === entry.item.id && m.reason === 'sample-reverse'
      && !alreadyRestoredReverseIds.has(m.id));
    reverses.forEach(rev => {
      if (rev.lotId && !_restoreLotId(rev)) return;   // its lot is gone: the refund left with it, so nothing is taken again
      recordStockMovement({
        ingredientId: rev.ingredientId, delta: -rev.delta, unit: rev.unit,
        reason: 'sample-restore', sampleId: entry.item.id, lotId: _restoreLotId(rev),
        note: `Restored from trash · undoes ${rev.id}`,
      }, { silent: true });
      restoredMovementsN++;
    });
  }
  if (entry.type === 'batch' && Array.isArray(db.stockMovements)) {
    // Idempotency for delete→restore→delete→restore cycles: skip any
    // batch-reverse entry that already has a paired batch-restore.
    // The pairing is recorded in the batch-restore note as "undoes <id>".
    const alreadyRestoredReverseIds = new Set(
      db.stockMovements
        .filter(m => m.batchId === entry.item.id && m.reason === 'batch-restore')
        .map(m => m.note && m.note.match(/undoes\s+([\w-]+)/)?.[1])
        .filter(Boolean));
    const reverses = db.stockMovements.filter(m =>
      m.batchId === entry.item.id && m.reason === 'batch-reverse'
      && !alreadyRestoredReverseIds.has(m.id));
    reverses.forEach(rev => {
      recordStockMovement({
        ingredientId: rev.ingredientId, delta: -rev.delta, unit: rev.unit,
        reason: 'batch-restore', batchId: entry.item.id, lotId: _restoreLotId(rev),
        note: `Restored from trash · undoes ${rev.id}`,
      }, { silent: true });
      restoredMovementsN++;
    });
    // Manual-spike mirror: the batch-add family got reversed on delete
    // via 'batch-add-reverse'; re-apply here with 'batch-add-restore' so a
    // delete→restore round trip keeps the spiked material deducted. Kept
    // in its own reason so _sumBatchMovements still ignores it (spikes
    // never touch formula reconciliation). Same "undoes <id>" idempotency.
    const alreadyRestoredSpikeIds = new Set(
      db.stockMovements
        .filter(m => m.batchId === entry.item.id && m.reason === 'batch-add-restore')
        .map(m => m.note && m.note.match(/undoes\s+([\w-]+)/)?.[1])
        .filter(Boolean));
    db.stockMovements.filter(m =>
      m.batchId === entry.item.id && m.reason === 'batch-add-reverse'
      && !alreadyRestoredSpikeIds.has(m.id)).forEach(rev => {
      recordStockMovement({
        ingredientId: rev.ingredientId, delta: -rev.delta, unit: rev.unit,
        reason: 'batch-add-restore', batchId: entry.item.id, lotId: _restoreLotId(rev),
        note: `Restored from trash · undoes ${rev.id}`,
      }, { silent: true });
      restoredMovementsN++;
    });
  }
  // An ingredient back from Trash settles the refunds it missed while away
  // (batches deleted or cancelled, samples deleted, in the meantime). Its lots
  // are back first, so a refund tied to a lot lands on the lot too (35k).
  const refundsN = (entry.type === 'ingredient') ? _settleSkippedRefunds(entry.item.id) : 0;
  const lotBack = (entry.type === 'lot') ? _settleRestoredLot(entry.item, entry.deletedAt) : null;
  const stockSuffix = (restoredMovementsN > 0
    ? ` · ${restoredMovementsN} stock movement${restoredMovementsN === 1 ? '' : 's'} re-applied`
    : '') + (refundsN > 0
    ? ` · ${refundsN} stock refund${refundsN === 1 ? '' : 's'} owed while in Trash applied`
    : '') + ((lotBack && lotBack.caughtUp) ? ` · ${lotBack.caughtUp} movement${lotBack.caughtUp === 1 ? '' : 's'} made while in Trash applied to the lot` : '')
    + ((lotBack && lotBack.putBack) ? ` · ${lotBack.putBack} ${entry.item.unit || ''} written off at delete put back`.replace(/ {2,}/g, ' ') : '');
  _audit('restore', entry.type, entry.item.id, `Restored ${entry.type} "${entry.item.name || entry.item.uid}" from trash${((entry.children || []).length + sweptLots.length) ? ` (+${(entry.children || []).length + sweptLots.length} related)` : ''}${stockSuffix}`);
  saveDB();
  // Re-sync the un-deleted record(s) so the restore propagates (clears the
  // cloud tombstone). Unknown / un-synced types are skipped by the flush.
  if (typeof _proHook === 'function') {
    // NR3 (0258): 'restore', so the server lets these rows leave Trash (a plain save of a trashed row no longer does).
    _proHook(entry.type, 'restore', entry.item);
    for (const ch of (entry.children || [])) _proHook(ch.type, 'restore', ch.item);
    sweptLots.forEach(lot => _proHook('lot', 'restore', lot));
  }
  return true;
}

// Collect the Supabase Storage object paths for the file blobs a purged record
// snapshot owns (its documents[] + fileAttachments[]). Deleting a record only
// tombstones its DB row — without this its uploaded files would linger in the
// bucket forever, counting against the workspace quota (orphaned objects).
// Cleanup is deferred to PERMANENT purge (not soft-delete-to-trash) so a
// Restore still has its files. Only the cloud object is removed (unique per
// path); the local IDB blob is a sha-deduped cache another live record may
// share, so we leave it.
function _trashEntryStoragePaths(entry) {
  const out = [];
  const snaps = [entry && entry.item].concat(((entry && entry.children) || []).map(c => c && c.item));
  snaps.forEach(rec => {
    if (!rec) return;
    (rec.documents || []).forEach(d => { if (d && d.blobRef && d.blobRef.storagePath) out.push(d.blobRef.storagePath); });
    (rec.fileAttachments || []).forEach(a => { if (a && a.blobRef && a.blobRef.storagePath) out.push(a.blobRef.storagePath); });
    (rec._trashedFiles || []).forEach(a => { if (a && a.blobRef && a.blobRef.storagePath) out.push(a.blobRef.storagePath); });
    (rec.attachments || []).forEach(a => { if (a && a.blobRef && a.blobRef.storagePath) out.push(a.blobRef.storagePath); });   // notebook entry files
    if (rec.testResultId && rec.blobRef && rec.blobRef.storagePath) out.push(rec.blobRef.storagePath);   // a test report's file, trashed with it (35p)
  });
  return out;
}
// Every Storage path a value still points at, found by walking it: any object
// carrying a string `storagePath` (a blobRef) counts, wherever it sits (live
// records, their file Trash, notes, test report files, Trash entries, formula
// versions). A walk rather than a list of families, so a new file family can't
// be forgotten: a hand-written list skipped suppliers and trashed report files
// (build 38h). Pro's "Reclaim unused storage" feeds cloud rows through it too.
function _flCollectStoragePaths(value, set) {
  set = set || new Set();
  const seen = new WeakSet(), stack = [value];
  while (stack.length) {
    const v = stack.pop();
    if (!v || typeof v !== 'object' || seen.has(v)) continue;
    seen.add(v);
    if (!Array.isArray(v) && typeof v.storagePath === 'string' && v.storagePath) set.add(v.storagePath);
    for (const k in v) { const x = v[k]; if (x && typeof x === 'object') stack.push(x); }
  }
  return set;
}
// Formula versions are left out: files aren't versioned (a restore keeps the
// live ones), and snapshots made before 38h still list files, which would pin
// every purged file of any formula that has a version.
function _flLiveStoragePaths() {
  const set = new Set();
  if (typeof db === 'undefined' || !db) return set;
  for (const k of Object.keys(db)) if (k !== 'formulaVersions') _flCollectStoragePaths(db[k], set);
  return set;
}
// Remove Storage objects for files purged for good. Call it AFTER the purged
// entries have left the db: a path anything else still points at is kept.
// A duplicate, a paste, a merged supplier or a restored formula version can
// share one object with the purged record, and deleting it broke their file
// (build 38h).
function _purgeStoragePaths(paths) {
  if (!paths || !paths.length) return;
  const live = _flLiveStoragePaths();
  paths = Array.from(new Set(paths)).filter(p => p && !live.has(p));
  if (!paths.length) return;
  try {
    const ctx = (typeof _docCtx === 'function') ? _docCtx() : null;
    if (!ctx || !ctx.upload || !ctx.sb || typeof DOCBLOB_BUCKET === 'undefined') return;   // never from Local mode / a Viewer
    // Only this workspace's own objects: a record copied in from another one can
    // still point there, and its purge deleted the original (38j).
    paths = paths.filter(p => ctx.workspaceId && p.indexOf(ctx.workspaceId + '/') === 0);
    if (!paths.length) return;
    // Best-effort, fire-and-forget: never block a purge on Storage cleanup.
    ctx.sb.storage.from(DOCBLOB_BUCKET).remove(paths).catch(() => {});
  } catch (_) {}
}

// ============================================================
// INDIVIDUAL FILE TRASH — deleting a single document / record upload moves it
// into its parent record's `_trashedFiles[]` (instead of removing it outright),
// so a file delete is recoverable from Trash just like a record delete. The
// file rides the parent's normal sync (cross-device); its blob stays in Storage
// until the file is permanently purged (or the parent record is). Because the
// file is MOVED out of documents[] / fileAttachments[], no view/aggregate needs
// to filter it — it's simply absent from the live arrays.
// ============================================================
function _fileToTrash(scope, rec, srcKey, fileObj) {
  if (!rec || !fileObj) return;
  rec[srcKey] = (rec[srcKey] || []).filter(f => f !== fileObj && String(f && f.id) !== String(fileObj.id));
  if (!Array.isArray(rec._trashedFiles)) rec._trashedFiles = [];
  const delAt = now();
  rec._trashedFiles.push(Object.assign({}, fileObj, { _scope: scope, _srcKey: srcKey, _deletedAt: delAt }));
  // Lightweight cross-device delete tombstone (js/pro/merge.js reads it): stops
  // the union from resurrecting this file into the live array on another device.
  // Separate from _trashedFiles so it SURVIVES emptying Trash.
  addFileTombstone(rec, fileObj.id, delAt);
}
// Record/clear a file-deletion tombstone on a record (see js/pro/merge.js).
function addFileTombstone(rec, id, ts) {
  if (!rec || id == null) return;
  if (!Array.isArray(rec._delFiles)) rec._delFiles = [];
  const i = rec._delFiles.findIndex(t => t && String(t.id) === String(id));
  if (i >= 0) rec._delFiles[i].ts = ts || now();
  else rec._delFiles.push({ id, ts: ts || now() });
}
function removeFileTombstone(rec, id) {
  if (rec && Array.isArray(rec._delFiles)) {
    rec._delFiles = rec._delFiles.filter(t => t && String(t.id) !== String(id));
  }
}
function _persistFileParent(parentType, rec) {
  const proEntity = (typeof _ATTACH_PRO_ENTITY !== 'undefined' && _ATTACH_PRO_ENTITY[parentType]) || parentType;
  if (typeof _persistAndSync === 'function') { _persistAndSync(proEntity, rec); return; }
  if (typeof saveDB === 'function') saveDB();
  if (typeof _proHook === 'function') _proHook(proEntity, 'update', rec);
}
// Surface every trashed file as a synthetic trash entry (type 'file') so the
// Trash view lists it alongside trashed records. restore/purge re-scan + match.
function _trashedFileEntries() {
  const out = [];
  const colls = (typeof _ATTACH_ENTITY_COLL !== 'undefined') ? _ATTACH_ENTITY_COLL : {};
  Object.keys(colls).forEach(parentType => {
    (db[colls[parentType]] || []).forEach(rec => {
      if (!rec || !Array.isArray(rec._trashedFiles)) return;
      const pname = rec.name || rec.uid || '(record)';
      rec._trashedFiles.forEach(f => {
        if (!f) return;
        out.push({
          trashId: 'file~' + parentType + '~' + rec.id + '~' + f.id,
          type: 'file', item: f, deletedAt: f._deletedAt || null, children: [],
          _parentType: parentType, _parentId: rec.id, _parentName: pname,
        });
      });
    });
  });
  return out;
}
function _findTrashedFile(trashId) {
  const e = _trashedFileEntries().find(x => x.trashId === trashId);
  if (!e) return null;
  const coll = (typeof _ATTACH_ENTITY_COLL !== 'undefined') ? _ATTACH_ENTITY_COLL[e._parentType] : null;
  const rec = coll && (db[coll] || []).find(r => r.id === e._parentId);
  if (!rec || !Array.isArray(rec._trashedFiles)) return null;
  const idx = rec._trashedFiles.findIndex(f => String(f.id) === String(e.item.id));
  if (idx < 0) return null;
  return { entry: e, rec, idx };
}
// A stored file came, went to Trash, came back or was deleted for good: one trail row under its record (Jun, 23 Nov:
// "should doc upload be tracked?", then "build and push"). Free and Pro keep this row; on Team it gives way to the
// server's own row for the record's change, which the History puts in the same words (js/views/audit.js).
// what: 'added' | 'trashed' | 'restored' | 'purged'; type: the record's trail name ('ingredient', 'formulation' …).
function flFileTrail(what, type, rec, file, kindLabel) {
  if (!rec || !rec.id || !file || typeof _audit !== 'function') return;
  const name = file.filename || file.name || file.fileName || (file.url ? String(file.url) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.ui.var.a7735a6d77", { defaultValue: "a file" }) : ('a file')));
  const noun = file._scope === 'document' || file.docType ? 'Document' : file.kind === 'link' ? 'Link' : 'File';
  const verb = { added: 'added', trashed: 'moved to Trash', restored: 'restored from Trash', purged: 'deleted for good' }[what] || what;
  try { _audit('update', type, rec.id, `${noun} ${verb}: ${name}${kindLabel ? ' (' + kindLabel + ')' : ''}`, { file: { id: file.id || null, name, what } }); } catch (_) {}
}
const _flFileKind = (f) => (f && f.docType && typeof DOC_TYPES !== 'undefined' && DOC_TYPES[f.docType]) ? DOC_TYPES[f.docType].label : '';
const _flFileTrailType = (parentType) => (typeof _ATTACH_PRO_ENTITY !== 'undefined' && _ATTACH_PRO_ENTITY[parentType]) || parentType;
function restoreTrashedFileById(trashId) {
  const hit = _findTrashedFile(trashId);
  if (!hit) return false;
  const f = hit.rec._trashedFiles.splice(hit.idx, 1)[0];
  const srcKey = f._srcKey || (f._scope === 'document' ? 'documents' : 'fileAttachments');
  delete f._scope; delete f._srcKey; delete f._deletedAt;
  // Stamp the revival AFTER the delete's tombstone ts, so a tombstone still
  // lingering on a device that hasn't seen this restore can't re-kill the file
  // (merge.js keeps a file whose liveness ts beats the tombstone). Also clear
  // our own tombstone for it.
  f._readdedAt = now();
  removeFileTombstone(hit.rec, f.id);
  // It was the card cover (36g): make it the cover again, unless another cover
  // was set, or the cover was removed, meanwhile.
  if (f._wasCover) {
    delete f._wasCover;
    if (hit.rec.coverAttId == null && hit.rec.coverThumb) hit.rec.coverAttId = f.id;
  }
  if (!Array.isArray(hit.rec[srcKey])) hit.rec[srcKey] = [];
  hit.rec[srcKey].push(f);
  if (typeof flFileTrail === 'function') flFileTrail('restored', _flFileTrailType(hit.entry._parentType), hit.rec, f, _flFileKind(f));
  _persistFileParent(hit.entry._parentType, hit.rec);
  return true;
}
function purgeTrashedFileById(trashId) {
  const hit = _findTrashedFile(trashId);
  if (!hit) return false;
  const f = hit.rec._trashedFiles.splice(hit.idx, 1)[0];
  // Purge mark: file Trash is unioned across devices (js/pro/merge.js), so a
  // device still holding it in Trash would bring it back, pointing at a
  // removed object. The mark keeps it out (38k); pruned by age like tombstones.
  if (f && f.id != null) {
    if (!Array.isArray(hit.rec._purgedFiles)) hit.rec._purgedFiles = [];
    hit.rec._purgedFiles.push({ id: f.id, ts: now() });
  }
  const sp = f && f.blobRef && f.blobRef.storagePath;
  if (sp) _purgeStoragePaths([sp]);   // reclaim its Storage object (Pro cloud)
  if (typeof flFileTrail === 'function') flFileTrail('purged', _flFileTrailType(hit.entry._parentType), hit.rec, f, _flFileKind(f));
  _persistFileParent(hit.entry._parentType, hit.rec);
  return true;
}

function permanentlyDeleteFromTrash(trashId) {
  // sync-exempt: for Pro cloud, the Trash view hard-deletes the cloud row(s) via
  // __pro.purgeTrashCloud — AWAITED — *before* calling this, so the re-pull can't
  // race the deletes (the "emptied items come back" bug). This only removes the
  // local entry + audits. Free has no cloud row.
  const idx = db.trash.findIndex(t => t.trashId === trashId);
  if (idx < 0) return false;
  const entry = db.trash[idx];
  _trashBeforePurge([entry]);
  if (typeof flRetireUids === 'function') flRetireUids([entry.item, ...(entry.children || []).map(c => c && c.item)]);   // its UID is never reissued (35l)
  db.trash.splice(idx, 1);
  _trashDropVersions([entry]);   // its saved versions go with it (25j)
  _flPruneStarsAndRecents();   // gone for good now: its star and recents go too (35q)
  _purgeStoragePaths(_trashEntryStoragePaths(entry));   // reclaim its uploaded files (after it left: see the guard)
  _audit('purge', entry.type, entry.item.id, `Permanently deleted ${entry.type} "${entry.item.name || entry.item.uid}"`);
  saveDB();
  return true;
}

// Work that must happen while a record is still in Trash, just before it is
// deleted for good. A Test Method's readings take its spec, instrument and
// condition labels at read time; they get their own copy first (35x), so a
// purge never changes a result. Same for a Test Panel's reports (35z). Called by both purges and by Pro's retention
// purge (for the entries it is about to remove).
function _trashBeforePurge(entries) {
  (entries || []).forEach(e => {
    if (!e || !e.item) return;
    if (e.type === 'parameter') {
      try { if (typeof _methodKeepOnReadings === 'function') _methodKeepOnReadings(e.item); } catch (err) { console.warn('[trash] keep method on readings', err); }
    }
    // A Test Panel: its reports keep a copy of it (35z).
    if (e.type === 'template') {
      try { if (typeof _panelKeepOnReports === 'function') _panelKeepOnReports(e.item); } catch (err) { console.warn('[trash] keep panel on reports', err); }
    }
  });
}

// A formula's saved versions (its History) stay while it sits in Trash, so a
// Restore brings its history back. Deleted for good, they go too: they were left
// behind as orphan rows on this device and in the cloud (seen twice, 25j). Runs
// after the purge took; the caller saves. Covers nested children (a formula that
// went to Trash with its project).
function _trashDropVersions(entries) {
  const ids = new Set();
  (entries || []).forEach(e => {
    if (!e) return;
    if (e.type === 'formulation' && e.item && e.item.id != null) ids.add(e.item.id);
    (e.children || []).forEach(c => { if (c && c.type === 'formulation' && c.item && c.item.id != null) ids.add(c.item.id); });
  });
  if (!ids.size || !Array.isArray(db.formulaVersions)) return 0;
  // A formula still live under that id (restored on another device) keeps its history.
  (db.formulations || []).forEach(f => { if (f && ids.has(f.id)) ids.delete(f.id); });
  const gone = db.formulaVersions.filter(v => v && ids.has(v.formulationId));
  if (!gone.length) return 0;
  db.formulaVersions = db.formulaVersions.filter(v => !(v && ids.has(v.formulationId)));
  gone.forEach(v => { if (v.id != null) _proHook('formulaVersion', 'delete', { id: v.id }); });
  return gone.length;
}

function _flPruneStarsAndRecents() {
  try { if (typeof favoritesPruneMissing === 'function') favoritesPruneMissing(); } catch (_) {}
  try { if (typeof recentPruneMissing === 'function') recentPruneMissing(); } catch (_) {}
}

function emptyTrash() {
  // sync-exempt: for Pro cloud, the Trash view awaits __pro.purgeTrashCloud (hard
  // DELETE of every row) BEFORE this runs, so emptying can't visually succeed while
  // rows still exist in the cloud. This only clears the local list + audits.
  const n = (db.trash || []).length;
  _trashBeforePurge(db.trash || []);
  let paths = [];
  (db.trash || []).forEach(entry => { paths = paths.concat(_trashEntryStoragePaths(entry)); });
  if (typeof flRetireUids === 'function') flRetireUids((db.trash || []).flatMap(e => e ? [e.item, ...(e.children || []).map(c => c && c.item)] : []));   // never reissued (35l)
  const _purged = db.trash || [];
  db.trash = [];
  _trashDropVersions(_purged);   // purged formulas' saved versions go too (25j)
  _flPruneStarsAndRecents();
  _purgeStoragePaths(paths);   // reclaim every purged record's uploaded files (after: see the guard)
  _audit('purge-all', 'trash', null, `Emptied trash (${n} item${n === 1 ? '' : 's'})`);
  saveDB();
}

// ============================================================
// AUDIT LOG — append-only history of mutations. Capped to keep
// localStorage in budget; oldest entries roll off first.
// ============================================================
const AUDIT_LOG_MAX = 2000;

function _currentActor() {
  // Pro / multi-user: attribute audit entries to the signed-in account so the
  // log shows WHO acted (its email), not a generic 'user'. The signed-in
  // identity wins over a manually-set local actor name (can't masquerade).
  try {
    if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.getCurrentUser === 'function') {
      var u = window.__pro.getCurrentUser();
      if (u && u.email) return u.email;
    }
  } catch (_) {}
  try {
    if (typeof db !== 'undefined' && db && db.entitlement && db.entitlement.tier === 'pro' && db.entitlement.email) {
      return db.entitlement.email;
    }
  } catch (_) {}
  // Free / local: honor a manually-set actor name, else generic.
  return localStorage.getItem('formlab_actor') || 'user';
}

// Reasonable upper bound on the displayed actor name. Stops accidental
// (or deliberate) paste of pathological strings from blowing up every
// subsequent audit entry. 256 chars is well past any real human or
// team-name length, and short enough that 2000 audit entries × 256B
// stays under 0.5 MB of the localStorage budget. Caught 2026-05-31 by
// actor-tag stress test (100k-char actor was accepted).
const _ACTOR_MAX_LEN = 256;
function setAuditActor(name) {
  let v = (name || '').trim();
  if (v.length > _ACTOR_MAX_LEN) v = v.slice(0, _ACTOR_MAX_LEN);
  if (v) localStorage.setItem('formlab_actor', v);
  else localStorage.removeItem('formlab_actor');
}

// `editedAt` on a record = the last time a PERSON changed it. updatedAt can't
// say that: migrations, the library bootstrap and load-time repairs bump it too
// (every reload re-linked demo test results by method name and re-stamped them),
// which made "you edited this demo record" fire on records nobody touched. Set
// from the two user paths only — an audited update (unless flagged
// { system: true }) and _persistAndSync, the views' inline-edit save — and read
// by demoRemovalPlan. Synced with the record like any other field.
const _EDIT_COLL = {
  project: 'projects', ingredient: 'ingredients', formulation: 'formulations', batch: 'batches',
  sample: 'samples', testResult: 'testResults', template: 'templates', parameter: 'parameters',
  equipment: 'equipment', lot: 'lots', procedureTemplate: 'procedureTemplates', doeDesign: 'doeDesigns',
  supplier: 'suppliers', client: 'clients', notebookEntry: 'notebookEntries',
};
function _markEdited(entityType, id, ts) {
  const coll = _EDIT_COLL[entityType];
  if (!coll || !id || !Array.isArray(db[coll])) return;
  const rec = db[coll].find(r => r && r.id === id);
  if (rec) rec.editedAt = ts || now();
}

// What a change was made through, while it runs: flAuditVia('workflow "Weekly QC"', fn)
// tags every audit entry fn writes ("… · via workflow "Weekly QC""), so the trail
// (and Team's server trail, which mirrors it) says a workflow made it, not a click.
// Kept on _audit itself (_audit.via), so _audit stays self-contained.
function flAuditVia(label, fn) {
  const prev = _audit.via;
  _audit.via = label ? String(label).slice(0, 120) : null;
  try { return fn(); } finally { _audit.via = prev; }
}
function _audit(action, entityType, entityId, summary, extra) {
  if (!Array.isArray(db.auditLog)) db.auditLog = [];
  const via = _audit.via;
  if (via) { summary = `${summary || ''} · via ${via}`; extra = Object.assign({}, extra || {}, { via }); }
  const entry = {
    id: uid(),
    ts: now(),
    actor: _currentActor(),
    action,                    // 'create' | 'update' | 'delete' | 'restore' | 'purge' | 'purge-all' | 'import' | 'export'
    entityType,                // 'ingredient' | 'formulation' | …
    entityId: entityId || null,
    summary: summary || '',
    ...(extra ? { extra } : {}),
  };
  db.auditLog.unshift(entry);
  if (db.auditLog.length > AUDIT_LOG_MAX) db.auditLog.length = AUDIT_LOG_MAX;
  if (action === 'update' && !(extra && extra.system)) _markEdited(entityType, entityId, entry.ts);
  // Pro: mirror to the shared, server-side workspace trail (append-only, queued,
  // idempotent on entry.id). Best-effort + sync-exempt: the local push above is
  // the source of truth for this device; a cloud failure just isn't shared.
  try { (typeof window !== 'undefined' ? window.__pro : null)?.onAudit?.(entry); } catch (_) {}
}

// ============================================================
// IMPORT / EXPORT
// ============================================================
// FAIR-style export: wraps the raw db in a metadata envelope describing what
// the file is, who exported it, when, and how to find each record back.
// Re-importable both as a wrapped export and as legacy bare-db JSON.
const FAIR_SCHEMA_VERSION = '1.0';

function _fairMetadata() {
  return {
    schemaName:    'TTLab Lab Notebook Export',
    schemaVersion: FAIR_SCHEMA_VERSION,
    exportedAt:    now(),
    exportedBy:    _currentActor(),
    license:       db.fairLicense || 'unspecified',
    persistentIdField: 'uid',   // every entity carries a stable UID (ING-001, etc.)
    recordCounts: {
      projects:     (db.projects     || []).length,
      ingredients:  (db.ingredients  || []).length,
      formulations: (db.formulations || []).length,
      batches:      (db.batches      || []).length,
      samples:      (db.samples      || []).length,
      templates:    (db.templates    || []).length,
      parameters:   (db.parameters   || []).length,
      equipment:    (db.equipment    || []).length,
      testResults:  (db.testResults  || []).length,
      trash:        (db.trash        || []).length,
      auditLog:     (db.auditLog     || []).length,
    },
  };
}

// EX1 (Jun, 19 Oct): the whole-workspace export leaves restricted projects out unless ticked in. Their records go;
// their stock use stays as one rolled-up line per ingredient and lot (as SM1 shows outsiders), so stock adds up.
function flDbWithoutRestricted(src, projectIds) {
  const out = { ...src }, P = new Set(projectIds);
  const inP = r => { const p = typeof _flRecProject === 'function' ? _flRecProject(r) : null; return !!(p && P.has(p.id)); };
  out.projects = (src.projects || []).filter(p => !P.has(p.id));
  const gone = new Set();
  ['formulations', 'batches', 'samples', 'testResults', 'doeDesigns'].forEach(k => {
    out[k] = (src[k] || []).filter(r => { if (r && inP(r)) { gone.add(r.id); return false; } return true; });
  });
  out.formulaVersions = (src.formulaVersions || []).filter(v => !(v && (gone.has(v.formulationId) || P.has(v.projectId))));
  out.notebookEntries = (src.notebookEntries || []).filter(n => !(n && (gone.has(n.entityId) || P.has(n.entityId))));
  out.auditLog = (src.auditLog || []).filter(a => !(a && (gone.has(a.entityId) || P.has(a.entityId) || P.has(a.projectId))));
  out.trash = (src.trash || []).filter(e => !(e && e.item && (P.has(e.item.id) || inP(e.item))));
  const roll = new Map();
  out.stockMovements = (src.stockMovements || []).filter(m => {
    if (!m || !(gone.has(m.batchId) || gone.has(m.sampleId))) return true;
    const key = m.ingredientId + '|' + (m.lotId || '');
    const r = roll.get(key) || { id: 'rx-' + key, ingredientId: m.ingredientId, lotId: m.lotId || null, delta: 0, unit: m.unit, reason: 'restricted-use',
                                 rollup: true, at: m.at, note: 'Used in restricted work (left out of this export)' };
    r.delta = +(r.delta + (Number(m.delta) || 0)).toFixed(6); if (String(m.at) > String(r.at)) r.at = m.at;
    roll.set(key, r); return false;
  });
  out.stockMovements = out.stockMovements.concat([...roll.values()].filter(r => r.delta));
  return out;
}
// Ask first when the workspace has restricted projects this person can see.
function _exportAskRestricted(restricted, onDecide, title) {
  const may = typeof flRestrictedExportOk === 'function' ? flRestrictedExportOk(restricted) : true;
  const names = restricted.map(p => `<li>${esc(p.name || p.uid || p.id)}</li>`).join('');
  showModal(title || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.dialog.modal.b94519da49", { defaultValue: "Export the whole workspace" }) : ('Export the whole workspace')), `
    <p style="margin:0 0 10px;font-size:13px;line-height:1.55">${flMsg('ui.db.export_restricted_pre', null, "This workspace has restricted projects. Their records are left out of the export unless you include them.")}</p>
    <ul style="margin:0 0 12px 18px;font-size:13px">${names}</ul>
    ${may ? `<label style="display:flex;gap:8px;align-items:flex-start;font-size:13px;text-transform:none;letter-spacing:0;font-weight:500;cursor:pointer">
      <input type="checkbox" id="exp-incl-restricted" style="margin-top:2px">${flMsg('ui.db.export_restricted_include', null, " Include them (the file is marked Restricted and the export is logged)")}</label>`
    : `<p style="margin:0;font-size:12.5px;color:var(--text-muted)">${flMsg('ui.db.export_restricted_managers', null, "Only the owner and lab managers can include them in this workspace.")}</p>`}`,
    () => { const box = document.getElementById('exp-incl-restricted'); (onDecide || (v => exportData({ includeRestricted: v })))(!!(box && box.checked)); }, false, null, title ? flMsg('ui.common.continue', null, "Continue") : flMsg('ui.find.export', null, "Export"));
}
async function exportData(opts) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'the whole workspace as JSON', { audit: false })) return;   // what members can take out (0114)
  const restricted = (db.projects || []).filter(p => p && p.restricted === true && !p._trashed);
  if (restricted.length && !(opts && 'includeRestricted' in opts)) { _exportAskRestricted(restricted); return; }   // EX1
  const include = !!(opts && opts.includeRestricted) && (typeof flRestrictedExportOk !== 'function' || flRestrictedExportOk(restricted));
  // sync-exempt: read-only export; the saveDB() only stamps the local last-export timestamp.
  if (typeof flWorkingShow === 'function') flWorkingShow(flMsg('ui.db.preparing_export', null, "Preparing export…"));
  let fileMade = false;
  try {
    const src = restricted.length && !include ? flDbWithoutRestricted(db, restricted.map(p => p.id)) : db;
    const payload = {
      fair: _fairMetadata(),
      // Re-inflate document blobRefs back to inline base64 so the backup is
      // self-contained (blobs otherwise live in IndexedDB / Storage, not db).
      data: (typeof inflateDocsForExport === 'function') ? await inflateDocsForExport(src) : src,
    };
    const missingFiles = (payload.data && payload.data.__missingFiles) || [];
    if (missingFiles.length) payload.missingFiles = missingFiles;
    if (restricted.length) payload.restricted = include ? restricted.map(p => p.name || p.id) : { leftOut: restricted.length };   // EX1: the file says it
    if (include) restricted.forEach(p => _audit('export-restricted', 'project', p.id, 'Exported the whole workspace as JSON · Restricted · ' + (p.name || p.id), { format: 'JSON' }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `formlab-export-${flTodayIso()}.json`;
    a.click();
    fileMade = true;
    // Stamp the backup time so the data-safety reminder (js/backup.js) resets.
    try { localStorage.setItem('formlab_last_export', new Date().toISOString()); } catch (_) {}
    _audit('export', 'database', null, `Exported database (${payload.fair.recordCounts.ingredients} ingredients, ${payload.fair.recordCounts.formulations} formulas)`);
    saveDB();
    _closeSettingsAndGo('dashboard');
    if (missingFiles.length) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.bdf492d555", { defaultValue: "Saved, but {{p0}} {{p1}} in the backup: {{p2}}{{p3}}.", p0: missingFiles.length, p1: missingFiles.length === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.7112120c29", { defaultValue: "file isn't" }) : ("file isn't")) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.6fb65cbac7", { defaultValue: "files aren't" }) : ("files aren't")), p2: missingFiles.slice(0, 3).join(', '), p3: missingFiles.length > 3 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.7151894281", { defaultValue: "+{{p0}} more", p0: missingFiles.length - 3 }) : (` +${missingFiles.length - 3} more`)) : '' }) : (`Saved, but ${missingFiles.length} ${missingFiles.length === 1 ? "file isn't" : "files aren't"} in the backup: ${missingFiles.slice(0, 3).join(', ')}${missingFiles.length > 3 ? ` +${missingFiles.length - 3} more` : ''}.`)));
  } catch (e) {
    // Too big for one string, or out of memory. Clicking Export and getting nothing is the failure here (11-05).
    if (typeof console !== 'undefined') console.error('[TTLab] export failed', e);
    if (!fileMade) toast(e instanceof RangeError ? flMsg('ui.db.backup_too_large', null, "Couldn't create the backup. It's too large to save as one file.") : flMsg('ui.db.backup_failed', { msg: (e && e.message) || 'unknown error' }, "Couldn't create the backup: {{msg}}."));
  } finally {
    if (typeof flWorkingHide === 'function') flWorkingHide();
  }
}

// What's wrong with a file's lists, or null. A list that isn't one, or a row that isn't a record, threw on
// every page once imported. A null list counts as absent, like a missing one.
function _importShapeProblem(data) {
  const def = defaultDB();
  const lists = new Set(Object.keys(def).filter(k => Array.isArray(def[k]))
    .concat(RECORD_KEYS, ['trash', 'auditLog', 'formulaVersions', 'notebookEntries', 'procedureTemplates']));
  for (const k of lists) {
    if (data[k] === null) { delete data[k]; continue; }
    if (data[k] === undefined) continue;
    if (!Array.isArray(data[k])) return `"${k}" must be a list`;
    if (RECORD_KEYS.includes(k) && data[k].some(r => !r || typeof r !== 'object' || Array.isArray(r))) return `"${k}" has a row that isn't a record`;
  }
  return null;
}

function importDataClick() {
  document.getElementById('import-file').click();
}

function importData(event) {
  // sync-exempt: bulk whole-db replace; cloud reconciliation is a separate import flow, not a per-entity edit.
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const parsed = JSON.parse(e.target.result);
      // Accept both wrapped FAIR exports ({ fair, data }) and legacy bare-db JSON.
      const imported = (parsed && parsed.data && parsed.fair) ? parsed.data : parsed;
      const fair = parsed?.fair || null;
      // Stricter validation than just truthiness — caught 2026-05-31 in
      // round-trip stress test that a tampered JSON with
      // ingredients:"abc" or formulations:{} passed the old gate
      // (truthy non-array) and corrupted db on the next render. The
      // two required entity collections MUST be real arrays; everything
      // else is initialized/migrated below.
      if (!Array.isArray(imported.ingredients) || !Array.isArray(imported.formulations)) {
        toast(flMsg('ui.db.invalid_json', null, "Invalid TTLab JSON file — \"ingredients\" and \"formulations\" must be arrays."));
        return;
      }
      const shapeProblem = _importShapeProblem(imported);
      if (shapeProblem) { toast(flMsg('ui.db.invalid_json_shape', { problem: shapeProblem }, "Invalid TTLab JSON file — {{problem}}.")); return; }
      // Schema version compatibility — warn (don't block) if the imported
      // file claims a major schema version newer than what this build
      // knows about. Users importing future-format files get a heads-up
      // that fields they're seeing may be misread. Same band as the
      // FAIR_SCHEMA_VERSION the exporter stamps.
      if (fair && fair.schemaVersion) {
        const importedMajor = parseInt(String(fair.schemaVersion).split('.')[0], 10);
        const currentMajor  = parseInt(FAIR_SCHEMA_VERSION.split('.')[0], 10);
        if (isFinite(importedMajor) && isFinite(currentMajor) && importedMajor > currentMajor) {
          if (typeof console !== 'undefined' && console.warn) {
            console.warn(`[TTLab import] Schema version ${fair.schemaVersion} is newer than supported (${FAIR_SCHEMA_VERSION}). Some fields may be misinterpreted.`);
          }
          if (typeof toast === 'function') {
            toast(flMsg('ui.db.schema_newer', { v: fair.schemaVersion, max: FAIR_SCHEMA_VERSION }, "Heads up: this file claims schema v{{v}}, newer than v{{max}} supported. Some fields may not show correctly."));
          }
        }
      }
      const summary = fair
        ? `Schema: ${esc(fair.schemaName)} v${esc(fair.schemaVersion)}\nExported by: ${esc(fair.exportedBy)} on ${esc(shortDate(fair.exportedAt))}\nIngredients: ${esc(fair.recordCounts?.ingredients ?? '?')}, Formulas: ${esc(fair.recordCounts?.formulations ?? '?')}\n\n`
        : '';
      confirmDataAction({
        title: flMsg('ui.db.import_title', null, "Import data"),
        // Import always confirms (no local-count gate), so the silent path never
        // existed here — but it publishes exactly like a demo load, so it owes
        // the user the same disclosure.
        message: `${summary}${flMsg('ui.db.import_replace', null, "Import will REPLACE all current data.")}`
          + (dbHasUserData()
            ? (canCaptureRestorePoint() ? flMsg('ui.db.import_restore_ok', null, " A restore point is saved first, so “Restore previous data” can undo it.") : flMsg('ui.db.import_restore_no', null, " No restore point can be saved this time, so export first if you need this data."))
            : '')
          + flMsg('ui.db.import_continue', null, " Continue?")
          + ((typeof bulkReplaceHitsCloud === 'function' && bulkReplaceHitsCloud()
              && typeof cloudReplaceWarning === 'function') ? cloudReplaceWarning()
            : (typeof _isProCloud === 'function' && _isProCloud()) ? flMsg('ui.db.import_device_only', null, " This stays on your device: only the workspace owner can publish it.") : ''),
        confirmLabel: flMsg('ui.toolbar.import', null, "Import"),
        cooldownMs: 5000,
        danger: true,
        onConfirm: async () => {
          if (typeof captureRestorePoint === 'function' && dbHasUserData()) captureRestorePoint(flMsg('ui.db.import_title', null, "Import data"));
          // Pro publishes an import to the cloud on its own (onBulkReplace, fired
          // by applyDataset). Hold that publish until the backup's embedded files
          // are out of the rows and uploaded: it used to start at the first await
          // below, pushing the base64 into the synced rows and dropping every
          // storagePath that landed meanwhile (38j).
          let _releasePublish = null;
          const _gate = new Promise(r => { _releasePublish = r; });
          if (typeof window !== 'undefined') window.__flBulkPublishGate = _gate;
          try {
            applyDataset(imported);
            if (!db.testResults) db.testResults = [];
            if (!Array.isArray(db.trash))    db.trash    = [];
            if (!Array.isArray(db.auditLog)) db.auditLog = [];
            if (!Array.isArray(db.parameters)) db.parameters = [];
            if (!Array.isArray(db.equipment)) db.equipment = [];
            // Imported files may predate these libraries — mint them.
            _migrateParameterLibrary(db);   // every load — idempotent; heals dangling method refs (see the function)
            if (!db._equipmentMigrated) _migrateEquipment(db);
            if (!db._documentsMigrated) _migrateDocuments(db);
            // Move any inline base64 docs from the backup into IndexedDB
            // BEFORE persisting, so a doc-heavy import can't itself trip the
            // localStorage quota.
            if (typeof _migrateDocBlobs === 'function') { try { await _migrateDocBlobs(); } catch (_) {} }
            if (typeof flUploadsSettled === 'function') { try { await flUploadsSettled(); } catch (_) {} }
          } finally {
            _releasePublish();
            if (typeof window !== 'undefined' && window.__flBulkPublishGate === _gate) window.__flBulkPublishGate = null;
          }
          _audit('import', 'database', null, `Imported database${fair ? ` exported by ${fair.exportedBy} on ${shortDate(fair.exportedAt)}` : ''}`);
          saveDB();
          // Cloud auto-publish is handled centrally by __pro.onBulkReplace() (fired
          // from applyDataset above) — it pushes this import straight to the cloud
          // in cloud mode, so no explicit publish here.
          _closeSettingsAndGo('dashboard');
          toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.fd3fbae313", { defaultValue: "Import successful!" }) : ('Import successful!')));
        }
      });
    } catch { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.db.message.toast.225889c8d5", { defaultValue: "Failed to parse JSON file." }) : ('Failed to parse JSON file.'))); }
  };
  reader.readAsText(file);
  event.target.value = '';
}

// Saved views (DOE Matrix + Compare Results) are PER-USER and sync on Pro via
// the workspace_settings blob (data.savedViews[uid]) — see pushSavedViews in
// js/pro/index.js. Call after any save / rename / delete of a saved view.
function flSavedViewsChanged() {
  try { if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.onSavedViewsChanged === 'function') window.__pro.onSavedViewsChanged(); } catch (_) {}
}

// Shared saved views (SV1, 0168; Jun, 21 Oct): a DOE Matrix / Compare view shared with the workspace. The
// workspace's, not this person's: the list lives in js/pro/index.js (memory only, never in db). Free and
// on-device workspaces have none, and nor does a server without 0168 (flSharedViewsInfo().on is false).
// kind: 'doe' | 'compare'. Each view: { id, name, sharedBy, sharedByName, sharedAt, updatedAt, mine, canEdit,
// canRemove, ...its saved settings }. Sharing needs a role that edits (Editors and up); changing someone
// else's needs member.manage (the Pro owner, a Team lab manager); the server checks both.
function flSharedViewsInfo() {
  try { const p = typeof window !== 'undefined' && window.__pro; if (p && typeof p.sharedViewsInfo === 'function') return p.sharedViewsInfo(); } catch (_) {}
  return { on: false, canShare: false, canManage: false };
}
function flSharedViews(kind) {
  try { const p = typeof window !== 'undefined' && window.__pro; if (p && typeof p.sharedViews === 'function') return (p.sharedViews(kind) || []).map(flCleanSharedView); } catch (_) {}
  return [];
}
// A shared view was written by someone else, and the screens put a saved view's settings into markup as they
// are (they trust my own). So on the way in: annotation HTML through the notebook's allow-list, and every other
// string, key or value, without < > " ` (column keys, ids and modes never hold them), and odd annotations dropped.
function flCleanSharedView(v) {
  const strip = (s) => String(s).replace(/[<>"`]/g, '');
  const walk = (x) => {
    if (typeof x === 'string') return strip(x);
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') { const o = {}; for (const k of Object.keys(x)) o[strip(k)] = walk(x[k]); return o; }
    return (typeof x === 'number' || typeof x === 'boolean' || x === null) ? x : undefined;
  };
  const rawNotes = v && v.config && v.config.analyze && Array.isArray(v.config.analyze.annotations) ? v.config.analyze.annotations : null;
  const out = walk(v || {});
  if (rawNotes) {
    out.config.analyze.annotations = rawNotes.filter(a => a && typeof a === 'object' && /^[\w-]{1,64}$/.test(String(a.id || ''))).map(a => ({
      id: String(a.id), view: strip(a.view || ''), mode: strip(a.mode || ''), bg: !!a.bg,
      x: Number(a.x) || 0, y: Number(a.y) || 0,
      html: typeof _sanitizeNotebookHtml === 'function' ? _sanitizeNotebookHtml(a.html || '') : strip(String(a.html || '').replace(/<[^>]*>/g, '')),
    }));
  }
  return out;
}
function flNewSharedViewId() { return 'sv_' + Math.random().toString(36).slice(2, 12); }
// The menu row's second line: "Shared by Maria · 21/10/2026".
function flSharedViewByline(v) {
  const when = (v && (v.updatedAt || v.sharedAt)) ? new Date(v.updatedAt || v.sharedAt).toLocaleDateString() : '';
  return ['Shared by ' + ((v && v.sharedByName) || 'a teammate'), when].filter(Boolean).join(' · ');
}
// Share / unshare through the Pro layer: resolves true on success; on a refusal, toasts why and resolves false.
async function flShareViewNow(kind, view) {
  const p = typeof window !== 'undefined' && window.__pro;
  const r = (p && typeof p.shareView === 'function') ? await p.shareView(kind, view) : { error: { message: flMsg('ui.db.shared_needs_cloud', null, "Shared views need a cloud workspace.") } };
  if (r && r.ok) return true;
  if (typeof toast === 'function') toast(flMsg('ui.db.share_failed', { name: (view && view.name) || 'view', reason: (r && r.error && r.error.message) || flMsg('ui.sv.share_refused', null, "the server refused") }, "Couldn't share \"{{name}}\": {{reason}}."));
  return false;
}
async function flUnshareViewNow(kind, id, name) {
  const p = typeof window !== 'undefined' && window.__pro;
  const r = (p && typeof p.unshareView === 'function') ? await p.unshareView(kind, id) : { error: { message: flMsg('ui.db.shared_needs_cloud', null, "Shared views need a cloud workspace.") } };
  if (r && r.ok) return true;
  if (typeof toast === 'function') toast(flMsg('ui.db.unshare_failed', { name: name || 'view', reason: (r && r.error && r.error.message) || flMsg('ui.sv.share_refused', null, "the server refused") }, "Couldn't remove \"{{name}}\" from the shared views: {{reason}}."));
  return false;
}
// A name not yet used in a list: "Weekly QC", else "Weekly QC (2)", "(3)"…
function flFreeViewName(name, taken) {
  const set = new Set(taken || []);
  if (!set.has(name)) return name;
  for (let i = 2; ; i++) { const n = `${name} (${i})`; if (!set.has(n)) return n; }
}
