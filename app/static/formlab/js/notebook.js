var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// NOTEBOOK — freeform timestamped entries attached to any entity.
// Each entry can carry up to NOTEBOOK_MAX_FILES_PER_ENTRY
// attachments (images / PDFs). On save each file is offloaded to
// IndexedDB (+ Supabase Storage when Pro) via storeDocFile and the
// transient base64 dataUrl is dropped BEFORE the entry is persisted —
// so localStorage never holds the bytes (that's why the old 2 MB cap,
// which existed to protect localStorage, is now a comfortable 10 MB,
// matching the ⤴ Upload attachments).
//
// Schema:
//   db.notebookEntries = [{
//     id, entityType, entityId, ts, author, body,
//     attachments: [{ id, filename, type, size, blobRef, uploadedAt }],
//     retracted?: { at, by, reason }
//   }]
//
// APPEND-ONLY (build 12r). A note is never edited and never deleted on its
// own: a wrong one is RETRACTED — it stays in place, struck through, with who
// retracted it, when and why — and a retraction is permanent. Only the note's
// author or the workspace owner may retract (Free: the one local user).
// Migration 0109 holds the same line on the server. A note still moves to
// Trash with its record, and comes back with it (db.js _takeNotesFor).
// ============================================================

const NOTEBOOK_MAX_FILES_PER_ENTRY = 5;
const NOTEBOOK_MAX_FILE_SIZE       = 200 * 1024 * 1024;        // 200 MB per file (13 Dec) (offloaded to IDB/Storage, not localStorage)
const NOTEBOOK_ACCEPT_TYPES        = /^(image\/|application\/pdf$)/;

// Composer state — populated while the inline composer is expanded,
// drained on save/cancel.
let _pendingNoteAttachments = [];
let _activeNotebookQuill = null;
let _activeNotebookCtx   = null;   // { entityType, entityId }

async function createNotebookEntry(entityType, entityId, body, attachments) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return null;
  // Every note, and every file on it, belongs to a record (Jun, 13 Dec).
  if (!entityType || !entityId) throw new Error(flMsg('ui.nb.err_attach_record', null, "A note has to be attached to a record."));
  if (!Array.isArray(db.notebookEntries)) db.notebookEntries = [];
  const entry = {
    id: uid(),
    entityType,
    entityId,
    ts: now(),
    author: (typeof _currentActor === 'function') ? _currentActor() : 'user',
    body: (body || '').trim(),
    attachments: attachments || [],
    updatedAt: now(),
  };
  db.notebookEntries.push(entry);
  // Offload each attachment's base64 to IndexedDB (+ Supabase Storage when Pro)
  // so files sync to teammates and don't bloat the entry row. Same machinery as
  // SDS / test-result attachments; resolver handles the read side.
  for (const att of entry.attachments) {
    if (att && att.dataUrl && !att.blobRef && typeof storeDocFile === 'function' && typeof dataUrlToBlob === 'function') {
      try {
        const blob = dataUrlToBlob(att.dataUrl);
        const file = new File([blob], att.filename || flMsg('ui.nb.attachment_default', null, "attachment"), { type: att.type || 'application/octet-stream' });
        att.blobRef = await storeDocFile(file, { entityType: 'notebook', recordId: entry.id, docId: att.id,
          onStorage: flStorageLanded('notebookEntries', entry.id, 'attachments', att.id, _notebookPersist) });
        delete att.dataUrl;
      } catch (e) { console.warn('[notebook] attachment offload failed', att.id, e); }
    }
  }
  if (typeof _audit === 'function') _audit('create', 'note', entry.id, flMsg('ui.nb.audit_added', { p0: entityType }, "Note added to {{p0}}"));
  saveDB();
  if (typeof _proHook === 'function') _proHook('notebookEntry', 'create', entry);
  return entry;
}

// Re-sync a note after a background Storage upload stamps an attachment's
// storagePath. Guarded against a stale callback after the note was deleted.
function _notebookPersist(entry) {
  if (!entry || !Array.isArray(db.notebookEntries)) return;
  if (!db.notebookEntries.some(x => x === entry)) return;   // the live entry only (a replaced copy's changes never sync, 38i)
  entry.updatedAt = now();
  saveDB();
  if (typeof _proHook === 'function') _proHook('notebookEntry', 'update', entry);
}

// Boot: heal notebook attachments that aren't fully offloaded. Mirrors
// _migrateDocBlobs + backfillFileAttachmentsToStorage:
//   (a) legacy inline base64 (dataUrl, no blobRef) → offload to IndexedDB
//       (+ Supabase Storage when Pro) so it stops bloating localStorage and
//       can sync. Runs on any tier.
//   (b) a local blob (blobRef.idbKey) whose background Storage upload never
//       landed (storagePath still null) → re-upload from the local bytes and
//       stamp the path (Pro only). On the uploading device the file still opens
//       from local IDB, masking the gap; other devices can't fetch it until the
//       path exists. Either way, _notebookPersist bumps updatedAt so the change
//       syncs. Idempotent — skips already-synced / non-local attachments.
async function backfillNotebookAttachmentsToStorage() {
  if (typeof db === 'undefined' || !db || !Array.isArray(db.notebookEntries)) return;
  const ctx = (typeof _docCtx === 'function') ? _docCtx() : null;
  const upload = !!(ctx && ctx.upload && ctx.sb);
  // Snapshot the work: the awaits below let a pull replace entries, so each
  // result lands on the LIVE entry by id (38i).
  const todo = [];
  for (const entry of db.notebookEntries) {
    if (!entry || !Array.isArray(entry.attachments)) continue;
    for (const att of entry.attachments) {
      if (!att) continue;
      if (att.dataUrl && !att.blobRef) todo.push({ kind: 'inline', entryId: entry.id, attId: att.id });
      else if (upload && att.blobRef && !att.blobRef.storagePath && att.blobRef.sha256) {
        todo.push({ kind: 'upload', entryId: entry.id, attId: att.id, filename: att.filename, type: att.type,
          ref: { idbKey: att.blobRef.idbKey, sha256: att.blobRef.sha256 } });
      }
    }
  }
  const liveAtt = (t) => {
    const e = db.notebookEntries.find(x => x && x.id === t.entryId);
    const a = e && Array.isArray(e.attachments) ? e.attachments.find(x => x && x.id === t.attId) : null;
    return a ? { e, a } : null;
  };
  for (const t of todo) {
    try {
      if (t.kind === 'inline') {
        // (a) legacy base64 → offload to IDB (+ Storage if Pro)
        if (typeof storeDocFile !== 'function' || typeof dataUrlToBlob !== 'function') continue;
        const h = liveAtt(t); if (!h || !h.a.dataUrl || h.a.blobRef) continue;
        const blob = dataUrlToBlob(h.a.dataUrl);
        const file = new File([blob], h.a.filename || flMsg('ui.nb.attachment_default', null, "attachment"), { type: h.a.type || 'application/octet-stream' });
        const blobRef = await storeDocFile(file, { entityType: 'notebook', recordId: t.entryId, docId: t.attId,
          onStorage: flStorageLanded('notebookEntries', t.entryId, 'attachments', t.attId, _notebookPersist) });
        const h2 = liveAtt(t); if (!h2 || h2.a.blobRef) continue;
        h2.a.blobRef = blobRef; delete h2.a.dataUrl;
        _notebookPersist(h2.e);
      } else {
        // (b) local blob whose Storage upload never landed → re-upload. Only this
        // device's copy of THESE bytes (sha-checked): idbKey came from whichever
        // device uploaded it and names another file here (38i).
        const row = await flLocalBlobFor(t.ref);
        if (!row) continue;
        const mime = row.mime || t.type || 'application/octet-stream';
        const path = docBlobStoragePath(ctx.workspaceId, 'notebook', t.entryId, t.attId, docBlobExt(mime, t.filename));
        if (!(await flBackfillUpload(ctx, path, row.blob, mime))) continue;
        const live = flLandStoragePath('notebookEntries', t.entryId, 'attachments', t.attId, path, t.ref.sha256);
        if (live) _notebookPersist(live);
      }
    } catch (e) { console.warn('[notebook] storage backfill failed', t.attId, e); }
  }
}

