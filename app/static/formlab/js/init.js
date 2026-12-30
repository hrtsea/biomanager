var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// INIT
// ============================================================

// Collapsible sidebar sections. Each .nav-section header toggles the
// visibility of the .nav-item siblings beneath it (up to the next
// header). Collapsed state is keyed by the section's label text and
// persisted in localStorage so it survives reloads.
function setupCollapsibleNavSections() {
  const KEY = 'formlab_nav_collapsed';
  // One-shot migration: the old key used a `.` separator
  // (`formlab.navCollapsed`), inconsistent with the rest of TTLab's
  // underscore-style namespace. Read the legacy key once, write into the
  // new key, then drop it — transparent to the user.
  const LEGACY_KEY = 'formlab.navCollapsed';
  let collapsed;
  try {
    let raw = localStorage.getItem(KEY);
    if (raw == null) {
      const legacy = localStorage.getItem(LEGACY_KEY);
      if (legacy != null) {
        raw = legacy;
        try { localStorage.setItem(KEY, legacy); localStorage.removeItem(LEGACY_KEY); } catch (_) {}
      }
    }
    collapsed = new Set(JSON.parse(raw || '[]'));
  }
  catch (_) { collapsed = new Set(); }

  const nav = document.querySelector('#sidebar nav');
  if (!nav) return;

  const itemsFor = (section) => {
    const items = [];
    let el = section.nextElementSibling;
    while (el && !el.classList.contains('nav-section')) {
      if (el.classList.contains('nav-item')) items.push(el);
      el = el.nextElementSibling;
    }
    return items;
  };
  const apply = (section, name) => {
    const isCollapsed = collapsed.has(name);
    section.classList.toggle('collapsed', isCollapsed);
    section.setAttribute('aria-expanded', String(!isCollapsed));
    itemsFor(section).forEach(it => it.classList.toggle('nav-hidden', isCollapsed));
  };

  nav.querySelectorAll('.nav-section').forEach(section => {
    const name = section.textContent.trim();
    section.dataset.section = name;
    section.setAttribute('role', 'button');
    section.setAttribute('tabindex', '0');
    section.addEventListener('click', () => {
      if (collapsed.has(name)) collapsed.delete(name); else collapsed.add(name);
      try { localStorage.setItem(KEY, JSON.stringify([...collapsed])); } catch (_) {}
      apply(section, name);
    });
    section.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); section.click(); }
    });
    apply(section, name);
  });
}

