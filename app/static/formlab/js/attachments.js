var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// ATTACHMENTS — record-backed file storage + external links
// ------------------------------------------------------------
// Per-entity file attachments (and external cloud links) for
// Formulations, Ingredients, Test Reports, and any other entity
// that opts in. Metadata rides the parent record (record.fileAttachments[])
// so it SYNCS across devices; the blob offloads to doc-blobs (IndexedDB +
// Supabase Storage on Pro). See the "STORAGE MODEL (v2)" block below for
// the full model + the one-time migration off the legacy local-only store.
// Legacy blobs lived in IndexedDB (NOT localStorage —
// localStorage's ~5MB quota would be exhausted by one PDF and
// the binary blob would also bloat the "Export JSON" backup).
//
// Two kinds of entries share one object store, distinguished by
// the `kind` field:
//   - 'upload': stores the file's Blob in IndexedDB. Has mime
//               + size + the actual binary.
//   - 'link':   stores a URL pointing at OneDrive / Dropbox /
//               SharePoint / etc. No blob. Lets the user keep
//               editing the file in Office normally while
//               TTLab just holds the reference.
//
// Size limits (enforced client-side; show error before write):
//   PER_FILE_MAX:   200 MB   (per individual upload; 10 MB until 13 Dec, then 50 MB)
//   PER_ENTITY_MAX: 50 MB    (cumulative across one record)
//   TOTAL_SOFT:     500 MB   (warn at 80%; don't block)
//
// Why IndexedDB and not, e.g., the Filesystem Access API:
//   - IDB works on every modern browser, including Firefox/Safari.
//   - FSA is Chromium-only and requires per-session permission
//     grants. Not viable as the primary storage.
//
// Public API (all async, all return Promises):
//   attachAdd(entityType, entityId, kind, data)  → newId
//   attachListFor(entityType, entityId)          → Attachment[]
//   attachGet(id)                                → Attachment
//   attachDelete(id)                             → void
//   attachUsage(entityType, entityId)            → { count, bytes }
//   attachOpenInTab(id)                          → opens blob URL
//   attachDownload(id)                           → triggers <a download>
//   attachPruneMissing()                         → drop orphan records
//
// All ids are integer auto-increment from IDB. The records
// returned by listFor/get include the id so callers can wire
// per-row delete buttons.
// ============================================================

const ATTACH_DB_NAME    = 'formlab_attachments';
const ATTACH_DB_VERSION = 1;
const ATTACH_STORE      = 'files';

const ATTACH_PER_FILE_MAX   = 200 * 1024 * 1024;  // 200 MB (Dan, 13 Dec; the bucket allows 200 MB from 0282)
const ATTACH_PER_ENTITY_MAX = 1024 * 1024 * 1024; // 1 GB per record (one 200 MB file mustn't fill it)
const ATTACH_TOTAL_SOFT     = 500 * 1024 * 1024;  // 500 MB

// MIME-type whitelist for inline view (open-in-tab). Anything not
// in this list still gets a Download button — it just won't be
// preview-rendered, to avoid XSS via uploaded SVG/HTML.
const ATTACH_VIEWABLE_MIMES = new Set([
  'application/pdf',
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp',
  'text/plain', 'text/csv',
]);

// Block these on upload entirely — they're either active code or
// vectors for XSS / drive-by content (uploaded SVG can carry
// embedded scripts).
const ATTACH_BLOCKED_MIMES = new Set([
  'image/svg+xml',
  'text/html',
  'application/x-msdownload',  // .exe
  'application/x-executable',
]);