// Not offered in the UI (notes are append-only, see the header): only demo-data
// removal calls this. A record's notes go to Trash with it via _takeNotesFor.
function deleteNotebookEntry(id) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const e = (db.notebookEntries || []).find(x => x.id === id);
  if (!e) return;
  db.notebookEntries = db.notebookEntries.filter(x => x.id !== id);
  // Recoverable: move the note to Trash (with its attachments) rather than
  // hard-deleting + wiping blobs. The 'delete' hook soft-deletes (deleted_at)
  // in the cloud so it appears in the shared trash; the attachment blobs stay
  // in Storage until the note is permanently purged (see _trashEntryStoragePaths).
  if (typeof _trashPush === 'function') _trashPush('notebookEntry', e);
  if (typeof _audit === 'function') _audit('delete', 'note', id, flMsg('ui.nb.audit_trash', { p0: e.entityType }, "Note moved to trash from {{p0}}"));
  saveDB();
  if (typeof _proHook === 'function') _proHook('notebookEntry', 'delete', { id });
}

function getNotebookEntries(entityType, entityId) {
  return (db.notebookEntries || [])
    .filter(e => e.entityType === entityType && e.entityId === entityId)
    .sort((a, b) => (b.ts || '').localeCompare(a.ts || ''));
}

// Render an entity's Notebook section. The composer is inline — a one-line
// "Log a note…" prompt sits at the top and expands into the full Quill
// editor on click. Each detail view embeds the returned HTML inside an
// empty container; subsequent re-renders of the entries list happen via
// `_refreshNotebook(entityType, entityId)`.
// ONE empty-state line for both render paths. _refreshNotebook (after a save or
// the last note's delete) used to point at an Add-note button the
// inline composer replaced long ago.
function _nbEmptyHtml(readonly) {
  // 10px, not 24 (Jun, 12 Dec: too much white space under the Notebook); hidden while the composer is open (.nb-writing).
  return `<div class="nb-empty" style="text-align:center;padding:10px 0 2px;color:var(--text-muted);font-style:italic;font-size:13px">${readonly ? flMsg('ui.nb.empty_ro', null, "No notebook entries yet.") : flMsg('ui.nb.empty', null, "No notebook entries yet — use the field above to log an observation.")}</div>`;
}
function renderNotebookHtml(entityType, entityId, opts) {
  const readonly = !!(opts && opts.readonly);
  const entries = _nbEntriesFor(entityType, entityId);
  const list = entries.length
    ? entries.map(e => _renderNotebookEntryHtml(e, _nbChipCtx(entityType, entityId))).join('')
    : _nbEmptyHtml(readonly);
  _scheduleNotebookHydrate();   // fill image thumbnails after the caller inserts this HTML
  return `<div class="card" id="notebook-card-${entityType}-${entityId}" style="margin-top:16px;margin-bottom:16px"${entries.length ? '' : ' data-print-empty'}>
    <div class="card-header"><h2>${flMsg('ui.page.notebook', null, "Notebook")}${entries.length ? ` (${entries.length})` : ''}</h2>${_nbProjScopeHtml(entityType, entityId)}</div>
    <div class="card-body">
      ${readonly ? '' : `<div id="nb-composer" data-entity-type="${entityType}" data-entity-id="${entityId}" style="margin-bottom:14px">
        <div id="nb-collapsed" onclick="expandNotebookComposer('${entityType}','${entityId}')" style="padding:10px 14px;border:1px solid var(--border);border-radius:10px;background:var(--dk-subtle, #f8fafc);color:var(--text-muted);cursor:text;display:flex;align-items:center;gap:8px;font-size:13.5px">
          <img class="svg-icon" src="icns-svg/actions/edit.svg?v=a518740d86" alt="" style="opacity:.6">
          <span>${flMsg('ui.nb.log_prompt', null, "Log a note — observation, finding, hypothesis…")}</span>
        </div>
        <div id="nb-expanded" style="display:none;position:relative" ondragover="_nbDragOver(event)" ondragleave="_nbDragLeave(event)" ondrop="_nbDrop(event)">
          <div class="nb-start"><span>${flMsg('ui.nb.start_from', null, "Start from")}</span>${_NB_STARTS.map(([k, l]) => `<button type="button" class="btn btn-secondary btn-sm" onmousedown="event.preventDefault()" onclick="_nbInsertStart('${k}')">${l}</button>`).join('')}</div>
          <div id="nb-editor" style="background:var(--dk-surface, #fff)"></div>
          <div id="nb-mention" class="nb-mention" role="listbox" aria-label="${flMsg('ui.nb.link_record_aria', null, "Link a record")}" hidden></div>
          <div id="nb-talk-hint" class="fl-talk-nbhint" hidden></div>
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-top:10px;gap:12px;flex-wrap:wrap">
            <div style="flex:1;min-width:280px">
              <input id="nb-files" type="file" accept="image/*,application/pdf" multiple onchange="_onNotebookFilesPicked(this)" style="display:none" />
              <button type="button" class="btn btn-secondary btn-sm nb-attach-btn" onclick="document.getElementById('nb-files').click()" data-tip="${flMsg('ui.nb.attach_tip', { p0: NOTEBOOK_MAX_FILES_PER_ENTRY }, "Images or PDFs, up to {{p0}} per note. You can also drop files here.")}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 7.5 8 13a3.5 3.5 0 0 1-5-5l5.8-5.8a2.3 2.3 0 0 1 3.3 3.3L6.3 11.3a1.1 1.1 0 0 1-1.6-1.6L10 4.5"/></svg> ${flMsg('ui.nb.attach_btn', null, "Attach image or PDF")}</button>
              <div id="nb-preview" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px"></div>
              <div id="nb-files-msg" style="font-size:11px;color:var(--danger);margin-top:4px"></div>
              <div class="nb-keys">${flMsg('ui.nb.keys_hint', null, "@ links a record · # adds a tag")}</div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0">
              <button class="btn btn-secondary btn-sm" onclick="collapseNotebookComposer()">${flMsg('ui.test.cancel', null, "Cancel")}</button>
              <button class="btn btn-primary btn-sm" onclick="saveNotebookComposer()" data-tip="${flMsg('ui.nb.save_tip', null, "⌘/Ctrl + Enter")}">${flMsg('ui.nb.save_note', null, "Save note")}</button>
            </div>
          </div>
        </div>
      </div>`}
      <div id="notebook-list-${entityType}-${entityId}">${list}</div>
    </div>
  </div>`;
}

