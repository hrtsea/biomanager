// ============================================================
// EDIT WATCH — a teammate saves the record your form has open (build 11t)
// ------------------------------------------------------------
// Sync merges a whole record, newest wins. A form opened on version 1 keeps
// version 1's values in its fields; when a teammate's version 2 arrives, the
// form doesn't change, and Save then writes version 1's fields over theirs.
// Nothing said so. Now the form says it as soon as their change lands:
//   "Aisha Karim saved this formula at 10:42, after you opened it."
//   [Take theirs]  close and reopen the form on their version (yours is dropped)
//   [Keep mine]    carry on; Save writes yours over theirs, as before
// Save waits for a choice: pressing it with the notice unanswered brings the
// notice into view instead (submitModal).
// A deletion says so, with Close form.
//
// The edit forms are wrapped here rather than each one calling in: the wrapper
// notes the record's updatedAt when the form opens. js/pro/index.js reports
// each pull's rows (flEditWatchRemote); a row for that record with a newer
// updatedAt raises the notice. The uploader stamps data._savedBy, so the notice
// can name who.
//
// Inline edit modes (build 11u) hold fields the same way and save them all at
// once: ingredient Identification, the Cost price editor, the Regulatory tab,
// document dates. (Equipment Properties was one until 19o; it is the Edit
// Equipment dialog now, watched as a form below.) Each registers itself on entry
// (flInlineEditBegin) with the part of the record it writes, so a teammate's
// change elsewhere in the record (their price, while you edit the name) raises
// nothing. Its Save asks flInlineEditHeld(key) first. One-field edits that save
// on change (notes, the batch actuals table, a status) read the record at save
// time and need none of this.
// ============================================================

// [opener, db collection, noun]. The record id is the opener's first argument;
// a create (no id) is not watched.
var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
const _FL_EDIT_FORMS = [
  ['openFormulationModal', 'formulations', flMsg('ui.eclip.kind_formula', null, "formula")],
  ['openBatchModal', 'batches', flMsg('ui.aplt.noun_batch', null, "batch")],
  ['openSampleModal', 'samples', flMsg('ui.ob.recent.sample', null, "sample")],
  ['openTestModal', 'testResults', flMsg('ui.rv.noun_test_report', null, "test report")],
  ['openProjectModal', 'projects', flMsg('ui.tpl.grain_noun_project', null, "project")],
  ['openIngredientModal', 'ingredients', flMsg('ui.eclip.kind_ingredient', null, "ingredient")],
  ['openSupplierModal', 'suppliers', flMsg('ui.edtw.noun_supplier', null, "supplier")],
  ['openClientModal', 'clients', flMsg('ui.edtw.noun_client', null, "client")],
  ['openEquipmentModal', 'equipment', flMsg('ui.edtw.noun_equipment_record', null, "equipment record")],
  ['openTemplateModal', 'templates', flMsg('ui.eclip.kind_test_panel', null, "test panel")],
  ['openParameterModal', 'parameters', flMsg('ui.eclip.kind_test_method', null, "test method")],
  ['openProcedureTemplateModal', 'procedureTemplates', flMsg('ui.eclip.kind_step_preset', null, "step preset")],
];

let _flEditWatch = null;   // { dbKey, id, noun, base, modal, reopen }

function _flEditRec(dbKey, id) {
  return (typeof db !== 'undefined' && db && Array.isArray(db[dbKey])) ? db[dbKey].find(r => r && r.id === id) : null;
}

// Called by the wrapped opener with the version the form was opened on. The
// form may mount a moment later (an opener that awaits first), so the modal is
// picked up on the next turn if needed.
function flEditWatchBegin(dbKey, id, noun, reopen, base) {
  const w = { dbKey, id, noun, reopen, base: String(base || ''), modal: null };
  _flEditWatch = w;
  const grab = () => { if (_flEditWatch === w && !w.modal) w.modal = document.getElementById('modal-backdrop'); };
  grab();
  if (!w.modal) setTimeout(grab, 0);
}

