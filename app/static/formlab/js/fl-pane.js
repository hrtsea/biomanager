var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// Side panels on the right of the window: the AI assistant and the Discussion panel. Dan, 27 Oct: Discussion gets
// "the same floating UI as the AI tab" and must not collide with it. So both are panes run from here: each docks on
// the right edge or floats as a window, resizes from its edges, and minimizes to a tab peeking out of the right edge.
// One layout pass places them all: docked panes sit side by side (the first opened on the outside) and #main gives
// up their combined width (--fl-dock-w); minimized tabs stack in one column; the window last touched is on top.
// A pane's own code builds its contents; flPaneOpen / flPaneClose / flPaneMinimize / flPaneRestore drive the window.

const _flPanes = [];
let _flPaneSeq = 0, _flPaneTop = 0;
const FL_PANE_ROOM = 600;   // narrower than this left for the page, and opening a docked pane minimizes the others

// o: { id, key (localStorage), defW, head (drag-handle selector), peek (tab label html), peekTitle, onRestore, legacyWKey }
function flPaneRegister(o) {
  let win = { mode: 'docked' };
  try { win = Object.assign(win, JSON.parse(localStorage.getItem(o.key)) || {}); } catch (_) {}
  if (!win.dw && o.legacyWKey) { try { const s = parseInt(localStorage.getItem(o.legacyWKey), 10); if (isFinite(s)) win.dw = s; } catch (_) {} }
  const p = Object.assign({ defW: 440, win, open: false, min: false, seq: 0, raised: 0 }, o);
  _flPanes.push(p);
  return p;
}
function flPaneEl(p) { return document.getElementById(p.id); }
function _flPaneSave(p) { try { localStorage.setItem(p.key, JSON.stringify(p.win)); } catch (_) {} }
function flPaneIsOpen(p) { return !!p.open; }
function flPaneIsMin(p) { return !!(p.open && p.min); }
function _flPaneShown(p) { return p.open && !p.min && !!flPaneEl(p); }
function _flPaneFloating(p) { return p.win.mode === 'floating'; }
// Docked width: never narrower than usable, never wider than 70% of the window, capped at 720px.
function _flPaneDockW(p) {
  const max = Math.min(720, Math.round(window.innerWidth * 0.7));
  return Math.max(320, Math.min(max, Math.round(p.win.dw || p.defW)));
}

// The window chrome every pane carries: the docked pane's left-edge grip and eight floating resize handles.
function flPaneChromeHtml() {
  return '<div class="fl-pane-resize" title="Drag to resize"></div>'
    + ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(k => `<div class="fl-rz fl-rz-${k}" data-rz="${k}"></div>`).join('');
}
// The header's window buttons: a divider, then dock / float, minimize and close (the AI assistant's set).
function flPaneWinBtnsHtml(o) {
  const svg = (inner, sw) => `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" aria-hidden="true">${inner}</svg>`;
  return `<span class="fl-win-div" aria-hidden="true"></span>
      <button class="fl-win-btn fl-win-dock"${o.dockId ? ` id="${o.dockId}"` : ''} onclick="${o.dock}" title="${flMsg('ui.pane.dock', null, "Dock / float")}" aria-label="${flMsg('ui.pane.dock_aria', null, "Dock or float the window")}">${svg('<rect x="2" y="3" width="12" height="10" rx="1.6"/><line x1="9.5" y1="3" x2="9.5" y2="13"/>', 1.3)}</button>
      <button class="fl-win-btn" onclick="${o.min}" title="${flMsg('ui.pane.minimize', null, "Minimize to the edge")}" aria-label="${flMsg('ui.pane.minimize_aria', null, "Minimize")}">${svg('<line x1="3.5" y1="8" x2="12.5" y2="8"/>', 1.5)}</button>
      <button class="fl-win-btn" onclick="${o.close}" title="${o.closeTitle || flMsg('ui.pane.close', null, "Close")}" aria-label="${flMsg('ui.pane.close', null, "Close")}"><span class="fl-cross" aria-hidden="true"></span></button>`;
}

// Docked or floating geometry (floating keeps its own spot and size, clamped on screen).
function _flPaneApply(p) {
  const d = flPaneEl(p); if (!d) return;
  const floating = _flPaneFloating(p);
  d.classList.add('fl-pane');
  d.classList.toggle('floating', floating);
  d.classList.toggle('docked', !floating);
  if (floating) {
    const w = Math.max(320, Math.min(p.win.w || p.defW, window.innerWidth - 16));
    const h = Math.max(360, Math.min(p.win.h || 600, window.innerHeight - 16));
    const x = Math.max(8, Math.min(p.win.x != null ? p.win.x : (window.innerWidth - w - 24), window.innerWidth - w - 8));
    const y = Math.max(8, Math.min(p.win.y != null ? p.win.y : 76, window.innerHeight - h - 8));
    d.style.left = x + 'px'; d.style.top = y + 'px';
    d.style.width = w + 'px'; d.style.height = h + 'px';
    d.style.right = 'auto'; d.style.bottom = 'auto';
  } else {
    d.style.left = d.style.top = d.style.height = d.style.bottom = '';
    d.style.width = _flPaneDockW(p) + 'px';
  }
  const b = d.querySelector('.fl-win-dock');
  if (b) b.title = floating ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.fl-pane.attr.title.124e06275b", { defaultValue: "Dock to the side" }) : ('Dock to the side')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.fl-pane.attr.title.e6dadc5b2c", { defaultValue: "Pop out (float)" }) : ('Pop out (float)'));
}

