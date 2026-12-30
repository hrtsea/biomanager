var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// PICKER SEARCH + SORT — shared by the analysis pickers (Compare Results,
// Stability & Trends). A host maps each item to a normalized `pick` record
//   { name, latest (ms), tests (n), fail (0 fail · 1 untested · 2 no criteria · 3 pass),
//     project, search (lower-case haystack) }
// and renders the rows that flPickApply returns. The search text is per visit
// (session only); the chosen SORT is a preference, per host, and rides the
// per-user view-prefs sync for Pro.
// ============================================================

const FL_PICK_PREFS_KEY = 'formlab_picker_prefs';
const FL_PICK_SORTS = [
  ['recent',  flMsg('ui.pickt.sort_recent', null, "Recent"),         flMsg('ui.pickt.tip_recent', null, "Latest test first")],
  ['name',    flMsg('ui.pickt.sort_name', null, "Name A–Z"),       flMsg('ui.pickt.tip_name', null, "Alphabetical")],
  ['tests',   flMsg('ui.pickt.sort_tests', null, "Most tests"),     flMsg('ui.pickt.tip_tests', null, "The most data first")],
  ['fail',    flMsg('ui.pickt.sort_fail', null, "Failures first"), flMsg('ui.pickt.tip_fail', null, "Any failure, then untested, then passing")],
  ['project', flMsg('ui.col.project', null, "Project"),        flMsg('ui.pickt.tip_project', null, "Grouped by project")],
];
const _flPickQuery = {};

function _flPickPrefs() {
  try { return JSON.parse(localStorage.getItem(FL_PICK_PREFS_KEY) || '{}') || {}; } catch (_) { return {}; }
}
function flPickSort(host, dflt) {
  const s = (_flPickPrefs()[host] || {}).sort;
  return FL_PICK_SORTS.some(([k]) => k === s) ? s : dflt;
}
function flPickSetSort(host, sort) {
  const all = _flPickPrefs();
  all[host] = { ...(all[host] || {}), sort };
  const v = JSON.stringify(all);
  if (typeof saveViewPref === 'function') saveViewPref(FL_PICK_PREFS_KEY, v);
  else try { localStorage.setItem(FL_PICK_PREFS_KEY, v); } catch (_) {}
}
function flPickQuery(host) { return _flPickQuery[host] || ''; }
function flPickSetQuery(host, q) { _flPickQuery[host] = String(q || ''); }

// Filter by the search text (every word must match), then sort. Ties fall back
// to name so the order is stable. Returns [{ item, pick, group? }] — `group` is
// set on the first row of each project when sorting by project.
function flPickApply(host, rows, dflt) {
  const sort = flPickSort(host, dflt);
  const words = flPickQuery(host).toLowerCase().split(/\s+/).filter(Boolean);
  const byName = (a, b) => typeof flNatCmp === 'function' ? flNatCmp(a.pick.name, b.pick.name) : String(a.pick.name || '').localeCompare(String(b.pick.name || ''), undefined, { sensitivity: 'base', numeric: true });
  // A one-character word matches a whole word only: "shampoo base B" kept every name with a "b" in it (dogfooding
  // 14 Dec, DF-1214 #11: DOE runs and Shampoo base A stayed in the list).
  const hit = (txt, w) => w.length > 1 ? txt.includes(w) : new RegExp('(^|[^\\p{L}\\p{N}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\p{L}\\p{N}])', 'u').test(txt);
  let out = rows.filter(r => !words.length || words.every(w => hit(r.pick.search || '', w)));
  const cmp = {
    recent:  (a, b) => (b.pick.latest || 0) - (a.pick.latest || 0) || byName(a, b),
    name:    byName,
    tests:   (a, b) => (b.pick.tests || 0) - (a.pick.tests || 0) || byName(a, b),
    fail:    (a, b) => (a.pick.fail ?? 3) - (b.pick.fail ?? 3) || (b.pick.latest || 0) - (a.pick.latest || 0) || byName(a, b),
    project: (a, b) => {
      const pa = a.pick.project || '', pb = b.pick.project || '';
      if (!pa !== !pb) return pa ? -1 : 1;           // "No project" last
      return pa.localeCompare(pb, undefined, { sensitivity: 'base' }) || byName(a, b);
    },
  }[sort] || byName;
  out = out.slice().sort(cmp);
  if (sort === 'project') {
    let last = null;
    out = out.map(r => {
      const g = r.pick.project || flMsg('ui.dash.sig.no_project', null, "No project");
      const row = { ...r, group: g !== last ? g : null };
      last = g;
      return row;
    });
  }
  return out;
}