function _flEditWatchLive() {
  const w = _flEditWatch;
  return (w && w.modal && w.modal.isConnected && document.getElementById('modal-backdrop') === w.modal) ? w : null;
}

// Rows a pull just merged for one collection: cloud rows ({ id, deleted_at, data }).
function flEditWatchRemote(dbKey, rows) {
  _flInlineEditRemote(dbKey, rows);
  _flCrossedSaves(dbKey, rows);
  const w = _flEditWatchLive();
  if (!w || w.dbKey !== dbKey) return;
  const row = (rows || []).find(r => r && (r.id === w.id || (r.data && r.data.id === w.id)));
  if (!row) return;
  if (row.deleted_at) { _flEditConflictNote(w, { deleted: true }); return; }
  const ts = String((row.data && row.data.updatedAt) || '');
  if (!ts || ts <= w.base) return;
  w.base = ts;   // a later change raises it again
  w.keptMine = false;   // …and needs its own answer
  _flEditConflictNote(w, { by: row.data._savedBy || null, at: ts });
}

function _flEditWho(by) {
  const me = (typeof window !== 'undefined' && window.__pro && typeof window.__pro.getCurrentUser === 'function') ? window.__pro.getCurrentUser() : null;
  if (by && me && by.email && me.email && String(by.email).toLowerCase() === String(me.email).toLowerCase()) return flMsg('ui.edtw.you_other_device', null, "You (on another device)");
  return (by && (by.name || by.email)) || flMsg('ui.edtw.a_teammate', null, "A teammate");
}
function _flEditTime(iso) {
  const d = new Date(iso);
  if (!isFinite(d)) return '';
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// The notice itself, for a form (modal body) or an inline editor (its box).
// `act` is the JS for the buttons: { theirs, mine, close }.
function _flConflictNoteEl(what, info, act, after) {
  const n = document.createElement('div');
  n.className = 'fl-stale-note fl-conflict-note';
  n.setAttribute('role', 'alert');
  const esc_ = (typeof esc === 'function') ? esc : (s => String(s));
  if (info.deleted) {
    n.innerHTML = `<span>${flMsg('ui.edtw.note_deleted', { p0: esc_(what.charAt(0).toUpperCase() + what.slice(1)), p1: after }, "{{p0}} was deleted by a teammate after you {{p1}}. Saving won't bring it back.")}</span>`
      + `<button type="button" class="btn btn-sm btn-secondary" onclick="${act.close}">${flMsg('ui.edtw.btn_stop_editing', null, "Stop editing")}</button>`;
  } else {
    const at = _flEditTime(info.at);
    n.innerHTML = `<span>${flMsg('ui.edtw.note_saved', { p0: esc_(_flEditWho(info.by)), p1: esc_(what), p2: at ? flMsg('ui.edtw.note_at', { p0: esc_(at) }, " at {{p0}}") : '', p3: after }, "{{p0}} saved {{p1}}{{p2}}, after you {{p3}}. Saving now would replace their changes.")}</span>`
      + `<button type="button" class="btn btn-sm btn-secondary" onclick="${act.theirs}" title="${flMsg('ui.edtw.tip_take_theirs', null, "Start again from their version. What you changed here is not saved.")}">${flMsg('ui.edtw.btn_take_theirs', null, "Take theirs")}</button>`
      + `<button type="button" class="btn btn-sm btn-secondary" onclick="${act.mine}" title="${flMsg('ui.edtw.tip_keep_mine', null, "Keep editing. Save writes your version over theirs.")}">${flMsg('ui.edtw.btn_keep_mine', null, "Keep mine")}</button>`;
  }
  return n;
}
function _flEditConflictNote(w, info) {
  const body = w.modal && w.modal.querySelector('.modal-body');
  if (!body) return;
  body.querySelector(':scope > .fl-conflict-note')?.remove();
  const what = flMsg('ui.edtw.this', null, "this ") + w.noun;
  const n = _flConflictNoteEl(what, info, { theirs: 'flEditTakeTheirs()', mine: 'flEditKeepMine()', close: 'closeModal()' }, flMsg('ui.edtw.after_opened', null, "opened it"));
  if (info.deleted) n.querySelector('button').textContent = flMsg('ui.edtw.btn_close_form', null, "Close form");
  body.prepend(n);
  _flNoteArrived(n, what, info);
}

// ---- Keeping the notice in sight (build 11v) ----------------------------------
// The notice goes at the top of the form or editor, but you are usually further
// down by then (a long ingredient, the Save button at the bottom), so it was
// out of sight and a held Save looked like a broken button. Now it is sticky:
// pinned just under whatever already sticks at the top of the scroll area (the
// ingredient's name bar, a form header), for as long as its editor is on
// screen. When it first appears a toast says so too.
function _flScrollParent(el) {
  let p = el && el.parentElement;
  while (p && p !== document.body) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
    p = p.parentElement;
  }
  return document.scrollingElement || document.documentElement;
}
// Height of what already sticks at the top of `sc`, so the notice sits below it.
function _flStickyTop(n, sc) {
  const scTop = (sc === document.scrollingElement || sc === document.documentElement) ? 0 : sc.getBoundingClientRect().top;
  let bottom = scTop;
  sc.querySelectorAll('*').forEach(e => {
    if (e === n || e.contains(n) || n.contains(e) || e.classList.contains('fl-conflict-note')) return;
    const cs = getComputedStyle(e);
    if (cs.position !== 'sticky' || cs.display === 'none') return;
    const r = e.getBoundingClientRect();
    // Stuck (or resting) at its own sticky offset from the top of the area.
    if (r.height > 0 && Math.abs(r.top - (scTop + (parseFloat(cs.top) || 0))) < 3) bottom = Math.max(bottom, r.bottom);
  });
  return Math.max(0, Math.round(bottom - scTop)) + 6;
}
function _flPinNote(n) {
  try {
    const sc = _flScrollParent(n);
    n.style.top = _flStickyTop(n, sc) + 'px';
  } catch (_) {}
}
function _flNoteArrived(n, what, info) {
  _flPinNote(n);
  if (typeof toast === 'function') {
    toast(info.deleted ? flMsg('ui.edtw.toast_deleted', { p0: what.charAt(0).toUpperCase() + what.slice(1) }, "{{p0}} was deleted by a teammate while you were editing it.")
      : flMsg('ui.edtw.toast_saved', { p0: _flEditWho(info.by), p1: what }, "{{p0}} saved {{p1}} while you were editing it. Choose Take theirs or Keep mine before you save."));
  }
}
// A held Save: bring the notice fully into view (below the sticky bars), flash it.
function _flShowNote(n) {
  _flPinNote(n);
  try {
    const sc = _flScrollParent(n);
    const top = parseFloat(n.style.top) || 0;
    const scTop = (sc === document.scrollingElement || sc === document.documentElement) ? 0 : sc.getBoundingClientRect().top;
    const r = n.getBoundingClientRect(), vh = (sc === document.scrollingElement || sc === document.documentElement) ? innerHeight : sc.getBoundingClientRect().bottom;
    if (r.top < scTop + top - 1 || r.bottom > vh) sc.scrollTop += r.top - (scTop + top);
  } catch (_) {}
  n.classList.remove('fl-flash'); void n.offsetWidth; n.classList.add('fl-flash');
}

