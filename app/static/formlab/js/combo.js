var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// js/combo.js — a text field with a real dropdown list.
// ------------------------------------------------------------
// The browser's <datalist> only suggests once you type, and only entries that
// match what is already in the field, so a field holding "Dana" showed no list
// at all (Jun, 7 Oct, the project Lead field). A combo shows EVERY option when
// you click the field or its ▾, filters as you type, and keeps free text: what
// you type is always kept, the list only helps.
//
//   html:   flComboHtml('pm-lead', { value, placeholder, attrs })
//   later:  flComboSet('pm-lead', { options: [{ value, label?, sub?, key?, icon? (trusted html) }],
//                                   onPick(opt), onInput(event), footer?, empty? })
//
// The list is one shared panel on <body> (position: fixed under the field), so a
// scrolling modal can't clip it. Keys: ↓/↑ move (↓ opens), Enter picks, Escape
// closes the list without closing the dialog. A field with no options shows no ▾.
//
// Every other field with a <datalist> (formula Type / Family / Owner…, supplier
// Country, test-panel rows…) is upgraded to the same list automatically the moment
// it is drawn: its `list` becomes data-fl-list (no more browser popup), the
// datalist stays the source (read on every open, so it's never stale), and a pick
// fires input + change like typing would, so every existing handler still runs.
// data-fl-multi (Tags): a pick adds to the comma list instead of replacing it.
// data-fl-person="batches.preparedBy samples.preparedBy" (a person's name): the
// workspace's members first, with avatars (Pro / Team), then the names already used
// in those record fields. It stays a name: picking a member puts their name in.
// ============================================================

const _flCombos = {};      // id → { options, onPick, onInput, footer, empty }
let _flComboOpen = null;   // { id, items, active }

function flComboHtml(id, o) {
  o = o || {};
  return `<div class="fl-combo" data-combo="${esc(id)}">
    <input id="${esc(id)}" value="${esc(o.value || '')}" placeholder="${esc(o.placeholder || '')}" autocomplete="off"
      role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="fl-combo-panel"
      onclick="flComboOpen('${escJsAttr(id)}', true)" oninput="_flComboOnInput('${escJsAttr(id)}', event)" onkeydown="_flComboKey('${escJsAttr(id)}', event)"
      onblur="setTimeout(function(){ _flComboBlur('${escJsAttr(id)}'); }, 120)" ${o.attrs || ''} />
    <button type="button" class="fl-combo-btn" tabindex="-1" aria-label="${flMsg('ui.combo.show_list', null, "Show the list")}" hidden
      onmousedown="event.preventDefault()" onclick="flComboToggle('${escJsAttr(id)}')"></button>
  </div>`;
}

function flComboSet(id, cfg) {
  _flCombos[id] = Object.assign({ options: [] }, cfg || {});
  const btn = _flComboBtn(id);
  if (btn) btn.hidden = !(_flCombos[id].options || []).length && !_flCombos[id].footer;
}
function _flComboBtn(id) { const el = document.getElementById(id); return el ? el.parentElement.querySelector('.fl-combo-btn') : null; }

function _flComboNorm(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim(); }
// The one order for lists of names (Jun, 2026-10-08: "sorted to the most logical way possible"):
// A–Z ignoring case and accents, numbers by value ("Bench 2" before "Bench 10").
function flTextCompare(a, b) {   // not flNaturalCompare: sorting.js has that, for records (kind, a, b); same rule as its _flNat
  return String(a == null ? '' : a).localeCompare(String(b == null ? '' : b), undefined, { numeric: true, sensitivity: 'base' });
}
// Options for what is typed: all of them (in the list's own order) when `all`; else the ones that
// match, best first — the exact value, then values that START with it, then a word inside the
// value that starts with it ("qc" → "In-house QC"), then values that merely contain it, then a
// match only in the sub-line. Ties keep the list's order.
function flComboMatches(options, typed, all) {
  const q = _flComboNorm(typed);
  if (all || !q) return (options || []).slice();
  const rank = (o) => {
    const v = _flComboNorm(o.value), l = _flComboNorm(o.label);
    if (v === q || l === q) return 0;
    if (v.startsWith(q) || l.startsWith(q)) return 1;
    const words = (v + ' ' + l).split(/[\s\-_/·,.()]+/);
    if (words.some(w => w && w.startsWith(q))) return 2;
    if (v.includes(q) || l.includes(q)) return 3;
    if (_flComboNorm(o.sub).includes(q)) return 4;
    return -1;
  };
  return (options || []).map((o, i) => ({ o, i, r: rank(o) })).filter(x => x.r >= 0)
    .sort((a, b) => (a.r - b.r) || (a.i - b.i)).map(x => x.o);
}