// Search box + sort select. `onChange` names the host's list re-render
// function (called with no args) — only the LIST is rebuilt, so the search
// input keeps focus while typing. `labels` optionally renames a sort for the
// host's rows, e.g. { tests: ['Most readings', '…'] } when each row IS one
// report (a "most tests" rank would tie on every row).
function flPickToolsHtml(host, dflt, onChange, noun, labels) {
  const sort = flPickSort(host, dflt);
  const q = flPickQuery(host);
  const opts = FL_PICK_SORTS.map(([k, l, t]) => { const o = (labels && labels[k]) || [l, t]; return `<option value="${k}" ${k === sort ? 'selected' : ''} title="${esc(o[1])}">${esc(o[0])}</option>`; }).join('');
  return `<div class="fl-pick-tools">
    <input type="search" class="fl-pick-search" placeholder="${flMsg('ui.pickt.search_placeholder', { p0: esc(noun || flMsg('ui.viz.items_word', null, "items")) }, "Search {{p0}}…")}" value="${esc(q)}" autocomplete="off"
           aria-label="${flMsg('ui.pickt.search_aria', { p0: esc(noun || flMsg('ui.viz.items_word', null, "items")) }, "Search {{p0}}")}" oninput="flPickSetQuery('${host}', this.value);${onChange}()">
    <select data-fl-form-dd="asis" class="fl-pick-sort" aria-label="${flMsg('ui.toolbar.sort_aria', null, 'Sort')}" title="${flMsg('ui.pickt.sort_title', null, "Sort the list")}" onchange="flPickSetSort('${host}', this.value);${onChange}()">${opts}</select>
  </div>`;
}

// ---- Scroll memory --------------------------------------------------------
// A picker's scroll position, per host and per "kind" (Stability's grain,
// Compare's mode), so switching kind and back lands where you left instead of
// at the top of the list.
//
// Both hosts rebuild their whole panel to switch kind, which recreates the
// list element, so the position was always lost. Measured 2026-09-20 in
// Stability: scrolled to 200px in a 13-row list, switched grain and back, and
// returned to 0 with the picked row 577px down a 540px viewport — off screen,
// so you had to hunt for your own selection. Compare did the same on a mode
// switch, and on the controls-collapse toggle, which has nothing to do with
// the list at all.
//
// Session-only and in-memory by design: a pixel offset is where THIS session's
// eyes were, and both hosts' state blobs are persisted AND synced per user, so
// storing it there would push a scroll offset between devices for no benefit.
const _flPickScroll = {};

// Call before the repaint that will destroy the list.
// Bring a picker row into view by scrolling ITS OWN list only. scrollIntoView
// also scrolls every scrollable ancestor, #content included, so a seeded pick
// (Stability → Compare, a formula's "Compare") used to shove the whole page
// down ~120px and hide the mode bar and controls above the picker (build 28w).
// block 'center' = a fresh entry's pick; 'nearest' = leave a visible row alone.
function flPickReveal(row, block) {
  if (!row) return;
  let sc = row.parentElement;
  while (sc && sc.id !== 'content' && sc !== document.body) {
    const oy = getComputedStyle(sc).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && sc.scrollHeight > sc.clientHeight) break;
    sc = sc.parentElement;
  }
  if (!sc || sc.id === 'content' || sc === document.body) return;   // list doesn't scroll: nothing to do
  const sr = sc.getBoundingClientRect(), rr = row.getBoundingClientRect();
  const top = rr.top - sr.top + sc.scrollTop;
  let target;
  if (block === 'center') target = top - (sc.clientHeight - rr.height) / 2;
  else {
    if (rr.top >= sr.top && rr.bottom <= sr.bottom) return;
    target = rr.top < sr.top ? top : top - sc.clientHeight + rr.height;
  }
  // Smooth only for a short hop: across a long list (a pick 6,000px down) the
  // smooth scroll ran well over a second, which reads as lag. Far = jump; the
  // caller's row flash shows where you landed.
  const far = Math.abs(target - sc.scrollTop) > 1200;
  sc.scrollTo({ top: Math.max(0, target), behavior: block === 'center' && !far ? 'smooth' : 'auto' });
}

// ⌖ "Show my picks" (build 29g). Picks can sit anywhere in a long, grouped list
// and scroll out of view (Jun: "sometimes selected items scroll out of the
// current view"). Each click brings the NEXT checked row into view — in the
// list only, never the page (flPickReveal) — and flashes it, cycling through
// the picks. Picks hidden by the search box can't be shown, so it says so.
const _flPickFocusIdx = {};
function flPickFocusBtnHtml(host, listId) {
  return `<button type="button" onclick="flPickFocusNext('${host}','${listId}')" data-tip="${flMsg('ui.pickt.focus_tip', null, "Show your picks · again for the next")}" aria-label="${flMsg('ui.pickt.focus_aria', null, "Show your picks")}"
    style="padding:2px 7px;font-size:13px;background:none;border:1px solid var(--border);border-radius:6px;cursor:pointer;color:var(--dk-text-3, #475569);line-height:1">⌖</button>`;
}
function flPickFocusNext(host, listId) {
  const list = document.getElementById(listId);
  if (!list) return;
  const rows = [...list.querySelectorAll('[data-fl-pick-row]')]
    .filter(r => { const cb = r.querySelector('input[type="checkbox"]'); return cb && cb.checked; });
  if (!rows.length) {
    const any = list.closest('[data-fl-pick]')?.querySelector('label span[id$="-count"]')?.textContent;
    if (typeof toast === 'function') toast(any && any !== '0' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.picker-tools.message.toast.10f133a27f", { defaultValue: "Your picks are hidden by the search." }) : ('Your picks are hidden by the search.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.picker-tools.message.toast.ae17092bba", { defaultValue: "Nothing picked yet." }) : ('Nothing picked yet.')));
    return;
  }
  const i = ((_flPickFocusIdx[host] == null ? -1 : _flPickFocusIdx[host]) + 1) % rows.length;
  _flPickFocusIdx[host] = i;
  flPickReveal(rows[i], 'center');
  if (typeof flPaintRowFlash === 'function' && typeof FL_RETURN_FLASH !== 'undefined')
    flPaintRowFlash(rows[i], FL_RETURN_FLASH, 'background-color 0.6s', 1500);
}

