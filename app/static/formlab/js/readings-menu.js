var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// READINGS MENU — "what is this average made of?" for any aggregated value.
// Wherever the app shows one number that pools several readings (a Stability
// point, a Compare Results cell, a DOE Matrix cell with n=3), clicking it opens
// this menu: one row per reading (value, pass/fail, report) that opens its
// report, plus "Compare these N" (Compare Results, Tests mode, those reports).
//
// Every chart click lands here (even for one reading), so a click never leaves
// the page by surprise: the menu names what's under the pointer and the user
// picks where to go. Chart tooltips are hidden while it is open.
//
// readings: [{ value, label?, unit?, testId?, reportName?, sampleUid?, pf?, date?, group? }]
//           `label` replaces the shown value (e.g. "4B (rank 3)" for an ordinal);
//           `value` stays the number the header stat is computed from.
//           `group` (e.g. "X · Viscosity") heads a sub-list when readings mix sources.
// opts:     { title (HTML-safe text), unit, actions: [{ label, sub, onclick, title }] }
//           actions render above the readings (e.g. "Open formula").
//           beforeOpen: JS run before a reading's report opens (host cleanup).
// anchor:   a DOM element, or a Chart.js / DOM event (menu opens at the pointer)
// ============================================================

function flReadingsMenu(anchor, readings, opts) {
  opts = opts || {};
  readings = (readings || []).filter(Boolean);
  const actions = (opts.actions || []).filter(Boolean);
  if (!readings.length && !actions.length) return;
  const escH = (typeof esc === 'function') ? esc : (s => String(s == null ? '' : s));
  const fmt = (v) => (typeof _fmtPerfValue === 'function') ? _fmtPerfValue(v) : String(v);
  // Anchor: a real element, else a 1-px marker at the pointer.
  let el = (anchor && anchor.getBoundingClientRect) ? anchor : null;
  if (!el) {
    const nat = (anchor && anchor.native) || anchor || {};
    el = document.getElementById('fl-readings-anchor');
    if (!el) {
      el = document.createElement('div');
      el.id = 'fl-readings-anchor';
      el.style.cssText = 'position:fixed;width:1px;height:1px;pointer-events:none;opacity:0';
      document.body.appendChild(el);
    }
    el.style.left = ((nat.clientX || 0) + 150) + 'px';   // the menu right-aligns to its anchor
    el.style.top = (nat.clientY || 0) + 'px';
  }
  const old = document.getElementById('fl-readings-menu'); if (old) old.remove();
  const unit = opts.unit || (readings.find(r => r.unit) || {}).unit || '';
  const u = unit ? ' ' + escH(unit) : '';
  // The header's summary figure. Defaults to the arithmetic mean of every
  // reading passed in — right for a caller whose displayed number genuinely
  // IS that mean (a Stability point, a Test Performance LATEST value, which
  // is by construction the mean of its own date's replicates). A caller
  // whose displayed number comes from a DIFFERENT aggregation (DOE Matrix
  // cells: min/max/median/std/first/last, picked per column) passes
  // opts.stat = { label, value } to show ITS OWN number instead — otherwise
  // this menu's own auto-computed mean can silently disagree with the value
  // the user clicked from (found on Test Performance 2026-09-22, then again
  // on a DOE Matrix "max" column the same day).
  const nums = readings.map(r => +r.value).filter(Number.isFinite);
  const mean = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
  // opts.statOwn: the figure is not a summary OF the readings (a moving range's jump between two dates), so it
  // stands on its own in the header ("jump 0.02 · 6 readings"), grouped or not.
  const stat = opts.stat && Number.isFinite(+opts.stat.value)
    ? { label: opts.stat.label || flMsg('ui.rm.mean', null, "mean"), value: +opts.stat.value } : null;
  const ids = [...new Set(readings.map(r => r.testId).filter(Boolean))];
  const q = (v) => JSON.stringify(v).replace(/"/g, "'");
  const groups = [...new Set(readings.map(r => r.group || ''))];
  const grouped = groups.length > 1 || (groups[0] && actions.length);
  const head = (g) => `<div style="padding:6px 12px 2px;font-size:10.5px;font-weight:600;letter-spacing:.02em;color:var(--text-muted);text-transform:uppercase">${escH(g)}</div>`;
  const acts = actions.map(a => (typeof flMenuItemHtml === 'function') ? flMenuItemHtml({ onclick: a.onclick, label: a.label, sub: a.sub || '', title: a.title || '' }) : '').join('');
  let lastG = null;
  const rows = readings.map(r => {
    const g = r.group || '';
    const h = (grouped && g !== lastG) ? head(g) : '';
    lastG = g;
    const ru = r.unit ? ' ' + escH(r.unit) : u;
    return h + ((typeof flMenuItemHtml === 'function') ? flMenuItemHtml({
      onclick: r.testId ? `${opts.beforeOpen || ''}navigate('test-detail',${q(r.testId)})` : '',
      label: `${r.pf === 'fail' ? '✕ ' : r.pf === 'pass' ? '✓ ' : ''}${escH(r.label != null ? r.label : Number.isFinite(+r.value) ? fmt(+r.value) : r.value)}${r.label != null ? '' : (grouped ? ru : u)}`,
      // A report name that already ends in the reading's date doesn't repeat it.
      sub: [r.reportName && r.date ? String(r.reportName).replace(new RegExp('\\s*[—-]\\s*' + String(r.date).slice(0, 10) + '\\s*$'), '') : r.reportName, r.sampleUid, r.date].filter(Boolean).map(escH).join(' · ') + (r.testId ? ' · <span style="color:var(--primary,#2563eb)">' + flMsg('ui.rm.open_report', null, "open report") + '</span>' : ''),
      title: r.testId ? flMsg('ui.rm.open_this_report', null, "Open this report") : '',
    }) : '');
  }).join('');
  // Grouped lists mix sources, so no Compare row; opts.compare keeps it when the groups are one series (a moving
  // range's two dates).
  const cmp = (ids.length > 1 && (!grouped || opts.compare) && typeof flMenuItemHtml === 'function') ? flMenuItemHtml({
    sep: true, onclick: `openTestCompareWith('tests',${q(ids)})`,
    label: flMsg('ui.rm.compare_these', { n: ids.length }, "Compare these {{n}}"), sub: flMsg('ui.rm.compare_side_by_side', null, "Side by side in Compare Results"), title: flMsg('ui.rm.compare_open_title', null, "Open these reports in Compare Results"),
  }) : '';
  const menu = document.createElement('div');
  menu.id = 'fl-readings-menu';
  menu.className = 'fl-menu';
  menu.setAttribute('style', 'display:none;min-width:280px;max-width:400px;max-height:360px;overflow-y:auto;padding:0');
  menu.innerHTML = `<div style="display:flex;align-items:flex-start;gap:8px;padding:8px 8px 6px 12px;font-size:11px;color:var(--text-muted);border-bottom:1px solid var(--border)">
      <span style="flex:1;min-width:0;padding-top:2px">${opts.title ? `<strong style="color:var(--text)">${opts.title}</strong> · ` : ''}${stat && opts.statOwn ? `${escH(stat.label)} ${escH(fmt(stat.value))}${u} · ` : !grouped && readings.length > 1 ? (stat ? flMsg('ui.rm.stat_of', { label: escH(stat.label), v: escH(fmt(stat.value)) + u }, "{{label}} {{v}} of") + ' ' : (mean != null ? flMsg('ui.rm.mean_of', { v: escH(fmt(mean)) + u }, "mean {{v}} of") + ' ' : '')) : ''}${readings.length ? (readings.length === 1 ? flMsg('ui.rm.reading_one', { n: readings.length }, "{{n}} reading") : flMsg('ui.rm.reading_many', { n: readings.length }, "{{n}} readings")) : ''}</span>
      <button type="button" onclick="flMenuClose()" title="${flMsg('ui.common.close', null, "Close")}" aria-label="${flMsg('ui.common.close', null, "Close")}" style="flex-shrink:0;width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--border);border-radius:10px;background:var(--dk-surface, #fff);color:var(--dk-muted, #64748b);cursor:pointer;font-size:13px;line-height:1">✕</button>
    </div>${acts}${acts && rows ? '<div class="fl-menu-sep" style="border-top:1px solid var(--border);margin:2px 0"></div>' : ''}${rows}${cmp}`;
  document.body.appendChild(menu);
  flHideChartTooltips();
  if (typeof flMenuOpen === 'function') flMenuOpen('fl-readings-menu', el);
}

// Clear any chart tooltip on screen (canvas and the viz engine's HTML one) so
// it can't sit on top of, or compete with, a menu that just opened.
function flHideChartTooltips() {
  try {
    Object.values((typeof Chart !== 'undefined' && Chart.instances) || {}).forEach(ch => {
      if (!ch || !ch.tooltip || !ch.canvas || !ch.canvas.isConnected) return;
      ch.tooltip.setActiveElements([], { x: 0, y: 0 });
      ch.setActiveElements && ch.setActiveElements([]);
      ch.update('none');
    });
  } catch (_) {}
  try { document.querySelectorAll('.viz-ext-tip, #viz-ext-tip').forEach(t => { t.style.opacity = '0'; }); } catch (_) {}
}
// While the readings menu is open no chart draws a tooltip (the pointer may
// still graze a canvas on its way to the menu).
function _flReadingsMenuOpen() { const m = document.getElementById('fl-readings-menu'); return !!(m && m.classList.contains('open')); }
try {
  if (typeof Chart !== 'undefined' && Chart.register) Chart.register({ id: 'flMenuTipGuard', beforeTooltipDraw: () => !_flReadingsMenuOpen() });
} catch (_) {}

// Clickable "n=3" badge for an aggregated cell: onclick is the host's handler.
// `key` (optional, stable across re-renders) lets Back blink the cell again.
// `opts.label` / `opts.title` replace the default text for a host whose count is
// not "n readings" — Compare Results counts DATES ("of 18 dates"), since that is
// what its number is computed over.
function flReadingsBadgeHtml(n, onclickJs, prefix, key, opts) {
  const k = key ? ` data-badge-key="${String(key).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"` : '';
  const arm = key ? 'flArmBadgeReturn(this);' : '';
  const o = opts || {};
  const q = (t) => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const title = o.title != null ? q(o.title) : flMsg('ui.rm.show_readings_title', { n }, "Show the {{n}} readings behind this value");
  const label = o.label != null ? q(o.label) : `${prefix || ''}n=${n}`;
  return `<button type="button" class="fl-n-badge"${k} onclick="event.stopPropagation();${arm}${onclickJs}" title="${title}">${label}</button>`;
}
// Arm the router's return hint with this badge; Back blinks its cell.
function flArmBadgeReturn(btn) {
  try { const k = btn && btn.getAttribute('data-badge-key'); if (k) _pendingReturnHint = { badge: k }; } catch (_) {}
}
function flBadgeBlinkReturn(key) {
  let tries = 0;
  const attempt = () => {
    tries++;
    const b = document.querySelector(`.fl-n-badge[data-badge-key="${CSS.escape(key)}"]`);
    if (!b) { if (tries < 30) setTimeout(attempt, 100); return; }
    const cell = b.closest('td') || b;
    cell.classList.remove('fl-blink'); void cell.offsetWidth; cell.classList.add('fl-blink');
    setTimeout(() => cell.classList.remove('fl-blink'), 1800);
  };
  setTimeout(attempt, 120);
}

// PNG captures (html2canvas onclone) and print render the n=N badge as the
// plain grey "n=3" note it replaced: the count still tells a reader the value
// is pooled, but the button chrome (border, hover) has no place in an export.
function flFlattenBadgesForCapture(doc) {
  try { (doc || document).documentElement.classList.add('fl-capturing'); } catch (_) {}
}
