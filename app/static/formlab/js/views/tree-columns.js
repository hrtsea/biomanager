var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// TREE COLUMNS — Finder-style Miller-column browse mode
// ------------------------------------------------------------
// One module, two hosts:
//   Projects list : Project → Formulas → Batches → Samples → Test Reports
//   Formulas list : Formula → Batches → Samples → Test Reports
// One column per level, counts on every row, the selected path highlighted
// (solid in the column you are in, soft in ancestors), a path bar above and
// a preview card for the deepest selection. Answers "what is under what"
// without leaving the page — the timelines answer "when", the lists "find".
//
// Tree wrinkles handled: samples pulled straight from a formula (no batch)
// appear as a "Samples without a batch" row at the batch level; nested
// formulas and derived batches carry a marker inside their level; DOE
// designs and notebook entries sit in the project preview, not the chain.
// Search reveal: a plain query with no hit in the first column but a hit on
// a deeper record (UID exact, then name/description contains) selects the
// path to it. Keyboard: ↑↓ within a column, → deeper, ← back, ↵ opens, and
// typed letters jump to a row (type-to-select). Rows carry data-row-id so
// the router's return flash lands on them.
// Only one host is on screen at a time, so a single module-level context
// (`_pc`) is set by whichever host renders; selections persist per root.
// ============================================================

const _PC_ALL_LEVELS = ['project', 'formula', 'batch', 'sample', 'test'];
const _PC_NOBATCH = '__nobatch__';
const _PC_META = {
  project: { icon: '/icns-svg/workspace-files/folder.svg?v=3418e5e5a4', label: flMsg('ui.dash.map.projects.name', null, "Projects"),     one: flMsg('ui.tpl.grain_noun_project', null, "project"),  view: 'project-detail' },
  formula: { icon: '/icns-svg/menu-bar/formulas.svg?v=43baf9c27f',      label: flMsg('ui.col.formulas', null, "Formulas"),     one: flMsg('ui.rv.noun_formula', null, "formula"),  view: 'formulation-detail' },
  batch:   { icon: '/icns-svg/menu-bar/batches.svg?v=75566534c3',       label: flMsg('ui.col.batches', null, "Batches"),      one: flMsg('ui.stk.batch_word', null, "batch"),    view: 'batch-detail' },
  sample:  { icon: '/icns-svg/menu-bar/samples.svg?v=1159df3feb',       label: flMsg('ui.col.samples', null, "Samples"),      one: flMsg('ui.ob.recent.sample', null, "sample"),   view: 'sample-detail' },
  test:    { icon: '/icns-svg/menu-bar/test-reports.svg?v=c10516d302',  label: flMsg('ui.dash.map.testing.name', null, "Test Reports"), one: flMsg('ui.test.report_fallback', null, "report"),   view: 'test-detail' },
};
const _PC_HOSTS = {
  project: { wrapId: 'proj-columns', storeKey: 'formlab_proj_columns_sel', listVar: '_projLastList', fill: true,  root: 'project', cfgKey: 'projects-columns',     label: flMsg('ui.dash.map.projects.name', null, "Projects") },
  formula: { wrapId: 'form-columns', storeKey: 'formlab_form_columns_sel', listVar: '_formLastList', fill: false, root: 'formula', cfgKey: 'formulations-columns', label: flMsg('ui.col.formulas', null, "Formulas") },
};
let _pc = _PC_HOSTS.project;             // active host context
const _pcSelByRoot = { project: { project: null, formula: null, batch: null, sample: null, test: null }, formula: { project: null, formula: null, batch: null, sample: null, test: null } };
let _pcSel = _pcSelByRoot.project;
let _pcFocus = 'project';
let _pcRevealHint = '';
let _pcTypeBuf = '', _pcTypeAt = 0;
let _PC_LEVELS = _PC_ALL_LEVELS;
// Multi-select within ONE column (38a): ⌘/Ctrl-click adds or removes a row,
// Shift-click (or Shift+↑↓) takes a range, the header's "Select" makes a plain
// tap add/remove (phones have no modifier keys). With 2+ picked, the columns to
// the right clear (as in Finder) and the preview becomes a selection card with
// that type's list-page actions.
let _pcMulti = { level: null, ids: [], anchor: null, cursor: null };
// …and one selection PER PAGE, like _pcSelByRoot. It used to be a single
// variable shared by Projects and Formulas, so formulas picked on Projects
// turned up on Formulas too — next to that page's own open row, drawn in the
// same blue, which read as one formula more than the card's count (Jun,
// 2026-09-30: "Degreaser #15 is also chosen"). _pcUse swaps it with the page.
const _pcMultiByRoot = { project: _pcMulti, formula: { level: null, ids: [], anchor: null, cursor: null } };
let _pcSelectMode = false;
let _pcRowIds = {};          // the ids each column rendered, for validation + ranges
// A create started from the preview ("Make batch", "+ Sample"…): the next
// navigate to the new record's page stamps a return hint, so Back lands on
// Columns with the new row selected and flashed (router.js calls
// _pcReturnHintFor). One navigation consumes it.
let _pcCreating = null;

// Levels a host can show, before the user's depth cap.
function _pcBaseLevels(root) { return root === 'formula' ? _PC_ALL_LEVELS.slice(1) : _PC_ALL_LEVELS; }
// "Show down to" — the deepest level the strip renders. Lives in db.colConfig
// (per host, synced per user like every other field choice); default = full
// depth. Never shallower than the first child level (a lone root column is
// not a browser).
function _pcDepth(root) {
  const base = _pcBaseLevels(root);
  const key = _PC_HOSTS[root].cfgKey;
  const d = (typeof db !== 'undefined' && db.colConfig && db.colConfig[key] && db.colConfig[key].depth) || null;
  const i = base.indexOf(d);
  return i >= 1 ? base[i] : base[base.length - 1];
}
function _pcUse(root) {
  _pcMultiByRoot[_pc.root] = _pcMulti;   // the page being left keeps its own selection
  _pc = _PC_HOSTS[root] || _PC_HOSTS.project; root = _pc.root;
  _pcSel = _pcSelByRoot[root];
  _pcMulti = _pcMultiByRoot[root];
  const base = _pcBaseLevels(root);
  _PC_LEVELS = base.slice(0, base.indexOf(_pcDepth(root)) + 1);
  _PC_ALL_LEVELS.forEach(l => { if (!_PC_LEVELS.includes(l)) _pcSel[l] = null; });
  if (!_PC_LEVELS.includes(_pcFocus)) _pcFocus = _PC_LEVELS[0];
}
function _pcSetDepth(level) {
  const cfg = getColConfig(_pc.cfgKey);
  cfg.depth = level; _saveColConfig();
  const root = _pc.root;
  _pcUse(root); _pcSaveSel();
  _pcRefresh(false);
  // The picker is per previewed level, which may just have changed — reopen it.
  const btn = document.querySelector('.ing-cols-btn button');
  if (typeof closeColPicker === 'function') closeColPicker();
  if (btn) _pcOpenPicker(btn);
}
function _pcLoadSel(root) {
  try { const s = JSON.parse(localStorage.getItem(_PC_HOSTS[root].storeKey) || 'null'); if (s && typeof s === 'object') Object.assign(_pcSelByRoot[root], s); } catch (_) {}
}
function _pcSaveSel() { try { localStorage.setItem(_pc.storeKey, JSON.stringify(_pcSel)); } catch (_) {} }
_pcLoadSel('project'); _pcLoadSel('formula');

// ---- data ----
// Columns below the first follow the list-order convention (build 35j): they
// used to show storage order, and the first column's sort panel only offers
// that level's fields. Formulas A–Z (numbers as numbers), batches, samples
// and reports newest first, the UID breaking any tie (js/sorting.js).
function _pcOrder(list, kind) {
  return (typeof flNaturalCompare === 'function') ? list.slice().sort((a, b) => flNaturalCompare(kind, a, b)) : list;
}
function _pcFormulas(pid) { return _pcOrder((db.formulations || []).filter(f => f.projectId === pid), 'named'); }
function _pcBatches(fid) { return _pcOrder((db.batches || []).filter(b => b.formulationId === fid), 'dated'); }
function _pcSamplesOf(fid, bid) {
  const all = (db.samples || []).filter(s => s.formulationId === fid || (bid && bid !== _PC_NOBATCH && s.batchId === bid));
  if (bid === _PC_NOBATCH) return _pcOrder(all.filter(s => !s.batchId || !(db.batches || []).some(b => b.id === s.batchId)), 'dated');
  return _pcOrder(all.filter(s => s.batchId === bid), 'dated');
}
function _pcNoBatchSamples(fid) { return _pcSamplesOf(fid, _PC_NOBATCH); }
function _pcTests(sid) { return _pcOrder((db.testResults || []).filter(t => t.sampleId === sid), 'dated'); }
function _pcTestsUnderBatch(bid) { const sids = new Set((db.samples || []).filter(s => s.batchId === bid).map(s => s.id)); return (db.testResults || []).filter(t => sids.has(t.sampleId)); }
function _pcTestsUnderFormula(fid) { const sids = new Set((db.samples || []).filter(s => s.formulationId === fid).map(s => s.id)); return (db.testResults || []).filter(t => sids.has(t.sampleId)); }
function _pcTestPF(t) {
  if (typeof _testRollupStatus !== 'function') return '';
  const r = _testRollupStatus(t.measurements || [], t.templateId, t);
  if (r === 'pass') return '<span class="badge badge-green">' + flMsg('ui.test.tile_pass', null, "Pass") + '</span>';
  if (r === 'fail') return '<span class="badge badge-red">' + flMsg('ui.test.tile_fail', null, "Fail") + '</span>';
  if (r === 'untested' || r === 'incomplete') return '<span class="badge badge-amber">' + flMsg('ui.test.incomplete_plain', null, "Incomplete") + '</span>';
  return '';
}
// A restricted project's lock (Team walls; js/views/projects.js), as in the other project views.
// In a column row it goes after the name like everywhere else (Jun, 20 Oct), as its own item (opts.trail):
// the name trims with "…" before it, so a long name never cuts the lock off.
function _pcLock(p, lead) {
  const h = typeof _projLockHtml === 'function' ? _projLockHtml(p) : '';
  return h && lead ? h.replace(' <img class="svg-icon proj-lock"', '<img class="svg-icon proj-lock lead"') : h;
}
function _pcIco(level, cls) { return `<img class="pc-ico ${cls || ''}" src="${_PC_META[level].icon}" alt="" aria-hidden="true">`; }
function _pcDot(status) {
  if (!status) return '';
  const s = String(status).toLowerCase();
  const c = /approved|active|completed|pass|tested|released/.test(s) ? '#22c55e'
          : /review|progress|testing|prepared|planned|hold/.test(s) ? '#f59e0b'
          : /fail|cancel|reject|discard/.test(s) ? '#ef4444'
          : /archiv|draft/.test(s) ? '#94a3b8' : '#3b82f6';
  return `<span class="pc-dot" style="background:${c}" title="${esc(status)}"></span>`;
}
function _pcPlural(n, noun) { return n + ' ' + noun; }
function _pcN(n, noun) { return `<span class="pc-n${n ? '' : ' zero'}" title="${esc(_pcPlural(n, noun))}">${n}</span>`; }