function expandNotebookComposer(entityType, entityId) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  _activeNotebookCtx = { entityType, entityId };
  _pendingNoteAttachments = [];
  document.getElementById(`notebook-card-${entityType}-${entityId}`)?.classList.add('nb-writing');
  const collapsed = document.getElementById('nb-collapsed');
  const expanded  = document.getElementById('nb-expanded');
  if (collapsed) collapsed.style.display = 'none';
  if (expanded)  expanded.style.display = '';
  _renderNotebookModalPreviews();
  // Lazy-mount Quill on first expand. setTimeout(0) so the DOM is flushed
  // before Quill measures the container.
  setTimeout(() => {
    if (typeof Quill === 'undefined') return;
    // Reuse a still-live instance (re-expand while already mounted); otherwise
    // tear down any stale Quill DOM (stray toolbars from prior cycles) so we
    // create exactly one toolbar + editor.
    if (_activeNotebookQuill && _activeNotebookQuill.root && _activeNotebookQuill.root.isConnected) {
      _activeNotebookQuill.focus();
      return;
    }
    _nbDestroyQuill();
    const mount = document.getElementById('nb-editor');
    if (!mount) return;
    _activeNotebookQuill = new Quill(mount, {
      theme: 'snow',
      bounds: flQuillBounds(mount),
      placeholder: flMsg('ui.nb.quill_ph', null, "What did you do, observe, or learn?"),
      modules: {
        // Images dropped or pasted on the text become attachments, not inline
        // base64. Quill's uploader (PNG / JPEG) used to embed them AND let the
        // drop reach the composer's own handler, adding the file twice
        // (build 32w). _nbDrop skips the types this handler already took.
        uploader: { handler(range, files) { _onNotebookFilesPicked({ files, value: '' }); } },
        toolbar: [
          [{ header: [false, 2, 3] }],
          ['bold', 'italic', 'underline', 'strike'],
          [{ list: 'ordered' }, { list: 'bullet' }],
          ['blockquote', 'code-block'],
          ['link'],
          ['clean'],
        ],
      },
    });
    flQuillTips(_activeNotebookQuill);
    _nbMentionWire(_activeNotebookQuill);
    const editor = mount.querySelector('.ql-editor');
    if (editor) {
      editor.style.minHeight = '120px';
      // ⌘/Ctrl+Enter saves, like most note fields (build 32q).
      editor.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); saveNotebookComposer(); }
      });
    }
    // Free, once per visit (Jun, 27 Oct): an @name in a note is someone to bring in, which is Pro's Discussions.
    if (typeof flTalkTeaser === 'function' && flTalkTeaser()) {
      const q = _activeNotebookQuill, ctx = _activeNotebookCtx;
      const onText = () => {
        if (!/(^|\s)@[A-Za-z\u00C0-\u024F]/.test(q.getText())) return;
        if (_nbMention && _nbMention.items.length) return;   // an @ that names a record is a link (35u), not a person
        q.off('text-change', onText);
        const hint = document.getElementById('nb-talk-hint');
        if (!hint || !flTalkTeaseOnce('mention')) return;
        hint.innerHTML = `${flMsg('ui.nb.mention_teaser', null, "@mentions reach colleagues on Pro.")} <a href="#" onclick="event.preventDefault();flTalkUpsell('${escJsAttr(ctx ? ctx.entityType : '')}','${escJsAttr(ctx ? ctx.entityId : '')}','talk:mention')">${flMsg('ui.nb.see_how', null, "See how")} <span class="fl-pro" aria-hidden="true"></span></a>`;
        hint.hidden = false;
      };
      q.on('text-change', onText);
    }
    _activeNotebookQuill.focus();
  }, 0);
}

// Tear down the Quill instance AND its DOM. Quill (snow theme) inserts a
// `.ql-toolbar` as a SIBLING of the editor (into #nb-expanded), so clearing
// only #nb-editor's innerHTML leaves the toolbar behind — re-expanding then
// stacks a fresh toolbar each time. Remove every stray toolbar and reset the
// editor mount to a pristine empty div so the next init creates exactly one.
function _nbDestroyQuill() {
  _activeNotebookQuill = null;
  _nbMentionHide();
  const expanded = document.getElementById('nb-expanded');
  if (expanded) expanded.querySelectorAll('.ql-toolbar').forEach(t => t.remove());
  const mount = document.getElementById('nb-editor');
  if (mount) {
    const fresh = document.createElement('div');
    fresh.id = 'nb-editor';
    fresh.style.background = 'var(--dk-surface, #fff)';   // as first drawn: dark in dark mode (was white after a cancel or save)
    mount.replaceWith(fresh);
  }
}

function collapseNotebookComposer() {
  _nbDestroyQuill();
  const hint = document.getElementById('nb-talk-hint');
  if (hint) { hint.hidden = true; hint.innerHTML = ''; }
  const collapsed = document.getElementById('nb-collapsed');
  const expanded  = document.getElementById('nb-expanded');
  if (collapsed) collapsed.style.display = '';
  if (expanded)  expanded.style.display = 'none';
  document.querySelectorAll('.nb-writing').forEach(c => c.classList.remove('nb-writing'));
  _pendingNoteAttachments = [];
  _activeNotebookCtx = null;
  const msg = document.getElementById('nb-files-msg');
  if (msg) msg.textContent = '';
}

async function saveNotebookComposer() {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  if (!_activeNotebookCtx) return;
  const { entityType, entityId } = _activeNotebookCtx;
  const text = (_activeNotebookQuill ? _activeNotebookQuill.getText().trim() : '');
  const html = text ? _activeNotebookQuill.root.innerHTML : '';
  if (!text && !_pendingNoteAttachments.length) {
    const msg = document.getElementById('nb-files-msg');
    if (msg) msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.text.assigned.3ecd699907", { defaultValue: "Add some text or at least one attachment." }) : ('Add some text or at least one attachment.'));
    return;
  }
  await createNotebookEntry(entityType, entityId, html, _pendingNoteAttachments);
  collapseNotebookComposer();
  _refreshNotebook(entityType, entityId);
}

function _refreshNotebook(entityType, entityId) {
  const listEl = document.getElementById(`notebook-list-${entityType}-${entityId}`);
  if (!listEl) return;
  const entries = _nbEntriesFor(entityType, entityId);
  listEl.innerHTML = entries.length
    ? entries.map(e => _renderNotebookEntryHtml(e, _nbChipCtx(entityType, entityId))).join('')
    : _nbEmptyHtml(!(document.getElementById(`notebook-card-${entityType}-${entityId}`) || document).querySelector('#nb-collapsed'));
  // Update the count badge
  const card = document.getElementById(`notebook-card-${entityType}-${entityId}`);
  const h2 = card?.querySelector('.card-header h2');
  if (h2) h2.textContent = flMsg('ui.page.notebook', null, "Notebook") + (entries.length ? ' (' + entries.length + ')' : '');
  _scheduleNotebookHydrate();
}

