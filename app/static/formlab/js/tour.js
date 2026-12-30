var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// FORMLAB TOUR — shell (localhost:60000/tour)
// ------------------------------------------------------------
// js/tour-wall.js has already walled this page's storage off from the real
// workspace before anything else ran. This file makes the page a Tour:
//   • seeds the Showcase lab on the first visit (no confirm — nothing real here),
//   • turns Pro on while a guided chapter runs, and only then (build 35a),
//   • keeps the real app's nudges, guide tracker and activation events out,
//   • shows the Tour bar: Reset tour, Open my TTLab.
// The guided steps live in js/tour-engine.js. Plan:
// docs/WELCOME_POPUP_PLAN.md → "TTLab Tour".
// Outside /tour everything here is inert except flOpenTour().
// ============================================================

// True only when the wall is really installed. Reset clears storage, so it must
// never run on a page where localStorage still means the user's real TTLab.
function flIsTour() {
  return typeof window !== 'undefined' && window.__flTour === true && window.__flTourWall === true;
}

// Every IndexedDB database the app opens (see the storage wall table). Reset
// deletes these even where indexedDB.databases() is unavailable.
// test/tour.test.js scans js/ and fails if the app opens one that is missing here.
const TOUR_IDB_NAMES = ['formlab-store', 'formlab-restore', 'formlab-backups', 'formlab_doc_blobs', 'formlab_struct_imgs', 'formlab_theme', 'formlab_attachments'];

// PURE. Seed the Showcase only into a Tour store that has never had it and holds
// no records — so a reload never wipes what the visitor did, and a visitor who
// cleared everything gets the sample lab back on the next load.
function _tourShouldSeed(d) {
  if (!d || typeof d !== 'object') return true;
  const loads = Array.isArray(d.demoLoads) ? d.demoLoads : [];
  if (loads.some(x => x && x.key === 'showcase')) return false;
  return !['projects', 'ingredients', 'formulations', 'batches', 'samples', 'testResults']
    .some(k => Array.isArray(d[k]) && d[k].length > 0);
}

// Pro in the Tour is for the guided chapters (build 35a). It used to be stamped
// into the Tour store's entitlement for good, so a visitor who closed the menu
// kept a complete Pro TTLab in that browser: optimizer, inventory, Excel
// export, and nothing stopping an import of their real lab. Now the tier is not
// stored at all. currentTier() (js/features.js) asks this: Pro while a chapter
// is running, Free once it isn't (menu open, exited, never started), and the
// Free app's usual Pro previews and locks take over from there.
function _tourProActive() {
  if (!flIsTour()) return false;
  try {
    const s = (typeof _teState === 'function') ? _teState() : null;
    return !!(s && s.active && s.chapter && (typeof _teChapter !== 'function' || _teChapter(s.chapter)));
  } catch (_) { return false; }
}
// Called from _teSave on every state write. Re-renders the screen when the tier
// flips, so gates and PRO marks drawn under the old tier don't linger.
let _tourTierWas = null;
function _tourTierSync() {
  if (!flIsTour()) return;
  const now = _tourProActive();
  if (_tourTierWas === null || now === _tourTierWas) { _tourTierWas = now; return; }
  _tourTierWas = now;
  try {
    if (typeof navigate === 'function' && typeof currentView !== 'undefined')
      navigate(currentView, typeof _currentParams !== 'undefined' ? _currentParams : null, true);
  } catch (_) {}
}

// init.js calls this right after dbReady(), before the first render.
async function flTourSeedIfNeeded() {
  // sync-exempt: the Tour store is device-local by design — no Pro module or
  // cloud workspace is ever loaded at /tour, so there is nothing to sync to.
  if (!flIsTour() || typeof db === 'undefined' || !db) return false;
  if (!_tourShouldSeed(db)) return false;
  if (typeof buildShowcaseDemo !== 'function' || typeof applyDataset !== 'function') return false;
  applyDataset(buildShowcaseDemo());
  // Same clean start as the Settings loader: the DOE Matrix opens on its default view.
  delete db.assembler;
  try { if (typeof _demoBootstrapLibraries === 'function') await _demoBootstrapLibraries(db); }
  catch (e) { if (typeof console !== 'undefined') console.warn('[tour] library bootstrap', e); }
  // silent: the Tour seeds this itself; the visitor did not choose a demo, so it
  // must not count as "Loaded a demo" engagement (js/db.js recordDemoLoad).
  if (typeof recordDemoLoad === 'function') recordDemoLoad('showcase', 'Showcase demo', { mode: 'replace', silent: true });
  if (typeof saveDB === 'function') saveDB();
  return true;
}

