var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// DOC BLOBS — IndexedDB + Supabase Storage for SDS / PDS / CoA / Other.
// ------------------------------------------------------------
// Document files used to live as base64 `dataUrl` inside ing.documents[],
// which sits in the localStorage `db` JSON (~5MB cap) AND — for Pro — gets
// serialized into the synced Postgres row. One PDF could blow the quota
// and bloat every sync. This module moves the bytes out:
//
//   • Local (Free AND Pro): the Blob lives in its own IndexedDB database
//     (`formlab_doc_blobs`), NOT in the db JSON. The record keeps only a
//     small `blobRef = { idbKey, storagePath, sha256 }`.
//   • Cloud (Pro, signed-in, online): the Blob is also uploaded to the
//     private Supabase Storage bucket `formlab-docs`, namespaced by
//     workspace so the same membership RLS as the entity tables applies
//     (see supabase/migrations/0007_doc_storage.sql). Other members fetch
//     it on demand via the authenticated download path.
//
// `idbKey` is device-local and meaningless on another member's device — a
// pulled record carries `storagePath` + `sha256`; the resolver re-fetches
// from Storage and re-caches locally, verifying bytes against `sha256`.
//
// Pure helpers (path builder, ext, tier decision, shape checks) are kept
// free of IDB/crypto/network so they unit-test in the Node vm harness
// (test/doc-blobs.test.js). Anything async (IDB/Storage/SubtleCrypto) is
// in clearly-marked wrappers that the harness never calls.
// Mirrors the IndexedDB discipline in js/attachments.js.
// ============================================================

const DOCBLOB_DB_NAME    = 'formlab_doc_blobs';
const DOCBLOB_DB_VERSION = 1;
const DOCBLOB_STORE      = 'blobs';
const DOCBLOB_BUCKET     = 'formlab-docs';

// ---- Pure helpers (unit-testable) ----------------------------------

// File extension for a stored doc, from MIME then filename, default pdf.
function docBlobExt(type, filename) {
  if (type === 'application/pdf') return 'pdf';
  const m = /\.([a-z0-9]{1,8})$/i.exec(String(filename || ''));
  return m ? m[1].toLowerCase() : 'pdf';
}

// Storage object path. MUST lead with the workspace UUID — the bucket's
// RLS gates on split_part(name,'/',1)::uuid (migration 0007).
//   <workspaceId>/<entityType>/<recordId>/<docId>.<ext>
function docBlobStoragePath(workspaceId, entityType, recordId, docId, ext) {
  return `${workspaceId}/${entityType}/${recordId}/${docId}.${ext || 'pdf'}`;
}

// A doc still carrying inline base64 that hasn't been moved to a blobRef.
function docNeedsBlobMigration(doc) {
  return !!(doc && doc.dataUrl && !doc.blobRef);
}

// Decide the storage tier from the (possibly stubbed) runtime context.
// cloud = we have a Pro module, a Supabase client, a workspace, and we're
// online; otherwise local-only (Free, signed-out, or offline).
function docTierResolve(pro, sb, currentUser, online) {
  const workspaceId = (currentUser && currentUser.workspaceId) || null;
  return { cloud: !!(pro && sb && workspaceId && online), workspaceId, sb };
}

// ---- Runtime context (reads window; not for the harness) -----------

function _docCtx() {
  const pro = (typeof window !== 'undefined') ? window.__pro : null;
  const sb  = (typeof window !== 'undefined') ? window.__supabase : null;
  let cur = null;
  try { cur = (pro && pro.getCurrentUser) ? pro.getCurrentUser() : null; } catch (_) {}
  const online = (typeof navigator !== 'undefined') ? navigator.onLine : true;
  const ctx = docTierResolve(pro, sb, cur, online);
  // `cloud` = may READ from Storage. `upload` = may also WRITE to it (upload,
  // backfill, remove): not in Local mode (a separate, no-sync store: its files
  // uploaded into the workspace bucket as orphans), not as a Viewer (the bucket
  // refuses them), not from a read-only tab (it can't save the path it stamps).
  let syncWs = null;
  try { syncWs = (pro && pro.syncWs) ? pro.syncWs() : null; } catch (_) {}
  const editorTab = (typeof flTabIsEditor !== 'function') || flTabIsEditor();
  ctx.upload = !!(ctx.cloud && syncWs && syncWs === ctx.workspaceId && !(cur && cur.role === 'viewer') && editorTab);
  return ctx;
}

// ---- IndexedDB (mirrors attachments.js open/req pattern) -----------

let _docBlobDbPromise = null;
function _docBlobDb() {
  if (_docBlobDbPromise) return _docBlobDbPromise;
  _docBlobDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DOCBLOB_DB_NAME, DOCBLOB_DB_VERSION);
    req.onupgradeneeded = (e) => {
      const idb = e.target.result;
      if (!idb.objectStoreNames.contains(DOCBLOB_STORE)) {
        const store = idb.createObjectStore(DOCBLOB_STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('bySha', 'sha256', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
  return _docBlobDbPromise;
}

function _docBlobReq(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror   = () => reject(request.error);
  });
}

// SHA-256 of an ArrayBuffer as lowercase hex (content identity / dedupe).
async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0')).join('');
}