// Notebook attachment files resolve asynchronously (blobRef → IDB/Storage), so
// after any render we fill in image thumbnails + leave click-to-open to the
// resolver. Deferred so the caller (which may insert the returned HTML string)
// has put it in the DOM first.
function _scheduleNotebookHydrate() {
  setTimeout(function () { _hydrateNotebookThumbs(document); }, 0);
}
async function _hydrateNotebookThumbs(root) {
  const imgs = (root || document).querySelectorAll('img[data-nb-thumb]');
  imgs.forEach(function (img) {
    if (img.getAttribute('src')) return;   // legacy dataUrl already inline
    const parts = (img.getAttribute('data-nb-thumb') || '').split('|');
    const e = (db.notebookEntries || []).find(x => x && x.id === parts[0]);
    const a = e && (e.attachments || []).find(x => x && x.id === parts[1]);
    if (!a || typeof resolveDocBlobUrl !== 'function') return;
    resolveDocBlobUrl(a).then(function (url) { if (url) img.src = url; }).catch(function () {});
  });
}
// Resolve + open/download a notebook attachment (handles legacy dataUrl + blobRef).
window.openNotebookAttachment = async function (entryId, attId, download) {
  const e = (db.notebookEntries || []).find(x => x && x.id === entryId);
  const a = e && (e.attachments || []).find(x => x && x.id === attId);
  if (typeof flExportAllowed === 'function' && !flExportAllowed('file', flMsg('ui.nb.export_what', null, "a notebook attachment"),
    typeof flFileExportOpts === 'function' ? flViewExportOpts(flFileExportOpts(e, 'note', a && a.filename, '', !!download), !download) : undefined)) return;   // what members can take out (0114); EX1
  if (!a) return;
  if (typeof openDocBlob === 'function') { await openDocBlob(a, a.filename, !!download, { checked: true }); return; }
  const url = (typeof resolveDocBlobUrl === 'function') ? await resolveDocBlobUrl(a) : a.dataUrl;
  if (!url) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.message.toast.5f0ea438d0", { defaultValue: "File not available on this device." }) : ('File not available on this device.'))); return; }
  const el = document.createElement('a');
  el.href = url; if (download) el.download = a.filename || flMsg('ui.nb.file_default', null, "file"); else el.target = '_blank';
  document.body.appendChild(el); el.click(); el.remove();
};

function _renderNotebookEntryHtml(e, ctx) {
  // Quill output looks like "<p>…</p>"; legacy plain-text entries don't.
  // Render Quill HTML directly; escape + line-break plain text.
  const raw = e.body || '';
  const looksLikeHtml = /^\s*<(p|ul|ol|h\d|blockquote|pre|div|strong|em)/i.test(raw);
  const body = looksLikeHtml
    ? _sanitizeNotebookHtml(raw)
    : (typeof _nbTagText === 'function' ? _nbTagText : (x => x))(esc(raw).replace(/\n/g, '<br>'));
  const attachments = (e.attachments || []).map(a => {
    if (a.type && a.type.startsWith('image/')) {
      return `<a href="#" onclick="event.preventDefault();openNotebookAttachment('${escJsAttr(e.id)}','${escJsAttr(a.id)}',false)" rel="noopener" title="${esc(a.filename)} (${(a.size/1024).toFixed(0)} KB)" style="display:inline-block">
        <img data-nb-thumb="${esc(e.id)}|${esc(a.id)}" src="${a.dataUrl ? esc(a.dataUrl) : ''}" alt="${esc(a.filename)}" style="max-width:140px;max-height:140px;object-fit:cover;border:1px solid var(--border);border-radius:6px;display:block">
      </a>`;
    }
    return `<a href="#" onclick="event.preventDefault();openNotebookAttachment('${escJsAttr(e.id)}','${escJsAttr(a.id)}',false)" style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:12px;color:var(--primary);text-decoration:none">
      ${flFileIconHtml(a.filename, a.type)}
      <span>${esc(a.filename)}</span>
      <span style="color:var(--text-muted)">${(a.size/1024).toFixed(0)} KB</span>
    </a>`;
  }).join('');
  const when = (ts) => (typeof shortDateTime === 'function' ? shortDateTime(ts) : shortDate(ts));
  const r = _nbRetraction(e);
  const action = (!r && _nbCanRetract(e))
    ? `<button class="btn btn-secondary btn-sm btn-mini" style="padding:2px 8px;font-size:11px" onclick="retractNotebookEntryUI('${escJsAttr(e.id)}')" title="${flMsg('ui.nb.retract_tip', null, "Mark this note as withdrawn. It stays in the notebook, struck through, with your reason.")}">${flMsg('ui.nb.retract_btn', null, "Retract")}</button>`
    : '';
  // A retracted note keeps its content in place (that is the point of a
  // retraction), struck through and dimmed, under who withdrew it and why.
  const struck = r ? 'text-decoration:line-through;text-decoration-color:var(--text-muted);opacity:.6;' : '';
  const banner = r
    ? `<div class="nb-retracted" style="font-size:12px;line-height:1.45;color:var(--text);background:var(--bg-soft);border-left:3px solid var(--text-muted);border-radius:4px;padding:6px 10px;margin-bottom:8px">
        <strong>${flMsg('ui.nb.retracted', null, "Retracted")}</strong> ${flMsg('ui.nb.by', null, "by")} ${esc(_nbWho(r.by) || '—')} · ${esc(when(r.at))}${r.reason ? `<div style="color:var(--text-muted);white-space:pre-wrap">${esc(r.reason)}</div>` : ''}
      </div>`
    : '';
  return `<div class="notebook-entry${r ? ' is-retracted' : ''}" data-note-id="${esc(e.id)}" data-row-id="${esc(e.id)}" style="border-top:1px solid var(--border);padding:14px 0;display:flex;gap:14px">
    <div style="flex:1;min-width:0">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <div style="font-size:11.5px;color:var(--text-muted)">${typeof _nbOwnerChipHtml === 'function' ? _nbOwnerChipHtml(e, ctx) : ''}<strong style="color:var(--text)">${esc(_nbWho(e.author) || '—')}</strong> · ${when(e.ts)}</div>
        ${action}
      </div>
      ${banner}
      ${body ? `<div style="font-size:13px;line-height:1.5;white-space:pre-wrap;color:var(--text);${struck}margin-bottom:${attachments ? '10px' : '0'}">${body}</div>` : ''}
      ${attachments ? `<div style="display:flex;flex-wrap:wrap;gap:8px;${r ? 'opacity:.6' : ''}">${attachments}</div>` : ''}
    </div>
  </div>`;
}

