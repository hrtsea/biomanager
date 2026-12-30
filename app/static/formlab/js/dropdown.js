var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// FL MENU — universal dropdown menus
// ------------------------------------------------------------
// One controller for every "button ▾ → panel" menu in the app (export menus,
// Saved views, …). The panel is written in place next to its trigger (hidden),
// and on open it is PORTALED to <body> with position:fixed, anchored under the
// trigger and clamped to the viewport (flips above when there is no room
// below). That is what fixes "the export menu opens inside the ⋯ overflow
// panel / inside a clipped container": the panel never lives inside whatever
// box the trigger happened to be parked in. Closes on outside click, Escape,
// resize, scroll, or a click on any item. One menu open at a time.
//
//   trigger:  <button onclick="flMenuToggle('my-dd', event)">Export ▾</button>
//   panel:    <div id="my-dd" class="fl-menu">…flMenuItemHtml(…)…</div>
//
// flMenuItemHtml({ onclick, label, icon?, tag?, sub?, pro?, title?, sep?, danger? })
// renders one standard row: bold label, muted tag, optional PRO pill (the
// tier mark — a gated row's label turns blue via CSS), muted second line.
// The legacy _testCompareToggleDropdown(id, evt) delegates here.
// ============================================================
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  var open = null;       // { menu, home, placeholder, style, anchor }

  function anchorFor(trigger) {
    // A trigger parked in the topbar ⋯ overflow panel: anchor to the ⋯ button
    // and close that panel, so the menu never floats over a panel that is
    // about to disappear (the overflow closes on any click inside it).
    var of = trigger && trigger.closest ? trigger.closest('.topbar-of-menu') : null;
    if (of) {
      var btn = of.parentElement && of.parentElement.querySelector('.topbar-of-btn');
      of.classList.remove('open');
      if (btn) { btn.setAttribute('aria-expanded', 'false'); return btn; }
    }
    return trigger;
  }

  function position() {
    if (!open) return;
    var m = open.menu, a = open.anchor;
    var r = a.getBoundingClientRect();
    var vw = window.innerWidth, vh = window.innerHeight;
    var mw = m.offsetWidth, mh = m.offsetHeight;
    var left = Math.round(m.getAttribute('data-align') === 'left' ? r.left : r.right - mw);   // right-aligned to the trigger, or its left edge (pickers)
    if (left < 8) left = 8;
    if (left + mw > vw - 8) left = Math.max(8, vw - 8 - mw);
    var top = Math.round(r.bottom + 4);
    m.classList.remove('fl-menu-up');
    if (top + mh > vh - 8) {
      if (r.top - 4 - mh >= 8) { top = Math.round(r.top - 4 - mh); m.classList.add('fl-menu-up'); }   // flip above (unfolds upward)
      else { top = Math.max(8, vh - 8 - mh); m.style.maxHeight = (vh - 16) + 'px'; }
    }
    m.style.left = left + 'px';
    m.style.top = top + 'px';
  }

  function onDocClick(e) {
    if (!open) return;
    if (open.menu.contains(e.target)) return;
    if (open.anchor && open.anchor.contains && open.anchor.contains(e.target)) return;
    flMenuClose();
  }
  function onKey(e) { if (e.key === 'Escape' && open) { flMenuClose(); } }
  function onScroll(e) { if (open && !(e.target && open.menu.contains && open.menu.contains(e.target))) flMenuClose(); }
  function onMenuClick(e) {
    // Any item click closes the menu AFTER the item's own handler ran (inline
    // onclick fires at target phase; this listener is on the panel, bubble).
    var item = e.target && e.target.closest ? e.target.closest('button, [role="menuitem"], a') : null;
    // data-keep-open: an item that changes the menu itself (Views: Share, Copy to Mine) keeps it open.
    if (item && item.hasAttribute && item.hasAttribute('data-keep-open')) return;
    if (item && open && open.menu.contains(item)) setTimeout(flMenuClose, 0);
  }
  // The open menu's contents changed size (rows moved between groups): anchor it again.
  window.flMenuReposition = function () { position(); };

  window.flMenuClose = function () {
    if (!open) return;
    var o = open; open = null;
    // Focus inside the menu (a picker's filter, a row) goes back to the button that opened it, so a keyboard user
    // keeps their place after Esc or a pick (QA 14 Nov: it fell to the page). A trigger redrawn by the pick is gone; fine.
    var hadFocus = false; try { hadFocus = !!(document.activeElement && o.menu.contains(document.activeElement)); } catch (_) {}
    // A readings menu dismissed without opening anything must not leave its
    // chart return-hint armed for some unrelated later navigation.
    if (o.menu.id === 'fl-readings-menu') setTimeout(function () {
      try { if (typeof _pendingReturnHint !== 'undefined' && _pendingReturnHint && (_pendingReturnHint.viz || _pendingReturnHint.stab || _pendingReturnHint.badge)) _pendingReturnHint = null; } catch (_) {}
    }, 0);
    o.menu.classList.remove('open');
    o.menu.removeEventListener('click', onMenuClick);
    o.menu.setAttribute('style', o.style);          // restore the in-place (hidden) styling
    if (o.placeholder && o.placeholder.parentNode) o.placeholder.parentNode.replaceChild(o.menu, o.placeholder);
    else if (o.home && o.home.parentNode) o.home.appendChild(o.menu);
    document.removeEventListener('click', onDocClick, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', onScroll, true);
    if (o.trigger && o.trigger.setAttribute) o.trigger.setAttribute('aria-expanded', 'false');
    if (hadFocus && o.trigger && o.trigger.isConnected && o.trigger.focus) { try { o.trigger.focus({ preventScroll: true }); } catch (_) {} }
  };

  window.flMenuOpen = function (id, trigger) {
    var menu = document.getElementById(id);
    if (!menu) return;
    if (open && open.menu === menu) return;
    flMenuClose();
    trigger = trigger || document.activeElement;
    var anchor = anchorFor(trigger);
    var placeholder = document.createComment('fl-menu:' + id);
    var home = menu.parentNode;
    if (home) home.replaceChild(placeholder, menu);
    open = { menu: menu, home: home, placeholder: placeholder, style: menu.getAttribute('style') || '', anchor: anchor, trigger: trigger };
    // Portal: fixed, on <body>, above everything. The in-place inline styles
    // are KEPT (min/max-width, max-height, overflow-y…) and only the anchoring
    // ones are overridden (display:none / position:absolute / top:100% / right:0).
    menu.setAttribute('style', open.style + ';position:fixed;z-index:1400;display:block;left:0;top:0;right:auto;bottom:auto;margin:0');
    document.body.appendChild(menu);
    menu.classList.add('open');
    position();
    menu.addEventListener('click', onMenuClick);
    if (trigger && trigger.setAttribute) trigger.setAttribute('aria-expanded', 'true');
    // Defer the outside-click closer one tick so the opening click can't close it.
    setTimeout(function () {
      if (!open || open.menu !== menu) return;
      document.addEventListener('click', onDocClick, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', position);
      window.addEventListener('scroll', onScroll, true);
    }, 0);
  };

  window.flMenuToggle = function (id, evt) {
    if (evt && evt.stopPropagation) evt.stopPropagation();
    if (open && open.menu && open.menu.id === id) { flMenuClose(); return; }
    var trigger = evt && (evt.currentTarget || evt.target);
    if (trigger && trigger.closest) trigger = trigger.closest('button, [role="button"]') || trigger;
    if (!evt) { flMenuClose(); return; }         // item handlers call toggle(id) with no event = close
    flMenuOpen(id, trigger);
  };

  // Standard row markup. Escaping is the caller's job for label/sub (they may
  // carry markup: icons, <strong>); onclick/title are attribute-escaped here.
  var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); };
  window.flMenuItemHtml = function (o) {
    o = o || {};
    var cls = 'fl-menu-item' + (o.sep ? ' fl-menu-sep' : '') + (o.danger ? ' fl-menu-danger' : '');
    return '<button type="button" class="' + cls + '" onclick="' + esc(o.onclick || '') + '"' + (o.title ? ' title="' + esc(o.title) + '"' : '') + '>' +
      '<span class="fl-menu-main">' + (o.icon || '') + '<strong>' + (o.label || '') + '</strong>' +
        (o.tag ? ' <span class="fl-menu-tag">' + o.tag + '</span>' : '') +
        (o.pro ? ' <span class="fl-pro" aria-hidden="true"' + (typeof o.pro === 'string' ? ' title="' + esc(o.pro) + '"' : '') + '></span>' : '') +
      '</span>' +
      (o.sub ? '<span class="fl-menu-sub">' + o.sub + '</span>' : '') +
    '</button>';
  };
  // ---- Parameter picker (14 Nov) -------------------------------------------------------------------------
  // A long dropdown (60+ parameters) as TTLab's own menu instead of the browser's: on a Mac the system menu
  // blinks the pick and fades before the page hears it (~0.2 s), and it can't be filtered. Same box when closed
  // (the select's border, size and chevron), opens at once with the pick in view, type to filter, ↑ ↓ Enter, Esc.
  // It takes the option HTML the select had (optgroups, selected, disabled), so the lists stay where they're built.
  //   flParamPickHtml('ta-rank-pick', optionsHtml, { onpick: '_taSetRankingsParam', args: [], style: 'max-width:280px', tip })
  // onpick(...args, value) runs on a pick. An option's text after its value ("pH (235)", "Viscosity — 2 instruments")
  // shows muted on the right.
  function pickParts(o) {
    var v = o.value, t = (o.textContent || '').replace(/\s+/g, ' ').trim(), name = t, tail = '';
    if (v && t.indexOf(v) === 0 && t.length > v.length) {
      name = v; tail = t.slice(v.length).trim().replace(/^[—·-]\s*/, '');
      var m = /^\(([^()]*)\)$/.exec(tail); if (m) tail = m[1];
    }
    return { v: v, name: name, tail: tail, dis: o.disabled, on: o.selected && !!v };
  }
  window.flParamPickHtml = function (id, optionsHtml, o) {
    o = o || {};
    var tpl = document.createElement('template');
    tpl.innerHTML = '<select>' + (optionsHtml || '') + '</select>';
    var sel = tpl.content.firstChild, groups = [], n = 0, cur = null, first = null;
    Array.prototype.forEach.call(sel ? sel.children : [], function (c) {
      var g = c.tagName === 'OPTGROUP' ? { label: c.label, items: [] } : null;
      var opts = g ? c.children : [c];
      if (!g) { g = groups.length && groups[groups.length - 1].loose ? groups[groups.length - 1] : { label: '', items: [], loose: true }; if (groups[groups.length - 1] !== g) groups.push(g); }
      else groups.push(g);
      Array.prototype.forEach.call(opts, function (op) {
        var it = pickParts(op);
        if (!it.v && !it.on) { if (op.selected || !first) first = it; return; }   // a placeholder ("— pick —") is the empty label only
        g.items.push(it); n++;
        if (it.on) cur = it;
      });
    });
    groups = groups.filter(function (g) { return g.items.length; });
    var shown = cur || first || { name: o.placeholder || '', tail: '' };
    var args = JSON.stringify(o.args || []);
    var row = function (it) {
      return '<button type="button" class="fl-ppick-row' + (it.on ? ' on' : '') + '" role="option" aria-selected="' + it.on + '" data-v="' + esc(it.v) + '" data-n="' + esc(it.name) + '"' + (it.dis ? ' disabled' : '') + ' onclick="_flParamPickChoose(this)">' +
        '<span class="fl-ppick-ck" aria-hidden="true">' + (it.on ? '✓' : '') + '</span><span class="fl-ppick-nm">' + esc(it.name) + '</span>' + (it.tail ? '<span class="fl-ppick-ct">' + esc(it.tail) + '</span>' : '') + '</button>';
    };
    return '<button type="button" class="fl-ppick-trig' + (o.cls ? ' ' + esc(o.cls) : '') + '" aria-haspopup="listbox" aria-expanded="false" onclick="flParamPickOpen(\'' + esc(id) + '\', event)"' + (n ? '' : ' disabled') +
        (o.style ? ' style="' + esc(o.style) + '"' : '') + (o.tip != null ? ' data-tip="' + esc(o.tip) + '" data-tip-cropped' : '') + '>' +
        '<span class="fl-ppick-nm' + (cur ? '' : ' fl-ppick-ph') + '">' + esc(shown.name) + '</span>' + (cur && cur.tail ? ' <span class="fl-ppick-ct">' + esc(cur.tail) + '</span>' : '') + '</button>' +
      '<div id="' + esc(id) + '" class="fl-menu fl-ppick-menu" data-align="left" data-onpick="' + esc(o.onpick || '') + '" data-args="' + esc(args) + '">' +
        (n > 8 ? '<div class="fl-ppick-search"><input type="text" placeholder="Filter ' + n + ' ' + esc(o.noun || 'parameters') + '" aria-label="Filter" autocomplete="off" oninput="_flParamPickFilter(this)" onkeydown="_flParamPickKey(event, this)"></div>' : '') +
        '<div class="fl-ppick-list" role="listbox" tabindex="-1" onkeydown="_flParamPickKey(event, this)" onmousemove="_flParamPickHover(event, this)">' + groups.map(function (g) {
          return (g.label ? '<div class="fl-ppick-cap">' + esc(g.label) + '</div>' : '') + g.items.map(row).join('');
        }).join('') + '<div class="fl-ppick-none" hidden>No match</div></div>' +
        '<div class="fl-ppick-foot" hidden></div>' +
      '</div>';
  };
  function pickRows(menu) { return Array.prototype.slice.call(menu.querySelectorAll('.fl-ppick-row')).filter(function (r) { return !r.hidden && !r.disabled; }); }
  function pickActive(menu, row) {
    Array.prototype.forEach.call(menu.querySelectorAll('.fl-ppick-row.act'), function (r) { r.classList.remove('act'); });
    if (!row) return;
    row.classList.add('act');
    var list = menu.querySelector('.fl-ppick-list');
    if (list) { var top = row.offsetTop - list.offsetTop; if (top < list.scrollTop) list.scrollTop = top - 4; else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight - list.clientHeight + 4; }
  }
  window.flParamPickOpen = function (id, evt) {
    var wasOpen = open && open.menu && open.menu.id === id;
    flMenuToggle(id, evt);
    if (wasOpen || !open || open.menu.id !== id) return;
    var menu = open.menu, trig = open.trigger;
    if (trig && trig.getBoundingClientRect) { menu.style.minWidth = Math.max(240, Math.round(trig.getBoundingClientRect().width)) + 'px'; position(); }
    var q = menu.querySelector('.fl-ppick-search input');
    if (q && q.value) { q.value = ''; window._flParamPickFilter(q); }
    var on = menu.querySelector('.fl-ppick-row.on');
    var list = menu.querySelector('.fl-ppick-list');
    if (on && list) list.scrollTop = Math.max(0, on.offsetTop - list.offsetTop - list.clientHeight / 2 + on.offsetHeight / 2);
    pickActive(menu, on || pickRows(menu)[0]);
    // A touch screen gets the list, not the filter: focusing the filter there pops the on-screen keyboard over the
    // list before anyone asked to type (QA 14 Nov, phone width). Tapping the filter still brings it up.
    var touch = false; try { touch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (_) {}
    setTimeout(function () { ((touch ? null : q) || list).focus({ preventScroll: true }); }, 0);
  };
  window._flParamPickFilter = function (input) {
    var menu = input.closest('.fl-ppick-menu'); if (!menu) return;
    var q = String(input.value || '').toLowerCase().trim(), shown = 0, total = 0;
    var mark = function (s) { var i = q ? s.toLowerCase().indexOf(q) : -1; return i < 0 ? esc(s) : esc(s.slice(0, i)) + '<mark>' + esc(s.slice(i, i + q.length)) + '</mark>' + esc(s.slice(i + q.length)); };
    var cap = null, capHas = false;
    Array.prototype.forEach.call(menu.querySelectorAll('.fl-ppick-cap, .fl-ppick-row'), function (el) {
      if (el.classList.contains('fl-ppick-cap')) { if (cap) cap.hidden = !capHas; cap = el; capHas = false; return; }
      var name = el.getAttribute('data-n') || '', hit = !q || name.toLowerCase().indexOf(q) >= 0;
      total++; el.hidden = !hit; if (hit) { shown++; capHas = true; }
      el.querySelector('.fl-ppick-nm').innerHTML = mark(name);
    });
    if (cap) cap.hidden = !capHas;
    var none = menu.querySelector('.fl-ppick-none'); if (none) none.hidden = shown > 0;
    var foot = menu.querySelector('.fl-ppick-foot');
    if (foot) { foot.hidden = !q; foot.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.dropdown.text.assigned.06f198cdc6", { defaultValue: "{{p0}} of {{p1}}", p0: shown, p1: total }) : (shown + ' of ' + total)); }
    pickActive(menu, pickRows(menu)[0]);
    window.flMenuReposition();
  };
  window._flParamPickKey = function (e, el) {
    var menu = el.closest('.fl-ppick-menu'); if (!menu) return;
    var rows = pickRows(menu), act = menu.querySelector('.fl-ppick-row.act'), i = rows.indexOf(act);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      pickActive(menu, rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))] || rows[0]);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (act && !act.hidden) window._flParamPickChoose(act);
    }
  };
  // The highlight follows the mouse too, so pointing and the arrow keys move one marker (Enter picks it). Only a
  // real move counts: rows scrolled under a still pointer by the arrow keys must not pull it back.
  window._flParamPickHover = function (e, list) {
    var xy = e.clientX + ',' + e.clientY; if (list._flXY === xy) return; list._flXY = xy;
    var row = e.target && e.target.closest && e.target.closest('.fl-ppick-row'), menu = list.closest('.fl-ppick-menu');
    if (!row || !menu || row.hidden || row.disabled || row.classList.contains('act')) return;
    Array.prototype.forEach.call(menu.querySelectorAll('.fl-ppick-row.act'), function (r) { r.classList.remove('act'); });
    row.classList.add('act');
  };
  window._flParamPickChoose = function (row) {
    var menu = row && row.closest('.fl-ppick-menu'); if (!menu || row.disabled) return;
    var fn = menu.getAttribute('data-onpick'), args = [];
    try { args = JSON.parse(menu.getAttribute('data-args') || '[]'); } catch (_) {}
    var v = row.getAttribute('data-v'), id = menu.id;
    flMenuClose();
    if (fn && /^[A-Za-z_$][\w$]*$/.test(fn) && typeof window[fn] === 'function') window[fn].apply(null, args.concat([v]));
    // The pick usually redraws the view, box included: focus the new box (same menu id) so the keyboard stays put.
    var nb = null;
    Array.prototype.some.call(document.querySelectorAll('.fl-ppick-trig'), function (b) { if ((b.getAttribute('onclick') || '').indexOf("flParamPickOpen('" + id + "'") === 0) { nb = b; return true; } return false; });
    if (nb && document.activeElement !== nb) { try { nb.focus({ preventScroll: true }); } catch (_) {} }
  };
  // "Open in ▾": every Analyze view's hand-offs in one menu, first on its bar (Jun, 21 Oct: "make sure they are not
  // too crowded and placed logically"): Open in · Views · Export · Ask AI. Natural width, a tip, no native title.
  window.flOpenInHtml = function (id, itemsHtml, tip) {
    return '<button type="button" class="btn btn-secondary btn-sm fl-open-in" aria-haspopup="true" aria-expanded="false" onclick="flMenuToggle(\'' + esc(id) + '\', event)" data-tip="' + esc(tip || flMsg('ui.nav.open_in_tip', null, "Take this to another view")) + '">' +
      '<img class="emoji-icon-sm" src="icns-svg/actions/open.svg?v=b20b833c6f" alt=""> ' + flMsg('ui.nav.open_in', null, "Open in") + ' <span class="fl-dd-chev fl-menu-chev" aria-hidden="true"></span></button>' +
      '<div id="' + esc(id) + '" class="fl-menu tc-dropdown" style="min-width:270px">' + itemsHtml + '</div>';
  };
  // Export trigger button shared by the Analyze views.
  window.flMenuTriggerHtml = function (id, label, title, iconHtml, extraCls) {
    return '<button type="button" class="btn btn-secondary btn-sm ' + (extraCls || '') + '" aria-haspopup="true" aria-expanded="false" onclick="flMenuToggle(\'' + esc(id) + '\', event)"' + (title ? ' title="' + esc(title) + '"' : '') + '>' +
      (iconHtml || '') + ' ' + label + ' <span class="fl-dd-chev fl-menu-chev" aria-hidden="true"></span></button>';
  };
})();
