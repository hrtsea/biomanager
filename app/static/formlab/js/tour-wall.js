// ============================================================
// FORMLAB TOUR — storage wall
// ------------------------------------------------------------
// The Tour runs at localhost:60000/tour, the SAME origin as the app, so the
// browser hands it the same localStorage, sessionStorage, IndexedDB and cookies.
// This file is the FIRST script in <head>. On the /tour page it re-routes every
// one of those into a `tour:` namespace before any other code runs, so nothing
// done in the Tour can touch someone's real TTLab, and nothing in their
// TTLab shows up in the Tour. On every other page it does one regex test and
// nothing else.
//
// What it covers (checked against the code 2026-09-15, see the storage wall
// table in docs/WELCOME_POPUP_PLAN.md):
//   • Storage.prototype getItem/setItem/removeItem/key/clear/length — covers
//     localStorage AND sessionStorage, and supabase-js's saved session.
//   • IDBFactory.prototype open/deleteDatabase/databases — every IndexedDB
//     database, by name (seven today).
//   • document.cookie — reads as empty, writes are dropped (fv_tier).
//   • window 'storage' events — only Tour keys get through, prefix removed, so
//     the app's saves never raise the "changed in another tab" banner here.
// The app itself never touches storage any other way (no bracket access, no
// Object.keys(localStorage)) — keep it that way, or extend this file.
// One key is deliberately NOT walled: `fl_internal`, the analytics opt-out. It
// describes the BROWSER, not the lab, so it has to mean the same thing on both
// sides of the wall (see PASS below).
// ============================================================
(function (root) {
  'use strict';
  var PREFIX = 'tour:';

  function isTourPath(pathname) { return /^\/tour(?:\/|$)/.test(String(pathname || '')); }

  function installWall(w) {
    if (!w || w.__flTourWall) return false;
    w.__flTourWall = true;

    var S = w.Storage && w.Storage.prototype;
    if (S) {
      var get = S.getItem, set = S.setItem, rem = S.removeItem, key = S.key;
      var lenDesc = Object.getOwnPropertyDescriptor(S, 'length');
      var rawLen = function (s) { return (lenDesc && lenDesc.get) ? lenDesc.get.call(s) : 0; };
      var tourKeys = function (s) {
        var out = [], n = rawLen(s);
        for (var i = 0; i < n; i++) {
          var k = key.call(s, i);
          if (k != null && String(k).indexOf(PREFIX) === 0) out.push(String(k).slice(PREFIX.length));
        }
        return out;
      };
      // PASS-THROUGH keys. The wall exists to keep the Tour's LAB out of the
      // visitor's own workspace; a key that is neither is walled for nothing and
      // breaks where it matters. `fl_internal` is the analytics opt-out
      // (js/analytics.js): marked on one's own browser by ?internal=1 or by
      // signing in with a dev address, it stops /admin counting our own traffic.
      // Walled, that mark did not reach the Tour, so every walk-through of our
      // own tour counted as a real visitor — and a mark set inside the Tour died
      // on the next "Reset tour", which clears the tour keys.
      var PASS = { fl_internal: 1 };
      var realKey = function (k) { return PASS[k] ? k : PREFIX + k; };
      S.getItem = function (k) { return get.call(this, realKey(k)); };
      S.setItem = function (k, v) { return set.call(this, realKey(k), v); };
      S.removeItem = function (k) { return rem.call(this, realKey(k)); };
      S.key = function (i) { var ks = tourKeys(this); return (i >= 0 && i < ks.length) ? ks[i] : null; };
      S.clear = function () { var self = this; tourKeys(self).forEach(function (k) { rem.call(self, PREFIX + k); }); };
      Object.defineProperty(S, 'length', { configurable: true, enumerable: true, get: function () { return tourKeys(this).length; } });
    }

    var F = w.IDBFactory && w.IDBFactory.prototype;
    if (F) {
      var open = F.open, del = F.deleteDatabase, dbs = F.databases;
      F.open = function (name, version) {
        return arguments.length > 1 ? open.call(this, PREFIX + name, version) : open.call(this, PREFIX + name);
      };
      F.deleteDatabase = function (name) { return del.call(this, PREFIX + name); };
      if (typeof dbs === 'function') {
        F.databases = function () {
          return dbs.call(this).then(function (list) {
            return (list || [])
              .filter(function (d) { return d && String(d.name).indexOf(PREFIX) === 0; })
              .map(function (d) { return { name: String(d.name).slice(PREFIX.length), version: d.version }; });
          });
        };
      }
    }

    var D = w.Document && w.Document.prototype;
    if (D) {
      Object.defineProperty(D, 'cookie', { configurable: true, enumerable: true, get: function () { return ''; }, set: function () {} });
    }

    if (typeof w.addEventListener === 'function') {
      var add = w.addEventListener, remove = w.removeEventListener;
      var wrapped = typeof WeakMap === 'function' ? new WeakMap() : null;
      w.addEventListener = function (type, fn, opts) {
        if (type !== 'storage' || typeof fn !== 'function' || !wrapped) return add.call(this, type, fn, opts);
        var inner = wrapped.get(fn);
        if (!inner) {
          inner = function (e) {
            if (!e || e.key == null || String(e.key).indexOf(PREFIX) !== 0) return;
            var init = { key: String(e.key).slice(PREFIX.length), oldValue: e.oldValue, newValue: e.newValue, url: e.url, storageArea: e.storageArea };
            var ev;
            try { ev = new w.StorageEvent('storage', init); } catch (_) { ev = Object.assign({ type: 'storage' }, init); }
            return fn.call(this, ev);
          };
          wrapped.set(fn, inner);
        }
        return add.call(this, type, inner, opts);
      };
      w.removeEventListener = function (type, fn, opts) {
        var inner = (type === 'storage' && wrapped && typeof fn === 'function') ? wrapped.get(fn) : null;
        return remove.call(this, type, inner || fn, opts);
      };
    }
    return true;
  }

  root.__flTourWallApi = { PREFIX: PREFIX, isTourPath: isTourPath, installWall: installWall };

  if (typeof window !== 'undefined' && typeof location !== 'undefined' && isTourPath(location.pathname)) {
    installWall(window);
    window.__flTour = true;
    try { document.documentElement.setAttribute('data-tour', ''); } catch (_) {}
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