// ---- Retraction ---------------------------------------------------------
// A note is signed with the account's email; on screen it reads as the person, as everywhere else (OOS drill, 29 Nov:
// "synctest-sandbox+team-author@example.com" over Dan's root-cause note). The stored author stays the email.
function _nbWho(x) {
  const s = String(x || '');
  if (!/@/.test(s) || typeof flNameForAccount !== 'function') return s;
  try { return flNameForAccount(s) || s; } catch (_) { return s; }
}
function _nbRetraction(e) {
  const r = e && e.retracted;
  return (r && typeof r === 'object') ? r : null;
}
// Author or workspace owner. In Free (no cloud account) the device has one
// user, who wrote every note.
function _nbCanRetract(e) {
  if (!e || _nbRetraction(e)) return false;
  const pro = (typeof window !== 'undefined' && window.__pro && typeof window.__pro.getCurrentUser === 'function') ? window.__pro.getCurrentUser() : null;
  if (!pro || !pro.email) return true;
  if (pro.role === 'viewer') return false;
  if (pro.role === 'owner') return true;
  return String(e.author || '').toLowerCase() === String(pro.email).toLowerCase();
}
// Mark a note as retracted. Permanent; returns false when refused.
function retractNotebookEntry(id, reason) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return false;
  const e = (db.notebookEntries || []).find(x => x && x.id === id);
  const why = String(reason || '').trim();
  if (!e || !why || !_nbCanRetract(e)) return false;
  e.retracted = { at: now(), by: (typeof _currentActor === 'function') ? _currentActor() : 'user', reason: why };
  e.updatedAt = now();
  if (typeof _audit === 'function') _audit('update', 'note', id, flMsg('ui.nb.audit_retract', { p0: e.entityType, p1: why }, "Note retracted on {{p0}}: {{p1}}"));
  saveDB();
  if (typeof _proHook === 'function') _proHook('notebookEntry', 'update', e);
  return true;
}
function retractNotebookEntryUI(id) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const e = (db.notebookEntries || []).find(x => x && x.id === id);
  if (!e || !_nbCanRetract(e)) return;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.dialog.modal.04201bff92", { defaultValue: "Retract note" }) : ('Retract note')), `
    <p style="margin:0 0 10px;font-size:13px;line-height:1.55">${flMsg('ui.nb.retract_intro', null, "The note stays in the notebook, struck through, with your name, the time and the reason below. A retraction can't be undone; to restate something, add a new note.")}</p>
    <div class="form-group">
      <label for="nb-retract-reason">${flMsg('ui.cost.modal_reason', null, "Reason")}</label>
      <textarea id="nb-retract-reason" rows="3" maxlength="500" placeholder="${flMsg('ui.nb.reason_ph', null, "e.g. Wrong batch referenced; see the note of 14 Oct")}" style="width:100%"></textarea>
      <div id="nb-retract-msg" style="font-size:11.5px;color:var(--danger);margin-top:4px"></div>
    </div>`, () => {
    const el = document.getElementById('nb-retract-reason');
    const why = ((el && el.value) || '').trim();
    if (why.length < 3) {
      const m = document.getElementById('nb-retract-msg');
      if (m) m.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.text.assigned.5da0d84f95", { defaultValue: "Say why, in a few words. It is shown with the note." }) : ('Say why, in a few words. It is shown with the note.'));
      return false;
    }
    if (!retractNotebookEntry(id, why)) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.message.toast.3d2b76bbcf", { defaultValue: "Couldn’t retract this note." }) : ('Couldn’t retract this note.'))); return; }
    _refreshNotebook(e.entityType, e.entityId);
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.message.toast.d3d36c5d26", { defaultValue: "Note retracted." }) : ('Note retracted.')));
  }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.dialog.modal.04201bff92", { defaultValue: "Retract note" }) : ('Retract note')));
  setTimeout(() => { const el = document.getElementById('nb-retract-reason'); if (el) el.focus(); }, 30);
}

// HTML sanitizer for note bodies, run every time a note is shown (a body syncs to
// teammates and arrives in imports, so it is never trusted). An ALLOWLIST: the note is
// rebuilt from Quill's own formats — paragraphs, h1–h6, bold / italic / underline /
// strike, lists, quotes, code blocks, links — into a fresh inert tree. Anything else is
// unwrapped (its text stays); script / style / svg / math / template and the like go
// with their content. Links keep http(s) / mailto / # / relative targets only. The
// QA sweep of 2026-10-12 replaced a blocklist that let <base>, <link>, SVG <animate>
// href swaps, " javascript:" with a leading space and parse-differential tricks through.
// Also normalizes Quill 2.x's list format (an <ol> whose <li>s carry data-list="bullet")
// into standard <ul>/<ol>, so the rendering outside the editor matches browser defaults.
const _NB_ALLOWED_TAGS = new Set(['P', 'BR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'STRONG', 'B', 'EM', 'I', 'U', 'S',
  'STRIKE', 'DEL', 'INS', 'SUB', 'SUP', 'OL', 'UL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE', 'DIV', 'SPAN', 'A', 'HR']);
const _NB_DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'SVG', 'MATH', 'IFRAME', 'FRAME', 'FRAMESET',
  'OBJECT', 'EMBED', 'APPLET', 'TITLE', 'TEXTAREA', 'SELECT', 'OPTION', 'XMP', 'NOEMBED', 'NOFRAMES', 'PLAINTEXT',
  'HEAD', 'META', 'LINK', 'BASE', 'BUTTON', 'INPUT', 'IMG', 'VIDEO', 'AUDIO', 'SOURCE', 'PICTURE', 'CANVAS', 'PORTAL']);
function _nbSafeHref(v) {
  // Browsers drop tabs / newlines and leading control or space characters in a URL.
  const u = String(v || '').replace(/[\u0000-\u0020\u007f-\u009f]/g, '');
  if (!u) return '';
  if (/^(https?:|mailto:)/i.test(u) || /^[#/?]/.test(u)) return String(v).trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(u) ? '' : String(v).trim();   // any other scheme: dropped
}
function _sanitizeNotebookHtml(html) {
  const src = new DOMParser().parseFromString('<!doctype html><body>' + String(html || ''), 'text/html').body;
  const out = document.implementation.createHTMLDocument('');
  const root = out.createElement('div');
  const copy = (from, to) => {
    for (const n of Array.from(from.childNodes)) {
      if (n.nodeType === 3) { to.appendChild(out.createTextNode(n.nodeValue)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName.toUpperCase();
      if (_NB_DROP_TAGS.has(tag) || n.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
      if (n.classList && n.classList.contains('ql-ui')) continue;          // Quill's internal UI spans
      if (!_NB_ALLOWED_TAGS.has(tag)) { copy(n, to); continue; }           // unwrap, keep the text
      const el = out.createElement(tag.toLowerCase());
      if (tag === 'A') {
        const href = _nbSafeHref(n.getAttribute('href'));
        const rec = /^#rec\/([A-Za-z]+)\/([^/\s]+)$/.exec(href || '');
        if (rec) { el.setAttribute('href', '#'); el.setAttribute('class', 'nb-rec'); el.setAttribute('data-rec-type', rec[1]); el.setAttribute('data-rec-id', decodeURIComponent(rec[2])); el.setAttribute('data-return-flash', ''); }
        else if (href) { el.setAttribute('href', href); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
      }
      if (tag === 'LI' && n.getAttribute('data-list')) el.setAttribute('data-list', n.getAttribute('data-list') === 'bullet' ? 'bullet' : 'ordered');
      const cls = (n.getAttribute('class') || '').split(/\s+/).filter(c => /^ql-[a-z0-9-]+$/i.test(c)).join(' ');
      if (cls && !el.getAttribute('class')) el.setAttribute('class', cls);
      copy(n, el);
      to.appendChild(el);
    }
  };
  copy(src, root);
  _nbTagify(root, out);
  // Walk each <ol>; if all its <li>s are bullets, convert to <ul>. Otherwise leave it
  // alone (mixed lists are rare in practice).
  root.querySelectorAll('ol').forEach(ol => {
    const lis = Array.from(ol.children).filter(c => c.tagName === 'LI');
    if (!lis.length) return;
    const allBullet = lis.every(li => li.getAttribute('data-list') === 'bullet');
    if (allBullet) {
      const ul = out.createElement('ul');
      lis.forEach(li => { li.removeAttribute('data-list'); ul.appendChild(li); });
      ol.replaceWith(ul);
    } else {
      lis.forEach(li => li.removeAttribute('data-list'));
    }
  });
  return root.innerHTML;
}

async function _onNotebookFilesPicked(inp) {
  const msg = document.getElementById('nb-files-msg');
  if (msg) msg.textContent = '';
  const files = Array.from(inp.files || []);
  for (const file of files) {
    if (_pendingNoteAttachments.length >= NOTEBOOK_MAX_FILES_PER_ENTRY) {
      if (msg) msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.text.assigned.88648b18f1", { defaultValue: "Limit of {{p0}} files reached.", p0: NOTEBOOK_MAX_FILES_PER_ENTRY }) : (`Limit of ${NOTEBOOK_MAX_FILES_PER_ENTRY} files reached.`));
      break;
    }
    if (!NOTEBOOK_ACCEPT_TYPES.test(file.type)) {
      if (msg) msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.text.assigned.57d2583ea2", { defaultValue: "\"{{p0}}\" skipped — only images and PDFs are accepted.", p0: file.name }) : (`"${file.name}" skipped — only images and PDFs are accepted.`));
      continue;
    }
    if (file.size > NOTEBOOK_MAX_FILE_SIZE) {
      if (msg) msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.text.assigned.f26c29e862", { defaultValue: "\"{{p0}}\" skipped — too large (max {{p1}} MB).", p0: file.name, p1: (NOTEBOOK_MAX_FILE_SIZE/1024/1024).toFixed(0) }) : (`"${file.name}" skipped — too large (max ${(NOTEBOOK_MAX_FILE_SIZE/1024/1024).toFixed(0)} MB).`));
      continue;
    }
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      _pendingNoteAttachments.push({
        id: uid(),
        filename: file.name,
        type: file.type,
        size: file.size,
        dataUrl,
        uploadedAt: now(),
        addedBy: (typeof flFileAddedBy === 'function') ? flFileAddedBy() : null,
      });
    } catch {
      if (msg) msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.text.assigned.f49d4ea0bb", { defaultValue: "Couldn't read \"{{p0}}\".", p0: file.name }) : (`Couldn't read "${file.name}".`));
    }
  }
  inp.value = '';   // allow re-picking same file
  _renderNotebookModalPreviews();
}

