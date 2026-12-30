var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// js/fl-dropdown.js: one dropdown engine (trial, gallery only; Dan, 5 Dec)
// ------------------------------------------------------------
// flRows(source, map?)  → standard rows from strings, objects, a <select>, options HTML, or records + map.
// flDropdownToggle(event, opts) opens (or closes, if it's the open one) a dropdown under the clicked button.
// flDropdownOpen(trigger, opts) / flDropdownClose() for code.
//
// opts = {
//   style: { kind: 'action'|'select'|'picker', icon, multi, search: true|false|'auto', sort: false|'label'|'recent',
//            rows: 'line'|'detailed', special, animateFromCenter, animateShadow, animationDuration,
//            selectionHeight: number|'match', selectionPadding, shadowSize: 'none'|'small'|'medium'|'large'|number },
//   shadowSize: a number scales the default shadow (1 = medium, 0 = none, 2 = twice as far and soft).
//   rows, width: 'fit'|'field'|number, maxHeight, align: 'left'|'right', id (for 'recent'),
//   header, footer: [{ label, icon, onclick }], footerNote, onPick(value | values, row)
//   headerHtml: controls above the rows (a toggle, a select: give a select data-fl-native), menuId: the menu's id,
//   reorder: true → a grip on each row drags it; onReorder(values in the new order) when it drops.
// }
// A row: { label, value, tag, sub, icon, tile, badge, on, sep, danger, disabled, pill, group, html, onclick }
//   disabled: greyed, can't be picked.  pill: 'pro' | 'team' shows the tier mark only: the row stays live and runs its
//   onclick, and that function does the gating (upsell or the job). The dropdown never blocks a tier row.
// onclick may be a code string (as the rest of the app writes them) or a function. label / sub / tag are
// escaped unless html: true.
// ============================================================
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };

  // ---- Rows ------------------------------------------------------------------------------------------------
  window.flRows = function (source, map) {
    if (source == null) return [];
    if (typeof source === 'string' && /<option/i.test(source)) {
      var tpl = document.createElement('template'); tpl.innerHTML = '<select>' + source + '</select>'; source = tpl.content.firstChild;
    }
    if (source && source.tagName === 'SELECT') {
      var out = [];
      Array.prototype.forEach.call(source.children, function (n) {
        var take = function (o, group) { out.push({ label: o.textContent.trim(), value: o.value, on: o.selected, disabled: o.disabled, group: group || '' }); };
        if (n.tagName === 'OPTGROUP') Array.prototype.forEach.call(n.children, function (o) { take(o, n.label); });
        else if (n.tagName === 'OPTION') take(n);
      });
      return out;
    }
    var arr = Array.isArray(source) ? source : Object.values(source);
    return arr.map(function (x, i) {
      if (map) x = map(x, i);
      if (typeof x === 'string' || typeof x === 'number') return { label: String(x), value: x };
      var r = Object.assign({}, x); if (r.value === undefined) r.value = r.label; return r;
    });
  };

  // ---- Defaults per kind -----------------------------------------------------------------------------------
  var KIND = {
    // Titles first (Dan, 5 Dec): no icons unless asked for, and then only when every row has one.
    action: { icon: false, multi: false, search: false, sort: false, rows: 'line', special: false, animateFromCenter: false, animateShadow: true, shadowSize: 'medium', animationDuration: 300, selectionHeight: 32, selectionPadding: 4 },
    // A select sits ON its button: the picked row takes the button's height, place, width and corners, the menu
    // is the button plus selectionPadding all round, and it opens from the button's band up and down.
    select: { icon: false, multi: false, search: 'auto', sort: false, rows: 'line', special: false, animateFromCenter: true, animateShadow: true, shadowSize: 'medium', animationDuration: 300, selectionHeight: 'match', selectionPadding: 4 },
    picker: { icon: false, multi: false, search: 'auto', sort: false, rows: 'line', special: false, animateFromCenter: false, animateShadow: true, shadowSize: 'medium', animationDuration: 300, selectionHeight: 30, selectionPadding: 4 },
  };

  // ---- Styles: in css/styles.css ("The dropdown engine"), since it left the gallery trial (Dec 2026). ----

  // ---- State ---------------------------------------------------------------------------------------------
  var open = null;   // { menu, trigger, opts, style, rows, picked }

  function recentKey(id) { return 'fl_dd_recent_' + (id || 'default'); }
  function readRecent(id) { try { return JSON.parse(localStorage.getItem(recentKey(id)) || '[]'); } catch (_) { return []; } }
  function noteRecent(id, v) { try { var r = readRecent(id).filter(function (x) { return x !== v; }); r.unshift(v); localStorage.setItem(recentKey(id), JSON.stringify(r.slice(0, 20))); } catch (_) {} }

  function sortRows(rows, how, id) {
    if (!how) return rows;
    var rec = how === 'recent' ? readRecent(id) : null;
    var keyed = rows.map(function (r, i) { return { r: r, i: i }; });
    keyed.sort(function (a, b) {
      if ((a.r.group || '') !== (b.r.group || '')) return a.i - b.i;   // groups keep their order
      if (rec) {
        var ia = rec.indexOf(a.r.value), ib = rec.indexOf(b.r.value);
        if (ia !== ib) return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
        return a.i - b.i;
      }
      return String(a.r.label).localeCompare(String(b.r.label), undefined, { numeric: true, sensitivity: 'base' });
    });
    return keyed.map(function (k) { return k.r; });
  }

  function rowHtml(r, i, s) {
    var t = function (v) { return r.html ? (v || '') : esc(v); };
    var pill = r.pill === 'pro' || r.pill === 'team' ? r.pill : (r.pro ? 'pro' : '');   // pro: true still reads as pill: 'pro'
    var parts = [];
    if (s._reorder) parts.push('<span class="fld-grip" aria-hidden="true">⠿</span>');
    if (s.multi) parts.push('<span class="fld-ck" aria-hidden="true">' + (r.on ? '✓' : '') + '</span>');
    else if (s.kind === 'picker') parts.push('<span class="fld-mark" aria-hidden="true">' + (r.on ? '✓' : '') + '</span>');
    if (r.tile) parts.push('<span class="fld-tile" aria-hidden="true">' + r.tile + '</span>');
    else if (s._icons) parts.push('<span class="fld-ico" aria-hidden="true">' + r.icon + '</span>');
    var main = '<span class="fld-main"><span class="fld-lbl">' + t(r.label) + '</span>' + (r.tag ? '<span class="fld-tag">' + t(r.tag) + '</span>' : '') + '</span>';
    var sub = r.sub && (s.rows === 'detailed' || s.special) ? '<span class="fld-sub">' + t(r.sub) + '</span>' : '';
    parts.push('<span class="fld-txt">' + main + sub + '</span>');
    // The tier mark sits at the row's right end (Dan, 5 Dec): the app's own PRO pill SVG (.fl-pro, follows the
    // wordmark-gradient setting) and the gold TEAM pill.
    if (pill) parts.push('<span class="fld-end">' + (pill === 'pro' ? '<span class="fl-pro" aria-hidden="true"></span>' : '<span class="fl-team-badge">' + flMsg('ui.fldrop.badge_team', null, "Team") + '</span>') + '</span>');
    if (r.badge) parts.push('<span class="fld-badge">' + t(r.badge) + '</span>');
    if (r._current) parts.push('<span class="fld-cur-chev" aria-hidden="true">▲</span>');
    var cls = 'fld-row' + (r.on ? ' on' : '') + (r.danger ? ' danger' : '');
    return (r.sep ? '<div class="fld-sep" role="separator"></div>' : '') +
      '<button type="button" class="' + cls + '" role="' + (s.kind === 'action' ? 'menuitem' : 'option') + '" data-i="' + i + '"' +
      (r.disabled ? ' disabled' : '') + (s.kind !== 'action' ? ' aria-selected="' + !!r.on + '"' : '') + '>' + parts.join('') + '</button>';
  }

  function build(o, s, tm) {
    var rows = sortRows(flRows(o.rows), s.sort, o.id);
    s._reorder = !!o.reorder && !s.sort;
    // special: the current row is lifted to the top and sits over the trigger.
    if (s.special) {
      var ci = rows.findIndex(function (r) { return r.on; });
      if (ci > 0) rows.unshift(rows.splice(ci, 1)[0]);
      if (rows[0] && rows[0].on) rows[0]._current = true;
    }
    var nPick = rows.filter(function (r) { return !r.disabled; }).length;
    // Icons only as a full column: style.icon on AND every row has one. A half-filled column of icons and gaps
    // pulls the eye off the titles, so a list with any row missing an icon shows none.
    s._icons = !!s.icon && rows.length > 0 && rows.every(function (r) { return !!r.icon || !!r.tile; });
    var search = s.search === true || (s.search === 'auto' && nPick > 8);
    var html = [];
    if (o.headerHtml) html.push('<div class="fld-head-html">' + o.headerHtml + '</div>');
    if (o.header) html.push('<div class="fld-head">' + esc(o.header) + '</div>');
    if (search) html.push('<div class="fld-search"><input type="search" placeholder="' + flMsg('ui.fldrop.search_placeholder', null, "Search…") + '" aria-label="' + flMsg('ui.fldrop.search_aria', null, "Search the list") + '" autocomplete="off"></div>');
    html.push('<div class="fld-list" role="' + (s.kind === 'action' ? 'menu' : 'listbox') + '"' + (s.multi ? ' aria-multiselectable="true"' : '') + '>');
    var lastGroup = null;
    rows.forEach(function (r, i) {
      var g = r.group || '';
      // A group's title over its rows ("Export as" over CSV and Excel). Leaving a group for loose rows draws a line,
      // so they don't read as part of the group above.
      if (g !== lastGroup && !r._current) {
        if (g) html.push('<div class="fld-group">' + esc(g) + '</div>');
        else if (lastGroup && !r.sep) html.push('<div class="fld-sep" role="separator"></div>');
        lastGroup = g;
      }
      html.push(rowHtml(r, i, s));
    });
    html.push('<div class="fld-none" hidden>' + flMsg('ui.fldrop.no_match', null, "No match") + '</div></div>');
    if ((o.footer && o.footer.length) || o.footerNote) {
      html.push('<div class="fld-foot">' + (o.footer || []).map(function (f, k) {
        return '<button type="button" class="fld-row" data-foot="' + k + '">' + (f.icon ? '<span class="fld-ico" aria-hidden="true">' + f.icon + '</span>' : '') + '<span class="fld-lbl">' + esc(f.label) + '</span></button>';
      }).join('') + (o.footerNote ? '<span class="fld-note">' + esc(o.footerNote) + '</span>' : '') + '</div>');
    }
    var menu = document.createElement('div');
    menu.className = 'fld-menu' + (s.rows === 'detailed' ? ' fld-detailed' : '') + (s._reorder ? ' fld-reorder' : '');
    if (o.menuId) menu.id = o.menuId;
    menu.tabIndex = -1;
    var pad = Math.max(0, +s.selectionPadding || 0);
    var match = s.selectionHeight === 'match' && tm;
    var rowH = match ? tm.h : Math.max(20, +s.selectionHeight || 30);
    // Corners: matched to the button, the menu concentric around it (button radius + padding); otherwise the
    // menu is 14px and its rows concentric inside it.
    var rowR = match ? tm.radius : Math.max(4, 14 - pad);
    menu.style.setProperty('--fld-pad', pad + 'px');
    menu.style.setProperty('--fld-h', rowH + 'px');
    menu.style.setProperty('--fld-r', rowR + 'px');
    menu.style.setProperty('--fld-mr', (match ? rowR + pad : 14) + 'px');
    // Matched: the rows also take the button's text inset and type, so the picked label doesn't shift when it opens.
    if (match) { menu.style.setProperty('--fld-px', tm.px + 'px'); menu.style.fontSize = tm.fs; }
    menu.style.setProperty('--fld-dur', Math.max(0, +s.animationDuration || 0) + 'ms');
    menu.innerHTML = '<div class="fld-body">' + html.join('') + '</div>';
    if (s.animateShadow === false) menu.classList.add('fld-shadow-late');
    // shadowSize: the two-layer shadow scaled (offset and blur grow together; dark mode keeps its deeper alphas).
    var SIZE = { none: 0, small: 0.5, medium: 1, large: 1.6 };
    var k = typeof s.shadowSize === 'number' ? Math.max(0, s.shadowSize) : (SIZE[s.shadowSize] != null ? SIZE[s.shadowSize] : 1);
    if (k !== 1) {
      var dark = document.documentElement.getAttribute('data-theme') === 'dark';
      var a1 = dark ? 0.55 : 0.22, a2 = dark ? 0.35 : 0.06, c = dark ? '0, 0, 0' : '10, 18, 40';
      menu.style.setProperty('--fld-shadow', k === 0 ? 'none'
        : '0 ' + (18 * k).toFixed(1) + 'px ' + (48 * k).toFixed(1) + 'px rgba(' + c + ', ' + a1 + '), 0 ' + (2 * k).toFixed(1) + 'px ' + (6 * k).toFixed(1) + 'px rgba(' + c + ', ' + a2 + ')');
    }
    return { menu: menu, rows: rows };
  }

  function place(menu, trigger, o, s, rows) {
    var EDGE = 8, r = trigger.getBoundingClientRect();
    document.body.appendChild(menu);
    // Width: the field's, the longest row's (160–380), or a number.
    var natural = Math.ceil(menu.scrollWidth) + 2, w;
    var matchW = o.width === 'match' || (o.width == null && s.selectionHeight === 'match');
    var pad = Math.max(0, +s.selectionPadding || 0);
    if (typeof o.width === 'number') w = o.width;
    else if (matchW) w = r.width + pad * 2;          // the picked row is exactly the button's width
    else if (o.width === 'field') w = r.width;
    else w = Math.min(380, Math.max(160, natural, (s.kind === 'select' || s.special) ? r.width : 0));
    w = Math.min(w, window.innerWidth - EDGE * 2);
    menu.style.width = Math.round(w) + 'px';
    var maxH = o.maxHeight === false ? window.innerHeight - EDGE * 2 : Math.min(o.maxHeight || 320, window.innerHeight - EDGE * 2);
    menu.style.maxHeight = maxH + 'px';
    var list = menu.querySelector('.fld-list'), h = menu.offsetHeight;
    var onRow = menu.querySelector('.fld-row.on');
    var top;
    if ((s.kind === 'select' || s.special) && onRow && !s.multi) {
      // Opens around the choice: the picked row lies over the trigger.
      var rowTop = onRow.getBoundingClientRect().top - menu.getBoundingClientRect().top;
      var want = r.top + (r.height - onRow.offsetHeight) / 2;
      top = want - rowTop;
      var clamped = Math.max(EDGE, Math.min(top, window.innerHeight - h - EDGE));
      if (clamped !== top && list) list.scrollTop = Math.max(0, list.scrollTop + (clamped - top) * -1);
      top = clamped;
      menu.style.setProperty('--fld-start', Math.round(rowTop + onRow.offsetHeight) + 'px');
    } else {
      top = r.bottom + 4;
      if (top + h > window.innerHeight - EDGE && r.top - h - 4 >= EDGE) top = r.top - h - 4;   // flip above
      top = Math.max(EDGE, Math.min(top, window.innerHeight - h - EDGE));
    }
    var left = matchW ? r.left - pad : (o.align === 'right' ? r.right - w : r.left);
    left = Math.max(EDGE, Math.min(left, window.innerWidth - w - EDGE));
    menu.style.top = Math.round(top) + 'px'; menu.style.left = Math.round(left) + 'px';
    // Start from no height: a line through the button's middle that opens up and down (a select, animateFromCenter),
    // or the edge next to the button that opens away from it (below: down; flipped above: up).
    var H = menu.offsetHeight, ct, cb;
    if (s.animateFromCenter && (s.kind === 'select' || s.special)) {
      var mid = Math.max(0, Math.min(H, r.top + r.height / 2 - top));
      ct = mid; cb = H - mid;
    } else if (top < r.top) { ct = H; cb = 0; }      // flipped above the button
    else { ct = 0; cb = H; }
    menu.style.setProperty('--fld-ct', Math.round(ct) + 'px');
    menu.style.setProperty('--fld-cb', Math.round(cb) + 'px');
    menu.classList.add('fld-in');
    menu.addEventListener('animationend', function done(e) {
      if (e.target !== menu.firstChild) return;      // the body's clip ends with the surface
      menu.classList.remove('fld-in'); menu.classList.add('fld-done'); menu.removeEventListener('animationend', done);
    });
  }

  function rowsEls(menu) { return Array.prototype.slice.call(menu.querySelectorAll('.fld-list .fld-row')).filter(function (b) { return !b.hidden && !b.disabled; }); }
  function setAct(menu, b) {
    Array.prototype.forEach.call(menu.querySelectorAll('.fld-row.act'), function (x) { x.classList.remove('act'); });
    if (b) { b.classList.add('act'); b.scrollIntoView({ block: 'nearest' }); }
  }
  function run(fn, row, picked) {
    if (typeof fn === 'function') return fn(picked, row);
    if (typeof fn === 'string' && fn) return new Function('value', 'row', fn)(picked, row);   // the app's code-string handlers
  }

  function choose(b) {
    if (!open || !b) return;
    var row = open.rows[+b.dataset.i], s = open.style, o = open.opts;
    if (!row || row.disabled) return;
    if (s.multi) {
      row.on = !row.on; b.classList.toggle('on', row.on); b.setAttribute('aria-selected', row.on);
      var ck = b.querySelector('.fld-ck'); if (ck) ck.textContent = row.on ? '✓' : '';
      var vals = open.rows.filter(function (r) { return r.on; }).map(function (r) { return r.value; });
      if (o.onPick) run(o.onPick, row, vals);
      return;   // stays open
    }
    if (s.sort === 'recent') noteRecent(o.id, row.value);
    var cb = row.onclick || o.onPick;
    flDropdownClose();
    run(cb, row, row.value);
  }

  // Drag to reorder (reorder: true): press a row's grip and move; the row follows the pointer between its
  // neighbours, and on release onReorder gets the values in the new order. Pointer events, so touch works too.
  function wireReorder(menu, o) {
    var list = menu.querySelector('.fld-list');
    if (!list) return;
    list.addEventListener('pointerdown', function (e) {
      var grip = e.target.closest('.fld-grip'); if (!grip) return;
      var row = grip.closest('.fld-row[data-i]'); if (!row) return;
      e.preventDefault(); e.stopPropagation();
      var moved = false;
      row.classList.add('fld-dragging');
      var move = function (ev) {
        var rows = Array.prototype.slice.call(list.querySelectorAll('.fld-row[data-i]'));
        for (var k = 0; k < rows.length; k++) {
          var r = rows[k]; if (r === row) continue;
          var b = r.getBoundingClientRect();
          if (ev.clientY > b.top && ev.clientY < b.bottom) {
            list.insertBefore(row, ev.clientY > b.top + b.height / 2 ? r.nextSibling : r);
            moved = true; break;
          }
        }
      };
      var up = function () {
        window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true);
        row.classList.remove('fld-dragging');
        if (!moved || !open || open.menu !== menu) return;
        menu._fldDragged = true; setTimeout(function () { menu._fldDragged = false; }, 0);
        var vals = Array.prototype.map.call(list.querySelectorAll('.fld-row[data-i]'), function (r) { return open.rows[+r.dataset.i].value; });
        if (o.onReorder) run(o.onReorder, null, vals);
      };
      // On the window, not the grip: moving the row in the page drops a pointer capture, and the release was lost.
      window.addEventListener('pointermove', move, true); window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
    });
  }

  window.flDropdownClose = function (instant) {
    if (!open) return;
    var m = open.menu, t = open.trigger; open = null;
    if (t) t.setAttribute('aria-expanded', 'false');
    if (instant) { m.remove(); return; }
    m.classList.add('fld-out');
    setTimeout(function () { m.remove(); }, 200);
  };

  window.flDropdownOpen = function (trigger, o) {
    o = o || {};
    var given = o.style || {};
    var s = Object.assign({ kind: 'action' }, KIND[given.kind || 'action'] || KIND.action, given);
    flDropdownClose(true);
    var tr = trigger.getBoundingClientRect(), tcs = getComputedStyle(trigger);
    var tm = { h: Math.round(tr.height), radius: parseFloat(tcs.borderTopLeftRadius) || 8,
               px: parseFloat(tcs.paddingLeft) || 10, fs: tcs.fontSize, fw: tcs.fontWeight };
    var b = build(o, s, tm), menu = b.menu;
    place(menu, trigger, o, s, b.rows);
    open = { menu: menu, trigger: trigger, opts: o, style: s, rows: b.rows };
    trigger.setAttribute('aria-expanded', 'true');
    var input = menu.querySelector('.fld-search input');
    menu.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    menu.addEventListener('click', function (e) {
      e.stopPropagation();
      var f = e.target.closest('[data-foot]');
      if (f) { var fd = o.footer[+f.dataset.foot]; flDropdownClose(); run(fd && fd.onclick, fd, null); return; }
      if (e.target.closest('.fld-grip') || menu._fldDragged) { menu._fldDragged = false; return; }
      var r = e.target.closest('.fld-row[data-i]'); if (r) choose(r);
    });
    menu.addEventListener('pointerover', function (e) { var r = e.target.closest('.fld-row[data-i]'); if (r && !r.disabled) setAct(menu, r); });
    if (input) input.addEventListener('input', function () {
      var q = input.value.trim().toLowerCase(), shown = 0;
      Array.prototype.forEach.call(menu.querySelectorAll('.fld-row[data-i]'), function (r) {
        var hit = !q || r.textContent.toLowerCase().indexOf(q) >= 0; r.hidden = !hit; if (hit) shown++;
      });
      Array.prototype.forEach.call(menu.querySelectorAll('.fld-group'), function (g) {
        var n = g.nextElementSibling, any = false;
        while (n && !n.classList.contains('fld-group')) { if (n.classList.contains('fld-row') && !n.hidden) any = true; n = n.nextElementSibling; }
        g.hidden = !any;
      });
      menu.querySelector('.fld-none').hidden = shown > 0;
      setAct(menu, rowsEls(menu)[0]);
    });
    if (s._reorder) wireReorder(menu, o);
    menu.addEventListener('keydown', function (e) {
      var list = rowsEls(menu), cur = menu.querySelector('.fld-row.act'), i = list.indexOf(cur);
      if (e.key === 'ArrowDown') { e.preventDefault(); setAct(menu, list[Math.min(list.length - 1, i + 1)] || list[0]); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setAct(menu, list[Math.max(0, i - 1)] || list[0]); }
      else if (e.key === 'Enter') { e.preventDefault(); if (cur) choose(cur); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); flDropdownClose(); try { trigger.focus(); } catch (_) {} }
      else if (input && e.key.length === 1 && document.activeElement !== input && !e.metaKey && !e.ctrlKey) { input.focus(); }
    });
    setAct(menu, menu.querySelector('.fld-row.on:not(:disabled)'));
    try { (input || menu).focus({ preventScroll: true }); } catch (_) {}
    return menu;
  };

  window.flDropdownToggle = function (evt, o) {
    if (evt && evt.stopPropagation) evt.stopPropagation();
    var t = evt && (evt.currentTarget && evt.currentTarget.nodeType === 1 ? evt.currentTarget : evt.target);
    if (t && t.closest) t = t.closest('button, [role="button"]') || t;
    if (open && open.trigger === t) { flDropdownClose(); return; }
    if (t) flDropdownOpen(t, o);
  };

  // A <select data-fl-engine> opens as the engine's select (Sort's column picker first, Dec 2026): its options,
  // the pick on its button's band; a pick sets the select and fires its change, so the page's onchange runs as before.
  function openSelect(sel) {
    if (open && open.trigger === sel) { flDropdownClose(); return; }
    flDropdownOpen(sel, { style: { kind: 'select' }, rows: flRows(sel), width: 'field',
      onPick: function (v) { if (sel.value !== String(v)) { sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); } try { sel.focus({ preventScroll: true }); } catch (_) {} } });
  }
  document.addEventListener('mousedown', function (e) {
    if (e.button) return;
    var sel = e.target && e.target.closest && e.target.closest('select[data-fl-engine]');
    if (!sel || sel.disabled) return;
    e.preventDefault(); e.stopPropagation();
    openSelect(sel);
  }, true);
  document.addEventListener('keydown', function (e) {
    var sel = e.target && e.target.matches && e.target.matches('select[data-fl-engine]') ? e.target : null;
    if (!sel || sel.disabled || [' ', 'Enter', 'ArrowDown', 'ArrowUp'].indexOf(e.key) < 0 || (open && open.trigger === sel)) return;
    e.preventDefault(); openSelect(sel);
  }, true);

  document.addEventListener('mousedown', function (e) { if (open && !open.menu.contains(e.target) && !(open.trigger && open.trigger.contains(e.target))) flDropdownClose(); });
  window.addEventListener('resize', function () { flDropdownClose(true); });
  // window._fldHoldOpen: a control inside the open menu is redrawing the page under it (Documents › Folder tree), so its scroll resets aren't the user scrolling away.
  document.addEventListener('scroll', function (e) { if (window._fldHoldOpen) return; if (open && !(e.target && e.target.nodeType === 1 && open.menu.contains(e.target))) flDropdownClose(true); }, true);
})();