// Put a blob in IDB, de-duplicated by sha256. Returns the row id (idbKey).
// The stored sha is ALWAYS computed from the bytes being stored — a caller's
// claimed sha is only used as a cross-check. Trusting the caller is what let a
// downloaded PDF be filed under a PNG's hash (2026-07-24): every later read then
// passed the `row.sha256 === ref.sha256` guard, because the row had been written
// with the claimed value. A row that cannot be self-inconsistent makes that whole
// failure mode unrepresentable, for every caller, present and future.
async function docBlobPut(sha256, mime, blob) {
  let trueSha = sha256;
  if (typeof sha256Hex === 'function' && blob) {
    try {
      trueSha = await sha256Hex(await blob.arrayBuffer());
      if (sha256 && trueSha !== sha256) {
        console.warn('[doc-blobs] refusing a claimed sha that does not match the bytes —',
          'claimed', sha256, 'actual', trueSha, '(' + blob.size + ' bytes); storing under the actual hash');
      }
    } catch (_) { trueSha = sha256; }   // hashing unavailable → fall back to the claim
  }
  sha256 = trueSha;
  // Dedup-check and insert inside ONE readwrite transaction. IndexedDB serializes
  // readwrite transactions over a store, so two concurrent puts of identical
  // content can't both miss the check and double-insert. Checking in a separate
  // readonly tx first (as before) left that TOCTOU window open — the bySha index
  // is non-unique, so the loser wrote a duplicate blob row: harmless but wasteful,
  // and it happens for real when a boot migration and a user upload race.
  const idb = await _docBlobDb();
  const tx = idb.transaction(DOCBLOB_STORE, 'readwrite');
  const store = tx.objectStore(DOCBLOB_STORE);
  const existing = await _docBlobReq(store.index('bySha').get(sha256));
  if (existing) return existing.id;
  return _docBlobReq(store.add({ sha256, mime, blob }));
}

async function docBlobGetByKey(idbKey) {
  if (idbKey == null) return null;
  const idb = await _docBlobDb();
  return _docBlobReq(idb.transaction(DOCBLOB_STORE, 'readonly').objectStore(DOCBLOB_STORE).get(idbKey));
}

async function docBlobGetBySha(sha256) {
  if (!sha256) return null;
  const idb = await _docBlobDb();
  const idx = idb.transaction(DOCBLOB_STORE, 'readonly').objectStore(DOCBLOB_STORE).index('bySha');
  return _docBlobReq(idx.get(sha256));
}

async function docBlobDeleteByKey(idbKey) {
  if (idbKey == null) return;
  const idb = await _docBlobDb();
  await _docBlobReq(idb.transaction(DOCBLOB_STORE, 'readwrite').objectStore(DOCBLOB_STORE).delete(idbKey));
}

// ---- Supabase Storage (Pro only) -----------------------------------

// onProgress(sentBytes, totalBytes): the bytes on their way (Dan, 13 Dec: a progress bar). supabase-js's upload reports
// none, so the same request (Storage's REST upload: POST /object/<bucket>/<path>, upsert, the signed-in token) goes as an
// XHR, which does. If that can't be made (no session, no XHR), supabase-js uploads as before.
// `ctl`: the request's abort lands on ctl.abort, for the upload card's Stop (14 Dec).
async function docBlobUpload(sb, storagePath, blob, mime, onProgress, ctl) {
  const viaXhr = await _docBlobUploadXhr(sb, storagePath, blob, mime, onProgress, ctl);
  if (viaXhr === true) return storagePath;
  const { error } = await sb.storage.from(DOCBLOB_BUCKET)
    .upload(storagePath, blob, { contentType: mime || 'application/pdf', upsert: true });
  if (error) throw error;
  if (onProgress) onProgress(blob.size, blob.size);
  return storagePath;
}
// true when it uploaded; null when it couldn't try (the caller uses supabase-js); throws on a refused upload.
async function _docBlobUploadXhr(sb, storagePath, blob, mime, onProgress, ctl) {
  if (typeof XMLHttpRequest === 'undefined' || !sb || !sb.storage || !sb.auth) return null;
  let token = null, base = null, apikey = null;
  try {
    const s = await sb.auth.getSession(); token = s && s.data && s.data.session && s.data.session.access_token;
    base = sb.storage.url; apikey = (sb.storage.headers && (sb.storage.headers.apikey || sb.storage.headers.apiKey)) || sb.supabaseKey;
  } catch (_) { return null; }
  if (!token || !base || !apikey) return null;
  const path = String(storagePath).split('/').map(encodeURIComponent).join('/');
  return new Promise(function (resolve, reject) {
    const x = new XMLHttpRequest();
    x.open('POST', base + '/object/' + DOCBLOB_BUCKET + '/' + path);
    x.setRequestHeader('Authorization', 'Bearer ' + token);
    x.setRequestHeader('apikey', apikey);
    x.setRequestHeader('x-upsert', 'true');
    x.setRequestHeader('Content-Type', mime || 'application/pdf');
    x.setRequestHeader('cache-control', 'max-age=3600');
    // A stall watchdog (Dan, 14 Dec: iPad uploads that never arrived). Safari can leave a request hanging with no load and
    // no error (the tab went to the background, the Wi-Fi changed), so the retries below never ran and the file stayed on the
    // device. No progress for 45 s: abort, which counts as a network failure and gets retried.
    let dog = 0, over = false;
    const quiet = function () { clearTimeout(dog); dog = setTimeout(function () { if (!over) x.abort(); }, 45000); };
    const end = function () { over = true; clearTimeout(dog); };
    if (x.upload) {
      x.upload.onprogress = function (e) { quiet(); if (onProgress && e.lengthComputable) onProgress(e.loaded, e.total); };
      // Every byte sent: the server still has to take a big file in, so wait longer for its answer.
      x.upload.onload = function () { clearTimeout(dog); dog = setTimeout(function () { if (!over) x.abort(); }, 120000); };
    }
    x.onload = function () {
      end();
      if (x.status >= 200 && x.status < 300) { if (onProgress) onProgress(blob.size, blob.size); resolve(true); return; }
      let msg = flMsg('ui.dblob.upload_refused', { p0: x.status }, "Upload refused ({{p0}})"); try { const j = JSON.parse(x.responseText); msg = j.message || j.error || msg; } catch (_) {}
      const err = new Error(msg); err.statusCode = String(x.status); reject(err);
    };
    x.onerror = function () { end(); reject(new Error(flMsg('ui.dblob.upload_failed_network', null, "Upload failed: network error"))); };
    x.onabort = function () { end(); reject(new Error(flMsg('ui.dblob.upload_failed_stalled', null, "Upload failed: stalled"))); };
    if (ctl) ctl.abort = function () { x.abort(); };
    quiet();
    x.send(blob);
  });
}