// Drop files anywhere on the open composer (build 32q). Same checks as the
// Attach button: _onNotebookFilesPicked takes anything with a .files list.
function _nbDragOver(ev) {
  if (!ev.dataTransfer || ![...(ev.dataTransfer.types || [])].includes('Files')) return;
  ev.preventDefault();
  document.getElementById('nb-expanded')?.classList.add('nb-drop');
}
function _nbDragLeave(ev) {
  const box = document.getElementById('nb-expanded');
  if (box && !box.contains(ev.relatedTarget)) box.classList.remove('nb-drop');
}
function _nbDrop(ev) {
  document.getElementById('nb-expanded')?.classList.remove('nb-drop');
  if (!ev.dataTransfer || !ev.dataTransfer.files || !ev.dataTransfer.files.length) return;
  ev.preventDefault();
  // A drop on the text itself: Quill's uploader already handed its PNG / JPEG
  // files over (see the uploader handler above); take the rest (PDFs) here.
  let files = [...ev.dataTransfer.files];
  if (ev.target && ev.target.closest && ev.target.closest('.ql-editor')) files = files.filter(f => !/^image\/(png|jpeg)$/.test(f.type));
  if (files.length) _onNotebookFilesPicked({ files, value: '' });
}

function _renderNotebookModalPreviews() {
  const wrap = document.getElementById('nb-preview');
  if (!wrap) return;
  wrap.innerHTML = _pendingNoteAttachments.map((a, i) => {
    const thumb = a.type.startsWith('image/')
      ? `<img src="${esc(a.dataUrl)}" alt="" style="max-width:80px;max-height:80px;object-fit:cover;border-radius:4px;display:block">`
      : `<div style="width:80px;height:80px;display:flex;align-items:center;justify-content:center;background:var(--dk-raised, #f1f5f9);border-radius:4px;font-size:11px;font-weight:600;color:var(--danger)">PDF</div>`;
    return `<div style="position:relative;border:1px solid var(--border);border-radius:6px;padding:4px;background:var(--dk-surface, #fff)">
      ${thumb}
      <div style="font-size:10px;color:var(--text-muted);margin-top:4px;max-width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(a.filename)}">${esc(a.filename)}</div>
      <button onclick="_removeNotebookPendingAttachment(${i})" style="position:absolute;top:-6px;right:-6px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:50%;width:20px;height:20px;cursor:pointer;font-size:11px;line-height:1;padding:0" title="${flMsg('ui.test.remove', null, "Remove")}"><span class="fl-cross" aria-hidden="true"></span></button>
    </div>`;
  }).join('');
}

function _removeNotebookPendingAttachment(idx) {
  _pendingNoteAttachments.splice(idx, 1);
  _renderNotebookModalPreviews();
  const msg = document.getElementById('nb-files-msg');
  if (msg) msg.textContent = '';
}


// ============================================================
// 35u (Jun, 12 Dec): the notebook as a lab notebook without a page of its own.
//  · A project's Notebook shows This project / All records: the notes of its formulas, batches, samples and
//    test reports in one timeline, each with its record's chip.
//  · The composer: Start from (Observation / Result / Next step), @ links a record, # adds a tag.
//  · Activity, filtered to Notebook entry, reads as the workspace's notebook (js/views/audit.js).
// Nothing new is stored: a link is an <a href="#rec/<type>/<id>"> in the body and a tag is #word in its
// text, so sync, Trash, retraction and the server's rules are as before. Team: only what this device holds
// is offered or shown (a wall's records and their notes never reach it), and writing stays notebook.write.
// ============================================================
const _NB_STARTS = [['obs', flMsg('ui.nb.start_obs', null, "Observation")], ['res', flMsg('ui.test.col_result', null, "Result")], ['next', flMsg('ui.nb.start_next', null, "Next step")], ['all', flMsg('ui.nb.start_all', null, "All three")]];
const _NB_KINDS = [   // [type, db collection, label]
  ['formulation', 'formulations', flMsg('ui.col.formula', null, "Formula")], ['batch', 'batches', flMsg('ui.col.batch', null, "Batch")], ['sample', 'samples', flMsg('ui.col.sample', null, "Sample")],
  ['testResult', 'testResults', flMsg('ui.test.test_report_lc', null, "Test report")], ['ingredient', 'ingredients', flMsg('ui.col.ingredient', null, "Ingredient")], ['lot', 'lots', flMsg('ui.col.lot', null, "Lot")],
  ['project', 'projects', flMsg('ui.col.project', null, "Project")], ['equipment', 'equipment', flMsg('ui.col.equipment', null, "Equipment")],
];
const _NB_COLL = Object.fromEntries(_NB_KINDS.map(k => [k[0], k[1]]));

