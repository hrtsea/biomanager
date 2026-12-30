/* Site i18n floating quick switcher (fork-owned).
   Source of truth: fork/i18n/runtime/fl-i18n-toggle.js; generated copy: js/i18n/fl-i18n-toggle.js. */
(function (global) {
  'use strict';

  var api = global.FL_I18N;
  if (!api || typeof api.setLocale !== 'function') return;

  var POS_KEY = api.TOGGLE_POS_KEY || 'fl_i18n_toggle_pos';
  var HIDDEN_KEY = api.TOGGLE_HIDDEN_KEY || 'fl_i18n_toggle_hidden';
  var VISIBILITY_EVENT = api.TOGGLE_VISIBILITY_EVENT || 'fl-i18n-toggle-visibility';
  var SHORT_LABELS = { en: 'EN', 'zh-CN': '\u4e2d\u6587' };
  var toggleEl = null;
  var expandEl = null;
  var drag = null;
  var justDragged = false;

  function languageLabel(locale) {
    if (SHORT_LABELS[locale]) return SHORT_LABELS[locale];
    if (typeof api.localeName === 'function') return api.localeName(locale) || locale;
    return String(locale);
  }

  function languageList() {
    if (typeof api.supportedLocales === 'function') {
      var list = api.supportedLocales();
      if (Array.isArray(list) && list.length) return list;
    }
    return ['en', 'zh-CN'];
  }

  function t(key, fallback) {
    try {
      if (typeof api.t === 'function') return api.t(key, { defaultValue: fallback });
    } catch (_) {
      /* ignore */
    }
    return fallback;
  }

  function readStorage(key) {
    try {
      if (global.localStorage && typeof global.localStorage.getItem === 'function') {
        return global.localStorage.getItem(key);
      }
    } catch (_) {
      /* best effort */
    }
    return null;
  }

  function writeStorage(key, value) {
    try {
      if (global.localStorage && typeof global.localStorage.setItem === 'function') {
        global.localStorage.setItem(key, value);
      }
    } catch (_) {
      /* best effort */
    }
  }

  function removeStorage(key) {
    try {
      if (global.localStorage && typeof global.localStorage.removeItem === 'function') {
        global.localStorage.removeItem(key);
      }
    } catch (_) {
      /* best effort */
    }
  }

  function toggleClass(el, name, active) {
    if (!el) return;
    try {
      if (el.classList && typeof el.classList.toggle === 'function') {
        el.classList.toggle(name, !!active);
        return;
      }
    } catch (_) {
      /* fall through to className */
    }
    if (typeof el.className !== 'string') return;
    var parts = el.className.split(/\s+/).filter(function (token) { return token && token !== name; });
    if (active) parts.push(name);
    el.className = parts.join(' ');
  }

  function hasClass(el, name) {
    if (!el) return false;
    try {
      if (el.classList && typeof el.classList.contains === 'function') return el.classList.contains(name);
    } catch (_) {
      /* fall through to className */
    }
    return typeof el.className === 'string' && (' ' + el.className + ' ').indexOf(' ' + name + ' ') !== -1;
  }

  function toggledHidden() {
    return readStorage(HIDDEN_KEY) === '1';
  }

  function togglePos() {
    try {
      var pos = JSON.parse(readStorage(POS_KEY) || 'null');
      return pos && typeof pos.left === 'number' && typeof pos.top === 'number' ? pos : null;
    } catch (_) {
      return null;
    }
  }

  function saveTogglePos(left, top) {
    writeStorage(POS_KEY, JSON.stringify({ left: Math.round(left), top: Math.round(top) }));
  }

  function viewport() {
    var doc = global.document;
    var root = doc && doc.documentElement;
    return {
      width: global.innerWidth || (root && root.clientWidth) || 1024,
      height: global.innerHeight || (root && root.clientHeight) || 768,
    };
  }

  function applyTogglePos(left, top) {
    if (!toggleEl) return;
    var size = viewport();
    var rect = toggleEl.getBoundingClientRect ? toggleEl.getBoundingClientRect() : { width: 0, height: 0 };
    var width = rect.width || 0;
    var height = rect.height || 0;
    var clampedLeft = Math.max(4, Math.min(left, size.width - width - 4));
    var clampedTop = Math.max(4, Math.min(top, size.height - height - 4));
    toggleEl.style.left = Math.round(clampedLeft) + 'px';
    toggleEl.style.top = Math.round(clampedTop) + 'px';
    toggleEl.style.bottom = 'auto';
    toggleEl.style.right = 'auto';
  }

  function resetTogglePos() {
    if (!toggleEl) return;
    toggleEl.style.left = '';
    toggleEl.style.top = '';
    toggleEl.style.bottom = '';
    toggleEl.style.right = '';
    removeStorage(POS_KEY);
  }

  function applyHidden() {
    if (!toggleEl) return;
    var hidden = toggledHidden();
    toggleEl.hidden = hidden;
    toggleEl.style.display = hidden ? 'none' : '';
  }

  function syncExpandLabel() {
    if (!expandEl) return;
    var locale = typeof api.getLocale === 'function' ? api.getLocale() : 'en';
    expandEl.textContent = languageLabel(locale);
  }

  function rerenderCurrentView() {
    try {
      if (!global.document || global.document.readyState === 'loading') return;
      var view = (typeof currentView === 'string') ? currentView : '';
      if (!view || typeof navigate !== 'function') return;
      var params = typeof _currentParams !== 'undefined' ? _currentParams : null;
      navigate(view, params, true);
    } catch (_) {
      /* ignore */
    }
  }

  function setCollapsed(collapsed) {
    if (!toggleEl) return;
    toggleClass(toggleEl, 'is-collapsed', !!collapsed);
    if (typeof toggleEl.setAttribute === 'function') {
      toggleEl.setAttribute('data-collapsed', collapsed ? '1' : '0');
    }
    if (!collapsed) syncExpandLabel();
  }

  function canRestoreFloating() {
    try {
      var site = global.FL_CONFIG && global.FL_CONFIG.site;
      var labOrigin = site && site.labOrigin;
      var origin = global.location && global.location.origin;
      if (typeof labOrigin !== 'string' || !labOrigin || typeof origin !== 'string' || !origin) return false;
      var resolved = typeof URL === 'function' ? new URL(labOrigin, origin).origin : labOrigin;
      return resolved === origin;
    } catch (_) {
      return false;
    }
  }

  function findButton(target) {
    var node = target;
    while (node && node !== toggleEl) {
      var tag = String(node.tagName || node.nodeName || '').toLowerCase();
      if (tag === 'button') return node;
      node = node.parentElement || (node.parentNode && node.parentNode.nodeType === 1 ? node.parentNode : null);
    }
    return null;
  }

  function makeButton(doc, attrs, label) {
    var button = doc.createElement('button');
    button.type = 'button';
    button.className = 'fl-i18n-toggle-btn';
    button.textContent = label;
    if (typeof button.setAttribute === 'function') {
      button.setAttribute('translate', 'no');
      for (var name in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, name)) button.setAttribute(name, attrs[name]);
      }
    }
    return button;
  }

  function setLabel(el, text, title) {
    if (!el) return;
    el.title = title;
    if (typeof el.setAttribute === 'function') el.setAttribute('aria-label', title);
    if (text !== undefined) el.textContent = text;
  }

  function wireEvents(doc) {
    toggleEl.addEventListener('click', function (event) {
      if (justDragged) {
        event.preventDefault && event.preventDefault();
        event.stopPropagation && event.stopPropagation();
        return;
      }
      var button = findButton(event.target);
      if (!button || typeof button.getAttribute !== 'function') return;
      var lang = button.getAttribute('data-fl-i18n-lang');
      if (lang) {
        try {
          api.setLocale(lang);
        } catch (_) {
          /* ignore */
        }
        return;
      }
      var action = button.getAttribute('data-act');
      if (action === 'reset') resetTogglePos();
      else if (action === 'collapse') setCollapsed(true);
      else if (action === 'expand') setCollapsed(false);
      else if (action === 'hide') {
        if (typeof api.setFloatingVisible === 'function') api.setFloatingVisible(false);
      }
    });

    toggleEl.addEventListener('dblclick', function (event) {
      if (findButton(event.target)) return;
      resetTogglePos();
    });

    toggleEl.addEventListener('pointerdown', function (event) {
      if (event.button != null && event.button !== 0) return;
      var rect = toggleEl.getBoundingClientRect ? toggleEl.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
      drag = {
        dx: event.clientX - rect.left,
        dy: event.clientY - rect.top,
        width: rect.width,
        height: rect.height,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
      };
      if (typeof global.addEventListener === 'function') {
        global.addEventListener('pointermove', onDragMove);
        global.addEventListener('pointerup', onDragEnd);
        global.addEventListener('pointercancel', onDragEnd);
      }
    });

    function onDragMove(event) {
      if (!drag) return;
      if (!drag.moved) {
        if (Math.abs(event.clientX - drag.startX) < 4 && Math.abs(event.clientY - drag.startY) < 4) return;
        drag.moved = true;
        justDragged = true;
        toggleClass(toggleEl, 'dragging', true);
      }
      applyTogglePos(event.clientX - drag.dx, event.clientY - drag.dy);
      if (event.preventDefault) event.preventDefault();
    }

    function onDragEnd() {
      if (typeof global.removeEventListener === 'function') {
        global.removeEventListener('pointermove', onDragMove);
        global.removeEventListener('pointerup', onDragEnd);
        global.removeEventListener('pointercancel', onDragEnd);
      }
      if (!drag) return;
      var moved = drag.moved;
      drag = null;
      toggleClass(toggleEl, 'dragging', false);
      if (moved) {
        var rect = toggleEl.getBoundingClientRect ? toggleEl.getBoundingClientRect() : { left: 0, top: 0 };
        saveTogglePos(rect.left, rect.top);
        global.setTimeout(function () { justDragged = false; }, 0);
      }
    }

    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('fl-i18n-change', function () {
        try {
          if (typeof api.syncSwitchers === 'function') api.syncSwitchers(api.getLocale());
        } catch (_) {
          /* ignore */
        }
        syncExpandLabel();
        rerenderCurrentView();
      });
      doc.addEventListener(VISIBILITY_EVENT, function () {
        applyHidden();
      });
    }

    if (typeof global.addEventListener === 'function') {
      global.addEventListener('storage', function (event) {
        if (!event || event.key !== HIDDEN_KEY) return;
        applyHidden();
      });
    }
  }

  function makeToggle() {
    var doc = global.document;
    if (!doc || typeof doc.createElement !== 'function' || doc.getElementById('fl-i18n-toggle')) return;
    var body = doc.body || doc.documentElement;
    if (!body || typeof body.appendChild !== 'function') return;

    toggleEl = doc.createElement('div');
    toggleEl.id = 'fl-i18n-toggle';
    toggleEl.className = 'fl-i18n-toggle';
    if (typeof toggleEl.setAttribute === 'function') {
      toggleEl.setAttribute('translate', 'no');
      toggleEl.setAttribute('role', 'group');
      toggleEl.setAttribute('aria-label', t('ui.i18n.toggle.label', 'Language'));
      toggleEl.setAttribute('data-fl-i18n-toggle', '');
    }
    toggleEl.title = t('ui.i18n.toggle.drag', 'Drag to move; double-click to reset');

    var languages = languageList();
    for (var i = 0; i < languages.length; i += 1) {
      toggleEl.appendChild(makeButton(doc, { 'data-fl-i18n-lang': languages[i], 'aria-pressed': 'false' }, languageLabel(languages[i])));
    }

    var reset = makeButton(doc, { 'data-act': 'reset' }, '\u27f2');
    reset.className = 'fl-i18n-toggle-btn fl-i18n-toggle-action';
    setLabel(reset, '\u27f2', t('ui.i18n.toggle.reset', 'Reset position'));
    toggleEl.appendChild(reset);

    var collapse = makeButton(doc, { 'data-act': 'collapse' }, '\u2039');
    collapse.className = 'fl-i18n-toggle-btn fl-i18n-toggle-action';
    setLabel(collapse, '\u2039', t('ui.i18n.toggle.collapse', 'Collapse'));
    toggleEl.appendChild(collapse);

    if (canRestoreFloating()) {
      var hide = makeButton(doc, { 'data-act': 'hide' }, '\u00d7');
      hide.className = 'fl-i18n-toggle-btn fl-i18n-toggle-action';
      setLabel(hide, '\u00d7', t('ui.i18n.toggle.hide', 'Hide switcher'));
      toggleEl.appendChild(hide);
    }

    expandEl = doc.createElement('button');
    expandEl.type = 'button';
    expandEl.className = 'fl-i18n-toggle-btn fl-i18n-toggle-expand';
    if (typeof expandEl.setAttribute === 'function') {
      expandEl.setAttribute('translate', 'no');
      expandEl.setAttribute('data-act', 'expand');
      expandEl.setAttribute('aria-label', t('ui.i18n.toggle.expand', 'Expand'));
    }
    expandEl.title = t('ui.i18n.toggle.expand', 'Expand');
    expandEl.textContent = 'EN';
    toggleEl.appendChild(expandEl);

    body.appendChild(toggleEl);
    var pos = togglePos();
    if (pos) applyTogglePos(pos.left, pos.top);
    setCollapsed(false);
    applyHidden();
    wireEvents(doc);
    try {
      if (typeof api.syncSwitchers === 'function') api.syncSwitchers(api.getLocale());
    } catch (_) {
      /* ignore */
    }
  }

  function boot() {
    makeToggle();
  }

  if (global.document) {
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