// Screenshot helper: "?industry=<vertical>" loads the matching
// data/industry-*.json straight into the workspace and opens its flagship
// formula, so marketing captures skip the Settings → Import-JSON file picker.
// One-shot: the param is stripped from the URL after loading so a plain
// refresh doesn't re-wipe local edits (changing the value reloads the page
// and swaps datasets). Like Import, this REPLACES the workspace — a restore
// point is captured first when there's user data. Pair with ?hideversion.
const _INDUSTRY_DEMOS = ['polymer', 'ink', 'fragrance', 'lubricant', 'agrochem', 'candle', 'soap'];
async function _loadIndustryDemoFromUrl() {
  let name = '';
  try { name = (new URLSearchParams(location.search).get('industry') || '').toLowerCase().trim(); } catch (_) { return false; }
  if (!name) return false;
  if (!_INDUSTRY_DEMOS.includes(name)) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.init.message.toast.5252a04619", { defaultValue: "Unknown ?industry={{p0}}. Try: {{p1}}.", p0: name, p1: _INDUSTRY_DEMOS.join(', ') }) : (`Unknown ?industry=${name}. Try: ${_INDUSTRY_DEMOS.join(', ')}.`)));
    return false;
  }
  try {
    const res = await fetch(`data/industry-${name}.json`, { cache: 'reload' });
    if (!res.ok) throw new Error('not found');
    const ds = await res.json();
    if (typeof captureRestorePoint === 'function' && typeof dbHasUserData === 'function' && dbHasUserData()) captureRestorePoint(flMsg('ui.init.restore_label', null, "Load industry demo"));
    applyDataset(ds);
    // sync-exempt: bulk local replace for screenshots. applyDataset() fires
    // __pro.onBulkReplace() (freezes cloud sync until publish/discard), so the
    // saveDB() here is a deliberate device-local write — same as the demo loaders.
    if (typeof saveDB === 'function') saveDB();
  } catch (_) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.init.message.toast.a8d06abced", { defaultValue: "Couldn't load industry demo \"{{p0}}\".", p0: name }) : (`Couldn't load industry demo "${name}".`)));
    return false;
  }
  // Strip the param so a refresh doesn't reload (and re-wipe) the dataset.
  try { const u = new URL(location.href); u.searchParams.delete('industry'); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash); } catch (_) {}
  const flagship = (db.formulations && db.formulations[0]) ? db.formulations[0] : null;
  if (flagship) navigate('formulation-detail', flagship.id, true);
  else navigate('dashboard', null, true);
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.init.message.toast.3b3f80883e", { defaultValue: "Loaded \"{{p0}}\" demo{{p1}}.", p0: name, p1: flagship ? ' — ' + (flagship.name || '') : '' }) : (`Loaded "${name}" demo${flagship ? ' — ' + (flagship.name || '') : ''}.`)));
  return true;
}

document.addEventListener('DOMContentLoaded', async function() {
  // Adopt the durable IndexedDB copy before ANYTHING reads `db`. loadDB() ran
  // synchronously at script scope off the localStorage boot cache, which is
  // instant but capped at ~5 MB — when a workspace outgrows that, the cache is
  // stale and IDB holds the real data. Awaited here, inside the boot splash, so
  // no view has rendered and no migration has run against the stale copy.
  if (typeof flDbReadyOnce === 'function') { try { await flDbReadyOnce(); } catch (_) {} }
  // Custom workspace background lives in IndexedDB, so it can't be applied in
  // the pre-paint bootstrap the way the colour is — restore it here, layered
  // over the colour that's already showing.
  if (typeof flRestoreBgImage === 'function') flRestoreBgImage();
  // TTLab Tour (/tour): seed the Showcase lab on a first visit, before any view renders.
  if (typeof flTourSeedIfNeeded === 'function') { try { await flTourSeedIfNeeded(); } catch (e) { console.warn('[tour] seed', e); } }
  await loadSeedIfFirstRun();
  migrateUids();
  // Merge any user-defined units into the cost engine's built-in tables.
  if (typeof registerCustomUnits === 'function') registerCustomUnits();
  // Build the shared unit <datalist>s so every unit field is type-to-filter.
  if (typeof ensureUnitDatalists === 'function') ensureUnitDatalists();
  // Kick off FX rate fetch (cached daily); don't block render on it.
  if (typeof ensureFxRates === 'function') ensureFxRates();
  // Drop recents / favorites that point at deleted records. Runs once
  // at startup; subsequent self-healing happens lazily inside each
  // helper (recentResolved skips deleted, favoritesAllResolved filters).
  if (typeof recentPruneMissing    === 'function') recentPruneMissing();
  if (typeof favoritesPruneMissing === 'function') favoritesPruneMissing();
  // Hydrate ingredient cover PNGs from the IndexedDB struct-cache onto the
  // in-memory db (they're no longer kept in the localStorage blob). Async,
  // re-renders covers when done — doesn't block first paint.
  if (typeof structImgHydrate === 'function') structImgHydrate().catch(() => {});
  // Drop attachments whose owning record has been deleted. Async,
  // doesn't block first render — runs in the background.
  if (typeof attachPruneMissing === 'function') attachPruneMissing().catch(() => {});
  // Best-effort: move any legacy base64 files out of localStorage into
  // IndexedDB (+ Storage when Pro) and re-upload any file whose cloud copy never
  // landed. One runner for every family (flRunStorageBackfills, doc-blobs.js),
  // after the legacy record-attachment fold below; Pro runs it again once
  // signed in and synced, when back online, and after a workspace switch.
  if (typeof flRunStorageBackfills === 'function') {
    setTimeout(() => { flRunStorageBackfills().catch(() => {}); }, 5500);
  }
  // One-time repair: lots whose remaining exceeds received ("+ Receive into"
  // used to skip received). Delayed so a Pro workspace has pulled first;
  // idempotent (build 33c).
  if (typeof repairLotsReceivedBelowRemaining === 'function') {
    setTimeout(() => {
      try {
        const n = repairLotsReceivedBelowRemaining();
        // Repaint a lot table already on screen (same-destination navigate = in-place refresh).
        if (n && !document.getElementById('modal-backdrop') && typeof currentView !== 'undefined'
            && (currentView === 'ingredient-detail' || currentView === 'inventory') && typeof navigate === 'function') {
          navigate(currentView, typeof _currentParams !== 'undefined' ? _currentParams : undefined);
        }
      } catch (_) {}
    }, 5000);
  }
  // One-time (36d): notes whose record was deleted before notes went to Trash
  // with it. On-device data only; a Pro cloud workspace runs it after its first
  // full sync instead (js/pro/index.js), when the live records and Trash are known.
  if (typeof flCleanupOrphanNotes === 'function' && typeof activeDbKey === 'function' && activeDbKey() === DB_KEY) {
    setTimeout(() => {
      try {
        if (db._orphanNotesCleaned) return;
        flCleanupOrphanNotes();
        db._orphanNotesCleaned = true;
        saveDB();
      } catch (_) {}
    }, 5000);
  }
  // Best-effort: fold legacy per-browser record attachments onto their parent
  // record (record.fileAttachments[]) + push blobs to Storage when Pro, so
  // they sync across devices. Same delay/idempotence rationale as doc-blobs.
  if (typeof migrateAllRecordAttachments === 'function') {
    setTimeout(() => { migrateAllRecordAttachments().catch(() => {}); }, 4500);
  }
  setupCollapsibleNavSections();
  // Global guard: scrolling the wheel over a focused <input type=number>
  // silently increments/decrements its value — a classic data-corruption
  // footgun, especially in scrollable panels/tables. Block it app-wide; the
  // page still scrolls normally when the field isn't focused.
  document.addEventListener('wheel', function (e) {
    const el = document.activeElement;
    if (el && el.tagName === 'INPUT' && el.type === 'number' && el === e.target) e.preventDefault();
  }, { passive: false });
  // Screenshot helper: a ?industry=<vertical> URL loads that demo + opens its
  // flagship formula instead of the dashboard. Falls through on absent/unknown.
  const _industryLoaded = await _loadIndustryDemoFromUrl();
  if (!_industryLoaded) {
    // Restore the last view (this device) so a reload / timeout / return doesn't
    // dump you on the Dashboard and lose your place. Guarded + falls back to the
    // section list or Dashboard if the target is gone; any error → Dashboard.
    let _land = null;
    // Deep link first: if the URL has /formlab/<view>[/<id>], use it.
    try { _land = (typeof _flUrlView === 'function') ? _flUrlView() : null; } catch (_) { _land = null; }
    // Fall back to the last-viewed page on this device.
    if (!_land) {
      try { _land = (typeof restoreLastView === 'function') ? restoreLastView() : null; } catch (_) { _land = null; }
    }
    try { navigate(_land ? _land.view : 'dashboard', _land ? _land.params : null, true); }
    catch (_) { navigate('dashboard', null, true); }
  }
  // Local-first data-safety: first-run notice + periodic backup reminder.
  // Runs after first render; appends a fixed banner to body, independent
  // of the content area, so navigation doesn't clear it.
  // Unasked notices run on one heartbeat with one set of rules (js/nudges.js, 33x):
  // first check 6 s after boot, then every 45 s, never over a dialog or the guide.
  if (typeof flNudgeStart === 'function') flNudgeStart(); else if (typeof backupCheck === 'function') backupCheck();
  if (typeof flTourShellMount === 'function') flTourShellMount();
  // One-time "how's it going?" for someone who has genuinely used the product.
  // Deferred inside, and it yields to the backup banner above and to any modal.
  if (typeof _fbBootCheck === 'function') _fbBootCheck();
  // If we arrived via a QR deep link (#scan/<UID>), jump to that record.
  if (typeof _bcHandleDeepLink === 'function') _bcHandleDeepLink();
  // A scan target stashed by the boot (the /signin round-trip drops the hash).
  // Free/local data is loaded now, so resolve it here; for Pro the boot does it
  // AFTER the initial pull (the record may not be synced yet at this point).
  if (!(typeof window !== 'undefined' && window.__pro) && typeof _bcConsumePendingScan === 'function') _bcConsumePendingScan();
  // Fade out the boot splash now the dashboard has rendered. Hold it for a
  // brief minimum so a refresh is perceptible, then tween opacity to 0 and
  // remove the node once the transition completes.
  hideBootSplash();
});

// Fade + remove the boot splash. Keeps a short minimum on-screen time so the
// brand cover is visible on a fast load (making a refresh obvious), then
// removes the node so it never intercepts clicks.
//
// Pro sets window._fvSplashHold = true synchronously at script start so this
// function defers itself until Pro releases the hold (after it knows whether
// the cache is warm or needs a full cloud pull). This prevents the double-flash
// on first login: boot splash fades → syncing overlay appears.
function hideBootSplash() {
  const splash = document.getElementById('formlab-splash');
  if (!splash) return;
  // Keep the pristine markup so Pro's workspace/account-switch cover can rebuild
  // the exact same splash after this node is gone (js/pro/index.js showWsSplash).
  if (!window._fvSplashMarkup && !splash.classList.contains('splash-reveal')) window._fvSplashMarkup = splash.innerHTML;
  if (window._fvSplashHold) {
    window._hideBootSplash = hideBootSplash; // Pro will call us when ready
    return;
  }
  // Loading shows the mark alone; then we REVEAL the wordmark out from behind
  // it. The reveal runs at its own unhurried pace (620ms in CSS) but the splash
  // starts LEAVING well before it finishes — the two deliberately overlap, so
  // the lockup is still arriving as the app comes up behind it.
  const MIN_VISIBLE_MS = 420;
  const REVEAL_MS = 620;        // the .splash-word-clip / slide duration in CSS
  // Measured from the reveal, NOT from its end. Less than REVEAL_MS on purpose:
  // this is the one knob for "how much of the wordmark lands before we go".
  const FADE_START_MS = 400;
  // A switch cover may reuse this node (showWsSplash strips the classes back to
  // loading) while these timers are pending; each step checks it's still ours.
  const run = (splash._flHideRun = (splash._flHideRun || 0) + 1);
  const ours = () => splash._flHideRun === run;
  setTimeout(() => {
    if (!ours()) return;
    splash.classList.add('splash-reveal');
    setTimeout(() => {
      if (!ours()) return;
      splash.classList.add('splash-hiding');
      // transitionend BUBBLES, and a pseudo-element's transition reports the
      // ORIGINATING element as target — so #formlab-splash::before finishing its
      // light-to-navy crossfade arrives here as {target: splash, propertyName:
      // 'opacity'} and is otherwise indistinguishable from our own fade. It now
      // overlaps the fade window, so without the pseudoElement check it would
      // yank the splash out mid-fade. Children (mark scale, glow, still-mark
      // crossfade) are caught by the target check.
      const onFaded = (e) => {
        if (e.target !== splash || e.pseudoElement || e.propertyName !== 'opacity') return;
        splash.removeEventListener('transitionend', onFaded);
        if (ours()) splash.remove();
      };
      splash.addEventListener('transitionend', onFaded);
      setTimeout(() => { if (ours()) splash.remove(); }, 780); // fallback if transitionend doesn't fire
    }, FADE_START_MS);
  }, MIN_VISIBLE_MS);
}
// Always expose so Pro (or the onerror fallback) can trigger the hide.
window._hideBootSplash = hideBootSplash;
