/* Site i18n thin runtime (fork-owned; brand comes from FL_CONFIG).
   Source of truth: fork/i18n/runtime/fl-i18n.js; generated copy: js/i18n/fl-i18n.js. */
(function (global) {
  'use strict';

  var SUPPORTED_LOCALES = ['en', 'zh-CN'];
  var LOCALE_NAMES = { en: 'English', 'zh-CN': '简体中文' };
  var STORAGE_KEY = 'fl_lang';
  var PROMOTED_KEY = 'fl_lang_promoted';
  var PENDING_KEY = 'fl_lang_pending';
  var NOTICE_TTL_MS = 6000;
  var EVENT_NAME = 'fl-i18n-change';
  var TOGGLE_POS_KEY = 'fl_i18n_toggle_pos';
  var TOGGLE_HIDDEN_KEY = 'fl_i18n_toggle_hidden';
  var BROWSER_TRANSLATE_KEY = 'fl_browser_translate';
  var TOGGLE_VISIBILITY_EVENT = 'fl-i18n-toggle-visibility';
  var TRANSLATABLE_ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'content'];
  var hasWeakMap = typeof WeakMap === 'function';

  var state = {
    initialized: false,
    locale: 'en',
    i18next: null,
    options: {},
    originalText: hasWeakMap ? new WeakMap() : null,
    originalAttrs: hasWeakMap ? new WeakMap() : null,
    originalTitle: null,
    titleCaptured: false,
    onChange: null,
    storageBound: false,
    profileOverride: null,
    noticeEl: null,
    noticeTimer: null,
  };

  function normalizeLocale(value) {
    if (typeof value !== 'string') return null;
    var v = value.trim();
    if (!v) return null;
    if (/^zh([-_].*)?$/i.test(v) || /^zh$/i.test(v)) return 'zh-CN';
    if (/^en([-_].*)?$/i.test(v) || /^en$/i.test(v)) return 'en';
    for (var i = 0; i < SUPPORTED_LOCALES.length; i += 1) {
      if (SUPPORTED_LOCALES[i].toLowerCase() === v.toLowerCase()) return SUPPORTED_LOCALES[i];
    }
    return null;
  }

  function matchBrowserLocale(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    if (/^zh(?:[-_].*)?$/i.test(raw.trim())) return 'zh-CN';
    return 'en';
  }

  function readConfigSite() {
    if (global.FL_CONFIG && typeof global.FL_CONFIG === 'object' && global.FL_CONFIG.site) {
      return global.FL_CONFIG.site;
    }
    return {};
  }

  function supportedLocales() {
    var site = readConfigSite();
    var list = Array.isArray(site.languages) && site.languages.length ? site.languages : SUPPORTED_LOCALES;
    var out = [];
    for (var i = 0; i < list.length; i += 1) {
      var normalized = normalizeLocale(list[i]);
      if (normalized && out.indexOf(normalized) === -1) out.push(normalized);
    }
    if (out.indexOf('en') === -1) out.push('en');
    return out;
  }

  function localeName(locale) {
    var normalized = normalizeLocale(locale);
    if (normalized && LOCALE_NAMES[normalized]) return LOCALE_NAMES[normalized];
    return typeof locale === 'string' ? locale : '';
  }

  function isDocumentLoading() {
    var doc = global.document;
    return !!(doc && doc.readyState === 'loading');
  }

  function decodeQueryValue(value) {
    try {
      return decodeURIComponent(value.replace(/\+/g, ' '));
    } catch (_) {
      return value;
    }
  }

  function readQueryParam(search, name) {
    if (typeof search !== 'string' || !search) return null;
    var query = search.charAt(0) === '?' ? search.slice(1) : search;
    var parts = query.split('&');
    for (var i = 0; i < parts.length; i += 1) {
      var part = parts[i];
      if (!part) continue;
      var eq = part.indexOf('=');
      var key = decodeQueryValue(eq === -1 ? part : part.slice(0, eq));
      if (key === name) return eq === -1 ? '' : decodeQueryValue(part.slice(eq + 1));
    }
    return null;
  }

  function readStoredLocale() {
    try {
      if (global.localStorage && typeof global.localStorage.getItem === 'function') {
        return global.localStorage.getItem(STORAGE_KEY);
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function writeStoredLocale(locale) {
    try {
      if (global.localStorage && typeof global.localStorage.setItem === 'function') {
        global.localStorage.setItem(STORAGE_KEY, locale);
      }
    } catch (_) {
      /* best effort */
    }
  }

  function removeStoredLocale() {
    try {
      if (global.localStorage && typeof global.localStorage.removeItem === 'function') {
        global.localStorage.removeItem(STORAGE_KEY);
      }
    } catch (_) {
      /* best effort */
    }
  }

  function readPromotedMarker() {
    try {
      if (global.localStorage && typeof global.localStorage.getItem === 'function') {
        return !!global.localStorage.getItem(PROMOTED_KEY);
      }
    } catch (_) {
      return false;
    }
    return false;
  }

  function writePromotedMarker() {
    try {
      if (global.localStorage && typeof global.localStorage.setItem === 'function') {
        global.localStorage.setItem(PROMOTED_KEY, '1');
      }
    } catch (_) {
      /* best effort */
    }
  }

  function hasProfileSource(options) {
    options = options || {};
    if (typeof options.getProfileLocale === 'function') return true;
    if (typeof options.profileLocale === 'string') return true;
    return typeof global.FL_I18N_PROFILE_LOCALE === 'string';
  }

  function readRawProfileLocale(options) {
    options = options || {};
    if (typeof options.getProfileLocale === 'function') {
      try {
        var fromHook = options.getProfileLocale();
        if (typeof fromHook === 'string' && fromHook.trim()) return fromHook;
      } catch (_) {
        /* best effort */
      }
    }
    if (typeof global.FL_I18N_PROFILE_LOCALE === 'string' && global.FL_I18N_PROFILE_LOCALE.trim()) {
      return global.FL_I18N_PROFILE_LOCALE;
    }
    if (typeof options.profileLocale === 'string' && options.profileLocale.trim()) {
      return options.profileLocale;
    }
    return null;
  }

  function readProfileLocale(options) {
    if (state.profileOverride) return state.profileOverride.locale;
    return readRawProfileLocale(options);
  }

  function sameProfileChoice(a, b) {
    var left = a ? (normalizeLocale(a) || '') : '';
    var right = b ? (normalizeLocale(b) || '') : '';
    return left === right;
  }

  function setProfileOverride(locale, from) {
    state.profileOverride = {
      locale: locale ? (normalizeLocale(locale) || '') : '',
      from: from ? (normalizeLocale(from) || '') : '',
    };
  }

  function clearProfileOverride() {
    state.profileOverride = null;
  }

  function readPendingSync() {
    try {
      if (!global.localStorage || typeof global.localStorage.getItem !== 'function') return null;
      var raw = global.localStorage.getItem(PENDING_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      var locale = parsed.locale === null ? null : normalizeLocale(parsed.locale);
      if (parsed.locale !== null && !locale) return null;
      return {
        locale: locale,
        from: normalizeLocale(parsed.from) || '',
        uid: typeof parsed.uid === 'string' ? parsed.uid : '',
      };
    } catch (_) {
      return null;
    }
  }

  function readProfileUid() {
    return typeof global.FL_I18N_PROFILE_UID === 'string' ? global.FL_I18N_PROFILE_UID.trim() : '';
  }

  function writePendingSync(entry) {
    try {
      writeStorageValue(PENDING_KEY, JSON.stringify({
        locale: entry.locale,
        from: entry.from || '',
        uid: readProfileUid(),
      }));
    } catch (_) {
      /* best effort */
    }
  }

  function clearPendingSync() {
    removeStorageValue(PENDING_KEY);
  }

  function clearAccountState() {
    clearPendingSync();
    clearProfileOverride();
    dismissNotice();
  }

  function resolveLocale(options, skipProfile) {
    options = options || {};
    var supported = supportedLocales();
    var candidates = [readQueryParam((global.location && global.location.search) || '', 'lang')];
    if (!skipProfile) candidates.push(readProfileLocale(options));
    candidates.push(readStoredLocale());
    for (var i = 0; i < candidates.length; i += 1) {
      var normalized = normalizeLocale(candidates[i]);
      if (normalized && supported.indexOf(normalized) !== -1) return normalized;
    }
    var nav = global.navigator || {};
    var browserRaw = nav.language || (Array.isArray(nav.languages) ? nav.languages[0] : null);
    var browser = matchBrowserLocale(browserRaw);
    if (browser && supported.indexOf(browser) !== -1) return browser;
    var defaultLocale = normalizeLocale(readConfigSite().defaultLocale);
    if (defaultLocale && supported.indexOf(defaultLocale) !== -1) return defaultLocale;
    return 'en';
  }

  function getPreference(options) {
    options = options || state.options || {};
    var profile = normalizeLocale(readProfileLocale(options));
    if (profile && supportedLocales().indexOf(profile) !== -1) return profile;
    var stored = normalizeLocale(readStoredLocale());
    if (stored && supportedLocales().indexOf(stored) !== -1) return stored;
    return 'auto';
  }

  function canonicalKeyPattern() {
    return /^[A-Za-z0-9][A-Za-z0-9._@-]*$/;
  }

  function looksLikeContextKey(key) {
    return typeof key === 'string' && key.indexOf('.') !== -1 && canonicalKeyPattern().test(key);
  }

  function translateKey(key) {
    if (!state.initialized || !state.i18next || typeof key !== 'string' || !key) return null;
    var result;
    try {
      result = state.i18next.t(key, { lng: state.locale });
    } catch (_) {
      return null;
    }
    if (typeof result !== 'string' || result === key) return null;
    return result;
  }

  function interpolate(text, vars) {
    if (typeof text !== 'string' || !text || !vars || typeof vars !== 'object') return text;
    return text.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, function (match, name) {
      var value = vars[name];
      return value === undefined || value === null ? match : String(value);
    });
  }

  function t(key, options) {
    if (typeof key !== 'string') return key === null || key === undefined ? '' : String(key);
    if (!state.initialized || !state.i18next) {
      if (options && options.defaultValue !== undefined) return interpolate(options.defaultValue, options);
      return looksLikeContextKey(key) ? '' : key;
    }
    var opts = options ? Object.assign({}, options) : {};
    if (opts.lng === undefined) opts.lng = state.locale;
    var result;
    try {
      result = state.i18next.t(key, opts);
    } catch (_) {
      result = key;
    }
    if (typeof result === 'string' && result !== key) return result;
    if (options && options.defaultValue !== undefined) return interpolate(options.defaultValue, options);
    if (looksLikeContextKey(key)) return '';
    return key;
  }

  function flMsg(key, vars, fallback) {
    if (!key) return interpolate(fallback || '', vars);
    try {
      var opts = vars ? Object.assign({ defaultValue: '' }, vars) : { defaultValue: '' };
      var out = t(key, opts);
      if (typeof out === 'string' && out && out !== key) return out;
    } catch (_) {
      /* fall through to the explicit fallback */
    }
    return interpolate(fallback || '', vars);
  }

  function getOriginalText(el) {
    if (!state.originalText) return null;
    return state.originalText.has(el) ? state.originalText.get(el) : null;
  }

  function rememberOriginalText(el, value) {
    if (state.originalText && !state.originalText.has(el)) state.originalText.set(el, value);
  }

  function getOriginalAttrs(el) {
    if (!state.originalAttrs) return null;
    return state.originalAttrs.get(el) || null;
  }

  function rememberOriginalAttrs(el) {
    if (!state.originalAttrs) return null;
    var map = state.originalAttrs.get(el);
    if (!map) {
      map = {};
      state.originalAttrs.set(el, map);
    }
    return map;
  }

  function queryAll(doc, selector) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    var list;
    try {
      list = doc.querySelectorAll(selector);
    } catch (_) {
      return [];
    }
    if (!list) return [];
    if (typeof list.length === 'number') {
      var out = [];
      for (var i = 0; i < list.length; i += 1) out.push(list[i]);
      return out;
    }
    return [];
  }

  function queryOne(doc, selector) {
    if (!doc || typeof doc.querySelector !== 'function') return null;
    try {
      return doc.querySelector(selector);
    } catch (_) {
      return null;
    }
  }

  function setElementText(el, value) {
    try {
      el.textContent = value;
    } catch (_) {
      /* ignore */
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
    try {
      el.className = parts.join(' ');
    } catch (_) {
      /* ignore */
    }
  }

  function syncSwitchers(locale) {
    var doc = global.document;
    if (!doc) return;
    var buttons = queryAll(doc, '[data-fl-i18n-lang]');
    for (var b = 0; b < buttons.length; b += 1) {
      var button = buttons[b];
      if (!button || typeof button.getAttribute !== 'function') continue;
      var active = button.getAttribute('data-fl-i18n-lang') === locale;
      toggleClass(button, 'on', active);
      try {
        if (typeof button.setAttribute === 'function') button.setAttribute('aria-pressed', active ? 'true' : 'false');
      } catch (_) {
        /* ignore */
      }
    }
  }

  function applyDom(locale, initOptions) {
    var doc = global.document;
    locale = normalizeLocale(locale) || state.locale;
    if (!doc) return;
    var root = doc.documentElement;
    if (root) {
      try {
        if (typeof root.setAttribute === 'function') root.setAttribute('lang', locale);
        else root.lang = locale;
      } catch (_) {
        /* ignore */
      }
    }

    if (!state.titleCaptured) {
      state.originalTitle = typeof doc.title === 'string' ? doc.title : '';
      state.titleCaptured = true;
    }

    var textNodes = queryAll(doc, '[data-i18n]');
    var titleElement = null;
    for (var i = 0; i < textNodes.length; i += 1) {
      var el = textNodes[i];
      if (!el || typeof el.getAttribute !== 'function') continue;
      var tag = String(el.tagName || el.nodeName || '').toLowerCase();
      if (tag === 'title') titleElement = el;
      var key = el.getAttribute('data-i18n');
      if (!key) continue;
      if (el.children && el.children.length > 0) continue;
      var originalText = getOriginalText(el);
      if (originalText === null) {
        originalText = typeof el.textContent === 'string' ? el.textContent : '';
        rememberOriginalText(el, originalText);
      }
      var translated = translateKey(key);
      setElementText(el, translated === null ? originalText : translated);
    }

    for (var a = 0; a < TRANSLATABLE_ATTRS.length; a += 1) {
      var attr = TRANSLATABLE_ATTRS[a];
      var attrNodes = queryAll(doc, '[data-i18n-' + attr + ']');
      for (var j = 0; j < attrNodes.length; j += 1) {
        var node = attrNodes[j];
        if (!node || typeof node.getAttribute !== 'function') continue;
        var attrKey = node.getAttribute('data-i18n-' + attr);
        if (!attrKey) continue;
        var originals = rememberOriginalAttrs(node);
        if (originals && !(attr in originals)) {
          originals[attr] = node.getAttribute(attr);
        }
        var originalAttr = originals ? originals[attr] : node.getAttribute(attr);
        var attrTranslated = translateKey(attrKey);
        try {
          if (typeof node.setAttribute === 'function') {
            node.setAttribute(attr, attrTranslated === null ? (originalAttr === null ? '' : originalAttr) : attrTranslated);
          }
        } catch (_) {
          /* ignore */
        }
      }
    }

    if (titleElement) {
      var titleKey = titleElement.getAttribute('data-i18n');
      var titleValue = titleKey ? translateKey(titleKey) : null;
      if (titleValue !== null) {
        try {
          doc.title = titleValue;
        } catch (_) {
          /* ignore */
        }
      } else if (state.originalTitle !== null) {
        try {
          doc.title = state.originalTitle;
        } catch (_) {
          /* ignore */
        }
      }
    } else if (initOptions && initOptions.resetTitle && state.originalTitle !== null) {
      try {
        doc.title = state.originalTitle;
      } catch (_) {
        /* ignore */
      }
    }
    if (state.noticeEl) setElementText(state.noticeEl, noticeText());
    if (!isDocumentLoading()) syncSwitchers(locale);
  }

  function dispatchChange(locale, previous) {
    var detail = { locale: locale, previous: previous };
    var doc = global.document;
    var event = null;
    try {
      if (typeof global.CustomEvent === 'function') {
        event = new global.CustomEvent(EVENT_NAME, { detail: detail });
      } else if (typeof global.Event === 'function') {
        event = new global.Event(EVENT_NAME);
        try {
          event.detail = detail;
        } catch (_) {
          /* ignore */
        }
      }
    } catch (_) {
      event = null;
    }
    if (!event) event = { type: EVENT_NAME, detail: detail };
    if (doc && typeof doc.dispatchEvent === 'function') {
      try {
        doc.dispatchEvent(event);
      } catch (_) {
        /* ignore */
      }
    }
    if (typeof state.onChange === 'function') {
      try {
        state.onChange(locale, previous);
      } catch (_) {
        /* ignore */
      }
    }
  }

  function noticeText() {
    return t('ui.i18n.notice.save_failed', { defaultValue: 'Could not sync your language to your account yet. It is saved on this device and will be retried.' });
  }

  function dismissNotice() {
    if (state.noticeTimer) {
      try {
        if (typeof global.clearTimeout === 'function') global.clearTimeout(state.noticeTimer);
      } catch (_) {
        /* ignore */
      }
      state.noticeTimer = null;
    }
    var el = state.noticeEl;
    state.noticeEl = null;
    if (!el) return;
    try {
      if (el.parentNode && typeof el.parentNode.removeChild === 'function') el.parentNode.removeChild(el);
      else if (typeof el.remove === 'function') el.remove();
    } catch (_) {
      /* ignore */
    }
  }

  function showSaveFailedNotice() {
    var doc = global.document;
    if (!doc || typeof doc.createElement !== 'function') return;
    var body = doc.body || doc.documentElement;
    if (!body || typeof body.appendChild !== 'function') return;
    var el = state.noticeEl;
    if (!el) {
      el = doc.createElement('div');
      if (typeof el.setAttribute === 'function') {
        el.setAttribute('data-fl-i18n-notice', 'save-failed');
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        el.setAttribute('tabindex', '0');
      }
      if (el.style) {
        el.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483000;'
          + 'max-width:min(92vw,420px);padding:10px 14px;border-radius:10px;background:#1f2937;color:#fff;'
          + 'font-size:13px;line-height:1.5;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.22);';
      }
      if (typeof el.addEventListener === 'function') {
        el.addEventListener('click', function () { dismissNotice(); });
        el.addEventListener('keydown', function (event) {
          var key = event && event.key;
          if (key !== 'Enter' && key !== ' ' && key !== 'Spacebar' && key !== 'Escape' && key !== 'Esc') return;
          if (event && typeof event.preventDefault === 'function') event.preventDefault();
          dismissNotice();
        });
      }
      body.appendChild(el);
      state.noticeEl = el;
    }
    setElementText(el, noticeText());
    if (state.noticeTimer) {
      try {
        if (typeof global.clearTimeout === 'function') global.clearTimeout(state.noticeTimer);
      } catch (_) {
        /* ignore */
      }
      state.noticeTimer = null;
    }
    if (typeof global.setTimeout === 'function') {
      state.noticeTimer = global.setTimeout(function () {
        state.noticeTimer = null;
        dismissNotice();
      }, NOTICE_TTL_MS);
      if (state.noticeTimer && typeof state.noticeTimer.unref === 'function') state.noticeTimer.unref();
    }
  }

  function resolveSaveHook(options) {
    options = options || {};
    if (typeof options.saveProfileLocale === 'function') return options.saveProfileLocale;
    return typeof global.FL_I18N_SAVE_PROFILE === 'function' ? global.FL_I18N_SAVE_PROFILE : null;
  }

  function handleWriteOutcome(locale, ok) {
    var pending = readPendingSync();
    var matches = !!(pending && sameProfileChoice(pending.locale, locale));
    if (ok) {
      if (matches) clearPendingSync();
      dismissNotice();
      return;
    }
    if (pending && matches) showSaveFailedNotice();
  }

  function writeProfileLocale(locale, options) {
    options = options || {};
    var hook = resolveSaveHook(options);
    if (!hook) return false;
    var normalized = locale === null || locale === 'auto' ? null : normalizeLocale(locale);
    var settled = false;
    function settle(ok) {
      if (settled) return;
      settled = true;
      handleWriteOutcome(normalized, ok);
    }
    try {
      var result = hook(normalized);
      if (result && typeof result.then === 'function') {
        result.then(function (value) {
          settle(!(value && value.error));
        }, function () {
          settle(false);
        });
      } else {
        settle(!(result && result.error));
      }
    } catch (_) {
      settle(false);
    }
    return true;
  }

  function reconcileProfile(options) {
    options = options || {};
    var hasSource = hasProfileSource(options);
    var writer = resolveSaveHook(options);
    var raw = readRawProfileLocale(options);
    var pending = readPendingSync();
    var uid = readProfileUid();
    if (pending && (!pending.uid || (uid && uid !== pending.uid))) {
      clearPendingSync();
      pending = null;
      clearProfileOverride();
    }
    if (pending && !uid) pending = null;
    if (!hasSource && !writer) {
      clearProfileOverride();
      return;
    }
    if (state.profileOverride) {
      var target = state.profileOverride.locale;
      if (hasSource && sameProfileChoice(raw, target)) {
        clearProfileOverride();
        if (pending && sameProfileChoice(pending.locale, target)) clearPendingSync();
        return;
      }
      if (hasSource && !sameProfileChoice(raw, state.profileOverride.from)) {
        clearProfileOverride();
        if (pending && sameProfileChoice(pending.locale, target)) clearPendingSync();
        return;
      }
      if (pending && writer) writeProfileLocale(pending.locale, options);
      return;
    }
    if (!pending) return;
    if (hasSource && sameProfileChoice(raw, pending.locale)) {
      clearPendingSync();
      return;
    }
    if (!hasSource || sameProfileChoice(raw, pending.from)) {
      setProfileOverride(pending.locale, pending.from);
      if (writer) writeProfileLocale(pending.locale, options);
      return;
    }
    clearPendingSync();
  }

  function promoteLegacyLocale(options) {
    options = options || {};
    if (!hasProfileSource(options)) return;
    if (readProfileLocale(options) !== null) return;
    var stored = normalizeLocale(readStoredLocale());
    if (!stored) return;
    if (supportedLocales().indexOf(stored) === -1) return;
    if (readPromotedMarker()) return;
    if (!resolveSaveHook(options)) return;
    writePromotedMarker();
    writePendingSync({ locale: stored, from: '' });
    writeProfileLocale(stored, options);
  }

  function readStorageValue(key) {
    try {
      if (global.localStorage && typeof global.localStorage.getItem === 'function') {
        return global.localStorage.getItem(key);
      }
    } catch (_) {
      /* best effort */
    }
    return null;
  }

  function writeStorageValue(key, value) {
    try {
      if (global.localStorage && typeof global.localStorage.setItem === 'function') {
        global.localStorage.setItem(key, value);
        return true;
      }
    } catch (_) {
      /* best effort */
    }
    return false;
  }

  function removeStorageValue(key) {
    try {
      if (global.localStorage && typeof global.localStorage.removeItem === 'function') {
        global.localStorage.removeItem(key);
        return true;
      }
    } catch (_) {
      /* best effort */
    }
    return false;
  }

  function isFloatingHidden() {
    return readStorageValue(TOGGLE_HIDDEN_KEY) === '1';
  }

  function dispatchToggleVisibility(visible) {
    var doc = global.document;
    if (!doc || typeof doc.dispatchEvent !== 'function') return;
    var detail = { visible: !!visible };
    var event = null;
    try {
      if (typeof global.CustomEvent === 'function') {
        event = new global.CustomEvent(TOGGLE_VISIBILITY_EVENT, { detail: detail });
      } else if (typeof global.Event === 'function') {
        event = new global.Event(TOGGLE_VISIBILITY_EVENT);
        try {
          event.detail = detail;
        } catch (_) {
          /* ignore */
        }
      }
    } catch (_) {
      event = null;
    }
    if (!event) event = { type: TOGGLE_VISIBILITY_EVENT, detail: detail };
    try {
      doc.dispatchEvent(event);
    } catch (_) {
      /* ignore */
    }
  }

  function setFloatingVisible(visible) {
    if (visible) removeStorageValue(TOGGLE_HIDDEN_KEY);
    else writeStorageValue(TOGGLE_HIDDEN_KEY, '1');
    dispatchToggleVisibility(!!visible);
    return !!visible;
  }

  function applyBrowserTranslate() {
    var doc = global.document;
    if (!doc || !doc.documentElement) return false;
    var enabled = readStorageValue(BROWSER_TRANSLATE_KEY) === 'on';
    try {
      var rootEl = doc.documentElement;
      if (enabled) {
        rootEl.setAttribute('translate', 'yes');
      } else if (typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('translate') === 'yes') {
        if (typeof rootEl.removeAttribute === 'function') rootEl.removeAttribute('translate');
      }
    } catch (_) {
      /* ignore */
    }
    return enabled;
  }

  function bindStorageSync() {
    if (state.storageBound) return;
    if (typeof global.addEventListener !== 'function') return;
    state.storageBound = true;
    global.addEventListener('storage', function (event) {
      if (!event || event.key !== STORAGE_KEY) return;
      if (event.oldValue === event.newValue) return;
      var next = normalizeLocale(event.newValue);
      if (next && supportedLocales().indexOf(next) !== -1) {
        setLocale(next, { persist: false, syncProfile: false, forceEvent: true });
        return;
      }
      if (event.newValue === null || event.newValue === '') {
        var resolved = resolveLocale(state.options);
        setLocale(resolved, { persist: false, syncProfile: false, forceEvent: true });
      }
    });
  }

  function init(options) {
    options = options || {};
    state.options = options;
    reconcileProfile(options);
    var lib = options.i18next || global.i18next;
    if (!lib || typeof lib.init !== 'function') {
      throw new Error('[fl-i18n] i18next is required; load js/i18n/i18next.min.js first');
    }
    var data = options.data || global.FL_I18N_DATA || { en: {}, 'zh-CN': {} };
    var resources = {};
    var languages = supportedLocales();
    for (var i = 0; i < languages.length; i += 1) {
      var lng = languages[i];
      resources[lng] = { translation: (data && data[lng]) || {} };
    }
    if (!resources.en) resources.en = { translation: (data && data.en) || {} };
    var requested = options.locale ? normalizeLocale(options.locale) : null;
    var locale = requested || resolveLocale(options);
    if (languages.indexOf(locale) === -1) locale = resolveLocale(options);
    lib.init({
      lng: locale,
      fallbackLng: 'en',
      keySeparator: false,
      nsSeparator: false,
      defaultNS: 'translation',
      resources: resources,
      interpolation: { escapeValue: false },
      initAsync: false,
      returnNull: false,
      returnEmptyString: false,
    });
    state.i18next = lib;
    state.initialized = true;
    state.previous = state.locale;
    state.locale = locale;
    bindStorageSync();
    promoteLegacyLocale(options);
    applyBrowserTranslate();
    applyDom(locale, { initial: true });
    if (isDocumentLoading()) {
      var doc = global.document;
      if (doc && typeof doc.addEventListener === 'function') {
        var onReady = function () {
          if (typeof doc.removeEventListener === 'function') doc.removeEventListener('DOMContentLoaded', onReady);
          try {
            applyDom(state.locale, { initial: false });
            syncSwitchers(state.locale);
          } catch (_) {
            /* ignore */
          }
        };
        doc.addEventListener('DOMContentLoaded', onReady);
      }
    }
    return locale;
  }

  function syncProfileChoice(locale, options) {
    options = options || {};
    if (options.syncProfile === false || options.persist === false) return;
    var from = readRawProfileLocale(options);
    setProfileOverride(locale, from);
    if (!resolveSaveHook(options)) return;
    writePendingSync({ locale: locale ? (normalizeLocale(locale) || null) : null, from: from ? (normalizeLocale(from) || '') : '' });
    writeProfileLocale(locale, options);
  }

  function setLocale(locale, options) {
    options = options || {};
    var previous = state.locale;
    if (locale === 'auto' || locale === null) {
      removeStoredLocale();
      var fallback = resolveLocale(options, true);
      if (state.i18next && typeof state.i18next.changeLanguage === 'function') {
        try {
          state.i18next.changeLanguage(fallback);
        } catch (_) {
          /* translation lookups pass lng explicitly */
        }
      }
      state.previous = previous;
      state.locale = fallback;
      applyDom(fallback, { initial: false });
      syncProfileChoice(null, options);
      if (fallback !== previous || options.forceEvent) dispatchChange(fallback, previous);
      return fallback;
    }
    var next = normalizeLocale(locale);
    if (!next || supportedLocales().indexOf(next) === -1) {
      throw new Error('[fl-i18n] unsupported locale: ' + locale);
    }
    if (state.i18next && typeof state.i18next.changeLanguage === 'function') {
      try {
        state.i18next.changeLanguage(next);
      } catch (_) {
        /* translation lookups pass lng explicitly */
      }
    }
    state.previous = previous;
    state.locale = next;
    applyDom(next, { initial: false });
    if (options.persist !== false) writeStoredLocale(next);
    syncProfileChoice(next, options);
    if (next !== previous || options.forceEvent) dispatchChange(next, previous);
    return next;
  }

  function refreshProfile(options) {
    if (!state.initialized) return null;
    options = options || state.options || {};
    reconcileProfile(options);
    promoteLegacyLocale(options);
    var resolved = resolveLocale(options);
    return setLocale(resolved, { persist: false, syncProfile: false });
  }

  function getLocale() {
    return state.locale;
  }

  function onChange(handler) {
    state.onChange = typeof handler === 'function' ? handler : null;
  }

  function formatDate(value, options) {
    var date = value instanceof Date ? value : new Date(value);
    try {
      return new Intl.DateTimeFormat(state.locale, options || { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
    } catch (_) {
      return String(value);
    }
  }

  function formatNumber(value, options) {
    try {
      return new Intl.NumberFormat(state.locale, options || {}).format(value);
    } catch (_) {
      return String(value);
    }
  }

  function edgeFetch(input, init) {
    var url = '';
    try {
      url = typeof input === 'string' ? input
        : (input && typeof input.url === 'string' ? input.url : String(input || ''));
    } catch (_) {
      url = '';
    }
    var next = init ? Object.assign({}, init) : {};
    if (url.indexOf('/functions/v1/') !== -1) {
      var locale = normalizeLocale(state.locale) || normalizeLocale(resolveLocale(state.options)) || 'en';
      var rawHeaders = next.headers;
      if (rawHeaders === undefined && input && typeof input === 'object' && input.headers) {
        rawHeaders = input.headers;
      }
      var headers = typeof global.Headers === 'function'
        ? new global.Headers(rawHeaders || undefined)
        : Object.assign({}, rawHeaders || {});
      var hasHeader = typeof headers.has === 'function'
        ? headers.has('x-fl-locale')
        : Object.keys(headers).some(function (key) { return key.toLowerCase() === 'x-fl-locale'; });
      if (!hasHeader) {
        if (typeof headers.set === 'function') headers.set('x-fl-locale', locale);
        else headers['x-fl-locale'] = locale;
      }
      next.headers = headers;
    }
    return global.fetch(input, next);
  }

  var api = {
    STORAGE_KEY: STORAGE_KEY,
    PENDING_KEY: PENDING_KEY,
    EVENT_NAME: EVENT_NAME,
    TOGGLE_POS_KEY: TOGGLE_POS_KEY,
    TOGGLE_HIDDEN_KEY: TOGGLE_HIDDEN_KEY,
    BROWSER_TRANSLATE_KEY: BROWSER_TRANSLATE_KEY,
    TOGGLE_VISIBILITY_EVENT: TOGGLE_VISIBILITY_EVENT,
    SUPPORTED_LOCALES: SUPPORTED_LOCALES,
    supportedLocales: supportedLocales,
    localeName: localeName,
    init: init,
    setLocale: setLocale,
    getLocale: getLocale,
    resolveLocale: resolveLocale,
    getPreference: getPreference,
    refreshProfile: refreshProfile,
    clearAccountState: clearAccountState,
    syncSwitchers: syncSwitchers,
    setFloatingVisible: setFloatingVisible,
    isFloatingHidden: isFloatingHidden,
    applyBrowserTranslate: applyBrowserTranslate,
    t: t,
    flMsg: flMsg,
    translate: translateKey,
    applyDom: applyDom,
    onChange: onChange,
    formatDate: formatDate,
    formatNumber: formatNumber,
    edgeFetch: edgeFetch,
  };

  global.FL_I18N = api;

  if (global.document && global.i18next && global.FL_I18N_DATA) {
    try {
      init({});
    } catch (err) {
      if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
        console.warn('[fl-i18n] init failed', err);
      }
    }
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