function flComboOpen(id, all) {
  const cfg = _flCombos[id], el = document.getElementById(id);
  if (!cfg || !el || el.disabled) return;
  const opts = typeof cfg.options === 'function' ? cfg.options() : cfg.options;
  const items = flComboMatches(opts, cfg.multi ? _flComboLastToken(el.value) : el.value, all);
  if (!items.length && !cfg.footer) { flComboClose(); return; }
  const cur = _flComboNorm(cfg.multi ? _flComboLastToken(el.value) : el.value);
  let active = items.findIndex(o => _flComboNorm(o.value) === cur);
  _flComboOpen = { id, items, active };
  let panel = document.getElementById('fl-combo-panel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'fl-combo-panel'; panel.className = 'fl-combo-panel'; panel.setAttribute('role', 'listbox');
    document.body.appendChild(panel);
    // One marker: the mouse moves the highlight the arrow keys move (hover lit a second blue row beside it, 29z).
    // Only a real move counts, so rows scrolled under a still pointer don't take it.
    panel.addEventListener('mousemove', (e) => {
      const xy = e.clientX + ',' + e.clientY; if (panel._flXY === xy) return; panel._flXY = xy;
      const st = _flComboOpen, opt = e.target && e.target.closest && e.target.closest('.fl-combo-opt');
      if (!st || !opt) return;
      const i = +opt.getAttribute('data-i'); if (!(i >= 0) || i === st.active) return;
      st.active = i;
      panel.querySelectorAll('.fl-combo-opt').forEach((n, k) => { n.classList.toggle('on', k === i); n.setAttribute('aria-selected', String(k === i)); });
    });
  }
  panel.innerHTML = (items.length ? items.map((o, i) => `<div class="fl-combo-opt${i === active ? ' on' : ''}" role="option" aria-selected="${i === active}" data-i="${i}"
      onmousedown="event.preventDefault()" onclick="_flComboPick(${i})">${o.icon ? `<span class="fl-combo-ico">${o.icon}</span>` : ''}<span class="fl-combo-txt">${esc(o.label || o.value)}${o.sub ? `<span class="fl-combo-sub">${esc(o.sub)}</span>` : ''}</span></div>`).join('')
    : `<div class="fl-combo-empty">${esc(cfg.empty || flMsg('ui.combo.no_matches', null, "No matches"))}</div>`)
    + (cfg.footer ? `<div class="fl-combo-foot" onmousedown="event.preventDefault()">${cfg.footer}</div>` : '');
  panel.style.display = 'block';
  _flComboPlace();
  el.setAttribute('aria-expanded', 'true');
  const on = panel.querySelector('.fl-combo-opt.on');
  if (on) on.scrollIntoView({ block: 'nearest' });
}
// Under the field (above it when there's no room below); closed once the field scrolls out of view.
function _flComboPlace() {
  const panel = document.getElementById('fl-combo-panel'), el = _flComboOpen && document.getElementById(_flComboOpen.id);
  if (!panel) return;
  if (!el || !el.isConnected) { flComboClose(); return; }   // its form closed under it
  const r = (el.closest('.fl-combo') || el).getBoundingClientRect();
  if (r.bottom < 0 || r.top > window.innerHeight) { flComboClose(); return; }
  panel.style.left = r.left + 'px'; panel.style.width = r.width + 'px';
  const below = window.innerHeight - r.bottom, h = Math.min(panel.scrollHeight, 280);
  panel.style.top = (below < h + 8 && r.top > below ? Math.max(4, r.top - h - 2) : r.bottom + 2) + 'px';
}
function flComboClose() {
  const panel = document.getElementById('fl-combo-panel');
  if (panel) panel.style.display = 'none';
  if (_flComboOpen) { const el = document.getElementById(_flComboOpen.id); if (el) el.setAttribute('aria-expanded', 'false'); }
  _flComboOpen = null;
}
function flComboToggle(id) {
  if (_flComboOpen && _flComboOpen.id === id) { flComboClose(); return; }
  const el = document.getElementById(id);
  if (el) el.focus();
  flComboOpen(id, true);
}
function _flComboPick(i) {
  const st = _flComboOpen; if (!st) return;
  const o = st.items[i], cfg = _flCombos[st.id], el = document.getElementById(st.id);
  flComboClose();
  if (!o || !el) return;
  el.value = cfg && cfg.multi ? _flComboWithToken(el.value, o.value) : o.value;
  if (cfg && typeof cfg.onPick === 'function') cfg.onPick(o);
}
function _flComboOnInput(id, e) {
  const cfg = _flCombos[id];
  if (cfg && typeof cfg.onInput === 'function') cfg.onInput(e);
  flComboOpen(id, false);
}
function _flComboKey(id, e) {
  const st = _flComboOpen && _flComboOpen.id === id ? _flComboOpen : null;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!st) { flComboOpen(id, true); return; }
    if (!st.items.length) return;
    st.active = e.key === 'ArrowDown' ? Math.min(st.items.length - 1, st.active + 1) : Math.max(0, st.active - 1);
    document.querySelectorAll('#fl-combo-panel .fl-combo-opt').forEach((n, i) => { n.classList.toggle('on', i === st.active); n.setAttribute('aria-selected', String(i === st.active)); if (i === st.active) n.scrollIntoView({ block: 'nearest' }); });
  } else if (e.key === 'Enter' && st && st.active >= 0) {
    e.preventDefault(); e.stopPropagation(); _flComboPick(st.active);
  } else if (e.key === 'Escape' && st) {
    e.preventDefault(); e.stopPropagation(); flComboClose();
  } else if (e.key === 'Tab') flComboClose();
}
function _flComboBlur(id) {
  if (_flComboOpen && _flComboOpen.id === id && document.activeElement !== document.getElementById(id)) flComboClose();
}
if (typeof window !== 'undefined') {
  // The list belongs to the field that has the focus. Focus anywhere else, or a field that has left the page, closes
  // it (17 Nov: a Business Unit list stayed up over the next field, and once followed its closed form to another page).
  document.addEventListener('focusin', (e) => {
    if (!_flComboOpen) return;
    const t = e.target, own = document.getElementById(_flComboOpen.id);
    if (t === own || (t && t.closest && t.closest('#fl-combo-panel'))) return;
    flComboClose();
  });
  document.addEventListener('pointerdown', () => { if (_flComboOpen) { const own = document.getElementById(_flComboOpen.id); if (!own || !own.isConnected) flComboClose(); } }, true);
  window.addEventListener('resize', () => { if (_flComboOpen) _flComboPlace(); });
  // A scroll (the form, the page) moves the field: the list follows it. Scrolling the list itself doesn't.
  window.addEventListener('scroll', (e) => { if (_flComboOpen && !(e.target && e.target.id === 'fl-combo-panel')) _flComboPlace(); }, true);
}