// Place every pane: docked ones side by side from the right edge, #main's margin, z-order, the minimized tabs.
function flPaneLayout() {
  const docked = _flPanes.filter(p => _flPaneShown(p) && !_flPaneFloating(p)).sort((a, b) => a.seq - b.seq);
  let right = 0;
  docked.forEach(p => {
    const d = flPaneEl(p);
    d.style.right = right + 'px';
    d.style.setProperty('--fl-right', right + 'px');   // a docked pane slides out past whatever sits outside it
    right += _flPaneDockW(p);
  });
  document.documentElement.style.setProperty('--fl-dock-w', right + 'px');
  document.body.classList.toggle('fl-docked', right > 0);
  [..._flPanes].sort((a, b) => a.raised - b.raised).forEach((p, i) => {
    const d = flPaneEl(p); if (!d) return;
    d.style.zIndex = String((_flPaneFloating(p) ? 280 : 270) + i);
    d.classList.toggle('minimized', flPaneIsMin(p));
  });
  _flPanePeeks();
}
function _flPanePeeks() {
  let col = document.getElementById('fl-peeks');
  _flPanes.forEach(p => {
    let t = document.getElementById(p.id + '-peek');
    if (!flPaneIsMin(p)) { if (t) t.hidden = true; return; }
    if (!col) { col = document.createElement('div'); col.id = 'fl-peeks'; col.className = 'fl-peeks'; document.body.appendChild(col); }
    if (!t) {
      t = document.createElement('button');
      t.id = p.id + '-peek'; t.className = 'fl-peek'; t.type = 'button';
      t.title = p.peekTitle || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.fl-pane.attr.title.752db73f0f", { defaultValue: "Show" }) : ('Show')); t.setAttribute('aria-label', t.title);
      t.innerHTML = `<span class="fl-peek-lbl">${p.peek || ''}</span>`;
      t.onclick = () => flPaneRestore(p);
      col.appendChild(t);
    }
    t.hidden = false;
  });
}
function flPaneRaise(p) { p.raised = ++_flPaneTop; }

// Opening a docked pane where both won't fit beside the page: the other docked panes step aside to their tabs.
function _flPaneMakeRoom(p) {
  if (_flPaneFloating(p)) return;
  const others = _flPanes.filter(q => q !== p && _flPaneShown(q) && !_flPaneFloating(q));
  const total = others.reduce((s, q) => s + _flPaneDockW(q), _flPaneDockW(p));
  if (window.innerWidth - total < FL_PANE_ROOM) others.forEach(q => { q.min = true; _flPaneSetMinDx(q); });
}
function _flPaneSetMinDx(p) {
  const d = flPaneEl(p);
  if (d && _flPaneFloating(p)) d.style.setProperty('--fl-min-dx', Math.round(window.innerWidth - d.getBoundingClientRect().left + 24) + 'px');
}

// Call after the pane's element and contents are in place: places it, then slides it in.
function flPaneOpen(p) {
  const d = flPaneEl(p); if (!d) return;
  if (!p.open) p.seq = ++_flPaneSeq;
  p.open = true; p.min = false;
  _flPaneApply(p);
  _flPaneInstall(p, d);
  _flPaneMakeRoom(p);
  flPaneRaise(p);
  flPaneLayout();
  requestAnimationFrame(() => d.classList.add('open'));
}
function flPaneClose(p) {
  const d = flPaneEl(p);
  p.open = false; p.min = false;
  if (d) d.classList.remove('open', 'minimized');
  flPaneLayout();
}
function flPaneMinimize(p) {
  if (!p.open) return;
  _flPaneSetMinDx(p);
  p.min = true;
  flPaneLayout();
  if (p.onMinimize) p.onMinimize();
}
function flPaneRestore(p) {
  if (!p.open) return;
  p.min = false;
  _flPaneMakeRoom(p);
  flPaneRaise(p);
  flPaneLayout();
  if (p.onRestore) p.onRestore();
}
// Header button: docked <-> floating (floating starts at the docked rect, so "dock" snaps it back).
function flPaneToggleDock(p) {
  const d = flPaneEl(p); if (!d) return;
  if (_flPaneFloating(p)) { p.win.mode = 'docked'; _flPaneMakeRoom(p); }
  else {
    const r = d.getBoundingClientRect();
    Object.assign(p.win, { mode: 'floating', x: r.left, y: r.top, w: Math.round(r.width), h: Math.round(r.height) });
  }
  _flPaneSave(p); _flPaneApply(p); flPaneRaise(p); flPaneLayout();
}