// ---- Shell ------------------------------------------------------------------
// There is no Tour bar. The chapter menu is the Tour's own chrome — it carries
// Reset tour and Open my TTLab — and the sidebar tier pill reads "Tour" and
// reopens it, so dismissing the menu is not a dead end.
function _tourLabelPill() {
  try {
    const host = document.querySelector('#sidebar .logo .logo-free');
    const pill = host && host.querySelector('span');
    if (!pill) return;
    // The host carries the styling (filled + caret) and the explanation; the
    // inner span only holds the word. Both are re-applied after a sidebar
    // rebuild, so this runs on every call, not just the first.
    // The WHOLE wordmark opens the menu, not just the pill: a 49x15 chip is a
    // small target for the Tour's main escape hatch, and a logo is the thing
    // people click by instinct. Dashboard stays one click away in the nav.
    // The pill itself stays the quiet tier badge: it says where you are.
    const TIP = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.tour.ui.var.64c786ac09", { defaultValue: "Tour chapters. This is a sandbox: your own TTLab is untouched." }) : ('Tour chapters. This is a sandbox: your own TTLab is untouched.'));
    const logo = host.closest('.logo') || host.parentElement;
    if (logo) { logo.classList.add('fl-tour-logo'); logo.title = TIP; }
    host.title = TIP;
    if (pill.textContent === 'Tour') return;
    pill.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.tour.text.assigned.311882770d", { defaultValue: "Tour" }) : ('Tour'));
    pill.classList.add('fl-tour-pill');
  } catch (_) {}
}

function flTourShellMount() {
  if (!flIsTour() || typeof document === 'undefined') return;
  _tourTierSync();   // baseline for the first flip
  _tourLabelPill();
  // The sidebar is rebuilt on navigation, which throws away a handler put on the
  // pill itself and the "Tour" label with it. So the click is delegated, and the
  // label is re-applied whenever the sidebar changes. Mid-chapter the spotlight
  // guard swallows this click, which is right: the way out is in the dialog.
  // Window capture, not document: the logo's own click is claimed by the nav
  // loader in js/router.js at document capture with stopImmediatePropagation().
  // Capturing on window puts this ahead of it — and stops the logo from also
  // navigating to the dashboard.
  window.addEventListener('click', (e) => {
    const hit = e.target && e.target.closest && e.target.closest('#sidebar .logo');
    if (!hit) return;
    if (typeof _te !== 'undefined' && _te && _te.blocking) return;   // mid-step the dialog owns the way out
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (typeof flTourMenu === 'function') flTourMenu();
  }, true);
  try {
    const sb = document.getElementById('sidebar');
    if (sb && typeof MutationObserver === 'function') new MutationObserver(_tourLabelPill).observe(sb, { childList: true, subtree: true });
  } catch (_) {}
  if (typeof flTourBoot === 'function') flTourBoot();
}

// ---- Reset ------------------------------------------------------------------
function flTourReset() {
  if (!flIsTour()) return;
  if (typeof confirmDataAction === 'function') {
    confirmDataAction({
      title: 'Reset the tour',
      message: 'This puts the Tour back to the start. The sample lab is reloaded and anything you changed here is cleared.\n\nYour own TTLab is not affected.',
      confirmLabel: 'Reset tour',
      onConfirm: _tourResetNow,
    });
    return;
  }
  _tourResetNow();
}