function _nbRec(type, id) {
  const coll = _NB_COLL[type];
  return coll ? (db[coll] || []).find(r => r && r.id === id) || null : null;
}
// What a record is called in a link: its UID (a lot: its lot number).
function _nbRecRef(type, r) {
  if (!r) return '';
  if (type === 'lot') return String(r.lotNumber || r.uid || '');
  return String(r.uid || r.name || '');
}
function _nbRecName(type, r) {
  if (!r) return '';
  if (type === 'lot') { const i = (db.ingredients || []).find(x => x && x.id === r.ingredientId); return i ? (i.name || '') : ''; }
  if (type === 'batch' || type === 'sample') {
    if (r.name && r.name !== r.uid) return r.name;
    const f = (db.formulations || []).find(x => x && x.id === r.formulationId); return f ? (f.name || '') : '';
  }
  if (type === 'testResult') return r.reportName || r.name || '';
  return r.name && r.name !== r.uid ? r.name : '';
}

// ---- @ record links -----------------------------------------------------
let _nbMention = null;   // { at, q, items, sel } while the list is open
function _nbMentionCands(q) {
  const s = String(q || '').toLowerCase();
  if (!s) return [];
  const starts = [], has = [];
  for (const [type, coll, label] of _NB_KINDS) {
    for (const r of (db[coll] || [])) {
      if (!r || !r.id) continue;
      const ref = _nbRecRef(type, r);
      if (!ref) continue;
      const name = _nbRecName(type, r);
      const a = ref.toLowerCase(), b = String(name).toLowerCase();
      if (a.startsWith(s)) starts.push({ type, id: r.id, ref, name, label });
      else if (a.includes(s) || b.includes(s)) has.push({ type, id: r.id, ref, name, label });
      if (starts.length >= 8) break;
    }
    if (starts.length >= 8) break;
  }
  return starts.concat(has).slice(0, 8);
}
function _nbMentionWire(q) {
  if (!q || !q.root) return;
  const check = () => {
    const sel = q.getSelection();
    if (!sel || sel.length) { _nbMentionHide(); return; }
    const before = q.getText(Math.max(0, sel.index - 41), Math.min(sel.index, 41));
    const m = /(^|\s)@([^\s@]{1,40})$/.exec(before);
    if (!m) { _nbMentionHide(); return; }
    const items = _nbMentionCands(m[2]);
    if (!items.length) { _nbMentionHide(); return; }
    _nbMention = { at: sel.index - m[2].length - 1, q: m[2], items, sel: 0 };
    _nbMentionDraw(q);
  };
  q.on('text-change', (d, o, src) => { if (src === 'user') setTimeout(check, 0); });   // after Quill has moved the caret
  q.on('selection-change', (r) => { if (!r) setTimeout(() => { if (!document.activeElement || !document.activeElement.closest('#nb-mention')) _nbMentionHide(); }, 150); });
  // Capture, so the list answers before Quill turns Enter into a new line.
  q.root.addEventListener('keydown', (ev) => {
    if (!_nbMention) return;
    const n = _nbMention.items.length;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { _nbMention.sel = (_nbMention.sel + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n; _nbMentionDraw(q); }
    else if (ev.key === 'Enter' || ev.key === 'Tab') { if (ev.metaKey || ev.ctrlKey) return; _nbMentionPick(_nbMention.sel); }
    else if (ev.key === 'Escape') _nbMentionHide();
    else return;
    ev.preventDefault(); ev.stopImmediatePropagation();
  }, true);
}
function _nbMentionDraw(q) {
  const box = document.getElementById('nb-mention'), wrap = document.getElementById('nb-expanded');
  if (!box || !wrap || !_nbMention) return;
  box.innerHTML = _nbMention.items.map((it, i) =>
    `<div class="nb-mention-item${i === _nbMention.sel ? ' on' : ''}" role="option" aria-selected="${i === _nbMention.sel}" onmousedown="event.preventDefault();_nbMentionPick(${i})"><span class="nb-mention-kind">${esc(it.label)}</span><span class="nb-mention-ref">${esc(it.ref)}</span>${it.name ? `<span class="nb-mention-name">${esc(it.name)}</span>` : ''}</div>`).join('');
  try {
    const b = q.getBounds(_nbMention.at), er = q.root.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    box.style.left = Math.max(0, Math.min(er.left - wr.left + b.left, wr.width - 280)) + 'px';
    box.style.top = (er.top - wr.top + b.top + b.height + 4) + 'px';
  } catch (_) {}
  box.hidden = false;
}
function _nbMentionHide() {
  _nbMention = null;
  const box = document.getElementById('nb-mention');
  if (box) { box.hidden = true; box.innerHTML = ''; }
}
function _nbMentionPick(i) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const q = _activeNotebookQuill, m = _nbMention, it = m && m.items[i];
  if (!q || !it) return;
  const text = '@' + it.ref;
  q.deleteText(m.at, m.q.length + 1, 'api');
  q.insertText(m.at, text, { link: '#rec/' + it.type + '/' + encodeURIComponent(it.id) }, 'api');
  q.insertText(m.at + text.length, ' ', { link: false }, 'api');
  q.setSelection(m.at + text.length + 1, 0, 'api');
  _nbMentionHide();
}

// ---- Start from -----------------------------------------------------------
function _nbInsertStart(kind) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const q = _activeNotebookQuill;
  if (!q) return;
  const all = { obs: [flMsg('ui.nb.start_obs', null, "Observation")], res: [flMsg('ui.test.col_result', null, "Result")], next: [flMsg('ui.nb.start_next', null, "Next step")], all: [flMsg('ui.nb.start_obs', null, "Observation"), flMsg('ui.test.col_result', null, "Result"), flMsg('ui.nb.start_next', null, "Next step")] }[kind];
  if (!all) return;
  const sel = q.getSelection(true);
  let i = sel ? sel.index : Math.max(0, q.getLength() - 1);
  if (i > 0 && q.getText(i - 1, 1) !== '\n') { q.insertText(i, '\n', 'user'); i++; }
  let caret = null;
  all.forEach((label, k) => {
    q.insertText(i, label + ':', { bold: true }, 'user'); i += label.length + 1;
    q.insertText(i, ' ', { bold: false }, 'user'); i += 1;
    if (caret === null) caret = i;
    if (k < all.length - 1) { q.insertText(i, '\n', 'user'); i++; }
  });
  q.setSelection(caret, 0, 'user');
}