// ---- Staying put through an action (build 11w) ---------------------------------
// Take theirs redraws the editor (the page scrolled back to its top) and Keep
// mine removes the notice (everything under it moved up by its height). The
// spot you were looking at stays where it was: an element with an id near the
// middle of the scroll area is noted before, and the area scrolled so it sits at
// the same height after — again as an animated redraw settles.
function _flViewAnchor(sc) {
  const whole = sc === document.scrollingElement || sc === document.documentElement;
  const r = whole ? { top: 0, bottom: innerHeight, left: 0, right: innerWidth } : sc.getBoundingClientRect();
  const x = (r.left + r.right) / 2;
  for (const f of [0.5, 0.35, 0.65, 0.8]) {
    let e = document.elementFromPoint(x, r.top + (r.bottom - r.top) * f);
    while (e && e !== sc && e !== document.body && !(e.id && !/^(sticky|fixed)$/.test(getComputedStyle(e).position) && !e.classList.contains('fl-conflict-note'))) e = e.parentElement;
    if (e && e.id && e !== sc && e !== document.body) return { id: e.id, top: e.getBoundingClientRect().top };
  }
  return null;
}
function _flKeepView(box, fn, findScroller) {
  let sc = null;
  try { sc = box ? _flScrollParent(box) : null; } catch (_) {}
  const scrollTop = sc ? sc.scrollTop : 0;
  const anchor = sc ? _flViewAnchor(sc) : null;
  fn();
  if (!sc) return;
  const fix = () => {
    const live = sc.isConnected ? sc : (typeof findScroller === 'function' ? findScroller() : null);
    if (!live) return;
    const el = anchor && document.getElementById(anchor.id);
    if (el && live.contains(el)) live.scrollTop += el.getBoundingClientRect().top - anchor.top;
    else live.scrollTop = scrollTop;
  };
  fix();
  requestAnimationFrame(fix);
  [120, 320, 650].forEach(ms => setTimeout(fix, ms));
}