let _attachDbPromise = null;
function _attachDb() {
  if (_attachDbPromise) return _attachDbPromise;
  _attachDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(ATTACH_DB_NAME, ATTACH_DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(ATTACH_STORE)) {
        const store = db.createObjectStore(ATTACH_STORE, { keyPath: 'id', autoIncrement: true });
        // Composite index for fast per-entity listing.
        store.createIndex('byEntity', ['entityType', 'entityId'], { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
  return _attachDbPromise;
}

// Tiny Promise wrapper for IDB requests.
function _attachReq(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror   = () => reject(request.error);
  });
}

// Format bytes as a short human string (e.g. "1.2 MB", "480 KB").
// Used by the UI for size badges + the "X / 50 MB" usage indicator.
function attachFormatBytes(n) {
  if (!isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

// Check if the file's MIME (or filename extension as fallback) is
// allowed. Returns { ok: true } on pass, { ok: false, reason: '...' }
// on fail. The UI shows reason inline.
function attachValidateFile(file) {
  if (!file) return { ok: false, reason: 'No file given.' };
  // Reject empty files: a 0-byte upload carries no content, produces a
  // degenerate (empty-string) hash, and later trips the download byte-verify
  // path — almost always a failed export or a placeholder picked by mistake.
  if (file.size === 0) return { ok: false, reason: 'File is empty (0 bytes).' };
  if (file.size > ATTACH_PER_FILE_MAX) {
    return { ok: false, reason: `File is ${attachFormatBytes(file.size)}, max per upload is ${attachFormatBytes(ATTACH_PER_FILE_MAX)}.` };
  }
  if (ATTACH_BLOCKED_MIMES.has(file.type)) {
    return { ok: false, reason: `Files of type "${file.type}" can't be attached for security reasons. Common blocked types: SVG, HTML, executables.` };
  }
  const name = (file.name || '').toLowerCase();
  if (/\.(html?|svg|exe|bat|cmd|sh|js|com|scr)$/.test(name)) {
    return { ok: false, reason: `Files with the "${name.split('.').pop()}" extension can't be attached.` };
  }
  return { ok: true };
}

// Sanitize a user-typed link before storing. Must be http(s) and
// have a host. Used by the "Attach link" path.
function attachValidateUrl(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return { ok: false, reason: 'Only http(s) links are allowed.' };
    if (!u.hostname) return { ok: false, reason: 'Link must have a host.' };
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Not a valid URL.' };
  }
}

// ============================================================
// STORAGE MODEL (v2 — cross-device on Pro)
// ------------------------------------------------------------
// Attachment METADATA now lives on the parent record as
// record.fileAttachments[] (so it syncs with that record, exactly
// like ingredient.documents[]); the file BLOB is offloaded to the
// shared doc-blobs machinery — IndexedDB locally + Supabase Storage
// when Pro — via storeDocFile() / _attachBlobFor(). Each entry:
//   { id, kind:'upload'|'link', name, mime, size, url,
//     blobRef:{idbKey,storagePath,sha256}, createdAt }
// The legacy per-browser IndexedDB store (ATTACH_STORE, above) is now
// read ONLY by the one-time migration; new writes never touch it.
// ============================================================

// Entity type → its db collection. Single source of truth for
// resolving the parent record an attachment hangs off.
const _ATTACH_ENTITY_COLL = {
  formulation: 'formulations', ingredient: 'ingredients',
  batch: 'batches', sample: 'samples',
  test: 'testResults', project: 'projects',
  template: 'templates', procedureTemplate: 'procedureTemplates',
  parameter: 'parameters', equipment: 'equipment',
  supplier: 'suppliers',   // quality agreements, certificates, audits, price lists
  client: 'clients',       // NDAs, agreements, specs a client sent (Team Phase 1)
};
// A couple of attachments.js entity-type strings differ from the Pro
// entity-registry name used by _proHook (js/pro/entities.js). Map them
// so the record's cross-device sync actually fires.
const _ATTACH_PRO_ENTITY = { test: 'testResult' };

function _attachRecord(entityType, entityId) {
  const coll = _ATTACH_ENTITY_COLL[entityType];
  if (!coll || typeof db === 'undefined' || !Array.isArray(db[coll])) return null;
  return db[coll].find(r => r.id === entityId) || null;
}
// sysWhy: a save the app makes on its own (an upload landing in storage, a file moved there), not the user's change.
// On approved work it carries this reason instead of asking "Reason for change" a second time (3C-6).
function _attachPersist(entityType, rec, sysWhy) {
  if (!rec) return;
  // Only a record still in the db. An upload finishing after its record was
  // deleted used to queue an update that replaced the pending delete in the
  // sync queue (same entity:id), so the delete never reached the cloud and the
  // record came back for everyone (38i).
  if (_attachRecord(entityType, rec.id) !== rec) return;
  const proEntity = _ATTACH_PRO_ENTITY[entityType] || entityType;
  if (sysWhy && window.__pro && typeof window.__pro.systemReason === 'function' && !window.__pro.systemReason(proEntity, rec.id, sysWhy)) return;
  // A calibrator without "Edit the shared libraries" (a Technician) adds an instrument's certificate through
  // updateEquipment, which asks equipment.calibrate as Log calibration does; the server lets them add files, never
  // change or remove one (0266). _persistAndSync would ask library.edit and drop the save.
  if (entityType === 'equipment' && typeof updateEquipment === 'function' && typeof flFileCapMissing === 'function'
      && flFileCapMissing('equipment') && !flFileCapMissing('equipment', 'equipment.calibrate')) {
    updateEquipment(rec.id, { fileAttachments: rec.fileAttachments }, { noAudit: true });
    return;
  }
  // MUST bump updatedAt: merge (js/pro/merge.js) resolves conflicts by the
  // record's updatedAt field, so the background onStorage re-sync that stamps
  // blobRef.storagePath has to look NEWER — otherwise other devices keep the
  // storagePath-null version and can never fetch the blob from Storage.
  // _persistAndSync does the bump + saveDB + sync hook (same path documents use).
  if (typeof _persistAndSync === 'function') { _persistAndSync(proEntity, rec); return; }
  rec.updatedAt = (typeof now === 'function') ? now() : new Date().toISOString();
  if (typeof saveDB === 'function') saveDB();
  if (typeof _proHook === 'function') _proHook(proEntity, 'update', rec);
}
function _attachStoredWhy(name) { return 'File ' + (name ? '"' + name + '" ' : '') + 'stored in cloud storage (no content change)'; }
function _attachNewId() {
  return 'att-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}
// Find an attachment by id alone (row onclicks pass only the id). Scans the
// attachment-bearing collections; attachments are few, so this is cheap.
// Returns { entityType, entityId, rec, att, idx } or null.
function _attachFind(id) {
  const key = String(id);
  for (const entityType of Object.keys(_ATTACH_ENTITY_COLL)) {
    const coll = _ATTACH_ENTITY_COLL[entityType];
    if (typeof db === 'undefined' || !Array.isArray(db[coll])) continue;
    for (const rec of db[coll]) {
      const list = rec.fileAttachments;
      if (!Array.isArray(list)) continue;
      const idx = list.findIndex(a => String(a.id) === key);
      if (idx >= 0) return { entityType, entityId: rec.id, rec, att: list[idx], idx };
    }
  }
  return null;
}
// True if any OTHER attachment still references the same content sha (so a
// delete doesn't drop a shared, sha-deduped local blob).
function _attachShaInUse(sha) {
  if (!sha) return false;
  for (const entityType of Object.keys(_ATTACH_ENTITY_COLL)) {
    const coll = _ATTACH_ENTITY_COLL[entityType];
    if (typeof db === 'undefined' || !Array.isArray(db[coll])) continue;
    for (const rec of db[coll]) {
      if (Array.isArray(rec.fileAttachments) && rec.fileAttachments.some(a => a.blobRef && a.blobRef.sha256 === sha)) return true;
    }
  }
  return false;
}
// Resolve the actual Blob for an upload: local IDB cache (by idbKey / sha)
// first, else download from Supabase Storage (Pro) and cache it. Mirrors
// resolveDocBlobUrl but returns the Blob so the existing preview/download/
// thumbnail code (which uses rec.blob) is unchanged. null when unavailable
// (Free cross-device / offline).
async function _attachBlobFor(att) {
  const ref = att && att.blobRef;
  if (!ref) return null;
  if (ref.idbKey != null && typeof docBlobGetByKey === 'function') {
    const row = await docBlobGetByKey(ref.idbKey).catch(() => null);
    if (row && (!ref.sha256 || row.sha256 === ref.sha256)) return row.blob;
  }
  if (ref.sha256 && typeof docBlobGetBySha === 'function') {
    const bySha = await docBlobGetBySha(ref.sha256).catch(() => null);
    if (bySha) { ref.idbKey = bySha.id; return bySha.blob; }
  }
  if (ref.storagePath && typeof _docCtx === 'function' && typeof docBlobDownload === 'function') {
    const ctx = _docCtx();
    if (ctx && ctx.cloud) {
      try {
        const blob = await docBlobDownload(ctx.sb, ref.storagePath);
        // VERIFY before trusting or caching. This used to cache under the CLAIMED
        // sha — `const sha = ref.sha256 || <compute>` — so whatever Storage
        // returned was filed under the hash the record asserted, without ever
        // checking the bytes. That turned a bad object into a permanent, silent
        // wrong file: the next read hits docBlobGetByKey and the guard
        // `row.sha256 === ref.sha256` PASSES, because the row was written with
        // the claimed value. The integrity check was validating a number against
        // itself.
        //
        // Observed 2026-07-24: an ingredient attachment recorded as a 3.8 MB PNG
        // resolved to a 197 KB PDF. Storage genuinely held the PDF; the cache then
        // laundered it under the PNG's sha (twice), and every later read served it
        // under the right name. The app had both the expected sha and the bytes
        // and recorded their disagreement as agreement.
        //
        // Now: hash what actually arrived, and if it contradicts the record, do
        // NOT cache it and do NOT return it. A visible "file failed its integrity
        // check" beats a confident wrong file — and it would have caught the
        // upload-side fault the first time it was opened.
        const actual = (typeof sha256Hex === 'function')
          ? await sha256Hex(await blob.arrayBuffer()).catch(() => null)
          : null;
        if (ref.sha256 && actual && actual !== ref.sha256) {
          console.warn('[attach] integrity check FAILED for', ref.storagePath,
            '— expected', ref.sha256, 'got', actual, '(' + blob.size + ' bytes) — not caching');
          if (typeof toast === 'function') {
            toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.message.toast.92e465ba53", { defaultValue: "That file failed its integrity check — the stored copy does not match this record. It has not been opened." }) : ('That file failed its integrity check — the stored copy does not match this record. It has not been opened.')));
          }
          return null;
        }
        // Cache under the sha of what we actually hold, never a claimed one.
        // Best-effort (Dan, 14 Dec: videos in Safari showed no preview, wouldn't play, and had nothing to download):
        // Safari can refuse to keep a big file on the device, and that refusal used to throw the downloaded file away.
        // Not awaited: the file shows now, the copy is kept after (a 150 MB video waited on a second full hash first).
        if (typeof docBlobPut === 'function' && actual) {
          docBlobPut(actual, blob.type || 'application/octet-stream', blob).then(function (k) { ref.idbKey = k; },
            function (e) { console.warn('[attach] could not keep a copy on this device; showing it anyway', e); });
        }
        return blob;
      } catch (e) { console.warn('[attach] cloud download failed', e); }
    }
  }
  return null;
}

// Persist an attachment onto its parent record. Caller assembles data:
//   kind='upload': { name, mime, size, blob }
//   kind='link':   { name, url }
// Returns the new attachment id. Throws if the per-entity cap would be
// exceeded, or the parent record can't be resolved.
async function attachAdd(entityType, entityId, kind, data) {
  if (!entityType || !entityId) throw new Error('attachAdd needs entityType + entityId');
  if (kind !== 'upload' && kind !== 'link') throw new Error('attachAdd kind must be upload|link');
  // 0230: refused here, before the file is kept or sent. The save would refuse it after, leaving a row only this device shows.
  // data.cap: a narrower path's ability (0266: Log calibration's certificate asks equipment.calibrate).
  const noCap = typeof flFileCapMissing === 'function' ? flFileCapMissing(entityType, data && data.cap) : null;
  if (noCap) throw new Error(window.FL_ROLE_GATE.message(window.flMyCaps, noCap));
  await _attachMigrateEntity(entityType, entityId);   // fold any legacy local entries in first
  const rec = _attachRecord(entityType, entityId);
  if (!rec) throw new Error('Could not find the record to attach to.');
  if (!Array.isArray(rec.fileAttachments)) rec.fileAttachments = [];
  // Cap check for uploads only — links are weightless.
  if (kind === 'upload') {
    const used = rec.fileAttachments.reduce((s, a) => s + (a.size || 0), 0);
    if (used + (data.size || 0) > ATTACH_PER_ENTITY_MAX) {
      throw new Error(`This record would exceed ${attachFormatBytes(ATTACH_PER_ENTITY_MAX)} of attachments. Currently using ${attachFormatBytes(used)}; this file is ${attachFormatBytes(data.size)}.`);
    }
  }
  const id = _attachNewId();
  const att = {
    id, kind,
    name: data.name || '(unnamed)',
    mime: kind === 'upload' ? (data.mime || '') : '',
    size: kind === 'upload' ? (data.size || 0) : 0,
    url:  kind === 'link' ? (data.url || '') : '',
    blobRef: null,
    createdAt: new Date().toISOString(),
    addedBy: (typeof flFileAddedBy === 'function') ? flFileAddedBy() : null,
    ...((typeof flFileAddedByName === 'function' && flFileAddedByName()) ? { addedByName: flFileAddedByName() } : {}),
  };
  if (kind === 'upload') {
    if (typeof storeDocFile !== 'function') throw new Error('File storage is unavailable.');
    const file = (data.blob instanceof File) ? data.blob
      : new File([data.blob], att.name, { type: att.mime || 'application/octet-stream' });
    // Blob → IndexedDB now (+ Supabase Storage in the background when Pro).
    // onStorage re-persists the record so the storagePath reaches teammates.
    att.blobRef = await storeDocFile(file, {
      entityType, recordId: entityId, docId: id, cap: data && data.cap,
      onStorage: flStorageLanded(_ATTACH_ENTITY_COLL[entityType], entityId, 'fileAttachments', id,
        function (live) { _attachPersist(entityType, live, _attachStoredWhy(att.name)); }),
    });
  }
  // The live record, not `rec`: a pull during the hash / IndexedDB write can
  // replace it, and a file pushed onto the stale copy never synced (38i).
  const live = _attachRecord(entityType, entityId);
  if (!live) throw new Error('The record was deleted while the file was saving.');
  if (!Array.isArray(live.fileAttachments)) live.fileAttachments = [];
  live.fileAttachments.push(att);
  if (typeof flFileTrail === 'function') flFileTrail('added', _ATTACH_PRO_ENTITY[entityType] || entityType, live, att, '');
  _attachPersist(entityType, live);
  return id;
}

// All attachments for one (entityType, entityId), newest first. Folds in
// any not-yet-migrated legacy local-IDB entries first (so nothing vanishes
// during the transition). blob omitted — fetched on demand via attachGet.
async function attachListFor(entityType, entityId) {
  await _attachMigrateEntity(entityType, entityId);
  const rec = _attachRecord(entityType, entityId);
  const list = (rec && Array.isArray(rec.fileAttachments)) ? rec.fileAttachments : [];
  return list.slice()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .map(a => ({ ...a, entityType, entityId, blob: undefined }));
}

// Fetch a single attachment INCLUDING its resolved blob (uploads only).
async function attachGet(id) {
  const hit = _attachFind(id);
  if (!hit) return null;
  const out = { ...hit.att, entityType: hit.entityType, entityId: hit.entityId };
  if (out.kind === 'upload') out.blob = await _attachBlobFor(hit.att);
  return out;
}

// Delete an attachment — RECOVERABLE: move it into the parent record's
// _trashedFiles[] (Trash) rather than removing it + its blob outright. The blob
// stays in IDB/Storage until the file is permanently purged from Trash (or the
// parent record is). Falls back to a hard delete only if the file-trash helper
// isn't loaded.
async function attachDelete(id) {
  const hit = _attachFind(id);
  if (!hit) return;
  // The card cover (36g): unlink it here, for EVERY delete path (the Documents
  // bulk delete skipped the row-level unlink), and remember it on the file so a
  // restore makes it the cover again. The thumbnail stays either way.
  if (hit.rec && hit.rec.coverAttId != null && String(hit.rec.coverAttId) === String(hit.att.id)) {
    hit.att._wasCover = true;
    delete hit.rec.coverAttId;
  }
  if (typeof flFileTrail === 'function') flFileTrail('trashed', _ATTACH_PRO_ENTITY[hit.entityType] || hit.entityType, hit.rec, hit.att, '');
  if (typeof _fileToTrash === 'function') {
    _fileToTrash('attachment', hit.rec, 'fileAttachments', hit.att);
    _attachPersist(hit.entityType, hit.rec);
    return;
  }
  // Fallback hard delete (helper unavailable).
  const ref = hit.att.blobRef;
  hit.rec.fileAttachments.splice(hit.idx, 1);
  // Still tombstone it so the delete propagates cross-device (see js/pro/merge.js).
  if (typeof addFileTombstone === 'function') addFileTombstone(hit.rec, hit.att.id);
  _attachPersist(hit.entityType, hit.rec);
  if (ref) {
    if (ref.storagePath && typeof _docCtx === 'function' && typeof docBlobRemoteRemove === 'function') {
      const ctx = _docCtx();
      if (ctx && ctx.cloud) { try { await docBlobRemoteRemove(ctx.sb, ref.storagePath); } catch (_) {} }
    }
    if (ref.idbKey != null && typeof docBlobDeleteByKey === 'function' && !_attachShaInUse(ref.sha256)) {
      try { await docBlobDeleteByKey(ref.idbKey); } catch (_) {}
    }
  }
}

// { count, bytes } for one entity. Drives the "X / 50 MB" usage chip.
async function attachUsage(entityType, entityId) {
  const list = await attachListFor(entityType, entityId);
  return {
    count: list.length,
    bytes: list.reduce((s, r) => s + (r.size || 0), 0),
  };
}

// ---- One-time migration: legacy local-IDB store → record.fileAttachments
// The old store held blobs per-browser only. Fold each legacy entry onto its
// parent record (blob re-offloaded via storeDocFile so Pro gets a Storage
// copy), then delete the legacy row. Non-destructive: the legacy row is
// removed only AFTER the new entry is persisted. Idempotent (skips ids
// already migrated, so a concurrent list+add can't double-insert).
async function _attachMigrateEntity(entityType, entityId) {
  if (typeof _attachDb !== 'function' || !_ATTACH_ENTITY_COLL[entityType]) return;
  let legacy;
  try {
    const idb = await _attachDb();
    legacy = await _attachReq(idb.transaction(ATTACH_STORE, 'readonly').objectStore(ATTACH_STORE).index('byEntity').getAll([entityType, entityId]));
  } catch (_) { return; }
  if (!legacy || !legacy.length) return;
  const rec = _attachRecord(entityType, entityId);
  if (!rec) return;   // orphan legacy entry; leave it for attachPruneMissing
  if (!Array.isArray(rec.fileAttachments)) rec.fileAttachments = [];
  let changed = false;
  const _delLegacy = async (lid) => { try { const idb = await _attachDb(); await _attachReq(idb.transaction(ATTACH_STORE, 'readwrite').objectStore(ATTACH_STORE).delete(lid)); } catch (_) {} };
  for (const old of legacy) {
    try {
      // Already migrated (preserved id present) → just drop the legacy row.
      if (rec.fileAttachments.some(a => String(a.id) === String(old.id))) { await _delLegacy(old.id); continue; }
      const att = {
        id: old.id,          // preserve id so existing coverAttId refs still match
        kind: old.kind || 'upload',
        name: old.name || '(unnamed)',
        mime: old.kind === 'link' ? '' : (old.mime || ''),
        size: old.kind === 'link' ? 0 : (old.size || 0),
        url:  old.kind === 'link' ? (old.url || '') : '',
        blobRef: null,
        createdAt: old.createdAt || new Date().toISOString(),
      };
      if (att.kind === 'upload') {
        if (!old.blob || typeof storeDocFile !== 'function') continue;   // can't migrate; leave legacy row intact
        const file = (old.blob instanceof File) ? old.blob : new File([old.blob], att.name, { type: att.mime || 'application/octet-stream' });
        att.blobRef = await storeDocFile(file, { entityType, recordId: entityId, docId: att.id,
          onStorage: flStorageLanded(_ATTACH_ENTITY_COLL[entityType], entityId, 'fileAttachments', att.id,
            function (live) { _attachPersist(entityType, live, _attachStoredWhy(att.name)); }) });
      }
      const cur = _attachRecord(entityType, entityId);   // live after the await (38i)
      if (!cur) return;
      if (!Array.isArray(cur.fileAttachments)) cur.fileAttachments = [];
      if (!cur.fileAttachments.some(a => String(a.id) === String(att.id))) cur.fileAttachments.push(att);
      changed = true;
      await _delLegacy(old.id);   // blob now safely in doc-blobs IDB
    } catch (e) { console.warn('[attach] migrate failed', old && old.id, e); }
  }
  if (changed) _attachPersist(entityType, _attachRecord(entityType, entityId), 'Earlier attachments moved to file storage (no content change)');
}

// Boot: migrate ALL legacy entries (so the Storage backfill happens even for
// records the user never opens). Best-effort; per-entity idempotent.
async function migrateAllRecordAttachments() {
  if (typeof _attachDb !== 'function' || typeof db === 'undefined' || !db) return;
  let all;
  try { const idb = await _attachDb(); all = await _attachReq(idb.transaction(ATTACH_STORE, 'readonly').objectStore(ATTACH_STORE).getAll()); }
  catch (_) { return; }
  if (!all || !all.length) return;
  const seen = new Set();
  for (const r of all) {
    const k = r.entityType + '\u0000' + r.entityId;
    if (seen.has(k)) continue;
    seen.add(k);
    try { await _attachMigrateEntity(r.entityType, r.entityId); } catch (_) {}
  }
}

// Boot (Pro): backfill Storage for any upload attachment that has a LOCAL blob
// (blobRef.idbKey) but no storagePath yet — i.e. its background upload never
// completed (transient failure / quota-then-freed / a rapid multi-file race).
// On the uploading device the file still opens from local IDB, masking the gap;
// other devices can't fetch it until the path exists. Re-uploads from the local
// blob, stamps storagePath, and re-persists (bumps updatedAt → the path syncs).
// Idempotent: skips links, already-synced paths, and attachments with no local
// blob (those must be backfilled by whichever device holds the bytes).
async function backfillFileAttachmentsToStorage() {
  if (typeof db === 'undefined' || !db || typeof _docCtx !== 'function') return;
  const ctx = _docCtx();
  if (!ctx || !ctx.upload || !ctx.sb) return;   // Pro cloud, may write (not Local mode / Viewer / read-only tab)
  if (typeof flLocalBlobFor !== 'function' || typeof flBackfillUpload !== 'function' || typeof flLandStoragePath !== 'function'
      || typeof docBlobStoragePath !== 'function' || typeof docBlobExt !== 'function') return;
  // Snapshot the work first: the awaits below let a pull replace records, so
  // each result is stamped on the LIVE entry by id (flLandStoragePath).
  const todo = [];
  for (const entityType of Object.keys(_ATTACH_ENTITY_COLL)) {
    const coll = _ATTACH_ENTITY_COLL[entityType];
    for (const rec of (db[coll] || [])) {
      for (const att of ((rec && rec.fileAttachments) || [])) {
        const ref = att && att.blobRef;
        if (!att || att.kind === 'link' || !ref || ref.storagePath || !ref.sha256) continue;
        todo.push({ entityType, coll, recId: rec.id, attId: att.id, name: att.name, mime: att.mime, ref: { idbKey: ref.idbKey, sha256: ref.sha256 } });
      }
    }
  }
  for (const t of todo) {
    try {
      // Only this device's copy of THESE bytes (sha-checked): idbKey came from
      // whichever device uploaded it and names another file here (38i).
      const row = await flLocalBlobFor(t.ref);
      if (!row) continue;   // bytes not on this device → the device that has them heals it
      const mime = row.mime || t.mime || 'application/octet-stream';
      const path = docBlobStoragePath(ctx.workspaceId, t.entityType, t.recId, t.attId, docBlobExt(mime, t.name));
      if (!(await flBackfillUpload(ctx, path, row.blob, mime))) continue;
      const live = flLandStoragePath(t.coll, t.recId, 'fileAttachments', t.attId, path, t.ref.sha256);
      if (live) _attachPersist(t.entityType, live, _attachStoredWhy(t.name));   // updatedAt bump → storagePath syncs to other devices
    } catch (e) { console.warn('[attach] storage backfill failed', t.attId, e); }
  }
}

// Open the file in a new browser tab via blob URL. Only allowed for
// MIME types in ATTACH_VIEWABLE_MIMES — other types should be
// downloaded via attachDownload instead (the UI hides "Open" for
// non-viewable rows).
// window.open returns null when the browser refuses the popup, and that return
// value used to be discarded — so a blocked popup was indistinguishable from a
// broken file: the click did nothing and said nothing. Reported 2026-07-24 as
// "I can't open it"; the file was perfect and the embedded preview pane blocks
// popups outright (verified with a SYNCHRONOUS window.open straight from a real
// click — also null, so this is not about losing user activation across the
// await). Real browsers block popups too, and the risk is highest exactly when
// the bytes must be fetched from cloud Storage first, because the delay before
// the call is longest.
//
// So: never leave a blocked popup silent. Downloading is the honest fallback —
// the user asked for the file, and they still get it.
// Open a tab and report whether it actually opened.
//
// The return value is only trustworthy when NEITHER noopener NOR noreferrer is
// in the features string: per spec, either one makes window.open return null
// even on success. The first version of this passed 'noopener,noreferrer' and
// then treated null as "blocked" — so in a real browser the tab opened AND the
// user was told it was blocked AND the file downloaded. (It read correctly in
// the embedded preview pane only because that pane blocks popups outright, so
// null was right there for the wrong reason — a false negative hiding a false
// positive.) Reported by Jun 2026-07-24.
//
// So: open WITHOUT those flags, then sever the opener by hand, which gets the
// same security property with a usable return value.
function _attachOpenTab(url) {
  let win = null;
  try { win = window.open(url, '_blank'); } catch (_) { win = null; }
  // Equivalent to rel="noopener": the new tab must not be able to reach back.
  if (win) { try { win.opener = null; } catch (_) {} }
  return !!win;
}

function _attachOpenedOrFellBack(opened, id) {
  if (opened) return true;
  if (typeof toast === 'function') {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.message.toast.9c0485c747", { defaultValue: "Your browser blocked the new tab — downloading the file instead." }) : ('Your browser blocked the new tab — downloading the file instead.')));
  }
  try { attachDownload(id); } catch (_) {}
  return false;
}

// The export check's options for an attachment: its file, the record it hangs on (23 Nov, flFileExportOpts).
function _attachExportOpts(id, download) {
  const hit = _attachFind(id);
  if (!hit || typeof flFileExportOpts !== 'function') return undefined;
  const a = hit.att || {};
  return flFileExportOpts(hit.rec, _ATTACH_PRO_ENTITY[hit.entityType] || hit.entityType, a.kind === 'link' ? (a.name || a.url) : a.name, a.kind === 'link' ? 'link' : '', download);
}
async function attachOpenInTab(id) {
  // A type the browser can't show is saved instead: asked (and logged) as the download it is.
  const _h = _attachFind(id);
  // With the app's viewer here, it decides what it can show (sound, code as text, "Open as…"); without it, a type the
  // browser can't show is saved instead.
  const _viewer = typeof window !== 'undefined' && typeof window.flViewFile === 'function';
  if (!_viewer && _h && _h.att && _h.att.kind !== 'link' && _h.att.mime && !ATTACH_VIEWABLE_MIMES.has(_h.att.mime)) return attachDownload(id);
  if (typeof flExportAllowed === 'function' && !flExportAllowed('file', 'an attached file', flViewExportOpts(_attachExportOpts(id, false), !(_h && _h.att && _h.att.kind === 'link')))) return;   // what members can take out (0114); EX1; a file shown in the viewer is looking
  const rec = await attachGet(id);
  if (_attachUnavailable(id, rec)) return;
  if (rec.kind === 'link') {
    // An EXTERNAL url keeps noopener+noreferrer — not leaking the referrer to a
    // third-party host is worth more than being able to detect a blocked popup,
    // and there is nothing to fall back to for a link anyway.
    window.open(rec.url, '_blank', 'noopener,noreferrer');
    return;
  }
  // Open shows the file in the app's full-screen viewer (Dan, 12 Dec), not a new tab: any type (13 Dec: an mp3 was
  // downloaded instead of played).
  if (_viewer) {
    window.flViewFile({ name: rec.name, mime: rec.mime, blob: rec.blob });
    return;
  }
  if (!ATTACH_VIEWABLE_MIMES.has(rec.mime)) {
    // Fall back to download for non-viewable types.
    return attachDownload(id);
  }
  const url = URL.createObjectURL(flInertBlob(rec.blob));
  // Revoke after the new tab has had time to paint. 30s is generous;
  // not revoking would leak the blob URL indefinitely.
  const opened = _attachOpenedOrFellBack(_attachOpenTab(url), id);
  // Blocked → nothing will consume the URL, so release it now rather than in 30s.
  setTimeout(() => URL.revokeObjectURL(url), opened ? 30000 : 0);
}

// Open an inline lightbox preview of an attachment without leaving
// the current page. Used for the common case of "I just want to
// glance at this SDS / sample photo." For external links we
// can't preview (cross-origin iframe is almost always blocked),
// so links keep using attachOpenInTab.
//
// MIME-driven body:
//   image/*       → <img> with object-fit:contain
//   pdf           → <iframe> with the blob URL
//   text/*        → <pre> with the decoded text
//   anything else → "no preview available" message + Download button
// An upload whose bytes didn't resolve (not on this device and not fetchable,
// or failed its integrity check): say why, instead of a button that does
// nothing. Preview (incl. the cover) and download used to return silently, and
// Open said "missing" even for a file that simply hadn't synced yet (38i).
// True = stop.
function _attachUnavailable(id, rec) {
  if (rec && (rec.kind !== 'upload' || rec.blob)) return false;
  const hit = rec ? null : _attachFind(id);
  const ref = rec ? rec.blobRef : (hit && hit.att && hit.att.blobRef);
  if (typeof toast === 'function') toast(typeof flFileUnavailableMsg === 'function' ? flFileUnavailableMsg(ref) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.message.toast.d20cb5ae69", { defaultValue: "That file could not be opened." }) : ('That file could not be opened.')));
  return true;
}

async function attachPreview(id) {
  const rec = await attachGet(id);
  if (_attachUnavailable(id, rec)) return;
  if (rec.kind !== 'upload') return;
  // The app's full-screen viewer shows it (Dan, 12 Dec: documents everywhere open the same preview).
  if (typeof window !== 'undefined' && typeof window.flViewFile === 'function') { window.flViewFile({ name: rec.name, mime: rec.mime, blob: rec.blob }); return; }
  // Tear down any prior preview before opening a new one (safety:
  // shouldn't happen in normal use, but multi-click can race).
  _attachClosePreview();
  const url = URL.createObjectURL(flInertBlob(rec.blob));
  const isImg = (rec.mime || '').startsWith('image/');
  const isPdf = rec.mime === 'application/pdf';
  const isTxt = (rec.mime || '').startsWith('text/');
  let bodyHtml;
  if (isImg) {
    bodyHtml = `<img src="${url}" style="max-width:92vw;max-height:80vh;object-fit:contain;border-radius:6px;box-shadow:0 4px 20px rgba(0,0,0,0.4)" alt="${esc(rec.name)}" />`;
  } else if (isPdf) {
    bodyHtml = `<iframe src="${url}" style="width:92vw;height:85vh;border:none;border-radius:6px;background:var(--dk-surface, #fff);box-shadow:0 4px 20px rgba(0,0,0,0.4)" title="${esc(rec.name)}"></iframe>`;
  } else if (isTxt) {
    const txt = await rec.blob.text();
    bodyHtml = `<pre style="max-width:80vw;max-height:80vh;width:80vw;overflow:auto;padding:18px;background:var(--dk-surface, #fff);border-radius:6px;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,monospace;font-size:12.5px;line-height:1.5;margin:0">${esc(txt)}</pre>`;
  } else {
    bodyHtml = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.ui.var.5b75bbd812", { defaultValue: "<div style=\"color:#fff;padding:32px;background:rgba(255,255,255,0.08);border-radius:6px;text-align:center;max-width:480px\"> <div style=\"font-size:32px;margin-bottom:10px\">{{p0}}</div> Preview not available for this file type. Use the Download button above to save it locally. </div>", p0: attachIconFor(rec) }) : (`<div style="color:#fff;padding:32px;background:rgba(255,255,255,0.08);border-radius:6px;text-align:center;max-width:480px">
      <div style="font-size:32px;margin-bottom:10px">${attachIconFor(rec)}</div>
      Preview not available for this file type. Use the Download button above to save it locally.
    </div>`));
  }
  const overlay = document.createElement('div');
  overlay.className = 'attach-preview-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.88);z-index:1000;display:flex;align-items:center;justify-content:center;padding:60px 24px 24px';
  overlay.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.html.template.5dc22d66b9", { defaultValue: "<div style=\"position:absolute;top:0;left:0;right:0;display:flex;align-items:center;justify-content:space-between;padding:14px 20px;color:#fff;font-size:13px;background:rgba(0,0,0,0.3);backdrop-filter:blur(4px)\"> <div style=\"display:flex;align-items:center;gap:10px;min-width:0;flex:1\"> <span style=\"font-size:18px\">{{p0}}</span> <span style=\"overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500\" title=\"{{p1}}\">{{p2}}</span> <span style=\"color:var(--dk-faint, #cbd5e1);font-size:11.5px;flex-shrink:0\">· {{p3}}</span> </div> <div style=\"display:flex;gap:8px;flex-shrink:0\"> <button class=\"btn btn-secondary btn-sm\" onclick=\"attachDownload('{{p4}}')\" title=\"Save to your computer\"><span class=\"fl-ar fl-ar-s\" aria-hidden=\"true\"></span> Download</button> <button class=\"btn btn-secondary btn-sm\" onclick=\"_attachClosePreview()\" title=\"Close (Esc)\">✕ Close</button> </div> </div> {{p5}}", p0: attachIconFor(rec), p1: esc(rec.name), p2: esc(rec.name), p3: attachFormatBytes(rec.size), p4: id, p5: bodyHtml }) : (`
    <div style="position:absolute;top:0;left:0;right:0;display:flex;align-items:center;justify-content:space-between;padding:14px 20px;color:#fff;font-size:13px;background:rgba(0,0,0,0.3);backdrop-filter:blur(4px)">
      <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1">
        <span style="font-size:18px">${attachIconFor(rec)}</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500" title="${esc(rec.name)}">${esc(rec.name)}</span>
        <span style="color:var(--dk-faint, #cbd5e1);font-size:11.5px;flex-shrink:0">· ${attachFormatBytes(rec.size)}</span>
      </div>
      <div style="display:flex;gap:8px;flex-shrink:0">
        <button class="btn btn-secondary btn-sm" onclick="attachDownload('${id}')" title="Save to your computer"><span class="fl-ar fl-ar-s" aria-hidden="true"></span> Download</button>
        <button class="btn btn-secondary btn-sm" onclick="_attachClosePreview()" title="Close (Esc)">✕ Close</button>
      </div>
    </div>
    ${bodyHtml}
  `));
  overlay.dataset.blobUrl = url;
  overlay.addEventListener('click', (e) => { if (e.target === overlay) _attachClosePreview(); });
  document.body.appendChild(overlay);
  // Esc-to-close. Detach in _attachClosePreview to avoid leak.
  const onKey = (e) => { if (e.key === 'Escape') _attachClosePreview(); };
  document.addEventListener('keydown', onKey);
  overlay._keyHandler = onKey;
}