// ---- comma lists (data-fl-multi): the list helps with the tag being typed ----------------
function _flComboLastToken(v) { const parts = String(v || '').split(','); return parts[parts.length - 1]; }
// "trial, EU-co" + "EU-compliant" → "trial, EU-compliant, " (a tag already there isn't added twice)
function _flComboWithToken(v, pick) {
  const done = String(v || '').split(',').slice(0, -1).map(t => t.trim()).filter(Boolean);
  if (!done.some(t => t.toLowerCase() === String(pick).toLowerCase())) done.push(pick);
  return done.join(', ') + ', ';
}

// ---- upgrade every <input list="…"> to a combo ---------------------------------------------
let _flComboSeq = 0, _flComboPicking = false;
// A datalist's options, natural A–Z — unless it carries data-fl-order="source": units grouped by
// kind, library methods before other names, most recent / most used first, where the list's own
// order is the point.
function _flComboListOptions(listId) {
  const dl = document.getElementById(listId);
  if (!dl) return [];
  const keep = dl.getAttribute('data-fl-order') === 'source';
  const seen = new Set(), out = [];
  [...dl.querySelectorAll('option')].forEach(o => {
    const value = o.value || o.textContent || '';
    if (!value.trim() || seen.has(value)) return;
    seen.add(value);
    const text = (o.label || o.textContent || '').trim();
    out.push({ value, sub: text && text !== value ? text : '' });
  });
  return keep ? out : out.sort((a, b) => flTextCompare(a.value, b.value));
}
function flComboUpgrade(el) {
  const listId = el && el.getAttribute && el.getAttribute('list');
  if (!listId || el.dataset.flList || el.hasAttribute('data-fl-person')) return;
  el.removeAttribute('list');
  el.dataset.flList = listId;
  if (!el.id) el.id = 'flc-' + (++_flComboSeq);
  const id = el.id;
  el.classList.add('fl-combo-auto');
  el.setAttribute('autocomplete', 'off');
  el.setAttribute('role', 'combobox'); el.setAttribute('aria-autocomplete', 'list'); el.setAttribute('aria-expanded', 'false'); el.setAttribute('aria-controls', 'fl-combo-panel');
  _flCombos[id] = { auto: true, multi: el.hasAttribute('data-fl-multi'), options: () => _flComboListOptions(listId),
    // A pick is what typing would have done: the field's own input / change handlers run.
    onPick: () => { _flComboPicking = true; try { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } finally { _flComboPicking = false; } } };
  _flComboWire(el, id);
}
// Click / cursor / typing / keys / blur, shared by every upgraded field.
function _flComboWire(el, id) {
  // One rule for every dropdown field: a text cursor where you type, a hand over the arrow.
  el.addEventListener('mousemove', (e) => { const on = e.clientX >= el.getBoundingClientRect().right - 28; if (el.style.cursor !== (on ? 'pointer' : '')) el.style.cursor = on ? 'pointer' : ''; });
  el.addEventListener('mouseleave', () => { el.style.cursor = ''; });
  // The ▾ drawn at the right end toggles, like a real ▾ button: a click there closes an open list.
  el.addEventListener('click', (e) => {
    const r = el.getBoundingClientRect(), onArrow = e.clientX >= r.right - 28;
    if (onArrow && _flComboOpen && _flComboOpen.id === id) flComboClose(); else flComboOpen(id, true);
  });
  el.addEventListener('input', () => { if (!_flComboPicking) flComboOpen(id, false); });
  el.addEventListener('keydown', (e) => _flComboKey(id, e));
  el.addEventListener('blur', () => setTimeout(() => _flComboBlur(id), 120));
}
// ---- person fields ------------------------------------------------------------------------
// The current workspace's members (js/pro listMembers, itself cached 60 s per workspace). Kept with
// the workspace they belong to, so a switch never shows the previous workspace's people.
let _flMembers = null, _flMembersWs = null, _flMembersAt = 0;
function _flLoadMembers() {
  const pro = typeof window !== 'undefined' ? window.__pro : null;
  const ws = pro && typeof pro.getCurrentUser === 'function' ? ((pro.getCurrentUser() || {}).workspaceId || null) : null;
  if (ws !== _flMembersWs) { _flMembers = null; _flMembersWs = ws; _flMembersAt = 0; }
  if (!pro || typeof pro.listMembers !== 'function' || !ws || Date.now() - _flMembersAt < 30000) return;
  _flMembersAt = Date.now();
  Promise.resolve(pro.listMembers()).then(l => { if (Array.isArray(l) && _flMembersWs === ws) _flMembers = l; }).catch(() => {});
}
// Members first (avatar, email), then other names used before, once each (case and spacing ignored).
// You first (Jun, 18 Oct): whoever fills in "Prepared by" is nearly always the one who did it.
function flPersonOptions(members, usedNames, meId) {
  const norm = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
  const list = (members || []).slice(), i = meId ? list.findIndex(m => m && m.userId === meId) : -1;
  if (i > 0) list.unshift(list.splice(i, 1)[0]);
  const out = list.map(m => ({ value: m.name, sub: meId && m.userId === meId ? flMsg('ui.combo.you', null, "You \u00b7 ") + m.email : m.email, icon: m.avatar || '' }));
  const have = new Set(out.map(o => norm(o.value)));
  (usedNames || []).forEach(n => { const k = norm(n); if (k && !have.has(k)) { have.add(k); out.push({ value: n, sub: flMsg('ui.combo.used_before', null, "Used before") }); } });
  return out;
}
// "batches.preparedBy samples.preparedBy" → the names in those fields, A–Z.
function _flUsedNames(spec) {
  const d = (typeof db !== 'undefined' && db) ? db : {};
  // "coll.field", or an array path "coll.list[].field" (22r: equipment.calibrations[].by).
  const names = String(spec || '').split(/\s+/).filter(Boolean).flatMap(s => {
    const m = /^(\w+)\.(\w+)(?:\[\]\.(\w+))?$/.exec(s);
    if (!m) return [];
    const str = (v) => (typeof v === 'string') ? v.trim() : '';
    return (d[m[1]] || []).flatMap(r => !r ? [] : m[3] ? (Array.isArray(r[m[2]]) ? r[m[2]] : []).map(x => str(x && x[m[3]])) : [str(r[m[2]])]);
  }).filter(Boolean);
  return [...new Set(names)].sort(flTextCompare);
}
// The values already used in record fields, A–Z, once each (case and spacing ignored; the
// spelling used most wins). spec: "equipment.location lots.location" or an array path
// "testResults.measurements[].unit" / "formulations.customFields[].name". Trashed records are
// skipped. extra: more values to offer (e.g. a method's default unit). For a <datalist> behind
// a text box, which the upgrade above turns into the ▾ list (Jun, 2026-10-08).
function flUsedValues(spec, extra) {
  const d = (typeof db !== 'undefined' && db) ? db : {};
  const counts = new Map(), spelling = new Map();
  const add = (v) => {
    if (typeof v !== 'string' && typeof v !== 'number') return;
    const s = String(v).replace(/\s+/g, ' ').trim();
    if (!s) return;
    const k = s.toLowerCase();
    counts.set(k, (counts.get(k) || 0) + 1);
    const sp = spelling.get(k) || new Map(); sp.set(s, (sp.get(s) || 0) + 1); spelling.set(k, sp);
  };
  String(spec || '').split(/\s+/).filter(Boolean).forEach(p => {
    const m = /^(\w+)\.(\w+)(?:\[\]\.(\w+))?$/.exec(p);
    if (!m) return;
    (d[m[1]] || []).forEach(r => {
      if (!r || r._trashed || r.deletedAt) return;
      if (m[3]) (Array.isArray(r[m[2]]) ? r[m[2]] : []).forEach(x => add(x && x[m[3]]));
      else add(r[m[2]]);
    });
  });
  (extra || []).forEach(add);
  return [...spelling.values()].map(sp => [...sp.entries()].sort((a, b) => b[1] - a[1])[0][0])
    .sort(flTextCompare);
}
function flUsedValuesListHtml(id, spec, extra) {
  const e = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<datalist id="${e(id)}">${flUsedValues(spec, extra).map(v => `<option value="${e(v)}"></option>`).join('')}</datalist>`;
}
function flPersonUpgrade(el) {
  if (!el || el.dataset.flPersonOn || !el.hasAttribute('data-fl-person')) return;
  el.dataset.flPersonOn = '1';
  el.removeAttribute('list');
  if (!el.id) el.id = 'flc-' + (++_flComboSeq);
  const id = el.id, spec = el.getAttribute('data-fl-person');
  el.classList.add('fl-combo-auto');
  el.setAttribute('autocomplete', 'off');
  el.setAttribute('role', 'combobox'); el.setAttribute('aria-autocomplete', 'list'); el.setAttribute('aria-expanded', 'false'); el.setAttribute('aria-controls', 'fl-combo-panel');
  _flLoadMembers();
  _flCombos[id] = { auto: true, options: () => { _flLoadMembers(); return flPersonOptions(_flMembers, _flUsedNames(spec), flMyUserId()); },
    get footer() { return (_flMembers || []).length ? flMsg('ui.combo.member_footer', null, "Members of this workspace first. Anyone else: just type their name.") : null; },
    onPick: () => { _flComboPicking = true; try { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } finally { _flComboPicking = false; } } };
  _flComboWire(el, id);
}
function _flComboUpgradeAll() { document.querySelectorAll('input[list]').forEach(flComboUpgrade); document.querySelectorAll('input[data-fl-person]').forEach(flPersonUpgrade); }
if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
  let raf = 0;
  const run = () => { raf = 0; _flComboUpgradeAll(); };
  const start = () => {
    _flComboUpgradeAll();
    new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(run); }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
}