function flEditTakeTheirs() {
  const w = _flEditWatchLive();
  const body = w && w.modal.querySelector('.modal-body');
  _flKeepView(body && body.querySelector(':scope > *'), () => {
    if (typeof closeModal === 'function') closeModal();
    if (w && typeof w.reopen === 'function') w.reopen();
  }, () => document.querySelector('#modal-backdrop .modal-body'));
}
function flEditKeepMine() {
  const w = _flEditWatchLive();
  if (w) w.keptMine = true;   // the save says so, and the teammate is told (18p)
  const n = w?.modal?.querySelector('.modal-body > .fl-conflict-note');
  if (n) _flKeepView(n, () => n.remove());
}

// ---- Two saves that cross (build 18n) -----------------------------------------
// The notice above needs the other save to land while your form is still open.
// Two people pressing Save within a second or so both close their forms first;
// sync then keeps the newer save and nobody was told (Team sim, 27 Nov: Maria's
// change survived only as a version). So a save made in a watched form is noted
// for a while, and a pulled row for that record that neither side saw says so:
//   newer than mine  → theirs is kept; mine was replaced
//   older than mine, but newer than what my form opened on → mine replaced theirs
const _FL_CROSS_AFTER_MS = 90 * 1000;    // "just after you": later saves are ordinary edits of yours
const _FL_CROSS_KEEP_MS = 30 * 60 * 1000; // "just before you" holds as long as anyone could still be catching up
const _flRecentSaves = new Map();         // "dbKey:id" → { dbKey, id, noun, base, mine, t }
// What each save was based on: the version its form opened on, or the teammate's it chose Keep mine over. The
// upload carries it in the sync stamp (_savedBy.base, js/pro/index.js _editRow), so the other side can tell a save
// that never saw theirs (a cross) from one made after seeing it (Keep mine, a later edit): Team sim rerun, 27 Nov.
const _flSaveBases = new Map();           // "dbKey:id" → { base, t }

