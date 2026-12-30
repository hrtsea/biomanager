// ============================================================
// SAVED VIEWS — one Views menu for every Analyze view (SV1 0168, SV2 0169)
// ============================================================
// Jun, 21 Oct: "view shared is an important part of Analyze, can we expand it to other Analyze views?" Each
// Analyze view registers an adapter; this file owns the trigger, the menu (Save current view…, Mine, Shared with
// the workspace), saving, loading, renaming, deleting, sharing and the "into the folder" animation.
//
//   flSvRegister(kind, {
//     label:   'DOE Matrix',             // for messages
//     field:   'config' | 'state',       // where a view keeps its settings (DOE's old views say config)
//     mine():  [views],                  // my saved views, from the view's own home
//     setMine(list),                     // store them there (this file saves + syncs after)
//     capture(): settings | null,        // the screen's settings now; null (with a toast) = nothing worth saving
//     apply(settings, { shared, name }), // put them back and re-render; shared = someone else's view: skip
//                                        //   records I can't see without a word, take only known keys
//     sub(settings): 'one line',         // optional: what the view shows ("Formula rows", "pH · 3 items")
//     suggest(settings): [names],        // optional: names from what's on screen, best first (Suggest cycles them)
//     summary(settings): [[label, text]],// optional: the save dialog's "This will save" lines
//     ids(settings): [ids],              // the records / projects it names (none of them mine: the view says so)
//     read(v) / write(v, settings),      // optional: how one of MINE holds its settings, when not under field
//                                        //   (Compare's views keep them flat on the view); shared views always
//                                        //   travel as { id, name, [field]: settings }
//   })
//
// A view: { id, name, createdAt, updatedAt, [field]: settings }. Shared ones come from js/pro/index.js via
// flSharedViews(kind) (js/db.js), cleaned on the way in (flCleanSharedView). The menu updates the moment you
// click: the Pro layer moves the shared list before the server answers and puts it back on a refusal.
(function () {
  'use strict';
  const A = {};
  const g = typeof window !== 'undefined' ? window : globalThis;
  const T = (m) => { if (typeof toast === 'function') toast(m); };
  const _esc = (s) => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'));
  const now = () => new Date().toISOString();
  const newId = () => 'sv_' + Math.random().toString(36).slice(2, 12);
  const info = () => (typeof flSharedViewsInfo === 'function' ? flSharedViewsInfo() : { on: false, canShare: false, canManage: false });
  const sharedOf = (kind) => (info().on && typeof flSharedViews === 'function' ? flSharedViews(kind) : []);
  const freeName = (n, taken) => (typeof flFreeViewName === 'function' ? flFreeViewName(n, taken) : n);
  const tms = (x) => (typeof x === 'number' ? x : (Date.parse(x) || 0));
  const newest = (list) => list.slice().sort((a, b) => tms(b.updatedAt || b.createdAt || b.sharedAt) - tms(a.updatedAt || a.createdAt || a.sharedAt));
  const reduced = () => { try { return g.matchMedia && g.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };

  g.flSvRegister = function (kind, adapter) { A[kind] = adapter; };
  g.flSvAdapter = function (kind) { return A[kind] || null; };

  // My views, each with an id (DOE's older views had only a name: given one, once).
  function mine(kind) {
    const a = A[kind]; if (!a) return [];
    const list = a.mine() || [];
    let gave = false;
    list.forEach(v => { if (v && !v.id) { v.id = newId(); gave = true; } });
    if (gave) store(kind, list);
    return list;
  }
  function store(kind, list) {
    A[kind].setMine(list);
    if (typeof saveDB === 'function') saveDB();
    if (typeof flSavedViewsChanged === 'function') flSavedViewsChanged();
  }
  // Mine: through the adapter's read / write when it has them. Shared: always under field.
  const settingsOf = (kind, v) => { const a = A[kind]; return (a.read ? a.read(v || {}) : (v && v[a.field])) || {}; };
  const withSettings = (kind, base, s) => { const a = A[kind]; if (a.write) { a.write(base, s); return base; } return Object.assign(base, { [a.field]: s }); };
  const sharedSettings = (kind, v) => (v && v[A[kind].field]) || {};
  const asShared = (kind, base, s) => Object.assign(base, { [A[kind].field]: s });

  // ---- Trigger + menu ------------------------------------------------------------------------
  g.flSvCountText = function (kind) {
    const n = mine(kind).length + sharedOf(kind).length;
    return n ? ` (${n})` : '';
  };
  // The one button for a view's top bar: "Views (N) ▾", its menu written in place beside it.
  // opts.menuSuffix: a second Views button for the same kind (DOE's full-screen header, Jun 4 Nov) gets its own menu id;
  // every menu of a kind is repainted alike (flSvRefresh), and the open one is the one acted on (menuOf).
  g.flSvTriggerHtml = function (kind, opts) {
    const o = opts || {};
    const mid = _esc(kind) + (o.menuSuffix ? '-' + _esc(o.menuSuffix) : '');
    const icon = o.icon != null ? o.icon : '<img class="emoji-icon-sm" src="icns-svg/menu-bar/file.svg?v=8f35aeef55" alt="">';
    return `<button type="button" class="btn btn-secondary btn-sm fl-sv-trigger" data-sv-kind="${_esc(kind)}" ${o.attrs || ''} aria-haspopup="true" aria-expanded="false" onclick="if (typeof flTalkViewCountsRefresh === 'function') flTalkViewCountsRefresh(); flMenuToggle('fl-sv-dd-${mid}', event)" data-tip="${_esc(o.tip || 'Save this setup, load one, or share it with the workspace')}">${icon} Views<span class="fl-sv-count" data-sv-kind="${_esc(kind)}">${flSvCountText(kind)}</span> <span class="fl-dd-chev fl-menu-chev" aria-hidden="true"></span></button>`
      + `<div id="fl-sv-dd-${mid}" class="fl-menu fl-sv-menu" data-sv-kind="${_esc(kind)}" role="menu" style="min-width:280px;max-width:380px;max-height:420px;overflow-y:auto">${flSvMenuHtml(kind)}</div>`;
  };

  const FOLDER = '<svg class="fl-sv-folder" viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M2 5.5A1.5 1.5 0 0 1 3.5 4h4l1.6 1.8h7.4A1.5 1.5 0 0 1 18 7.3v7.2a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 14.5z" fill="currentColor" opacity=".9"/></svg>';
  const PERSON = '<svg class="fl-sv-folder" viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="7" r="3.2" fill="currentColor"/><path d="M3.8 16.5c.6-3 3.1-4.8 6.2-4.8s5.6 1.8 6.2 4.8z" fill="currentColor"/></svg>';
  const ico = (k) => (typeof ICON !== 'undefined' && ICON[k]) ? ICON[k] : (k === 'edit' ? '✎' : '⧉');

  g.flSvMenuHtml = function (kind) {
    const a = A[kind]; if (!a) return '';
    const K = JSON.stringify(kind);
    const arg = (x) => _esc(K + ',' + JSON.stringify(x));
    const inf = info();
    const mineList = newest(mine(kind)), shared = inf.on ? newest(sharedOf(kind)) : [];
    const sub = (s) => { try { return a.sub ? a.sub(s || {}) : ''; } catch (_) { return ''; } };
    const row = (cls, load, v, line, tools) => `<div class="fl-sv-row ${cls}" data-sv-id="${_esc(v.id)}">
        <button type="button" role="menuitem" class="fl-sv-load" onclick="${load}" title="Load this view">
          <span class="fl-sv-name">${_esc(v.name)}</span>${line ? `<span class="fl-sv-sub">${_esc(line)}</span>` : ''}
        </button>${tools}</div>`;
    const save = `<button type="button" class="fl-menu-item fl-sv-save" data-keep-open onclick="flSvSave(${_esc(K)})"><span class="fl-menu-main"><strong>⤓ Save current view…</strong></span><span class="fl-menu-sub">${_esc(a.saveSub || 'This screen\'s settings, to load again later')}</span></button>`;
    const mineRows = mineList.map(v => {
      const when = v.updatedAt || v.createdAt ? new Date(v.updatedAt || v.createdAt).toLocaleDateString() : '';
      return row('fl-sv-mine', `flSvLoad(${arg(v.id)})`, v, [sub(settingsOf(kind, v)), when].filter(Boolean).join(' · '), `
        ${inf.on && inf.canShare ? `<button type="button" class="fl-sv-tool fl-sv-share" data-keep-open onclick="flSvShare(${arg(v.id)})" data-tip="Share with the workspace: everyone here can load it" aria-label="Share ${_esc(v.name)} with the workspace">Share</button>` : ''}
        <button type="button" class="fl-sv-tool" onclick="flSvRename(${arg(v.id)})" title="Rename" aria-label="Rename ${_esc(v.name)}">${ico('edit')}</button>
        <button type="button" class="fl-sv-tool fl-sv-del" onclick="flSvDelete(${arg(v.id)})" title="Delete" aria-label="Delete ${_esc(v.name)}">×</button>`);
    }).join('');
    const empty = (t) => `<div class="fl-sv-empty">${t}</div>`;
    const head = (t, icon, cls) => `<div class="fl-sv-head ${cls}">${icon}<span>${t}</span></div>`;
    if (!inf.on) {
      // Free (no cloud workspace) never saw that views can be shared (Jun, 22 Oct): the section shows, locked, and
      // opens the Pro upsell. Pro signed out / local keeps the plain list.
      const free = typeof hasFeature === 'function' && !hasFeature('views.share');
      return save + (mineRows || empty('No saved views yet.'))
        + (free ? head('Shared with the workspace', FOLDER, 'fl-sv-head-shared fl-sv-head-locked')
          + `<button type="button" class="fl-sv-teaser" onclick="if (typeof flMenuClose === 'function') flMenuClose(); proUpsell('views.share')" data-tip="Everyone in the workspace loads it in one click">Share a view with your team <span class="fl-pro" aria-hidden="true"></span></button>` : '');
    }
    const sharedRows = shared.map(v => {
      const line = v.pending ? 'Sharing…' : (typeof flSharedViewByline === 'function' ? flSharedViewByline(v) : '');
      return row('fl-sv-shared' + (v.pending ? ' fl-sv-pending' : ''), `flSvLoadShared(${arg(v.id)})`, v, line, `
        ${!v.pending && typeof flTalkViewCountHtml === 'function' ? flTalkViewCountHtml(kind, v.id) : ''}
        <button type="button" class="fl-sv-tool" data-keep-open onclick="flSvCopyShared(${arg(v.id)})" data-tip="Copy to Mine, to change freely" aria-label="Copy ${_esc(v.name)} to Mine">${ico('dup')}</button>
        ${v.canEdit ? `<button type="button" class="fl-sv-tool" onclick="flSvRenameShared(${arg(v.id)})" title="Rename" aria-label="Rename ${_esc(v.name)}">${ico('edit')}</button>` : ''}
        ${v.canRemove ? `<button type="button" class="fl-sv-tool fl-sv-del" ${v.mine ? 'data-keep-open ' : ''}onclick="flSvUnshare(${arg(v.id)})" data-tip="${v.mine ? 'Stop sharing: it goes back to Mine' : 'Remove from the shared views, for everyone'}" aria-label="${v.mine ? 'Stop sharing' : 'Remove'} ${_esc(v.name)}">×</button>` : ''}`);
    }).join('');
    return save
      // One you shared moves below (dogfood 15 Dec: "None of your own yet" over "Shared by you").
      + head('Mine', PERSON, 'fl-sv-head-mine') + (mineRows || empty(shared.some(v => v.mine) ? 'The ones you shared are below.' : 'None of your own yet.'))
      + head('Shared with the workspace', FOLDER, 'fl-sv-head-shared') + (sharedRows || empty(inf.canShare ? 'Nothing shared yet. Use <strong>Share</strong> on one of yours.' : 'Nothing shared yet.'));
  };

  // Repaint every Views trigger count and menu in place (an open menu stays open).
  g.flSvRefresh = function (kind) {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('.fl-sv-count[data-sv-kind]').forEach(el => { const k = el.getAttribute('data-sv-kind'); if (!kind || k === kind) el.textContent = flSvCountText(k); });
    document.querySelectorAll('.fl-sv-menu[data-sv-kind]').forEach(el => { const k = el.getAttribute('data-sv-kind'); if (!kind || k === kind) el.innerHTML = flSvMenuHtml(k); });
    if (typeof flMenuReposition === 'function') flMenuReposition();
    if (typeof flTalkViewSync === 'function') flTalkViewSync();   // VT: a view unshared meanwhile takes its Discussion bar with it
  };

  // ---- The shared view on screen (VT, 0225) ------------------------------------------------------------------
  // Its discussion sits beside it (js/talk.js): set when a shared view is loaded, cleared when one of mine is, and
  // read as none once the view leaves the shared list. Changing the screen afterwards keeps it: the talk is about it.
  const onScreen = {};
  g.flSvCurrentShared = function (kind) { const id = onScreen[kind]; return id ? (sharedOf(kind).find(x => x.id === id) || null) : null; };
  g.flSvSharedSettings = function (kind, v) { return A[kind] ? sharedSettings(kind, v) : {}; };
  // A kind's settings made comparable (the adapter's normalize, e.g. DOE's unset settings at their defaults).
  g.flSvCanNormalize = function (kind) { return !!(A[kind] && A[kind].normalize); };
  g.flSvNormalize = function (kind, st) { const a = A[kind]; try { return a && a.normalize && st ? a.normalize(st) : st; } catch (_) { return st; } };
  // The screen's settings now, for a comment's context: the adapter's own capture, without its "nothing to save" toast.
  g.flSvSnapshot = function (kind) {
    const a = A[kind]; if (!a) return null;
    const t = g.toast;
    try { g.toast = () => {}; return a.capture() || null; } catch (_) { return null; } finally { g.toast = t; }
  };
  // Discuss on a screen that isn't a shared view (Jun, 4 Nov: "Yes, add that"): share what's on screen under a name,
  // as the Views menu's Share would, and make it the view on screen. Resolves its id, or null (said why).
  g.flSvShareScreen = async function (kind, name, settings, say) {
    const a = A[kind]; if (!a) return null;
    const T = typeof say === 'function' ? say : (m) => { if (typeof toast === 'function') toast(m); };
    const s = settings || g.flSvSnapshot(kind);
    // Jun, 13 Nov: say where to discuss them instead (a record's own Discuss follows its wall).
    const WALL = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.var.3337c60aae", { defaultValue: "This view includes records from a restricted project, so it can't be shared with the whole workspace. To discuss them, open a record and use its own Discuss button: only people with access to that project see it." }) : ("This view includes records from a restricted project, so it can't be shared with the whole workspace. To discuss them, open a record and use its own Discuss button: only people with access to that project see it."));
    if (!s) { T(kind === 'compare' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.73ab9db87a", { defaultValue: "Pick at least one item first: then Discuss shares this view and opens its discussion." }) : ('Pick at least one item first: then Discuss shares this view and opens its discussion.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.edbecd0cff", { defaultValue: "Set up the view first: then Discuss shares it and opens its discussion." }) : ('Set up the view first: then Discuss shares it and opens its discussion.'))); return null; }
    if (g.flSvWalledIn(s)) { T(WALL); return null; }
    const id = newId(), nm = freeName(String(name || '').trim() || `${a.label} view`, sharedOf(kind).map(x => x.name));
    const p = g.__pro;
    let r = null;
    try { r = p && typeof p.shareView === 'function' ? await p.shareView(kind, asShared(kind, { id, name: nm }, s)) : null; } catch (_) { r = null; }
    if (!r || !r.ok) {
      const msg = (r && r.error && r.error.message) || '';
      // The server judges the wall for the whole workspace (a record not yet filed under a project counts too).
      T(/restricted/i.test(msg) ? WALL : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.ec04d05017", { defaultValue: "Couldn't share \"{{p0}}\": {{p1}}.", p0: nm, p1: msg || (p ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.24d9292441", { defaultValue: "the server refused" }) : ('the server refused')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.5c2a6c1fe1", { defaultValue: "shared views need a cloud workspace" }) : ('shared views need a cloud workspace'))) }) : (`Couldn't share "${nm}": ${msg || (p ? 'the server refused' : 'shared views need a cloud workspace')}.`)));
      flSvRefresh(kind);
      return null;
    }
    onScreen[kind] = id;
    flSvRefresh(kind);
    return id;
  };
  // Discuss on a screen that isn't a shared view: the Save dialog's name field (Suggest cycles names from the screen)
  // and what it holds; Share and discuss shares it, then onShared(id) opens its discussion.
  g.flSvShareDialog = function (kind, onShared) {
    const a = A[kind]; if (!a) return;
    const s = g.flSvSnapshot(kind);
    if (!s) { g.flSvShareScreen(kind, ''); return; }   // says what to do first
    _sugg = { list: flSvSuggestions(kind, s), at: 0 };
    let lines = [];
    try { lines = (a.summary ? a.summary(s) : []) || []; } catch (_) { lines = []; }
    const body = `<p style="margin:0 0 12px;color:var(--text-muted);font-size:13px;line-height:1.45">A discussion sits on a shared view, so everyone who reads it can open what you are looking at. Name this view to share it with the workspace.</p>
      <div class="form-group">
        <label for="fl-sv-name" style="font-weight:600">Name</label>
        <div style="display:flex;gap:6px;align-items:center">
          <input id="fl-sv-name" type="text" class="form-input" value="${_esc(_sugg.list[0] || '')}" placeholder="e.g. ${_esc(_sugg.list[1] || 'Weekly QC')}" style="flex:1;min-width:0" autocomplete="off" />
          ${_sugg.list.length > 1 ? `<button type="button" class="btn btn-secondary btn-sm fl-sv-suggest" onclick="flSvSuggestName()" data-tip="A name from what's on screen. Click again for another" style="white-space:nowrap;height:38px"><span class="fl-ar fl-redo"></span> Suggest</button>` : ''}
        </div>
        <div id="fl-sv-refused" class="fl-sv-clash" hidden role="alert"></div>
      </div>
      ${lines.length ? `<div class="fl-sv-summary"><div class="fl-sv-summary-head">This will share:</div>${lines.map(([k, v]) => `<div><strong>${_esc(k)}:</strong> ${_esc(v)}</div>`).join('')}</div>` : ''}`;
    // Jun, 4 Nov: a refusal keeps the dialog open, shakes it and says why inside it.
    const refuse = (m) => {
      const box = document.getElementById('fl-sv-refused'), dlg = document.querySelector('#modal-backdrop .modal');
      if (box) { box.textContent = m; box.hidden = false; }
      if (dlg && !reduced()) { dlg.classList.add('fl-shaken'); dlg.classList.remove('fl-shake'); void dlg.offsetWidth; dlg.classList.add('fl-shake'); setTimeout(() => dlg.classList.remove('fl-shake'), 500); }
    };
    showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.dialog.modal.dac5532336", { defaultValue: "Discuss this view" }) : ('Discuss this view')), body, () => {
      const n = (document.getElementById('fl-sv-name')?.value || '').trim();
      if (!n) { refuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.c605195146", { defaultValue: "Give the view a name first." }) : ('Give the view a name first.'))); return false; }
      const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
      if (btn) { btn.disabled = true; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.text.assigned.0d53d81cea", { defaultValue: "Sharing…" }) : ('Sharing…')); }
      g.flSvShareScreen(kind, n, s, refuse).then(id => {
        if (!id) { if (btn) { btn.disabled = false; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.text.assigned.5d4dd6101f", { defaultValue: "Share and discuss" }) : ('Share and discuss')); } return; }
        if (typeof closeModal === 'function') closeModal();
        if (typeof onShared === 'function') onShared(id);
      });
      return false;
    }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.text.assigned.5d4dd6101f", { defaultValue: "Share and discuss" }) : ('Share and discuss')));
    requestAnimationFrame(() => { document.getElementById('fl-sv-name')?.select(); });
  };
  // A comment's settings back on screen. Someone else's, so cleaned as a shared view is and applied as one.
  g.flSvApplySnapshot = function (kind, settings, name) {
    const a = A[kind]; if (!a || !settings || typeof settings !== 'object') return false;
    const s = typeof flCleanSharedView === 'function' ? (flCleanSharedView({ [a.field]: settings })[a.field] || {}) : settings;
    a.apply(JSON.parse(JSON.stringify(s)), { shared: true, name: name || '' });
    return true;
  };

  // ---- The animation: the row flies into the folder (or back to Mine) ---------------------------
  // A copy of the row lifts off, shrinks as it travels to the group's icon and fades in; the icon gives a little
  // bump and the row lands at the top of its new group with a soft highlight. Reduced motion: just the highlight.
  // The menu of a kind being used: the open one, else the top bar's.
  function menuOf(kind) { return (typeof document.querySelector === 'function' && document.querySelector(`.fl-sv-menu.open[data-sv-kind="${kind}"]`)) || document.getElementById('fl-sv-dd-' + kind); }
  function fly(kind, fromRow, toHeadCls, landId) {
    const menu = menuOf(kind);
    const a = fromRow && fromRow.getBoundingClientRect();
    const ghost = fromRow && !reduced() && fromRow.animate ? fromRow.cloneNode(true) : null;
    if (ghost && a) {
      ghost.classList.add('fl-sv-ghost');
      Object.assign(ghost.style, { position: 'fixed', left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px', margin: 0, zIndex: 1500, pointerEvents: 'none' });
      document.body.appendChild(ghost);
    }
    flSvRefresh(kind);
    const land = () => {
      const r = menu && landId ? menu.querySelector(`.fl-sv-row[data-sv-id="${CSS.escape(landId)}"]`) : null;
      if (r) { r.classList.add('fl-sv-landed'); setTimeout(() => r.classList.remove('fl-sv-landed'), 1300); }
    };
    const icon = menu && menu.querySelector('.' + toHeadCls + ' .fl-sv-folder');
    if (!ghost || !icon) { if (ghost) ghost.remove(); land(); return; }
    const b = icon.getBoundingClientRect();
    const dx = (b.left + b.width / 2) - (a.left + a.width / 2), dy = (b.top + b.height / 2) - (a.top + a.height / 2);
    const anim = ghost.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 1, offset: 0 },
      { transform: `translate(${dx * 0.35}px, ${dy * 0.35 - 18}px) scale(.7)`, opacity: .95, offset: .45 },
      { transform: `translate(${dx}px, ${dy}px) scale(.08)`, opacity: .2, offset: 1 },
    ], { duration: 560, easing: 'cubic-bezier(.45,0,.25,1)' });
    anim.onfinish = () => {
      ghost.remove();
      try { icon.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35) rotate(-6deg)' }, { transform: 'scale(1)' }], { duration: 300, easing: 'ease-out' }); } catch (_) {}
      land();
    };
  }
  const rowEl = (kind, id) => { const m = menuOf(kind); return m ? m.querySelector(`.fl-sv-row[data-sv-id="${CSS.escape(id)}"]`) : null; };

  // ---- Actions ---------------------------------------------------------------------------------
  // ---- The wall (SV3, 0170) -------------------------------------------------------------------------
  // A shared view is read by the whole workspace, so it may not name a restricted project's records, and their
  // names never go into a suggested name. Judged on this device from my own data (the server's fl_share_view
  // check is the one that counts, for everyone): any string in the settings that is a restricted project or a
  // record filed under one.
  const KINDS = [['formulation', 'formulations'], ['batch', 'batches'], ['sample', 'samples'], ['test', 'testResults'], ['doeDesign', 'doeDesigns']];
  function recIndex() {
    const m = new Map();
    if (typeof db === 'undefined' || !db) return m;
    KINDS.forEach(([k, coll]) => (db[coll] || []).forEach(r => { if (r && r.id && !m.has(r.id)) m.set(r.id, [k, r]); }));
    return m;
  }
  const restrictedIds = () => { try { return typeof _flRestrictedIds === 'function' ? _flRestrictedIds() : new Set(); } catch (_) { return new Set(); } };
  function strings(x, out) {
    if (typeof x === 'string') out.push(x);
    else if (Array.isArray(x)) x.forEach(y => strings(y, out));
    else if (x && typeof x === 'object') Object.keys(x).forEach(k => strings(x[k], out));
    return out;
  }
  // Is this id (a record or a project) behind a restricted project's wall?
  g.flSvWalledId = function (id, R, idx) {
    R = R || restrictedIds(); if (!R.size || !id) return false;
    if (R.has(id)) return true;
    const hit = (idx || recIndex()).get(id);
    if (!hit) return false;
    const pid = typeof flRecordProject === 'function' ? flRecordProject(hit[0], hit[1]) : (hit[1].projectId || '');
    return !!pid && R.has(pid);
  };
  g.flSvWalledIn = function (settings) {
    const R = restrictedIds(); if (!R.size) return false;
    const idx = recIndex();
    return strings(settings, []).some(x => flSvWalledId(x, R, idx));
  };
  // The ids whose records are open (ids I can't resolve pass: they name nothing here).
  g.flSvOpenIds = function (ids) {
    const R = restrictedIds(); if (!R.size) return (ids || []).slice();
    const idx = recIndex();
    return (ids || []).filter(id => !flSvWalledId(id, R, idx));
  };
  // A project's name for a suggestion, or '' when it's restricted.
  g.flSvOpenProjectName = function (pid) {
    if (!pid || restrictedIds().has(pid)) return '';
    return ((typeof db !== 'undefined' && db && db.projects || []).find(p => p.id === pid) || {}).name || '';
  };
  // Does anything the view names exist in my data? (None at all: say so instead of loading an empty view.)
  function anyKnown(ids) {
    if (!ids || !ids.length) return true;
    const idx = recIndex(), pj = new Set(((typeof db !== 'undefined' && db && db.projects) || []).map(p => p.id)),
      tp = new Set(((typeof db !== 'undefined' && db && db.templates) || []).map(t => t.id));
    return ids.some(id => idx.has(id) || pj.has(id) || tp.has(id));
  }

  // ---- Naming helpers for the adapters' suggest() (Jun, 21 Oct: "suggest name has ..., is it intentional?") ----
  // A saved name never carries "…": a part is whole when it fits, else cut at the last whole word (and any
  // dangling "—", ":" or "(" dropped).
  g.flSvClip = function (t, max) {
    t = String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    const cut = t.slice(0, max + 1), i = cut.lastIndexOf(' ');
    return (i > max * 0.5 ? cut.slice(0, i) : t.slice(0, max)).replace(/[\s—–\-:·,(]+$/, '');
  };
  // The picks' names, with what they all share said once: a common " — <tail>" (the same test date, the same
  // batch) and a common last word or words ("Shampoo QC"). → { names, tail, heads, common }
  g.flSvPickNames = function (labels) {
    const L = (labels || []).map(x => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    let tail = '';
    const tails = L.map(x => { const i = x.lastIndexOf(' — '); return i > 0 ? x.slice(i + 3) : null; });
    if (L.length > 1 && tails.every(t => t && t === tails[0])) tail = tails[0];
    const names = tail ? L.map(x => x.slice(0, x.lastIndexOf(' — '))) : L;
    let common = '', heads = names;
    if (names.length > 1) {
      const w = names.map(n => n.split(' '));
      let k = 0;
      while (w.every(a => a.length > k + 1 && a[a.length - 1 - k] === w[0][w[0].length - 1 - k])) k++;
      if (k) { common = w[0].slice(-k).join(' '); heads = w.map(a => a.slice(0, a.length - k).join(' ')); }
    }
    return { names, tail, heads, common };
  };
  // "A vs B", "A, B vs C", or "A + 2": the most of the picks that fits in max, never a cut word.
  g.flSvListNames = function (names, max, sep) {
    const n = (names || []).filter(Boolean); if (!n.length) return '';
    if (n.length <= 3) { const all = n.length === 1 ? n[0] : n.slice(0, -1).join(', ') + (sep || ' vs ') + n[n.length - 1]; if (all.length <= max) return all; }
    for (let k = Math.min(n.length - 1, 2); k >= 1; k--) { const t = n.slice(0, k).join(', ') + ` + ${n.length - k}`; if (t.length <= max) return t; }
    return flSvClip(n[0], Math.max(12, max - 6)) + (n.length > 1 ? ` + ${n.length - 1}` : '');
  };

  // The save dialog: a name (prefilled with the best suggestion), Suggest to cycle through the others (as on New
  // Formula and Test Reports: click again for the next), and what the view will keep.
  let _sugg = { list: [], at: 0 };
  g.flSvSuggestions = function (kind, settings) {
    const a = A[kind]; if (!a) return [];
    // Never a name already in use, mine or shared (Jun, 22 Oct: a suggested name replaced a view).
    const taken = new Set(mine(kind).concat(sharedOf(kind)).map(v => String(v.name).toLowerCase()));
    let raw = [];
    try { raw = (a.suggest ? a.suggest(settings || {}) : []) || []; } catch (_) { raw = []; }
    const day = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    // A dated copy of the best one, unless it already carries a date or a bracket ("… (2026-10-01) (Oct 21)").
    if (!raw.length) raw.push(`${a.label} view (${day})`);
    else if (!/\d{4}-\d{2}-\d{2}|\)\s*$/.test(String(raw[0]))) raw.push(`${raw[0]} (${day})`);
    const out = [];
    raw.forEach(n => {
      const t = flSvClip(n, 80);
      if (t && !taken.has(t.toLowerCase()) && !out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t);
    });
    return out.slice(0, 6);
  };
  g.flSvSuggestName = function () {
    const inp = document.getElementById('fl-sv-name');
    if (!inp || !_sugg.list.length) return;
    const cur = _sugg.list.indexOf(inp.value.trim());
    _sugg.at = cur >= 0 ? (cur + 1) % _sugg.list.length : 0;
    inp.value = _sugg.list[_sugg.at];
    inp.focus(); inp.select();
  };
  // Nothing worth saving yet: besides the view's toast, the Save row (or, from outside the menu, the Views
  // button) gives a small shake and a red tint, and the menu stays open (Jun, 21 Oct: "nudge the save menu").
  function nudge(kind) {
    if (typeof document === 'undefined') return;
    const m = menuOf(kind);
    nudgeEl((m && m.classList.contains('open') && m.querySelector('.fl-sv-save')) || [...document.querySelectorAll(`.fl-sv-trigger[data-sv-kind="${kind}"]`)].find(t => t.offsetParent) || document.querySelector(`.fl-sv-trigger[data-sv-kind="${kind}"]`));
  }
  function nudgeEl(el) {
    if (!el) return;
    el.classList.remove('fl-shake', 'fl-sv-refused'); void el.offsetWidth;   // restart on a second refusal
    el.classList.add('fl-sv-refused');
    if (!reduced()) el.classList.add('fl-shake');
    setTimeout(() => el.classList.remove('fl-shake'), 500);
    setTimeout(() => el.classList.remove('fl-sv-refused'), 1200);
  }
  // The view a name would replace, case-insensitive: one of mine, else a shared one I may change, else a shared one
  // I can't (then mine is saved beside it under the same name). null when the name is free.
  function clash(kind, name) {
    const n = String(name || '').trim().toLowerCase(); if (!n) return null;
    const m = mine(kind).find(v => String(v.name).toLowerCase() === n);
    if (m) return { v: m, mine: true, replaces: true };
    const sh = sharedOf(kind).filter(v => String(v.name).toLowerCase() === n);
    const ed = sh.find(v => v.canEdit);
    if (ed) return { v: ed, shared: true, replaces: true };
    return sh.length ? { v: sh[0], shared: true, replaces: false } : null;
  }
  g.flSvClash = function (kind, name) { return clash(kind, name); };
  // Under the name box, as you type: what a name in use would do, and the button says Replace when it replaces.
  g.flSvNameCheck = function (kind) {
    if (typeof document === 'undefined') return null;
    const inp = document.getElementById('fl-sv-name'), box = document.getElementById('fl-sv-clash');
    const c = clash(kind, inp && inp.value);
    if (box) {
      box.hidden = !c;
      box.className = 'fl-sv-clash' + (c && c.replaces ? ' is-replace' : '');
      box.textContent = !c ? ''
        : c.mine ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.text.assigned.63709aec40", { defaultValue: "Replaces your saved view \"{{p0}}\". Pick another name to keep both.", p0: c.v.name }) : (`Replaces your saved view "${c.v.name}". Pick another name to keep both.`))
        : c.replaces ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.text.assigned.29a5b06b8b", { defaultValue: "Replaces the shared view \"{{p0}}\" for everyone in the workspace. Pick another name to keep it.", p0: c.v.name }) : (`Replaces the shared view "${c.v.name}" for everyone in the workspace. Pick another name to keep it.`))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.text.assigned.a6f48d44f6", { defaultValue: "\"{{p0}}\" is also a shared view{{p1}}. Yours is saved separately under the same name; another name avoids mixing them up.", p0: c.v.name, p1: c.v.sharedByName ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.text.assigned.1786cec430", { defaultValue: "(by {{p0}})", p0: c.v.sharedByName }) : (` (by ${c.v.sharedByName})`)) : '' }) : (`"${c.v.name}" is also a shared view${c.v.sharedByName ? ` (by ${c.v.sharedByName})` : ''}. Yours is saved separately under the same name; another name avoids mixing them up.`));
    }
    const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (btn) btn.textContent = c && c.replaces ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.text.assigned.dc93313ca3", { defaultValue: "Replace" }) : ('Replace')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.text.assigned.5598756d9d", { defaultValue: "Save" }) : ('Save'));
    return c;
  };
  g.flSvSave = function (kind) {
    const a = A[kind]; if (!a) return;
    const s = a.capture(); if (!s) { nudge(kind); return; }
    if (typeof flMenuClose === 'function') flMenuClose();
    _sugg = { list: flSvSuggestions(kind, s), at: 0 };
    let lines = [];
    try { lines = (a.summary ? a.summary(s) : []) || []; } catch (_) { lines = []; }
    const body = `<div class="form-group">
        <label for="fl-sv-name" style="font-weight:600">Name</label>
        <div style="display:flex;gap:6px;align-items:center">
          <input id="fl-sv-name" type="text" class="form-input" value="${_esc(_sugg.list[0] || '')}" placeholder="e.g. ${_esc(_sugg.list[1] || 'Weekly QC')}" style="flex:1;min-width:0" autocomplete="off" oninput="flSvNameCheck('${_esc(kind)}')" />
          ${_sugg.list.length > 1 ? `<button type="button" class="btn btn-secondary btn-sm fl-sv-suggest" onclick="flSvSuggestName();flSvNameCheck('${_esc(kind)}')" data-tip="A name from what's on screen. Click again for another" style="white-space:nowrap;height:38px"><span class="fl-ar fl-redo"></span> Suggest</button>` : ''}
        </div>
        <div id="fl-sv-clash" class="fl-sv-clash" hidden role="status"></div>
      </div>
      ${lines.length ? `<div class="fl-sv-summary"><div class="fl-sv-summary-head">This will save:</div>${lines.map(([k, v]) => `<div><strong>${_esc(k)}:</strong> ${_esc(v)}</div>`).join('')}</div>` : ''}`;
    showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.dialog.modal.06263b725f", { defaultValue: "⤓ Save view" }) : ('⤓ Save view')), body, () => {
      const n = (document.getElementById('fl-sv-name')?.value || '').trim();
      if (!n) { T((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.c605195146", { defaultValue: "Give the view a name first." }) : ('Give the view a name first.'))); return false; }
      // A name that replaces a view needs the button to have said Replace first: a click on Save that would
      // replace one (the name typed without the check running) shows the warning instead of saving.
      const c = clash(kind, n), btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
      if (c && c.replaces && !(btn && btn.textContent === 'Replace')) { flSvNameCheck(kind); nudgeEl(document.getElementById('fl-sv-clash')); return false; }
      flSvSaveAs(kind, n, s);
      return true;
    });
    requestAnimationFrame(() => { document.getElementById('fl-sv-name')?.select(); flSvNameCheck(kind); });
  };
  // Same name as one of mine → update it; else a shared one I may change → update that; else a new one in Mine.
  g.flSvSaveAs = function (kind, name, settings) {
    const a = A[kind]; if (!a) return;
    const s = settings || a.capture(); if (!s) return;
    const list = mine(kind), stamp = now(), low = String(name).toLowerCase();
    const m = list.find(v => String(v.name).toLowerCase() === low);
    const sh = !m ? sharedOf(kind).find(v => String(v.name).toLowerCase() === low && v.canEdit) : null;
    if (sh) {
      const p = flShareViewNow(kind, asShared(kind, { id: sh.id, name }, s));
      flSvRefresh(kind);
      p.then(ok => { flSvRefresh(kind); if (ok) T((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.6f5842104e", { defaultValue: "Replaced shared view \"{{p0}}\".", p0: name }) : (`Replaced shared view "${name}".`))); });
      return;
    }
    if (m) { withSettings(kind, m, s); m.name = name; m.updatedAt = stamp; T((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.932da91a6a", { defaultValue: "Replaced saved view \"{{p0}}\".", p0: name }) : (`Replaced saved view "${name}".`))); }
    else list.push(withSettings(kind, { id: newId(), name, createdAt: stamp, updatedAt: stamp }, s));
    store(kind, list);
    flSvRefresh(kind);
  };
  g.flSvLoad = function (kind, id) {
    const v = mine(kind).find(x => x.id === id);
    if (!v) return;
    delete onScreen[kind];
    A[kind].apply(JSON.parse(JSON.stringify(settingsOf(kind, v))), { shared: false, name: v.name });
    if (typeof flTalkViewSync === 'function') flTalkViewSync();
  };
  g.flSvLoadShared = function (kind, id) {
    const v = sharedOf(kind).find(x => x.id === id); if (!v) return;
    const st = sharedSettings(kind, v);
    // Every record it names is missing for me (deleted, or not mine to see): say so, and leave the screen as it is
    // rather than loading a view of nothing (or of everything). Some missing: the rest loads, quietly.
    let ids = [];
    try { ids = (A[kind].ids ? A[kind].ids(st) : []) || []; } catch (_) { ids = []; }
    if (!anyKnown(ids)) { if (typeof flMenuClose === 'function') flMenuClose(); T((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.da298214cb", { defaultValue: "None of the records in \"{{p0}}\" are available to you. Your view stays as it is.", p0: v.name }) : (`None of the records in "${v.name}" are available to you. Your view stays as it is.`))); return; }
    onScreen[kind] = id;
    A[kind].apply(st, { shared: true, name: v.name });
    if (typeof flTalkViewSync === 'function') flTalkViewSync();
    return true;
  };
  g.flSvRename = function (kind, id) {
    const list = mine(kind), v = list.find(x => x.id === id); if (!v) return;
    promptModal({ title: 'Rename saved view', defaultValue: v.name, confirmLabel: 'Rename', onSubmit: (raw) => {
      const n = String(raw || '').trim(); if (!n || n === v.name) return;
      if (list.some(x => x !== v && x.name === n)) { T((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.707074f9cb", { defaultValue: "A saved view named \"{{p0}}\" already exists.", p0: n }) : (`A saved view named "${n}" already exists.`))); return; }
      v.name = n; v.updatedAt = now(); store(kind, list); flSvRefresh(kind);
    } });
  };
  g.flSvDelete = function (kind, id, _confirmed) {
    const v = mine(kind).find(x => x.id === id); if (!v) return;
    if (!_confirmed) { confirmDataAction({ title: `Delete "${_esc(v.name)}"?`, message: '', confirmLabel: 'Delete', danger: true, onConfirm: () => flSvDelete(kind, id, true) }); return; }
    store(kind, mine(kind).filter(x => x.id !== id)); flSvRefresh(kind);
  };

  // Share one of mine: it moves from Mine into the Shared folder at once (a new id; a name already shared gets
  // "(2)"); if the server refuses, it comes back to Mine with the reason.
  g.flSvShare = function (kind, id) {
    const list = mine(kind), v = list.find(x => x.id === id); if (!v) return;
    const from = rowEl(kind, id);
    // A restricted project's records: stop here, with the server's own words, and a nudge on the row's Share.
    if (flSvWalledIn(settingsOf(kind, v))) {
      T((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.c6f4a72654", { defaultValue: "A view with a restricted project's records can't be shared with the whole workspace. Save it as your own view instead." }) : ("A view with a restricted project's records can't be shared with the whole workspace. Save it as your own view instead.")));
      nudgeEl(from && from.querySelector('.fl-sv-share'));
      return;
    }
    const sid = newId(), name = freeName(v.name, sharedOf(kind).map(x => x.name));
    const p = flShareViewNow(kind, asShared(kind, { id: sid, name }, settingsOf(kind, v)));   // the Pro layer lists it now
    store(kind, list.filter(x => x !== v));
    fly(kind, from, 'fl-sv-head-shared', sid);
    p.then(ok => {
      if (!ok) { const back = mine(kind); back.push(v); store(kind, back); }
      flSvRefresh(kind);
    });
  };
  // Stop sharing my own: back to Mine at once. Someone else's (owner / admin): removed for everyone, after a confirm.
  g.flSvUnshare = function (kind, id, _confirmed) {
    const v = sharedOf(kind).find(x => x.id === id); if (!v || !v.canRemove) return;
    if (!v.mine && !_confirmed) {
      if (typeof flMenuClose === 'function') flMenuClose();
      confirmDataAction({ title: `Remove "${_esc(v.name)}" from the shared views?`, message: `Shared by ${_esc(v.sharedByName)}. It's removed for everyone in the workspace.`, confirmLabel: 'Remove', danger: true, onConfirm: () => flSvUnshare(kind, id, true) });
      return;
    }
    const from = rowEl(kind, id);
    const p = flUnshareViewNow(kind, id, v.name);
    let back = null;
    if (v.mine) {
      const list = mine(kind), stamp = now();
      back = withSettings(kind, { id: newId(), name: freeName(v.name, list.map(x => x.name)), createdAt: stamp, updatedAt: stamp }, sharedSettings(kind, v));
      list.push(back); store(kind, list);
      fly(kind, from, 'fl-sv-head-mine', back.id);
    } else flSvRefresh(kind);
    p.then(ok => {
      if (!ok && back) store(kind, mine(kind).filter(x => x.id !== back.id));
      if (ok && !v.mine) T((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.eb8d40d918", { defaultValue: "Removed \"{{p0}}\" from the shared views.", p0: v.name }) : (`Removed "${v.name}" from the shared views.`)));
      flSvRefresh(kind);
    });
  };
  g.flSvRenameShared = function (kind, id) {
    const v = sharedOf(kind).find(x => x.id === id); if (!v || !v.canEdit) return;
    promptModal({ title: 'Rename shared view', defaultValue: v.name, confirmLabel: 'Rename', onSubmit: (raw) => {
      const n = String(raw || '').trim(); if (!n || n === v.name) return;
      if (sharedOf(kind).some(x => x.id !== id && x.name === n)) { T((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.saved-views.ui.call.7c580bcabc", { defaultValue: "A shared view named \"{{p0}}\" already exists.", p0: n }) : (`A shared view named "${n}" already exists.`))); return; }
      const p = flShareViewNow(kind, asShared(kind, { id, name: n }, sharedSettings(kind, v)));
      flSvRefresh(kind); p.then(() => flSvRefresh(kind));
    } });
  };
  // Anyone: a copy under Mine, to change freely.
  g.flSvCopyShared = function (kind, id) {
    const v = sharedOf(kind).find(x => x.id === id); if (!v) return;
    const list = mine(kind), stamp = now();
    const copy = withSettings(kind, { id: newId(), name: freeName(v.name, list.map(x => x.name)), createdAt: stamp, updatedAt: stamp }, JSON.parse(JSON.stringify(sharedSettings(kind, v))));
    list.push(copy); store(kind, list);
    fly(kind, rowEl(kind, id), 'fl-sv-head-mine', copy.id);
  };
})();
