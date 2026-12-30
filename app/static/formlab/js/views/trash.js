// ============================================================
// TRASH — restore or permanently delete soft-deleted items.
// Items move to db.trash[] when their delete*() function runs.
// ============================================================

const _TRASH_TYPE_LABELS = {
  ingredient:  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.8b5f58c721", { defaultValue: "Ingredient" }) : ('Ingredient')),
  formulation: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.02a597af60", { defaultValue: "Formula" }) : ('Formula')),
  project:     (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.8ad671a401", { defaultValue: "Project" }) : ('Project')),
  batch:       (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.0e1f159950", { defaultValue: "Batch" }) : ('Batch')),
  sample:      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.6091ac46e7", { defaultValue: "Sample" }) : ('Sample')),
  template:    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.5a204815fa", { defaultValue: "Test Panel" }) : ('Test Panel')),
  parameter:   (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.7951741acc", { defaultValue: "Test Method" }) : ('Test Method')),
  equipment:   (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.b07bd55d0b", { defaultValue: "Equipment" }) : ('Equipment')),
  testResult:  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.614eb07e44", { defaultValue: "Test Report" }) : ('Test Report')),
  supplier:    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.8acd9d2ad4", { defaultValue: "Supplier" }) : ('Supplier')),
  lot:         (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.33ec6b2581", { defaultValue: "Lot" }) : ('Lot')),
  doeDesign:   (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.eb056be873", { defaultValue: "DOE Design" }) : ('DOE Design')),
  procedureTemplate: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.81162c1f09", { defaultValue: "Step Preset" }) : ('Step Preset')),
  attachment:  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.dd53a70fdf", { defaultValue: "Test Report File" }) : ('Test Report File')),
  file:        (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.485d36daf7", { defaultValue: "File" }) : ('File')),
  notebookEntry: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.object.27b8046f36", { defaultValue: "Note" }) : ('Note')),
};
// Irregular plurals only; everything else takes an "s" ("Batchs" was the old bug).
const _TRASH_TYPE_PLURALS = { batch: 'Batches', equipment: 'Equipment' };
function _trashTypeLabel(type, n) {
  const one = _TRASH_TYPE_LABELS[type] || type;
  return n === 1 ? one : (_TRASH_TYPE_PLURALS[type] || one + 's');
}

// Cloud trash loads async (a pull replaces db.trash after open). Track whether
// that first pull has completed so we can show "Loading…" instead of flashing
// "Trash is empty" before a large trash arrives.
let _trashLoadedOnce = false;

// Finding things: one time-ordered list by default (a big trash grouped by type
// hides "what did I just delete?"), a By type view, and search + type + age
// filters that both views honour. The view choice is remembered per device.
const _TRASH_WHEN = [['', 'Deleted any time'], ['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['old30', 'Older than 30 days']];
let _trashQ = '', _trashTypeSel = '', _trashWhen = '';
let _trashView = (() => { try { return localStorage.getItem('formlab_trash_view') === 'type' ? 'type' : 'list'; } catch (_) { return 'list'; } })();
let _trashCtx = null;
let _trashSearchTimer = null;

function _trashItemDisplayName(type, item) {
  if (!item) return '(unknown)';
  if (type === 'file') return item.filename || item.name || '(file)';
  if (type === 'notebookEntry') {
    const txt = String(item.body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return txt ? (txt.length > 60 ? txt.slice(0, 60) + '…' : txt) : 'Note';
  }
  if (type === 'lot') return item.lotNumber || item.uid || item.id || '(lot)';
  if (type === 'attachment') return item.fileName || '(file)';
  return item.name || item.description || item.uid || item.id || '(unnamed)';
}

// Sort accessor for the trash tables ('trash' = per-type groups, 'trash-all' =
// the time-ordered list).
function _trashSortAccessor(e, col) {
  if (col === 'uid')       return (e.item && e.item.uid) || '';
  if (col === 'name')      return _trashItemDisplayName(e.type, e.item);
  if (col === 'deletedAt') return e.deletedAt || '';
  if (col === 'cascade')   return (e.children || []).length;
  if (col === 'type')      return _trashTypeLabel(e.type, 1);
  if (col === 'deletedBy') return e.deletedBy || '';
  return '';
}

// Everything a search should find an entry by, including the records that
// cascaded with it (so a lot number finds the ingredient it was deleted with).
function _trashHaystack(e) {
  const parts = [_trashItemDisplayName(e.type, e.item), e.item && e.item.uid, _trashTypeLabel(e.type, 1), e.deletedBy];
  (e.children || []).forEach(c => { if (c && c.item) parts.push(_trashItemDisplayName(c.type, c.item), c.item.uid); });
  return parts.filter(Boolean).join(' ').toLowerCase();
}
function _trashFiltered(entries) {
  const words = _trashQ.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const nowMs = Date.now();
  return entries.filter(e => {
    if (_trashTypeSel && e.type !== _trashTypeSel) return false;
    if (_trashWhen) {
      const t = Date.parse(e.deletedAt || '');
      const days = isFinite(t) ? (nowMs - t) / 86400000 : Infinity;
      if (_trashWhen === 'old30' ? !(days > 30) : !(days <= Number(_trashWhen))) return false;
    }
    if (words.length) { const h = _trashHaystack(e); if (!words.every(w => h.includes(w))) return false; }
    return true;
  });
}

function _trashActionsHtml(e) {
  const cascade = (e.children || []).length;
  const restoreTitle = cascade ? `Restore this item and its ${cascade} related record${cascade === 1 ? '' : 's'}` : 'Restore to the original list';
  return [
    _trashCtx.canRestore ? `<button class="btn btn-secondary btn-sm" onclick="restoreTrashAndRefresh('${e.trashId}')" title="${restoreTitle}"><span class="fl-ar fl-undo"></span> Restore</button>` : '',
    _trashCtx.canPurge ? (_trashCtx.purgeBlock
      ? `<button class="btn btn-danger btn-sm" disabled data-tip="${esc(_trashCtx.purgeBlock)}">✕ Delete permanently</button>`
      : `<button class="btn btn-danger btn-sm" onclick="confirmPermanentlyDelete('${e.trashId}')" title="Permanently delete; this cannot be undone">✕ Delete permanently</button>`) : '',
  ].join(' ') || '<span style="color:var(--text-muted);font-size:12px">View only</span>';
}
// RD1 (0152): what still points to a restricted project in Trash. Deleting it for good asks what happens
// to these; Trash never empties it by itself while there are any.
function _rd1Records(projectId) {
  const formulas = (db.formulations || []).filter(f => f && f.projectId === projectId);
  const designs = (db.doeDesigns || []).filter(d => d && d.projectId === projectId);
  const notes = typeof getNotebookEntries === 'function' ? (getNotebookEntries('project', projectId) || []) : [];
  return { formulas, designs, notes, total: formulas.length + designs.length + notes.length };
}
function _rd1Kept(entries) {
  return (entries || []).filter(e => e && e.type === 'project' && e.item && e.item.restricted === true && _rd1Records(e.item.id).total > 0);
}
function _trashNameHtml(e) {
  const kids = e.children || [];
  const rd1 = _rd1Kept([e]).length ? ' <span class="trash-rd1" title="Its records stay hidden. Delete it on its own to choose what happens to them.">Restricted · never emptied automatically while records point to it</span>' : '';
  if (!kids.length) return esc(_trashItemDisplayName(e.type, e.item)) + rd1;
  const tip = kids.slice(0, 8).map(c => `${_trashTypeLabel(c.type, 1)}: ${_trashItemDisplayName(c.type, c.item)}`).join('\n') + (kids.length > 8 ? `\n+${kids.length - 8} more` : '');
  return `${esc(_trashItemDisplayName(e.type, e.item))} <span title="${esc(tip)}" style="color:var(--text-muted);font-size:11px;cursor:help">+${kids.length} related</span>${rd1}`;
}
function _trashTypeChip(type) {
  return `<span style="display:inline-block;font-size:11px;font-weight:600;padding:1px 8px;border-radius:9999px;background:var(--dk-band, #eef2f7);color:var(--dk-text-2, #334155);white-space:nowrap">${esc(_trashTypeLabel(type, 1))}</span>`;
}
const _trashTh = (view, col, label) => (typeof thSort === 'function') ? thSort(view, col, label) : `<th>${label}</th>`;

function _trashListHtml(items) {
  const cloud = _trashCtx.cloud;
  const sorted = (typeof sortData === 'function') ? sortData(items, 'trash-all', _trashSortAccessor) : items;
  const rows = sorted.map(e => `<tr data-row-id="${esc(e.trashId)}">
      <td style="white-space:nowrap">${esc(typeof shortDateTime === 'function' ? shortDateTime(e.deletedAt) : shortDate(e.deletedAt))}</td>
      <td>${_trashTypeChip(e.type)}</td>
      <td>${esc((e.item && e.item.uid) || '—')}</td>
      <td>${_trashNameHtml(e)}</td>
      ${cloud ? `<td>${esc(e.deletedBy || '—')}</td>` : ''}
      <td style="text-align:right;white-space:nowrap">${_trashActionsHtml(e)}</td>
    </tr>`).join('');
  return `<div class="card"><div class="table-wrap">
    <table id="trash-table-all" class="fl-band">
      <thead><tr>${_trashTh('trash-all', 'deletedAt', 'Deleted')}${_trashTh('trash-all', 'type', 'Type')}${_trashTh('trash-all', 'uid', 'ID')}${_trashTh('trash-all', 'name', 'Name')}${cloud ? _trashTh('trash-all', 'deletedBy', 'Deleted by') : ''}<th style="text-align:right">Actions</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div></div>`;
}

function _trashGroupsHtml(items) {
  const cloud = _trashCtx.cloud;
  const byType = {};
  for (const e of items) (byType[e.type] ||= []).push(e);
  const types = Object.keys(byType).sort((x, y) => _trashTypeLabel(x, 2).localeCompare(_trashTypeLabel(y, 2)));
  _trashCtx.groupTypes = types;
  return types.map(type => {
    const list = (typeof sortData === 'function') ? sortData(byType[type], 'trash', _trashSortAccessor) : byType[type];
    const rows = list.map(e => `<tr data-row-id="${esc(e.trashId)}">
        <td>${esc((e.item && e.item.uid) || '—')}</td>
        <td>${_trashNameHtml(e)}</td>
        <td style="white-space:nowrap">${esc(typeof shortDateTime === 'function' ? shortDateTime(e.deletedAt) : shortDate(e.deletedAt))}</td>
        ${cloud ? `<td>${esc(e.deletedBy || '—')}</td>` : ''}
        <td style="text-align:right;white-space:nowrap">${_trashActionsHtml(e)}</td>
      </tr>`).join('');
    return `<div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2>${esc(_trashTypeLabel(type, byType[type].length))} (${byType[type].length})</h2></div>
      <div class="table-wrap">
        <table id="trash-table-${type}" class="fl-band">
          <thead><tr>${_trashTh('trash', 'uid', 'ID')}${_trashTh('trash', 'name', 'Name')}${_trashTh('trash', 'deletedAt', 'Deleted')}${cloud ? _trashTh('trash', 'deletedBy', 'Deleted by') : ''}<th style="text-align:right">Actions</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
  }).join('');
}

// Re-render just the results (keeps the search box focused while typing).
function _trashRefreshResults() {
  const box = document.getElementById('trash-results');
  if (!box || !_trashCtx) return;
  const all = _trashCtx.entries;
  const items = _trashFiltered(all);
  const filtered = !!(_trashQ.trim() || _trashTypeSel || _trashWhen);
  const count = `<div style="font-size:12.5px;color:var(--text-muted);margin:0 2px 8px">${filtered ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.var.0cbf69bd90", { defaultValue: "Showing {{p0}} of {{p1}}", p0: items.length, p1: all.length }) : (`Showing ${items.length} of ${all.length}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.var.a1fc2e1ff0", { defaultValue: "{{p0}} item{{p1}}", p0: all.length, p1: all.length === 1 ? '' : 's' }) : (`${all.length} item${all.length === 1 ? '' : 's'}`))}${filtered ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.var.b918444eb7", { defaultValue: "· <a href=\"#\" onclick=\"_trashClearFilters();return false\" style=\"color:var(--primary)\">Clear filters</a>" }) : (` · <a href="#" onclick="_trashClearFilters();return false" style="color:var(--primary)">Clear filters</a>`)) : ''}</div>`;
  if (!items.length) {
    box.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.html.template.5fc1235f99", { defaultValue: "{{p0}}<div class=\"card\"><div class=\"card-body\" style=\"text-align:center;padding:36px;color:var(--text-muted)\">Nothing in Trash matches. <a href=\"#\" onclick=\"_trashClearFilters();return false\" style=\"color:var(--primary)\">Clear filters</a></div></div>", p0: count }) : (count + `<div class="card"><div class="card-body" style="text-align:center;padding:36px;color:var(--text-muted)">Nothing in Trash matches. <a href="#" onclick="_trashClearFilters();return false" style="color:var(--primary)">Clear filters</a></div></div>`));
    return;
  }
  box.innerHTML = count + (_trashView === 'type' ? _trashGroupsHtml(items) : _trashListHtml(items));
  if (typeof applyColConfig === 'function') {
    requestAnimationFrame(() => {
      if (_trashView === 'type') (_trashCtx.groupTypes || []).forEach(t => applyColConfig('trash-table-' + t, 'trash'));
      else applyColConfig('trash-table-all', 'trash-all');
    });
  }
}
function _trashOnSearch(v) {
  _trashQ = v || '';
  clearTimeout(_trashSearchTimer);
  _trashSearchTimer = setTimeout(_trashRefreshResults, 150);
}
function _trashSetFilter(which, v) {
  if (which === 'type') _trashTypeSel = v || '';
  if (which === 'when') _trashWhen = v || '';
  _trashRefreshResults();
}
function _trashSetView(v) {
  _trashView = v === 'type' ? 'type' : 'list';
  try { localStorage.setItem('formlab_trash_view', _trashView); } catch (_) {}
  document.querySelectorAll('[data-trash-view]').forEach(b => b.classList.toggle('on', b.dataset.trashView === _trashView));
  _trashRefreshResults();
}
function _trashClearFilters() {
  _trashQ = ''; _trashTypeSel = ''; _trashWhen = '';
  const s = document.getElementById('trash-search'); if (s) s.value = '';
  const t = document.getElementById('trash-type'); if (t) t.value = '';
  const w = document.getElementById('trash-when'); if (w) w.value = '';
  _trashRefreshResults();
}

function renderTrashView() {
  document.getElementById('page-title').textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.text.assigned.6bce1bf8dd", { defaultValue: "Trash" }) : ('Trash'));
  // Pro cloud: trash is the workspace's tombstoned rows — shared across members
  // and devices. Pull on open (throttled; pullTrash replaces db.trash + re-renders).
  let _cloud = false, _role = null;
  try {
    if (window.__pro && window.__pro.getCurrentUser) {
      const u = window.__pro.getCurrentUser();
      if (u && u.workspaceId) { _cloud = true; _role = u.role || null; }
    }
  } catch (_) {}
  if (_cloud) {
    try {
      if (!_trashLoadedOnce) {
        // First visit this session: await the pull, then re-render with the true
        // state — so a big trash doesn't flash "empty" before it loads.
        Promise.resolve(window.__pro?.refreshTrash?.()).catch(() => {}).then(() => {
          _trashLoadedOnce = true;
          if (typeof currentView !== 'undefined' && currentView === 'trash') renderTrashView();
        });
      } else {
        window.__pro?.refreshTrash?.();   // subsequent visits: background refresh (throttled)
      }
    } catch (_) { _trashLoadedOnce = true; }
  } else {
    _trashLoadedOnce = true;   // Free / local — db.trash is already authoritative
  }
  const canRestore = !_cloud || _role !== 'viewer';   // viewers are read-only
  // Permanent delete: the owner, and on Team anyone whose role empties the Trash (trash.purge: Lab manager). The
  // server allowed only the owner until 0254 (PURGE1, 19 Nov), so this page offered it to the owner alone.
  const canPurge   = !_cloud || _role === 'owner' || (Array.isArray(window.flMyCaps) && window.flMyCaps.includes('trash.purge'));
  // Merge trashed RECORDS (db.trash) with individually-trashed FILES (each lives
  // in its parent record's _trashedFiles[], surfaced as synthetic 'file' entries).
  const entries = (db.trash || []).concat(typeof _trashedFileEntries === 'function' ? _trashedFileEntries() : []);
  // Owner-only auto-empty (retention) selector, shown even when trash is empty.
  let retentionCtl = '';
  if (_cloud && _role === 'owner') {
    let _ret = null;
    try { _ret = window.__pro?.getTrashRetention ? window.__pro.getTrashRetention() : null; } catch (_) {}
    retentionCtl = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.var.64fc3c2ffc", { defaultValue: "<span style=\"font-size:12px;color:var(--text-muted);margin-right:4px\">Auto-empty:</span> <select onchange=\"_setTrashRetention(this.value)\" title=\"Automatically delete trashed items older than this (owner only)\" style=\"padding:6px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px;width:auto;background:var(--dk-surface, #fff);margin-right:8px\"> <option value=\"\"{{p0}}>Never</option> {{p1}} </select>", p0: _ret==null?' selected':'', p1: [30,90,365].map(d => `<option value="${d}"${_ret===d?' selected':''}>After ${d} days</option>`).join('') }) : (`<span style="font-size:12px;color:var(--text-muted);margin-right:4px">Auto-empty:</span>
      <select onchange="_setTrashRetention(this.value)" title="Automatically delete trashed items older than this (owner only)" style="padding:6px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px;width:auto;background:var(--dk-surface, #fff);margin-right:8px">
        <option value=""${_ret==null?' selected':''}>Never</option>
        ${[30,90,365].map(d => `<option value="${d}"${_ret===d?' selected':''}>After ${d} days</option>`).join('')}
      </select>`));
  }
  const purgeBlock = _trashPurgeBlockMsg();
  const emptyBtn = (entries.length && canPurge)
    ? (purgeBlock ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.var.b951e1b007", { defaultValue: "<button class=\"btn btn-danger\" disabled data-tip=\"{{p0}}\">⌦ Empty Trash</button>", p0: esc(purgeBlock) }) : (`<button class="btn btn-danger" disabled data-tip="${esc(purgeBlock)}">⌦ Empty Trash</button>`))
                  : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.ui.var.4fc0be4f23", { defaultValue: "<button class=\"btn btn-danger\" onclick=\"confirmEmptyTrash()\">⌦ Empty Trash</button>" }) : (`<button class="btn btn-danger" onclick="confirmEmptyTrash()">⌦ Empty Trash</button>`))) : '';
  document.getElementById('topbar-actions').innerHTML = (retentionCtl || emptyBtn)
    ? `<span style="display:inline-flex;align-items:center">${retentionCtl}${emptyBtn}</span>` : '';

  if (!entries.length) {
    const _loading = _cloud && !_trashLoadedOnce;   // pull still in flight
    document.getElementById('content').innerHTML = _loading
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.html.template.8b3b261e2c", { defaultValue: "<div class=\"card\"> <div class=\"card-body\" style=\"text-align:center;padding:48px;color:var(--text-muted)\"> <div style=\"margin-bottom:12px\"><img src=\"/icns-svg/formlab-logos/favicon-blue-animated.svg?v=f80d4624e9\" alt=\"\" style=\"width:40px;height:40px\" /></div> <div style=\"font-size:15px;font-weight:500;color:var(--text)\">Loading trash…</div> <div style=\"font-size:13px;margin-top:6px\">Fetching deleted items from your workspace.</div> </div> </div>" }) : (`<div class="card">
        <div class="card-body" style="text-align:center;padding:48px;color:var(--text-muted)">
          <div style="margin-bottom:12px"><img src="/icns-svg/formlab-logos/favicon-blue-animated.svg?v=f80d4624e9" alt="" style="width:40px;height:40px" /></div>
          <div style="font-size:15px;font-weight:500;color:var(--text)">Loading trash…</div>
          <div style="font-size:13px;margin-top:6px">Fetching deleted items from your workspace.</div>
        </div>
      </div>`))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.html.template.45ff5050d3", { defaultValue: "<div class=\"card\"> <div class=\"card-body\" style=\"text-align:center;padding:48px;color:var(--text-muted)\"> <div style=\"font-size:48px;margin-bottom:12px\">⌦</div> <div style=\"font-size:15px;font-weight:500;color:var(--text)\">Trash is empty</div> <div style=\"font-size:13px;margin-top:6px\">Deleted items show up here. From here you can restore them or remove them for good.</div> </div> </div>" }) : (`<div class="card">
        <div class="card-body" style="text-align:center;padding:48px;color:var(--text-muted)">
          <div style="font-size:48px;margin-bottom:12px">⌦</div>
          <div style="font-size:15px;font-weight:500;color:var(--text)">Trash is empty</div>
          <div style="font-size:13px;margin-top:6px">Deleted items show up here. From here you can restore them or remove them for good.</div>
        </div>
      </div>`));
    return;
  }

  _trashCtx = { cloud: _cloud, canRestore, canPurge, purgeBlock, entries };
  // A type filter that no longer exists (its last item was restored) falls back to all.
  if (_trashTypeSel && !entries.some(e => e.type === _trashTypeSel)) _trashTypeSel = '';
  const counts = {};
  entries.forEach(e => { counts[e.type] = (counts[e.type] || 0) + 1; });
  const typeOpts = Object.keys(counts).sort((x, y) => _trashTypeLabel(x, 2).localeCompare(_trashTypeLabel(y, 2)))
    .map(t => `<option value="${esc(t)}"${_trashTypeSel === t ? ' selected' : ''}>${esc(_trashTypeLabel(t, counts[t]))} (${counts[t]})</option>`).join('');
  const selStyle = 'padding:7px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px;width:auto;background:var(--dk-surface, #fff)';
  const viewBtn = (v, label) => `<button type="button" class="asm-toggle${_trashView === v ? ' on' : ''}" data-trash-view="${v}" onclick="_trashSetView('${v}')" style="white-space:nowrap">${label}</button>`;

  // No blue info banner above the list (Dan, 10 Dec): it restated the page. A blocked purge says why on the
  // disabled Delete / Empty Trash buttons (their data-tip).
  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.html.template.ba9f1664e5", { defaultValue: "<div style=\"display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px\"> <input id=\"trash-search\" type=\"search\" autocomplete=\"off\" value=\"{{p0}}\" oninput=\"_trashOnSearch(this.value)\" placeholder=\"Search by name, ID, type, lot number{{p1}}\" style=\"flex:1 1 260px;min-width:0;padding:7px 12px;border:1px solid var(--border);border-radius:10px;font-size:13px\" /> <select id=\"trash-type\" onchange=\"_trashSetFilter('type', this.value)\" style=\"{{p2}}\" aria-label=\"Filter by type\"> <option value=\"\">All types ({{p3}})</option>{{p4}} </select> <select id=\"trash-when\" onchange=\"_trashSetFilter('when', this.value)\" style=\"{{p5}}\" aria-label=\"Filter by when it was deleted\"> {{p6}} </select> <span class=\"asm-toggle-group\" style=\"margin:0\">{{p7}}{{p8}}</span> </div> <div id=\"trash-results\"></div>", p0: esc(_trashQ), p1: _cloud ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.html.template.b767e31340", { defaultValue: "or who deleted it" }) : (' or who deleted it')) : '', p2: selStyle, p3: entries.length, p4: typeOpts, p5: selStyle, p6: _TRASH_WHEN.map(([v, l]) => `<option value="${v}"${_trashWhen === v ? ' selected' : ''}>${l}</option>`).join(''), p7: viewBtn('list', 'All items'), p8: viewBtn('type', 'By type') }) : (`
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px">
      <input id="trash-search" type="search" autocomplete="off" value="${esc(_trashQ)}" oninput="_trashOnSearch(this.value)"
        placeholder="Search by name, ID, type, lot number${_cloud ? ' or who deleted it' : ''}"
        style="flex:1 1 260px;min-width:0;padding:7px 12px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
      <select id="trash-type" onchange="_trashSetFilter('type', this.value)" style="${selStyle}" aria-label="Filter by type">
        <option value="">All types (${entries.length})</option>${typeOpts}
      </select>
      <select id="trash-when" onchange="_trashSetFilter('when', this.value)" style="${selStyle}" aria-label="Filter by when it was deleted">
        ${_TRASH_WHEN.map(([v, l]) => `<option value="${v}"${_trashWhen === v ? ' selected' : ''}>${l}</option>`).join('')}
      </select>
      <span class="asm-toggle-group" style="margin:0">${viewBtn('list', 'All items')}${viewBtn('type', 'By type')}</span>
    </div>
    <div id="trash-results"></div>
  `));
  _trashRefreshResults();
}

function restoreTrashAndRefresh(trashId) {
  const ok = (String(trashId).indexOf('file~') === 0)
    ? (typeof restoreTrashedFileById === 'function' && restoreTrashedFileById(trashId))
    : restoreFromTrash(trashId);
  if (ok) renderTrashView();
}

// Owner-only: set the trash auto-empty (retention) window. Delegates to Pro.
function _setTrashRetention(v) {
  try { window.__pro?.setTrashRetention?.(v === '' ? null : parseInt(v, 10)); } catch (_) {}
}

// Flatten trash entries to the cloud rows to hard-delete (parents + nested
// cascade children), so the awaited cloud purge covers everything that's listed.
function _flattenTrashIds(entries) {
  const out = [];
  for (const e of (entries || [])) {
    if (e && e.item && e.item.id != null) out.push({ type: e.type, id: e.item.id });
    for (const ch of (e.children || [])) if (ch.item && ch.item.id != null) out.push({ type: ch.type, id: ch.item.id });
  }
  return out;
}

// Pro cloud: hard-delete the given rows and WAIT for them to commit before we
// clear locally + re-pull. Without the await, _pullTrash re-reads the cloud
// before the deletes land and the rows "come back" (then a second empty works).
// Returns { ok, okKeys } where okKeys is 'ALL' (Free/local — nothing to purge
// in the cloud) or an array of "type:id" strings that WERE hard-deleted, so the
// caller clears only those locally and leaves any failures visible in Trash.
// Permanent delete of a Pro workspace's Trash needs the cloud: it hard-deletes
// the rows there first and clears locally only once they are gone (else they
// return on the next pull). In Local mode or offline that can never succeed,
// and it used to try anyway and toast "Removed 0 of 1, try again" (35n). Now the
// buttons are off with the reason, and a call that gets through says why.
function _trashPurgeState() {
  try { const p = window.__pro; return (p && typeof p.purgeState === 'function') ? p.purgeState() : 'none'; } catch (_) { return 'none'; }
}
function _trashPurgeBlockMsg() {
  const st = _trashPurgeState();
  if (st === 'local') return 'Permanent delete needs a live connection to your workspace. You’re working in local mode.';
  if (st === 'offline') return 'Permanent delete needs a live connection to your workspace. You’re offline right now.';
  return '';
}
async function _purgeCloudIfNeeded(entries) {
  if (!window.__pro || !window.__pro.purgeTrashCloud) return { ok: true, okKeys: 'ALL' };   // Free / local
  // No workspace (signed out, not Local mode): this device's own Trash, nothing in
  // the cloud to wait for. purgeTrashCloud refused that case too, so it could
  // never be emptied (35n).
  if (_trashPurgeState() === 'none') return { ok: true, okKeys: 'ALL' };
  const items = _flattenTrashIds(entries);
  if (!items.length) return { ok: true, okKeys: 'ALL' };
  const r = await window.__pro.purgeTrashCloud(items);
  if (r && r.failed) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.message.toast.b50885260d", { defaultValue: "Removed {{p0}} of {{p1}} — {{p2}} couldn’t be deleted and stay in Trash. Try again for those.", p0: r.total - r.failed, p1: r.total, p2: r.failed }) : (`Removed ${r.total - r.failed} of ${r.total} — ${r.failed} couldn’t be deleted and stay in Trash. Try again for those.`)));
  }
  return r || { ok: false, okKeys: [] };
}

async function confirmPermanentlyDelete(trashId, _confirmed) {
  const isFile = String(trashId).indexOf('file~') === 0;
  const entry = isFile
    ? (typeof _trashedFileEntries === 'function' ? _trashedFileEntries().find(x => x.trashId === trashId) : null)
    : (db.trash || []).find(t => t.trashId === trashId);
  if (!entry) return;
  const block = _trashPurgeBlockMsg();
  if (block) { if (typeof toast === 'function') toast(block); return; }
  const name = _trashItemDisplayName(entry.type, entry.item);
  if (!_confirmed && entry.type === 'project' && entry.item && entry.item.restricted === true && _rd1Records(entry.item.id).total) return _rd1PurgeDialog(entry);
  if (!_confirmed) { confirmDataAction({ title: `Permanently delete "${esc(name)}"?`, message: "This can't be undone.", confirmLabel: 'Delete permanently', danger: true, onConfirm: () => confirmPermanentlyDelete(trashId, true) }); return; }
  if (isFile) {
    // A trashed file lives on its parent record (not a tombstoned row), so there's
    // no cloud row to purge — just drop it from _trashedFiles + its Storage object.
    if (typeof purgeTrashedFileById === 'function') purgeTrashedFileById(trashId);
    renderTrashView();
    return;
  }
  const res = await _purgeCloudIfNeeded([entry]);   // awaited cloud hard-delete first (no race)
  // Only remove locally if the cloud row is actually gone — else it stays in
  // Trash (rather than vanishing here and returning on the next pull).
  if (res && (res.okKeys === 'ALL' || res.ok)) permanentlyDeleteFromTrash(trashId);
  renderTrashView();
}

// Deleting a restricted project for good while records still point to it: what happens to them.
let _rd1Choice = 'hide', _rd1Target = '';
function _rd1PurgeDialog(entry) {
  const p = entry.item, r = _rd1Records(p.id);
  _rd1Choice = 'hide'; _rd1Target = '';
  const parts = [r.formulas.length && `${r.formulas.length} formula${r.formulas.length === 1 ? ' (with its' : 's (with their'} batches, samples and results)`,
                 r.designs.length && `${r.designs.length} DOE design${r.designs.length === 1 ? '' : 's'}`,
                 r.notes.length && `${r.notes.length} note${r.notes.length === 1 ? '' : 's'}`].filter(Boolean);
  const targets = (db.projects || []).filter(x => x && x.id !== p.id).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const radio = (v, on, html) => `<label class="rd1-opt"><input type="radio" name="rd1-choice" value="${v}"${on ? ' checked' : ''} onchange="_rd1Choice=this.value">${html}</label>`;
  confirmDataAction({
    title: `Permanently delete "${esc(p.name || p.uid || 'this project')}"?`,
    message: `<p style="margin:0 0 8px">This restricted project still has ${parts.join(', ')}. What should happen to them?</p>
      <div class="rd1-opts">
        ${radio('hide', true, '<span><strong>Keep them hidden.</strong> Only the owner and lab managers will see them, without a project.</span>')}
        ${radio('move', false, `<span><strong>Move them to</strong> <select onchange="_rd1Target=this.value;document.querySelector('input[name=rd1-choice][value=move]').checked=true;_rd1Choice='move'"><option value="">Pick a project…</option>${targets.map(x => `<option value="${esc(x.id)}">${esc(x.name || x.uid)}${x.restricted ? ' (restricted)' : ''}</option>`).join('')}</select>. Whoever can see that project sees them.${r.notes.length ? ' Notes stay hidden (they can\u2019t move).' : ''}</span>`)}
        ${radio('trash', false, '<span><strong>Move them to Trash too.</strong> They stay hidden there, and you can delete them later.</span>')}
      </div>`,
    confirmLabel: 'Delete project for good', danger: true,
    onConfirm: () => _rd1Run(entry, _rd1Choice, _rd1Target),
  });
}
async function _rd1Run(entry, choice, target) {
  const r = _rd1Records(entry.item.id);
  if (choice === 'move') {
    if (!target) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.message.toast.9a505775e3", { defaultValue: "Pick a project to move them to, then delete again." }) : ('Pick a project to move them to, then delete again.'))); return; }
    r.formulas.forEach(f => updateFormulation(f.id, { projectId: target }));
    r.designs.forEach(d => { if (typeof updateDoeDesign === 'function') updateDoeDesign(d.id, { projectId: target }); });
  } else if (choice === 'trash') {
    r.formulas.forEach(f => deleteFormulation(f.id));
    r.designs.forEach(d => { if (typeof deleteDoeDesign === 'function') deleteDoeDesign(d.id); });
  }
  // Those changes reach the server before the project goes (and everyone is told).
  if (choice !== 'hide' && window.__pro && window.__pro.accessChanged) await window.__pro.accessChanged();
  return confirmPermanentlyDelete(entry.trashId, true);
}

async function confirmEmptyTrash(_confirmed) {
  const files = (typeof _trashedFileEntries === 'function') ? _trashedFileEntries() : [];
  const n = (db.trash || []).length + files.length;
  if (!n) return;
  const block = _trashPurgeBlockMsg();
  if (block) { if (typeof toast === 'function') toast(block); return; }
  if (!_confirmed) { confirmDataAction({ title: `Permanently delete ${n === 1 ? 'the 1 item' : `all ${n} items`} in Trash?`, message: "This can't be undone.", confirmLabel: 'Empty Trash', danger: true, cooldownMs: n >= 10 ? 3000 : 0, onConfirm: () => confirmEmptyTrash(true) }); return; }
  // RD1: a restricted project with records stays (deleting it on its own asks what happens to them).
  const kept = _rd1Kept(db.trash || []);
  const toPurge = (db.trash || []).filter(t => !kept.includes(t));
  const res = await _purgeCloudIfNeeded(toPurge);   // awaited bulk cloud hard-delete
  files.forEach(e => { if (typeof purgeTrashedFileById === 'function') purgeTrashedFileById(e.trashId); });   // purge trashed files too
  if (kept.length && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.message.toast.931341f798", { defaultValue: "{{p0}} restricted project{{p1}} kept in Trash: {{p2}} records. Delete {{p3}} on its own to choose what happens to them.", p0: kept.length, p1: kept.length === 1 ? '' : 's', p2: kept.length === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.message.toast.6ab8e0206a", { defaultValue: "it still has" }) : ('it still has')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.trash.message.toast.13d0ac565e", { defaultValue: "they still have" }) : ('they still have')), p3: kept.length === 1 ? 'it' : 'each' }) : (`${kept.length} restricted project${kept.length === 1 ? '' : 's'} kept in Trash: ${kept.length === 1 ? 'it still has' : 'they still have'} records. Delete ${kept.length === 1 ? 'it' : 'each'} on its own to choose what happens to them.`)));
  if (kept.length && res && (res.okKeys === 'ALL' || res.ok)) {
    // sync-exempt: the cloud rows of toPurge were hard-deleted above; this removes them locally.
    toPurge.forEach(t => { if (typeof permanentlyDeleteFromTrash === 'function') permanentlyDeleteFromTrash(t.trashId); });
  } else if (res && (res.okKeys === 'ALL' || res.ok)) {
    emptyTrash();   // every cloud row purged → clear the local list + audit
  } else if (res && Array.isArray(res.okKeys)) {
    // Partial success: drop ONLY the rows that were actually purged; leave the
    // failures in Trash so the user sees them and can retry (the previous code
    // cleared everything, so failures silently reappeared on the next pull).
    // The keys are `type:id` of the RECORD (t.item.id). This compared t.id, which
    // a Trash entry doesn't have, so nothing matched: the purged rows stayed
    // listed and their files were never cleaned up (38h). Each purged entry now
    // goes through the same permanent delete as a single one (audit, retired
    // UIDs, its Storage objects).
    const okSet = new Set(res.okKeys);
    // sync-exempt: cloud rows were already hard-deleted by purgeTrashCloud above;
    // this only removes the successfully-purged entries locally.
    (db.trash || []).filter(t => t && t.item && okSet.has(t.type + ':' + t.item.id))
      .forEach(t => { if (typeof permanentlyDeleteFromTrash === 'function') permanentlyDeleteFromTrash(t.trashId); });
  }
  renderTrashView();
}