// submitModal, before the save callback: the watched record, if the form is the one being saved.
function flEditWatchSaving() {
  const w = _flEditWatchLive();
  if (!w) return null;
  _flSaveBases.set(w.dbKey + ':' + w.id, { base: w.base, keptMine: !!w.keptMine, t: Date.now() });
  return { dbKey: w.dbKey, id: w.id, noun: w.noun, base: w.base };
}
// Only for the upload of that save (its updatedAt), not a later one-field save of the same record.
function flEditWatchBaseFor(dbKey, id, updatedAt) {
  const e = _flSaveBases.get(dbKey + ':' + id);
  if (!e) return null;
  if (Date.now() - e.t > _FL_CROSS_KEEP_MS) { _flSaveBases.delete(dbKey + ':' + id); return null; }
  if (e.mine && updatedAt && String(updatedAt) !== e.mine) return null;
  return e.base || null;
}
// That save was a Keep mine over the version in its base (18p).
function flEditWatchKeptMine(dbKey, id, updatedAt) {
  const e = _flSaveBases.get(dbKey + ':' + id);
  return !!(e && e.keptMine && flEditWatchBaseFor(dbKey, id, updatedAt));
}
if (typeof window !== 'undefined') { window.flEditWatchBaseFor = flEditWatchBaseFor; window.flEditWatchKeptMine = flEditWatchKeptMine; }
// …and after it (a promise for an async save): note the save if the record moved.
function flEditWatchSaved(s, result) {
  if (!s) return;
  const note = () => {
    const rec = _flEditRec(s.dbKey, s.id);
    const mine = String((rec && rec.updatedAt) || '');
    const sb = _flSaveBases.get(s.dbKey + ':' + s.id);
    if (!mine || mine <= s.base) { if (sb && !sb.mine) _flSaveBases.delete(s.dbKey + ':' + s.id); return; }
    if (sb) sb.mine = mine;
    _flRecentSaves.set(s.dbKey + ':' + s.id, Object.assign({}, s, { mine, t: Date.now() }));
  };
  if (result && typeof result.then === 'function') result.then(r => { if (r !== false) note(); }, () => {});
  else note();
}
function _flCrossedSaves(dbKey, rows) {
  if (!_flRecentSaves.size) return;
  const nowMs = Date.now();
  for (const [k, s] of [..._flRecentSaves]) {
    if (nowMs - s.t > _FL_CROSS_KEEP_MS) { _flRecentSaves.delete(k); continue; }
    if (dbKey === 'formulaVersions' && s.dbKey === 'formulations') { _flCrossedVersion(k, s, rows); continue; }
    if (s.dbKey !== dbKey) continue;
    const row = (rows || []).find(r => r && (r.id === s.id || (r.data && r.data.id === s.id)));
    if (!row || row.deleted_at || !row.data) continue;
    const ts = String(row.data.updatedAt || '');
    if (!ts || ts === s.mine || ts <= s.base) continue;   // my own save coming back, or what I opened on
    if (_flEditWho(row.data._savedBy || null) === flMsg('ui.edtw.you_other_device', null, "You (on another device)")) continue;   // a server step on my save, not a teammate
    const after = ts > s.mine;
    const theirBase = String((row.data._savedBy && row.data._savedBy.base) || '');
    if (after && theirBase && theirBase >= s.mine) {   // they saw mine first: no cross
      _flRecentSaves.delete(k);
      // …but a Keep mine over exactly my save undid my change: a quiet word (Team sim, 27 Nov; Jun: yes, 18p).
      if (theirBase === s.mine && row.data._savedBy && row.data._savedBy.keptMine) _flKeptOverNote(s, row.data);
      continue;
    }
    if (after && !theirBase && Date.parse(ts) - Date.parse(s.mine) > _FL_CROSS_AFTER_MS) { _flRecentSaves.delete(k); continue; }
    _flRecentSaves.delete(k);
    _flCrossNote(s, row.data, after);
  }
}
// The side whose save won never pulls the other's formula row (the cloud keeps only the newest), but it does pull
// their version: one saved between what my form opened on and my save is a save I never saw, and mine replaced it.
function _flCrossedVersion(k, s, rows) {
  const v = (rows || []).map(r => r && r.data).find(d => {
    if (!d || d.formulationId !== s.id || !d.snapshot) return false;
    const ts = String(d.snapshot.updatedAt || '');
    return ts > s.base && ts < s.mine;
  });
  if (!v) return;
  const email = String(v.snapshotBy || (v._savedBy && v._savedBy.email) || '');
  const by = (v._savedBy && v._savedBy.name) ? v._savedBy
    : { name: (email && typeof flNameForAccount === 'function' && flNameForAccount(email)) || null, email: email || null };
  if (_flEditWho(by) === flMsg('ui.edtw.you_other_device', null, "You (on another device)")) return;
  _flRecentSaves.delete(k);
  _flCrossNote(s, v.snapshot, false, by);
}
function _flKeptOverNote(s, data) {
  const rec = _flEditRec(s.dbKey, s.id) || data;
  const name = rec.uid || rec.name || (flMsg('ui.edtw.this', null, "this ") + s.noun);
  const kept = s.dbKey === 'formulations' ? flMsg('ui.edtw.yours_in_versions', null, " Yours is in Versions.") : '';
  if (typeof toast === 'function') toast(flMsg('ui.edtw.kept_over', { p0: _flEditWho(data._savedBy || null), p1: name, p2: kept }, "{{p0}} saw your save of {{p1}} and kept their version over it.{{p2}}"), 'info', { duration: 15000 });
}
function _flCrossNote(s, data, after, byOverride) {
  const who = _flEditWho(byOverride || data._savedBy || null);
  const rec = _flEditRec(s.dbKey, s.id) || data;
  const name = rec.uid || rec.name || (flMsg('ui.edtw.this', null, "this ") + s.noun);
  const kept = s.dbKey === 'formulations' ? (after ? flMsg('ui.edtw.yours_in_versions', null, " Yours is in Versions.") : flMsg('ui.edtw.theirs_in_versions', null, " Theirs is in Versions.")) : '';
  const msg = after
    ? flMsg('ui.edtw.cross_after', { p0: who, p1: name, p2: kept }, "{{p0}} saved {{p1}} just after you, so their version is the one kept.{{p2}}")
    : flMsg('ui.edtw.cross_before', { p0: who, p1: name, p2: kept }, "{{p0}} saved {{p1}} just before you; your save replaced theirs.{{p2}}");
  if (typeof toast === 'function') toast(msg, 'info', { duration: 15000 });
}