async function _tourResetNow() {
  if (!flIsTour()) return;   // belt and braces: never clear real storage
  // tour_reset is no longer recorded (2026-09-29 events audit): no decision used it.
  try { localStorage.clear(); } catch (_) {}     // walled: Tour keys only
  try { sessionStorage.clear(); } catch (_) {}
  try {
    let names = TOUR_IDB_NAMES.slice();
    if (typeof indexedDB.databases === 'function') {
      const list = await indexedDB.databases();   // walled: Tour databases only, names unprefixed
      (list || []).forEach(d => { if (d && d.name && names.indexOf(d.name) < 0) names.push(d.name); });
    }
    // Resolve on blocked too: this tab still holds connections, which close on
    // reload; the queued delete then runs before the next page can open them.
    await Promise.all(names.map(n => new Promise(resolve => {
      try { const r = indexedDB.deleteDatabase(n); r.onsuccess = r.onerror = r.onblocked = () => resolve(); }
      catch (_) { resolve(); }
    })));
  } catch (_) {}
  location.reload();
}

// ---- Entry from the real app --------------------------------------------------
function flOpenTour(from, chapter) {
  // The Tour page counts the arrival itself (_teTrackLanding, from ?from=), so
  // nothing is tracked here: one open, one event (34y).
  const q = new URLSearchParams({ from: 'app-' + String(from || 'unknown') });
  if (chapter) q.set('chapter', chapter);
  const url = '/tour?' + q.toString();
  try { window.open(url, '_blank', 'noopener'); }
  catch (_) { try { location.href = url; } catch (__) {} }
}

// ---- The Tour from an empty analysis view (34y) --------------------------------
// DOE Matrix, Find by Results, Compare and Stability say little on a workspace
// with almost no test data, which is every new workspace. A one-line hint offers
// the Analyze chapter, where they run on a finished 60-run study. Never inside
// the Tour, gone once there are 5+ test reports, and dismissible per view.
const _FL_TOUR_HINT = {
  'doe-matrix':   (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.tour.ui.object.2d485e946e", { defaultValue: "See the DOE Matrix on a finished 60-run study: heatmap, contour and the Designer." }) : ('See the DOE Matrix on a finished 60-run study: heatmap, contour and the Designer.')),
  'find-results': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.tour.ui.object.50e82ae12e", { defaultValue: "See Find by Results filter a finished 60-run study by spec." }) : ('See Find by Results filter a finished 60-run study by spec.')),
  'test-compare': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.tour.ui.object.5da3c053bf", { defaultValue: "See Compare lay finished runs side by side, with what stands out flagged." }) : ('See Compare lay finished runs side by side, with what stands out flagged.')),
  stability:      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.tour.ui.object.833babf897", { defaultValue: "See Stability & Trends on sample stability data, with spec lines." }) : ('See Stability & Trends on sample stability data, with spec lines.')),
};
function _flTourHintOn(view) {
  if (!_FL_TOUR_HINT[view] || flIsTour()) return false;
  // The guided first formula is running: one guide at a time (33x).
  if (typeof _obGuideState === 'function' && _obGuideState() === 'active') return false;
  if (typeof db === 'undefined' || !db || (db.testResults || []).length >= 5) return false;
  try { if (localStorage.getItem('fl_tour_hint_off_' + view)) return false; } catch (_) {}
  return true;
}
function flTourHintMount(view) {
  if (!_flTourHintOn(view)) return;
  const content = document.getElementById('content');
  if (!content || content.querySelector('.fl-tour-hint')) return;
  content.insertAdjacentHTML('afterbegin',
    `<div class="fl-tour-hint" role="note"><span class="fl-tour-hint-t"><strong>${flMsg('ui.tour.not_much_data', null, "Not much test data here yet.")}</strong> ${esc(_FL_TOUR_HINT[view])}</span>` +
    `<button type="button" class="btn btn-secondary btn-sm" onclick="flOpenTour('empty-${view}','analyze')">See it in the Tour <span class="fl-ar fl-ar-ne" aria-hidden="true"></span></button>` +
    `<button type="button" class="fl-tour-hint-x" onclick="flTourHintOff('${view}')" aria-label="Don't show this again"><span class="fl-cross" aria-hidden="true"></span></button></div>`);
  // Its height and margin, which the view's full-height layout gives up (--fl-vh, styles.css).
  const h = content.querySelector('.fl-tour-hint');
  if (h) document.body.style.setProperty('--fl-tour-hint-h', Math.ceil(h.getBoundingClientRect().height + 12) + 'px');
}
function flTourHintOff(view) {
  try { localStorage.setItem('fl_tour_hint_off_' + view, '1'); } catch (_) {}
  document.querySelector('#content .fl-tour-hint')?.remove();
}

// ---- Discard the Tour, from the real app -------------------------------------
// The Tour's storage sits on this same origin behind a "tour:" prefix, so the
// real app can see that it exists without ever reading it. This throws the whole
// thing away: every prefixed key and every prefixed database. Inside the Tour
// the prefix is invisible (the wall adds it), so this only runs from the app.
const TOUR_PREFIX = (typeof window !== 'undefined' && window.__flTourWallApi && window.__flTourWallApi.PREFIX) || 'tour:';

function _flTourKeys(store) {
  const out = [];
  try { for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && String(k).indexOf(TOUR_PREFIX) === 0) out.push(k); } } catch (_) {}
  return out;
}