async function docBlobDownload(sb, storagePath) {
  const { data, error } = await sb.storage.from(DOCBLOB_BUCKET).download(storagePath);
  if (error) throw error;
  return data; // a Blob
}

// Server-side copy inside the bucket (no download). A destination that already
// exists holds the same bytes (the path is derived from the source's), so
// that counts as done.
async function docBlobRemoteCopy(sb, from, to) {
  const { error } = await sb.storage.from(DOCBLOB_BUCKET).copy(from, to);
  if (error && !/exist/i.test(String(error.message || error.error || ''))) throw error;
  return to;
}

async function docBlobRemoteRemove(sb, storagePath) {
  try { await sb.storage.from(DOCBLOB_BUCKET).remove([storagePath]); } catch (_) { /* best-effort */ }
}

// Background uploads still running. An Import waits for them before Pro
// publishes the whole store, so the rows go up WITH their storagePaths: a path
// landing mid-publish was dropped (the store is a frozen draft then), leaving a
// cloud row with no way to fetch its file (38j). Capped so a stalled upload
// can't hold the publish forever; a late one syncs normally afterwards.
const _flUploads = new Set();
function flUploadsSettled(maxMs) {
  let timer = null;
  const cap = new Promise(r => { timer = setTimeout(r, maxMs || 120000); });
  return Promise.race([Promise.allSettled(Array.from(_flUploads)), cap]).then(() => clearTimeout(timer));
}

// An upload that gave up left the file on this device only, and nobody was told: the record showed it, a teammate
// couldn't open it (found 2026-11-06). One message for a batch: an Import can lose several at once.
let _flUploadFails = [], _flUploadFailTimer = null;
function _flDocUploadTooBig(name) {
  if (typeof toast === 'function') toast(flMsg('ui.dblob.too_big', { p0: name || flMsg('ui.dblob.that_file', null, "That file") }, "{{p0}} is too big for cloud storage, so it stays on this device only."));
}
function _flDocUploadFailed(name) {
  _flUploadFails.push(String(name || flMsg('ui.dblob.a_file', null, "A file")));
  if (_flUploadFailTimer) return;
  _flUploadFailTimer = setTimeout(() => {
    const names = _flUploadFails; _flUploadFails = []; _flUploadFailTimer = null;
    if (typeof toast !== 'function') return;
    toast(names.length === 1
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-blobs.message.toast.9f6d33d3ec", { defaultValue: "{{p0}} is saved here but didn't upload, so teammates can't open it yet.", p0: names[0] }) : (`${names[0]} is saved here but didn't upload, so teammates can't open it yet.`))
      : flMsg('ui.dblob.failed_many', { p0: names.length, p1: names.slice(0, 3).join(', '), p2: names.length > 3 ? ' ' + flMsg('ui.audit.more_count', { n: names.length - 3 }, `+${names.length - 3} more`) : '' }, "{{p0}} files are saved here but didn't upload, so teammates can't open them yet: {{p1}}{{p2}}."));
  }, 1500);
}

// 0230: a file needs the same ability as its record. The ability my role lacks for this record type, or null (not Team, or a
// type the map doesn't know: the server decides). A refused role skips the upload, so it gets the role's own refusal from the
// save, not "didn't upload" 35 s later; a backfill asks too, or a refused file would be retried on every boot.
const _FL_FILE_ENTITY = { test: 'testResult', notebook: 'notebookEntry' };
// `capOverride`: the ability a narrower path asks instead (0266: a certificate from Log calibration asks
// equipment.calibrate, the server's rule for an instrument's file folder and for adding a file to it).
function flFileCapMissing(entityType, capOverride) {
  const g = typeof window !== 'undefined' ? window.FL_ROLE_GATE : null, list = typeof window !== 'undefined' ? window.flMyCaps : null;
  if (!g || !Array.isArray(list) || !g.ENTITY) return null;
  const cap = capOverride || g.ENTITY[_FL_FILE_ENTITY[entityType] || entityType];
  return cap ? g.missing(list, [cap]) : null;
}

