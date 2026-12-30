var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// BACKUPS — rolling local workspace snapshots (Phase 1)
// ------------------------------------------------------------
// Point-in-time copies of the whole local db, kept in IndexedDB (the db runs
// to MBs — too big to keep several copies in localStorage). Complements, not
// replaces, the single-slot "Restore previous data" (captureRestorePoint,
// which only fires right before a destructive bulk op) and the manual Export
// JSON. Snapshots are captured (a) on app open — throttled, (b) on a periodic
// change-and-idle timer, and (c) manually ("Back up now"). Restore = a bulk
// replace via applyDataset (on Pro cloud the owner auto-publishes the restored
// state, same as a demo/import load). Stored per active-db-key so every
// workspace has its own history, and pruned to keep the last few of EACH kind
// so a burst of auto-saves can't flush out a manual one.
// ============================================================

const BK_DB = 'formlab-backups';
const BK_STORE = 'snapshots';
const BK_MAX_AUTO = 5;
const BK_MAX_MANUAL = 5;
const BK_STARTUP_THROTTLE_MS = 30 * 60 * 1000;   // skip the on-open snapshot if one is <30 min old
const BK_TIMER_MS = 15 * 60 * 1000;              // auto-save cadence — only fires if data changed
// Counts come from RECORD_COLLECTIONS in db.js — one definition shared with the
// snapshot strip, the demo-load confirm, the cloud backup name and
// dbHasUserData(), so every total in the app agrees. This used to be its own
// seven-entry copy that omitted equipment, methods, presets, lots, notebook
// entries and DOE designs, which made a backup's "21 rec" label undercount what
// it would actually restore.

function _bkKey() { return (typeof activeDbKey === 'function') ? activeDbKey() : 'formlab_db'; }

// Tiering: Free gets ONE manual slot (a basic safety net you trigger yourself);
// Pro gets the automatic rolling history (on-open + periodic auto-save, kept
// deep). Keeps the feature honest as a Pro value without walling Free off from
// a manual backup entirely.
function _bkIsPro() {
  try { if (typeof db !== 'undefined' && db && db.entitlement && db.entitlement.tier === 'pro') return true; } catch (_) {}
  try { if (typeof hasFeature === 'function' && hasFeature('export.xlsx')) return true; } catch (_) {}
  return false;
}