// submitModal asks this first: an unanswered notice holds the save and is
// brought into view.
function flEditConflictPending() {
  const w = _flEditWatchLive();
  const n = w && w.modal.querySelector('.modal-body > .fl-conflict-note');
  if (!n) return false;
  _flShowNote(n);
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.edit-watch.message.toast.c708044b64", { defaultValue: "Choose Take theirs or Keep mine first: a teammate saved this while you had it open." }) : ('Choose Take theirs or Keep mine first: a teammate saved this while you had it open.')));
  return true;
}

// Wrap the edit-form openers once every view script has defined them.
function _flEditWatchWrap() {
  if (typeof window === 'undefined') return;
  _FL_EDIT_FORMS.forEach(([name, dbKey, noun]) => {
    const orig = window[name];
    if (typeof orig !== 'function' || orig.__flEditWatch) return;
    const wrapped = function (id, opts) {
      // The ingredient Identification editor mounts this form inline: it is
      // watched as an inline session instead (ingredients.js).
      if (opts && typeof opts === 'object' && opts.inlineMount) return orig.apply(this, arguments);
      const rec = (typeof id === 'string' && id) ? _flEditRec(dbKey, id) : null;
      const base = rec ? rec.updatedAt : '';
      const out = orig.apply(this, arguments);
      if (rec) flEditWatchBegin(dbKey, id, noun, () => window[name](id), base);
      else _flEditWatch = null;
      return out;
    };
    wrapped.__flEditWatch = true;
    window[name] = wrapped;
  });
}
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', _flEditWatchWrap);
  else _flEditWatchWrap();
}