// ---- # tags -----------------------------------------------------------------
const _NB_TAG_RE = /(^|[\s(>;])#([A-Za-z][\w-]{1,30})/g;
function _nbTagText(escapedHtml) {
  return String(escapedHtml).replace(_NB_TAG_RE, (m, pre, t) => `${pre}<a href="#" class="nb-tag" data-tag="${t}" data-return-flash>#${t}</a>`);
}
// Wrap #tags in the sanitized tree's text (not inside a link or code).
function _nbTagify(root, doc) {
  const walker = doc.createTreeWalker(root, 4);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  texts.forEach(t => {
    if (t.parentNode && t.parentNode.closest && t.parentNode.closest('a, pre, code')) return;
    const v = t.nodeValue || '';
    const re = new RegExp(_NB_TAG_RE.source, 'g');
    if (!re.test(v)) return;
    re.lastIndex = 0;
    const frag = doc.createDocumentFragment();
    let last = 0, m;
    while ((m = re.exec(v))) {
      const start = m.index + m[1].length;
      frag.appendChild(doc.createTextNode(v.slice(last, start)));
      const a = doc.createElement('a');
      a.setAttribute('href', '#'); a.setAttribute('class', 'nb-tag'); a.setAttribute('data-tag', m[2]); a.setAttribute('data-return-flash', '');
      a.textContent = '#' + m[2];
      frag.appendChild(a);
      last = start + m[2].length + 1;
    }
    frag.appendChild(doc.createTextNode(v.slice(last)));
    t.parentNode.replaceChild(frag, t);
  });
}
// A note's text, plain (search, Activity).
const _nbPlainCache = new Map();
function _nbPlainText(e) {
  if (!e) return '';
  const raw = String(e.body || ''), key = e.id + '|' + raw.length + '|' + (e.updatedAt || '');
  if (_nbPlainCache.has(key)) return _nbPlainCache.get(key);
  let t = raw;
  if (/<[a-z]/i.test(raw)) {
    try { const d = new DOMParser().parseFromString('<!doctype html><body>' + raw.replace(/<\/(p|h\d|li|blockquote|pre|div)>/gi, '$& '), 'text/html'); t = d.body.textContent || ''; } catch (_) {}
  }
  t = t.replace(/\s+/g, ' ').trim();
  if (_nbPlainCache.size > 2000) _nbPlainCache.clear();
  _nbPlainCache.set(key, t);
  return t;
}

// Clicks on a record link or a tag, wherever a note is shown.
if (typeof document !== 'undefined' && !window._nbLinkClicks) {
  window._nbLinkClicks = true;
  document.addEventListener('click', (ev) => {
    const a = ev.target && ev.target.closest ? ev.target.closest('a.nb-rec, a.nb-tag') : null;
    if (!a) return;
    ev.preventDefault();
    if (a.classList.contains('nb-tag')) { _nbOpenTag(a.getAttribute('data-tag')); return; }
    _nbOpenRecord(a.getAttribute('data-rec-type'), a.getAttribute('data-rec-id'));
  });
}
function _nbOpenRecord(type, id) {
  if (!_nbRec(type, id)) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.notebook.message.toast.ef064703fd", { defaultValue: "That record isn’t available here." }) : ('That record isn’t available here.'))); return; }
  if (typeof _navigateToAuditEntity === 'function') _navigateToAuditEntity(type, id);
}
// A tag opens Activity's notebook feed, searched for it.
// Documents › Notebook notes tile (39j; a sidebar item in 39i): every note you may see, newest first. Activity, notes only.
function openNotebookFeed() {
  if (typeof _auditFilter !== 'undefined') _auditFilter = { entityType: 'note', action: 'create', query: '', actor: '', scope: null };
  if (typeof navigate === 'function') navigate('audit');
}
function _nbOpenTag(tag) {
  if (!tag) return;
  if (typeof _auditFilter !== 'undefined') _auditFilter = { entityType: 'note', action: '', query: '#' + tag, actor: '', scope: null };
  if (typeof navigate === 'function') navigate('audit');
}

// ---- A project's notebook: This project / All records -------------------------
let _nbProjScope = 'all';
function _nbProjectRecords(pid) {
  const keys = new Set(['project:' + pid]);
  const fIds = new Set((db.formulations || []).filter(f => f && f.projectId === pid).map(f => f.id));
  fIds.forEach(id => keys.add('formulation:' + id));
  const bIds = new Set((db.batches || []).filter(b => b && fIds.has(b.formulationId)).map(b => b.id));
  bIds.forEach(id => keys.add('batch:' + id));
  const sIds = new Set((db.samples || []).filter(s => s && (fIds.has(s.formulationId) || bIds.has(s.batchId))).map(s => s.id));
  sIds.forEach(id => keys.add('sample:' + id));
  (db.testResults || []).forEach(t => { if (t && sIds.has(t.sampleId)) keys.add('testResult:' + t.id); });
  return keys;
}
function _nbEntriesFor(entityType, entityId) {
  if (entityType !== 'project' || _nbProjScope !== 'all') return getNotebookEntries(entityType, entityId);
  const keys = _nbProjectRecords(entityId);
  return (db.notebookEntries || [])
    .filter(e => e && keys.has(e.entityType + ':' + e.entityId))
    .sort((a, b) => (b.ts || '').localeCompare(a.ts || ''));
}
function _nbChipCtx(entityType, entityId) {
  return entityType === 'project' && _nbProjScope === 'all' ? { type: entityType, id: entityId } : null;
}
function _nbOwnerChipHtml(e, ctx) {
  if (!ctx || (e.entityType === ctx.type && e.entityId === ctx.id)) return ctx ? `<span class="nb-chip nb-chip-own">${flMsg('ui.col.project', null, "Project")}</span>` : '';
  const r = _nbRec(e.entityType, e.entityId);
  return `<a href="#" class="nb-rec nb-chip" data-rec-type="${esc(e.entityType)}" data-rec-id="${esc(e.entityId)}" data-return-flash>${esc(_nbRecRef(e.entityType, r) || e.entityType)}</a>`;
}
function _nbProjScopeHtml(entityType, entityId) {
  if (entityType !== 'project') return '';
  const b = (v, l) => `<button type="button" class="fl-seg${_nbProjScope === v ? ' on' : ''}" data-v="${v}" onclick="_nbSetProjScope('${escJsAttr(entityId)}','${v}')">${l}</button>`;
  return `<span class="fl-seg-group sm nb-scope" role="group" aria-label="${flMsg('ui.nb.notes_shown_aria', null, "Notes shown")}">${b('own', flMsg('ui.proj.this_project', null, "This project"))}${b('all', flMsg('ui.nb.all_records', null, "All records"))}</span>`;
}
function _nbSetProjScope(pid, v) {
  _nbProjScope = v === 'own' ? 'own' : 'all';
  document.querySelectorAll(`#notebook-card-project-${CSS.escape(pid)} .nb-scope .fl-seg`).forEach(x => x.classList.toggle('on', x.dataset.v === _nbProjScope));
  _refreshNotebook('project', pid);
}