function _bkOpen() {
  return new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(BK_DB, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(BK_STORE)) {
        const os = idb.createObjectStore(BK_STORE, { keyPath: 'id' });
        os.createIndex('key', 'key', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function _bkReq(store, method, arg) {
  return new Promise((resolve, reject) => {
    const r = (arg === undefined) ? store[method]() : store[method](arg);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function _bkPut(rec) {
  const idb = await _bkOpen();
  try {
    await new Promise((resolve, reject) => {
      const tx = idb.transaction(BK_STORE, 'readwrite');
      tx.objectStore(BK_STORE).put(rec);
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
  } finally { idb.close(); }
}
async function _bkGet(id) {
  const idb = await _bkOpen();
  try { return await _bkReq(idb.transaction(BK_STORE, 'readonly').objectStore(BK_STORE), 'get', id); }
  finally { idb.close(); }
}
async function _bkAll() {
  const idb = await _bkOpen();
  try { const all = await _bkReq(idb.transaction(BK_STORE, 'readonly').objectStore(BK_STORE), 'getAll'); return Array.isArray(all) ? all : []; }
  finally { idb.close(); }
}
async function _bkDelete(id) {
  const idb = await _bkOpen();
  try {
    await new Promise((resolve, reject) => {
      const tx = idb.transaction(BK_STORE, 'readwrite');
      tx.objectStore(BK_STORE).delete(id);
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
  } finally { idb.close(); }
}

function _bkCounts(o) {
  const c = {};
  if (!o) return c;
  Object.assign(c, (typeof recordCounts === 'function') ? recordCounts(o) : {});
  return c;
}
// Team workspaces keep no device snapshots (LB1, Team 2E): a member's laptop would hold full copies
// of the company's workspace that outlive sign-out, removal, and a restricted project. Recovery there
// comes from the server (Trash, the database's backups, the owner's cloud snapshots). Existing ones of
// a Team workspace are removed on the next open. Cloud snapshots on a device share one store key,
// so each new one records its workspace (`ws`); Pro and Free behave as before.
function _bkWs() {
  try {
    if (typeof DB_KEY_CLOUD === 'undefined' || _bkKey() !== DB_KEY_CLOUD) return null;
    const u = window.__pro && window.__pro.getCurrentUser && window.__pro.getCurrentUser();
    return (u && u.workspaceId) || null;
  } catch (_) { return null; }
}
function _bkIsTeam() {
  try {
    if (!_bkWs()) return false;
    const u = window.__pro.getCurrentUser();
    return /^(team|enterprise|trial)$/.test(String(u.tier || ''));
  } catch (_) { return false; }
}
// Remove this Team workspace's device snapshots, and the cloud-store ones taken before snapshots
// recorded their workspace (they could be this one's). Returns how many went.
async function _bkForgetTeam() {
  const ws = _bkWs();
  if (!ws || !_bkIsTeam()) return 0;
  let n = 0;
  try {
    for (const r of await _bkAll()) {
      if (r && r.key === DB_KEY_CLOUD && (!r.ws || r.ws === ws)) { await _bkDelete(r.id); n++; }
    }
    if (n && typeof console !== 'undefined') console.log('[backup] removed ' + n + ' device snapshot(s) of a Team workspace (LB1)');
  } catch (_) {}
  return n;
}

// Cheap djb2 hash — used to skip an auto-save when nothing changed. Fast enough
// on a ~2 MB blob at a 15-min cadence.
function _bkHash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h) ^ s.charCodeAt(i); return (h >>> 0).toString(36); }

// Capture a snapshot of the CURRENT persisted db. opts.auto marks it a
// background save (throttled + prunable separately from manual ones).
async function backupCapture(label, opts) {
  opts = opts || {};
  // A read-only tab (another tab is editing) takes no automatic snapshots: its
  // copy can be older than what the editing tab just saved (37p).
  if (opts.auto && typeof flTabIsEditor === 'function' && !flTabIsEditor()) return null;
  if (_bkIsTeam()) return null;   // LB1: no device snapshots of a Team workspace
  try {
    const key = _bkKey();
    // Snapshot the LIVE db, not localStorage. Reading the persisted string meant
    // that whenever saves were failing — the quota case — a capture stored the
    // stale blob while labelling it with counts read from memory. The result was
    // a backup advertising "21 rec" over a payload of a few hundred bytes, and a
    // "Before restore" safety net that was equally empty. serializeDb() applies
    // the same filter saveDB() does, so the payload is byte-identical to a
    // successful save and no bigger.
    const blob = (typeof serializeDb === 'function')
      ? serializeDb()
      : ((typeof localStorage !== 'undefined') ? localStorage.getItem(key) : null);
    if (!blob) return null;
    const counts = _bkCounts(typeof db !== 'undefined' ? db : null);
    const total = Object.keys(counts).reduce((s, k) => s + counts[k], 0);
    if (opts.auto && total === 0) return null;   // never auto-snapshot an empty db (an unfinished load / wipe)
    const rec = {
      id: 'bk_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      key, ws: _bkWs(), label: String(label || flMsg('ui.bak.label_snapshot', null, "Snapshot")), auto: !!opts.auto,
      savedAt: Date.now(), counts, total, size: blob.length, hash: _bkHash(blob), blob,
    };
    await _bkPut(rec);
    await _bkPrune(key);
    return rec.id;
  } catch (e) { if (typeof console !== 'undefined') console.warn('[backup] capture failed', e); return null; }
}

// Pro: keep the newest BK_MAX_AUTO auto + BK_MAX_MANUAL manual snapshots per
// key. Free: keep only the single newest snapshot (one slot).
async function _bkPrune(key) {
  try {
    const mine = (await _bkAll()).filter(r => r && r.key === key);
    const drop = [];
    if (_bkIsPro()) {
      [true, false].forEach(isAuto => {
        const list = mine.filter(r => !!r.auto === isAuto).sort((a, b) => b.savedAt - a.savedAt);
        list.slice(isAuto ? BK_MAX_AUTO : BK_MAX_MANUAL).forEach(r => drop.push(r.id));
      });
    } else {
      mine.sort((a, b) => b.savedAt - a.savedAt).slice(1).forEach(r => drop.push(r.id));
    }
    for (const id of drop) await _bkDelete(id);
  } catch (e) { if (typeof console !== 'undefined') console.warn('[backup] prune failed', e); }
}

// Metadata list (blob stripped) for the active workspace, newest first.
async function backupList() {
  const key = _bkKey(), ws = _bkWs();
  if (_bkIsTeam()) return [];
  // Another cloud workspace's snapshot is not this one's to restore (older ones carry no ws).
  return (await _bkAll()).filter(r => r && r.key === key && !(ws && r.ws && r.ws !== ws))
    .sort((a, b) => b.savedAt - a.savedAt)
    .map(r => ({ id: r.id, label: r.label, auto: !!r.auto, savedAt: r.savedAt, counts: r.counts || {}, total: r.total || 0, size: r.size || 0 }));
}

async function backupNow(btn) {
  const _done = (typeof btnBusy === 'function' && btn) ? btnBusy(btn, flMsg('ui.bak.saving', null, "Saving…")) : null;
  try {
    const id = await backupCapture(flMsg('ui.bak.label_manual_backup', null, "Manual backup"), { auto: false });
    if (typeof toast === 'function') toast(id ? flMsg('ui.bak.saved', null, "Backup saved.") : flMsg('ui.bak.nothing_to_back_up', null, "Nothing to back up."));
  } catch (_) { if (typeof toast === 'function') toast(flMsg('ui.bak.failed', null, "Backup failed.")); }
  finally { if (_done) _done(); }
  _bkHydrateList();
}

async function backupRestore(id) {
  const rec = await _bkGet(id);
  if (!rec || !rec.blob) { if (typeof toast === 'function') toast(flMsg('ui.bak.unavailable', null, "Backup unavailable.")); return; }
  const when = (typeof _restorePointWhen === 'function') ? _restorePointWhen(rec.savedAt) : flMsg('ui.bak.earlier', null, "earlier");
  // On a cloud workspace, not merely signed in to Pro: in Local mode nothing is republished.
  const cloud = (typeof _dataOnCloud === 'function') ? _dataOnCloud() : ((typeof _dataCloudActive === 'function') && _dataCloudActive());
  confirmDataAction({
    title: flMsg('ui.bak.restore_title', null, "Restore this backup"),
    message: flMsg('ui.bak.restore_msg', { when, n: rec.total }, "Replace everything currently here with the backup from {{when}} ({{n}} records)?") +
      (cloud ? ' ' + flMsg('ui.bak.restore_cloud_note', null, "This republishes the restored data to your cloud workspace.") : '') +
      '\n\n' + flMsg('ui.bak.before_restore_note', null, "Your current data is saved as a “Before restore” backup first, so you can undo it."),
    // The on-device list is rows of near-identical "App opened · 21 min ago"
    // entries, so picking the wrong one is a realistic misclick. Hold the button
    // for 5s so the date in the message actually gets read.
    confirmLabel: flMsg('ui.bak.restore', null, "Restore"), danger: true, cooldownMs: 5000,
    onConfirm: async () => {
      let data; try { data = JSON.parse(rec.blob); } catch (_) { if (typeof toast === 'function') toast(flMsg('ui.bak.corrupted', null, "Backup is corrupted.")); return; }
      try { await backupCapture(flMsg('ui.bak.label_before_restore', null, "Before restore"), { auto: false }); } catch (_) {}   // undo path lives in the Backups list — no separate restore-point banner
      if (typeof applyDataset !== 'function') { if (typeof toast === 'function') toast(flMsg('ui.bak.restore_unavailable', null, "Restore unavailable.")); return; }
      // sync-exempt: applyDataset() fires __pro.onBulkReplace → the owner
      // auto-publishes the restored workspace to cloud (same path as a demo /
      // import load), so there is no per-record hook to pair with this saveDB().
      applyDataset(data);
      if (typeof saveDB === 'function') saveDB();
      if (typeof toast === 'function') toast(flMsg('ui.bak.restored', null, "Backup restored.") + (cloud ? ' ' + flMsg('ui.bak.republishing', null, "Republishing…") : ''));
      if (typeof _closeSettingsAndGo === 'function') _closeSettingsAndGo('dashboard');
      else if (typeof navigate === 'function') navigate('dashboard');
    },
  });
}

async function backupDelete(id) {
  // Deleting a snapshot has no undo, so it asks — but instantly, with no hold:
  // one backup is a far smaller loss than a restore overwriting everything.
  const rec = await _bkGet(id).catch(() => null);
  const when = (rec && typeof _restorePointWhen === 'function') ? _restorePointWhen(rec.savedAt) : flMsg('ui.bak.this_backup', null, "this backup");
  confirmDataAction({
    title: flMsg('ui.bak.delete_title', { when }, "Delete the backup from {{when}}?"),
    message: rec && rec.total
      ? flMsg('ui.bak.delete_msg_with_count', { n: rec.total }, "It holds {{n}} records. This can't be undone.")
      : flMsg('ui.bak.delete_msg', null, "This can't be undone."),
    confirmLabel: flMsg('ui.bak.delete_permanently', null, "Delete permanently"), danger: true,
    onConfirm: async () => {
      try { await _bkDelete(id); } catch (_) {}
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backups.message.toast.84cf48d17e", { defaultValue: "Backup deleted." }) : ('Backup deleted.')));
      _bkHydrateList();
    },
  });
}

// ---- UI (Settings → Data) ----
function renderBackupsCardHtml() {
  const pro = _bkIsPro();
  const cloud = _bkCloudAvailable();
  const autoOn = backupsAutoOn();
  const ro = _bkReadOnly();
  // Shortened: the Restore buttons and Export JSON are labelled, so spelling out
  // "restore any to roll back" was describing what the row already says. What is
  // NOT obvious from the buttons is WHERE the snapshots live and how often, so
  // that is what the line keeps. Still branches — a flat "cloud and device" would
  // be wrong for local mode (no cloud half) and for Free (one slot, no cloud).
  const blurb = _bkIsTeam()
    ? (cloud ? 'TTLab ' + flMsg('ui.bak.team_cloud_suffix', null, "keeps daily snapshots of this workspace in the cloud, so an accidental wipe is not permanent.") : flMsg('ui.bak.team_server', null, "Recovery for this workspace comes from the server."))
    : pro
    ? (cloud
        ? 'TTLab ' + flMsg('ui.bak.pro_cloud_suffix', null, "keeps snapshots of your data in the cloud daily, and more often on this device, so an accidental wipe is not permanent.")
        : 'TTLab ' + flMsg('ui.bak.pro_local_suffix', null, "keeps frequent snapshots of your data on this device, so an accidental wipe is not permanent."))
    : flMsg('ui.bak.free_blurb', null, "A one-slot on-device snapshot you can save and restore. <strong>Pro</strong> adds automatic device and cloud backups.");
  // Section header: uppercase label + optional right-aligned action button, with
  // an even 6px gap down to the first row (matches the inter-row rhythm).
  const secHead = (label, btn) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:24px;margin-bottom:6px">
        <div style="font-size:11px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.03em">${label}</div>${btn || ''}</div>`;
  const backNowBtn = (ro || _bkIsTeam()) ? '' : `<button class="btn btn-secondary btn-sm btn-mini" style="font-size:11px;padding:2px 9px" onclick="backupNow(this)">${flMsg('ui.bak.back_up_now', null, "Back up now")}</button>`;
  const backCloudBtn = ro ? '' : `<button class="btn btn-secondary btn-sm btn-mini" style="font-size:11px;padding:2px 9px" onclick="backupCloudNow(this)">${flMsg('ui.bak.back_up_to_cloud', null, "Back up to cloud")}</button>`;
  // LB1: a Team workspace keeps no snapshots on devices; say why and where recovery comes from.
  const localList = _bkIsTeam()
    ? `<div style="color:var(--text-muted);font-size:12px;line-height:1.5">${flMsg('ui.bak.team_local_pre', null, "Team workspaces keep no copies on devices: the workspace lives on the server, so nothing stays on a laptop after someone signs out or leaves. Deleted records wait in")} <a onclick="navigate('trash')" style="color:var(--primary);cursor:pointer">${flMsg('ui.page.trash', null, "Trash")}</a>${flMsg('ui.bak.team_local_suf', null, "; for anything bigger, ask the workspace owner.")}</div>`
    : `<div id="bk-list"><div style="color:var(--text-muted);font-size:12px">${flMsg('ui.bak.loading', null, "Loading…")}</div></div>`;
  const cloudList = `<div id="bk-cloud-list"><div style="color:var(--text-muted);font-size:12px">${flMsg('ui.bak.loading', null, "Loading…")}</div></div>`;
  // Pro: cloud (durable, cross-device) FIRST, then on-device (frequent local net).
  const body = cloud
    ? `${secHead(flMsg('ui.bak.cloud_head', null, "In your cloud") + ' <span style="font-weight:400;text-transform:none;letter-spacing:0">' + flMsg('ui.bak.cloud_head_meta', null, "· any device · daily · last 7") + '</span>', backCloudBtn)}${cloudList}`
      + `<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border)">${secHead(flMsg('ui.bak.on_device_head', null, "On this device"), backNowBtn)}${localList}</div>`
    : localList;
  return `
    <div class="card" style="max-width:900px;margin-bottom:18px">
      <div class="card-header" style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        <h2 style="font-size:14px;margin:0">${flMsg('ui.bak.title', null, "Backups")}${pro ? '' : ' <span style="font-weight:400;color:var(--text-muted);font-size:11px;text-transform:none;letter-spacing:0">' + flMsg('ui.bak.one_slot', null, "· 1 slot") + '</span>'}</h2>
        ${cloud ? '' : backNowBtn}
      </div>
      <div class="card-body" style="padding:12px 16px">
        <p style="color:var(--text-muted);font-size:12px;margin:0 0 8px;line-height:1.5">${ro
          ? flMsg('ui.bak.owner_note', null, "Snapshots of this workspace, taken by its owner. Restoring one replaces the whole workspace, so it is the owner's to do.")
          : blurb}</p>
        ${(pro && !ro) ? `<label class="bk-auto" title="${flMsg('ui.bak.auto_title', null, "Turns off the open-capture, the 15-minute timer and the daily cloud snapshot on this device. Manual backups keep working.")}">
          <input type="checkbox" ${autoOn ? 'checked' : ''} onchange="backupsSetAuto(this.checked)" />
          <span>${flMsg('ui.bak.auto_backups', null, "Automatic backups")}${autoOn ? '' : ' <b class="bk-auto-off">' + flMsg('ui.bak.auto_off', null, "off") + '</b>'}</span>
        </label>` : ''}
        ${body}
      </div>
    </div>`;
}
// Viewing someone else's workspace: Restore is a bulk replace that ends in an
// owner-only publish, and deleting a snapshot is not a member's call either.
// The list still SHOWS — knowing backups exist is reassuring — but every
// control in it is inert.
function _bkReadOnly() {
  try {
    return !!(typeof window !== 'undefined' && window.__pro
      && typeof window.__pro.isSharedWorkspace === 'function' && window.__pro.isSharedWorkspace());
  } catch (_) { return false; }
}
function _bkCloudAvailable() {
  try { return !!(typeof window !== 'undefined' && window.__pro && typeof window.__pro.cloudBackupsAvailable === 'function' && window.__pro.cloudBackupsAvailable()); } catch (_) { return false; }
}

async function _bkHydrateList() {
  const el = (typeof document !== 'undefined') ? document.getElementById('bk-list') : null;
  if (!el) return;
  let list = [];
  try { list = await backupList(); } catch (_) {}
  if (!list.length) {
    el.innerHTML = `<div style="color:var(--text-muted);font-size:12px">${_bkIsPro() ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backups.html.template.13e99bb51f", { defaultValue: "No backups yet — one is saved automatically a few seconds after you open the app." }) : ('No backups yet — one is saved automatically a few seconds after you open the app.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backups.html.template.812b66802f", { defaultValue: "No backup yet — click “Back up now” to save one." }) : ('No backup yet — click “Back up now” to save one.'))}</div>`;
    return;
  }
  const esc2 = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  const when = (typeof _restorePointWhen === 'function') ? _restorePointWhen : (ts => new Date(ts).toLocaleString());
  // Free = one slot. Anything beyond the newest snapshot is history captured
  // while this device was Pro (a lapsed subscription, or the preview's local
  // Pro mode). It is NOT deleted on downgrade — restoring an old snapshot is a
  // courtesy worth keeping — but it is folded under an honest line, and the
  // next manual backup prunes it (see _bkPrune).
  const free = !_bkIsPro();
  const shown = free ? list.slice(0, 1) : list;
  const older = free ? list.slice(1) : [];
  const row = (b) => {
    const cnts = Object.keys(b.counts || {}).map(k => `${b.counts[k]} ${k}`).join(' · ');
    const kb = b.size ? Math.round(b.size / 1024) + ' KB' : '';
    const badge = b.auto
      ? '<span style="font-size:10px;color:var(--dk-muted, #64748b);background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:4px;padding:0 4px">' + flMsg('ui.bak.badge_auto', null, "auto") + '</span>'
      : '<span style="font-size:10px;color:var(--dk-sky-fg, #0369a1);background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:4px;padding:0 4px">' + flMsg('ui.bak.badge_manual', null, "manual") + '</span>';
    return `<div style="display:flex;align-items:center;gap:10px;padding:6px 0;border-top:1px solid var(--border)">
      <div style="flex:1;min-width:0;font-size:12px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc2(cnts)}${kb ? ' · ' + kb : ''}">
        <strong>${esc2(b.label)}</strong> <span style="color:var(--dk-faint, #94a3b8)">· ${when(b.savedAt)}</span> ${badge} <span style="color:var(--text-muted)">· ${flMsg('ui.bak.rec_count', { n: b.total }, "{{n}} rec")}${kb ? ' · ' + kb : ''}</span>
      </div>
      ${_bkReadOnly() ? '' : `<button class="btn btn-secondary btn-sm bk-act" onclick="backupRestore('${b.id}')">${flMsg('ui.bak.restore', null, "Restore")}</button>
      <button class="btn btn-secondary btn-sm bk-act bk-act-x" onclick="backupDelete('${b.id}')" title="${flMsg('ui.bak.delete_this_backup', null, "Delete this backup")}"><span class="fl-cross" aria-hidden="true"></span></button>`}
    </div>`;
  };
  const olderHtml = older.length ? `
    <details class="bk-older" style="border-top:1px solid var(--border);padding:6px 0 0">
      <summary style="cursor:pointer;font-size:12px;color:var(--text-muted);list-style:none;display:flex;align-items:center;gap:6px">
        <span class="fl-tri fl-tri-right bk-older-tri" aria-hidden="true"></span>
        ${older.length === 1 ? flMsg('ui.bak.older_one', { n: older.length }, "{{n}} older snapshot from this device's Pro history — kept until you save a new backup, which keeps only the newest.") : flMsg('ui.bak.older_many', { n: older.length }, "{{n}} older snapshots from this device's Pro history — kept until you save a new backup, which keeps only the newest.")}
      </summary>
      <div style="margin-top:4px;opacity:.85">${older.map(row).join('')}</div>
    </details>` : '';
  el.innerHTML = shown.map(row).join('') + olderHtml;
}

// ---- Cloud backups (Phase 2) — via the Pro module's Storage hooks ----
async function _bkHydrateCloud() {
  const el = (typeof document !== 'undefined') ? document.getElementById('bk-cloud-list') : null;
  if (!el) return;
  const pro = (typeof window !== 'undefined') ? window.__pro : null;
  if (!(pro && typeof pro.cloudBackupList === 'function')) { el.innerHTML = ''; return; }
  let list = [];
  try { list = await pro.cloudBackupList(); } catch (_) {}
  if (!list.length) {
    el.innerHTML = `<div style="color:var(--text-muted);font-size:12px">${flMsg('ui.bak.empty_cloud', null, "No cloud backups yet — one saves automatically each day, or use “Back up to cloud”.")}</div>`;
    return;
  }
  const esc2 = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  const when = (typeof _restorePointWhen === 'function') ? _restorePointWhen : (ts => new Date(ts).toLocaleString());
  el.innerHTML = list.map(b => {
    const kb = b.size ? Math.round(b.size / 1024) + ' KB' : '';
    const p = escJsAttr(b.path);
    return `<div style="display:flex;align-items:center;gap:10px;padding:6px 0;border-top:1px solid var(--border)">
      <div style="flex:1;min-width:0;font-size:12px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
        <strong>${esc2(b.label === 'manual' ? flMsg('ui.bak.badge_manual', null, "manual") : b.label === 'daily' ? flMsg('ui.bak.cloud_label_daily', null, "daily") : b.label)}</strong> <span style="color:var(--dk-faint, #94a3b8)">· ${when(b.savedAt)}</span> <span style="color:var(--text-muted)">${b.total != null ? '· ' + flMsg('ui.bak.rec_count', { n: b.total }, "{{n}} rec") : ''}${kb ? ' · ' + kb : ''}</span>
      </div>
      ${_bkReadOnly() ? '' : `<button class="btn btn-secondary btn-sm bk-act" onclick="backupCloudRestore('${p}')">${flMsg('ui.bak.restore', null, "Restore")}</button>
      <button class="btn btn-secondary btn-sm bk-act bk-act-x" onclick="backupCloudDelete('${p}')" title="${flMsg('ui.bak.delete_cloud_backup', null, "Delete this cloud backup")}"><span class="fl-cross" aria-hidden="true"></span></button>`}
    </div>`;
  }).join('');
}
async function backupCloudNow(btn) {
  const pro = (typeof window !== 'undefined') ? window.__pro : null;
  if (!(pro && typeof pro.cloudBackupPut === 'function')) { if (typeof toast === 'function') toast(flMsg('ui.bak.cloud_need_pro', null, "Cloud backups need Pro.")); return; }
  const _done = (typeof btnBusy === 'function' && btn) ? btnBusy(btn, flMsg('ui.bak.uploading', null, "Uploading…")) : null;
  try {
    const res = await pro.cloudBackupPut('Manual');
    if (typeof toast === 'function') toast(res && res.ok ? flMsg('ui.bak.cloud_saved', null, "Cloud backup saved.") : ((res && res.reason) ? flMsg('ui.bak.cloud_failed_reason', { reason: res.reason }, "Cloud backup failed: {{reason}}") : flMsg('ui.bak.cloud_failed', null, "Cloud backup failed.")));
  } catch (_) { if (typeof toast === 'function') toast(flMsg('ui.bak.cloud_failed', null, "Cloud backup failed.")); }
  finally { if (_done) _done(); }
  _bkHydrateCloud();
}
async function backupCloudDelete(path) {
  const pro = (typeof window !== 'undefined') ? window.__pro : null;
  if (!(pro && typeof pro.cloudBackupDelete === 'function')) return;
  confirmDataAction({
    title: flMsg('ui.bak.delete_cloud_title', null, "Delete this cloud backup?"),
    message: flMsg('ui.bak.delete_cloud_msg', null, "It's removed for every device. This can't be undone."),
    confirmLabel: flMsg('ui.bak.delete_permanently', null, "Delete permanently"), danger: true,
    onConfirm: async () => {
      try { await pro.cloudBackupDelete(path); } catch (_) {}
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backups.message.toast.cd0f1849f0", { defaultValue: "Cloud backup deleted." }) : ('Cloud backup deleted.')));
      _bkHydrateCloud();
    },
  });
}
function backupCloudRestore(path) {
  const pro = (typeof window !== 'undefined') ? window.__pro : null;
  if (!(pro && typeof pro.cloudBackupGet === 'function')) return;
  confirmDataAction({
    title: flMsg('ui.bak.restore_cloud_title', null, "Restore cloud backup"),
    message: flMsg('ui.bak.restore_cloud_msg_pre', null, "Download this cloud backup and replace everything currently here, then republish it to your workspace?") + '\n\n' + flMsg('ui.bak.before_restore_note', null, "Your current data is saved as a “Before restore” backup first, so you can undo it."),
    confirmLabel: flMsg('ui.bak.restore', null, "Restore"), danger: true, cooldownMs: 5000,
    onConfirm: async () => {
      let raw = null;
      try { raw = await pro.cloudBackupGet(path); } catch (_) {}
      if (!raw) { if (typeof toast === 'function') toast(flMsg('ui.bak.download_failed', null, "Couldn’t download that backup.")); return; }
      let data; try { data = JSON.parse(raw); } catch (_) { if (typeof toast === 'function') toast(flMsg('ui.bak.corrupted', null, "Backup is corrupted.")); return; }
      try { await backupCapture(flMsg('ui.bak.label_before_restore', null, "Before restore"), { auto: false }); } catch (_) {}
      if (typeof applyDataset !== 'function') { if (typeof toast === 'function') toast(flMsg('ui.bak.restore_unavailable', null, "Restore unavailable.")); return; }
      // sync-exempt: applyDataset() fires __pro.onBulkReplace → the owner
      // auto-publishes the restored workspace to cloud (same path as a demo /
      // import load), so there is no per-record hook to pair with this saveDB().
      applyDataset(data);
      if (typeof saveDB === 'function') saveDB();
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backups.message.toast.2ce68d9d50", { defaultValue: "Cloud backup restored. Republishing to cloud…" }) : ('Cloud backup restored. Republishing to cloud…')));
      if (typeof _closeSettingsAndGo === 'function') _closeSettingsAndGo('dashboard');
      else if (typeof navigate === 'function') navigate('dashboard');
    },
  });
}
// Daily cloud snapshot: on boot, if the newest cloud backup is >24h old (or
// none), upload one. Throttled per browser so multiple opens don't hammer it.
async function _bkCloudDailyCheck() {
  if (!backupsAutoOn()) return;
  try {
    const pro = (typeof window !== 'undefined') ? window.__pro : null;
    if (!(pro && typeof pro.cloudBackupsAvailable === 'function' && pro.cloudBackupsAvailable())) return;
    let last = 0; try { last = Number(localStorage.getItem('formlab_cloud_backup_check') || 0); } catch (_) {}
    if (Date.now() - last < 20 * 60 * 60 * 1000) return;   // checked <20h ago
    try { localStorage.setItem('formlab_cloud_backup_check', String(Date.now())); } catch (_) {}
    const list = await pro.cloudBackupList();
    const newest = (list && list[0]) ? list[0].savedAt : 0;
    if (Date.now() - newest >= 24 * 60 * 60 * 1000) { await pro.cloudBackupPut('Daily'); _bkHydrateCloud(); }
  } catch (_) {}
}

// ---- Automatic backups on/off -----------------------------------------------
// Per-DEVICE, deliberately: device snapshots are this browser's, and turning
// them off on a laptop should not silently stop them on the desktop too. Gates
// every AUTOMATIC path — the open-capture, the idle timer and the daily cloud
// snapshot. "Back up now" / "Back up to cloud" stay available either way, so
// switching this off never leaves you without a way to take one.
const BK_AUTO_KEY = 'formlab_backups_auto';
function backupsAutoOn() {
  try { return localStorage.getItem(BK_AUTO_KEY) !== '0'; } catch (_) { return true; }
}
function backupsSetAuto(on) {
  try { localStorage.setItem(BK_AUTO_KEY, on ? '1' : '0'); } catch (_) {}
  if (on) {
    // Re-arm immediately rather than waiting for the next reload.
    if (!_bkTimer) _bkTimer = setInterval(_bkTick, BK_TIMER_MS);
    _bkStartupCapture();
    setTimeout(_bkCloudDailyCheck, 500);
  } else if (_bkTimer) {
    clearInterval(_bkTimer); _bkTimer = null;
  }
  if (typeof toast === 'function') {
    toast(on ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backups.message.toast.a5afe8c16d", { defaultValue: "Automatic backups on." }) : ('Automatic backups on.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.backups.message.toast.5469290506", { defaultValue: "Automatic backups off — you can still back up manually." }) : ('Automatic backups off — you can still back up manually.')));
  }
  // _bkHydrateList() only redraws the rows, not the card's own label, so update
  // the "off" marker in place rather than re-rendering the whole Data view
  // (which would collapse the folds the user has open).
  try {
    const lbl = document.querySelector('.bk-auto span');
    if (lbl) lbl.innerHTML = flMsg('ui.bak.auto_backups', null, "Automatic backups") + (on ? '' : ' <b class="bk-auto-off">' + flMsg('ui.bak.auto_off', null, "off") + '</b>');
  } catch (_) {}
  _bkHydrateList();
}

// ---- Auto-capture: on open (throttled) + a change-and-idle timer ----
let _bkTimer = null, _bkStarted = false;
async function _bkStartupCapture() {
  if (!backupsAutoOn()) return;
  try {
    const mine = (await _bkAll()).filter(r => r && r.key === _bkKey()).sort((a, b) => b.savedAt - a.savedAt);
    if (mine[0] && (Date.now() - mine[0].savedAt) < BK_STARTUP_THROTTLE_MS) return;   // a recent one already exists
    await backupCapture(flMsg('ui.bak.label_app_opened', null, "App opened"), { auto: true });
  } catch (_) {}
}
async function _bkTick() {
  if (!backupsAutoOn()) return;
  try {
    const blob = (typeof serializeDb === 'function') ? serializeDb() : localStorage.getItem(_bkKey());
    if (!blob) return;
    const mine = (await _bkAll()).filter(r => r && r.key === _bkKey()).sort((a, b) => b.savedAt - a.savedAt);
    const newest = mine[0];
    if (newest && newest.size === blob.length && newest.hash === _bkHash(blob)) return;   // unchanged → skip
    await backupCapture(flMsg('ui.bak.label_autosave', null, "Auto-save"), { auto: true });
    _bkHydrateList();   // refresh if the Data panel is open
  } catch (_) {}
}
function _bkBoot() {
  if (_bkStarted) return;
  let tries = 0;
  const iv = setInterval(() => {
    tries++;
    // On the cloud store, wait for the workspace too (Team or not decides LB1).
    const cloud = typeof DB_KEY_CLOUD !== 'undefined' && _bkKey() === DB_KEY_CLOUD;
    const ready = (typeof db !== 'undefined' && db && Array.isArray(db.projects)) && (!cloud || !!_bkWs());
    if (ready || tries > 120) {   // up to 60 s: a slow cloud boot still gets its snapshots
      clearInterval(iv);
      // Automatic capture (on-open + periodic) is a Pro feature; Free keeps a
      // single manual slot only. Pro also gets the daily CLOUD snapshot.
      if (ready && _bkIsTeam()) { _bkStarted = true; _bkForgetTeam(); return; }   // LB1: none taken; old ones removed
      if (ready && _bkIsPro()) { _bkStarted = true; _bkStartupCapture(); if (!_bkTimer) _bkTimer = setInterval(_bkTick, BK_TIMER_MS); setTimeout(_bkCloudDailyCheck, 4000); }
    }
  }, 500);
}
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(_bkBoot, 3000));
  else setTimeout(_bkBoot, 3000);
}