function _attachClosePreview() {
  const overlay = document.querySelector('.attach-preview-overlay');
  if (!overlay) return;
  const url = overlay.dataset.blobUrl;
  if (url) URL.revokeObjectURL(url);
  if (overlay._keyHandler) document.removeEventListener('keydown', overlay._keyHandler);
  overlay.remove();
}

// Trigger a normal browser download via a synthetic <a download>.
async function attachDownload(id) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('file', 'an attached file', _attachExportOpts(id, true))) return;   // what members can take out (0114); EX1
  const rec = await attachGet(id);
  if (_attachUnavailable(id, rec)) return;
  if (rec.kind !== 'upload') return;
  const url = URL.createObjectURL(flInertBlob(rec.blob));
  const a = document.createElement('a');
  a.href = url;
  a.download = rec.name || 'download';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Drop attachments whose owning record no longer exists. Like
// recentPruneMissing/favoritesPruneMissing — called once at startup
// to keep IDB tidy. Iterates the IDB store and checks each entry
// against the live db collections.
async function attachPruneMissing() {
  if (typeof db === 'undefined' || !db) return;
  const colMap = {
    formulation: 'formulations', ingredient: 'ingredients',
    batch: 'batches', sample: 'samples',
    test: 'testResults', project: 'projects',
    template: 'templates', procedureTemplate: 'procedureTemplates',
    parameter: 'parameters', equipment: 'equipment',
  };
  const dbi = await _attachDb();
  const tx = dbi.transaction(ATTACH_STORE, 'readwrite');
  const store = tx.objectStore(ATTACH_STORE);
  const all = await _attachReq(store.getAll());
  for (const rec of all) {
    const col = colMap[rec.entityType];
    if (!col || !Array.isArray(db[col])) continue;
    const alive = db[col].some(r => r.id === rec.entityId);
    if (!alive) store.delete(rec.id);
  }
}