// ---- Write: store a freshly-uploaded file --------------------------
// Reads the File once, hashes it, caches to IDB, and (if Pro) uploads to
// Storage. Returns the blobRef to stamp on the document record. On a
// cloud-upload failure the local copy is kept and storagePath stays null
// (a later boot / migration retries).
async function storeDocFile(file, ref) {
  // "Uploading…" while it's saved here and (on Pro) sent to the cloud (Dan, 13 Dec).
  const _upDone = typeof flUploadStart === 'function' ? flUploadStart(file && file.name, file && file.size) : function () {};
  let _upLater = false;
  try {
  const buf  = await file.arrayBuffer();
  const sha  = await sha256Hex(buf);
  const mime = file.type || 'application/pdf';
  // The copy on this device. Safari (iPad above all) can refuse a big file here (Dan, 14 Dec: a video upload failed with a
  // warning). With the cloud to hold it the upload goes on and this device fetches it when opened; without, it can't be kept.
  let idbKey = null;
  try { idbKey = await docBlobPut(sha, mime, file); }
  catch (e) {
    if (!_docCtx().upload) { const e2 = new Error(flMsg('ui.dblob.save_no_room', { p0: file.name || flMsg('ui.dblob.this_file', null, "This file") }, "{{p0}} couldn't be saved: this browser has no room to keep it.")); e2.cause = e; throw e2; }
    console.warn('[doc-blobs] could not keep a copy on this device; uploading only', e);
  }

  // Return as soon as the file is in IndexedDB so the row shows INSTANTLY —
  // never block the UI on the cloud round-trip (a slow/stalled Storage upload
  // would otherwise make the upload look like it did nothing). The upload runs
  // in the background; on success it stamps storagePath on the returned ref
  // (mutated in place — the caller has already stored this object on the
  // record) and calls ref.onStorage so the record re-syncs with the path.
  const blobRef = { idbKey, storagePath: null, sha256: sha };
  const ctx = _docCtx();
  if (ctx.upload && !(typeof flFileCapMissing === 'function' && flFileCapMissing(ref.entityType, ref.cap))) {
    const path = docBlobStoragePath(ctx.workspaceId, ref.entityType, ref.recordId, ref.docId, docBlobExt(mime, file.name));
    // Soft storage cap: if this file would push the workspace over its cloud quota,
    // keep the local copy (already in IDB) but DON'T push it — and tell the user it
    // won't sync until space is freed. Best-effort: unknown usage never blocks.
    const up = Promise.resolve(
      (typeof window !== 'undefined' && window.__pro && window.__pro.checkStorageQuota)
        ? window.__pro.checkStorageQuota(file.size) : null
    ).then(function (q) {
      if (q && q.ok === false) {
        console.warn('[doc-blobs] over storage quota — kept local only', q);
        try { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-blobs.message.toast.835fc3bc36", { defaultValue: "Workspace cloud storage is full ({{p0}} / {{p1}}) — saved on this device only. Empty Trash or remove large documents, then it’ll sync.", p0: q.usedLabel, p1: q.quotaLabel }) : ('Workspace cloud storage is full (' + q.usedLabel + ' / ' + q.quotaLabel + ') — saved on this device only. Empty Trash or remove large documents, then it’ll sync.'))); } catch (_) {}
        return;   // skip upload; storagePath stays null (a later add after freeing space syncs)
      }
      // Retries before giving up — a single dropped upload used to leave
      // storagePath null forever (masked on this device by the local IDB copy,
      // but unfetchable on other devices). The boot backfill is the ultimate
      // catch-all, but retrying here fixes the common cases fast. Spread over
      // ~35 s (2I, found by the leak canary, 19 Oct): in a workspace with a
      // restricted project the file wall (0156) refuses a file whose record isn't
      // on the server yet, and the file is made right after the record, before
      // its row has gone up. One retry at 1.5 s lost that race; the teammates
      // never got the file.
      var waits = [1500, 4000, 10000, 20000];
      // Stop on the upload card (14 Dec): ends the request and the retries; the file stays here and the boot backfill
      // sends it the next time TTLab opens.
      var ctl = { stopped: false, abort: null };
      _upDone.onStop = function () { ctl.stopped = true; if (ctl.abort) ctl.abort(); };
      var attempt = function (i) {
        if (ctl.stopped) { var s0 = new Error(flMsg('ui.dblob.stopped', null, "Upload stopped")); s0.stopped = true; return Promise.reject(s0); }
        return docBlobUpload(ctx.sb, path, file, mime, function (sent) { if (_upDone.progress) _upDone.progress(sent); }, ctl).catch(function (e) {
          if (ctl.stopped) { e.stopped = true; throw e; }
          // A refusal that won't change on a retry (too big, not allowed): stop now instead of sending the whole file
          // four more times behind a card stuck at 100% (Dan, 13 Dec: an 82 MB video).
          var msg = String((e && e.message) || '');
          // (A row-level-security refusal is NOT final: the record may just not be on the server yet, see below.)
          if (/maximum allowed size|payload too large|mime type/i.test(msg) || /^(413|415)$/.test(String(e && e.statusCode))) {
            e.final = true; throw e;
          }
          if (i >= waits.length) throw e;
          if (_upDone.state) _upDone.state(flMsg('ui.dblob.retrying', null, "Retrying…"));
          console.warn('[doc-blobs] cloud upload failed, retrying in ' + (waits[i] / 1000) + ' s', e);
          return new Promise(function (r) { setTimeout(r, waits[i]); }).then(function () { return attempt(i + 1); });
        });
      };
      return attempt(0)
        .then(function () { blobRef.storagePath = path; if (typeof ref.onStorage === 'function') ref.onStorage(path, sha); });
    }).catch(function (e) {
      if (e && e.stopped) return;   // the card already said so
      console.warn('[doc-blobs] cloud upload failed; kept local', e);
      if (idbKey == null) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-blobs.message.toast.0136a3eee3", { defaultValue: "{{p0}} didn't upload, and this browser had no room to keep it. Add it again.", p0: file.name || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-blobs.message.toast.fb564a0d9e", { defaultValue: "A file" }) : ('A file')) }) : (`${file.name || 'A file'} didn't upload, and this browser had no room to keep it. Add it again.`))); }
      else if (/maximum allowed size|payload too large/i.test(String((e && e.message) || '')) || String(e && e.statusCode) === '413') _flDocUploadTooBig(file.name);
      else _flDocUploadFailed(file.name);
    });
    _flUploads.add(up);
    up.then(function () { _flUploads.delete(up); });
    _upLater = true; up.then(_upDone, _upDone);
  }
  return blobRef;
  } finally { if (!_upLater) _upDone(); }
}

// ---- Read: resolve a blob: URL for a document ----------------------
// Order: legacy inline dataUrl → local IDB (sha-verified) → Storage
// download (Pro) then cache locally. Returns a blob:/data: URL or null.
//
// IMPORTANT: when a Storage download is cached to IDB we set
// doc.blobRef.idbKey IN MEMORY ONLY — we never saveDB() or fire a sync
// mutation here, so opening a teammate's SDS can't trigger sync churn.
async function resolveDocBlobUrl(doc) {
  if (!doc) return null;
  if (doc.dataUrl) return /^data:/i.test(doc.dataUrl) ? doc.dataUrl : null;   // legacy, pre-migration; only ever a data: URL (never javascript:)
  const ref = doc.blobRef;
  if (!ref) return null;

  // Local cache hit (verify identity to reject a stale/foreign idbKey).
  if (ref.idbKey != null) {
    const row = await docBlobGetByKey(ref.idbKey).catch(() => null);
    if (row && (!ref.sha256 || row.sha256 === ref.sha256)) return URL.createObjectURL(flInertBlob(row.blob));
  }
  // Maybe another local doc already cached the same bytes.
  if (ref.sha256) {
    const bySha = await docBlobGetBySha(ref.sha256).catch(() => null);
    if (bySha) { ref.idbKey = bySha.id; return URL.createObjectURL(flInertBlob(bySha.blob)); }
  }
  // Cloud fetch (Pro) → cache → blob URL.
  if (ref.storagePath) {
    const ctx = _docCtx();
    if (ctx.cloud) {
      try {
        const blob = await docBlobDownload(ctx.sb, ref.storagePath);
        // Verify before returning: if the object in Storage does not hash to what
        // the record claims, it is not this document. Returning it anyway is how a
        // wrong file gets opened under the right name. Same fix as _attachBlobFor.
        const sha = await sha256Hex(await blob.arrayBuffer()).catch(() => null);
        if (ref.sha256 && sha && sha !== ref.sha256) {
          console.warn('[doc-blobs] integrity check FAILED for', ref.storagePath,
            '— expected', ref.sha256, 'got', sha, '(' + blob.size + ' bytes) — not caching');
          if (typeof toast === 'function') {
            toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-blobs.message.toast.73f72df736", { defaultValue: "That document failed its integrity check — the stored copy does not match this record." }) : ('That document failed its integrity check — the stored copy does not match this record.')));
          }
          return null;
        }
        // in-memory ref update only; best-effort, as in _attachBlobFor (a refused local copy must not lose the file, 14 Dec)
        docBlobPut(sha || ref.sha256, blob.type || 'application/pdf', blob).then(function (k) { ref.idbKey = k; },
          function (e2) { console.warn('[doc-blobs] could not keep a copy on this device; showing it anyway', e2); });
        return URL.createObjectURL(flInertBlob(blob));
      } catch (e) { console.warn('[doc-blobs] cloud download failed', e); }
    }
  }
  return null; // unavailable on this device (Free cross-device, or offline)
}

// ---- Minimal on-the-fly PDF (for demo/placeholder documents) ----------------
// A hand-built single-page PDF (Helvetica text) so a doc with no real bytes —
// notably the showcase-demo samples — can still OPEN as an actual, clearly
// labelled PDF instead of erroring. ASCII-only so string length == byte length
// (the xref byte-offsets depend on that). Pure string builder so it's testable;
// _minimalPdfBlob wraps it in a Blob for the browser.
function _minimalPdfString(title, lines) {
  const esc = s => String(s == null ? '' : s).replace(/[^\x20-\x7E]/g, '?').replace(/([\\()])/g, '\\$1');
  let y = 740;
  let content = `BT /F1 16 Tf 60 ${y} Td (${esc(title)}) Tj ET\n`;
  y -= 30;
  (lines || []).forEach(ln => { content += `BT /F1 11 Tf 60 ${y} Td (${esc(ln)}) Tj ET\n`; y -= 18; });
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((body, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach(o => { pdf += `${String(o).padStart(10, '0')} 00000 n \n`; });
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}
function _minimalPdfBlob(title, lines) {
  return new Blob([_minimalPdfString(title, lines)], { type: 'application/pdf' });
}
// Build a sample PDF for a placeholder doc, surfacing its actual demo metadata.
function _sampleDocPdf(doc) {
  const d = doc || {};
  const names = { PDS: flMsg('ui.docs.type_pds', null, "Product Data Sheet"), COA: flMsg('ui.docs.type_coa', null, "Certificate of Analysis"), SDS: flMsg('ui.docs.type_sds', null, "Safety Data Sheet"), FRAG: flMsg('ui.dblob.doc_type_frag', null, "Fragrance Compliance Document"), DOC: flMsg('ui.col.document', null, "Document") };
  const label = names[d.docType] || d.docType || flMsg('ui.col.document', null, "Document");
  const lines = [
    flMsg('ui.dblob.sample_line', { p0: label.toLowerCase() }, "SAMPLE — TTLab demo {{p0}} (not a real document)."), '',
    flMsg('ui.dblob.file_line', { p0: d.filename || 'document.pdf' }, "File: {{p0}}"),
    flMsg('ui.dblob.type_line', { p0: label }, "Type: {{p0}}"),
  ];
  if (d.lotNumber)     lines.push(flMsg('ui.dblob.lot_line', { p0: d.lotNumber }, "Lot #: {{p0}}"));
  if (d.version)       lines.push(flMsg('ui.dblob.version_line', { p0: d.version }, "Version: {{p0}}"));
  if (d.effectiveDate) lines.push(flMsg('ui.dblob.effective_line', { p0: d.effectiveDate }, "Effective: {{p0}}"));
  if (d.expiryDate)    lines.push(flMsg('ui.dblob.expiry_line', { p0: d.expiryDate }, "Expiry: {{p0}}"));
  lines.push('', flMsg('ui.dblob.replace_sample', null, "Replace this with your own file using the Upload button on the ingredient."));
  return _minimalPdfBlob(flMsg('ui.dblob.sample_pdf_title', { p0: label }, "{{p0}} (sample)"), lines);
}

// Why a file won't open on this device, worded by cause so the user knows what
// to do. One message for every family (documents, record uploads, test report
// and notebook files). It said "open it on the device that uploaded it, or
// while online and signed in" even to an online, signed-in teammate whose
// uploader had never synced the file (38i).
function flFileUnavailableMsg(ref) {
  if (!ref) return flMsg('ui.dblob.no_storage_copy', null, "This file has no stored copy, so it can’t be opened.");
  if (!ref.storagePath) return flMsg('ui.dblob.not_uploaded_yet', null, "This file hasn’t reached the cloud yet. It opens on the device that uploaded it, and syncs from there next time that device is online.");
  if (!_docCtx().cloud) return flMsg('ui.dblob.in_cloud', null, "This file is in the cloud. Go online and sign in to your workspace to open it.");
  return flMsg('ui.dblob.cant_open', null, "This file couldn’t be opened: its cloud copy is missing or failed verification.");
}

// Open or download a document by resolving its blob URL. `download=true`
// forces a save-as; otherwise opens in a new tab (PDF viewer).
// ctx: { rec, type } the record the file belongs to, for the export check and its trail row; { checked: true } when the
// caller has already asked (a notebook or test report file), so one open is one decision and one row.
async function openDocBlob(doc, filename, download, ctx) {
  if (!(ctx && ctx.checked) && typeof flExportAllowed === 'function') {
    const kindLabel = doc && doc.docType && typeof DOC_TYPES !== 'undefined' && DOC_TYPES[doc.docType] ? DOC_TYPES[doc.docType].label : '';
    const o = typeof flFileExportOpts === 'function' ? flFileExportOpts(ctx && ctx.rec, (ctx && ctx.type) || 'ingredient', filename || (doc && doc.filename), kindLabel, download) : undefined;
    if (!flExportAllowed('file', flMsg('ui.dblob.export_what', null, "a document"), flViewExportOpts(o, !download))) return;   // what members can take out (0114); EX1 for its record; opening to view is looking
  }
  let url = await resolveDocBlobUrl(doc);
  if (!url) {
    // A doc with a real reference (blobRef/dataUrl) that won't resolve is a
    // genuine cross-device/offline miss — say so. A doc with NO reference is a
    // placeholder (the showcase-demo samples): generate an actual labelled
    // sample PDF on the fly so the user can still open/download something.
    // Only an ingredient document (it has a docType) can be a demo placeholder;
    // any other file without a reference is a real file that lost its copy, and
    // opening a generated "sample" PDF for it misled (38i).
    var hasFile = !!(doc && (doc.dataUrl || doc.blobRef));
    if (hasFile || !(doc && doc.docType)) {
      if (typeof toast === 'function') toast(flFileUnavailableMsg(doc && doc.blobRef));
      return;
    }
    try {
      url = URL.createObjectURL(_sampleDocPdf(doc));
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-blobs.message.toast.15531a2cd6", { defaultValue: "Opening a sample PDF — demo data, not a real document. Upload your own to replace it." }) : ('Opening a sample PDF — demo data, not a real document. Upload your own to replace it.')));
    } catch (e) {
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-blobs.message.toast.6484f9568d", { defaultValue: "This is a sample document from the demo (no file attached)." }) : ('This is a sample document from the demo (no file attached).')));
      return;
    }
  }
  // Open (not Download) shows the file in the app's full-screen viewer (Dan, 12 Dec: "every Open"), not a new tab.
  if (!download && typeof window !== 'undefined' && typeof window.flViewFile === 'function') {
    const u = url;
    window.flViewFile({ name: filename || (doc && (doc.filename || doc.fileName || doc.name)) || flMsg('ui.dblob.default_filename', null, "document"), mime: (doc && (doc.mime || doc.type || doc.fileType)) || '',
      getBlob: async () => (await fetch(u)).blob() });
    return;
  }
  const a = document.createElement('a');
  a.href = url;
  if (download) a.download = filename || flMsg('ui.dblob.default_filename', null, "document");
  else a.target = '_blank';
  document.body.appendChild(a); a.click(); a.remove();
  // Revoke object URLs after the browser has had a chance to use them
  // (data: URLs need no revoke). Mirrors attachments.js timing.
  if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Backfill a doc that's cached locally (idbKey) but never reached the
// cloud (storagePath null) — e.g. uploaded while Free/offline, now Pro.
// Returns the storagePath on success, else null. Used by the migration so
// a signed-in run pushes previously-local-only files to Storage.
async function backfillDocToStorage(entityType, recordId, doc) {
  const ctx = _docCtx();
  if (!ctx.upload || !doc || !doc.blobRef) return null;
  const row = await flLocalBlobFor(doc.blobRef);
  if (!row) return null;
  const path = docBlobStoragePath(ctx.workspaceId, entityType, recordId, doc.id, docBlobExt(doc.type, doc.filename));
  return (await flBackfillUpload(ctx, path, row.blob, row.mime || doc.type)) ? path : null;
}

// ---- Shared by every file family (docs, record uploads, test report and
// notebook files) --------------------------------------------------------

// Every file backfill, in order, one run at a time (a call during a run asks for
// one more pass). Boot runs it; Pro runs it again once signed in and synced,
// when the connection returns and after a workspace switch (38i). Each step
// no-ops without a cloud context, and the base64 offload runs on any tier.
let _flBackfillRun = null, _flBackfillAgain = false;
function flRunStorageBackfills() {
  if (_flBackfillRun) { _flBackfillAgain = true; return _flBackfillRun; }
  const steps = ['_migrateDocBlobs', 'backfillFileAttachmentsToStorage', 'backfillTestAttachmentsToStorage', 'backfillNotebookAttachmentsToStorage'];
  _flBackfillRun = (async () => {
    try {
      do {
        _flBackfillAgain = false;
        for (const name of steps) {
          const fn = (typeof window !== 'undefined') ? window[name] : null;
          if (typeof fn === 'function') { try { await fn(); } catch (e) { console.warn('[doc-blobs] backfill', name, e); } }
        }
      } while (_flBackfillAgain);
    } finally { _flBackfillRun = null; }
  })();
  return _flBackfillRun;
}

// This device's bytes for a blobRef, or null. By idbKey only when the row's
// sha256 matches, else by sha256. idbKey is an autoIncrement number that
// rides the synced row, so on ANOTHER device it names an unrelated file: the
// boot backfills used to upload whatever sat at that key, under the other
// device's path (build 38i). No sha, no match: the bytes can't be identified.
async function flLocalBlobFor(ref) {
  if (!ref || !ref.sha256) return null;
  if (ref.idbKey != null) {
    const row = await docBlobGetByKey(ref.idbKey).catch(() => null);
    if (row && row.blob && row.sha256 === ref.sha256) return row;
  }
  const bySha = await docBlobGetBySha(ref.sha256).catch(() => null);
  return (bySha && bySha.blob) ? bySha : null;
}

// Upload for a backfill: honours the workspace storage quota like a new upload
// does (a file the quota held back used to go up on the next boot anyway).
async function flBackfillUpload(ctx, path, blob, mime) {
  try {
    // 0230: the server would refuse it. An instrument's folder asks equipment.calibrate (0266), as the server does.
    const _seg = String(path).split('/')[1];
    if (typeof flFileCapMissing === 'function' && flFileCapMissing(_seg, _seg === 'equipment' ? 'equipment.calibrate' : undefined)) return false;
    const q = (typeof window !== 'undefined' && window.__pro && window.__pro.checkStorageQuota)
      ? await window.__pro.checkStorageQuota(blob && blob.size) : null;
    if (q && q.ok === false) return false;
    await docBlobUpload(ctx.sb, path, blob, mime);
    return true;
  } catch (e) { console.warn('[doc-blobs] storage backfill failed', path, e); return false; }
}

// A background upload landed: stamp its path on the LIVE file entry and return
// the live record (null when the record or file is gone, or holds other bytes).
// storeDocFile writes the path onto the blobRef it handed out, but a pull can
// replace the record in db meanwhile (the realtime echo of the upload's own
// first save does, ~1 s later), so that object is often no longer in db: the
// path never synced and teammates couldn't open the file (build 38i).
//   coll:  db collection ('ingredients', 'attachments', …)
//   key:   the file array on the record ('documents', 'fileAttachments',
//          'attachments'); null when the record IS the file (db.attachments).
// A file moved to its record's file Trash meanwhile is stamped there too.
function flLandStoragePath(coll, recordId, key, fileId, path, sha) {
  if (!path || typeof db === 'undefined' || !db || !Array.isArray(db[coll])) return null;
  const rec = db[coll].find(r => r && r.id === recordId);
  if (!rec) return null;
  const f = key
    ? [].concat(Array.isArray(rec[key]) ? rec[key] : [], Array.isArray(rec._trashedFiles) ? rec._trashedFiles : [])
        .find(x => x && String(x.id) === String(fileId))
    : rec;
  const br = f && f.blobRef;
  if (!br || (sha && br.sha256 && br.sha256 !== sha)) return null;
  br.storagePath = path;
  return rec;
}
// Records pasted or bundle-imported from ANOTHER workspace still point at that
// workspace's Storage objects: unreadable to this workspace's other members
// (the bucket's RLS gates on the path's workspace), and no backfill touched
// them since they had a path (38j). Give each such file its own object here:
// a server-side copy when this user can read the source, else an upload of
// this device's copy of the bytes. A file neither works for keeps its path.
//   list: [{ coll, id, entity }] — the created records; entity = the sync name.
async function flRehomeForeignFiles(list) {
  const ctx = _docCtx();
  if (!ctx.upload || !ctx.workspaceId || typeof db === 'undefined' || !db) return 0;
  const prefix = ctx.workspaceId + '/';
  const quotaOk = async (n) => {
    const q = (typeof window !== 'undefined' && window.__pro && window.__pro.checkStorageQuota)
      ? await window.__pro.checkStorageQuota(n || 0).catch(() => null) : null;
    return !(q && q.ok === false);
  };
  let moved = 0;
  for (const it of (list || [])) {
    const rec0 = (db[it.coll] || []).find(r => r && r.id === it.id);
    if (!rec0) continue;
    const jobs = [];
    ['documents', 'fileAttachments', '_trashedFiles'].forEach(key => (Array.isArray(rec0[key]) ? rec0[key] : []).forEach(f => {
      const br = f && f.blobRef;
      if (!br || !br.storagePath || br.storagePath.indexOf(prefix) === 0) return;
      jobs.push({ key: key === '_trashedFiles' ? 'fileAttachments' : key, fileId: f.id, size: f.size, mime: f.mime || f.type,
        from: br.storagePath, ref: { idbKey: br.idbKey, sha256: br.sha256 } });
    }));
    let changed = null;
    for (const j of jobs) {
      const to = prefix + j.from.slice(j.from.indexOf('/') + 1);
      let ok = false;
      try {
        if (!(await quotaOk(j.size))) continue;
        await docBlobRemoteCopy(ctx.sb, j.from, to); ok = true;
      } catch (_) {
        const row = await flLocalBlobFor(j.ref);
        if (row) ok = await flBackfillUpload(ctx, to, row.blob, row.mime || j.mime || 'application/octet-stream');
      }
      if (!ok) continue;
      const live = flLandStoragePath(it.coll, it.id, j.key, j.fileId, to, j.ref.sha256);
      if (live) { changed = live; moved++; }
    }
    if (changed && typeof _persistAndSync === 'function') _persistAndSync(it.entity, changed);
  }
  return moved;
}

// onStorage callback for storeDocFile: land the path, then persist the live record.
function flStorageLanded(coll, recordId, key, fileId, persist) {
  return function (path, sha) {
    const live = flLandStoragePath(coll, recordId, key, fileId, path, sha);
    if (live && typeof persist === 'function') persist(live);
  };
}

// Decode a base64 data: URL into a Blob (for migrating legacy docs).
function dataUrlToBlob(dataUrl) {
  const parts = String(dataUrl).split(',');
  const mime = (/data:([^;]+)/.exec(parts[0] || '') || [])[1] || 'application/octet-stream';
  const bin = atob(parts[1] || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

// Build an export-ready deep clone of the db with every blobRef re-inflated
// back to an inline base64 `dataUrl` (and blobRef removed) so the JSON
// backup stays self-contained — exactly the shape a pre-blobRef importer
// expects. Docs whose bytes can't be resolved on this device keep their
// blobRef (better a dangling ref than a silently empty doc). Never mutates
// the live db.
async function inflateDocsForExport(database) {
  const clone = JSON.parse(JSON.stringify(database));
  // A file that can't be read stays a blobRef, and the export names it (not part of the JSON).
  const missing = [];
  Object.defineProperty(clone, '__missingFiles', { value: missing, enumerable: false });
  const read = async (file, name) => {
    let b64 = '';
    try { b64 = await docBlobAsBase64(file); } catch (_) {}
    if (!b64) missing.push(name || flMsg('ui.nb.file_default', null, "file"));
    return b64;
  };
  for (const ing of (clone.ingredients || [])) {
    for (const d of (ing.documents || [])) {
      if (d.dataUrl || !d.blobRef) continue;
      const b64 = await read(d, d.filename);
      if (b64) { d.dataUrl = `data:${d.type || 'application/pdf'};base64,${b64}`; delete d.blobRef; }
    }
  }
  // Test-result attachments are blobRef now too — inline them so a backup is
  // self-contained (round-trips the actual files, not just dangling references).
  for (const at of (clone.attachments || [])) {
    if (at.dataUrl || !at.blobRef) continue;
    const b64 = await read(at, at.fileName);
    if (b64) { at.dataUrl = `data:${at.fileType || 'application/octet-stream'};base64,${b64}`; delete at.blobRef; }
  }
  // Notebook entry attachments (nested), same treatment.
  for (const ne of (clone.notebookEntries || [])) {
    for (const att of (ne.attachments || [])) {
      if (att.dataUrl || !att.blobRef) continue;
      const b64 = await read(att, att.filename);
      if (b64) { att.dataUrl = `data:${att.type || 'application/octet-stream'};base64,${b64}`; delete att.blobRef; }
    }
  }
  // Files attached to any other record (record.fileAttachments[], see
  // js/attachments.js). Links carry no bytes, so they stay as they are.
  const attColl = (typeof _ATTACH_ENTITY_COLL !== 'undefined') ? _ATTACH_ENTITY_COLL : {};
  for (const coll of new Set(Object.values(attColl))) {
    for (const rec of (clone[coll] || [])) {
      for (const fa of ((rec && rec.fileAttachments) || [])) {
        if (!fa || fa.kind === 'link' || fa.dataUrl || !fa.blobRef) continue;
        const b64 = await read(fa, fa.name);
        if (b64) { fa.dataUrl = `data:${fa.mime || 'application/octet-stream'};base64,${b64}`; delete fa.blobRef; }
      }
    }
  }
  return clone;
}

// Resolve a document's bytes as base64 (no data: prefix) — for API upload
// (PDF extraction). Handles legacy inline dataUrl and the new blobRef.
async function docBlobAsBase64(doc) {
  if (!doc) return '';
  if (doc.dataUrl) return String(doc.dataUrl).split(',')[1] || '';
  const url = await resolveDocBlobUrl(doc);
  if (!url) return '';
  try {
    const res = await fetch(url);
    if (!res.ok) return '';   // a 404's error page is not the file
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const CHUNK = 0x8000; // avoid arg-count limits on fromCharCode
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  } finally {
    if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

// onclick entry point for doc/SDS rows. Looks the doc up by ingredient +
// doc id (the resolver needs the live record with its blobRef), then opens
// or downloads it. Replaces the old synchronous `<a href="${dataUrl}">`.
async function downloadIngredientDoc(ingredientId, docId, openInTab) {
  const ing = (typeof db !== 'undefined' && db.ingredients)
    ? db.ingredients.find(i => i.id === ingredientId) : null;
  const doc = (ing && Array.isArray(ing.documents))
    ? ing.documents.find(d => d.id === docId) : null;
  if (!doc) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-blobs.message.toast.2af225e9bd", { defaultValue: "Document not found." }) : ('Document not found.'))); return; }
  await openDocBlob(doc, doc.filename, !openInTab, { rec: ing, type: 'ingredient' });
}

// Settings → Data button handler: run the doc-blob migration on demand and
// report what moved. Useful right after signing in to push pre-existing
// local files up to Storage.
async function moveDocsToStorageClick(btn) {
  if (typeof _migrateDocBlobs !== 'function') return;
  const _done = (typeof btnBusy === 'function') ? btnBusy(btn, flMsg('ui.dblob.moving', null, "Moving…")) : function(){};
  try {
    const moved = await _migrateDocBlobs();
    if (typeof toast === 'function') {
      toast(moved ? (moved === 1 ? flMsg('ui.dblob.moved_one', { p0: moved }, `Moved ${moved} document to storage.`) : flMsg('ui.dblob.moved_many', { p0: moved }, `Moved ${moved} documents to storage.`))
                  : flMsg('ui.dblob.all_in_storage', null, "All documents are already in storage."));
    }
  } catch (e) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-blobs.message.toast.10a622a64b", { defaultValue: "Could not move documents — see console." }) : ('Could not move documents — see console.')));
    console.warn('[doc-blobs] manual migrate failed', e);
  } finally {
    _done();
  }
  if (typeof _closeSettingsAndGo === 'function') _closeSettingsAndGo('dashboard');
}

// ---- Persist + sync after a document change ------------------------
// Bump updatedAt so LWW/merge treat this as the newest version, persist
// locally, and fire the Pro sync hook so the doc (its blobRef) reaches
// the rest of the workspace. (Doc mutations previously only saveDB()'d,
// so they never synced on their own.)
function _docPersistIngredient(ing) {
  if (!ing) return;
  // Guard against a stale async caller (a background upload's onStorage that
  // fires after the ingredient was deleted) — re-syncing here would resurrect
  // a tombstoned ingredient on every member. No-op if it's gone.
  if (typeof db !== 'undefined' && db && Array.isArray(db.ingredients)
      && !db.ingredients.some(function (i) { return i && i.id === ing.id; })) return;
  if (typeof _persistAndSync === 'function') _persistAndSync('ingredient', ing);
}

// Best-effort cloud cleanup when a document is removed. The Storage path
// embeds the docId so it's unique to this doc — safe to delete. We leave
// the IndexedDB blob in place: it's a local cache, and sha-dedupe means
// another doc could share the same row. Fire-and-forget.
function _docCleanupBlob(ref) {
  if (!ref || !ref.storagePath) return;
  if (typeof _flLiveStoragePaths === 'function' && _flLiveStoragePaths().has(ref.storagePath)) return;   // still used elsewhere
  const ctx = _docCtx();
  if (ctx.upload && ctx.workspaceId && ref.storagePath.indexOf(ctx.workspaceId + '/') === 0) docBlobRemoteRemove(ctx.sb, ref.storagePath);   // own workspace's objects only (38j)
}