// ---- selection ----
function _pcPick(level, id) {
  const i = _PC_LEVELS.indexOf(level);
  if (i < 0) return;
  _pcMulti = { level: null, ids: [], anchor: null, cursor: null };
  _pcSel[level] = id;
  _PC_LEVELS.slice(i + 1).forEach(l => { _pcSel[l] = null; });
  _pcFocus = level;
  _pcSaveSel();
  _pcRefresh(true);
}
function _pcValidate(list) {
  const clear = (from) => _PC_LEVELS.slice(_PC_LEVELS.indexOf(from)).forEach(l => { _pcSel[l] = null; });
  if (_pc.root === 'project') {
    if (_pcSel.project && !list.some(p => p.id === _pcSel.project)) clear('project');
    if (_pcSel.formula && !_pcFormulas(_pcSel.project).some(f => f.id === _pcSel.formula)) clear('formula');
  } else {
    if (_pcSel.formula && !list.some(f => f.id === _pcSel.formula)) clear('formula');
  }
  if (_pcSel.batch && _pcSel.batch !== _PC_NOBATCH && !_pcBatches(_pcSel.formula).some(b => b.id === _pcSel.batch)) clear('batch');
  if (_pcSel.sample && !_pcSamplesOf(_pcSel.formula, _pcSel.batch).some(s => s.id === _pcSel.sample)) clear('sample');
  if (_pcSel.test && !_pcTests(_pcSel.sample).some(t => t.id === _pcSel.test)) clear('test');
}

// ---- rows / columns ----
function _pcRow(level, id, main, sub, right, opts) {
  opts = opts || {};
  const multi = _pcMulti.level === level && _pcMulti.ids.includes(id);
  const on = multi || _pcSel[level] === id;
  (_pcRowIds[level] = _pcRowIds[level] || []).push(id);
  const nav = opts.nav ? ` ondblclick="navigate('${opts.nav}','${escJsAttr(id)}')"` : '';
  const ico = opts.noIcon ? '' : _pcIco(level);
  const leaf = opts.leaf || _PC_LEVELS.indexOf(level) === _PC_LEVELS.length - 1;
  // data-return-flash: a double-click open records this row, so Back flashes it.
  return `<div class="pc-row${on ? ' on' : ''}${multi ? ' multi' : ''}" data-row-id="${esc(id)}" data-level="${level}" data-return-flash onclick="_pcRowClick(event,'${level}','${escJsAttr(id)}')"${nav} title="${esc(opts.title || flMsg('ui.tc.row_title', null, "Click to browse · double-click to open · ⌘/Ctrl-click to select several"))}">
    ${ico}<div class="pc-main"><div class="pc-name${opts.trail ? ' has-trail' : ''}">${opts.trail ? `<span class="pc-name-t">${main}</span>${opts.trail}` : main}</div>${sub ? `<div class="pc-sub">${_pcDot(opts.status)}${sub}</div>` : ''}</div>
    ${right || ''}${leaf ? '' : '<span class="pc-arrow" aria-hidden="true">›</span>'}
  </div>`;
}
function _pcCol(level, count, rows, empty) {
  const focus = _pcFocus === level ? ' focus' : '';
  const w = _pcColWidth(level);
  return `<div class="pc-col${focus}" data-level="${level}"${w ? ` style="flex-basis:${w}px"` : ''}>
    <div class="pc-col-h">${_pcIco(level, 'pc-ico-h')}<span>${esc(_PC_META[level].label)}</span><span class="pc-count">${count}</span></div>
    <div class="pc-col-b" id="${_pc.wrapId}-b-${level}">${rows.length ? rows.join('') : `<div class="pc-empty">${esc(empty)}</div>`}</div>
    <div class="pc-col-rz" onpointerdown="_pcColResizeStart(event,'${level}')" ondblclick="_pcColFit('${level}')" title="${flMsg('ui.tc.col_resize_tip', null, "Drag to resize · double-click to fit the names")}" aria-hidden="true"></div>
  </div>`;
}