// Monochrome line-icon (inline SVG) for a file category. Replaces the colored
// file-type emoji so attachment rows stay consistent with the app's icon set.
// Inherits a soft slate via the wrapper color; sized for the 38px thumb.
function _attachFileSvg(kind) {
  const paths = {
    link:  '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
    sheet: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>',
    doc:   '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h8"/>',
    file:  '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  };
  return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="color:var(--dk-muted, #64748b);display:block" aria-hidden="true">${paths[kind] || paths.file}</svg>`;
}

// Monochrome icon for a row, picked from MIME + filename. Returns inline SVG
// (was colored emoji). Used by the inline list.
function attachIconFor(rec) {
  if (rec.kind === 'link') return _attachFileSvg('link');
  const mime = rec.mime || '';
  const name = rec.name || '';
  if (mime.startsWith('image/')) return _attachFileSvg('image');
  if (mime.includes('excel') || mime.includes('spreadsheetml') || mime.includes('csv') || /\.(xlsx?|csv)$/i.test(name)) return _attachFileSvg('sheet');
  if (mime === 'application/pdf' || mime.includes('word') || mime.includes('presentation') || mime.startsWith('text/') || /\.(pdf|docx?|pptx?|txt|md)$/i.test(name)) return _attachFileSvg('doc');
  return _attachFileSvg('file');
}

// ============================================================
// UI — attachments section drop-in for any detail page
// ============================================================

// Embed this anywhere on a detail page. Renders a card with an
// upload button + link button + usage indicator, and a placeholder
// list-container that gets populated asynchronously after the
// detail page's first paint (since IDB is async and the rest of
// the page is synchronous string-building).
//
// Caller responsibility: after innerHTML'ing the detail page, call
//   attachRenderInto('attach-list-<entityId>', entityType, entityId)
// to populate the list. The placeholder id is predictable so the
// renderer can find it.
// The app's icons on the card's buttons (30 Nov layout check: an arrow glyph and an emoji, where the ingredient documents use ICON.upload).
const _ATTACH_LINK_ICON = '<svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:14px;height:14px"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
// A file's kind as people say it: "PDF", "PNG image", "Excel sheet" (it printed "application/pdf").
function _attachKindLabel(mime, name) {
  const m = String(mime || '').toLowerCase(), ext = (String(name || '').match(/\.([a-z0-9]{1,6})$/i) || [])[1];
  if (m === 'application/pdf') return 'PDF';
  if (m.startsWith('image/')) return (m.slice(6).replace('jpeg', 'jpg').replace('svg+xml', 'svg').toUpperCase()) + ' image';
  if (/spreadsheetml|ms-excel/.test(m)) return 'Excel sheet';
  if (/wordprocessingml|msword/.test(m)) return 'Word document';
  if (/presentationml|ms-powerpoint/.test(m)) return 'PowerPoint';
  if (m === 'text/csv') return 'CSV';
  if (m === 'text/plain') return 'Text';
  return ext ? ext.toUpperCase() : (m || 'File');
}
function attachSectionHtml(entityType, entityId, opts) {
  const listId   = `attach-list-${entityId}`;
  const safeType = esc(entityType);
  const safeId   = esc(entityId);
  const readonly = !!(opts && opts.readonly);
  return `
    <div class="card" style="margin-top:16px">
      <div class="card-header">
        <h2 style="display:flex;align-items:center;gap:8px">${typeof ICON !== 'undefined' && ICON.paperclip ? ICON.paperclip : ''} Attachments <span id="attach-usage-${entityId}" style="font-size:11px;font-weight:400;color:var(--text-muted)"></span></h2>
        <div style="display:flex;gap:8px;align-items:center">
          ${typeof flGoToDocuments === 'function' ? `<button class="btn btn-secondary btn-sm" onclick="flGoToDocuments('${safeType}','${safeId}')">Go to Documents</button>` : ''}
        ${readonly ? '' : `
          <button class="btn btn-secondary btn-sm" onclick="_attachOpenUploadMenu('${safeType}','${safeId}')" title="Add files: drag &amp; drop or browse. Pro syncs them to the cloud; Free keeps them in this browser. 200 MB per file, 50 MB per record.">${typeof ICON !== 'undefined' && ICON.upload ? ICON.upload : ''} ${flMsg('ui.att.upload', null, "Upload")}</button>
          <button class="btn btn-secondary btn-sm" onclick="_attachOpenLinkModal('${safeType}','${safeId}')" title="Attach a link to a file hosted on OneDrive / Dropbox / Google Drive / etc. Lets you keep editing in Office normally — the link stays current.">${_ATTACH_LINK_ICON} Link</button>
        `}
        </div>
      </div>
      <div id="${listId}"${readonly ? ' data-readonly="1"' : ''} style="padding:6px 14px 12px">
        <div style="color:var(--text-muted);font-size:12.5px;padding:8px 0">Loading…</div>
      </div>
    </div>
  `;
}

// Populate the list container for one (entityType, entityId).
// Async — fetches the records from IndexedDB then writes HTML.
// Also updates the per-entity usage chip in the card header.
async function attachRenderInto(elementId, entityType, entityId) {
  const el = document.getElementById(elementId);
  if (!el) return;
  let rows;
  try {
    rows = await attachListFor(entityType, entityId);
  } catch (err) {
    el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.html.template.4524627442", { defaultValue: "<div style=\"color:var(--danger);font-size:12.5px;padding:8px 0\">Failed to load attachments: {{p0}}</div>", p0: esc(err.message || String(err)) }) : (`<div style="color:var(--danger);font-size:12.5px;padding:8px 0">Failed to load attachments: ${esc(err.message || String(err))}</div>`));
    return;
  }
  // Update the usage chip in the header
  const tabN = document.getElementById(`attach-tab-n-${entityId}`);   // the Documents tab's count (sample page)
  if (tabN && typeof flTabCount === 'function') tabN.textContent = flTabCount(rows.length || null);
  const usageEl = document.getElementById(`attach-usage-${entityId}`);
  if (usageEl) {
    const bytes = rows.reduce((s, r) => s + (r.size || 0), 0);
    const cnt   = rows.length;
    if (cnt === 0) usageEl.textContent = '';
    else usageEl.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.text.assigned.f7ae48db9b", { defaultValue: "{{p0}} item{{p1}} · {{p2}} of {{p3}}", p0: cnt, p1: cnt===1?'':'s', p2: attachFormatBytes(bytes), p3: attachFormatBytes(ATTACH_PER_ENTITY_MAX) }) : (`${cnt} item${cnt===1?'':'s'} · ${attachFormatBytes(bytes)} of ${attachFormatBytes(ATTACH_PER_ENTITY_MAX)}`));
  }
  const coverNotice = _orphanedCoverNoticeHtml(entityType, entityId, rows);
  // Read-only sections (the ingredient Documents tab outside Edit) hide Upload /
  // Link, so the empty text must not point at them, and rows keep only open /
  // download: removing was still one click away while adding was not (34b).
  const readonly = el.dataset && el.dataset.readonly === '1';
  if (!rows.length) {
    el.innerHTML = coverNotice + `<div style="color:var(--text-muted);font-size:12.5px;padding:8px 0;font-style:italic">${readonly
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.html.template.f7070dee8b", { defaultValue: "No attachments yet." }) : ('No attachments yet.'))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.html.template.ac850beba5", { defaultValue: "No attachments yet. Use Upload to drag &amp; drop or browse files, or Link for a cloud file." }) : ('No attachments yet. Use Upload to drag &amp; drop or browse files, or Link for a cloud file.'))}</div>`;
    return;
  }
  el.innerHTML = coverNotice + rows.map(r => _attachRowHtml(r, readonly)).join('');
  // Inject real <img> thumbnails for image rows now that the list is in the DOM.
  // Baked in here (rather than left to each caller) so EVERY re-render shows
  // thumbnails immediately — uploads, deletes, link adds, and cover toggles all
  // go through this path. Previously these callers skipped the inject step, so
  // thumbnails only appeared after navigating away and back, and toggling a
  // cover made the thumbnail vanish until the next full re-render.
  if (typeof _attachInjectThumbs === 'function') await _attachInjectThumbs(elementId);
}

// One row in the list. Image attachments get a small inline
// thumbnail (lazily fetched, see _attachInjectThumb); everything
// else gets a typed icon glyph.
//
// Button choice depends on kind:
//   - Upload + preview-able MIME → "👁 Preview" opens inline lightbox
//     (attachPreview). Thumbnails are also clickable as a shortcut.
//   - Upload + non-previewable    → no Preview button; just download.
//   - Link                        → "Open" launches external URL in
//     a new tab (cross-origin iframe preview is almost always blocked
//     by the host's frame-ancestors policy, so we don't try).
function _attachRowHtml(r, readonly) {
  const icon = attachIconFor(r);
  const isImage = r.kind === 'upload' && (r.mime || '').startsWith('image/');
  // The app's viewer opens any type, or tries to (Dan, 14 Dec: sound and video were refused); without it, the list.
  const canPreview = r.kind === 'upload' && (typeof window.flViewFile === 'function' || (r.mime && ATTACH_VIEWABLE_MIMES.has(r.mime)));
  const sizeStr = r.kind === 'upload' ? attachFormatBytes(r.size) : 'external link';
  const subRow = r.kind === 'link'
    ? `<div style="font-size:11px;color:var(--text-muted);font-family:monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:340px" title="${esc(r.url)}">${esc(r.url)}</div>`
    : `<div style="font-size:11px;color:var(--text-muted)" title="${esc(r.mime || '')}">${esc(_attachKindLabel(r.mime, r.name))} · ${sizeStr}</div>`;
  const added = (typeof flFileAddedHtml === 'function') ? flFileAddedHtml(r.addedBy, r.createdAt, r.addedByName) : '';
  // For previewable uploads, clicking the thumbnail/icon opens the
  // lightbox. Otherwise it's just decorative.
  const thumbCommonStyle = 'display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:4px;background:var(--dk-raised, #f1f5f9);overflow:hidden;font-size:18px';
  const thumbClickAttrs  = canPreview ? `style="${thumbCommonStyle};cursor:pointer" onclick="attachPreview('${r.id}')" title="Click to preview"` : `style="${thumbCommonStyle}"`;
  const thumb = isImage
    ? `<span class="attach-thumb" data-attach-id="${r.id}" ${thumbClickAttrs}>${icon}</span>`
    : `<span ${thumbClickAttrs}>${icon}</span>`;
  return `<div style="display:flex;align-items:center;gap:10px;padding:6px 4px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)" data-attach-id="${r.id}">
    ${thumb}
    <div style="flex:1;min-width:0">
      <div style="font-weight:500;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.name)}">${esc(r.name)}</div>
      ${subRow}
      ${added}
    </div>
    <div style="display:flex;gap:4px;align-items:center;flex-shrink:0">
      ${readonly ? '' : _attachCoverBtnHtml(r, isImage)}
      ${r.kind === 'link' ? `<button class="btn btn-secondary btn-sm" onclick="attachOpenInTab('${r.id}')" title="Open the linked file in a new tab"><span class="fl-ar fl-ar-ne" aria-hidden="true"></span> Open</button>` : ''}
      ${r.kind === 'upload' ? `<button class="btn btn-secondary btn-sm" onclick="attachDownload('${r.id}')" title="Download to your computer"><span class="fl-ar fl-ar-s" aria-hidden="true"></span></button>` : ''}
      ${readonly ? '' : `<button class="btn btn-danger btn-sm" onclick="_attachConfirmDelete('${r.id}','${escJsAttr(r.entityType)}','${escJsAttr(r.entityId)}','${escJsAttr(r.name||'')}')" title="Remove this attachment"><span class="fl-cross" aria-hidden="true"></span></button>`}
    </div>
  </div>`;
}

// Entities that support a card cover photo, mapped to their db collection.
// Adding an entry here enables the ★ Cover button on its image attachments
// + the coverThumb/coverAttId fields on its records (rendered by that
// entity's card view).
const _COVER_ENTITIES = { sample: 'samples', equipment: 'equipment', parameter: 'parameters', ingredient: 'ingredients', batch: 'batches', supplier: 'suppliers', client: 'clients' };
function _coverRecord(entityType, entityId) {
  const coll = _COVER_ENTITIES[entityType];
  if (!coll) return null;
  return (db[coll] || []).find(x => x.id === entityId) || null;
}

// "Set as cover" button — for image attachments on any cover-enabled entity
// (samples, equipment, test methods). Shows a filled ★ Cover (active) when
// this attachment is the record's current cover, an outline ☆ Cover
// otherwise. Clicking toggles via attachToggleCover.
function _attachCoverBtnHtml(r, isImage) {
  if (!_COVER_ENTITIES[r.entityType] || !isImage) return '';
  const rec = _coverRecord(r.entityType, r.entityId);
  const isCover = !!(rec && String(rec.coverAttId) === String(r.id));
  // Suppliers and clients call it a logo (it marks them on cards, the page header
  // and their links); everything else a cover photo.
  const word = (r.entityType === 'supplier' || r.entityType === 'client') ? 'Logo' : 'Cover';
  const tip = isCover
    ? (word === 'Logo' ? `Current ${r.entityType} logo — click to unset` : 'Current card cover photo — click to unset')
    : (word === 'Logo' ? `Use this image as the ${r.entityType} logo (cards, page header, ${r.entityType} links)` : 'Use this photo as the cover thumbnail on the card');
  return `<button class="btn btn-secondary btn-sm${isCover ? ' btn-active' : ''}" onclick="attachToggleCover('${r.id}','${escJsAttr(r.entityType)}','${escJsAttr(r.entityId)}')" title="${tip}">${isCover ? '★ ' + word : '☆ ' + word}</button>`;
}

// Shared ingest path for both the file picker and drag-and-drop. Validates +
// persists each file to IDB, then refreshes the list once. Tolerates multiple
// files; reports per-file failures via toast without aborting the rest.
async function _attachIngestFiles(fileList, entityType, entityId) {
  const files = [...(fileList || [])];
  if (!files.length) return;
  let added = 0;
  for (const file of files) {
    const check = attachValidateFile(file);
    if (!check.ok) { toast(`${file.name}: ${check.reason}`); continue; }
    try {
      const newId = await attachAdd(entityType, entityId, 'upload', {
        name: file.name,
        mime: file.type || 'application/octet-stream',
        size: file.size,
        blob: file,
      });
      added++;
      if (_COVER_AUTO_ADOPT.has(entityType) && (file.type || '').startsWith('image/')) {
        const rec = _coverRecord(entityType, entityId);
        if (rec && !rec.coverThumb) {
          try { await attachToggleCover(newId, entityType, entityId); toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.message.toast.17bb48e687", { defaultValue: "✓ Set as the logo — use ★ Logo on the file to change it." }) : ('✓ Set as the logo — use ★ Logo on the file to change it.'))); } catch (_) {}
        }
      }
    } catch (err) {
      toast(`${file.name}: ${err.message || String(err)}`);
    }
  }
  if (added) attachRenderInto(`attach-list-${entityId}`, entityType, entityId);
  if (added > 1) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.message.toast.54cb38fe8b", { defaultValue: "✓ Added {{p0}} files.", p0: added }) : (`✓ Added ${added} files.`)));
}

// File input onchange. Resets the input value so picking the same file twice
// re-fires onchange. Runs inside the Upload menu, so it closes the menu once
// the files are ingested.
async function _attachOnFilePick(event, entityType, entityId) {
  // Materialize the picked files into a real array BEFORE resetting value.
  // event.target.files is a LIVE FileList — setting value='' (to allow
  // re-picking the same file) empties it, so reading it afterwards would
  // yield nothing and the upload would silently no-op.
  const files = [...(event.target?.files || [])];
  if (event.target) event.target.value = '';   // allow re-pick
  await _attachIngestFiles(files, entityType, entityId);
  if (typeof closeModal === 'function' && document.getElementById('modal-backdrop')) closeModal();
}

// "Upload" opens this small menu: a green-+ drag-and-drop zone, a manual
// "Upload files" button, and a Cancel. Centralizes the add-files affordance
// so the drop target is discoverable instead of hidden on the whole card.
function _attachOpenUploadMenu(entityType, entityId) {
  // Fallback when the modal helper isn't loaded: a transient native picker.
  if (typeof showModal !== 'function') {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.multiple = true;
    inp.onchange = e => _attachIngestFiles(e.target.files, entityType, entityId);
    inp.click();
    return;
  }
  const safeType = esc(entityType), safeId = esc(entityId);
  const dropId = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.ui.var.d71f179513", { defaultValue: "attach-menu-drop-{{p0}}", p0: safeId }) : (`attach-menu-drop-${safeId}`));
  const inputId = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.ui.var.082d2235ed", { defaultValue: "attach-menu-file-{{p0}}", p0: safeId }) : (`attach-menu-file-${safeId}`));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.dialog.modal.f0797029b2", { defaultValue: "Add attachment" }) : ('Add attachment')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.dialog.modal.c8cb50245f", { defaultValue: "<input type=\"file\" id=\"{{p0}}\" multiple style=\"display:none\" onchange=\"_attachOnFilePick(event,'{{p1}}','{{p2}}')\" /> <div id=\"{{p3}}\" class=\"attach-menu-drop\" role=\"button\" tabindex=\"0\" aria-label=\"Add files: drop them here, or press Enter to browse\" onkeydown=\"if(event.key==='Enter'||event.key===' '){event.preventDefault();document.getElementById('{{p4}}').click()}\" ondragover=\"_attachMenuDragOver(event,'{{p5}}')\" ondragleave=\"_attachMenuDragLeave(event,'{{p6}}')\" ondrop=\"_attachMenuDrop(event,'{{p7}}','{{p8}}')\" onclick=\"document.getElementById('{{p9}}').click()\"> <div class=\"attach-menu-plus\" aria-hidden=\"true\">+</div> <div class=\"attach-menu-drop-text\">Drag &amp; drop files here, or click to browse</div> <div class=\"attach-menu-drop-sub\">PDF · images · Office docs · up to 200 MB each</div> </div> <!-- One target (Jun, 10 Dec): the box opens the file picker on click or Enter; the separate \"Upload files manually\" button did the same. -->", p0: inputId, p1: safeType, p2: safeId, p3: dropId, p4: inputId, p5: safeId, p6: safeId, p7: safeType, p8: safeId, p9: inputId }) : (`
    <input type="file" id="${inputId}" multiple style="display:none" onchange="_attachOnFilePick(event,'${safeType}','${safeId}')" />
    <div id="${dropId}" class="attach-menu-drop" role="button" tabindex="0" aria-label="Add files: drop them here, or press Enter to browse"
         onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();document.getElementById('${inputId}').click()}"
         ondragover="_attachMenuDragOver(event,'${safeId}')" ondragleave="_attachMenuDragLeave(event,'${safeId}')" ondrop="_attachMenuDrop(event,'${safeType}','${safeId}')"
         onclick="document.getElementById('${inputId}').click()">
      <div class="attach-menu-plus" aria-hidden="true">+</div>
      <div class="attach-menu-drop-text">Drag &amp; drop files here, or click to browse</div>
      <div class="attach-menu-drop-sub">PDF · images · Office docs · up to 200 MB each</div>
    </div>
    <!-- One target (Jun, 10 Dec): the box opens the file picker on click or Enter; the separate "Upload files manually" button did the same. -->
  `)), null);
  // No "Save" — files commit on drop / pick; the ✕ closes. Removed now, not in
  // a frame (a background tab never runs one), and only from this dialog.
  document.querySelector('#modal-backdrop .modal-footer .btn-primary')?.remove();
}

// Drag-and-drop handlers for the green-+ zone inside the Upload menu.
function _attachMenuDragOver(ev, entityId) {
  if (!ev.dataTransfer || ![...ev.dataTransfer.types].includes('Files')) return;
  ev.preventDefault();
  document.getElementById(`attach-menu-drop-${entityId}`)?.classList.add('attach-menu-drop-active');
}
function _attachMenuDragLeave(ev, entityId) {
  const z = document.getElementById(`attach-menu-drop-${entityId}`);
  if (z && (!ev.relatedTarget || !z.contains(ev.relatedTarget))) z.classList.remove('attach-menu-drop-active');
}
function _attachMenuDrop(ev, entityType, entityId) {
  const files = ev.dataTransfer?.files;
  if (!files || !files.length) return;
  ev.preventDefault();
  _attachIngestFiles(files, entityType, entityId);
  if (typeof closeModal === 'function') closeModal();
}

// Lightweight modal for the "Link" path. Uses the existing
// openModal infrastructure (modals.js). Two fields: a friendly
// label and the URL. Validation happens before persist.
function _attachOpenLinkModal(entityType, entityId) {
  // Modal helper in modals.js is called showModal (not openModal —
  // the original implementation predates the "open*" naming
  // convention used elsewhere). Guard on the actual function name.
  if (typeof showModal !== 'function') {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.message.toast.8a0ac035b8", { defaultValue: "Modal helper not loaded. Reload the page and try again." }) : ('Modal helper not loaded. Reload the page and try again.')));
    return;
  }
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.dialog.modal.22fefe400c", { defaultValue: "Attach link" }) : ('Attach link')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.dialog.modal.3bba023e0e", { defaultValue: "<div class=\"form-group\"> <label>Label</label> <input type=\"text\" id=\"attach-link-name\" placeholder=\"e.g. OneDrive, SDS for Acrylic Resin.\" autocomplete=\"off\" /> </div> <div class=\"form-group\"> <label>URL</label> <input type=\"url\" id=\"attach-link-url\" placeholder=\"https://onedrive.live.com/…\" autocomplete=\"off\" /> <div style=\"font-size:11px;color:var(--text-muted);margin-top:4px\">Paste a share link from OneDrive, Dropbox, Google Drive, SharePoint, or any https URL. The file isn't copied — TTLab just stores the link.</div> </div>" }) : (`
    <div class="form-group">
      <label>Label</label>
      <input type="text" id="attach-link-name" placeholder="e.g. OneDrive, SDS for Acrylic Resin." autocomplete="off" />
    </div>
    <div class="form-group">
      <label>URL</label>
      <input type="url" id="attach-link-url" placeholder="https://onedrive.live.com/…" autocomplete="off" />
      <div style="font-size:11px;color:var(--text-muted);margin-top:4px">Paste a share link from OneDrive, Dropbox, Google Drive, SharePoint, or any https URL. The file isn't copied — TTLab just stores the link.</div>
    </div>
  `)), async () => {
    const name = (document.getElementById('attach-link-name')?.value || '').trim();
    const url  = (document.getElementById('attach-link-url')?.value || '').trim();
    if (!url) { flRefuse('URL is required.', 'attach-link-url'); return false; }
    const check = attachValidateUrl(url);
    if (!check.ok) { flRefuse(check.reason, 'attach-link-url'); return false; }
    try {
      await attachAdd(entityType, entityId, 'link', { name: name || url, url });
    } catch (err) {
      toast(err.message || String(err));
      return false;
    }
    attachRenderInto(`attach-list-${entityId}`, entityType, entityId);
  });
}

// Per-row delete with confirm. Refreshes the list after.
async function _attachConfirmDelete(id, entityType, entityId, name, _confirmed) {
  if (!_confirmed) { confirmDataAction({ title: `Delete "${esc(name)}"?`, message: 'You can recover this in Trash.', confirmLabel: 'Delete', danger: true, onConfirm: () => _attachConfirmDelete(id, entityType, entityId, name, true) }); return; }
  try {
    await attachDelete(id);
  } catch (err) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.message.toast.b8e1ae2c47", { defaultValue: "Failed to delete: {{p0}}", p0: err.message || String(err) }) : (`Failed to delete: ${err.message || String(err)}`)));
    return;
  }
  // If this was a sample's cover photo, clear the stored thumbnail.
  _coverClearIfDeleted(entityType, entityId, id);
  attachRenderInto(`attach-list-${entityId}`, entityType, entityId);
}

// ============================================================
// COVER PHOTO — Sample cards (Option A)
// ------------------------------------------------------------
// A sample can designate ONE of its image attachments as a
// "cover." We downscale that image to a small JPEG data URL
// (via _popoverMakeThumbDataUrl in utils.js) and store it
// directly on the sample record (s.coverThumb + s.coverAttId).
// This lets the Samples card grid render the thumbnail
// SYNCHRONOUSLY — no per-card IndexedDB lookup, no layout shift,
// no jank with 50+ cards. The trade-off (a few KB of data URL
// per cover in localStorage) is tiny because the thumbnail is
// capped at 320×180 / quality 0.78.
//
// Only wired for samples today; the same mechanism would extend
// to any entity that wants a card cover later.

const COVER_MAX_W = 320;
const COVER_MAX_H = 180;

// Cover fields (coverThumb/coverAttId) live ON the synced parent record, so a
// local saveDB() alone never reaches other workspace members — the cover only
// propagated when the parent was next edited through a normal CRUD path. Enqueue
// a parent update so the cover syncs cross-device immediately. No-ops in
// Free/local/viewer modes (onMutation gates those), so it's safe to call always.
function _coverSyncParent(entityType, rec) {
  // Bump updatedAt: merge is last-write-wins on it, so without the bump a
  // device holding a newer edit of the record kept its version and the cover
  // change was lost (38i).
  if (rec) rec.updatedAt = (typeof now === 'function') ? now() : new Date().toISOString();
  if (rec && typeof _proHook === 'function') _proHook(entityType, 'update', rec);
  // Let the open page repaint anything that shows the cover outside the
  // attachment list (the supplier header logo, for one) without a reload.
  try { document.dispatchEvent(new CustomEvent('fl-cover-changed', { detail: { entityType, entityId: rec && rec.id } })); } catch (_) {}
}
// Entities whose FIRST image upload becomes the cover automatically when the
// record has none yet — a supplier's image is almost always its logo. The
// ★ Logo button still unsets / swaps it.
const _COVER_AUTO_ADOPT = new Set(['supplier', 'client']);

// Toggle the cover designation for (entityType, entityId, attachmentId).
// If this attachment is already the cover → clear it. Otherwise → fetch the
// blob, downscale, store coverThumb + coverAttId on the record. Works for any
// cover-enabled entity (samples, equipment, test methods).
async function attachToggleCover(attachmentId, entityType, entityId) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const rec0 = _coverRecord(entityType, entityId);
  if (!rec0) return;
  if (String(rec0.coverAttId) === String(attachmentId)) {
    // Unset
    delete rec0.coverThumb; delete rec0.coverAttId;
    if (typeof saveDB === 'function') saveDB();
    _coverSyncParent(entityType, rec0);
    attachRenderInto(`attach-list-${entityId}`, entityType, entityId);
    return;
  }
  let rec;
  try { rec = await attachGet(attachmentId); } catch { return; }
  if (!rec || !rec.blob || !(rec.mime || '').startsWith('image/')) return;
  if (typeof _popoverMakeThumbDataUrl !== 'function') {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.message.toast.db879b2db7", { defaultValue: "Thumbnail helper not available — reload and try again." }) : ('Thumbnail helper not available — reload and try again.')));
    return;
  }
  _popoverMakeThumbDataUrl(rec.blob, COVER_MAX_W, COVER_MAX_H, (dataUrl) => {
    if (!dataUrl) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.message.toast.42306f0932", { defaultValue: "Could not generate a cover thumbnail from this image." }) : ('Could not generate a cover thumbnail from this image.'))); return; }
    // The live record: fetching the image (maybe from the cloud) awaited (38i).
    const live = _coverRecord(entityType, entityId);
    if (!live) return;
    live.coverThumb = dataUrl;
    live.coverAttId = attachmentId;
    if (typeof saveDB === 'function') saveDB();
    _coverSyncParent(entityType, live);
    attachRenderInto(`attach-list-${entityId}`, entityType, entityId);
  });
}


// If a deleted attachment was a record's cover, clear the cover so the card
// doesn't keep showing a thumbnail with no source.
// Source attachment deleted. KEEP the cover thumbnail — it's a self-contained
// downscaled copy stored on the record and renders without the source — so
// deleting the original upload (e.g. to free space) no longer erases the card
// cover. Just drop the now-dangling link; the cover becomes "orphaned" and the
// attachment panel offers a "Remove cover" affordance (see attachRemoveCover).
function _coverClearIfDeleted(entityType, entityId, attachmentId) {
  const rec = _coverRecord(entityType, entityId);
  if (rec && String(rec.coverAttId) === String(attachmentId)) {
    delete rec.coverAttId;   // keep rec.coverThumb
    if (typeof saveDB === 'function') saveDB();
    _coverSyncParent(entityType, rec);
  }
}

// Explicitly remove a card cover photo (incl. an orphaned one whose source
// attachment was deleted). Clears both the thumbnail and any link.
function attachRemoveCover(entityType, entityId) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const rec = _coverRecord(entityType, entityId);
  if (!rec) return;
  delete rec.coverThumb; delete rec.coverAttId;
  if (typeof saveDB === 'function') saveDB();
  _coverSyncParent(entityType, rec);
  attachRenderInto(`attach-list-${entityId}`, entityType, entityId);
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.attachments.message.toast.c6cd99d8ec", { defaultValue: "Cover photo removed." }) : ('Cover photo removed.')));
}

// Notice row for an ORPHANED cover (a coverThumb with no live source attachment
// in the list) — shows the kept cover + a Remove button. Empty string when the
// cover is backed by a current attachment (handled by its per-row ☆ Cover toggle)
// or when there's no cover.
function _orphanedCoverNoticeHtml(entityType, entityId, rows) {
  const rec = _coverRecord(entityType, entityId);
  if (!rec || !rec.coverThumb) return '';
  const live = rec.coverAttId != null && (rows || []).some(r => String(r.id) === String(rec.coverAttId));
  if (live) return '';
  return `<div style="display:flex;align-items:center;gap:10px;padding:6px 4px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
    <span style="display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:4px;background:var(--dk-raised, #f1f5f9);overflow:hidden">
      <img src="${esc(rec.coverThumb)}" alt="" style="width:100%;height:100%;object-fit:cover">
    </span>
    <div style="flex:1;min-width:0">
      <div style="font-weight:500;font-size:13px">Card cover photo</div>
      <div style="font-size:11px;color:var(--text-muted)">Kept after the source image was removed</div>
    </div>
    <button class="btn btn-secondary btn-sm" onclick="attachRemoveCover('${escJsAttr(entityType)}','${escJsAttr(entityId)}')" title="Remove the card cover photo">Remove cover</button>
  </div>`;
}

// Shared cover-thumbnail renderers — one source of truth for the two cover
// images every cover-enabled view paints (samples, batches, equipment,
// parameters). Each returns '' when the record has no cover.
//   coverThumbMini   — small float-left thumb on a card in the grid.
//   coverThumbDetail — 72×72 cover on the record's detail header; clickable to
//                      open the full source image when its attachment is live.
function coverThumbMini(rec) {
  if (!rec || !rec.coverThumb) return '';
  return `<img class="sample-card-cover-mini" src="${esc(rec.coverThumb)}" alt="" style="float:left;margin:2px 10px 4px 0" />`;
}
function coverThumbDetail(rec) {
  if (!rec || !rec.coverThumb) return '';
  const open = rec.coverAttId
    ? `onclick="attachPreview('${rec.coverAttId}')" title="Click to view full image" style="cursor:zoom-in;`
    : 'style="';
  return `<img src="${esc(rec.coverThumb)}" alt="" ${open}width:72px;height:72px;border-radius:8px;object-fit:cover;border:1px solid var(--border);flex-shrink:0" />`;
}

// Image thumbnail injector — replaces the icon placeholder with a
// real <img> rendered from the blob. Called separately after the
// list renders so the synchronous innerHTML write stays fast and
// the thumbnail fetch can happen in the background.
async function _attachInjectThumbs(containerId) {
  const root = document.getElementById(containerId);
  if (!root) return;
  const slots = root.querySelectorAll('.attach-thumb[data-attach-id]');
  for (const slot of slots) {
    const id = slot.dataset.attachId;
    if (!id) continue;
    try {
      const rec = await attachGet(id);
      if (!rec || !rec.blob || !(rec.mime || '').startsWith('image/')) continue;
      const url = URL.createObjectURL(flInertBlob(rec.blob));
      slot.innerHTML = `<img src="${url}" style="width:100%;height:100%;object-fit:cover" alt="" />`;
      // Revoke after the image has had time to load + paint.
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {}
  }
}