// ---- Inline edit modes (build 11u) -------------------------------------------
// key → { key, dbKey, id, what, part, container, isOpen, reopen, close, base, basePart }
//   what       "this ingredient's price": what the notice says was saved
//   part(rec)  the slice of the record this editor writes (all of it if absent)
//   container  () → the editor's box; the notice goes at its top
//   isOpen     () → still editing? (checked lazily; no exit hook needed)
//   reopen     Take theirs: leave the editor and enter it again on the new version
//   close      leave the editor (a deleted record)
const _flInlineEdits = new Map();
function _flPartSig(v) { try { return JSON.stringify(v === undefined ? null : v); } catch (_) { return String(v); } }
function flInlineEditBegin(key, s) {
  const rec = _flEditRec(s.dbKey, s.id);
  if (!rec) { _flInlineEdits.delete(key); return; }
  _flInlineEdits.set(key, Object.assign({}, s, { key, base: String(rec.updatedAt || ''), basePart: s.part ? _flPartSig(s.part(rec)) : null }));
}
function _flInlineLive(key) {
  const s = _flInlineEdits.get(key);
  if (!s) return null;
  let open = false;
  try { open = !!s.isOpen(); } catch (_) {}
  if (!open) { _flInlineEdits.delete(key); return null; }
  return s;
}
// Any inline editor open: js/pro/index.js reRender holds the page still.
function flInlineEditing() {
  for (const k of [..._flInlineEdits.keys()]) if (_flInlineLive(k)) return true;
  return false;
}
function _flInlineEditRemote(dbKey, rows) {
  for (const k of [..._flInlineEdits.keys()]) {
    const s = _flInlineLive(k);
    if (!s || s.dbKey !== dbKey) continue;
    const row = (rows || []).find(r => r && (r.id === s.id || (r.data && r.data.id === s.id)));
    if (!row) continue;
    if (row.deleted_at) { _flInlineNote(s, { deleted: true }); continue; }
    const ts = String((row.data && row.data.updatedAt) || '');
    if (!ts || ts <= s.base) continue;
    s.base = ts;
    if (s.part) {
      const sig = _flPartSig(s.part(row.data));
      if (sig === s.basePart) continue;   // they changed another part of the record
      s.basePart = sig;
    }
    _flInlineNote(s, { by: row.data._savedBy || null, at: ts });
  }
}
function _flInlineBox(s) { let el = null; try { el = s.container(); } catch (_) {} return el; }
function _flInlineNote(s, info) {
  const box = _flInlineBox(s);
  if (!box) return;
  box.querySelector(':scope > .fl-conflict-note')?.remove();
  const k = JSON.stringify(s.key).replace(/"/g, '&quot;');
  const n = _flConflictNoteEl(s.what, info, {
    theirs: `flInlineTakeTheirs(${k})`, mine: `flInlineKeepMine(${k})`, close: `flInlineClose(${k})`,
  }, flMsg('ui.edtw.after_started', null, "started editing"));
  box.prepend(n);
  _flNoteArrived(n, s.what, info);
}
function flInlineTakeTheirs(key) {
  const s = _flInlineLive(key);
  _flInlineEdits.delete(key);
  if (!s) return;
  const box = _flInlineBox(s);
  _flKeepView(box, () => {
    box?.querySelector(':scope > .fl-conflict-note')?.remove();
    if (typeof s.reopen === 'function') s.reopen();
  });
}
function flInlineKeepMine(key) {
  const s = _flInlineLive(key);
  const n = s && _flInlineBox(s)?.querySelector(':scope > .fl-conflict-note');
  if (n) _flKeepView(n, () => n.remove());
}
function flInlineClose(key) {
  const s = _flInlineLive(key);
  _flInlineEdits.delete(key);
  if (s && typeof s.close === 'function') _flKeepView(_flInlineBox(s), () => s.close());
}
// The editor's Save asks first: an unanswered notice holds it, brought into view.
function flInlineEditHeld(key) {
  const s = _flInlineLive(key);
  const n = s && _flInlineBox(s)?.querySelector(':scope > .fl-conflict-note');
  if (!n) return false;
  _flShowNote(n);
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.edit-watch.message.toast.ae6d402323", { defaultValue: "Choose Take theirs or Keep mine first: a teammate saved this while you were editing." }) : ('Choose Take theirs or Keep mine first: a teammate saved this while you were editing.')));
  return true;
}