// ---- column widths (build 11b) ------------------------------------------
// Every column was a fixed 236px, so long project and formula names were cut
// ("Adhesives & Sealants…", "Clarifying Shampoo — QC…"). Each column now has a
// Finder-style handle on its right edge: drag to resize, double-click to fit
// the names it holds. "To some degree": 180–480px, so a column can neither
// squeeze its names to nothing nor push the preview off the screen.
// One width per LEVEL (every Formulas column, whichever list it is in), kept
// with the other per-user view settings so it follows a Pro user around.
const _PC_COLW_KEY = 'formlab_pc_col_widths';
const _PC_COLW_MIN = 180, _PC_COLW_MAX = 480;
function _pcColWidths() {
  try { const o = JSON.parse(localStorage.getItem(_PC_COLW_KEY) || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (_) { return {}; }
}
function _pcClampW(w) { return Math.round(Math.min(_PC_COLW_MAX, Math.max(_PC_COLW_MIN, w))); }
function _pcColWidth(level) {
  const w = Number(_pcColWidths()[level]);
  return Number.isFinite(w) && w > 0 ? _pcClampW(w) : 0;
}
function _pcSaveColWidth(level, w) {
  const all = _pcColWidths();
  if (w) all[level] = _pcClampW(w); else delete all[level];
  const v = JSON.stringify(all);
  if (typeof saveViewPref === 'function') saveViewPref(_PC_COLW_KEY, v);
  else { try { localStorage.setItem(_PC_COLW_KEY, v); } catch (_) {} }
}
// Every column of that level on screen (the strip shows one; keep it general).
function _pcColsOf(level) { return [...document.querySelectorAll(`.pc-cols .pc-col[data-level="${level}"]:not(.pc-preview)`)]; }
function _pcColResizeStart(e, level) {
  const col = e.target.closest('.pc-col');
  if (!col || e.button > 0) return;
  e.preventDefault(); e.stopPropagation();
  const x0 = e.clientX, w0 = col.getBoundingClientRect().width;
  let w = w0;
  document.body.classList.add('pc-resizing');
  const move = ev => {
    w = _pcClampW(w0 + ev.clientX - x0);
    _pcColsOf(level).forEach(c => { c.style.flexBasis = w + 'px'; });
  };
  const up = () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.body.classList.remove('pc-resizing');
    if (Math.abs(w - w0) >= 1) _pcSaveColWidth(level, w);
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
}
// Double-click: as wide as the longest name (or second line) needs, within the
// bounds. Measured from the rows' own overflow, so it also works for a column
// the user had made wider than needed (it shrinks back).
function _pcColFit(level) {
  const col = _pcColsOf(level)[0];
  if (!col) return;
  const w0 = col.getBoundingClientRect().width;
  let extra = -Infinity;
  col.querySelectorAll('.pc-name, .pc-sub').forEach(el => { extra = Math.max(extra, el.scrollWidth - el.clientWidth); });
  if (!Number.isFinite(extra)) return;
  // A row with room to spare reports 0 overflow; find how much it could give
  // back by measuring the text's natural width against its box.
  if (extra <= 0) {
    let slack = Infinity;
    col.querySelectorAll('.pc-name, .pc-sub').forEach(el => {
      const r = document.createRange(); r.selectNodeContents(el);
      slack = Math.min(slack, el.clientWidth - r.getBoundingClientRect().width);
    });
    extra = Number.isFinite(slack) ? -slack : 0;
  }
  const w = _pcClampW(w0 + extra + 4);
  _pcColsOf(level).forEach(c => { c.style.flexBasis = w + 'px'; });
  _pcSaveColWidth(level, w);
}
function _pcPathHtml(names) {
  const hint = _pcRevealHint ? `<span class="pc-reveal">${_pcRevealHint}</span>` : '';
  // "Select": taps add/remove rows, for touch screens (no ⌘/Ctrl or Shift).
  const sel = `<button type="button" class="pc-select-btn${_pcSelectMode ? ' on' : ''}" onclick="_pcToggleSelectMode()" aria-pressed="${_pcSelectMode}" title="${_pcSelectMode ? flMsg('ui.tc.done_selecting', null, "Done selecting") : flMsg('ui.tc.select_rows_tip', null, "Select several rows in a column (or ⌘/Ctrl-click, Shift-click)")}">${_pcSelectMode ? flMsg('ui.common.done', null, "Done") : flMsg('ui.skt.tool.select', null, "Select")}</button>`;
  if (!names.length) return `<div class="pc-path"><span class="pc-path-hint">${ flMsg('ui.tc.browse_start', { p0: _PC_META[_PC_LEVELS[0]].one }, "Browse the tree — click a {{p0}} to start") }</span>${hint}${sel}</div>`;
  return `<div class="pc-path">${hint}${names.map((n, i) => `<button type="button" class="pc-crumb${i === names.length - 1 ? ' last' : ''}" onclick="_pcPick('${n.level}','${escJsAttr(n.id)}')">${_pcIco(n.level)}<span>${esc(n.name)}</span></button>${i < names.length - 1 ? '<span class="pc-path-sep">›</span>' : ''}`).join('')}${sel}</div>`;
}
function _pcFormulaRow(f) {
  const nb = _pcBatches(f.id).length, nnb = _pcNoBatchSamples(f.id).length;
  const sub = (f.composition || []).some(c => c && c.formulationId);
  return _pcRow('formula', f.id, `${esc(f.name)}${sub ? ' <span class="pc-mark" title="' + flMsg('ui.tc.contains_subformulas', null, "Contains sub-formulas") + '">' + flMsg('ui.tc.nested', null, "nested") + '</span>' : ''}`, `${esc(f.uid || '')}${f.version ? ' · v' + esc(String(f.version)) : ''}`, _pcN(nb, flMsg('ui.tc.noun_batches', null, "batches")) + (nnb ? ` <span class="pc-n" title="${flMsg('ui.tc.nobatch_tip', { p0: nnb }, "{{p0}} samples pulled straight from the formula (no batch)")}">+${nnb}</span>` : ''), { nav: 'formulation-detail', status: f.status });
}

function _pcColumnsHtml(list) {
  _pcValidate(list);
  _pcRowIds = {};
  const cols = [];
  let P = null, F = null;
  if (_pc.root === 'project') {
    cols.push(_pcCol('project', list.length, list.map(p => {
      const nf = _pcFormulas(p.id).length;
      return _pcRow('project', p.id, esc(p.name || p.uid || ''), `${esc(p.uid || '')}${p.lead ? ' · ' + esc(p.lead) : ''}`, _pcN(nf, flMsg('ui.tc.noun_formulas', null, "formulas")), { nav: 'project-detail', status: p.status, trail: _pcLock(p) });
    }), flMsg('ui.tc.no_projects_match', null, "No projects match")));
    P = _pcSel.project ? list.find(p => p.id === _pcSel.project) : null;
    if (P) {
      const fs = _pcFormulas(P.id);
      cols.push(_pcCol('formula', fs.length, fs.map(_pcFormulaRow), flMsg('ui.tc.no_formulas_in_project', null, "No formulas in this project")));
    }
    F = (P && _pcSel.formula) ? _pcFormulas(P.id).find(f => f.id === _pcSel.formula) : null;
  } else {
    cols.push(_pcCol('formula', list.length, list.map(_pcFormulaRow), flMsg('ui.tc.no_formulas_match', null, "No formulas match")));
    F = _pcSel.formula ? list.find(f => f.id === _pcSel.formula) : null;
  }
  const deep = l => _PC_LEVELS.includes(l);
  if (F && deep('batch')) {
    const bs = _pcBatches(F.id);
    const rows = bs.map(b => {
      const ns = _pcSamplesOf(F.id, b.id).length;
      const derived = b.parentBatchId ? ' <span class="pc-mark" title="' + flMsg('ui.tc.derived_tip', null, "Derived from another batch") + '">' + flMsg('ui.tc.derived', null, "↳ derived") + '</span>' : '';
      return _pcRow('batch', b.id, `${esc(b.uid || '')}${derived}`, `${esc((b.preparedDate || '').slice(0, 10))}${b.targetQuantity ? ' · ' + esc(String(b.targetQuantity)) + ' ' + esc(b.unit || '') : ''}`, _pcN(ns, flMsg('ui.tc.noun_samples', null, "samples")), { nav: 'batch-detail', status: b.status });
    });
    const nb = _pcNoBatchSamples(F.id);
    if (nb.length) rows.push(_pcRow('batch', _PC_NOBATCH, '<span style="color:var(--dk-muted, #64748b)">' + flMsg('ui.tc.samples_no_batch', null, "Samples without a batch") + '</span>', flMsg('ui.tc.pulled_from_formula', null, "pulled straight from the formula"), _pcN(nb.length, flMsg('ui.tc.noun_samples', null, "samples")), { title: flMsg('ui.tc.no_batch_tip', null, "Samples that were not made from a batch"), noIcon: true }));
    cols.push(_pcCol('batch', bs.length, rows, flMsg('ui.tc.no_batches_yet', null, "No batches yet")));
  }
  const B = (F && deep('batch') && _pcSel.batch) ? (_pcSel.batch === _PC_NOBATCH ? { id: _PC_NOBATCH } : _pcBatches(F.id).find(b => b.id === _pcSel.batch)) : null;
  if (B && deep('sample')) {
    const ss = _pcSamplesOf(F.id, B.id);
    cols.push(_pcCol('sample', ss.length, ss.map(s => {
      const nt = _pcTests(s.id).length;
      return _pcRow('sample', s.id, esc(s.uid || ''), `${esc(s.name || '')}${s.preparedDate ? (s.name ? ' · ' : '') + esc(String(s.preparedDate).slice(0, 10)) : ''}`, _pcN(nt, flMsg('ui.tc.noun_reports', null, "reports")), { nav: 'sample-detail', status: s.status });
    }), flMsg('ui.tc.no_samples_yet', null, "No samples yet")));
  }
  const S = (B && deep('sample') && _pcSel.sample) ? _pcSamplesOf(F.id, B.id).find(s => s.id === _pcSel.sample) : null;
  if (S && deep('test')) {
    const ts = _pcTests(S.id);
    cols.push(_pcCol('test', ts.length, ts.map(t =>
      _pcRow('test', t.id, esc(t.reportName || t.uid || ''), `${esc(t.uid || '')}${t.testDate ? ' · ' + esc(String(t.testDate).slice(0, 10)) : ''}${flMsg('ui.tc.meas_count', { p0: (t.measurements || []).length }, " · {{p0}} meas.")}`, _pcTestPF(t), { nav: 'test-detail', leaf: true })
    ), flMsg('ui.tc.no_reports_yet', null, "No test reports yet")));
  }
  const T = (S && deep('test') && _pcSel.test) ? _pcTests(S.id).find(t => t.id === _pcSel.test) : null;
  // A multi-selection survives only while its rows are still on screen.
  if (_pcMulti.level) {
    const shown = _pcRowIds[_pcMulti.level] || [];
    _pcMulti.ids = _pcMulti.ids.filter(id => shown.includes(id) && id !== _PC_NOBATCH);
    if (_pcMulti.ids.length < 2) _pcMulti = { level: null, ids: [], anchor: null, cursor: null };
  }
  cols.push(_pcMulti.level ? _pcMultiCardHtml()
    : _pcPreviewHtml(T ? ['test', T] : S ? ['sample', S] : (B && B.id !== _PC_NOBATCH) ? ['batch', B] : F ? ['formula', F] : P ? ['project', P] : null));
  const path = [];
  if (P) path.push({ level: 'project', id: P.id, name: P.name });
  if (F) path.push({ level: 'formula', id: F.id, name: F.name });
  if (B) path.push({ level: 'batch', id: B.id, name: B.id === _PC_NOBATCH ? flMsg('ui.tc.no_batch', null, "No batch") : B.uid });
  if (S) path.push({ level: 'sample', id: S.id, name: S.uid });
  if (T) path.push({ level: 'test', id: T.id, name: T.reportName || T.uid });
  // Ids on the strip and each column body: the router saves and restores the
  // scroll of every id'd scroller on Back, so returning keeps the strip where
  // it was instead of jumping to the first column (38c).
  return _pcPathHtml(path) + `<div class="pc-cols" id="${_pc.wrapId}-strip">${cols.join('')}</div>`;
}

// ---- preview ----
function _pcFact(k, v) { return (v == null || v === '' || v === '—') ? '' : `<div class="pc-fact"><span>${esc(k)}</span><strong>${v}</strong></div>`; }
function _pcTile(n, label, level) { return `<div class="pc-tile">${level ? _pcIco(level) : ''}<strong>${n}</strong><span>${esc(label)}</span></div>`; }
// Preview-card facts per level. Each entry renders '' to drop the row. The
// visible set + order come from the Preview fields picker (COL_DEFS
// 'columns-<level>' in columns.js; colVisibleKeys resolves the config).
// Computed facts shared by the four levels that hold reports (build 11n):
// what you'd otherwise open the record to find out.
const _PC_RESULT_FACTS = {
  testTally: r => _pcTallyHtml(_pcReportsOf(_pcLevelOf(r), r.id)),
  lastTested: r => _pcLastTested(_pcReportsOf(_pcLevelOf(r), r.id)),
};
const _PC_FACTS = {
  project: {
    ..._PC_RESULT_FACTS,
    lead: r => esc(r.lead || ''), phase: r => esc(r.phase || ''), priority: r => esc(r.priority || ''),
    businessUnit: r => esc(r.businessUnit || ''), site: r => esc(r.site || ''), customer: r => esc(r.customer || ''),
    startDate: r => esc(String(r.startDate || '').slice(0, 10)), targetLaunchDate: r => esc(String(r.targetLaunchDate || '').slice(0, 10)),
    doeCount: r => { const n = (db.doeDesigns || []).filter(d => d.projectId === r.id).length; return n || ''; },
    notebookCount: r => { const n = (db.notebookEntries || []).filter(x => x.entityType === 'project' && x.entityId === r.id).length; return n || ''; },
  },
  formula: {
    ..._PC_RESULT_FACTS,
    costPerKg: r => _pcCostPerKg(r),
    version: r => r.version ? 'v' + esc(String(r.version)) : '',
    // Redundant under the Projects host (the project is the first column).
    projectName: r => { if (_pc.root !== 'formula' || !r.projectId) return ''; const p = (db.projects || []).find(x => x.id === r.projectId); return p ? esc(p.name) + flProjLockHtml(p) : ''; },
    family: r => esc(r.family || ''), type: r => esc(r.type || ''),
    ingCount: r => `${(r.composition || []).length}`, stepCount: r => `${(r.steps || []).length}`,
    updatedAt: r => esc(flLocalDay(r.updatedAt)), application: r => esc(r.application || ''), owner: r => esc(r.owner || ''),
  },
  batch: {
    ..._PC_RESULT_FACTS,
    stockLeft: r => _pcStockLeft(r),
    targetQuantity: r => r.targetQuantity ? `${esc(String(r.targetQuantity))} ${esc(r.unit || '')}` : '',
    preparedDate: r => esc(String(r.preparedDate || '').slice(0, 10)), preparedBy: r => esc(r.preparedBy || ''), process: r => esc(r.process || ''),
    actualYield: r => (r.actualYield != null && r.actualYield !== '') ? `${esc(String(r.actualYield))} ${esc(r.unit || '')}` : '',
    expiry: r => { const iso = (typeof batchBestByISO === 'function') ? batchBestByISO(r) : null; return iso ? esc(String(iso).slice(0, 10)) : ''; },
    lineage: r => { const p = r.parentBatchId ? (db.batches || []).find(b => b.id === r.parentBatchId) : null; return p ? '↳ ' + esc(p.uid || '') : ''; },
  },
  sample: {
    ..._PC_RESULT_FACTS,
    sampleAge: r => _pcAge(r.preparedDate),
    preparedDate: r => esc(String(r.preparedDate || '').slice(0, 10)), preparedBy: r => esc(r.preparedBy || ''),
    quantity: r => r.quantity ? `${esc(String(r.quantity))} ${esc(r.unit || '')}` : '', location: r => esc(r.storageLocation || ''),
  },
  test: {
    // Several rows, one per reading: [label, html] pairs (see _pcFactsHtml).
    testValues: r => _pcTestValues(r),
    testDate: r => esc(String(r.testDate || '').slice(0, 10)), performedBy: r => esc(r.performedBy || ''), lab: r => esc(r.lab || ''), instrument: r => esc(r.instrument || ''),
    measurementsCount: r => `${(r.measurements || []).length}`,
    panel: r => { const p = r.templateId && (typeof _trTemplateById === 'function' ? _trTemplateById(r.templateId) : (db.templates || []).find(t => t.id === r.templateId));
      const live = p && (db.templates || []).some(t => t && t.id === p.id);
      return esc((p && p.name) ? (live ? p.name : `${p.name} (${typeof flTrashEntryFor === 'function' && flTrashEntryFor('template', r.templateId) ? flMsg('ui.tc.in_trash', null, "in Trash") : flMsg('ui.tc.deleted', null, "deleted")})`) : ''); },
  },
};
function _pcVisibleFacts(level) {
  const view = 'columns-' + level;
  if (typeof colVisibleKeys === 'function') return colVisibleKeys(view);
  return (typeof COL_DEFS !== 'undefined' && COL_DEFS[view]) || Object.keys(_PC_FACTS[level] || {});
}
function _pcFactsHtml(level, r, keys) {
  const defs = _PC_FACTS[level] || {}, labels = (typeof COL_LABELS !== 'undefined') ? COL_LABELS : {};
  _pcFactLevel = level;
  try {
    return keys.filter(k => defs[k]).map(k => {
      const v = defs[k](r);
      return Array.isArray(v) ? v.map(([lbl, html]) => _pcFact(lbl, html)).join('') : _pcFact(labels[k] || k, v);
    }).join('');
  } finally { _pcFactLevel = null; }
}
// The shared result facts need the level of the record they're drawing.
let _pcFactLevel = null;
function _pcLevelOf() { return _pcFactLevel; }
// Every report under a record. Asked for by the tiles, both result facts and
// the Stability / Compare buttons, so once per draw (flPassMemo).
function _pcReportsOf(level, id) {
  const get = () => level === 'project' ? _pcFormulas(id).flatMap(f => _pcTestsUnderFormula(f.id))
    : level === 'formula' ? _pcTestsUnderFormula(id)
    : level === 'batch' ? _pcTestsUnderBatch(id)
    : level === 'sample' ? _pcTests(id) : [];
  return (typeof flPassMemo === 'function') ? flPassMemo('pcRep:' + level + ':' + id, get) : get();
}
function _pcTestStatus(t) {
  return (typeof _testRollupStatus === 'function') ? _testRollupStatus(t.measurements || [], t.templateId, t) : '';
}
// "5 pass · 1 fail · 2 incomplete · 1 no spec", adding up to the reports tile.
// With no spec on any of them it reads "3 reports no spec".
function _pcTallyHtml(reports) {
  if (!reports.length) return '';
  let pass = 0, fail = 0, inc = 0, none = 0;
  reports.forEach(t => {
    const st = _pcTestStatus(t);
    if (st === 'pass') pass++; else if (st === 'fail') fail++;
    else if (st === 'untested' || st === 'incomplete') inc++; else none++;
  });
  const parts = [];
  if (pass) parts.push(`<span class="pc-pf pass">${flMsg('ui.tc.tally_pass', { p0: pass }, "{{p0}} pass")}</span>`);
  if (fail) parts.push(`<span class="pc-pf fail">${flMsg('ui.tc.tally_fail', { p0: fail }, "{{p0}} fail")}</span>`);
  if (inc) parts.push(`<span class="pc-pf inc">${flMsg('ui.tc.tally_inc', { p0: inc }, "{{p0}} incomplete")}</span>`);
  if (!parts.length) return `${flMsg('ui.tc.tally_none', { p0: none, p1: flMsg('ui.tc.noun_reports', null, "reports") }, "{{p0}} {{p1}}")} <span class="pc-pf none">${flMsg('ui.viz.no_spec', null, "no spec")}</span>`;
  if (none) parts.push(`<span class="pc-pf none">${flMsg('ui.tc.tally_no_spec', { p0: none }, "{{p0}} no spec")}</span>`);
  return parts.join(' · ');
}
function _pcLastTested(reports) {
  let best = '';
  reports.forEach(t => { const d = flLocalDay(t.testDate || t.createdAt); if (d > best) best = d; });
  if (!best) return '';
  const days = Math.floor((Date.now() - Date.parse(best + 'T00:00:00')) / 86400000);
  const ago = !isFinite(days) || days < 0 ? '' : days === 0 ? flMsg('ui.test.today', null, "today") : days < 60 ? flMsg('ui.tc.days_ago', { p0: days }, "{{p0}} d ago") : flMsg('ui.tc.months_ago', { p0: Math.round(days / 30.4) }, "{{p0}} mo ago");
  return esc(best) + (ago ? ` <span class="pc-muted">${ago}</span>` : '');
}
function _pcAge(date) {
  const d = String(date || '').slice(0, 10);
  const days = d ? Math.floor((Date.now() - Date.parse(d + 'T00:00:00')) / 86400000) : NaN;
  if (!isFinite(days) || days < 0) return '';
  return days < 60 ? flMsg(days === 1 ? 'ui.tc.age_day_one' : 'ui.tc.age_day_many', { p0: days }, days === 1 ? "{{p0}} day" : "{{p0}} days") : flMsg('ui.tc.age_months', { p0: (Math.round(days / 30.4 * 10) / 10) }, "{{p0}} months");
}
function _pcCostPerKg(f) {
  if (typeof computeFormulationCost !== 'function' || typeof formatMoney !== 'function') return '';
  const ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const get = () => computeFormulationCost(f, ccy);
  const c = (typeof flPassMemo === 'function') ? flPassMemo('fcost:' + f.id + ':' + ccy, get) : get();
  if (!c || c.perKg == null || !isFinite(c.perKg) || c.perKg <= 0) return '';
  const partial = (c.missing || []).length ? ` <span class="pc-muted" title="${flMsg('ui.tc.partial_tip', { p0: (c.missing || []).length }, "{{p0}} ingredient(s) have no price, so this is a lower bound")}">${flMsg('ui.nl.cover.partial', null, "partial")}</span>` : '';
  return esc(formatMoney(c.perKg, ccy)) + partial;
}
function _pcStockLeft(b) {
  if (typeof _batchStockSummary !== 'function') return '';
  const s = _batchStockSummary(b);
  if (s.remaining == null || !isFinite(s.remaining)) return '';
  const q = `${+s.remaining.toFixed(3)} ${esc(s.unit || '')}`.trim();
  const v = (typeof _batchStockValue === 'function' && typeof formatMoney === 'function') ? _batchStockValue(b, s) : null;
  return q + (v && v.remainingValue != null ? ` <span class="pc-muted">· ${esc(formatMoney(v.remainingValue, v.ccy))}</span>` : '');
}
// A report's first few readings: "Viscosity  3200 cP ✓". The parameter name is
// the row label, so the picker's one key renders as up to four rows.
const _PC_VALUES_MAX = 4;
function _pcTestValues(t) {
  const ms = (t.measurements || []).filter(m => m && (m.parameter || m.name));
  if (!ms.length) return [];
  const rows = ms.slice(0, _PC_VALUES_MAX).map(m => {
    const v = (typeof _measDisplayValueShort === 'function') ? _measDisplayValueShort(m) : String(m.value == null ? '' : m.value);
    const pf = (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '';
    const mark = pf === 'pass' ? ' <span class="pc-pf pass" title="' + flMsg('ui.pt.within_spec', null, "Within spec") + '">✓</span>' : pf === 'fail' ? ' <span class="pc-pf fail" title="' + flMsg('ui.test.out_of_spec_label', null, "Out of spec") + '">✗</span>' : '';
    const val = v === '' ? '<span class="pc-muted">' + flMsg('ui.tc.not_measured', null, "not measured") + '</span>' : esc(v) + (m.unit ? ' ' + esc(m.unit) : '');
    return [m.parameter || m.name, val + mark];
  });
  if (ms.length > _PC_VALUES_MAX) rows.push(['', `<span class="pc-muted">${flMsg('ui.tc.more_count', { p0: ms.length - _PC_VALUES_MAX }, "+{{p0}} more")}</span>`]);
  return rows;
}
function _pcPreviewHtml(sel) {
  if (!sel) return `<div class="pc-col pc-preview" data-level="${_PC_LEVELS[0]}"><div class="pc-empty" style="padding-top:40px">${_pcIco(_PC_LEVELS[0], 'pc-ico-big')}<br>${flMsg('ui.tc.select_to_browse', { p0: _PC_META[_PC_LEVELS[0]].one }, "Select a {{p0}} to browse what is under it.")}<br><br><span class="pc-keys">${flMsg('ui.tc.key_hints', null, "↑↓ move · → deeper · ← back · ↵ open · type to jump")}</span></div></div>`;
  const [level, r] = sel;
  const keys = _pcVisibleFacts(level);
  let title = '', uid = r.uid || '', view = '', badge = '', tiles = '';
  if (level === 'project') {
    const fs = _pcFormulas(r.id); const bs = fs.flatMap(f => _pcBatches(f.id)); const ss = (db.samples || []).filter(s => fs.some(f => f.id === s.formulationId)); const ts = fs.flatMap(f => _pcTestsUnderFormula(f.id));
    title = r.name; view = 'project-detail'; badge = typeof statusBadge === 'function' ? statusBadge(r.status) : '';
    tiles = _pcTile(fs.length, flMsg('ui.tc.noun_formulas', null, "formulas"), 'formula') + _pcTile(bs.length, flMsg('ui.tc.noun_batches', null, "batches"), 'batch') + _pcTile(ss.length, flMsg('ui.tc.noun_samples', null, "samples"), 'sample') + _pcTile(ts.length, flMsg('ui.tc.noun_reports', null, "reports"), 'test');
  } else if (level === 'formula') {
    const bs = _pcBatches(r.id); const ss = (db.samples || []).filter(s => s.formulationId === r.id); const ts = _pcTestsUnderFormula(r.id);
    title = r.name; view = 'formulation-detail'; badge = typeof statusBadge === 'function' ? statusBadge(r.status) : '';
    tiles = _pcTile(bs.length, flMsg('ui.tc.noun_batches', null, "batches"), 'batch') + _pcTile(ss.length, flMsg('ui.tc.noun_samples', null, "samples"), 'sample') + _pcTile(ts.length, flMsg('ui.tc.noun_reports', null, "reports"), 'test');
  } else if (level === 'batch') {
    const ss = (db.samples || []).filter(s => s.batchId === r.id); const ts = _pcTestsUnderBatch(r.id);
    title = r.uid; uid = r.description || ''; view = 'batch-detail'; badge = typeof batchStatusBadge === 'function' ? batchStatusBadge(r.status) : '';
    tiles = _pcTile(ss.length, flMsg('ui.tc.noun_samples', null, "samples"), 'sample') + _pcTile(ts.length, flMsg('ui.tc.noun_reports', null, "reports"), 'test');
  } else if (level === 'sample') {
    const ts = _pcTests(r.id);
    title = r.uid; uid = r.name || ''; view = 'sample-detail'; badge = typeof sampleStatusBadge === 'function' ? sampleStatusBadge(r.status) : '';
    tiles = _pcTile(ts.length, flMsg('ui.tc.noun_reports', null, "reports"), 'test');
  } else if (level === 'test') {
    title = r.reportName || r.uid; view = 'test-detail'; badge = _pcTestPF(r);
  }
  if (!keys.includes('tiles')) tiles = '';
  const facts = _pcFactsHtml(level, r, keys);
  return `<div class="pc-col pc-preview" data-row-id="${esc(r.id)}" data-level="${level}">
    <div class="pc-prev-hero">${_pcIco(level, 'pc-ico-big')}</div>
    <div class="pc-prev-title">${esc(title || '')}${level === 'project' ? _pcLock(r) : ''}</div>
    <div class="pc-prev-uid">${esc(uid)} ${badge}</div>
    ${tiles ? `<div class="pc-tiles">${tiles}</div>` : ''}
    <div class="pc-facts">${facts}</div>
    ${_pcActionsHtml(level, r, view)}
  </div>`;
}

// ---- actions (38a) ----
// One card, three kinds of button, in this order:
//   Open …        the record's page (primary; ↵ and double-click do the same)
//   next step     create the record one level down — it opens on its page,
//                 and Back returns here with it selected and flashed
//   ⋯             the rest: edit, set status, print a label
// A report has no level below it, so its second button is Edit.
// Under them, for a record with 2+ reports under it: Stability and Compare,
// seeded with this record (build 11n). Both only navigate, so read-only
// members keep them, and Back returns here with the row flashed.
const _PC_CHILD = { project: 'formula', formula: 'batch', batch: 'sample', sample: 'test' };
const _PC_NEXT_LABEL = { formula: flMsg('ui.tc.next_formula', null, "+ Formula"), batch: flMsg('ui.tc.next_batch', null, "Make batch"), sample: flMsg('ui.tc.next_sample', null, "+ Sample"), test: flMsg('ui.tc.next_test', null, "+ Test report") };
const _PC_NEXT_TIP = {
  formula: flMsg('ui.tc.tip_formula', null, "New formula in this project"), batch: flMsg('ui.tc.tip_batch', null, "Make a batch of this formula"),
  sample: flMsg('ui.tc.tip_sample', null, "New sample from this batch"), test: flMsg('ui.tc.tip_test', null, "New test report on this sample"),
};
function _pcMoreItems(level, id) {
  const q = `'${escJsAttr(id)}'`;
  if (level === 'project') return [{ label: flMsg('ui.tc.edit_project', null, "Edit project"), onclick: `openProjectModal(${q})` }];
  if (level === 'formula') return [{ label: flMsg('ui.tc.edit_formula', null, "Edit formula"), onclick: `openFormulationModal(${q})` }];
  if (level === 'batch') return [
    { label: flMsg('ui.tc.set_status', null, "Set status…"), onclick: `_pcSetStatus('batch',[${q}])` },
    { label: flMsg('ui.loc.print_label', null, "Print label"), onclick: `openLabelPrintModal('batch',[${q}])` },
  ];
  if (level === 'sample') return [
    { label: flMsg('ui.tc.set_status', null, "Set status…"), onclick: `_pcSetStatus('sample',[${q}])` },
    { label: flMsg('ui.loc.print_label', null, "Print label"), onclick: `openLabelPrintModal('sample',[${q}])` },
  ];
  if (level === 'test') return [
    { label: flMsg('ui.test.retest', null, "Retest"), onclick: `_pcRetest(${q},true)` },
    { label: flMsg('ui.test.duplicate', null, "Duplicate"), onclick: `_pcRetest(${q},false)` },
  ];
  return [];
}
function _pcActionsHtml(level, r, view) {
  const id = r.id;
  const open = `<button class="btn btn-primary fl-viewer-ok btn-sm pc-open" onclick="navigate('${view}','${escJsAttr(id)}')">${flMsg('ui.tc.open_one', { p0: esc(_PC_META[level].one) }, "Open {{p0}} →")}</button>`;
  const child = _PC_CHILD[level];
  const second = child
    ? `<button class="btn btn-secondary btn-sm pc-act" onclick="_pcNew('${child}','${escJsAttr(id)}')" title="${esc(_PC_NEXT_TIP[child])}">${esc(_PC_NEXT_LABEL[child])}</button>`
    : (level === 'test' ? `<button class="btn btn-secondary btn-sm pc-act" onclick="openTestModal('${escJsAttr(id)}')" title="${flMsg('ui.tc.edit_report_tip', null, "Edit this report")}">${flMsg('ui.test.edit', null, "Edit")}</button>` : '');
  const more = _pcMoreItems(level, id);
  const moreHtml = more.length && typeof flMenuItemHtml === 'function' ? `<button class="btn btn-secondary btn-sm pc-act pc-more" onclick="flMenuToggle('pc-more-dd', event)" aria-haspopup="menu" title="${flMsg('ui.proj.more_actions', null, "More actions")}">⋯</button>
      <div id="pc-more-dd" class="fl-menu">${more.map(it => flMenuItemHtml(it)).join('')}</div>` : '';
  return `${open}<div class="pc-acts">${second}${moreHtml}</div>${_pcAnalyzeHtml(level, id)}`;
}
function _pcAnalyzeHtml(level, id) {
  if (level === 'test' || _pcReportsOf(level, id).length < 2) return '';
  const q = `'${level}','${escJsAttr(id)}'`;
  return `<div class="pc-acts pc-analyze">
    <button class="btn btn-secondary btn-sm pc-act fl-viewer-ok" data-return-flash onclick="_pcStability(${q})" title="${esc(_PC_ANALYZE_TIP.stability[level])}"><img class="emoji-icon-sm" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt=""> ${flMsg('ui.dash.link.stability', null, "Stability")}</button>
    <button class="btn btn-secondary btn-sm pc-act fl-viewer-ok" data-return-flash onclick="_pcCompare(${q})" title="${esc(_PC_ANALYZE_TIP.compare[level])}"><span class="fl-compare" aria-hidden="true"></span> ${flMsg('ui.test.compare', null, "Compare")}</button>
  </div>`;
}
const _PC_ANALYZE_TIP = {
  stability: { project: flMsg('ui.tc.stab_tip_project', null, "This project's formulas over time"), formula: flMsg('ui.tc.stab_tip_formula', null, "This formula over time"), batch: flMsg('ui.tc.stab_tip_batch', null, "This batch over time"), sample: flMsg('ui.tc.stab_tip_sample', null, "This sample over time") },
  compare: { project: flMsg('ui.tc.cmp_tip_project', null, "Compare results across this project's formulas"), formula: flMsg('ui.tc.cmp_tip_formula', null, "Compare results across this formula's samples"), batch: flMsg('ui.tc.cmp_tip_batch', null, "Compare results across this batch's samples"), sample: flMsg('ui.tc.cmp_tip_sample', null, "Compare this sample's reports") },
};
// Stability is seeded at the record's own level (a project seeds its formulas).
// stabOpenWithCheck says so when some of them have nothing to plot.
function _pcStability(level, id) {
  if (typeof _stabSeedFormulation !== 'function') return;
  const lvl = level === 'batch' || level === 'sample' ? level : 'formulation';
  const ids = level === 'project' ? _pcFormulas(id).filter(f => _pcTestsUnderFormula(f.id).length).map(f => f.id) : [id];
  const go = (pick) => { _stabSeedFormulation(pick, lvl); navigate('stability'); };
  if (typeof stabOpenWithCheck === 'function') stabOpenWithCheck(ids, lvl, go); else go(ids);
}
// Compare needs 2+ items, so a record compares what is one level down from it
// that has results: a project its formulas, a formula or batch its samples, and
// with only one of those, the reports themselves (as _formulaOpenInCompare).
function _pcCompare(level, id) {
  if (typeof openTestCompareWith !== 'function') return;
  const reports = _pcReportsOf(level, id);
  if (level === 'project') {
    const fids = _pcFormulas(id).filter(f => _pcTestsUnderFormula(f.id).length).map(f => f.id);
    if (fids.length >= 2) { openTestCompareWith('formulations', fids); return; }
  }
  if (level !== 'sample') {
    const sids = [...new Set(reports.map(t => t.sampleId))];
    if (sids.length >= 2) { openTestCompareWith('samples', sids); return; }
  }
  openTestCompareWith('tests', reports.map(t => t.id));
}
// Retest / Duplicate open an unsaved copy in the report form (39s). Saving it
// opens the new report, and Back returns here with it selected and flashed,
// like "+ Test report" (_pcReturnHintFor).
function _pcRetest(id, retest) {
  const t = (db.testResults || []).find(x => x && x.id === id);
  if (!t || typeof duplicateTestResultUI !== 'function') return;
  _pcCreating = {
    root: _pc.root, storeKey: _pc.storeKey, hostView: (typeof currentView !== 'undefined') ? currentView : '',
    childLevel: 'test', before: new Set((db.testResults || []).map(x => x && x.id)), path: { ..._pcSel },
  };
  duplicateTestResultUI(id, { retest });
}
function _pcNew(childLevel, parentId) {
  const coll = { formula: 'formulations', batch: 'batches', sample: 'samples', test: 'testResults' }[childLevel];
  _pcCreating = {
    root: _pc.root, storeKey: _pc.storeKey, hostView: (typeof currentView !== 'undefined') ? currentView : '',
    childLevel, before: new Set((db[coll] || []).map(x => x && x.id)), path: { ..._pcSel },
  };
  if (childLevel === 'formula') openFormulationModal(null, parentId);
  else if (childLevel === 'batch') openBatchModal(null, parentId);
  // Batch only: the form takes the formula from it, and a new sample then opens
  // its own page (with a formula passed it would repaint the formula instead).
  else if (childLevel === 'sample') openSampleModal(null, null, parentId);
  else if (childLevel === 'test') openTestModal(null, parentId);
}
function _pcReturnHintFor(view, params) {
  const c = _pcCreating;
  if (!c) return null;
  _pcCreating = null;
  const id = typeof params === 'string' ? params : (params && params.id);
  if (typeof currentView === 'undefined' || currentView !== c.hostView) return null;
  if (!id || view !== _PC_META[c.childLevel].view || c.before.has(id)) return null;
  const sel = _pcSelByRoot[c.root];
  Object.assign(sel, c.path);
  sel[c.childLevel] = id;
  _PC_ALL_LEVELS.slice(_PC_ALL_LEVELS.indexOf(c.childLevel) + 1).forEach(l => { sel[l] = null; });
  try { localStorage.setItem(c.storeKey, JSON.stringify(sel)); } catch (_) {}
  _pcFocus = c.childLevel;
  _pcMulti = { level: null, ids: [], anchor: null, cursor: null };
  return { selector: `div.pc-row[data-row-id="${(typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(id) : id}"]` };
}
const _PC_STATUS = {
  project: () => ({ list: [flMsg('ui.tc.status_active', null, "Active"), flMsg('ui.tc.status_on_hold', null, "On Hold"), flMsg('ui.tc.status_completed', null, "Completed"), flMsg('ui.tc.status_cancelled', null, "Cancelled"), flMsg('ui.tc.status_draft', null, "Draft")], fn: (id, p) => updateProject(id, p), noun: 'project' }),
  formula: () => ({ list: typeof flFormulaStatusChoices === 'function' ? flFormulaStatusChoices(_FORMULATION_STATUSES) : _FORMULATION_STATUSES, fn: (id, p) => updateFormulation(id, p), noun: 'formula' }),
  batch: () => ({ list: _BATCH_STATUSES, fn: batchQueueStatus, after: () => batchFlushStartStock(() => _pcRefresh(false)), noun: 'batch' }),   // leaving Planned offers the stock (23h)
  sample: () => ({ list: _SAMPLE_STATUSES, fn: (id, p) => updateSample(id, p), noun: 'sample' }),
};
function _pcSetStatus(level, ids) {
  const cfg = _PC_STATUS[level] && _PC_STATUS[level]();
  if (!cfg || typeof bulkSetStatusPicker !== 'function') return;
  bulkSetStatusPicker(ids, cfg.noun, cfg.list, cfg.fn, () => { _pcRefresh(false); if (cfg.after) cfg.after(); });
}

// ---- multi-select (38a) ----
function _pcClearMulti(refresh) {
  _pcMulti = { level: null, ids: [], anchor: null, cursor: null };
  if (refresh) _pcRefresh(false);
}
function _pcToggleSelectMode() {
  _pcSelectMode = !_pcSelectMode;
  if (!_pcSelectMode && _pcMulti.ids.length < 2) _pcClearMulti();
  _pcRefresh(false);
}
function _pcRowClick(e, level, id) {
  const add = !!(e && (e.metaKey || e.ctrlKey)) || _pcSelectMode;
  const range = !!(e && e.shiftKey);
  if ((!add && !range) || id === _PC_NOBATCH) { _pcPick(level, id); return; }
  const colIds = (_pcRowIds[level] || []).filter(x => x !== _PC_NOBATCH);
  let ids = _pcMulti.level === level ? _pcMulti.ids.slice() : [];
  // The row you were browsing in this column starts the selection.
  if (!ids.length && _pcSel[level] && _pcSel[level] !== _PC_NOBATCH) ids = [_pcSel[level]];
  let anchor = _pcMulti.level === level ? _pcMulti.anchor : (_pcSel[level] || null);
  if (range && anchor && colIds.includes(anchor)) {
    const a = colIds.indexOf(anchor), b = colIds.indexOf(id);
    colIds.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => { if (!ids.includes(x)) ids.push(x); });
  } else {
    ids = ids.includes(id) ? ids.filter(x => x !== id) : ids.concat(id);
    anchor = id;
  }
  _pcApplyMulti(level, ids, anchor, id);
}
function _pcApplyMulti(level, ids, anchor, cursor) {
  if (ids.length === 1) { _pcPick(level, ids[0]); return; }
  if (!ids.length) { _pcClearMulti(); _pcSel[level] = null; _pcSaveSel(); _pcRefresh(false); return; }
  _pcMulti = { level, ids, anchor, cursor };
  _pcSel[level] = null;
  _PC_LEVELS.slice(_PC_LEVELS.indexOf(level) + 1).forEach(l => { _pcSel[l] = null; });
  _pcFocus = level;
  _pcSaveSel();
  _pcRefresh(false);
}
// What each type can do as a group: the same actions as its list page's bar.
// Compare leads (2+ is what it needs); everything navigates or opens a form,
// and Back returns here with the selection kept (the rows flash).
function _pcMultiActions(level, ids) {
  const list = `[${ids.map(i => `'${escJsAttr(i)}'`).join(',')}]`;
  const status = { label: flMsg('ui.tc.set_status', null, "Set status…"), onclick: `_pcSetStatus('${level}',${list})` };
  if (level === 'formula') return [
    { label: flMsg('ui.tc.compare_recipes', null, "Compare recipes"), onclick: `_pcCompareFormulas(${list})`, primary: true, nav: true },
    { label: flMsg('ui.test.send_to_doe', null, "Send to DOE"), onclick: `asmSendSelectionToDoe('formulation',${list})`, nav: true }, status,
    { label: flMsg('ui.tc.move_to_project', null, "Move to project…"), onclick: `bulkMoveFormulasToProject(${list}, () => { _pcClearMulti(false); _pcRefresh(false); })` },
    { label: flMsg('ui.tc.make_batches', null, "Make batches…"), onclick: `bulkMakeBatches(${list})` },
    { label: flMsg('ui.tc.set_shelf_life', null, "Set shelf life…"), onclick: `bulkSetFormulasShelfLife(${list}, () => { _pcRefresh(false); })` },
  ];
  if (level === 'batch') return [
    { label: flMsg('ui.tc.compare_batches', null, "Compare batches"), onclick: `_pcCompareBatches(${list})`, primary: true, nav: true },
    { label: flMsg('ui.test.send_to_doe', null, "Send to DOE"), onclick: `asmSendSelectionToDoe('batch',${list})`, nav: true }, status,
    { label: flMsg('ui.tc.print_labels', null, "Print labels"), onclick: `openLabelPrintModal('batch',${list})` },
  ];
  if (level === 'sample') return [
    { label: flMsg('ui.tc.compare_samples', null, "Compare samples"), onclick: `openTestCompareWith('samples',${list})`, primary: true, nav: true },
    { label: flMsg('ui.test.send_to_doe', null, "Send to DOE"), onclick: `asmSendSelectionToDoe('sample',${list})`, nav: true }, status,
    { label: flMsg('ui.tc.print_labels', null, "Print labels"), onclick: `openLabelPrintModal('sample',${list})` },
  ];
  if (level === 'test') return [
    { label: flMsg('ui.tpl.compare_reports_btn', null, "Compare reports"), onclick: `openTestCompareWith('tests',${list})`, primary: true, nav: true },
    { label: flMsg('ui.test.send_to_doe', null, "Send to DOE"), onclick: `asmSendSelectionToDoe('test',${list})`, nav: true },
  ];
  if (level === 'project') return [status];
  return [];
}
// Formula Compare is a panel on the Formulas page. From Projects it navigates
// there (the return hint flashes on Back); on the Formulas page itself it is
// the same view, so no navigation carries a hint: flash the first pick when
// the panel closes and the columns come back (_pcRenderHost).
function _pcCompareFormulas(ids) {
  if (typeof currentView !== 'undefined' && currentView === 'formulations') window._pcFlashOnReturn = ids[0];
  openFormulaCompareWith(ids);
}
// Batch Compare lives on the Batches page (a panel over its list): open it
// there with these batches, and let one Back return here (router.js).
function _pcCompareBatches(ids) {
  window._batchCompareFromElsewhere = true;
  navigate('batches', { compareIds: ids });
}
function _pcMultiName(level, id) {
  const coll = { project: 'projects', formula: 'formulations', batch: 'batches', sample: 'samples', test: 'testResults' }[level];
  const r = (db[coll] || []).find(x => x && x.id === id);
  if (!r) return '';
  return level === 'test' ? (r.reportName || r.uid) : (level === 'project' || level === 'formula') ? (r.name || r.uid) : (r.uid || r.name);
}
function _pcMultiCardHtml() {
  const { level, ids } = _pcMulti;
  const n = ids.length, meta = _PC_META[level];
  const names = ids.slice(0, 6).map(id => `<li translate="no">${esc(_pcMultiName(level, id))}</li>`).join('')
    + (n > 6 ? `<li class="pc-multi-more">${flMsg('ui.tc.more_count', { p0: n - 6 }, "+{{p0}} more")}</li>` : '');
  const acts = _pcMultiActions(level, ids);
  // data-return-flash + data-row-id: an action that leaves the page records the
  // first selected row, so Back flashes it (the selection itself is kept).
  const btn = (a) => `<button class="btn ${a.primary ? 'btn-primary' : 'btn-secondary'} btn-sm${a.primary ? ' pc-open' : ' pc-act'}${a.nav ? ' fl-viewer-ok' : ''}"${a.nav ? ' data-return-flash' : ''} onclick="${a.onclick}">${esc(a.label)}</button>`;
  const primary = acts.filter(a => a.primary).map(btn).join('');
  const rest = acts.filter(a => !a.primary).map(btn).join('');
  return `<div class="pc-col pc-preview pc-multi-card" data-level="${level}" data-row-id="${esc(ids[0])}">
    <div class="pc-prev-hero">${_pcIco(level, 'pc-ico-big')}</div>
    <div class="pc-prev-title">${flMsg('ui.tc.selected_count', { p0: n, p1: esc(meta.one) }, "{{p0}} {{p1}} selected")}</div>
    <ul class="pc-multi-list">${names}</ul>
    ${primary}
    ${rest ? `<div class="pc-acts pc-acts-wrap">${rest}</div>` : ''}
    <button type="button" class="pc-multi-clear" onclick="_pcClearMulti(true)">${flMsg('ui.tc.clear_selection', null, "Clear selection")}</button>
    <div class="pc-keys">${flMsg('ui.tc.multi_keys', null, "⌘/Ctrl-click adds or removes · Shift-click selects a range · Esc clears")}</div>
  </div>`;
}

// ---- settings (cogwheel → the shared field picker) ----
// The picker configures the card for the level currently in the preview, plus
// the host's "Show down to" depth. Same cogwheel slot the other views use.
function _pcPreviewLevel() {
  const el = document.querySelector(`#${_pc.wrapId} .pc-preview`);
  const l = el && el.dataset.level;
  return _PC_LEVELS.includes(l) ? l : _PC_LEVELS[0];
}
function _pcOpenPicker(btn) { openColPicker('columns-' + _pcPreviewLevel(), btn); }
function _pcColsBtnHtml() {
  return `<button class="btn btn-secondary btn-sm" onclick="_pcOpenPicker(event.currentTarget)" style="white-space:nowrap" title="${flMsg('ui.tc.cols_settings_tip', null, "Columns view settings — preview fields and depth")}" aria-label="${flMsg('ui.tc.cols_settings', null, "Columns view settings")}"><img class="svg-icon" src="icns-svg/actions/cogwheel.svg?v=647f3cf745" alt=""></button>`;
}
function _pcPickerTitle(view) {
  if (!/^columns-/.test(view)) return '';
  const one = _PC_META[view.slice(8)] ? _PC_META[view.slice(8)].one : '';
  return flMsg('ui.tc.preview_fields', { p0: one.charAt(0).toUpperCase() + one.slice(1) }, "Preview fields · {{p0}}");
}
function _pcPickerExtraHtml(view) {
  if (!/^columns-/.test(view)) return '';
  const base = _pcBaseLevels(_pc.root), cur = _pcDepth(_pc.root);
  return `<div style="margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--border)">
    <div style="font-size:11px;font-weight:400;text-transform:uppercase;letter-spacing:.5px;color:var(--text-muted);margin-bottom:6px">${flMsg('ui.tc.show_down_to', null, "Show down to")}</div>
    <select onchange="_pcSetDepth(this.value)" style="width:100%;padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:inherit" title="${flMsg('ui.tc.depth_tip', { p0: esc(_pc.label) }, "Deepest level the {{p0}} Columns view shows")}">
      ${base.slice(1).map(l => `<option value="${l}"${l === cur ? ' selected' : ''}>${esc(_PC_META[l].label)}</option>`).join('')}
    </select>
    <div style="font-size:11px;color:var(--text-muted);margin-top:6px;max-width:220px">${flMsg('ui.tc.picker_hint', null, "Fields below shape the preview card for the level you have selected; pick a different level to set its card.")}</div>
  </div>`;
}

// ---- search reveal ----
function _pcDeepMatches(q) {
  const s = q.trim().toLowerCase(); if (!s) return [];
  const hit = (v) => String(v || '').toLowerCase();
  const out = [];
  const push = (level, rec, exact) => out.push({ level, rec, exact });
  if (_pc.root === 'project') (db.formulations || []).forEach(f => { if (hit(f.uid) === s) push('formula', f, true); else if (hit(f.uid).includes(s) || hit(f.name).includes(s)) push('formula', f, false); });
  (db.batches || []).forEach(b => { if (hit(b.uid) === s) push('batch', b, true); else if (hit(b.uid).includes(s) || hit(b.description).includes(s)) push('batch', b, false); });
  (db.samples || []).forEach(x => { if (hit(x.uid) === s) push('sample', x, true); else if (hit(x.uid).includes(s) || hit(x.name).includes(s)) push('sample', x, false); });
  (db.testResults || []).forEach(t => { if (hit(t.uid) === s) push('test', t, true); else if (hit(t.uid).includes(s) || hit(t.reportName).includes(s)) push('test', t, false); });
  out.sort((a, b) => (b.exact - a.exact) || (_PC_ALL_LEVELS.indexOf(a.level) - _PC_ALL_LEVELS.indexOf(b.level)));
  return out;
}
function _pcPathTo(level, rec) {
  let f = null, b = null, x = null, t = null;
  if (level === 'test') { t = rec; x = (db.samples || []).find(s => s.id === t.sampleId) || null; if (!x) return false; level = 'sample'; rec = x; }
  if (level === 'sample') { x = rec; f = (db.formulations || []).find(g => g.id === x.formulationId) || null; b = x.batchId ? ((db.batches || []).find(g => g.id === x.batchId) || null) : null; if (!f && b) f = (db.formulations || []).find(g => g.id === b.formulationId) || null; if (!f) return false; }
  if (level === 'batch') { b = rec; f = (db.formulations || []).find(g => g.id === b.formulationId) || null; if (!f) return false; }
  if (level === 'formula') f = rec;
  let pid = null;
  if (_pc.root === 'project') { const p = (db.projects || []).find(g => g.id === f.projectId); if (!p) return false; pid = p.id; }
  Object.assign(_pcSel, { project: pid, formula: f.id, batch: b ? b.id : (x ? _PC_NOBATCH : null), sample: x ? x.id : null, test: t ? t.id : null });
  _pcFocus = t ? 'test' : x ? 'sample' : b ? 'batch' : 'formula';
  _pcSaveSel();
  return true;
}
function _pcRevealFor(q) {
  _pcRevealHint = '';
  const m = _pcDeepMatches(q);
  for (let i = 0; i < m.length; i++) {
    if (_pcPathTo(m[i].level, m[i].rec)) {
      const r = m[i].rec, label = r.uid || r.name || r.reportName || '';
      const others = m.length - 1;
      _pcRevealHint = flMsg('ui.tc.showing_path', { p0: `<strong>${esc(label)}</strong>`, p1: others ? flMsg(others === 1 ? 'ui.tc.other_match_one' : 'ui.tc.other_match_many', { p0: others }, others === 1 ? " \u00b7 {{p0}} other match \u2014 refine the text to pick another" : " \u00b7 {{p0}} other matches \u2014 refine the text to pick another") : '' }, "Showing the path to {{p0}}{{p1}}");
      return { hint: _pcRevealHint };
    }
  }
  return null;
}

// ---- hosts ----
function _pcRenderHost(root, list) {
  _pcUse(root);
  if (_pc.fill) requestAnimationFrame(_pcHostFill);
  else requestAnimationFrame(_pcFitPage);
  if (window._pcFlashOnReturn && !(typeof _fAnalysisOpen !== 'undefined' && _fAnalysisOpen)) {
    const id = window._pcFlashOnReturn;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = document.querySelector(`#${_pc.wrapId} .pc-row[data-row-id="${(typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(id) : id}"]`);
      if (!el) return;
      window._pcFlashOnReturn = null;
      if (typeof flPaintRowFlash === 'function') flPaintRowFlash(el, (typeof FL_RETURN_FLASH !== 'undefined' ? FL_RETURN_FLASH : '#fde68a'), 'background-color 1.2s ease-out', 900);
    }));
  }
  // After Back's scroll restore: if the column you are in (or a record just
  // created one level down) sits outside the restored view, bring it in.
  requestAnimationFrame(() => requestAnimationFrame(_pcRevealFocus));
  return `<div id="${_pc.wrapId}" class="pc-wrap${_pc.fill ? '' : ' pc-page'}" tabindex="0" onkeydown="_pcKey(event)">${_pcColumnsHtml(list)}</div>`;
}
function _pcRevealFocus() {
  const cols = document.getElementById(_pc.wrapId + '-strip');
  if (!cols) return;
  const col = cols.querySelector(`.pc-col[data-level="${_pcFocus}"]`);
  if (!col) return;
  const next = col.nextElementSibling;                  // the column / card it opens
  const left = col.offsetLeft, right = (next || col).offsetLeft + (next || col).offsetWidth;
  const behavior = cols.style.scrollBehavior;
  cols.style.scrollBehavior = 'auto';
  if (left < cols.scrollLeft) cols.scrollLeft = left;
  else if (right > cols.scrollLeft + cols.clientWidth) cols.scrollLeft = Math.min(left, right - cols.clientWidth);
  const on = col.querySelector('.pc-row.on');
  const body = on && on.parentElement;
  if (body) {
    const top = on.offsetTop - body.offsetTop;
    if (top < body.scrollTop || top + on.offsetHeight > body.scrollTop + body.clientHeight) body.scrollTop = Math.max(0, top - body.clientHeight / 2);
  }
  cols.style.scrollBehavior = behavior;
}
function _renderProjColumnsHtml(list) { return _pcRenderHost('project', list); }
function _renderFormColumnsHtml(list) { return _pcRenderHost('formula', list); }
function _pcHostFill() {
  const wrap = document.getElementById('proj-columns');
  const card = wrap && wrap.closest('.card');
  document.querySelectorAll('.card.pc-host').forEach(c => { if (c !== card) c.classList.remove('pc-host'); });
  if (card) card.classList.add('pc-host');
  _pcFitHostPanel();
}
// The Projects list is a dashboard panel three 220px rows tall, so Columns view
// stopped ~200px above the bottom of the screen and a long column scrolled
// inside that box (36i). When nothing sits below the panel, stretch it to the
// bottom of the visible page; the strip grows with it (.card.pc-host). Panels
// arranged below it keep the grid size. Not on phones (the columns stack there).
// Only a DOM style: the saved dashboard layout is untouched.
function _pcFitHostPanel() {
  const wrap = document.getElementById('proj-columns');
  const card = wrap && wrap.closest('.card.pc-host');
  const panel = card && card.closest('.dash-panel');
  if (!panel) return;
  panel.style.minHeight = '';
  const content = document.getElementById('content');
  if (!content || (typeof innerWidth === 'number' && innerWidth < 768)) return;
  const pr = panel.getBoundingClientRect();
  const grid = panel.parentElement;
  const below = grid && [...grid.children].some(p => p !== panel && p.offsetParent && p.getBoundingClientRect().top >= pr.bottom - 1);
  if (below) return;
  const cr = content.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(content).paddingBottom) || 0;
  const topInContent = pr.top - cr.top + content.scrollTop;
  const want = Math.floor(content.clientHeight - pad - topInContent);
  if (want > pr.height) panel.style.minHeight = want + 'px';
}
// Formulas' Columns page (36j): the strip was sized calc(100vh - 330px), a
// guess at the header above it that left ~190px empty below on a 1000px-tall
// window (the header is shorter, and changes with the toolbar). Measure the
// real space instead: the wrap takes the rest of #content and the strip fills
// it (.pc-fit). The CSS calc stays as the fallback. Height is on the wrap,
// which survives _pcRefresh's inner re-render.
function _pcFitPage() {
  const wrap = document.querySelector('.pc-wrap.pc-page');
  const content = document.getElementById('content');
  if (!wrap || !content) return;
  if (typeof innerWidth === 'number' && innerWidth < 768) { wrap.classList.remove('pc-fit'); wrap.style.height = ''; return; }
  const cr = content.getBoundingClientRect();
  const wr = wrap.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(content).paddingBottom) || 0;
  const topInContent = wr.top - cr.top + content.scrollTop;
  const want = Math.floor(content.clientHeight - pad - topInContent - 16);   // 16: breathing room at the bottom
  wrap.style.height = Math.max(460, want) + 'px';
  wrap.classList.add('pc-fit');
}
if (typeof window !== 'undefined') {
  let _pcFitT = null;
  window.addEventListener('resize', () => { clearTimeout(_pcFitT); _pcFitT = setTimeout(() => { _pcFitHostPanel(); _pcFitPage(); }, 120); });
}
function _pcCurrentList() {
  // The hosts keep their last filtered list in a top-level `let`, which is
  // not a window property: window[listVar] was always undefined, so every
  // pick re-rendered the first column from ALL records and dropped the search
  // (DF-1214b #1: a double-click on the one hit opened another formula).
  const v = _pc.root === 'project'
    ? (typeof _projLastList !== 'undefined' ? _projLastList : null)
    : (typeof _formLastList !== 'undefined' ? _formLastList : null);
  if (Array.isArray(v)) return v;
  return _pc.root === 'project' ? _sortProjects(db.projects || []) : _sortFormulations(db.formulations || []);
}
function _pcRefresh(scrollNewest) {
  const wrap = document.getElementById(_pc.wrapId);
  if (!wrap) return;
  // Steady re-render: keep the strip's horizontal position and each column's
  // scrollTop across the markup swap (restored INSTANTLY — the smooth-scroll
  // CSS would otherwise animate from the left edge on every sibling pick),
  // then reveal the newly opened column / preview only as far as needed.
  // Never scrollIntoView here: it drags an overflow-hidden dash card along.
  const prevCols = wrap.querySelector('.pc-cols');
  const prev = prevCols ? { left: prevCols.scrollLeft, tops: {} } : null;
  if (prev) prevCols.querySelectorAll('.pc-col[data-level]').forEach(c => { const b = c.querySelector('.pc-col-b'); if (b) prev.tops[c.dataset.level] = b.scrollTop; });
  wrap.innerHTML = _pcColumnsHtml(_pcCurrentList());
  const cols = wrap.querySelector('.pc-cols');
  if (cols) {
    cols.style.scrollBehavior = 'auto';
    if (prev) {
      cols.scrollLeft = Math.min(prev.left, Math.max(0, cols.scrollWidth - cols.clientWidth));
      cols.querySelectorAll('.pc-col[data-level]').forEach(c => { const b = c.querySelector('.pc-col-b'); if (b && prev.tops[c.dataset.level] != null) b.scrollTop = prev.tops[c.dataset.level]; });
    }
    const on = cols.querySelector(`.pc-col[data-level="${_pcFocus}"] .pc-row.on`);
    if (on) { const body = on.parentElement; const top = on.offsetTop - body.offsetTop; if (top < body.scrollTop || top + on.offsetHeight > body.scrollTop + body.clientHeight) body.scrollTop = Math.max(0, top - body.clientHeight / 2); }
    cols.style.scrollBehavior = '';
    if (scrollNewest) {
      const focusCol = cols.querySelector(`.pc-col[data-level="${_pcFocus}"]`);
      const target = (focusCol && focusCol.nextElementSibling) || cols.lastElementChild;
      if (target) {
        const right = target.offsetLeft + target.offsetWidth, left = target.offsetLeft;
        if (right > cols.scrollLeft + cols.clientWidth) cols.scrollLeft = right - cols.clientWidth;
        else if (left < cols.scrollLeft) cols.scrollLeft = left;
      }
    }
  }
  wrap.focus({ preventScroll: true });
}
function _pcKey(e) {
  const wrap = document.getElementById(_pc.wrapId); if (!wrap) return;
  const col = wrap.querySelector(`.pc-col[data-level="${_pcFocus}"]`); if (!col) return;
  const rows = [...col.querySelectorAll('.pc-row')]; if (!rows.length) return;
  const cur = rows.findIndex(r => r.classList.contains('on'));
  const pick = (r) => { if (r) _pcPick(r.dataset.level, r.dataset.rowId); };
  if (e.key === 'Escape' && _pcMulti.level) { e.preventDefault(); _pcClearMulti(true); return; }
  if (e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    // Extend a selection from the row you are on, one row at a time.
    e.preventDefault();
    const level = _pcFocus;
    const colIds = (_pcRowIds[level] || []).filter(x => x !== _PC_NOBATCH);
    const inMulti = _pcMulti.level === level;
    const anchor = inMulti ? _pcMulti.anchor : _pcSel[level];
    const cursor = inMulti ? _pcMulti.cursor : _pcSel[level];
    if (!anchor || !colIds.includes(cursor)) return;
    const next = colIds[Math.max(0, Math.min(colIds.length - 1, colIds.indexOf(cursor) + (e.key === 'ArrowDown' ? 1 : -1)))];
    const a = colIds.indexOf(anchor), b = colIds.indexOf(next);
    _pcApplyMulti(level, colIds.slice(Math.min(a, b), Math.max(a, b) + 1), anchor, next);
    return;
  }
  if (e.key === 'ArrowDown') { e.preventDefault(); pick(rows[Math.min(rows.length - 1, cur + 1)]); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); pick(rows[Math.max(0, cur - 1)]); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); const next = wrap.querySelector(`.pc-col[data-level="${_PC_LEVELS[_PC_LEVELS.indexOf(_pcFocus) + 1]}"] .pc-row`); if (next) pick(next); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); const i = _PC_LEVELS.indexOf(_pcFocus); if (i > 0) { _pcFocus = _PC_LEVELS[i - 1]; _PC_LEVELS.slice(i).forEach(l => { _pcSel[l] = null; }); _pcSaveSel(); _pcRefresh(false); } }
  else if (e.key === 'Enter') { e.preventDefault(); const r = rows[cur]; const btn = wrap.querySelector('.pc-preview button'); if (btn && r && r.dataset.rowId !== _PC_NOBATCH) btn.click(); }
  else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    const now = Date.now();
    _pcTypeBuf = (now - _pcTypeAt < 1000 ? _pcTypeBuf : '') + e.key.toLowerCase();
    _pcTypeAt = now;
    const hitRow = rows.find(r => (r.querySelector('.pc-name')?.textContent || '').trim().toLowerCase().startsWith(_pcTypeBuf))
      || rows.find(r => (r.querySelector('.pc-name')?.textContent || '').trim().toLowerCase().includes(_pcTypeBuf));
    if (hitRow && !hitRow.classList.contains('on')) { const lvl = _pcFocus; _pcSel[lvl] = hitRow.dataset.rowId; _PC_LEVELS.slice(_PC_LEVELS.indexOf(lvl) + 1).forEach(l => { _pcSel[l] = null; }); _pcSaveSel(); _pcRefresh(true); }
  }
}