function flPickScrollSave(host, kind, listId) {
  const el = document.getElementById(listId);
  if (!el) return;
  (_flPickScroll[host] = _flPickScroll[host] || {})[kind] = el.scrollTop;
}

// Call after it has painted. Restores the saved offset for the kind being
// entered; with nothing saved (first visit to that kind) it instead brings that
// list's own checked row into view, which is the same intent — start on what you
// care about, not at row 1. `nearest` keeps the motion minimal, so an
// already-visible pick never jumps, and a saved 0 is left alone because being at
// the top was a choice.
function flPickScrollRestore(host, kind, listId) {
  const apply = () => {
    const list = document.getElementById(listId);
    if (!list) return;
    const saved = (_flPickScroll[host] || {})[kind];
    if (saved > 0) { list.scrollTop = saved; return; }
    if (saved != null) return;
    const picked = [...list.querySelectorAll('label')]
      .find(l => { const cb = l.querySelector('input[type="checkbox"]'); return cb && cb.checked; });
    if (picked) { try { flPickReveal(picked, 'nearest'); } catch (_) {} }
  };
  // Two frames: the list is built synchronously, but its height depends on the
  // surrounding flex layout settling, and scrollTop clamps to a stale height.
  requestAnimationFrame(() => { apply(); requestAnimationFrame(apply); });
}

// Drop a host's offsets. Used when an outside entry point reseeds the picker: a
// fresh entry means every saved offset is about a list that no longer means the
// same thing, and a stale one could scroll the seeded pick off screen.
function flPickScrollForget(host) { delete _flPickScroll[host]; }

function flPickGroupHeaderHtml(name) {
  return `<div class="fl-pick-group">${esc(name)}</div>`;
}

// Empty list: say whether the SEARCH hid everything (with a way out) or the
// host's own filters did.
function flPickEmptyHtml(host, onChange, fallback) {
  if (flPickQuery(host)) {
    return `<div style="padding:24px 12px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12px">${flMsg('ui.pickt.no_match', { p0: esc(flPickQuery(host)) }, "No match for “{{p0}}”.")} <a style="color:var(--dk-blue-fg, #2563eb);cursor:pointer" onclick="const i=this.closest('[data-fl-pick]')?.querySelector('.fl-pick-search');flPickSetQuery('${host}','');if(i){i.value='';}${onChange}();if(i)i.focus();">${flMsg('ui.ing.clear_search', null, "Clear search")}</a></div>`;
  }
  return fallback;
}

// A synced sort choice arriving from another device repaints an open picker
// (list + its select) without touching the search box.
try {
  if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () {
    [['compare', 'recent', 'test-compare-list', '_tcRefreshPickerList'], ['stability', 'tests', 'stab-picker-list', '_stabRefreshPickerList']].forEach(([host, dflt, listId, fn]) => {
      const list = document.getElementById(listId);
      if (!list) return;
      const sel = list.closest('[data-fl-pick]')?.querySelector('.fl-pick-sort');
      const want = flPickSort(host, dflt);
      if (sel && sel.value !== want) { sel.value = want; if (typeof window[fn] === 'function') window[fn](); }
    });
  });
} catch (_) {}

// Open the record behind a picker row (51c): Stability and Compare Results. Shown on hover, never ticks the row
// (the row is a <label>), and data-return-flash so Back flashes the row it came from (the row carries data-row-id).
// The view, its params and the name come from the host; flPickOpen does the stop and the navigate.
function flPickOpenBtnHtml(view, id, name) {
  const e = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<button type="button" class="fl-pick-open" data-return-flash onclick="flPickOpen(event,'${escJsAttr(view)}','${escJsAttr(id)}')" aria-label="${flMsg('ui.aplt.open_noun', { p0: e(name) }, "Open {{p0}}")}"><img src="icns-svg/actions/open.svg?v=b20b833c6f" alt=""></button>`;
}
function flPickOpen(ev, view, id) {
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
  if (view && id && typeof navigate === 'function') navigate(view, id);   // a bare id: every detail route takes one (test-detail only that)
}