// True when the Tour has left anything on this device. Sync, so the Data view
// can decide whether to draw the card while it renders.
function flTourStored() {
  if (typeof window === 'undefined' || window.__flTour) return false;   // never from inside the wall
  try { return _flTourKeys(localStorage).length > 0; } catch (_) { return false; }
}

function flTourDiscardCardHtml() {
  if (!flTourStored()) return '';
  return `
    <div class="card fl-tour-discard" style="max-width:900px;margin-bottom:18px;border-radius:12px">
      <div class="card-body" style="padding:12px 16px;display:flex;align-items:center;gap:14px;flex-wrap:wrap">
        <div style="flex:1;min-width:220px;font-size:13px;color:var(--text-muted);line-height:1.5">
          <strong style="color:var(--text)">Tour sample lab</strong> · saved in this browser only, separate
          from this workspace and your own data. Discarding it frees browser space; the Tour starts
          over if you open it again.
        </div>
        <button class="btn btn-secondary btn-sm" onclick="flTourDiscard()">Discard Tour data</button>
      </div>
    </div>`;
}

function flTourDiscard() {
  if (typeof window !== 'undefined' && window.__flTour) return;
  if (typeof confirmDataAction === 'function') {
    confirmDataAction({
      title: 'Discard the Tour',
      message: 'This deletes everything the TTLab Tour kept on this device — the sample lab and how far you got through it.\n\nYour own TTLab is not touched.',
      confirmLabel: 'Discard Tour',
      onConfirm: _flTourDiscardNow,
    });
    return;
  }
  _flTourDiscardNow();
}

async function _flTourDiscardNow() {
  if (typeof window !== 'undefined' && window.__flTour) return;   // belt and braces
  try { _flTourKeys(localStorage).forEach(k => localStorage.removeItem(k)); } catch (_) {}
  try { _flTourKeys(sessionStorage).forEach(k => sessionStorage.removeItem(k)); } catch (_) {}
  try {
    let names = TOUR_IDB_NAMES.map(n => TOUR_PREFIX + n);
    if (typeof indexedDB.databases === 'function') {
      const list = await indexedDB.databases();
      (list || []).forEach(d => {
        if (d && d.name && String(d.name).indexOf(TOUR_PREFIX) === 0 && names.indexOf(d.name) < 0) names.push(d.name);
      });
    }
    await Promise.all(names.map(n => new Promise(resolve => {
      try { const r = indexedDB.deleteDatabase(n); r.onsuccess = r.onerror = r.onblocked = () => resolve(); }
      catch (_) { resolve(); }
    })));
  } catch (_) {}
  try { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.tour.message.toast.405cbe86d9", { defaultValue: "Tour data discarded." }) : ('Tour data discarded.'))); } catch (_) {}
  try { if (typeof navigate === 'function' && typeof currentView !== 'undefined') navigate(currentView); } catch (_) {}
}