// Drag by the header, resize from the docked edge or any floating edge, come to the front when touched.
function _flPaneInstall(p, d) {
  if (!d._flPaneWired) {
    d._flPaneWired = true;
    d.addEventListener('pointerdown', () => { if (p.raised !== _flPaneTop) { flPaneRaise(p); flPaneLayout(); } }, true);
  }
  const head = d.querySelector(p.head);
  if (head && !head._flPaneDrag) {
    head._flPaneDrag = true;
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, a, select, textarea, .fl-pane-resize, .fl-rz')) return;
      e.preventDefault();
      if (!_flPaneFloating(p)) {
        const r = d.getBoundingClientRect();
        Object.assign(p.win, { mode: 'floating', x: r.left, y: r.top, w: Math.round(r.width), h: Math.round(r.height) });
        _flPaneApply(p); flPaneLayout();
      }
      const sx = e.clientX, sy = e.clientY, ox = parseFloat(d.style.left) || 0, oy = parseFloat(d.style.top) || 0;
      d.classList.add('dragging'); document.body.classList.add('fl-pane-resizing');
      const mv = (ev) => {
        d.style.left = Math.max(4, Math.min(ox + (ev.clientX - sx), window.innerWidth - d.offsetWidth - 4)) + 'px';
        d.style.top = Math.max(4, Math.min(oy + (ev.clientY - sy), window.innerHeight - d.offsetHeight - 4)) + 'px';
      };
      const up = () => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        d.classList.remove('dragging'); document.body.classList.remove('fl-pane-resizing');
        p.win.x = parseFloat(d.style.left); p.win.y = parseFloat(d.style.top); _flPaneSave(p);
      };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
  }
  // Docked: the left-edge grip sets the width (drag left = wider); the page's margin follows.
  const g = d.querySelector('.fl-pane-resize');
  if (g && !g._flPaneWired) {
    g._flPaneWired = true;
    g.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const sx = e.clientX, sw = d.offsetWidth;
      document.body.classList.add('fl-pane-resizing');
      const mv = (ev) => { p.win.dw = sw + (sx - ev.clientX); p.win.dw = _flPaneDockW(p); d.style.width = p.win.dw + 'px'; flPaneLayout(); };
      const up = () => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        document.body.classList.remove('fl-pane-resizing'); _flPaneSave(p);
      };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
  }
  // Floating: any edge or corner, kept on screen and no smaller than 320x360.
  d.querySelectorAll('.fl-rz').forEach(h => {
    if (h._flPaneWired) return;
    h._flPaneWired = true;
    h.addEventListener('pointerdown', (e) => {
      if (!_flPaneFloating(p)) return;
      e.preventDefault(); e.stopPropagation();
      const dir = h.dataset.rz, r = d.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
      const W = window.innerWidth, H = window.innerHeight, MINW = 320, MINH = 360;
      document.body.classList.add('fl-pane-resizing');
      document.body.style.cursor = getComputedStyle(h).cursor;
      const mv = (ev) => {
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
        if (dir.includes('e')) right = Math.min(W - 4, Math.max(left + MINW, r.right + dx));
        if (dir.includes('w')) left = Math.max(4, Math.min(right - MINW, r.left + dx));
        if (dir.includes('s')) bottom = Math.min(H - 4, Math.max(top + MINH, r.bottom + dy));
        if (dir.includes('n')) top = Math.max(4, Math.min(bottom - MINH, r.top + dy));
        d.style.left = left + 'px'; d.style.top = top + 'px';
        d.style.width = (right - left) + 'px'; d.style.height = (bottom - top) + 'px';
      };
      const up = () => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        document.body.classList.remove('fl-pane-resizing'); document.body.style.cursor = '';
        Object.assign(p.win, { x: parseFloat(d.style.left), y: parseFloat(d.style.top), w: d.offsetWidth, h: d.offsetHeight });
        _flPaneSave(p);
      };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
  });
}

if (typeof window !== 'undefined') window.addEventListener('resize', () => {
  try { _flPanes.forEach(p => { if (p.open && !_flPaneFloating(p)) _flPaneApply(p); }); flPaneLayout(); } catch (_) {}
});

// The page's own width, for layouts that change with it (Jun, 11 Nov: a docked pane narrowed the page, but Find by
// Results stacked its two columns only on a narrow window, so the matches ran under the pane). body.fl-main-narrow
// matches what a 1279 px window used to mean beside the full sidebar.
const FL_MAIN_NARROW = 1060;
function flWatchMainWidth() {
  const main = typeof document !== 'undefined' && document.getElementById('main');
  if (!main || typeof ResizeObserver !== 'function') return false;
  const set = w => document.body.classList.toggle('fl-main-narrow', w > 0 && w < FL_MAIN_NARROW);
  new ResizeObserver(entries => { const e = entries[entries.length - 1]; set(e.contentRect.width); }).observe(main);
  set(main.getBoundingClientRect().width);
  return true;
}
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', flWatchMainWidth, { once: true });
  else flWatchMainWidth();
}

